-- Travel Companion 3.0: an account for every person, and sharing by link
-- =========================================================================
-- Run once in Supabase: SQL Editor -> New query -> paste this whole file -> Run.
--
-- Written against the structure of your database as printed by
-- db/show-database-structure.sql. It runs as one unit: if any step fails,
-- nothing is changed. It is safe to run a second time.
--
-- WHAT IT CHANGES
--   1. Who owns what. Until now one admin account could do everything and no
--      other account could do anything. From now on every signed-in person
--      reads and writes their own trips, flights and visited countries, and
--      nobody else's. Everything that exists today already belongs to you,
--      so nothing moves and you lose access to nothing.
--   2. New tables: profiles (a name and a colour), user_data (each person's
--      wishlist and visited list, bucket list and year planner), shares and
--      share_members (the links you send, and who has opened them), and
--      site_data (destinations and country figures, from version 2.0).
--   3. Sharing. A person who opens a link, signed in, can read that wishlist,
--      bucket list or trip. For a trip you decide whether they may also edit
--      the plan and the places, and whether they see the bookings.
--   4. Tickets and documents: each person can attach files to their own trips.
--      People a trip is shared with can open them only if you ticked
--      "include bookings".
--   5. Deleting an account: a person can remove their own login and everything
--      they saved. The admin account cannot be deleted this way.
--
-- WHAT IT DOES NOT CHANGE
--   - Your trips, plans, bookings, flight log and wishlist: all kept.
--   - The current website (1.3 or 2.0) keeps working for you after this
--     script, so you can run it before the new version of the site is live.
--   - Personal links and travel-companion passwords keep working until you
--     run db/3.0-retire-links.sql, which is a separate, later step.
--   - It does not open registration. That is a setting in Supabase
--     (see WEBAPP.md): until you switch it on, nobody new can sign up.
--
-- To undo, see the end of the file.

begin;

-- 0. Stop at once if there is no admin: every later step assumes one.
do $$
begin
  if not exists (select 1 from public.app_admin where id = 1) then
    raise exception 'No admin account is set. Run: select public.set_admin(''your@email''); and then run this file again.';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. New tables
-- ---------------------------------------------------------------------------

-- A name and a colour, shown to the people you share something with. Never the email address.
create table if not exists public.profiles (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 40),
  color      text not null default '#0A6C94' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  created_at timestamptz not null default now()
);

-- What each person keeps in Plan: the wishlist and visited list, the bucket list, the year planner.
create table if not exists public.user_data (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  plan       jsonb not null default '{}'::jsonb check (jsonb_typeof(plan) = 'object' and octet_length(plan::text) < 60000),
  bucket     jsonb not null default '[]'::jsonb check (jsonb_typeof(bucket) = 'array' and octet_length(bucket::text) < 120000),
  year       jsonb not null default '{}'::jsonb check (jsonb_typeof(year) = 'object' and octet_length(year::text) < 60000),
  updated_at timestamptz not null default now()
);

-- A link you send: to your wishlist, your bucket list, or one trip.
create table if not exists public.shares (
  id            uuid primary key default gen_random_uuid(),
  owner         uuid not null references auth.users(id) on delete cascade,
  kind          text not null check (kind in ('wishlist', 'bucket', 'trip')),
  trip_id       text references public.trips(id) on delete cascade,
  token         text not null unique check (token ~ '^[0-9a-f]{32}$'),
  can_edit      boolean not null default false,
  with_bookings boolean not null default false,
  created_at    timestamptz not null default now(),
  constraint shares_trip_only_for_trips check ((kind = 'trip') = (trip_id is not null))
);
-- one link for each thing
create unique index if not exists shares_one_per_list on public.shares (owner, kind) where trip_id is null;
create unique index if not exists shares_one_per_trip on public.shares (trip_id) where trip_id is not null;

-- The people who have opened a link.
create table if not exists public.share_members (
  share_id  uuid not null references public.shares(id) on delete cascade,
  user_id   uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (share_id, user_id)
);
create index if not exists share_members_by_user on public.share_members (user_id);

