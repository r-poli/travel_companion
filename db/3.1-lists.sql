-- Travel Companion 3.1: what a shared list shows, and picks on a shared bucket list
-- =========================================================================
-- Run once in Supabase, after db/3.0-accounts.sql: SQL Editor -> New query -> paste this whole file -> Run.
-- It runs as one unit: if any step fails, nothing is changed. It is safe to run a second time.
--
-- WHAT IT CHANGES
--   1. A wishlist shared by link now shows two groups: the places marked Wishlist or Top 10, as before,
--      and the places marked Interested. Until now only the first group was shown.
--      This applies to links that were already sent: the people who opened them see Interested too.
--   2. A new function, share_picks. The owner of a bucket list link reads what each person who opened
--      the link said about the entries: Interested or Not interested, with that person's name and colour.
--      Each person's picks are kept in their own account. Only the owner of the link can read them
--      this way, and never an email address.
--
-- WHAT IT DOES NOT CHANGE
--   - No table, no column and no row: nothing is added, moved or deleted.
--   - Who may open a list: still only the owner and the people who opened the link, signed in.
--   - Places marked Visited or Not interested are still not shown to anyone.
--
-- Until this script is run, the 3.1 site works: shared lists show the first group only, and picks on a
-- bucket list are saved but the owner of the list does not see them yet.

begin;

-- A wishlist or a bucket list that was shared with me (or my own, as others see it).
create or replace function public.shared_list(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare u uuid := (select auth.uid()); s public.shares; d public.user_data; who jsonb; f jsonb;
begin
  select * into s from public.shares where id = p_id;
  if s.id is null or (s.owner <> u and not exists (select 1 from public.share_members where share_id = s.id and user_id = u)) then raise exception 'not shared with you'; end if;
  select * into d from public.user_data where user_id = s.owner;
  select jsonb_build_object('owner_name', coalesce(p.name, 'Someone'), 'owner_color', coalesce(p.color, '#566579')) into who from (select 1) x left join public.profiles p on p.user_id = s.owner;
  if s.kind = 'wishlist' then
    f := case when jsonb_typeof(d.plan->'f') = 'object' then d.plan->'f' else '{}'::jsonb end;
    return who || jsonb_build_object('kind', 'wishlist',
      'codes',      coalesce((select jsonb_agg(e.key order by e.key) from jsonb_each_text(f) e where e.value = 'w'), '[]'::jsonb),
      'interested', coalesce((select jsonb_agg(e.key order by e.key) from jsonb_each_text(f) e where e.value = 'i'), '[]'::jsonb));
  elsif s.kind = 'bucket' then
    return who || jsonb_build_object('kind', 'bucket', 'items', coalesce(d.bucket, '[]'::jsonb));
  end if;
  raise exception 'not a list';
end $$;

-- What the people who opened my bucket list link said about its entries. For the owner of the link only.
create or replace function public.share_picks(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare s public.shares;
begin
  select * into s from public.shares where id = p_id and owner = (select auth.uid());
  if s.id is null then raise exception 'not your link'; end if;
  if s.kind <> 'bucket' then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('name', coalesce(p.name, 'Someone'), 'color', coalesce(p.color, '#566579'),
             'picks', case when jsonb_typeof(d.plan->'b'->(p_id::text)) = 'object' then d.plan->'b'->(p_id::text) else '{}'::jsonb end) order by m.joined_at)
      from public.share_members m
      left join public.profiles p on p.user_id = m.user_id
      left join public.user_data d on d.user_id = m.user_id
     where m.share_id = p_id), '[]'::jsonb);
end $$;

-- For signed-in people only.
revoke execute on function public.shared_list(uuid), public.share_picks(uuid) from public, anon;
grant execute on function public.shared_list(uuid), public.share_picks(uuid) to authenticated;

commit;

-- To undo: run section 4 of db/3.0-accounts.sql again for shared_list (it puts the old function back), and
--   drop function public.share_picks(uuid);
