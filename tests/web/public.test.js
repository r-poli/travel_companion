// What the public files must not carry. Since 4.0 the admin's staff-travel prices live in a private row of the
// database (db/4.0-profile.sql), so the list of destinations that every visitor downloads has no price and no tax.
//
//   node --test tests/web/public.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const file = fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'destinations.js'), 'utf8');
const MARK = 'window.TC_DESTINATIONS = ';
const list = JSON.parse(file.slice(file.indexOf(MARK) + MARK.length, file.lastIndexOf(']') + 1));

test('the list of destinations is still whole', () => {
  assert.ok(file.includes(MARK));
  assert.strictEqual(list.length, 200);
  for (const d of list) assert.ok(/^[A-Z0-9]{3}$/.test(d.i) && d.n && d.co && d.ap && d.lo >= 1 && d.hi >= d.lo && d.m > 0, 'a destination lost a field: ' + d.i);
});

test('no destination carries a stay price (a) or a tax (t)', () => {
  const bad = list.filter(d => 'a' in d || 't' in d).map(d => d.i);
  assert.deepStrictEqual(bad, []);
  assert.ok(!/"a":|"t":/.test(file));
});

test('the file has no pound sign', () => {
  assert.ok(!file.includes('£'));
});

// The main page and its scripts are public too. The admin's planner may format a figure that comes from the private
// row ('£' + n in plan.js) and label a field ("£ a night"): that is code, and it holds no amount. What must not be
// there is an amount of money written out: a pound sign, in any spelling, followed by a digit.
const AMOUNT = /(?:£|&pound;|&#163;|&#xa3;|\\u00a3|\\xa3)\s*\d/i;
test('no public page or script of the main page has an amount of money written in it', () => {
  for (const name of ['index.html', 'plan.js', 'map.js', 'mylist.js', 'data/destinations.js']) {
    const lines = fs.readFileSync(path.join(__dirname, '..', '..', name), 'utf8').split('\n');
    const bad = lines.map((l, i) => { const m = AMOUNT.exec(l); return m ? name + ':' + (i + 1) + ': ' + l.slice(Math.max(0, m.index - 30), m.index + 30) : ''; }).filter(Boolean);
    assert.deepStrictEqual(bad, []);
  }
});
test('the check itself tells an amount from the code that formats one', () => {
  assert.ok(AMOUNT.test('rates (£8 domestic)') && AMOUNT.test('&pound; 15') && AMOUNT.test("'\\u00a3102'"));
  assert.ok(!AMOUNT.test("return '£' + Math.round(n)") && !AMOUNT.test('Stay, £ a night'));
});
