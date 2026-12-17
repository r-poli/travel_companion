// Tests for the shared logic in lib.js. Run with:  node --test tests/web
const test = require('node:test');
const assert = require('node:assert');
const L = require('../../lib.js');

test('dates: add, difference, weekday', () => {
  assert.strictEqual(L.addDays('2026-12-30', 3), '2027-01-02');
  assert.strictEqual(L.addDays('2028-02-28', 1), '2028-02-29');
  assert.strictEqual(L.diffDays('2026-12-13', '2027-01-01'), 19);
  assert.strictEqual(L.isoWeekday('2026-12-13'), 7);   // a Sunday
  assert.strictEqual(L.isoWeekday('2026-12-14'), 1);
});
test('main month of a stay', () => {
  assert.strictEqual(L.mainMonth('2027-06-10', 5), 5);
  assert.strictEqual(L.mainMonth('2027-06-28', 10), 6);   // 3 nights in June, 7 in July
  assert.strictEqual(L.mainMonth('nonsense', 3), -1);
});
test('leave days count Monday to Friday, both travel days included', () => {
  assert.strictEqual(L.leaveDays('2027-06-11', 3), 2);    // Fri to Mon
  assert.strictEqual(L.leaveDays('2027-06-07', 4), 5);    // Mon to Fri
  assert.strictEqual(L.leaveDays('2027-06-07', 4, ['2027-06-09']), 4);
});
test('trip fit: from the minimum stay to two nights past the maximum', () => {
  assert.ok(L.fits(3, 7, 3)); assert.ok(L.fits(3, 7, 9)); assert.ok(!L.fits(3, 7, 10)); assert.ok(!L.fits(4, 10, 3));
  // the three old presets still behave as before for typical places
  assert.ok(L.fits(2, 4, 3)); assert.ok(!L.fits(2, 4, 8)); assert.ok(L.fits(6, 16, 14)); assert.ok(!L.fits(3, 6, 14));
  assert.ok(L.fits(6, 16, 25)); assert.ok(L.fits(7, 14, 30)); assert.ok(!L.fits(4, 12, 21));   // long stays: only places that can fill two weeks
});
test('seasonal routes', () => {
  const N = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  assert.ok(L.fliesIn('', 3)); assert.ok(L.fliesIn(undefined, 3));
  assert.ok(L.fliesIn('000111111000', 5)); assert.ok(!L.fliesIn('000111111000', 0));
  assert.strictEqual(L.monthRanges('000111111000', N), 'Apr–Sep');
  assert.strictEqual(L.monthRanges('111000000011', N), 'Nov–Mar');
  assert.strictEqual(L.monthRanges('100000100000', N), 'Jul, Jan');
  assert.strictEqual(L.monthRanges('111111111111', N), '');
});
test('stale snapshots', () => {
  const now = new Date(2026, 11, 13);
  assert.ok(!L.isStale('2026-11', 6, now)); assert.ok(!L.isStale('2026-06-20', 6, now)); assert.ok(L.isStale('2026-01', 6, now));
});
test('shortest order keeps the start and shortens a zig-zag', () => {
  const start = [41.9, 12.5], pts = [[41.93, 12.5], [41.901, 12.5], [41.92, 12.5], [41.91, 12.5]];
  const o = L.shortestOrder(start, pts, null);
  assert.deepStrictEqual(o, [1, 3, 2, 0]);
  assert.ok(L.pathLength(start, o.map(i => pts[i]), null) < L.pathLength(start, pts, null));
  assert.deepStrictEqual(L.shortestOrder(start, [], null), []);
});
test('shortest order takes the end of the day into account', () => {
  const start = [0, 0], end = [0, 0], pts = [[0, 0.03], [0, 0.01], [0, 0.02]];
  const o = L.shortestOrder(start, pts, end), len = L.pathLength(start, o.map(i => pts[i]), end);
  assert.ok(Math.abs(len - L.km([0, 0], [0, 0.06])) < 0.01);   // out and back along one line
});
test('timetable: travel, visits, a lunch break and an afternoon that does not start early', () => {
  const t = L.timetable(9 * 60, [{ id: 'a', travelMin: 15, visitMin: 90, slot: 'am' }, { id: 'b', travelMin: 10, visitMin: 60, slot: 'am' }, { id: 'c', travelMin: 20, visitMin: 120, slot: 'pm' }], 60, 14 * 60);
  assert.deepStrictEqual(t, [{ id: 'a', arrive: 555, leave: 645 }, { id: 'b', arrive: 655, leave: 715 }, { id: 'c', arrive: 860, leave: 980 }]);
  assert.strictEqual(L.hhmm(555), '09:15'); assert.strictEqual(L.minutesOf('09:15'), 555); assert.strictEqual(L.minutesOf('25:00'), null);
});
test('sunset is within a few minutes of published times', () => {
  const near = (date, want) => Math.abs((date.getUTCHours() * 60 + date.getUTCMinutes()) - want) <= 4;
  assert.ok(near(L.sunTimes('2026-06-21', 51.5074, -0.1278).sunset, 20 * 60 + 21), 'London, midsummer');   // 21:21 BST
  assert.ok(near(L.sunTimes('2026-12-21', 41.9028, 12.4964).sunset, 15 * 60 + 42), 'Rome, midwinter');     // 16:42 CET
  assert.ok(near(L.sunTimes('2027-03-20', 35.6762, 139.6503).sunset, 8 * 60 + 53), 'Tokyo, equinox');      // 17:53 JST
  assert.strictEqual(L.sunTimes('2026-06-21', 78.2, 15.6).polar, 'day');
  assert.strictEqual(L.sunTimes('bad', 0, 0), null);
});
test('clock in a named zone, and zone guesses', () => {
  const d = new Date(Date.UTC(2026, 11, 21, 15, 42));
  assert.strictEqual(L.clock(d, 'Europe/Rome'), '16:42');
  assert.strictEqual(L.zoneGuess('Rome, Italy', 12.5), 'Europe/Rome');
  assert.strictEqual(L.zoneGuess('Tenerife, Spain', -16.5), 'Atlantic/Canary');
  assert.strictEqual(L.zoneGuess('Los Angeles, United States', -118.2), 'America/Los_Angeles');
  assert.strictEqual(L.zoneGuess('Somewhere', 3), '');
  assert.ok(L.validZone('Asia/Tokyo')); assert.ok(!L.validZone('Mars/Olympus'));
});
test('checklist due dates', () => {
  const now = new Date(2026, 11, 13);
  assert.strictEqual(L.dueDate('2027-01-10', 30), '2026-12-11');
  assert.strictEqual(L.dueLabel('2026-12-11', now), '2 days late');
  assert.strictEqual(L.dueLabel('2026-12-13', now), 'due today');
  assert.strictEqual(L.dueLabel('2026-12-20', now), 'in 7 days');
  assert.strictEqual(L.dueDate('2027-01-10', undefined), '');
});

