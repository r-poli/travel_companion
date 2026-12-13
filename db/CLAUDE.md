# Database scripts (part of Travel Companion)

Read `../HANDOVER.md`, sections 5 and 8, before writing anything here.

- Work from a fresh printout of the real database (`show-database-structure.sql`, run by the owner), not from
  memory and not from `tests/db/fixture.sql` alone.
- One numbered file per release. It can be run twice without harm, is wrapped in `begin; … commit;`, and opens
  with what it changes and what it does not, in plain words.
- A script adds and changes rules. It does not delete rows. If a step must delete or hide something, the owner is
  told before it is written, and the header says so.
- Every function: `security definer`, `set search_path to ''`, every name written with its schema, `execute`
  revoked from `public` and `anon` unless a signed-out visitor truly needs it.
- Every new rule has a test in `tests/db/accounts.test.mjs`, including the test that existing rows are untouched.
- Nothing here has run on the real project yet (see HANDOVER.md, section 1). The owner runs the scripts; never
  ask for, or store, a database password or a secret key.
