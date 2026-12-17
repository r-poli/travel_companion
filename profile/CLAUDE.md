# Profile (part of Travel Companion)

Read `../HANDOVER.md` and `../BACKLOG.md` before changing anything here. Propose a feature and wait for the
owner's approval before building it.

- The home of My profile (id `been` in the code): globe, totals, objectives, stamps, a Milestones card (`#milestones`,
  from the flights) and the home city. There is no "Next up" card since 4.0.1, and this page no longer reads `tc-best`
  or writes `tc-newtrip`. Every figure is worked out by `../lib.js` from the person's own rows; who may read what is decided by the database, not by this page.
- `profile.js` keeps a copy on the device (`tc-profile`, `tc-stamps-seen`): both must stay in `wipe()` of `../account.js`.
- No inline scripts on this page. Everything shown is escaped with `esc()`. The bar is `../nav.js`, the tap map `../tapmap.js`.
- The tabs under the header (Profile, Flight log, Countries, Friends) are drawn by `TCNav.profileTabs`, the same call
  as on the flight log page.
