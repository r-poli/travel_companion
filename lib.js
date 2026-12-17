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

// ====================================================================================================
// 4.0: the profile. Totals, objectives, stamps, badges, the friends board, the globe, the swipe decks.
// Everything is worked out from what a person already saved: flights, visited countries, the bucket list.
//   flights   [{ date 'YYYY-MM-DD' ('2000-01-01' = not known), from_code, to_code, distance_km }]
//   visited   ['IT', 'FR', ...] two-letter codes of flights/countries.js
//   contOf    { IT: 'EU', ... } the continent of each code (AF, AS, EU, NA, OC, SA)
//   apCountry { LHR: 'GB', ... } the country of each airport code
// ====================================================================================================
var NO_DATE = '2000-01-01', CONTINENTS = ['AF', 'AS', 'EU', 'NA', 'OC', 'SA'];
var CONT_NAME = { AF: 'Africa', AS: 'Asia', EU: 'Europe', NA: 'North America', OC: 'Oceania', SA: 'South America' };
var MONTH_NAME = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
var ISO3 = {};
('AF:AFG,AL:ALB,DZ:DZA,AD:AND,AO:AGO,AG:ATG,AR:ARG,AM:ARM,AU:AUS,AT:AUT,AZ:AZE,BS:BHS,BH:BHR,BD:BGD,BB:BRB,BY:BLR,BE:BEL,BZ:BLZ,BJ:BEN,BT:BTN,' +
 'BO:BOL,BA:BIH,BW:BWA,BR:BRA,BN:BRN,BG:BGR,BF:BFA,BI:BDI,CV:CPV,KH:KHM,CM:CMR,CA:CAN,CF:CAF,TD:TCD,CL:CHL,CN:CHN,CO:COL,KM:COM,CG:COG,CD:COD,' +
 'CR:CRI,CI:CIV,HR:HRV,CU:CUB,CY:CYP,CZ:CZE,DK:DNK,DJ:DJI,DM:DMA,DO:DOM,EC:ECU,EG:EGY,SV:SLV,GQ:GNQ,ER:ERI,EE:EST,SZ:SWZ,ET:ETH,FJ:FJI,FI:FIN,' +
 'FR:FRA,GA:GAB,GM:GMB,GE:GEO,DE:DEU,GH:GHA,GR:GRC,GD:GRD,GT:GTM,GN:GIN,GW:GNB,GY:GUY,HT:HTI,HN:HND,HU:HUN,IS:ISL,IN:IND,ID:IDN,IR:IRN,IQ:IRQ,' +
 'IE:IRL,IL:ISR,IT:ITA,JM:JAM,JP:JPN,JO:JOR,KZ:KAZ,KE:KEN,KI:KIR,KP:PRK,KR:KOR,KW:KWT,KG:KGZ,LA:LAO,LV:LVA,LB:LBN,LS:LSO,LR:LBR,LY:LBY,LI:LIE,' +
 'LT:LTU,LU:LUX,MG:MDG,MW:MWI,MY:MYS,MV:MDV,ML:MLI,MT:MLT,MH:MHL,MR:MRT,MU:MUS,MX:MEX,FM:FSM,MD:MDA,MC:MCO,MN:MNG,ME:MNE,MA:MAR,MZ:MOZ,MM:MMR,' +
 'NA:NAM,NR:NRU,NP:NPL,NL:NLD,NZ:NZL,NI:NIC,NE:NER,NG:NGA,MK:MKD,NO:NOR,OM:OMN,PK:PAK,PW:PLW,PA:PAN,PG:PNG,PY:PRY,PE:PER,PH:PHL,PL:POL,PT:PRT,' +
 'QA:QAT,RO:ROU,RU:RUS,RW:RWA,KN:KNA,LC:LCA,VC:VCT,WS:WSM,SM:SMR,ST:STP,SA:SAU,SN:SEN,RS:SRB,SC:SYC,SL:SLE,SG:SGP,SK:SVK,SI:SVN,SB:SLB,SO:SOM,' +
 'ZA:ZAF,SS:SSD,ES:ESP,LK:LKA,SD:SDN,SR:SUR,SE:SWE,CH:CHE,SY:SYR,TJ:TJK,TZ:TZA,TH:THA,TL:TLS,TG:TGO,TO:TON,TT:TTO,TN:TUN,TR:TUR,TM:TKM,TV:TUV,' +
 'UG:UGA,UA:UKR,AE:ARE,GB:GBR,US:USA,UY:URY,UZ:UZB,VU:VUT,VE:VEN,VN:VNM,YE:YEM,ZM:ZMB,ZW:ZWE,VA:VAT,PS:PSE').split(',').forEach(function (p) { ISO3[p.slice(0, 2)] = p.slice(3); });
