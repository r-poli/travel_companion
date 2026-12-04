/* Flights: a private flight log. One row per flight in the Supabase table "flights", readable and writable
   only by the signed-in owner. The map and the statistics are computed in the browser and redraw after every change.
   Everything typed by the user is escaped before it is shown. */
(function () {
'use strict';
const CFG = window.TRIP_CONFIG || {};
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const status = $('status'); let st;
function toast(m) { status.textContent = m; status.classList.add('on'); clearTimeout(st); st = setTimeout(() => status.classList.remove('on'), 2600); }
function modal(html, onMount) { $('modalBody').innerHTML = html; $('modal').hidden = false; if (onMount) onMount(); }
function closeModal() { $('modal').hidden = true; $('modalBody').innerHTML = ''; }
$('modal').addEventListener('click', e => { if (e.target === $('modal')) closeModal(); });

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
// Points along the shortest path between two places, split where it crosses the date line.
function arc(a, b) {
  const p = Math.PI / 180, la1 = a[0] * p, lo1 = a[1] * p, la2 = b[0] * p, lo2 = b[1] * p;
  const d = 2 * Math.asin(Math.sqrt(Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin((lo2 - lo1) / 2) ** 2));
  if (!d) return [[a, b]];
  const n = Math.max(2, Math.round(d * 20)), segs = [[]]; let prev = null;
  for (let i = 0; i <= n; i++) {
    const f = i / n, A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(la1) * Math.cos(lo1) + B * Math.cos(la2) * Math.cos(lo2), y = A * Math.cos(la1) * Math.sin(lo1) + B * Math.cos(la2) * Math.sin(lo2), z = A * Math.sin(la1) + B * Math.sin(la2);
    const pt = [Math.atan2(z, Math.sqrt(x * x + y * y)) / p, Math.atan2(y, x) / p];
    if (prev && Math.abs(pt[1] - prev[1]) > 180) segs.push([]);
    segs[segs.length - 1].push(pt); prev = pt;
  }
  return segs.filter(s => s.length > 1);
}
const fmtN = n => Math.round(n).toLocaleString('en-GB');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || ''); return m ? +m[3] + ' ' + MON[+m[2] - 1] + ' ' + m[1] : ''; };
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const routeKey = f => [f.from_code, f.to_code].sort().join(' – ');

// ---------- sign-in ----------
let sb = null, uid = null, email = '', flights = [], loaded = false, view = 'log', query = '', lmap = null;
const okCfg = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(CFG.supabaseUrl || '') && !!CFG.supabaseKey && !/^sb_secret_/.test(CFG.supabaseKey);
if (okCfg && window.supabase && window.supabase.createClient) {
  try { sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey); sb.auth.onAuthStateChange((ev, s) => { setTimeout(() => onAuth(s), 0); }); } catch (e) { sb = null; }
}
if (!sb) { $('view').innerHTML = '<div class="warnbox">The flight log needs the database connection in config.js.</div>'; }
function onAuth(s) {
  const id = s && s.user ? s.user.id : null; if (id === uid && loaded) return;
  uid = id; email = id ? (s.user.email || '') : ''; loaded = false; flights = [];
  if (uid) load(); else render();
}
function openAuth() { $('authErr').textContent = ''; $('auth').hidden = false; $('authEmail').focus(); }
$('authCancel').onclick = () => $('auth').hidden = true;
$('auth').addEventListener('click', e => { if (e.target === $('auth')) $('auth').hidden = true; });
$('authForm').onsubmit = async e => {
  e.preventDefault(); $('authGo').disabled = true; $('authErr').textContent = '';
  try { const { error } = await sb.auth.signInWithPassword({ email: $('authEmail').value.trim(), password: $('authPass').value }); if (error) $('authErr').textContent = 'Sign-in failed: check email and password.'; else { $('authPass').value = ''; $('auth').hidden = true; } }
  catch (x) { $('authErr').textContent = 'Sign-in failed: are you offline?'; }
  $('authGo').disabled = false;
};
function renderAcct() {
  $('acct').innerHTML = !sb ? '' : uid ? `<span>● Signed in · ${esc(email)}</span><button class="btn sm" id="acctOut">Sign out</button>` : '<span>The flight log is private.</span><button class="btn sm" id="acctIn">Sign in</button>';
  if ($('acctIn')) $('acctIn').onclick = openAuth;
  if ($('acctOut')) $('acctOut').onclick = async () => { try { await sb.auth.signOut(); } catch (e) { } };
}

