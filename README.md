# Travel Companion

A small website for people who travel from London: keep a bucket list, see when each place is at its best, plan
the trip, keep a guide for every journey and log every flight. It works on a phone and can be added to the home
screen.

It is a set of plain web pages with no build step. What people save is kept in a [Supabase](https://supabase.com)
database, where each person sees only their own things until they share a link.

| Section | Page | What it is for |
|---|---|---|
| **Bucket list** | `index.html#map` | Your list of places and trips, on a map and in a "When to go" grid, with safety, cost and flight time from London. A second tab, "Explore by month", shows which countries are at their best in each month. |
| **Flights** / **Places** | `index.html#routes` | The non-stop destinations from the London airports, ranked for your month and nights. The admin sees prices and manages the figures; everyone else chooses Top 10, Interested or Not interested. |
| **Guides** | `guide/` | One guide per trip: a plan for each day, maps, bookings, tickets, a checklist and an emergency card. A trip can be shared by link and built together. |
| **Log** | `flights/` | A private flight log, with a map, the countries you have visited against your target, statistics and milestones. |

## Contents

- [What you need](#what-you-need)
- [Setting it up](#setting-it-up)
- [Updating the site](#updating-the-site)
- [Privacy and security](#privacy-and-security)
- [Looking at it on your own computer](#looking-at-it-on-your-own-computer)
- [Tests](#tests)
- [What is in the folder](#what-is-in-the-folder)
- [More to read](#more-to-read)
- [Licence](#licence)

## What you need

- A free Supabase project (the database and the sign-in).
- Somewhere to serve the folder over https. GitHub Pages is enough.
- For public sign-up: an email service connected to Supabase, and a free bot check (Cloudflare Turnstile or
  hCaptcha).

Nothing is installed and nothing is compiled.

## Setting it up

1. **`config.js`** holds the address of your Supabase project, its **publishable** key, the public key of the bot
   check and a contact address for the privacy note. This file is public: never put a secret key or a database
   password in it.
2. **Database.** In Supabase open **SQL Editor** and run the scripts in `db/` in this order, each one pasted whole:
   `3.0-accounts.sql`, then `3.1-lists.sql`. They can be run again safely and they delete nothing.
3. **Publish** the folder. The first account created is the admin.
4. **Sign-up, email and the bot check** are switched on in Supabase. The order matters, so follow the numbered
   steps in [WEBAPP.md](WEBAPP.md#updating-to-version-30).

## Updating the site

1. Upload the new files to a branch and wait for the **tests** check on GitHub to go green.
2. Merge the branch into `main`.
3. If the release notes name a new file in `db/`, run it once in Supabase.

`version.js` holds the version number. Phones pick up a new version the next time the site is opened with a
connection. What changed in each version is in `CHANGES-3.1.md`, `CHANGES-3.0.md` and `CHANGES-2.0.md`.

## Privacy and security

- **The database decides who may see what, not the page.** The rules are in the scripts in `db/` and each rule has
  a test in `tests/db`.
- Each person sees only their own bucket list, picks, trips and flights. A link shares one list or one trip, and
  the owner can see who opened it, remove a person or stop sharing.
- Everything shown on a page that came from the database, a file or the address bar is escaped. The pages have a
  strict content security policy and no inline scripts.
- No paid service and no AI service is called by the site.
- What leaves the device, and to whom, is listed in [WEBAPP.md](WEBAPP.md#what-leaves-your-device) and in the
  privacy note (`privacy.html`). Whoever runs a copy of this site answers for that note: read it and change what
  does not fit.
- Nothing personal belongs in this repository: no names, no email addresses, no real bookings.

## Looking at it on your own computer

With Python 3 and nothing else:

```
python tests/web/devserver.py
```

Then open `http://127.0.0.1:8765/`. This runs the site against a stand-in database kept in the browser, so
nothing real is read or changed.

## Tests

GitHub runs all three on every upload (`.github/workflows/tests.yml`). To run them yourself you need Node 20 or
later:

```
node --test tests/web/*.test.js      # the logic: nothing to install
node --test tests/db/*.test.mjs      # the database rules on a real Postgres engine: npm i -D @electric-sql/pglite
node tests/web/smoke.js              # two people in a browser: npm i -D playwright && npx playwright install chromium
```

## What is in the folder

```
index.html, plan.js, mylist.js, map.js   Bucket list, Explore by month, Flights / Places
guide/                                   Guides: index.html, engine.js, styles.css (shared with the Log)
flights/                                 Log: index.html, flights.js, airports.js, countries.js
account.js                               the account window shared by every page
lib.js, world.js, data/                  shared functions, the country shapes
config.js, version.js, theme.js, sw.js   settings, version, light / dark, offline use
privacy.html                             the privacy note
db/                                      the database scripts, one numbered file per release
tests/web, tests/db                      the tests
vendor/                                  Leaflet, supabase-js, SortableJS (see vendor/THIRD_PARTY.md)
```

The same repository also holds **Photo Atlas**, a separate Windows app for a personal photo archive
(`photoatlas/`, `Setup.bat`, `tests/test_*.py`). It shares no code with the website. Its guide is
[PHOTOATLAS.md](PHOTOATLAS.md).

## More to read

- [WEBAPP.md](WEBAPP.md): the full guide for the person running the site, section by section.
- [HANDOVER.md](HANDOVER.md): how it is built, the rules the code keeps, security. Start here before changing code.
- [BACKLOG.md](BACKLOG.md): what is next, and what was decided against.

## Licence

MIT. See [LICENSE](LICENSE).