function iso3(cc) { return ISO3[cc] || String(cc || '').toUpperCase().slice(0, 3); }
function isCode(c) { return typeof c === 'string' && /^[A-Z]{2}$/.test(c); }
function num(v) { return typeof v === 'number' && isFinite(v) ? v : 0; }
function uniqCodes(list) { var seen = {}, out = []; (list || []).forEach(function (c) { if (isCode(c) && !seen[c]) { seen[c] = 1; out.push(c); } }); return out.sort(); }
// The choices a visitor made before signing up, laid over the account's: every code once, in order.
function mergeCodes(a, b) { return uniqCodes((a || []).concat(b || [])); }
function continentsOf(visited, contOf) { var seen = {}; uniqCodes(visited).forEach(function (c) { var k = (contOf || {})[c]; if (CONTINENTS.indexOf(k) >= 0) seen[k] = 1; }); return CONTINENTS.filter(function (k) { return seen[k]; }); }
function flightYear(f) { var m = /^(\d{4})-\d{2}-\d{2}/.exec((f && f.date) || ''); return m && f.date.slice(0, 10) !== NO_DATE ? +m[1] : null; }
function longestFlight(flights) { var best = null; (flights || []).forEach(function (f) { if (num(f.distance_km) > 0 && (!best || f.distance_km > best.distance_km)) best = f; }); return best; }
function totals(flights, visited, contOf) {
  var kmSum = 0; (flights || []).forEach(function (f) { kmSum += num(f.distance_km); });
  return { countries: uniqCodes(visited).length, flights: (flights || []).length, km: Math.round(kmSum), continents: continentsOf(visited, contOf).length };
}
// Time in the air for a distance: about 800 km/h plus half an hour, as the flight log's statistics assume. Rounded to 5 minutes.
function flightMinutes(kmFlown) { return kmFlown > 0 ? Math.round((kmFlown / 800 + 0.5) * 60 / 5) * 5 : 0; }
function aboutFlight(kmFlown) { var m = flightMinutes(kmFlown); if (!m) return ''; var h = Math.floor(m / 60), r = m % 60; return 'about ' + (h ? h + 'h' : '') + (h && r ? ' ' : '') + (r || !h ? r + 'm' : ''); }

// ---------- stamps: one per visited country, with the year of the first dated flight that touched it ----------
function firstYears(flights, apCountry) {
  var out = {};
  (flights || []).forEach(function (f) { var y = flightYear(f); if (!y) return; [f.from_code, f.to_code].forEach(function (a) { var c = (apCountry || {})[a]; if (isCode(c) && (!out[c] || y < out[c])) out[c] = y; }); });
  return out;
}
// A fixed tilt for each country, between -8 and 8 degrees: the same on every draw and on every device.
function stampAngle(cc) { var h = 0, s = String(cc || ''); for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 9973; return (h % 17) - 8; }
// Latest first; stamps with no year last; then by code.
function stamps(visited, flights, apCountry) {
  var years = firstYears(flights, apCountry);
  return uniqCodes(visited).map(function (c) { return { cc: c, code: iso3(c), year: years[c] || null, angle: stampAngle(c) }; })
    .sort(function (a, b) { return (b.year || 0) - (a.year || 0) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0); });
}
function badges(flights, visited, contOf) {
  var n = uniqCodes(visited).length, conts = continentsOf(visited, contOf), lf = longestFlight(flights), fl = (flights || []).length;
  var out = [10, 25, 50].map(function (k) { return { id: 'c' + k, label: k + ' countries', earned: n >= k, detail: n >= k ? '' : n + ' of ' + k }; });
  CONTINENTS.forEach(function (k) { out.push({ id: 'cont-' + k, label: CONT_NAME[k], earned: conts.indexOf(k) >= 0, detail: '' }); });
  out.push({ id: 'cont-all', label: 'Every continent', earned: conts.length === CONTINENTS.length, detail: conts.length + ' of ' + CONTINENTS.length });
  out.push({ id: 'longest', label: 'Longest flight', earned: !!lf, detail: lf ? String(lf.from_code || '') + ' to ' + String(lf.to_code || '') + ', ' + Math.round(lf.distance_km).toLocaleString('en-GB') + ' km' : '' });
  out.push({ id: 'f100', label: '100 flights', earned: fl >= 100, detail: fl >= 100 ? '' : fl + ' of 100' });
  return out;
}

