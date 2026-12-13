# Trip guides (part of Travel Companion)

Read `../HANDOVER.md` (how this is built, the rules) and `../BACKLOG.md` (what is next, what the owner rejected)
before changing anything here. Propose a feature and wait for the owner's approval before building it.

What matters most in this folder:

- `engine.js` draws one trip in `start(T, SH, ACC)`. `ACC.role` is `owner`, `edit` or `view`; use `canEdit()`,
  `canTrip()`, `canPriv()`, `canBook()` and never the variable `admin`, which only means "signed in".
- Everything shown is escaped with `esc()`, including Leaflet tooltips and popups. Text from an assistant goes
  through `parseAi()` and the cleaning functions first.
- A person with "edit" changes the plan directly and the places only through `trip_save_catalog()`. They never
  write the trip itself or the bookings.
- No inline scripts on this page: its content security policy forbids them.
- After a change: `node tests/web/smoke.js`, and look at the screen at 390 × 844.
