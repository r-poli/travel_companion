# Profile (part of Travel Companion)

Read `../HANDOVER.md` and `../BACKLOG.md` before changing anything here. Propose a feature and wait for the
owner's approval before building it.

- The home of Been: globe, totals, objectives, stamps, "Next up", the home city. Every figure is worked out by `../lib.js`
  from the person's own rows; who may read what is decided by the database, not by this page.
- `profile.js` keeps a copy on the device (`tc-profile`, `tc-stamps-seen`): both must stay in `wipe()` of `../account.js`.
- No inline scripts on this page. Everything shown is escaped with `esc()`. The bar is `../nav.js`, the tap map `../tapmap.js`.
