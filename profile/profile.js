/* Travel Companion: the profile, the home of Been. A signed-in person sees their own globe, totals, objectives,
   stamps and the next place on their bucket list. Everything is worked out on this device (TCLib) from what the
   person already saved: flights, visited countries (their own rows) and their row of user_data. Who may read what
   is decided by the database, never here.

   Reads:   my_account(); flights (9 columns); visited_countries (code); user_data (bucket, objectives, settings).
   Writes:  user_data.objectives, user_data.settings (the home city), visited_countries (insert / delete, as the
            flight log does), and summary_save(p) with the figures friends read (best effort).
   Device:  localStorage 'tc-profile' (the last data drawn, so the profile opens without a connection) and
            'tc-stamps-seen' (which stamps were already shown, so a new one lands once); both hold something about
            the person and must go at sign-out. sessionStorage 'tc-newtrip' as mylist.js writes it ("Plan this trip").
            Reads localStorage 'tc-best' ({ entryId: '010000000000' }), written by the Next page.
   Visitor: window.TCVisitor.merge(sb, uid) (visitor.js) runs once after sign-in: the countries ticked on the front
            page before the account existed are added to visited_countries. Nothing is ever removed by it.
   Hooks:   window.TCShare.open(data)             the Share button shows only when share.js is loaded
            window.TCFriends.mount(el, ctx)       the Friends tab shows only when friends.js is loaded
   Tests:   window.TCProfile = { data(), summary(), redraw() }

   Everything shown that comes from the database, the device or a person is escaped with esc(). */
(function () {
'use strict';
var CFG = window.TRIP_CONFIG || {}, L = window.TCLib, W = window.TCWorld, Nav = window.TCNav;
var $ = function (id) { return document.getElementById(id); };
var esc = function (s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); };
var lsGet = function (k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
var lsSet = function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } };
var status = $('status'), st = 0;
function toast(m) { status.textContent = m; status.classList.add('on'); clearTimeout(st); st = setTimeout(function () { status.classList.remove('on'); }, 2600); }
var still = function () { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };
var fmtN = function (n) { return Math.round(n).toLocaleString('en-GB'); };
var SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
var OFFLINE = 'Could not save. Are you offline?';

// ---------- the windows (one at a time): focus goes in, stays in (theme.js), and returns to the button that opened it ----------
var opener = '';
function modal(html, onMount) {
  var a = document.activeElement; opener = a && a.id ? a.id : '';
  $('modalBody').innerHTML = html; $('modal').hidden = false;
  if (onMount) onMount();
  focusIn();
}
function focusIn() { var f = $('modalBody').querySelector('[data-first]') || $('modalBody').querySelector('input, select, button, a[href]'); if (f) try { f.focus(); } catch (e) { } }
function closeModal() {
  if ($('modal').hidden) return;
  $('modal').hidden = true; $('modalBody').innerHTML = ''; tapSheet = null;
  var b = opener ? $(opener) : null; if (b) try { b.focus(); } catch (e) { }
}
$('modal').addEventListener('click', function (e) { if (e.target === $('modal')) closeModal(); });
document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('modal').hidden && !document.querySelector('.acc-veil:not([hidden])')) { e.preventDefault(); closeModal(); } });

// ---------- reference data ----------
var AP = null, CL = null;
function airports() {   // code -> { code, name, city, cc, lat, lon }
  if (!AP) { AP = { by: {}, list: [], cc: {} }; String(window.AIRPORTS || '').split('\n').forEach(function (l) { var p = l.split('|'); if (p.length === 6) { var a = { code: p[0], name: p[1], city: p[2], cc: p[3], lat: +p[4], lon: +p[5] }; AP.by[a.code] = a; AP.list.push(a); AP.cc[a.code] = a.cc; } }); }
  return AP;
}
function searchAirports(q) {
  q = String(q || '').trim().toLowerCase(); if (q.length < 2) return [];
  var A = airports(), out = [], seen = {}, add = function (a) { if (a && !seen[a.code] && out.length < 8) { seen[a.code] = 1; out.push(a); } }, i;
  add(A.by[q.toUpperCase()]);
  for (i = 0; i < A.list.length && out.length < 8; i++) if (A.list[i].name.toLowerCase().indexOf(q) === 0) add(A.list[i]);   // "Lisbon" finds Lisbon's own airport before a field near it
  for (i = 0; i < A.list.length && out.length < 8; i++) if (A.list[i].city.toLowerCase().indexOf(q) === 0) add(A.list[i]);
  for (i = 0; i < A.list.length && out.length < 8; i++) if (A.list[i].name.toLowerCase().indexOf(q) >= 0) add(A.list[i]);
  return out;
}
function countries() {   // by: code -> { code, name, cont }; cont: code -> continent
  if (!CL) { CL = { by: {}, cont: {} }; String(window.COUNTRIES || '').split('\n').forEach(function (l) { var p = l.split('|'); if (p.length === 3 && /^[A-Z]{2}$/.test(p[0])) { CL.by[p[0]] = { code: p[0], name: p[1], cont: p[2] }; CL.cont[p[0]] = p[2]; } }); }
  return CL;
}

// ---------- what the page knows ----------
var sb = null, globe = null, tapStart = null, tapSheet = null, counted = false, lastSent = '', friendsOn = false;
var S = fresh();
function fresh() { return { uid: null, email: '', me: null, flights: [], visited: [], bucket: [], objectives: [], settings: {}, loaded: false, offline: false, at: '', noCols: false, start: false, problem: '' }; }
var okCfg = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(CFG.supabaseUrl || '') && !!CFG.supabaseKey && !/^sb_secret_/.test(CFG.supabaseKey);
if (okCfg && L && window.supabase && window.supabase.createClient) {
  try {
    sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey);
    if (window.TCAccount) window.TCAccount.init(sb, { onAccount: function (me) { if (me && S.loaded && S.me && me.user_id === S.uid && (me.name !== S.me.name || me.color !== S.me.color)) { S.me = { user_id: me.user_id, name: me.name, color: me.color, admin: !!me.admin }; keep(); draw(); pushSummary(); } } });
    sb.auth.onAuthStateChange(function (ev, s) { setTimeout(function () { onAuth(s); }, 0); });
  } catch (e) { sb = null; }
}
if (!sb) { if (Nav) Nav.render({ current: 'been', signed: false }); $('view').innerHTML = '<div class="warnbox">The profile needs the database connection in config.js.</div>'; }
function onAuth(s) {
  var id = s && s.user ? s.user.id : null; if (id === S.uid && (S.loaded || !id)) { if (!id) draw(); return; }
  if (globe) { globe.stop(); globe = null; }
  S = fresh(); S.uid = id; S.email = id ? (s.user.email || '') : ''; counted = false; lastSent = ''; friendsOn = false;
  closeModal();
  if (id) load(); else draw();
}

