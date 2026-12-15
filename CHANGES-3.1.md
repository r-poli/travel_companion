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

## Asked for by the owner on 14 December 2026

This part needs a database script: **`db/3.1-lists.sql`**, run once in Supabase after `db/3.0-accounts.sql`. It adds
no table and changes no row. Until it is run the site works, with two things missing: a shared wishlist shows
Top 10 only, and the owner of a bucket list does not see what friends answered.

- **Places, for everyone but the admin:** each city has "More about …": all the highlights, the best time to visit,
  the recommended stay, the flight, the season, the country snapshot, the weather through the year, the map links
  and "Create travel guide". Still no prices.
- **A shared wishlist shows Top 10 and Interested.** Before, only Top 10 (the admin's Wishlist). Visited and Not
  interested are still never shown. This also applies to links that were already sent.
- **What friends chose is on each destination**, as a small box with their name: three stars for Top 10, one for
  Interested. The "Most wanted" line and the long lists under Sharing are gone.
- **Bucket list, a trip with its places.** An entry holds up to twenty named places. They come from pins on the map,
  or from pasted text: an assistant's answer ("Copy a question for an assistant" writes the question; it holds the
  name of the entry and nothing else), Google Maps links that carry coordinates, a Google Maps export of saved
  places, or lines such as `El Calafate, -50.34, -72.26`. A file is read on the device and not uploaded.
  A "Want to go" list exported from Google Maps as a spreadsheet has names and no coordinates, so it cannot be
  used as it is.
- **Best months can be chosen by the person**, and a note added, for each entry. The chosen months replace the
  app's in the card, the order and the "When to go" grid.
- **"Plan this trip" starts the guide from the entry's places.** They are the first places of the new trip, under a
  category "Bucket list"; the assistant is asked for places in and around them. Without an assistant the trip is
  created with those places alone. Places more than 60 km apart tick "Road trip".
- **A friend picks on a shared bucket list:** Interested or Not interested on each entry, under Bucket list. The
  picks are kept in the friend's own account; the owner of the list sees them on each entry, by name.

Files: `db/3.1-lists.sql` (new), `tests/db/accounts.test.mjs` (one new test), `lib.js` (`parsePlaces`),
`tests/web/lib.test.js`, `plan.js`, `mylist.js`, `index.html`, `guide/engine.js`, `guide/styles.css`, `account.js`,
`privacy.html`, `tests/web/fake-supabase.js`, `tests/web/smoke.js`.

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

### Later on 14 December 2026 (version 3.1.2)

- **Countries visited vs. target** (Flights, Countries). When the bucket list has countries that are not ticked as
  visited, the figure reads "25 / 37": visited, then visited plus those still to go. A second box counts the ones
  to go, a line names them, and they are shaded on the map. The countries come from the entries that are not done:
  an entry's country and the countries of its places. An entry that only names a city is not counted. The page
  reads the person's own `user_data.bucket`; no database change. With nothing to go, the page is as before.
- The second tab of Explore is now called "Explore by month".
- The owner's own bucket list was prepared from a Google Maps "Want to go" export as a one-off query kept outside
  the repository (it holds personal places). No import feature was added to the app.

Checked in a browser against the stand-in database: the figure, the list of countries to go, the shading, a tick
that moves a country from "to go" to visited, a done entry and another person's list left out, markup in a country
name ignored, and the page with an empty bucket list. Not run: the three test suites; nothing on the real database.

### 15 December 2026 (version 3.1.3), asked for by the owner

- **The year planner is taken out of the page.** What a person had saved in it stays in their account
  (`user_data.year`): nothing is deleted, and the page no longer reads or changes it. The leave-day helpers in
  `lib.js` and their tests stay. Mentions of the year planner in WEBAPP.md and BACKLOG.md describe the past.
- **Flights tab (Plan).** For the admin, the line about what is listed and the "Figures checked" line now sit
  inside "Manage country data". Other people have no Manage section, so for them the line stays under the list.
  The "Signed in as" line is at the foot of the tab, as on Guides and Log.
- **Top bar.** On a phone the bar of the main page was 44 px high and the bar of Guides and Log 54 px. All are 54.
- **Bucket list tab.** The opening sentence and the "to do / done" count are gone. "When to go" is first. The form
  is shown only after "Add new destination" (or Change on an entry, or a tap on a country on the map), and closes
  after saving or Cancel. An entry on a list someone shared has "Add to my list": a copy of its places, months and
  note becomes an entry of the person's own; an entry with the same name is not copied twice. No database change:
  the copy is saved in the person's own row like any entry.
- **Phone layout of the bucket list.** Two columns of figures on every card, shorter wording so the values fit on
  one line, the per-country lines of a multi-country trip folded under "By country", larger touch targets.

Checked in a hidden browser at phone width against the stand-in database, by script and by looking at pictures:
all of the above as the admin (22 checks), and the Flights tab as a second person. One scripted check ("the lines
are not visible while Manage is closed") reported a failure that the picture showed to be the check's own fault.
Not checked: desktop width, the dark theme, a tap on the map opening the form, Guides and Log after the change to
the bar (their files were not touched). Not run: the three test suites (`smoke.js` was changed to press the new
button first). Nothing on the real database, a real phone or Safari.
### 15 December 2026, later (version 3.1.4), asked for by the owner

- **Bucket list order.** The map is first, then "When to go", then the list, each under its own title ("On the map",
  "When to go", "My list"). This replaces "When to go is first" in the note above.
- **Map drawn over the bottom bar (fixed).** On a phone the map showed through the tab bar at the bottom. The map
  now keeps to its own layer (`#ml-map,#map{isolation:isolate}`).
- **Browser test fixed.** `tests/web/smoke.js` looked for "From London"; the card now says "Flight from London", and
  the test opens the form with "Add new destination" before filling it in. Not re-run on GitHub yet.
- **Checked** in a hidden Edge window with a stand-in database, phone width and 1200 px: the order and the three
  titles, the bottom bar above the map, the top bar the same height on the three pages, and the bucket list and
  copy checks of 3.1.3 again. **Not checked:** the three test suites (GitHub runs them), dark theme, a real phone,
  Safari, the real database.
### 15 December 2026, evening (version 3.1.5), asked for by the owner: a better-looking Log

- **Log tab** (`flights/flights.js`, `flights/index.html`). A dark summary strip on top (flights, km flown, airports,
  airlines). Flights are grouped under a heading per year, with the count and the km of that year; flights with no
  date come last. Each flight is a card: the day and month on the left, the two airport codes joined by a dotted
  line with a plane, the airport names, then airline, distance, aircraft and cabin as small labels, and the note.
- The six tabs sit on one row on a wide screen. The number tiles in Stats and Countries have an orange top edge.
- Looks only: nothing about what is saved, searched or who sees what has changed. The search and Edit work as before.
- **Checked** in a hidden Edge window with a stand-in database and five made-up flights, phone width and 1200 px:
  the year headings, the summary numbers, a note with markup staying text, no sideways scrolling, the search
  narrowing the list, Edit opening the right flight, the Stats tab, the empty log. **Not checked:** the three test
  suites (GitHub runs them), dark theme, the Map / Milestones / To complete tabs, a real phone, Safari, a log with
  hundreds of flights.
