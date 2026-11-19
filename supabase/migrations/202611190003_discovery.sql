-- Query the full eligible network before ranking and pagination. RLS remains in force.
begin;
create function public.discover_people(p_q text default '', p_role text default '', p_page integer default 1)
returns jsonb language sql stable security invoker set search_path='' as $$
  with viewer as (
    select * from public.member_profiles where id=auth.uid()
  ), candidates as (
    select p.*,
      array(select unnest(p.interests) intersect select unnest(v.interests)) as shared_interests,
      array(select unnest(p.skills) intersect select unnest(v.looking_for)) as helps_you,
      array(select unnest(p.looking_for) intersect select unnest(v.skills)) as helps_them,
      case when p.availability>0 and v.availability>0 then least(p.availability,v.availability)::numeric/greatest(p.availability,v.availability) else 0 end as time_match,
      p.institution_name is distinct from v.institution_name as cross_campus,
      v.skills as viewer_skills,
      (select jsonb_build_object('id',c.id,'status',c.status,'direction',case when c.sender_id=auth.uid() then 'outgoing' else 'incoming' end)
       from public.connections c where c.user_low=least(auth.uid(),p.id) and c.user_high=greatest(auth.uid(),p.id) and c.status in ('pending','accepted')) as connection
    from public.member_profiles p cross join viewer v
    where p.id<>auth.uid() and p.discoverable
      and (coalesce(p_role,'') in ('','all') or p.role=p_role)
      and char_length(coalesce(p_q,''))<=80
      and not exists (
        select 1 from unnest(regexp_split_to_array(lower(btrim(coalesce(p_q,''))), '\s+')) as term
        where term<>'' and strpos(lower(concat_ws(' ',p.name,p.headline,p.institution_name,array_to_string(p.skills,' '),array_to_string(p.interests,' '))),term)=0
      )
  ), ranked as (
    select *, least(40,cardinality(shared_interests)*10)+least(35,(cardinality(helps_you)+cardinality(helps_them))*12)+round(time_match*20)::integer+case when cross_campus then 5 else 0 end as match_score,
      array_remove(array[
        case when cardinality(shared_interests)>0 then 'You both like '||array_to_string(shared_interests[1:2],' and ') end,
        case when cardinality(helps_you)>0 then 'Brings '||array_to_string(helps_you[1:2],' and ')||' to your team' end,
        case when cardinality(helps_them)>0 then 'Your '||helps_them[1]||' skills could help' end,
        case when time_match>=0.7 then 'Similar time to collaborate' end,
        case when cross_campus then 'A connection beyond your campus' end
      ],null) as match_reasons
    from candidates
  ), page_rows as (
    select * from ranked order by match_score desc,id limit 13 offset ((greatest(1,least(coalesce(p_page,1),10000))-1)*12)
  ), shown as (select * from page_rows order by match_score desc,id limit 12)
  select jsonb_build_object('people',coalesce((select jsonb_agg(to_jsonb(s) order by s.match_score desc,s.id) from shown s),'[]'::jsonb),'hasMore',(select count(*)>12 from page_rows),'page',greatest(1,least(coalesce(p_page,1),10000)));
$$;
revoke all on function public.discover_people(text,text,integer) from public,anon;
grant execute on function public.discover_people(text,text,integer) to authenticated;
create index profiles_role on public.profiles(role) where discoverable;
commit;
