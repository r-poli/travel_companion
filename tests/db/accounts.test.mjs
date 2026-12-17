// Tests for db/3.0-accounts.sql, db/3.1-lists.sql, db/3.0-retire-links.sql and db/4.0-profile.sql, on a real Postgres engine that runs inside Node (PGlite).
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
const fails = (p, re, msg) => assert.rejects(p, re, msg);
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

// ---------------------------------------------------------------------------
// 4.0 (db/4.0-profile.sql). By now Bea's account is deleted: A is the admin, C is the other person.
// ---------------------------------------------------------------------------
// Every row that exists before 4.0, as text. The two rows of site_data the script is meant to change are looked at apart.
const ALL4 = ['public.app_admin', 'public.trips', 'public.trip_plans', 'public.trip_private', 'public.flights', 'public.visited_countries', 'public.srp_admin', 'public.srp_invites',
  'public.srp_invite_trips', 'public.profiles', 'public.user_data', 'public.shares', 'public.share_members', 'storage.buckets', 'storage.objects', 'auth.users'];
// user_data gains three columns in 4.0 (objectives, settings, swipes), so its rows are compared on the columns that were there before.
const COLS4 = { 'public.user_data': 'user_id, plan, bucket, year, updated_at' };
const snapshot4 = async () => {
  const s = {};
  for (const t of ALL4) s[t] = JSON.stringify((await db.query(`select ${COLS4[t] || '*'} from ${t} order by 1`)).rows);
  s.site_data = JSON.stringify((await db.query(`select * from public.site_data where key not in ('routes', 'prices') order by 1`)).rows);
  return s;
};
const siteRow = async k => (await db.query(`select data, is_public from public.site_data where key = $1`, [k])).rows[0];
// What the admin's edits looked like until 4.0: the price of a stay (a) and the taxes (t) inside the public row.
const ROUTES = {
  edits: { LIS: { i: 'LIS', n: 'Lisbon', co: 'Portugal', a: 95, t: 61, m: 170, ap: 'HG' }, MAD: { i: 'MAD', n: 'Madrid', co: 'Spain', m: 150, ap: 'H' } },
  added: [{ i: 'XYZ', n: 'Somewhere', co: 'Nowhere', a: 40, t: 33, m: 200, ap: 'H' }, { i: 'QQQ', n: 'Elsewhere', co: 'Nowhere', m: 90, ap: 'G' }],
  retired: { FCO: 1 }, checked: '2026-11'
};

test('4.0: the script runs twice, moves the prices out of the public row, and changes nothing else', async () => {
  await as(A, `update public.site_data set data = '${JSON.stringify(ROUTES)}' where key = 'routes'`);
  await as(A, `insert into public.site_data (key, data, is_public) values ('countries', '{"safety":{"Malta":{"l":1}}}', true)`);
  await fails(as(A, `insert into public.site_data (key, data, is_public) values ('prices', '{}', false)`), /check constraint/);   // before 4.0 there is no such row
  await as(C, `insert into public.trips (id, data) values ('oslo-cccc', '{"title":"Oslo"}')`);
  const before = await snapshot4();
  await db.exec(read('../../db/4.0-profile.sql'));
  await db.exec(read('../../db/4.0-profile.sql'));                                                             // a second run does no harm
  assert.deepStrictEqual(await snapshot4(), before);                                                           // no other row changed, none deleted
  const clean = JSON.parse(JSON.stringify(ROUTES));
  delete clean.edits.LIS.a; delete clean.edits.LIS.t; delete clean.added[0].a; delete clean.added[0].t;
  const routes = await siteRow('routes'), prices = await siteRow('prices');
  assert.deepStrictEqual(routes.data, clean);                                                                  // the public row: the same, without the two fields
  assert.strictEqual(routes.is_public, true);
  assert.ok(!/"a":|"t":/.test(JSON.stringify(routes.data)));
  assert.deepStrictEqual(prices.data, { LIS: { a: 95, t: 61 }, XYZ: { a: 40, t: 33 } });                       // the private row has them
  assert.strictEqual(prices.is_public, false);
});