function slim(f) { return { id: f.id, date: f.date, from_code: f.from_code, to_code: f.to_code, distance_km: f.distance_km, from_lat: f.from_lat, from_lon: f.from_lon, to_lat: f.to_lat, to_lon: f.to_lon }; }
function isEmpty() { return !S.visited.length && !S.flights.length && !S.bucket.length; }
async function load() {
  var uid = S.uid;
  try {
    var a = await sb.rpc('my_account');   // also makes sure the account's own rows exist
    if (uid !== S.uid) return;
    if (a.error) { if (/PGRST202|42883/.test(a.error.code || '')) { S.problem = 'The database needs the 3.0 update: run db/3.0-accounts.sql in Supabase.'; draw(); } else fromDevice(); return; }
    if (!a.data || !a.data.user_id) { S.problem = 'This account could not be loaded. Sign out and in again.'; draw(); return; }
    await mergeVisitor(uid);   // the countries ticked on the front page before signing in, once: read below with the rest
    if (uid !== S.uid) return;
    var fl = await sb.from('flights').select('id,date,from_code,to_code,distance_km,from_lat,from_lon,to_lat,to_lon');
    var vc = await sb.from('visited_countries').select('code');
    var ud = await sb.from('user_data').select('bucket,objectives,settings').maybeSingle(), noCols = false;
    if (ud.error) { ud = await sb.from('user_data').select('bucket').maybeSingle(); noCols = !ud.error; }   // before db/4.0-profile.sql: the bucket list alone
    if (uid !== S.uid) return;
    if (fl.error || vc.error || ud.error) { if (/42P01|PGRST205/.test((fl.error || vc.error || ud.error).code || '')) { S.problem = 'The database is not up to date: see "Updating" in WEBAPP.md.'; draw(); } else fromDevice(); return; }
    var C = countries(), row = ud.data || {};
    S.me = { user_id: a.data.user_id, name: a.data.name, color: a.data.color, admin: !!a.data.admin };
    S.flights = (fl.data || []).map(slim);
    S.visited = L.uniqCodes((vc.data || []).map(function (r) { return r.code; })).filter(function (c) { return C.by[c]; });
    S.bucket = Array.isArray(row.bucket) ? row.bucket.filter(function (x) { return x && typeof x === 'object' && typeof x.text === 'string'; }).slice(0, 200) : [];
    S.objectives = L.cleanObjectives(row.objectives);
    S.settings = row.settings && typeof row.settings === 'object' && !Array.isArray(row.settings) ? row.settings : {};
    S.noCols = noCols; S.loaded = true; S.offline = false; S.at = new Date().toISOString(); S.start = isEmpty();
    keep(); draw(); pushSummary();
  } catch (e) { if (uid === S.uid) fromDevice(); }
}
// A visitor who ticked countries on the front page and then signs in here keeps them: visitor.js moves the ticks kept on
// this device (localStorage 'tc-visitor') into visited_countries, once per person and page. It only ever adds rows, and
// it clears the device copy only after they are saved; when it cannot save, the ticks stay on the device for next time.
var mergedFor = '';
function mergeVisitor(uid) {
  var V = window.TCVisitor;
  if (!V || !V.merge || !sb || !uid || mergedFor === uid) return Promise.resolve(0);
  mergedFor = uid;
  try { return Promise.resolve(V.merge(sb, uid)).then(function (n) { return n || 0; }, function () { return 0; }); } catch (e) { return Promise.resolve(0); }
}
// Without a connection: the copy this device kept the last time the profile was drawn, for the same person only.
function fromDevice() {
  var c = lsGet('tc-profile');
  if (c && c.uid === S.uid && c.me && Array.isArray(c.flights) && Array.isArray(c.visited)) {
    S.me = c.me; S.flights = c.flights; S.visited = L.uniqCodes(c.visited); S.bucket = Array.isArray(c.bucket) ? c.bucket : []; S.objectives = L.cleanObjectives(c.objectives);
    S.settings = c.settings && typeof c.settings === 'object' ? c.settings : {}; S.at = typeof c.at === 'string' ? c.at : ''; S.loaded = true; S.offline = true; S.start = false;
  } else S.problem = 'Could not reach the database. Your profile needs a connection the first time it opens on this device.';
  draw();
}
function keep() { if (S.loaded && !S.offline) lsSet('tc-profile', { uid: S.uid, me: S.me, flights: S.flights, visited: S.visited, bucket: S.bucket, objectives: S.objectives, settings: S.settings, at: S.at }); }
function saveUD(patch) {
  if (!sb || !S.uid) return Promise.resolve(false);
  var v = { updated_at: new Date().toISOString() }; for (var k in patch) v[k] = patch[k];
  try { return sb.from('user_data').update(v).eq('user_id', S.uid).then(function (r) { return !r.error; }, function () { return false; }); } catch (e) { return Promise.resolve(false); }
}

