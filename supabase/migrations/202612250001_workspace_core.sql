-- Campus Club workspace foundation. RLS is the authority for every member-owned row.
begin;

alter table public.profiles
  add column username text,
  add column university text not null default '',
  add column degree text not null default '',
  add column graduation_year smallint,
  add column city text not null default '',
  add column social_links jsonb not null default '{}'::jsonb,
  add column visibility text not null default 'members' check (visibility in ('members','connections','private','public')),
  add column message_policy text not null default 'connections' check (message_policy in ('connections','members','nobody'));
create unique index profiles_username_unique on public.profiles(lower(username)) where username is not null;
alter table public.profiles add constraint profiles_workspace_fields check (
  (username is null or username ~ '^[a-zA-Z0-9_]{3,24}$') and
  char_length(university)<=180 and char_length(degree)<=120 and char_length(city)<=100 and
  (graduation_year is null or graduation_year between 1950 and 2120) and
  jsonb_typeof(social_links)='object' and char_length(social_links::text)<=2000
);
grant insert(username,university,degree,graduation_year,city,social_links,visibility,message_policy) on public.profiles to authenticated;
grant update(username,university,degree,graduation_year,city,social_links,visibility,message_policy) on public.profiles to authenticated;

create table public.posts (
 id uuid primary key default gen_random_uuid(), author_id uuid not null references auth.users(id) on delete cascade,
 kind text not null default 'update' check(kind in ('update','achievement','project','poll')),
 body text not null check(char_length(btrim(body)) between 1 and 3000), link_url text,
 image_path text, image_alt text not null default '', poll_options jsonb,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz,
 check(link_url is null or link_url ~ '^https://'), check(image_path is null or image_path like author_id::text||'/%'),
 check(poll_options is null or (jsonb_typeof(poll_options)='array' and jsonb_array_length(poll_options) between 2 and 6))
);
create index posts_latest on public.posts(created_at desc,id desc) where deleted_at is null;
create table public.post_likes(post_id uuid not null references public.posts(id) on delete cascade,user_id uuid not null references auth.users(id) on delete cascade,created_at timestamptz not null default now(),primary key(post_id,user_id));
create table public.post_bookmarks(post_id uuid not null references public.posts(id) on delete cascade,user_id uuid not null references auth.users(id) on delete cascade,created_at timestamptz not null default now(),primary key(post_id,user_id));
create table public.poll_votes(post_id uuid not null references public.posts(id) on delete cascade,user_id uuid not null references auth.users(id) on delete cascade,option_text text not null,created_at timestamptz not null default now(),primary key(post_id,user_id));
create table public.reposts(post_id uuid not null references public.posts(id) on delete cascade,user_id uuid not null references auth.users(id) on delete cascade,commentary text not null default '' check(char_length(commentary)<=600),created_at timestamptz not null default now(),primary key(post_id,user_id));
create table public.comments(
 id uuid primary key default gen_random_uuid(), post_id uuid not null references public.posts(id) on delete cascade,
 author_id uuid not null references auth.users(id) on delete cascade, parent_id uuid references public.comments(id) on delete cascade,
 body text not null check(char_length(btrim(body)) between 1 and 1200), created_at timestamptz not null default now(),updated_at timestamptz not null default now(),deleted_at timestamptz
);
create index comments_post on public.comments(post_id,created_at,id) where deleted_at is null;

