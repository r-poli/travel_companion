# Travel Companion 3.0: what changed

An account for every person, and sharing by link. How to update, step by step, is in [WEBAPP.md](WEBAPP.md)
("Updating to version 3.0"). Photo Atlas is untouched.

## Files

Changed

- `index.html`: sign-in through the account window; each person's own wishlist, year planner and new bucket list;
  the Sharing panel (your links, what is shared with you); Manage destinations and country data for the admin only
- `guide/engine.js`: every signed-in person has their own trips; trips shared with you (to view or to edit, with or
  without bookings); "Share this trip" replaces travel companions
- `flights/flights.js`: each person's own flight log
- `guide/index.html`, `flights/index.html`: the account window; the bot-check services allowed
- `guide/styles.css`, `theme.js`, `sw.js`, `version.js`, `config.js` (two new settings: `captcha`, `contact`)
- `WEBAPP.md`, `guide/NEW-TRIP.md`

New

- `account.js`, `privacy.html`
- `db/3.0-accounts.sql`, `db/3.0-retire-links.sql`, `db/show-database-structure.sql`
- `tests/db/` (`accounts.test.mjs`, `fixture.sql`)
- `CHANGES-3.0.md`

`config.js` in this package has the new settings with the bot check left empty: keep your own two Supabase lines.

## How it was checked, and how it was not

Checked

- Database: 13 tests on a real Postgres engine, starting from a rebuild of the database's structure. They include
  that the script leaves every existing row of every existing table exactly as it was, that a new person sees
  nothing of anyone else, each stage of a shared trip, and deleting an account.
- Browser: 24 checks in a headless Chromium with a stand-in database, as two different people: Plan, a trip, a link
  to a wishlist, a bucket list and a trip, view-only and edit access, a flight log, deleting an account. Plus a run
  of a brand-new visitor (sign up, create a trip, rename, sign out and in, forgotten password, old links).
- Logic: 12 tests. Photo Atlas's own 207 tests give the same result as before.

Not checked

- Anything on your real Supabase project: the scripts, sign-up with real email, the confirmation and reset links,
  the bot check (no key was available), deleting an account (it needs the database to allow removing a login),
  and the rules on stored tickets.
- A real phone, Safari, the installed app, the service worker.

Try it on a copy of the site first, with a second email address of your own as the "other person".
