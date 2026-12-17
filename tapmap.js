/* Travel Companion: the tap-the-map start. A world map a person taps to tick the countries they have been to,
   with a live count of countries and continents and a list to search (for small countries and for the keyboard).
   Drawn as plain SVG from the country shapes the site already ships: no map tiles, no outside service.
   It keeps nothing itself: the page decides where a tick goes (the account's visited_countries on the profile,
   the device on the visitor's front page).

   Needs, loaded before it: flights/countries.js (window.COUNTRIES), data/world.js + world.js (window.TCWorld), and tc.css.

   var map = TCTapMap.mount(el, {
     visited:  { IT: 1, FR: 1 }              (or ['IT', 'FR'])  the countries ticked at the start
     onToggle: function (code, on) { }       called after each tap or tick, with the two-letter code
   });
   map.set(visited)     show another set (for example to take a tick back when it could not be saved)
   map.visited()        the codes ticked now, sorted
   TCTapMap.count(visited)   { countries, continents } for a set of codes

   Every name shown is set as text, never as markup. */
(function (root) {
'use strict';
var doc = root.document, NS = 'http://www.w3.org/2000/svg';
var CONTS = { AF: 1, AS: 1, EU: 1, NA: 1, OC: 1, SA: 1 };
// The part of the world shown: [label, x, y, width, height] with x = longitude and y = minus latitude.
var VIEWS = [['World', -170, -84, 350, 142], ['Europe', -25, -72, 70, 40], ['Asia', 25, -78, 125, 90], ['Africa', -20, -38, 75, 74],
  ['North America', -170, -84, 120, 79], ['South America', -85, -14, 53, 71], ['Oceania', 110, 2, 70, 50]];
var LIST = null;
function countries() {
  if (!LIST) {
    LIST = { list: [], by: {} };
    String(root.COUNTRIES || '').split('\n').forEach(function (l) { var p = l.split('|'); if (p.length === 3 && /^[A-Z]{2}$/.test(p[0])) { var c = { code: p[0], name: p[1], cont: p[2] }; LIST.list.push(c); LIST.by[c.code] = c; } });
    LIST.list.sort(function (a, b) { return a.name.localeCompare(b.name); });
  }
  return LIST;
}
function asSet(v) {
  var out = {}, C = countries();
  if (Array.isArray(v)) v.forEach(function (c) { if (C.by[c]) out[c] = 1; });
  else if (v && typeof v === 'object') Object.keys(v).forEach(function (c) { if (v[c] && C.by[c]) out[c] = 1; });
  return out;
}
function count(v) {
  var s = asSet(v), C = countries(), conts = {}, n = 0;
  Object.keys(s).forEach(function (c) { n++; if (CONTS[C.by[c].cont]) conts[C.by[c].cont] = 1; });
  return { countries: n, continents: Object.keys(conts).length };
}
function el(tag, cls, text) { var e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function pathOf(polygons) {
  var d = '';
  polygons.forEach(function (rings) { rings.forEach(function (ring) {
    if (!ring || ring.length < 3) return;
    for (var i = 0; i < ring.length; i++) d += (i ? 'L' : 'M') + (Math.round(ring[i][0] * 100) / 100) + ' ' + (Math.round(-ring[i][1] * 100) / 100);
    d += 'Z';
  }); });
  return d;
}

function mount(host, o) {
  o = o || {};
  var C = countries(), W = root.TCWorld, on = asSet(o.visited), query = '', view = 0;
  var box = el('div', 'tc-tapmap'), tally = el('p', 'tc-tapmap-count'), zoom = el('div', 'tc-tapmap-zoom'), svg = doc.createElementNS(NS, 'svg');
  var find = el('label', 'tc-tapmap-find', 'Find a country'), input = el('input'), list = el('ul', 'tc-tapmap-list'), hint = el('p', 'tc-tapmap-hint');
  tally.setAttribute('role', 'status');
  zoom.setAttribute('role', 'group'); zoom.setAttribute('aria-label', 'Part of the world shown');
  VIEWS.forEach(function (v, i) { var b = el('button', '', v[0]); b.type = 'button'; b.setAttribute('data-view', i); b.setAttribute('aria-pressed', String(i === 0)); zoom.appendChild(b); });
  svg.setAttribute('class', 'tc-tapmap-svg'); svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'World map. Tap a country to tick it, tap again to untick it. The list below does the same.');
  var shapes = W && W.shapes ? W.shapes() : [];
  shapes.forEach(function (s) {
    if (s.name === 'Antarctica') return;
    var p = doc.createElementNS(NS, 'path'), t = doc.createElementNS(NS, 'title'), known = !!(s.code && C.by[s.code]);
    p.setAttribute('d', pathOf(s.polygons)); p.setAttribute('class', 'tc-tapmap-c' + (known ? '' : ' no'));
    if (known) p.setAttribute('data-code', s.code);
    t.textContent = known ? C.by[s.code].name : s.name; p.appendChild(t); svg.appendChild(p);
  });
  input.type = 'search'; input.setAttribute('autocomplete', 'off'); input.placeholder = 'Malta'; find.appendChild(input);
  box.appendChild(tally); if (shapes.length) { box.appendChild(zoom); box.appendChild(svg); } box.appendChild(find); box.appendChild(list); box.appendChild(hint);
  host.textContent = ''; host.appendChild(box);

  function frame() {
    var v = VIEWS[view]; svg.setAttribute('viewBox', v[1] + ' ' + v[2] + ' ' + v[3] + ' ' + v[4]);
    Array.prototype.forEach.call(zoom.querySelectorAll('button'), function (b, i) { b.setAttribute('aria-pressed', String(i === view)); });
  }
  function paint() {
    var n = count(on);
    tally.textContent = '';
    tally.appendChild(el('b', '', String(n.countries))); tally.appendChild(doc.createTextNode(n.countries === 1 ? ' country · ' : ' countries · '));
    tally.appendChild(el('b', '', String(n.continents))); tally.appendChild(doc.createTextNode(n.continents === 1 ? ' continent' : ' continents'));
    Array.prototype.forEach.call(svg.querySelectorAll('path[data-code]'), function (p) { p.setAttribute('class', 'tc-tapmap-c' + (on[p.getAttribute('data-code')] ? ' on' : '')); });
    rows();
  }
  function rows() {
    var q = query.trim().toLowerCase(), all = C.list.filter(function (c) { return q ? c.name.toLowerCase().indexOf(q) >= 0 : on[c.code]; }), shown = all.slice(0, q ? 12 : 400);
    list.textContent = '';
    shown.forEach(function (c) {
      var li = el('li'), lab = el('label'), box = el('input');
      box.type = 'checkbox'; box.checked = !!on[c.code]; box.setAttribute('data-code', c.code);
      lab.appendChild(box); lab.appendChild(el('span', '', c.name)); li.appendChild(lab); list.appendChild(li);
    });
    hint.textContent = q ? (all.length ? (all.length > shown.length ? 'Showing the first ' + shown.length + '. Type more of the name.' : '') : 'No country matches.')
      : (all.length ? 'These are the countries you ticked. Type a name above to find another.' : 'Small countries are easier to find by name: type one above.');
    hint.hidden = !hint.textContent;
  }
  function toggle(code, want) {
    if (!C.by[code]) return;
    var now = typeof want === 'boolean' ? want : !on[code]; if (now === !!on[code]) return;
    if (now) on[code] = 1; else delete on[code];
    paint();
    if (typeof o.onToggle === 'function') o.onToggle(code, now);
  }
  svg.addEventListener('click', function (e) { var p = e.target && e.target.closest ? e.target.closest('path[data-code]') : null; if (p) toggle(p.getAttribute('data-code')); });
  zoom.addEventListener('click', function (e) { var b = e.target && e.target.closest ? e.target.closest('button[data-view]') : null; if (b) { view = +b.getAttribute('data-view') || 0; frame(); } });
  list.addEventListener('change', function (e) { var c = e.target; if (c && c.getAttribute && c.getAttribute('data-code')) { var keep = c.getAttribute('data-code'); toggle(keep, c.checked); var again = list.querySelector('input[data-code="' + keep + '"]'); try { (again || input).focus(); } catch (x) { } } });
  input.addEventListener('input', function () { query = input.value; rows(); });
  frame(); paint();
  return { set: function (v) { on = asSet(v); paint(); }, visited: function () { return Object.keys(on).sort(); } };
}

root.TCTapMap = { mount: mount, count: count };
})(typeof self !== 'undefined' ? self : this);
