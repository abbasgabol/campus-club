-- Campus Club: institutional membership and community access.
-- Run as the database owner using Supabase SQL Editor or `pnpm db:migrate`.
begin;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated, service_role;

create table public.institutions (
  domain text primary key check (domain = lower(domain) and domain ~ '^[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.edu\.pk$' and domain not like '%..%'),
  name text not null check (char_length(name) between 2 and 180),
  country text not null default 'PK' check (country = 'PK'),
  source_url text not null check (source_url like 'https://%'),
  active boolean not null default true
);

insert into public.institutions (domain,name,country,source_url) values
('comsats.edu.pk','COMSATS University Islamabad','PK','https://ww2.comsats.edu.pk/lifeskills/Contact'),
('iba.edu.pk','Institute of Business Administration, Karachi','PK','https://www.iba.edu.pk/iba-phone-directory.php'),
('lums.edu.pk','Lahore University of Management Sciences','PK','https://www.lums.edu.pk/contact-us'),
('neduet.edu.pk','NED University of Engineering and Technology','PK','https://international.neduet.edu.pk/contact_us'),
('nu.edu.pk','FAST National University of Computer and Emerging Sciences','PK','https://www.nu.edu.pk/home/ContactUs'),
('nust.edu.pk','National University of Sciences and Technology','PK','https://igis.nust.edu.pk/contact/'),
('pu.edu.pk','University of the Punjab','PK','https://pu.edu.pk/page/show/contact-us.html'),
('uet.edu.pk','University of Engineering and Technology, Lahore','PK','https://civil.uet.edu.pk/contact-us/');

create table public.memberships (
  user_id uuid primary key references auth.users(id) on delete cascade,
  institutional_email text not null unique check (institutional_email = lower(btrim(institutional_email)) and institutional_email ~ '^[^[:space:]@]+@[^[:space:]@]+$' and char_length(institutional_email) <= 254),
  domain text not null references public.institutions(domain),
  verified_at timestamptz not null default now(),
  check (split_part(institutional_email,'@',2) = domain)
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 80),
  role text not null default 'exploring' check (role in ('developer','designer','marketer','entrepreneur','exploring')),
  headline text not null default '' check (char_length(headline) <= 160),
  bio text not null default '' check (char_length(bio) <= 1000),
  skills text[] not null default '{}' check (cardinality(skills) <= 12),
  interests text[] not null default '{}' check (cardinality(interests) <= 12),
  looking_for text[] not null default '{}' check (cardinality(looking_for) <= 12),
  availability integer not null default 5 check (availability between 0 and 40),
  discoverable boolean not null default true,
  avatar_path text check (avatar_path is null or (char_length(avatar_path) <= 250 and avatar_path like id::text || '/%')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.connections (
  id uuid primary key default gen_random_uuid(),
  user_low uuid not null references auth.users(id) on delete cascade,
  user_high uuid not null references auth.users(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted','declined','cancelled','removed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_low,user_high),
  check (user_low < user_high),
  check (sender_id <> recipient_id and least(sender_id,recipient_id) = user_low and greatest(sender_id,recipient_id) = user_high)
);
create index connections_sender on public.connections(sender_id,status);
create index connections_recipient on public.connections(recipient_id,status);

create table public.blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key(blocker_id,blocked_id),
  check (blocker_id <> blocked_id)
);
create index blocks_reverse on public.blocks(blocked_id,blocker_id);

