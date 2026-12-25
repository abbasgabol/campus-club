import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const ids = Object.fromEntries(['a','b','c','unverified','otp','conflict','expired','disabled'].map((name, index) => [name, `00000000-0000-4000-8000-${String(index+1).padStart(12,'0')}`]));
const nonce = '10000000-0000-4000-8000-000000000001';
const digest = 'a'.repeat(64);
const wrong = 'b'.repeat(64);
type Result = { ok: boolean; code?: string; connection?: { id: string; sender_id: string; recipient_id: string; status: string }; [key: string]: unknown };

async function asUser<T>(id: string, action: (tx: Pick<PGlite,'query'|'exec'>) => Promise<T>): Promise<T> {
  return db.transaction(async tx => {
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [id]);
    await tx.exec('set local role authenticated');
    return action(tx);
  });
}
async function service<T>(action: (tx: Pick<PGlite,'query'|'exec'>) => Promise<T>): Promise<T> {
  return db.transaction(async tx => { await tx.exec('set local role service_role'); return action(tx); });
}
async function serviceRpc(sql: string, params: unknown[] = []): Promise<Result> {
  return service(async tx => (await tx.query<{ result: Result }>(`select ${sql} as result`, params)).rows[0].result);
}
async function memberRpc(id: string, sql: string, params: unknown[] = []): Promise<Result> {
  return asUser(id, async tx => (await tx.query<{ result: Result }>(`select ${sql} as result`, params)).rows[0].result);
}