test('4.0: the prices are read and written by the admin alone, and the row can never be made public', async () => {
  assert.strictEqual((await one(A, `select data from public.site_data where key = 'prices'`)).data.LIS.t, 61);
  assert.strictEqual((await as(C, `select key from public.site_data where key = 'prices'`)).length, 0);       // another signed-in person
  assert.strictEqual((await as(null, `select key from public.site_data where key = 'prices'`)).length, 0);    // a visitor
  assert.deepStrictEqual((await as(C, `select key from public.site_data order by key`)).map(r => r.key), ['countries', 'routes']);
  assert.deepStrictEqual((await as(null, `select key from public.site_data order by key`)).map(r => r.key), ['countries', 'routes']);
  assert.ok(!/"a":|"t":/.test(JSON.stringify(await as(C, `select * from public.site_data`))));                // nothing they can read holds a price
  assert.ok(!/"a":|"t":/.test(JSON.stringify(await as(null, `select * from public.site_data`))));
  assert.strictEqual((await as(A, `update public.site_data set data = data || '{"MAD":{"a":80,"t":58}}' where key = 'prices' returning key`)).length, 1);
  assert.strictEqual((await as(C, `update public.site_data set data = '{}' where key = 'prices' returning key`)).length, 0);
  assert.strictEqual((await as(C, `delete from public.site_data where key = 'prices' returning key`)).length, 0);
  await fails(as(C, `insert into public.site_data (key, data, is_public) values ('prices', '{}', false)`), /row-level security/);
  await fails(as(null, `update public.site_data set data = '{}' where key = 'prices'`), /permission denied/);
  assert.strictEqual((await siteRow('prices')).data.MAD.t, 58);                                                // still there after the attempts
  await fails(as(A, `update public.site_data set is_public = true where key = 'prices'`), /site_data_prices_private/);
  await fails(as(A, `insert into public.site_data (key, data, is_public) values ('secrets', '{}', false)`), /site_data_key_known/);
  // the app saves the row whole, as it does the others
  await as(A, `insert into public.site_data (key, data, is_public) values ('prices', '{"LIS":{"a":95,"t":77}}', false) on conflict (key) do update set data = excluded.data, is_public = excluded.is_public`);
  assert.deepStrictEqual((await siteRow('prices')).data, { LIS: { a: 95, t: 77 } });
  // an older copy of the site writes a price into the public row again: the next run of the script takes it out,
  // and a figure that is already in the private row is kept
  await as(A, `update public.site_data set data = jsonb_set(jsonb_set(data, '{edits,LIS,t}', '60'), '{edits,MAD,a}', '70') where key = 'routes'`);
  await db.exec(read('../../db/4.0-profile.sql'));
  assert.ok(!/"a":|"t":/.test(JSON.stringify((await siteRow('routes')).data)));
  assert.deepStrictEqual((await siteRow('prices')).data, { LIS: { a: 95, t: 77 }, MAD: { a: 70 } });
  assert.strictEqual((await siteRow('routes')).data.edits.MAD.n, 'Madrid');
});

test('4.0: attached files: 8 MB for a file, 200 MB for an account, and each person is counted apart', async () => {
  const put = (uid, name, size) => as(uid, `insert into storage.objects (bucket_id, name, metadata) values ('trip-files', '${name}', ${size == null ? 'null' : `'{"size":${size},"mimetype":"application/pdf"}'`})`);
  const used = async uid => (await one(uid, `select public.my_storage() as s`)).s;
  assert.deepStrictEqual({ ...(await used(C)) }, { used: 0, max: 209715200, file_max: 8388608 });
  await put(C, 'oslo-cccc/b1/small.pdf', 1000000);                                                             // under the limit: accepted
  await fails(put(C, 'oslo-cccc/b1/big.pdf', 8388609), /row-level security/);                                  // one byte over 8 MB: refused
  await put(C, 'oslo-cccc/b1/exact.pdf', 8388608);
  await fails(put(C, 'rome-aaaa/b1/evil.pdf', 10), /row-level security/);                                      // and still only into a trip of one's own
  assert.strictEqual((await used(C)).used, 9388608);
  await as(C, `insert into storage.objects (bucket_id, name, metadata) select 'trip-files', 'oslo-cccc/b2/f' || g || '.pdf', '{"size":8000000}'::jsonb from generate_series(1, 25) g`);
  assert.strictEqual((await used(C)).used, 209388608);                                                         // 326,592 bytes left
  await fails(put(C, 'oslo-cccc/b3/over.pdf', 326593), /row-level security/);                                  // would pass 200 MB: refused
  await put(C, 'oslo-cccc/b3/fits.pdf', 326592);                                                               // fits to the byte
  await fails(put(C, 'oslo-cccc/b3/one.pdf', 1), /row-level security/);
  await fails(put(C, 'oslo-cccc/b3/unknown.pdf', null), /row-level security/);                                 // size not known yet, and no room left
  assert.strictEqual((await used(C)).used, 209715200);
  await put(A, 'rome-aaaa/b1/photo.jpg', 5000000);                                                             // another person's files do not count
  await put(A, 'rome-aaaa/b1/later.pdf', null);                                                                // size not known yet, with room left
  assert.strictEqual((await used(A)).used, 5000000);                                                           // files stored before 4.0 without a size count as 0
  assert.strictEqual((await as(C, `delete from storage.objects where name = 'oslo-cccc/b3/fits.pdf' returning id`)).length, 1);
  await put(C, 'oslo-cccc/b3/again.pdf', 300000);                                                              // removing a file makes room
  await fails(as(null, `select public.my_storage()`), /permission denied/);
  await fails(as(C, `select public.storage_used('${A}')`), /permission denied/);                               // nobody asks about another account
  await fails(as(null, `select public.file_fits('{"size":1}')`), /permission denied/);
});

test('4.0: a list in user_data cannot pass 200,000 bytes, and what is already saved is never refused', async () => {
  await one(C, `select public.my_account() as a`);
  const text = n => JSON.stringify('x'.repeat(n));                                                             // as jsonb text: n + 2 bytes
  await fails(as(C, `update public.user_data set bucket = '[${text(250000)}]'`), /limit is 200,000 bytes/);    // the new rule answers first, in plain words
  await fails(as(C, `update public.user_data set bucket = '[${text(150000)}]'`), /check constraint/);          // the tighter 3.0 limit on this list still holds
  await as(C, `update public.user_data set bucket = '[{"id":"1","text":"Cycle round Lake Constance"}]'`);
  assert.strictEqual((await one(C, `select bucket from public.user_data`)).bucket[0].id, '1');
  // A list added later (as other parts of 4.0 do) is covered without touching the rule. The trial column is rolled back.
  await db.exec('begin');
  try {
    await db.exec(`alter table public.user_data add column trial jsonb; grant update (trial) on public.user_data to authenticated;
      alter table public.user_data disable trigger user_data_size;
      update public.user_data set trial = '${text(300000)}' where user_id = '${C}';
      alter table public.user_data enable trigger user_data_size;
      set local role authenticated; select set_config('request.jwt.claim.sub', '${C}', true);`);                 // trial now holds a value saved before the rule existed
    assert.strictEqual((await db.query(`update public.user_data set plan = '{"f":{"LIS":"w"}}' returning octet_length(trial::text) as n`)).rows[0].n, 300002);   // the old value is neither refused nor changed
    assert.strictEqual((await db.query(`update public.user_data set trial = '${text(199998)}' returning user_id`)).rows.length, 1);   // exactly 200,000 bytes: accepted
    await fails(db.query(`update public.user_data set trial = '${text(199999)}'`), /Too much is saved in "trial"/);                   // one more: refused
  } finally { await db.exec('rollback'); }
  assert.deepStrictEqual((await one(C, `select plan from public.user_data`)).plan, {});                        // the trial left nothing behind
});

