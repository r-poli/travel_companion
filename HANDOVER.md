# Travel Companion: handover

For whoever works on the website next, person or Claude Code. Read this before touching `index.html`, `profile/`,
`guide/`, `flights/`, `account.js`, `lib.js`, `db/` or `tests/web`, `tests/db`. The list of what to build is in
[BACKLOG.md](BACKLOG.md); the guide for the person who runs the site is [WEBAPP.md](WEBAPP.md).

This file is public. Nothing personal goes in it: no names, no email addresses, no real bookings. The owner's own
context belongs in `CLAUDE.local.md`, which is not committed.

(Photo Atlas, the Windows photo app in the same repository, has its own developer notes in `CLAUDE.md`. The two
apps share nothing but the folder.)

## Contents

1. [Where things stand](#1-where-things-stand)
2. [What the app is for](#2-what-the-app-is-for)
3. [How to work with the owner](#3-how-to-work-with-the-owner)
4. [How it is built](#4-how-it-is-built)
5. [Data](#5-data)
6. [Rules the code keeps](#6-rules-the-code-keeps)
7. [Commands and tests](#7-commands-and-tests)
8. [Security](#8-security)
9. [Where the experience should go](#9-where-the-experience-should-go)
10. [AI without paying for it](#10-ai-without-paying-for-it)
11. [Known weak spots](#11-known-weak-spots)

---

## 1. Where things stand

| Version | What it added | State |
|---|---|---|
| 1.3 | One admin account; Explore, Plan, Guides, Flights; friends by personal link | live |
| 2.0 | Any trip length, editing of days and trips, day colours, on-the-trip tools, editable destinations and country figures, new look | built and tested here, **never deployed** |
| 3.0 | An account for every person, bucket list, sharing by link, privacy note | built and tested here, **never deployed** |

| 3.1 | Explore from your own list, Places for everyone but the admin, countries on a map, the main page's scripts in files | built here, checked in a browser only, **never deployed** |
| 4.0 | Three sections (Been, Next, Plan in 4.0.0); the profile, objectives, stamps; friends and a friends board; swipes; pictures to share; private prices, storage limits, own fonts, a public privacy note | built on 17 December 2026, checked in a browser on a stand-in database only, **database rules never run** when it was written |
| 4.0.1 | The owner's ten changes of 18 December 2026 after seeing 4.0 live: the names My profile, Bucket list, Travel guides; one look; removals (see below). No database change | built on a machine without Node, checked in a browser on a stand-in database only |

The code in this repository is 4.0.1 (`version.js` reads 4.0.1). It has one database script, `db/4.0-profile.sql`,
run after `db/3.0-accounts.sql` and `db/3.1-lists.sql`. It was built on a machine that could not run Node, git or
Postgres: the three test suites run only in the GitHub Action, on every push (`.github/workflows/tests.yml`).
What was checked and what was not is in [CHANGES-4.0.md](CHANGES-4.0.md): "Tested, and not" for 4.0.0 and
"What was tested for 4.0.1" at the end. Until that Action is green,
treat every access rule of 4.0 as unproven.

**4.0 was built from one brief, dated 17 December 2026.** For that session the owner lifted "ask before building"
for what the brief listed, lifted "do not start before G-1", and reversed three rejected items: 57 (a home
dashboard: the profile is now the home page of a signed-in person), 68 (a friends list: friends by invite link,
with no search and no directory) and 76 (limits per account: 200 MB of files, 8 MB a file). The standing
agreements in section 3 apply again to everything after it. What came up and was not built is in BACKLOG.md,
"Proposed, not built".

**The site map since 4.0.1.** Three sections. The words people read are in the first column; the ids in the
second are what the code uses (`TCNav.render({ current })`) and they did not change. Never write Been, Next or
Plan in text a person reads.

| Bar | Id | Address | What opens |
|---|---|---|---|
| **My profile** | `been` | `profile/` | The profile: globe, totals, objectives, stamps, a Milestones card. Tabs, the same on every page of the section (`TCNav.profileTabs`): Profile, Flight log (`flights/`, which has Log and Stats and nothing else), Countries (`flights/#countries`), Friends (`profile/#friends`). A visitor who is not signed in gets the front page at `/` instead. |
| **Bucket list** | `next` | `index.html#map` | One page in this order: Where to go (a map), When to go, My bucket list, Shared with you (each entry of a list shared by a friend or by link has "Add to my list"). The admin also has the tab Route planner (`#routes`); an account in the admin's circle has Places there. |
| **Travel guides** | `plan` | `guide/` | The list of trips as a shelf of covers (`a.gd-cover`). Inside a trip, one row of tabs at the top (`#tabs .tab`), and the swipe on the trip's places. |

A signed-in person who opens `/` is sent to `profile/`. Old addresses keep working: `index.html#month`, `#swipe`
and `#when` open the Bucket list; `flights/#map`, `#milestones` and `#complete` open the Log. In this file
"Explore" and "Next" mean the Bucket list, "Plan" (the admin's planner) means the route planner inside it,
"Guides" means Travel guides, and "Flights" and "Been" mean the flight log and My profile: the older sections
below still use the old words, and so does the code.

**Menus.** The main bar of three is the only thing at the bottom of a phone. Every other menu is a row of tabs
at the top, under the header: the tabs of a section (`TCNav.subtabs`, `TCNav.profileTabs`), Log and Stats in
the flight log, the tabs of a trip. The profile page is the reference for the look of every page.

**Removed in 4.0.1, at the owner's request** (do not bring back without asking; BACKLOG.md has the list): the
bucket-list swipe and its file `swipe.js`; "By month"; "Next up" on the profile, its "Plan this trip" button and
the dashed arc on the globe; the flight log's Map, strip of figures, Milestones view and "To complete"; the
trip's own bar at the bottom of a phone.

**Going live, as of 14 December 2026.** The owner pushed 3.1 to a branch on 13 December and the Action was green
(logic, database rules, browser). The printout of the real database matched `tests/db/fixture.sql`, and every
trip, flight and country belongs to the admin account. The owner was then told to run `db/3.0-accounts.sql` and to
merge the branch; **ask the owner whether both were done before assuming it**. The changes of 14 December
(`db/3.1-lists.sql`, its test, and the pages) came after that green run: they must be pushed and green again.

**Names on screen since 13 December 2026.** A signed-in person reads Bucket list (Explore in this document and in
the code), Flights (Plan; Places for everyone but the admin), Guides, Log (Flights, the flight log).

**The owner's priority: a trip guide is made together by the people on the trip.** Today a person who opened the
trip's link can change the plan and add or change places, and a new link allows this from the start. Not yet,
and each needs a database script (so it waits for 3.0 to be live) and the owner's approval: changing the days and
dates, adding their own bookings, the long reads, seeing who changed what, and two people saving at the same
moment (the last save wins). The owner also asked for Google Maps "Want to go" places in the bucket list: Google
offers no live link to saved places. Built on 14 December 2026: a bucket list entry takes pasted Google Maps links
that carry coordinates, an export of saved places, or an assistant's answer (`TCLib.parsePlaces`). A "Want to go"
list exported as a spreadsheet has names and no coordinates; turning names into coordinates needs a lookup
service, which the owner has not been asked about.

**Bucket list and sharing since 14 December 2026.** An entry can hold up to twenty named places, the person's own
best months and a note. "Plan this trip" passes the places to the trip form through `sessionStorage`
(`tc-newtrip`), and they become the first places of the trip. A person who opened a bucket list link says
Interested or Not interested on each entry: the picks live in that person's own `user_data.plan.b`, and the owner
of the list reads them through `share_picks()`. A shared wishlist carries Top 10 and Interested, shown as stars
on each destination.

**The first job is to get 3.0 live safely**, following "Updating to version 3.0" in WEBAPP.md, on a copy of the site
first. Until that has happened, treat everything below as unproven on the real system:

- `db/3.0-accounts.sql` and `db/3.0-retire-links.sql` have run only against a rebuild of the database's structure
  (`tests/db/fixture.sql`, made from a printout of the real one). Two parts can only be proven on Supabase itself:
  `delete_my_account()` (it deletes from `auth.users`) and the rules on `storage.objects`.
- Sign-up with real email, the confirmation and reset links, and the bot check have never run. No bot-check key
  existed during development, so `account.js` follows the providers' documented calls untested.
- The service worker has never run (it needs https). Nothing has been tried on a real phone, in Safari, or
  installed to a home screen. Dragging has been tried with a mouse only.

When something on the real system differs from what the code assumes, fix the code and add the case to the tests.

## 2. What the app is for

A person dreams about places, decides, plans a trip, travels, and remembers. The app should carry all of that:

| Stage | Today | Section |
|---|---|---|
| Dream | a bucket list of anything, anywhere; a wishlist of cities | Plan |
| Decide | when a place is at its best, how safe, how dear, how far | Explore, Plan |
| Plan | a guide per trip: places, days, bookings, checklist | Guides |
| Travel | today's plan, times, tickets, emergency card, offline | Guides |
| Remember | flight log, countries visited | Flights |

Two kinds of people use it, and they must not be confused:

- **The owner**, who is also the admin. Plan was built for the owner's own way of travelling: non-stop British
  Airways routes from London, priced for staff travel (taxes and fees, not fares), with trip lengths, seasons and
  flight frequency. Only the admin edits the destinations and the country figures.
- **Everyone else.** They do not fly on staff fares. Since 4.0 they do not see the planner at all. The people the
  admin sent the wishlist link to see Places (the cities, with no prices); nobody else sees either.

The owner's direction, in their words: this should become the app for travellers. Read that as a standard for each
screen (would a stranger understand it in five seconds, on a phone, on a train?), not as a licence to add features.

## 3. How to work with the owner

These are standing agreements. Keep them.

1. **Ask before building.** Every feature is proposed first, in plain words, with its size and what it costs
   (a database change, a new outside service, a risk). The owner approves or rejects each one. Nothing is changed
   without that. A bug fix inside an approved feature does not need a new approval; a change of behaviour does.
2. **Rejected means rejected.** BACKLOG.md lists what the owner turned down. Do not build those, and do not
   propose them again unless something has changed that the owner should know; then say what changed.
3. **No paid AI.** The owner does not want to pay for tokens. See section 10 for what that allows.
4. **Say what was tested and what was not**, every time, in the same breath as "it is done".
5. **Nothing is deleted without saying so.** Database scripts add and change rules; they do not delete rows. If a
   step would delete or hide something, say so before it runs. `tests/db` checks that existing rows are untouched.
6. **Plain English** in the app and in messages to the owner: short sentences, no jargon, sentence case, and the
   same word for the same thing everywhere ("trip", "place", "stop", "link").
7. The owner reads on a phone. Lead with the answer; keep lists short; put detail in the files.

## 4. How it is built

No framework, no build step, no package manager for the site itself. Static files, served as they are.

```
index.html         The front page for a visitor, and Bucket list. Markup and styles only (no inline script).
profile/           index.html, profile.js: the profile, the home of My profile (4.0). window.TCProfile.
nav.js             window.TCNav: the main bar on every page (render), the tabs of a section (subtabs), the four tabs
                   of My profile (profileTabs), icons, the iPhone install hint
tc.css             the shared 4.0 look. Every class starts with tc- and has its markup in a comment in the file.
globe.js           window.TCGlobe: the globe on a canvas, from the country shapes. No tiles. Also draws the share pictures.
tapmap.js          window.TCTapMap: a map of countries to tap. No tiles. Stores nothing itself.
visitor.js         window.TCVisitor: the bar on index.html, the front page, the one-time move of a visitor's ticks
friends.js         window.TCFriends: the friend link, friends, a friend's profile, the friends board
share.js, share.css  window.TCShare: the pictures to share ("My map", "My year"), drawn on the device
map.js             window.TripCompass: the weather and country figures. It still builds the month map of 3.x, in a
                   part of index.html that is never shown, because the route planner reads its figures and filters
plan.js            the route planner (the admin) and Places (the admin's circle); the account's lists; sharing
mylist.js          Bucket list: its map, "When to go", the list with figures, "Shared with you" and "Add to my list"
world.js           window.TCWorld: the country shapes decoded, joined to flights/countries.js. Tested.
data/              world.js (the shapes), destinations.js (the 200 built-in destinations, without prices since 4.0)
account.js         window.TCAccount: the sign-in window shared by every page, "Your data", download, delete, the wipe
lib.js             window.TCLib: pure functions (dates, sunset, route order, timetable; since 4.0 totals, objectives,
                   stamps, badges, ranking, the globe's projection, arcs, sizes). Tested. seasonSplit, nextUp,
                   comingMonths and swipeDeck are still there and tested; no page calls them since 4.0.1.
theme.js           light / dark / same as device; stamps the version on every page; draws the bar on the privacy note
version.js         the version number; also read by the service worker
config.js          Supabase address and publishable key, bot-check site key, contact address. Public.
privacy.html       the privacy note
guide/index.html   shell of Travel guides
guide/engine.js    everything about trips (about 1,800 long lines): the shelf of covers, the wizard, one trip
guide/styles.css   base colours and older classes, shared by Guides, the flight log, the profile and the privacy note
flights/           the flight log (Log, Stats) and Countries: index.html, flights.js, airports.js (data), countries.js (data)
sw.js              service worker
vendor/            Leaflet 1.9.4, supabase-js 2.119.2, SortableJS 1.15.6, and the fonts in vendor/fonts/: Barlow
                   Condensed, IBM Plex Sans, IBM Plex Mono, with fonts.css (see vendor/THIRD_PARTY.md)
db/                3.0-accounts.sql, 3.1-lists.sql, 4.0-profile.sql, 3.0-retire-links.sql, show-database-structure.sql,
                   2.0-additions.sql (superseded)
tests/web/         lib.test.js, world.test.js, share.test.js, friends.test.js, public.test.js (logic);
                   smoke.js, harness.js, fake-supabase.js (browser); devserver.py
tests/db/          accounts.test.mjs, fixture.sql
```

Fonts are files of the site since 4.0. No page and no content security policy names Google Fonts: do not bring
it back. `index.html` does not load `guide/styles.css` (its class names would clash); it carries the same colour
names in its own style block.

### The pages and their clients

Each page creates its own Supabase client and hands it to `TCAccount.init(client, { onAccount })`.

- `index.html` decides at load, from `localStorage['tc-signed']`, whether to draw the visitor's page (the front
  page with the map to tap) or the signed-in page, then checks the session and **reloads** if the guess was
  wrong (`reloadAs` in `plan.js`; with a `#` in the address it calls `location.reload()`, because setting the
  same address again does not reload). Keep that pattern or replace it everywhere; do not mix. A signed-in person at `/` with no
  hash is sent to `profile/`.
- Every page loads `nav.js` and has no bar markup of its own. The page calls `TCNav.render({ current, signed })`
  once it knows whether somebody is signed in, and again when that changes. `signed` only chooses where "My profile"
  leads; it decides nothing about what a person may see.
- `profile/profile.js` draws from the person's own rows through `TCLib` (the Milestones card from the flight
  rows, `TCProfile.milestones`), saves the summary friends read
  (`summary_save`, after the countries: a stamp must be among the saved countries), and hands over to
  `TCShare.open(data)` and `TCFriends.mount(el, ctx)` when those scripts are loaded.
- `guide/engine.js` reloads on any change of signed-in person (`handleAuth`). In it, the variable `admin` means
  "a signed-in person with an account", not the admin; the name is from 1.3.
- `TCAccount.signOut()` wipes what the device kept for that person (`wipe()` lists the keys) and goes to the root.

### A trip in `guide/engine.js`

`boot()` reads the address: `?trip=ID` opens a trip, `?new=1` the wizard, nothing the list. `start(T, SH, ACC)`
draws one trip. With no trip in the address it draws the shelf of covers (`a.gd-cover`, one per trip). `SH` is
always empty now (it was the personal-link mode). `ACC` is what the person may do:

```
ACC = { role: 'owner' | 'edit' | 'view', bookings: true | false, by: 'name of the owner', share: 'id of the link' }
canEdit()  the plan and the places     owner, edit
canTrip()  days, dates, details        owner
canPriv()  read bookings               owner, or ACC.bookings
canBook()  change bookings             owner
```

Three documents per trip, each cached on the device and synced on its own (`DOCS` near the end of `start`):

| Document | Table | Who writes | How |
|---|---|---|---|
| the trip (`T`) | `trips.data` | owner | `update`; a person with "edit" changes only the places, through `trip_save_catalog()` |
| the plan | `trip_plans.days` | owner, edit | `upsert`; live updates through Supabase Realtime |
| private | `trip_private.data` | owner | `upsert` |

`save(name, message)` writes the device copy, redraws, and pushes. A push that fails sets a "dirty" flag and is
retried when the connection returns. A pull never overwrites a dirty document. The last save wins; there is no
merge (see section 11).

Text from an assistant enters through `parseAi()`, then `cleanPlaces()` / `sanePlace()` / `sanePractical()`, which
bring every field within limits. Anything new that takes outside text must go through the same kind of gate.

Trips made before 4.0.1 can hold a few Italian words in their saved text ("Come muoversi", "Gratis"). `OLD_IT`
in `engine.js` is a small table of those words and `en()` shows the English for them. It changes what is
shown, never what is stored.

### Plan in `index.html`

`D` is the list of destinations, `KNOWN` the same by code, `state` the filters, `overrides` the person's choices.
`visible()` filters and sorts, `rowHtml()` draws one destination, `render()` draws all. `SITE` holds what the admin
changed (`routes`, `countries`); `applySite()` lays it over the built-in figures. The map script exposes
`window.TripCompass` (`safety`, `cost`, `noTravel`, `tourismScore()`, `costTier()`, `redraw()`), which the planner
reads and, for the admin's edits, writes.

`PLACES` is true for a signed-in person who is not the admin: `render()` then draws `renderPlaces()` and
`applyRole()` hides the planner's controls. It follows `ADMIN`, which comes from `my_account()`. `window.TCPlan` is
the door `mylist.js` uses to read and write the bucket list.

Since 4.0 the item itself shows only on a yes from the database: the route planner for the admin (`my_account()`),
Places for an account in the admin's circle (`my_places()`, cached in `tc-places`). **Places is hidden in the menu
and by nothing else.** The city list is a public file, and since 4.0 it carries no private figure, so hiding the
item is enough. The staff-travel prices are different: they are in a private row that the database gives to the
admin alone (`site_data`, key `prices`), laid over the destinations by `plan.js` for the admin only.

The dead code of 3.0 (personal links, pasted picks, the backup code, the one-file mode, the `window.claude` sync)
was removed in 3.1 with its markup. `META` and the `{t, f}` shape of `srp-flags` on the device are what is left of
the one-file mode: they are kept so that a device's saved choices still load.

### Offline

`sw.js`: site files network-first with a saved copy as fallback; map tiles kept once viewed (never fetched ahead:
OpenStreetMap's tile policy forbids it); saved tickets in the cache `tripfiles`; Supabase is never cached. Trips
are kept in `localStorage` (`tripdata:`, `tripplan:`, `trippriv:`, `triprole:` + id). The profile is kept in
`tc-profile` and opens from it without a connection. A file that a page loads must be in the list in `sw.js`;
the main font files are saved at install, the others when first used.

### What a device keeps, and the sign-out wipe

`wipe()` in `account.js` runs at sign-out and when an account is deleted. It removes every key below marked
"wiped", and the cache of saved tickets. **A new key that holds something about the person must be added to it.**

| Key | Holds | At sign-out |
|---|---|---|
| `tripdata:`, `tripplan:`, `trippriv:`, `triprole:`, `tripdirty:`, `tripdone:`, `tripmaps:` + id, `triplist` | saved trips, their state, the ticks on stops; a trip's swipe answers as last read (`tripdata:swipes:` + id) and the person's unsent answers (`tripdirty:swipes:` + id) | wiped |
| `tc-me`, `tc-signed`, `tc-uid`, `lastuid`, `adminok` | who is signed in on this device | wiped |
| `tc-bucket`, `tc-bpicks`, `tc-shared`, `tc-welcomed`, `tc-best`, `srp-flags`, `srp-picks-*` | lists, picks, shared lists, best months (`tc-best` is still written by the Bucket list; nothing reads it since the profile lost "Next up") | wiped |
| `tc-profile`, `tc-stamps-seen` | the last profile drawn; which stamps were already shown | wiped |
| `tc-places` | the answer of `my_places()` | wiped |
| `tc-site-prices`, `tc-site-year`, `tc-site-dirty-*` | the admin's figures and unsent changes | wiped |
| `tc-visitor` | countries a visitor ticked before having an account; cleared once merged | wiped |
| `comp:`, `srp-owner`, `srp-pass`, `srp-friends`, `srp-invites`, `srp-name` | left from 1.3 to 3.0 | wiped |
| session: `tc-friend`, `tc-friend-note` | a friend link that was opened, until it is answered | wiped |
| session: `tc-newtrip`, `tc-share`, `tc-newpass` | a hand-over between two pages; gone when the tab closes (`tc-newtrip` is written by "Plan this trip" on a bucket-list entry only) | not wiped |
| `tc-theme` | light, dark or same as device | stays: a choice about the device |
| `tc-ios-hint` | that the iPhone install hint was closed | stays: a choice about the device, not about the person |
| `tc-fx`, `tc-home-cur`, `srp-prefs` | the converter's last rate and currency; the planner's filters | stays |
| cache `tiles-1` | map tiles already looked at | stays |

The iPhone hint: Safari on an iPhone has no install prompt. `installHint()` in `nav.js` shows one line to a
signed-in person in Safari on an iPhone who is not running the site from the home screen (`navigator.standalone`),
until they press "Got it".

## 5. Data

The database is Supabase (Postgres). Row-level security decides everything; the page decides nothing.

| Table | One row is | Read | Write |
|---|---|---|---|
| `trips` (id, owner, data) | a trip | owner; people the trip's link was opened by | owner |
| `trip_plans` (trip_id, days) | its day-by-day plan | whoever can see the trip | owner, "edit" |
| `trip_private` (trip_id, data) | bookings, notes, emergency card | owner; link with "bookings" | owner |
| `flights`, `visited_countries` (owner, …) | a flight; a country | owner | owner |
| `profiles` (user_id, name, color) | what others see of a person | self (others get names through functions) | self |
| `user_data` (user_id, plan, bucket, year, objectives, settings, swipes) | a person's lists | self (shared lists through `shared_list()`, a friend's bucket list through `friend_bucket()`) | self; each list 200,000 bytes at most |
| `friend_links` (owner, token) | a person's one friend link | nobody directly | functions only |
| `friendships` (a, b, via) | a pair of friends; `a` is the smaller id, `via` the owner of the link used | nobody directly | functions only |
| `summaries` (user_id, data) | what friends read about a person | self; friends through `friends()` and `friend_profile()` | `summary_save()` only |
| `trip_swipes` (trip_id, user_id, place_id, answer) | one traveller's Want or Not for me on one place of a trip | whoever can see the trip | your own row, while you can see the trip, about a place that is in it |
| `shares` (id, owner, kind, trip_id, token, can_edit, with_bookings) | a link | owner | functions only |
| `share_members` (share_id, user_id) | a person who opened a link | self | functions only |
| `site_data` (key, data, is_public) | `routes`, `countries`; since 4.0 `prices`, which can never be public | public rows: everyone, signed in or not; `prices`: the admin only | admin |
| `app_admin` (id = 1, user_id) | who the admin is | nobody directly; `is_admin()` | SQL editor: `set_admin(email)` |
| `srp_invites`, `srp_invite_trips`, `srp_admin` | the old personal links and picks | unused after `3.0-retire-links.sql` | kept, not deleted |

Storage: one private bucket, `trip-files`, paths `<trip id>/<booking id>/<file>`. The first part of the path
decides access (`owns_trip`, `can_see_bookings`). Since 4.0 a file is added only while it fits: 8 MB a file and
200 MB for all the files under the trips one person owns (`file_fits()` in the insert rule; `my_storage()` gives
`{ used, max, file_max }` to the app). Files already there stay. The rule for replacing a file has no size check.

Functions the app calls: `my_account`, `is_admin`, `trip_access`, `can_see_bookings`, `trip_save_catalog`,
`share_save`, `share_open`, `share_reset`, `share_stop`, `share_remove`, `share_people`, `shared_with_me`,
`shared_list`, `share_picks`, `delete_my_account`. Added in 4.0: `my_storage`, `friend_link`, `friend_link_reset`,
`friend_peek`, `friend_accept`, `friend_end`, `friends`, `friend_profile`, `friend_bucket`, `summary_save`,
`my_summary`, `my_places`, `trip_has_place`, `trip_people`. All are `security definer` with an empty
`search_path`, granted to signed-in people only; keep all three. Helpers that the app cannot call:
`storage_used`, `file_fits` (the rule calls it), `are_friends`, `person_card`, `summary_num`.

**What the admin account can read.** The rules give the admin one thing more than anyone else: every row of
`site_data`, the private `prices` included, and the right to change them. Nothing of another person's: the
"admin reads" rules of 1.3 were dropped by 3.0. The person who runs the Supabase project is another matter: from
its dashboard they can reach every table and every file, as the operator of any database can. Passwords are kept
scrambled by the sign-in service.

**What a friend can read**, and nothing else: the name, the colour and the summary (`friend_profile`, `friends`);
the bucket list rebuilt from named fields, without `note`, only while its owner's `settings.share_bucket` is
exactly true (`friend_bucket`). Note the difference from a bucket list sent by link: `shared_list()` returns the
whole list, notes included, as it has since 3.0.

**What removes rows since 4.0**, each only because of something a person does: a place taken out of a trip
removes the swipe answers about it (trigger `trips_swipes_tidy`); deleting a trip or an account removes its
answers; ending a friendship removes the pair's row; deleting an account removes its friend link, friendships
and summary.

Shapes inside the JSON columns:

```
trips.data          { id, title, city, lang, dates, base:[lat,lon], tz, cur, dest, mode:'city'|'road', cap:{am,pm}, pace,
                      days:[{ k, date, label, title, note, rain, slots:['am','pm'], start, color, stay }],
                      categories:{key:label}, catalog:[place], guide:{placeId:{ lettura, sezioni:[{t,p:[]}] }},
                      stays:[{id,name,lat,lon}], transport, checklist:[{id,text,done,due}], practical:{…}, archived, wrapped }
place               { id, name, area, lat, lon, cat, hours, stars, kid, indoor, sunset, free, price, times, tip, desc, wiki,
                      visit, closedWd:[1-7], closed:[day keys, worked out from closedWd and the dates] }
trip_plans.days     { dayKey: { am:[placeId], pm:[placeId] } }
trip_private.data   { bookings:[{ id, type, date, title, start, end, from, to, ref, phone, url, notes, files:[{name,path,type,size}] }],
                      notes, emergency:{ numbers, embassy, insurer, insphone, hotel, address, hotelphone, note } }
user_data.plan      { f: { CODE: 'w' wishlist | 'i' interested | 'v' visited | 'x' not interested }, b: { linkId: picks } }
user_data.bucket    [{ id, text, place, done, country (a shape's name), code (a destination), lat, lon (a pin), first,
                      stops:[{name,lat,lon,country}], best (12 digits), note, doneOn 'YYYY-MM-DD' (set when ticked done),
                      both:['Name'] (wanted by both: who it was copied from) }]
user_data.year      { year, allow, trips:[{ id, code, start, nights, leave }] }
user_data.objectives [{ id, type:'countries'|'continents'|'bucket'|'flights'|'km', target, by?, year? }]   at most 5
user_data.settings  { home:'LHR', home_name, home_lat, home_lon, share_bucket: true|false }
user_data.swipes    { '<owner id>:<entry id>': 'y' | 'n' }   answers of the bucket-list swipe of 4.0.0. Kept; the Bucket
                    list no longer reads or writes it; "Download my data" still includes it
summaries.data      { countries, codes, flights, km, flights_year, km_year (counted by the database),
                      continents, countries_year, continents_year, stamps:[{cc, year}], objectives:[{label, value, target}],
                      home, next (sent by the device, range-checked; always null since 4.0.1) }
site_data prices    { CODE: { a stay £/night, t taxes £ } }   private: the admin only
site_data routes    { edits:{CODE:destination}, added:[destination], retired:{CODE:1}, checked:'YYYY-MM' }
site_data countries { safety:{name:{l,r}}, cost:{name:{d}}, nogo:{name:bool}, dates:{safety,cost,nogo} }
destination         { i code, c code shown, n city, co country, r region, b beauty, w 12 weather digits,
                      lo, hi nights, m flight minutes, ap 'HGC', h highlights, mo 12 months flying, fw flights/week, ck checked }
                      (a and t, the stay and the taxes, left this shape in 4.0: they are in site_data prices)
```

Some field names are Italian (`lettura`, `sezioni`, `volo`, `alloggio`): they are stored in people's trips, so
renaming them needs a migration of existing rows, not a find-and-replace.

**Changing the database.** One numbered file per release in `db/`, written to be run twice without harm, wrapped
in `begin; … commit;`, with a header that says in plain words what it changes and what it does not. Before writing
it, have the owner run `db/show-database-structure.sql` and work from that printout, not from memory. Add the new
state to `tests/db/fixture.sql` only after the script is live; the fixture is "the database before the next
script".

## 6. Rules the code keeps

1. Everything that comes from the database, an assistant, a file or the address bar is escaped before it is shown
   (`esc()`), including in Leaflet tooltips and popups, which take HTML. `md()` allows bold and links, nothing else.
2. The page never decides who may see what. A rule lives in the database script and in `tests/db`.
3. `config.js` holds public keys only. Secrets live in Supabase (settings, or the secrets of an Edge Function).
4. A person's private data on a device goes at sign-out, and when another person signs in on the same device.
5. Nothing is fetched ahead from OpenStreetMap. No new outside service without the owner's approval, a line in
   the privacy note, and its host in each page's content security policy.
6. A trip's owner column cannot be changed from the app (column-level grant). `set_admin()` no longer moves trips.
7. No inline event handlers, no `eval`, no inline scripts on any page.
8. Vendor files are copies of official releases, unchanged, with version and licence in `vendor/THIRD_PARTY.md`.
9. Every release: change `version.js`, add `CHANGES-x.y.md`, update WEBAPP.md, run all three test suites.

## 7. Commands and tests

```
python tests/web/devserver.py              # the site with the stand-in database at http://127.0.0.1:8765/ (no Node needed)
python3 -m http.server 8000                # serve the folder; open http://localhost:8000/ (sign-in needs the real project)
node --test tests/web/*.test.js            # logic: Node 20+, nothing to install
node --test tests/db/*.test.mjs            # database rules on a real Postgres engine: npm i -D @electric-sql/pglite
node tests/web/smoke.js                    # browser, two people: npm i -D playwright && npx playwright install chromium
python -m unittest discover tests          # Photo Atlas only; unrelated to the website
```

- Logic tests in `tests/web`: `lib.test.js`, `world.test.js`, `share.test.js`, `friends.test.js`, and
  `public.test.js` (no public file carries a price or a tax; it reads files, so it needs Node).
- `tests/db/accounts.test.mjs` and `tests/web/smoke.js` have run **only on GitHub**. The 4.0 tests in both had not
  run at all when this was written: see CHANGES-4.0.md, "Tested, and not".
- `tests/web/fake-supabase.js` stands in for the database in the browser tests. It copies the access rules in
  JavaScript, so it can drift from the real ones: when a rule changes, change `tests/db` first, then the stand-in.
  A check that passes on the stand-in proves the page, not the rule.
- `tests/web/harness.js` answers map tiles and the exchange-rate service locally; the fonts are site files. A
  test must never reach a real service.
- Keep installs out of the repository (`node_modules`, `package.json`): the site has no dependencies of its own.
- Before saying a screen works, look at it: `harness.open()` gives a page to screenshot at phone size (390 × 844).

## 8. Security

### What is being protected, from whom

Bookings, booking codes, tickets with QR codes, addresses of where people stay, emergency details, email
addresses. Against: a stranger who registers (anyone can); a person a link was shared with, or whoever they pass
it to; hostile text arriving through an assistant's answer, a pasted file or a shared trip; a lost phone.

### In place

- Row-level security on every table; functions for everything that crosses between two people; 28 tests in
  `tests/db` (the ones added for 4.0 have never run).
- Since 4.0: staff-travel figures out of the public file; a limit on files and lists for each account; fonts
  served by the site; friends by link only, reading a summary through a function that checks the friendship.
- Links are 122-bit random tokens, open only for a signed-in person, list who opened them, can be replaced.
- People see each other's name and colour, never an email address.
- Escaping everywhere; a content security policy on every page; no third-party scripts except the bot check.
- Sign-out wipes the device. Tickets live in a private bucket.

### To do, in order (each needs the owner's approval; sizes in BACKLOG.md, items S-1 to S-9)

1. **Strict policy on the main page.** Done in 3.1: no inline script, `'unsafe-inline'` gone from `script-src`.
   Styles still allow it on every page.
2. **Supabase settings**, checked against its current documentation at go-live: confirm email on; the bot check
   on; minimum password length 8 or more and leaked-password protection if the plan offers it; rate limits on
   sign-up and on emails; a sensible session lifetime.
3. **Limits on what an account can store.** Done in 4.0 (the owner reversed item 76 on 17 December 2026): 200 MB
   of files, 8 MB a file, 200,000 bytes a list. There is still no cap on the number of trips. The rules on
   `storage.objects` can only be proven on Supabase itself.
4. **A way to see and stop accounts.** Rejected as an in-app page; it is done in Supabase's dashboard. The
   procedure is in WEBAPP.md, "Seeing and removing an account", including a person's leftover files.
5. **Expiry for links**: an optional end date on a trip's link, and removal of people who have not opened the
   trip for a long time.
6. **A second look at every `security definer` function** whenever one is added: empty `search_path`, schema
   written out, `execute` revoked from `public` and `anon`.
7. **Backups.** The owner has "download a backup of this trip"; there is no backup of the whole database on the
   free plan. Propose a monthly export.
8. **A lost phone**: an optional lock (the phone's own biometrics through WebAuthn, or a short code) before
   bookings and tickets are shown.
9. **People's rights over their data**: "download everything I saved" is done in 3.1 (Account, `exportAll` in
   `account.js`; share links are listed without their secret part). Since 4.0 the file also has objectives,
   settings, swipe answers, friends by name, the summary and the answers given in trips; the friend link is not
   in it, and other people's ids are written as "person-1", "person-2". Account has a "Your data" panel
   (`dataHtml()` in `account.js`) and the privacy note was rewritten. Still to do, always: keep the panel and
   the note true whenever a service, a rule or a stored field changes. This is not legal advice; the owner
   answers for the note.
10. **A map tile provider.** Street maps in Travel guides use OpenStreetMap's own tile servers (the flight log
    loads no tiles since 4.0.1). That is within its policy for light use. A provider must be chosen before traffic grows.

Never weaken a rule to make a feature easier. If a feature needs one person to read another's data, it needs a
function with its own check and its own test.

## 9. Where the experience should go

The backlog has the items; these are the principles they come from.

- **One clear next step on every screen.** A new person lands on an empty Plan with twelve filters. They should
  land on "What is on your list?" and nothing else.
- **Bucket list first.** People do not ask "what is good in March?". They have places in mind and want to know
  when to go, whether it is safe, what it costs, how far it is. Explore should answer that for the person's own
  list, with the month map as a second way in (P0-2).
- **The phone is the device.** Thumb reach, 44-pixel targets, no sideways scrolling, forms that fit one screen,
  the keyboard that suits the field. Test at 390 × 844 before anything else.
- **Show, then ask.** Fill in what can be worked out (sunset, time zone, currency, closing days); let the person
  correct it. Never ask for coordinates.
- **Words a traveller uses.** No "catalogue slot", "sync", "RLS", "token". If a message needs a second sentence to
  be understood, rewrite the first.
- **Calm.** The look is an airport board: a navy band, condensed capitals for headings, white cards, hairlines.
  Each day of a trip is a boarding-pass stub in its own colour; that is the one bold thing. Do not add a second.
- **Nothing is lost.** Offline work is kept and sent later; say so on the screen when it happens.
- **Sharing is a decision, not a default.** Nothing leaves a person's account until they send a link, and they can
  always see who has it.

Profiles and sharing: since 4.0 a profile has initials, a home city, a globe, totals, objectives and stamps, and
friends see its summary. Still to come: a home currency, and a single place that shows "what I share, with whom".
The owner reversed the rejection of a friends list on 17 December 2026, on one condition that stands: a link is
the only way in. No search, no directory, no suggested friends, no public profile, no board across all users.

## 10. AI without paying for it

What is true today (checked in December 2026; check again before building, these things move):

- **ChatGPT (free) and Claude (free) cannot be connected to an app.** They are chat products. Their makers' APIs
  are separate and are paid by use; a chat subscription, free or paid, does not include them.
- **Google's Gemini API has a free tier**, with limits per minute and per day, and it is offered in the UK and the
  EEA. Two cautions. Outside the UK, EEA and Switzerland, what is sent on the free tier may be used to improve
  Google's products and read by reviewers. And Google's terms have said that an app offered to people in the UK,
  EEA or Switzerland may use only the paid services: read the current terms before relying on the free tier for
  other people's use (https://ai.google.dev/gemini-api/terms, https://ai.google.dev/gemini-api/docs/billing).
- Models that run on the device itself (built into the browser, or downloaded) cost nothing and send nothing.
  Support varies by browser and phone; find out what works on an iPhone before choosing.

So the answer to "can it be free?" is yes, within limits, and not through ChatGPT or Claude. The design that keeps
the owner's cost at zero whatever happens:

1. **Copy and paste stays**, always, as the way that works for everyone with no key at all.
2. **"Use my own key."** A person pastes their own free Gemini key in Account. It is kept on their device only,
   never in the database, and the browser calls Google directly. The owner pays nothing and holds nobody's key.
3. **On-device model** where the browser has one, tried first when present.
4. Not this: the owner's key in `config.js` (it is public), or the owner's key behind a function that any
   registered stranger can call without a tight daily limit per person.

How to build it (BACKLOG items A-1 to A-5):

- One small module, `ai.js`: `TCAI.available()`, `TCAI.ask(prompt, { json: true, image })`. The pages call that
  and nothing else. Behind it: on-device, own key, or "not available" (then the copy-and-paste box shows, as now).
- The prompts already exist (`promptCatalog`, `promptMore`, `promptReads`, `promptPractical` in `engine.js`).
  Reuse them unchanged; an answer goes through `parseAi()` and the cleaning functions exactly as a pasted one
  does. Treat every answer as hostile text.
- Never send bookings, notes, the emergency card, names or email addresses to a model. For "booking from a
  photo" (not for now), the picture itself is private: say so on the button, ask each time, and prefer a model
  on the device.
- Add the model's host to `connect-src` in each page's policy, a line to the privacy note, and a switch in
  Account that is off until the person turns it on.
- Mark what a model wrote ("written by an assistant: check times and prices"), as the app already does.

## 11. Known weak spots

- **Last save wins.** Two people editing one trip in the same minutes can overwrite each other. The owner
  rejected a fix for now; a per-document version number would be the smallest one.
- **No undo.** Rejected; removal asks first.
- **Dead branches** in `engine.js`: `start()` still tests `SH` (the personal-link mode), which is always empty.
- **`engine.js` is one file of very long lines.** It works; it is hard to review. Split by screen when a screen is
  next rewritten, not as a project of its own.
- **Explore's figures are per country**, from one reference city each, and are written into the page. Fifteen
  countries people can fly to have no safety or cost figure.
- **Ticks on stops are per device.** A deliberate choice.
- **The flight log's backup is a CSV and its import reads JSON.** A restore fix was rejected.
- **Year planner**: taken out of the page on 15 December 2026 at the owner's request. Saved data stays in `user_data.year`, untouched. Do not bring it back without asking.
- **A PDF ticket** opens in a new tab; inside an installed app on an iPhone that may not work.
- **The 4.0 database rules have never run** on any engine. The stand-in database mirrors them by hand.
- **A bucket list sent by link shows its notes**; friends never get them. Two rules for one list.
- **A summary is saved from the person's own profile page**, so it is as fresh as their last visit.
- **Leaving a trip keeps your swipe answers** on it until the place, the trip or the account goes.
- **The month map is built unseen.** `map.js` still draws the 3.x map into a hidden part of `index.html`, and its
  tile layer may ask Esri for a few tiles. Taking the figures out of `map.js` would end that.
- **The old "Share card"** is still on Stats and Countries in the flight log, next to the profile's newer Share.
- **The old staff-travel figures are still in the repository's history.** Rewriting it is the owner's decision.
- **Photo Atlas**: 15 of its 207 tests fail off Windows (12 in the Android path, as expected). One fails because
  the copy of the repository handed over had no `.gitignore`; check that the real repository has one.
