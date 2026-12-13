# Travel Companion 3.1: what changed

Explore starts from your own list, everyone but the admin gets Places in place of Plan, and the countries you
have visited are on a map. No database script: 3.1 runs on the database as 3.0 leaves it. Photo Atlas is untouched.

Like 2.0 and 3.0, this has **never been deployed**. Put 3.0 live first ([WEBAPP.md](WEBAPP.md), "Updating to
version 3.0"); 3.1 is then only a change of files.

## What a person sees

- **Explore, My list** (signed in). The bucket list moved here from Plan. An entry can have a country (chosen from
  a list or by tapping the map), a pin, or one of the cities. For each, the app shows the best months, whether now
  is a good time, the safety level, the cost level, the UK travel advice link and the flight time from London. The
  map tints the countries on the list; "When to go" has one row per entry and twelve months across. Order by best
  soon, safest, cheapest or nearest. The month map is the second tab, "By month", unchanged. A visitor who is not
  signed in sees the month map alone, as before.
- **Places** (everyone but the admin). In place of Plan: one card per city with two highlights and its best months,
  two buttons (Interested, Not for me), a search box and three views. No prices, taxes, nights, airports, ranking
  or year planner. The choices go where they went (`user_data.plan.f`), so the wishlist link still works.
- **Plan** (the admin) is unchanged, and gains "Most wanted": the cities the people who shared their wishlist with
  the admin are interested in.
- **Flights, Countries**: a world map above the list. Visited countries are filled; tapping a country ticks or
  unticks it. The map has no tiles, so it works offline.
- **A trip without an assistant**: the new-trip wizard offers "Start empty and add places by hand". The person taps
  a map to say where the trip is; places are then added in the Catalogue.
- A list someone shared with you shows the same figures under each entry.
- **On a phone**, a signed-in person moves between the four sections with a bar at the bottom, on every page
  (inside a trip the trip's own bar stays).
- **The first minutes**: a new person's home page shows three steps (name and colour, first places, plan a trip)
  until something is on a list or they hide it.
- **Removed**, with nothing a person could still reach: the code and hidden markup of the personal links, pasted
  picks, the backup code and the one-file mode (about a quarter of `plan.js`), and three unused functions in
  `guide/engine.js`. Wishlist, Visited, Not interested and Undecided work as before.

- **Download everything I saved**: a button in the Account window, above "Delete my account". It makes one file
  on the device with the person's trips, lists, flights and visited countries. Share links are listed without
  their secret part. Nothing is sent anywhere. The privacy note says so.
- **Windows that keep the keyboard**: the Tab key stays inside the account window and the sheets while they are
  open, and screen readers are told they are dialogs.
- **Words**: messages that pointed at files or steps that no longer exist were reworded.
- **Colours**: the main page and the other pages now understand each other's colour names; My list's map follows
  the dark theme.

### Asked for by the owner on 13 December 2026

- **The four sections have new names** for a signed-in person: Bucket list (was Explore), Flights (was Plan;
  Places for everyone but the admin), Guides, Log (was Flights). A visitor still sees Explore. The documents and
  the code still say Explore, Plan and Flights for the same things.
- **A bucket-list entry can be a trip through several places**: write its name and drop up to ten pins. The card
  shows each country, the months that are good at every stop, and the highest risk and cost.
- **Plan this trip** on every bucket-list entry opens the new-trip form with its name, place and first good month.
- **Places has four choices** for each city: Top 10 (ten at most), Interested, Not interested, Undecided. Only the
  admin has the full range (Wishlist, Visited, prices, filters). A person's shared wishlist is their Top 10;
  sharing the Interested ones too needs a database change and is not built.
- **Plan**: the summary, Most wanted, the figures' dates and Sharing moved below the list.
- **Plan: "Nights away" and "Include poor fits" are removed.** No destination is hidden for its length any more.
  Each one is priced at its own shortest recommended stay, and the row says how many nights that is; the table
  inside a destination still shows 3, 8 and 14 nights. "Create travel guide" uses that stay. A leaving date still
  sets the month. `TCLib.fits` stays in `lib.js` with its tests but the page no longer calls it.
- **Plan: "Leaving on" is removed.** The month is chosen by hand; "Create travel guide" no longer carries a date.
- **Phone view**: the Show choices are one row in Plan and in Places, the account line is one row, a Places card
  has its four buttons in one row, and the bucket-list map and form are shorter.
- **A trip's link lets people change the plan and the places from the start** (it was view-only until the owner
  ticked a box). The section is called "Plan this trip together". What a co-planner still cannot do is listed in
  HANDOVER.md, section 1.

## Files

New

- `map.js`, `plan.js`: the two scripts that were inside `index.html`, moved as they were
- `data/world.js` (the map shapes), `data/destinations.js` (the built-in destinations)
- `world.js`: `TCWorld`, the shapes decoded once, and the table that joins them to `flights/countries.js`
- `mylist.js`: Explore, My list
- `tests/web/world.test.js`; `tests/web/devserver.py` (the site with the stand-in database, for a machine without Node)
- `.github/workflows/tests.yml`: the three test suites on every push

Changed

- `index.html`: markup and styles only; no inline script, and `'unsafe-inline'` is gone from `script-src`
- `lib.js`: `bestMonths`, `topMonths`, `monthsUntil`, `inPolygon`, `shapeAt`
- `flights/flights.js`, `flights/index.html`: the countries map
- `guide/engine.js`: the empty trip; the link to Plan reads Places for people who are not the admin
- `theme.js`: `TCPlanName()`; the Tab key kept inside open windows
- `account.js`: "Download everything I saved"; `privacy.html`: one sentence about it
- `guide/index.html`, `guide/styles.css`, `flights/index.html`: dialog roles, colour names
- `sw.js`: the new files in the offline list
- `tests/web/lib.test.js`, `tests/web/smoke.js`

## Tested, and not

Checked in a browser at phone size against the stand-in database (`tests/web/devserver.py`), as the admin and as a
second person: the visitor's page under the strict policy, Plan, Places (a choice saved and kept), My list (add by
country, by city, by pin; edit; the figures; the map; "When to go"; By month), Most wanted, the shared bucket list
with figures, the countries map (a tap ticks the country and saves it), an empty trip created and opened on every
tab, a place added to it by hand and saved; after the clean-up, Plan again (a status saved, the Wishlist and Visited
views, Sharing, Manage); the bottom bar on the main page and on Guides; the welcome steps for a new person; the downloaded file's
content as the admin (one trip, no link secret); the Tab key in the account window and a trip's sheet; My list and
Flights in the dark theme. No console errors.

**Not run: any of the three test suites.** The machine this was built on could not run Node. `lib.test.js` and
`world.test.js` have new cases and `smoke.js` was changed to match Places and My list; all three must be run, and
fixed where they fail, before this goes live. Nothing has met the real database, a real phone or Safari.