create table public.projects(
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id) on delete cascade,
 title text not null check(char_length(btrim(title)) between 2 and 120), tagline text not null default '' check(char_length(tagline)<=180),
 description text not null default '' check(char_length(description)<=5000), cover_path text, cover_alt text not null default '',
 tags text[] not null default '{}', live_url text, github_url text, role text not null default '', visibility text not null default 'members' check(visibility in ('members','public','private')),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 check(live_url is null or live_url ~ '^https://'),check(github_url is null or github_url ~ '^https://github\\.com/'),check(cover_path is null or cover_path like owner_id::text||'/%')
);
create table public.project_collaborators(project_id uuid not null references public.projects(id) on delete cascade,user_id uuid not null references auth.users(id) on delete cascade,invited_by uuid not null references auth.users(id) on delete cascade,status text not null default 'pending' check(status in ('pending','accepted','declined')),created_at timestamptz not null default now(),primary key(project_id,user_id));
create table public.experiences(
 id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('education','work','volunteering','achievement','certificate')),
 title text not null check(char_length(btrim(title)) between 2 and 140),organization text not null default '' check(char_length(organization)<=160),
 description text not null default '' check(char_length(description)<=1600),started_on date,ended_on date,credential_url text,
 created_at timestamptz not null default now(),check(ended_on is null or started_on is null or ended_on>=started_on),check(credential_url is null or credential_url ~ '^https://')
);

create table public.collaboration_requests(
 id uuid primary key default gen_random_uuid(),owner_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('project','hackathon','cofounder')), title text not null check(char_length(btrim(title)) between 4 and 140),
 idea text not null check(char_length(btrim(idea)) between 10 and 3000),skills_needed text[] not null default '{}',open_spots smallint not null default 1 check(open_spots between 1 and 50),
 hours_per_week smallint not null default 5 check(hours_per_week between 0 and 60),deadline date,remote boolean not null default true,city text not null default '',
 status text not null default 'open' check(status in ('open','filled','closed')),event_id uuid,created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create index collaboration_open on public.collaboration_requests(created_at desc) where status='open';
create table public.pitches(
 id uuid primary key default gen_random_uuid(),request_id uuid not null references public.collaboration_requests(id) on delete cascade,
 applicant_id uuid not null references auth.users(id) on delete cascade, pitch text not null check(char_length(btrim(pitch)) between 1 and 200),
 status text not null default 'pending' check(status in ('pending','shortlisted','accepted','declined')),created_at timestamptz not null default now(),updated_at timestamptz not null default now(),unique(request_id,applicant_id)
);
create table public.teams(id uuid primary key default gen_random_uuid(),request_id uuid unique references public.collaboration_requests(id) on delete set null,name text not null check(char_length(name) between 2 and 140),created_by uuid not null references auth.users(id) on delete cascade,created_at timestamptz not null default now());
create table public.team_members(team_id uuid not null references public.teams(id) on delete cascade,user_id uuid not null references auth.users(id) on delete cascade,role text not null default 'member',joined_at timestamptz not null default now(),primary key(team_id,user_id));
create table public.team_tasks(id uuid primary key default gen_random_uuid(),team_id uuid not null references public.teams(id) on delete cascade,title text not null check(char_length(btrim(title)) between 2 and 180),assigned_to uuid references auth.users(id) on delete set null,done boolean not null default false,created_by uuid not null references auth.users(id) on delete cascade,created_at timestamptz not null default now());

create table public.communities(id uuid primary key default gen_random_uuid(),slug text not null unique check(slug ~ '^[a-z0-9-]{2,64}$'),name text not null check(char_length(name) between 2 and 120),description text not null default '' check(char_length(description)<=1200),domain_tag text not null,created_at timestamptz not null default now());
create table public.community_members(community_id uuid not null references public.communities(id) on delete cascade,user_id uuid not null references auth.users(id) on delete cascade,role text not null default 'member' check(role in ('member','moderator')),joined_at timestamptz not null default now(),primary key(community_id,user_id));
create table public.community_posts(id uuid primary key default gen_random_uuid(),community_id uuid not null references public.communities(id) on delete cascade,author_id uuid not null references auth.users(id) on delete cascade,body text not null check(char_length(btrim(body)) between 1 and 3000),created_at timestamptz not null default now());