// ---------------------------------------------------------------------------
// 4.0, sections 4 to 9: the new lists, friends, the summary, who sees Places, itinerary swipes, deleting an account.
// A is the admin ("owner"), C is "carl"; D ("Dee") and E ("Eli") sign up here.
// ---------------------------------------------------------------------------
let D, E, YEAR, cLink;
const rowsOf = async (sql, params) => (await db.query(sql, params)).rows;
const nOf = async (sql, params) => +(await rowsOf(`select count(*)::int as n from ${sql}`, params))[0].n;
const save = (uid, o) => one(uid, `select public.summary_save($1::text::jsonb) as s`, [JSON.stringify(o)]);

test('4.0: objectives, settings and swipes are lists in a person\'s own row, closed to everyone else', async () => {
  [D, E] = (await rowsOf(`insert into auth.users (email, raw_user_meta_data) values ('dee@example.com', '{"name":"Dee"}'), ('eli@example.com', '{"name":"Eli"}') returning id`)).map(r => r.id);
  YEAR = +(await rowsOf(`select extract(year from now())::int as y`))[0].y;
  assert.strictEqual((await one(D, `select public.my_account() as a`)).a.name, 'Dee');
  assert.strictEqual((await one(E, `select public.my_account() as a`)).a.name, 'Eli');
  const start = await one(C, `select objectives, settings, swipes from public.user_data`);
  assert.deepStrictEqual([start.objectives, start.settings, start.swipes], [[], {}, {}]);                      // rows that were there before start empty
  await as(C, `update public.user_data set objectives = '[{"id":"o1","type":"countries","target":30}]', settings = '{"home":"LHR","share_bucket":false}', swipes = '{"x:1":"y"}'`);
  assert.strictEqual((await one(C, `select objectives from public.user_data`)).objectives[0].target, 30);
  assert.strictEqual((await as(D, `select settings from public.user_data where user_id = '${C}'`)).length, 0);
  assert.strictEqual((await as(D, `update public.user_data set settings = '{}' where user_id = '${C}' returning user_id`)).length, 0);
  await fails(as(null, `select objectives from public.user_data`), /permission denied/);
  await fails(as(C, `update public.user_data set objectives = '{}'`), /check constraint/);                     // a list stays a list
  await fails(as(C, `update public.user_data set settings = '[]'`), /check constraint/);
  await fails(as(C, `update public.user_data set swipes = '{"k":${JSON.stringify('x'.repeat(250000))}}'`), /Too much is saved in "swipes"/);   // the size limit covers the new lists
  assert.deepStrictEqual((await one(C, `select swipes from public.user_data`)).swipes, { 'x:1': 'y' });
});

test('4.0: a visitor and a signed-in stranger reach none of the friends tables or functions', async () => {
  for (const call of ['friend_link()', 'friend_link_reset()', `friend_peek('${'0'.repeat(32)}')`, `friend_accept('${'0'.repeat(32)}')`, `friend_end('${C}')`, 'friends()',
    `friend_profile('${C}')`, `friend_bucket('${C}')`, `summary_save('{}')`, 'my_summary()', 'my_places()', `trip_people('rome-aaaa')`, `trip_has_place('rome-aaaa', 'colosseum')`])
    await fails(as(null, `select public.${call}`), /permission denied/, call);
  for (const t of ['friend_links', 'friendships', 'summaries', 'trip_swipes']) await fails(as(null, `select count(*) from public.${t}`), /permission denied/, t);
  // signed in: links and friendships are behind functions only, and the helpers cannot be called
  for (const t of ['friend_links', 'friendships']) await fails(as(C, `select count(*) from public.${t}`), /permission denied/, t);
  await fails(as(D, `insert into public.friendships (a, b, via) values ('${C < D ? C : D}', '${C < D ? D : C}', '${C}')`), /permission denied/);
  await fails(as(D, `insert into public.friend_links (owner, token) values ('${D}', '${'a'.repeat(32)}')`), /permission denied/);
  await fails(as(D, `select public.are_friends('${C}', '${D}')`), /permission denied/);
  await fails(as(D, `select public.person_card('${C}')`), /permission denied/);                                // no asking for a stranger's name by id
  await fails(as(D, `select public.summary_num('{"a":1}', 'a', 0, 5, true)`), /permission denied/);
});