create table private.verification_challenges (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  nonce uuid not null,
  code_hash text not null check (code_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz not null,
  attempts integer not null default 0 check (attempts between 0 and 5),
  created_at timestamptz not null default now(),
  consumed_at timestamptz
);
create table private.rate_limits (
  key text primary key,
  count integer not null,
  window_started timestamptz not null
);

alter table public.institutions enable row level security;
alter table public.memberships enable row level security;
alter table public.profiles enable row level security;
alter table public.connections enable row level security;
alter table public.blocks enable row level security;
alter table private.verification_challenges enable row level security;
alter table private.rate_limits enable row level security;

revoke all on public.institutions,public.memberships,public.profiles,public.connections,public.blocks from public,anon,authenticated;
revoke all on private.verification_challenges,private.rate_limits from public,anon,authenticated;
grant select on public.institutions to anon,authenticated;
grant select on public.memberships,public.profiles,public.connections,public.blocks to authenticated;
grant insert (id,name,role,headline,bio,skills,interests,looking_for,availability,discoverable,avatar_path) on public.profiles to authenticated;
grant update (name,role,headline,bio,skills,interests,looking_for,availability,discoverable,avatar_path) on public.profiles to authenticated;
grant all on public.institutions,public.memberships,public.profiles,public.connections,public.blocks,private.verification_challenges,private.rate_limits to service_role;

create function private.is_verified(p_user uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.memberships m join public.institutions i on i.domain=m.domain
    where m.user_id=p_user and m.verified_at is not null and i.active and i.country='PK' and i.domain like '%.edu.pk');
$$;
create function private.is_blocked(p_a uuid,p_b uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.blocks b where (b.blocker_id=p_a and b.blocked_id=p_b) or (b.blocker_id=p_b and b.blocked_id=p_a));
$$;
create function private.can_view_profile(p_target uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid()=p_target or (private.is_verified(auth.uid()) and private.is_verified(p_target)
    and not private.is_blocked(auth.uid(),p_target) and exists(select 1 from public.profiles p where p.id=p_target and
      (p.discoverable or exists(select 1 from public.connections c where c.user_low=least(auth.uid(),p_target) and c.user_high=greatest(auth.uid(),p_target) and c.status in ('pending','accepted')))));
$$;
create function private.institution_name(p_user uuid) returns text language sql stable security definer set search_path = '' as $$
  select i.name from public.memberships m join public.institutions i on i.domain=m.domain
    where m.user_id=p_user and i.active and i.country='PK' and private.can_view_profile(p_user);
$$;

create policy institutions_public on public.institutions for select to anon,authenticated using(active and country='PK');
create policy memberships_self on public.memberships for select to authenticated using(user_id=(select auth.uid()));
create policy profiles_visible on public.profiles for select to authenticated using(private.can_view_profile(id));
create policy profiles_insert_self on public.profiles for insert to authenticated with check(id=(select auth.uid()) and private.is_verified((select auth.uid())));
create policy profiles_update_self on public.profiles for update to authenticated using(id=(select auth.uid()) and private.is_verified((select auth.uid()))) with check(id=(select auth.uid()) and private.is_verified((select auth.uid())));
create policy connections_participants on public.connections for select to authenticated using(
  (sender_id=(select auth.uid()) or recipient_id=(select auth.uid())) and private.is_verified(sender_id) and private.is_verified(recipient_id) and not private.is_blocked(sender_id,recipient_id));
create policy blocks_self on public.blocks for select to authenticated using(blocker_id=(select auth.uid()));

create function private.validate_profile() returns trigger language plpgsql set search_path='' as $$
declare value text;
begin
  foreach value in array new.skills || new.interests || new.looking_for loop
    if value is null or char_length(btrim(value)) not between 1 and 40 then raise exception 'Profile tags must be between 1 and 40 characters'; end if;
  end loop;
  new.updated_at:=now();
  return new;
end;
$$;
create trigger validate_profile before insert or update on public.profiles for each row execute function private.validate_profile();

create view public.member_profiles with(security_invoker=true) as
select p.*,private.institution_name(p.id) as institution_name from public.profiles p;
revoke all on public.member_profiles from public,anon;
grant select on public.member_profiles to authenticated,service_role;

create function private.consume_rate(p_key text,p_max integer,p_window_seconds integer) returns boolean language plpgsql security definer set search_path='' as $$
declare used integer;
begin
  if p_key is null or char_length(p_key)>400 or p_max not between 1 and 10000 or p_window_seconds not between 1 and 86400 then return false; end if;
  insert into private.rate_limits(key,count,window_started) values(p_key,1,now())
  on conflict(key) do update set
    count=case when private.rate_limits.window_started <= now()-make_interval(secs=>p_window_seconds) then 1 else private.rate_limits.count+1 end,
    window_started=case when private.rate_limits.window_started <= now()-make_interval(secs=>p_window_seconds) then now() else private.rate_limits.window_started end
  returning count into used;
  return used<=p_max;
end;
$$;
create function public.rate_limit(p_key text,p_max integer,p_window_seconds integer) returns boolean language sql security definer set search_path='' as $$
  select private.consume_rate(p_key,p_max,p_window_seconds);
$$;

create function public.begin_verification(p_user_id uuid,p_email text,p_nonce uuid,p_code_hash text) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_email text:=lower(btrim(p_email)); v_domain text; v_previous private.verification_challenges; v_expiry timestamptz:=now()+interval '10 minutes';
begin
  perform pg_advisory_xact_lock(hashtextextended('verification:'||p_user_id::text,0));
  if not exists(select 1 from auth.users where id=p_user_id) then return jsonb_build_object('ok',false,'code','ACCOUNT_NOT_FOUND'); end if;
  if exists(select 1 from public.memberships where user_id=p_user_id) then return jsonb_build_object('ok',false,'code','ALREADY_VERIFIED'); end if;
  if v_email is null or char_length(v_email)>254 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+$' then return jsonb_build_object('ok',false,'code','INVALID_EMAIL'); end if;
  v_domain:=split_part(v_email,'@',2);
  if not exists(select 1 from public.institutions where domain=v_domain and active and country='PK') then return jsonb_build_object('ok',false,'code','INSTITUTION_NOT_APPROVED'); end if;
  if p_nonce is null or p_code_hash is null or p_code_hash !~ '^[a-f0-9]{64}$' then return jsonb_build_object('ok',false,'code','INVALID_CHALLENGE'); end if;
  select * into v_previous from private.verification_challenges where user_id=p_user_id for update;
  if v_previous.created_at>now()-interval '60 seconds' then return jsonb_build_object('ok',false,'code','RESEND_COOLDOWN'); end if;
  if not private.consume_rate('otp:user:'||p_user_id::text,5,3600) or not private.consume_rate('otp:email:'||v_email,5,3600) then return jsonb_build_object('ok',false,'code','RATE_LIMITED'); end if;
  insert into private.verification_challenges(user_id,email,nonce,code_hash,expires_at) values(p_user_id,v_email,p_nonce,p_code_hash,v_expiry)
  on conflict(user_id) do update set email=excluded.email,nonce=excluded.nonce,code_hash=excluded.code_hash,expires_at=excluded.expires_at,attempts=0,created_at=now(),consumed_at=null;
  return jsonb_build_object('ok',true,'email',v_email,'domain',v_domain,'expiresAt',v_expiry);
end;
$$;
create function public.get_verification(p_user_id uuid) returns jsonb language sql security definer set search_path='' as $$
  select jsonb_build_object('nonce',nonce,'email',email,'expiresAt',expires_at) from private.verification_challenges where user_id=p_user_id and consumed_at is null;
$$;
create function public.invalidate_verification(p_user_id uuid,p_nonce uuid) returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('verification:'||p_user_id::text,0));
  update private.verification_challenges set consumed_at=now() where user_id=p_user_id and nonce=p_nonce and consumed_at is null;
  return found;
end;
$$;
create function public.finish_verification(p_user_id uuid,p_code_hash text) returns jsonb language plpgsql security definer set search_path='' as $$
declare challenge private.verification_challenges; v_domain text; v_name text;
begin
  perform pg_advisory_xact_lock(hashtextextended('verification:'||p_user_id::text,0));
  select * into challenge from private.verification_challenges where user_id=p_user_id for update;
  if not found or challenge.consumed_at is not null then return jsonb_build_object('ok',false,'code','NO_ACTIVE_CODE'); end if;
  if challenge.expires_at<=now() then return jsonb_build_object('ok',false,'code','CODE_EXPIRED'); end if;
  if challenge.attempts>=5 then return jsonb_build_object('ok',false,'code','TOO_MANY_ATTEMPTS'); end if;
  update private.verification_challenges set attempts=attempts+1 where user_id=p_user_id;
  if p_code_hash is null or challenge.code_hash<>p_code_hash then return jsonb_build_object('ok',false,'code','INVALID_CODE'); end if;
  v_domain:=split_part(challenge.email,'@',2);
  select name into v_name from public.institutions where domain=v_domain and active and country='PK' for share;
  if not found then return jsonb_build_object('ok',false,'code','INSTITUTION_NOT_APPROVED'); end if;
  begin
    insert into public.memberships(user_id,institutional_email,domain) values(p_user_id,challenge.email,v_domain);
  exception when unique_violation then
    update private.verification_challenges set consumed_at=now() where user_id=p_user_id;
    return jsonb_build_object('ok',false,'code','MEMBERSHIP_CONFLICT');
  end;
  update private.verification_challenges set consumed_at=now() where user_id=p_user_id;
  return jsonb_build_object('ok',true,'institution',v_name);
end;
$$;
create function public.confirm_signup_membership(p_user_id uuid,p_email text) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_email text:=lower(btrim(p_email)); v_domain text; v_name text; v_existing public.memberships;
begin
  perform pg_advisory_xact_lock(hashtextextended('verification:'||p_user_id::text,0));
  if not exists(select 1 from auth.users where id=p_user_id and lower(email)=v_email and email_confirmed_at is not null) then return jsonb_build_object('ok',false,'code','EMAIL_NOT_VERIFIED'); end if;
  v_domain:=split_part(v_email,'@',2);
  select name into v_name from public.institutions where domain=v_domain and active and country='PK' for share;
  if not found then return jsonb_build_object('ok',false,'code','INSTITUTION_NOT_APPROVED'); end if;
  select * into v_existing from public.memberships where user_id=p_user_id;
  if found then
    if v_existing.institutional_email=v_email then return jsonb_build_object('ok',true,'institution',v_name); end if;
    return jsonb_build_object('ok',false,'code','MEMBERSHIP_CONFLICT');
  end if;
  begin
    insert into public.memberships(user_id,institutional_email,domain) values(p_user_id,v_email,v_domain);
  exception when unique_violation then return jsonb_build_object('ok',false,'code','MEMBERSHIP_CONFLICT');
  end;
  return jsonb_build_object('ok',true,'institution',v_name);
end;
$$;

create function public.send_connection(p_recipient uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); low_id uuid; high_id uuid; current_row public.connections;
begin
  if actor is null or not private.is_verified(actor) then return jsonb_build_object('ok',false,'code','VERIFICATION_REQUIRED'); end if;
  if p_recipient is null or actor=p_recipient then return jsonb_build_object('ok',false,'code','INVALID_RECIPIENT'); end if;
  low_id:=least(actor,p_recipient); high_id:=greatest(actor,p_recipient);
  perform pg_advisory_xact_lock(hashtextextended('connection:'||low_id::text||':'||high_id::text,0));
  if not private.is_verified(p_recipient) or private.is_blocked(actor,p_recipient) then return jsonb_build_object('ok',false,'code','MEMBER_UNAVAILABLE'); end if;
  if not exists(select 1 from public.profiles where id=actor) then return jsonb_build_object('ok',false,'code','PROFILE_REQUIRED'); end if;
  select * into current_row from public.connections where user_low=low_id and user_high=high_id for update;
  if found and current_row.status in ('pending','accepted') then return jsonb_build_object('ok',true,'connection',to_jsonb(current_row)); end if;
  if not exists(select 1 from public.profiles where id=p_recipient and discoverable) then return jsonb_build_object('ok',false,'code','MEMBER_UNAVAILABLE'); end if;
  if current_row.status in ('declined','cancelled','removed') and current_row.updated_at>now()-interval '1 day' then return jsonb_build_object('ok',false,'code','REQUEST_COOLDOWN'); end if;
  if not private.consume_rate('connections:'||actor::text,20,86400) then return jsonb_build_object('ok',false,'code','RATE_LIMITED'); end if;
  insert into public.connections(user_low,user_high,sender_id,recipient_id) values(low_id,high_id,actor,p_recipient)
  on conflict(user_low,user_high) do update set sender_id=excluded.sender_id,recipient_id=excluded.recipient_id,status='pending',created_at=now(),updated_at=now()
  returning * into current_row;
  return jsonb_build_object('ok',true,'connection',to_jsonb(current_row));
end;
$$;
create function public.update_connection(p_connection_id uuid,p_action text) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); current_row public.connections; next_status text;
begin
  if actor is null or not private.is_verified(actor) then return jsonb_build_object('ok',false,'code','VERIFICATION_REQUIRED'); end if;
  select * into current_row from public.connections where id=p_connection_id;
  if not found or actor not in (current_row.sender_id,current_row.recipient_id) then return jsonb_build_object('ok',false,'code','CONNECTION_NOT_FOUND'); end if;
  perform pg_advisory_xact_lock(hashtextextended('connection:'||current_row.user_low::text||':'||current_row.user_high::text,0));
  select * into current_row from public.connections where id=p_connection_id for update;
  if not private.is_verified(current_row.sender_id) or not private.is_verified(current_row.recipient_id) or private.is_blocked(current_row.sender_id,current_row.recipient_id) then return jsonb_build_object('ok',false,'code','MEMBER_UNAVAILABLE'); end if;
  if p_action='accept' and current_row.status='pending' and current_row.recipient_id=actor then next_status:='accepted';
  elsif p_action='decline' and current_row.status='pending' and current_row.recipient_id=actor then next_status:='declined';
  elsif p_action='cancel' and current_row.status='pending' and current_row.sender_id=actor then next_status:='cancelled';
  elsif p_action='remove' and current_row.status='accepted' then next_status:='removed';
  else return jsonb_build_object('ok',false,'code','INVALID_TRANSITION'); end if;
  update public.connections set status=next_status,updated_at=now() where id=p_connection_id returning * into current_row;
  return jsonb_build_object('ok',true,'connection',to_jsonb(current_row));
