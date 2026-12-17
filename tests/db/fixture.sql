-- Test fixture, used only by tests/db/accounts.test.mjs.
-- Part 1 is a small stand-in for the pieces of Supabase the scripts touch (roles, auth.users, auth.uid(), storage).
-- Part 2 rebuilds the app's own tables, rules and functions as they were before version 3.0, from the structure
-- printed by db/show-database-structure.sql. Nothing here is run against a real project.

-- ---------- part 1: stand-in for Supabase ----------
create role anon nologin; create role authenticated nologin; create role service_role nologin;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, raw_user_meta_data jsonb default '{}'::jsonb);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated;
create schema extensions;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, created_at timestamptz default now(),
  metadata jsonb);   -- as on Supabase, where Storage writes the file's size here: {"size": bytes, "mimetype": ...}
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
grant usage on schema storage to anon, authenticated;
grant select, insert, update, delete on storage.objects to authenticated;
grant usage on schema public to anon, authenticated;
-- like Supabase: anything new in public is open to these roles unless a script closes it
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create publication supabase_realtime;

-- ---------- part 2: the app's database before 3.0 ----------
create table public.app_admin (id integer primary key default 1 check (id = 1), user_id uuid not null references auth.users(id) on delete cascade);
create table public.trips (id text primary key check (id ~ '^[a-z0-9][a-z0-9-]{2,49}$'), data jsonb not null check (octet_length(data::text) < 600000),
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.trip_plans (trip_id text primary key, days jsonb not null check (octet_length(days::text) < 50000), updated_by uuid, client_id text, updated_at timestamptz not null default now());
create table public.trip_private (trip_id text primary key, data jsonb not null, updated_at timestamptz not null default now());
create table public.flights (id uuid primary key default gen_random_uuid(), owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  date date not null default '2000-01-01', airline text not null default '', from_code text not null check (from_code ~ '^[A-Z0-9]{3,4}$'), from_name text not null default '', from_lat float8 not null, from_lon float8 not null,
  to_code text not null check (to_code ~ '^[A-Z0-9]{3,4}$'), to_name text not null default '', to_lat float8 not null, to_lon float8 not null,
  aircraft text not null default '', aircraft_guess boolean not null default false, cabin text not null default 'economy', notes text not null default '', distance_km float8 not null default 0, created_at timestamptz not null default now());
create table public.visited_countries (owner uuid not null default auth.uid() references auth.users(id) on delete cascade, code text not null check (code ~ '^[A-Z]{2}$'), created_at timestamptz not null default now(), primary key (owner, code));
create table public.srp_admin (id integer primary key default 1 check (id = 1), state jsonb not null default '{}'::jsonb check (octet_length(state::text) < 60000));
create table public.srp_invites (token text primary key check (token ~ '^[A-Za-z0-9]{4,20}$'), name text not null check (char_length(name) between 1 and 60), top jsonb not null default '[]'::jsonb, interested jsonb not null default '[]'::jsonb,
  pass_hash text, fails integer not null default 0, created_at timestamptz not null default now(), updated_at timestamptz);
create table public.srp_invite_trips (token text not null references public.srp_invites(token) on delete cascade, trip_id text not null, primary key (token, trip_id));
insert into public.srp_admin (id) values (1);
alter table public.app_admin enable row level security; alter table public.trips enable row level security; alter table public.trip_plans enable row level security;
alter table public.trip_private enable row level security; alter table public.flights enable row level security; alter table public.visited_countries enable row level security;
alter table public.srp_admin enable row level security; alter table public.srp_invites enable row level security; alter table public.srp_invite_trips enable row level security;
revoke all on all tables in schema public from anon, authenticated;
grant select, insert, update, delete on public.flights to authenticated;
grant select, insert, update on public.trip_plans to authenticated;
grant select, insert, update on public.trip_private to authenticated;
grant select, insert, delete on public.trips to authenticated;
grant update (data, updated_at) on public.trips to authenticated;      -- assumed: the app updates these two columns and the table-level grant has no UPDATE
grant select, insert, delete on public.visited_countries to authenticated;

create function public.is_admin() returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.app_admin a where a.user_id = (select auth.uid()));
$$;
create function public.set_admin(e text) returns text language plpgsql security definer set search_path to '' as $$
declare u uuid;
begin
  select id into u from auth.users where lower(email) = lower(trim(e)) limit 1;
  if u is null then raise exception 'No sign-in exists with that email. Create it under Authentication > Users first.'; end if;
  insert into public.app_admin (id, user_id) values (1, u) on conflict (id) do update set user_id = excluded.user_id;
  update public.trips set owner = u where owner <> u;
  return 'Admin set.';
