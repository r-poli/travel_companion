# Travel Companion 2.0: what changed

Everything in this list concerns the website (Explore, Plan, Guides, Flights). Photo Atlas is untouched.
How to update, and what each new thing does, is in [WEBAPP.md](WEBAPP.md).

## Files

Changed

- `index.html`: Plan (nights, date, search, sort, airport, seasonal routes, freshness line, Manage destinations,
  Manage country data, year planner), new look, dark theme, security policy
- `guide/engine.js`: day colours, 45-day trips, editing of days, trip and places, drag and drop, timetable, today
  card, tick-off, near me, sunset per day, booking shortcuts, tickets, emergency card, converter, offline card,
  wrap-up, bottom bar, escaped map tooltips
- `guide/styles.css`, `guide/index.html`, `flights/index.html`: new look, dark theme, security policy
- `flights/flights.js`: escaped map tooltips; the Add form can open filled in from a trip's flight booking
- `sw.js`: version from `version.js`, new files saved for offline, saved tickets kept across updates
- `guide/NEW-TRIP.md`, `README.md` (a pointer to WEBAPP.md)

New

- `version.js`, `theme.js`, `lib.js`
- `db/2.0-additions.sql` (run once in Supabase)
- `vendor/sortable.min.js`, `vendor/sortable.LICENSE.txt`, `vendor/THIRD_PARTY.md`
- `tests/web/` (`lib.test.js`, `smoke.js`, `harness.js`, `fake-supabase.js`)
- `WEBAPP.md`, `CHANGES-2.0.md`

## How it was checked, and how it was not

Checked: 12 logic tests; 14 browser checks in a headless Chromium at phone and desktop sizes, plus wider runs of
every new screen, with a stand-in for the database; no page errors and no security-policy refusals in any run.
Photo Atlas's own 207 tests give the same result as before the change.

Not checked: against your real Supabase project (including `db/2.0-additions.sql`, which was written without
sight of `setup.sql`); on a real phone, in Safari, or installed to the home screen; the service worker (it only
runs over https); dragging with a finger rather than a mouse; opening a PDF ticket from the installed app.

Try it on a copy of the site first.
