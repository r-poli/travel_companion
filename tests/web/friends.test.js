// Tests for the logic behind friends and the friends board (friends.js): what is worked out before anything is shown.
// Run with:  node --test tests/web
const test = require('node:test');
const assert = require('node:assert');
const L = require('../../lib.js');
const mod = require('../../friends.js');
const F = mod && mod._test ? mod : globalThis.TCFriends;   // in a browser the script has already put TCFriends on the page
const T = F._test;

const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

test('friend link: the token is read only from "#friend=<token>"', () => {
  assert.strictEqual(T.tokenOf('#friend=' + TOKEN), TOKEN);
  assert.strictEqual(T.tokenOf('friend=' + TOKEN), TOKEN);
  assert.strictEqual(T.tokenOf('#friends'), '');
  assert.strictEqual(T.tokenOf('#friend='), '');
  assert.strictEqual(T.tokenOf('#friend=short'), '');
  assert.strictEqual(T.tokenOf('#friend=' + TOKEN + '&x=1'), '');
  assert.strictEqual(T.tokenOf('#friend=' + TOKEN.slice(0, 20) + '<script>'), '');
  assert.strictEqual(T.tokenOf('#friend=' + 'a'.repeat(129)), '');
  assert.strictEqual(T.tokenOf(null), '');
  assert.strictEqual(T.isLink('#friend=x'), true);
  assert.strictEqual(T.isLink('#friends'), false);
  assert.strictEqual(T.isLink('#profile'), false);
});

test('friend link: the address keeps the token after the #, so it is never sent to a server', () => {
  const link = T.linkFor('https://example.com/app/', TOKEN);
  assert.strictEqual(link, 'https://example.com/app/profile/#friend=' + TOKEN);
  const u = new URL(link);
  assert.strictEqual(u.search, '');
  assert.strictEqual((u.origin + u.pathname + u.search).indexOf(TOKEN), -1);
  assert.strictEqual(T.tokenOf(u.hash), TOKEN);
  assert.strictEqual(T.linkFor('https://example.com/', 'not a token'), '');
  assert.strictEqual(T.linkFor('https://example.com/', ''), '');
});

test('a colour from the database is used only when it is six hexadecimal digits', () => {
  assert.strictEqual(T.okColor('#0A6C94'), '#0A6C94');
  assert.strictEqual(T.okColor('#abcdef'), '#abcdef');
  assert.strictEqual(T.okColor('red'), '');
  assert.strictEqual(T.okColor('#fff'), '');
  assert.strictEqual(T.okColor('#0A6C94;background:url(x)'), '');
  assert.strictEqual(T.okColor(null), '');
  assert.strictEqual(T.okColor(123456), '');
});

