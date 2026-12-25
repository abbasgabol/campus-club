-- Transactional actions for private pitches and direct conversations.
begin;
create unique index one_chat_per_team on public.conversations(team_id) where kind='team';

create or replace function private.can_view_profile(p_target uuid) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid()=p_target or (private.is_verified(auth.uid()) and private.is_verified(p_target) and not private.is_blocked(auth.uid(),p_target) and exists(
  select 1 from public.profiles p left join public.user_settings s on s.user_id=p.id where p.id=p_target and (
   exists(select 1 from public.connections c where c.user_low=least(auth.uid(),p_target) and c.user_high=greatest(auth.uid(),p_target) and c.status='pending') or
   (p.discoverable and coalesce(s.profile_visibility,p.visibility,'members') in ('members','public')) or (coalesce(s.profile_visibility,p.visibility,'members') in ('members','connections') and exists(select 1 from public.connections c where c.user_low=least(auth.uid(),p_target) and c.user_high=greatest(auth.uid(),p_target) and c.status='accepted'))
 )));
$$;

create function public.decide_pitch(p_pitch uuid,p_action text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); v_pitch public.pitches; v_request public.collaboration_requests; v_team public.teams; accepted_count integer;
begin
 if actor is null or not private.is_verified(actor) then return jsonb_build_object('ok',false,'code','VERIFICATION_REQUIRED'); end if;
 if p_action not in ('shortlist','accept','decline') then return jsonb_build_object('ok',false,'code','INVALID_ACTION'); end if;
 select * into v_pitch from public.pitches where id=p_pitch;
 if not found then return jsonb_build_object('ok',false,'code','NOT_FOUND'); end if;
 select * into v_request from public.collaboration_requests where id=v_pitch.request_id for update;
 if not found or v_request.owner_id<>actor then return jsonb_build_object('ok',false,'code','NOT_FOUND'); end if;
 select * into v_pitch from public.pitches where id=p_pitch for update;
 if p_action='shortlist' and v_pitch.status='pending' then update public.pitches set status='shortlisted',updated_at=now() where id=p_pitch;
 elsif p_action='decline' and v_pitch.status in ('pending','shortlisted') then update public.pitches set status='declined',updated_at=now() where id=p_pitch;
 elsif p_action='accept' and v_pitch.status in ('pending','shortlisted') and v_request.status='open' then
  select count(*) into accepted_count from public.pitches where request_id=v_request.id and status='accepted';
  if accepted_count>=v_request.open_spots then return jsonb_build_object('ok',false,'code','REQUEST_FILLED'); end if;
  update public.pitches set status='accepted',updated_at=now() where id=p_pitch;
  insert into public.teams(request_id,name,created_by) values(v_request.id,v_request.title,v_request.owner_id) on conflict(request_id) do update set name=excluded.name returning * into v_team;
  insert into public.team_members(team_id,user_id,role) values(v_team.id,v_request.owner_id,'owner') on conflict do nothing;
  insert into public.team_members(team_id,user_id,role) values(v_team.id,v_pitch.applicant_id,'member') on conflict do nothing;
  insert into public.conversations(kind,team_id) values('team',v_team.id) on conflict(team_id) where team_id is not null do nothing;
  insert into public.conversation_members(conversation_id,user_id)
    select c.id,tm.user_id from public.conversations c join public.team_members tm on tm.team_id=c.team_id
    where c.kind='team' and c.team_id=v_team.id on conflict do nothing;
  select count(*) into accepted_count from public.pitches where request_id=v_request.id and status='accepted';
  if accepted_count>=v_request.open_spots then update public.collaboration_requests set status='filled',updated_at=now() where id=v_request.id; end if;
  insert into public.notifications(recipient_id,actor_id,kind,entity_type,entity_id,body) values(v_pitch.applicant_id,actor,'acceptance','pitch',p_pitch,'Your pitch was accepted. Your team space is ready.');
 else return jsonb_build_object('ok',false,'code','INVALID_TRANSITION'); end if;
 if p_action<>'accept' then insert into public.notifications(recipient_id,actor_id,kind,entity_type,entity_id,body) values(v_pitch.applicant_id,actor,'pitch','pitch',p_pitch,case when p_action='shortlist' then 'Your pitch was shortlisted.' else 'The project owner closed your pitch.' end); end if;
 return jsonb_build_object('ok',true,'status',case when p_action='shortlist' then 'shortlisted' when p_action='accept' then 'accepted' else 'declined' end);
end $$;

create function public.open_direct_conversation(p_recipient uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); v_conversation public.conversations; policy text;
begin
 if actor is null or not private.is_verified(actor) or p_recipient is null or actor=p_recipient then return jsonb_build_object('ok',false,'code','NOT_FOUND'); end if;
 if private.is_blocked(actor,p_recipient) or not private.is_verified(p_recipient) then return jsonb_build_object('ok',false,'code','NOT_FOUND'); end if;
 if not exists(select 1 from public.connections c where c.user_low=least(actor,p_recipient) and c.user_high=greatest(actor,p_recipient) and c.status='accepted') then return jsonb_build_object('ok',false,'code','CONNECTION_REQUIRED'); end if;
 select coalesce(s.message_policy,p.message_policy) into policy from public.profiles p left join public.user_settings s on s.user_id=p.id where p.id=p_recipient;
 if policy is null or policy='nobody' or (policy='connections' and not exists(select 1 from public.connections c where c.user_low=least(actor,p_recipient) and c.user_high=greatest(actor,p_recipient) and c.status='accepted')) then return jsonb_build_object('ok',false,'code','MESSAGES_CLOSED'); end if;
 perform pg_advisory_xact_lock(hashtextextended('direct:'||least(actor,p_recipient)::text||':'||greatest(actor,p_recipient)::text,0));
 select c.* into v_conversation from public.conversations c where c.kind='direct' and exists(select 1 from public.conversation_members a where a.conversation_id=c.id and a.user_id=actor) and exists(select 1 from public.conversation_members b where b.conversation_id=c.id and b.user_id=p_recipient) limit 1;
 if not found then
  insert into public.conversations(kind) values('direct') returning * into v_conversation;
  insert into public.conversation_members(conversation_id,user_id) values(v_conversation.id,actor),(v_conversation.id,p_recipient);
 end if;
 return jsonb_build_object('ok',true,'conversationId',v_conversation.id);
end $$;

revoke all on function public.decide_pitch(uuid,text),public.open_direct_conversation(uuid) from public,anon;
grant execute on function public.decide_pitch(uuid,text),public.open_direct_conversation(uuid) to authenticated;
commit;
