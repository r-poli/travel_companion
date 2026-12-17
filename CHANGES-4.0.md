# Travel Companion 4.0: what changed

> **4.0.1 (18 December 2026) changed some of what is described below**: the sections are now called My profile,
> Bucket list and Travel guides, and a few screens were removed. Read [4.0.1](#401-18-december-2026) at the end
> first; the text in between describes 4.0.0 as it was built.

"Track where you've been, decide where to go next, and plan it." The four sections become three: **Been**, **Next**
and **Plan**. A signed-in person lands on their profile. People can become friends by link. The site is made ready
for strangers to sign up: private prices, a storage limit, fonts served by the site itself, a new privacy note.
Photo Atlas is untouched.

Built on 17 December 2026 from the owner's brief of that day. Like 2.0, 3.0 and 3.1, this has **never been
deployed**. It needs one database script, `db/4.0-profile.sql`, run after the 3.0 and 3.1 scripts. The order for
going live is in [WEBAPP.md](WEBAPP.md#updating-to-version-40).

Read "Tested, and not" at the end before relying on any of it.

## Contents

- [What a person sees](#what-a-person-sees)
- [Also new](#also-new)
- [For the person running the site](#for-the-person-running-the-site)
- [The database](#the-database)
- [What removes data from now on](#what-removes-data-from-now-on)
- [Files](#files)
- [Known limits](#known-limits)
- [Tested, and not](#tested-and-not)
- [4.0.1, 18 December 2026](#401-18-december-2026)

## What a person sees

The ten selling points of the brief, in its order.

1. **Your travel profile** (Been, `profile/`). A navy band with your initials, name and home city code; a globe
   with the countries you visited filled, your flights as arcs and your next place as a dashed arc; three totals
   (countries, flights, kilometres); objectives; your latest four stamps; "Next up". Every figure is worked out
   from what you already saved. An empty profile shows a map to tap, not empty boxes. The profile is kept on the
   device so that it opens without a connection.
2. **"When to go" for your bucket list** (Next). Next opens on the bucket list in its "When to go" view. The
   places at their best in the coming three months come first, under a heading that names those months. An entry
   with no season data says so and sorts last. How best months are worked out is unchanged.
3. **Objectives with live progress.** Up to five: countries by a date, continents, bucket-list entries in a year,
   flights or distance. Progress is calculated, never typed. The countries target of 3.1 becomes the first objective
   for anyone who had one.
4. **Passport stamps and badges.** One stamp for each country visited: its three-letter code and the year of the
   first logged flight there, or no year when that is not known. Badges for 10, 25 and 50 countries, each
   continent, every continent, the longest flight and 100 flights. Worked out on the device; no new table.
5. **A trip guide that works offline.** Guides behave as before. They gain the swipe on a trip's places, the new
   bar and the site's own fonts.
6. **Swipe to decide.** One card at a time: Want or Not for me, by button, by key or by dragging.
   - *In Next*, on the bucket-list entries of friends who share their list and of people who sent you a bucket
     list link. Want adds a copy to your own list, marked as wanted by both. The app suggests no places of its own:
     with no friends and no shared lists, it asks you to send a friend link.
   - *In a guide*, on the places of the trip, for everyone on the trip including people who can only view it.
     Built on 17 Dec 2026; see the hand-back report for their test status.
7. **Friends and a leaderboard.** You send a friend link; whoever opens it signed in and accepts is your friend,
   both ways. There is no search and no directory. A friend sees your name, colour and summary, never your trips,
   bookings or email address. "Share my bucket list with friends" is off until you switch it on. The friends
   board ranks you and your friends by countries, continents, flights or kilometres, for all time or this year.
   Either of you can end the friendship. A person has 200 friends at most (not in the brief; see Known limits).
8. **Plan trips together.** Sharing a trip by link is unchanged. Friendship opens nobody's trips.
9. **Share your map and your year.** Share on the profile makes a picture of 1080 by 1920: "My map" or "My year".
   A year is on offer when it has a dated flight and is over, or is this year from 1 December. The picture is
   drawn on the device and handed to the phone's share sheet or saved. Nothing is uploaded. Your name is on it
   only if you tick "Show my name".
10. **Private by design, and free.** Account has a new panel, "Your data": what is stored, where, who can see it,
    and how much of the 200 MB of attached files you use. "Download my data" now includes objectives, the home
    city and settings, swipe answers, the names of your friends and your summary. "Delete my account" removes
    those too. No price, plan or upgrade prompt appears anywhere.

## Also new

- **One bar on every page**: Been, Next, Plan. At the foot of a phone; in the navy band on a wide screen. Old
  addresses (`index.html#map`, `index.html#routes`, `guide/`, `flights/`) still open the right thing.
- **A front page for visitors.** A person who is not signed in can tap the countries they have been to and see
  their count. The ticks stay on the device. They are added to the account once, at sign-up or sign-in, then cleared.
- **Home city.** Chosen from the airports list. Flight time on a bucket-list entry is estimated from it and
  labelled "about". With no home city, no flight time is shown.
- **The route planner** is the admin's only, inside Next. **Places** is for the people the admin sent the
  wishlist link to. Nobody else sees either.
- **An install hint for iPhone.** Safari on an iPhone has no install prompt. A signed-in person there sees one
  line once, "Add to Home Screen: tap Share, then Add to Home Screen", until they press "Got it".
- **The privacy note** is rewritten for a public site.

## For the person running the site

- Run `db/4.0-profile.sql` once, then your private prices script if you want the built-in prices back. Steps,
  checks, what to do if something is red and how to undo are in [WEBAPP.md](WEBAPP.md#updating-to-version-40).
- **Staff-travel figures left the public file.** `data/destinations.js` has no price and no tax. The figures you
  typed in "Manage destinations" move to a private row that only the admin account reads. They remain in the
  history of the repository; rewriting the history is the owner's decision.
- Once the script has run, the 3.x site shows a default price for a destination you had edited. Run the script
  when you switch the site.
- **Limits:** 200 MB of attached files for each account, 8 MB a file, 200,000 bytes for each list.
- **Fonts** are in `vendor/fonts/`. Google Fonts is gone from every page and every content security policy.
- **WEBAPP.md** has the steps to see and remove an account in Supabase, including leftover files.
- Set `contact` in `config.js`: the privacy note shows a note to the operator while it is empty.
- No new outside service.

## The database

All in `db/4.0-profile.sql`. It runs as one unit, can be run twice, and deletes no rows.

| Part | What it adds |
|---|---|
| 1 | `site_data` row `prices` (admin only, can never be public). **Moves** the fields `a` and `t` out of the public row `routes` into it. |
| 2 | `my_storage()`, `file_fits()`, `storage_used()`; the rule for adding a file now checks 200 MB and 8 MB. |
| 3 | A trigger on `user_data`: 200,000 bytes for each list that is added or changed. |
| 4 | Columns `objectives`, `settings`, `swipes` on `user_data`. Empty for everyone to begin with. |
| 5 | Tables `friend_links`, `friendships`; functions `friend_link`, `friend_link_reset`, `friend_peek`, `friend_accept`, `friend_end`, `friends`, `friend_profile`, `friend_bucket`. |
| 6 | Table `summaries`; `summary_save` (counts what it can itself, range-checks the rest), `my_summary`. |
| 7 | `my_places()`: yes for the admin and for accounts that opened the admin's wishlist link. |
| 8 | Table `trip_swipes` with its rules; `trip_has_place`, `trip_people`; a trigger that tidies answers when a place leaves a trip. |
| 9 | `delete_my_account()` also clears the four new tables. |

Nobody reads `friend_links` or `friendships` directly. A person reads their own row of `summaries`; a friend's
comes through a function that checks the friendship. Nothing new is readable by a visitor who is not signed in.
No rule on an existing table was loosened.

## What removes data from now on

Running the script deletes nothing. Three of its rules remove rows later, each only as the direct result of
something a person does:

1. **A place is taken out of a trip.** The swipe answers about that place are removed, for every traveller. A
   trip saved with no list of places at all removes no answer.
2. **A trip is deleted by its owner.** Its swipe answers go with it, as its plan and bookings do.
3. **A person ends a friendship.** The row for that pair is removed.

And **a person deletes their account**: their friend link, friendships, summary and swipe answers are removed
with everything else of theirs.

## Files

New: `profile/index.html`, `profile/profile.js`, `profile/CLAUDE.md`, `nav.js`, `tc.css`, `globe.js`, `tapmap.js`,
`friends.js`, `share.js`, `share.css`, `swipe.js`, `visitor.js`, `vendor/fonts/`, `db/4.0-profile.sql`,
`tests/web/share.test.js`, `tests/web/friends.test.js`, `tests/web/public.test.js`, `CHANGES-4.0.md`.

Changed: `index.html`, `plan.js`, `mylist.js`, `lib.js` (totals, objectives, stamps, badges, the projection, arcs,
ranking, the seasonal deck, sizes), `account.js` ("Your data", the download, the wipe), `guide/` (the bar, the
fonts, the swipe on a trip's places), `flights/` (the bar, the fonts), `data/destinations.js` (no prices), `sw.js`,
`theme.js`, `privacy.html`, `version.js` (4.0.0), `tests/web/lib.test.js`, `tests/web/fake-supabase.js`,
`tests/db/accounts.test.mjs`, `vendor/THIRD_PARTY.md`, and the documents.

## Known limits

- **The real rules have never run.** `db/4.0-profile.sql` has not been run on any database engine. Until the
  tests on GitHub are green, treat every access rule of 4.0 as unproven.
- **The file limit can be passed by one file** if Supabase Storage asks the database before it knows a file's
  size. Two uploads started at the same moment are each checked before either is counted. Files of a trip that
  was deleted while its files stayed in Storage count for nobody.
- **A bucket list sent by link shows its notes.** That is the 3.0 rule and it is unchanged. Friends never get the
  notes. The privacy note and "Your data" say both.
- **A summary is as fresh as the person's last visit** to their profile: it is saved from there.
- **Leaving a trip does not remove your swipe answers** on it; they go when the place, the trip or the account goes.
- **200 friends at most** for each person. This was added for safety and is not in the brief; the owner may remove it.
- **Street maps in Guides still come from OpenStreetMap's own servers.** A tile provider must be chosen before
  traffic grows.
- **The download does not include attached files.** Open each booking to save them.
- **The iPhone hint is for Safari on an iPhone** only. iPhone Safari itself was not checked.
- **The repository's history still holds the old staff-travel figures.**
- The pictures show stamps as three-letter codes without country names. The tap map has no pinch-zoom.

## Tested, and not

On the build laptop Node, git and Postgres could not run.

**Run there, in a browser runner (logic tests):** `lib.test.js` 28 of 28, `world.test.js` 5 of 5, `share.test.js`
19 of 19, `friends.test.js` 15 of 15.

**Run there, each screen driven by scripts in a hidden Edge window against the stand-in database**
(`tests/web/fake-supabase.js`): profile 108 checks, friends 98, share 43, database stand-in 69, plus the Next and
navigation checks and the price checks. All passed. Pictures were looked at for phone width (390 px), light and
dark, and for 1200 px on the main screens.

**Built on 17 Dec 2026; see the hand-back report for their test status:** the itinerary swipe inside a trip, and
the rewrite of the smoke test.

**Not run at the time of writing:**

- `tests/db/accounts.test.mjs`. The real rules in `db/4.0-profile.sql` have never run on any database engine.
- `tests/web/smoke.js`.
- `public.test.js` under Node.

**Not checked:** a real phone; the real share sheet; iPhone Safari; offline use through the service worker; the
real Supabase project.

A check that passes on the stand-in database proves the page, not the database rules. The three suites run on
GitHub on every upload (`.github/workflows/tests.yml`): wait for them to be green before merging.

## 4.0.1, 18 December 2026

4.0.0 went live and the owner looked at it. These are the owner's ten changes, in the owner's order, and one
fix. **No database change**: there is no new script to run and no row is touched. `version.js` reads 4.0.1, so
every phone refreshes its saved copy.

1. **My profile: no dashed line on the globe.** The dashed arc to a "next place" is gone, and so is the "Next up"
   card with its "Plan this trip" button. "Plan this trip" is still on every entry of the bucket list.
2. **"By month" is removed** from the Bucket list. The month map of the world is no longer shown anywhere.
3. **The bucket-list swipe is removed; sharing stays.** Under "Shared with you" each list a friend shares, or
   that was sent by link, is shown with its entries, and every entry has "Add to my list". The copy never
   carries the other person's note and is marked with their name. The swipe on the places of a trip, inside a
   guide, is unchanged.
4. **The section is called Bucket list**, and it has three parts in this order: Where to go (the map), When to
   go (the year at a glance) and My bucket list (one list, in the order you choose, with no groups).
5. **One look on every page**, taken from the profile: the navy band, one accent colour, cards and headings of
   one kind, the same foot. The main bar of three is the only thing at the bottom of a phone; every other menu
   is a row of tabs at the top, under the header.
6. **Each guide is a booklet.** The list of trips is a shelf of covers, each with a stamp, the dates, the number
   of days and places and who is on the trip. A person with no trip yet sees one cover, "Your first trip".
7. **No Italian words on screen.** "Come muoversi" and the few others that old trips had saved are shown in
   English. The saved trips are not changed.
8. **Inside a guide** the parts are drawn alike, and the trip's menu is one row of tabs at the top. The trip's
   own bar at the bottom of a phone is gone.
9. **The flight log is Log and Stats only.** Its Map, its strip of figures, its Milestones view and "To
   complete" are removed. A Milestones card is on the profile instead: longest flight, first flight logged,
   most-flown route, furthest from home (with a home city) and flights this year. Countries is now a tab of My
   profile, next to Flight log. The flight log loads no map tiles any more.
10. **The bar reads My profile, Bucket list, Travel guides** (it read Been, Next, Plan). The tabs of My profile
    are Profile, Flight log, Countries, Friends, the same on each of its pages.

**Fixed:** a signed-in person could be shown the visitor's view of the main page when the address had a `#`
in it (for example after signing in from the Bucket list). The page now reloads itself in that case.

**Old addresses still work.** `index.html#month`, `#swipe` and `#when` open the Bucket list. `flights/#map`,
`#milestones` and `#complete` open the Log.

**Nothing saved is deleted.** Answers given on the bucket-list swipe stay in the account (`user_data.swipes`):
the Bucket list no longer reads them, and they are still in "Download my data". The field `next` of the summary
friends read is now always empty.

**Files.** Removed: `swipe.js`. Changed: `index.html`, `plan.js`, `mylist.js`, `nav.js` (`TCNav.profileTabs`),
`tc.css`, `globe.js`, `share.js`, `friends.js`, `profile/`, `flights/`, `guide/` (`engine.js`, `styles.css`,
`index.html`), `sw.js`, `theme.js`, `account.js` (wording), `privacy.html`, `manifest.webmanifest`,
`version.js`, the tests in `tests/web` (`smoke.js`, `harness.js`), and the documents. `lib.js` is unchanged: `seasonSplit`, `nextUp`, `comingMonths` and `swipeDeck`
are still there and tested, and no page calls them now.

### What was tested for 4.0.1

Node, git and Postgres could not run on the build laptop, as for 4.0.0.

Each of the three areas (Bucket list, Travel guides, profile and flight log) was driven by scripts in a hidden
browser against the stand-in database, and its pictures were looked at. Nothing ran on GitHub at the time of
writing.

Then the whole of `tests/web/smoke.js`, as rewritten for 4.0.1, was followed step for step by a script in a
hidden browser (Edge) against the stand-in database. That script is stricter than the first one about what
"visible" means: an element counts only if it has a width and a height, is not hidden, and is the thing a
finger would hit at its centre. Result: 166 checks in 19 runs, all passed, none covered by another element,
no page error, every selector the smoke file uses found on the page.

The logic tests were run in a browser page that stands in for the test runner: `lib.test.js` 28 of 28,
`share.test.js` 19 of 19, `friends.test.js` 15 of 15, `world.test.js` 5 of 5. `lib.js`, `share.js` and
`friends.js` were also loaded with no `window` or `document`, as Node loads them. The five assertions of
`public.test.js` were checked with a Python script. Every script and test file was parsed for syntax.

**Not run:** `smoke.js` itself (it needs Playwright and Node), `tests/db`, and anything on GitHub. The first
run on GitHub after the upload is the first real run of these suites.

**Not checked:** a real phone; iPhone Safari; offline use through the service worker; the real Supabase project.
`tests/db` was not changed, because the database was not. A check that passes on the stand-in database proves
the page, not the database rules.
