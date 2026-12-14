/* Travel Companion: small pure functions shared by Plan and Guides.
   Nothing here touches the page or the network, so every function can be tested with Node
   (see tests/web/lib.test.js: `node --test tests/web`). */
(function (root) {
'use strict';
var RAD = Math.PI / 180, DAY = 86400000;

// ---------- dates (ISO strings, YYYY-MM-DD, read as calendar days with no time zone) ----------
function parseIso(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null; }
function toIso(d) { return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0'); }
function addDays(iso, n) { var d = parseIso(iso); return d ? toIso(new Date(d.getTime() + n * DAY)) : ''; }
function diffDays(a, b) { var x = parseIso(a), y = parseIso(b); return x && y ? Math.round((y - x) / DAY) : NaN; }
function isoWeekday(iso) { var d = parseIso(iso); return d ? (d.getUTCDay() + 6) % 7 + 1 : 0; }   // 1 = Monday … 7 = Sunday
function todayIso(now) { var d = now || new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

// The month (0-11) in which most nights of a stay fall; a tie goes to the first month.
function mainMonth(startIso, nights) {
  var d = parseIso(startIso); if (!d) return -1;
  var count = {}, best = d.getUTCMonth(), n = Math.max(1, Math.round(nights) || 1);
  for (var i = 0; i < n; i++) { var m = new Date(d.getTime() + i * DAY).getUTCMonth(); count[m] = (count[m] || 0) + 1; }
  Object.keys(count).forEach(function (m) { if (count[m] > count[best]) best = +m; });
  return best;
}
// Working days used by a trip that leaves on startIso and comes back after `nights` nights: Monday to Friday,
// both travel days included. Public holidays are not known here; `skip` can list ISO dates to leave out.
function leaveDays(startIso, nights, skip) {
  if (!parseIso(startIso)) return 0;
  var n = 0, s = {}; (skip || []).forEach(function (x) { s[x] = 1; });
  for (var i = 0; i <= Math.max(0, Math.round(nights) || 0); i++) { var day = addDays(startIso, i); if (isoWeekday(day) <= 5 && !s[day]) n++; }
  return n;
}

// ---------- Plan: does a destination suit this number of nights? ----------
// It fits from its minimum stay up to two nights more than its maximum; a place that fills two weeks also suits a longer stay.
function fits(lo, hi, nights) { return nights >= lo && (nights <= hi + 2 || hi >= 14); }
// Months a route flies: a 12-character string of 1 and 0, January first. Missing or malformed means every month.
function fliesIn(mo, month) { return !/^[01]{12}$/.test(mo || '') || mo.charAt(month) === '1'; }
function monthRanges(mo, names) {
  if (!/^[01]{12}$/.test(mo || '') || mo.indexOf('0') < 0) return '';
  if (mo.indexOf('1') < 0) return 'no months';
  var out = [], i = 0, start = mo.indexOf('0');   // begin at a month that does not fly, so a winter season that wraps the year stays in one piece
  for (var k = 0; k < 12; k++) {
    var a = (start + k) % 12;
    if (mo.charAt(a) !== '1') continue;
    var b = a; while (k < 11 && mo.charAt((b + 1) % 12) === '1') { b = (b + 1) % 12; k++; }
    out.push(a === b ? names[a] : names[a] + '–' + names[b]); i++;
  }
  return out.join(', ');
}
// Is a snapshot older than `months` months? `stamp` is YYYY-MM or YYYY-MM-DD.
function isStale(stamp, months, now) {
  var m = /^(\d{4})-(\d{2})/.exec(stamp || ''); if (!m) return false;
  var d = now || new Date(); return (d.getFullYear() - +m[1]) * 12 + (d.getMonth() + 1 - +m[2]) > months;
}

// ---------- distances and routes ----------
function km(a, b) {
  var dl = (b[0] - a[0]) * RAD, dn = (b[1] - a[1]) * RAD;
  var x = Math.sin(dl / 2) * Math.sin(dl / 2) + Math.cos(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.sin(dn / 2) * Math.sin(dn / 2);
  return 2 * 6371 * Math.asin(Math.sqrt(x));
}
function pathLength(start, pts, end) {
  var tot = 0, prev = start;
  pts.forEach(function (p) { tot += km(prev, p); prev = p; });
  return tot + (end ? km(prev, end) : 0);
}
// Order of visit that keeps the walk short: nearest next stop first, then swaps of pairs while they help.
// Returns the indexes of `pts` in the new order. `start` is fixed; `end` (optional) is where the day finishes.
function shortestOrder(start, pts, end) {
  var n = pts.length, left = [], order = [], here = start, i, j;
  for (i = 0; i < n; i++) left.push(i);
  while (left.length) {
    var bi = 0, bd = Infinity;
    for (i = 0; i < left.length; i++) { var d = km(here, pts[left[i]]); if (d < bd) { bd = d; bi = i; } }
    order.push(left[bi]); here = pts[left[bi]]; left.splice(bi, 1);
  }
  var len = function (o) { return pathLength(start, o.map(function (k) { return pts[k]; }), end); };
  var best = len(order), improved = true, guard = 0;
  while (improved && guard++ < 50) {
    improved = false;
    for (i = 0; i < n - 1; i++) for (j = i + 1; j < n; j++) {
      var cand = order.slice(0, i).concat(order.slice(i, j + 1).reverse(), order.slice(j + 1)), l = len(cand);
      if (l < best - 1e-9) { order = cand; best = l; improved = true; }
    }
  }
  return order;
}

// ---------- a day's timetable ----------
// stops: [{ id, travelMin, visitMin, slot }] in order. Returns [{ id, arrive, leave }] in minutes after midnight.
// The afternoon starts after a break, and never before `pmFrom`.
function timetable(startMin, stops, breakMin, pmFrom) {
  var t = startMin, out = [], prevSlot = null;
  stops.forEach(function (s) {
    if (prevSlot === 'am' && s.slot === 'pm') t += breakMin || 0;
    if (s.slot === 'pm' && prevSlot !== 'pm' && pmFrom != null && t < pmFrom) t = pmFrom;
    t += s.travelMin || 0;
    var arrive = t; t += s.visitMin || 0;
    out.push({ id: s.id, arrive: Math.round(arrive), leave: Math.round(t) });
    prevSlot = s.slot;
  });
  return out;
}
function hhmm(min) { min = Math.round(min); var h = Math.floor(min / 60) % 24, m = min % 60; return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0'); }
function minutesOf(s) { var m = /^(\d{1,2}):(\d{2})$/.exec(s || ''); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; }

// ---------- sunrise and sunset (the usual astronomical approximation, good to a couple of minutes) ----------
function sunTimes(iso, lat, lon) {
  var d0 = parseIso(iso); if (!d0 || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) return null;
  var J1970 = 2440588, J2000 = 2451545, J0 = 0.0009, e = RAD * 23.4397;
  var ms = d0.getTime() + 12 * 3600000 - lon / 15 * 3600000;   // about midday at that longitude
  var lw = RAD * -lon, phi = RAD * lat, d = ms / DAY - 0.5 + J1970 - J2000;
  var n = Math.round(d - J0 - lw / (2 * Math.PI));
  var transit = function (Ht) { return J0 + (Ht + lw) / (2 * Math.PI) + n; };
  var ds = transit(0), M = RAD * (357.5291 + 0.98560028 * ds);
  var C = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  var L = M + C + RAD * 102.9372 + Math.PI, dec = Math.asin(Math.sin(e) * Math.sin(L));
  var solar = function (x) { return J2000 + x + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L); };
  var cosw = (Math.sin(-0.833 * RAD) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec));
  if (cosw > 1) return { polar: 'night' }; if (cosw < -1) return { polar: 'day' };
  var w = Math.acos(cosw), Jnoon = solar(ds), Jset = solar(transit(w)), Jrise = Jnoon - (Jset - Jnoon);
  var toMs = function (j) { return (j + 0.5 - J1970) * DAY; };
  return { sunrise: new Date(toMs(Jrise)), sunset: new Date(toMs(Jset)) };
}
// A clock time in a named time zone ("Europe/Rome"); with no zone, or one the device does not know, the device's own.
function clock(date, tz) {
  var opt = { hour: '2-digit', minute: '2-digit', hour12: false };
  try { if (tz) return new Intl.DateTimeFormat('en-GB', Object.assign({ timeZone: tz }, opt)).format(date); } catch (x) { }
  return new Intl.DateTimeFormat('en-GB', opt).format(date);
}
function validZone(tz) { try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); return !!tz; } catch (x) { return false; } }

// A first guess at the time zone from "City, Country" and the longitude. The trip keeps its own, editable value.
var ZONES = { 'albania': 'Europe/Tirane', 'algeria': 'Africa/Algiers', 'antigua & barbuda': 'America/Antigua', 'argentina': 'America/Argentina/Buenos_Aires', 'austria': 'Europe/Vienna',
  'bahamas': 'America/Nassau', 'bahrain': 'Asia/Bahrain', 'barbados': 'America/Barbados', 'belgium': 'Europe/Brussels', 'bermuda': 'Atlantic/Bermuda', 'bulgaria': 'Europe/Sofia',
  'chile': 'America/Santiago', 'china': 'Asia/Shanghai', 'costa rica': 'America/Costa_Rica', 'croatia': 'Europe/Zagreb', 'cyprus': 'Asia/Nicosia', 'czechia': 'Europe/Prague', 'czech republic': 'Europe/Prague',
  'denmark': 'Europe/Copenhagen', 'dominican republic': 'America/Santo_Domingo', 'egypt': 'Africa/Cairo', 'finland': 'Europe/Helsinki', 'france': 'Europe/Paris', 'georgia': 'Asia/Tbilisi',
  'germany': 'Europe/Berlin', 'ghana': 'Africa/Accra', 'gibraltar': 'Europe/Gibraltar', 'greece': 'Europe/Athens', 'guernsey': 'Europe/Guernsey', 'hong kong': 'Asia/Hong_Kong',
  'hungary': 'Europe/Budapest', 'iceland': 'Atlantic/Reykjavik', 'india': 'Asia/Kolkata', 'ireland': 'Europe/Dublin', 'israel': 'Asia/Jerusalem', 'italy': 'Europe/Rome', 'italia': 'Europe/Rome',
  'jamaica': 'America/Jamaica', 'japan': 'Asia/Tokyo', 'jersey': 'Europe/Jersey', 'jordan': 'Asia/Amman', 'kenya': 'Africa/Nairobi', 'luxembourg': 'Europe/Luxembourg', 'malaysia': 'Asia/Kuala_Lumpur',
  'maldives': 'Indian/Maldives', 'malta': 'Europe/Malta', 'mauritius': 'Indian/Mauritius', 'montenegro': 'Europe/Podgorica', 'morocco': 'Africa/Casablanca', 'netherlands': 'Europe/Amsterdam',
  'nigeria': 'Africa/Lagos', 'norway': 'Europe/Oslo', 'pakistan': 'Asia/Karachi', 'poland': 'Europe/Warsaw', 'qatar': 'Asia/Qatar', 'romania': 'Europe/Bucharest', 'saudi arabia': 'Asia/Riyadh',
  'singapore': 'Asia/Singapore', 'slovenia': 'Europe/Ljubljana', 'south africa': 'Africa/Johannesburg', 'sri lanka': 'Asia/Colombo', 'st. lucia': 'America/St_Lucia', 'st lucia': 'America/St_Lucia',
  'sweden': 'Europe/Stockholm', 'switzerland': 'Europe/Zurich', 'tanzania': 'Africa/Dar_es_Salaam', 'thailand': 'Asia/Bangkok', 'trinidad & tobago': 'America/Port_of_Spain', 'turkey': 'Europe/Istanbul',
  'united arab emirates': 'Asia/Dubai', 'united kingdom': 'Europe/London', 'uk': 'Europe/London', 'england': 'Europe/London', 'scotland': 'Europe/London' };
function zoneGuess(place, lon) {
  var c = String(place || '').split(',').pop().trim().toLowerCase(), has = typeof lon === 'number' && isFinite(lon);
  if (c === 'spain' || c === 'españa') return has && lon < -10 ? 'Atlantic/Canary' : 'Europe/Madrid';
  if (c === 'portugal') return has && lon < -20 ? 'Atlantic/Azores' : has && lon < -14 ? 'Atlantic/Madeira' : 'Europe/Lisbon';
  if (c === 'united states' || c === 'usa' || c === 'united states of america') return !has ? 'America/New_York' : lon < -114.5 ? 'America/Los_Angeles' : lon < -102 ? 'America/Denver' : lon < -87 ? 'America/Chicago' : 'America/New_York';
  if (c === 'canada') return !has ? 'America/Toronto' : lon < -115 ? 'America/Vancouver' : lon < -102 ? 'America/Edmonton' : lon < -90 ? 'America/Winnipeg' : lon < -67 ? 'America/Toronto' : 'America/Halifax';
  if (c === 'mexico') return has && lon > -89 ? 'America/Cancun' : 'America/Mexico_City';
  if (c === 'brazil') return 'America/Sao_Paulo';
  return ZONES[c] || '';
}

// ---------- checklist: a step due some days before the first day ----------
function dueDate(startIso, daysBefore) { return typeof daysBefore === 'number' && isFinite(daysBefore) && parseIso(startIso) ? addDays(startIso, -Math.round(daysBefore)) : ''; }
function dueLabel(dueIso, now) {
  var n = diffDays(todayIso(now), dueIso); if (isNaN(n)) return '';
  return n < 0 ? (-n === 1 ? '1 day late' : -n + ' days late') : n === 0 ? 'due today' : n === 1 ? 'due tomorrow' : 'in ' + n + ' days';
}

// ---------- best months: the months with the top weather digit of a 12-digit string, as a 0/1 string for monthRanges ----------
function bestMonths(w) {
  if (!/^[1-5]{12}$/.test(w || '')) return '';
  var top = Math.max.apply(null, w.split('').map(Number));
  return w.split('').map(function (c) { return +c === top ? '1' : '0'; }).join('');
}
// values: 12 numbers (or null). The n best months as a 0/1 string; months that tie with the n-th are included. '' when nothing is known.
function topMonths(values, n) {
  if (!Array.isArray(values) || values.length !== 12) return '';
  var known = values.filter(function (v) { return typeof v === 'number' && isFinite(v); }).sort(function (a, b) { return b - a; });
  if (!known.length) return '';
  var cut = known[Math.min(n || 3, known.length) - 1];
  return values.map(function (v) { return typeof v === 'number' && isFinite(v) && v >= cut ? '1' : '0'; }).join('');
}
// The next month, from `from` (0-11) onwards, marked 1 in a 0/1 string; how many months away it is (0 = now), or -1.
function monthsUntil(best, from) { for (var k = 0; k < 12; k++) if ((best || '').charAt((from + k) % 12) === '1') return k; return -1; }

// ---------- a point inside a shape: rings are arrays of [lon, lat]; the first ring is the outline, the rest are holes ----------
function inRing(lon, lat, ring) {
  var inside = false;
  for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    var xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function inPolygon(lon, lat, rings) { if (!rings || !rings.length || !inRing(lon, lat, rings[0])) return false; for (var i = 1; i < rings.length; i++) if (inRing(lon, lat, rings[i])) return false; return true; }
// shapes: [{ name, polygons: [ [ring, ...], ... ] }]. Returns the name of the first shape that holds the point, or ''.
function shapeAt(lon, lat, shapes) {
  for (var i = 0; i < (shapes || []).length; i++) for (var p = 0; p < shapes[i].polygons.length; p++) if (inPolygon(lon, lat, shapes[i].polygons[p])) return shapes[i].name;
  return '';
}

// A list of places from pasted text: an assistant's JSON answer, a Google Maps export (GeoJSON), Google Maps links
// that carry coordinates, or plain lines "Name, lat, lon". Returns { places: [{ name, lat, lon }], skipped }.
// Everything is checked: a name, a latitude and a longitude in range, at most 20 places, no name twice.
function parsePlaces(text) {
  var out = [], skipped = 0, seen = {}, t = String(text || '').slice(0, 400000);
  function add(name, lat, lon) {
    name = String(name == null ? '' : name).replace(/\s+/g, ' ').trim().slice(0, 60);
    lat = typeof lat === 'string' ? parseFloat(lat) : lat; lon = typeof lon === 'string' ? parseFloat(lon) : lon;
    if (!name || typeof lat !== 'number' || typeof lon !== 'number' || !isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) { skipped++; return; }
    var k = name.toLowerCase(); if (seen[k]) return; seen[k] = 1;
    out.push({ name: name, lat: Math.round(lat * 1e4) / 1e4, lon: Math.round(lon * 1e4) / 1e4 });
  }
  function walk(o, depth) {
    if (!o || depth > 6) return;
    if (Array.isArray(o)) { o.slice(0, 500).forEach(function (x) { walk(x, depth + 1); }); return; }
    if (typeof o !== 'object') return;
    var g = o.geometry, p = o.properties || {};
    if (g && g.type === 'Point' && Array.isArray(g.coordinates)) {   // GeoJSON keeps longitude first
      var loc = p.location || p.Location || {};
      add(p.name || p.Title || p.title || loc.name || loc.address || p.address, g.coordinates[1], g.coordinates[0]); return;
    }
    if (typeof o.name === 'string' && o.lat != null && (o.lon != null || o.lng != null)) { add(o.name, o.lat, o.lon != null ? o.lon : o.lng); return; }
    Object.keys(o).slice(0, 50).forEach(function (k) { walk(o[k], depth + 1); });
  }
  var a = t.search(/[\[{]/), b = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']')), parsed = null;
  if (a >= 0 && b > a) { try { parsed = JSON.parse(t.slice(a, b + 1).replace(/,\s*([}\]])/g, '$1')); } catch (e) { parsed = null; } }
  if (parsed && typeof parsed === 'object') { walk(parsed, 0); return { places: out.slice(0, 20), skipped: skipped }; }
  t.split(/\r?\n/).forEach(function (line) {
    line = line.trim(); if (!line) return;
    var m = /google\.[a-z.]+\/maps\/place\/([^\/@]+)\/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(line);
    if (m) { var nm = m[1].replace(/\+/g, ' '); try { nm = decodeURIComponent(nm); } catch (e) { } add(nm, m[2], m[3]); return; }
    m = /^(.*?)[\s,;:|(]+(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\)?\s*$/.exec(line);
    if (m) add(m[1].replace(/^\s*(?:[-*\u2022]\s*|\d{1,2}[.)]\s+)/, '').replace(/^"|"$/g, ''), m[2], m[3]); else skipped++;
  });
  return { places: out.slice(0, 20), skipped: skipped };
}

var api = { parsePlaces: parsePlaces, bestMonths: bestMonths, topMonths: topMonths, monthsUntil: monthsUntil, inPolygon: inPolygon, shapeAt: shapeAt, parseIso: parseIso, toIso: toIso, addDays: addDays, diffDays: diffDays, isoWeekday: isoWeekday, todayIso: todayIso, mainMonth: mainMonth, leaveDays: leaveDays,
  fits: fits, fliesIn: fliesIn, monthRanges: monthRanges, isStale: isStale, km: km, pathLength: pathLength, shortestOrder: shortestOrder,
  timetable: timetable, hhmm: hhmm, minutesOf: minutesOf, sunTimes: sunTimes, clock: clock, validZone: validZone, zoneGuess: zoneGuess, dueDate: dueDate, dueLabel: dueLabel };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.TCLib = api;
})(typeof self !== 'undefined' ? self : this);