test('4.0: a friend link: peek shows only the name, accepting makes one friendship, a replaced link stops working', async () => {
  cLink = (await one(C, `select public.friend_link() as l`)).l;
  assert.match(cLink.token, /^[0-9a-f]{32}$/);
  assert.deepStrictEqual(cLink.joined, []);
  assert.strictEqual((await one(C, `select public.friend_link() as l`)).l.token, cLink.token);                 // one link per person
  const peek = (await one(D, `select public.friend_peek('${cLink.token}') as p`)).p;
  assert.deepStrictEqual(peek, { name: 'carl', color: '#0A6C94', mine: false, already: false });               // a name and a colour: no id, no email address
  assert.strictEqual((await one(C, `select public.friend_peek('${cLink.token}') as p`)).p.mine, true);
  assert.strictEqual((await one(D, `select public.friend_peek('${'0'.repeat(32)}') as p`)).p, null);           // a wrong link shows nothing
  await fails(as(D, `select public.friend_accept('${'0'.repeat(32)}')`), /does not work/);
  await fails(as(D, `select public.friend_accept(null)`), /does not work/);
  await fails(as(C, `select public.friend_accept('${cLink.token}')`), /your own link/);                        // nobody befriends themselves
  await fails(as(D, `select public.friend_profile('${C}')`), /not your friend/);                               // peeking opened nothing
  assert.deepStrictEqual((await one(D, `select public.friends() as f`)).f, []);
  assert.strictEqual(await nOf(`public.friendships`), 0);

  const got = (await one(D, `select public.friend_accept('${cLink.token}') as f`)).f;
  assert.deepStrictEqual(got, { user_id: C, name: 'carl', color: '#0A6C94' });
  await as(D, `select public.friend_accept('${cLink.token}')`);                                                // opening it again adds nothing
  const dLink = (await one(D, `select public.friend_link() as l`)).l;
  await as(C, `select public.friend_accept('${dLink.token}')`);                                                // nor does the other side accepting back
  assert.strictEqual(await nOf(`public.friendships`), 1);
  assert.strictEqual((await one(E, `select public.friend_peek('${cLink.token}') as p`)).p.already, false);
  assert.strictEqual((await one(D, `select public.friend_peek('${cLink.token}') as p`)).p.already, true);
  const joined = (await one(C, `select public.friend_link() as l`)).l.joined;                                  // the owner of the link sees who joined through it
  assert.deepStrictEqual(joined.map(j => [j.user_id, j.name]), [[D, 'Dee']]);
  assert.deepStrictEqual(Object.keys(joined[0]).sort(), ['color', 'name', 'since', 'user_id']);
  assert.deepStrictEqual(dLink.joined, []);                                                                    // and D, whose link was not used, sees nobody

  const fresh = (await one(C, `select public.friend_link_reset() as l`)).l;
  assert.match(fresh.token, /^[0-9a-f]{32}$/);
  assert.notStrictEqual(fresh.token, cLink.token);
  assert.deepStrictEqual(Object.keys(fresh), ['token']);
  assert.strictEqual((await one(E, `select public.friend_peek('${cLink.token}') as p`)).p, null);              // the old link shows nothing ...
  await fails(as(E, `select public.friend_accept('${cLink.token}')`), /does not work/);                        // ... and opens nothing
  assert.strictEqual(await nOf(`public.friendships`), 1);                                                      // the friend who was already there stays
  assert.strictEqual((await one(E, `select public.friend_peek('${fresh.token}') as p`)).p.name, 'carl');
  assert.strictEqual(await nOf(`public.friend_links where owner = $1`, [C]), 1);
  cLink = fresh;
});