// ---------- figures ----------
function totals() { return L.totals(S.flights, S.visited, countries().cont); }
function ctx() { return { flights: S.flights, visited: S.visited, contOf: countries().cont, bucket: S.bucket }; }
function home() {
  var s = S.settings || {}, code = typeof s.home === 'string' && /^[A-Z0-9]{3,4}$/.test(s.home) ? s.home : '';
  if (!code) return null;
  var a = airports().by[code], lat = typeof s.home_lat === 'number' ? s.home_lat : a ? a.lat : null, lon = typeof s.home_lon === 'number' ? s.home_lon : a ? a.lon : null;
  return { code: code, name: typeof s.home_name === 'string' && s.home_name ? s.home_name : a ? (a.city || a.name) : '', at: typeof lat === 'number' && typeof lon === 'number' && isFinite(lat) && isFinite(lon) ? [lat, lon] : null };
}
function placesOf(x) {   // as mylist.js: the entry's own pin first, then its stops
  var out = []; if (typeof x.lat === 'number' && typeof x.lon === 'number') out.push({ name: x.first || '', lat: x.lat, lon: x.lon });
  (Array.isArray(x.stops) ? x.stops : []).forEach(function (s) { if (s && typeof s.lat === 'number' && typeof s.lon === 'number') out.push({ name: s.name || '', lat: s.lat, lon: s.lon }); });
  return out;
}
var okBest = function (b) { return typeof b === 'string' && /^[01]{12}$/.test(b) && b.indexOf('1') >= 0; };
// An entry's best months: its own, else what the Next page worked out and kept on this device, else not known.
function bestOf(x) { if (okBest(x.best)) return x.best; var c = lsGet('tc-best'); return c && typeof c === 'object' && okBest(c[x.id]) ? c[x.id] : ''; }
function nextEntry() {
  var open = S.bucket.filter(function (x) { return x && !x.done; }), m = new Date().getMonth();
  var pick = L.nextUp(open.map(function (x) { return { id: x.id, best: bestOf(x), done: false, x: x }; }), m);
  return pick ? { x: pick.x, best: pick.best } : open[0] ? { x: open[0], best: '' } : null;
}
function entryCode(x) {
  if (typeof x.code === 'string' && /^[A-Za-z0-9]{3}$/.test(x.code)) return x.code.toUpperCase();
  var cc = W && typeof x.country === 'string' ? W.codeOf(x.country) : '';
  if (cc) return L.iso3(cc);
  return String(x.text || '').replace(/[^A-Za-zÀ-ɏ]/g, '').slice(0, 3).toUpperCase() || '---';
}
// Version 3.1's target on the flight log: the countries visited plus the countries of the bucket list still to go.
function oldTarget() {
  var C = countries(), go = {}, seen = {}; if (!W) return 0;
  S.visited.forEach(function (c) { seen[c] = 1; });
  S.bucket.forEach(function (x) {
    if (!x || x.done === true) return;
    [x.country].concat((Array.isArray(x.stops) ? x.stops.slice(0, 19) : []).map(function (s) { return s && s.country; })).forEach(function (n) { var c = typeof n === 'string' ? W.codeOf(n) : ''; if (c && C.by[c] && !seen[c]) go[c] = 1; });
  });
  return S.visited.length + Object.keys(go).length;
}
// What friends read (db: summary_save). The database works out the counts it can; these are the ones only the device knows.
function summary() {
  var t = totals(), Y = new Date().getFullYear(), stamps = L.stamps(S.visited, S.flights, airports().cc), h = home(), nx = nextEntry();
  var thisYear = stamps.filter(function (s) { return s.year === Y; }).map(function (s) { return s.cc; });
  return {
    continents: t.continents, countries_year: thisYear.length, continents_year: L.continentsOf(thisYear, countries().cont).length,
    stamps: stamps.slice(0, 195).map(function (s) { return { cc: s.cc, year: s.year >= 1900 && s.year <= Y + 1 ? s.year : null }; }),
    objectives: S.objectives.slice(0, 5).map(function (o) { var p = L.objectiveProgress(o, ctx()); return { label: String(p.label).slice(0, 80), value: Math.max(0, Math.min(1e9, Math.round(p.value))), target: Math.max(1, Math.min(1e9, Math.round(p.target))) }; }),
    home: h ? h.code.slice(0, 4) : '',
    // the name of a bucket list entry reaches friends only when the person shares their bucket list with friends
    next: nx && S.settings.share_bucket === true ? { text: String(nx.x.text || '').slice(0, 80), code: entryCode(nx.x).slice(0, 3) } : null
  };
}
function pushSummary() {
  if (!sb || !S.loaded || S.offline) return;
  try {
    var p = summary(), j = JSON.stringify(p); if (j === lastSent) return; lastSent = j;
    sb.rpc('summary_save', { p: p }).then(function () { }, function () { });   // best effort: the function may not be there yet
  } catch (e) { }
}
function data() {
  return JSON.parse(JSON.stringify({ uid: S.uid, name: S.me ? S.me.name : '', color: S.me ? S.me.color : '', flights: S.flights, visited: S.visited, bucket: S.bucket, objectives: S.objectives, settings: S.settings,
    totals: S.loaded ? totals() : null, home: S.loaded ? home() : null, offline: S.offline, loaded: S.loaded }));
}

// ---------- drawing ----------
function initials(name) { var w = String(name || '').trim().split(/\s+/).filter(Boolean); return ((w[0] || '?').charAt(0) + (w.length > 1 ? w[w.length - 1].charAt(0) : (w[0] || '').charAt(1))).toUpperCase(); }
function short(n) { return n < 10000 ? fmtN(n) : n < 999500 ? Math.round(n / 1000) + 'k' : (Math.round(n / 100000) / 10) + 'M'; }
function onFriends() { return location.hash === '#friends' && !!window.TCFriends && S.loaded && !S.offline; }
function draw() {
  if (!sb) return;
  if (!S.uid) { $('bandHost').innerHTML = ''; if (globe) { globe.stop(); globe = null; } $('friends').hidden = true; $('view').hidden = false; $('view').innerHTML = signedOut(); bindSignedOut(); renderAcct(); nav(); return; }
  if (S.problem) { $('bandHost').innerHTML = ''; $('view').innerHTML = '<div class="warnbox">' + esc(S.problem) + '</div>'; renderAcct(); nav(); return; }
  if (!S.loaded) { nav(); return; }
  band(); view(); renderAcct(); route();
}
function nav() { if (Nav) Nav.render({ current: 'been', signed: !!S.uid }); }
function signedOut() {
  return '<section class="tc-card pf-signin"><h1>Been</h1><p>Been is your travel profile: the countries you have visited on a globe, your flights, your objectives and a stamp for every country. It is yours alone until you add a friend.</p>'
    + '<p><button type="button" class="btn primary" id="signIn">Sign in or create an account</button></p><p><a href="../">Back to the front page</a></p></section>';
}
function bindSignedOut() { if ($('signIn')) $('signIn').onclick = function () { if (window.TCAccount) window.TCAccount.open('signin'); }; }
function renderAcct() {
  $('acct').innerHTML = !S.uid ? '' : '<span>● Signed in · ' + esc(S.email) + '</span><span class="linkrow"><button type="button" class="btn" id="acctMe">Account</button><button type="button" class="btn" id="acctOut">Sign out</button></span>';
  if ($('acctMe')) $('acctMe').onclick = function () { if (window.TCAccount) window.TCAccount.open('account'); };
  if ($('acctOut')) $('acctOut').onclick = function () { if (window.TCAccount) window.TCAccount.signOut(); else sb.auth.signOut(); };
}