-- Destinations and country figures you change in the app (the same table as in db/2.0-additions.sql).
create table if not exists public.site_data (
  key        text primary key check (key in ('routes', 'countries', 'year')),
  data       jsonb not null,
  is_public  boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint site_data_year_private check (key <> 'year' or is_public = false)
);

alter table public.profiles      enable row level security;
alter table public.user_data     enable row level security;
alter table public.shares        enable row level security;
alter table public.share_members enable row level security;
alter table public.site_data     enable row level security;

-- New tables start open to every role in Supabase: close them, then grant only what is needed.
revoke all on public.profiles, public.user_data, public.shares, public.share_members, public.site_data from anon, authenticated;
grant select, insert on public.profiles to authenticated;
grant update (name, color) on public.profiles to authenticated;
grant select, insert on public.user_data to authenticated;
grant update (plan, bucket, year, updated_at) on public.user_data to authenticated;
grant select on public.shares to authenticated;          -- links are created and changed only through the functions below
grant select on public.share_members to authenticated;
grant select on public.site_data to anon, authenticated;
grant insert, update, delete on public.site_data to authenticated;
grant update (data, updated_at) on public.trips to authenticated;   -- as before: a trip's owner column can never be changed from the app

-- ---------------------------------------------------------------------------
-- 2. Questions the rules ask: is this trip mine, may I see it, may I edit it?
-- ---------------------------------------------------------------------------
create or replace function public.owns_trip(p_trip text) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.trips t where t.id = p_trip and t.owner = (select auth.uid()));
$$;

-- 'owner', 'edit', 'view', or nothing at all
create or replace function public.trip_access(p_trip text) returns text
language sql stable security definer set search_path to '' as $$
  select case
    when exists (select 1 from public.trips t where t.id = p_trip and t.owner = (select auth.uid())) then 'owner'
    else (select case when s.can_edit then 'edit' else 'view' end
            from public.shares s join public.share_members m on m.share_id = s.id
           where s.kind = 'trip' and s.trip_id = p_trip and m.user_id = (select auth.uid())
           limit 1)
  end;
$$;

create or replace function public.can_view_trip(p_trip text) returns boolean
language sql stable security definer set search_path to '' as $$
  select public.trip_access(p_trip) is not null;
$$;

create or replace function public.can_edit_trip(p_trip text) returns boolean
language sql stable security definer set search_path to '' as $$
  select coalesce(public.trip_access(p_trip) in ('owner', 'edit'), false);
$$;

create or replace function public.can_see_bookings(p_trip text) returns boolean
language sql stable security definer set search_path to '' as $$
  select public.owns_trip(p_trip) or exists (
    select 1 from public.shares s join public.share_members m on m.share_id = s.id
     where s.kind = 'trip' and s.trip_id = p_trip and s.with_bookings and m.user_id = (select auth.uid()));
$$;

-- ---------------------------------------------------------------------------
-- 3. The rules (row-level security)
-- ---------------------------------------------------------------------------

-- profiles and user_data: your own row only
drop policy if exists "profiles: read own"   on public.profiles;
drop policy if exists "profiles: add own"    on public.profiles;
drop policy if exists "profiles: change own" on public.profiles;
create policy "profiles: read own"   on public.profiles for select to authenticated using (user_id = (select auth.uid()));
create policy "profiles: add own"    on public.profiles for insert to authenticated with check (user_id = (select auth.uid()));
create policy "profiles: change own" on public.profiles for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "user_data: read own"   on public.user_data;
drop policy if exists "user_data: add own"    on public.user_data;
drop policy if exists "user_data: change own" on public.user_data;
create policy "user_data: read own"   on public.user_data for select to authenticated using (user_id = (select auth.uid()));
create policy "user_data: add own"    on public.user_data for insert to authenticated with check (user_id = (select auth.uid()));
create policy "user_data: change own" on public.user_data for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- links: you read your own; a person who opened a link reads their own line in share_members
drop policy if exists "shares: read own" on public.shares;
create policy "shares: read own" on public.shares for select to authenticated using (owner = (select auth.uid()));
drop policy if exists "share_members: read own" on public.share_members;
create policy "share_members: read own" on public.share_members for select to authenticated using (user_id = (select auth.uid()));