test('4.0: the summary: the database counts what it can, and refuses a figure out of range', async () => {
  await as(C, `insert into public.visited_countries (code) values ('FR'), ('JP')`);
  await as(C, `insert into public.flights (date, from_code, from_lat, from_lon, to_code, to_lat, to_lon, distance_km) values
    ('${YEAR}-01-15', 'LHR', 51.4, -0.4, 'CDG', 49, 2.5, 1000.4), ('2000-01-01', 'CDG', 49, 2.5, 'LHR', 51.4, -0.4, 500), ('2019-06-01', 'LHR', 51.4, -0.4, 'NRT', 35.7, 140.3, 300.3)`);
  const base = { continents: 2, countries_year: 1, continents_year: 1, stamps: [{ cc: 'FR', year: YEAR }, { cc: 'JP', year: null }],
    objectives: [{ label: '30 countries', value: 2, target: 30 }], home: 'LHR', next: { text: 'Japan in spring', code: 'JP' } };
  // what the device claims about countries, flights and kilometres is ignored: those are counted from the person's own rows
  const s = (await save(C, { ...base, countries: 99, codes: ['XX', 'IT'], flights: 99, km: 1000000000, flights_year: 50, km_year: 7, admin: true })).s;
  const want = { countries: 2, codes: ['FR', 'JP'], continents: 2, flights: 3, km: 1801, countries_year: 1, continents_year: 1, flights_year: 1, km_year: 1000,
    stamps: [{ cc: 'FR', year: YEAR }, { cc: 'JP', year: null }], objectives: [{ label: '30 countries', value: 2, target: 30 }], home: 'LHR', next: { text: 'Japan in spring', code: 'JP' } };
  assert.deepStrictEqual(s, want);                                                                             // and nothing the device added ("admin") is kept
  assert.deepStrictEqual((await one(C, `select public.my_summary() as s`)).s, want);
  assert.strictEqual((await one(E, `select public.my_summary() as s`)).s, null);
  assert.strictEqual(await count(C, 'public.summaries'), 1);                                                   // read directly: your own row only
  assert.strictEqual(await count(D, 'public.summaries'), 0);                                                   // even a friend goes through the function
  assert.strictEqual(await count(E, 'public.summaries'), 0);
  await fails(as(C, `update public.summaries set data = '{"countries":190}'`), /permission denied/);           // nobody writes a summary directly
  await fails(as(C, `insert into public.summaries (user_id, data) values ('${C}', '{}')`), /permission denied/);
  await fails(as(C, `delete from public.summaries`), /permission denied/);

  const bad = [
    { continents: 7 }, { continents: -1 }, { continents: 1.5 }, { continents: '2' }, { countries_year: 3 }, { countries_year: -1 }, { continents_year: 3 },
    { stamps: [{ cc: 'IT', year: null }] },                                                                    // a country the person has not ticked
    { stamps: [{ cc: 'fr', year: null }] }, { stamps: [{ year: 2020 }] }, { stamps: ['FR'] }, { stamps: 'FR' },
    { stamps: [{ cc: 'FR', year: 1899 }] }, { stamps: [{ cc: 'FR', year: YEAR + 2 }] }, { stamps: [{ cc: 'FR', year: '2020' }] },
    { stamps: Array.from({ length: 196 }, () => ({ cc: 'FR', year: null })) },
    { objectives: Array.from({ length: 6 }, () => ({ label: 'x', value: 1, target: 2 })) }, { objectives: {} },
    { objectives: [{ label: 'x'.repeat(81), value: 1, target: 2 }] }, { objectives: [{ value: 1, target: 2 }] }, { objectives: [{ label: 'x', value: -1, target: 2 }] },
    { objectives: [{ label: 'x', value: 1, target: 0 }] }, { objectives: [{ label: 'x', value: 1, target: 2000000000 }] }, { objectives: [{ label: 'x', value: 1 }] },
    { home: 'lhr' }, { home: 'ABCDE' }, { home: 5 }, { next: { text: 'x'.repeat(81), code: 'JP' } }, { next: { text: 'x', code: 'ABCD' } }, { next: { code: 'JP' } }, { next: 'Japan' }
  ];
  for (const b of bad) await fails(save(C, { ...base, ...b }), /summary:/, JSON.stringify(b).slice(0, 80));
  await fails(save(C, []), /summary: not an object/);
  await fails(save(C, 'x'), /summary: not an object/);
  assert.deepStrictEqual((await one(C, `select public.my_summary() as s`)).s, want);                           // a refused call stored nothing
  assert.strictEqual(await nOf(`public.summaries`), 1);

  // the least a device can send: everything it did not send is empty, and the counts are still the database's own
  assert.deepStrictEqual((await save(D, {})).s, { countries: 0, codes: [], continents: 0, flights: 0, km: 0, countries_year: 0, continents_year: 0, flights_year: 0, km_year: 0,
    stamps: [], objectives: [], home: '', next: null });
  await fails(save(D, { countries_year: 1 }), /summary:/);                                                     // no more countries this year than countries at all
  assert.strictEqual((await save(C, { ...base, next: { text: 'Somewhere' } })).s.next.code, '');
  assert.deepStrictEqual((await save(C, base)).s, want);                                                       // saving again replaces the one row
  assert.strictEqual(await nOf(`public.summaries where user_id = $1`, [C]), 1);
});

test('4.0: a friend reads the summary and nothing else; the bucket list only with the switch on, and never its notes', async () => {
  const fr = (await one(D, `select public.friends() as f`)).f;
  assert.strictEqual(fr.length, 1);
  assert.deepStrictEqual(Object.keys(fr[0]).sort(), ['color', 'name', 'since', 'summary', 'user_id']);
  assert.deepStrictEqual([fr[0].user_id, fr[0].name, fr[0].summary.countries, fr[0].summary.codes], [C, 'carl', 2, ['FR', 'JP']]);
  const prof = (await one(D, `select public.friend_profile('${C}') as p`)).p;
  assert.deepStrictEqual(Object.keys(prof).sort(), ['color', 'name', 'summary', 'user_id']);
  assert.strictEqual(prof.summary.km, 1801);
  assert.ok(!JSON.stringify([fr, prof]).includes('@'));                                                        // never an email address
  assert.strictEqual((await one(C, `select public.friend_profile('${C}') as p`)).p.summary.flights, 3);        // your own, as friends see it
  assert.strictEqual((await one(C, `select public.friend_profile('${D}') as p`)).p.name, 'Dee');               // it works both ways
  // a signed-in person who is not a friend
  await fails(as(E, `select public.friend_profile('${C}')`), /not your friend/);
  await fails(as(E, `select public.friend_profile(null)`), /not your friend/);
  assert.deepStrictEqual((await one(E, `select public.friends() as f`)).f, []);
  // friendship opens nothing else: no trip, plan, booking, ticket, flight, country, list or profile row of the friend
  for (const t of ['public.trips', 'public.trip_plans', 'public.trip_private', 'public.flights', 'public.visited_countries', 'storage.objects', 'public.shares'])
    assert.strictEqual(await count(D, t), 0, t);
  assert.strictEqual((await as(D, `select * from public.user_data where user_id = '${C}'`)).length, 0);
  assert.strictEqual((await as(D, `select * from public.profiles where user_id = '${C}'`)).length, 0);
  assert.strictEqual((await one(D, `select public.trip_access('oslo-cccc') as a`)).a, null);
  await fails(as(D, `select public.trip_people('oslo-cccc')`), /not allowed/);

  await as(C, `update public.user_data set bucket = $1::text::jsonb`, [JSON.stringify([
    { id: '1', text: 'Cycle round Lake Constance', place: 'Konstanz', country: 'Germany', first: 'Konstanz', lat: 47.66, lon: 9.17, best: '000011110000', done: false,
      note: 'SECRET surprise for Dee', code: 'FDH', doneOn: '2026-01-01', both: ['Someone'], stops: [{ name: 'Lindau', lat: 47.55, lon: 9.68, country: 'Germany', note: 'SECRET too' }] },
    { id: '2', text: 'Northern lights', note: 'SECRET as well' }, 'not an entry'])]);
  assert.deepStrictEqual((await one(D, `select public.friend_bucket('${C}') as b`)).b, []);                    // the switch is off by default
  await as(C, `update public.user_data set settings = settings || '{"share_bucket":"yes"}'`);
  assert.deepStrictEqual((await one(D, `select public.friend_bucket('${C}') as b`)).b, []);                    // only a real "true" counts
  await as(C, `update public.user_data set settings = settings || '{"share_bucket":true}'`);
  const b = (await one(D, `select public.friend_bucket('${C}') as b`)).b;
  assert.deepStrictEqual(b, [
    { id: '1', text: 'Cycle round Lake Constance', place: 'Konstanz', country: 'Germany', first: 'Konstanz', lat: 47.66, lon: 9.17, best: '000011110000', done: false, stops: [{ name: 'Lindau' }] },
    { id: '2', text: 'Northern lights' }]);
  assert.ok(!/SECRET|note|FDH|doneOn|both/.test(JSON.stringify(b)));                                           // no note, and nothing else that is not on the list of fields
  assert.strictEqual((await one(C, `select public.friend_bucket('${C}') as b`)).b.length, 2);                  // your own, as friends see it
  assert.deepStrictEqual((await one(E, `select public.friend_bucket('${C}') as b`)).b, []);                    // not a friend: nothing, switch or no switch
  assert.deepStrictEqual((await one(C, `select public.friend_bucket('${D}') as b`)).b, []);                    // D did not switch it on
  assert.strictEqual((await one(C, `select bucket from public.user_data`)).bucket[0].note, 'SECRET surprise for Dee');   // the owner's own row is untouched
});