// ---------- objectives: up to five; progress is calculated, never typed ----------
// { id, type: 'countries' | 'continents' | 'bucket' | 'flights' | 'km', target, by: 'YYYY-MM' (countries, optional), year (bucket) }
var OBJ_MAX = { countries: 195, continents: 6, bucket: 200, flights: 100000, km: 100000000 };
function cleanObjectives(list) {
  var out = [], ids = {};
  (Array.isArray(list) ? list : []).forEach(function (o) {
    if (!o || typeof o !== 'object' || !OBJ_MAX[o.type] || out.length >= 5) return;
    var t = Math.round(+o.target); if (!(t >= 1)) return; t = Math.min(t, OBJ_MAX[o.type]);
    var id = typeof o.id === 'string' && /^[a-z0-9]{1,16}$/.test(o.id) && !ids[o.id] ? o.id : 'o' + (out.length + 1) + Math.abs(t % 97);
    while (ids[id]) id += 'x';
    ids[id] = 1;
    var c = { id: id, type: o.type, target: t };
    if (o.type === 'countries' && /^\d{4}-(0[1-9]|1[0-2])$/.test(o.by || '')) c.by = o.by;
    if (o.type === 'bucket') { var y = Math.round(+o.year); c.year = y >= 2000 && y <= 2100 ? y : new Date().getFullYear(); }
    out.push(c);
  });
  return out;
}
function objectiveLabel(o) {
  var n = o.target.toLocaleString('en-GB');
  if (o.type === 'countries') return n + (o.target === 1 ? ' country' : ' countries') + (o.by ? ' by ' + MONTH_NAME[+o.by.slice(5) - 1] + ' ' + o.by.slice(0, 4) : '');
  if (o.type === 'continents') return o.target >= 6 ? 'Every continent' : n + (o.target === 1 ? ' continent' : ' continents');
  if (o.type === 'bucket') return n + ' bucket list ' + (o.target === 1 ? 'entry' : 'entries') + ' in ' + o.year;
  if (o.type === 'flights') return n + (o.target === 1 ? ' flight' : ' flights');
  return n + ' km flown';
}
// d: { flights, visited, contOf, bucket }. A bucket list entry counts in the year it was ticked done (its doneOn date).
function objectiveProgress(o, d) {
  d = d || {};
  var v = 0;
  if (o.type === 'countries') v = uniqCodes(d.visited).length;
  else if (o.type === 'continents') v = continentsOf(d.visited, d.contOf).length;
  else if (o.type === 'bucket') v = (d.bucket || []).filter(function (x) { return x && x.done && String(x.doneOn || '').slice(0, 4) === String(o.year); }).length;
  else if (o.type === 'flights') v = (d.flights || []).length;
  else if (o.type === 'km') v = totals(d.flights, [], {}).km;
  var frac = o.target > 0 ? Math.min(1, v / o.target) : 0;
  return { value: v, target: o.target, fraction: frac, done: v >= o.target, label: objectiveLabel(o), text: v.toLocaleString('en-GB') + ' of ' + o.target.toLocaleString('en-GB') };
}

// ---------- the friends board: highest first; equal figures share a place; then by name ----------
function rankBoard(rows, key) {
  var list = (rows || []).map(function (r) { var c = {}; for (var k in r) c[k] = r[k]; c.value = num(+r[key]); return c; });
  list.sort(function (a, b) { return b.value - a.value || String(a.name || '').localeCompare(String(b.name || '')); });
  list.forEach(function (r, i) { r.rank = i && list[i - 1].value === r.value ? list[i - 1].rank : i + 1; });
  return list;
}

