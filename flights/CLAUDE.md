# Flights (part of Travel Companion)

Read `../HANDOVER.md` and `../BACKLOG.md` before changing anything here. Propose a feature and wait for the
owner's approval before building it.

- Each person sees and changes only their own flights and visited countries; the database decides that, not this
  page.
- `airports.js` and `countries.js` are data. The profile (`../profile/`), the globe, the tap map and the pictures
  to share read them too: do not change their line format.
- Since 4.0 this page is the flight log inside Been. Its bar is `../nav.js`; its sub-tabs lead to the profile.
- No inline scripts on this page. Everything shown is escaped with `esc()`.
