/* Explore, "My list": a person's bucket list with what the app knows about each place.
   For every entry with a country, a pin or a city: the best months, whether now is a good time, safety, cost,
   the UK travel advice link and the flight time from London. A map of the list, and a "When to go" grid.

   The list itself is kept by plan.js (user_data.bucket); this file reads and writes it through window.TCPlan.
   Figures come from window.TripCompass (map.js) and, for a city, from its destination. Shapes come from TCWorld.
   Nothing here calls an outside service, and the map has no tiles.

   An entry:  { id, text, place, done, country, lat, lon, code, stops }
              country = a shape's name; lat/lon = a pin; code = one of the cities. All three are optional.
              stops = further pins of the same entry, [{ lat, lon, country }], for a trip through several places. */
(function () {
'use strict';
var P = window.TCPlan, tc = window.TripCompass, W = window.TCWorld, Lib = window.TCLib;
var $ = function (id) { return document.getElementById(id); };
var tabs = $('ex-tabs'), pane = $('mylist'), month = $('app');
if (!tabs || !pane || !month) return;
if (!P || P.guest || !Lib) return;                       // not signed in: Explore is the month map alone, as before

var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
var SHORT = MONTHS.map(function (m) { return m.slice(0, 3); }), MON = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
var RISK = ['', 'Low risk', 'Moderate-low risk', 'Moderate-high risk', 'Elevated risk', 'Extreme risk'];
// Shape names that are abbreviated in the map data, written out for people.
var FULL = { 'Bosnia and Herz.': 'Bosnia and Herzegovina', 'Central African Rep.': 'Central African Republic', 'Dem. Rep. Congo': 'DR Congo', 'Dominican Rep.': 'Dominican Republic',
  'Eq. Guinea': 'Equatorial Guinea', 'Falkland Is.': 'Falkland Islands', 'Fr. S. Antarctic Lands': 'French Southern Lands', 'N. Cyprus': 'Northern Cyprus', 'S. Sudan': 'South Sudan',
  'Solomon Is.': 'Solomon Islands', 'W. Sahara': 'Western Sahara', 'eSwatini': 'Eswatini', 'Macedonia': 'North Macedonia', 'Turkey': 'Türkiye', 'United States of America': 'United States' };
var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
var show = function (n) { return FULL[n] || n; };
var shapes = W ? W.shapes().filter(function (s) { return s.name !== 'Antarctica'; }) : [];
var isShape = {}; shapes.forEach(function (s) { isShape[s.name] = 1; });
var sort = 'soon', editing = '', pts = [], pinMode = false, map = null, layer = null, pins = null, note = '';

// ---------- what the app knows about one entry ----------
function countryOf(x) { var d = x.code && P.known()[x.code]; return d ? P.countryOf(d) : (isShape[x.country] ? x.country : ''); }
function countries(x) {
  var out = [], add = function (c) { if (c && out.indexOf(c) < 0) out.push(c); };
  add(countryOf(x)); (x.stops || []).forEach(function (s) { add(isShape[s.country] ? s.country : ''); });
  return out;
}
function facts(x) {
  var d = x.code && P.known()[x.code], c = countryOf(x), f = { country: c, city: d ? d.n : '', best: '', wait: -1, safety: null, cost: null, nogo: false, url: '', mins: null };
  if (d) f.best = Lib.bestMonths(d.w);
  else if (c && tc && tc.tourismScore) {
    var v = []; for (var m = 0; m < 12; m++) { var a = tc.tourismScore(c, m, 'sight'), b = tc.tourismScore(c, m, 'beach'); v.push(a == null ? b : b == null ? a : Math.max(a, b)); }
    f.best = Lib.topMonths(v, 3);
  }
  if (f.best) f.wait = Lib.monthsUntil(f.best, new Date().getMonth());
  if (c && tc) {
    f.safety = tc.safety[c] || null; f.cost = tc.costTier ? tc.costTier(c) : null; f.nogo = !!(tc.noTravel && tc.noTravel.has(c)); f.url = (tc.fcdoURL && tc.fcdoURL(c)) || '';
  }
  if (d) f.mins = d.m;
  else if (tc && tc.minutesFromLondon) f.mins = typeof x.lat === 'number' ? tc.minutesFromLondon(x.lat, x.lon) : c ? tc.minutesFromLondon(c) : null;
  // A trip through several countries: the months that are good in every one, and the highest risk and cost.
  f.all = countries(x); f.shared = false;
  if (f.all.length > 1) {
    var parts = f.all.map(function (n) { return facts({ country: n }); });
    var both = parts.reduce(function (a, p) { if (!p.best) return a; if (a === null) return p.best; return a.split('').map(function (ch, i) { return ch === '1' && p.best.charAt(i) === '1' ? '1' : '0'; }).join(''); }, null);
    if (both && both.indexOf('1') >= 0) { f.shared = true; f.best = both; f.wait = Lib.monthsUntil(both, new Date().getMonth()); }
    parts.forEach(function (p) { if (p.safety && (!f.safety || p.safety.l > f.safety.l)) f.safety = p.safety; if (p.cost && (!f.cost || p.cost.idx > f.cost.idx)) f.cost = p.cost; if (p.nogo) f.nogo = true; });
  }
  return f;
}
function dur(m) { var h = Math.floor(m / 60), r = Math.round(m % 60); return h + 'h' + (r ? ' ' + (r < 10 ? '0' : '') + r + 'm' : ''); }
function whereOf(x, f) { return f.all.length > 1 ? f.all.map(show).join(' · ') : f.city ? f.city + ', ' + show(f.country) : f.country ? show(f.country) + (x.place ? ' · ' + x.place : '') : x.place || ''; }
// The same figures in one line, for a list someone shared (plan.js shows it under Sharing).
function line(x) {
  var f = facts(x), out = [];
  if (f.best) out.push('Best in ' + Lib.monthRanges(f.best, SHORT));
  if (f.safety) out.push(RISK[f.safety.l]);
  if (f.cost) out.push(f.cost.label + ' cost');
  if (f.mins != null) out.push('about ' + dur(f.mins) + ' from London');
  return out.join(' · ');
}
function card(x) {
  var f = facts(x), where = whereOf(x, f), h = '<li class="mlcard' + (x.done ? ' done' : '') + '"><label class="mlhead"><input type="checkbox" data-done="' + esc(x.id) + '"' + (x.done ? ' checked' : '') + ' aria-label="Done">'
    + '<span><b>' + esc(x.text) + '</b>' + (where ? '<small>' + esc(where) + '</small>' : '') + '</span></label>';
  if (f.country || f.mins != null) {
    h += '<dl class="mlfacts">';
    if (f.best) h += '<div><dt>Best months</dt><dd>' + esc(Lib.monthRanges(f.best, SHORT) || 'all year') + '</dd></div>'
      + '<div><dt>Now</dt><dd' + (f.wait === 0 ? ' class="good"' : '') + '>' + (f.wait === 0 ? 'A good time to go' : 'Better from ' + MONTHS[(new Date().getMonth() + f.wait) % 12]) + '</dd></div>';
    if (f.safety) h += '<div><dt>Safety</dt><dd>' + RISK[f.safety.l] + ' (' + f.safety.l + ' of 5)</dd></div>';
    if (f.cost) h += '<div><dt>Cost</dt><dd>' + esc(f.cost.label) + '</dd></div>';
    if (f.mins != null) h += '<div><dt>From London</dt><dd>about ' + dur(f.mins) + ' in the air</dd></div>';
    h += '</dl>';
    if (f.all.length > 1) h += '<p class="mlnote">' + (f.shared ? 'Months that are good at every stop' : 'No month is good at every stop: the months are for ' + esc(show(f.all[0]))) + '; the highest risk and cost of the ' + f.all.length + ' countries.</p>'
      + f.all.map(function (n) { return '<p class="mlstop"><b>' + esc(show(n)) + '</b> ' + esc(line({ country: n })) + '</p>'; }).join('');
    if (f.nogo) h += '<p class="mlwarn">The UK government advises against all travel ' + (f.all.length > 1 ? 'to one of these countries.' : 'here.') + '</p>';
    if (f.country && !f.best && !f.safety) h += '<p class="mlnote">The app has no figures for ' + esc(show(f.country)) + ' yet.</p>';
  } else h += '<p class="mlnote">Add a country to see when to go and how far it is.</p>';
  h += '<p class="mlacts">' + (x.done ? '' : '<a href="' + esc(guideLink(x, f, where)) + '">Plan this trip</a>') + (f.url ? '<a href="' + esc(f.url) + '" target="_blank" rel="noopener">UK travel advice</a>' : '')
    + '<button type="button" class="x" data-edit="' + esc(x.id) + '">' + (f.country || f.mins != null ? 'Change' : 'Add a country') + '</button><button type="button" class="x" data-rm="' + esc(x.id) + '">Remove</button></p></li>';
  return h;
}
// Start a trip guide from an entry: its name, where it is, and the first good month go to the trip form.
function guideLink(x, f, where) {
  var q = 'guide/?new=1&name=' + encodeURIComponent(x.text.slice(0, 40)) + '&city=' + encodeURIComponent((where || x.text).slice(0, 60));
  if (f.best && f.wait >= 0) q += '&month=' + (new Date().getMonth() + f.wait) % 12;
  if (x.code && P.known()[x.code]) q += '&dest=' + encodeURIComponent(x.code);
  return q;
}
function ordered(list) {
  var F = {}; list.forEach(function (x) { F[x.id] = facts(x); });
  var big = 1e9, key = { soon: function (f) { return f.wait < 0 ? big : f.wait; }, safety: function (f) { return f.safety ? f.safety.l * 1000 + f.safety.r : big; },
    cost: function (f) { return f.cost ? f.cost.idx : big; }, far: function (f) { return f.mins == null ? big : f.mins; } }[sort];
  return list.slice().sort(function (a, b) { return (a.done ? 1 : 0) - (b.done ? 1 : 0) || key(F[a.id]) - key(F[b.id]); });
}

// ---------- the page ----------
function render() {
  var list = P.bucket(), rows = ordered(list), left = list.filter(function (x) { return !x.done; }).length;
  $('ml-sum').textContent = list.length ? left + ' to do, ' + (list.length - left) + ' done' : '';
  $('ml-list').innerHTML = rows.length ? rows.map(card).join('')
    : '<li class="empty">Your bucket list is empty. Tap a country on the map, or write what you would like to do, and the app shows when to go, how safe it is, what it costs and how far it is.</li>';
  $('ml-sortwrap').hidden = list.length < 2;
  var timed = rows.filter(function (x) { return !x.done && facts(x).best; }), now = new Date().getMonth();
  $('ml-whenwrap').hidden = !timed.length;
  $('ml-when').innerHTML = '<div class="wrow whead"><span></span>' + MON.map(function (m, i) { return '<i' + (i === now ? ' class="now"' : '') + ' title="' + MONTHS[i] + '">' + m + '</i>'; }).join('') + '</div>'
    + timed.map(function (x) { var f = facts(x); return '<div class="wrow"><span>' + esc(x.text) + '</span>' + f.best.split('').map(function (c, i) { return '<i class="' + (c === '1' ? 'on' : '') + (i === now ? ' now' : '') + '" title="' + MONTHS[i] + (c === '1' ? ': a good month' : '') + '"></i>'; }).join('') + '</div>'; }).join('');
  $('ml-msg').textContent = note;
  drawMap();
}
function say(t) { note = t || ''; if ($('ml-msg')) $('ml-msg').textContent = note; }
function resetForm() {
  editing = ''; pts = []; setPinMode(false);
  $('ml-text').value = ''; $('ml-country').value = ''; $('ml-city').value = '';
  $('ml-add').textContent = 'Add to my bucket list'; $('ml-cancel').hidden = true; $('ml-pinnote').textContent = '';
}
function setPinMode(on) {
  pinMode = !!on; $('ml-pin').setAttribute('aria-pressed', String(pinMode)); $('ml-pin').textContent = pinMode ? 'Now tap the map' : (pts.length ? 'Add another pin' : 'Drop a pin on the map');
  $('ml-pin').hidden = !pinMode && pts.length >= 10; $('ml-unpin').hidden = !pts.length;
  pane.classList.toggle('pinning', pinMode);
}
function submit() {
  var text = String($('ml-text').value || '').trim().slice(0, 120), country = $('ml-country').value, code = $('ml-city').value, list = P.bucket().slice();
  if (code && !P.known()[code]) code = '';
  if (!text) text = code ? 'Visit ' + P.known()[code].n : country ? 'Visit ' + show(country) : '';
  if (!text) { say('Write what you would like to do, or choose a country.'); return; }
  var old = editing && list.filter(function (x) { return x.id === editing; })[0];
  if (!old && list.length >= 200) { say('The list is full: remove something first.'); return; }
  var x = old || { id: Math.random().toString(36).slice(2, 10), place: '', done: false };
  x.text = text; x.country = code ? '' : country; x.code = code;
  if (pts.length) { x.lat = pts[0][0]; x.lon = pts[0][1]; } else { delete x.lat; delete x.lon; }
  if (pts.length > 1) x.stops = pts.slice(1).map(function (p) { var s = { lat: p[0], lon: p[1] }; if (p[2]) s.country = p[2]; return s; }); else delete x.stops;
  if (!code && !x.country && pts.length && pts[0][2]) x.country = pts[0][2];
  if (!old) list.push(x);
  var msg = old ? 'Changed.' : 'Added.'; resetForm(); note = msg; P.setBucket(list, msg);
}
function edit(id) {
  var x = P.bucket().filter(function (y) { return y.id === id; })[0]; if (!x) return;
  editing = id; pts = typeof x.lat === 'number' ? [[x.lat, x.lon, '']].concat((x.stops || []).map(function (s) { return [s.lat, s.lon, s.country || '']; })) : []; setPinMode(false);
  $('ml-text').value = x.text; $('ml-city').value = x.code && P.known()[x.code] ? x.code : ''; $('ml-country').value = !$('ml-city').value && isShape[x.country] ? x.country : '';
  $('ml-add').textContent = 'Save the change'; $('ml-cancel').hidden = false; $('ml-pinnote').textContent = pts.length ? 'This entry has ' + (pts.length === 1 ? 'a pin.' : pts.length + ' pins.') : '';
  say(''); $('ml-text').focus(); if ($('ml-form').scrollIntoView) $('ml-form').scrollIntoView({ block: 'center' });
}

// ---------- the map of the list ----------
function drawMap() {
  var L = window.L; if (!L || !shapes.length || pane.hidden || !$('ml-map').offsetWidth) return;   // Leaflet needs a size: wait until Explore is on screen
  var list = P.bucket(), on = {}; list.forEach(function (x) { if (!x.done) countries(x).forEach(function (c) { on[c] = 1; }); });
  if (!map) {
    map = L.map($('ml-map'), { minZoom: 0, maxZoom: 6, zoomSnap: 0.25, attributionControl: false, maxBounds: [[-85, -200], [85, 200]] });
    layer = L.geoJSON(W.geojson(), {
      filter: function (f) { return f.properties.name !== 'Antarctica'; },
      style: function () { return { className: 'lshape', weight: 0.6 }; },
      onEachFeature: function (f, lyr) { var t = document.createElement('span'); t.textContent = show(f.properties.name); lyr.bindTooltip(t, { sticky: true }); lyr.on('click', function (e) { if (!pinMode) offer(f.properties.name, e.latlng); }); }
    }).addTo(map);
    pins = L.layerGroup().addTo(map);
    map.on('click', function (e) {
      if (!pinMode) return;
      var lat = Math.round(e.latlng.lat * 1e4) / 1e4, lon = Math.round(((e.latlng.lng + 540) % 360 - 180) * 1e4) / 1e4;
      var c = Lib.shapeAt(lon, lat, shapes) || Lib.shapeAt(lon + 360, lat, shapes);
      if (pts.length < 10) pts.push([lat, lon, c || '']); setPinMode(false);
      if (c && pts.length === 1 && !$('ml-city').value) $('ml-country').value = c;
      var names = []; pts.forEach(function (p) { if (p[2] && names.indexOf(show(p[2])) < 0) names.push(show(p[2])); });
      $('ml-pinnote').textContent = (pts.length === 1 ? 'Pin set' : pts.length + ' pins set') + (names.length ? ' in ' + names.join(', ') : '') + '. Add another pin for the next stop, or press ' + $('ml-add').textContent + ' to keep ' + (pts.length === 1 ? 'it.' : 'them.');
      drawMap(); $('ml-text').focus();
    });
    map.fitBounds([[-55, -168], [78, 180]]);
  }
  layer.eachLayer(function (l) { var el = l.getElement && l.getElement(); if (el) el.classList.toggle('on', !!on[l.feature.properties.name]); });
  pins.clearLayers();
  var dot = function (lat, lon, label, cls) { var t = document.createElement('span'); t.textContent = label; L.circleMarker([lat, lon], { radius: 6, weight: 2, className: 'lpin' + (cls || '') }).bindTooltip(t).addTo(pins); };
  list.forEach(function (x) {
    var d = x.code && P.known()[x.code];
    if (typeof x.lat === 'number') { dot(x.lat, x.lon, x.text, x.done ? ' done' : ''); (x.stops || []).forEach(function (s) { dot(s.lat, s.lon, x.text, x.done ? ' done' : ''); }); }
    else if (d && tc && tc.cityPoint) { var p = tc.cityPoint(P.countryOf(d)); if (p) dot(p[0], p[1], x.text + ' (' + d.n + ', shown at the country’s main city)', x.done ? ' done' : ''); }
  });
  if (!editing || pts.length) pts.forEach(function (p, i) { dot(p[0], p[1], 'Pin ' + (i + 1), ' fresh'); });
}
function offer(name, at) {
  var box = document.createElement('div'), b = document.createElement('b'), p = document.createElement('p'), btn = document.createElement('button');
  var have = P.bucket().some(function (x) { return countries(x).indexOf(name) >= 0; });
  b.textContent = show(name); p.textContent = have ? 'On your bucket list.' : ''; btn.type = 'button'; btn.className = 'btn'; btn.textContent = have ? 'Add another entry here' : 'Add to my bucket list';
  btn.onclick = function () { map.closePopup(); $('ml-city').value = ''; $('ml-country').value = name; if (!$('ml-text').value) $('ml-text').value = 'Visit ' + show(name); say(''); $('ml-text').focus(); $('ml-text').select(); };
  box.appendChild(b); if (have) box.appendChild(p); box.appendChild(btn);
  window.L.popup().setLatLng(at).setContent(box).openOn(map);
}

// ---------- the two tabs of Explore ----------
function showTab(v) {
  var isList = v !== 'month';
  pane.hidden = !isList; month.hidden = isList;
  Array.prototype.forEach.call(tabs.querySelectorAll('button'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-v') === (isList ? 'list' : 'month'))); });
  if (isList) { render(); if (map) map.invalidateSize(); }
  else if (tc && tc.map) { tc.map.invalidateSize(); }
}

// ---------- start ----------
$('ml-country').innerHTML = '<option value="">No country</option>' + shapes.map(function (s) { return [show(s.name), s.name]; }).sort(function (a, b) { return a[0] < b[0] ? -1 : 1; })
  .map(function (s) { return '<option value="' + esc(s[1]) + '">' + esc(s[0]) + '</option>'; }).join('');
$('ml-city').innerHTML = '<option value="">No city</option>' + P.dests().slice().sort(function (a, b) { return a.n < b.n ? -1 : 1; })
  .map(function (d) { return '<option value="' + esc(d.i) + '">' + esc(d.n + ', ' + d.co) + '</option>'; }).join('');
$('ml-city').onchange = function () { if ($('ml-city').value) $('ml-country').value = ''; };
$('ml-country').onchange = function () { if ($('ml-country').value) $('ml-city').value = ''; };
$('ml-form').addEventListener('submit', function (e) { e.preventDefault(); submit(); });
$('ml-cancel').onclick = function () { resetForm(); say(''); drawMap(); };
$('ml-unpin').onclick = function () { pts = []; setPinMode(false); $('ml-pinnote').textContent = 'Pins removed.'; drawMap(); };
$('ml-pin').onclick = function () { setPinMode(!pinMode); if (pinMode && $('ml-map').scrollIntoView) $('ml-map').scrollIntoView({ block: 'center' }); };
$('ml-sort').onchange = function () { sort = $('ml-sort').value; render(); };
$('ml-list').addEventListener('change', function (e) {
  var c = e.target.closest('[data-done]'); if (!c) return;
  var list = P.bucket().slice(); list.forEach(function (x) { if (x.id === c.getAttribute('data-done')) x.done = c.checked; }); note = ''; P.setBucket(list, '');
});
$('ml-list').addEventListener('click', function (e) {
  var b = e.target.closest('button'); if (!b) return;
  if (b.hasAttribute('data-edit')) edit(b.getAttribute('data-edit'));
  if (b.hasAttribute('data-rm')) { var id = b.getAttribute('data-rm'), x = P.bucket().filter(function (y) { return y.id === id; })[0]; if (!x || !confirm('Remove "' + x.text + '" from your bucket list?')) return; if (editing === id) resetForm(); note = 'Removed.'; P.setBucket(P.bucket().filter(function (y) { return y.id !== id; }), 'Removed.'); }
});
tabs.addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) showTab(b.getAttribute('data-v')); });
tabs.hidden = false;
if ($('home-explore')) $('home-explore').textContent = 'Your bucket list: when to go, how safe, what it costs and how far.';
window.TCMyList = { render: function () { if (!pane.hidden) render(); }, say: say, line: line, shown: function () { showTab(pane.hidden && !month.hidden ? 'month' : 'list'); } };
showTab('list');
if (P.redrawSharing) P.redrawSharing();   // lists shared with this person may have been drawn before this file loaded: add their figures
})();
