import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { readConfig, type Config } from './config.js';
import { sessionClient, serviceClient } from './supabase.js';
import { avatarType, digest, emailSchema, generateOtp, institutionalDomain, passwordSchema, profileSchema, signTicket, verifyTicket } from './security.js';
import { sendInstitutionCode } from './email.js';

type AppEnv = { Variables: { config: Config; db: SupabaseClient; admin: SupabaseClient; user: User } };
type Row = Record<string, any>;
class HttpError extends Error {
  constructor(public status: number, message: string, public code = 'REQUEST_FAILED') { super(message); }
}
const fail = (status: number, message: string, code?: string): never => { throw new HttpError(status, message, code); };
async function body<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  if (!c.req.header('Content-Type')?.startsWith('application/json')) fail(415, 'Send JSON for this action.');
  let input: unknown;
  try { input = await c.req.json(); } catch { fail(400, 'This request could not be read.'); }
  const result = schema.safeParse(input);
  if (!result.success) fail(400, result.error.issues[0]?.message || 'Check the form and try again.', 'INVALID_INPUT');
  return result.data as T;
}
function checked<T>(result: { data: T; error: any }): T {
  if (result.error) fail(503, 'Campus Club is temporarily unavailable. Please try again.', 'SERVICE_UNAVAILABLE');
  return result.data;
}
function rpcResult(result: Row | null) {
  if (result?.ok) return result;
  const aliases: Record<string, string> = { RESEND_COOLDOWN: 'COOLDOWN', CODE_EXPIRED: 'EXPIRED', NO_ACTIVE_CODE: 'EXPIRED', INSTITUTION_NOT_APPROVED: 'DOMAIN_NOT_ALLOWED', MEMBERSHIP_CONFLICT: 'EMAIL_IN_USE', VERIFICATION_REQUIRED: 'INSTITUTION_REQUIRED', INVALID_RECIPIENT: 'NOT_FOUND', MEMBER_UNAVAILABLE: 'NOT_FOUND', REQUEST_COOLDOWN: 'COOLDOWN', CONNECTION_NOT_FOUND: 'NOT_FOUND', INVALID_TRANSITION: 'FORBIDDEN', ATTEMPTS_EXHAUSTED: 'TOO_MANY_ATTEMPTS' };
  const code = aliases[result?.code] || result?.code || 'REQUEST_FAILED';
  const messages: Record<string, string> = {
    INSTITUTION_REQUIRED: 'Verify your institution email first.', PROFILE_REQUIRED: 'Finish your profile first.',
    DOMAIN_NOT_ALLOWED: 'Use a university email ending in .edu or an .edu country domain.', EMAIL_IN_USE: 'This institution email is already linked to an account.',
    COOLDOWN: 'Please wait before trying again.', RATE_LIMITED: 'You’ve reached the limit for now. Please try later.',
    INVALID_CODE: 'That code is incorrect or expired.', EXPIRED: 'That code has expired. Request a new one.',
    TOO_MANY_ATTEMPTS: 'Too many attempts. Request a new code.', NOT_FOUND: 'This request is no longer available.',
    FORBIDDEN: 'You cannot make this change.', SELF_REQUEST: 'Choose another member to connect with.',
    BLOCKED: 'This connection is not available.', ALREADY_VERIFIED: 'Your institution email is already verified.',
  };
  const status = ['COOLDOWN', 'RATE_LIMITED', 'TOO_MANY_ATTEMPTS'].includes(code) ? 429 : ['FORBIDDEN', 'INSTITUTION_REQUIRED', 'PROFILE_REQUIRED'].includes(code) ? 403 : code === 'NOT_FOUND' ? 404 : 400;
  return fail(status, messages[code] || 'This action is not available. Please refresh and try again.', code);
}
async function rate(admin: SupabaseClient, key: string, maximum: number, seconds: number) {
  const allowed = checked(await admin.rpc('rate_limit', { p_key: key, p_max: maximum, p_window_seconds: seconds }));
  if (!allowed) fail(429, 'Too many attempts. Please wait and try again.', 'RATE_LIMITED');
}
async function institution(admin: SupabaseClient, email: string) {
  const domain = institutionalDomain(email);
  if (!domain) return fail(400, 'Use a university email ending in .edu or an .edu country domain.', 'DOMAIN_NOT_ALLOWED');
  const country = domain.endsWith('.edu.pk') ? 'PK' : 'ZZ';
  checked(await admin.from('institutions').upsert({ domain, name: domain, country, source_url: `https://${domain}` }, { onConflict: 'domain', ignoreDuplicates: true }));
  const result = checked(await admin.from('institutions').select('domain,name,country').eq('domain', domain).single());
  return result;
}
async function getUser(c: Context<AppEnv>): Promise<User> {
  const { data, error } = await c.get('db').auth.getUser();
  if (error || !data.user) return fail(401, 'Log in to continue.', 'UNAUTHENTICATED');
  return data.user;
}
async function member(c: Context<AppEnv>, requireProfile = true) {
  const user = await getUser(c);
  const db = c.get('db');
  const membership = checked(await db.from('memberships').select('institutional_email,domain,verified_at').eq('user_id', user.id).maybeSingle());
  if (!membership) return fail(403, 'Verify your Pakistani institution email to continue.', 'INSTITUTION_REQUIRED');
  const inst = await institution(c.get('admin'), membership.institutional_email);
  const profile = checked(await db.from('member_profiles').select('*').eq('id', user.id).maybeSingle());
  if (requireProfile && !profile) return fail(403, 'Finish your profile to continue.', 'PROFILE_REQUIRED');
  return { user, membership, institution: inst, profile };
}
async function publicProfile(row: Row, db: SupabaseClient) {
  let avatarUrl: string | null = null;
  if (row.avatar_path) {
    const result = await db.storage.from('avatars').createSignedUrl(row.avatar_path, 300);
    avatarUrl = result.data?.signedUrl ?? null;
  }
  return {
    id: row.id, name: row.name, role: row.role, headline: row.headline, bio: row.bio,
    skills: row.skills, interests: row.interests, lookingFor: row.looking_for,
    availability: row.availability, discoverable: row.discoverable,
    institutionName: row.institution_name, avatarUrl,
  };
}

