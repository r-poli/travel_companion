-- Travel Companion 2.0: additions to the database
-- =================================================
-- Run once in Supabase: SQL Editor -> New query -> paste this file -> Run.
--
-- What it does
--   1. Adds one table, site_data, for what you can now change in the app:
--      the destinations (Plan -> Manage destinations), the country figures
--      (Plan -> Manage country data) and the year planner.
--   2. Adds one private storage bucket, trip-files, for the tickets and
--      documents you attach to bookings.
--
-- What it does not do
--   It does not change or remove any table, function or policy you already
--   have. It only adds. It is safe to run a second time.
--
-- What it relies on
--   The function public.is_admin(), which your database already has (the
--   flight log and the guides call it): true when the signed-in account is
--   the admin. If that function were missing, this script would stop at the
--   first policy and change nothing after it.
--
-- To undo everything this file did, see the end.

-- ---------------------------------------------------------------------------
-- 1. Data you can change in the app
-- ---------------------------------------------------------------------------
create table if not exists public.site_data (
  key        text primary key check (key in ('routes', 'countries', 'year')),
  data       jsonb not null,
  is_public  boolean not null default false,
  updated_at timestamptz not null default now(),
  -- the year planner is yours alone: it can never be marked public
  constraint site_data_year_private check (key <> 'year' or is_public = false)
);

alter table public.site_data enable row level security;

-- Anyone may read the public rows (destinations and country figures), so that
-- friends who open a personal link see the same list as you do.
drop policy if exists "site_data: public rows are readable" on public.site_data;
create policy "site_data: public rows are readable"
  on public.site_data for select
  to anon, authenticated
  using (is_public);

-- The admin may read every row, including the year planner.
drop policy if exists "site_data: admin reads all" on public.site_data;
create policy "site_data: admin reads all"
  on public.site_data for select
  to authenticated
  using (public.is_admin());

-- Only the admin may write.
drop policy if exists "site_data: admin inserts" on public.site_data;
create policy "site_data: admin inserts"
  on public.site_data for insert
  to authenticated
  with check (public.is_admin());

drop policy if exists "site_data: admin updates" on public.site_data;
create policy "site_data: admin updates"
  on public.site_data for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "site_data: admin deletes" on public.site_data;
create policy "site_data: admin deletes"
  on public.site_data for delete
  to authenticated
  using (public.is_admin());

grant select on public.site_data to anon, authenticated;
grant insert, update, delete on public.site_data to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Tickets and documents attached to bookings
-- ---------------------------------------------------------------------------
-- A private bucket: nothing in it has a public address. Only the admin can
-- add, read or remove files. Travel companions see the names of the files in
-- a booking but cannot open them.
insert into storage.buckets (id, name, public)
values ('trip-files', 'trip-files', false)
on conflict (id) do nothing;

-- Limit what can be stored: 8 MB a file, PDFs and pictures only.
-- (Older projects do not have these two columns: then this step is skipped,
-- and the app still checks size and type before it uploads.)
do $$
begin
  update storage.buckets
     set file_size_limit = 8388608,
         allowed_mime_types = array['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/heic', 'image/heif']
   where id = 'trip-files';
exception when undefined_column then
  null;
end $$;

drop policy if exists "trip-files: admin reads" on storage.objects;
create policy "trip-files: admin reads"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'trip-files' and public.is_admin());

drop policy if exists "trip-files: admin adds" on storage.objects;
create policy "trip-files: admin adds"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'trip-files' and public.is_admin());

drop policy if exists "trip-files: admin replaces" on storage.objects;
create policy "trip-files: admin replaces"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'trip-files' and public.is_admin())
  with check (bucket_id = 'trip-files' and public.is_admin());

drop policy if exists "trip-files: admin removes" on storage.objects;
create policy "trip-files: admin removes"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'trip-files' and public.is_admin());

-- ---------------------------------------------------------------------------
-- A quick check, to run afterwards while signed out of the app (it should
-- list the table and the bucket):
--   select 'table' as what, count(*) from public.site_data
--   union all select 'bucket', count(*) from storage.buckets where id = 'trip-files';
--
-- To undo (this deletes your edits to destinations and country data, the year
-- planner, and the policies; empty the bucket in Storage first, then delete
-- it there):
--   drop table if exists public.site_data;
--   drop policy if exists "trip-files: admin reads" on storage.objects;
--   drop policy if exists "trip-files: admin adds" on storage.objects;
--   drop policy if exists "trip-files: admin replaces" on storage.objects;
--   drop policy if exists "trip-files: admin removes" on storage.objects;
-- ---------------------------------------------------------------------------
