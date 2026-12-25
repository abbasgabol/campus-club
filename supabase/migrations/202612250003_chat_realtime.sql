-- Enable scoped Postgres Changes for member conversations.
begin;
do $$
begin
  if exists (select 1 from pg_catalog.pg_publication where pubname='supabase_realtime')
     and not exists (
       select 1 from pg_catalog.pg_publication_tables
       where pubname='supabase_realtime' and schemaname='public' and tablename='messages'
     ) then
    execute 'alter publication supabase_realtime add table public.messages';
  end if;
end $$;
commit;