create table public.organizers(id uuid primary key default gen_random_uuid(),owner_id uuid not null references auth.users(id) on delete cascade,name text not null check(char_length(name) between 2 and 160),website text,description text not null default '',status text not null default 'pending' check(status in ('pending','approved','rejected')),created_at timestamptz not null default now(),check(website is null or website ~ '^https://'));
create table public.events(
 id uuid primary key default gen_random_uuid(),organizer_id uuid not null references public.organizers(id) on delete cascade,
 title text not null check(char_length(btrim(title)) between 4 and 160),description text not null default '' check(char_length(description)<=5000),event_type text not null default 'meetup',
 banner_path text,banner_alt text not null default '',starts_at timestamptz not null,ends_at timestamptz,deadline timestamptz,venue text not null default '',online_url text,city text not null default '',prize text not null default '',eligibility text not null default '',signup_url text not null,
 status text not null default 'draft' check(status in ('draft','published','cancelled')),featured_until timestamptz,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 check(ends_at is null or ends_at>=starts_at),check(signup_url ~ '^https://'),check(online_url is null or online_url ~ '^https://')
);
create table public.event_saves(event_id uuid not null references public.events(id) on delete cascade,user_id uuid not null references auth.users(id) on delete cascade,created_at timestamptz not null default now(),primary key(event_id,user_id));
create table public.event_metrics(id bigint generated always as identity primary key,event_id uuid not null references public.events(id) on delete cascade,actor_id uuid references auth.users(id) on delete set null,kind text not null check(kind in ('view','signup_click')),created_at timestamptz not null default now());
create table public.invoices(id uuid primary key default gen_random_uuid(),event_id uuid not null references public.events(id) on delete cascade,amount_cents integer not null check(amount_cents between 100 and 10000000),currency text not null default 'PKR',status text not null default 'pending' check(status in ('pending','paid','rejected')),created_by uuid not null references auth.users(id),reviewed_by uuid references auth.users(id),created_at timestamptz not null default now(),reviewed_at timestamptz);

create table public.conversations(id uuid primary key default gen_random_uuid(),kind text not null default 'direct' check(kind in ('direct','team')),team_id uuid references public.teams(id) on delete cascade,created_at timestamptz not null default now(),check((kind='team')=(team_id is not null)));
create table public.conversation_members(conversation_id uuid not null references public.conversations(id) on delete cascade,user_id uuid not null references auth.users(id) on delete cascade,muted boolean not null default false,last_read_at timestamptz,joined_at timestamptz not null default now(),primary key(conversation_id,user_id));
create table public.messages(id uuid primary key default gen_random_uuid(),conversation_id uuid not null references public.conversations(id) on delete cascade,sender_id uuid not null references auth.users(id) on delete cascade,body text not null check(char_length(btrim(body)) between 1 and 4000),attachment_path text,created_at timestamptz not null default now(),read_at timestamptz,deleted_at timestamptz);
create index messages_conversation_latest on public.messages(conversation_id,created_at desc,id desc) where deleted_at is null;