test('4.0: either side ends a friendship, and from then on neither reads the other', async () => {
  const gone = async () => {
    await fails(as(D, `select public.friend_profile('${C}')`), /not your friend/);
    await fails(as(C, `select public.friend_profile('${D}')`), /not your friend/);
    assert.deepStrictEqual((await one(D, `select public.friends() as f`)).f, []);
    assert.deepStrictEqual((await one(C, `select public.friends() as f`)).f, []);
    assert.deepStrictEqual((await one(D, `select public.friend_bucket('${C}') as b`)).b, []);                  // the switch is still on, the friendship is not
    assert.deepStrictEqual((await one(C, `select public.friend_link() as l`)).l.joined, []);
    assert.strictEqual(await nOf(`public.friendships`), 0);
  };
  assert.strictEqual((await one(E, `select public.friend_end('${C}') as ok`)).ok, true);                       // a stranger "ending" it changes nothing
  assert.strictEqual(await nOf(`public.friendships`), 1);
  assert.strictEqual((await one(D, `select public.friend_end('${C}') as ok`)).ok, true);                       // the person who accepted ends it
  await gone();
  await as(D, `select public.friend_accept('${cLink.token}')`);                                                // friends again
  assert.strictEqual((await one(D, `select public.friends() as f`)).f.length, 1);
  assert.strictEqual((await one(C, `select public.friend_end('${D}') as ok`)).ok, true);                       // the owner of the link ends it
  await gone();
  assert.strictEqual(await nOf(`public.summaries`), 2);                                                        // ending a friendship removes only the friendship
  await as(D, `select public.friend_accept('${cLink.token}')`);                                                // friends again, for the tests below
  await as(E, `select public.friend_accept('${cLink.token}')`);
  assert.deepStrictEqual((await one(C, `select public.friends() as f`)).f.map(f => f.name).sort(), ['Dee', 'Eli']);
  assert.strictEqual((await one(C, `select public.friends() as f`)).f[1].summary, null);                       // a friend who has no summary yet
  await fails(as(D, `select public.friend_profile('${E}')`), /not your friend/);                               // a friend of a friend is a stranger
});

test('4.0: Places shows for the admin and for the accounts that opened the admin\'s wishlist link', async () => {
  const places = async uid => (await one(uid, `select public.my_places() as p`)).p;
  assert.strictEqual(await places(A), true);
  assert.strictEqual(await places(C), false);
  assert.strictEqual(await places(D), false);
  const w = (await one(A, `select public.share_save('wishlist', null, null, null) as s`)).s;
  await as(C, `select public.share_open('${w.token}')`);
  assert.strictEqual(await places(C), true);
  assert.strictEqual(await places(D), false);                                                                  // a friend of someone in the circle is not in it
  const cw = (await one(C, `select public.share_save('wishlist', null, null, null) as s`)).s;                  // another person's wishlist link opens nothing here
  await as(D, `select public.share_open('${cw.token}')`);
  assert.strictEqual(await places(D), false);
  const ab = (await one(A, `select public.share_save('bucket', null, null, null) as s`)).s;                    // nor does the admin's bucket list link
  await as(D, `select public.share_open('${ab.token}')`);
  assert.strictEqual(await places(D), false);
  await as(A, `select public.share_remove('${w.id}', '${C}')`);                                                // taken off the link: no again
  assert.strictEqual(await places(C), false);
});