-- trips: yours, or shared with you (read only; a person with "edit" changes the plan and the places, below)
drop policy if exists "admin reads trips"   on public.trips;
drop policy if exists "admin creates trips" on public.trips;
drop policy if exists "admin edits trips"   on public.trips;
drop policy if exists "admin deletes trips" on public.trips;
drop policy if exists "trips: read own or shared" on public.trips;
drop policy if exists "trips: create own"         on public.trips;
drop policy if exists "trips: change own"         on public.trips;
drop policy if exists "trips: delete own"         on public.trips;
create policy "trips: read own or shared" on public.trips for select to authenticated using (owner = (select auth.uid()) or public.can_view_trip(id));
create policy "trips: create own"         on public.trips for insert to authenticated with check (owner = (select auth.uid()));
create policy "trips: change own"         on public.trips for update to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
create policy "trips: delete own"         on public.trips for delete to authenticated using (owner = (select auth.uid()));

-- the day-by-day plan: read if you can see the trip, change if you own it or were given "edit"
drop policy if exists "admin reads plans" on public.trip_plans;
drop policy if exists "admin adds plans"  on public.trip_plans;
drop policy if exists "admin edits plans" on public.trip_plans;
drop policy if exists "plans: read if the trip is visible"  on public.trip_plans;
drop policy if exists "plans: add if the trip is editable"  on public.trip_plans;
drop policy if exists "plans: change if the trip is editable" on public.trip_plans;
create policy "plans: read if the trip is visible"    on public.trip_plans for select to authenticated using (public.can_view_trip(trip_id));
create policy "plans: add if the trip is editable"    on public.trip_plans for insert to authenticated with check (public.can_edit_trip(trip_id));
create policy "plans: change if the trip is editable" on public.trip_plans for update to authenticated using (public.can_edit_trip(trip_id)) with check (public.can_edit_trip(trip_id));

-- bookings, notes, the emergency card: the owner, and people given "include bookings" (to read only)
drop policy if exists "admin reads bookings" on public.trip_private;
drop policy if exists "admin adds bookings"  on public.trip_private;
drop policy if exists "admin edits bookings" on public.trip_private;
drop policy if exists "bookings: read own or shared with bookings" on public.trip_private;
drop policy if exists "bookings: add own"    on public.trip_private;
drop policy if exists "bookings: change own" on public.trip_private;
create policy "bookings: read own or shared with bookings" on public.trip_private for select to authenticated using (public.can_see_bookings(trip_id));
create policy "bookings: add own"    on public.trip_private for insert to authenticated with check (public.owns_trip(trip_id));
create policy "bookings: change own" on public.trip_private for update to authenticated using (public.owns_trip(trip_id)) with check (public.owns_trip(trip_id));

-- flight log and countries visited: your own
drop policy if exists "admin flight log" on public.flights;
drop policy if exists "flights: own"     on public.flights;
create policy "flights: own" on public.flights for all to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
drop policy if exists "admin countries" on public.visited_countries;
drop policy if exists "countries: own"  on public.visited_countries;
create policy "countries: own" on public.visited_countries for all to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()));

-- destinations and country figures: everyone reads the public rows, only the admin writes
drop policy if exists "site_data: public rows are readable" on public.site_data;
drop policy if exists "site_data: admin reads all" on public.site_data;
drop policy if exists "site_data: admin inserts"   on public.site_data;
drop policy if exists "site_data: admin updates"   on public.site_data;
drop policy if exists "site_data: admin deletes"   on public.site_data;
create policy "site_data: public rows are readable" on public.site_data for select to anon, authenticated using (is_public);
create policy "site_data: admin reads all" on public.site_data for select to authenticated using (public.is_admin());
create policy "site_data: admin inserts"   on public.site_data for insert to authenticated with check (public.is_admin());
create policy "site_data: admin updates"   on public.site_data for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "site_data: admin deletes"   on public.site_data for delete to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 4. What the app calls
-- ---------------------------------------------------------------------------

