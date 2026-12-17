# Travel Companion: backlog

What to build next, in order, and what not to build. How the code works and the rules to keep are in
[HANDOVER.md](HANDOVER.md). Keep this file current: when an item is approved, built or rejected, change its line.

**In December 2026 the owner approved everything under Next and Then, and set the AI items aside** (E-1 to E-5 and
every row of E-4 marked AI). The rejected list stands. Items that need a database script still wait for 3.0 to be
live and for a fresh printout of the database (HANDOVER.md, section 5).

**On 17 December 2026 the owner gave one brief for version 4.0** and it was built that day: see
[Decided: built](#decided-built). The brief reversed three rejected items (57, 68, 76), answered question 6, and
lifted "ask before building" and "wait for G-1" for what it listed, and for nothing else. Things that came up
during the build and were not in the brief are under [Proposed, not built](#proposed-not-built): each still
needs the owner's yes.

**On 18 December 2026, after seeing 4.0 live, the owner asked for ten changes** and they were built as 4.0.1:
see [Decided: built](#decided-built) and [Removed at the owner's request](#removed-at-the-owners-request). The
sections are now called My profile, Bucket list and Travel guides (ids `been`, `next`, `plan` in the code).
Older items below still use the earlier names.

Sizes: S a sitting, M a few sittings, L a release of its own. DB = needs a database script.

## Contents

- [Now](#now)
- [Next: what the owner asked for in December 2026](#next-what-the-owner-asked-for-in-december-2026)
- [Then](#then): security, clean-up, experience, profiles and sharing
- [Future expansions](#future-expansions): AI and the rest
- [Proposed, not built](#proposed-not-built): what came up while building 4.0
- [Decided: built](#decided-built)
- [Removed at the owner's request](#removed-at-the-owners-request)
- [Decided: rejected](#decided-rejected)
- [Questions for the owner](#questions-for-the-owner)

---

## Now

| Id | What | Size | State |
|---|---|---|---|
| G-1 | Put 3.0 live, on a copy first, following WEBAPP.md "Updating to version 3.0". Note every difference between the real system and what the code assumed; fix; add to the tests. | M | waiting for the owner |
| G-3 | Run the three test suites (`node --test tests/web/*.test.js`, `tests/db`, `tests/web/smoke.js`) and fix what fails. 4.0, like 3.1, was built on a machine that could not run Node. The database tests and the browser test of 4.0 have never run: push the branch and read the GitHub Action. | S | to do first |
| G-4 | Put 4.0 live after G-1, following WEBAPP.md "Updating to version 4.0": back up, run `db/4.0-profile.sql` once, upload, check the version line. | S | waiting for G-1 and G-3 |
| G-2 | After G-1: set the owner's profile name; set `contact` in `config.js`; read `privacy.html` (rewritten in 4.0) against what is really switched on. The "see and remove an account" steps are written (WEBAPP.md). | S | waiting for G-1 |

Do not start anything below before G-1 is done, unless the owner says otherwise: every later item builds on code
that has never met the real database. (The owner said otherwise once, for the 4.0 brief of 17 December 2026.)

## Next: what the owner asked for in December 2026

The owner's words, shortened: Explore is the wrong way round and is not linked to the wishlist; countries visited
needs a map; Plan is for me as an airline employee, other people only need to say whether a city interests them.

### P0-1 · Plan for everyone else: "is this place for you?"  (M) · BUILT in 3.1

Built as described, with these choices where a question was open: the admin sees interest only from people who
sent their wishlist link ("Most wanted"); the cities are the same as Plan's; other people cannot mark Visited; the
year planner is the admin's only.

**Why.** Plan ranks staff-travel routes: taxes, nights, seasons, standby. That is the owner's tool. Since 3.0 every
person gets it, and it means nothing to them.

**What.** A person who is not the admin sees, in place of Plan, a screen called Places:

- the cities, one card each: name, country, two highlights, the months it is at its best;
- two buttons on each card, **Interested** and **Not for me**; a third state, undecided, is the start;
- a search box and three views: all, interested, not decided yet;
- nothing about prices, taxes, nights, airports, sorting by match, or the year planner.

The admin's Plan stays exactly as it is, and gains a line on each destination and a list at the top: which of the
people who shared their list with the admin are interested ("Most wanted").

**How.** `index.html`: `rowHtml()` draws the admin's row; the unused `guestRow()` already draws almost this card
and is the place to start. Decide by `ADMIN`, never by a setting on the device. The choices go where they go
today (`user_data.plan.f`: `w` interested, `x` not for me), so the wishlist link and "you both want" keep working.
Hide the controls strip for non-admins except search and the three views.

**Needs a decision** (question 2 below): does the admin see everyone's choices automatically, or only from people
who send their link? Automatic needs a database change and a clear sentence at sign-up.

**Done when.** The browser test's second person sees cards with two buttons and no price anywhere on the page; the
admin's page is unchanged; choices survive a reload and reach the shared wishlist.

### P0-2 · Explore becomes "your list": when to go, how safe, how dear, how far  (L, in steps) · STEPS a, b, c BUILT in 3.1

Built: 1 to 6 below (`mylist.js`). Not built: step (d), the import from Google Maps, which waits for question 1.

**Why.** Explore asks "which month?" and paints the world. People start from places they already want and ask
"when should I go, and is it wise?". The figures are all there; the question is the wrong way round, and the
bucket list is not connected to any of it.

**What.** Explore opens on the person's own list, with the month map kept as a second tab ("By month").

1. **A bucket-list entry gets a place.** When adding one, the person picks a country from a list (the map already
   knows 160) and may tap the map to drop a pin. An entry can also be one of the cities in Plan. No outside
   service is needed for any of this.
2. **Each entry shows what the app knows**: the three best months, whether now is a good time, the safety level,
   the cost level, the UK travel advice link, and the flight time from London.
3. **The map shows the list**: the countries on it tinted, pins where the person set one. Tapping a country offers
   "add to my list".
4. **"When to go"**: one row per entry, twelve months across, best months filled. The question "where could I go
   in October?" is answered by reading down a column.
5. **Sorting**: best soon (the next good month from today) first, or by safety, cost, distance.
6. A shared bucket list shows the same figures to the people it is shared with.

**How.** `user_data.bucket` entries gain `country`, `lat`, `lon`, `code`; no database script (it is JSON, with a
size limit). The figures come from `window.TripCompass` (`tourismScore`, `safety`, `costTier`, `fcdoURL`) and, for
an entry tied to a city, from the destination (`w`, `m`). A country can be found from a pin with the map shapes
already in the page (point inside polygon); write that in `lib.js` and test it. Do T-1 first: the map data must
move out of `index.html` into a file both this and P0-3 can load.

**"Linked to the Google Maps wishlist"** is not understood yet (question 1). If it means places saved in Google
Maps: there is, as far as is known, no way for an app to read a person's saved lists directly. What can work
without an outside service is importing a file exported from Google, or pasting links to places, and reading the
coordinates out of them. Check what Google exports today before promising anything.

**Steps.** (a) entries with a country, and the figures on each; (b) the list on the map; (c) "When to go";
(d) import, once question 1 is answered. Each is its own proposal.

### P0-3 · Countries visited, on a map  (M) · BUILT in 3.1

**Why.** Flights → Countries is a list of tick boxes. A map is what people want to look at and to show.

**What.** Above the list, a world map: visited countries filled, the rest pale. Tapping a country ticks or unticks
it. A line with the count, and the count by continent as now. The list stays, because many small countries are
too small to tap or are not drawn at all at this scale.

**How.** The shapes are in `index.html` (`TOPOLOGY`, with a small decoder beside it). After T-1 they live in one
file that Explore and Flights both load. The shapes carry numeric country codes and English names;
`flights/countries.js` uses two-letter codes: add the table that joins them, and test that every country in the
list is either matched to a shape or knowingly without one. Draw with Leaflet as Explore does. `visited_countries`
does not change.

**Later, not now:** the map on the share card; countries from the flight log offered as suggestions.

## Then

### Security (see HANDOVER.md, section 8)

| Id | What | Size |
|---|---|---|
| S-1 | Strict content security policy on the main page: move its scripts and data into files (same work as T-1) | M · built in 3.1 |
| S-2 | Supabase sign-in settings checked and written down: confirmation, bot check, password rules, rate limits, session length | S |
| S-3 | Limits on what one account can store (rejected once as item 76; reversed by the owner on 17 Dec 2026) | S · DB · built in 4.0: 200 MB of files, 8 MB a file, 200,000 bytes a list. Never run on Supabase itself |
| S-4 | Written procedure to see, stop and remove an account and its leftover files | S · built in 4.0 (WEBAPP.md, "Seeing and removing an account") |
| S-5 | Links: an optional end date; drop people who have not opened a trip for a long time | M · DB |
| S-6 | Review of every `security definer` function, repeated whenever one is added | S |
| S-7 | A monthly export of the whole database, kept by the owner | S |
| S-8 | A lock before bookings and tickets on a phone (the phone's own biometrics, or a short code) | M |
| S-9 | "Download everything I saved", beside "Delete my account" | M · built in 3.1 (one file; attached tickets and documents are not in it, and the window says so). 4.0 added the new data to the file and a "Your data" panel above it |
| S-10 | Choose a map tile provider for Guides before traffic grows (the tiles come from OpenStreetMap's own servers today) | S · the owner's decision |

### Clean-up

| Id | What | Size |
|---|---|---|
| T-1 | Move the map shapes, the weather and country figures, the destinations and both scripts out of `index.html` into files. Needed by S-1, P0-2 and P0-3. No change in behaviour; the smoke test must pass unchanged. | M · built in 3.1 (smoke test not run: see Now) |
| T-2 | Remove what 3.0 left dead: personal links, pasted picks, backup code and one-file mode in the planner; `openCompanion`, `pushShare`, `syncShare` in `engine.js`; their hidden markup | M · built in 3.1. Left: the `SH` (personal-link) branches inside `start()` in `engine.js`, which are never reached |
| T-3 | One set of colour and type names across the pages (`--ink`/`--surface` on the main page, `--fg`/`--card` on the others) | S · part built in 3.1: each side now also answers to the other's names. The rename itself is left |
| T-4 | Run the three test suites on every push (a free GitHub Action for a public repository) | S · built in 3.1, never run |
| T-5 | Split `engine.js` by screen, one screen at a time, when that screen is next changed | ongoing |
| T-6 | Check the real repository has a `.gitignore` (the handed-over copy did not) | S |

### Experience

| Id | What | Size |
|---|---|---|
| U-1 | First minutes: after sign-up, three short steps (name and colour, a first few places for the list, where to go next) instead of an empty page | M · built in 3.1 as a card on the home page |
| U-2 | A trip without an assistant: the wizard refuses to create a trip without a pasted answer of three places. Add "start empty and add places by hand" | S · built in 3.1 |
| U-3 | One way of moving around on a phone: a bar at the bottom for the sections, as there already is inside a trip | M · built in 3.1; replaced in 4.0 by the Been, Next, Plan bar on every page (`nav.js`) |
| U-4 | Every empty screen says what it is for and offers the one thing to do next | S · done for My list, Places and the trip list in 3.1; the tabs inside a trip and Flights not reviewed |
| U-5 | A signed-out person who opens a link sees what it is ("a trip to Rome was shared with you") before being asked to sign up. Decide first how much to show a stranger. | S · DB |
| U-6 | Who changed the plan and when, on a shared trip ("changed by … five minutes ago"): the table already records it | S |
| U-7 | Accessibility pass: focus kept inside open windows, contrast in the dark theme, labels on icon buttons, no information by colour alone (day colours carry a number too: keep that) | M · part built in 3.1: focus stays inside the account window and the sheets, which are now announced as dialogs. Left: contrast in the dark theme, labels on icon buttons, colour alone |
| U-8 | Speed: the main page is over 350 kB before the map; load the map when Explore is opened (falls out of T-1) | S |
| U-9 | One pass over every word in the app for the same word for the same thing | S · part built in 3.1: messages that named files or steps that no longer exist were reworded. The full pass is left |

### Profiles and sharing

| Id | What | Size |
|---|---|---|
| PS-1 | Profile: initials or a picture, home airport, home currency (the currency is kept per device today) | M · DB · part built in 4.0: initials and a home city chosen from the airports. Left: a picture, the home currency |
| PS-2 | "What I share": one screen in Account with every link, who has opened it, and a way to stop each | M |
| PS-3 | Per person, not per link: let one person edit and another only view the same trip | M · DB |
| PS-4 | The admin sees who is interested in what (the decision in P0-1) | S–M · DB |

## Future expansions

The owner's list, in the owner's numbering. **None is to be built yet.** "Not for now" is the owner's own mark.

The owner will not pay for AI. What that allows, and the design to follow, is in HANDOVER.md section 10: copy and
paste always works; a person may add their own free Gemini key, kept on their device; a model on the device is
used where there is one; nothing private is ever sent.

### E-1 · AI without copying and pasting  (L)

Build in this order, each step a proposal of its own.

1. **A-1 · `ai.js`**: `TCAI.available()` and `TCAI.ask(prompt, options)`, with "no assistant here" as a normal
   answer. No screen changes yet. Tests with a stand-in model.
2. **A-2 · "Use my own key"** in Account: a field for a Gemini key, kept on the device only, a "try it" button,
   plain words on what is sent to Google and what never is. The model's address goes into each page's policy and
   the privacy note. Check the free tier's current limits and terms first, including the terms for apps offered
   to people in the UK and Europe.
3. **A-3 · The four places that paste today** call `TCAI.ask` when an assistant is available, and show the
   copy-and-paste box when not: the catalogue of a new trip, more places, long reads, Good to know. Same prompts,
   same cleaning of the answer (`parseAi`, `cleanPlaces`, `sanePractical`). A limit that has run out falls back to
   copy and paste with one sentence, not an error.
4. **A-4 · A model on the device**, where the browser offers one, tried before the key. Find out first what
   works on an iPhone; if nothing does, say so and stop.

Never: the owner's key in `config.js`; a shared key that any registered person can spend; bookings, notes, the
emergency card, names or email addresses in a prompt.

### E-2 · Booking details from a screenshot or a photo  (L) · NOT FOR NOW

When the owner says go: a button in a new booking, "fill in from a picture". The picture goes to the assistant
(`TCAI.ask` with an image), which returns the fields of a booking; the person sees them in the ordinary form and
saves or corrects. Nothing is saved without that look. A ticket is private: the button says where the picture
goes, asks every time, and uses a model on the device if there is one. Needs A-1 and A-2. Worth trying first
without AI at all: reading the text of the picture on the device and matching dates, times and codes may be
enough for boarding passes.

### E-3 · The best order for a complicated journey  (L)

Several cities, fixed dates at some, flights that exist only on some days. This is arithmetic before it is AI:
order the cities to shorten the travel, respect the fixed dates and each place's months, and show two or three
orders to choose from. `shortestOrder()` in `lib.js` is the seed for the ordering; the admin's destinations carry
the months a route flies. An assistant could write the summary afterwards. Propose it in steps: cities in order;
fixed dates; flights by day.

### E-4 · Other things worth building  (each to be proposed)

Ideas only. Those marked AI need E-1 first.

| Idea | AI |
|---|---|
| "Where and when?" for a bucket-list entry that is not a place ("see the northern lights"): suggest countries and months | AI |
| Name each day from its stops; a two-line summary of the trip for sharing | AI |
| Fill in a place from its name: a tip, a description, opening hours marked "to be checked" | AI |
| A rain plan for each day from the indoor places already in the catalogue | no |
| A card of ten phrases in the local language, kept offline | AI |
| A guide's texts from English to Italian and back (the texts, not the app's own words) | AI |
| Steps for the checklist that depend on the country (entry permits, deadlines), each marked "to be checked" | AI |
| After the trip: a short written recap from the plan and the ticks | AI |
| Questions about the trip answered from the trip's own contents, on the device | AI, on device |
| A group decision: several people's lists side by side, and the places most of them want (part built in 4.0: the swipe inside a trip shows what everyone on the trip wants; the bucket-list swipe was removed on 18 Dec 2026, and "Add to my list" under "Shared with you" marks an entry as wanted by both) | no |
| A trip from a bucket-list entry in one step (city, months and a first catalogue filled in) | partly |

### E-5 · An assistant that acts by itself  (L) · NOT FOR NOW

Re-planning on bad weather, recommendations, bookings. Before any of it: a weather source (a forecast was
rejected as item 31), a rule that the assistant proposes and the person confirms, never the other way round, and
no bookings or payments made by software. Write the guardrails first and have the owner approve those.

## Proposed, not built

These came up while 4.0 was being built on 17 December 2026. None is in the brief, so none was built. Each needs
the owner's yes or no.

| What | Note |
|---|---|
| Show storage used in the Guides bookings screen | Today it shows in Account, "Your data" |
| A size check on the storage "replace" rule | Adding a file is checked; replacing one is not. DB |
| Remove a person's swipe answers when they leave a trip | Today they stay until the place, the trip or the account goes. DB |
| Refuse duplicate countries in stamps | In `summary_save`. DB |
| Add the destination code to what friends see of a bucket list | `friend_bucket` leaves `code` out today. DB |
| A link from the profile to "Add a flight" | |
| A celebration when an objective is reached | |
| Pinch-zoom on the tap map | |
| A "Your year" entry on the profile from 1 December | The year picture is reached through Share today |
| Country names under the stamps on the pictures | They show three-letter codes |
| A confirmation before "Make a new link" | The old friend link stops working at once |
| Show a friend's next place | Dropped with "Next up" on 18 Dec 2026: the summary's `next` field is now always empty |
| Friends in the flight log's sub-tabs | Built in 4.0.1: the four tabs of My profile are the same on each of its pages |
| Drop the flight log's orange accent | Built in 4.0.1: one accent on every page |
| Remove the limit of 200 friends for each person | It **was built**, for safety, and is not in the brief: the owner may remove it. DB |
| Rewrite the repository's history to remove the old staff-travel figures | Out of scope in the brief. The figures remain in the history |
| Remove the old "Share card" button on Stats and Countries | Came up in 4.0.1. The profile's Share makes the pictures now; this older card is still in the flight log |
| Reduce the height of the Countries map on a phone | Came up in 4.0.1 |
| Make the day colours navy in the guides, if wanted | Came up in 4.0.1. Each day of a trip still has its own colour, the one bold thing of the look |

Found while finishing 4.0, small, also not done:

| What | Note |
|---|---|
| The upload error "Attachments need the 2.0 database additions" is out of date | `guide/engine.js`, where a file is attached |
| Dead `.suite` rules | `guide/styles.css`: the old bar they styled is gone. The rules for the trip's old bottom bar (`.bbar`) were removed in 4.0.1 |
| The home-screen description still says "trip planning from London" | Done in 4.0.1: `manifest.webmanifest` now carries the site's one-line description |
| Leave the notes out of a bucket list sent by link | `shared_list()` returns the whole list, notes included, since 3.0. Friends never get the notes. The privacy note says both. DB |

## Decided: built

Numbers are the owner's approval lists. All are in the code; none is live yet.

- **4.0.1** (18 December 2026, the owner's ten changes after seeing 4.0 live; no database change): the names My
  profile, Bucket list, Travel guides · the Bucket list in three parts (Where to go, When to go, My bucket list)
  with "Shared with you" and "Add to my list" · one look on every page, with the profile as the reference, and
  every menu but the main bar at the top · a cover for each guide · Italian words on old trips shown in English ·
  a Milestones card on the profile · the flight log reduced to Log and Stats, with Countries as a tab of My
  profile · a fix for a signed-in person shown the visitor's view. What went: see
  [Removed at the owner's request](#removed-at-the-owners-request). What was tested: CHANGES-4.0.md, "4.0.1".

- **4.0** (17 December 2026, from the owner's brief of that day): the profile as the home page of a signed-in
  person (reverses 57) · objectives with live progress · passport stamps and badges · "When to go" as the centre
  of Next · the bucket-list swipe (removed on 18 Dec 2026) · the swipe on a trip's places (built on 17 Dec 2026; see the hand-back report
  for its test status) · friends by invite link and a friends board (reverses 68) · pictures to share, drawn on
  the device · the Been, Next, Plan bar · a front page for visitors with a map to tap, merged at sign-up · a home
  city for each person (answers question 6) · Places for the admin's circle only · staff-travel figures out of
  the public file · a storage limit for each account (S-3, reverses 76) · fonts served by the site · "Your data",
  the download and the deletion covering the new data · the privacy note for a public site · the operator's steps
  (S-4) · an install hint for iPhone · a public README. What was tested and what was not: CHANGES-4.0.md.

- **2.0:** 1 any trip length · 2 trips to 45 days · 3 day colours · 4 edit days · 5 edit the trip · 6 edit more per
  place · 7 manage destinations · 8 manage country data · 11 search and sort · 13 data freshness · 14 drag to
  reorder · 18 editable checklist · 21 security fix · 22 one version number · 23 docs and tests · 24 today view ·
  25 tick off stops · 27 timed day · 28 near me · 30 use offline (no bulk map download: OpenStreetMap forbids it) ·
  32 sunset per day · 35 booking shortcuts · 36 tickets and documents · 38 emergency card · 40 currency converter ·
  42 phone layout and dark theme · 43 real dates in Plan · 44 seasonal routes · 46 airport filter · 49 year planner ·
  51 optimise a day · 54 countdown checklist · 58 trip wrap-up
- **3.1** (December 2026, on the owner's word "implement all, leave out the AI"): P0-1 Places · P0-2 steps a to c, My list ·
  P0-3 countries map · S-1 strict policy · T-1 scripts and data out of the page · T-2 dead code · T-4 tests on push ·
  U-1 first minutes · U-2 empty trip · U-3 bottom bar · U-4 in part.
  Everything else under Then is approved and not built yet; the AI items (E-1 to E-5) are set aside by the owner.
- **3.0:** 59 open sign-up · 61 profile · 62 delete my account · 64 own wishlist · 65 own trips · 66 own flight log ·
  67 own year planner · 69 share the wishlist · 70 bucket list · 71 share a trip · 74 bot check · 75 email
  confirmation and reset · 77 privacy note. Sharing is by link, at the owner's choice.

## Removed at the owner's request

Built, then taken out on 18 December 2026 (4.0.1) because the owner asked. Do not bring any of them back without
asking. Nothing a person saved was deleted by removing them.

| What | Built in | Note |
|---|---|---|
| Swipe to decide on the bucket list | 4.0 | Replaced by "Shared with you" with "Add to my list" on each entry. Earlier answers stay in `user_data.swipes`, unread by the Bucket list. The swipe inside a trip stays |
| "By month", the month map of the world | before 4.0 | No longer shown. `map.js` still builds it unseen, because the route planner reads its country figures |
| "Next up" on the profile, with its "Plan this trip" button and the dashed arc on the globe | 4.0 | "Plan this trip" is still on each entry of the bucket list |
| The flight log's Map | before 4.0 | The profile's globe draws the flights as arcs |
| The flight log's Milestones view and its strip of figures | before 4.0 | A Milestones card on the profile carries a few of them |
| The flight log's "To complete" view | before 4.0 | A flight with a missing date still says so on its row in the Log |
| The trip's own bar at the bottom of a phone | before 4.0 | One row of tabs at the top instead |

## Decided: rejected

Do not build, and do not propose again without a new reason (HANDOVER.md, section 3).

- 9 bulk refresh of routes and country data · 10 number of travellers in prices · 12 adjustable ranking weights ·
  15 undo · 16 safer sync · 17 duplicate a trip · 19 restorable flight backups · 20 flight number, times and seat ·
  26 "running late" · 29 follow me on the map · 31 weather forecast · 33 "open now" · 34 transit links ·
  37 calendar export · 39 expenses · 41 trip journal · 45 standby backup airports · 47 compare destinations ·
  48 budget view · 50 place search (by name or by a pasted Google Maps link) · 52 plan versions ·
  53 traveller profile reused in prompts · 55 packing list · 56 Italian interface · 57 home dashboard
  (**reversed by the owner on 17 Dec 2026**: the profile is the home page of a signed-in person)
- 60 change password inside the app (people use the reset email) · 63 a page listing the accounts · 68 a friends
  list (**reversed by the owner on 17 Dec 2026**: friends by invite link and a friends board, with no search and
  no directory) · 72 copy a friend's trip · 73 keeping the personal links · 76 limits per account (**reversed by
  the owner on 17 Dec 2026**: 200 MB of files in all, 8 MB a file)

Everything else on this list stands. Still out, whatever the reversals: searching for people, suggested friends,
a public profile, a board across all users, streaks, notifications, adverts, analytics, payments, and any AI.

One of these touches an item above; say so when proposing it: P0-2's import reads pasted Google Maps links
(part of 50).

## Questions for the owner

1. **"Linked to the Google Maps wishlist."** Does this mean the places you have saved in Google Maps (for example
   the "Want to go" list), or the wishlist inside this app? P0-2 step (d) depends on the answer.
2. **Other people's interest in cities.** Should you, as the organiser, see everyone's choices automatically, or
   only from the people who send you their link? Automatic is more useful to you and needs their clear agreement.
3. **Places for everyone else.** The same cities as your Plan (British Airways from London), or any place in the
   world? The first is quick; the second is really the bucket list, and P0-1 and P0-2 would merge.
4. **"Been there".** Should other people be able to mark a city as visited, as you can?
5. **The year planner** counts leave days. Keep it for you only, or offer it to everyone?
6. **Where people fly from.** Answered on 17 December 2026: each person sets a home city, and flight times are
   estimated from it. The London route planner stays the admin's tool. Built in 4.0.
