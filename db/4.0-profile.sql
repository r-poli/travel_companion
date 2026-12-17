-- Travel Companion 4.0: the profile, friends, and the safety fixes for a public site
-- =========================================================================
-- Run once in Supabase, after db/3.0-accounts.sql and db/3.1-lists.sql:
-- SQL Editor -> New query -> paste this whole file -> Run.
-- It runs as one unit: if any step fails, nothing is changed. It is safe to run a second time.
--
-- WHAT IT CHANGES
--   1. Staff-travel prices become private. A new row of site_data, "prices", holds the stay and the
--      taxes of each destination. Only the admin can read or change it, and a rule makes it impossible
--      to mark that row as public.
--      THIS STEP MOVES DATA: the prices you typed in "Manage destinations" are today inside the public
--      row "routes" (the fields "a", pounds a night, and "t", taxes in pounds, of each destination you
--      edited or added). The script copies those figures into the private row "prices" and then takes
--      the two fields out of "routes". Nothing else in "routes" is touched, and no row is deleted.
--      If "prices" already has a figure for a destination, that figure is kept and the copy in "routes"
--      is only removed. A second run finds nothing left to move.
--      The built-in prices of the 200 destinations are no longer in the website's files. To have them
--      back, for you alone, run the separate private file add-my-prices.sql after this one.
--   2. A limit on attached files (tickets and documents): 200 MB for each account and 8 MB for each
--      file. A person's total is the size of the files under the trips they own; another person's
--      files do not count. The app asks my_storage() how much is used.
--   3. A limit of 200,000 bytes on each list a person saves in user_data (wishlist, bucket list, year
--      planner, and the lists later parts of 4.0 add). It is a trigger, not a constraint, for two
--      reasons: it covers columns added later without being rewritten, and it looks only at a value
--      that is being added or changed, so a row that is already saved is never refused or altered by
--      this script. The tighter limits 3.0 put on the three existing lists stay as they are.
--   4. Three new lists in each person's own row of user_data: objectives, settings (the home city and
--      the switch "share my bucket list with friends") and swipes (the answers in the bucket-list
--      swipe). They start empty for everyone. Only the person reads or changes them, as with the
--      lists that exist today, and the 200,000-byte limit covers them.
--   5. Friends. Two new tables: friend_links (one invitation link for each person) and friendships
--      (one row for each pair of friends). Nobody reads or writes them directly: everything goes
--      through functions that check who is asking. A link shows only its owner's name and colour.
--      A person cannot befriend themselves, and has 200 friends at most.
--   6. The summary friends read. A new table, summaries: one row for each person, with their totals,
--      country codes, stamps and objective progress. The database counts the countries, the flights
--      and the kilometres itself from the person's own rows; what the device sends is checked for
--      range, and a figure out of range is refused. A friend reads the summary through a function
--      that checks the friendship, and nothing else about the person: no trip, no booking, no file,
--      no email address. With "share my bucket list with friends" switched on, a friend also reads
--      the entries of the bucket list, without the private notes.
--   7. Who sees Places: a function, my_places, answers yes for the admin and for an account that
--      opened the admin's wishlist link, and no for everyone else.
--   8. Itinerary swipes. A new table, trip_swipes: one row for each trip, person and place, with the
--      answer (yes or no). Whoever can see a trip reads everyone's answers for it and writes only
--      their own, and only about a place that is in the trip. A new function, trip_people, gives the
--      names and colours of the people on a trip to anyone who can see it.
--   9. Deleting an account also removes that person's friend link, friendships, summary and swipe
--      answers.
--
-- WHAT REMOVES DATA FROM NOW ON, SAID OUT LOUD
--   Running this script deletes nothing. Three of the rules it installs remove rows later, each one
--   only as the direct result of something a person does:
--   - When a place is taken out of a trip (the trip is saved with a list of places that no longer
--     has it), the swipe answers about that place are removed, for every traveller. They are answers
--     about a place that no longer exists in the trip. If a trip is saved with no list of places at
--     all, no answer is removed.
--   - When a trip is deleted by its owner, its swipe answers go with it, as its plan and bookings do.
--   - When a person ends a friendship, the row for that pair is removed. When a person deletes their
--     account, their friend link, friendships, summary and swipe answers are removed (item 9).
--
-- WHAT IT DOES NOT CHANGE
--   - Your trips, plans, bookings, files, flight log, lists and links: all kept, none edited.
--   - Friendship opens nothing else: a friend cannot read a trip, a plan, a booking, a file, a
--     wishlist or the flight log. A trip is still shared only by its own link.
--   - A person who is not signed in can read nothing about anyone.
--   - Who may read or change anything that exists today. The rules on site_data are the ones from
--     3.0 (everyone reads public rows, only the admin reads the others, only the admin writes).
--   - Files already attached stay, even for an account that is over the new limit: the limit only
--     stops new files.
--
-- WHAT COULD ONLY BE TESTED ON A STAND-IN, NOT ON SUPABASE ITSELF
--   The rules on storage.objects (see HANDOVER.md, section 1). Three things to know:
--   - The size of a file is read from storage.objects.metadata->>'size', which Supabase Storage fills in.
--     Storage may ask the database for permission BEFORE the size is known. In that case the rule
--     cannot count the new file: it refuses once 200 MB is already used, so an account can end up to
--     one file (8 MB) over. The 8 MB per file is then enforced by the bucket's own size limit, which
--     Storage applies itself.
--   - Two uploads started at the same moment are each checked against the total before either is
--     counted.
--   - Files of a trip that was deleted while its files stayed in Storage are counted for nobody.
--   Until the 4.0 site is live, the 3.x site shows a default price (100 a night, 60 taxes) for a
--   destination you had edited, because its price is no longer in "routes". Run this script when you
--   switch the site to 4.0.
--
-- To undo, see the end of the file.