-- Who am I? Also makes sure the person has a profile and a place for their lists.
create or replace function public.my_account() returns jsonb
language plpgsql security definer set search_path to '' as $$
declare u uuid := (select auth.uid()); nm text;
begin
  if u is null then return null; end if;
  if not exists (select 1 from public.profiles where user_id = u) then
    select left(coalesce(nullif(trim(raw_user_meta_data->>'name'), ''), nullif(split_part(email, '@', 1), ''), 'Traveller'), 40) into nm from auth.users where id = u;
    insert into public.profiles (user_id, name) values (u, coalesce(nullif(nm, ''), 'Traveller')) on conflict (user_id) do nothing;
  end if;
  insert into public.user_data (user_id) values (u) on conflict (user_id) do nothing;
  return (select jsonb_build_object('user_id', p.user_id, 'name', p.name, 'color', p.color, 'admin', public.is_admin()) from public.profiles p where p.user_id = u);
end $$;

-- Create the link for my wishlist, my bucket list or one of my trips, or change what a trip's link allows.
create or replace function public.share_save(p_kind text, p_trip text, p_can_edit boolean, p_with_bookings boolean) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare u uuid := (select auth.uid()); s public.shares;
begin
  if u is null then raise exception 'sign in first'; end if;
  if p_kind = 'trip' then
    if not public.owns_trip(p_trip) then raise exception 'not your trip'; end if;
    select * into s from public.shares where trip_id = p_trip;
    if s.id is null then
      insert into public.shares (owner, kind, trip_id, token, can_edit, with_bookings)
      values (u, 'trip', p_trip, replace(gen_random_uuid()::text, '-', ''), coalesce(p_can_edit, false), coalesce(p_with_bookings, false)) returning * into s;
    else
      update public.shares set can_edit = coalesce(p_can_edit, can_edit), with_bookings = coalesce(p_with_bookings, with_bookings) where id = s.id returning * into s;
    end if;
  elsif p_kind in ('wishlist', 'bucket') then
    select * into s from public.shares where owner = u and kind = p_kind and trip_id is null;
    if s.id is null then
      insert into public.shares (owner, kind, token) values (u, p_kind, replace(gen_random_uuid()::text, '-', '')) returning * into s;
    end if;
  else
    raise exception 'unknown kind of link';
  end if;
  return jsonb_build_object('id', s.id, 'kind', s.kind, 'trip_id', s.trip_id, 'token', s.token, 'can_edit', s.can_edit, 'with_bookings', s.with_bookings);
end $$;

-- A new link for the same thing: the old one stops working. People who already opened it stay.
create or replace function public.share_reset(p_id uuid) returns text
language plpgsql security definer set search_path to '' as $$
declare t text;
begin
  update public.shares set token = replace(gen_random_uuid()::text, '-', '') where id = p_id and owner = (select auth.uid()) returning token into t;
  if t is null then raise exception 'not your link'; end if;
  return t;
end $$;

-- Stop sharing: the link and everyone's access to it are removed.
create or replace function public.share_stop(p_id uuid) returns boolean
language plpgsql security definer set search_path to '' as $$
begin
  delete from public.shares where id = p_id and owner = (select auth.uid());
  return found;
end $$;

-- Remove one person from a link (the owner), or leave a link yourself.
create or replace function public.share_remove(p_id uuid, p_user uuid) returns boolean
language plpgsql security definer set search_path to '' as $$
declare u uuid := (select auth.uid());
begin
  if u is null then raise exception 'sign in first'; end if;
  if p_user <> u and not exists (select 1 from public.shares where id = p_id and owner = u) then raise exception 'not your link'; end if;
  delete from public.share_members where share_id = p_id and user_id = p_user;
  return found;
end $$;