// ---------- data ----------
async function load() {
  try {
    const a = await sb.rpc('is_admin');   // the flight log belongs to the one admin account
    if (a.error) { $('tabs').innerHTML = ''; $('sub').textContent = ''; $('view').innerHTML = `<div class="warnbox">${/PGRST202|42883/.test(a.error.code || '') ? 'The database is not up to date: run setup.sql again in Supabase.' : 'Could not reach the database. The flight log needs a connection.'}</div>`; renderAcct(); return; }
    if (a.data !== true) { $('tabs').innerHTML = ''; $('sub').textContent = ''; $('view').innerHTML = '<div class="warnbox">This account has no access to the flight log.</div>'; renderAcct(); return; }
    const { data, error } = await sb.from('flights').select('*').order('date', { ascending: false }).order('created_at', { ascending: false });
    if (error) { $('view').innerHTML = `<div class="warnbox">${/42P01|PGRST205/.test(error.code || '') ? 'The database has no flights table yet: run setup.sql again in Supabase.' : 'Could not load the flights (' + esc(error.code || 'error') + ').'}</div>`; renderAcct(); return; }
    flights = data || []; loaded = true; render();
  } catch (e) { $('view').innerHTML = '<div class="warnbox">Could not reach the database. The flight log needs a connection.</div>'; renderAcct(); }
}
const sorted = () => flights.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '') || String(b.created_at || '').localeCompare(String(a.created_at || '')));
function clean(v) {   // what is sent to the database
  const A = airports(), f = A[v.from_code], t = A[v.to_code];
  return { date: /^\d{4}-\d{2}-\d{2}$/.test(v.date || '') ? v.date : UNKNOWN, airline: String(v.airline || '').trim().slice(0, 60), from_code: f.code, from_name: f.name, from_lat: f.lat, from_lon: f.lon, to_code: t.code, to_name: t.name, to_lat: t.lat, to_lon: t.lon,
    aircraft: String(v.aircraft || '').slice(0, 60), aircraft_guess: !!v.aircraft_guess, cabin: CABINS[v.cabin] ? v.cabin : 'economy', notes: String(v.notes || '').trim().slice(0, 500), distance_km: Math.round(hav([f.lat, f.lon], [t.lat, t.lon]) * 10) / 10 };
}

// ---------- screens ----------
function tabList() { const n = flights.filter(f => f.date === UNKNOWN || !f.aircraft || f.aircraft_guess).length; return [['log', 'Log'], ['map', 'Map'], ['stats', 'Stats'], ['miles', 'Milestones'], ['todo', `To complete <span class="cnt">${n}</span>`]]; }
function render() {
  if (lmap) { try { lmap.remove(); } catch (e) { } lmap = null; }
  renderAcct();
  if (!sb) return;
  if (!uid) { $('tabs').innerHTML = ''; $('sub').textContent = ''; $('view').innerHTML = '<div class="info"><h3>Private section</h3><p>Sign in to see and edit the flight log.</p><p><button class="btn primary" id="needLogin">Sign in</button></p></div>'; $('needLogin').onclick = openAuth; return; }
  if (!loaded) { $('view').innerHTML = '<div class="empty">Loading…</div>'; return; }
  $('sub').textContent = flights.length + (flights.length === 1 ? ' flight' : ' flights');
  $('tabs').innerHTML = tabList().map(([v, l]) => `<button class="tab" role="tab" aria-selected="${view === v}" data-v="${v}">${l}</button>`).join('');
  $('tabs').querySelectorAll('.tab').forEach(b => b.onclick = () => { view = b.dataset.v; render(); window.scrollTo({ top: 0 }); });
  $('view').innerHTML = view === 'map' ? renderMap() : view === 'stats' ? renderStats() : view === 'miles' ? renderMiles() : view === 'todo' ? renderTodo() : renderLog();
  bind(); if (view === 'map') mountMap();
}
const rowHtml = f => `<div class="frow" data-id="${esc(f.id)}"><h3><span class="code">${esc(f.from_code)} → ${esc(f.to_code)}</span> · ${esc(f.airline || 'Airline not set')}</h3><button class="linkbtn" data-edit="${esc(f.id)}">Edit ✎</button>
  <div class="m">${f.date === UNKNOWN ? 'Date not known (1 Jan 2000)' : esc(fmtDate(f.date))} · ${esc(f.from_name)} → ${esc(f.to_name)} · ${fmtN(f.distance_km)} km${f.aircraft ? ' · ' + esc(f.aircraft) + (f.aircraft_guess ? ' <span class="tag guess">guess</span>' : '') : ''}${f.cabin && f.cabin !== 'economy' ? ' · ' + esc(CABINS[f.cabin] || '') : ''}${f.notes ? ' · ' + esc(f.notes) : ''}</div></div>`;