test('4.0: itinerary swipes: everyone on a trip reads the answers, each writes only their own, and answers go with the place', async () => {
  const sw = (uid, place, answer, who) => as(uid, `insert into public.trip_swipes (trip_id, ${who ? 'user_id, ' : ''}place_id, answer) values ('rome-aaaa', ${who ? `'${who}', ` : ''}'${place}', '${answer}')`);
  const left = async () => (await rowsOf(`select user_id, place_id, answer from public.trip_swipes where trip_id = 'rome-aaaa' order by place_id, answer`)).map(r => `${r.user_id === A ? 'A' : r.user_id === C ? 'C' : 'D'}:${r.place_id}:${r.answer}`);
  await as(A, `select public.trip_save_catalog('rome-aaaa', '[{"id":"colosseum"},{"id":"forum"},{"id":"trevi"}]')`);
  const t = (await one(A, `select public.share_save('trip', 'rome-aaaa', false, false) as s`)).s;             // view only, no bookings
  await as(C, `select public.share_open('${t.token}')`);
  assert.strictEqual((await one(C, `select public.trip_access('rome-aaaa') as a`)).a, 'view');
  await sw(A, 'colosseum', 'n'); await sw(A, 'forum', 'y');
  await sw(C, 'colosseum', 'y');                                                                               // a view-only traveller writes their own answer
  assert.strictEqual(await count(C, 'public.trip_swipes'), 3);                                                 // and reads everyone's
  assert.strictEqual(await count(A, 'public.trip_swipes'), 3);
  // only their own
  assert.strictEqual((await as(C, `update public.trip_swipes set answer = 'y' where user_id = '${A}' returning place_id`)).length, 0);
  assert.strictEqual((await as(C, `delete from public.trip_swipes where user_id = '${A}' returning place_id`)).length, 0);
  await fails(sw(C, 'trevi', 'y', A), /row-level security/);                                                   // not in someone else's name
  await fails(as(C, `update public.trip_swipes set user_id = '${A}', place_id = 'trevi' where user_id = '${C}'`), /row-level security/);
  assert.strictEqual((await as(C, `update public.trip_swipes set answer = 'n' where user_id = '${C}' returning place_id`)).length, 1);
  await as(C, `insert into public.trip_swipes (trip_id, user_id, place_id, answer) values ('rome-aaaa', '${C}', 'colosseum', 'y')
               on conflict (trip_id, user_id, place_id) do update set answer = excluded.answer, updated_at = now()`);   // the way the app saves
  assert.deepStrictEqual(await left(), ['A:colosseum:n', 'C:colosseum:y', 'A:forum:y']);
  await fails(sw(C, 'pantheon', 'y'), /row-level security/);                                                   // only about a place that is in the trip
  await fails(sw(C, 'forum', 'maybe'), /check constraint/);
  // still view only: the trip itself cannot be changed
  await fails(as(C, `select public.trip_save_catalog('rome-aaaa', '[]')`), /not allowed/);
  assert.strictEqual((await as(C, `update public.trip_plans set days = '{}' where trip_id = 'rome-aaaa' returning trip_id`)).length, 0);
  assert.strictEqual((await as(C, `update public.trips set data = '{}' where id = 'rome-aaaa' returning id`)).length, 0);
  // a person who is not on the trip
  assert.strictEqual(await count(E, 'public.trip_swipes'), 0);
  await fails(sw(E, 'forum', 'y'), /row-level security/);
  await fails(as(E, `select public.trip_people('rome-aaaa')`), /not allowed/);
  assert.strictEqual((await one(E, `select public.trip_has_place('rome-aaaa', 'forum') as p`)).p, false);      // not even whether a place is in it
  assert.strictEqual((await one(C, `select public.trip_has_place('rome-aaaa', 'forum') as p`)).p, true);
  assert.strictEqual((await one(C, `select public.trip_has_place('rome-aaaa', 'pantheon') as p`)).p, false);
  // who is on the trip, for anyone on it: names and colours
  const people = (await one(C, `select public.trip_people('rome-aaaa') as p`)).p;
  assert.deepStrictEqual(people.map(p => [p.user_id, p.name]), [[A, 'owner'], [C, 'carl']]);
  assert.deepStrictEqual(Object.keys(people[0]).sort(), ['color', 'name', 'user_id']);
  assert.ok(!JSON.stringify(people).includes('@'));
  assert.strictEqual((await one(A, `select public.trip_people('rome-aaaa') as p`)).p.length, 2);

  // a traveller with "edit" takes a place out: the answers about it go, the others stay
  await as(A, `select public.share_save('trip', 'rome-aaaa', true, null)`);
  await as(D, `select public.share_open('${t.token}')`);
  await sw(D, 'trevi', 'y');
  await as(D, `select public.trip_save_catalog('rome-aaaa', '[{"id":"colosseum"},{"id":"trevi"}]')`);
  assert.deepStrictEqual(await left(), ['A:colosseum:n', 'C:colosseum:y', 'D:trevi:y']);
  await as(A, `update public.trips set data = data || '{"city":"Rome"}', updated_at = now() where id = 'rome-aaaa'`);   // a save that leaves the places alone removes nothing
  await as(A, `update public.trips set data = data - 'catalog' where id = 'rome-aaaa'`);                       // nor does a save with no list of places at all
  assert.strictEqual((await left()).length, 3);
  await as(A, `update public.trips set data = data || '{"catalog":[{"id":"trevi"}]}' where id = 'rome-aaaa'`);   // the owner saving the whole trip without the Colosseum
  assert.deepStrictEqual(await left(), ['D:trevi:y']);

  // taken off the trip: reads and writes nothing; back on it: reads again
  await as(A, `select public.share_remove('${t.id}', '${C}')`);
  assert.strictEqual(await count(C, 'public.trip_swipes'), 0);
  await fails(sw(C, 'trevi', 'n'), /row-level security/);
  await fails(as(C, `select public.trip_people('rome-aaaa')`), /not allowed/);
  await as(C, `select public.share_open('${t.token}')`);
  assert.strictEqual(await count(C, 'public.trip_swipes'), 1);
  await sw(C, 'trevi', 'n');

  // a trip that is deleted takes its answers with it
  await as(C, `insert into public.trips (id, data) values ('bergen-cccc', '{"title":"Bergen","catalog":[{"id":"fish-market"}]}')`);
  const bt = (await one(C, `select public.share_save('trip', 'bergen-cccc', false, false) as s`)).s;
  await as(E, `select public.share_open('${bt.token}')`);
  await as(C, `insert into public.trip_swipes (trip_id, place_id, answer) values ('bergen-cccc', 'fish-market', 'y')`);
  await as(E, `insert into public.trip_swipes (trip_id, place_id, answer) values ('bergen-cccc', 'fish-market', 'n')`);
  assert.strictEqual(await nOf(`public.trip_swipes where trip_id = 'bergen-cccc'`), 2);
  await as(C, `delete from public.trips where id = 'bergen-cccc'`);
  assert.strictEqual(await nOf(`public.trip_swipes where trip_id = 'bergen-cccc'`), 0);
  assert.deepStrictEqual(await left(), ['C:trevi:n', 'D:trevi:y']);                                            // the other trip's answers are untouched
});