-- Who has opened my link: names and colours, never email addresses.
create or replace function public.share_people(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
begin
  if not exists (select 1 from public.shares where id = p_id and owner = (select auth.uid())) then raise exception 'not your link'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'name', coalesce(p.name, 'Someone'), 'color', coalesce(p.color, '#566579'), 'joined_at', m.joined_at) order by m.joined_at)
                     from public.share_members m left join public.profiles p on p.user_id = m.user_id where m.share_id = p_id), '[]'::jsonb);
end $$;

-- Open a link somebody sent me. Being signed in is required; opening it adds me to the people who can see it.
create or replace function public.share_open(p_token text) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare u uuid := (select auth.uid()); s public.shares;
begin
  if u is null then raise exception 'sign in first'; end if;
  select * into s from public.shares where token = p_token;
  if s.id is null then return null; end if;
  if s.owner <> u and not exists (select 1 from public.share_members where share_id = s.id and user_id = u) then
    if (select count(*) from public.share_members where share_id = s.id) >= 200 then raise exception 'too many people on this link'; end if;
    insert into public.share_members (share_id, user_id) values (s.id, u) on conflict do nothing;
  end if;
  return jsonb_build_object('id', s.id, 'kind', s.kind, 'trip_id', s.trip_id, 'mine', s.owner = u, 'can_edit', s.can_edit, 'with_bookings', s.with_bookings,
    'owner_name', coalesce((select p.name from public.profiles p where p.user_id = s.owner), 'Someone'),
    'title', (select t.data->>'title' from public.trips t where t.id = s.trip_id));
end $$;

-- Everything other people have shared with me.
create or replace function public.shared_with_me() returns jsonb
language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'kind', s.kind, 'trip_id', s.trip_id, 'can_edit', s.can_edit, 'with_bookings', s.with_bookings,
           'owner_name', coalesce(p.name, 'Someone'), 'owner_color', coalesce(p.color, '#566579'),
           'title', t.data->>'title', 'dates', t.data->>'dates', 'archived', coalesce(t.data->>'archived', 'false') = 'true', 'joined_at', m.joined_at)
           order by m.joined_at desc), '[]'::jsonb)
    from public.share_members m
    join public.shares s on s.id = m.share_id
    left join public.profiles p on p.user_id = s.owner
    left join public.trips t on t.id = s.trip_id
   where m.user_id = (select auth.uid());
$$;