function matches(f) { const q = query.trim().toLowerCase(); return !q || [f.from_code, f.to_code, f.from_name, f.to_name, f.airline, f.aircraft, f.notes].some(x => String(x || '').toLowerCase().includes(q)); }
function renderLog() {
  const list = sorted().filter(matches);
  return `<p class="linkrow"><button class="btn primary" id="addFlight">+ Add a flight</button>${flights.length ? '<button class="btn" id="backup">Download a backup</button>' : '<button class="btn" id="importBtn">Import earlier flights from a file</button>'}</p><input type="file" id="importFile" accept=".json,application/json" hidden>
    ${flights.length ? `<label class="fld">Search by airport, airline or aircraft<input id="q" type="search" value="${esc(query)}" placeholder="LHR, Ryanair, 737…"></label><p class="hint" id="qCount">${list.length} of ${flights.length} flights</p>` : '<div class="empty">No flights yet. Add your first one, or import the file prepared from your spreadsheet.</div>'}
    <div class="list" id="flist">${list.slice(0, 400).map(rowHtml).join('')}</div>`;
}
function stats() {
  const cnt = k => { const c = {}; flights.forEach(f => { const v = k(f); (Array.isArray(v) ? v : [v]).forEach(x => { if (x) c[x] = (c[x] || 0) + 1; }); }); return Object.entries(c).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])); };
  const km = flights.reduce((a, f) => a + f.distance_km, 0), byKm = flights.slice().sort((a, b) => b.distance_km - a.distance_km);
  return { n: flights.length, km, hours: flights.reduce((a, f) => a + hoursOf(f), 0), co2: flights.reduce((a, f) => a + co2Of(f), 0), longest: byKm[0], shortest: byKm[byKm.length - 1],
    airports: cnt(f => [f.from_code, f.to_code]), airlines: cnt(f => f.airline), routes: cnt(routeKey), aircraft: cnt(f => f.aircraft) };
}
const rank = (title, rows, n) => `<div class="info"><h3>${title}</h3><div class="rank">${rows.slice(0, n || 5).map(([k, v]) => `<span>${esc(k)}</span><span>${v}×</span>`).join('') || '<span>Nothing yet</span><span></span>'}</div></div>`;
function renderStats() {
  if (!flights.length) return '<div class="empty">Statistics appear once the log has flights.</div>';
  const s = stats(), A = airports(), nm = c => (A[c] ? (A[c].city || A[c].name) + ' ' : '') + '(' + c + ')', fl = f => `${f.from_code} → ${f.to_code}, ${fmtN(f.distance_km)} km`;
  const biz = flights.filter(f => f.cabin && f.cabin !== 'economy').length;
  return `<div class="kpis">
      <div class="kpi"><b>${fmtN(s.n)}</b><span>flights</span></div>
      <div class="kpi"><b>${fmtN(s.km)} km</b><span>flown · ${(s.km / 40075).toFixed(1)} times around the Earth · ${Math.round(s.km / 3844)}% of the way to the Moon</span></div>
      <div class="kpi"><b>${fmtN(s.hours)} h</b><span>in the air, about ${(s.hours / 24).toFixed(1)} days (estimated from distance)</span></div>
      <div class="kpi"><b>${(s.co2 / 1000).toFixed(1)} t</b><span>CO₂e, your share as a passenger (estimate)</span></div>
      <div class="kpi"><b>${s.airports.length}</b><span>airports</span></div>
      <div class="kpi"><b>${s.airlines.length}</b><span>airlines</span></div>
    </div>
    <div class="info"><h3>Records</h3><div class="rank"><span>Longest flight</span><span>${esc(fl(s.longest))}</span><span>Shortest flight</span><span>${esc(fl(s.shortest))}</span><span>Most-flown route</span><span>${esc(s.routes[0][0])}, ${s.routes[0][1]}×</span><span>Most-used aircraft</span><span>${s.aircraft.length ? esc(s.aircraft[0][0]) + ', ' + s.aircraft[0][1] + '×' : '—'}</span><span>Average flight</span><span>${fmtN(s.km / s.n)} km</span></div></div>
    ${rank('Top airports (departures and arrivals)', s.airports.map(([c, v]) => [nm(c), v]))}${rank('Top routes (both directions)', s.routes)}${rank('Top airlines', s.airlines)}${rank('Aircraft', s.aircraft, 8)}
    <p class="asof">How the estimates are made. Distance is the shortest path between the two airports. Time in the air assumes about 800 km/h plus half an hour per flight. CO₂e uses UK government (DESNZ) 2025 factors per passenger-kilometre, including the extra warming effect of flying at altitude: economy 0.126 kg under 3,700 km and 0.117 kg above; business 0.189 kg and 0.339 kg. ${biz} of your flights are counted in a premium cabin. The factors were taken from a third-party copy of the official table, so treat the total as a rough guide.</p>`;
}
function renderMiles() {
  if (!flights.length) return '<div class="empty">Milestones appear once the log has flights.</div>';
  const s = stats(), A = airports(), ends = flights.flatMap(f => [[f.from_code, f.from_lat, f.from_lon], [f.to_code, f.to_lat, f.to_lon]]);
  const ext = (i, hi) => ends.reduce((b, e) => (hi ? e[i] > b[i] : e[i] < b[i]) ? e : b), nm = e => (A[e[0]] ? (A[e[0]].city || A[e[0]].name) + ' ' : '') + '(' + e[0] + ')';
  const atl = flights.filter(f => (f.from_lon < -30) !== (f.to_lon < -30) && Math.abs(f.from_lon - f.to_lon) < 180 && Math.min(f.from_lon, f.to_lon) > -130).length;
  const eq = flights.filter(f => (f.from_lat < 0) !== (f.to_lat < 0)).length, long = flights.filter(f => f.distance_km >= 3700).length;
  const days = {}; flights.forEach(f => { if (f.date !== UNKNOWN) { (days[f.date] = days[f.date] || { n: 0, km: 0 }); days[f.date].n++; days[f.date].km += f.distance_km; } });
  const busiest = Object.entries(days).sort((a, b) => b[1].km - a[1].km)[0];
  const goal = (label, val, steps, unit) => { const next = steps.find(x => x > val), done = steps.filter(x => x <= val).pop(); return `<div class="mile"><i>${next ? '◔' : '●'}</i><div><b>${label}</b>: ${done ? 'passed ' + fmtN(done) + unit : 'not yet at ' + fmtN(steps[0]) + unit}${next ? ` · next ${fmtN(next)}${unit}, ${fmtN(next - val)}${unit} to go<div class="bar"><i style="width:${Math.min(100, Math.round(val / next * 100))}%"></i></div>` : ''}</div></div>`; };
  const flown = new Set(flights.map(f => f.aircraft).filter(Boolean)), cnt = Object.fromEntries(s.aircraft);
  return `<div class="info"><h3>Milestones</h3>
      ${goal('Flights', s.n, [50, 100, 150, 200, 250, 300, 400, 500], '')}${goal('Distance', s.km, [100000, 250000, 384400, 500000, 750000, 1000000], ' km')}${goal('Airports', s.airports.length, [25, 50, 75, 100, 150], '')}${goal('Airlines', s.airlines.length, [10, 20, 30, 40], '')}
      <div class="mile"><i>🌕</i><div>The Moon is 384,400 km away. You have flown ${Math.round(s.km / 3844)}% of that.</div></div>
      <div class="mile"><i>🌊</i><div><b>${atl}</b> Atlantic crossings · <b>${long}</b> long-haul flights (3,700 km or more) · <b>${eq}</b> crossings of the equator</div></div>
      <div class="mile"><i>🧭</i><div>Furthest north ${esc(nm(ext(1, true)))} · south ${esc(nm(ext(1, false)))} · east ${esc(nm(ext(2, true)))} · west ${esc(nm(ext(2, false)))}</div></div>
      ${busiest ? `<div class="mile"><i>📅</i><div>Biggest day of flying: ${esc(fmtDate(busiest[0]))}, ${busiest[1].n} ${busiest[1].n === 1 ? 'flight' : 'flights'}, ${fmtN(busiest[1].km)} km (dated flights only)</div></div>` : ''}</div>
    <div class="info"><h3>Aircraft collection</h3><p>${TYPES.filter(t => flown.has(t)).length} of ${TYPES.length} types flown.</p><div class="board">${TYPES.map(t => `<div class="${flown.has(t) ? 'on' : ''}"><b>${esc(t)}</b>${flown.has(t) ? cnt[t] + (cnt[t] === 1 ? ' flight' : ' flights') : 'not yet'}</div>`).join('')}</div></div>`;
}
const typeOptions = cur => `<option value="">Not known</option>` + TYPES.concat(['Other']).map(t => `<option ${cur === t ? 'selected' : ''}>${esc(t)}</option>`).join('') + (cur && cur !== 'Other' && !TYPES.includes(cur) ? `<option selected>${esc(cur)}</option>` : '');
function renderTodo() {
  const list = sorted().filter(f => f.date === UNKNOWN || !f.aircraft || f.aircraft_guess);
  if (!list.length) return '<div class="empty">Nothing to complete: every flight has a date and a confirmed aircraft.</div>';
  const nd = list.filter(f => f.date === UNKNOWN).length, ng = list.filter(f => f.aircraft_guess || !f.aircraft).length;
  return `<p class="sub">${nd} flights have no real date (shown as 1 Jan 2000) and ${ng} have an aircraft that is missing or a guess. Fill in what you remember and press Save on that row; leave the rest.</p>
    <div class="list">${list.slice(0, 250).map(f => `<div class="fill" data-id="${esc(f.id)}"><div><span class="code">${esc(f.from_code)} → ${esc(f.to_code)}</span> · ${esc(f.airline)} · ${fmtN(f.distance_km)} km${f.notes ? ' · ' + esc(f.notes) : ''}</div>
      <div class="two"><label class="fld">Date<input type="date" data-k="date" value="${f.date === UNKNOWN ? '' : esc(f.date)}"></label><label class="fld">Aircraft${f.aircraft_guess ? ' (guess)' : ''}<select data-k="aircraft">${typeOptions(f.aircraft)}</select></label></div>
      <div class="linkrow"><button class="btn sm primary" data-fill="${esc(f.id)}">Save</button>${f.aircraft_guess ? `<button class="btn sm" data-okguess="${esc(f.id)}">The guess is right</button>` : ''}</div></div>`).join('')}</div>`;
}
function renderMap() { return flights.length ? '<div class="mapbox"><div id="fmap" class="lmap world"></div></div><p class="note" id="mapNote">Dots are airports, larger the more often you used them. Lines are routes, thicker the more often you flew them. Tap one to list its flights.</p><div class="list" id="mapList"></div>' : '<div class="empty">The map appears once the log has flights.</div>'; }
function mountMap() {
  const el = $('fmap'); if (!el) return;
  if (!window.L) { el.outerHTML = '<div class="empty">The map is not available without a connection.</div>'; return; }
  const L = window.L;
  try {
    lmap = L.map(el, { worldCopyJump: true, minZoom: 1 });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 12, crossOrigin: true, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(lmap);
    const show = (title, list) => { $('mapNote').innerHTML = `<b>${esc(title)}</b> · ${list.length} ${list.length === 1 ? 'flight' : 'flights'}`; $('mapList').innerHTML = list.map(rowHtml).join(''); bindRows($('mapList')); };
    const routes = {}; flights.forEach(f => { const k = routeKey(f); (routes[k] = routes[k] || []).push(f); });
    Object.entries(routes).forEach(([k, list]) => { const f = list[0]; arc([f.from_lat, f.from_lon], [f.to_lat, f.to_lon]).forEach(seg => L.polyline(seg, { color: '#C2610C', weight: Math.min(7, 1 + list.length * 0.5), opacity: .55 }).addTo(lmap).bindTooltip(k + ' · ' + list.length + '×').on('click', () => show(k, list))); });
    const aps = {}; flights.forEach(f => [[f.from_code, f.from_lat, f.from_lon, f.from_name], [f.to_code, f.to_lat, f.to_lon, f.to_name]].forEach(([c, la, lo, n]) => { (aps[c] = aps[c] || { la, lo, n, list: [] }).list.push(f); }));
    const pts = [];
    Object.entries(aps).forEach(([c, a]) => { pts.push([a.la, a.lo]); L.circleMarker([a.la, a.lo], { radius: Math.min(14, 3 + Math.sqrt(a.list.length) * 1.4), color: '#fff', weight: 1.5, fillColor: '#101D30', fillOpacity: .9 }).addTo(lmap).bindTooltip(c + ' · ' + a.n + ' · ' + a.list.length + '×').on('click', () => show(c + ' ' + a.n, a.list)); });
    lmap.fitBounds(L.latLngBounds(pts).pad(0.08));
  } catch (e) { el.outerHTML = '<div class="empty">The map did not load.</div>'; lmap = null; }
}