// The navy band is built once and then kept up to date, so the globe's arcs draw themselves only once.
function globeOpts() {
  var h = home(), nx = nextEntry(), to = nx ? placesOf(nx.x)[0] : null, vis = {}, num = function (v) { return typeof v === 'number' && isFinite(v); };
  S.visited.forEach(function (c) { vis[c] = 1; });
  return { visited: vis, home: h && h.at ? h.at : null, next: h && h.at && to ? [h.at, [to.lat, to.lon]] : null,
    arcs: S.flights.filter(function (f) { return num(f.from_lat) && num(f.from_lon) && num(f.to_lat) && num(f.to_lon); }).map(function (f) { return [[f.from_lat, f.from_lon], [f.to_lat, f.to_lon]]; }) };
}
function band() {
  var host = $('bandHost'), mode = S.start ? 'start' : 'full';
  if (!$('profile') || host.getAttribute('data-mode') !== mode) {
    if (globe) { globe.stop(); globe = null; }
    host.setAttribute('data-mode', mode);
    host.innerHTML = '<header class="tc-band" id="profile"><nav id="subtabs"></nav><div class="tc-band-head"><span class="tc-avatar" id="avatar"></span><div><h1 class="tc-band-name" id="who"></h1><p class="tc-band-sub" id="homeLine"></p></div>'
      + '<button type="button" class="tc-band-btn" id="shareBtn" hidden>Share</button></div>'
      + (S.start ? '' : '<canvas class="tc-globe" id="globe" width="320" height="320" tabindex="0" role="img"></canvas>') + '</header>';
    if (Nav) $('shareBtn').insertBefore(Nav.icon('share'), $('shareBtn').firstChild);
    $('shareBtn').onclick = function () { if (window.TCShare && window.TCShare.open) window.TCShare.open(data()); };
    nav();
  }
  var h = home(), t = totals(), col = S.me && /^#[0-9a-fA-F]{6}$/.test(S.me.color || '') ? S.me.color : '';
  $('who').textContent = S.me.name || 'Traveller';
  $('avatar').textContent = initials(S.me.name); if (col) { $('avatar').style.background = col; $('avatar').style.color = '#fff'; }
  var hadFocus = document.activeElement && document.activeElement.id === 'homeSet';
  $('homeLine').innerHTML = h ? 'Home <b>' + esc(h.code) + '</b>' : '<button type="button" class="tc-band-link" id="homeSet">Set your home city</button>';
  if ($('homeSet')) $('homeSet').onclick = homeSheet;
  if (hadFocus) { var keepAt = $('homeSet') || $('who'); if (keepAt === $('who')) keepAt.setAttribute('tabindex', '-1'); try { keepAt.focus(); } catch (e) { } }
  $('shareBtn').hidden = !(window.TCShare && window.TCShare.open) || S.start;
  subtabs();
  var cv = $('globe');
  if (cv && window.TCGlobe) {
    cv.setAttribute('aria-label', 'Your globe: ' + fmtN(t.countries) + (t.countries === 1 ? ' country' : ' countries') + ' visited, ' + fmtN(t.flights) + (t.flights === 1 ? ' flight' : ' flights') + ', ' + fmtN(t.km) + ' kilometres flown. The arrow keys turn it.');
    var o = globeOpts();
    if (!globe) globe = window.TCGlobe.mount(cv, o);
    else { if (o.home && String(o.home) !== cv.getAttribute('data-home')) { o.lat0 = Math.max(-60, Math.min(60, o.home[0])); o.lon0 = o.home[1]; } globe.set(o); }
    cv.setAttribute('data-home', String(o.home || ''));
  }
}
function subtabs() {
  if (!Nav || !$('subtabs')) return;
  var items = [{ id: 'profile', label: 'Profile', href: '#profile' }, { id: 'flights', label: 'Flight log', href: '../flights/' }];
  if (window.TCFriends) items.push({ id: 'friends', label: 'Friends', href: '#friends' });
  Nav.subtabs($('subtabs'), items, onFriends() ? 'friends' : 'profile');
}
// The Friends tab belongs to friends.js: this page only gives it a place and the person's data.
function route() {
  var fr = onFriends();
  $('friends').hidden = !fr; $('view').hidden = fr;
  if (fr && !friendsOn) { friendsOn = true; try { window.TCFriends.mount($('friends'), { sb: sb, uid: S.uid, name: S.me.name, data: data() }); } catch (e) { } }
  subtabs();
}
window.addEventListener('hashchange', function () { if (S.loaded) route(); });
document.addEventListener('click', function (e) { if (e.target && e.target.classList && e.target.classList.contains('themebtn') && globe && $('globe')) setTimeout(function () { if (globe) globe.set({ colors: window.TCGlobe.colors($('globe')) }); }, 0); });

function view() {
  if (S.start) { startView(); return; }
  tapStart = null;
  var t = totals(), h = '';
  if (S.offline) h += '<p class="pf-offline" id="offline">You are offline, or the database cannot be reached. This is the copy kept on this device' + (S.at ? ' on ' + esc(dayOf(S.at)) : '') + '. Changes cannot be saved now.</p>';
  h += '<div class="tc-totals" id="totals">' + [['Countries', t.countries, 'main'], ['Flights', t.flights, ''], ['Km flown', t.km, '']].map(function (r) {
    return '<div' + (r[2] ? ' class="' + r[2] + '"' : '') + ' title="' + esc(fmtN(r[1]) + ' ' + r[0].toLowerCase()) + '"><b data-n="' + r[1] + '">' + esc(short(r[1])) + '</b><span>' + r[0] + '</span></div>'; }).join('') + '</div>';
  h += '<div class="pf-cols"><div>' + objectivesHtml() + stampsHtml() + '</div><div>' + nextHtml() + '</div></div>';
  var hm = home(), a = hm ? airports().by[hm.code] : null;
  h += '<details class="pf-more" id="more"><summary>More</summary><div class="tc-card">'
    + '<div class="pf-row"><span>Home city<small id="homeNow">' + (hm ? esc((a ? a.name : hm.name) + ' (' + hm.code + ')') : 'Not set. Flight times show once you choose one.') + '</small></span><button type="button" class="btn" id="homeBtn">' + (hm ? 'Change' : 'Choose') + '</button></div>'
    + '<div class="pf-row"><span>Countries you have been to<small>' + S.visited.length + ' ticked</small></span><button type="button" class="btn" id="ccBtn">Change</button></div></div></details>';
  var open = $('more') && $('more').open, act = document.activeElement, fid = act && act.id && $('view').contains(act) ? act.id : '';
  $('view').innerHTML = h;
  if (open) $('more').open = true;
  if (fid && $(fid) && $('modal').hidden) try { $(fid).focus(); } catch (e) { }   // a redraw keeps the keyboard where it was
  bindView(); countUp();
}
function dayOf(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? +m[3] + ' ' + SHORT[+m[2] - 1] + ' ' + m[1] : ''; }