create table public.notifications(id uuid primary key default gen_random_uuid(),recipient_id uuid not null references auth.users(id) on delete cascade,actor_id uuid references auth.users(id) on delete set null,kind text not null check(kind in ('connection','like','comment','pitch','acceptance','message','event','system')),entity_type text,entity_id uuid,body text not null check(char_length(body)<=300),read_at timestamptz,created_at timestamptz not null default now());
create index notifications_inbox on public.notifications(recipient_id,created_at desc) where read_at is null;
create table public.user_settings(user_id uuid primary key references auth.users(id) on delete cascade,profile_visibility text not null default 'members' check(profile_visibility in ('members','connections','private','public')),message_policy text not null default 'connections' check(message_policy in ('connections','members','nobody')),email_alerts boolean not null default false,in_app_alerts boolean not null default true,theme text not null default 'system' check(theme in ('light','dark','system')),updated_at timestamptz not null default now());
create table public.reports(id uuid primary key default gen_random_uuid(),reporter_id uuid not null references auth.users(id) on delete cascade,target_user_id uuid references auth.users(id) on delete cascade,post_id uuid references public.posts(id) on delete cascade,message_id uuid references public.messages(id) on delete cascade,reason text not null check(char_length(btrim(reason)) between 5 and 1200),status text not null default 'open' check(status in ('open','reviewing','actioned','dismissed','appeal')),created_at timestamptz not null default now(),reviewed_by uuid references auth.users(id),reviewed_at timestamptz,check(num_nonnulls(target_user_id,post_id,message_id)=1));
create table public.legal_acceptances(user_id uuid not null references auth.users(id) on delete cascade,document text not null check(document in ('terms','privacy','community')),version text not null,accepted_at timestamptz not null default now(),primary key(user_id,document,version));
create table public.admin_audit(id bigint generated always as identity primary key,actor_id uuid not null references auth.users(id),action text not null,target_type text not null,target_id text not null,details jsonb not null default '{}',created_at timestamptz not null default now());
create table public.mentorship_slots(id uuid primary key default gen_random_uuid(),mentor_id uuid not null references auth.users(id) on delete cascade,starts_at timestamptz not null,minutes smallint not null default 30 check(minutes between 15 and 120),topic text not null default '' check(char_length(topic)<=180),status text not null default 'open' check(status in ('open','booked','cancelled')),created_at timestamptz not null default now());
create table public.mentorship_bookings(id uuid primary key default gen_random_uuid(),slot_id uuid not null references public.mentorship_slots(id) on delete cascade,student_id uuid not null references auth.users(id) on delete cascade,note text not null default '' check(char_length(note)<=1000),status text not null default 'booked' check(status in ('booked','cancelled','completed')),created_at timestamptz not null default now(),unique(slot_id,student_id));
create table public.skill_endorsements(id uuid primary key default gen_random_uuid(),from_user uuid not null references auth.users(id) on delete cascade,to_user uuid not null references auth.users(id) on delete cascade,skill text not null check(char_length(btrim(skill)) between 1 and 40),note text not null default '' check(char_length(note)<=500),approved_at timestamptz,created_at timestamptz not null default now(),unique(from_user,to_user,skill),check(from_user<>to_user));
create table public.recommendations(id uuid primary key default gen_random_uuid(),from_user uuid not null references auth.users(id) on delete cascade,to_user uuid not null references auth.users(id) on delete cascade,body text not null check(char_length(btrim(body)) between 10 and 1200),approved_at timestamptz,created_at timestamptz not null default now(),unique(from_user,to_user),check(from_user<>to_user));
create table public.teammate_reviews(id uuid primary key default gen_random_uuid(),request_id uuid not null references public.collaboration_requests(id) on delete cascade,from_user uuid not null references auth.users(id) on delete cascade,to_user uuid not null references auth.users(id) on delete cascade,rating smallint not null check(rating between 1 and 5),body text not null default '' check(char_length(body)<=800),approved_at timestamptz,created_at timestamptz not null default now(),unique(request_id,from_user,to_user),check(from_user<>to_user));
create table public.push_subscriptions(id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id) on delete cascade,endpoint text not null unique check(endpoint ~ '^https://'),p256dh text not null,auth_secret text not null,created_at timestamptz not null default now(),last_used_at timestamptz);
create table public.invite_links(id uuid primary key default gen_random_uuid(),created_by uuid not null references auth.users(id) on delete cascade,token_hash text not null unique,uses_left integer not null default 5 check(uses_left between 1 and 100),expires_at timestamptz not null,created_at timestamptz not null default now());