end $$;
create function public.srp_require_admin(p_pass text) returns void language plpgsql security definer set search_path to '' as $$
begin perform set_config('srp.bad', case when public.is_admin() then '0' else '1' end, true); end $$;
create function public.srp_admin_get_state(p_pass text) returns jsonb language plpgsql security definer set search_path to '' as $$
begin
  perform public.srp_require_admin(p_pass);
  if current_setting('srp.bad', true) = '1' then return jsonb_build_object('srp_error', 'wrong password'); end if;
  return (select case when state = '{}'::jsonb then null else state end from public.srp_admin where id = 1);
end $$;
create function public.srp_admin_set_state(p_pass text, p_data jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
begin
  perform public.srp_require_admin(p_pass);
  if current_setting('srp.bad', true) = '1' then return jsonb_build_object('srp_error', 'wrong password'); end if;
  if jsonb_typeof(p_data) <> 'object' then raise exception 'bad data'; end if;
  update public.srp_admin set state = p_data where id = 1;
  return jsonb_build_object('ok', true);
end $$;
create function public.srp_admin_list(p_pass text) returns jsonb language plpgsql security definer set search_path to '' as $$
begin
  perform public.srp_require_admin(p_pass);
  if current_setting('srp.bad', true) = '1' then return jsonb_build_object('srp_error', 'wrong password'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('token', i.token, 'name', i.name)) from public.srp_invites i), '[]'::jsonb);
end $$;
create function public.srp_get_picks(p_token text) returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('name', i.name, 'top', i.top, 'interested', i.interested) from public.srp_invites i where i.token = p_token;
$$;
-- the other link functions, as stand-ins with the real names and arguments (their bodies do not matter to these tests)
create function public.srp_save_picks(p_token text, p_top jsonb, p_int jsonb) returns jsonb language sql security definer set search_path to '' as $$ select '{}'::jsonb $$;
create function public.srp_admin_create_invite(p_pass text, p_token text, p_name text) returns jsonb language sql security definer set search_path to '' as $$ select '{}'::jsonb $$;
create function public.srp_admin_delete_invite(p_pass text, p_token text) returns jsonb language sql security definer set search_path to '' as $$ select '{}'::jsonb $$;
create function public.srp_admin_clear_picks(p_pass text, p_token text) returns jsonb language sql security definer set search_path to '' as $$ select '{}'::jsonb $$;
create function public.companion_open(p_token text, p_pass text) returns jsonb language sql security definer set search_path to '' as $$ select '{}'::jsonb $$;
create function public.companion_trip(p_token text, p_pass text, p_trip text) returns jsonb language sql security definer set search_path to '' as $$ select '{}'::jsonb $$;
create function public.companion_save_plan(p_token text, p_pass text, p_trip text, new_days jsonb) returns boolean language sql security definer set search_path to '' as $$ select true $$;
create function public.companion_save_catalog(p_token text, p_pass text, p_trip text, new_catalog jsonb) returns boolean language sql security definer set search_path to '' as $$ select true $$;
create function public.companion_attach(p_token text, p_trip text, p_pass text) returns boolean language sql security definer set search_path to '' as $$ select true $$;
create function public.companion_detach(p_token text, p_trip text) returns boolean language sql security definer set search_path to '' as $$ select true $$;
revoke execute on function public.set_admin(text), public.srp_require_admin(text) from public, anon, authenticated;

create function public.trips_before_insert() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  new.owner := coalesce((select auth.uid()), new.owner, (select user_id from public.app_admin where id = 1));
  return new;
end $$;
create function public.trips_after_delete() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  delete from public.trip_plans       where trip_id = old.id;
  delete from public.trip_private     where trip_id = old.id;
  delete from public.srp_invite_trips where trip_id = old.id;
  return null;
end $$;
revoke execute on function public.trips_before_insert(), public.trips_after_delete() from public, anon, authenticated;
create trigger trips_bi before insert on public.trips for each row execute function public.trips_before_insert();
create trigger trips_ad after delete on public.trips for each row execute function public.trips_after_delete();

create policy "admin flight log" on public.flights for all to authenticated using ((owner = (select auth.uid())) and public.is_admin()) with check ((owner = (select auth.uid())) and public.is_admin());
create policy "admin adds plans" on public.trip_plans for insert to authenticated with check (public.is_admin());
create policy "admin edits plans" on public.trip_plans for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin reads plans" on public.trip_plans for select to authenticated using (public.is_admin());
create policy "admin adds bookings" on public.trip_private for insert to authenticated with check (public.is_admin());
create policy "admin edits bookings" on public.trip_private for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin reads bookings" on public.trip_private for select to authenticated using (public.is_admin());
create policy "admin creates trips" on public.trips for insert to authenticated with check (public.is_admin());
create policy "admin deletes trips" on public.trips for delete to authenticated using (public.is_admin());
create policy "admin edits trips" on public.trips for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin reads trips" on public.trips for select to authenticated using (public.is_admin());
create policy "admin countries" on public.visited_countries for all to authenticated using ((owner = (select auth.uid())) and public.is_admin()) with check ((owner = (select auth.uid())) and public.is_admin());
alter publication supabase_realtime add table public.trip_plans;
