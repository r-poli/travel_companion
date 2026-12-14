// Tests for db/3.0-accounts.sql and db/3.0-retire-links.sql, on a real Postgres engine that runs inside Node (PGlite).
// The database starts as tests/db/fixture.sql builds it: the app's structure before 3.0. Nothing touches a real project.
//
//   npm i -D @electric-sql/pglite      (once)
//   node --test tests/db/accounts.test.mjs
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const read = f => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
const db = new PGlite();
let A, B, C;   // A is the admin; B and C are people who sign up later

// One statement as a signed-in person (or as a visitor when uid is null), with the rules applied.
async function as(uid, sql, params = []) {
  await db.exec(`begin; set local role ${uid ? 'authenticated' : 'anon'}; select set_config('request.jwt.claim.sub', '${uid || ''}', true);`);
  try { const r = await db.query(sql, params); await db.exec('commit'); return r.rows; }
  catch (e) { await db.exec('rollback'); throw e; }
}
const one = async (uid, sql, params) => (await as(uid, sql, params))[0];
const fails = (p, re) => assert.rejects(p, re);
const count = async (uid, table) => +(await one(uid, `select count(*)::int as n from ${table}`)).n;

test('before 3.0: one admin, and nobody else can do anything', async () => {
  await db.exec(read('./fixture.sql'));
  const u = (await db.query(`insert into auth.users (email, raw_user_meta_data) values ('owner@example.com', '{}'), ('bea@example.com', '{"name":"Bea"}'), ('carl@example.com', '{}') returning id`)).rows.map(r => r.id);
  [A, B, C] = u;
  await db.query(`select public.set_admin('owner@example.com')`);
  await as(A, `insert into public.trips (id, data) values ('rome-aaaa', '{"title":"Rome","dates":"3-7 May","catalog":[]}'), ('lisbon-bbbb', '{"title":"Lisbon"}')`);
  await as(A, `insert into public.trip_plans (trip_id, days) values ('rome-aaaa', '{"d1":{"am":[]}}')`);
  await as(A, `insert into public.trip_private (trip_id, data) values ('rome-aaaa', '{"bookings":[{"id":"b1","ref":"XK7"}]}')`);
  await as(A, `insert into public.flights (from_code, from_lat, from_lon, to_code, to_lat, to_lon) values ('LHR', 51.4, -0.4, 'FCO', 41.8, 12.2)`);
  await as(A, `insert into public.visited_countries (code) values ('IT')`);
  await as(A, `select public.srp_admin_set_state('', '{"f":{"LIS":"w","FCO":"v","HND":"w"}}')`);
  assert.strictEqual(await count(B, 'public.trips'), 0);
  await fails(as(B, `insert into public.trips (id, data) values ('paris-cccc', '{}')`), /row-level security/);
});

// Every row of every table that existed before, as text: the script must leave all of it exactly as it was.
const OLD = ['app_admin', 'trips', 'trip_plans', 'trip_private', 'flights', 'visited_countries', 'srp_admin', 'srp_invites', 'srp_invite_trips'];
const snapshot = async () => Object.fromEntries(await Promise.all(OLD.map(async t => [t, JSON.stringify((await db.query(`select * from public.${t} order by 1`)).rows)])));

test('the script runs, runs a second time without complaint, and deletes or changes nothing that was there', async () => {
  await db.query(`insert into public.srp_invites (token, name, top) values ('abcd1234', 'Anna', '["LIS","FCO"]')`);
  await db.query(`insert into public.srp_invite_trips (token, trip_id) values ('abcd1234', 'rome-aaaa')`);
  const before = await snapshot();
  assert.ok(JSON.parse(before.trips).length === 2 && JSON.parse(before.flights).length === 1 && JSON.parse(before.srp_invites).length === 1);
  await db.exec(read('../../db/3.0-accounts.sql'));
  await db.exec(read('../../db/3.0-accounts.sql'));
  assert.deepStrictEqual(await snapshot(), before);
});