-- RLS helpers derive staff role from server-managed Supabase app_metadata.
create function private.is_admin() returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((auth.jwt()->'app_metadata'->>'role')='admin',false);
$$;
create function private.can_read_post(p_post uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.posts p where p.id=p_post and p.deleted_at is null and private.is_verified(auth.uid()) and private.is_verified(p.author_id) and not private.is_blocked(auth.uid(),p.author_id));
$$;
create function private.is_team_member(p_team uuid) returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.team_members tm where tm.team_id=p_team and tm.user_id=auth.uid()); $$;
create function private.is_conversation_member(p_conversation uuid) returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.conversation_members cm where cm.conversation_id=p_conversation and cm.user_id=auth.uid()); $$;
revoke all on function private.is_admin(),private.can_read_post(uuid),private.is_team_member(uuid),private.is_conversation_member(uuid) from public,anon;
grant execute on function private.is_admin(),private.can_read_post(uuid),private.is_team_member(uuid),private.is_conversation_member(uuid) to authenticated,service_role;

do $$ declare t text; begin
 foreach t in array array['posts','post_likes','post_bookmarks','poll_votes','reposts','comments','projects','project_collaborators','experiences','collaboration_requests','pitches','teams','team_members','team_tasks','communities','community_members','community_posts','organizers','events','event_saves','event_metrics','invoices','conversations','conversation_members','messages','notifications','user_settings','reports','legal_acceptances','admin_audit','mentorship_slots','mentorship_bookings','skill_endorsements','recommendations','teammate_reviews','push_subscriptions','invite_links'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant all on public.%I to service_role',t);
 end loop;
end $$;

grant select,insert,update,delete on public.posts,public.post_likes,public.post_bookmarks,public.poll_votes,public.reposts,public.comments,public.projects,public.project_collaborators,public.experiences,public.collaboration_requests,public.pitches,public.teams,public.team_members,public.team_tasks,public.communities,public.community_members,public.community_posts,public.organizers,public.events,public.event_saves,public.conversations,public.conversation_members,public.messages,public.notifications,public.user_settings,public.reports,public.legal_acceptances,public.mentorship_slots,public.mentorship_bookings,public.skill_endorsements,public.recommendations,public.teammate_reviews,public.push_subscriptions,public.invite_links to authenticated;
grant select on public.event_metrics,public.invoices to authenticated;
grant select on public.admin_audit to authenticated;
grant usage,select on all sequences in schema public to authenticated,service_role;

create policy posts_read on public.posts for select to authenticated using(private.can_read_post(id));
create policy posts_author_read on public.posts for select to authenticated using(author_id=auth.uid());
create policy posts_insert on public.posts for insert to authenticated with check(author_id=auth.uid() and private.is_verified(auth.uid()) and deleted_at is null);
create policy posts_update on public.posts for update to authenticated using(author_id=auth.uid() or private.is_admin()) with check(author_id=auth.uid() or private.is_admin());
create policy posts_delete on public.posts for delete to authenticated using(author_id=auth.uid() or private.is_admin());
create policy likes_read on public.post_likes for select to authenticated using(private.can_read_post(post_id));
create policy likes_write on public.post_likes for all to authenticated using(user_id=auth.uid() and private.can_read_post(post_id)) with check(user_id=auth.uid() and private.can_read_post(post_id));
create policy bookmarks_self on public.post_bookmarks for all to authenticated using(user_id=auth.uid() and private.can_read_post(post_id)) with check(user_id=auth.uid() and private.can_read_post(post_id));
create policy polls_read on public.poll_votes for select to authenticated using(private.can_read_post(post_id));
create policy polls_vote on public.poll_votes for insert to authenticated with check(user_id=auth.uid() and private.can_read_post(post_id) and exists(select 1 from public.posts p where p.id=post_id and p.kind='poll' and p.poll_options ? option_text));
create policy reposts_read on public.reposts for select to authenticated using(private.can_read_post(post_id));
create policy reposts_self on public.reposts for all to authenticated using(user_id=auth.uid() and private.can_read_post(post_id)) with check(user_id=auth.uid() and private.can_read_post(post_id));
create policy comments_read on public.comments for select to authenticated using(private.can_read_post(post_id));
create policy comments_insert on public.comments for insert to authenticated with check(author_id=auth.uid() and private.can_read_post(post_id) and deleted_at is null);
create policy comments_update on public.comments for update to authenticated using(author_id=auth.uid() or private.is_admin()) with check(author_id=auth.uid() or private.is_admin());
create policy comments_delete on public.comments for delete to authenticated using(author_id=auth.uid() or private.is_admin());

create policy projects_read on public.projects for select to authenticated using(private.is_verified(auth.uid()) and private.is_verified(owner_id) and not private.is_blocked(auth.uid(),owner_id) and (visibility<>'private' or owner_id=auth.uid() or exists(select 1 from public.project_collaborators pc where pc.project_id=id and pc.user_id=auth.uid() and pc.status='accepted')));
create policy projects_owner on public.projects for all to authenticated using(owner_id=auth.uid() or private.is_admin()) with check(owner_id=auth.uid() or private.is_admin());
create policy project_collaborator_read on public.project_collaborators for select to authenticated using(user_id=auth.uid() or invited_by=auth.uid() or private.is_admin());
create policy project_collaborator_invite on public.project_collaborators for insert to authenticated with check(invited_by=auth.uid() and exists(select 1 from public.projects p where p.id=project_id and p.owner_id=auth.uid()) and private.is_verified(user_id));
create policy project_collaborator_respond on public.project_collaborators for update to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
create policy experience_read on public.experiences for select to authenticated using(user_id=auth.uid() or private.can_view_profile(user_id));
create policy experience_owner on public.experiences for all to authenticated using(user_id=auth.uid() or private.is_admin()) with check(user_id=auth.uid() or private.is_admin());

create policy requests_read on public.collaboration_requests for select to authenticated using(private.is_verified(auth.uid()) and private.is_verified(owner_id) and not private.is_blocked(auth.uid(),owner_id));
create policy requests_owner on public.collaboration_requests for all to authenticated using(owner_id=auth.uid() or private.is_admin()) with check(owner_id=auth.uid() or private.is_admin());
create policy pitches_private_read on public.pitches for select to authenticated using(applicant_id=auth.uid() or exists(select 1 from public.collaboration_requests cr where cr.id=request_id and cr.owner_id=auth.uid()) or private.is_admin());
create policy pitch_apply on public.pitches for insert to authenticated with check(applicant_id=auth.uid() and exists(select 1 from public.collaboration_requests cr where cr.id=request_id and cr.status='open' and cr.owner_id<>auth.uid()) and private.is_verified(auth.uid()));
create policy pitch_owner_update on public.pitches for update to authenticated using(exists(select 1 from public.collaboration_requests cr where cr.id=request_id and cr.owner_id=auth.uid()) or private.is_admin()) with check(exists(select 1 from public.collaboration_requests cr where cr.id=request_id and cr.owner_id=auth.uid()) or private.is_admin());
revoke update on public.pitches from authenticated;
grant select,insert on public.pitches to authenticated;
create policy teams_read on public.teams for select to authenticated using(private.is_team_member(id));
create policy team_create on public.teams for insert to authenticated with check(created_by=auth.uid() and private.is_verified(auth.uid()));
create policy team_members_read on public.team_members for select to authenticated using(private.is_team_member(team_id));
create policy team_members_owner on public.team_members for all to authenticated using(private.is_team_member(team_id) and (user_id=auth.uid() or exists(select 1 from public.teams t where t.id=team_id and t.created_by=auth.uid()))) with check(private.is_team_member(team_id));
create policy team_tasks_member on public.team_tasks for all to authenticated using(private.is_team_member(team_id)) with check(private.is_team_member(team_id) and created_by=auth.uid());

create policy community_read on public.communities for select to authenticated using(private.is_verified(auth.uid()));
create policy community_members_read on public.community_members for select to authenticated using(private.is_verified(auth.uid()));
create policy community_join_leave on public.community_members for insert to authenticated with check(user_id=auth.uid() and private.is_verified(auth.uid()));
create policy community_leave on public.community_members for delete to authenticated using(user_id=auth.uid());
create policy community_posts_read on public.community_posts for select to authenticated using(exists(select 1 from public.community_members cm where cm.community_id=community_posts.community_id and cm.user_id=auth.uid()));
create policy community_posts_write on public.community_posts for insert to authenticated with check(author_id=auth.uid() and exists(select 1 from public.community_members cm where cm.community_id=community_posts.community_id and cm.user_id=auth.uid()));

create policy organizer_owner_read on public.organizers for select to authenticated using(owner_id=auth.uid() or private.is_admin());
create policy organizer_apply on public.organizers for insert to authenticated with check(owner_id=auth.uid() and status='pending' and private.is_verified(auth.uid()));
create policy organizer_admin_update on public.organizers for update to authenticated using(private.is_admin()) with check(private.is_admin());
create policy events_public_read on public.events for select to authenticated using(status='published' or private.is_admin() or exists(select 1 from public.organizers o where o.id=organizer_id and o.owner_id=auth.uid()));
create policy events_owner_write on public.events for all to authenticated using(private.is_admin() or exists(select 1 from public.organizers o where o.id=organizer_id and o.owner_id=auth.uid() and o.status='approved')) with check(private.is_admin() or exists(select 1 from public.organizers o where o.id=organizer_id and o.owner_id=auth.uid() and o.status='approved'));
create policy event_saves_self on public.event_saves for all to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid() and exists(select 1 from public.events e where e.id=event_id and e.status='published'));
create policy event_metric_insert on public.event_metrics for insert to authenticated with check(actor_id=auth.uid() and exists(select 1 from public.events e where e.id=event_id and e.status='published'));
create policy event_metric_owner_read on public.event_metrics for select to authenticated using(private.is_admin() or exists(select 1 from public.events e join public.organizers o on o.id=e.organizer_id where e.id=event_id and o.owner_id=auth.uid()));
create policy invoice_owner_read on public.invoices for select to authenticated using(created_by=auth.uid() or private.is_admin());
create policy invoice_owner_insert on public.invoices for insert to authenticated with check(created_by=auth.uid() and exists(select 1 from public.events e join public.organizers o on o.id=e.organizer_id where e.id=event_id and o.owner_id=auth.uid()));
create policy invoice_admin_update on public.invoices for update to authenticated using(private.is_admin()) with check(private.is_admin());

