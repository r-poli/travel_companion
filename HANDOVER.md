# Travel Companion: handover

For whoever works on the website next, person or Claude Code. Read this before touching `index.html`, `guide/`,
`flights/`, `account.js`, `lib.js`, `db/` or `tests/web`, `tests/db`. The list of what to build is in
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

| 3.1 | Explore from your own list, Places for everyone but the admin, countries on a map, the main page's scripts in files | built here, checked in a browser only, **test suites not run, never deployed** |

The code in this repository is 3.1 (`version.js`). 3.1 has one small database script, `db/3.1-lists.sql` (two
functions, no table, no row changed), run after `db/3.0-accounts.sql`. It was built on a machine that could not run
Node: the three test suites run in the GitHub Action on every push (`.github/workflows/tests.yml`).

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
- **Everyone else.** They do not fly on staff fares. In Plan all they need is to say whether a city interests them.
  Today they get the owner's full planner, which is wrong for them: see BACKLOG item P0-1.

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
index.html         Explore and Plan: markup and styles only since 3.1 (no inline script).
map.js             Explore, By month: the world map ("TripCompass"), with the weather and country figures
plan.js            Plan (the admin) and Places (everyone else); the account's lists; sharing
mylist.js          Explore, My list: the bucket list with figures, its map, "When to go"
world.js           window.TCWorld: the country shapes decoded, joined to flights/countries.js. Tested.
data/              world.js (the shapes), destinations.js (the 200 built-in destinations)
account.js         window.TCAccount: the sign-in window shared by every page
lib.js             window.TCLib: pure functions (fit rule, dates, sunset, route order, timetable). Tested.
theme.js           light / dark / same as device; stamps the version on every page
version.js         the version number; also read by the service worker
config.js          Supabase address and publishable key, bot-check site key, contact address. Public.
privacy.html       the privacy note
guide/index.html   shell of the trip guides
guide/engine.js    everything about trips (about 1,800 long lines)
guide/styles.css   shared by Guides, Flights and the privacy note
flights/           index.html, flights.js, airports.js (data), countries.js (data)
sw.js              service worker
vendor/            Leaflet 1.9.4, supabase-js 2.119.2, SortableJS 1.15.6 (see vendor/THIRD_PARTY.md)
db/                3.0-accounts.sql, 3.1-lists.sql, 3.0-retire-links.sql, show-database-structure.sql, 2.0-additions.sql (superseded)
tests/web/         lib.test.js, smoke.js, harness.js, fake-supabase.js
tests/db/          accounts.test.mjs, fixture.sql
```

### The pages and their clients

Each page creates its own Supabase client and hands it to `TCAccount.init(client, { onAccount })`.

- `index.html` decides at load, from `localStorage['tc-signed']`, whether to draw the visitor's page (Explore only)
  or the signed-in page, then checks the session and **reloads** if the guess was wrong. Keep that pattern or
  replace it everywhere; do not mix.
- `guide/engine.js` reloads on any change of signed-in person (`handleAuth`). In it, the variable `admin` means
  "a signed-in person with an account", not the admin; the name is from 1.3.
- `TCAccount.signOut()` wipes what the device kept for that person (`wipe()` lists the keys) and goes to the root.

### A trip in `guide/engine.js`

`boot()` reads the address: `?trip=ID` opens a trip, `?new=1` the wizard, nothing the list. `start(T, SH, ACC)`
draws one trip. `SH` is always empty now (it was the personal-link mode). `ACC` is what the person may do:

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

### Plan in `index.html`

`D` is the list of destinations, `KNOWN` the same by code, `state` the filters, `overrides` the person's choices.
`visible()` filters and sorts, `rowHtml()` draws one destination, `render()` draws all. `SITE` holds what the admin
changed (`routes`, `countries`); `applySite()` lays it over the built-in figures. The map script exposes
`window.TripCompass` (`safety`, `cost`, `noTravel`, `tourismScore()`, `costTier()`, `redraw()`), which the planner
reads and, for the admin's edits, writes.

`PLACES` is true for a signed-in person who is not the admin: `render()` then draws `renderPlaces()` and
`applyRole()` hides the planner's controls. It follows `ADMIN`, which comes from `my_account()`. `window.TCPlan` is
the door `mylist.js` uses to read and write the bucket list.

The dead code of 3.0 (personal links, pasted picks, the backup code, the one-file mode, the `window.claude` sync)
was removed in 3.1 with its markup. `META` and the `{t, f}` shape of `srp-flags` on the device are what is left of
the one-file mode: they are kept so that a device's saved choices still load.

### Offline

`sw.js`: site files network-first with a saved copy as fallback; map tiles kept once viewed (never fetched ahead:
OpenStreetMap's tile policy forbids it); saved tickets in the cache `tripfiles`; Supabase is never cached. Trips
are kept in `localStorage` (`tripdata:`, `tripplan:`, `trippriv:`, `triprole:` + id).

## 5. Data

The database is Supabase (Postgres). Row-level security decides everything; the page decides nothing.

| Table | One row is | Read | Write |
|---|---|---|---|
| `trips` (id, owner, data) | a trip | owner; people the trip's link was opened by | owner |
| `trip_plans` (trip_id, days) | its day-by-day plan | whoever can see the trip | owner, "edit" |
| `trip_private` (trip_id, data) | bookings, notes, emergency card | owner; link with "bookings" | owner |
| `flights`, `visited_countries` (owner, …) | a flight; a country | owner | owner |
| `profiles` (user_id, name, color) | what others see of a person | self (others get names through functions) | self |
| `user_data` (user_id, plan, bucket, year) | a person's lists | self (shared lists through `shared_list()`) | self |
| `shares` (id, owner, kind, trip_id, token, can_edit, with_bookings) | a link | owner | functions only |
| `share_members` (share_id, user_id) | a person who opened a link | self | functions only |
| `site_data` (key, data, is_public) | `routes`, `countries` | everyone, signed in or not | admin |
| `app_admin` (id = 1, user_id) | who the admin is | nobody directly; `is_admin()` | SQL editor: `set_admin(email)` |
| `srp_invites`, `srp_invite_trips`, `srp_admin` | the old personal links and picks | unused after `3.0-retire-links.sql` | kept, not deleted |

Storage: one private bucket, `trip-files`, paths `<trip id>/<booking id>/<file>`. The first part of the path
decides access (`owns_trip`, `can_see_bookings`).

Functions the app calls: `my_account`, `is_admin`, `trip_access`, `can_see_bookings`, `trip_save_catalog`,
`share_save`, `share_open`, `share_reset`, `share_stop`, `share_remove`, `share_people`, `shared_with_me`,
`shared_list`, `delete_my_account`. All are `security definer` with an empty `search_path`; keep both.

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
user_data.plan      { f: { CODE: 'w' wishlist | 'v' visited | 'x' not interested } }
user_data.bucket    [{ id, text, place, done, country (a shape's name), code (a destination), lat, lon (a pin) }]
user_data.year      { year, allow, trips:[{ id, code, start, nights, leave }] }
site_data routes    { edits:{CODE:destination}, added:[destination], retired:{CODE:1}, checked:'YYYY-MM' }
site_data countries { safety:{name:{l,r}}, cost:{name:{d}}, nogo:{name:bool}, dates:{safety,cost,nogo} }
destination         { i code, c code shown, n city, co country, r region, b beauty, w 12 weather digits, a stay £/night,
                      lo, hi nights, t taxes £, m flight minutes, ap 'HGC', h highlights, mo 12 months flying, fw flights/week, ck checked }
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
7. No inline event handlers, no `eval`, no inline scripts on Guides, Flights or the privacy note.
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

- `tests/web/fake-supabase.js` stands in for the database in the browser tests. It copies the access rules in
  JavaScript, so it can drift from the real ones: when a rule changes, change `tests/db` first, then the stand-in.
- `tests/web/harness.js` answers map tiles, fonts and the exchange-rate service locally. A test must never reach a
  real service.
- Keep installs out of the repository (`node_modules`, `package.json`): the site has no dependencies of its own.
- Before saying a screen works, look at it: `harness.open()` gives a page to screenshot at phone size (390 × 844).

## 8. Security

### What is being protected, from whom

Bookings, booking codes, tickets with QR codes, addresses of where people stay, emergency details, email
addresses. Against: a stranger who registers (anyone can); a person a link was shared with, or whoever they pass
it to; hostile text arriving through an assistant's answer, a pasted file or a shared trip; a lost phone.

### In place

- Row-level security on every table; functions for everything that crosses between two people; 13 tests.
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
3. **Limits on what an account can store.** The owner rejected a cap on trips and files. With open sign-up that
   leaves one stranger able to fill the storage. Raise it again with numbers once real people have joined.
4. **A way to see and stop accounts.** Rejected as an in-app page; today it is done in Supabase's dashboard.
   Write that procedure into WEBAPP.md, including how to remove a person's leftover files.
5. **Expiry for links**: an optional end date on a trip's link, and removal of people who have not opened the
   trip for a long time.
6. **A second look at every `security definer` function** whenever one is added: empty `search_path`, schema
   written out, `execute` revoked from `public` and `anon`.
7. **Backups.** The owner has "download a backup of this trip"; there is no backup of the whole database on the
   free plan. Propose a monthly export.
8. **A lost phone**: an optional lock (the phone's own biometrics through WebAuthn, or a short code) before
   bookings and tickets are shown.
9. **People's rights over their data**: "download everything I saved" is done in 3.1 (Account, `exportAll` in
   `account.js`; share links are listed without their secret part). Still to do: keep the
   privacy note true whenever a service or a stored field is added. This is not legal advice; the owner answers
   for the note.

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

Profiles and sharing, as they should become: a profile is a name and a colour today. The next steps are a picture
or initials, the home airport and currency (so that distance and prices are the person's own), and a single place
that shows "what I share, with whom". The owner rejected a friends list in favour of links; keep links as the only
way in, and make them better (a preview before joining, an end date, "who has this" at a glance).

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
- **Photo Atlas**: 15 of its 207 tests fail off Windows (12 in the Android path, as expected). One fails because
  the copy of the repository handed over had no `.gitignore`; check that the real repository has one.