test('best months of a city, and the n best months of a country', () => {
  assert.strictEqual(L.bestMonths('223455554322'), '000011110000');
  assert.strictEqual(L.bestMonths('555555555555'), '111111111111');
  assert.strictEqual(L.bestMonths('12345'), '');
  assert.strictEqual(L.topMonths([1, 2, 3, 9, 8, 7, 1, 1, 1, 1, 1, 1], 3), '000111000000');
  assert.strictEqual(L.topMonths([5, 5, 5, 5, 1, 1, 1, 1, 1, 1, 1, 1], 3), '111100000000');   // a tie with the third is kept
  assert.strictEqual(L.topMonths([null, null, null, null, null, null, null, null, null, null, null, null], 3), '');
  assert.strictEqual(L.topMonths([1, 2], 3), '');
});
test('places from pasted text: an assistant answer, a Google export, map links and plain lines', () => {
  const j = L.parsePlaces('Here you go:\n{"places":[{"name":"Buenos Aires","lat":-34.6037,"lon":-58.3816},{"name":"El Calafate","lat":"-50.3379","lng":-72.2648},{"name":"Nowhere","lat":0,"lon":0},{"name":"buenos aires","lat":1,"lon":1},],}');
  assert.deepStrictEqual(j.places, [{ name: 'Buenos Aires', lat: -34.6037, lon: -58.3816 }, { name: 'El Calafate', lat: -50.3379, lon: -72.2648 }]);
  assert.strictEqual(j.skipped, 1);
  const g = L.parsePlaces('{"type":"FeatureCollection","features":[{"geometry":{"coordinates":[-68.303,-54.8019],"type":"Point"},"properties":{"location":{"name":"Ushuaia"}}},{"geometry":{"coordinates":[200,95],"type":"Point"},"properties":{"name":"Off the map"}}]}');
  assert.deepStrictEqual(g.places, [{ name: 'Ushuaia', lat: -54.8019, lon: -68.303 }]); assert.strictEqual(g.skipped, 1);
  const l = L.parsePlaces('El Chalt\u00e9n, -49.3315, -72.8863\n2. Perito Moreno Glacier -50.4967 -73.1377\nno numbers here\nhttps://www.google.com/maps/place/Torres+del+Paine/@-50.9423,-73.4068,10z/data=x\n25 de Mayo (-34.6, -58.4)');
  assert.deepStrictEqual(l.places.map(p => p.name), ['El Chalt\u00e9n', 'Perito Moreno Glacier', 'Torres del Paine', '25 de Mayo']);
  assert.deepStrictEqual(l.places[1], { name: 'Perito Moreno Glacier', lat: -50.4967, lon: -73.1377 }); assert.strictEqual(l.skipped, 1);
  assert.strictEqual(L.parsePlaces(Array.from({ length: 30 }, (x, i) => 'Place ' + i + ', 10.' + i + ', 20').join('\n')).places.length, 20);
  assert.deepStrictEqual(L.parsePlaces('<script>alert(1)</script>'), { places: [], skipped: 1 });
  assert.deepStrictEqual(L.parsePlaces(''), { places: [], skipped: 0 });
});
test('months until the next good month', () => {
  assert.strictEqual(L.monthsUntil('000001111000', 5), 0);
  assert.strictEqual(L.monthsUntil('000001111000', 11), 6);   // December: wait until June
  assert.strictEqual(L.monthsUntil('000000000000', 3), -1);
});
test('a point inside a shape, with a hole and several shapes', () => {
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], hole = [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]];
  assert.strictEqual(L.inPolygon(2, 2, [sq, hole]), true);
  assert.strictEqual(L.inPolygon(5, 5, [sq, hole]), false);
  assert.strictEqual(L.inPolygon(12, 2, [sq]), false);
  const shapes = [{ name: 'A', polygons: [[sq, hole]] }, { name: 'B', polygons: [[[[20, 0], [30, 0], [30, 10], [20, 10], [20, 0]]], [hole]] }];
  assert.strictEqual(L.shapeAt(25, 5, shapes), 'B');
  assert.strictEqual(L.shapeAt(5, 5, shapes), 'B');    // the hole of A is filled by B's second piece
  assert.strictEqual(L.shapeAt(50, 50, shapes), '');
});

