alter table public.reports add column if not exists comment_id uuid references public.comments(id) on delete cascade;
alter table public.reports drop constraint if exists reports_check;
alter table public.reports add constraint reports_check check (num_nonnulls(target_user_id,post_id,message_id,comment_id)=1);