begin;

-- 0. Stop at once if 3.0 has not been run: every later step builds on its tables.
do $$
begin
  if to_regclass('public.user_data') is null or to_regclass('public.site_data') is null or to_regclass('public.shares') is null then
    raise exception 'The accounts tables are not here yet. Run db/3.0-accounts.sql first, then run this file again.';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Staff-travel prices: a private row, and the move out of the public one
-- ---------------------------------------------------------------------------

-- site_data accepts one more key, "prices", and that key can never be public.
do $$
declare c record;
begin
  -- the list of allowed keys from 2.0 / 3.0 is replaced by the same list plus "prices"
  for c in select con.conname from pg_catalog.pg_constraint con
            where con.conrelid = 'public.site_data'::regclass and con.contype = 'c' and con.conname <> 'site_data_key_known'
              and pg_catalog.pg_get_constraintdef(con.oid) like '%''routes''%'
  loop
    execute pg_catalog.format('alter table public.site_data drop constraint %I', c.conname);
  end loop;
  if not exists (select 1 from pg_catalog.pg_constraint con where con.conrelid = 'public.site_data'::regclass and con.conname = 'site_data_key_known') then
    alter table public.site_data add constraint site_data_key_known check (key in ('routes', 'countries', 'year', 'prices'));
  end if;
  if not exists (select 1 from pg_catalog.pg_constraint con where con.conrelid = 'public.site_data'::regclass and con.conname = 'site_data_prices_private') then
    alter table public.site_data add constraint site_data_prices_private check (key <> 'prices' or is_public = false);
  end if;
end $$;

-- The row itself: { "CODE": { "a": pounds a night, "t": taxes in pounds } }. Empty until something is moved or typed.
insert into public.site_data (key, data, is_public) values ('prices', '{}'::jsonb, false) on conflict (key) do nothing;

-- The move: "a" and "t" of every destination in routes.edits and routes.added go to "prices".
do $$
declare
  r      jsonb;                  -- the public row, as it is
  clean  jsonb;                  -- the same without the two fields
  have   jsonb;                  -- the private row, as it is
  moved  jsonb := '{}'::jsonb;   -- the figures found in the public row
  e      record;
  code   text;
begin
  select s.data into r    from public.site_data s where s.key = 'routes' for update;
  select s.data into have from public.site_data s where s.key = 'prices' for update;
  if r is null or jsonb_typeof(r) <> 'object' then return; end if;
  if have is null or jsonb_typeof(have) <> 'object' then have := '{}'::jsonb; end if;
  clean := r;

  if jsonb_typeof(r->'edits') = 'object' then
    for e in select x.key, x.value from jsonb_each(r->'edits') as x loop
      if jsonb_typeof(e.value) = 'object' and (e.value ? 'a' or e.value ? 't') then
        code := upper(e.key);
        moved := moved || jsonb_build_object(code, coalesce(moved->code, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object('a', e.value->'a', 't', e.value->'t')));
        clean := jsonb_set(clean, array['edits', e.key], e.value - 'a' - 't');
      end if;
    end loop;
  end if;

  if jsonb_typeof(r->'added') = 'array' then
    for e in select (x.ord - 1)::int as pos, x.value from jsonb_array_elements(r->'added') with ordinality as x(value, ord) loop
      if jsonb_typeof(e.value) = 'object' and (e.value ? 'a' or e.value ? 't') then
        code := upper(nullif(e.value->>'i', ''));
        if code is not null then   -- an entry with no code is not a destination the app can show: its figures are only removed
          moved := moved || jsonb_build_object(code, coalesce(moved->code, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object('a', e.value->'a', 't', e.value->'t')));
        end if;
        clean := jsonb_set(clean, array['added', e.pos::text], e.value - 'a' - 't');
      end if;
    end loop;
  end if;

  if moved <> '{}'::jsonb then
    -- a figure that is already in the private row wins over the one found in the public row
    select jsonb_object_agg(m.key, m.value || case when jsonb_typeof(have->m.key) = 'object' then have->m.key else '{}'::jsonb end)
      into moved from jsonb_each(moved) as m;
    update public.site_data set data = have || moved, updated_at = now() where key = 'prices';
  end if;
  if clean <> r then
    update public.site_data set data = clean, updated_at = now() where key = 'routes';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. The limit on attached files: 200 MB for each account, 8 MB for each file