create policy conversations_member_read on public.conversations for select to authenticated using(private.is_conversation_member(id));
create policy conversation_member_read on public.conversation_members for select to authenticated using(private.is_conversation_member(conversation_id));
create policy conversation_member_self_update on public.conversation_members for update to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
revoke update on public.conversation_members from authenticated;
grant update(muted,last_read_at) on public.conversation_members to authenticated;
create policy messages_member_read on public.messages for select to authenticated using(private.is_conversation_member(conversation_id));
create policy messages_member_write on public.messages for insert to authenticated with check(sender_id=auth.uid() and private.is_conversation_member(conversation_id) and private.is_verified(auth.uid()));
create policy messages_own_update on public.messages for update to authenticated using(sender_id=auth.uid()) with check(sender_id=auth.uid() and private.is_conversation_member(conversation_id));
create policy notifications_recipient on public.notifications for all to authenticated using(recipient_id=auth.uid()) with check(recipient_id=auth.uid());
create policy settings_self on public.user_settings for all to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
create policy reports_owner_admin on public.reports for select to authenticated using(reporter_id=auth.uid() or private.is_admin());
create policy reports_submit on public.reports for insert to authenticated with check(reporter_id=auth.uid() and private.is_verified(auth.uid()));
create policy reports_admin_update on public.reports for update to authenticated using(private.is_admin()) with check(private.is_admin());
create policy legal_acceptance_self on public.legal_acceptances for all to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
create policy audit_admin_read on public.admin_audit for select to authenticated using(private.is_admin());
create policy mentorship_slots_read on public.mentorship_slots for select to authenticated using(private.is_verified(auth.uid()) and private.is_verified(mentor_id) and (status='open' or mentor_id=auth.uid() or exists(select 1 from public.mentorship_bookings b where b.slot_id=id and b.student_id=auth.uid())));
create policy mentorship_slots_owner on public.mentorship_slots for all to authenticated using(mentor_id=auth.uid()) with check(mentor_id=auth.uid() and private.is_verified(auth.uid()));
create policy mentorship_bookings_private on public.mentorship_bookings for select to authenticated using(student_id=auth.uid() or exists(select 1 from public.mentorship_slots s where s.id=slot_id and s.mentor_id=auth.uid()) or private.is_admin());
create policy mentorship_booking_student on public.mentorship_bookings for insert to authenticated with check(student_id=auth.uid() and exists(select 1 from public.mentorship_slots s where s.id=slot_id and s.status='open' and s.mentor_id<>auth.uid()));
create policy mentorship_booking_cancel on public.mentorship_bookings for update to authenticated using(student_id=auth.uid() or exists(select 1 from public.mentorship_slots s where s.id=slot_id and s.mentor_id=auth.uid())) with check(student_id=auth.uid() or exists(select 1 from public.mentorship_slots s where s.id=slot_id and s.mentor_id=auth.uid()));
create policy endorsements_read on public.skill_endorsements for select to authenticated using(from_user=auth.uid() or to_user=auth.uid() or (approved_at is not null and private.can_view_profile(to_user)));
create policy endorsements_create on public.skill_endorsements for insert to authenticated with check(from_user=auth.uid() and exists(select 1 from public.connections c where c.user_low=least(from_user,to_user) and c.user_high=greatest(from_user,to_user) and c.status='accepted') and not private.is_blocked(from_user,to_user));
create policy endorsements_approve on public.skill_endorsements for update to authenticated using(to_user=auth.uid()) with check(to_user=auth.uid());
create policy recommendations_read on public.recommendations for select to authenticated using(from_user=auth.uid() or to_user=auth.uid() or (approved_at is not null and private.can_view_profile(to_user)));
create policy recommendations_create on public.recommendations for insert to authenticated with check(from_user=auth.uid() and exists(select 1 from public.connections c where c.user_low=least(from_user,to_user) and c.user_high=greatest(from_user,to_user) and c.status='accepted') and not private.is_blocked(from_user,to_user));
create policy recommendations_approve on public.recommendations for update to authenticated using(to_user=auth.uid()) with check(to_user=auth.uid());
create policy teammate_reviews_private on public.teammate_reviews for select to authenticated using(from_user=auth.uid() or to_user=auth.uid() or (approved_at is not null and private.can_view_profile(to_user)));
create policy teammate_reviews_create on public.teammate_reviews for insert to authenticated with check(from_user=auth.uid() and exists(select 1 from public.team_members a join public.teams t on t.id=a.team_id join public.team_members b on b.team_id=a.team_id where t.request_id=request_id and a.user_id=from_user and b.user_id=to_user));
create policy teammate_reviews_approve on public.teammate_reviews for update to authenticated using(to_user=auth.uid()) with check(to_user=auth.uid());
create policy push_subscriptions_self on public.push_subscriptions for all to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
create policy invite_links_owner on public.invite_links for select to authenticated using(created_by=auth.uid());

insert into public.communities(slug,name,description,domain_tag) values
 ('ai-ml','AI & Machine Learning','Models, data, and the things we can make with them.','AI'),
 ('design','Design studio','Product, visual, and interaction design.','Design'),
 ('cybersecurity','Cybersecurity','Learn and share practical security knowledge.','Security'),
 ('web-builders','Web builders','From a first page to a shipped product.','Web development'),
 ('founders','Early founders','Ideas, experiments, and thoughtful entrepreneurship.','Entrepreneurship'),
 ('cloud-open-source','Cloud & open source','Infrastructure, open tools, and collaboration.','Cloud')
on conflict(slug) do nothing;

commit;
