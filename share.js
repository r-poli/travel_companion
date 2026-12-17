/* Travel Companion: pictures to share. A person's map, or one of their years, as a picture of 1080 x 1920 (the shape of a
   phone story). The picture is drawn on a <canvas> on the device and then handed to the phone's share sheet or saved as a
   file. Nothing is uploaded, no request of any kind is made, and no public page is created.

   A page needs, in this order: vendor/fonts/fonts.css, share.css, lib.js, flights/airports.js (optional: without it the
   year picture has no country figures and stamps carry no year), flights/countries.js, data/world.js, world.js, globe.js, share.js.

   TCShare.open(data)                      opens the dialog: the picture, "My map" or "My year", the year, "Show my name"
                                           (off until ticked), Share (where the device can share a file) and Save picture.
   TCShare.draw(canvas, kind, data, opts)  draws one picture now. kind: 'map' | 'year'. opts: { showName: false, year, site }.
                                           Returns { kind, year, texts: [every string written on the picture], plan, centre }.
   TCShare.ready(text)                     a promise that ends when the site's fonts are loaded (or after 1.5 s, whichever is first)
   TCShare.kinds                           [{ id: 'map', label: 'My map' }, { id: 'year', label: 'My year' }]

   data (every field may be missing; anything else in the object is ignored and never drawn):
     name     'Al'                                   drawn only with showName
     home     { lat, lon } or [lat, lon] or null     marked with a dot; the globe faces the middle of it and the airports flown to
     flights  rows as the flight log stores them: { date 'YYYY-MM-DD' ('2000-01-01' = not known), from_code, to_code,
              from_lat, from_lon, to_lat, to_lon, distance_km }. Dates, airlines and notes are never drawn.
     visited  ['IT', 'FR'] or { IT: 1, FR: 1 }       two-letter country codes
     year     2026                                   the year to open on (default: the latest year on offer)
     site     'example.org'                          the address in small type at the foot (default: the page's own address)
     apCountry { LHR: 'GB' }, contOf { GB: 'EU' }    only for a page without flights/airports.js or flights/countries.js

   A year is on offer when it has a dated flight and is over, or is this year from 1 December.
   The pictures show: the globe, figures, country stamps (three-letter codes), the site's name and address.
   They never show an email address, a trip, a booking, a bucket list, a date of a flight or a note. */
