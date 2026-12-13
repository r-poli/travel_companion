// Tests for world.js: the country shapes, and the table that joins them to the list in flights/countries.js.
// Run with:  node --test tests/web
const test = require('node:test');
const assert = require('node:assert');
globalThis.window = globalThis;                      // the two data files write to window
require('../../data/world.js');
require('../../flights/countries.js');
const W = require('../../world.js');
const L = require('../../lib.js');

const list = String(globalThis.COUNTRIES).split('\n').map(l => l.split('|')).filter(p => p.length === 3 && /^[A-Z]{2}$/.test(p[0])).map(p => ({ code: p[0], name: p[1] }));
const shapes = W.decode(globalThis.TC_WORLD);

test('the shapes decode: 177 countries, each with at least one closed ring', () => {
  assert.strictEqual(shapes.length, 177);
  shapes.forEach(s => { assert.ok(s.name, 'a shape without a name'); assert.ok(s.polygons.length >= 1, s.name); s.polygons.forEach(p => p.forEach(r => assert.ok(r.length >= 4, s.name))); });
});
test('every shape is a country of the list, or knowingly not one', () => {
  const codes = new Set(list.map(c => c.code));
  shapes.forEach(s => {
    const code = W.codeOf(s.name, list);
    if (W.NO_CODE.includes(s.name)) assert.strictEqual(code, '', s.name);
    else assert.ok(codes.has(code), s.name + ' has no country in the list');
  });
});
test('every country of the list has a shape, or is one of the small ones that the map does not draw', () => {
  const drawn = new Set(shapes.map(s => W.codeOf(s.name, list)));
  const missing = list.filter(c => !drawn.has(c.code)).map(c => c.code).sort();
  assert.deepStrictEqual(missing, ['AD', 'AG', 'BB', 'BH', 'CV', 'DM', 'FM', 'GD', 'KI', 'KM', 'KN', 'LC', 'LI', 'MC', 'MH', 'MT', 'MU', 'MV', 'NR', 'PW', 'SC', 'SG', 'SM', 'ST', 'TO', 'TV', 'VA', 'VC', 'WS']);
});
test('a ring that crosses the 180th meridian is continuous', () => {
  shapes.forEach(s => s.polygons.forEach(p => p.forEach(r => { for (let i = 1; i < r.length; i++) assert.ok(Math.abs(r[i][0] - r[i - 1][0]) <= 180, s.name); })));
});
test('a pin finds its country', () => {
  const at = (lat, lon) => L.shapeAt(lon, lat, shapes) || L.shapeAt(lon + 360, lat, shapes);
  assert.strictEqual(at(41.9, 12.5), 'Italy');
  assert.strictEqual(at(-10.9, -50.7), 'Brazil');
  assert.strictEqual(at(35.7, 139.7), 'Japan');
  assert.strictEqual(at(66.0, -172.0), 'Russia');      // east of the 180th meridian
  assert.strictEqual(at(0, -30), '');                   // the Atlantic
});
