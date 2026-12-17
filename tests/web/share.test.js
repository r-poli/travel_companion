// Tests for the logic behind the pictures to share (share.js): what a picture holds, before anything is drawn.
// Run with:  node --test tests/web
const test = require('node:test');
const assert = require('node:assert');
const mod = require('../../share.js');
const S = mod && mod._test ? mod : globalThis.TCShare;   // in a browser the script has already put TCShare on the page
const T = S._test;

const AP = { LHR: 'GB', NRT: 'JP', SIN: 'SG', FCO: 'IT', JFK: 'US', CPT: 'ZA', LIS: 'PT' };
const CONT = { GB: 'EU', JP: 'AS', SG: 'AS', IT: 'EU', US: 'NA', ZA: 'AF', PT: 'EU' };
const AT = { LHR: [51.47, -0.46], NRT: [35.78, 140.39], SIN: [1.36, 103.99], FCO: [41.81, 12.23], JFK: [40.64, -73.78], CPT: [-33.97, 18.6], LIS: [38.78, -9.13] };
const fl = (date, a, b, km) => ({ date, from_code: a, to_code: b, from_lat: AT[a][0], from_lon: AT[a][1], to_lat: AT[b][0], to_lon: AT[b][1], distance_km: km,
  airline: 'Made-up Air', notes: 'a private note', cabin: 'economy' });
const FLIGHTS = [fl('2026-03-02', 'LHR', 'NRT', 9560), fl('2026-03-09', 'NRT', 'SIN', 5360), fl('2026-03-16', 'SIN', 'LHR', 10880), fl('2026-06-14', 'LHR', 'FCO', 1440),
  fl('2025-05-01', 'LHR', 'JFK', 5540), fl('2025-05-09', 'JFK', 'LHR', 5540), fl('2025-11-20', 'LHR', 'CPT', 9670), fl('2000-01-01', 'LHR', 'LIS', 1560)];
const DATA = { name: 'Al Example', home: { code: 'LHR', lat: 51.47, lon: -0.46 }, flights: FLIGHTS, visited: ['GB', 'JP', 'SG', 'IT', 'US', 'ZA'], email: 'al@example.com' };
const ENV = { apCountry: AP, contOf: CONT, today: '2026-12-17' };
const M = () => T.model(DATA, ENV);