-- A wishlist or a bucket list that was shared with me (or my own, as others see it).
create or replace function public.shared_list(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare u uuid := (select auth.uid()); s public.shares; d public.user_data; who jsonb;
begin
  select * into s from public.shares where id = p_id;
  if s.id is null or (s.owner <> u and not exists (select 1 from public.share_members where share_id = s.id and user_id = u)) then raise exception 'not shared with you'; end if;
  select * into d from public.user_data where user_id = s.owner;
  select jsonb_build_object('owner_name', coalesce(p.name, 'Someone'), 'owner_color', coalesce(p.color, '#566579')) into who from (select 1) x left join public.profiles p on p.user_id = s.owner;
  if s.kind = 'wishlist' then
    return who || jsonb_build_object('kind', 'wishlist', 'codes', coalesce((
      select jsonb_agg(e.key order by e.key)
        from jsonb_each_text(case when jsonb_typeof(d.plan->'f') = 'object' then d.plan->'f' else '{}'::jsonb end) e
       where e.value = 'w'), '[]'::jsonb));
  elsif s.kind = 'bucket' then
    return who || jsonb_build_object('kind', 'bucket', 'items', coalesce(d.bucket, '[]'::jsonb));
  end if;
  raise exception 'not a list';
end $$;

-- A person given "edit" on a trip changes its places through this; nothing else in the trip can be changed by them.
create or replace function public.trip_save_catalog(p_trip text, new_catalog jsonb) returns boolean
language plpgsql security definer set search_path to '' as $$
begin
  if not public.can_edit_trip(p_trip) then raise exception 'not allowed'; end if;
  if jsonb_typeof(new_catalog) <> 'array' or jsonb_array_length(new_catalog) > 150 then raise exception 'bad catalogue'; end if;
  update public.trips set data = jsonb_set(data, '{catalog}', new_catalog), updated_at = now() where id = p_trip;
  return found;
end $$;

-- Delete my own account: the login and everything saved under it. (The app removes attached files first.)
create or replace function public.delete_my_account() returns boolean
language plpgsql security definer set search_path to '' as $$
declare u uuid := (select auth.uid());
begin
  if u is null then raise exception 'sign in first'; end if;
  if public.is_admin() then raise exception 'The admin account cannot be deleted from the app.'; end if;
  delete from auth.users where id = u;   -- trips, plans, bookings, flights, lists, links and profile go with it
  return found;
end $$;

-- These functions are for signed-in people only.
revoke execute on function public.owns_trip(text), public.trip_access(text), public.can_view_trip(text), public.can_edit_trip(text), public.can_see_bookings(text),
  public.my_account(), public.share_save(text, text, boolean, boolean), public.share_reset(uuid), public.share_stop(uuid), public.share_remove(uuid, uuid),
  public.share_people(uuid), public.share_open(text), public.shared_with_me(), public.shared_list(uuid), public.trip_save_catalog(text, jsonb), public.delete_my_account()
  from public, anon;
grant execute on function public.owns_trip(text), public.trip_access(text), public.can_view_trip(text), public.can_edit_trip(text), public.can_see_bookings(text),
  public.my_account(), public.share_save(text, text, boolean, boolean), public.share_reset(uuid), public.share_stop(uuid), public.share_remove(uuid, uuid),
  public.share_people(uuid), public.share_open(text), public.shared_with_me(), public.shared_list(uuid), public.trip_save_catalog(text, jsonb), public.delete_my_account()
  to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Tickets and documents attached to bookings
-- ---------------------------------------------------------------------------
-- Files are stored as <trip id>/<booking id>/<file>. The first part decides who may touch them.
insert into storage.buckets (id, name, public) values ('trip-files', 'trip-files', false) on conflict (id) do nothing;
do $$
begin
  update storage.buckets
     set file_size_limit = 8388608,
         allowed_mime_types = array['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/heic', 'image/heif']
   where id = 'trip-files';
exception when undefined_column then null;
end $$;

drop policy if exists "trip-files: admin reads"    on storage.objects;
drop policy if exists "trip-files: admin adds"     on storage.objects;
drop policy if exists "trip-files: admin replaces" on storage.objects;
drop policy if exists "trip-files: admin removes"  on storage.objects;
drop policy if exists "trip-files: read own or shared with bookings" on storage.objects;
drop policy if exists "trip-files: add to own trips"      on storage.objects;
drop policy if exists "trip-files: replace in own trips"  on storage.objects;
drop policy if exists "trip-files: remove from own trips" on storage.objects;
create policy "trip-files: read own or shared with bookings" on storage.objects for select to authenticated
  using (bucket_id = 'trip-files' and public.can_see_bookings((storage.foldername(name))[1]));
create policy "trip-files: add to own trips" on storage.objects for insert to authenticated
  with check (bucket_id = 'trip-files' and public.owns_trip((storage.foldername(name))[1]));
create policy "trip-files: replace in own trips" on storage.objects for update to authenticated
  using (bucket_id = 'trip-files' and public.owns_trip((storage.foldername(name))[1]))
  with check (bucket_id = 'trip-files' and public.owns_trip((storage.foldername(name))[1]));
create policy "trip-files: remove from own trips" on storage.objects for delete to authenticated
  using (bucket_id = 'trip-files' and public.owns_trip((storage.foldername(name))[1]));

-- ---------------------------------------------------------------------------
-- 6. Keeping the current website working, and moving what is yours
-- ---------------------------------------------------------------------------

-- Your wishlist and visited list move into your own row of user_data ...
insert into public.user_data (user_id, plan)
select a.user_id, case when jsonb_typeof(s.state) = 'object' then s.state else '{}'::jsonb end
  from public.app_admin a left join public.srp_admin s on s.id = 1
 where a.id = 1
on conflict (user_id) do nothing;

-- ... your year planner too, if you had started one in version 2.0 ...
update public.user_data d
   set year = sd.data
  from public.site_data sd, public.app_admin a
 where sd.key = 'year' and jsonb_typeof(sd.data) = 'object' and a.id = 1 and d.user_id = a.user_id and d.year = '{}'::jsonb;

-- ... and you get a profile (the name can be changed in the app).
insert into public.profiles (user_id, name)
select a.user_id, left(coalesce(nullif(split_part(u.email, '@', 1), ''), 'Admin'), 40)
  from public.app_admin a join auth.users u on u.id = a.user_id
 where a.id = 1
on conflict (user_id) do nothing;

-- The current website reads and saves your wishlist through these two functions. They now use your row of
-- user_data, so the old and the new site see the same list and nothing is lost when you switch.
create or replace function public.srp_admin_get_state(p_pass text) returns jsonb
language plpgsql security definer set search_path to '' as $$
begin
  perform public.srp_require_admin(p_pass);
  if current_setting('srp.bad', true) = '1' then return jsonb_build_object('srp_error', 'wrong password'); end if;
  return (select case when plan = '{}'::jsonb then null else plan end from public.user_data where user_id = (select auth.uid()));
end $$;

create or replace function public.srp_admin_set_state(p_pass text, p_data jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
begin
  perform public.srp_require_admin(p_pass);
  if current_setting('srp.bad', true) = '1' then return jsonb_build_object('srp_error', 'wrong password'); end if;
  if jsonb_typeof(p_data) <> 'object' then raise exception 'bad data'; end if;
  insert into public.user_data (user_id, plan) values ((select auth.uid()), p_data)
  on conflict (user_id) do update set plan = excluded.plan, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- set_admin used to hand every trip to the admin. With several people that would take their trips away,
-- so it no longer touches trips: it only says which account is the admin.
create or replace function public.set_admin(e text) returns text
language plpgsql security definer set search_path to '' as $$
declare u uuid;
begin
  select id into u from auth.users where lower(email) = lower(trim(e)) limit 1;
  if u is null then raise exception 'No sign-in exists with that email. Create it under Authentication > Users first.'; end if;
  insert into public.app_admin (id, user_id) values (1, u) on conflict (id) do update set user_id = excluded.user_id;
  return 'Admin set. Trips keep their owners.';
end $$;

commit;

-- A check to run afterwards: one line, with the number of trips you own and whether your lists moved.
--   select (select count(*) from public.trips t join public.app_admin a on a.user_id = t.owner) as my_trips,
--          (select count(*) from public.trips) as all_trips,
--          (select plan <> '{}'::jsonb from public.user_data d join public.app_admin a on a.user_id = d.user_id) as wishlist_moved;
-- my_trips and all_trips should be the same number.

-- ---------------------------------------------------------------------------
-- To undo (only while nobody else has an account: this puts the single-admin rules back and removes the new
-- tables, which deletes other people's lists and every link):
--   begin;
--   drop policy "trips: read own or shared" on public.trips;  drop policy "trips: create own" on public.trips;
--   drop policy "trips: change own" on public.trips;          drop policy "trips: delete own" on public.trips;
--   create policy "admin reads trips"   on public.trips for select to authenticated using (public.is_admin());
--   create policy "admin creates trips" on public.trips for insert to authenticated with check (public.is_admin());
--   create policy "admin edits trips"   on public.trips for update to authenticated using (public.is_admin()) with check (public.is_admin());
--   create policy "admin deletes trips" on public.trips for delete to authenticated using (public.is_admin());
--   -- the same for trip_plans, trip_private, flights and visited_countries, with their old names and public.is_admin()
--   drop table public.share_members, public.shares, public.user_data, public.profiles;
--   commit;
-- Ask before doing this: it is easier to get right together.
-- ---------------------------------------------------------------------------
