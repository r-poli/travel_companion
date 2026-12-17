# Travel Companion

Track where you have been, decide where to go next, and plan it.

A free website for travellers. It works on a phone, can be added to the home screen, and keeps working without a
connection once you have opened it. No adverts, no tracking, nothing to pay for. Nothing about you is visible to
a stranger, and what you save is yours to download or delete.

| Section | Page | What it is for |
|---|---|---|
| **My profile** | `profile/`, `flights/` | Your travel profile: a globe of the countries you visited, your flights, three totals, objectives with live progress, passport stamps and a few milestones. Your flight log, the countries you visited on a map, and friends, by invite link only, with a friends board. |
| **Bucket list** | `index.html#map` | Your bucket list in three parts: where to go (a map), when to go (the year at a glance) and the list itself. Below it, the lists your friends share with you: add any entry to your own. |
| **Travel guides** | `guide/` | One booklet for each trip, with a cover: a plan for every day, maps, bookings, tickets, a checklist and an emergency card. Share a trip by link, build it together, and swipe on its places to settle what the group does. |

You can try it before creating an account: tap the countries you have been to on the front page and see your
count. Nothing is saved until you sign up.

You can save your map, or one of your years, as a picture and send it anywhere. The picture is drawn on your
device. Nothing is uploaded.

## Contents

- [Running a copy](#running-a-copy)
- [Updating a copy](#updating-a-copy)
- [Privacy and security](#privacy-and-security)
- [Looking at it on a computer](#looking-at-it-on-a-computer)
- [Tests](#tests)
- [What is in the folder](#what-is-in-the-folder)
- [More to read](#more-to-read)
- [Licence](#licence)

## Running a copy

The site is a set of plain web pages with no build step. What people save is kept in a
[Supabase](https://supabase.com) database, where each person sees only their own things until they share them.

What is needed:

- A free Supabase project (the database, the sign-in and the attached files).
- Somewhere to serve the folder over https. GitHub Pages is enough.
- For public sign-up: an email service connected to Supabase, and a free bot check (Cloudflare Turnstile or
  hCaptcha).

Nothing is installed and nothing is compiled.

1. **`config.js`** holds the address of the Supabase project, its **publishable** key, the public key of the bot
   check and a contact address for the privacy note. This file is public: never put a secret key or a database
   password in it.
2. **Database.** In Supabase open **SQL Editor** and run the scripts in `db/` in this order, each one pasted whole:
   `3.0-accounts.sql`, `3.1-lists.sql`, `4.0-profile.sql`. They can be run again safely and they delete no rows.
3. **Publish** the folder. The first account created is the admin: it looks after the built-in city list and the
   country figures, and it cannot read other people's data through the app.
4. **Sign-up, email and the bot check** are switched on in Supabase. The order matters: follow the numbered steps
   in [WEBAPP.md](WEBAPP.md#updating-to-version-30).
5. **Read the privacy note** (`privacy.html`) and change what does not fit. Whoever runs a copy answers for it.

## Updating a copy

1. Upload the new files to a branch and wait for the **tests** check on GitHub to go green.
2. Merge the branch into `main`.
3. If the release notes name a new file in `db/`, run it once in Supabase. For 4.0 the order is in
   [WEBAPP.md](WEBAPP.md#updating-to-version-40).

`version.js` holds the version number, shown at the foot of every page. Phones pick up a new version the next
time the site is opened with a connection. What changed in each version is in `CHANGES-4.0.md` (4.0 and 4.0.1), `CHANGES-3.1.md`,
`CHANGES-3.0.md` and `CHANGES-2.0.md`.

## Privacy and security

- **The database decides who may see what, not the page.** The rules are in the scripts in `db/` and each rule has
  a test in `tests/db`.
- Each person sees only their own trips, lists and flights. A link shares one list or one trip, and its owner can
  see who opened it, remove a person or stop sharing.
- Friends are made by invite link only. A friend sees a summary (totals, countries, stamps, objectives), never a
  trip, a booking or an email address. There is no search for people and no public profile.
- Nobody who is not signed in can read anything about a person.
- Each account can attach up to 200 MB of files, 8 MB a file.
- Everything shown on a page that came from the database, a file, the address bar or another person is escaped.
  The pages have a strict content security policy and no inline scripts.
- No adverts, no analytics, no payments. No AI service is called by the site.
- Fonts and libraries are files of the site. The only outside services are the database, the map tiles, the bot
  check at sign-in and one exchange-rate lookup: they are listed in [WEBAPP.md](WEBAPP.md#what-leaves-your-device)
  and in the privacy note.
- Nothing personal belongs in this repository: no names, no email addresses, no real bookings.

## Looking at it on a computer

With Python 3 and nothing else:

```
python tests/web/devserver.py
```

Then open `http://127.0.0.1:8765/`. This runs the site against a stand-in database kept in the browser, so
nothing real is read or changed.

## Tests

GitHub runs all three on every upload (`.github/workflows/tests.yml`). To run them on a computer, Node 20 or
later is needed:

```
node --test tests/web/*.test.js      # the logic: nothing to install
node --test tests/db/*.test.mjs      # the database rules on a real Postgres engine: npm i -D @electric-sql/pglite
node tests/web/smoke.js              # two people in a browser: npm i -D playwright && npx playwright install chromium
```

What was tested for the current version, and what was not, is at the end of [CHANGES-4.0.md](CHANGES-4.0.md).

## What is in the folder

```
index.html, visitor.js                   the front page for a visitor, and Bucket list
plan.js, mylist.js, map.js               Bucket list: the list, its map, "When to go", lists shared with you; the admin's planner and its country figures
profile/                                 My profile: the profile (index.html, profile.js)
flights/                                 My profile: the flight log (index.html, flights.js, airports.js, countries.js)
friends.js, share.js, share.css          friends and the friends board; the pictures to share
guide/                                   Travel guides: one booklet per trip (index.html, engine.js, styles.css)
nav.js, tc.css                           the My profile / Bucket list / Travel guides bar and the shared look
globe.js, tapmap.js                      the globe and the map of countries to tap
account.js                               the account window shared by every page
lib.js, world.js, data/                  shared functions, the country shapes, the built-in city list
config.js, version.js, theme.js, sw.js   settings, version, light / dark, offline use
privacy.html                             the privacy note
db/                                      the database scripts, one numbered file per release
tests/web, tests/db                      the tests
vendor/                                  Leaflet, supabase-js, SortableJS, the fonts (see vendor/THIRD_PARTY.md)
```

The same repository also holds **Photo Atlas**, a separate Windows app for a personal photo archive
(`photoatlas/`, `Setup.bat`, `tests/test_*.py`). It shares no code with the website. Its guide is
[PHOTOATLAS.md](PHOTOATLAS.md).

## More to read

- [WEBAPP.md](WEBAPP.md): the guide for the person running a copy of the site.
- [HANDOVER.md](HANDOVER.md): how it is built, the rules the code keeps, security. Start here before changing code.
- [BACKLOG.md](BACKLOG.md): what is next, and what was decided against.

## Licence

MIT. See [LICENSE](LICENSE).