// ---------- 4.0: the profile ----------
const CONT = { IT: 'EU', FR: 'EU', GB: 'EU', JP: 'AS', US: 'NA', AR: 'SA', AU: 'OC', KE: 'AF' };
const AP = { LHR: 'GB', FCO: 'IT', NRT: 'JP', JFK: 'US', EZE: 'AR' };
const FL = [
  { date: '2025-03-01', from_code: 'LHR', to_code: 'NRT', distance_km: 9590 },
  { date: '2026-06-14', from_code: 'LHR', to_code: 'FCO', distance_km: 1445.4 },
  { date: '2026-06-20', from_code: 'FCO', to_code: 'LHR', distance_km: 1445.4 },
  { date: '2000-01-01', from_code: 'LHR', to_code: 'JFK', distance_km: 5540 }
];
test('totals: countries, flights, km and continents come from the saved rows', () => {
  assert.deepStrictEqual(L.totals(FL, ['IT', 'JP', 'GB', 'IT', 'zz', null], CONT), { countries: 3, flights: 4, km: 18021, continents: 2 });
  assert.deepStrictEqual(L.totals([], [], CONT), { countries: 0, flights: 0, km: 0, continents: 0 });
  assert.deepStrictEqual(L.totals(null, null, null), { countries: 0, flights: 0, km: 0, continents: 0 });
  assert.deepStrictEqual(L.continentsOf(['AU', 'KE', 'IT'], CONT), ['AF', 'EU', 'OC']);
});
test('merge of a visitor\'s choices: each code once, bad values dropped', () => {
  assert.deepStrictEqual(L.mergeCodes(['IT', 'FR'], ['FR', 'JP', 'it', 7]), ['FR', 'IT', 'JP']);
  assert.deepStrictEqual(L.mergeCodes(null, undefined), []);
});
test('stamps: three-letter code, year of the first dated flight, a fixed tilt', () => {
  const s = L.stamps(['IT', 'JP', 'US', 'KE'], FL, AP);
  assert.deepStrictEqual(s.map(x => x.code + ':' + x.year), ['ITA:2026', 'JPN:2025', 'KEN:null', 'USA:null']);   // a flight with no date gives no year
  s.forEach(x => { assert.ok(x.angle >= -8 && x.angle <= 8); assert.strictEqual(x.angle, L.stampAngle(x.cc)); });
  assert.strictEqual(L.stampAngle('IT'), L.stampAngle('IT'));
  assert.strictEqual(L.iso3('GB'), 'GBR');
  assert.strictEqual(L.firstYears(FL, AP).GB, 2025);
});
test('badges: countries, continents, longest flight, 100 flights', () => {
  const b = L.badges(FL, ['IT', 'JP'], CONT), by = id => b.find(x => x.id === id);
  assert.strictEqual(by('c10').earned, false); assert.strictEqual(by('c10').detail, '2 of 10');
  assert.strictEqual(by('cont-EU').earned, true); assert.strictEqual(by('cont-AF').earned, false);
  assert.strictEqual(by('cont-all').earned, false);
  assert.strictEqual(by('longest').earned, true); assert.match(by('longest').detail, /LHR to NRT, 9,590 km/);
  assert.strictEqual(by('f100').detail, '4 of 100');
  const ten = L.badges([], ['IT', 'FR', 'GB', 'JP', 'US', 'AR', 'AU', 'KE', 'DE', 'ES'], CONT);
  assert.strictEqual(ten.find(x => x.id === 'c10').earned, true);
  assert.strictEqual(ten.find(x => x.id === 'cont-all').earned, true);
  assert.strictEqual(ten.find(x => x.id === 'longest').earned, false);
});
test('objectives: cleaned, at most five, progress calculated', () => {
  const o = L.cleanObjectives([{ id: 'a', type: 'countries', target: 40, by: '2031-06' }, { type: 'continents', target: 99 }, { type: 'bucket', target: 5, year: 2027 },
    { type: 'km', target: 500000 }, { type: 'flights', target: 0 }, { type: 'nonsense', target: 3 }, { type: 'flights', target: 100 }, { type: 'flights', target: 7 }, null]);
  assert.strictEqual(o.length, 5);
  assert.deepStrictEqual(o.map(x => x.type), ['countries', 'continents', 'bucket', 'km', 'flights']);
  assert.strictEqual(o[1].target, 6);
  assert.strictEqual(new Set(o.map(x => x.id)).size, 5);
  assert.deepStrictEqual(L.cleanObjectives('x'), []);
  const d = { flights: FL, visited: ['IT', 'JP', 'GB', 'US'], contOf: CONT, bucket: [{ done: true, doneOn: '2027-03-02' }, { done: true, doneOn: '2026-01-01' }, { done: false, doneOn: '2027-01-01' }, { done: true }] };
  const p = L.objectiveProgress(o[0], d);
  assert.strictEqual(p.value, 4); assert.strictEqual(p.fraction, 0.1); assert.strictEqual(p.done, false);
  assert.strictEqual(p.label, '40 countries by June 2031'); assert.strictEqual(p.text, '4 of 40');
  assert.strictEqual(L.objectiveProgress(o[1], d).value, 3); assert.strictEqual(L.objectiveLabel(o[1]), 'Every continent');
  assert.strictEqual(L.objectiveProgress(o[2], d).value, 1);
  assert.strictEqual(L.objectiveProgress(o[3], d).value, 18021);
  assert.strictEqual(L.objectiveProgress(o[4], d).fraction, 0.04);
  const full = L.objectiveProgress({ id: 'z', type: 'flights', target: 2 }, d);
  assert.strictEqual(full.fraction, 1); assert.strictEqual(full.done, true);
});
test('friends board: highest first, equal figures share a place, then by name', () => {
  const r = L.rankBoard([{ name: 'Bea', countries: 12 }, { name: 'Al', countries: 30 }, { name: 'Cy', countries: 12 }, { name: 'Di', countries: 'x' }], 'countries');
  assert.deepStrictEqual(r.map(x => x.name + ':' + x.rank), ['Al:1', 'Bea:2', 'Cy:2', 'Di:4']);
  assert.deepStrictEqual(L.rankBoard([], 'km'), []);
});
test('"When to go": the coming three months first, unknown season last', () => {
  assert.deepStrictEqual(L.comingMonths(11), [11, 0, 1]);
  const e = [{ id: 'jul', best: '000000100000' }, { id: 'none', best: '' }, { id: 'feb', best: '010000000000' }, { id: 'dec', best: '000000000001' }, { id: 'done', best: '000000000001', done: true }];
  const s = L.seasonSplit(e, 11);
  assert.deepStrictEqual(s.soon.map(x => x.id), ['dec', 'done', 'feb']);
  assert.deepStrictEqual(s.later.map(x => x.id), ['jul']);
  assert.deepStrictEqual(s.unknown.map(x => x.id), ['none']);
  assert.strictEqual(L.nextUp(e, 11).id, 'dec');
  assert.strictEqual(L.nextUp([{ id: 'none', best: '' }], 3), null);
});
test('year in review: that year\'s flights, distance, longest flight and new countries', () => {
  const y = L.yearReview(FL, ['IT', 'JP', 'GB'], AP, 2026);
  assert.strictEqual(y.flights, 2); assert.strictEqual(y.km, 2891); assert.strictEqual(y.longest.to_code, 'FCO');
  assert.deepStrictEqual(y.newCountries, ['IT']);
  assert.deepStrictEqual(L.yearReview(FL, ['IT', 'JP', 'GB'], AP, 2025).newCountries, ['GB', 'JP']);
  assert.deepStrictEqual(L.reviewYears(FL), [2026, 2025]);
});
test('swipe decks: answered cards do not return; a match needs every traveller', () => {
  const cards = [{ key: 'a', best: '000000100000' }, { key: 'b', best: '' }, { key: 'c', best: '100000000000' }];
  assert.deepStrictEqual(L.swipeDeck(cards, { a: 'n' }, 11).map(c => c.key), ['c', 'b']);
  const t = L.tripSwipes(['p1', 'p2', 'p3'], ['u1', 'u2'], { u1: { p1: 'y', p2: 'y' }, u2: { p1: 'y', p2: 'n' } });
  assert.deepStrictEqual(t.matches, ['p1']);
  assert.deepStrictEqual(t.wanted.p2, ['u1']);
  assert.deepStrictEqual(t.unanswered, { u1: 1, u2: 1 });
  assert.deepStrictEqual(L.tripSwipes(['p1'], ['u1'], { u1: { p1: 'y' } }).matches, []);   // alone: a shortlist, not a match
});
test('globe: orthographic projection and great-circle arcs', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' is not ' + b);
  let p = L.ortho(0, 0, 0, 0); near(p.x, 0); near(p.y, 0); assert.strictEqual(p.front, true);
  p = L.ortho(0, 90, 0, 0); near(p.x, 1); near(p.y, 0);
  p = L.ortho(90, 0, 0, 0); near(p.x, 0); near(p.y, 1);
  assert.strictEqual(L.ortho(0, 180, 0, 0).front, false);
  p = L.ortho(51.5, -0.1, 51.5, -0.1); near(p.x, 0); near(p.y, 0);
  assert.strictEqual(L.orthoRing([[170, 0], [180, 5], [175, -5]], 0, 0), null);
  const r = L.orthoRing([[80, 0], [100, 0], [100, 10]], 0, 0);
  assert.strictEqual(r.length, 3); r.forEach(q => assert.ok(q[0] * q[0] + q[1] * q[1] <= 1 + 1e-9));
  near(r[1][0] * r[1][0] + r[1][1] * r[1][1], 1);   // the far-side point sits on the edge
  const arc = L.gcArc([51.47, -0.45], [35.76, 140.39], 32);
  assert.strictEqual(arc.length, 33);
  near(arc[0][0], 51.47); near(arc[32][1], 140.39);
  assert.ok(Math.max.apply(null, arc.map(q => q[0])) > 65);   // London to Tokyo passes far to the north
  let len = 0; for (let i = 1; i < arc.length; i++) len += L.km(arc[i - 1], arc[i]);
  assert.ok(Math.abs(len - L.km([51.47, -0.45], [35.76, 140.39])) < 5);
  assert.strictEqual(L.gcArc([10, 10], [10, 10], 8).length, 2);
});
test('flight time from a distance is rounded and labelled "about"', () => {
  assert.strictEqual(L.aboutFlight(9590), 'about 12h 30m');
  assert.strictEqual(L.aboutFlight(1200), 'about 2h');
  assert.strictEqual(L.aboutFlight(100), 'about 40m');
  assert.strictEqual(L.aboutFlight(0), '');
});
test('limits: a file over 8 MB or a total over 200 MB is refused in one sentence', () => {
  assert.strictEqual(L.fileRefusal(1024, 0), '');
  assert.match(L.fileRefusal(9 * 1024 * 1024, 0), /8 MB at most/);
  assert.match(L.fileRefusal(1024 * 1024, 199.5 * 1024 * 1024), /200 MB/);
  assert.strictEqual(L.fileRefusal(8 * 1024 * 1024, 0), '');
});