-- ---------------------------------------------------------------------------

-- How many bytes are stored under the trips one person owns. Not callable from the app: it takes any account.
create or replace function public.storage_used(p_owner uuid) returns bigint
language sql stable security definer set search_path to '' as $$
  select coalesce(sum(case when o.metadata->>'size' ~ '^[0-9]{1,15}$' then (o.metadata->>'size')::bigint else 0 end), 0)::bigint
    from storage.objects o
    join public.trips t on t.id = split_part(o.name, '/', 1)
   where o.bucket_id = 'trip-files' and t.owner = p_owner;
$$;

-- May the signed-in person add this file? p_meta is the new row's metadata; its size may not be known yet.
create or replace function public.file_fits(p_meta jsonb) returns boolean
language plpgsql stable security definer set search_path to '' as $$
declare
  u    uuid := (select auth.uid());
  sz   bigint := case when p_meta->>'size' ~ '^[0-9]{1,15}$' then (p_meta->>'size')::bigint end;
  used bigint;
begin
  if u is null then return false; end if;
  if sz is not null and sz > 8388608 then return false; end if;          -- 8 MB for one file
  used := public.storage_used(u);
  if sz is null then return used < 209715200; end if;                    -- size not known yet: only while there is room left
  return used + sz <= 209715200;                                         -- 200 MB in all
end $$;

-- What the app shows: bytes used, and the two limits.
create or replace function public.my_storage() returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare u uuid := (select auth.uid());
begin
  if u is null then raise exception 'sign in first'; end if;
  return jsonb_build_object('used', public.storage_used(u), 'max', 209715200, 'file_max', 8388608);
end $$;

revoke execute on function public.storage_used(uuid), public.file_fits(jsonb), public.my_storage() from public, anon, authenticated;
grant execute on function public.file_fits(jsonb), public.my_storage() to authenticated;

-- The bucket's own limit for one file (already set by 3.0; repeated so that it holds whatever was run before).
do $$
begin
  update storage.buckets set file_size_limit = 8388608 where id = 'trip-files';
exception when undefined_column then null;
end $$;

-- Adding a file: to a trip of your own, as before, and now only while it fits.
drop policy if exists "trip-files: add to own trips" on storage.objects;
create policy "trip-files: add to own trips" on storage.objects for insert to authenticated
  with check (bucket_id = 'trip-files' and public.owns_trip((storage.foldername(name))[1]) and public.file_fits(metadata));

-- ---------------------------------------------------------------------------
-- 3. The limit on each list a person saves: 200,000 bytes
-- ---------------------------------------------------------------------------
-- Looks at every column of user_data but the two that are not lists, and only at a value that is new or changed.
create or replace function public.user_data_size() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  n jsonb := to_jsonb(new);
  o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  k text; v jsonb;
begin
  for k, v in select x.key, x.value from jsonb_each(n) as x loop
    if k not in ('user_id', 'updated_at') and v is distinct from (o->k) and octet_length(v::text) > 200000 then
      raise exception 'Too much is saved in "%": the limit is 200,000 bytes. Remove some entries, then save again.', k using errcode = '23514';
    end if;
  end loop;
  return new;
end $$;
revoke execute on function public.user_data_size() from public, anon, authenticated;
drop trigger if exists user_data_size on public.user_data;
create trigger user_data_size before insert or update on public.user_data for each row execute function public.user_data_size();

-- ---------------------------------------------------------------------------
-- 4. Three more lists in each person's own row: objectives, settings, swipe answers
-- ---------------------------------------------------------------------------
-- objectives [{ id, type, target, by, year }]   settings { home, home_name, home_lat, home_lon, share_bucket }
-- swipes { "<owner id>:<entry id>": "y" or "n" }
-- Existing rows get the empty value; nothing else in them changes. The rules of 3.0 (your own row only) apply.
alter table public.user_data add column if not exists objectives jsonb not null default '[]'::jsonb check (jsonb_typeof(objectives) = 'array');
alter table public.user_data add column if not exists settings   jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object');
alter table public.user_data add column if not exists swipes     jsonb not null default '{}'::jsonb check (jsonb_typeof(swipes) = 'object');
grant update (objectives, settings, swipes) on public.user_data to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Friends: one link for each person, one row for each pair
-- ---------------------------------------------------------------------------
create table if not exists public.friend_links (
  owner      uuid primary key references auth.users(id) on delete cascade,
  token      text not null unique check (token ~ '^[0-9a-f]{32}$'),
  created_at timestamptz not null default now()
);