function objectivesHtml() {
  var n = S.objectives.length, old = n ? 0 : oldTarget(), offer = !n && old > S.visited.length && !S.noCols && !S.offline;
  var h = '<div class="tc-h-row"><h2 class="tc-h">Objectives</h2>' + (n ? '<button type="button" class="tc-textbtn" id="objEdit">Change</button>' : '') + '</div><section class="tc-card" id="objectives">';
  if (offer) h += '<div class="pf-keep" id="keepBox"><p>Your target so far is <b>' + old + ' countries</b>: the ones you have visited plus those on your bucket list. Keep it as your first objective?</p><button type="button" class="btn primary" id="keepGoal" data-n="' + old + '">Keep ' + old + ' countries</button></div>';
  if (!n) h += '<p class="pf-line">Set a target and watch it fill: countries, continents, flights, distance, or bucket list entries in a year.</p><button type="button" class="btn' + (offer ? '' : ' primary') + '" id="objEdit">Add an objective</button>';
  S.objectives.forEach(function (o, i) {
    var p = L.objectiveProgress(o, ctx()), pc = Math.round(p.fraction * 100);
    h += '<div class="tc-obj" data-obj="' + esc(o.id) + '"><p class="tc-obj-top"><span>' + esc(p.label) + (p.done ? ' · reached' : '') + '</span><b>' + esc(p.text) + '</b></p>'
      + '<div class="tc-bar' + (i % 2 ? ' alt' : '') + '" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pc + '" aria-label="' + esc(p.label + ': ' + p.text) + '" data-p="' + pc + '"><i></i></div></div>';
  });
  return h + '</section>';
}
function stampHtml(s, land) {
  var c = countries().by[s.cc], name = c ? c.name : s.cc;
  return '<span class="tc-stamp' + (Math.abs(s.angle) % 2 ? ' alt' : '') + (land ? ' land' : '') + '" role="img" data-cc="' + esc(s.cc) + '" data-tilt="' + s.angle + '" title="' + esc(name) + '" aria-label="' + esc(name + (s.year ? ', ' + s.year : '')) + '"><b>' + esc(s.code) + '</b>' + (s.year ? '<small>' + s.year + '</small>' : '') + '</span>';
}
function tilt(rootEl) { Array.prototype.forEach.call(rootEl.querySelectorAll('[data-tilt]'), function (e) { e.style.setProperty('--tilt', +e.getAttribute('data-tilt') || 0); }); }
function stampsHtml() {
  var all = L.stamps(S.visited, S.flights, airports().cc), seen = lsGet('tc-stamps-seen'), was = {};
  (Array.isArray(seen) ? seen : []).forEach(function (c) { was[c] = 1; });
  var h = '<div class="tc-h-row"><h2 class="tc-h">Stamps</h2><button type="button" class="tc-textbtn" id="stampsAll">See all</button></div><section class="tc-card" id="stamps">';
  if (all.length) {
    h += '<div class="tc-stamps">' + all.slice(0, 4).map(function (s) { return stampHtml(s, !was[s.cc]); }).join('') + '</div>';
    if (all.length > 4) h += '<p class="pf-line pf-count">The latest four of ' + all.length + '.</p>';
  } else h += '<p class="pf-line">No stamps yet. Tick a country you have been to and its stamp lands here.</p><button type="button" class="btn primary" id="ccBtn2">Tick countries</button>';
  if (!S.offline) lsSet('tc-stamps-seen', S.visited.slice());
  return h + '</section>';
}
function nextHtml() {
  var nx = nextEntry(), h = '<h2 class="tc-h">Next up</h2>';
  if (!nx) return h + '<section class="tc-card" id="nextup"><p>Your bucket list is empty. <a href="../index.html#map" id="toNext">Add the places you want to see</a></p></section>';
  var x = nx.x, hm = home(), to = placesOf(x)[0], m = new Date().getMonth(), wait = nx.best ? L.monthsUntil(nx.best, m) : -1, cells = [], country = typeof x.country === 'string' ? x.country : '';
  if (nx.best) { cells.push(['Best months', L.monthRanges(nx.best, SHORT) || 'All year', 'nuBest']); cells.push(['Now', wait === 0 ? 'Good now' : 'From ' + L.MONTH_NAME[(m + wait) % 12], 'nuNow']); }
  if (hm && hm.at && to) { var fl = L.aboutFlight(L.km(hm.at, [to.lat, to.lon])); if (fl) cells.push(['Flight', fl, 'nuFlight']); }
  var where = country ? country + (x.place ? ' · ' + x.place : '') : (x.place || x.text);
  var q = '../guide/?new=1&name=' + encodeURIComponent(String(x.text).slice(0, 40)) + '&city=' + encodeURIComponent(String(where).slice(0, 60));
  if (wait >= 0) q += '&month=' + (m + wait) % 12;
  if (typeof x.code === 'string' && /^[A-Z0-9]{3}$/.test(x.code)) q += '&dest=' + encodeURIComponent(x.code);
  if (placesOf(x).length) q += '&from=' + encodeURIComponent(x.id);   // the places travel in sessionStorage, written when the button is pressed
  h += '<article class="tc-pass" id="nextup" data-entry="' + esc(x.id) + '"><p class="tc-pass-top">From your bucket list</p><div class="tc-pass-route">'
    + (hm ? '<div><b id="nuFrom">' + esc(hm.code) + '</b><span>' + esc(hm.name) + '</span></div>' : '<div><b id="nuFrom" aria-label="No home city yet">···</b><button type="button" class="tc-band-link" id="homeSet2">Set home city</button></div>')
    + '<div class="tc-pass-line" id="nuPlane"></div><div><b id="nuTo">' + esc(entryCode(x)) + '</b><span>' + esc(country) + '</span></div></div>'
    + '<p class="pf-pass-title" id="nuTitle">' + esc(x.text) + '</p><div class="tc-pass-tear"></div>'
    + (cells.length ? '<dl class="tc-pass-detail' + (cells.length === 1 ? ' one' : ' two') + '">' + cells.map(function (c) { return '<div><dt>' + c[0] + '</dt><dd id="' + c[2] + '">' + esc(c[1]) + '</dd></div>'; }).join('') + '</dl>' : '')
    + '<a class="tc-pass-btn" id="planBtn" href="' + esc(q) + '">Plan this trip</a></article>';
  return h;
}
function bindView() {
  var v = $('view');
  tilt(v);
  Array.prototype.forEach.call(v.querySelectorAll('.tc-bar[data-p]'), function (b) { b.style.setProperty('--p', +b.getAttribute('data-p') || 0); });
  if ($('nuPlane') && Nav) $('nuPlane').appendChild(Nav.icon('plane'));
  if ($('objEdit')) $('objEdit').onclick = function () { objSheet(''); };
  if ($('keepGoal')) $('keepGoal').onclick = function () {
    var n = +$('keepGoal').getAttribute('data-n'); if (S.objectives.length || !(n >= 1)) return;
    saveObjectives([{ id: 'o1', type: 'countries', target: n }], 'Saved as your first objective');
  };
  if ($('stampsAll')) $('stampsAll').onclick = stampsSheet;
  if ($('homeBtn')) $('homeBtn').onclick = homeSheet;
  if ($('homeSet2')) $('homeSet2').onclick = homeSheet;
  if ($('ccBtn')) $('ccBtn').onclick = countriesSheet;
  if ($('ccBtn2')) $('ccBtn2').onclick = countriesSheet;
  if ($('planBtn')) $('planBtn').addEventListener('click', function () {   // hand the places of this entry to the trip form, on this device only (the same shape mylist.js writes)
    var nx = nextEntry(), it = nx ? nx.x : null, pl = it ? placesOf(it) : [];
    try { if (it && pl.length) sessionStorage.setItem('tc-newtrip', JSON.stringify({ id: it.id, name: it.text, places: pl.map(function (p, i) { return { name: p.name || 'Stop ' + (i + 1), lat: p.lat, lon: p.lon }; }) })); else sessionStorage.removeItem('tc-newtrip'); } catch (err) { }
  });
}
// The totals count up once. The page always holds the final number; with "reduce motion" nothing moves.
function countUp() {
  if (counted) return; counted = true;
  if (still() || !window.requestAnimationFrame) return;
  var els = Array.prototype.filter.call(document.querySelectorAll('#totals b[data-n]'), function (b) { return +b.getAttribute('data-n') > 0; }), t0 = null;
  if (!els.length) return;
  var over = false, put = function (k) { var e = 1 - Math.pow(1 - k, 3), alive = false; els.forEach(function (b) { if (!document.body.contains(b)) return; alive = true; var n = +b.getAttribute('data-n'); b.textContent = short(k >= 1 ? n : Math.round(n * e)); }); return alive; };
  var step = function (t) {
    if (over) return;
    if (t0 === null) t0 = t;
    var k = Math.min(1, (t - t0) / 800);
    if (put(k) && k < 1) window.requestAnimationFrame(step); else over = true;
  };
  put(0);
  window.requestAnimationFrame(step);
  setTimeout(function () { if (!over) { over = true; put(1); } }, 1300);   // a tab that draws no frames still ends on the real numbers
}