// ---------- "When to go": the coming three months first ----------
function comingMonths(month) { return [month % 12, (month + 1) % 12, (month + 2) % 12]; }
// entries: [{ id, best: 12 characters of 0 and 1, or '' when nothing is known }]. Each list is ordered by how soon the best month comes.
function seasonSplit(entries, month) {
  var soon = [], later = [], unknown = [];
  (entries || []).forEach(function (e, i) { var w = monthsUntil(e.best, month); var row = { entry: e, wait: w, i: i }; (w < 0 ? unknown : w <= 2 ? soon : later).push(row); });
  var by = function (a, b) { return a.wait - b.wait || a.i - b.i; };
  return { soon: soon.sort(by).map(function (r) { return r.entry; }), later: later.sort(by).map(function (r) { return r.entry; }), unknown: unknown.map(function (r) { return r.entry; }) };
}
// The entry, not yet done, whose best month comes soonest. null when no entry has a known best month.
function nextUp(entries, month) { var s = seasonSplit((entries || []).filter(function (e) { return e && !e.done; }), month); return s.soon[0] || s.later[0] || null; }

// ---------- a year in review ----------
function yearReview(flights, visited, apCountry, year) {
  var mine = (flights || []).filter(function (f) { return flightYear(f) === year; }), first = firstYears(flights, apCountry), seen = {};
  uniqCodes(visited).forEach(function (c) { seen[c] = 1; });
  var fresh = Object.keys(first).filter(function (c) { return first[c] === year && seen[c]; }).sort(), lf = longestFlight(mine), t = totals(mine, [], {});
  return { year: year, flights: mine.length, km: t.km, longest: lf, newCountries: fresh };
}
function reviewYears(flights) { var s = {}; (flights || []).forEach(function (f) { var y = flightYear(f); if (y) s[y] = 1; }); return Object.keys(s).map(Number).sort(function (a, b) { return b - a; }); }

// ---------- swipe decks ----------
// cards: [{ key, best }]; answered: { key: 'y' | 'n' }. The cards not yet answered, best soonest first, unknown season last.
function swipeDeck(cards, answered, month) {
  var left = (cards || []).filter(function (c) { return c && c.key && !(answered || {})[c.key]; });
  var s = seasonSplit(left, month); return s.soon.concat(s.later, s.unknown);
}
// A trip's places against everyone's answers. answers: { personId: { placeId: 'y' | 'n' } }; people: the ids of everyone on the trip.
// A match is a place every traveller wants; it needs at least two travellers.
function tripSwipes(placeIds, people, answers) {
  var wanted = {}, matches = [], left = {};
  (people || []).forEach(function (p) { left[p] = 0; });
  (placeIds || []).forEach(function (id) {
    wanted[id] = (people || []).filter(function (p) { return ((answers || {})[p] || {})[id] === 'y'; });
    (people || []).forEach(function (p) { if (!((answers || {})[p] || {})[id]) left[p]++; });
    if ((people || []).length >= 2 && wanted[id].length === people.length) matches.push(id);
  });
  return { wanted: wanted, matches: matches, unanswered: left };
}