-- a is always the smaller id, so a pair has one row whoever accepted; via is the person whose link was used
create table if not exists public.friendships (
  a          uuid not null references auth.users(id) on delete cascade,
  b          uuid not null references auth.users(id) on delete cascade,
  via        uuid not null,
  created_at timestamptz not null default now(),
  primary key (a, b),
  constraint friendships_two_people check (a < b),
  constraint friendships_via_one_of_them check (via = a or via = b)
);
create index if not exists friendships_by_b on public.friendships (b);

-- What friends read about a person. Written only by summary_save().
create table if not exists public.summaries (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  data       jsonb not null check (jsonb_typeof(data) = 'object'),
  updated_at timestamptz not null default now()
);

alter table public.friend_links enable row level security;
alter table public.friendships  enable row level security;
alter table public.summaries    enable row level security;

-- Closed to every role: links and friendships are reached through the functions below and in no other way.
revoke all on public.friend_links, public.friendships, public.summaries from anon, authenticated;
grant select on public.summaries to authenticated;
drop policy if exists "summaries: read own" on public.summaries;
create policy "summaries: read own" on public.summaries for select to authenticated using (user_id = (select auth.uid()));

-- Two helpers the functions use. Not callable from the app.
create or replace function public.are_friends(p_a uuid, p_b uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.friendships f where f.a = least(p_a, p_b) and f.b = greatest(p_a, p_b));
$$;

-- What anyone is ever told about another person: an id, a name and a colour. Never an email address.
create or replace function public.person_card(p_user uuid) returns jsonb
language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('user_id', p_user, 'name', coalesce(p.name, 'Someone'), 'color', coalesce(p.color, '#566579'))
    from (select 1) x left join public.profiles p on p.user_id = p_user;
$$;

-- My friend link (made the first time it is asked for), and who became a friend through it.
create or replace function public.friend_link() returns jsonb
language plpgsql security definer set search_path to '' as $$
declare u uuid := (select auth.uid()); t text;
begin
  if u is null then raise exception 'sign in first'; end if;
  insert into public.friend_links (owner, token) values (u, replace(gen_random_uuid()::text, '-', '')) on conflict (owner) do nothing;
  select l.token into t from public.friend_links l where l.owner = u;
  return jsonb_build_object('token', t, 'joined', coalesce((
    select jsonb_agg(public.person_card(case when f.a = u then f.b else f.a end) || jsonb_build_object('since', f.created_at) order by f.created_at)
      from public.friendships f where f.via = u and (f.a = u or f.b = u)), '[]'::jsonb));
end $$;

-- A new link: the old one opens nothing from now on. The friends I already have stay.
create or replace function public.friend_link_reset() returns jsonb
language plpgsql security definer set search_path to '' as $$
declare u uuid := (select auth.uid()); t text := replace(gen_random_uuid()::text, '-', '');
begin
  if u is null then raise exception 'sign in first'; end if;
  insert into public.friend_links (owner, token) values (u, t)
  on conflict (owner) do update set token = excluded.token, created_at = now();
  return jsonb_build_object('token', t);
end $$;

-- Whose link is this? Asked before accepting. A name and a colour, nothing more; nothing at all for a link that does not exist.
create or replace function public.friend_peek(p_token text) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare u uuid := (select auth.uid()); o uuid;
begin
  if u is null then raise exception 'sign in first'; end if;
  select l.owner into o from public.friend_links l where l.token = p_token;
  if o is null then return null; end if;
  return (public.person_card(o) - 'user_id'::text) || jsonb_build_object('mine', o = u, 'already', public.are_friends(u, o));
end $$;

-- Accept a friend link: the two of us are friends from now on. One row for the pair, however often it is opened.
create or replace function public.friend_accept(p_token text) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare u uuid := (select auth.uid()); o uuid;
begin
  if u is null then raise exception 'sign in first'; end if;
  select l.owner into o from public.friend_links l where l.token = p_token;
  if o is null then raise exception 'this link does not work'; end if;
  if o = u then raise exception 'this is your own link'; end if;
  if not public.are_friends(u, o) then
    if (select count(*) from public.friendships f where f.a = u or f.b = u) >= 200
       or (select count(*) from public.friendships f where f.a = o or f.b = o) >= 200 then raise exception 'too many friends'; end if;
    insert into public.friendships (a, b, via) values (least(u, o), greatest(u, o), o) on conflict do nothing;
  end if;
  return public.person_card(o);
end $$;

-- End a friendship. Either of the two can; the row for the pair is removed, and neither reads the other from then on.
create or replace function public.friend_end(p_user uuid) returns boolean
language plpgsql security definer set search_path to '' as $$
declare u uuid := (select auth.uid());
begin
  if u is null then raise exception 'sign in first'; end if;
  delete from public.friendships f where f.a = least(u, p_user) and f.b = greatest(u, p_user);
  return true;