// ---------- an empty profile: tap the map ----------
function startView() {
  if (tapStart && $('startMap')) { startState(); return; }
  $('view').innerHTML = '<section class="tc-card pf-start"><h2 class="tc-h">Tap the countries you have been to</h2><p class="pf-lead">Each one becomes a stamp on your profile. They are saved to your account as you tap.</p><div id="startMap"></div>'
    + '<div class="pf-acts"><button type="button" class="btn primary" id="startDone" hidden>Show my profile</button><a class="btn" href="../flights/">Add a flight instead</a></div></section>';
  tapStart = window.TCTapMap ? window.TCTapMap.mount($('startMap'), { visited: S.visited, onToggle: function (code, on) { setVisited(code, on); } }) : null;
  $('startDone').onclick = function () { S.start = false; tapStart = null; draw(); window.scrollTo(0, 0); var w = $('who'); if (w) { w.setAttribute('tabindex', '-1'); try { w.focus(); } catch (e) { } } };
  startState();
}
function startState() { if ($('startDone')) $('startDone').hidden = !S.visited.length; }
// A tick or an untick, saved at once: the same table and calls as the Countries tab of the flight log.
function setVisited(code, on) {
  var C = countries(), has = S.visited.indexOf(code) >= 0; if (!C.by[code] || has === on) return;
  var put = function (want) { S.visited = want ? L.uniqCodes(S.visited.concat([code])) : S.visited.filter(function (c) { return c !== code; }); };
  var back = function () { put(!on); if (tapStart) tapStart.set(S.visited); if (tapSheet) tapSheet.set(S.visited); after(); toast(OFFLINE); };
  var after = function () { if (S.start) { band(); startState(); } else { band(); view(); } };
  put(on); after();
  if (S.offline) { back(); return; }
  try {
    (on ? sb.from('visited_countries').insert([{ code: code }]) : sb.from('visited_countries').delete().eq('code', code)).then(function (r) {
      if (r.error) { back(); return; }
      keep(); pushSummary(); toast(C.by[code].name + (on ? ' added' : ' removed'));
    }, back);
  } catch (e) { back(); }
}
function countriesSheet() {
  modal('<h3 id="modalTitle">Countries you have been to</h3><p class="hint">Tap a country to tick it, or find it by name. Saved as you tap.</p><div id="ccMap"></div><div class="row"><button type="button" class="btn" id="ccX" data-first>Done</button></div>', function () {
    tapSheet = window.TCTapMap ? window.TCTapMap.mount($('ccMap'), { visited: S.visited, onToggle: function (code, on) { setVisited(code, on); } }) : null;
    $('ccX').onclick = closeModal;
  });
}

