# Travel Companion (the web app)

The website in this repository: track where you have been, decide where to go next, and plan it. It is a set of
static pages that talk to a Supabase database. This file is for the person who runs a copy of the site. (The
Windows photo app in the same repository, Photo Atlas, is described in `PHOTOATLAS.md` and `CLAUDE.md`.)

Since 4.0 the site has three sections, named for what a person is doing:

| Section | Page | What it is for |
|---|---|---|
| My profile | `profile/`, `flights/` | The profile: a globe, totals, objectives, stamps and milestones. Its tabs: Profile, Flight log (Log and Stats), Countries (`flights/#countries`), Friends with the friends board. A visitor who is not signed in sees the front page instead, with a map to tap. |
| Bucket list | `index.html#map` | The bucket list: Where to go (a map), When to go, My bucket list, and Shared with you, where an entry of a friend's list can be added to your own. For the admin only, the route planner (`index.html#routes`); for the people the admin shared the wishlist link with, Places. |
| Travel guides | `guide/` | One booklet per trip, with a cover: day-by-day itinerary, maps, bookings, checklist, practical facts, and the swipe on a trip's places. Each person's own trips, and trips shared with them by link. |

The names were Been, Next and Plan in 4.0.0; since 4.0.1 people read My profile, Bucket list and Travel guides.
Older parts of this file still say Explore (now Bucket list), Plan (now the route planner inside Bucket list),
Guides (now Travel guides) and Flights (now the flight log inside My profile).

## Contents