// ---------- the globe: an orthographic view of the Earth, centred on [lat0, lon0]. Radius 1; x to the east, y to the north ----------
function ortho(lat, lon, lat0, lon0) {
  var f = lat * RAD, f0 = lat0 * RAD, dl = (lon - lon0) * RAD;
  return { x: Math.cos(f) * Math.sin(dl), y: Math.cos(f0) * Math.sin(f) - Math.sin(f0) * Math.cos(f) * Math.cos(dl), front: Math.sin(f0) * Math.sin(f) + Math.cos(f0) * Math.cos(f) * Math.cos(dl) >= 0 };
}
// A ring of [lon, lat] as [x, y] points. Points on the far side are moved to the edge of the disc, so a shape that
// crosses the edge is cut along it. null when the whole ring is on the far side.
function orthoRing(ring, lat0, lon0) {
  var out = [], any = false;
  for (var i = 0; i < (ring || []).length; i++) {
    var p = ortho(ring[i][1], ring[i][0], lat0, lon0);
    if (p.front) { any = true; out.push([p.x, p.y]); } else { var r = Math.sqrt(p.x * p.x + p.y * p.y) || 1; out.push([p.x / r, p.y / r]); }
  }
  return any ? out : null;
}
// Points along the great circle from a to b ([lat, lon] each), n steps: n + 1 points.
function gcArc(a, b, n) {
  var v = function (p) { var f = p[0] * RAD, l = p[1] * RAD; return [Math.cos(f) * Math.cos(l), Math.cos(f) * Math.sin(l), Math.sin(f)]; };
  var p = v(a), q = v(b), dot = Math.max(-1, Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2])), d = Math.acos(dot), out = [];
  n = Math.max(1, Math.round(n) || 1);
  if (d < 1e-6 || Math.PI - d < 1e-6) return [[a[0], a[1]], [b[0], b[1]]];
  for (var i = 0; i <= n; i++) {
    var t = i / n, A = Math.sin((1 - t) * d) / Math.sin(d), B = Math.sin(t * d) / Math.sin(d);
    var x = A * p[0] + B * q[0], y = A * p[1] + B * q[1], z = A * p[2] + B * q[2];
    out.push([Math.atan2(z, Math.sqrt(x * x + y * y)) / RAD, Math.atan2(y, x) / RAD]);
  }
  return out;
}

// ---------- limits: the size of a saved value, and of a person's files ----------
var FILE_MAX = 8 * 1024 * 1024, FILES_MAX = 200 * 1024 * 1024, JSON_MAX = 200000;
function fmtBytes(n) { n = num(n); return n >= 1048576 ? (Math.round(n / 104857.6) / 10) + ' MB' : n >= 1024 ? Math.round(n / 1024) + ' KB' : n + ' bytes'; }
// '' when the file may be attached, or one plain sentence that says why not and what to do.
function fileRefusal(size, used) {
  if (size > FILE_MAX) return 'This file is ' + fmtBytes(size) + '. A file can be 8 MB at most: save a smaller copy and attach that.';
  if (num(used) + size > FILES_MAX) return 'Your files would pass 200 MB (you use ' + fmtBytes(used) + '). Remove a ticket or document you no longer need, then try again.';
  return '';
}

var api = { iso3: iso3, uniqCodes: uniqCodes, mergeCodes: mergeCodes, continentsOf: continentsOf, flightYear: flightYear, longestFlight: longestFlight, totals: totals, flightMinutes: flightMinutes, aboutFlight: aboutFlight, firstYears: firstYears, stampAngle: stampAngle, stamps: stamps, badges: badges, cleanObjectives: cleanObjectives, objectiveLabel: objectiveLabel, objectiveProgress: objectiveProgress, rankBoard: rankBoard, comingMonths: comingMonths, seasonSplit: seasonSplit, nextUp: nextUp, yearReview: yearReview, reviewYears: reviewYears, swipeDeck: swipeDeck, tripSwipes: tripSwipes, ortho: ortho, orthoRing: orthoRing, gcArc: gcArc, fmtBytes: fmtBytes, fileRefusal: fileRefusal, CONTINENTS: CONTINENTS, CONT_NAME: CONT_NAME, MONTH_NAME: MONTH_NAME, NO_DATE: NO_DATE, FILE_MAX: FILE_MAX, FILES_MAX: FILES_MAX, JSON_MAX: JSON_MAX,
  parsePlaces: parsePlaces, bestMonths: bestMonths, topMonths: topMonths, monthsUntil: monthsUntil, inPolygon: inPolygon, shapeAt: shapeAt, parseIso: parseIso, toIso: toIso, addDays: addDays, diffDays: diffDays, isoWeekday: isoWeekday, todayIso: todayIso, mainMonth: mainMonth, leaveDays: leaveDays,
  fits: fits, fliesIn: fliesIn, monthRanges: monthRanges, isStale: isStale, km: km, pathLength: pathLength, shortestOrder: shortestOrder,
  timetable: timetable, hhmm: hhmm, minutesOf: minutesOf, sunTimes: sunTimes, clock: clock, validZone: validZone, zoneGuess: zoneGuess, dueDate: dueDate, dueLabel: dueLabel };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.TCLib = api;
})(typeof self !== 'undefined' ? self : this);
