-- Private bucket for offer letters: {user_id}/{offer_id}/{filename}, 15 MB, PDF, PNG or JPEG.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('offer-letters', 'offer-letters', false, 15 * 1024 * 1024, array['application/pdf', 'image/png', 'image/jpeg'])
on conflict (id) do update set
  public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy offer_letters_select on storage.objects for select to authenticated
  using (bucket_id = 'offer-letters' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy offer_letters_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'offer-letters' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy offer_letters_update on storage.objects for update to authenticated
  using (bucket_id = 'offer-letters' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'offer-letters' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy offer_letters_delete on storage.objects for delete to authenticated
  using (bucket_id = 'offer-letters' and (storage.foldername(name))[1] = (select auth.uid())::text);