end;
$$;
create function public.block_member(p_target uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); low_id uuid; high_id uuid;
begin
  if actor is null or not private.is_verified(actor) then return jsonb_build_object('ok',false,'code','VERIFICATION_REQUIRED'); end if;
  if p_target is null or actor=p_target or not exists(select 1 from auth.users where id=p_target) then return jsonb_build_object('ok',false,'code','MEMBER_UNAVAILABLE'); end if;
  low_id:=least(actor,p_target); high_id:=greatest(actor,p_target);
  perform pg_advisory_xact_lock(hashtextextended('connection:'||low_id::text||':'||high_id::text,0));
  insert into public.blocks(blocker_id,blocked_id) values(actor,p_target) on conflict do nothing;
  update public.connections set status='removed',updated_at=now() where user_low=low_id and user_high=high_id and status in ('pending','accepted');
  return jsonb_build_object('ok',true);
end;
$$;
create function public.unblock_member(p_target uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
  if actor is null or not private.is_verified(actor) then return jsonb_build_object('ok',false,'code','VERIFICATION_REQUIRED'); end if;
  if p_target is null or actor=p_target then return jsonb_build_object('ok',false,'code','INVALID_RECIPIENT'); end if;
  perform pg_advisory_xact_lock(hashtextextended('connection:'||least(actor,p_target)::text||':'||greatest(actor,p_target)::text,0));
  delete from public.blocks where blocker_id=actor and blocked_id=p_target;
  return jsonb_build_object('ok',true);
end;
$$;

revoke all on all functions in schema private from public,anon,authenticated;
grant execute on function private.is_verified(uuid),private.is_blocked(uuid,uuid),private.can_view_profile(uuid),private.institution_name(uuid) to authenticated;
revoke all on function public.rate_limit(text,integer,integer),public.begin_verification(uuid,text,uuid,text),public.get_verification(uuid),public.invalidate_verification(uuid,uuid),public.finish_verification(uuid,text),public.confirm_signup_membership(uuid,text) from public,anon,authenticated;
grant execute on function public.rate_limit(text,integer,integer),public.begin_verification(uuid,text,uuid,text),public.get_verification(uuid),public.invalidate_verification(uuid,uuid),public.finish_verification(uuid,text),public.confirm_signup_membership(uuid,text) to service_role;
revoke all on function public.send_connection(uuid),public.update_connection(uuid,text),public.block_member(uuid),public.unblock_member(uuid) from public,anon;
grant execute on function public.send_connection(uuid),public.update_connection(uuid,text),public.block_member(uuid),public.unblock_member(uuid) to authenticated;

commit;