export function createApp(configProvider: () => Config | null = readConfig) {
  const app = new Hono<AppEnv>();
  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store, max-age=0');
    c.header('Pragma', 'no-cache');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Frame-Options', 'DENY');
    await next();
  });
  app.use('/api/*', bodyLimit({ maxSize: 2 * 1024 * 1024 + 8192, onError: c => c.json({ error: 'Choose an image smaller than 2 MB.' }, 413) }));

  app.get('/api/config', async c => {
    const config = configProvider();
    if (!config) return c.json({ ready: false, googleEnabled: false, universityEmailRule: '.edu or .edu.<country>' });
    const result = await serviceClient(config).from('institutions').select('domain').eq('active', true).limit(1);
    return c.json({ ready: !result.error, googleEnabled: !result.error && config.GOOGLE_AUTH_ENABLED === 'true', universityEmailRule: '.edu or .edu.<country>' });
  });
  app.use('/api/*', async (c, next) => {
    const config = configProvider();
    if (!config) return c.json({ error: 'Member accounts are opening soon. Please check back shortly.', code: 'NOT_CONFIGURED' }, 503);
    if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) && c.req.header('Origin') !== config.APP_URL) {
      return c.json({ error: 'Open Campus Club in your browser to continue.', code: 'INVALID_ORIGIN' }, 403);
    }
    if (c.req.method === 'OPTIONS') return c.body(null, 405);
    c.set('config', config); c.set('db', sessionClient(c, config)); c.set('admin', serviceClient(config));
    const ip = process.env.VERCEL ? c.req.header('x-vercel-forwarded-for') || 'unknown' : c.req.header('x-campus-client-ip') || 'local';
    await rate(c.get('admin'), digest(config.OTP_SECRET, 'ip', ip), 120, 60);
    await next();
  });

  app.post('/api/auth/sign-up/email', async c => {
    const input = await body(c, z.object({ name: z.string().trim().min(2).max(80), email: emailSchema, password: passwordSchema }));
    await institution(c.get('admin'), input.email);
    await rate(c.get('admin'), digest(c.get('config').OTP_SECRET, 'signup', input.email), 10, 3600);
    const { data, error } = await c.get('db').auth.signUp({
      email: input.email,
      password: input.password,
      options: {
        data: { name: input.name },
        emailRedirectTo: `${c.get('config').APP_URL}/api/auth/callback`,
      },
    });
    if (error) {
      const authCode = error.code || 'signup_failed';
      console.error('Supabase email signup rejected', { code: authCode, status: error.status });
      if (authCode === 'user_already_exists') fail(409, 'An account may already use this email. Try logging in or resetting its password.', 'ACCOUNT_EXISTS');
      if (authCode.includes('rate_limit') || authCode.includes('over_email_send_rate_limit')) fail(429, 'Too many signup or email attempts. Wait a little and try again.', 'RATE_LIMITED');
      if (authCode.includes('email_provider_disabled') || authCode.includes('smtp')) fail(503, 'Supabase email delivery is not available right now. Check the project’s email settings.', 'EMAIL_DELIVERY_FAILED');
      fail(400, 'Supabase could not start signup. Check Supabase Authentication logs for the reason.', 'SIGNUP_FAILED');
    }
    // Confirmation must stay enabled in Supabase. Never silently accept an unverified signup.
    if (data.session) {
      await c.get('db').auth.signOut();
      fail(503, 'Sign-up is temporarily unavailable. Please try again later.', 'CONFIRMATION_REQUIRED');
    }
    return c.json({ ok: true, needsVerification: true });
  });
  app.post('/api/auth/sign-in/email', async c => {
    const input = await body(c, z.object({ email: emailSchema, password: z.string().min(1).max(128) }));
    await rate(c.get('admin'), digest(c.get('config').OTP_SECRET, 'login', input.email), 10, 900);
    const { data, error } = await c.get('db').auth.signInWithPassword(input);
    if (error || !data.user) fail(401, 'Email or password is incorrect, or your email still needs verification.', 'LOGIN_FAILED');
    return c.json({ user: { id: data.user!.id, name: data.user!.user_metadata?.name ?? '', email: data.user!.email } });
  });
  app.post('/api/auth/sign-in/google', async c => {
    const config = c.get('config');
    if (config.GOOGLE_AUTH_ENABLED !== 'true') fail(503, 'Google sign-in is not available yet. Please use email.', 'GOOGLE_UNAVAILABLE');
    const { data, error } = await c.get('db').auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${config.APP_URL}/api/auth/callback`, skipBrowserRedirect: true, scopes: 'email profile', queryParams: { prompt: 'select_account' } } });
    if (error || !data.url) fail(503, 'Could not start Google sign-in. Please try again.');
    return c.json({ url: data.url });
  });
  app.get('/api/auth/callback', async c => {
    const code = c.req.query('code');
    if (!code || code.length > 4096) return c.redirect('/login/?error=oauth');
    const { error } = await c.get('db').auth.exchangeCodeForSession(code);
    return c.redirect(error ? '/login/?error=oauth' : '/verify/');
  });
  app.get('/api/auth/session', async c => {
    const { data } = await c.get('db').auth.getUser();
    return c.json(data.user ? { user: { id: data.user.id, name: data.user.user_metadata?.name ?? '', email: data.user.email } } : null);
  });
  app.post('/api/auth/sign-out', async c => {
    const { error } = await c.get('db').auth.signOut({ scope: 'local' }); deleteCookie(c, 'cc-recovery', { path: '/' });
    if (error) fail(503, 'You’ve been signed out on this browser, but we couldn’t close the server session. Please try again shortly.');
    return c.json({ ok: true });
  });
  app.post('/api/auth/request-password-reset', async c => {
    const { email } = await body(c, z.object({ email: emailSchema }));
    await rate(c.get('admin'), digest(c.get('config').OTP_SECRET, 'recovery', email), 3, 3600);
    const { error } = await c.get('db').auth.resetPasswordForEmail(email, { redirectTo: `${c.get('config').APP_URL}/reset/` });
    if (error && (error.status === undefined || error.status >= 500)) fail(503, 'We couldn’t send a reset email right now. Please try again shortly.');
    if (error?.status === 429) fail(429, 'Please wait before requesting another reset email.', 'RATE_LIMITED');
    // Same response for unknown and existing addresses.
    return c.json({ ok: true });
  });
  app.get('/api/auth/recovery', async c => {
    const token = c.req.query('token_hash');
    if (!token || token.length > 512) return c.redirect('/reset/?error=expired');
    const { data, error } = await c.get('db').auth.verifyOtp({ token_hash: token, type: 'recovery' });
    if (error || !data.user || !data.session) return c.redirect('/reset/?error=expired');
    setCookie(c, 'cc-recovery', signTicket(c.get('config').OTP_SECRET, data.user.id, data.session.access_token), { httpOnly: true, secure: c.get('config').APP_URL.startsWith('https:'), sameSite: 'lax', path: '/', maxAge: 600 });
    return c.redirect('/reset/?recovery=1');
  });
  app.post('/api/auth/reset-password', async c => {
    const { newPassword } = await body(c, z.object({ newPassword: passwordSchema }));
    const user = await getUser(c);
    const { data } = await c.get('db').auth.getSession();
    const ticket = getCookie(c, 'cc-recovery') || '';
    if (!data.session || !verifyTicket(c.get('config').OTP_SECRET, ticket, user.id, data.session.access_token)) fail(403, 'Request a fresh password-reset email to continue.', 'RECOVERY_REQUIRED');
    const { error } = await c.get('db').auth.updateUser({ password: newPassword });
    if (error) fail(400, 'Could not change your password. Try a different password or request a fresh link.');
    const revoked = await c.get('db').auth.signOut({ scope: 'global' }); deleteCookie(c, 'cc-recovery', { path: '/' });
    if (revoked.error) {
      await c.get('db').auth.signOut({ scope: 'local' });
      fail(503, 'Your password changed, but other sessions could not be closed. Log in again and change your password once more to retry closing them.', 'SESSION_REVOCATION_FAILED');
    }
    return c.json({ ok: true });
  });

  app.get('/api/me', async c => {
    const user = await getUser(c), db = c.get('db');
    const membership = checked(await db.from('memberships').select('institutional_email,domain,verified_at').eq('user_id', user.id).maybeSingle());
    const inst = membership ? checked(await db.from('institutions').select('name').eq('domain', membership.domain).eq('active', true).eq('country', 'PK').maybeSingle()) : null;
    const profile = inst ? checked(await db.from('member_profiles').select('*').eq('id', user.id).maybeSingle()) : null;
    return c.json({ user: { id: user.id, name: user.user_metadata?.name ?? user.user_metadata?.full_name ?? '', email: user.email }, membership: inst && membership ? { institutionName: inst.name, institutionEmail: membership.institutional_email, verifiedAt: membership.verified_at } : null, profile: profile ? await publicProfile(profile, db) : null, complete: Boolean(inst && profile) });
  });
  app.post('/api/verification/send', async c => {
    const { email } = await body(c, z.object({ email: emailSchema }));
    const admin = c.get('admin'), config = c.get('config');
    await institution(admin, email);
    await rate(admin, digest(config.OTP_SECRET, 'send-hour', email), 5, 3600);
    await rate(admin, digest(config.OTP_SECRET, 'send-cooldown', email), 1, 60);
    const { data } = await c.get('db').auth.getUser();
    if (!data.user) {
      // Generic response avoids revealing whether an account exists.
      const resend = await c.get('db').auth.resend({
        type: 'signup',
        email,
        options: { emailRedirectTo: `${config.APP_URL}/api/auth/callback` },
      });
      if (resend.error && (resend.error.status === undefined || resend.error.status >= 500)) fail(503, 'We couldn’t send your confirmation email right now. Please try again shortly.', 'EMAIL_DELIVERY_FAILED');
      if (resend.error?.status === 429) fail(429, 'Please wait before requesting another confirmation email.', 'RATE_LIMITED');
      return c.json({ ok: true, retryAfter: 60 });
    }
    const nonce = randomUUID(), code = generateOtp();
    const codeHash = digest(config.OTP_SECRET, 'institution', data.user.id, email, nonce, code);
    rpcResult(checked(await admin.rpc('begin_verification', { p_user_id: data.user.id, p_email: email, p_nonce: nonce, p_code_hash: codeHash })));
    try { await sendInstitutionCode(config, email, code, nonce); }
    catch {
      await admin.rpc('invalidate_verification', { p_user_id: data.user.id, p_nonce: nonce });
      fail(503, 'We couldn’t send your code. Please try again shortly.', 'EMAIL_DELIVERY_FAILED');
    }
    return c.json({ ok: true, retryAfter: 60 });
  });
  app.post('/api/verification/confirm', async c => {
    const input = await body(c, z.object({ code: z.string().regex(/^\d{6,8}$/, 'Enter the code from your email.'), email: emailSchema.optional() }));
    const db = c.get('db'), admin = c.get('admin'), config = c.get('config');
    const { data } = await db.auth.getUser();
    if (!data.user) {
      if (!input.email) fail(401, 'Enter your signup email to continue.');
      const email = input.email!;
      await institution(admin, email);
      await rate(admin, digest(config.OTP_SECRET, 'signup-verify', email), 5, 600);
      const verified = await db.auth.verifyOtp({ email, token: input.code, type: 'email' });
      if (verified.error || !verified.data.user?.email_confirmed_at || verified.data.user.email?.toLowerCase() !== email) fail(400, 'That code is incorrect or expired.', 'INVALID_CODE');
      rpcResult(checked(await admin.rpc('confirm_signup_membership', { p_user_id: verified.data.user!.id, p_email: email })));
    } else {
      const challenge = checked(await admin.rpc('get_verification', { p_user_id: data.user.id }));
      if (!challenge) fail(400, 'Request a new verification code.', 'EXPIRED');
      const codeHash = digest(config.OTP_SECRET, 'institution', data.user.id, challenge.email, challenge.nonce, input.code);
      rpcResult(checked(await admin.rpc('finish_verification', { p_user_id: data.user.id, p_code_hash: codeHash })));
    }
    return c.json({ ok: true });
  });
  app.put('/api/profile', async c => {
    const { user, profile: existing } = await member(c, false), profile = await body(c, profileSchema);
    const row = { name: profile.name, role: profile.role, headline: profile.headline, bio: profile.bio, skills: profile.skills, interests: profile.interests, looking_for: profile.lookingFor, availability: profile.availability, discoverable: profile.discoverable };
    checked(existing ? await c.get('db').from('profiles').update(row).eq('id', user.id) : await c.get('db').from('profiles').insert({ id: user.id, ...row }));
    const result = checked(await c.get('db').from('member_profiles').select('*').eq('id', user.id).single());
    return c.json({ profile: await publicProfile(result, c.get('db')) });
  });
  app.post('/api/profile/avatar', async c => {
    const { user, profile } = await member(c);
    const form = await c.req.formData(), file = form.get('file');
    if (!(file instanceof File) || file.size > 2 * 1024 * 1024 || file.size < 12) fail(400, 'Choose a PNG, JPEG, or WebP image under 2 MB.');
    const bytes = new Uint8Array(await (file as File).arrayBuffer()), type = avatarType(bytes);
    if (!type) fail(400, 'Choose a PNG, JPEG, or WebP image.');
    await rate(c.get('admin'), `avatar:${user.id}`, 10, 3600);
    const path = `${user.id}/${randomUUID()}.${type!.split('/')[1]}`;
    const db = c.get('db');
    checked(await db.storage.from('avatars').upload(path, bytes, { contentType: type!, cacheControl: '300', upsert: false }));
    const result = await db.from('profiles').update({ avatar_path: path }).eq('id', user.id);
    if (result.error) { await db.storage.from('avatars').remove([path]); fail(503, 'Could not save your image. Please try again.'); }
    if (profile.avatar_path) await db.storage.from('avatars').remove([profile.avatar_path]);
    const signed = checked(await db.storage.from('avatars').createSignedUrl(path, 300));
    return c.json({ avatarUrl: signed!.signedUrl });
  });
  app.get('/api/people', async c => {
    await member(c); const db = c.get('db');
    const params = z.object({ q: z.string().max(80).default(''), role: z.enum(['', 'all', 'developer', 'designer', 'marketer', 'entrepreneur', 'exploring']).default(''), page: z.coerce.number().int().min(1).max(10000).default(1) }).safeParse(c.req.query());
    if (!params.success) fail(400, 'Check your search filters.');
    const { q, role, page } = params.data!;
    const matches = checked(await db.rpc('discover_people', { p_q: q, p_role: role, p_page: page }));
    const people = await Promise.all((matches.people as Row[]).map(async row => ({ ...await publicProfile(row, db), matchScore: row.match_score, matchReasons: row.match_reasons.length ? row.match_reasons.slice(0, 3) : ['A new perspective to explore'], connection: row.connection })));
    return c.json({ people, page, hasMore: matches.hasMore });
  });
  app.get('/api/connections', async c => {
    const { user } = await member(c), db = c.get('db');
    const tab = z.enum(['incoming', 'sent', 'accepted']).safeParse(c.req.query('tab') || 'incoming');
    if (!tab.success) fail(400, 'Choose a valid connection tab.');
    const parsedPage = z.coerce.number().int().min(1).max(10000).safeParse(c.req.query('page') || '1');
    if (!parsedPage.success) fail(400, 'Choose a valid page.');
    const page = parsedPage.data!;
    let query = db.from('connections').select('*').eq('status', tab.data === 'accepted' ? 'accepted' : 'pending').order('created_at', { ascending: false }).order('id').range((page - 1) * 20, page * 20);
    if (tab.data !== 'accepted') query = query.eq(tab.data === 'sent' ? 'sender_id' : 'recipient_id', user.id);
    const allRows = checked(await query) || [], rows = allRows.slice(0, 20), ids = rows.map(row => row.sender_id === user.id ? row.recipient_id : row.sender_id);
    const people = ids.length ? checked(await db.from('member_profiles').select('*').in('id', ids)) || [] : [];
    const profiles = new Map(people.map(row => [row.id, row]));
    const connections = await Promise.all(rows.filter(row => profiles.has(row.sender_id === user.id ? row.recipient_id : row.sender_id)).map(async row => ({ id: row.id, status: row.status, createdAt: row.created_at, person: await publicProfile(profiles.get(row.sender_id === user.id ? row.recipient_id : row.sender_id)!, db) })));
    return c.json({ connections, page, hasMore: allRows.length > 20 });
  });
  app.post('/api/connections', async c => {
    await member(c);
    const { recipientId } = await body(c, z.object({ recipientId: z.string().uuid() }));
    const result = rpcResult(checked(await c.get('db').rpc('send_connection', { p_recipient: recipientId })));
    return c.json({ connection: result.connection });
  });
  app.patch('/api/connections/:id', async c => {
    await member(c);
    const id = z.string().uuid().safeParse(c.req.param('id'));
    if (!id.success) fail(400, 'Invalid connection.');
    const { action } = await body(c, z.object({ action: z.enum(['accept', 'decline', 'cancel', 'remove']) }));
    rpcResult(checked(await c.get('db').rpc('update_connection', { p_connection_id: id.data, p_action: action })));
    return c.json({ ok: true });
  });
  app.post('/api/blocks', async c => {
    await member(c);
    const { userId } = await body(c, z.object({ userId: z.string().uuid() }));
    rpcResult(checked(await c.get('db').rpc('block_member', { p_target: userId })));
    return c.json({ ok: true });
  });
  app.delete('/api/blocks/:id', async c => {
    await member(c);
    const parsed = z.string().uuid().safeParse(c.req.param('id'));
    if (!parsed.success) fail(400, 'Invalid member.');
    rpcResult(checked(await c.get('db').rpc('unblock_member', { p_target: parsed.data })));
    return c.json({ ok: true });
  });
  app.notFound(c => c.json({ error: 'This endpoint does not exist.' }, 404));
  app.onError((error, c) => {
    if (error instanceof HttpError) return c.json({ error: error.message, code: error.code }, error.status as 400);
    const requestId = randomUUID();
    console.error(JSON.stringify({ event: 'api_error', requestId, path: new URL(c.req.url).pathname }));
    return c.json({ error: 'Something went wrong. Please try again.', requestId }, 500);
  });
  return app;
}

export const app = createApp();