// ---------- objectives: the editor ----------
var TYPES = [['countries', 'Countries visited', 30], ['continents', 'Continents', 6], ['bucket', 'Bucket list entries in a year', 5], ['flights', 'Flights', 100], ['km', 'Distance flown, in km', 100000]];
var TMAX = { countries: 195, continents: 6, bucket: 200, flights: 100000, km: 100000000 };
function saveObjectives(list, msg) {
  if (S.noCols) { toast('The database needs the 4.0 update before objectives can be saved.'); return Promise.resolve(false); }
  if (S.offline) { toast(OFFLINE); return Promise.resolve(false); }
  var prev = S.objectives; S.objectives = L.cleanObjectives(list); view();
  return saveUD({ objectives: S.objectives }).then(function (ok) {
    if (!ok) { S.objectives = prev; view(); toast(OFFLINE); return false; }
    keep(); pushSummary(); if (msg) toast(msg); return true;
  });
}
function objSheet(editing) {
  var first = $('modal').hidden;
  var cur = editing ? S.objectives.filter(function (o) { return o.id === editing; })[0] : null, full = S.objectives.length >= 5 && !cur, Y = new Date().getFullYear();
  var v = cur || { type: 'countries', target: 30 }, by = /^(\d{4})-(\d{2})$/.exec(v.by || '');
  var h = '<h3 id="modalTitle">Objectives</h3><p class="hint">Up to five. Progress is worked out from your countries, flights and bucket list: you never type it.</p>';
  if (S.objectives.length) h += '<ul class="pf-list" id="oList">' + S.objectives.map(function (o) {
    return '<li><span>' + esc(L.objectiveLabel(o)) + '</span><div><button type="button" class="btn" data-oedit="' + esc(o.id) + '"' + (cur && cur.id === o.id ? ' aria-pressed="true"' : '') + '>Change</button><button type="button" class="btn" data-orm="' + esc(o.id) + '" aria-label="Remove: ' + esc(L.objectiveLabel(o)) + '">Remove</button></div></li>'; }).join('') + '</ul>';
  if (full) h += '<p id="oFull">You have five objectives, the most you can have. Remove one to add another.</p><div class="row"><button type="button" class="btn" id="oX" data-first>Done</button></div>';
  else h += '<form class="pf-form" id="oForm" novalidate><h4>' + (cur ? 'Change this objective' : 'Add an objective') + '</h4>'
    + '<label class="fld">What to count<select id="oType"' + (S.objectives.length ? '' : ' data-first') + '>' + TYPES.map(function (t) { return '<option value="' + t[0] + '"' + (t[0] === v.type ? ' selected' : '') + '>' + t[1] + '</option>'; }).join('') + '</select></label>'
    + '<label class="fld"><span id="oTargetL">How many</span><input id="oTarget" type="number" inputmode="numeric" min="1" step="1" value="' + esc(v.target) + '"></label>'
    + '<div class="two" id="oByBox"><label class="fld">By the month (optional)<select id="oMonth"><option value="">No date</option>' + L.MONTH_NAME.map(function (n, i) { return '<option value="' + (i < 9 ? '0' : '') + (i + 1) + '"' + (by && +by[2] === i + 1 ? ' selected' : '') + '>' + n + '</option>'; }).join('') + '</select></label>'
    + '<label class="fld">of the year<input id="oYear" type="number" inputmode="numeric" min="' + Y + '" max="2100" step="1" value="' + (by ? by[1] : '') + '" placeholder="' + (Y + 5) + '"></label></div>'
    + '<label class="fld" id="oInBox">In the year<input id="oIn" type="number" inputmode="numeric" min="2000" max="2100" step="1" value="' + esc(v.year || Y + 1) + '"></label>'
    + '<p class="err" id="oErr" role="alert"></p><div class="row"><button type="button" class="btn" id="oX">Done</button><button type="submit" class="btn primary" id="oSave">' + (cur ? 'Save the change' : 'Add') + '</button></div></form>';
  var mount = function () {
    var type = $('oType'), shape = function () {
      var t = type.value; $('oByBox').hidden = t !== 'countries'; $('oInBox').hidden = t !== 'bucket'; $('oTarget').max = TMAX[t];
      $('oTargetL').textContent = t === 'km' ? 'How many kilometres' : t === 'continents' ? 'How many (6 is every continent)' : 'How many';
    };
    $('oX').onclick = closeModal;
    Array.prototype.forEach.call($('modalBody').querySelectorAll('[data-orm]'), function (b) { b.onclick = function () {
      var id = b.getAttribute('data-orm'); saveObjectives(S.objectives.filter(function (o) { return o.id !== id; }), 'Objective removed').then(function () { if (!$('modal').hidden) { objSheet(''); focusIn(); } });
    }; });
    Array.prototype.forEach.call($('modalBody').querySelectorAll('[data-oedit]'), function (b) { b.onclick = function () { objSheet(b.getAttribute('data-oedit')); var t = $('oTarget'); if (t) try { t.focus(); t.select(); } catch (e) { } }; });
    if (!type) return;
    type.onchange = function () { var d = TYPES.filter(function (t) { return t[0] === type.value; })[0]; if (!cur || cur.type !== type.value) $('oTarget').value = d[2]; else $('oTarget').value = cur.target; shape(); $('oErr').textContent = ''; };
    shape();
    $('oForm').onsubmit = function (e) {
      e.preventDefault();
      var t = type.value, n = Math.round(+$('oTarget').value), o = { id: cur ? cur.id : 'o' + Date.now().toString(36), type: t, target: n }, say = function (m) { $('oErr').textContent = m; };
      if (!cur && S.objectives.length >= 5) { say('You have five objectives, the most you can have. Remove one to add another.'); return; }
      if (!(n >= 1)) { say('Type a number, 1 or more.'); return; }
      if (n > TMAX[t]) { say('The most for this one is ' + fmtN(TMAX[t]) + '.'); return; }
      if (t === 'countries' && ($('oMonth').value || $('oYear').value)) {
        var y = Math.round(+$('oYear').value);
        if (!$('oMonth').value) { say('Choose the month too, or clear the year.'); return; }
        if (!(y >= Y && y <= 2100)) { say('Add the year, from ' + Y + ' on.'); return; }
        o.by = y + '-' + $('oMonth').value;
      }
      if (t === 'bucket') { var yy = Math.round(+$('oIn').value); if (!(yy >= 2000 && yy <= 2100)) { say('Add the year.'); return; } o.year = yy; }
      var list = cur ? S.objectives.map(function (x) { return x.id === cur.id ? o : x; }) : S.objectives.concat([o]);
      $('oSave').disabled = true;
      saveObjectives(list, cur ? 'Objective changed' : 'Objective added').then(function (ok) { if ($('modal').hidden) return; if (ok) { objSheet(''); focusIn(); } else { $('oSave').disabled = false; say(S.noCols ? 'The database needs the 4.0 update first.' : OFFLINE); } });
    };
  };
  if (first) modal(h, mount); else { $('modalBody').innerHTML = h; mount(); }
}