end $$;

-- My friends, each with their summary (null until they have one). Oldest friendship first.
create or replace function public.friends() returns jsonb
language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(public.person_card(x.other) || jsonb_build_object('since', x.created_at, 'summary', s.data) order by x.created_at, x.other), '[]'::jsonb)
    from (select case when f.a = (select auth.uid()) then f.b else f.a end as other, f.created_at
            from public.friendships f where f.a = (select auth.uid()) or f.b = (select auth.uid())) x
    left join public.summaries s on s.user_id = x.other;
$$;

-- One friend's profile (or my own): the name, the colour and the summary. Nothing else about the person.
create or replace function public.friend_profile(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare u uuid := (select auth.uid());
begin
  if u is null then raise exception 'sign in first'; end if;
  if p_user is null or (p_user <> u and not public.are_friends(u, p_user)) then raise exception 'not your friend'; end if;
  return public.person_card(p_user) || jsonb_build_object('summary', (select s.data from public.summaries s where s.user_id = p_user));
end $$;

-- A friend's bucket list (or my own, as friends see it), only while that person has "share my bucket list with friends" on.
-- Each entry is rebuilt from the fields named here, so the private note and anything else on the entry are never returned.
create or replace function public.friend_bucket(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare u uuid := (select auth.uid()); d public.user_data;
begin
  if u is null then raise exception 'sign in first'; end if;
  if p_user is null or (p_user <> u and not public.are_friends(u, p_user)) then return '[]'::jsonb; end if;
  select * into d from public.user_data x where x.user_id = p_user;
  if d.user_id is null or coalesce(d.settings->'share_bucket', 'false'::jsonb) <> 'true'::jsonb or coalesce(jsonb_typeof(d.bucket), '') <> 'array' then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'id', e.value->'id', 'text', e.value->'text', 'place', e.value->'place', 'country', e.value->'country', 'first', e.value->'first',
             'lat', e.value->'lat', 'lon', e.value->'lon', 'best', e.value->'best', 'done', e.value->'done',
             'stops', case when jsonb_typeof(e.value->'stops') = 'array' then (
                        select coalesce(jsonb_agg(jsonb_build_object('name', st.value->'name') order by st.ord), '[]'::jsonb)
                          from jsonb_array_elements(e.value->'stops') with ordinality as st(value, ord)) end)) order by e.ord)
      from jsonb_array_elements(d.bucket) with ordinality as e(value, ord)
     where jsonb_typeof(e.value) = 'object'), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------
