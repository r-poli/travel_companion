/* Travel Companion: the flight log and Countries, two tabs of My profile on one page. One row per flight in the Supabase
   table "flights" and one row per ticked country in "visited_countries"; each person reads and writes only their own.
   Address: flights/ or flights/#log is the Log, #stats the statistics, #countries the Countries tab. Any other # (the old
            Map, Milestones and "To complete" views were removed) opens the Log.
   Look:    the profile page is the reference: the navy band, the same tabs (TCNav.profileTabs), tc-card / tc-h, one accent.
   The statistics are computed in the browser and redraw after every change. Nothing a person saved is deleted by this page
   unless they press Delete on a flight or untick a country. Everything typed by the user is escaped before it is shown. */
(function () {
'use strict';
const CFG = window.TRIP_CONFIG || {};
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const status = $('status'); let st;
function toast(m) { status.textContent = m; status.classList.add('on'); clearTimeout(st); st = setTimeout(() => status.classList.remove('on'), 2600); }
// The windows (one at a time): the keyboard goes in, stays in (theme.js), Escape closes, and it returns to the button that opened it.
let opener = null, pending = null;
const where = o => !o ? null : (o.id && $(o.id)) || (o.edit && [...document.querySelectorAll('[data-edit]')].find(b => b.dataset.edit === o.edit)) || null;
function modal(html, onMount) {
  const a = document.activeElement; opener = a ? { id: a.id || '', edit: a.dataset ? a.dataset.edit || '' : '' } : null;
  $('modalBody').innerHTML = html; $('modal').hidden = false; if (onMount) onMount();
  const f = $('modalBody').querySelector('[data-first]') || $('modalBody').querySelector('input, select, button'); if (f) try { f.focus(); } catch (e) { }
}
function closeModal() {
  if ($('modal').hidden) return;
  $('modal').hidden = true; $('modalBody').innerHTML = '';
  pending = opener; opener = null; setTimeout(() => { pending = null; }, 0);   // a redraw right after closing puts the keyboard back too
  const b = where(pending); if (b) try { b.focus(); } catch (e) { }
}
$('modal').addEventListener('click', e => { if (e.target === $('modal')) closeModal(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('modal').hidden && !document.querySelector('.acc-veil:not([hidden])')) { e.preventDefault(); closeModal(); } });

// ---------- reference data ----------
const TYPES = ['Airbus A220', 'Airbus A318', 'Airbus A319', 'Airbus A320', 'Airbus A321', 'Airbus A330', 'Airbus A340', 'Airbus A350', 'Airbus A380', 'ATR 42', 'ATR 72', 'Boeing 707', 'Boeing 717', 'Boeing 727', 'Boeing 737', 'Boeing 747', 'Boeing 757', 'Boeing 767', 'Boeing 777', 'Boeing 787 Dreamliner', 'Bombardier CRJ200', 'Bombardier CRJ700', 'Bombardier CRJ900', 'Bombardier Dash 8 Q400', 'Comac C919', 'Embraer E170', 'Embraer E175', 'Embraer E190', 'Embraer E195', 'McDonnell Douglas MD-80', 'McDonnell Douglas MD-90'];
const CABINS = { economy: 'Economy', premium: 'Premium economy', business: 'Business', first: 'First' };
const UNKNOWN = '2000-01-01';   // the agreed placeholder for a flight whose date is not known
// CO2e per passenger-km, in kg, including the non-CO2 warming effects of flying at altitude.
// Source: UK government (DESNZ) 2025 conversion factors, "Business travel - air", as reproduced by greencalculus.com;
// not checked against the official spreadsheet. Short-haul is under 3,700 km. These are estimates.
const CO2 = { short: { economy: 0.126, premium: 0.189, business: 0.189, first: 0.189 }, long: { economy: 0.117, premium: 0.187, business: 0.339, first: 0.468 } };
const co2Of = f => f.distance_km * (f.distance_km < 3700 ? CO2.short : CO2.long)[CABINS[f.cabin] ? f.cabin : 'economy'];
const hoursOf = f => f.distance_km / 800 + 0.5;   // cruise at about 800 km/h plus half an hour for climb, descent and taxi
let AP = null;   // code -> {code, name, city, cc, lat, lon}
function airports() {
  if (!AP) { AP = {}; String(window.AIRPORTS || '').split('\n').forEach(l => { const p = l.split('|'); if (p.length === 6) AP[p[0]] = { code: p[0], name: p[1], city: p[2], cc: p[3], lat: +p[4], lon: +p[5] }; }); AP._list = Object.values(AP); }
  return AP;
}
function searchAirports(q) {
  q = q.trim().toLowerCase(); if (q.length < 2) return [];
  const A = airports(), out = [], seen = new Set(), add = a => { if (a && !seen.has(a.code) && out.length < 8) { seen.add(a.code); out.push(a); } };
  add(A[q.toUpperCase()]);
  for (const a of A._list) { if (out.length >= 8) break; if (a.city.toLowerCase().startsWith(q)) add(a); }
  for (const a of A._list) { if (out.length >= 8) break; if (a.name.toLowerCase().includes(q)) add(a); }
  return out;
}
const hav = (a, b) => { const R = 6371, p = Math.PI / 180, x = Math.sin((b[0] - a[0]) * p / 2) ** 2 + Math.cos(a[0] * p) * Math.cos(b[0] * p) * Math.sin((b[1] - a[1]) * p / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
const fmtN = n => Math.round(n).toLocaleString('en-GB');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || ''); return m ? +m[3] + ' ' + MON[+m[2] - 1] + ' ' + m[1] : ''; };
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const routeKey = f => [f.from_code, f.to_code].sort().join(' – ');

// ---------- sign-in ----------
let sb = null, uid = null, email = '', me = null, flights = [], loaded = false, query = '', lmap = null;
// Which view the address asks for. Anything that is not #countries or #stats is the Log: also the old #map, #milestones, #complete.
const viewOf = () => { const h = String(location.hash || '').replace(/^#/, '').toLowerCase(); return h === 'countries' ? 'countries' : h === 'stats' ? 'stats' : 'log'; };
let view = viewOf();
window.addEventListener('hashchange', () => { if (viewOf() === view) return; render(); window.scrollTo(0, 0); });
let visited = new Set(), visitedOk = true, cq = '';   // countries you have been to: your own list, never filled in from flights
const okCfg = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(CFG.supabaseUrl || '') && !!CFG.supabaseKey && !/^sb_secret_/.test(CFG.supabaseKey);
if (okCfg && window.supabase && window.supabase.createClient) {
  try { sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey); if (window.TCAccount) window.TCAccount.init(sb); sb.auth.onAuthStateChange((ev, s) => { setTimeout(() => onAuth(s), 0); }); } catch (e) { sb = null; }
}
if (!sb) { if (window.TCNav) window.TCNav.render({ current: 'been', signed: false }); $('view').innerHTML = '<div class="warnbox">The flight log needs the database connection in config.js.</div>'; }
function onAuth(s) {
  const id = s && s.user ? s.user.id : null; if (id === uid && loaded) return;
  uid = id; email = id ? (s.user.email || '') : ''; me = null; loaded = false; flights = []; closeModal();
  if (uid) load(); else render();
}
function openAuth() { if (window.TCAccount) window.TCAccount.open('signin'); }
// The navy band, as on the profile: the tabs of My profile, then Log / Stats (on the flight log only), then the page's name.
// Built once and then kept up to date; a tab that had the keyboard has it again after a redraw.
const initials = name => { const w = String(name || '').trim().split(/\s+/).filter(Boolean); return ((w[0] || '?').charAt(0) + (w.length > 1 ? w[w.length - 1].charAt(0) : (w[0] || '').charAt(1))).toUpperCase(); };
function band() {
  const host = $('bandHost'), Nav = window.TCNav;
  if (!uid || !loaded || !me) { host.innerHTML = ''; return; }
  const act = document.activeElement, had = act && host.contains(act) ? [act.getAttribute('data-tab'), act.getAttribute('data-v')] : null;
  if (!$('flband')) host.innerHTML = '<header class="tc-band" id="flband"><nav id="beenTabs"></nav><nav class="tc-seg" id="tabs" aria-label="Flight log views"></nav>'
    + '<div class="tc-band-head"><span class="tc-avatar" id="avatar"></span><div><h1 class="tc-band-name" id="pageTitle"></h1><p class="tc-band-sub" id="sub"></p></div></div></header>';
  const cc = view === 'countries', col = /^#[0-9a-fA-F]{6}$/.test(me.color || '') ? me.color : '';
  if (Nav) Nav.profileTabs($('beenTabs'), cc ? 'countries' : 'flights', 'flights');
  $('tabs').hidden = cc;
  $('tabs').innerHTML = cc ? '' : [['log', 'Log'], ['stats', 'Stats']].map(([v, l]) => `<a href="#${v}" data-v="${v}"${view === v ? ' aria-current="page"' : ''}><span>${l}</span></a>`).join('');
  $('avatar').textContent = initials(me.name); if (col) { $('avatar').style.background = col; $('avatar').style.color = '#fff'; }
  $('pageTitle').textContent = cc ? 'Countries' : 'Flight log';
  $('sub').textContent = cc ? visited.size + (visited.size === 1 ? ' country visited' : ' countries visited') : flights.length + (flights.length === 1 ? ' flight' : ' flights');
  document.title = cc ? 'Countries' : 'Flight log';
  if (had) { const again = had[0] ? host.querySelector('[data-tab="' + had[0] + '"]') : had[1] ? host.querySelector('[data-v="' + had[1] + '"]') : null; if (again) try { again.focus(); } catch (e) { } }
}
function renderAcct() {
  // The band first: the main bar's links for wide screens go into it. Drawn again whenever the sign-in or the view changes.
  band();
  if (window.TCNav) window.TCNav.render({ current: 'been', signed: uid ? true : undefined });
  $('acct').innerHTML = !sb || !uid ? '' : `<span>● Signed in · ${esc(email)}</span><span class="linkrow"><button type="button" class="btn" id="acctMe">Account</button><button type="button" class="btn" id="acctOut">Sign out</button></span>`;
  if ($('acctMe')) $('acctMe').onclick = () => window.TCAccount && window.TCAccount.open('account');
  if ($('acctOut')) $('acctOut').onclick = () => { if (window.TCAccount) window.TCAccount.signOut(); else sb.auth.signOut(); };
}

// ---------- data ----------
async function load() {
  try {
    const a = await sb.rpc('my_account');   // every person has a flight log of their own; this also makes sure the account exists
    if (a.error) { $('view').innerHTML = `<div class="warnbox">${/PGRST202|42883/.test(a.error.code || '') ? 'The database needs the 3.0 update: run db/3.0-accounts.sql in Supabase.' : 'Could not reach the database. The flight log needs a connection.'}</div>`; renderAcct(); return; }
    if (!a.data || !a.data.user_id) { $('view').innerHTML = '<div class="warnbox">This account could not be loaded. Sign out and in again.</div>'; renderAcct(); return; }
    const { data, error } = await sb.from('flights').select('*').order('date', { ascending: false }).order('created_at', { ascending: false });
    if (error) { $('view').innerHTML = `<div class="warnbox">${/42P01|PGRST205/.test(error.code || '') ? 'The database is not up to date: see "Updating" in WEBAPP.md.' : 'Could not load the flights (' + esc(error.code || 'error') + ').'}</div>`; renderAcct(); return; }
    flights = data || []; me = { name: a.data.name, color: a.data.color };
    const vc = await sb.from('visited_countries').select('code');
    visitedOk = !vc.error; visited = new Set((vc.data || []).map(r => r.code).filter(c => countries().by[c]));
    try { const ud = await sb.from('user_data').select('bucket'); goal = goalCodes(!ud.error && ud.data && ud.data[0] ? ud.data[0].bucket : null); } catch (e) { goal = new Set(); }   // your own row only: the database decides that
    loaded = true; render(); prefill();
  } catch (e) { $('view').innerHTML = '<div class="warnbox">Could not reach the database. The flight log needs a connection.</div>'; renderAcct(); }
}
const sorted = () => flights.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '') || String(b.created_at || '').localeCompare(String(a.created_at || '')));
function clean(v) {   // what is sent to the database
  const A = airports(), f = A[v.from_code], t = A[v.to_code];
  return { date: /^\d{4}-\d{2}-\d{2}$/.test(v.date || '') ? v.date : UNKNOWN, airline: String(v.airline || '').trim().slice(0, 60), from_code: f.code, from_name: f.name, from_lat: f.lat, from_lon: f.lon, to_code: t.code, to_name: t.name, to_lat: t.lat, to_lon: t.lon,
    aircraft: String(v.aircraft || '').slice(0, 60), aircraft_guess: !!v.aircraft_guess, cabin: CABINS[v.cabin] ? v.cabin : 'economy', notes: String(v.notes || '').trim().slice(0, 500), distance_km: Math.round(hav([f.lat, f.lon], [t.lat, t.lon]) * 10) / 10 };
}

// ---------- screens ----------
function render() {
  if (lmap) { try { lmap.remove(); } catch (e) { } lmap = null; }
  view = viewOf();
  renderAcct();
  if (!sb) return;
  if (!uid) {
    $('view').innerHTML = '<section class="tc-card fl-signin"><h1>Flight log</h1><p>Keep a log of your flights and tick the countries you have been to. It is kept under your account and is yours alone.</p>'
      + '<p><button type="button" class="btn primary" id="needLogin">Sign in or create an account</button></p><p><a href="../">Back to the front page</a></p></section>';
    $('needLogin').onclick = openAuth; return;
  }
  if (!loaded) { $('view').innerHTML = '<p class="empty">Loading…</p>'; return; }
  $('view').innerHTML = view === 'countries' ? renderCountries() : view === 'stats' ? renderStats() : renderLog();
  bind(); if (view === 'countries') mountCountries();
  if (pending && $('modal').hidden) { const b = where(pending); if (b) try { b.focus(); } catch (e) { } }
}
// A flight saved without a date, or whose aircraft is a guess, says so on its row; Edit fixes either. (The "To complete"
// view that listed these flights was removed. A flight with no aircraft at all is not marked: "Not known" is an answer.)
const lacks = f => f.date === UNKNOWN;
const plane = () => window.TCNav ? window.TCNav.icon('plane').outerHTML : '';
const rowHtml = f => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(f.date || ''), known = m && !lacks(f);
  const chips = [`<span class="air">${esc(f.airline || 'Airline not set')}</span>`, `<span>${fmtN(f.distance_km)} km</span>`];
  if (f.aircraft) chips.push(`<span>${esc(f.aircraft)}${f.aircraft_guess ? ' <i class="tag guess">guess</i>' : ''}</span>`);
  if (f.cabin && f.cabin !== 'economy') chips.push(`<span>${esc(CABINS[f.cabin] || '')}</span>`);
  if (lacks(f)) chips.push('<span class="miss">Date missing</span>');
  return `<article class="frow" data-id="${esc(f.id)}"${lacks(f) || f.aircraft_guess ? ' data-miss="1"' : ''}><div class="fdate">${known ? `<b>${+m[3]}</b><span>${MON[+m[2] - 1]} ${m[1]}</span>` : '<b>?</b><span>No date</span>'}</div>
  <div class="fmain"><h3 class="froute"><span class="code">${esc(f.from_code)}</span><span class="fline">${plane()}<span class="vh"> to </span></span><span class="code">${esc(f.to_code)}</span></h3>
  <div class="fnames">${esc(f.from_name)} to ${esc(f.to_name)}</div><div class="fchips">${chips.join('')}</div>${f.notes ? `<div class="fnote">${esc(f.notes)}</div>` : ''}</div>
  <button type="button" class="tc-textbtn" data-edit="${esc(f.id)}" aria-label="Edit the flight ${esc(f.from_code)} to ${esc(f.to_code)}">Edit</button></article>`; };
