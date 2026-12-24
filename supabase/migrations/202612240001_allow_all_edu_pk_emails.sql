-- Accept any valid institutional mailbox whose domain ends in .edu.pk.
-- Newly used exact domains are recorded for display and membership foreign keys.
begin;

insert into public.institutions(domain,name,country,source_url) values
  ('maju.edu.pk','Muhammad Ali Jinnah University','PK','https://jinnah.edu/static/uploads/2020/12/MAJU-Faculty-Handbook-2020.pdf'),
  ('ssuet.edu.pk','Sir Syed University of Engineering & Technology','PK','https://www.ssuet.edu.pk/wp-content/uploads/Student-Hand-Book.pdf')
on conflict(domain) do update set name=excluded.name,source_url=excluded.source_url,active=true;

create or replace function public.begin_verification(p_user_id uuid,p_email text,p_nonce uuid,p_code_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_email text:=lower(btrim(p_email));
  v_domain text;
  v_previous private.verification_challenges;
  v_expiry timestamptz:=now()+interval '10 minutes';
begin
  perform pg_advisory_xact_lock(hashtextextended('verification:'||p_user_id::text,0));
  if not exists(select 1 from auth.users where id=p_user_id) then return jsonb_build_object('ok',false,'code','ACCOUNT_NOT_FOUND'); end if;
  if exists(select 1 from public.memberships where user_id=p_user_id) then return jsonb_build_object('ok',false,'code','ALREADY_VERIFIED'); end if;
  if v_email is null or char_length(v_email)>254 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+$' then return jsonb_build_object('ok',false,'code','INVALID_EMAIL'); end if;
  v_domain:=split_part(v_email,'@',2);
  if v_domain !~ '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+edu\.pk$' then return jsonb_build_object('ok',false,'code','INSTITUTION_NOT_APPROVED'); end if;
  insert into public.institutions(domain,name,country,source_url)
    values(v_domain,v_domain,'PK','https://'||v_domain)
    on conflict(domain) do update set active=true;
  if p_nonce is null or p_code_hash is null or p_code_hash !~ '^[a-f0-9]{64}$' then return jsonb_build_object('ok',false,'code','INVALID_CHALLENGE'); end if;
  select * into v_previous from private.verification_challenges where user_id=p_user_id for update;
  if v_previous.created_at>now()-interval '60 seconds' then return jsonb_build_object('ok',false,'code','RESEND_COOLDOWN'); end if;
  if not private.consume_rate('otp:user:'||p_user_id::text,5,3600) or not private.consume_rate('otp:email:'||v_email,5,3600) then return jsonb_build_object('ok',false,'code','RATE_LIMITED'); end if;
  insert into private.verification_challenges(user_id,email,nonce,code_hash,expires_at) values(p_user_id,v_email,p_nonce,p_code_hash,v_expiry)
  on conflict(user_id) do update set email=excluded.email,nonce=excluded.nonce,code_hash=excluded.code_hash,expires_at=excluded.expires_at,attempts=0,created_at=now(),consumed_at=null;
  return jsonb_build_object('ok',true,'email',v_email,'domain',v_domain,'expiresAt',v_expiry);
end;
$$;

create or replace function public.confirm_signup_membership(p_user_id uuid,p_email text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_email text:=lower(btrim(p_email));
  v_domain text;
  v_name text;
  v_existing public.memberships;
begin
  perform pg_advisory_xact_lock(hashtextextended('verification:'||p_user_id::text,0));
  if not exists(select 1 from auth.users where id=p_user_id and lower(email)=v_email and email_confirmed_at is not null) then return jsonb_build_object('ok',false,'code','EMAIL_NOT_VERIFIED'); end if;
  v_domain:=split_part(v_email,'@',2);
  if v_domain !~ '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+edu\.pk$' then return jsonb_build_object('ok',false,'code','INSTITUTION_NOT_APPROVED'); end if;
  insert into public.institutions(domain,name,country,source_url)
    values(v_domain,v_domain,'PK','https://'||v_domain)
    on conflict(domain) do update set active=true;
  select name into v_name from public.institutions where domain=v_domain and active and country='PK' for share;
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

commit;
