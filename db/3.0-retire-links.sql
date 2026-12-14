-- Travel Companion 3.0, last step: retire the personal links
-- ===========================================================
-- Run this AFTER the new version of the site is live and you have signed in to it once.
-- Do not run it while the old site (1.3 or 2.0) is still the one people open: the old site
-- uses one of these functions to recognise you as the admin, and would stop letting you in.
--
-- What it does
--   Switches off the personal links ("?invite=...") and the travel-companion passwords.
--   From then on a link of that kind opens nothing, and people need an account.
--
-- What it keeps
--   The tables behind the links (srp_invites, srp_invite_trips, srp_admin) and the functions
--   themselves stay where they are, unused, so this step can be reversed. Nothing is deleted.
--
-- Safe to run twice.

do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('companion_open', 'companion_trip', 'companion_save_plan', 'companion_save_catalog', 'companion_attach', 'companion_detach',
                         'srp_get_picks', 'srp_save_picks', 'srp_admin_list', 'srp_admin_create_invite', 'srp_admin_delete_invite', 'srp_admin_clear_picks')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;

-- To bring the links back (the old site would work again as well):
--   do $$ declare f regprocedure; begin
--     for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace
--       and p.proname in ('companion_open', 'companion_trip', 'companion_save_plan', 'companion_save_catalog', 'srp_get_picks', 'srp_save_picks',
--                         'srp_admin_list', 'srp_admin_create_invite', 'srp_admin_delete_invite', 'srp_admin_clear_picks')
--     loop execute format('grant execute on function %s to anon, authenticated', f); end loop;
--     for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('companion_attach', 'companion_detach')
--     loop execute format('grant execute on function %s to authenticated', f); end loop;
--   end $$;
--
-- Later, once you are sure nobody needs the old picks, the leftovers can be removed for good:
--   drop table public.srp_invite_trips, public.srp_invites, public.srp_admin;   -- and the functions named above