(function (root) {
'use strict';
var L = root.TCLib || (typeof module !== 'undefined' && module.exports && typeof require === 'function' ? require('./lib.js') : null);
var W = 1080, H = 1920, PAD = 80;
var C = { navy: '#0E1B2E', ink: '#F2F5F9', muted: '#A9B6C6', signal: '#E0A233', globe: '#132540', line: '#22344F' };
var DISPLAY = '"Barlow Condensed", "Arial Narrow", sans-serif', BODY = '"IBM Plex Sans", system-ui, -apple-system, "Segoe UI", sans-serif', MONO = '"IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace';
var KINDS = [{ id: 'map', label: 'My map' }, { id: 'year', label: 'My year' }];
var EMPTY = 'Add a flight or a country you have visited first. Then you can share a picture.';

// ---------- logic that needs no page ----------
function fin(v) { return typeof v === 'number' && isFinite(v); }
function fmt(n) { return String(Math.round(fin(+n) ? +n : 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
function plural(n, one, many) { return n === 1 ? one : many; }
function point(lat, lon) { lat = typeof lat === 'string' && lat !== '' ? +lat : lat; lon = typeof lon === 'string' && lon !== '' ? +lon : lon; return fin(lat) && fin(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null; }
function homeOf(h) { if (!h) return null; return Array.isArray(h) ? point(h[0], h[1]) : typeof h === 'object' ? (Array.isArray(h.at) ? point(h.at[0], h.at[1]) : point(h.lat, h.lon)) : null; }
function codesOf(v) { return L.uniqCodes(Array.isArray(v) ? v : v && typeof v === 'object' ? Object.keys(v).filter(function (k) { return v[k]; }) : []); }
function todayIso() { var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }
// The years a year picture is offered for: every past year with a dated flight, and this year from 1 December. Latest first.
function offeredYears(years, today) {
  var y = +String(today || '').slice(0, 4), m = +String(today || '').slice(5, 7);
  return (years || []).filter(function (x) { return x < y || (x === y && m === 12); }).sort(function (a, b) { return b - a; });
}
// Every route once, whichever way it was flown: [[[lat, lon], [lat, lon]], ...]. A flight without positions is left out.
function arcsOf(flights) {
  var seen = {}, out = [];
  (flights || []).forEach(function (f) {
    var a = point(f.from_lat, f.from_lon), b = point(f.to_lat, f.to_lon); if (!a || !b || (a[0] === b[0] && a[1] === b[1])) return;
    var k = [a.join(','), b.join(',')].sort().join('|'); if (seen[k]) return;
    seen[k] = 1; out.push([a, b]);
  });
  return out;
}
// The middle of some points on the globe: [lat, lon], or null when there are none or they cancel out.
function middle(points) {
  var x = 0, y = 0, z = 0, R = Math.PI / 180;
  (points || []).forEach(function (p) { var f = p[0] * R, l = p[1] * R; x += Math.cos(f) * Math.cos(l); y += Math.cos(f) * Math.sin(l); z += Math.sin(f); });
  var len = Math.sqrt(x * x + y * y + z * z); if (!(points || []).length || len < 1e-6) return null;
  return [Math.round(Math.atan2(z, Math.sqrt(x * x + y * y)) / R * 100) / 100, Math.round(Math.atan2(y, x) / R * 100) / 100];
}
// Where the globe is centred. A picture cannot be turned, so it faces the middle of the airports flown to and the home city,
// each counted once; with no flight, the home city; with neither, null (the page then looks at the countries).
function centreOf(home, arcs) {
  var seen = {}, pts = [];
  [].concat.apply(home ? [home] : [], arcs || []).forEach(function (q) { var k = q.join(','); if (!seen[k]) { seen[k] = 1; pts.push(q); } });
  var c = middle(pts) || home;
  return c ? [Math.max(-60, Math.min(60, c[0])), c[1]] : null;
}
// What the pictures are made from. env: { apCountry, contOf, today 'YYYY-MM-DD' } (the page fills it in from its lists).
function model(data, env) {
  data = data && typeof data === 'object' ? data : {}; env = env || {};
  var flights = (Array.isArray(data.flights) ? data.flights : []).filter(function (f) { return f && typeof f === 'object'; });
  var visited = codesOf(data.visited), years = offeredYears(L.reviewYears(flights), env.today || todayIso());
  var want = Math.round(+data.year), name = typeof data.name === 'string' ? data.name.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
  return { _m: 1, name: name, home: homeOf(data.home), flights: flights, visited: visited, years: years, year: years.indexOf(want) >= 0 ? want : (years[0] || null),
    site: typeof data.site === 'string' ? data.site.trim().slice(0, 60) : '', apCountry: env.apCountry || data.apCountry || {}, contOf: env.contOf || data.contOf || {},
    empty: !flights.length && !visited.length };
}
// One year: what yearReview gives, plus the countries and continents that year's flights touched (null when the airports are not known).
function yearFacts(m, year) {
  var r = L.yearReview(m.flights, m.visited, m.apCountry, year), seen = {}, known = false;
  m.flights.forEach(function (f) {
    if (L.flightYear(f) !== year) return;
    [f.from_code, f.to_code].forEach(function (a) { var c = m.apCountry[a]; if (typeof c === 'string' && /^[A-Z]{2}$/.test(c)) { seen[c] = 1; known = true; } });
  });
  var codes = Object.keys(seen).sort(), lf = r.longest;
  return { year: year, flights: r.flights, km: r.km, countries: known ? codes : null, continents: known ? L.continentsOf(codes, m.contOf).length : null, newCountries: r.newCountries,
    longest: lf ? { from: String(lf.from_code || '').slice(0, 4), to: String(lf.to_code || '').slice(0, 4), km: Math.round(lf.distance_km) } : null };
}
function stampsFor(m, only) {
  return L.stamps(only || m.visited, m.flights, m.apCountry).slice(0, 5).map(function (s) { return { code: s.code, year: s.year, angle: s.angle }; });
}
// Everything one picture holds, before a single pixel: its words, its figures, what the globe shows.
// o: { showName, year, site }. The name is in the plan only when showName is true.
function plan(kind, m, o) {
  o = o || {};
  var named = o.showName === true && !!m.name, site = String(o.site || m.site || '').slice(0, 60), p;
  if (kind === 'year') {
    var year = m.years.indexOf(+o.year) >= 0 ? +o.year : m.year, f = yearFacts(m, year), mine = m.flights.filter(function (x) { return L.flightYear(x) === year; });
    var cells = [{ value: fmt(f.flights), label: plural(f.flights, 'flight', 'flights') }, { value: fmt(f.km), label: 'km flown' }];
    if (f.countries) cells.push({ value: fmt(f.countries.length), label: plural(f.countries.length, 'country', 'countries') });
    cells.push({ value: fmt(f.newCountries.length), label: plural(f.newCountries.length, 'new country', 'new countries') });
    if (f.continents !== null) cells.push({ value: fmt(f.continents), label: plural(f.continents, 'continent', 'continents') });
    if (f.longest) cells.push({ value: f.longest.from + '\u2013' + f.longest.to, label: 'longest: ' + fmt(f.longest.km) + ' km' });
    p = { kind: 'year', year: year, kicker: named ? m.name : 'My year in travel', title: 'My ' + year, cells: cells,
      stampsLabel: 'New stamps', stamps: f.newCountries.length ? stampsFor(m, f.newCountries) : [], visited: f.countries || m.visited, arcs: arcsOf(mine) };
  } else {
    var t = L.totals(m.flights, m.visited, m.contOf);
    p = { kind: 'map', year: null, kicker: named ? m.name : 'Where I have been', title: 'My map',
      cells: [{ value: fmt(t.countries), label: plural(t.countries, 'country', 'countries') }, { value: fmt(t.flights), label: plural(t.flights, 'flight', 'flights') }, { value: fmt(t.km), label: 'km flown' }],
      stampsLabel: 'Latest stamps', stamps: stampsFor(m), visited: m.visited, arcs: arcsOf(m.flights) };
  }
  p.named = named; p.home = m.home; p.centre = centreOf(m.home, p.arcs); p.wordmark = 'Travel Companion'; p.site = site;
  return p;
}
// Every string a plan writes on the picture, in order.
function texts(p) {
  var out = [p.kicker, p.title];
  p.cells.forEach(function (c) { out.push(c.value, c.label); });
  if (p.stamps.length) { out.push(p.stampsLabel); p.stamps.forEach(function (s) { out.push(s.code); if (s.year) out.push(String(s.year)); }); }
  out.push(p.wordmark); if (p.site) out.push(p.site);
  return out;
}
// Where things go, in pixels of the 1080 x 1920 picture. cells and stamps: how many there are.
function layout(kind, cells, stamps) {
  var inner = W - 2 * PAD, b = { w: W, h: H, pad: PAD, kicker: { x: PAD, y: 168, size: 46 }, title: { x: PAD, y: 318, size: 150 }, cells: [], stamps: [], foot: { line: 1776, y: 1842 } };
  var i, n = Math.max(0, Math.min(6, cells | 0)), s = Math.max(0, Math.min(5, stamps | 0)), top;
  if (kind === 'year') {
    var y0 = s ? 960 : 1110;   // with no stamps the globe takes their room
    b.globe = s ? { cx: W / 2, cy: 640, r: 258 } : { cx: W / 2, cy: 712, r: 330 };
    for (i = 0; i < n; i++) b.cells.push({ x: PAD + (i % 2) * (inner / 2), y: y0 + Math.floor(i / 2) * 168, w: inner / 2 - 24, h: 150, size: 88, label: 34 });
    top = y0 + Math.ceil(n / 2) * 168;
  } else {
    var y1 = s ? 1290 : 1400;
    b.globe = s ? { cx: W / 2, cy: 800, r: 420 } : { cx: W / 2, cy: 850, r: 450 };
    for (i = 0; i < n; i++) b.cells.push({ x: PAD + i * (inner / 3), y: y1, w: inner / 3 - 20, h: 170, size: 100, label: 36 });
    top = y1 + 170;
  }
  // the stamps sit in the middle of what is left above the foot
  var r = 72, room = b.foot.line - top, cy = top + Math.max(r + 62, Math.round((room + 46) / 2)), gap = 36;
  b.stampsLabel = { x: PAD, y: cy - r - 26, size: 34 };
  for (i = 0; i < s; i++) b.stamps.push({ cx: PAD + r + i * (2 * r + gap), cy: cy, r: r });
  return b;
}
function fileName(kind, year) { return kind === 'year' && year ? 'travel-companion-' + year + '.png' : 'travel-companion-map.png'; }
// One sentence for people who cannot see the picture.
function describe(p) {
  return (p.kind === 'year' ? 'Picture of ' + p.year + ': ' : 'Picture of my map: ') + p.cells.map(function (c) { return c.value + ' ' + c.label; }).join(', ') + '.';
}

// ---------- the page's lists ----------
var lists = null;
function env() {
  if (lists) return lists;
  var ap = {}, cont = {};
  try { String(root.AIRPORTS || '').split('\n').forEach(function (l) { var p = l.split('|'); if (p.length >= 4 && /^[A-Z]{2}$/.test(p[3])) ap[p[0]] = p[3]; }); } catch (e) { }
  try { String(root.COUNTRIES || '').split('\n').forEach(function (l) { var p = l.trim().split('|'); if (p.length >= 3 && /^[A-Z]{2}$/.test(p[0])) cont[p[0]] = p[2]; }); } catch (e) { }
  var has = function (o) { for (var k in o) return true; return false; };
  lists = { apCountry: has(ap) ? ap : null, contOf: has(cont) ? cont : null };
  return lists;
}
function modelOf(data) { return data && data._m === 1 ? data : model(data, env()); }
function siteOf() {
  try { var h = root.location.host; return !h || /^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(h) ? '' : h; } catch (e) { return ''; }
}

// ---------- drawing ----------
function spaced(ctx, v) { try { if ('letterSpacing' in ctx) ctx.letterSpacing = v; } catch (e) { } }
// Writes one line, made smaller until it fits the width. Returns the size used.
function write(ctx, text, x, y, o) {
  var size = o.size, min = o.min || 32;
  ctx.textAlign = o.align || 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = o.color;
  spaced(ctx, o.spacing ? (o.spacing * size).toFixed(1) + 'px' : '0px');
  ctx.font = o.weight + ' ' + size + 'px ' + o.family;
  while (o.max && size > min && ctx.measureText(text).width > o.max) { size -= 2; ctx.font = o.weight + ' ' + size + 'px ' + o.family; spaced(ctx, o.spacing ? (o.spacing * size).toFixed(1) + 'px' : '0px'); }
  if (o.max && ctx.measureText(text).width > o.max) { while (text.length > 2 && ctx.measureText(text + '\u2026').width > o.max) text = text.slice(0, -1); text += '\u2026'; }
  ctx.fillText(text, x, y);
  spaced(ctx, '0px');
  return size;
}
function stamp(ctx, s, box) {
  ctx.save();
  ctx.translate(box.cx, box.cy); ctx.rotate(s.angle * Math.PI / 180);
  ctx.strokeStyle = C.ink; ctx.globalAlpha = 0.85; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.arc(0, 0, box.r - 3, 0, 2 * Math.PI); ctx.stroke();
  ctx.lineWidth = 2; ctx.setLineDash([7, 7]);
  ctx.beginPath(); ctx.arc(0, 0, box.r - 13, 0, 2 * Math.PI); ctx.stroke(); ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  write(ctx, s.code, 0, s.year ? 4 : 15, { size: 42, min: 32, weight: 600, family: MONO, color: C.ink, align: 'center', max: 2 * box.r - 40 });
  if (s.year) write(ctx, String(s.year), 0, 40, { size: 32, weight: 500, family: MONO, color: C.muted, align: 'center' });
  ctx.restore();
}
// With no home city and no flight, the globe faces the middle of the visited countries (the largest piece of each:
// a country can come as several shapes, with islands far away).
function landCentre(visited) {
  var on = {}, big = {}, pts = [];
  visited.forEach(function (c) { on[c] = 1; });
  try {
    root.TCWorld.shapes().forEach(function (s) {
      if (!on[s.code]) return;
      s.polygons.forEach(function (rings) { if (!big[s.code] || rings[0].length > big[s.code].length) big[s.code] = rings[0]; });
    });
    Object.keys(big).forEach(function (k) { var m = middle(big[k].map(function (q) { return [q[1], q[0]]; })); if (m) pts.push(m); });
  } catch (e) { }
  return centreOf(null, pts.map(function (q) { return [q, q]; }));
}
function draw(canvas, kind, data, opts) {
  var m = modelOf(data), o = opts || {};
  kind = kind === 'year' && m.years.length ? 'year' : 'map';
  var p = plan(kind, m, { showName: o.showName === true, year: o.year, site: typeof o.site === 'string' ? o.site : (m.site || siteOf()) });
  var b = layout(kind, p.cells.length, p.stamps.length), said = texts(p);
  canvas.width = W; canvas.height = H;
  var ctx = canvas.getContext('2d'); if (!ctx) return { kind: kind, year: p.year, texts: said, plan: p };
  ctx.fillStyle = C.navy; ctx.fillRect(0, 0, W, H);
  // the heading
  write(ctx, p.kicker.toUpperCase(), b.kicker.x, b.kicker.y, { size: b.kicker.size, min: 34, weight: 600, family: DISPLAY, color: p.named ? C.ink : C.muted, spacing: 0.08, max: W - 2 * PAD });
  write(ctx, p.title.toUpperCase(), b.title.x, b.title.y, { size: b.title.size, weight: 600, family: DISPLAY, color: C.ink, spacing: 0.02, max: W - 2 * PAD });
  // the globe
  var c = p.centre || landCentre(p.visited) || [20, 0], on = {};
  p.visited.forEach(function (k) { on[k] = 1; });
  if (root.TCGlobe) root.TCGlobe.draw(ctx, { cx: b.globe.cx, cy: b.globe.cy, r: b.globe.r, lat0: c[0], lon0: c[1], visited: on, arcs: p.arcs, next: null, home: p.home, progress: 1,
    colors: { sea: C.globe, line: C.line, land: C.globe, on: C.ink, arc: C.signal, dot: C.signal } });
  // the figures
  p.cells.forEach(function (cell, i) {
    var box = b.cells[i]; if (!box) return;
    write(ctx, cell.value, box.x, box.y + box.size, { size: box.size, min: 44, weight: 600, family: MONO, color: C.ink, max: box.w });
    write(ctx, cell.label.toUpperCase(), box.x, box.y + box.size + 52, { size: box.label, min: 32, weight: 500, family: BODY, color: C.muted, spacing: 0.06, max: box.w });
  });
  // the stamps
  if (p.stamps.length) {
    write(ctx, p.stampsLabel.toUpperCase(), b.stampsLabel.x, b.stampsLabel.y, { size: b.stampsLabel.size, weight: 500, family: BODY, color: C.muted, spacing: 0.06 });
    p.stamps.forEach(function (s, i) { if (b.stamps[i]) stamp(ctx, s, b.stamps[i]); });
  }
  // the foot: the site's name, and its address so whoever gets the picture can find it
  ctx.fillStyle = C.line; ctx.fillRect(PAD, b.foot.line, W - 2 * PAD, 3);
  ctx.fillStyle = C.signal; ctx.fillRect(PAD, b.foot.line, 96, 3);
  write(ctx, p.wordmark.toUpperCase(), PAD, b.foot.y, { size: 44, weight: 600, family: DISPLAY, color: C.ink, spacing: 0.08 });
  if (p.site) write(ctx, p.site, W - PAD, b.foot.y, { size: 32, weight: 400, family: BODY, color: C.muted, align: 'right', max: 480 });
  return { kind: kind, year: p.year, texts: said, plan: p, centre: c };
}
// The fonts are the site's own files. Drawing never waits for them longer than 1.5 s.
function ready(text) {
  var doc = root.document, t = String(text || '') + ' ABC abc 0123456789,\u2013';
  return new Promise(function (done) {
    var timer = setTimeout(done, 1500), end = function () { clearTimeout(timer); done(); };
    try {
      if (!doc || !doc.fonts || !doc.fonts.load) return end();
      Promise.all(['600 100px "Barlow Condensed"', '400 32px "IBM Plex Sans"', '500 36px "IBM Plex Sans"', '500 32px "IBM Plex Mono"', '600 100px "IBM Plex Mono"'].map(function (f) { return doc.fonts.load(f, t); })).then(end, end);
    } catch (e) { end(); }
  });
}

// ---------- the dialog ----------
var NS = 'http://www.w3.org/2000/svg', live = null;
function el(tag, cls, text) { var n = root.document.createElement(tag); if (cls) n.className = cls; if (text !== undefined && text !== null) n.textContent = String(text); return n; }   // textContent: nothing is ever read as HTML
function cross() {
  var s = root.document.createElementNS(NS, 'svg'), p = root.document.createElementNS(NS, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', '22'); s.setAttribute('height', '22'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('focusable', 'false');
  p.setAttribute('d', 'M6 6l12 12M18 6L6 18'); p.setAttribute('fill', 'none'); p.setAttribute('stroke', 'currentColor'); p.setAttribute('stroke-width', '1.8'); p.setAttribute('stroke-linecap', 'round');
  s.appendChild(p); return s;
}
function canShareFile() {
  try {
    var nav = root.navigator; if (!nav || !nav.share || !nav.canShare || typeof root.File !== 'function') return false;
    return !!nav.canShare({ files: [new root.File([new root.Blob(['x'], { type: 'image/png' })], 'picture.png', { type: 'image/png' })] });
  } catch (e) { return false; }
}
function close() {
  if (!live) return;
  var s = live; live = null;
  root.document.removeEventListener('keydown', s.onKey, true);
  if (s.back.parentNode) s.back.parentNode.removeChild(s.back);
  root.document.documentElement.classList.remove('tcs-open');
  try { if (s.from && s.from.focus && root.document.contains(s.from)) s.from.focus(); } catch (e) { }
}
function open(data) {
  var doc = root.document; if (!doc || !doc.body) return null;
  close();
  var m = modelOf(data), s = { from: doc.activeElement, kind: 'map', year: m.year, showName: false, blob: null, turn: 0 };
  var back = el('div', 'tcs-back'), panel = el('div', 'tcs-panel'), head = el('div', 'tcs-head'), title = el('h2', 'tcs-title', 'Share a picture'), x = el('button', 'tcs-x');
  title.id = 'tcs-title'; x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.appendChild(cross());
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-labelledby', 'tcs-title'); panel.tabIndex = -1;
  head.appendChild(title); head.appendChild(x); panel.appendChild(head); back.appendChild(panel);
  s.back = back; s.panel = panel;

  if (m.empty) {
    var say = el('p', 'tcs-text', EMPTY), row0 = el('div', 'tcs-row'), ok = el('button', 'tcs-btn', 'Close');
    say.id = 'tcs-empty'; panel.setAttribute('aria-describedby', 'tcs-empty'); ok.type = 'button'; ok.addEventListener('click', close);
    row0.appendChild(ok); panel.appendChild(say); panel.appendChild(row0);
  } else {
    var body = el('div', 'tcs-body'), side = el('div', 'tcs-side'), canvas = el('canvas', 'tcs-pic'), status = el('p', 'tcs-status');
    canvas.width = W; canvas.height = H; canvas.setAttribute('role', 'img');
    status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    body.appendChild(canvas); body.appendChild(side); panel.appendChild(body);
    // which picture
    var yearField = null, yearSel = null;
    if (m.years.length) {
      var seg = el('div', 'tcs-seg'); seg.setAttribute('role', 'radiogroup'); seg.setAttribute('aria-label', 'Which picture');
      KINDS.forEach(function (k) {
        var lab = el('label', 'tcs-opt'), inp = el('input'), sp = el('span', '', k.label);
        inp.type = 'radio'; inp.name = 'tcs-kind'; inp.value = k.id; inp.checked = k.id === s.kind;
        inp.addEventListener('change', function () { if (inp.checked) { s.kind = k.id; paint(); } });
        lab.appendChild(inp); lab.appendChild(sp); seg.appendChild(lab);
      });
      side.appendChild(seg);
      if (m.years.length > 1) {
        yearField = el('div', 'tcs-field'); var yl = el('label', '', 'Year'); yearSel = el('select'); yearSel.id = 'tcs-year'; yl.htmlFor = 'tcs-year';
        m.years.forEach(function (y) { var op = el('option', '', y); op.value = String(y); if (y === s.year) op.selected = true; yearSel.appendChild(op); });
        yearSel.addEventListener('change', function () { s.year = +yearSel.value; paint(); });
        yearField.appendChild(yl); yearField.appendChild(yearSel); side.appendChild(yearField);
      }
    }
    if (m.name) {
      var cl = el('label', 'tcs-check'), cb = el('input'), ct = el('span');
      cb.type = 'checkbox'; cb.id = 'tcs-name'; cb.checked = false;
      ct.appendChild(doc.createTextNode('Show my name ')); ct.appendChild(el('span', 'tcs-muted', '(' + m.name + ')'));
      cb.addEventListener('change', function () { s.showName = cb.checked; paint(); });
      cl.appendChild(cb); cl.appendChild(ct); side.appendChild(cl);
    }
    side.appendChild(el('p', 'tcs-note', 'The picture is made on this device. Nothing is uploaded.'));
    var row = el('div', 'tcs-row'), share = null, save = el('button', 'tcs-btn', 'Save picture');
    if (canShareFile()) { share = el('button', 'tcs-btn tcs-main', 'Share'); share.type = 'button'; share.id = 'tcs-share'; row.appendChild(share); } else save.className = 'tcs-btn tcs-main';
    save.type = 'button'; save.id = 'tcs-save'; row.appendChild(save); side.appendChild(row); side.appendChild(status);

    var busy = function (on) { save.disabled = on; if (share) share.disabled = on; };
    var paint = function () {
      var turn = ++s.turn; s.blob = null; busy(true); status.textContent = '';
      if (yearField) yearField.hidden = s.kind !== 'year';
      ready(m.name).then(function () {
        if (live !== s || turn !== s.turn) return;
        var r = draw(canvas, s.kind, m, { showName: s.showName, year: s.year });
        s.name = fileName(r.kind, r.year); canvas.setAttribute('aria-label', describe(r.plan));
        try { canvas.toBlob(function (bl) { if (live !== s || turn !== s.turn) return; s.blob = bl; busy(false); if (!bl) status.textContent = 'The picture could not be made on this device.'; }, 'image/png'); }
        catch (e) { busy(false); status.textContent = 'The picture could not be made on this device.'; }
      });
    };
    save.addEventListener('click', function () {
      if (!s.blob) return;
      var url = root.URL.createObjectURL(s.blob), a = el('a'); a.href = url; a.download = s.name; a.hidden = true;
      panel.appendChild(a); a.click(); panel.removeChild(a);
      setTimeout(function () { try { root.URL.revokeObjectURL(url); } catch (e) { } }, 4000);
      status.textContent = 'Saved as ' + s.name + '.';
    });
    if (share) share.addEventListener('click', function () {
      if (!s.blob) return;
      var file; try { file = new root.File([s.blob], s.name, { type: 'image/png' }); } catch (e) { status.textContent = 'Sharing did not work. Save the picture instead.'; return; }
      status.textContent = '';
      try {
        root.navigator.share({ files: [file] }).then(function () { }, function (err) { if (!err || err.name !== 'AbortError') status.textContent = 'Sharing did not work. Save the picture instead.'; });
      } catch (e) { status.textContent = 'Sharing did not work. Save the picture instead.'; }
    });
    s.paint = paint;
  }

  s.onKey = function (e) {
    if (live !== s) return;
    if (e.key === 'Escape' || e.key === 'Esc') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key !== 'Tab') return;
    var f = Array.prototype.filter.call(panel.querySelectorAll('button, input, select, a[href]'), function (n) { return !n.disabled && !n.hidden && n.getClientRects().length > 0 && !(n.type === 'radio' && !n.checked); });
    if (!f.length) { e.preventDefault(); panel.focus(); return; }
    var first = f[0], last = f[f.length - 1], at = doc.activeElement;
    if (!panel.contains(at)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && (at === first || at === panel)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
  };
  x.addEventListener('click', close);
  back.addEventListener('mousedown', function (e) { if (e.target === back) close(); });
  doc.addEventListener('keydown', s.onKey, true);
  doc.documentElement.classList.add('tcs-open');
  doc.body.appendChild(back);
  live = s;
  x.focus();
  if (s.paint) s.paint();
  return { close: close };
}

var api = { open: open, close: close, draw: draw, ready: ready, kinds: KINDS,
  _test: { W: W, H: H, EMPTY: EMPTY, fmt: fmt, codesOf: codesOf, homeOf: homeOf, offeredYears: offeredYears, arcsOf: arcsOf, middle: middle, centreOf: centreOf, model: model, yearFacts: yearFacts, plan: plan, texts: texts, layout: layout, fileName: fileName, describe: describe } };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.TCShare = api;
})(typeof self !== 'undefined' ? self : this);