- [Setting it up](#setting-it-up)
- [Updating to version 4.0](#updating-to-version-40)
- [What is new in 4.0](#what-is-new-in-40)
- [Seeing and removing an account](#seeing-and-removing-an-account)
- [Updating to version 3.0](#updating-to-version-30)
- [What is new in 3.1](#what-is-new-in-31)
- [What is new in 3.0](#what-is-new-in-30)
- [What was new in 2.0](#what-was-new-in-20)
- [Keeping the figures up to date](#keeping-the-figures-up-to-date)
- [On a trip](#on-a-trip)
- [What leaves your device](#what-leaves-your-device)
- [Limits worth knowing](#limits-worth-knowing)
- [For developers](#for-developers)

## Setting it up

1. `config.js` holds the address of your Supabase project and its **publishable** key, the public key of the bot
   check, and a contact address for the privacy note. Never put a secret key there: this file is public.
2. The database is created by your `setup.sql` (kept outside this repository) and then by `db/3.0-accounts.sql`,
   `db/3.1-lists.sql` and `db/4.0-profile.sql`, in that order. (`db/2.0-additions.sql` is not needed any more:
   3.0 contains it.)
3. Serve the folder over https (GitHub Pages does). The app installs to a phone's home screen from the browser's
   Share or menu. Safari on an iPhone has no install prompt, so a signed-in person there is shown one line once:
   "Add to Home Screen: tap Share, then Add to Home Screen."

## Updating to version 4.0

Do the steps in this order. Version 3.0 and 3.1 must already be in place: the script stops with a message if the
3.0 tables are not there.

1. **Back up.** Take a backup of the database in Supabase if your plan offers one. If it does not, open **Table
   editor**, open `site_data` and export it: that is the one table in which this update moves something. Keep a
   copy of the site's files as they are now.
2. **Database.** In Supabase open **SQL Editor**, paste the whole of `db/4.0-profile.sql` and press **Run**. Run
   it once. It runs as one unit: if any step fails, nothing is changed. It can be run again safely.
   - It deletes no rows. It moves one thing: the staff-travel figures you typed in "Manage destinations" (the
     price of a night and the taxes) leave the public row `routes` and go to a private row, `prices`, that only
     the admin account can read or change.
   - Then run the two checks written at the end of the file. The first should give `prices_public` false,
     `prices_left_in_the_public_row` false, `file_limit_rule` 1 and `list_limit_trigger` 1. The second should
     give `new_lists` 3, `new_tables_with_rules` 4, `swipe_tidy_trigger` 1 and `visitors_can_ask_for_friends` false.
3. **Your own prices.** The built-in prices of the destinations are no longer in the site's files. If you want
   them back, for the admin account alone, run your private prices script now. It is kept outside the repository
   and must stay there.
4. **Site.** Upload the new files to a branch, wait for the **tests** check on GitHub to go green, then merge.
   Keep your own lines in `config.js`, and set `contact` there: the privacy note shows a warning while it is empty.
5. **Check.** Open the site. The line at the foot of the page should read **Version 4.0.1**. Sign in as yourself:
   you land on your profile; your trips, flight log and bucket list are all there; the route planner inside Bucket list
   shows your prices. Sign in with a second account: it has no route planner and sees no price anywhere.

Run the script when you switch the site, not days before. Once the script has run, the 3.x site shows a default
price (100 a night, 60 taxes) for a destination you had edited, because that price is no longer in the public row.

**If something is red**

- *The script stops with an error.* Nothing was changed. Copy the message, stop, and ask before trying anything
  else. If it says the accounts tables are not here, run `db/3.0-accounts.sql` and `db/3.1-lists.sql` first.
- *A check gives another value.* Do not upload the site. Run `db/show-database-structure.sql` and keep its
  printout with the values you got.
- *The tests on GitHub are red.* Do not merge. The site people use is unchanged until you do.
- *The site looks wrong after the upload.* Put the 3.x files back. They work on the database as the script
  leaves it, with the default prices described above. Nothing people saved is lost by going back.

**How to undo**

The end of `db/4.0-profile.sql` has the undo notes. Read them before using them.

- Sections 2 and 3 (the limits on files and lists) can be undone without losing anything.
- Undoing sections 4 to 9 **deletes** every friendship, friend link, summary and swipe answer, and every
  person's objectives, home city and settings. Do it only if you mean to remove those features and their data.
- Section 1 (the prices) is not undone by a script. The figures are safe in the private row; putting them back
  in the public row would publish them again.

**What removes data from now on.** Running the script deletes nothing. Three of its rules remove rows later, each
only as the direct result of something a person does: taking a place out of a trip removes the swipe answers about
that place; deleting a trip removes its swipe answers, as it removes its plan and bookings; ending a friendship
removes the row for that pair. Deleting an account removes that person's friend link, friendships, summary and
swipe answers with everything else.

## What is new in 4.0

The full list is in [CHANGES-4.0.md](CHANGES-4.0.md). For the person running the site:

- **4.0.1 (18 December 2026) needs no database change.** Upload the files as for any update; the version line
  reads 4.0.1 and every phone refreshes its saved copy. The sections are now called My profile, Bucket list and
  Travel guides. Removed at the owner's request: the bucket-list swipe, the "By month" map, "Next up" on the
  profile, and the flight log's Map, Milestones and "To complete" views (a Milestones card is on the profile;
  Countries is a tab of My profile). Old addresses still open the nearest page. Nothing anyone saved is deleted:
  earlier bucket-list swipe answers stay in the account, unread by the Bucket list, and are still in "Download
  my data".
- **Staff-travel figures are private.** They are in the row `prices` of `site_data`, readable by the admin
  account only. The public file `data/destinations.js` carries no price and no tax. The figures remain in the
  history of the repository: rewriting the history is your decision.
- **A limit on what an account stores:** 200 MB of attached files in all, 8 MB a file, and 200,000 bytes for each
  list. Files already attached stay, even over the limit. Account, "Your data", shows a person how much they use.
- **Friends.** People become friends by link and see each other's summary, never trips, bookings or email
  addresses. A person has 200 friends at most.
- **Places** is shown to the admin's circle only: the accounts that opened the admin's wishlist link.
- **Fonts are part of the site** (`vendor/fonts/`). No page loads anything from Google Fonts.
- **The privacy note is rewritten for a public site.** It is a draft: you answer for it. Read it against what is
  switched on in your project.
- **Deleting an account** from the app also removes the person's friend link, friendships, summary and swipe answers.

## Seeing and removing an account

There is no screen in the app that lists the accounts. It is done in Supabase.

1. **See the accounts:** Authentication → Users. Each line has the email address and the user id.
2. **Before removing one, note its trips.** Attached files are kept in Storage under the id of each trip, and the
   trips go when the account goes. In SQL Editor run, with the user id in place of the dots:
   `select id from public.trips where owner = '…';`
3. **Remove the files:** Storage → `trip-files`. Delete the folder named after each trip id from step 2.
4. **Remove the account:** Authentication → Users → the person → Delete user. Their trips, plans, bookings,
   flight log, lists, links, friendships, friend link, summary and swipe answers go with it.
5. **If the account is already gone** and files were left: the folders in `trip-files` whose name is not the id of
   any trip in `public.trips` belong to nobody. They can be deleted.

A person who deletes their own account in the app has their files removed first, by the app. Step 5 covers the
case where that did not finish.

## Updating to version 3.0

Version 3.0 gives every person an account of their own. Do the steps in this order; after each one the site still
works, so you can stop and continue another day.

1. **Database.** In Supabase open **SQL Editor**, paste the whole of `db/3.0-accounts.sql` and press **Run**. It
   deletes nothing and moves nothing: your trips, bookings, flights and wishlist stay where they are and stay yours.
   The site you have now keeps working after it. The file ends with a check to run.
2. **Site.** Replace the files of the site with this version. In `config.js` keep your two Supabase lines. Open the
   site, sign in as yourself, and look at your trips, your flight log and your wishlist: all should be there.
3. **Email.** People who register on their own must be able to confirm their address and to reset a password.
   Supabase's built-in sender cannot do that for the public, so connect an email service under **Authentication →
   Emails → SMTP settings** (its password goes there and nowhere else). Under **Authentication → URL
   configuration** set **Site URL** to the address of your site and add the same address to **Redirect URLs**:
   the links in the emails lead there.
4. **Bot check.** Create a free Cloudflare Turnstile (or hCaptcha) site. Put its **site key** in `config.js`
   (`captcha: { provider: "turnstile", siteKey: "…" }`) and publish the site. Check that the sign-in window shows
   the check. Only then switch it on in Supabase under **Authentication → Attack protection** with the **secret
   key**. In the other order nobody can sign in, you included, until the site key is live.
5. **Open the doors.** Under **Authentication → Sign in / Providers → Email** switch on **Allow new users to sign
   up** and **Confirm email**. Create a second account with another address of yours and try a link between the two.
6. **Retire the old links.** When all is well, run `db/3.0-retire-links.sql`. From then on the personal links
   (`?invite=…`) and the travel-companion passwords open nothing. Tell the people who used them to create an account
   and send them a new link. Their old picks stay in the database, unused.

Names of menus in Supabase change now and then; the settings are the ones named above.

If something looks wrong after step 1 or 2, stop and ask before going on: nothing is lost at those points.

## What is new in 3.1

Upload the files as for any update, then run **`db/3.1-lists.sql`** once in Supabase (SQL Editor, paste the whole
file, Run), after `db/3.0-accounts.sql`. It adds no table and changes no row. Until it is run the site works; a
shared wishlist then shows Top 10 only, and the owner of a bucket list does not see what friends answered.
The full list is in [CHANGES-3.1.md](CHANGES-3.1.md).

- **Explore opens on My list** when you are signed in: your bucket list, with the best months, safety, cost, the UK
  travel advice and the flight time from London for each entry, a map of the list and a "When to go" grid. The
  month map is the second tab, By month.
- **Places** replaces Flights for everyone but you (the admin): cities with four choices (Top 10, Interested, Not
  interested, Undecided) and the full details of each city, without prices. What the people who sent you their
  wishlist link chose shows on each destination: three stars for Top 10, one for Interested.
- **Bucket list**: an entry can be a trip with up to twenty named places, pasted from an assistant or from Google
  Maps, with your own best months. "Plan this trip" starts a guide from those places. A friend who opens your
  bucket list link says Interested or Not interested on each entry.
- **Flights, Countries** has a map you can tap.
- **New trip** can start empty, without an assistant.

## What is new in 3.0

- **An account for everyone.** Anyone can create an account with an email address and a password, and has their own
  wishlist and visited list, bucket list, year planner, trips and flight log. Nobody sees anything of anyone else
  until a link is sent. The first account, yours, stays the admin: it alone manages destinations and country figures.
- **Account window** (bottom of every page, or Account in Plan): name and colour, forgotten password by email,
  sign out, delete my account.
- **Bucket list** (Plan): anything, anywhere, ticked off when done.
- **Sharing by link** (Plan → Sharing, and Trip ⚙ → Share this trip). One link for your wishlist, one for your
  bucket list, one for each trip. Whoever opens a link while signed in finds it under "Shared with you". A link can
  be passed on, so each one lists the people who opened it: remove a person, replace the link, or stop sharing.
  - A friend's wishlist shows next to yours, with the places you both want; in the list of destinations those
    places are marked "Also wanted by …".
  - For a trip you choose whether people may change the plan and the places, and whether they see the bookings,
    notes, emergency card and tickets. They never change the trip's dates or details, and never the bookings.
- **Privacy note** (`privacy.html`): what is kept, who sees it, how to delete it. Read it and change what does not
  fit your case: you are the one answering for it.
- **Gone:** personal links and travel-companion passwords, the friends' picks panel, the backup code in Plan.

## What was new in 2.0

**Plan**

- Any number of nights from 1 to 30, with the three old choices as shortcuts. A place fits when your nights are
  between its minimum and two more than its maximum; a place that can fill two weeks fits any longer stay.
- An optional leaving date. It sets the month, and it is passed on to **Create travel guide**.
- A search box for you too, sorting (match, price, flight time, beauty, weather) and a London-airport filter. On a
  phone the less-used filters fold away under **More filters**.
- A line under the summary with the date of every set of figures; anything older than six months turns amber.
- **Manage destinations**: add, change or retire a route; set the months it flies and the flights a week. Routes
  that do not fly in the chosen month are hidden unless you tick the box in the filters.
- **Manage country data**: the safety level, the cost of a day and the UK no-travel flag of a country, with the
  date you checked each source. It lists the countries you can fly to that have no figures.
- **Year planner**: the best wishlist places month by month; pencil in trips and see the leave days they take.

**Guides**

- Trips of up to 45 days.
- Every day has its own colour, on the day cards, the map pins and the route lines. A day can be given another one.
- **Edit day** (open a day in Itinerary): title, notes, rain plan, start time, morning and afternoon, colour; add a
  free day after it, or remove it.
- **Trip ⚙ → Change dates and details**: first day, number of days, city, language, time zone, hours per half-day,
  walking pace, currency, "Getting around". When dates move, closing days are worked out again.
- A place can be given its closing days, how well it suits small children, its Wikipedia page and a long read
  typed by hand. **Trip ⚙ → Categories** renames, adds and removes categories.
- Stops can be dragged by the ⋮⋮ handle, within a day and between morning and afternoon. **Arrange the days** shows
  every day at once so that a stop can be dragged to another day or out of the plan. **Shortest order** reorders
  one day; **Even out the days** moves stops out of days that are too full. Both ask before they change anything.
- The checklist can be reordered and edited, and a step can be due so many days before the first day.

**On a trip**: see [below](#on-a-trip).

**Look**: a navy band across the top carries the name and the sections; each day of a trip is a boarding-pass card
in its colour. A dark theme can be chosen at the foot of any page (Light, Dark, Same as device).

**Under the hood**

- Names of places and hotels are now escaped in map tooltips (they were not: a pasted answer or a travel companion
  could have slipped HTML in there).
- Each page states which addresses it may load from and talk to (a content security policy). Guides and Flights
  allow no inline scripts; the main page still does, because its code is written inside the page.
- The version number lives in one file, `version.js`. Changing it makes every device refresh its saved copy.

## Keeping the figures up to date

| What | Where to change it | Source to check |
|---|---|---|
| A route (airports, price, months, frequency), or a route that has gone | Plan → Manage destinations | British Airways' route map or timetable |
| Safety level of a country | Plan → Manage country data | The source named at the foot of the Explore map |
| Cost of a day | the same | the same |
| UK "advise against all travel" | the same (the form links to the country's page on gov.uk) | gov.uk foreign travel advice |

After checking a source, set **checked on** to today's date in Manage country data and save the dates: the amber
warning in Plan goes away. Saving a destination marks the routes as checked this month.

Fifteen countries you can fly to (Malta, Singapore, Hong Kong, the Maldives and others) came without safety or cost
figures. The app does not invent them: Manage country data lists them so that you can fill them in.

## On a trip

- **Today.** During the trip the guide opens on today's day, with the next stop, directions to it, how far you are
  from it, and the next booking with its code.
- **Tick off stops.** ✓ on a stop marks it done; **More → Skip this stop** marks it skipped. Ticks are kept on the
  device where you make them: they are a personal record, not shared with anyone.
- **Times.** Every stop shows when you would arrive and leave, from the start of the day (09:00 unless you set
  another), the walking or driving time and the length of each visit, with an hour for lunch. Bookings of that
  day appear in the timetable at their time.
- **Sunset** is worked out for each day from the date and the place, in the trip's time zone.
- **Near me now** (Catalogue) sorts the places by distance from where you are.
- **Bookings** have shortcuts: copy the code, navigate to the address, call, open a link.
- **Tickets and documents.** Open a saved booking and attach PDFs or pictures (up to 8 MB each). They are kept in
  a private part of the database; once opened on a phone they stay on that phone for use without a connection.
  People you share the trip with can open them only if the link includes the bookings.
- **Emergency card** (Bookings): local numbers, embassy, insurance, and the name and address of where you stay,
  with a large-type screen to show a driver.
- **Currency converter** (Good to know): converts from the last rate saved on the phone, so it works offline. You
  can also type a rate by hand.
- **Use offline** (Trip ⚙): what is already on the phone, a button to save every ticket, and which day maps have
  been kept.
- **After the trip** the itinerary offers to mark the place as visited in Plan, to log each flight booking in
  Flights (the form opens filled in), and to archive the trip.

## What leaves your device

- Your Supabase project: everything people save, and their email addresses.
- Cloudflare Turnstile or hCaptcha, when the bot check is on: at sign-up, sign-in and password reset.
- OpenStreetMap (`tile.openstreetmap.org`): the street maps you look at in Travel guides, and nowhere else since
  4.0.1. Esri (`services.arcgisonline.com`): the Bucket list page may still ask it for a few background tiles,
  because the month map of 3.x is built there unseen for the route planner's figures. The globe, the tap map,
  the map of the bucket list, the Countries map and the flight log use no tiles.
- Nothing for fonts: the typefaces are files of the site (`vendor/fonts/`).
- Nothing for the pictures to share: they are drawn on the device and handed to the phone's share sheet.
- Google Maps, Wikipedia, gov.uk, Viaggiare Sicuri, WhatsApp: only when you press one of their links.
- Frankfurter (`api.frankfurter.dev`): only when you press **Get today's rate**, and only the two currency codes.
  It needs no account and, by its own statement, keeps no logs.
- Your position is used on the phone to measure distances; it is not sent to the database.

## Limits worth knowing

- **No offline download of maps.** A map is kept on the phone once you have looked at it, and no further.
  OpenStreetMap's tile policy forbids apps from fetching its maps in bulk for offline use. Real offline maps would
  need another map provider.
- **Two people editing at once.** A save replaces the whole plan or the whole trip, so if two people change the
  same trip in the same minutes, the later save wins.
- **No undo.** Removing and deleting ask first, and that is all.
- **Anyone can register.** Each account can attach 200 MB of files, 8 MB a file. There is no limit on the number
  of trips, and no screen in the app listing the accounts: see
  [Seeing and removing an account](#seeing-and-removing-an-account). Deleting a person in Supabase removes their
  data but not their attached files, which stay in Storage → trip-files until you delete them.
- **The file limit can be passed by one file.** If Storage asks the database before it knows a file's size, the
  rule can only refuse once 200 MB is already used. This has not run on Supabase itself yet.
- **You can reach other people's data** through Supabase, as the operator of the database. The privacy note says
  so. The admin account inside the app cannot: the rules give it nothing of other people's.
- **Map tiles come from OpenStreetMap's own servers.** That is fine for a few people. Choose a tile provider
  before traffic grows.
- **A PDF ticket** opens in a new browser tab.
- **Flight backups.** The flight log's backup is a CSV, and the import reads only the original JSON file.
- **The year planner** was taken out of the page in December 2026. What was saved in it is kept, untouched.

## For developers

Working on the code? Start with [HANDOVER.md](HANDOVER.md) (how it is built, the rules, security, where it
should go) and [BACKLOG.md](BACKLOG.md) (what is next, what was rejected).

```
index.html            the front page for a visitor, and Bucket list (markup and styles only; its scripts are files)
profile/              My profile: index.html, profile.js (the profile page)
nav.js, tc.css        the main bar (My profile, Bucket list, Travel guides; ids been / next / plan) and the shared look
globe.js, tapmap.js   the globe and the map of countries to tap (no tiles)
friends.js, share.js, visitor.js   friends and the board, pictures to share, the front page
plan.js, mylist.js, map.js   the route planner and Places, the bucket list, the country figures (its month map is no longer shown)
account.js            the account window shared by every page: sign in, sign up, reset, name, your data, download, delete
privacy.html          the privacy note
lib.js                pure functions shared by the pages: dates, sunset, route order, totals, objectives, stamps, the globe's projection
version.js            the version number, read by the pages and by the service worker
theme.js              light / dark / same as device
guide/                index.html, engine.js (everything about trips), styles.css (shared with the other pages)
flights/              the flight log (Log, Stats) and Countries: index.html, flights.js, airports.js, countries.js
sw.js                 service worker: site files network-first, viewed map tiles and saved tickets kept
db/3.0-accounts.sql   accounts, ownership rules, links (includes the 2.0 additions)
db/3.1-lists.sql      two functions for shared lists
db/4.0-profile.sql    private prices, storage limits, objectives and settings, friends, summaries, swipes
db/3.0-retire-links.sql  switches the old personal links off
db/show-database-structure.sql  read-only: prints tables, rules and functions, to check or to ask for help
vendor/               Leaflet, supabase-js, SortableJS, the fonts (see vendor/THIRD_PARTY.md)
tests/web/            lib, world, share, friends and public tests (logic); smoke.js + harness.js + fake-supabase.js (browser)
tests/db/             accounts.test.mjs: the database scripts on a real Postgres engine (PGlite), from fixture.sql
```

Tests:

```
node --test tests/web/*.test.js      # logic: needs only Node 20 or later
node tests/web/smoke.js              # browser: needs Playwright (npm i -D playwright && npx playwright install chromium)
node --test tests/db/*.test.mjs      # database rules: needs PGlite (npm i -D @electric-sql/pglite)
```

The browser test serves this folder on a local port and swaps `vendor/supabase.js` for a stand-in that keeps its
"database" in the test browser. It never contacts your Supabase project.

Releasing a new version: change the number in `version.js`, add a `CHANGES-x.y.md`, and update this file.

Rules the code keeps:

- Everything that comes from the database, from a pasted assistant answer or from a file is escaped before it is
  shown, including in map tooltips and popups.
- `config.js` holds only the publishable key. What an account may read or write is decided by the database's
  row-level security, never by the page.
- Private data saved on a device (trips, bookings, saved tickets, lists) is removed at sign-out, so the next person
  on that device starts clean.
- A change to who may see what goes into the database script and into `tests/db`, never only into the page.