test('share: numbers are grouped in threes', () => {
  assert.strictEqual(T.fmt(0), '0');
  assert.strictEqual(T.fmt(999), '999');
  assert.strictEqual(T.fmt(1000), '1,000');
  assert.strictEqual(T.fmt(49550.4), '49,550');
  assert.strictEqual(T.fmt(1234567), '1,234,567');
  assert.strictEqual(T.fmt('nonsense'), '0');
});
test('share: visited countries come as a list or as an object', () => {
  assert.deepStrictEqual(T.codesOf(['IT', 'FR', 'IT', 'xx', 7]), ['FR', 'IT']);
  assert.deepStrictEqual(T.codesOf({ IT: 1, FR: true, DE: 0 }), ['FR', 'IT']);
  assert.deepStrictEqual(T.codesOf(null), []);
  assert.deepStrictEqual(T.codesOf('IT'), []);
});
test('share: the home city is read from an object or a pair, and refused when it is not a place', () => {
  assert.deepStrictEqual(T.homeOf({ code: 'LHR', lat: 51.47, lon: -0.46 }), [51.47, -0.46]);
  assert.deepStrictEqual(T.homeOf([51.47, -0.46]), [51.47, -0.46]);
  assert.deepStrictEqual(T.homeOf({ lat: '51.47', lon: '-0.46' }), [51.47, -0.46]);
  assert.strictEqual(T.homeOf({ lat: 120, lon: 0 }), null);
  assert.strictEqual(T.homeOf({ code: 'LHR' }), null);
  assert.strictEqual(T.homeOf(null), null);
  assert.strictEqual(T.homeOf('London'), null);
});
test('share: a year is on offer when it is over, or from 1 December', () => {
  assert.deepStrictEqual(T.offeredYears([2026, 2025, 2024], '2026-12-01'), [2026, 2025, 2024]);
  assert.deepStrictEqual(T.offeredYears([2026, 2025, 2024], '2026-11-30'), [2025, 2024]);
  assert.deepStrictEqual(T.offeredYears([2024, 2027, 2025], '2026-12-17'), [2025, 2024]);   // a flight booked for next year is not a year yet
  assert.deepStrictEqual(T.offeredYears([], '2026-12-17'), []);
});
test('share: each route is one arc, whichever way it was flown', () => {
  const arcs = T.arcsOf(FLIGHTS);
  assert.strictEqual(arcs.length, 7);   // LHR to JFK and back is one
  assert.deepStrictEqual(arcs[0], [[51.47, -0.46], [35.78, 140.39]]);
  assert.deepStrictEqual(T.arcsOf([{ from_code: 'LHR', to_code: 'NRT' }, { from_lat: 1, from_lon: 2, to_lat: 1, to_lon: 2 }, { from_lat: 95, from_lon: 0, to_lat: 0, to_lon: 0 }]), []);
  assert.deepStrictEqual(T.arcsOf(null), []);
});
test('share: the globe faces the middle of the airports and the home city', () => {
  assert.deepStrictEqual(T.centreOf([51.47, -0.46], []), [51.47, -0.46]);
  assert.deepStrictEqual(T.centreOf([78, 15], []), [60, 15]);   // never so far north that the rest of the world is hidden
  assert.deepStrictEqual(T.centreOf(null, [[[0, 10], [0, 30]]]), [0, 20]);
  assert.deepStrictEqual(T.centreOf([0, 0], [[[0, 0], [0, 40]], [[0, 40], [0, 0]]]), [0, 20]);   // each place counts once
  assert.deepStrictEqual(T.centreOf([10, 20], [[[0, 0], [0, 180]]]), [10, 20]);
  assert.strictEqual(T.centreOf(null, []), null);
  assert.strictEqual(T.middle([[0, 0], [0, 180]]), null);
  assert.deepStrictEqual(T.middle([[10, 20]]), [10, 20]);
});
test('share: the model takes only what a picture needs', () => {
  const m = M();
  assert.strictEqual(m.name, 'Al Example');
  assert.deepStrictEqual(m.home, [51.47, -0.46]);
  assert.strictEqual(m.flights.length, 8);
  assert.deepStrictEqual(m.visited, ['GB', 'IT', 'JP', 'SG', 'US', 'ZA']);
  assert.deepStrictEqual(m.years, [2026, 2025]);
  assert.strictEqual(m.year, 2026);
  assert.strictEqual(m.empty, false);
  assert.strictEqual(m.email, undefined);
  assert.strictEqual(T.model({ flights: FLIGHTS, year: 2025 }, ENV).year, 2025);
  assert.strictEqual(T.model({ flights: FLIGHTS, year: 1999 }, ENV).year, 2026);   // a year that is not on offer falls back to the latest
  assert.deepStrictEqual(T.model({ flights: FLIGHTS }, { today: '2026-06-01' }).years, [2025]);
});
test('share: missing or odd data gives an empty model, not an error', () => {
  [undefined, null, {}, { flights: 'x', visited: 3, home: 'x', name: 7 }, { flights: [null, 5], visited: {} }].forEach((d) => {
    const m = T.model(d, ENV);
    assert.strictEqual(m.empty, true);
    assert.strictEqual(m.name, '');
    assert.strictEqual(m.home, null);
    assert.deepStrictEqual(m.years, []);
    assert.strictEqual(m.year, null);
  });
  assert.strictEqual(T.model({ visited: ['IT'] }, ENV).empty, false);
  assert.strictEqual(T.model({ flights: [fl('2000-01-01', 'LHR', 'LIS', 1560)] }, ENV).empty, false);
  assert.strictEqual(T.model({ name: '  Al \n Example  ' }, ENV).name, 'Al Example');
  assert.strictEqual(T.model({ name: 'x'.repeat(200) }, ENV).name.length, 60);
});
test('share: one year in figures', () => {
  const f = T.yearFacts(M(), 2026);
  assert.strictEqual(f.flights, 4);
  assert.strictEqual(f.km, 27240);
  assert.deepStrictEqual(f.countries, ['GB', 'IT', 'JP', 'SG']);
  assert.strictEqual(f.continents, 2);
  assert.deepStrictEqual(f.newCountries, ['IT', 'JP', 'SG']);
  assert.deepStrictEqual(f.longest, { from: 'SIN', to: 'LHR', km: 10880 });
  const g = T.yearFacts(M(), 2025);
  assert.strictEqual(g.flights, 3);
  assert.strictEqual(g.km, 20750);
  assert.deepStrictEqual(g.countries, ['GB', 'US', 'ZA']);
  assert.strictEqual(g.continents, 3);
  assert.deepStrictEqual(g.newCountries, ['GB', 'US', 'ZA']);
  assert.deepStrictEqual(g.longest, { from: 'LHR', to: 'CPT', km: 9670 });
});
test('share: without the airport list a year has no country figures', () => {
  const f = T.yearFacts(T.model(DATA, { today: '2026-12-17' }), 2026);
  assert.strictEqual(f.countries, null);
  assert.strictEqual(f.continents, null);
  assert.deepStrictEqual(f.newCountries, []);
  assert.strictEqual(f.flights, 4);
  const p = T.plan('year', T.model(DATA, { today: '2026-12-17' }), {});
  assert.deepStrictEqual(p.cells.map((c) => c.label), ['flights', 'km flown', 'new countries', 'longest: 10,880 km']);
  assert.deepStrictEqual(p.visited, ['GB', 'IT', 'JP', 'SG', 'US', 'ZA']);   // the globe then shows every visited country
});
test('share: the map picture holds the three totals and the latest stamps', () => {
  const p = T.plan('map', M(), {});
  assert.strictEqual(p.kind, 'map');
  assert.strictEqual(p.title, 'My map');
  assert.deepStrictEqual(p.cells, [{ value: '6', label: 'countries' }, { value: '8', label: 'flights' }, { value: '49,550', label: 'km flown' }]);
  assert.strictEqual(p.arcs.length, 7);
  assert.deepStrictEqual(p.visited, ['GB', 'IT', 'JP', 'SG', 'US', 'ZA']);
  assert.deepStrictEqual(p.centre, T.centreOf([51.47, -0.46], p.arcs));
  assert.ok(p.centre[0] > 20 && p.centre[0] <= 60 && p.centre[1] > 0 && p.centre[1] < 60, 'between London, Tokyo, New York and Cape Town');
  assert.strictEqual(p.stamps.length, 5);
  assert.deepStrictEqual(p.stamps.map((s) => s.code + ' ' + s.year), ['ITA 2026', 'JPN 2026', 'SGP 2026', 'GBR 2025', 'USA 2025']);
  p.stamps.forEach((s) => assert.ok(s.angle >= -8 && s.angle <= 8));
  assert.strictEqual(p.wordmark, 'Travel Companion');
});
test('share: the year picture holds that year only', () => {
  const p = T.plan('year', M(), { year: 2025 });
  assert.strictEqual(p.year, 2025);
  assert.strictEqual(p.title, 'My 2025');
  assert.deepStrictEqual(p.cells, [{ value: '3', label: 'flights' }, { value: '20,750', label: 'km flown' }, { value: '3', label: 'countries' }, { value: '3', label: 'new countries' },
    { value: '3', label: 'continents' }, { value: 'LHR\u2013CPT', label: 'longest: 9,670 km' }]);
  assert.strictEqual(p.arcs.length, 2);   // London to New York (once) and London to Cape Town
  assert.deepStrictEqual(p.visited, ['GB', 'US', 'ZA']);
  assert.deepStrictEqual(p.stamps.map((s) => s.code), ['GBR', 'USA', 'ZAF']);
  assert.strictEqual(T.plan('year', M(), {}).year, 2026);
  assert.strictEqual(T.plan('year', M(), { year: 1999 }).year, 2026);
});
test('share: one of something is written in the singular', () => {
  const p = T.plan('map', T.model({ flights: [fl('2025-05-01', 'LHR', 'JFK', 5540)], visited: ['US'] }, ENV), {});
  assert.deepStrictEqual(p.cells.map((c) => c.value + ' ' + c.label), ['1 country', '1 flight', '5,540 km flown']);
  const y = T.plan('year', T.model({ flights: [fl('2025-05-01', 'LHR', 'JFK', 5540)], visited: ['US'] }, ENV), {});
  assert.deepStrictEqual(y.cells.map((c) => c.value + ' ' + c.label), ['1 flight', '5,540 km flown', '2 countries', '1 new country', '2 continents', 'LHR\u2013JFK longest: 5,540 km']);
});
test('share: the name is on a picture only when it is asked for', () => {
  ['map', 'year'].forEach((kind) => {
    const off = T.texts(T.plan(kind, M(), {}));
    assert.ok(off.every((t) => t.indexOf('Al Example') < 0 && t.indexOf('Example') < 0), kind + ' without the tick');
    assert.ok(T.texts(T.plan(kind, M(), { showName: 'yes' })).every((t) => t.indexOf('Example') < 0), kind + ': only true switches it on');
    const on = T.texts(T.plan(kind, M(), { showName: true }));
    assert.strictEqual(on[0], 'Al Example');
    assert.strictEqual(on.filter((t) => t.indexOf('Al Example') >= 0).length, 1);
  });
  assert.strictEqual(T.plan('map', T.model({ visited: ['IT'] }, ENV), { showName: true }).named, false);   // no name, nothing to show
});
test('share: nothing personal beyond the figures is written', () => {
  ['map', 'year'].forEach((kind) => {
    const all = T.texts(T.plan(kind, M(), { showName: true, site: 'travel.example' })).join(' | ');
    assert.doesNotMatch(all, /@/);                       // no email address
    assert.doesNotMatch(all, /\d{4}-\d{2}-\d{2}/);       // no date of a flight
    assert.doesNotMatch(all, /private note|Made-up Air|economy/);
    assert.match(all, /Travel Companion/);
    assert.match(all, /travel\.example/);
  });
  assert.ok(T.texts(T.plan('map', M(), {})).indexOf('') < 0, 'no empty string is written');
});
test('share: every string of a plan is listed, in order', () => {
  const t = T.texts(T.plan('map', M(), { site: 'travel.example' }));
  assert.deepStrictEqual(t, ['Where I have been', 'My map', '6', 'countries', '8', 'flights', '49,550', 'km flown', 'Latest stamps',
    'ITA', '2026', 'JPN', '2026', 'SGP', '2026', 'GBR', '2025', 'USA', '2025', 'Travel Companion', 'travel.example']);
  const none = T.texts(T.plan('map', T.model({ flights: [fl('2000-01-01', 'LHR', 'LIS', 1560)] }, ENV), {}));
  assert.deepStrictEqual(none, ['Where I have been', 'My map', '0', 'countries', '1', 'flight', '1,560', 'km flown', 'Travel Companion']);
});
test('share: everything has its place inside the picture, and nothing overlaps', () => {
  [['map', 3, 5], ['map', 3, 0], ['map', 3, 1], ['year', 6, 5], ['year', 6, 0], ['year', 4, 0], ['year', 5, 3], ['year', 2, 0]].forEach(([kind, cells, stamps]) => {
    const b = T.layout(kind, cells, stamps), tag = kind + ' ' + cells + ' ' + stamps;
    assert.strictEqual(b.w, 1080); assert.strictEqual(b.h, 1920);
    assert.strictEqual(b.cells.length, cells); assert.strictEqual(b.stamps.length, stamps);
    assert.ok(b.kicker.y < b.title.y - b.title.size * 0.75, tag + ': the kicker is above the title');
    assert.ok(b.globe.cy - b.globe.r > b.title.y + 30, tag + ': the globe is below the title');
    assert.ok(b.globe.cx - b.globe.r >= b.pad && b.globe.cx + b.globe.r <= b.w - b.pad, tag + ': the globe is inside the margins');
    let low = b.globe.cy + b.globe.r;
    const figures = Math.max.apply(null, b.cells.map((c) => c.y + c.h));
    b.cells.forEach((c, i) => {
      assert.ok(c.x >= b.pad && c.x + c.w <= b.w - b.pad + 0.5, tag + ': cell ' + i + ' is inside the margins');
      assert.ok(c.y >= b.globe.cy + b.globe.r + 30, tag + ': cell ' + i + ' is below the globe');
      b.cells.forEach((d, j) => { if (j > i) assert.ok(c.x + c.w <= d.x || d.x + d.w <= c.x || c.y + c.h <= d.y || d.y + d.h <= c.y, tag + ': cells ' + i + ' and ' + j + ' do not overlap'); });
      low = Math.max(low, c.y + c.h);
    });
    b.stamps.forEach((s, i) => {
      assert.ok(s.cx - s.r >= b.pad && s.cx + s.r <= b.w - b.pad, tag + ': stamp ' + i + ' is inside the margins');
      assert.ok(s.cy - s.r >= figures + 40, tag + ': stamp ' + i + ' is below the figures');
      assert.ok(s.cy + s.r <= b.foot.line - 30, tag + ': stamp ' + i + ' is above the foot');
      if (i) assert.ok(s.cx - s.r > b.stamps[i - 1].cx + b.stamps[i - 1].r, tag + ': stamps do not touch');
      low = Math.max(low, s.cy + s.r);
    });
    if (stamps) assert.ok(b.stampsLabel.y > Math.max.apply(null, b.cells.map((c) => c.y + c.h)) && b.stampsLabel.y < b.stamps[0].cy - b.stamps[0].r, tag + ': the stamps have their label above them');
    assert.ok(low <= b.foot.line - 30, tag + ': everything ends above the foot');
    assert.ok(b.foot.y > b.foot.line + 32 && b.foot.y <= b.h - 60, tag + ': the foot is inside the picture');
    assert.ok(b.kicker.size >= 32 && b.cells.every((c) => c.label >= 32), tag + ': no type smaller than 11 px on a phone');
  });
});
test('share: the file is named after what it shows, and described in words', () => {
  assert.strictEqual(T.fileName('map', null), 'travel-companion-map.png');
  assert.strictEqual(T.fileName('year', 2026), 'travel-companion-2026.png');
  assert.strictEqual(T.fileName('year', null), 'travel-companion-map.png');
  assert.strictEqual(T.describe(T.plan('map', M(), { showName: true })), 'Picture of my map: 6 countries, 8 flights, 49,550 km flown.');
  assert.match(T.describe(T.plan('year', M(), {})), /^Picture of 2026: 4 flights, 27,240 km flown, 4 countries, 3 new countries, 2 continents, SIN\u2013LHR longest: 10,880 km\.$/);
});
test('share: the public surface', () => {
  assert.deepStrictEqual(S.kinds.map((k) => k.id), ['map', 'year']);
  ['open', 'draw', 'ready', 'close'].forEach((n) => assert.strictEqual(typeof S[n], 'function'));
  assert.strictEqual(T.W, 1080); assert.strictEqual(T.H, 1920);
  assert.match(T.EMPTY, /^Add a flight or a country/);
});