-- 6. The summary: counted by the database where it can be, range-checked where the device supplies it
-- ---------------------------------------------------------------------------
-- One figure the device sent: absent means the lowest value allowed; anything that is not a number in range is refused.
create or replace function public.summary_num(p jsonb, p_key text, p_lo numeric, p_hi numeric, p_whole boolean) returns numeric
language plpgsql immutable security definer set search_path to '' as $$
declare v jsonb := p->p_key; n numeric;
begin
  if v is null or v = 'null'::jsonb then return p_lo; end if;
  if jsonb_typeof(v) <> 'number' then raise exception 'summary: "%" is not a number', p_key; end if;
  n := (v #>> '{}')::numeric;
  if n < p_lo or n > p_hi or (p_whole and n <> trunc(n)) then raise exception 'summary: "%" is out of range', p_key; end if;
  return n;
end $$;

-- Save my summary. Countries, codes, flights and kilometres are counted here from my own rows, whatever the device says.
-- The rest comes from the device and is checked; if anything is out of range the call fails and nothing is stored.
create or replace function public.summary_save(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  u      uuid := (select auth.uid());
  yr     int  := extract(year from now())::int;
  codes  jsonb; n_c int; n_f int; n_km bigint; n_fy int; n_kmy bigint;
  cont   int; c_y int; cont_y int;
  stamps jsonb := '[]'::jsonb; objs jsonb := '[]'::jsonb; home text; nxt jsonb := 'null'::jsonb;
  e      jsonb; res jsonb;
begin
  if u is null then raise exception 'sign in first'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'summary: not an object'; end if;

  select coalesce(jsonb_agg(v.code order by v.code), '[]'::jsonb), count(*)::int into codes, n_c
    from public.visited_countries v where v.owner = u;
  -- a flight dated 2000-01-01 has no known date: it counts in the totals and never in a year
  select count(*)::int,
         coalesce(round(sum(case when f.distance_km between 0 and 100000 then f.distance_km else 0 end)), 0)::bigint,
         (count(*) filter (where f.date <> date '2000-01-01' and extract(year from f.date)::int = yr))::int,
         coalesce(round(sum(case when f.distance_km between 0 and 100000 then f.distance_km else 0 end)
                        filter (where f.date <> date '2000-01-01' and extract(year from f.date)::int = yr)), 0)::bigint
    into n_f, n_km, n_fy, n_kmy
    from public.flights f where f.owner = u;

  cont   := public.summary_num(p, 'continents', 0, 6, true)::int;
  c_y    := public.summary_num(p, 'countries_year', 0, n_c, true)::int;
  cont_y := public.summary_num(p, 'continents_year', 0, cont, true)::int;

  if p->'stamps' is not null and p->'stamps' <> 'null'::jsonb then
    if jsonb_typeof(p->'stamps') <> 'array' or jsonb_array_length(p->'stamps') > 195 then raise exception 'summary: "stamps" is out of range'; end if;
    for e in select x.value from jsonb_array_elements(p->'stamps') as x(value) loop
      if coalesce(jsonb_typeof(e), '') <> 'object' or coalesce(jsonb_typeof(e->'cc'), '') <> 'string' or (e->>'cc') !~ '^[A-Z]{2}$' or not (codes ? (e->>'cc')) then
        raise exception 'summary: a stamp is out of range';
      end if;
      stamps := stamps || jsonb_build_object('cc', e->'cc', 'year',
        case when e->'year' is null or e->'year' = 'null'::jsonb then 'null'::jsonb else to_jsonb(public.summary_num(e, 'year', 1900, yr + 1, true)::int) end);
    end loop;
  end if;

  if p->'objectives' is not null and p->'objectives' <> 'null'::jsonb then
    if jsonb_typeof(p->'objectives') <> 'array' or jsonb_array_length(p->'objectives') > 5 then raise exception 'summary: "objectives" is out of range'; end if;
    for e in select x.value from jsonb_array_elements(p->'objectives') as x(value) loop
      if coalesce(jsonb_typeof(e), '') <> 'object' or coalesce(jsonb_typeof(e->'label'), '') <> 'string' or char_length(e->>'label') > 80
         or coalesce(jsonb_typeof(e->'value'), '') <> 'number' or coalesce(jsonb_typeof(e->'target'), '') <> 'number' then
        raise exception 'summary: an objective is out of range';
      end if;
      objs := objs || jsonb_build_object('label', e->'label', 'value', public.summary_num(e, 'value', 0, 1000000000, false),
                                         'target', public.summary_num(e, 'target', 1, 1000000000, false));
    end loop;
  end if;

  home := case when p->'home' is null or p->'home' = 'null'::jsonb then '' when jsonb_typeof(p->'home') = 'string' then p->>'home' end;
  if home is null or home !~ '^[A-Z0-9]{0,4}$' then raise exception 'summary: "home" is out of range'; end if;

  if p->'next' is not null and p->'next' <> 'null'::jsonb then
    e := p->'next';
    if coalesce(jsonb_typeof(e), '') <> 'object' or coalesce(jsonb_typeof(e->'text'), '') <> 'string' or char_length(e->>'text') > 80
       or (e->'code' is not null and e->'code' <> 'null'::jsonb and (jsonb_typeof(e->'code') <> 'string' or char_length(e->>'code') > 3)) then
      raise exception 'summary: "next" is out of range';
    end if;
    nxt := jsonb_build_object('text', e->'text', 'code', coalesce(nullif(e->'code', 'null'::jsonb), '""'::jsonb));
  end if;

  res := jsonb_build_object('countries', n_c, 'codes', codes, 'continents', cont, 'flights', n_f, 'km', n_km,
                            'countries_year', c_y, 'continents_year', cont_y, 'flights_year', n_fy, 'km_year', n_kmy,
                            'stamps', stamps, 'objectives', objs, 'home', home, 'next', nxt);
  insert into public.summaries (user_id, data, updated_at) values (u, res, now())
  on conflict (user_id) do update set data = excluded.data, updated_at = excluded.updated_at;
  return res;
end $$;

-- My own summary, as it is stored (null until the first save).
create or replace function public.my_summary() returns jsonb
language sql stable security definer set search_path to '' as $$
  select s.data from public.summaries s where s.user_id = (select auth.uid());
$$;

-- ---------------------------------------------------------------------------
-- 7. Who sees Places: the admin, and the accounts that opened the admin's wishlist link
-- ---------------------------------------------------------------------------
create or replace function public.my_places() returns boolean
language sql stable security definer set search_path to '' as $$
  select public.is_admin() or exists (
    select 1 from public.share_members m
      join public.shares s on s.id = m.share_id
      join public.app_admin a on a.user_id = s.owner
     where a.id = 1 and s.kind = 'wishlist' and m.user_id = (select auth.uid()));
$$;

-- ---------------------------------------------------------------------------
-- 8. Itinerary swipes: each traveller's yes or no to each place of a trip
-- ---------------------------------------------------------------------------
create table if not exists public.trip_swipes (
  trip_id    text not null references public.trips(id) on delete cascade,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  place_id   text not null check (char_length(place_id) between 1 and 80),
  answer     text not null check (answer in ('y', 'n')),
  updated_at timestamptz not null default now(),
  primary key (trip_id, user_id, place_id)
);
alter table public.trip_swipes enable row level security;
revoke all on public.trip_swipes from anon, authenticated;
grant select, insert, update, delete on public.trip_swipes to authenticated;

-- Is this place in the trip's list of places? An answer can only be about a place that is.
-- It answers no for a trip the person asking cannot see, so it tells a stranger nothing.
create or replace function public.trip_has_place(p_trip text, p_place text) returns boolean
language sql stable security definer set search_path to '' as $$
  select public.trip_access(p_trip) is not null and exists (
    select 1 from public.trips t,
           jsonb_array_elements(case when jsonb_typeof(t.data->'catalog') = 'array' then t.data->'catalog' else '[]'::jsonb end) as c(value)
     where t.id = p_trip and c.value->>'id' = p_place);
$$;

-- Read: everyone who can see the trip (owner, "edit" or "view"). Write: your own answer only, and only while you can see the trip.
drop policy if exists "swipes: read if the trip is visible" on public.trip_swipes;
drop policy if exists "swipes: add own"    on public.trip_swipes;
drop policy if exists "swipes: change own" on public.trip_swipes;
drop policy if exists "swipes: remove own" on public.trip_swipes;
create policy "swipes: read if the trip is visible" on public.trip_swipes for select to authenticated using (public.can_view_trip(trip_id));
create policy "swipes: add own"    on public.trip_swipes for insert to authenticated
  with check (user_id = (select auth.uid()) and public.can_view_trip(trip_id) and public.trip_has_place(trip_id, place_id));
create policy "swipes: change own" on public.trip_swipes for update to authenticated
  using (user_id = (select auth.uid()) and public.can_view_trip(trip_id))
  with check (user_id = (select auth.uid()) and public.can_view_trip(trip_id) and public.trip_has_place(trip_id, place_id));
create policy "swipes: remove own" on public.trip_swipes for delete to authenticated
  using (user_id = (select auth.uid()) and public.can_view_trip(trip_id));

-- THIS RULE REMOVES ROWS: when a trip is saved with a list of places that no longer has a place, the answers about
-- that place are removed, for every traveller. A save with no list of places at all removes nothing.
create or replace function public.trips_swipes_tidy() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if jsonb_typeof(new.data->'catalog') = 'array' and (new.data->'catalog') is distinct from (old.data->'catalog') then
    delete from public.trip_swipes s
     where s.trip_id = new.id
       and not exists (select 1 from jsonb_array_elements(new.data->'catalog') as c(value) where c.value->>'id' = s.place_id);
  end if;
  return null;
end $$;
drop trigger if exists trips_swipes_tidy on public.trips;
create trigger trips_swipes_tidy after update of data on public.trips for each row execute function public.trips_swipes_tidy();

-- The people on a trip, for anyone who can see it: the owner first, then whoever opened its link. Names and colours only.
create or replace function public.trip_people(p_trip text) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
begin
  if public.trip_access(p_trip) is null then raise exception 'not allowed'; end if;
  return (
    select coalesce(jsonb_agg(public.person_card(x.user_id) order by x.ord, x.since, x.user_id), '[]'::jsonb)
      from (select t.owner as user_id, 0 as ord, t.created_at as since from public.trips t where t.id = p_trip
            union all
            select m.user_id, 1, m.joined_at from public.shares s join public.share_members m on m.share_id = s.id
             where s.kind = 'trip' and s.trip_id = p_trip) x);
end $$;

-- ---------------------------------------------------------------------------
-- 9. Deleting an account covers the new tables
-- ---------------------------------------------------------------------------
-- The same function as in 3.0, with the four new tables named one by one before the login itself goes.
create or replace function public.delete_my_account() returns boolean
language plpgsql security definer set search_path to '' as $$
declare u uuid := (select auth.uid());
begin
  if u is null then raise exception 'sign in first'; end if;
  if public.is_admin() then raise exception 'The admin account cannot be deleted from the app.'; end if;
  delete from public.trip_swipes  where user_id = u;          -- my answers on other people's trips
  delete from public.friendships  where a = u or b = u;
  delete from public.friend_links where owner = u;
  delete from public.summaries    where user_id = u;
  delete from auth.users where id = u;   -- trips, plans, bookings, flights, lists, links and profile go with it
  return found;
end $$;

-- Who may call what. Helpers and the trigger function: nobody. The rest: signed-in people only.
revoke execute on function public.are_friends(uuid, uuid), public.person_card(uuid), public.summary_num(jsonb, text, numeric, numeric, boolean), public.trips_swipes_tidy(),
  public.friend_link(), public.friend_link_reset(), public.friend_peek(text), public.friend_accept(text), public.friend_end(uuid), public.friends(),
  public.friend_profile(uuid), public.friend_bucket(uuid), public.summary_save(jsonb), public.my_summary(), public.my_places(),
  public.trip_has_place(text, text), public.trip_people(text), public.delete_my_account()
  from public, anon, authenticated;
grant execute on function public.friend_link(), public.friend_link_reset(), public.friend_peek(text), public.friend_accept(text), public.friend_end(uuid), public.friends(),
  public.friend_profile(uuid), public.friend_bucket(uuid), public.summary_save(jsonb), public.my_summary(), public.my_places(),
  public.trip_has_place(text, text), public.trip_people(text), public.delete_my_account()
  to authenticated;

-- >>> later 4.0 sections go above this line <<<

commit;

-- A check to run afterwards (it only reads): one line.
--   select (select s.is_public from public.site_data s where s.key = 'prices') as prices_public,
--          (select count(*) from public.site_data s, jsonb_object_keys(s.data) k where s.key = 'prices') as destinations_with_a_price,
--          (select coalesce(bool_or(jsonb_path_exists(s.data, '$.edits.*.a') or jsonb_path_exists(s.data, '$.edits.*.t')
--                                or jsonb_path_exists(s.data, '$.added[*].a') or jsonb_path_exists(s.data, '$.added[*].t')), false)
--             from public.site_data s where s.key = 'routes') as prices_left_in_the_public_row,
--          (select count(*) from pg_catalog.pg_policies p where p.schemaname = 'storage' and p.tablename = 'objects'
--              and p.policyname = 'trip-files: add to own trips' and p.with_check like '%file_fits%') as file_limit_rule,
--          (select count(*) from pg_catalog.pg_trigger t where t.tgrelid = 'public.user_data'::regclass and t.tgname = 'user_data_size') as list_limit_trigger;
-- prices_public and prices_left_in_the_public_row should be false; file_limit_rule and list_limit_trigger should be 1.
-- A second line, for the friends and swipes part (it only reads):
--   select (select count(*) from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'user_data'
--              and c.column_name in ('objectives', 'settings', 'swipes')) as new_lists,
--          (select count(*) from pg_catalog.pg_class k join pg_catalog.pg_namespace n on n.oid = k.relnamespace where n.nspname = 'public'
--              and k.relname in ('friend_links', 'friendships', 'summaries', 'trip_swipes') and k.relrowsecurity) as new_tables_with_rules,
--          (select count(*) from pg_catalog.pg_trigger t where t.tgrelid = 'public.trips'::regclass and t.tgname = 'trips_swipes_tidy') as swipe_tidy_trigger,
--          has_function_privilege('anon', 'public.friends()', 'execute') as visitors_can_ask_for_friends;
-- new_lists should be 3, new_tables_with_rules 4, swipe_tidy_trigger 1, visitors_can_ask_for_friends false.

-- ---------------------------------------------------------------------------
-- To undo sections 2 and 3 (the limits):
--   begin;
--   drop policy "trip-files: add to own trips" on storage.objects;
--   create policy "trip-files: add to own trips" on storage.objects for insert to authenticated
--     with check (bucket_id = 'trip-files' and public.owns_trip((storage.foldername(name))[1]));
--   drop function public.my_storage(); drop function public.file_fits(jsonb); drop function public.storage_used(uuid);
--   drop trigger user_data_size on public.user_data; drop function public.user_data_size();
--   commit;
-- To undo sections 4 to 9 (friends, summaries, swipes). THIS DELETES every friendship, friend link, summary and swipe
-- answer, and the objectives, home city and bucket-list swipe answers of every person: ask before doing it.
--   begin;
--   drop trigger trips_swipes_tidy on public.trips; drop function public.trips_swipes_tidy();
--   drop function public.trip_people(text);
--   drop table public.trip_swipes;   drop function public.trip_has_place(text, text);
--   drop function public.my_places(); drop function public.my_summary(); drop function public.summary_save(jsonb);
--   drop function public.summary_num(jsonb, text, numeric, numeric, boolean);
--   drop function public.friend_bucket(uuid); drop function public.friend_profile(uuid); drop function public.friends();
--   drop function public.friend_end(uuid); drop function public.friend_accept(text); drop function public.friend_peek(text);
--   drop function public.friend_link_reset(); drop function public.friend_link();
--   drop function public.person_card(uuid); drop function public.are_friends(uuid, uuid);
--   drop table public.summaries, public.friendships, public.friend_links;
--   alter table public.user_data drop column objectives, drop column settings, drop column swipes;
--   commit;
--   and run section 4 of db/3.0-accounts.sql again for delete_my_account (it puts the old function back).
-- Section 1 is not undone by a script: the prices are safe in the private row, and putting them back into the
-- public row would publish them again. Ask before doing this: it is easier to get right together.
-- ---------------------------------------------------------------------------