test('the admin keeps everything, and the current website still works for the admin', async () => {
  assert.strictEqual(await count(A, 'public.trips'), 2);
  assert.strictEqual(await count(A, 'public.trip_plans'), 1);
  assert.strictEqual(await count(A, 'public.trip_private'), 1);
  assert.strictEqual(await count(A, 'public.flights'), 1);
  assert.strictEqual(await count(A, 'public.visited_countries'), 1);
  assert.deepStrictEqual((await one(A, `select public.srp_admin_get_state('') as s`)).s, { f: { LIS: 'w', FCO: 'v', HND: 'w' } });   // the wishlist moved
  await as(A, `select public.srp_admin_set_state('', '{"f":{"LIS":"w","HND":"w"}}')`);
  assert.deepStrictEqual((await one(A, `select plan from public.user_data`)).plan, { f: { LIS: 'w', HND: 'w' } });                  // old and new read the same list
  assert.strictEqual((await one(A, `select public.is_admin() as a`)).a, true);
  await as(A, `update public.trips set data = data || '{"city":"Rome, Italy"}', updated_at = now() where id = 'rome-aaaa'`);
  await as(A, `insert into public.trips (id, data) values ('oslo-dddd', '{"title":"Oslo"}')`);
  await as(A, `delete from public.trips where id = 'oslo-dddd'`);
  assert.deepStrictEqual((await one(B, `select public.srp_admin_get_state('') as s`)).s, { srp_error: 'wrong password' });
});

test('a new person has an account of their own and sees nothing of anyone else', async () => {
  const me = (await one(B, `select public.my_account() as a`)).a;
  assert.strictEqual(me.name, 'Bea'); assert.strictEqual(me.admin, false);
  assert.strictEqual((await one(A, `select public.my_account() as a`)).a.admin, true);
  assert.strictEqual(await count(B, 'public.trips'), 0);
  assert.strictEqual(await count(B, 'public.trip_plans'), 0);
  assert.strictEqual(await count(B, 'public.trip_private'), 0);
  assert.strictEqual(await count(B, 'public.flights'), 0);
  assert.strictEqual(await count(B, 'public.user_data'), 1);    // their own row only
  assert.strictEqual(await count(B, 'public.profiles'), 1);
  await as(B, `insert into public.trips (id, data, owner) values ('paris-cccc', '{"title":"Paris"}', '${A}')`);   // even when claiming to be someone else
  assert.strictEqual((await db.query(`select owner from public.trips where id = 'paris-cccc'`)).rows[0].owner, B);
  await as(B, `insert into public.trip_plans (trip_id, days) values ('paris-cccc', '{}')`);
  await as(B, `insert into public.trip_private (trip_id, data) values ('paris-cccc', '{"bookings":[]}')`);
  await as(B, `insert into public.flights (from_code, from_lat, from_lon, to_code, to_lat, to_lon) values ('LGW', 51.1, -0.2, 'CDG', 49, 2.5)`);
  await as(B, `update public.user_data set bucket = '[{"id":"1","text":"See the northern lights"}]'`);
  assert.strictEqual(await count(B, 'public.trips'), 1);
  assert.strictEqual(await count(A, 'public.trips'), 2);        // and the admin does not see theirs
  assert.strictEqual(await count(A, 'public.flights'), 1);
});

test('nobody can change or read what is not theirs', async () => {
  assert.strictEqual((await as(B, `update public.trips set data = '{}' where id = 'rome-aaaa' returning id`)).length, 0);
  assert.strictEqual((await as(B, `delete from public.trips where id = 'rome-aaaa' returning id`)).length, 0);
  await fails(as(B, `insert into public.trip_plans (trip_id, days) values ('lisbon-bbbb', '{}')`), /row-level security/);
  await fails(as(B, `insert into public.trip_private (trip_id, data) values ('lisbon-bbbb', '{}')`), /row-level security/);
  assert.strictEqual((await as(B, `update public.trip_plans set days = '{}' where trip_id = 'rome-aaaa' returning trip_id`)).length, 0);
  await fails(as(B, `update public.trips set owner = '${A}' where id = 'paris-cccc'`), /permission denied/);     // a trip cannot be handed to someone else
  assert.strictEqual((await as(B, `update public.user_data set plan = '{}' where user_id = '${A}' returning user_id`)).length, 0);
  await fails(as(B, `insert into public.user_data (user_id) values ('${C}')`), /row-level security/);
  await fails(as(B, `select public.trip_save_catalog('rome-aaaa', '[]')`), /not allowed/);
  await fails(as(B, `select public.share_save('trip', 'rome-aaaa', true, true)`), /not your trip/);
  await fails(as(B, `insert into public.shares (owner, kind, token) values ('${B}', 'wishlist', 'x')`), /permission denied/);
});

