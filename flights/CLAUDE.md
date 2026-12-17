# Flights (part of Travel Companion)

Read `../HANDOVER.md` and `../BACKLOG.md` before changing anything here. Propose a feature and wait for the
owner's approval before building it.

- Each person sees and changes only their own flights and visited countries; the database decides that, not this
  page.
- `airports.js` and `countries.js` are data. The profile (`../profile/`), the globe, the tap map and the pictures
  to share read them too: do not change their line format.
- This page is two tabs of My profile (id `been` in the code): the flight log (`flights/`, with Log and Stats and
  nothing else) and Countries (`flights/#countries`). Any other `#` opens the Log. The Map, Milestones and
  "To complete" views were removed in 4.0.1; a Milestones card is on the profile.
- Its bar is `../nav.js`; the tabs Profile, Flight log, Countries, Friends are drawn by `TCNav.profileTabs`.
- The Countries map draws the site's own country shapes. This page loads no map tiles.
- No inline scripts on this page. Everything shown is escaped with `esc()`.
