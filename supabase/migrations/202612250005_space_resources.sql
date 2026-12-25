alter table public.community_posts
  add column resource_url text,
  add column pinned boolean not null default false;