test('names and initials', () => {
  assert.strictEqual(T.cleanName('  Bea   Example '), 'Bea Example');
  assert.strictEqual(T.cleanName(''), 'Someone');
  assert.strictEqual(T.cleanName(null), 'Someone');
  assert.strictEqual(T.cleanName('x'.repeat(100)).length, 60);
  assert.strictEqual(T.initials('Bea Example'), 'BE');
  assert.strictEqual(T.initials('Bea'), 'BE');
  assert.strictEqual(T.initials(''), '?');
  assert.strictEqual(T.esc('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
  assert.strictEqual(T.esc('"a" & \'b\''), '&quot;a&quot; &amp; &#39;b&#39;');
});

test('a summary is checked again on the device: numbers in range, codes that are codes, text cut', () => {
  assert.strictEqual(T.cleanSummary(null), null);
  assert.strictEqual(T.cleanSummary('x'), null);
  assert.strictEqual(T.cleanSummary([]), null);
  const s = T.cleanSummary({ countries: 12, continents: 9, flights: -3, km: 45000.4, countries_year: 'x', flights_year: 4, km_year: Infinity,
    codes: ['ES', 'xx', 5, 'PT'], stamps: [{ cc: 'JP', year: 2024 }, { cc: 'jp', year: 2024 }, { cc: 'BR', year: 12 }, null],
    objectives: [{ label: '20 countries', value: 12, target: 20 }, { label: '', value: 1, target: 2 }, { label: 'x', value: 1, target: 0 }, { label: 'y'.repeat(200), value: -5, target: 3 }],
    home: 'MAD', next: { text: 'not used' }, email: 'never@example.com' });
  assert.strictEqual(s.countries, 12);
  assert.strictEqual(s.continents, 6);
  assert.strictEqual(s.flights, 0);
  assert.strictEqual(s.km, 45000);
  assert.strictEqual(s.countries_year, 0);
  assert.strictEqual(s.flights_year, 4);
  assert.strictEqual(s.km_year, 0);
  assert.deepStrictEqual(s.codes, ['ES', 'PT']);
  assert.deepStrictEqual(s.stamps, [{ cc: 'JP', year: 2024 }, { cc: 'BR', year: null }]);
  assert.strictEqual(s.objectives.length, 2);
  assert.deepStrictEqual(s.objectives[0], { label: '20 countries', value: 12, target: 20 });
  assert.strictEqual(s.objectives[1].label.length, 80);
  assert.strictEqual(s.objectives[1].value, 0);
  assert.strictEqual(s.home, 'MAD');
  assert.strictEqual('email' in s, false);
  assert.strictEqual('next' in s, false);
  assert.strictEqual(T.cleanSummary({ home: 'mad<' }).home, '');
});

test('a friend row: an id is needed; a missing summary stays null', () => {
  assert.strictEqual(T.cleanFriend(null), null);
  assert.strictEqual(T.cleanFriend({ name: 'No id' }), null);
  const f = T.cleanFriend({ user_id: 'u1', name: ' Bea ', color: 'red', summary: null, email: 'never@example.com' });
  assert.deepStrictEqual(f, { user_id: 'u1', name: 'Bea', color: '', summary: null });
});

test('objective bars: a share of the target from 0 to 100', () => {
  assert.strictEqual(T.pct(12, 20), 60);
  assert.strictEqual(T.pct(0, 20), 0);
  assert.strictEqual(T.pct(50, 20), 100);
  assert.strictEqual(T.pct(5, 0), 0);
  assert.strictEqual(T.pct(-5, 20), 0);
});

test('my own row: all-time figures from the profile, this year from the flights (no date = no year)', () => {
  const d = { totals: { countries: 5, continents: 3, flights: 4, km: 9000 },
    flights: [{ date: '2026-03-01', distance_km: 1000 }, { date: '2026-12-31', distance_km: 500.4 }, { date: '2025-05-05', distance_km: 7000 }, { date: '2000-01-01', distance_km: 499.6 }, { date: '', distance_km: 1 }, null] };
  const o = T.ownFigures(d, { countries_year: 2, continents_year: 1 }, 2026);
  assert.deepStrictEqual(o, { countries: 5, continents: 3, flights: 4, km: 9000, countries_year: 2, continents_year: 1, flights_year: 2, km_year: 1500 });
  assert.deepStrictEqual(T.ownFigures(null, null, 2026), { countries: 0, continents: 0, flights: 0, km: 0, countries_year: 0, continents_year: 0, flights_year: 0, km_year: 0 });
  assert.strictEqual(T.ownFigures(d, {}, 2000).flights_year, 0);   // 2000-01-01 means "date not known", never a flight of the year 2000
});

const ME = { user_id: 'me', name: 'Owner', color: '#0A6C94', figures: { countries: 5, flights: 5, km: 18980, km_year: 8430 } };
const FRIENDS = [
  { user_id: 'b', name: 'Bea', color: '#993C1D', summary: { countries: 12, flights: 30, km: 45000, km_year: 6000 } },
  { user_id: 'c', name: 'Cy', color: '', summary: { countries: 5, flights: 30, km: 1000, km_year: 0 } },
  { user_id: 'n', name: 'Nell', color: '', summary: null }];

test('the board: the person and their friends only, in the order of TCLib.rankBoard, ties sharing a place', () => {
  const b = T.board(ME, FRIENDS, 'countries');
  assert.deepStrictEqual(b.rows.map(r => r.rank + ' ' + r.name + ' ' + r.value + (r.me ? ' You' : '')), ['1 Bea 12', '2 Cy 5', '2 Owner 5 You']);
  assert.strictEqual(b.rows.filter(r => r.me).length, 1);
  const plain = L.rankBoard([{ name: 'Owner', countries: 5 }, { name: 'Bea', countries: 12 }, { name: 'Cy', countries: 5 }], 'countries');
  assert.deepStrictEqual(b.rows.map(r => [r.name, r.rank, r.value]), plain.map(r => [r.name, r.rank, r.value]));
  const f = T.board(ME, FRIENDS, 'flights');
  assert.deepStrictEqual(f.rows.map(r => r.rank + ' ' + r.name), ['1 Bea', '1 Cy', '3 Owner']);
  const y = T.board(ME, FRIENDS, 'km_year');
  assert.deepStrictEqual(y.rows.map(r => r.rank + ' ' + r.name + ' ' + r.value), ['1 Owner 8430', '2 Bea 6000', '3 Cy 0']);
});

test('the board: a friend with no summary yet is not ranked; with no friends there is the one row', () => {
  const b = T.board(ME, FRIENDS, 'countries');
  assert.deepStrictEqual(b.none.map(f => f.name), ['Nell']);
  assert.strictEqual(b.rows.some(r => r.name === 'Nell'), false);
  const alone = T.board(ME, [], 'km');
  assert.deepStrictEqual(alone.rows.map(r => [r.rank, r.name, r.value, r.me]), [[1, 'Owner', 18980, true]]);
  assert.deepStrictEqual(alone.none, []);
  assert.strictEqual(T.board({ user_id: 'me', name: 'Owner' }, [], 'km').rows[0].value, 0);
});

test('the board: a row carries nothing but the id, name, colour and the one figure', () => {
  const b = T.board(ME, FRIENDS, 'countries');
  b.rows.forEach(r => assert.deepStrictEqual(Object.keys(r).sort(), ['color', 'countries', 'me', 'name', 'rank', 'user_id', 'value']));
});

test('words: one country, two countries; the line of totals', () => {
  assert.strictEqual(T.unit('countries', 1), 'country');
  assert.strictEqual(T.unit('countries_year', 2), 'countries');
  assert.strictEqual(T.unit('flights', 1), 'flight');
  assert.strictEqual(T.unit('km_year', 1), 'km');
  assert.strictEqual(T.unit('nothing', 1), '');
  assert.strictEqual(T.totalsLine({ countries: 1, flights: 30, km: 45000 }), '1 country · 30 flights · 45,000 km');
  assert.deepStrictEqual(T.KEYS.map(k => k[0]), ['countries', 'continents', 'flights', 'km']);
});

test('"Add to my list": only the fields a list entry has, a new id, not done, never a note', () => {
  const theirs = { id: 'b1', text: '  Japan in   cherry blossom ', place: 'Kyoto', country: 'Japan', first: 'Kyoto', lat: 35.01234567, lon: 135.77, best: '001100000000', done: true,
    note: 'a private note', code: 'KIX', doneOn: '2026-04-01', both: ['Someone else'], stops: [{ name: 'Nara' }], extra: { x: 1 } };
  const e = T.entryFrom(theirs, 'Bea', 'n1');
  assert.deepStrictEqual(e, { id: 'n1', text: 'Japan in cherry blossom', place: 'Kyoto', done: false, country: 'Japan', lat: 35.0123, lon: 135.77, first: 'Kyoto', best: '001100000000', both: ['Bea'] });
  assert.strictEqual('note' in e, false);
  assert.strictEqual(JSON.stringify(e).indexOf('private'), -1);
  const bare = T.entryFrom({ text: 'Iceland', lat: 200, lon: 0, best: 'xx', first: 'Nowhere' }, '', 'n2');
  assert.deepStrictEqual(bare, { id: 'n2', text: 'Iceland', place: '', done: false });
  assert.strictEqual(T.entryFrom({ text: '   ' }, 'Bea', 'n3'), null);
  assert.strictEqual(T.entryFrom(null, 'Bea', 'n4'), null);
  const auto = T.entryFrom({ text: 'Peru' }, 'Bea');
  assert.match(auto.id, /^[a-z0-9]{1,12}$/);
  assert.strictEqual(T.entryFrom({ text: 'x'.repeat(300) }, 'Bea', 'n5').text.length, 120);
});

test('"On your list": the same title, whatever the capitals', () => {
  const list = [{ id: 'a', text: 'Rome' }, null, { id: 'b' }];
  assert.strictEqual(T.onList(list, 'rome'), true);
  assert.strictEqual(T.onList(list, 'ROME'), true);
  assert.strictEqual(T.onList(list, 'Rome and Naples'), false);
  assert.strictEqual(T.onList(null, 'Rome'), false);
});

test('an old database: the missing-function answers are told apart from being offline', () => {
  assert.strictEqual(T.missing({ code: 'PGRST202', message: 'Could not find the function public.friends' }), true);
  assert.strictEqual(T.missing({ code: '42883', message: 'function does not exist' }), true);
  assert.strictEqual(T.missing({ message: 'Could not find the function friend_link' }), true);
  assert.strictEqual(T.missing({ code: '42703', message: 'column user_data.settings does not exist' }), true);
  assert.strictEqual(T.missing({ message: 'Failed to fetch' }), false);
  assert.strictEqual(T.missing({ message: 'not your friend' }), false);
  assert.strictEqual(T.missing(null), false);
});