// ---------- add / edit ----------
function flightForm(f) {
  const v = f || { date: today(), airline: '', from_code: '', to_code: '', aircraft: '', cabin: 'economy', notes: '' }, A = airports();
  const lab = c => A[c] ? A[c].name + ' (' + c + ')' : '', airlines = [...new Set(flights.map(x => x.airline).filter(Boolean))].sort();
  modal(`<h3>${f ? 'Edit flight' : 'Add a flight'}</h3>
    <div class="two"><label class="fld">Date<input type="date" id="fDate" value="${v.date === UNKNOWN ? '' : esc(v.date)}"></label><label class="fld">Airline<input id="fAirline" list="fAirlines" maxlength="60" value="${esc(v.airline)}" placeholder="British Airways"><datalist id="fAirlines">${airlines.map(a => `<option value="${esc(a)}">`).join('')}</datalist></label></div>
    <label class="fld">From<input id="fFrom" autocomplete="off" value="${esc(lab(v.from_code))}" data-code="${esc(v.from_code)}" placeholder="City, airport name or code"></label><div class="sug" id="fFromS" hidden></div>
    <label class="fld">To<input id="fTo" autocomplete="off" value="${esc(lab(v.to_code))}" data-code="${esc(v.to_code)}" placeholder="City, airport name or code"></label><div class="sug" id="fToS" hidden></div>
    <div class="two"><label class="fld">Aircraft<select id="fAircraft">${typeOptions(v.aircraft)}</select></label><label class="fld">Cabin<select id="fCabin">${Object.entries(CABINS).map(([k, l]) => `<option value="${k}" ${v.cabin === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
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
      const air = $('fAircraft').value, row = clean({ date: $('fDate').value, airline: $('fAirline').value, from_code: fc, to_code: tc, aircraft: air, aircraft_guess: f && f.aircraft_guess && air === f.aircraft, cabin: $('fCabin').value, notes: $('fNotes').value });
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
async function patch(id, change, msg) {
  try { const { data, error } = await sb.from('flights').update(change).eq('id', id).select().maybeSingle(); if (error || !data) { toast('Could not save'); return; } flights[flights.findIndex(x => x.id === id)] = data; toast(msg); render(); } catch (e) { toast('Could not save: are you offline?'); }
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
function bindRows(root) { root.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => flightForm(flights.find(f => f.id === b.dataset.edit))); }
function bind() {
  const v = $('view'), on = (id, fn) => { if ($(id)) $(id).onclick = fn; };
  on('addFlight', () => flightForm(null)); on('backup', backup); on('importBtn', () => $('importFile').click());
  if ($('importFile')) $('importFile').onchange = e => { if (e.target.files[0]) importFile(e.target.files[0]); };
  if ($('q')) $('q').oninput = e => { query = e.target.value; const list = sorted().filter(matches); $('flist').innerHTML = list.slice(0, 400).map(rowHtml).join(''); $('qCount').textContent = list.length + ' of ' + flights.length + ' flights'; bindRows($('flist')); };
  bindRows(v);
  v.querySelectorAll('[data-fill]').forEach(b => b.onclick = () => { const box = b.closest('.fill'), f = flights.find(x => x.id === b.dataset.fill), d = box.querySelector('[data-k="date"]').value, a = box.querySelector('[data-k="aircraft"]').value; patch(f.id, { date: /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : UNKNOWN, aircraft: a, aircraft_guess: f.aircraft_guess && a === f.aircraft }, 'Saved'); });
  v.querySelectorAll('[data-okguess]').forEach(b => b.onclick = () => patch(b.dataset.okguess, { aircraft_guess: false }, 'Marked as confirmed'));
}
if (sb) setTimeout(() => { if (!uid && !loaded) render(); }, 1500);
})();
