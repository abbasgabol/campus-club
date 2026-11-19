begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('avatars','avatars',false,2097152,array['image/jpeg','image/png','image/webp']);
create policy avatar_insert on storage.objects for insert to authenticated
with check (bucket_id='avatars' and split_part(name,'/',1)=auth.uid()::text and private.is_verified(auth.uid()));
create policy avatar_read on storage.objects for select to authenticated using (
  bucket_id='avatars' and private.is_verified(auth.uid()) and
  (split_part(name,'/',1)=auth.uid()::text or exists
    (select 1 from public.member_profiles p where p.avatar_path=storage.objects.name))
);
create policy avatar_delete on storage.objects for delete to authenticated using
  (bucket_id='avatars' and split_part(name,'/',1)=auth.uid()::text);
commit;