// ---------- stamps and badges: "See all" ----------
var BADGE = { c10: ['10', 'countries'], c25: ['25', 'countries'], c50: ['50', 'countries'], 'cont-AF': ['AFR', ''], 'cont-AS': ['ASI', ''], 'cont-EU': ['EUR', ''], 'cont-NA': ['NAM', ''], 'cont-OC': ['OCE', ''], 'cont-SA': ['SAM', ''], 'cont-all': ['ALL', 'world'], longest: ['MAX', 'flight'], f100: ['100', 'flights'] };
function stampsSheet() {
  var all = L.stamps(S.visited, S.flights, airports().cc), badges = L.badges(S.flights, S.visited, countries().cont);
  var h = '<h3 id="modalTitle">Stamps and badges</h3><p class="hint">One stamp for each country you have been to, with the year of your first logged flight there.</p>';
  h += all.length ? '<div class="tc-stamps" id="allStamps">' + all.map(function (s) { return stampHtml(s, false); }).join('') + '</div>' : '<p class="pf-line">No stamps yet.</p>';
  h += '<h4>Badges</h4><div class="tc-badges" id="allBadges">' + badges.map(function (b) {
    var k = BADGE[b.id] || [String(b.label).slice(0, 3).toUpperCase(), ''];
    return '<figure class="tc-badge' + (b.earned ? '' : ' off') + '" data-badge="' + esc(b.id) + '"><span class="tc-stamp ' + (b.earned ? 'alt' : 'off') + '" aria-hidden="true" data-tilt="' + (b.earned ? L.stampAngle(b.id) : 0) + '"><b>' + esc(k[0]) + '</b>' + (k[1] ? '<small>' + esc(k[1]) + '</small>' : '') + '</span>'
      + '<figcaption>' + esc(b.label) + '<small>' + esc(b.earned ? (b.detail || 'Earned') : (b.detail || 'Not yet')) + '</small></figcaption></figure>'; }).join('') + '</div>';
  h += '<div class="row"><button type="button" class="btn" id="sX" data-first>Close</button></div>';
  modal(h, function () { tilt($('modalBody')); $('sX').onclick = closeModal; });
}

// ---------- the home city ----------
function saveHome(a, typed) {
  if (S.noCols) { toast('The database needs the 4.0 update before the home city can be saved.'); return Promise.resolve(false); }
  if (S.offline) { toast(OFFLINE); return Promise.resolve(false); }
  var prev = S.settings, next = {}; for (var k in prev) if (!/^home(_name|_lat|_lon)?$/.test(k)) next[k] = prev[k];   // every other setting stays as it is
  if (a) { next.home = a.code; var q = String(typed || '').trim().toLowerCase(), byName = q.length >= 2 && a.name.toLowerCase().indexOf(q) === 0 && a.city.toLowerCase().indexOf(q) !== 0;
    next.home_name = String(byName ? a.name.replace(/\s+(International\s+)?Airport$/i, '') : (a.city || a.name)).slice(0, 60); next.home_lat = a.lat; next.home_lon = a.lon; }
  S.settings = next; band(); view();
  return saveUD({ settings: next }).then(function (ok) {
    if (!ok) { S.settings = prev; band(); view(); toast(OFFLINE); return false; }
    keep(); pushSummary(); toast(a ? 'Home city: ' + next.home_name : 'Home city removed'); return true;
  });
}
function homeSheet() {
  var hm = home();
  modal('<h3 id="modalTitle">Home city</h3><p class="hint">Flight times are estimated from here and labelled "about". Friends see its three-letter code.</p>'
    + '<label class="fld">Search a city or an airport<input id="hcQ" type="search" autocomplete="off" placeholder="Lisbon" data-first></label><div class="pf-sug" id="hcSug" hidden></div><p class="err" id="hcErr" role="alert"></p>'
    + '<div class="row">' + (hm ? '<button type="button" class="btn" id="hcClear">Remove ' + esc(hm.code) + '</button>' : '') + '<button type="button" class="btn" id="hcX">Close</button></div>', function () {
    var q = $('hcQ'), box = $('hcSug');
    q.oninput = function () {
      var r = searchAirports(q.value); box.hidden = !r.length;
      box.innerHTML = r.map(function (a) { return '<button type="button" data-c="' + esc(a.code) + '"><b>' + esc(a.code) + '</b> ' + esc((a.city ? a.city + ' · ' : '') + a.name) + '</button>'; }).join('');
      $('hcErr').textContent = q.value.trim().length >= 2 && !r.length ? 'No airport matches. Try the city name.' : '';
    };
    box.onclick = function (e) { var b = e.target.closest('button[data-c]'), a = b ? airports().by[b.getAttribute('data-c')] : null; if (a) { var typed = q.value; closeModal(); saveHome(a, typed); } };
    $('hcX').onclick = closeModal;
    if ($('hcClear')) $('hcClear').onclick = function () { closeModal(); saveHome(null); };
  });
}

// visitor.js is loaded here for its merge only. It also draws the bar of the main page once the document is ready
// (with "Next" lit): this page's bar is drawn again right after it.
if (window.TCVisitor && Nav && document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { if (!sb) Nav.render({ current: 'been', signed: false }); else if (S.uid) nav(); else Nav.render({ current: 'been' }); });

window.TCProfile = { data: data, summary: summary, redraw: function () { draw(); }, reload: function () { if (S.uid && sb) load(); } };
})();
