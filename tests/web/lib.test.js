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