// the Log list: one heading per year, newest first; flights with no date are under "Date not known"
function listHtml(list) {
  const yearOf = f => f.date === UNKNOWN ? '' : String(f.date || '').slice(0, 4), groups = [];
  list.slice(0, 400).forEach(f => { const y = yearOf(f), g = groups[groups.length - 1]; if (g && g.y === y) g.rows.push(f); else groups.push({ y, rows: [f] }); });
  return groups.map(g => { const all = list.filter(x => yearOf(x) === g.y);
    return `<h2 class="tc-h">${g.y ? esc(g.y) : 'Date not known'}<small>${all.length} ${all.length === 1 ? 'flight' : 'flights'} · ${fmtN(all.reduce((a, x) => a + x.distance_km, 0))} km</small></h2><div class="fl-year">${g.rows.map(rowHtml).join('')}</div>`; }).join('');
}
function matches(f) { const q = query.trim().toLowerCase(); return !q || [f.from_code, f.to_code, f.from_name, f.to_name, f.airline, f.aircraft, f.notes].some(x => String(x || '').toLowerCase().includes(q)); }
function renderLog() {
  const list = sorted().filter(matches);
  return `<div class="fl-acts"><button type="button" class="btn primary" id="addFlight">Add a flight</button>${flights.length ? '<button type="button" class="btn" id="backup">Download a backup</button>' : '<button type="button" class="btn" id="importBtn">Import flights from a file</button>'}</div><input type="file" id="importFile" accept=".json,application/json" hidden>
    ${flights.length ? `<label class="fld">Search by airport, airline or aircraft<input id="q" type="search" value="${esc(query)}" placeholder="LHR, Example Air, 737"></label><p class="fl-line" id="qCount" role="status">${list.length} of ${flights.length} flights</p>` : '<section class="tc-card" id="noFlights"><p class="fl-line">No flights yet. Add your first one, or import a flight log file.</p></section>'}
    <div id="flist">${listHtml(list)}</div>`;
}
function stats() {
  const cnt = k => { const c = {}; flights.forEach(f => { const v = k(f); (Array.isArray(v) ? v : [v]).forEach(x => { if (x) c[x] = (c[x] || 0) + 1; }); }); return Object.entries(c).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])); };
  const km = flights.reduce((a, f) => a + f.distance_km, 0), byKm = flights.slice().sort((a, b) => b.distance_km - a.distance_km);
  return { n: flights.length, km, hours: flights.reduce((a, f) => a + hoursOf(f), 0), co2: flights.reduce((a, f) => a + co2Of(f), 0), longest: byKm[0], shortest: byKm[byKm.length - 1],
    airports: cnt(f => [f.from_code, f.to_code]), airlines: cnt(f => f.airline), routes: cnt(routeKey), aircraft: cnt(f => f.aircraft) };
}
// A card of rows, a label on the left and a figure on the right (tc-facts in tc.css). rows: [label, figure, small line under the label]
const facts = rows => `<dl class="tc-facts">${rows.map(([k, v, s]) => `<div><dt>${esc(k)}${s ? `<small>${esc(s)}</small>` : ''}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`;
const card = (title, id, rows) => `<h2 class="tc-h">${title}</h2><section class="tc-card" id="${id}">${rows.length ? facts(rows) : '<p class="fl-line">Nothing yet.</p>'}</section>`;
function renderStats() {
  if (!flights.length) return '<section class="tc-card" id="noStats"><p class="fl-line">Statistics appear once the log has flights.</p></section>';
  const s = stats(), A = airports(), nm = c => (A[c] ? A[c].name.replace(/\s+(International\s+)?Airport$/i, '') + ' ' : '') + '(' + c + ')', fl = f => `${f.from_code} to ${f.to_code} · ${fmtN(f.distance_km)} km`;
  const biz = flights.filter(f => f.cabin && f.cabin !== 'economy').length, top = (rows, n) => rows.slice(0, n).map(([k, v]) => [k, v + '×']);
  return `<div class="fl-acts"><button type="button" class="btn" id="shareCard">Share card</button></div><div class="fl-cols"><div>
    ${card('Totals', 'stTotals', [['Flights', fmtN(s.n)], ['Distance', fmtN(s.km) + ' km', (s.km / 40075).toFixed(1) + ' times around the Earth · ' + Math.round(s.km / 3844) + '% of the way to the Moon'],
      ['Time in the air', fmtN(s.hours) + ' h', 'about ' + (s.hours / 24).toFixed(1) + ' days, estimated from distance'], ['CO₂e', (s.co2 / 1000).toFixed(1) + ' t', 'your share as a passenger, an estimate'],
      ['Airports', String(s.airports.length)], ['Airlines', String(s.airlines.length)]])}
    ${card('Records', 'stRecords', [['Longest flight', fl(s.longest)], ['Shortest flight', fl(s.shortest)], ['Most-flown route', s.routes[0][0] + ' · ' + s.routes[0][1] + '×'],
      ['Most-used aircraft', s.aircraft.length ? s.aircraft[0][0] + ' · ' + s.aircraft[0][1] + '×' : 'Not known'], ['Average flight', fmtN(s.km / s.n) + ' km']])}
    </div><div>
    ${card('Top airports', 'stAirports', top(s.airports.map(([c, v]) => [nm(c), v]), 5))}${card('Top routes', 'stRoutes', top(s.routes, 5))}${card('Top airlines', 'stAirlines', top(s.airlines, 5))}${card('Aircraft', 'stAircraft', top(s.aircraft, 8))}
    </div></div>
    <p class="asof">How the estimates are made. Airports count departures and arrivals; a route counts both directions. Distance is the shortest path between the two airports. Time in the air assumes about 800 km/h plus half an hour per flight. CO₂e uses UK government (DESNZ) 2025 factors per passenger-kilometre, including the extra warming effect of flying at altitude: economy 0.126 kg under 3,700 km and 0.117 kg above; business 0.189 kg and 0.339 kg. ${biz} of your flights are counted in a premium cabin. The factors were taken from a third-party copy of the official table, so treat the total as a rough guide.</p>`;
}
const typeOptions = cur => `<option value="">Not known</option>` + TYPES.concat(['Other']).map(t => `<option ${cur === t ? 'selected' : ''}>${esc(t)}</option>`).join('') + (cur && cur !== 'Other' && !TYPES.includes(cur) ? `<option selected>${esc(cur)}</option>` : '');

// ---------- add / edit ----------
// Arriving from a trip guide ("Log the flight"): the form opens with what the booking knew. Nothing is saved until you press Save.
let prefilled = false;
function prefill() {
  const q = new URLSearchParams(location.search); if (prefilled || !q.has('add')) return; prefilled = true;
  const A = airports(), code = c => A[String(c || '').toUpperCase()] ? String(c).toUpperCase() : '';
  flightForm(null, { date: /^\d{4}-\d{2}-\d{2}$/.test(q.get('date') || '') ? q.get('date') : today(), airline: String(q.get('airline') || '').slice(0, 60), from_code: code(q.get('from')), to_code: code(q.get('to')), aircraft: '', cabin: 'economy', notes: '' });
  try { history.replaceState(null, '', location.pathname); } catch (e) { }
}
function flightForm(f, start) {
  const v = f || start || { date: today(), airline: '', from_code: '', to_code: '', aircraft: '', cabin: 'economy', notes: '' }, A = airports();
  const lab = c => A[c] ? A[c].name + ' (' + c + ')' : '', airlines = [...new Set(flights.map(x => x.airline).filter(Boolean))].sort();
  modal(`<h3 id="modalTitle">${f ? 'Edit flight' : 'Add a flight'}</h3>
    <div class="two"><label class="fld">Date<input type="date" id="fDate" value="${v.date === UNKNOWN ? '' : esc(v.date)}"></label><label class="fld">Airline<input id="fAirline" list="fAirlines" maxlength="60" value="${esc(v.airline)}" placeholder="British Airways"><datalist id="fAirlines">${airlines.map(a => `<option value="${esc(a)}">`).join('')}</datalist></label></div>
    <label class="fld">From<input id="fFrom" autocomplete="off" value="${esc(lab(v.from_code))}" data-code="${esc(v.from_code)}" placeholder="City, airport name or code"></label><div class="sug" id="fFromS" hidden></div>
    <label class="fld">To<input id="fTo" autocomplete="off" value="${esc(lab(v.to_code))}" data-code="${esc(v.to_code)}" placeholder="City, airport name or code"></label><div class="sug" id="fToS" hidden></div>
    <div class="two"><label class="fld">Aircraft<select id="fAircraft">${typeOptions(v.aircraft)}</select></label><label class="fld">Cabin<select id="fCabin">${Object.entries(CABINS).map(([k, l]) => `<option value="${k}" ${v.cabin === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
    ${f && f.aircraft_guess ? '<label class="fl-check"><input type="checkbox" id="fGuess" checked><span>The aircraft is a guess. Untick it once you are sure.</span></label>' : ''}
    <label class="fld">Notes<textarea class="ta" id="fNotes" rows="2" maxlength="500">${esc(v.notes)}</textarea></label>
    <p class="hint">Leave the date empty if you do not know it; it is saved as 1 Jan 2000.</p><p class="err" id="fErr" role="alert"></p>
    <div class="row">${f ? '<button class="btn" type="button" id="fDel">Delete</button>' : ''}<button class="btn" type="button" id="fX">Cancel</button><button class="btn primary" type="button" id="fOk">Save</button></div>`, () => {
    const pick = (inp, box) => { inp.oninput = () => { inp.dataset.code = ''; const r = searchAirports(inp.value); box.hidden = !r.length; box.innerHTML = r.map(a => `<button type="button" data-c="${esc(a.code)}">${esc(a.name)} (${esc(a.code)})${a.city ? ' · ' + esc(a.city) : ''} · ${esc(a.cc)}</button>`).join(''); box.querySelectorAll('button').forEach(b => b.onclick = () => { inp.value = lab(b.dataset.c); inp.dataset.code = b.dataset.c; box.hidden = true; }); }; };
    pick($('fFrom'), $('fFromS')); pick($('fTo'), $('fToS'));
    $('fX').onclick = closeModal;
    $('fOk').onclick = async () => {
      const fc = $('fFrom').dataset.code, tc = $('fTo').dataset.code;
      if (!A[fc] || !A[tc]) { $('fErr').textContent = 'Choose both airports from the suggestions that appear as you type.'; return; }
      if (fc === tc) { $('fErr').textContent = 'The two airports are the same.'; return; }
      const air = $('fAircraft').value, row = clean({ date: $('fDate').value, airline: $('fAirline').value, from_code: fc, to_code: tc, aircraft: air, aircraft_guess: !!(f && f.aircraft_guess && air === f.aircraft && $('fGuess') && $('fGuess').checked), cabin: $('fCabin').value, notes: $('fNotes').value });
      $('fOk').disabled = true;
      try {
        const res = f ? await sb.from('flights').update(row).eq('id', f.id).select().maybeSingle() : await sb.from('flights').insert(row).select().maybeSingle();
        if (res.error || !res.data) { $('fErr').textContent = 'Could not save (' + (res.error && res.error.code || 'error') + ').'; $('fOk').disabled = false; return; }
        if (f) flights[flights.findIndex(x => x.id === f.id)] = res.data; else flights.push(res.data);
        closeModal(); toast(f ? 'Flight saved' : 'Flight added'); render();
      } catch (x) { $('fErr').textContent = 'Could not save: are you offline?'; $('fOk').disabled = false; }
    };
    if (f) $('fDel').onclick = async () => {
      if (!confirm('Delete the flight ' + f.from_code + ' → ' + f.to_code + '?')) return;
      try { const { error } = await sb.from('flights').delete().eq('id', f.id); if (error) { $('fErr').textContent = 'Could not delete.'; return; } flights = flights.filter(x => x.id !== f.id); closeModal(); toast('Flight deleted'); render(); } catch (x) { $('fErr').textContent = 'Could not delete: are you offline?'; }
    };
  });
}
async function importFile(file) {
  try {
    const o = JSON.parse(await file.text()), A = airports();
    if (!o || o.format !== 'flights-v1' || !Array.isArray(o.flights)) { toast('This is not a flight log file'); return; }
    const rows = o.flights.filter(x => x && A[x.from_code] && A[x.to_code] && x.from_code !== x.to_code).slice(0, 2000).map(clean);
    if (!rows.length) { toast('No flights found in the file'); return; }
    if (!confirm('Import ' + rows.length + ' flights into your log?')) return;
    const { error } = await sb.from('flights').insert(rows);
    if (error) { toast('Import failed (' + (error.code || 'error') + ')'); return; }
    toast(rows.length + ' flights imported'); loaded = false; render(); load();
  } catch (e) { toast('Could not read the file'); }
}
function backup() {
  const cols = ['date', 'airline', 'from_code', 'from_name', 'to_code', 'to_name', 'aircraft', 'aircraft_guess', 'cabin', 'distance_km', 'notes'];
  const cell = v => { let s = String(v == null ? '' : v); if (/^[=+\-@]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };   // a leading ' stops spreadsheet programs running a cell as a formula
  const csv = [cols.join(',')].concat(sorted().map(f => cols.map(c => cell(f[c])).join(','))).join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })); a.download = 'flight-log-' + today() + '.csv'; document.body.appendChild(a); a.click(); a.remove();
  toast('Backup downloaded');
}
// ---------- countries visited ----------
// Your own list, ticked by hand: a country reached by car or on foot counts, and a flight never ticks one for you.
const lsGet = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } };
const CONT = [['EU', 'Europe'], ['AS', 'Asia'], ['AF', 'Africa'], ['NA', 'North America'], ['SA', 'South America'], ['OC', 'Oceania']];
let CL = null;
function countries() {
  if (!CL) { CL = { list: [], by: {} }; String(window.COUNTRIES || '').split('\n').forEach(l => { const p = l.split('|'); if (p.length === 3 && /^[A-Z]{2}$/.test(p[0])) { const c = { code: p[0], name: p[1], cont: p[2] }; CL.list.push(c); CL.by[c.code] = c; } }); }
  return CL;
}
// The target: the countries of your bucket list entries that are not done yet (the Bucket list page). A country
// comes from an entry's country and from the places on it; an entry that only names a city is not counted here.
let goal = new Set();
function goalCodes(bucket) {
  const W = window.TCWorld, C = countries(), out = new Set(); if (!W) return out;
  (Array.isArray(bucket) ? bucket : []).slice(0, 200).forEach(x => {
    if (!x || x.done === true) return;
    [x.country].concat((Array.isArray(x.stops) ? x.stops.slice(0, 19) : []).map(s => s && s.country)).forEach(n => { const c = typeof n === 'string' ? W.codeOf(n) : ''; if (c && C.by[c]) out.add(c); });
  });
  return out;
}
const toGo = () => { const C = countries(); return [...goal].filter(c => !visited.has(c)).sort((a, b) => C.by[a].name.localeCompare(C.by[b].name)); };
// Countries your flights started or ended in that are not ticked yet: offered as a suggestion only.
function suggested() {
  const A = airports(), C = countries(), hide = new Set(Array.isArray(lsGet('cc-hide')) ? lsGet('cc-hide') : []), out = new Set();
  flights.forEach(f => [f.from_code, f.to_code].forEach(c => { const cc = A[c] && A[c].cc; if (cc && C.by[cc] && !visited.has(cc) && !hide.has(cc)) out.add(cc); }));
  return [...out].sort((a, b) => C.by[a].name.localeCompare(C.by[b].name));
}
function countryLists() {
  const C = countries(), q = cq.trim().toLowerCase();
  return CONT.map(([k, label]) => {
    const all = C.list.filter(c => c.cont === k), rows = all.filter(c => !q || c.name.toLowerCase().includes(q)); if (!rows.length) return '';
    return `<h2 class="tc-h">${label}<small>${all.filter(c => visited.has(c.code)).length} visited</small></h2><section class="tc-card"><div class="ccgrid">${rows.map(c => `<label class="cc${visited.has(c.code) ? ' on' : ''}"><input type="checkbox" data-cc="${c.code}" ${visited.has(c.code) ? 'checked' : ''}><span>${esc(c.name)}</span></label>`).join('')}</div></section>`;
  }).join('') || '<section class="tc-card"><p class="fl-line">No country matches.</p></section>';
}
function renderCountries() {
  if (!visitedOk) return '<div class="warnbox">The database is not up to date, so countries cannot be saved yet: see "Updating" in WEBAPP.md.</div>';
  const C = countries(), sg = suggested(), tg = toGo();
  return `<div class="fl-acts"><button type="button" class="btn" id="shareCard">Share card</button></div>
    <section class="tc-card" id="ccFigures"><dl class="tc-facts"><div><dt>Countries visited${tg.length ? '<small>and your target: these plus the countries on your bucket list</small>' : ''}</dt><dd id="ccCount">${visited.size}${tg.length ? ' / ' + (visited.size + tg.length) : ''}</dd></div>
      ${tg.length ? `<div><dt>Still to go, from your bucket list<small id="ccGoal">${esc(tg.map(c => C.by[c].name).join(', '))}. They are shaded on the map.</small></dt><dd id="ccToGo">${tg.length}</dd></div>` : ''}</dl></section>
    ${sg.length ? `<h2 class="tc-h">From your flights</h2><section class="tc-card fl-sugg" id="ccSugg"><p>Your flights started or ended in ${sg.length === 1 ? 'a country that is' : sg.length + ' countries that are'} not ticked: ${esc(sg.map(c => C.by[c].name).join(', '))}.</p><div class="fl-acts"><button type="button" class="btn primary" id="ccAll">Add ${sg.length === 1 ? 'it' : 'them all'}</button><button type="button" class="btn" id="ccHide">Do not suggest these</button></div></section>` : ''}
    <section class="tc-card cc-map"><div id="ccmap" class="lmap world ccmap" role="img" aria-label="World map: the countries you have visited are filled in"></div></section>
    <p class="fl-line">Tap a country on the map to tick or untick it. Small countries are easier to find in the list below.</p>
    <label class="fld">Search a country<input id="cq" type="search" value="${esc(cq)}" placeholder="Vatican City"></label>
    <div id="cclist">${countryLists()}</div>
    <p class="asof">The list has the 193 member states of the United Nations plus Vatican City and Palestine. Tick the countries you have been to, however you got there.</p>`;
}
// The same list on a map: visited countries filled, the rest pale. No map tiles: the shapes are part of the site.
let ccView = null;
function mountCountries() {
  const el = $('ccmap'); if (!el) return;
  const L = window.L, W = window.TCWorld, C = countries();
  if (!L || !W || !W.shapes().length) { el.parentNode.hidden = true; return; }
  try {
    const still = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);   // no gliding zoom for someone who asked for less motion
    lmap = L.map(el, { minZoom: 0, maxZoom: 6, zoomSnap: 0.25, attributionControl: false, maxBounds: [[-85, -200], [85, 200]], worldCopyJump: false, zoomAnimation: !still, fadeAnimation: !still, inertia: !still });
    const layer = L.geoJSON(W.geojson(), {
      filter: f => f.properties.name !== 'Antarctica',
      style: f => ({ className: 'cshape' + (f.properties.code ? '' : ' nocode') + (visited.has(f.properties.code) ? ' on' : goal.has(f.properties.code) ? ' goal' : ''), weight: 0.6 }),
      onEachFeature: (f, lyr) => {
        const code = f.properties.code, name = code && C.by[code] ? C.by[code].name : f.properties.name, tip = document.createElement('span');
        tip.textContent = name + (code ? (visited.has(code) ? ': visited' : goal.has(code) ? ': on your bucket list' : '') : ': not in the list');
        lyr.bindTooltip(tip, { sticky: true });
        if (code && C.by[code]) lyr.on('click', () => { ccView = { c: lmap.getCenter(), z: lmap.getZoom() }; setVisited([code], !visited.has(code)); });
      }
    }).addTo(lmap);
    if (ccView) lmap.setView(ccView.c, ccView.z, { animate: false }); else lmap.fitBounds([[-55, -168], [78, 180]]);
    lmap.on('moveend', () => { ccView = { c: lmap.getCenter(), z: lmap.getZoom() }; });
  } catch (e) { el.parentNode.hidden = true; }
}
function bindCountries() { $('view').querySelectorAll('[data-cc]').forEach(b => b.onchange = () => setVisited([b.dataset.cc], b.checked, true)); }
async function setVisited(codes, on, fromList) {
  const C = countries(); codes = codes.filter(c => C.by[c] && visited.has(c) !== on); if (!codes.length) return;
  const again = () => { render(); if (fromList) { const b = $('view').querySelector('[data-cc="' + codes[0] + '"]'); if (b) try { b.focus(); } catch (e) { } } };   // the tick box keeps the keyboard
  codes.forEach(c => on ? visited.add(c) : visited.delete(c)); again();
  try {
    const r = on ? await sb.from('visited_countries').insert(codes.map(code => ({ code }))) : await sb.from('visited_countries').delete().eq('code', codes[0]);
    if (r.error) throw new Error(r.error.code || 'error');
    toast(on ? (codes.length === 1 ? C.by[codes[0]].name + ' added' : codes.length + ' countries added') : C.by[codes[0]].name + ' removed');
  } catch (e) { codes.forEach(c => on ? visited.delete(c) : visited.add(c)); again(); toast('Could not save. Are you offline?'); }
}