let link;
test('a trip shared by link: view first, then edit, then with bookings', async () => {
  link = (await one(A, `select public.share_save('trip', 'rome-aaaa', false, false) as s`)).s;
  assert.match(link.token, /^[0-9a-f]{32}$/);
  assert.strictEqual((await one(C, `select public.share_open('${'0'.repeat(32)}') as s`)).s, null);           // a wrong link opens nothing
  const opened = (await one(B, `select public.share_open('${link.token}') as s`)).s;
  assert.strictEqual(opened.title, 'Rome'); assert.strictEqual(opened.mine, false);
  assert.strictEqual(await count(B, 'public.trips'), 2);                                                       // their own, and Rome
  assert.strictEqual(await count(B, 'public.trip_plans'), 2);
  assert.strictEqual(await count(B, 'public.trip_private'), 1);                                                // not Rome's bookings
  assert.strictEqual((await as(B, `update public.trip_plans set days = '{"x":1}' where trip_id = 'rome-aaaa' returning trip_id`)).length, 0);
  await fails(as(B, `select public.trip_save_catalog('rome-aaaa', '[]')`), /not allowed/);
  assert.strictEqual(await count(C, 'public.trips'), 0);                                                       // a third person still sees nothing

  await as(A, `select public.share_save('trip', 'rome-aaaa', true, null)`);                                    // may edit
  assert.strictEqual((await as(B, `update public.trip_plans set days = '{"d1":{"am":["colosseum"]}}' where trip_id = 'rome-aaaa' returning trip_id`)).length, 1);
  assert.strictEqual((await one(B, `select public.trip_save_catalog('rome-aaaa', '[{"id":"colosseum"}]') as ok`)).ok, true);
  assert.strictEqual((await as(B, `update public.trips set data = '{}' where id = 'rome-aaaa' returning id`)).length, 0);   // the plan and the places, nothing more
  assert.strictEqual((await db.query(`select data->>'title' as t from public.trips where id = 'rome-aaaa'`)).rows[0].t, 'Rome');
  assert.strictEqual(await count(B, 'public.trip_private'), 1);

  await as(A, `select public.share_save('trip', 'rome-aaaa', null, true)`);                                    // with bookings
  assert.strictEqual(await count(B, 'public.trip_private'), 2);
  assert.strictEqual((await as(B, `update public.trip_private set data = '{}' where trip_id = 'rome-aaaa' returning trip_id`)).length, 0);   // to read, not to change

  const mine = (await one(B, `select public.shared_with_me() as s`)).s;
  assert.strictEqual(mine.length, 1); assert.strictEqual(mine[0].title, 'Rome'); assert.strictEqual(mine[0].can_edit, true);
  assert.ok(!JSON.stringify(mine).includes('@'));                                                              // no email addresses
});

test('the owner sees who opened a link, removes a person, resets the link, stops sharing', async () => {
  const people = (await one(A, `select public.share_people('${link.id}') as p`)).p;
  assert.deepStrictEqual(people.map(p => p.name), ['Bea']);
  await fails(as(B, `select public.share_people('${link.id}')`), /not your link/);
  await fails(as(C, `select public.share_remove('${link.id}', '${B}')`), /not your link/);
  await as(A, `select public.share_remove('${link.id}', '${B}')`);
  assert.strictEqual(await count(B, 'public.trips'), 1);
  await as(B, `select public.share_open('${link.token}')`);                                                    // the link itself still works ...
  assert.strictEqual(await count(B, 'public.trips'), 2);
  const fresh = (await one(A, `select public.share_reset('${link.id}') as t`)).t;                             // ... until it is reset
  assert.notStrictEqual(fresh, link.token);
  assert.strictEqual((await one(C, `select public.share_open('${link.token}') as s`)).s, null);
  assert.strictEqual(await count(B, 'public.trips'), 2);                                                       // people already in stay in
  await fails(as(B, `select public.share_reset('${link.id}')`), /not your link/);
  assert.strictEqual((await one(B, `select public.share_stop('${link.id}') as ok`)).ok, false);
  assert.strictEqual((await one(A, `select public.share_stop('${link.id}') as ok`)).ok, true);
  assert.strictEqual(await count(B, 'public.trips'), 1);
});