before(async () => {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    grant usage on schema auth,public to anon,authenticated,service_role;
    grant execute on function auth.uid() to anon,authenticated,service_role;
    grant execute on function auth.jwt() to anon,authenticated,service_role;
  `);
  await db.exec(await readFile(new URL('../supabase/migrations/202611190001_community.sql', import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/202611190003_discovery.sql', import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/202612240001_allow_all_edu_pk_emails.sql', import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/202612240002_accept_all_edu_domains.sql', import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/202612250001_workspace_core.sql', import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/202612250002_workspace_actions.sql', import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/202612250003_chat_realtime.sql', import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/202612250004_social_follows.sql', import.meta.url),'utf8'));
  for (const [label,id] of Object.entries(ids)) {
    await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,$3)', [id,`${label}@nust.edu.pk`,label==='unverified' ? null : new Date()]);
  }
  for (const label of ['a','b','c']) {
    assert.equal((await serviceRpc('public.confirm_signup_membership($1,$2)',[ids[label],`${label}@nust.edu.pk`])).ok,true);
    await asUser(ids[label], tx => tx.query('insert into public.profiles(id,name,username,skills,interests) values($1,$2,$3,$4,$5)', [ids[label],`Member ${label}`,`member_${label}`,['TypeScript'],['Open source']]));
  }
});
after(async () => { await db.close(); });

test('anonymous users only see active institutions, never profiles or verification functions', async () => {
  await db.transaction(async tx => {
    await tx.exec('set local role anon');
    const institutions = await tx.query('select domain from public.institutions');
    assert.ok(institutions.rows.length >= 8);
  });
  await assert.rejects(db.transaction(async tx => { await tx.exec('set local role anon'); await tx.query('select * from public.profiles'); }), /permission denied/);
  await assert.rejects(db.transaction(async tx => { await tx.exec('set local role anon'); await tx.query('select public.get_verification($1)',[ids.otp]); }), /permission denied/);
});

test('unverified account cannot list members, create profile, or send requests', async () => {
  assert.equal((await asUser(ids.unverified,tx=>tx.query('select * from public.member_profiles'))).rows.length,0);
  await assert.rejects(asUser(ids.unverified,tx=>tx.query('insert into public.profiles(id,name) values($1,$2)',[ids.unverified,'No verification'])), /row-level security/);
  assert.equal((await memberRpc(ids.unverified,'public.send_connection($1)',[ids.a])).code,'VERIFICATION_REQUIRED');
  assert.equal((await serviceRpc('public.confirm_signup_membership($1,$2)',[ids.unverified,'unverified@nust.edu.pk'])).code,'EMAIL_NOT_VERIFIED');
});

test('member cannot forge membership, read private challenges, or call service-only RPC', async () => {
  await assert.rejects(asUser(ids.a,tx=>tx.query('insert into public.memberships(user_id,institutional_email,domain) values($1,$2,$3)',[ids.unverified,'unverified@nust.edu.pk','nust.edu.pk'])),/permission denied/);
  await assert.rejects(asUser(ids.a,tx=>tx.query('select * from private.verification_challenges')),/permission denied/);
  await assert.rejects(asUser(ids.a,tx=>tx.query('select public.confirm_signup_membership($1,$2)',[ids.unverified,'unverified@nust.edu.pk'])),/permission denied/);
  await assert.rejects(asUser(ids.a,tx=>tx.query('select public.rate_limit($1,2,60)',['forged'])),/permission denied/);
});

test('member directory omits private email and ownership is enforced by RLS', async () => {
  const visible = await asUser(ids.a,tx=>tx.query<Record<string,unknown>>('select * from public.member_profiles'));
  assert.equal(visible.rows.length,3);
  assert.ok(visible.rows.every(row=>!('institutional_email' in row) && !('email' in row)));
  assert.equal(visible.rows[0].institution_name,'National University of Sciences and Technology');
  const privateRows=await asUser(ids.a,tx=>tx.query<{user_id:string}>('select user_id from public.memberships'));
  assert.deepEqual(privateRows.rows.map(row=>row.user_id),[ids.a]);
  const changed=await asUser(ids.a,tx=>tx.query('update public.profiles set name=$1 where id=$2 returning id',['Attacker edit',ids.b]));
  assert.equal(changed.rows.length,0);
  await assert.rejects(asUser(ids.a,tx=>tx.query('update public.profiles set id=$1 where id=$2',[ids.otp,ids.a])),/permission denied/);
  await assert.rejects(asUser(ids.a,tx=>tx.query('update public.profiles set skills=$1 where id=$2',[['x'.repeat(41)],ids.a])),/Profile tags/);
});

test('canonical pairs reject self-requests and preserve duplicates/crossed pending requests', async () => {
  assert.equal((await memberRpc(ids.a,'public.send_connection($1)',[ids.a])).code,'INVALID_RECIPIENT');
  const first=await memberRpc(ids.a,'public.send_connection($1)',[ids.b]);
  assert.equal(first.connection?.status,'pending');
  const repeat=await memberRpc(ids.a,'public.send_connection($1)',[ids.b]);
  const crossed=await memberRpc(ids.b,'public.send_connection($1)',[ids.a]);
  assert.equal(repeat.connection?.id,first.connection?.id);
  assert.equal(crossed.connection?.id,first.connection?.id);
  assert.equal(crossed.connection?.status,'pending');
  assert.equal(crossed.connection?.sender_id,ids.a);
  const count=await db.query<{count:number}>('select count(*)::int as count from public.connections');
  assert.equal(count.rows[0].count,1);
  await assert.rejects(asUser(ids.a,tx=>tx.query('insert into public.connections(user_low,user_high,sender_id,recipient_id,status) values($1,$2,$1,$2,$3)',[ids.a,ids.c,'accepted'])),/permission denied/);
});

test('only recipient accepts; third parties cannot read or mutate a connection', async () => {
  const pending=await memberRpc(ids.a,'public.send_connection($1)',[ids.b]);
  const id=pending.connection!.id;
  assert.equal((await memberRpc(ids.a,'public.update_connection($1,$2)',[id,'accept'])).code,'INVALID_TRANSITION');
  assert.equal((await memberRpc(ids.c,'public.update_connection($1,$2)',[id,'accept'])).code,'CONNECTION_NOT_FOUND');
  assert.equal((await asUser(ids.c,tx=>tx.query('select * from public.connections'))).rows.length,0);
  const accepted=await memberRpc(ids.b,'public.update_connection($1,$2)',[id,'accept']);
  assert.equal(accepted.connection?.status,'accepted');
  await assert.rejects(asUser(ids.a,tx=>tx.query("update public.connections set status='accepted' where id=$1",[id])),/permission denied/);
});

test('hidden profiles are excluded from discovery except existing request/connection counterparts', async () => {
  await asUser(ids.b,tx=>tx.query('update public.profiles set discoverable=false where id=$1',[ids.b]));
  assert.equal((await asUser(ids.a,tx=>tx.query('select id from public.member_profiles where id=$1',[ids.b]))).rows.length,1);
  assert.equal((await asUser(ids.c,tx=>tx.query('select id from public.member_profiles where id=$1',[ids.b]))).rows.length,0);
  assert.equal((await memberRpc(ids.c,'public.send_connection($1)',[ids.b])).code,'MEMBER_UNAVAILABLE');
  await asUser(ids.b,tx=>tx.query('update public.profiles set discoverable=true where id=$1',[ids.b]));
});

test('decline is recipient-only and applies a shared cooldown', async () => {
  const pending=await memberRpc(ids.a,'public.send_connection($1)',[ids.c]);
  assert.equal((await memberRpc(ids.a,'public.update_connection($1,$2)',[pending.connection!.id,'decline'])).code,'INVALID_TRANSITION');
  assert.equal((await memberRpc(ids.c,'public.update_connection($1,$2)',[pending.connection!.id,'decline'])).connection?.status,'declined');
  assert.equal((await memberRpc(ids.a,'public.send_connection($1)',[ids.c])).code,'REQUEST_COOLDOWN');
  assert.equal((await memberRpc(ids.c,'public.send_connection($1)',[ids.a])).code,'REQUEST_COOLDOWN');
});

test('blocking hides both profiles and requests, removes connection, and cannot be undone by the target', async () => {
  assert.equal((await memberRpc(ids.a,'public.block_member($1)',[ids.b])).ok,true);
  assert.equal((await asUser(ids.a,tx=>tx.query('select id from public.member_profiles where id=$1',[ids.b]))).rows.length,0);
  assert.equal((await asUser(ids.b,tx=>tx.query('select id from public.member_profiles where id=$1',[ids.a]))).rows.length,0);
  assert.equal((await memberRpc(ids.b,'public.send_connection($1)',[ids.a])).code,'MEMBER_UNAVAILABLE');
  await memberRpc(ids.b,'public.unblock_member($1)',[ids.a]);
  assert.equal((await memberRpc(ids.b,'public.send_connection($1)',[ids.a])).code,'MEMBER_UNAVAILABLE');
  const stored=await db.query<{status:string}>('select status from public.connections where user_low=$1 and user_high=$2',[ids.a,ids.b]);
  assert.equal(stored.rows[0].status,'removed');
});

test('institution verification accepts any .edu domain and rejects lookalike or consumer addresses', async () => {
  for(const email of ['person@gmail.com','person@nust.edu.pk.attacker.test','person@university.edu.attacker.test']) {
    assert.equal((await serviceRpc('public.begin_verification($1,$2,$3,$4)',[ids.otp,email,nonce,digest])).code,'INSTITUTION_NOT_APPROVED');
  }
  assert.equal((await serviceRpc('public.begin_verification($1,$2,$3,$4)',[ids.otp,'person@unknown.edu.pk',nonce,digest])).ok,true);
  await db.query("update private.verification_challenges set created_at=now()-interval '2 minutes' where user_id=$1",[ids.otp]);
  assert.equal((await serviceRpc('public.begin_verification($1,$2,$3,$4)',[ids.otp,'person@student.nust.edu.pk',nonce,digest])).ok,true);
  await db.query("update private.verification_challenges set created_at=now()-interval '2 minutes' where user_id=$1",[ids.otp]);
  assert.equal((await serviceRpc('public.begin_verification($1,$2,$3,$4)',[ids.otp,'person@mit.edu',nonce,digest])).ok,true);
  assert.equal((await serviceRpc('public.begin_verification($1,$2,$3,$4)',[ids.otp,'bad@@nust.edu.pk',nonce,digest])).code,'INVALID_EMAIL');
});

test('wrong OTP attempts commit, lock out after five, and never claim membership', async () => {
  await db.query("delete from private.rate_limits where key like 'otp:user:%' or key like 'otp:email:%'");
  await db.query('delete from private.verification_challenges where user_id=$1',[ids.otp]);
  assert.equal((await serviceRpc('public.begin_verification($1,$2,$3,$4)',[ids.otp,'student@nust.edu.pk',nonce,digest])).ok,true);
  assert.equal((await serviceRpc('public.begin_verification($1,$2,$3,$4)',[ids.otp,'changed@nust.edu.pk',nonce,digest])).code,'RESEND_COOLDOWN');
  for(let attempt=0;attempt<5;attempt++) assert.equal((await serviceRpc('public.finish_verification($1,$2)',[ids.otp,wrong])).code,'INVALID_CODE');
  assert.equal((await serviceRpc('public.finish_verification($1,$2)',[ids.otp,digest])).code,'TOO_MANY_ATTEMPTS');
  const state=await db.query<{attempts:number}>('select attempts from private.verification_challenges where user_id=$1',[ids.otp]);
  assert.equal(state.rows[0].attempts,5);
  assert.equal((await db.query('select * from public.memberships where user_id=$1',[ids.otp])).rows.length,0);
});

test('OTP is single-use and mailbox cannot be claimed by a second account', async () => {
  await db.query("update private.verification_challenges set created_at=now()-interval '2 minutes' where user_id=$1",[ids.otp]);
  const newNonce='10000000-0000-4000-8000-000000000002';
  assert.equal((await serviceRpc('public.begin_verification($1,$2,$3,$4)',[ids.otp,'Student@NUST.EDU.PK',newNonce,digest])).ok,true);
  assert.equal((await serviceRpc('public.finish_verification($1,$2)',[ids.otp,digest])).ok,true);
  assert.equal((await serviceRpc('public.finish_verification($1,$2)',[ids.otp,digest])).code,'NO_ACTIVE_CODE');
  assert.equal((await serviceRpc('public.begin_verification($1,$2,$3,$4)',[ids.conflict,'student@nust.edu.pk',nonce,digest])).ok,true);
  assert.equal((await serviceRpc('public.finish_verification($1,$2)',[ids.conflict,digest])).code,'MEMBERSHIP_CONFLICT');
  assert.equal((await db.query('select * from public.memberships where user_id=$1',[ids.conflict])).rows.length,0);
});

test('expired or invalidated challenges cannot complete membership', async () => {
  await serviceRpc('public.begin_verification($1,$2,$3,$4)',[ids.expired,'expired@lums.edu.pk',nonce,digest]);
  await db.query("update private.verification_challenges set expires_at=now()-interval '1 second' where user_id=$1",[ids.expired]);
  assert.equal((await serviceRpc('public.finish_verification($1,$2)',[ids.expired,digest])).code,'CODE_EXPIRED');
  await serviceRpc('public.begin_verification($1,$2,$3,$4)',[ids.disabled,'disabled@lums.edu.pk',nonce,digest]);
  await serviceRpc('public.invalidate_verification($1,$2)',[ids.disabled,nonce]);
  assert.equal((await serviceRpc('public.finish_verification($1,$2)',[ids.disabled,digest])).code,'NO_ACTIVE_CODE');
});

test('database rate limiter is shared and bounded', async () => {
  const results=[];
  for(let attempt=0;attempt<4;attempt++) {
    results.push(await service(async tx=>(await tx.query<{allowed:boolean}>('select public.rate_limit($1,2,60) as allowed',['test:limit'])).rows[0].allowed));
  }
  assert.deepEqual(results,[true,true,false,false]);
});

test('directory search respects membership and excludes the viewer', async () => {
  const results = await memberRpc(ids.unverified,'public.discover_people($1,$2,$3)',['','',1]);
  assert.deepEqual(results.people, []);
  const first = await memberRpc(ids.a,'public.discover_people($1,$2,$3)',['','',1]);
  assert.ok(Array.isArray(first.people));
  assert.ok(first.people.every((person: {id:string}) => person.id !== ids.a));
  const byUsername = await memberRpc(ids.a,'public.discover_people($1,$2,$3)',['member_c','',1]);
  const usernamePeople=byUsername.people as {id:string;match_reasons:string[]}[];
  assert.ok(usernamePeople.some(person => person.id === ids.c));
  const c=usernamePeople.find(person => person.id === ids.c)!;
  assert.ok(c.match_reasons.includes('You share a university'));
});

test('members can follow visible peers, and only the follower can unfollow', async () => {
  await asUser(ids.a, tx => tx.query('insert into public.follows(follower_id,followed_id) values($1,$2)',[ids.a,ids.c]));
  assert.equal((await asUser(ids.a,tx=>tx.query('select followed_id from public.follows where follower_id=$1',[ids.a]))).rows.length,1);
  assert.equal((await asUser(ids.c,tx=>tx.query('select follower_id from public.follows where followed_id=$1',[ids.c]))).rows.length,1);
  assert.equal((await asUser(ids.b,tx=>tx.query('select follower_id from public.follows'))).rows.length,0);
  await asUser(ids.c,tx=>tx.query('delete from public.follows where follower_id=$1 and followed_id=$2',[ids.a,ids.c]));
  assert.equal(await service(async tx=>(await tx.query('select follower_id from public.follows where follower_id=$1 and followed_id=$2',[ids.a,ids.c])).rows.length),1);
  await asUser(ids.a,tx=>tx.query('delete from public.follows where follower_id=$1 and followed_id=$2',[ids.a,ids.c]));
  assert.equal(await service(async tx=>(await tx.query('select follower_id from public.follows where follower_id=$1 and followed_id=$2',[ids.a,ids.c])).rows.length),0);
  await assert.rejects(asUser(ids.a,tx=>tx.query('insert into public.follows(follower_id,followed_id) values($1,$1)',[ids.a])),/follows_no_self|row-level security/);
  await assert.rejects(asUser(ids.unverified,tx=>tx.query('insert into public.follows(follower_id,followed_id) values($1,$2)',[ids.unverified,ids.b])),/row-level security/);
});

test('workspace posts stay within verified members and authors own edits', async () => {
  const created=await asUser(ids.c,tx=>tx.query<{id:string}>("insert into public.posts(author_id,body) values($1,'A small build update') returning id",[ids.c]));
  const postId=created.rows[0].id;
  assert.equal((await asUser(ids.b,tx=>tx.query('select id from public.posts where id=$1',[postId]))).rows.length,1);
  assert.equal((await asUser(ids.unverified,tx=>tx.query('select id from public.posts where id=$1',[postId]))).rows.length,0);
  assert.equal((await asUser(ids.b,tx=>tx.query('update public.posts set body=$1 where id=$2 returning id',['changed',postId]))).rows.length,0);
  await asUser(ids.b,tx=>tx.query('insert into public.post_likes(post_id,user_id) values($1,$2)',[postId,ids.b]));
  assert.equal((await asUser(ids.a,tx=>tx.query<{user_id:string}>('select user_id from public.post_likes where post_id=$1',[postId]))).rows[0].user_id,ids.b);
  await assert.rejects(asUser(ids.b,tx=>tx.query('insert into public.comments(post_id,author_id,body) values($1,$2,$3)',[postId,ids.c,'forged author'])),/row-level security/);
});

test('pitches are visible only to their applicant and request owner', async () => {
  const request=await asUser(ids.c,tx=>tx.query<{id:string}>("insert into public.collaboration_requests(owner_id,kind,title,idea) values($1,'project','Build together','A longer project idea') returning id",[ids.c]));
  const pitch=await asUser(ids.b,tx=>tx.query<{id:string}>("insert into public.pitches(request_id,applicant_id,pitch) values($1,$2,'I can help with the design') returning id",[request.rows[0].id,ids.b]));
  assert.equal((await asUser(ids.a,tx=>tx.query('select id from public.pitches where id=$1',[pitch.rows[0].id]))).rows.length,0);
  assert.equal((await asUser(ids.b,tx=>tx.query('select id from public.pitches where id=$1',[pitch.rows[0].id]))).rows.length,1);
  assert.equal((await asUser(ids.c,tx=>tx.query('select id from public.pitches where id=$1',[pitch.rows[0].id]))).rows.length,1);
  await assert.rejects(asUser(ids.b,tx=>tx.query("update public.pitches set status='accepted' where id=$1",[pitch.rows[0].id])),/permission denied/);
});

test('chat messages are visible only to conversation members and member identity cannot be forged', async () => {
  const created=await service(async tx=>{const conversation=await tx.query<{id:string}>("insert into public.conversations(kind) values('direct') returning id");const id=conversation.rows[0].id;await tx.query('insert into public.conversation_members(conversation_id,user_id) values($1,$2),($1,$3)',[id,ids.a,ids.b]);return id;});
  const message=await asUser(ids.a,tx=>tx.query<{id:string}>('insert into public.messages(conversation_id,sender_id,body) values($1,$2,$3) returning id',[created,ids.a,'hello from the club']));
  assert.equal((await asUser(ids.b,tx=>tx.query('select id from public.messages where id=$1',[message.rows[0].id]))).rows.length,1);
  assert.equal((await asUser(ids.c,tx=>tx.query('select id from public.messages where id=$1',[message.rows[0].id]))).rows.length,0);
  await assert.rejects(asUser(ids.c,tx=>tx.query('insert into public.messages(conversation_id,sender_id,body) values($1,$2,$3)',[created,ids.c,'trying to join'])),/row-level security/);
});

test('new verification requests reactivate valid .edu.pk domains', async () => {
  await db.query("update public.institutions set active=false where domain='nust.edu.pk'");
  const visible=await asUser(ids.a,tx=>tx.query<{id:string}>('select id from public.member_profiles'));
  assert.deepEqual(visible.rows.map(row=>row.id),[ids.a]);
  assert.equal((await memberRpc(ids.a,'public.send_connection($1)',[ids.c])).code,'VERIFICATION_REQUIRED');
  assert.equal((await asUser(ids.a,tx=>tx.query('update public.profiles set headline=$1 where id=$2 returning id',['Revoked user write',ids.a]))).rows.length,0);
  assert.equal((await serviceRpc('public.confirm_signup_membership($1,$2)',[ids.a,'a@nust.edu.pk'])).ok,true);
});