// ---------- share card: a picture with the headline numbers, drawn on this device ----------
const ART = {
  countries: '<circle cx="38" cy="40" r="28" fill="#FAC775"/><path d="M22 30c6-6 14-4 16 2s-4 8-2 14-6 8-12 4-6-14-2-20z" fill="#BA7517"/><path d="M46 26c6-2 12 2 14 8s-2 12-8 12-8-6-8-10 0-8 2-10z" fill="#BA7517"/><path d="M40 56c4-2 8 0 8 4s-6 6-10 4-2-6 2-8z" fill="#BA7517"/><path d="M28 14c-4 0-7 3-7 7 0 5 7 12 7 12s7-7 7-12c0-4-3-7-7-7z" fill="#993C1D"/><path d="M54 22c-3 0-5.5 2.4-5.5 5.5 0 4 5.5 9.5 5.5 9.5s5.5-5.5 5.5-9.5c0-3.1-2.5-5.5-5.5-5.5z" fill="#993C1D"/><circle cx="28" cy="21" r="2.5" fill="#fff"/><circle cx="54" cy="27.5" r="2" fill="#fff"/>',
  flights: '<path d="M8 58C20 34 40 26 62 24" fill="none" stroke="#EF9F27" stroke-width="2.5" stroke-dasharray="1 7" stroke-linecap="round"/><circle cx="8" cy="58" r="4" fill="#BA7517"/><ellipse cx="24" cy="18" rx="10" ry="4" fill="#FAC775"/><ellipse cx="32" cy="15" rx="7" ry="4" fill="#FAC775"/><g transform="translate(54 24) rotate(-12)"><path d="M-16 -3h22c4 0 8 1.5 8 3s-4 3-8 3h-22z" fill="#993C1D"/><path d="M-4 -3l-8-13h5l12 13z" fill="#BA7517"/><path d="M-4 3l-8 13h5l12-13z" fill="#BA7517"/><path d="M-16 -3l-4-7h4l5 7z" fill="#BA7517"/></g>',
  earth: '<ellipse cx="38" cy="38" rx="34" ry="13" fill="none" stroke="#EF9F27" stroke-width="2" transform="rotate(-20 38 38)"/><circle cx="38" cy="38" r="19" fill="#FAC775"/><path d="M27 30c4-4 10-3 11 1s-3 6-2 10-4 6-8 3-4-10-1-14z" fill="#BA7517"/><path d="M44 28c4-1 8 2 9 6s-2 8-5 8-6-4-6-7 0-6 2-7z" fill="#BA7517"/><path d="M22 44a19 19 0 0 0 32 4" fill="none" stroke="#FAEEDA" stroke-width="5"/><g transform="translate(66 22) rotate(40)"><path d="M-7 -1.5h10c2 0 4 .7 4 1.5s-2 1.5-4 1.5h-10z" fill="#993C1D"/><path d="M-2 -1.5l-4-6h2.5l6 6zM-2 1.5l-4 6h2.5l6-6z" fill="#993C1D"/></g>'
};
function cardRows(o) {
  const km = flights.reduce((a, f) => a + (+f.distance_km || 0), 0), rows = [];
  if (o.countries) rows.push(['countries', String(visited.size), visited.size === 1 ? 'country visited' : 'countries visited']);
  if (o.flights) rows.push(['flights', fmtN(flights.length), flights.length === 1 ? 'flight taken' : 'flights taken']);
  if (o.earth) rows.push(['earth', (km / 40075).toFixed(1) + '×', 'around the Earth']);
  return rows;
}
function cardSvg(o) {
  const rows = cardRows(o), W = 1080, top = 300, rh = 300, gap = 36, H = top + rows.length * (rh + gap) + 44, F = 'font-family="Helvetica, Arial, sans-serif"';
  const name = String(o.name || '').trim().slice(0, 24), title = name ? name + (/s$/i.test(name) ? '’' : '’s') + ' travels so far' : 'My travels so far';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">
<rect width="${W}" height="${H}" rx="56" fill="#FAEEDA"/>
<text x="80" y="130" ${F} font-size="38" letter-spacing="3" fill="#854F0B">TRAVEL COMPANION</text>
<text x="80" y="220" ${F} font-size="56" font-weight="bold" fill="#633806">${esc(title)}</text>
${rows.map(([k, n, l], i) => { const y = top + i * (rh + gap); return `<g data-row="${k}"><rect x="64" y="${y}" width="${W - 128}" height="${rh}" rx="40" fill="#ffffff"/><g transform="translate(104 ${y + 36}) scale(3)">${ART[k]}</g><text x="400" y="${y + 168}" ${F} font-size="150" font-weight="bold" fill="#412402">${esc(n)}</text><text x="404" y="${y + 236}" ${F} font-size="46" fill="#854F0B">${esc(l)}</text></g>`; }).join('\n')}
</svg>`;
}
function shareCard() {
  const o = Object.assign({ countries: true, flights: true, earth: true, name: '' }, lsGet('card-opts') || {}); o.name = String(o.name || '').slice(0, 24);
  const draw = () => { $('cardBox').innerHTML = cardSvg(o); $('cardMsg').textContent = cardRows(o).length ? '' : 'Choose at least one number.'; lsSet('card-opts', o); };
  modal(`<h3 id="modalTitle">Share card</h3><p class="hint">A picture with your headline numbers, made on this device. It shows no routes, dates or places.</p>
    <label class="fld">Your name (optional)<input id="cardName" maxlength="24" value="${esc(o.name)}" placeholder="Al"></label>
    <div class="linkrow">${[['countries', 'Countries'], ['flights', 'Flights'], ['earth', 'Around the Earth']].map(([k, l]) => `<label class="cc"><input type="checkbox" data-card="${k}" ${o[k] ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>
    <div id="cardBox" class="fl-card"></div><p class="err" id="cardMsg" role="alert"></p>
    <div class="row"><button class="btn" type="button" id="cardX">Close</button><button class="btn" type="button" id="cardShare" hidden>Share</button><button class="btn primary" type="button" id="cardGet">Download image</button></div>`, () => {
    draw(); $('cardX').onclick = closeModal;
    $('cardName').oninput = e => { o.name = e.target.value; draw(); };
    $('modalBody').querySelectorAll('[data-card]').forEach(b => b.onchange = () => { o[b.dataset.card] = b.checked; draw(); });
    const canShare = typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && typeof File === 'function'; $('cardShare').hidden = !canShare;
    const save = (blob, ext) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'my-travels.' + ext; document.body.appendChild(a); a.click(); a.remove(); toast('Image downloaded'); };
    const make = () => new Promise(res => {   // SVG to PNG; if the browser cannot do it, hand back the SVG itself
      const svg = cardSvg(o), svgBlob = new Blob([svg], { type: 'image/svg+xml' }); let done = false;
      const out = (b, ext) => { if (!done) { done = true; res([b, ext]); } };
      setTimeout(() => out(svgBlob, 'svg'), 3000);
      try {
        const img = new Image(), m = /width="(\d+)" height="(\d+)"/.exec(svg);
        img.onload = () => { try { const c = document.createElement('canvas'); c.width = +m[1]; c.height = +m[2]; c.getContext('2d').drawImage(img, 0, 0); c.toBlob(b => b ? out(b, 'png') : out(svgBlob, 'svg'), 'image/png'); } catch (e) { out(svgBlob, 'svg'); } };
        img.onerror = () => out(svgBlob, 'svg');
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      } catch (e) { out(svgBlob, 'svg'); }
    });
    $('cardGet').onclick = async () => { if (!cardRows(o).length) return; const [b, ext] = await make(); save(b, ext); };
    $('cardShare').onclick = async () => {
      if (!cardRows(o).length) return; const [b, ext] = await make();
      try { const f = new File([b], 'my-travels.' + ext, { type: b.type }); if (navigator.canShare({ files: [f] })) await navigator.share({ files: [f], title: 'My travels' }); else save(b, ext); } catch (e) { if (!e || e.name !== 'AbortError') save(b, ext); }
    };
  });
}
function bindRows(root) { root.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => flightForm(flights.find(f => f.id === b.dataset.edit))); }
function bind() {
  const v = $('view'), on = (id, fn) => { if ($(id)) $(id).onclick = fn; };
  on('shareCard', shareCard); on('ccAll', () => setVisited(suggested(), true)); on('ccHide', () => { lsSet('cc-hide', suggested()); render(); });
  if ($('cq')) $('cq').oninput = e => { cq = e.target.value; $('cclist').innerHTML = countryLists(); bindCountries(); };
  bindCountries();
  on('addFlight', () => flightForm(null)); on('backup', backup); on('importBtn', () => $('importFile').click());
  if ($('importFile')) $('importFile').onchange = e => { if (e.target.files[0]) importFile(e.target.files[0]); };
  if ($('q')) $('q').oninput = e => { query = e.target.value; const list = sorted().filter(matches); $('flist').innerHTML = listHtml(list); $('qCount').textContent = list.length + ' of ' + flights.length + ' flights'; bindRows($('flist')); };
  bindRows(v);
}
if (sb) setTimeout(() => { if (!uid && !loaded) render(); }, 1500);
})();