test('a wishlist and a bucket list shared by link', async () => {
  const w = (await one(A, `select public.share_save('wishlist', null, null, null) as s`)).s;
  assert.strictEqual((await one(A, `select public.share_save('wishlist', null, null, null) as s`)).s.token, w.token);   // one link per list
  await as(B, `select public.share_open('${w.token}')`);
  const list = (await one(B, `select public.shared_list('${w.id}') as l`)).l;
  assert.deepStrictEqual(list.codes, ['HND', 'LIS']);                                                          // wishlist only, not what was visited
  await fails(as(C, `select public.shared_list('${w.id}')`), /not shared with you/);
  const b = (await one(B, `select public.share_save('bucket', null, null, null) as s`)).s;
  await as(A, `select public.share_open('${b.token}')`);
  assert.strictEqual((await one(A, `select public.shared_list('${b.id}') as l`)).l.items[0].text, 'See the northern lights');
  assert.strictEqual((await one(B, `select public.share_remove('${w.id}', '${B}') as ok`)).ok, true);         // leaving a link yourself
  await fails(as(B, `select public.shared_list('${w.id}')`), /not shared with you/);
});

test('3.1: a shared wishlist carries Top 10 and Interested; the owner of a bucket list reads the picks of the people on its link', async () => {
  const before = await snapshot();
  await db.exec(read('../../db/3.1-lists.sql'));
  await db.exec(read('../../db/3.1-lists.sql'));                                                               // a second run does no harm
  assert.deepStrictEqual(await snapshot(), before);                                                            // no row of the old tables changed
  await as(A, `update public.user_data set plan = '{"f":{"LIS":"w","HND":"w","FCO":"v","MAD":"i","CDG":"x"}}' where user_id = '${A}'`);
  const w = (await one(A, `select public.share_save('wishlist', null, null, null) as s`)).s;
  await fails(as(B, `select public.shared_list('${w.id}')`), /not shared with you/);                           // B left this link in the test above
  await as(B, `select public.share_open('${w.token}')`);
  const list = (await one(B, `select public.shared_list('${w.id}') as l`)).l;
  assert.deepStrictEqual(list.codes, ['HND', 'LIS']);
  assert.deepStrictEqual(list.interested, ['MAD']);                                                            // Interested, but never Visited or Not interested
  assert.ok(!JSON.stringify(list).includes('FCO') && !JSON.stringify(list).includes('CDG'));
  // B's bucket list: A opened its link in the test above, and now says what interests them. The picks live in A's own row.
  const b = (await one(B, `select public.share_save('bucket', null, null, null) as s`)).s;
  await as(A, `update public.user_data set plan = jsonb_set(plan, '{b}', '{"${b.id}":{"1":"i","2":"x"}}'::jsonb) where user_id = '${A}'`);
  const p = (await one(B, `select public.share_picks('${b.id}') as p`)).p;
  assert.strictEqual(p.length, 1);
  assert.deepStrictEqual(p[0].picks, { 1: 'i', 2: 'x' });
  assert.deepStrictEqual(Object.keys(p[0]).sort(), ['color', 'name', 'picks']);                               // a name and a colour, never an email address or an id
  await fails(as(A, `select public.share_picks('${b.id}')`), /not your link/);                                 // a person on the link cannot read the others' picks
  await fails(as(C, `select public.share_picks('${b.id}')`), /not your link/);
  await fails(as(null, `select public.share_picks('${b.id}')`), /permission denied/);
  await fails(as(null, `select public.shared_list('${w.id}')`), /permission denied/);
  assert.deepStrictEqual((await one(A, `select public.share_picks('${w.id}') as p`)).p, []);                   // a wishlist has no picks
  assert.strictEqual((await as(B, `select plan from public.user_data where user_id = '${A}'`)).length, 0);     // and the row itself stays closed to B
});