// Every row of every table, old and new, as text.
const NEW4 = ['public.friend_links', 'public.friendships', 'public.summaries', 'public.trip_swipes', 'public.site_data'];
const snapshotAll = async where => {
  const s = {};
  for (const t of ALL4.concat(NEW4)) s[t] = JSON.stringify((await db.query(`select * from ${t} x ${where ? where(t) : ''} order by 1, 2`)).rows);
  return s;
};

test('4.0: deleting an account removes that person\'s friend link, friendships, summary and answers, and nothing of anyone else', async () => {
  await as(D, `update public.user_data set objectives = '[{"id":"o1","type":"flights","target":10}]', settings = '{"home":"LGW"}'`);
  const has = async () => [await nOf(`public.friend_links where owner = $1`, [D]), await nOf(`public.friendships where a = $1 or b = $1`, [D]),
    await nOf(`public.summaries where user_id = $1`, [D]), await nOf(`public.trip_swipes where user_id = $1`, [D]), await nOf(`public.user_data where user_id = $1`, [D]), await nOf(`auth.users where id = $1`, [D])];
  assert.deepStrictEqual(await has(), [1, 1, 1, 1, 1, 1]);                                                     // there is something of D in every new table
  // everything that is not D's: the rows of the other people, in every table
  const col = { 'public.friend_links': 'owner', 'public.summaries': 'user_id', 'public.trip_swipes': 'user_id', 'public.profiles': 'user_id', 'public.user_data': 'user_id',
    'public.share_members': 'user_id', 'public.trips': 'owner', 'public.flights': 'owner', 'public.visited_countries': 'owner', 'public.shares': 'owner', 'auth.users': 'id' };
  const others = t => t === 'public.friendships' ? `where x.a <> '${D}' and x.b <> '${D}'` : col[t] ? `where x.${col[t]} <> '${D}'` : '';
  const before = await snapshotAll(others);
  assert.strictEqual(JSON.parse(before['public.friendships']).length, 1);                                      // C and E
  await fails(as(A, `select public.delete_my_account()`), /admin account cannot be deleted/);
  await fails(as(null, `select public.delete_my_account()`), /permission denied/);
  assert.strictEqual((await one(D, `select public.delete_my_account() as ok`)).ok, true);
  assert.deepStrictEqual(await has(), [0, 0, 0, 0, 0, 0]);
  assert.deepStrictEqual(await snapshotAll(others), before);                                                   // nobody else lost or gained a row
  assert.deepStrictEqual((await one(C, `select public.friends() as f`)).f.map(f => f.name), ['Eli']);
  assert.deepStrictEqual((await one(C, `select public.friend_link() as l`)).l.joined.map(j => j.name), ['Eli']);
  assert.deepStrictEqual((await one(C, `select public.trip_people('rome-aaaa') as p`)).p.map(p => p.name), ['owner', 'carl']);
});

test('4.0: with friends, summaries and answers in place, the script runs again and changes no row, old or new', async () => {
  const before = await snapshotAll();
  for (const t of NEW4) assert.ok(JSON.parse(before[t]).length > 0, t);                                        // each new table has rows to lose
  await db.exec(read('../../db/4.0-profile.sql'));
  await db.exec(read('../../db/4.0-profile.sql'));
  assert.deepStrictEqual(await snapshotAll(), before);
  // and the rules are still in force after the second run
  await fails(as(null, `select public.friends()`), /permission denied/);
  await fails(as(C, `select count(*) from public.friendships`), /permission denied/);
  await fails(as(A, `select public.friend_profile('${C}')`), /not your friend/);
  assert.strictEqual((await one(E, `select public.friend_profile('${C}') as p`)).p.summary.countries, 2);
  assert.strictEqual(await count(E, 'public.trip_swipes'), 0);
  assert.strictEqual(await count(C, 'public.trip_swipes'), 1);
});