test('tickets: each person adds to their own trips; others open them only with "include bookings"', async () => {
  await as(A, `insert into storage.objects (bucket_id, name) values ('trip-files', 'rome-aaaa/b1/ticket.pdf')`);
  await fails(as(B, `insert into storage.objects (bucket_id, name) values ('trip-files', 'rome-aaaa/b1/evil.pdf')`), /row-level security/);
  await as(B, `insert into storage.objects (bucket_id, name) values ('trip-files', 'paris-cccc/b9/pass.pdf')`);
  assert.strictEqual(await count(B, 'storage.objects'), 1);
  const t = (await one(A, `select public.share_save('trip', 'rome-aaaa', false, false) as s`)).s;
  await as(B, `select public.share_open('${t.token}')`);
  assert.strictEqual(await count(B, 'storage.objects'), 1);                                                    // shared without bookings: no tickets
  await as(A, `select public.share_save('trip', 'rome-aaaa', null, true)`);
  assert.strictEqual(await count(B, 'storage.objects'), 2);
  assert.strictEqual((await as(B, `delete from storage.objects where name like 'rome-aaaa/%' returning id`)).length, 0);
});

test('visitors who are not signed in: the shared figures and nothing else', async () => {
  await as(A, `insert into public.site_data (key, data, is_public) values ('routes', '{"edits":{}}', true)`);
  await fails(as(B, `insert into public.site_data (key, data, is_public) values ('countries', '{}', true)`), /row-level security/);
  assert.strictEqual(await count(null, 'public.site_data'), 1);
  await fails(as(null, `select count(*) from public.trips`), /permission denied/);
  await fails(as(null, `select count(*) from public.user_data`), /permission denied/);
  await fails(as(null, `select public.share_open('${'0'.repeat(32)}')`), /permission denied/);
  await fails(as(null, `select public.my_account()`), /permission denied/);
});

test('set_admin no longer takes other people\'s trips', async () => {
  await db.query(`select public.set_admin('owner@example.com')`);
  assert.strictEqual((await db.query(`select owner from public.trips where id = 'paris-cccc'`)).rows[0].owner, B);
});

test('deleting an account removes everything of that person, and the admin cannot be deleted', async () => {
  await fails(as(A, `select public.delete_my_account()`), /admin account cannot be deleted/);
  assert.strictEqual((await one(B, `select public.delete_my_account() as ok`)).ok, true);
  const left = async (t, col) => +(await db.query(`select count(*)::int as n from ${t} where ${col} = $1`, [B])).rows[0].n;
  for (const [t, col] of [['auth.users', 'id'], ['public.trips', 'owner'], ['public.flights', 'owner'], ['public.profiles', 'user_id'], ['public.user_data', 'user_id'], ['public.shares', 'owner'], ['public.share_members', 'user_id']])
    assert.strictEqual(await left(t, col), 0, t);
  assert.strictEqual(+(await db.query(`select count(*)::int as n from public.trip_plans where trip_id = 'paris-cccc'`)).rows[0].n, 0);
  assert.strictEqual(+(await db.query(`select count(*)::int as n from public.trip_private where trip_id = 'paris-cccc'`)).rows[0].n, 0);
  assert.strictEqual(await count(A, 'public.trips'), 2);                                                       // the admin's data is untouched
});

test('the last step retires the personal links and leaves the rest alone', async () => {
  assert.ok((await one(null, `select public.srp_get_picks('nolink') as p`)));                                  // before: still answering
  await db.exec(read('../../db/3.0-retire-links.sql'));
  await db.exec(read('../../db/3.0-retire-links.sql'));
  await fails(as(null, `select public.srp_get_picks('nolink')`), /permission denied/);
  await fails(as(null, `select public.companion_open('t', 'p')`), /permission denied/);
  await fails(as(A, `select public.srp_admin_list('')`), /permission denied/);
  assert.strictEqual(+(await db.query(`select count(*)::int as n from public.srp_invites`)).rows[0].n, 1);       // the old picks are still in the database
  assert.strictEqual(+(await db.query(`select count(*)::int as n from public.srp_invite_trips`)).rows[0].n, 1);
  assert.strictEqual((await one(A, `select public.is_admin() as a`)).a, true);
  assert.ok((await one(A, `select public.my_account() as a`)).a.admin);
});
