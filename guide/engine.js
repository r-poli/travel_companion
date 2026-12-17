/* Travel Companion: trip guide engine.
   - Trips live in Supabase: created in the app or imported from a backup file.
   - Every person has an account and their own trips. A trip can be shared by link: whoever opens the link, signed in,
     sees it; the owner decides whether they may change the plan and the places, and whether they see the bookings.
   - Opened trips are kept on the device, work offline, and sync through Supabase.
   - Everything that comes from the database or from ChatGPT/Claude is escaped before it is shown. */
(function () {
'use strict';
const CFG = window.TRIP_CONFIG || {};
if (CFG.planner === undefined) CFG.planner = '../';   // the guides live beside the route planner
const TL = window.TCLib;
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const md = s => esc(s).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/https?:\/\/[^\s<]+[^\s<.,;:)]/g, u => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
const mdBlock = t => { let h = '', ul = false; String(t || '').split('\n').forEach(l => { const s = l.trim(); if (/^[-•] /.test(s)) { if (!ul) { h += '<ul>'; ul = true; } h += '<li>' + md(s.slice(2)) + '</li>'; } else { if (ul) { h += '</ul>'; ul = false; } if (s) h += '<p>' + md(s) + '</p>'; } }); return h + (ul ? '</ul>' : ''); };
const ls = {
  get(k) { try { const r = localStorage.getItem(k); return r == null ? null : JSON.parse(r); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { } },
  wipe() { if (window.TCAccount) window.TCAccount.wipe(); else { try { Object.keys(localStorage).filter(k => /^(tripplan:|trippriv:|tripdata:|tripdirty:|triprole:|triplist$|lastuid$|adminok$)/.test(k)).forEach(k => localStorage.removeItem(k)); } catch (e) { } try { caches.delete('tripfiles'); } catch (e) { } } }
};
const online = () => navigator.onLine !== false;
// When the guides live beside the route planner, config.js sets planner: "../" (a relative path only).
const HOME = /^(\.\.\/)+$/.test(CFG.planner || '') ? CFG.planner : '';
// 4.0: the bar (My profile / Bucket list / Travel guides) is drawn by nav.js. mode 'admin' = a signed-in person; '' = not known yet (nav.js then goes by the device's last sign-in).
function setSuite(mode) {
  if (window.TCNav) window.TCNav.render({ current: 'plan', signed: mode ? true : undefined });
}
setSuite('');
const status = $('status'); let st;
function toast(m) { status.textContent = m; status.classList.add('on'); clearTimeout(st); st = setTimeout(() => status.classList.remove('on'), 2600); }

// ---------- modal ----------
let modalCleanup = null;
function modal(html, onMount) { closeModal(); $('modalBody').innerHTML = html; $('modal').hidden = false; if (onMount) onMount($('modalBody')); }
function closeModal() { if (modalCleanup) { try { modalCleanup(); } catch (e) { } modalCleanup = null; } $('modal').hidden = true; $('modalBody').innerHTML = ''; }
$('modal').addEventListener('click', e => { if (e.target === $('modal')) closeModal(); });

// ---------- dates ----------
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], WDL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pDate = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const isoWd = d => (d.getDay() + 6) % 7 + 1;
const longDate = i => { const d = pDate(i); return d ? WDL[d.getDay()] + ' ' + d.getDate() + ' ' + MON[d.getMonth()] + ' ' + d.getFullYear() : (i || 'No date'); };
function fmtRange(a, b) { return a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear() ? (a.getDate() === b.getDate() ? '' : a.getDate() + '–') + b.getDate() + ' ' + MON[b.getMonth()] + ' ' + b.getFullYear() : a.getDate() + ' ' + MON[a.getMonth()] + ' – ' + b.getDate() + ' ' + MON[b.getMonth()] + ' ' + b.getFullYear(); }
const slug = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
// One colour per day, in order; after the tenth day they start again. A day can also carry its own colour.
const PALETTE = ['#C0392B', '#1F6FB5', '#2E8B57', '#B8740F', '#7D4FA3', '#0F8A8A', '#C2478A', '#6B7A1F', '#3F5873', '#8E5B3A'];
const dayColor = (d, i) => /^#[0-9a-f]{6}$/i.test(d && d.color || '') ? d.color : PALETTE[i % PALETTE.length];
// Short label of a day: "Tue 4", with the month when the trip is long or crosses into another month.
const dayLabelOf = (d, long) => WD[d.getDay()] + ' ' + d.getDate() + (long ? ' ' + MON[d.getMonth()].slice(0, 3) : '');
const spansMonths = (s, n) => n > 14 || s.getMonth() !== addDays(s, n - 1).getMonth();
const MAXDAYS = 45;
// Tickets and documents attached to bookings: kept in a private storage bucket, and on this device once opened.
const BUCKET = 'trip-files', FILECACHE = 'tripfiles', fileKey = path => '/__tripfile__/' + path;
async function cachedFile(path) { try { const c = await caches.open(FILECACHE), r = await c.match(fileKey(path)); return r ? await r.blob() : null; } catch (e) { return null; } }
async function cacheFile(path, blob) { try { const c = await caches.open(FILECACHE); await c.put(fileKey(path), new Response(blob, { headers: { 'Content-Type': blob.type || 'application/octet-stream' } })); return true; } catch (e) { return false; } }
async function uncacheFile(path) { try { const c = await caches.open(FILECACHE); await c.delete(fileKey(path)); } catch (e) { } }
const shortDate = i => { const d = pDate(i); return d ? d.getDate() + ' ' + MON[d.getMonth()].slice(0, 3) : ''; };
const randomPass = () => { const A = 'abcdefghjkmnpqrstuvwxyz23456789', b = new Uint8Array(8); try { crypto.getRandomValues(b); } catch (e) { for (let i = 0; i < 8; i++) b[i] = Math.random() * 256; } return [...b].map(x => A[x % A.length]).join(''); };

// ---------- Supabase and sign-in ----------
let sb = null, uid = null, email = '', assumed = false, authKnown = false, tripStatus = null, shareMode = false;
const authWaiters = [], authListeners = [];
const authReady = new Promise(r => authWaiters.push(r));
// "admin" here means: a signed-in person with an account. (The name is from the time there was one account only.)
// adminSure: the server answered. Without an answer (no connection) the device trusts what the server last confirmed here,
// so a trip saved on the phone still opens on a plane; the database itself never relies on this.
let admin = false, adminKnown = false, adminSure = false, needsDb = false;
async function checkAdmin() {
  if (!sb || !uid) return;
  let res = null;
  try { const { data, error } = await sb.rpc('my_account'); if (!error) res = !!(data && data.user_id); else if (/PGRST202|42883/.test(error.code || '')) { res = false; needsDb = true; } } catch (x) { }
  if (res === null) { if (!adminSure && ls.get('adminok') === uid) admin = true; return; }
  adminSure = true; admin = res; if (res) ls.set('adminok', uid); else ls.del('adminok');
}
const adminReady = authReady.then(async () => {
  if (assumed) admin = true; else await checkAdmin();
  adminKnown = true; if (admin) setSuite('admin'); renderAcct();
});
function isSecretKey(k) { if (/^sb_secret_/.test(k)) return true; try { return /"role"\s*:\s*"service_role"/.test(atob(k.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch (e) { return false; } }
function initSupabase() {
  const ok = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(CFG.supabaseUrl || '') && !!CFG.supabaseKey;
  if (ok && isSecretKey(CFG.supabaseKey)) { setTimeout(() => toast('Wrong key in config.js: use the publishable one'), 500); }
  else if (ok && window.supabase && window.supabase.createClient) {
    try {
      sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey);
      if (window.TCAccount) window.TCAccount.init(sb, { onAccount: () => renderAcct() });
      // Never call other Supabase APIs synchronously inside this callback (it can deadlock): defer.
      sb.auth.onAuthStateChange((ev, s) => { setTimeout(() => handleAuth(s), 0); });
      setTimeout(() => { if (!authKnown) handleAuth(null, true); }, 4000);
    } catch (e) { sb = null; }
  }
  if (!sb) { authKnown = true; if (ls.get('lastuid') && ok) assumed = true; authWaiters.forEach(f => f()); }
}
function handleAuth(s, timedOut) {
  const id = s && s.user ? s.user.id : null, last = ls.get('lastuid');
  if (!authKnown) {
    authKnown = true;
    if (id) { uid = id; email = s.user.email || ''; ls.set('lastuid', id); }
    else if (last) { if (!online() || timedOut) assumed = true; else ls.wipe(); }
    authWaiters.forEach(f => f()); renderAcct(); return;
  }
  if (id === uid) return;
  if (id && !uid && assumed && id === last) { uid = id; email = s.user.email || ''; assumed = false; authListeners.forEach(f => f()); renderAcct(); return; }
  if (id) ls.set('lastuid', id); else ls.wipe();
  location.reload();
}
function renderAcct() {
  const a = $('acct'); if (!a) return;
  if (shareMode) { a.innerHTML = `<span>${tripStatus ? esc(tripStatus()) : 'Shared trip guide'}</span>`; return; }
  const local = '<span>Your data is saved on this device only.</span>';
  if (!sb) { a.innerHTML = assumed ? '<span>Offline · showing the data saved on this device.</span>' : local; return; }
  if (uid) a.innerHTML = `<span>${needsDb ? '○ The database needs the 3.0 update (db/3.0-accounts.sql)' : adminKnown && !admin ? '○ This account could not be loaded' : tripStatus ? esc(tripStatus()) : '● Signed in'} · ${esc(email)}</span><span class="linkrow"><button class="btn sm" id="acctMe">Account</button><button class="btn sm" id="acctOut">Sign out</button></span>`;
  else if (assumed) a.innerHTML = '<span>Offline · changes stay on this device until the connection is back.</span>';
  else a.innerHTML = local + '<button class="btn sm" id="acctIn">Sign in</button>';
  const i = $('acctIn'), o = $('acctOut'), m = $('acctMe');
  if (i) i.onclick = openAuth;
  if (m) m.onclick = () => window.TCAccount && window.TCAccount.open('account');
  if (o) o.onclick = async () => { if (!confirm('Sign out? Private data saved on this device will be removed.')) return; try { await sb.auth.signOut(); } catch (e) { } };
}
function openAuth() { if (!sb || !window.TCAccount) { toast('The site is not connected to its database yet (config.js)'); return; } window.TCAccount.open('signin'); }

// ---------- start ----------
// The navy band at the top of every screen of the guides (tc-band in ../tc.css): the way back, a title, one line under it.
// title and sub are HTML: whatever comes from a trip is escaped before it is passed in. code: the trip's three-letter place code.
const bandHtml = (title, sub, back, code) => `${back ? `<a class="gd-back" href="${back}">‹ All trips</a>` : ''}<div class="tc-band-head">${code ? `<span class="tc-avatar gd-code" aria-hidden="true">${code}</span>` : ''}<div><h1 class="tc-band-name brand">${title}</h1>${sub ? `<p class="tc-band-sub">${sub}</p>` : ''}</div></div>`;
const BACK = bandHtml('Travel guides', '', './');
function showApp(crumb) { $('app').hidden = false; $('crumb').innerHTML = crumb || bandHtml('Travel guides', ''); }
// Old trip files carried a few Italian words as their defaults. Where the stored text is exactly one of those, the English is
// shown instead; the trip's own data is left as it is.
const OLD_IT = { 'Come muoversi': 'Getting around', 'Come arrivare': 'Getting there', 'Gratis': 'Free', 'gratis': 'Free', 'Gratuito': 'Free', 'gratuito': 'Free' };
const en = s => typeof s === 'string' && Object.prototype.hasOwnProperty.call(OLD_IT, s.trim()) ? OLD_IT[s.trim()] : s;
// Two capitals for a person: "Bea" -> BE, "Al Example" -> AE.
const initials = n => { const w = String(n || '').trim().split(/\s+/).filter(Boolean).map(x => Array.from(x)); return w.length ? (w[0][0] + (w.length > 1 ? w[w.length - 1][0] : w[0][1] || '')).toUpperCase() : '?'; };
const hexCol = c => /^#[0-9a-f]{6}$/i.test(c || '') ? c : '#566579';
// What a cover on the trip list shows beyond the list row (name, dates, place code) comes only from what this device already
// holds: the trip as last opened here (days, places) and the people last read for it. Nothing is asked of the database for it.
function coverOf(t, me) {
  const d = ls.get('tripdata:' + t.id), own = d && d.id === t.id ? d : null, sw = ls.get('tripdata:swipes:' + t.id);
  const raw = String(t.dest || (own && own.dest) || '').toUpperCase(), dest = /^[A-Z0-9]{3}$/.test(raw) ? raw : '';
  const year = (/\b(?:19|20)\d{2}\b/.exec(t.dates || '') || [''])[0];
  const code = dest || String(t.title || t.id || '').normalize('NFD').replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'TRP';
  const people = (sw && Array.isArray(sw.people) ? sw.people : []).filter(p => p && typeof p.name === 'string' && p.name && p.user_id !== me).slice(0, 12);
  return { dest, code, year, days: own && Array.isArray(own.days) ? own.days.length : 0, places: own && Array.isArray(own.catalog) ? own.catalog.length : 0, people };
}
// One trip as the cover of a booklet. The whole cover is one link. o.kicker (already escaped) and o.from (a name) are for a trip shared with me.
function coverHtml(t, me, o) {
  const c = coverOf(t, me), who = o && o.from ? [{ name: o.from }] : c.people;
  return `<a class="gd-cover${t.arch ? ' is-arch' : ''}" href="?trip=${encodeURIComponent(t.id)}" data-trip="${esc(t.id)}">
    <span class="gd-cover-top"><span class="gd-cover-kicker">${o && o.kicker ? o.kicker : t.arch ? 'Archived' : 'Travel guide'}</span><span class="tc-stamp" aria-hidden="true" style="--tilt:${TL.stampAngle(t.id)}"><b>${esc(c.code)}</b>${c.year ? `<small>${c.year}</small>` : ''}</span></span>
    ${c.dest ? `<b class="gd-cover-code">${esc(c.dest)}</b>` : ''}<span class="gd-cover-title">${esc(t.title || t.id)}</span>${t.dates ? `<span class="gd-cover-dates">${esc(t.dates)}</span>` : ''}
    <span class="gd-cover-foot"><span class="gd-cover-facts">${c.days ? `<span><b>${c.days}</b> ${c.days === 1 ? 'day' : 'days'}</span>` : ''}${c.places ? `<span><b>${c.places}</b> ${c.places === 1 ? 'place' : 'places'}</span>` : ''}${who.length ? `<span class="gd-cover-who">${who.slice(0, 4).map(p => `<i style="background:${hexCol(p.color)}" title="${esc(p.name)}">${esc(initials(p.name))}</i>`).join('')}${who.length > 4 ? `<em>+${who.length - 4}</em>` : ''}</span>` : ''}</span><span class="gd-cover-go">Open</span></span></a>`;
}
function fail(e) { showApp(shareMode ? '' : BACK); $('tabs').innerHTML = ''; $('view').innerHTML = `<div class="warnbox">${esc(e && e.message || e)}</div>`; }
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register((HOME || '') + 'sw.js').catch(() => { });
initSupabase();

async function boot() {
  const p = new URLSearchParams(location.search), q = p.get('trip'), comp = p.get('p');
  if (comp) { showApp(''); $('tabs').innerHTML = ''; $('view').innerHTML = `<div class="info"><h3>Personal links have been replaced</h3><p>Travel guides are now shared between accounts. Sign in, or create an account, and ask the person who sent you this link for a new one.</p><p><button class="btn primary" id="needLogin">Sign in or create an account</button></p></div>`; $('needLogin').onclick = openAuth; renderAcct(); return; }
  if (p.has('new')) return wizard();
  if (!q) return home();
  return openDbTrip(q);
}
// What I may do with a trip: mine, or shared with me to edit or to view, with or without its bookings.
async function accessOf(id, owner) {
  if (!owner || owner === uid) return { role: 'owner', bookings: true };
  const acc = { role: 'view', bookings: false, by: '', share: '' };
  try {
    const [a, b, l] = await Promise.all([sb.rpc('trip_access', { p_trip: id }), sb.rpc('can_see_bookings', { p_trip: id }), sb.rpc('shared_with_me')]);
    if (a.data === 'edit') acc.role = 'edit'; acc.bookings = b.data === true;
    const row = (Array.isArray(l.data) ? l.data : []).find(x => x.trip_id === id); if (row) { acc.by = row.owner_name || ''; acc.share = row.id; }
    if (Array.isArray(l.data)) ls.set('tc-shared', l.data);
  } catch (e) { }
  return acc;
}
async function openDbTrip(id) {
  if (!/^[a-z0-9][a-z0-9-]{2,49}$/.test(id)) throw new Error('Trip not found.');
  const cached = ls.get('tripdata:' + id);
  if (cached && cached.id === id) return start(cached, null, ls.get('triprole:' + id) || { role: 'owner', bookings: true });
  showApp(BACK); $('view').innerHTML = '<div class="empty">Loading…</div>'; renderAcct();
  await adminReady;
  if (!admin) { $('view').innerHTML = `<div class="info"><h3>Private trip</h3><p>Sign in to open this trip.</p><p><button class="btn primary" id="needLogin">Sign in</button></p></div>`; $('needLogin').onclick = openAuth; return; }
  const { data, error } = await sb.from('trips').select('data, owner').eq('id', id).maybeSingle();
  if (error || !data) throw new Error('Trip not found, or this account has no access to it.');
  const acc = await accessOf(id, data.owner);
  ls.set('triprole:' + id, acc); ls.set('tripdata:' + id, data.data); start(data.data, null, acc);
}
async function importTrip(file, done) {
  try {
    const o = JSON.parse(await file.text());
    if (!o || o.format !== 'trip-v1' || !o.trip || !/^[a-z0-9][a-z0-9-]{2,49}$/.test(o.trip.id || '') || !Array.isArray(o.trip.catalog) || !Array.isArray(o.trip.days)) { toast('This is not a trip file'); return; }
    const id = o.trip.id, ex = await sb.from('trips').select('id').eq('id', id).maybeSingle();
    if (ex.data) { toast('This trip is already here. Delete it first to import it again.'); return; }
    if (!confirm('Import the trip "' + (o.trip.title || id) + '" with ' + o.trip.catalog.length + ' places?')) return;
    const r = await sb.from('trips').insert({ id, data: Object.assign({}, o.trip, { db: true }) });
    if (r.error) { toast(/42P01|PGRST205/.test(r.error.code || '') ? 'The database is not up to date: see WEBAPP.md' : 'Import failed (' + (r.error.code || 'error') + ')'); return; }
    // The plan and the bookings from the file are used only where the database has none: nothing already there is replaced.
    for (const [table, col, val] of [['trip_plans', 'days', o.days], ['trip_private', 'data', o.private]]) {
      if (!val || typeof val !== 'object') continue;
      const have = await sb.from(table).select('trip_id').eq('trip_id', id).maybeSingle();
      if (!have.data) await sb.from(table).upsert({ trip_id: id, [col]: val, updated_at: new Date().toISOString() });
    }
    toast('Trip imported'); done();
  } catch (x) { toast('Could not read or import the file'); }
}

// ---------- home ----------
async function home() {
  document.title = 'Travel guides';
  showApp(bandHtml('Travel guides', 'One booklet for each trip: the places, a plan for each day, bookings and a checklist.')); $('tabs').innerHTML = '';
  let manage = false;
  const draw = () => {
    if (!admin && (adminKnown || !ls.get('lastuid'))) {
      $('view').innerHTML = adminKnown || !sb ? `<div class="info"><h3>Private section</h3><p>${needsDb ? 'The database needs the 3.0 update: run db/3.0-accounts.sql in Supabase.' : 'Travel guides belong to an account. Sign in, or create one, to plan a trip or to open one shared with you.'}</p>${sb && !uid ? '<p><button class="btn primary" id="needLogin">Sign in or create an account</button></p>' : ''}</div>` : '<div class="empty">Loading…</div>';
      if ($('needLogin')) $('needLogin').onclick = openAuth; renderAcct(); return;
    }
    const me = uid || ls.get('lastuid'), every = (ls.get('triplist') || []).map(t => Object.assign({}, t, { db: true, arch: t.archived === true || t.archived === 'true' }));
    const all = every.filter(t => !t.owner || t.owner === me), live = all.filter(t => !t.arch), arch = all.filter(t => t.arch);
    const names = Object.fromEntries((ls.get('tc-shared') || []).filter(x => x.trip_id).map(x => [x.trip_id, x])), shared = every.filter(t => t.owner && t.owner !== me && !t.arch);
    const cardT = t => `<div class="tripcard">${coverHtml(t, me)}${manage ? `<div class="linkrow"><button class="btn" data-arch="${esc(t.id)}">${t.arch ? 'Restore' : 'Archive'}</button><button class="btn" data-del="${esc(t.id)}">Delete</button></div>` : ''}</div>`;
    $('view').innerHTML = `${live.length ? `<div class="gd-shelf">${live.map(cardT).join('')}</div>` : `<div class="gd-cover gd-first"><span class="gd-cover-top"><span class="gd-cover-kicker">Travel guide</span><span class="tc-stamp" aria-hidden="true" style="--tilt:-6"><b>NEW</b></span></span><h2 class="gd-cover-title">Your first trip</h2><p class="gd-first-text">No trips yet. A trip is a guide of its own: places, a plan for each day, bookings and a checklist. Press New trip to make your first one.</p><span class="gd-cover-foot"><span></span><button type="button" class="gd-cover-go" id="firstTrip">Start a trip</button></span></div>`}
      <p class="linkrow gd-acts"><button class="btn primary" id="newTrip">+ New trip</button><button class="btn" id="impTrip">Import a trip from a file</button><input type="file" id="impFile" accept=".json,application/json" hidden>${all.length ? `<button class="btn" id="manage" aria-pressed="${manage}">${manage ? 'Done' : 'Archive or delete'}</button>` : ''}</p>
      ${arch.length ? `<details class="dnote gd-arch"${manage ? ' open' : ''}><summary>Archived (${arch.length})</summary><div class="gd-shelf">${arch.map(cardT).join('')}</div></details>` : ''}
      ${shared.length ? `<h2 class="tc-h">Shared with you</h2><div class="gd-shelf">${shared.map(t => `<div class="tripcard">${coverHtml(t, me, names[t.id] ? { from: names[t.id].owner_name, kicker: 'From ' + esc(names[t.id].owner_name) + (names[t.id].can_edit ? ' · you can edit' : ' · to view') } : { kicker: 'Shared with you' })}</div>`).join('')}</div>` : ''}`;
    if ($('firstTrip')) $('firstTrip').onclick = () => $('newTrip').click();
    $('newTrip').onclick = () => { if (!sb) toast('The site is not connected to its database yet (config.js)'); else if (!uid) openAuth(); else location.href = '?new=1'; };
    if ($('manage')) $('manage').onclick = () => { manage = !manage; draw(); };
    $('impTrip').onclick = () => $('impFile').click();
    $('impFile').onchange = ev => { if (ev.target.files[0]) importTrip(ev.target.files[0], refresh); };
    $('view').querySelectorAll('[data-arch]').forEach(b => b.onclick = async () => {
      const t = all.find(x => x.id === b.dataset.arch); if (!t) return;
      if (!uid || !online()) { toast('You need a connection'); return; }
      try {
        const { data, error } = await sb.from('trips').select('data').eq('id', t.id).maybeSingle();
        if (error || !data) { toast('That did not work'); return; }
        const d = Object.assign({}, data.data, { archived: !t.arch });
        const r = await sb.from('trips').update({ data: d, updated_at: new Date().toISOString() }).eq('id', t.id);
        if (r.error) { toast('That did not work'); return; }
        ls.set('tripdata:' + t.id, d); toast(t.arch ? 'Trip restored' : 'Trip archived'); refresh();
      } catch (x) { toast('You need a connection'); }
    });
    $('view').querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
      const t = all.find(x => x.id === b.dataset.del); if (!t) return;
      if (!confirm('Permanently delete the trip "' + (t.title || '') + '" with its plan, bookings and shared links? This cannot be undone.')) return;
      try {
        const { error } = await sb.from('trips').delete().eq('id', t.id);
        const chk = await sb.from('trips').select('id').eq('id', t.id).maybeSingle();
        if (error || chk.data) { toast('Only the owner can delete a trip'); return; }
        ['tripdata:', 'tripplan:', 'trippriv:', 'tripdata:swipes:', 'tripdirty:swipes:'].forEach(k => ls.del(k + t.id)); toast('Trip deleted'); refresh();
      } catch (x) { toast('You need a connection'); }
    });
    renderAcct();
  };
  async function refresh() {
    try {
      const { data, error } = await sb.from('trips').select('id, owner, title:data->>title, dates:data->>dates, archived:data->>archived, dest:data->>dest').order('created_at', { ascending: false });
      if (!error && data) ls.set('triplist', data);
      const l = await sb.rpc('shared_with_me'); if (!l.error && Array.isArray(l.data)) ls.set('tc-shared', l.data);
    } catch (e) { }
    draw();
  }
  draw();
  await adminReady;
  if (!admin) return draw();
  refresh();
}

// ---------- ChatGPT / Claude: prompts and import ----------
const SCHEMA_PLACE = `{"name":"name of the place","area":"neighbourhood","lat":0.0000,"lon":0.0000,"cat":"one key from categories","indoor":false,"hours":1.5,"kid":1,"closed_weekdays":[1],"times":"opening hours","tip":"one practical tip, one sentence","desc":"two sentences, 45 words at most","wiki":"title of its Wikipedia page","stars":4,"price":"rough price, or Free","free":false,"visit":"Inside or Outside","sunset":false}`;
const rules = lang => `Rules:
- Answer ONLY with one block of valid JSON: no text before or after, no comments, no trailing commas.
- Decimal coordinates with 4 digits, as precise as you can.
- "hours" is the length of the visit in hours (0.5, 1, 1.5…). "stars" goes from 1 to 5: use 5 only for the unmissable.
- "kid": 0 not suitable for small children, 1 fine, 2 great.
- "closed_weekdays": weekly closing days with 1=Monday … 7=Sunday; [] if always open.
- "sunset": true only for viewpoints that are at their best at sunset. "indoor": true if it is under cover (useful in rain).
- Write every text in ${lang}. If you are unsure of an opening time or a price, write "to be checked".`;
const wikiOf = lang => /ital/i.test(lang) ? 'it' : 'en';
function promptDates(days) {
  const full = d => { const x = pDate(d.date); return WDL[x.getDay()] + ' ' + x.getDate() + ' ' + MON[x.getMonth()] + ' ' + x.getFullYear(); };
  const a = pDate(days[0].date), z = pDate(days[days.length - 1].date);
  if (days.length > 10) return 'from ' + full(days[0]) + ' to ' + full(days[days.length - 1]) + ' (' + days.length + ' days)';
  if (a.getFullYear() !== z.getFullYear()) return days.map(full).join(', ');
  return days.map(d => { const x = pDate(d.date); return WDL[x.getDay()] + ' ' + x.getDate() + ' ' + MON[x.getMonth()]; }).join(', ') + ' ' + a.getFullYear();
}
function promptCatalog(f, days) {
  const n = Math.max(12, Math.min(28, 10 + 4 * days.length));
  return `You are an expert travel guide. Prepare the catalogue of places for a trip to ${f.city}.
Dates: ${promptDates(days)}.
Staying in: ${f.stay || 'the centre'}.
Travellers and interests: ${f.who || 'adults, general interests'}.${f.road ? '\nTrip type: a road trip by car, sleeping in different places along the way.' : ''}

Exact structure of the answer:
{"base":{"lat":0.0000,"lon":0.0000},${f.road ? '"stays":[{"name":"town or area where we sleep","lat":0.0000,"lon":0.0000,"nights":2}],' : ''}"sunset":"HH:MM","categories":{"key":"Label"},"places":[${SCHEMA_PLACE}],"transport":"text"}

- "base": the coordinates of the area where we are staying${f.road ? ' on the first night' : ''}.${f.road ? '\n- "stays": the places where we sleep, in travel order, with the nights in each; the nights must add up to ' + Math.max(1, days.length - 1) + '. Spread the places to visit along the whole route, near these stays and between them.' : ''}
- "sunset": the time of sunset on those dates.
- "categories": 4 to 6 categories that suit the city, with short lowercase keys without spaces.
- "places": ${n} places, from the most important to the lesser known, mixing museums, walks, viewpoints, food and places that suit the travellers described.
- "transport": 5 to 8 sentences on getting around: tickets, the airport link, useful lines.${f.seed && f.seed.length ? '\n- Already chosen for this trip: ' + f.seed.map(p => p.name).join('; ') + '. Do not repeat these as places of their own; choose the places to visit in and around them, spread across all of them.' : ''}
${rules(f.lang)}`;
}
function promptMore(T) {
  return `I am preparing a trip to ${T.city}. I already have these places: ${T.catalog.map(c => c.name).join('; ')}.
Suggest 10 more places, different from these, using only these categories: ${Object.keys(T.categories).join(', ')}.

Exact structure of the answer:
{"places":[${SCHEMA_PLACE}]}
${rules(T.lang || 'Italian')}`;
}
function promptReads(T, list) {
  return `Write a short travel-guide read for each of these places in ${T.city}: ${list.map(c => c.name).join('; ')}.

Exact structure of the answer:
{"reads":[{"name":"exactly the name I gave you","minutes":3,"sections":[{"title":"Why go","paragraphs":["first paragraph","second paragraph"]},{"title":"In practice","paragraphs":["practical advice"]}]}]}

Rules:
- Answer ONLY with one block of valid JSON: no text before or after, no comments, no trailing commas.
- Two sections per place and 120–180 words in all. Concrete facts: the history in brief, what to look at, how to organise the visit.
- Write in ${T.lang || 'Italian'}, with no bullet lists and no double quotes inside the texts.`;
}
// "Good to know": practical facts about the destination. Fixed headings; each value is plain text.
const PRACT = [['currency', 'Currency and payments'], ['plugs', 'Plugs and voltage'], ['visa', 'Entry and visa'], ['language', 'Language'], ['timezone', 'Time zone'], ['emergency', 'Emergency numbers'],
  ['health', 'Health and tap water'], ['phone', 'Mobile and internet'], ['tipping', 'Tipping'], ['hours', 'Opening hours and customs'], ['safety', 'Safety'], ['driving', 'Driving']];
function sanePractical(o) {
  const out = {};
  if (o && typeof o === 'object' && !Array.isArray(o)) PRACT.forEach(([k]) => { const v = typeof o[k] === 'string' ? o[k].trim().slice(0, 700) : ''; if (v) out[k] = v; });
  return out;
}
// Official source for Italian travellers: the Foreign Ministry's Viaggiare Sicuri. With the country's three-letter code the link opens its page.
const VS = 'https://www.viaggiaresicuri.it/';
const vsCode = c => { const x = String(c == null ? '' : c).trim().toUpperCase(); return /^[A-Z]{3}$/.test(x) && x !== 'ITA' ? x : ''; };
const vsLink = c => vsCode(c) ? VS + 'find-country/country/' + vsCode(c) : VS;
function promptPractical(T, who) {
  return `I am an Italian citizen living in London. I am travelling to ${T.city || T.title}${T.dates ? ' (' + T.dates + ')' : ''}${T.mode === 'road' ? ', on a road trip by car' : ''}.
Passport(s) of the travellers: ${who || 'Italian'}.
Give me the practical facts an Italian traveller needs. For entry rules, documents, health and safety, follow what the Italian Foreign Ministry publishes on Viaggiare Sicuri (viaggiaresicuri.it) for this country.

Exact structure of the answer:
{"country_code":"XXX","practical":{"currency":"text","plugs":"text","visa":"text","language":"text","timezone":"text","emergency":"text","health":"text","phone":"text","tipping":"text","hours":"text","safety":"text","driving":"text"}}

- "country_code": the ISO 3166-1 alpha-3 code of the country, three capital letters (for example JPN).
- "currency": the currency with its code, a rough rate to the euro and to the pound, whether cards and contactless are accepted everywhere, when cash is needed.
- "plugs": the plug types by letter, the voltage, and whether Italian plugs and UK plugs need an adapter.
- "visa": entry rules for the passports above and this length of stay: identity card or passport, visa or online authorisation, cost, how long before travel to apply, passport validity required.
- "language": the language, how widely English and Italian are understood, three useful words.
- "timezone": the difference from Italian time and from UK time on those dates.
- "emergency": the emergency numbers, and the city of the nearest Italian embassy or consulate.
- "health": whether the Italian health card (TEAM) is valid there or travel insurance is needed, whether tap water is safe to drink, pharmacies; vaccinations only if they are required or officially advised.
- "phone": whether an Italian SIM and a UK SIM roam at no extra cost, eSIM or local SIM options, how common wifi is.
- "tipping": what is usual in restaurants, taxis and hotels.
- "hours": usual opening hours of shops and restaurants, closing days, dress rules for religious places, local habits to respect.
- "safety": the common problems for visitors and how to avoid them.
- "driving": ${T.mode === 'road' ? 'side of the road, whether an Italian licence is enough or an international permit is needed, tolls or vignettes, speed limits, low-emission or restricted zones' : 'one sentence, only if a visitor is likely to drive; otherwise an empty text'}.

Rules:
- Answer ONLY with one block of valid JSON: no text before or after, no comments, no trailing commas.
- One to three short sentences per item, concrete, with numbers where they help. No double quotes inside the texts.
- Write in ${T.lang || 'English'}. If you are not sure of something, write "to be checked" rather than guessing.`;
}
// Travel checklist: the standard steps before a trip. Each trip keeps its own copy with what is done.
// Each standard step has a usual deadline, in days before the first day; a step of your own can have one too.
const CHECK_DEFAULT = [['Book annual leave', 60], ['Flight', 14], ['High level itinerary', 30], ['Visa requirements', 45], ['Hotels', 30], ['Detailed itinerary', 10], ['Local transportation (book where needed)', 14], ['Offline maps with hotels', 2], ['Travel insurance', 14], ['Covid requirements', 14]];
function saneChecklist(a) {
  if (!Array.isArray(a)) return CHECK_DEFAULT.map(([t, due], i) => ({ id: 'c' + (i + 1), text: t, done: false, due }));
  const ids = new Set();
  return a.slice(0, 40).map((x, i) => {
    const text = str(x && x.text, 120).trim(); if (!text) return null;
    let id = /^[a-z0-9]{1,12}$/.test(String(x && x.id || '')) ? String(x.id) : 'c' + (i + 1); while (ids.has(id)) id = 'c' + Math.random().toString(36).slice(2, 8); ids.add(id);
    return { id, text, done: x.done === true, due: typeof x.due === 'number' && isFinite(x.due) ? Math.min(365, Math.max(0, Math.round(x.due))) : null };
  }).filter(Boolean);
}
// ---------- export: one document with the whole guide ----------
// A Word file is a zip of XML files. This writes the few files Word needs, uncompressed, with no library.
const utf8 = s => { const b = unescape(encodeURIComponent(s)), a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; };
const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = a => { let c = 0xFFFFFFFF; for (let i = 0; i < a.length; i++) c = CRC[(c ^ a[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function zipStore(files) {
  const parts = [], central = []; let off = 0;
  const u16 = n => [n & 255, (n >>> 8) & 255], u32 = n => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
  files.forEach(([name, text]) => {
    const nm = utf8(name), data = utf8(text), crc = crc32(data);
    const head = [].concat(u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc), u32(data.length), u32(data.length), u16(nm.length), u16(0));
    parts.push(new Uint8Array([0x50, 0x4B, 3, 4].concat(head)), nm, data);
    central.push(new Uint8Array([0x50, 0x4B, 1, 2].concat(u16(20), head, u16(0), u16(0), u16(0), u32(0), u32(off))), nm);
    off += 30 + nm.length + data.length;
  });
  const clen = central.reduce((n, a) => n + a.length, 0);
  const end = new Uint8Array([0x50, 0x4B, 5, 6].concat(u16(0), u16(0), u16(files.length), u16(files.length), u32(clen), u32(off), u16(0)));
  const all = parts.concat(central, [end]), out = new Uint8Array(all.reduce((n, a) => n + a.length, 0)); let p = 0; all.forEach(a => { out.set(a, p); p += a.length; });
  return out;
}
const xesc = s => String(s == null ? '' : s).replace(/[^\x09\x0A\x0D\x20-퟿-�]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// "**bold**" inside a text becomes bold runs; everything else is plain text.
const runsOf = t => String(t == null ? '' : t).split(/\*\*([^*]+)\*\*/).map((x, i) => ({ text: x, bold: i % 2 === 1 })).filter(r => r.text);
function docxBytes(blocks) {
  const STY = { title: 'Title', h1: 'Heading1', h2: 'Heading2', h3: 'Heading3', small: 'Small', li: 'Bullet', p: '' };
  const para = b => `<w:p><w:pPr>${STY[b.s] ? `<w:pStyle w:val="${STY[b.s]}"/>` : ''}${b.pb ? '<w:pageBreakBefore/>' : ''}</w:pPr>${(b.s === 'li' ? [{ text: '• ' }] : []).concat(runsOf(b.t)).map(r => `<w:r>${r.bold ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t xml:space="preserve">${xesc(r.text)}</w:t></w:r>`).join('')}</w:p>`;
  const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const style = (id, name, size, o) => `<w:style w:type="paragraph"${id === 'Normal' ? ' w:default="1"' : ''} w:styleId="${id}"><w:name w:val="${name}"/>${id === 'Normal' ? '' : '<w:basedOn w:val="Normal"/>'}<w:pPr>${o.keep ? '<w:keepNext/>' : ''}<w:spacing w:before="${o.before || 0}" w:after="${o.after || 120}"/>${o.ind ? '<w:ind w:left="360" w:hanging="200"/>' : ''}${o.lvl != null ? `<w:outlineLvl w:val="${o.lvl}"/>` : ''}</w:pPr><w:rPr>${o.bold ? '<w:b/>' : ''}${o.color ? `<w:color w:val="${o.color}"/>` : ''}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`;
  return zipStore([
    ['[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`],
    ['_rels/.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/_rels/document.xml.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['word/styles.xml', `${HEAD}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>`
      + style('Normal', 'Normal', 22, {}) + style('Title', 'Title', 56, { bold: true, after: 60, color: 'B5382A' }) + style('Heading1', 'heading 1', 36, { bold: true, before: 240, after: 120, keep: true, lvl: 0, color: 'B5382A' })
      + style('Heading2', 'heading 2', 28, { bold: true, before: 240, after: 80, keep: true, lvl: 1 }) + style('Heading3', 'heading 3', 24, { bold: true, before: 160, after: 60, keep: true, lvl: 2 })
      + style('Small', 'Small', 18, { color: '666666' }) + style('Bullet', 'Bullet', 22, { ind: true, after: 60 }) + '</w:styles>'],
    ['word/document.xml', `${HEAD}<w:document ${NS}><w:body>${blocks.map(para).join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`]
  ]);
}
const blocksHtml = blocks => { const TAG = { title: 'h1 class="xt"', h1: 'h1', h2: 'h2', h3: 'h3', small: 'p class="xs"', li: 'p class="xl"', p: 'p' }; return blocks.map(b => { const t = TAG[b.s] || 'p'; return `<${t}${b.pb ? ' style="page-break-before:always"' : ''}>${b.s === 'li' ? '• ' : ''}${runsOf(b.t).map(r => r.bold ? '<b>' + esc(r.text) + '</b>' : esc(r.text)).join('')}</${t.split(' ')[0]}>`; }).join(''); };
// Index of the } that closes the { at position i (ignoring braces inside strings), or -1 if the text ends first.
function closing(t, i) {
  let depth = 0, inStr = false, bs = false;
  for (let j = i; j < t.length; j++) {
    const c = t[j];
    if (inStr) { if (bs) bs = false; else if (c === '\\') bs = true; else if (c === '"') inStr = false; }
    else if (c === '"') inStr = true; else if (c === '{') depth++; else if (c === '}' && --depth === 0) return j;
  }
  return -1;
}
// Parse as-is first; then with common repairs (trailing commas, typographic quotes used as delimiters).
function tryJson(x) { const a = x.replace(/,\s*([}\]])/g, '$1'); for (const y of [x, a, a.replace(/[“”„]/g, '"')]) { try { const o = JSON.parse(y); if (o && typeof o === 'object') return o; } catch (e) { } } return null; }
function parseAi(text) {
  const t = String(text || ''), a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0) throw new Error('I cannot find any JSON in the answer. Paste the whole answer, from the first { to the last }.');
  if (b > a) { const o = tryJson(t.slice(a, b + 1)); if (o && !Array.isArray(o)) return o; }
  // The answer was cut off, or several answers were pasted one after another: recover every complete item.
  const out = { places: [], reads: [], partial: true }, seen = new Set();
  for (let i = a; i >= 0; i = t.indexOf('{', i + 1)) {
    const j = closing(t, i); if (j < 0) continue;
    const o = tryJson(t.slice(i, j + 1)); if (!o || Array.isArray(o)) continue;
    if (typeof o.name === 'string' && 'nights' in o && 'lat' in o) { (out.stays = out.stays || []).push(o); i = j; }
    else if (typeof o.name === 'string' && 'lat' in o && 'lon' in o) { const k = o.name.toLowerCase().trim(); if (!seen.has(k)) { seen.add(k); out.places.push(o); } i = j; }
    else if (typeof o.name === 'string' && Array.isArray(o.sections)) { out.reads.push(o); i = j; }
    else if (!('name' in o) && o.lat != null && o.lon != null) { if (!out.base) out.base = o; i = j; }
    else if (!out.categories && !('title' in o) && Object.keys(o).length && Object.values(o).every(v => typeof v === 'string')) { out.categories = o; i = j; }
  }
  const s = /"sunset"\s*:\s*"(\d{1,2}:\d{2})"/.exec(t); if (s) out.sunset = s[1];
  const tr = /"transport"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(t); if (tr) { try { out.transport = JSON.parse('"' + tr[1] + '"'); } catch (e) { } }
  if (!out.places.length && !out.reads.length) throw new Error('The answer looks incomplete or is not valid JSON. Ask the assistant to "continue", or to redo it with fewer places, then paste again.');
  return out;
}
const str = (v, n) => String(v == null ? '' : v).slice(0, n);
const num = (v, d) => { const x = typeof v === 'string' ? parseFloat(v.replace(',', '.')) : v; return typeof x === 'number' && isFinite(x) ? x : d; };
const isFree = p => /^(gratis|free)/i.test(String(p || ''));
function cleanPlaces(list, days, categories, taken) {
  const out = []; let dropped = 0;
  (Array.isArray(list) ? list : []).slice(0, 60).forEach(p => {
    const name = str(p && p.name, 80).trim(), lat = num(p && p.lat, NaN), lon = num(p && p.lon, NaN);
    if (!name || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180) || (lat === 0 && lon === 0)) { dropped++; return; }
    let id = slug(name).slice(0, 30) || 'place', i = 2; const base = id; while (taken.has(id)) id = base + '-' + i++; taken.add(id);
    let cat = slug(p.cat) || 'other'; if (!(cat in categories)) categories[cat] = str(p.cat || 'Other', 30);
    const wds = Array.isArray(p.closed_weekdays) ? p.closed_weekdays.map(x => num(x, 0)) : [];
    out.push({
      id, name, area: str(p.area, 40), lat: +lat.toFixed(5), lon: +lon.toFixed(5), cat, indoor: !!p.indoor,
      hours: Math.min(12, Math.max(0.25, num(p.hours, 1))), kid: Math.min(2, Math.max(0, Math.round(num(p.kid, 1)))),
      closed: days.filter(d => d.date && wds.includes(isoWd(pDate(d.date)))).map(d => d.k), closedWd: wds.filter(x => x >= 1 && x <= 7),
      times: str(p.times, 160), tip: str(p.tip, 200), desc: str(p.desc, 600), wiki: str(p.wiki, 120).replace(/ /g, '_'), suggest: '',
      stars: Math.min(5, Math.max(1, Math.round(num(p.stars, 3)))), price: str(p.price, 80), visit: str(p.visit, 30), sunset: !!p.sunset,
      free: p.free === true || isFree(p.price)
    });
  });
  return { out, dropped };
}
function sanePlace(c) {
  if (!c || typeof c !== 'object') return null;
  const lat = num(c.lat, NaN), lon = num(c.lon, NaN), id = String(c.id || '');
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(id) || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) return null;
  return { id, name: str(c.name, 80) || id, area: str(c.area, 40), lat, lon, cat: str(c.cat, 30), indoor: !!c.indoor, hours: Math.min(12, Math.max(0.25, num(c.hours, 1))), kid: Math.min(2, Math.max(0, Math.round(num(c.kid, 1)))),
    closed: (Array.isArray(c.closed) ? c.closed : []).slice(0, 40).map(String), closedWd: (Array.isArray(c.closedWd) ? c.closedWd : []).filter(x => x >= 1 && x <= 7), times: str(c.times, 200), tip: str(c.tip, 300), desc: str(c.desc, 1200), wiki: str(c.wiki, 120), suggest: str(c.suggest, 20),
    stars: Math.min(5, Math.max(1, Math.round(num(c.stars, 3)))), price: str(c.price, 160), visit: str(c.visit, 60), sunset: !!c.sunset, free: !!c.free };
}
function buildDays(startIso, n, arrivePm, leaveAm) {
  const s = pDate(startIso), days = [];
  for (let i = 0; i < n; i++) {
    const d = addDays(s, i);
    days.push({ k: 'd' + (i + 1), date: iso(d), label: dayLabelOf(d, spansMonths(s, n)), title: '', note: '', rain: '', slots: n > 1 && i === 0 && arrivePm ? ['pm'] : n > 1 && i === n - 1 && leaveAm ? ['am'] : ['am', 'pm'] });
  }
  return days;
}
const copyText = async (t, el) => { try { await navigator.clipboard.writeText(t); toast('Copied'); } catch (e) { if (el) { el.focus(); el.select(); } toast('Select the text and copy it'); } };
const aiBox = (id, prompt, label) => `<p>Copy this text into ChatGPT or Claude (the free versions are enough), then copy the whole answer and paste it below. If the answer stops halfway, write "continue" and paste both parts here, one after the other.</p>
  <textarea class="ta" id="${id}P" rows="7" readonly>${esc(prompt)}</textarea>
  <div class="linkrow"><button class="btn sm" type="button" id="${id}C">Copy the text</button><a class="btn sm" href="https://chatgpt.com/" target="_blank" rel="noopener">Open ChatGPT ↗</a><a class="btn sm" href="https://claude.ai/new" target="_blank" rel="noopener">Open Claude ↗</a></div>
  <label class="fld">The answer<textarea class="ta" id="${id}J" rows="7" placeholder="Paste the whole answer here"></textarea></label>
  <p class="err" id="${id}E" role="alert"></p>
  <div class="row"><button class="btn" type="button" id="${id}X">Cancel</button><button class="btn primary" type="button" id="${id}G">${label}</button></div>`;

// ---------- new trip ----------
async function wizard() {
  document.title = 'New trip';
  showApp(BACK); $('tabs').innerHTML = ''; renderAcct();
  await adminReady; renderAcct();
  if (!sb || !admin) { $('view').innerHTML = `<div class="info"><h3>New trip</h3><p>Sign in to create a trip.</p><p><button class="btn primary" id="needLogin">Sign in</button></p></div>`; $('needLogin').onclick = openAuth; return; }
  $('view').innerHTML = `<h1 class="pagetitle">New trip</h1>
  <div class="info"><h3>1 · The trip</h3>
    <label class="fld">Name of the trip<input id="wName" maxlength="40" placeholder="Lisbon"></label>
    <label class="fld">City or area to visit<input id="wCity" maxlength="60" placeholder="Lisbon, Portugal"></label>
    <div class="two"><label class="fld">First day<input type="date" id="wStart"></label><label class="fld">Number of days<input type="number" id="wDays" min="1" max="45" value="4" inputmode="numeric"></label></div>
    <p class="hint">Up to 45 days. One answer from the assistant holds about 28 places: for a longer trip, add the rest afterwards with Catalogue → More places with AI.</p>
    <p class="hint" id="wMonth"></p>
    <p class="hint" id="wSeed"></p>
    <label class="chk"><input type="checkbox" id="wArr" checked> I arrive in the afternoon of the first day</label>
    <label class="chk"><input type="checkbox" id="wDep" checked> I leave around midday on the last day</label>
    <label class="chk"><input type="checkbox" id="wRoad"> Road trip: several places to stay, moving by car</label>
    <label class="fld">Where I am staying (the neighbourhood is enough)<input id="wStay" maxlength="80" placeholder="Alfama"></label>
    <label class="fld">Who is travelling and what you like<textarea class="ta" id="wWho" rows="3" maxlength="400" placeholder="Two adults and a 2-year-old in a stroller. Art, food, parks."></textarea></label>
    <label class="fld">Language of the guide texts<select id="wLang"><option>English</option><option>Italian</option></select></label>
    <p class="err" id="wErr1" role="alert"></p>
    <button class="btn primary" id="wMake">Continue</button>
  </div>
  <div class="info" id="wStep2" hidden><h3>2 · The catalogue of places</h3><div id="wAi"></div>
    <details id="wNoAi"><summary id="wNoAiS">No assistant? Start empty and add places by hand</summary>
      <p id="wNoAiP">The trip starts with its days and no places. You add each place yourself in the Catalogue, by tapping where it is on a map.</p>
      <p class="hint">Tap the map roughly where you will stay. Zoom in as far as you like; the neighbourhood is enough.</p><div id="wMap" class="lmap pick"></div>
      <p class="err" id="wE2" role="alert"></p><button class="btn" type="button" id="wEmpty">Create an empty trip</button>
    </details></div>`;
  // Arriving from the route planner: name, city, length and month are passed in the address.
  const pre = new URLSearchParams(location.search), pd = Math.round(num(pre.get('days'), 0)), pm = Math.round(num(pre.get('month'), -1));
  if (pre.get('name')) $('wName').value = pre.get('name').slice(0, 40);
  if (pre.get('city')) $('wCity').value = pre.get('city').slice(0, 60);
  if (pd >= 1) $('wDays').value = Math.min(MAXDAYS, pd);
  if (pDate(pre.get('start'))) $('wStart').value = pre.get('start');
  const preDest = /^[A-Z0-9]{3}$/.test(pre.get('dest') || '') ? pre.get('dest') : '';
  if (pm >= 0 && pm <= 11) $('wMonth').textContent = 'Month chosen in the Route planner: ' + MON[pm] + '.';
  // Arriving from the bucket list: the places of that entry are the trip's first places. They were put in
  // sessionStorage by the page the person came from, on this device; they are checked here like any other input.
  let seed = [];
  try {
    const s = JSON.parse(sessionStorage.getItem('tc-newtrip') || 'null');
    if (s && pre.get('from') && String(s.id) === pre.get('from') && Array.isArray(s.places)) seed = s.places.slice(0, 20)
      .map(p => ({ name: str(p && p.name, 60).trim(), lat: num(p && p.lat, NaN), lon: num(p && p.lon, NaN) }))
      .filter(p => p.name && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 && !(p.lat === 0 && p.lon === 0));
  } catch (e) { seed = []; }
  if (seed.length) {
    $('wSeed').textContent = 'Starts with ' + seed.length + (seed.length === 1 ? ' place' : ' places') + ' from your bucket list: ' + seed.map(p => p.name).join(', ') + '. You can add more afterwards.';
    // places far apart are a trip with several places to stay, not a walk around one city
    if (seed.some(p => TL.km([seed[0].lat, seed[0].lon], [p.lat, p.lon]) > 60)) $('wRoad').checked = true;
  }
  const seedPlaces = (categories, taken) => cleanPlaces(seed.map(p => ({ name: p.name, lat: p.lat, lon: p.lon, cat: 'Bucket list', stars: 5, hours: 2, desc: 'From your bucket list.' })), days, categories, taken).out;
  let form = null, days = null, emptyAt = null, emptyMap = null;
  $('wMake').onclick = () => {
    const f = { name: $('wName').value.trim(), city: $('wCity').value.trim(), start: $('wStart').value, n: Math.round(num($('wDays').value, 0)), stay: $('wStay').value.trim(), who: $('wWho').value.trim(), road: $('wRoad').checked, lang: $('wLang').value === 'Italian' ? 'Italian' : 'English', seed };
    if (!f.city) f.city = f.name;
    $('wErr1').textContent = !f.name ? 'Give the trip a name.' : !pDate(f.start) ? 'Choose the first day.' : !(f.n >= 1 && f.n <= MAXDAYS) ? 'The number of days goes from 1 to ' + MAXDAYS + '.' : '';
    if ($('wErr1').textContent) return;
    form = f; days = buildDays(f.start, f.n, $('wArr').checked, $('wDep').checked);
    $('wAi').innerHTML = aiBox('w', promptCatalog(f, days), 'Create the trip'); $('wStep2').hidden = false;
    $('wC').onclick = () => copyText($('wP').value, $('wP'));
    $('wX').onclick = () => { location.href = './'; };
    $('wG').onclick = create;
    if (seed.length) { $('wNoAiS').textContent = 'No assistant? Start with the places from your bucket list'; $('wNoAiP').textContent = 'The trip starts with its days and the ' + seed.length + (seed.length === 1 ? ' place' : ' places') + ' from your bucket list. You add more in the Catalogue. Tapping the map below is optional.'; $('wEmpty').textContent = 'Create the trip with these places'; }
    $('wEmpty').onclick = createEmpty; emptyAt = null; if (emptyMap) { try { emptyMap.remove(); } catch (e) { } emptyMap = null; }
    $('wNoAi').ontoggle = () => {
      if (!$('wNoAi').open || emptyMap || !window.L) return;
      try {
        const L = window.L; let mk = null; emptyMap = L.map($('wMap')).setView([30, 10], 2);
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 17, crossOrigin: true, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(emptyMap);
        emptyMap.on('click', e => { emptyAt = [+e.latlng.lat.toFixed(4), +(((e.latlng.lng + 540) % 360) - 180).toFixed(4)]; if (mk) mk.setLatLng(e.latlng); else mk = L.marker(e.latlng).addTo(emptyMap); $('wE2').textContent = ''; });
      } catch (e) { }
    };
    $('wStep2').scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  async function create() {
    const btn = $('wG'), err = $('wE'); err.textContent = '';
    let T, partial = false;
    try {
      const o = parseAi($('wJ').value), categories = {};
      Object.entries(o.categories && typeof o.categories === 'object' ? o.categories : {}).slice(0, 10).forEach(([k, v]) => { const s = slug(k); if (s) categories[s] = str(v, 30); });
      const taken = new Set(), first = seedPlaces(categories, taken);   // the places from the bucket list come first
      const got = cleanPlaces(o.places, days, categories, taken), dropped = got.dropped;
      if (got.out.length < 3) throw new Error('I found only ' + got.out.length + ' valid places in the answer. Ask for the complete JSON again.');
      const same = (a, b) => { a = a.toLowerCase(); b = b.toLowerCase(); return a === b; };
      const out = first.filter(p => !got.out.some(q => same(p.name, q.name))).concat(got.out);
      const blat = num(o.base && o.base.lat, NaN), blon = num(o.base && o.base.lon, NaN);
      const base = Math.abs(blat) <= 90 && Math.abs(blon) <= 180 && !(blat === 0 && blon === 0) ? [+blat.toFixed(4), +blon.toFixed(4)] : [out[0].lat, out[0].lon];
      const stays = [];
      if (form.road) (Array.isArray(o.stays) ? o.stays : []).slice(0, MAXDAYS).forEach(x => {
        const la = num(x && x.lat, NaN), lo = num(x && x.lon, NaN), nm = str(x && x.name, 60).trim();
        if (nm && Math.abs(la) <= 90 && Math.abs(lo) <= 180 && !(la === 0 && lo === 0)) stays.push({ id: 's' + (stays.length + 1), name: nm, lat: +la.toFixed(5), lon: +lo.toFixed(5), n: Math.max(1, Math.round(num(x.nights, 1))) });
      });
      days.forEach(d => { delete d.stay; });
      if (stays.length) { let di = 0; stays.forEach(x => { for (let k = 0; k < x.n && di < days.length; k++) days[di++].stay = x.id; }); for (; di < days.length; di++) days[di].stay = stays[stays.length - 1].id; }
      const s = pDate(form.start), id = ((slug(form.name).slice(0, 24) || 'trip') + '-' + Math.random().toString(36).slice(2, 6)).replace(/^-+/, 'v');
      T = {
        id, db: true, title: form.name, city: form.city, lang: form.lang, wikiLang: wikiOf(form.lang), dates: fmtRange(s, addDays(s, form.n - 1)), base,
        sunset: /^\d{1,2}:\d{2}$/.test(String(o.sunset || '')) ? o.sunset : '', cap: { am: 3.5, pm: 3.5 }, pace: { detour: 1.25, minPerKm: 13 },
        days, categories, catalog: out, guide: {}, transport: str(o.transport, 3000), strings: {},
        mode: form.road ? 'road' : 'city', stays: stays.map(x => ({ id: x.id, name: x.name, lat: x.lat, lon: x.lon })),
        tz: TL.zoneGuess(form.city, base[1]), dest: preDest
      };
      partial = !!o.partial;
      if (partial) toast('The answer was cut off: recovered ' + out.length + ' places');
      else if (dropped) toast(dropped + ' places skipped: no coordinates');
    } catch (e) { err.textContent = e.message; return; }
    store(T, btn, err, partial);
  }
  // A trip with no places yet, for people who do not use an assistant: the places are added by hand in the Catalogue.
  function createEmpty() {
    const err = $('wE2'); err.textContent = '';
    const categories = { sights: 'Sights', food: 'Food and drink', outdoors: 'Outdoors', other: 'Other' }, catalog = seedPlaces(categories, new Set());
    const at = emptyAt || (catalog.length ? [+catalog[0].lat.toFixed(4), +catalog[0].lon.toFixed(4)] : null);   // with places from the bucket list, the first one will do
    if (!at) { err.textContent = 'Tap the map roughly where you will stay, so the trip knows where it is.'; return; }
    const s = pDate(form.start), id = ((slug(form.name).slice(0, 24) || 'trip') + '-' + Math.random().toString(36).slice(2, 6)).replace(/^-+/, 'v');
    days.forEach(d => { delete d.stay; });
    store({ id, db: true, title: form.name, city: form.city, lang: form.lang, wikiLang: wikiOf(form.lang), dates: fmtRange(s, addDays(s, form.n - 1)), base: at,
      sunset: '', cap: { am: 3.5, pm: 3.5 }, pace: { detour: 1.25, minPerKm: 13 }, days, categories, catalog, guide: {}, transport: '', strings: {},
      mode: form.road ? 'road' : 'city', stays: [], tz: TL.zoneGuess(form.city, at[1]), dest: preDest }, $('wEmpty'), err, false);
  }
  async function store(T, btn, err, partial) {
    btn.disabled = true;
    try {
      let { error } = await sb.from('trips').insert({ id: T.id, data: T });
      if (error && error.code === '23505') { T.id = T.id.replace(/-[a-z0-9]{4}$/, '') + '-' + Math.random().toString(36).slice(2, 6); ({ error } = await sb.from('trips').insert({ id: T.id, data: T })); }
      if (error) { err.textContent = error.code === '23505' ? 'That did not work this time. Press Create the trip again.' : error.code === '42501' ? 'This account cannot create trips. Sign out and in again.' : error.code === '42P01' || error.code === 'PGRST205' ? 'The database is not up to date: see "Updating" in WEBAPP.md.' : 'Could not create the trip (' + (error.code || 'error') + ').'; btn.disabled = false; return; }
      ls.set('tripdata:' + T.id, T); setTimeout(() => { location.href = '?trip=' + encodeURIComponent(T.id); }, partial ? 1500 : 0);   // leave the notice readable
    } catch (e) { err.textContent = 'Could not create the trip: are you offline?'; btn.disabled = false; }
  }
}

// ---------- one trip ----------
function start(T, SH, ACC) {
  ACC = ACC && ACC.role ? ACC : { role: 'owner', bookings: true };   // SH (the old personal links) is always empty now
  let CAT, BY, DAYS, CAP, PACE, G, PH, SUN, S, FILTERS, BASE, SECTIONS, ROAD, MOVE;
  const RED = '#B33A2A';   // the Guides red, for anything that does not belong to a day
  const colOf = k => { const i = DAYS.findIndex(x => x.k === k); return i < 0 ? RED : dayColor(DAYS[i], i); };
  let plan, priv = SH ? (SH.priv || {}) : ((ls.get('lastuid') && ls.get('trippriv:' + T.id)) || {});
  function derive() {
    const ids = new Set(); T.catalog = (Array.isArray(T.catalog) ? T.catalog : []).map(sanePlace).filter(c => c && !ids.has(c.id) && ids.add(c.id));
    CAT = T.catalog; BY = Object.fromEntries(CAT.map(c => [c.id, c])); DAYS = Array.isArray(T.days) ? T.days : [];
    ROAD = T.mode === 'road'; MOVE = ROAD ? 'by car' : 'on foot';
    CAP = T.cap || { am: 3.5, pm: 3.5 }; PACE = ROAD ? { detour: 1.3, minPerKm: 1 } : Object.assign({ detour: 1.25, minPerKm: 15 }, T.pace);
    G = T.guide && typeof T.guide === 'object' ? T.guide : {}; PH = T.photo && typeof T.photo === 'object' ? T.photo : {};
    SUN = T.sunset || '';
    // Wording that depends on who travels; a trip pack can override any of it in "strings".
    S = Object.assign({ base: 'where you stay', fromBase: 'from where you stay', walkWith: 'on foot', kid: 'kids ♥', longLeg: 'long stretch', nap: '', amFull: 'Move a stop to the afternoon or to another day.', pmFull: 'Fine if it runs into the evening; otherwise move a stop.' }, T.strings);
    FILTERS = Object.assign({ all: 'All', top: 'Only ★★★★★', free: 'Free', sunset: 'Sunset ☼' }, T.categories, { indoor: 'Indoors (rain)' });
    SECTIONS = T.transport ? [{ id: 'mov', label: en(T.transportLabel || 'Getting around'), html: `<div class="info">${mdBlock(T.transport)}</div><p class="asof">Text written by an AI assistant: check times and prices before you travel.</p>` }] : [];
    DAYS.forEach((d, i) => document.documentElement.style.setProperty('--d' + d.k, dayColor(d, i)));
    applyPriv(); document.title = T.title || 'Trip';
  }
  function applyPriv() { const s0 = (T.stays || [])[0]; BASE = priv && Array.isArray(priv.base) && priv.base.length === 2 ? priv.base : s0 ? [s0.lat, s0.lon] : T.base; }
  const gpar = p => md(p);   // text from the database is always shown as text, with **bold** only
  derive();
  const pc = SH && !ls.get('tripdirty:plan:' + T.id) ? SH.days : ls.get('tripplan:' + T.id); plan = normalize(pc && pc.days ? pc : { days: pc });

  // header
  $('app').hidden = false;
  // The band of a trip: its name, its dates, who it is with (the people last read for it on this device, or who shared it with me).
  const crumb = () => {
    const c = ls.get('tripdata:swipes:' + T.id), mine = uid || ls.get('lastuid'), others = (c && Array.isArray(c.people) ? c.people : []).filter(p => p && typeof p.name === 'string' && p.name && p.user_id !== mine).map(p => p.name.slice(0, 60));
    const who = ACC.role !== 'owner' ? 'from ' + esc(ACC.by || 'someone') + (ACC.role === 'edit' ? ', you can edit' : ', to view') : others.length ? 'with ' + esc(others.length > 3 ? others.slice(0, 3).join(', ') + ' and ' + (others.length - 3) + ' more' : others.join(', ')) : '';
    $('crumb').innerHTML = bandHtml(esc(T.title || ''), [T.dates ? `<b>${esc(T.dates)}</b>` : '', who].filter(Boolean).join(' · '), SH ? '?p=' + encodeURIComponent(SH.token) : './', /^[A-Z0-9]{3}$/.test(T.dest || '') ? T.dest : '');
  };
  crumb();

  // ---------- state ----------
  const today0 = DAYS.find(d => d.date === TL.todayIso());   // during the trip the guide opens on today
  let view = 'itin', curDay = today0 ? today0.k : null, filter = 'all', mapDay = 'all', lmap = null, people = null, suggest = randomPass();
  const compMsg = {};
  const open = new Set(), gopen = new Set(), sharePass = {};
  const dayLabel = k => { const d = DAYS.find(x => x.k === k); return d ? d.label : k; };
  const slotName = s => s === 'am' ? 'morning' : 'afternoon';
  function km(a, b) { const R = 6371, dl = (b[0] - a[0]) * Math.PI / 180, dn = (b[1] - a[1]) * Math.PI / 180, x = Math.sin(dl / 2) ** 2 + Math.cos(a[0] * Math.PI / 180) * Math.cos(b[0] * Math.PI / 180) * Math.sin(dn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)) * PACE.detour; }
  const fmtKm = d => d < 1 ? Math.round(d * 100) * 10 + ' m' : d.toFixed(1) + ' km';
  const fmtMin = d => { const m = Math.round(d * PACE.minPerKm); return m >= 60 ? Math.floor(m / 60) + ' h ' + (m % 60 ? m % 60 + ' min' : '') : m + ' min'; };
  const fmtH = h => (h % 1 ? Math.round(h * 10) / 10 : h) + ' h';
  const hours = ids => ids.reduce((a, id) => a + BY[id].hours, 0);
  const dayIds = d => d.slots.flatMap(s => plan.days[d.k][s]);
  // Places to stay: a day starts where you slept the night before and ends where you sleep that night.
  const stayOf = id => (T.stays || []).find(s => s.id === id) || null;
  const startStay = d => { const i = DAYS.indexOf(d); return stayOf((DAYS[i - 1] || d).stay) || stayOf(d.stay); };
  const dayStart = d => { const s = startStay(d); return s ? [s.lat, s.lon] : BASE; };
  const dayEnd = d => { const s = stayOf(d.stay); return s ? [s.lat, s.lon] : null; };
  function dayLegs(d) {
    let prev = dayStart(d), tot = 0; const end = dayEnd(d);
    const legs = dayIds(d).map(id => { const c = BY[id], x = km(prev, [c.lat, c.lon]); prev = [c.lat, c.lon]; tot += x; return x; });
    const back = end ? km(prev, end) : 0; return { legs, tot: tot + back, back };
  }
  function dayIssues(d) {
    const out = [];
    const suns = (plan.days[d.k].pm || []).filter(id => BY[id].sunset);
    if (suns.length > 1) out.push(`Two sunset stops in the same afternoon (${suns.map(id => BY[id].name).join(' and ')}): the sun sets only once${sunOf(d) ? ', at about ' + sunOf(d) : ''}. Keep one for sunset and do the other earlier.`);
    d.slots.forEach(s => { const h = hours(plan.days[d.k][s]); if (h > CAP[s] + 0.5) out.push(`${s === 'am' ? 'Morning' : 'Afternoon'} is full: ${fmtH(h)} of about ${fmtH(CAP[s])}. ${s === 'pm' ? S.pmFull : S.amFull}`); });
    dayIds(d).forEach(id => { if ((BY[id].closed || []).includes(d.k)) out.push(`${BY[id].name} is closed on ${d.label}.`); });
    return out;
  }
  function emptyPlan() { const p = { days: {} }; DAYS.forEach(d => { p.days[d.k] = {}; d.slots.forEach(s => p.days[d.k][s] = []); }); return p; }
  function normalize(p) { const n = emptyPlan(), seenIds = new Set(); if (p && p.days) for (const d of DAYS) for (const s of d.slots) { const arr = p.days[d.k] && p.days[d.k][s]; if (Array.isArray(arr)) n.days[d.k][s] = arr.filter(id => BY[id] && !seenIds.has(id) && seenIds.add(id)); } return n; }
  function whereIs(id) { for (const d of DAYS) for (const s of d.slots) { const i = plan.days[d.k][s].indexOf(id); if (i >= 0) return { day: d.k, slot: s, i }; } return null; }
  const planCount = () => DAYS.reduce((a, d) => a + dayIds(d).length, 0);
  const ll = c => c.lat + ',' + c.lon;
  const gmDir = c => `https://www.google.com/maps/dir/?api=1&destination=${ll(c)}&travelmode=${ROAD ? 'driving' : 'walking'}`;
  const gmPin = c => `https://www.google.com/maps/search/?api=1&query=${ll(c)}`;
  const wl = () => encodeURIComponent(T.wikiLang || 'it');
  const wikiUrl = c => c.wiki ? `https://${wl()}.wikipedia.org/wiki/${encodeURIComponent(c.wiki)}` : `https://${wl()}.wikipedia.org/w/index.php?search=${encodeURIComponent(c.name + ' ' + (T.city || ''))}`;
  const photoUrl = c => `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(c.name + ' ' + (T.city || ''))}`;
  function routeUrl(d) { const a = dayStart(d), z = dayEnd(d), pts = dayIds(d).map(id => ll(BY[id])); if (z) pts.push(z[0] + ',' + z[1]); if (!pts.length) return ''; const dest = pts[pts.length - 1], wp = pts.slice(0, -1).slice(0, 9).join('|'); return `https://www.google.com/maps/dir/?api=1&origin=${a[0]},${a[1]}&destination=${dest}${wp ? '&waypoints=' + encodeURIComponent(wp) : ''}&travelmode=${ROAD ? 'driving' : 'walking'}`; }
  // A first draft: the suggested slots when the trip pack has them, otherwise the best-rated places nearest to each other.
  function draftPlan() {
    const p = emptyPlan(), used = new Set(), has = CAT.some(c => c.suggest);
    DAYS.forEach(d => {
      let here = dayStart(d);
      d.slots.forEach(s => {
        let h = 0, sun = false;
        for (;;) {
          const cand = CAT.filter(c => !used.has(c.id) && !(c.closed || []).includes(d.k) && (has ? c.suggest === d.k + '/' + s : (s === 'pm' || !c.sunset)) && !(c.sunset && sun) && (h === 0 || h + c.hours <= CAP[s] + 0.25));
          if (!cand.length) break;
          const score = c => (has ? 0 : c.stars * 2 - (c.kid === 0 ? 3 : 0)) - km(here, [c.lat, c.lon]) * (ROAD ? 0.05 : 1);
          cand.sort((x, y) => score(y) - score(x));
          const c = cand[0]; p.days[d.k][s].push(c.id); used.add(c.id); h += c.hours; here = [c.lat, c.lon]; if (c.sunset) sun = true;
          if (h >= CAP[s]) break;
        }
      });
    });
    return p;
  }
  const sunTag = d => { const t = d ? sunOf(d) : ''; return `sunset ☼${t ? ' ~' + esc(t) : ''}`; };
  const canEdit = () => ACC.role !== 'view' && !!(admin || assumed);                                   // the plan and the places: the owner, and people given "edit"
  const canPriv = () => ACC.role === 'owner' ? !!(uid ? member : assumed) : !!ACC.bookings;             // see bookings
  const canBook = () => ACC.role === 'owner' && canPriv();                                              // change bookings: the owner only

  // ---------- render ----------
  const tabsEl = $('tabs'), viewEl = $('view');
  function tabList() {
    const t = [['itin', `Itinerary <span class="cnt">${planCount()}</span>`], ['map', 'Map'], ['guide', 'Guide'], ['cat', 'Catalogue']];
    if ((sb || assumed) && (ACC.role === 'owner' || ACC.bookings)) t.push(['book', 'Bookings']);
    if (Array.isArray(T.checklist) || canTrip()) { const s0 = DAYS[0] && DAYS[0].date, late = saneChecklist(T.checklist).filter(x => !x.done && x.due != null && TL.diffDays(TL.todayIso(), TL.dueDate(s0, x.due)) < 0).length; t.push(['check', 'Checklist' + (late ? ` <span class="cnt late">${late} late</span>` : '')]); }
    if (Object.keys(sanePractical(T.practical)).length || canTrip()) t.push(['info', 'Good to know']);
    SECTIONS.forEach(s => t.push([s.id, esc(s.label)]));
    if (canTrip()) t.push(['set', 'Trip settings']);
    return t;
  }
  function render() {
    if (lmap) { try { lmap.remove(); } catch (e) { } lmap = null; }
    const tl = tabList(), tabFocus = tabsEl.contains(document.activeElement); if (!tl.find(x => x[0] === view)) view = 'itin';
    tabsEl.innerHTML = tl.map(([v, label]) => `<button class="tab" role="tab" aria-selected="${view === v}" data-v="${esc(v)}">${label}</button>`).join('');
    tabsEl.querySelectorAll('.tab').forEach(b => b.onclick = () => { view = b.dataset.v; swipeOn = false; if (view === 'itin') curDay = null; render(); window.scrollTo({ top: 0 }); const c = tabsEl.querySelector('[aria-selected="true"]'); if (c) c.focus({ preventScroll: true }); });
    const curTab = tabsEl.querySelector('[aria-selected="true"]'); if (curTab) { tabsEl.scrollLeft = Math.max(0, curTab.offsetLeft - (tabsEl.clientWidth - curTab.offsetWidth) / 2); if (tabFocus) curTab.focus({ preventScroll: true }); }   // the open tab is in sight when the row scrolls sideways
    const sec = SECTIONS.find(s => s.id === view);
    viewEl.innerHTML = sec ? sec.html : view === 'cat' ? renderCat() : view === 'map' ? renderMap() : view === 'guide' ? renderGuide() : view === 'book' ? renderBook() : view === 'check' ? renderCheck() : view === 'info' ? renderInfo() : view === 'set' ? renderSettings() : (curDay && DAYS.find(d => d.k === curDay) ? renderDay(DAYS.find(d => d.k === curDay)) : arrange ? renderArrange() : renderOverview());
    bind(); mountMap(); renderAcct();
  }
  function renderOverview() {
    if (!CAT.length) return '<div class="empty">The catalogue is empty. Add places from the Catalogue tab.</div>';
    const tk = TL.todayIso(), n = planCount();
    const guest = ACC.role !== 'owner' ? `<p class="hint">Shared with you by ${esc(ACC.by || 'someone')}: ${ACC.role === 'edit' ? 'you can change the plan and the places' : 'to view'}${ACC.bookings ? ', and you see the bookings' : ''}. ${ACC.share ? '<button class="linkbtn" id="leaveTrip">Leave this trip</button>' : ''}</p>` : '';
    return wrapUp() + guest + `<p class="linkrow">${!canEdit() ? '' : n === 0 ? '<button class="btn primary" id="useDraft">Suggest an itinerary</button><span class="hint">A first draft that you can then change.</span>' : n > 1 ? '<button class="btn sm" id="arrOn">Arrange the days</button><button class="btn sm" id="evenOut">Even out the days</button>' : ''}</p><div class="ov">` + DAYS.map((d, i) => {
      const ids = dayIds(d), { tot } = dayLegs(d), h = hours(ids), iss = dayIssues(d).length, pm = plan.days[d.k].pm || [], st = stayOf(d.stay), dn = ids.filter(id => done[id] === 'done').length;
      return `<button class="ovc pass${d.date === tk ? ' today' : ''}" data-day="${esc(d.k)}" style="--c:var(--d${esc(d.k)})"><span class="stub"><b>${i + 1}</b><i>${esc(d.label)}</i></span><span class="body">${d.date === tk ? '<span class="tag now">Today</span>' : ''}<h2${d.title ? '' : ' class="quiet"'}>${esc(d.title || 'Day ' + (i + 1))}</h2>
      <p class="stops">${ids.length ? ids.map(id => `${BY[id].sunset && pm.includes(id) ? '<span style="color:var(--warn)">☼</span> ' : ''}<span${done[id] === 'done' ? ' class="dn"' : ''}>${esc(BY[id].name)}</span>`).join(' · ') : '<span style="color:var(--muted)">Free day: choose the stops from the Catalogue</span>'}</p>
      <div class="stats"><span><b>${ids.length}</b> ${ids.length === 1 ? 'stop' : 'stops'}</span><span><b>${fmtH(h)}</b> of visits</span><span><b>${tot > 0 ? fmtKm(tot) : '—'}</b> ${MOVE}</span>${dn ? `<span><b>${dn}</b> done</span>` : ''}${st ? `<span>Stay: ${esc(st.name)}</span>` : ''}${iss ? `<span style="color:var(--warn)">⚠ ${iss}</span>` : ''}</div></span></button>`;
    }).join('') + `</div>`;
  }
  const starsHtml = n => `<span class="stars" title="${n} out of 5">${'★'.repeat(n)}<span class="off">${'★'.repeat(5 - n)}</span></span>`;
  function card(c, opts) {
    const id = c.id, w = whereIs(id), d = w && DAYS.find(x => x.k === w.day), closed = c.closed || [];
    const closedHere = opts.day && closed.includes(opts.day);
    const [sd, ss] = (c.suggest || '').split('/');
    const isOpen = open.has(id), st = opts.day ? (done[id] || '') : '';
    const cc = opts.day ? `var(--d${esc(opts.day)})` : (w ? `var(--d${esc(w.day)})` : 'var(--line)');
    const sunset = c.sunset && opts.slot === 'pm', sunDay = opts.day ? DAYS.find(x => x.k === opts.day) : d;
    return `<div class="card ${w && !opts.day ? 'placed' : ''} ${sunset ? 'sunset' : ''} ${st ? 'is-' + st : ''}" data-id="${esc(id)}" style="--c:${cc}">
      <h3>${opts.day && canEdit() ? '<span class="grip" aria-hidden="true" title="Drag to move">⋮⋮</span>' : ''}${esc(c.name)} ${starsHtml(c.stars)}</h3>
      <div class="actions">${opts.day
        ? `<div class="acts2"><button class="btn sm tick" data-act="done" aria-pressed="${st === 'done'}" title="${st === 'done' ? 'Not done after all' : 'Mark as done'}">✓</button>${canEdit() ? '<button class="btn sm" data-act="up" title="Move up">↑</button><button class="btn sm" data-act="down" title="Move down">↓</button><button class="btn sm" data-act="move">Move</button><button class="btn sm" data-act="rm" title="Remove">✕</button>' : ''}</div>`
        : (w ? `<button class="btn sm" data-act="move" ${canEdit() ? '' : 'disabled'}>${esc(d.label)} ${slotName(w.slot)} ›</button>` : canEdit() ? `<button class="btn sm primary" data-act="add">+ Add</button>` : '')}</div>
      <div class="meta">${opts.time ? `<span class="when">${esc(opts.time)}</span>` : ''}${opts.dist != null ? `<span class="near">${fmtKm(opts.dist)} from you</span>` : ''}<span>${esc(c.area)}</span><span>${fmtH(c.hours)}</span>${c.visit ? `<span class="tag ${c.indoor ? 'in' : ''}">${esc(c.visit)}</span>` : ''}<span class="price">${esc(en(c.price))}</span>${c.kid === 2 ? `<span class="tag kid">${esc(S.kid)}</span>` : ''}${c.sunset ? `<span class="tag sun">${sunTag(sunDay)}</span>` : ''}${closedHere ? '<span class="tag closed">closed on this day</span>' : ''}${!opts.day && closed.length ? `<span class="tag">closed: ${esc(closed.map(dayLabel).join(', '))}</span>` : ''}${st === 'skip' ? '<span class="tag">skipped</span>' : ''}</div>
      <p class="why">${esc(c.tip)}${sd && !w ? ` <span class="sugg" style="--c:var(--d${esc(sd)})">Suggested: <b>${esc(dayLabel(sd))} ${slotName(ss)}</b></span>` : ''}</p>
      ${isOpen ? `<div class="desc"><p>${esc(c.desc)}</p><p style="color:var(--muted)">${esc(c.times)}</p><div class="links"><button data-act="guide">Read the guide${G[id] ? ' (' + esc(G[id].lettura) + ')' : ''} →</button><a href="${photoUrl(c)}" target="_blank" rel="noopener">Photos ↗</a><a href="${wikiUrl(c)}" target="_blank" rel="noopener">Wikipedia ↗</a><a href="${gmPin(c)}" target="_blank" rel="noopener">Google Maps ↗</a>${opts.day ? `<button data-act="skip">${st === 'skip' ? 'Not skipped after all' : 'Skip this stop'}</button>` : ''}${canEdit() ? '<button data-act="edit">Edit ✎</button>' : ''}</div></div>` : ''}
      <button class="more" data-act="more">${isOpen ? 'Less ▴' : 'More ▾'}</button>
    </div>`;
  }
  function renderCat() {
    if (swipeOn) return renderSwipe();
    const near = nearOn && me, swLeft = swState === 'old' ? 0 : swNow().deck.length, dist = c => km(me, [c.lat, c.lon]);
    const items = CAT.filter(c => filter === 'all' || (filter === 'indoor' ? c.indoor : filter === 'top' ? c.stars === 5 : filter === 'free' ? c.free : filter === 'sunset' ? c.sunset : c.cat === filter)).slice().sort((a, b) => near ? dist(a) - dist(b) : b.stars - a.stars);
    return `<div class="filters">${Object.entries(FILTERS).map(([k, v]) => `<button class="chip" aria-pressed="${filter === k}" data-f="${esc(k)}">${esc(v)}</button>`).join('')}</div>
     <p class="linkrow"><button class="btn sm${near ? ' primary' : ''}" id="nearBtn" aria-pressed="${!!near}">${near ? 'Nearest to you first ✓' : 'Near me now'}</button>${swMe() && CAT.length ? `<button class="btn sm" id="swipeBtn"${swLeft ? ` aria-label="Swipe, ${swLeft} not answered yet"` : ''}>Swipe${swLeft ? ` <span class="tc-swipe-n">${swLeft}</span>` : ''}</button>` : ''}${canEdit() ? '<button class="btn sm" id="addPlace">+ Add a place</button><button class="btn sm" id="morePlaces">More places with AI</button>' : ''}</p>
     <div class="list">${items.map(c => card(c, near ? { dist: dist(c) } : {})).join('') || '<div class="empty">No places match this filter.</div>'}</div>`;
  }
  function renderDay(d) {
    const all = dayIds(d), maps = routeUrl(d), { legs, tot, back } = dayLegs(d), st0 = startStay(d), st1 = stayOf(d.stay);
    const tt = dayTimes(d), sun = sunOf(d), dn = all.filter(id => done[id] === 'done').length, books = dayBookings(d), timed = books.filter(b => TL.minutesOf(b.start) != null);
    let html = `<div class="daypick">${DAYS.map(x => `<button class="tab" data-pick="${esc(x.k)}" aria-selected="${x.k === d.k}" style="--c:var(--d${esc(x.k)})"><span class="dot"></span>${esc(x.label)}</button>`).join('')}</div>`;
    html += `<div class="dayhead"><p><b class="dtitle"><i class="gd-dot" style="background:var(--d${esc(d.k)})"></i>${esc(d.title || d.label)}</b>${d.title ? ` <span class="hint">${esc(d.label)}</span>` : ''}</p>${canTrip() ? '<button class="btn sm" id="dayEdit">Edit day ✎</button>' : ''}</div>`;
    if (d.date === TL.todayIso()) html += nowCard(d, tt);
    if (st1) html += `<p class="stayline">${st0 && st0.id !== st1.id ? 'Drive: ' + esc(st0.name) + ' → ' + esc(st1.name) : 'Stay: ' + esc(st1.name)}</p>`;
    if (d.note || d.rain) html += `<details class="dnote"><summary>Notes for the day${d.rain ? ' and rain plan' : ''}</summary>${d.note ? `<p>${esc(d.note)}</p>` : ''}${d.rain ? `<p><b>If it rains:</b> ${esc(d.rain)}</p>` : ''}</details>`;
    if (all.length || back > 0) html += `<div class="dmap"><div id="daymap" class="lmap day"></div></div><div class="dstats"><span><b>${fmtKm(tot)}</b> ${MOVE} in all · <b>${fmtMin(tot)}</b> ${ROAD ? 'driving' : esc(S.walkWith)}</span><span><b>${fmtH(hours(all))}</b> of visits</span>${dn ? `<span><b>${dn}</b> of ${all.length} done</span>` : ''}${sun ? `<span>☼ sunset <b>${esc(sun)}</b></span>` : ''}</div>
      <p class="linkrow"><a class="btn sm" href="${maps}" target="_blank" rel="noopener">Route in Google Maps ↗</a>${all.length > 2 && canEdit() ? '<button class="btn sm" id="dayOpt">Shortest order</button>' : ''}</p>`;
    dayIssues(d).forEach(w => { html += `<div class="warnbox">⚠ ${esc(w)}</div>`; });
    books.filter(b => TL.minutesOf(b.start) == null).forEach(b => { html += bookLine(b); });
    let li = 0, bi = 0;
    const due = m => { let h = ''; while (bi < timed.length && TL.minutesOf(timed[bi].start) <= m) h += bookLine(timed[bi++]); return h; };
    d.slots.forEach(s => {
      const ids = plan.days[d.k][s], h = hours(ids);
      html += `<div class="slot"><h2>${s === 'am' ? 'Morning' : 'Afternoon and evening'}</h2><span class="budget ${h > CAP[s] ? 'over' : ''}">${fmtH(h)} of ~${fmtH(CAP[s])}</span></div><div class="list" data-day="${esc(d.k)}" data-slot="${s}">`;
      ids.forEach(id => { const dkm = legs[li++], t = tt[id]; html += due(t.arrive) + `<div class="leg ${!ROAD && dkm > 2 ? 'far' : ''}">${li === 1 ? esc(st0 ? 'from ' + st0.name : S.fromBase) : ''} ${fmtKm(dkm)} · ${fmtMin(dkm)} ${MOVE}${!ROAD && dkm > 2 ? ' · ' + esc(S.longLeg) : ''}</div>` + card(BY[id], { day: d.k, slot: s, time: TL.hhmm(t.arrive) + '–' + TL.hhmm(t.leave) }); });
      if (!ids.length) html += `<div class="empty">Nothing yet.${canEdit() ? ' <button class="linkbtn" data-goto="cat">Choose from the Catalogue</button>' : ''}</div>`;
      html += `</div>`;
      if (s === 'am' && d.slots.length > 1 && S.nap) html += `<p class="nap">${esc(S.nap)}</p>`;
    });
    html += due(Infinity);
    const lastId = all[all.length - 1], endAt = lastId ? tt[lastId].leave + back * PACE.minPerKm : null;
    if (st1 && back > 0) html += `<div class="leg">to ${esc(st1.name)}: ${fmtKm(back)} · ${fmtMin(back)} ${MOVE}${endAt != null ? ' · there about ' + TL.hhmm(endAt) : ''}</div>`;
    else if (lastId) html += `<p class="hint endday">The last stop ends about ${TL.hhmm(tt[lastId].leave)}. Times assume a start at ${TL.hhmm(tt.start)}${d.slots.length > 1 ? ' and an hour for lunch' : ''}.</p>`;
    return html;
  }
  // ---------- guide ----------
  function gstop(id, n, col) {
    const c = BY[id], g = G[id], isOpen = gopen.has(id);
    const facts = [c.times, en(c.price), c.visit].filter(Boolean).map(esc).join(' · ') + (c.sunset ? ' · <span style="color:var(--warn)">' + sunTag(whereIs(id) && DAYS.find(x => x.k === whereIs(id).day)) + '</span>' : '') + (c.kid === 2 ? ` · <span style="color:var(--accent)">${esc(S.kid)}</span>` : '');
    let body = '';
    if (isOpen) {
      body = `<div class="gbody"><p class="facts">${facts}</p><p>${esc(c.desc)}</p>` + (g && Array.isArray(g.sezioni) ? g.sezioni.map(s => `<h4>${esc(s.t)}</h4>${(s.p || []).map(p => `<p>${gpar(p)}</p>`).join('')}`).join('') : `<p style="color:var(--muted)">No long read for this place yet.${canEdit() && !SH ? ' You can add one from Trip settings.' : ''}</p>`) +
        (Array.isArray(PH[id]) ? `<h4>Photo tips</h4>${PH[id].map(p => `<p>${esc(p)}</p>`).join('')}` : '') +
        `<div class="links"><a href="${gmDir(c)}" target="_blank" rel="noopener">${ROAD ? 'Driving' : 'Walking'} directions ↗</a><a href="${wikiUrl(c)}" target="_blank" rel="noopener">Wikipedia ↗</a><a href="${photoUrl(c)}" target="_blank" rel="noopener">Photos ↗</a></div></div>`;
    }
    const w = whereIs(id), sun = c.sunset && w && w.slot === 'pm';
    return `<article class="gstop ${sun ? 'sunset' : ''}" style="--c:${col}" data-id="${esc(id)}"><button class="acc" aria-expanded="${isOpen}"><span class="n ${n ? '' : 'alt'}">${n || '·'}</span><span><h3>${esc(c.name)} ${starsHtml(c.stars)}</h3><div class="m">${esc(c.area)} · ${fmtH(c.hours)}</div></span><span class="rd">${isOpen ? 'Close ▴' : (g ? 'Read · ' + esc(g.lettura) : 'Open ▾')}</span></button>${body}</article>`;
  }
  function renderGuide() {
    let html = `<p class="sub">One card for each stop, in the order of the plan. Tap a stop to open it.</p>`;
    DAYS.forEach(d => {
      const ids = dayIds(d); if (!ids.length) return;
      html += `<section class="gday" style="--c:var(--d${esc(d.k)})"><h2><small>${esc(d.label)}</small>${esc(d.title || '')}</h2><p><a class="btn sm" href="${routeUrl(d)}" target="_blank" rel="noopener">Day's route in Google Maps ↗</a></p></section>`;
      let n = 0; ids.forEach(id => { html += gstop(id, ++n, `var(--d${esc(d.k)})`); });
    });
    const rest = CAT.filter(c => !whereIs(c.id));
    if (rest.length) { html += `<section class="gday" style="--c:var(--line)"><h2><small>Not in the plan</small>In case you change your mind</h2></section>`; rest.sort((a, b) => b.stars - a.stars).forEach(c => { html += gstop(c.id, 0, 'var(--muted)'); }); }
    return html;
  }
  // ---------- maps (Leaflet + OpenStreetMap) ----------
  function renderMap() {
    const chips = [['all', 'All days']].concat(DAYS.map(d => [d.k, d.label])).map(([k, l]) => `<button class="chip" aria-pressed="${mapDay === k}" data-mapday="${esc(k)}">${esc(l)}</button>`).join('');
    return `<div class="filters">${chips}</div><div class="mapbox"><div id="ovmap" class="lmap"></div></div><p><button class="btn sm" id="locate">Where am I</button></p><p class="note">Tap a pin to see its name and add or move it. Numbers are the order within the day; small dots are places not in the plan; the star is where you stay.</p>`;
  }
  const pin = (label, color, cls) => window.L.divIcon({ className: '', html: `<span class="pin ${cls || ''}" style="background:${esc(color)}">${esc(label)}</span>`, iconSize: [26, 26], iconAnchor: [13, 13] });
  function baseMap(el, opts, homes) {
    const L = window.L, m = L.map(el, Object.assign({ zoomControl: true, attributionControl: true }, opts));
    m._tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, crossOrigin: true, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(m);
    (homes && homes.length ? homes : [[BASE, S.base]]).forEach(([at, label]) => L.marker(at, { icon: pin('★', '#101D30', 'home'), zIndexOffset: 500 }).addTo(m).bindTooltip(esc(label)));
    return m;
  }
  function mountMap() {
    const ov = $('ovmap'), dm = $('daymap'), el = ov || dm; if (!el) return;
    if (!window.L) { el.outerHTML = '<div class="empty">The map is not available without a connection.</div>'; return; }
    const L = window.L;
    try {
      if (dm) {
        const d = DAYS.find(x => x.k === curDay), ids = dayIds(d), pts = ids.map(id => [BY[id].lat, BY[id].lon]), pm = plan.days[d.k].pm || [];
        const a = dayStart(d), z = dayEnd(d), s0 = startStay(d), s1 = stayOf(d.stay), line = [a, ...pts].concat(z ? [z] : []);
        lmap = baseMap(dm, { scrollWheelZoom: false }, s1 ? [[a, s0.name]].concat(s0.id !== s1.id ? [[z, s1.name]] : []) : null);
        if (lmap._tiles) lmap._tiles.once('load', () => { if (!online()) return; const seen = ls.get('tripmaps:' + T.id) || {}; if (!seen[d.k]) { seen[d.k] = 1; ls.set('tripmaps:' + T.id, seen); } });
        L.polyline(line, { color: colOf(d.k), weight: 3, dashArray: '5 7', opacity: .9 }).addTo(lmap);
        ids.forEach((id, i) => { const c = BY[id]; L.marker([c.lat, c.lon], { icon: pin(i + 1, c.sunset && pm.includes(id) ? '#e0a233' : colOf(d.k), done[id] ? 'done' : '') }).addTo(lmap).bindTooltip(esc(c.name)); });
        lmap.fitBounds(L.latLngBounds(line).pad(0.18), { maxZoom: 16 });
      } else {
        const homes = (T.stays || []).map(s => [[s.lat, s.lon], s.name]);
        lmap = baseMap(ov, {}, homes);
        const planned = homes.map(h => h[0]);
        CAT.forEach(c => { const w = whereIs(c.id); if (w && (mapDay === 'all' || w.day === mapDay)) return; L.marker([c.lat, c.lon], { icon: pin('', '#fff', 'dim') }).addTo(lmap).on('click', () => pinPopup(c)); });
        DAYS.filter(d => mapDay === 'all' || d.k === mapDay).forEach(d => {
          const ids = dayIds(d), pts = ids.map(id => [BY[id].lat, BY[id].lon]);
          if (pts.length > 1) L.polyline(pts, { color: colOf(d.k), weight: 2.5, dashArray: '4 6', opacity: .85 }).addTo(lmap);
          ids.forEach((id, i) => { const c = BY[id]; planned.push([c.lat, c.lon]); L.marker([c.lat, c.lon], { icon: pin(i + 1, colOf(d.k)), zIndexOffset: 200 }).addTo(lmap).bindTooltip(esc(d.label + ' · ' + c.name)).on('click', () => pinPopup(c)); });
        });
        const near = CAT.filter(c => ROAD || km(BASE, [c.lat, c.lon]) < 8).map(c => [c.lat, c.lon]);
        lmap.fitBounds(L.latLngBounds([BASE, ...(planned.length ? planned : near)]).pad(0.12), { maxZoom: 16 });
        lmap.on('locationfound', e => { L.circleMarker(e.latlng, { radius: 8, color: '#fff', weight: 2, fillColor: '#1f6fb5', fillOpacity: 1 }).addTo(lmap).bindTooltip('You are here'); });
        lmap.on('locationerror', () => toast('Your position is not available'));
      }
    } catch (e) { el.outerHTML = '<div class="empty">The map did not load.</div>'; lmap = null; }
  }
  function pinPopup(c) {
    const w = whereIs(c.id), box = document.createElement('div'); box.className = 'pop';
    box.innerHTML = `<b>${esc(c.name)}</b><br><span>${w ? esc(dayLabel(w.day)) + ' ' + slotName(w.slot) : 'not in the plan'}</span><p>${esc(c.tip)}</p>`;
    if (canEdit()) { const b = document.createElement('button'); b.className = 'btn sm primary'; b.textContent = w ? 'Move' : '+ Add'; b.onclick = () => openSheet(c.id); box.appendChild(b); }
    window.L.popup({ offset: [0, -8] }).setLatLng([c.lat, c.lon]).setContent(box).openOn(lmap);
  }
  // ---------- bookings ----------
  const BT = { volo: 'Flight', treno: 'Train', bus: 'Bus', alloggio: 'Stay', auto: 'Car', ristorante: 'Restaurant', biglietto: 'Ticket', altro: 'Other' };   // the keys are what saved bookings hold: they stay
  function renderBook() {
    if (!canPriv()) return `<div class="info"><h3>Private section</h3><p>${ACC.role !== 'owner' ? 'The bookings of this trip are not shared with you.' : 'Bookings, travel times and where you stay are visible only to you and to the people you share them with.'}</p>${ACC.role !== 'owner' || uid ? '' : sb ? '<p><button class="btn primary" id="lockLogin">Sign in</button></p>' : ''}</div>`;
    const edit = canBook();
    const B = (Array.isArray(priv.bookings) ? priv.bookings : []).slice().sort((a, b) => ((a.date || '9999') + (a.start || '')).localeCompare((b.date || '9999') + (b.start || '')));
    let html = `<p class="sub">Flights, trains, where you stay and anything with a time or a code. Visible only to the people on this trip.</p>${edit ? '<p><button class="btn primary" id="addBook">+ Add booking</button></p>' : ''}`, last = null;
    if (!B.length) html += '<div class="empty">No bookings yet.</div>';
    html += '<div class="trip">';
    B.forEach(b => {
      if (b.date !== last) { last = b.date; html += `<h3 class="bdate">${esc(longDate(b.date))}</h3>`; }
      html += `<div class="tleg" style="--c:var(--accent)"><div class="tt">${esc(b.start || '')}<span>${esc(b.end || '')}</span></div><div><h3>${esc(bookName(b))}</h3>${b.from || b.to ? `<p>${esc(b.from || '')}${b.to ? ' → ' + esc(b.to) : ''}</p>` : ''}${b.ref ? `<p>Code <span class="ref">${esc(b.ref)}</span></p>` : ''}${b.notes ? `<p class="m">${esc(b.notes)}</p>` : ''}${bookShortcuts(b)}${edit ? `<p><button class="linkbtn" data-book="${esc(b.id)}">Edit ✎</button></p>` : ''}</div></div>`;
    });
    html += '</div>' + emergencyHtml();
    if (priv.notes || edit) html += `<div class="info"><h3>Notes</h3>${priv.notes ? mdBlock(priv.notes) : '<p style="color:var(--muted)">Free notes: transfers, door codes, things to remember.</p>'}${edit ? '<p><button class="btn sm" id="editNotes">Edit notes</button></p>' : ''}</div>`;
    return html;
  }
  function bookForm(b) {
    const v = b || { id: 'b' + Date.now().toString(36), type: 'volo', date: DAYS[0] && DAYS[0].date || '' }, f = (k) => esc(v[k] || '');
    let files = Array.isArray(v.files) ? v.files.slice() : [];
    const fileList = () => files.length ? files.map(x => `<p class="frow2">${esc(x.name)} <button class="linkbtn" type="button" data-fopen="${esc(x.path)}">Open</button> <button class="linkbtn" type="button" data-frm="${esc(x.path)}">Remove</button></p>`).join('') : '<p class="hint">Nothing attached.</p>';
    const store = () => { const cur = (priv.bookings || []).find(x => x.id === v.id); if (cur) { cur.files = files.slice(); save('priv'); } };
    modal(`<h3>${b ? 'Edit booking' : 'New booking'}</h3>
      <div class="two"><label class="fld">Type<select id="bType">${Object.entries(BT).map(([k, l]) => `<option value="${k}" ${v.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label><label class="fld">Date<input type="date" id="bDate" value="${f('date')}"></label></div>
      <label class="fld">Title<input id="bTitle" maxlength="80" value="${f('title')}" placeholder="Airline and number, name of the hotel…"></label>
      <div class="two"><label class="fld">Start time<input type="time" id="bStart" value="${f('start')}"></label><label class="fld">End time<input type="time" id="bEnd" value="${f('end')}"></label></div>
      <label class="fld">From / address<input id="bFrom" maxlength="120" value="${f('from')}"></label>
      <label class="fld">To<input id="bTo" maxlength="120" value="${f('to')}"></label>
      <div class="two"><label class="fld">Booking code<input id="bRef" maxlength="40" value="${f('ref')}" autocapitalize="characters"></label><label class="fld">Phone<input id="bPhone" type="tel" maxlength="30" value="${f('phone')}"></label></div>
      <label class="fld">Link (check-in page, e-ticket, menu)<input id="bUrl" type="url" maxlength="300" value="${f('url')}" placeholder="https://"></label>
      <label class="fld">Notes<textarea class="ta" id="bNotes" rows="3" maxlength="800">${f('notes')}</textarea></label>
      <div class="fld">Tickets and documents${b ? `<div id="bFiles">${fileList()}</div><input type="file" id="bFile" accept="application/pdf,image/*" hidden><button class="btn sm" type="button" id="bAttach">Attach a PDF or a picture</button><p class="hint">Up to 8 MB each. Kept privately in your account and, once opened, on this device for use offline. People you share the trip with can open them only if you include the bookings.</p>` : '<p class="hint">Save the booking first, then open it again to attach its tickets.</p>'}</div>
      <p class="err" id="bErr" role="alert"></p>
      <div class="row">${b ? '<button class="btn" type="button" id="bDel">Delete</button>' : ''}<button class="btn" type="button" id="bX">Cancel</button><button class="btn primary" type="button" id="bOk">Save</button></div>`, () => {
      const bindFiles = () => {
        $('bFiles').querySelectorAll('[data-fopen]').forEach(x => x.onclick = () => openFile(x.dataset.fopen));
        $('bFiles').querySelectorAll('[data-frm]').forEach(x => x.onclick = async () => { if (!confirm('Remove this file from the booking?')) return; const gone = files.filter(y => y.path === x.dataset.frm); files = files.filter(y => y.path !== x.dataset.frm); await dropFiles(gone); store(); if ($('bFiles')) { $('bFiles').innerHTML = fileList(); bindFiles(); } });
      };
      if (b) {
        bindFiles(); $('bAttach').onclick = () => $('bFile').click();
        $('bFile').onchange = async ev => { const file = ev.target.files[0]; ev.target.value = ''; if (!file) return; $('bAttach').disabled = true; const box = { id: v.id, files }; const ok = await attach(box, file); if ($('bAttach')) $('bAttach').disabled = false; if (!ok) return; files = box.files; store(); toast('Attached'); if ($('bFiles')) { $('bFiles').innerHTML = fileList(); bindFiles(); } };
      }
      $('bX').onclick = closeModal;
      $('bOk').onclick = () => {
        const url = $('bUrl').value.trim();
        if (url && !httpUrl(url)) { $('bErr').textContent = 'The link must start with https://'; return; }
        const n = { id: v.id, type: $('bType').value, date: $('bDate').value, title: $('bTitle').value.trim(), start: $('bStart').value, end: $('bEnd').value, from: $('bFrom').value.trim(), to: $('bTo').value.trim(), ref: $('bRef').value.trim(), phone: $('bPhone').value.trim(), url, notes: $('bNotes').value.trim() };
        if (files.length) n.files = files;
        const list = Array.isArray(priv.bookings) ? priv.bookings.filter(x => x.id !== v.id) : []; list.push(n); priv.bookings = list; closeModal(); save('priv', 'Booking saved');
      };
      if (b) $('bDel').onclick = async () => { if (!confirm('Delete this booking' + (files.length ? ' and its ' + files.length + (files.length === 1 ? ' file' : ' files') : '') + '?')) return; await dropFiles(files); priv.bookings = priv.bookings.filter(x => x.id !== v.id); closeModal(); save('priv', 'Deleted'); };
    });
  }
  function notesForm() {
    modal(`<h3>Notes</h3><p class="hint">A line starting with "- " becomes a bullet; **text** becomes bold.</p><textarea class="ta" id="nText" rows="12" maxlength="6000">${esc(priv.notes || '')}</textarea><div class="row"><button class="btn" type="button" id="nX">Cancel</button><button class="btn primary" type="button" id="nOk">Save</button></div>`, () => {
      $('nX').onclick = closeModal; $('nOk').onclick = () => { priv.notes = $('nText').value; closeModal(); save('priv', 'Notes saved'); };
    });
  }
  // ---------- app-created trips: places, long reads ----------
  function placeForm(c) {
    const v = c || { lat: BASE[0], lon: BASE[1], hours: 1, stars: 3, kid: 1, cat: Object.keys(T.categories)[0] || 'other' }, f = k => esc(v[k] == null ? '' : v[k]);
    let pm = null;
    const wd0 = (v.closedWd || []).length ? v.closedWd : [...new Set((v.closed || []).map(k => { const d = DAYS.find(x => x.k === k); return d && d.date ? isoWd(pDate(d.date)) : 0; }).filter(Boolean))];
    modal(`<h3>${c ? 'Edit place' : 'New place'}</h3>
      <label class="fld">Name<input id="pName" maxlength="80" value="${f('name')}"></label>
      <div class="two"><label class="fld">Neighbourhood<input id="pArea" maxlength="40" value="${f('area')}"></label><label class="fld">Category<select id="pCat">${Object.entries(T.categories).map(([k, l]) => `<option value="${esc(k)}" ${v.cat === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label></div>
      <div class="two"><label class="fld">Length (hours)<input id="pHours" type="number" step="0.25" min="0.25" max="12" value="${f('hours')}"></label><label class="fld">Stars (1–5)<input id="pStars" type="number" min="1" max="5" value="${f('stars')}"></label></div>
      <label class="fld">Tip<input id="pTip" maxlength="200" value="${f('tip')}"></label>
      <label class="fld">Description<textarea class="ta" id="pDesc" rows="3" maxlength="600">${f('desc')}</textarea></label>
      <div class="two"><label class="fld">Opening hours<input id="pTimes" maxlength="160" value="${f('times')}"></label><label class="fld">Price<input id="pPrice" maxlength="80" value="${f('price')}"></label></div>
      <label class="chk"><input type="checkbox" id="pIndoor" ${v.indoor ? 'checked' : ''}> Indoors</label>
      <label class="chk"><input type="checkbox" id="pSunset" ${v.sunset ? 'checked' : ''}> Good at sunset</label>
      <div class="two"><label class="fld">With small children<select id="pKid">${[[0, 'Not suitable'], [1, 'Fine'], [2, 'Great']].map(([k, l]) => `<option value="${k}" ${+v.kid === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label><label class="fld">Wikipedia page (its title)<input id="pWiki" maxlength="120" value="${esc(String(v.wiki || '').replace(/_/g, ' '))}"></label></div>
      <div class="fld">Closed every<div class="wdays">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((n, i) => `<label><input type="checkbox" data-wd="${i + 1}" ${wd0.includes(i + 1) ? 'checked' : ''}> ${n}</label>`).join('')}</div></div>
      ${c && canTrip() ? `<label class="fld">Long read for the Guide (a line starting with ## is a section title; each other line is a paragraph)<textarea class="ta" id="pRead" rows="6" maxlength="6000">${esc(readToText(G[c.id]))}</textarea></label>` : ''}
      <p class="hint">Position: tap the map to move the pin.</p><div id="pMap" class="lmap pick"></div>
      <div class="two"><label class="fld">Latitude<input id="pLat" inputmode="decimal" value="${f('lat')}"></label><label class="fld">Longitude<input id="pLon" inputmode="decimal" value="${f('lon')}"></label></div>
      <p class="err" id="pErr" role="alert"></p>
      <div class="row">${c ? '<button class="btn" type="button" id="pDel">Delete</button>' : ''}<button class="btn" type="button" id="pX">Cancel</button><button class="btn primary" type="button" id="pOk">Save</button></div>`, () => {
      if (window.L) {
        try {
          const L = window.L; pm = L.map($('pMap')).setView([v.lat, v.lon], 15);
          L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, crossOrigin: true, attribution: '&copy; OpenStreetMap' }).addTo(pm);
          const mk = L.marker([v.lat, v.lon], { icon: pin('', '#b33a2a') }).addTo(pm);
          pm.on('click', e => { mk.setLatLng(e.latlng); $('pLat').value = e.latlng.lat.toFixed(5); $('pLon').value = e.latlng.lng.toFixed(5); });
          modalCleanup = () => { try { pm.remove(); } catch (e) { } };
          setTimeout(() => { try { pm.invalidateSize(); } catch (e) { } }, 60);
        } catch (e) { }
      } else $('pMap').outerHTML = '<p class="hint">Map not available: type the coordinates.</p>';
      $('pX').onclick = closeModal;
      $('pOk').onclick = () => {
        const name = $('pName').value.trim(), lat = num($('pLat').value, NaN), lon = num($('pLon').value, NaN);
        if (!name) { $('pErr').textContent = 'A name is needed.'; return; }
        if (!(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) { $('pErr').textContent = 'The coordinates are not valid.'; return; }
        const price = $('pPrice').value.trim(), indoor = $('pIndoor').checked, closedWd = [...$('modalBody').querySelectorAll('[data-wd]')].filter(x => x.checked).map(x => +x.dataset.wd);
        const n = Object.assign({ closed: [], suggest: '', wiki: '', kid: 1, visit: indoor ? 'Inside' : 'Outside' }, c || {}, {
          name, area: $('pArea').value.trim(), cat: $('pCat').value, hours: Math.min(12, Math.max(0.25, num($('pHours').value, 1))), stars: Math.min(5, Math.max(1, Math.round(num($('pStars').value, 3)))),
          tip: $('pTip').value.trim(), desc: $('pDesc').value.trim(), times: $('pTimes').value.trim(), price, free: isFree(price), indoor, sunset: $('pSunset').checked, lat: +lat.toFixed(5), lon: +lon.toFixed(5),
          kid: Math.min(2, Math.max(0, Math.round(num($('pKid').value, 1)))), wiki: $('pWiki').value.trim().replace(/ /g, '_'), closedWd, closed: DAYS.filter(d => d.date && closedWd.includes(isoWd(pDate(d.date)))).map(d => d.k)
        });
        if ($('pRead')) { const g = textToRead($('pRead').value); T.guide = T.guide && typeof T.guide === 'object' ? T.guide : {}; if (g) T.guide[c.id] = g; else delete T.guide[c.id]; }
        if (!c) { let id = slug(name).slice(0, 30) || 'place', i = 2; const b0 = id; while (BY[id]) id = b0 + '-' + i++; n.id = id; T.catalog.push(n); }
        else T.catalog[T.catalog.findIndex(x => x.id === c.id)] = n;
        closeModal(); derive(); save('trip', 'Place saved');
      };
      if (c) $('pDel').onclick = () => {
        if (!confirm('Delete "' + c.name + '" from the catalogue?')) return;
        const w = whereIs(c.id); if (w) plan.days[w.day][w.slot].splice(w.i, 1);
        T.catalog = T.catalog.filter(x => x.id !== c.id); if (T.guide) delete T.guide[c.id];
        closeModal(); derive(); plan = normalize(plan); if (w) save('plan'); save('trip', 'Place deleted');
      };
    });
  }
  function stayForm(s) {
    const v = s || { name: '', lat: BASE[0], lon: BASE[1] }; let pm = null;
    modal(`<h3>${s ? 'Edit place to stay' : 'New place to stay'}</h3>
      <label class="fld">Name (hotel, town or area)<input id="yName" maxlength="60" value="${esc(v.name)}"></label>
      <p class="hint">Position: tap the map to move the pin.</p><div id="yMap" class="lmap pick"></div>
      <div class="two"><label class="fld">Latitude<input id="yLat" inputmode="decimal" value="${esc(v.lat)}"></label><label class="fld">Longitude<input id="yLon" inputmode="decimal" value="${esc(v.lon)}"></label></div>
      <p class="err" id="yErr" role="alert"></p>
      <div class="row">${s ? '<button class="btn" type="button" id="yDel">Delete</button>' : ''}<button class="btn" type="button" id="yX">Cancel</button><button class="btn primary" type="button" id="yOk">Save</button></div>`, () => {
      if (window.L) {
        try {
          const L = window.L; pm = L.map($('yMap')).setView([v.lat, v.lon], ROAD ? 9 : 14);
          L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, crossOrigin: true, attribution: '&copy; OpenStreetMap' }).addTo(pm);
          const mk = L.marker([v.lat, v.lon], { icon: pin('★', '#101D30', 'home') }).addTo(pm);
          pm.on('click', ev => { mk.setLatLng(ev.latlng); $('yLat').value = ev.latlng.lat.toFixed(5); $('yLon').value = ev.latlng.lng.toFixed(5); });
          modalCleanup = () => { try { pm.remove(); } catch (x) { } };
          setTimeout(() => { try { pm.invalidateSize(); } catch (x) { } }, 60);
        } catch (x) { }
      } else $('yMap').outerHTML = '<p class="hint">Map not available: type the coordinates.</p>';
      $('yX').onclick = closeModal;
      $('yOk').onclick = () => {
        const name = $('yName').value.trim(), lat = num($('yLat').value, NaN), lon = num($('yLon').value, NaN);
        if (!name) { $('yErr').textContent = 'A name is needed.'; return; }
        if (!(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) { $('yErr').textContent = 'The coordinates are not valid.'; return; }
        T.stays = T.stays || [];
        if (s) Object.assign(s, { name, lat: +lat.toFixed(5), lon: +lon.toFixed(5) });
        else { let n = T.stays.length + 1; while (stayOf('s' + n)) n++; T.stays.push({ id: 's' + n, name, lat: +lat.toFixed(5), lon: +lon.toFixed(5) }); if (T.stays.length === 1) DAYS.forEach(d => { d.stay = 's' + n; }); }
        closeModal(); derive(); save('trip', 'Place to stay saved');
      };
      if (s) $('yDel').onclick = () => {
        if (!confirm('Delete "' + s.name + '" from the places to stay?')) return;
        T.stays = T.stays.filter(x => x.id !== s.id); const f = T.stays[0];
        DAYS.forEach(d => { if (d.stay === s.id) { if (f) d.stay = f.id; else delete d.stay; } });
        closeModal(); derive(); save('trip', 'Place to stay deleted');
      };
    });
  }
  function morePlaces() {
    modal(`<h3>More places with AI</h3>${aiBox('m', promptMore(T), 'Add to the catalogue')}`, () => {
      $('mC').onclick = () => copyText($('mP').value, $('mP')); $('mX').onclick = closeModal;
      $('mG').onclick = () => {
        try {
          const o = parseAi($('mJ').value), have = new Set(CAT.map(c => c.name.toLowerCase()));
          const { out } = cleanPlaces((o.places || []).filter(p => p && !have.has(String(p.name || '').toLowerCase())), DAYS, T.categories, new Set(CAT.map(c => c.id)));
          if (!out.length) throw new Error('I found no new places in the answer.');
          T.catalog = T.catalog.concat(out).slice(0, 120); closeModal(); derive(); save('trip', out.length + ' places added');
        } catch (e) { $('mE').textContent = e.message; }
      };
    });
  }
  function readsForm() {
    const missing = CAT.filter(c => !G[c.id]).sort((a, b) => (whereIs(b.id) ? 1 : 0) - (whereIs(a.id) ? 1 : 0) || b.stars - a.stars).slice(0, 4);
    if (!missing.length) { toast('Every place already has a long read'); return; }
    modal(`<h3>Long reads with AI</h3><p class="hint">Four places at a time, starting with those in your plan: ${esc(missing.map(c => c.name).join(', '))}.</p>${aiBox('r', promptReads(T, missing), 'Add the reads')}`, () => {
      $('rC').onclick = () => copyText($('rP').value, $('rP')); $('rX').onclick = closeModal;
      $('rG').onclick = () => {
        try {
          const o = parseAi($('rJ').value), byName = Object.fromEntries(CAT.map(c => [c.name.toLowerCase().trim(), c.id])); let n = 0;
          T.guide = T.guide || {};
          (Array.isArray(o.reads) ? o.reads : []).slice(0, 12).forEach(r => {
            const id = byName[String(r && r.name || '').toLowerCase().trim()]; if (!id || !Array.isArray(r.sections)) return;
            const sezioni = r.sections.slice(0, 4).map(s => ({ t: str(s && s.title, 60), p: (Array.isArray(s && s.paragraphs) ? s.paragraphs : []).slice(0, 4).map(p => str(p, 1200)) })).filter(s => s.p.length);
            if (sezioni.length) { T.guide[id] = { lettura: Math.min(15, Math.max(1, Math.round(num(r.minutes, 3)))) + ' min', sezioni }; n++; }
          });
          if (!n) throw new Error('I did not recognise any of the places: the names must be identical.');
          closeModal(); derive(); save('trip', n + ' reads added');
        } catch (e) { $('rE').textContent = e.message; }
      };
    });
  }
  // ---------- checklist ----------
  function renderCheck() {
    const list = saneChecklist(T.checklist), own = canTrip(), doneN = list.filter(x => x.done).length, start = DAYS[0] && DAYS[0].date;
    return `<h1 class="pagetitle">Checklist</h1><p class="hint" id="ckCount">${doneN} of ${list.length} done${own && list.length > 1 ? ' · drag ⋮⋮ to change the order' : ''}</p>
      <ol class="cklist" id="ckList">${list.map(x => { const du = x.due == null || x.done ? '' : TL.dueDate(start, x.due), late = du && TL.diffDays(TL.todayIso(), du) < 0;
        return `<li class="${x.done ? 'done' : ''}" data-id="${esc(x.id)}">${own ? '<span class="grip" aria-hidden="true">⋮⋮</span>' : ''}<label><input type="checkbox" data-ck="${esc(x.id)}" ${x.done ? 'checked' : ''} ${own ? '' : 'disabled'}><span>${esc(x.text)}</span></label>${du ? `<small class="due${late ? ' late' : ''}">by ${esc(shortDate(du))} · ${esc(TL.dueLabel(du))}</small>` : ''}${own ? `<span class="ckacts"><button class="linkbtn" data-ckedit="${esc(x.id)}" aria-label="Edit ${esc(x.text)}">Edit</button><button class="linkbtn" data-ckdel="${esc(x.id)}" aria-label="Remove ${esc(x.text)}">Remove</button></span>` : ''}</li>`; }).join('')}</ol>`
      + (own ? `<p class="linkrow"><button class="btn sm primary" id="ckAdd">+ Add a step</button><button class="btn sm" id="ckReset">Back to the standard list</button></p><p class="hint">A step can have a date: so many days before the first day of the trip. Late steps turn red here and are counted on the tab.</p>` : '');
  }
  function setChecklist(list, msg) { T.checklist = saneChecklist(list); save('trip', msg); }
  // ---------- export ----------
  function exportBlocks(withPriv) {
    const B = [], add = (s, t, pb) => { if (t != null && String(t).trim()) B.push({ s, t: String(t).trim(), pb: !!pb }); };
    const text = t => String(t || '').split('\n').forEach(l => { const x = l.trim(); if (/^[-•] /.test(x)) add('li', x.slice(2)); else add('p', x); });
    const plain = t => String(t == null ? '' : t).replace(/\*\*/g, '');
    add('title', plain(T.title || 'Trip')); add('small', plain([T.city, T.dates].filter(Boolean).join(' · ')));
    add('small', 'Exported from Travel Companion on ' + new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) + (withPriv ? '. Contains bookings: keep it private.' : '.'));
    add('h1', 'Itinerary');
    DAYS.forEach(d => {
      add('h2', plain(d.label + (d.title ? ' · ' + d.title : '')));
      const st = ROAD ? stayOf(d.stay) : null; if (st) add('p', '**Sleeping in:** ' + plain(st.name));
      text(d.note); if (d.rain) add('p', '**If it rains:** ' + plain(d.rain));
      d.slots.forEach(sl => {
        const ids = plan.days[d.k][sl]; add('h3', sl === 'am' ? 'Morning' : 'Afternoon');
        if (!ids.length) add('p', 'Nothing planned.');
        ids.forEach(id => { const c = BY[id]; add('li', '**' + plain(c.name) + '**' + [c.area, c.times, c.hours ? fmtH(c.hours) : '', en(c.price)].filter(Boolean).map(x => ' · ' + plain(x)).join('')); });
      });
    });
    if (withPriv && canPriv()) {
      const bk = (Array.isArray(priv.bookings) ? priv.bookings : []).slice().sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.start || '').localeCompare(String(b.start || '')));
      if (bk.length || priv.notes) add('h1', 'Bookings', true);
      bk.forEach(b => {
        add('h3', plain(bookName(b)));
        add('li', plain([b.date, [b.start, b.end].filter(Boolean).join('–')].filter(Boolean).join(', ')));
        if (b.from) add('li', '**From:** ' + plain(b.from)); if (b.to) add('li', '**To:** ' + plain(b.to));
        if (b.ref) add('li', '**Booking code:** ' + plain(b.ref)); if (b.notes) add('li', plain(b.notes));
      });
      if (priv.notes) { add('h2', 'Notes'); text(priv.notes); }
    }
    const ck = saneChecklist(T.checklist); add('h1', 'Checklist', true); ck.forEach((x, i) => add('p', (x.done ? '[x] ' : '[  ] ') + (i + 1) + '. ' + plain(x.text) + (x.due != null && !x.done && DAYS[0] && DAYS[0].date ? ' (by ' + shortDate(TL.dueDate(DAYS[0].date, x.due)) + ')' : '')));
    const P = sanePractical(T.practical);
    add('h1', 'Good to know', true); add('p', 'Official source for Italian travellers: Viaggiare Sicuri, ' + vsLink(T.practicalCountry));
    PRACT.forEach(([k, l]) => { if (P[k]) { add('h3', l); text(P[k]); } });
    if (T.transport) { add('h1', plain(en(T.transportLabel || 'Getting around')), true); text(T.transport); }
    const order = DAYS.flatMap(d => dayIds(d)), rest = CAT.filter(c => !order.includes(c.id)).sort((a, b) => b.stars - a.stars).map(c => c.id);
    add('h1', 'Places', true); add('small', 'First the places in the plan, in order; then the rest of the catalogue.');
    order.concat(rest).forEach(id => {
      const c = BY[id], g = G[id], w = whereIs(id);
      add('h2', plain(c.name));
      add('small', plain([w ? dayLabel(w.day) + ' ' + slotName(w.slot) : 'Not in the plan', c.area, FILTERS[c.cat], c.stars + ' out of 5', c.hours ? fmtH(c.hours) : '', en(c.price), c.times].filter(Boolean).join(' · ')));
      add('p', plain(c.desc)); if (c.tip) add('p', '**Tip:** ' + plain(c.tip));
      if (g && Array.isArray(g.sezioni)) g.sezioni.forEach(sz => { add('h3', plain(sz.t)); (sz.p || []).forEach(x => add('p', x)); });
      if (Array.isArray(PH[id]) && PH[id].length) { add('h3', 'Photo tips'); PH[id].forEach(x => add('li', plain(x))); }
    });
    return B;
  }
  const exportName = () => (String(T.title || 'trip').replace(/[^\wÀ-ɏ -]+/g, '').trim().slice(0, 40) || 'trip');
  function exportWord(withPriv) {
    const bytes = docxBytes(exportBlocks(withPriv)), a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
    a.download = exportName() + '.docx'; document.body.appendChild(a); a.click(); a.remove(); toast('Word document downloaded');
  }
  function exportPdf(withPriv) {
    let box = $('printDoc'); if (!box) { box = document.createElement('div'); box.id = 'printDoc'; document.body.appendChild(box); }
    box.innerHTML = blocksHtml(exportBlocks(withPriv)); document.body.classList.add('printing');
    const done = () => { document.body.classList.remove('printing'); box.innerHTML = ''; window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(() => { try { window.print(); } catch (e) { toast('Printing is not available in this browser'); done(); } }, 50);
  }
  // ---------- good to know: currency, plugs, entry rules and other practical facts ----------
  function renderInfo() {
    const P = sanePractical(T.practical), own = canTrip(), has = Object.keys(P).length > 0, code = vsCode(T.practicalCountry);
    return `<h1 class="pagetitle">Good to know</h1>
      <div class="info" id="vsBox"><h3>Viaggiare Sicuri</h3><p>The official page of the Italian Foreign Ministry for each country: entry documents and visas, safety, health, currency, driving and useful numbers. It is the source to trust; the notes below are a summary.</p>
      <p class="linkrow"><a class="btn sm primary" id="vsLink" href="${vsLink(code)}" target="_blank" rel="noopener">${code ? 'Open the country page on Viaggiare Sicuri ↗' : 'Open Viaggiare Sicuri and choose the country ↗'}</a></p></div>`
      + (has ? PRACT.filter(([k]) => P[k]).map(([k, l]) => `<div class="info" data-pk="${k}"><h3>${l}</h3>${mdBlock(P[k])}</div>`).join('')
             : `<div class="empty">${own ? 'No notes yet. Add the currency, plugs, entry rules and other practical facts for this trip.' : 'No notes yet.'}</div>`)
      + (has ? `<p class="asof">${T.practicalFor ? 'Entry rules written for: ' + esc(T.practicalFor) + '. ' : ''}These notes were written with an AI assistant or by hand, and rules change: before you travel, check the country page on <a href="${vsLink(code)}" target="_blank" rel="noopener">Viaggiare Sicuri</a>.</p>` : '')
      + (own ? `<p class="linkrow"><button class="btn primary" id="gkAi">${has ? 'Redo with ChatGPT or Claude' : 'Fill in with ChatGPT or Claude'}</button><button class="btn" id="gkEdit">${has ? 'Edit by hand' : 'Write by hand'}</button></p>` : '')
      + fxHtml();
  }
  function practicalAi() {
    modal(`<h3>Good to know</h3><label class="fld">Passport(s) you travel with (used for the entry rules)<input id="gkWho" maxlength="80" placeholder="Italian" value="${esc(T.practicalFor || 'Italian')}"></label>${aiBox('k', promptPractical(T, T.practicalFor || 'Italian'), 'Save')}`, () => {
      $('gkWho').oninput = () => { $('kP').value = promptPractical(T, $('gkWho').value.trim()); };
      $('kC').onclick = () => copyText($('kP').value, $('kP')); $('kX').onclick = closeModal;
      $('kG').onclick = () => {
        try {
          const o = parseAi($('kJ').value), P = sanePractical(o.practical && typeof o.practical === 'object' ? o.practical : o);
          if (Object.keys(P).length < 3) throw new Error('I could not find the practical facts in the answer. Ask for the complete JSON again.');
          T.practical = P; T.practicalFor = str($('gkWho').value.trim(), 80) || 'Italian'; if (vsCode(o.country_code)) T.practicalCountry = vsCode(o.country_code); closeModal(); save('trip', 'Saved');
        } catch (e) { $('kE').textContent = /practical facts/.test(e.message) ? e.message : 'I could not read the answer. Ask for the complete JSON again, then paste all of it.'; }
      };
    });
  }
  function practicalEdit() {
    const P = sanePractical(T.practical);
    modal(`<h3>Good to know</h3><p class="hint">Leave a box empty to hide that heading. **text** becomes bold; a line starting with "- " becomes a bullet.</p>
      <label class="fld">Passport(s) the entry rules are written for<input id="gkWho2" maxlength="80" value="${esc(T.practicalFor || '')}"></label>
      <label class="fld">Country code for the Viaggiare Sicuri link (three letters, for example JPN; leave empty to link to its home page)<input id="gkCc" maxlength="3" autocapitalize="characters" value="${esc(vsCode(T.practicalCountry))}"></label>
      ${PRACT.map(([k, l]) => `<label class="fld">${l}<textarea class="ta" id="gk_${k}" rows="2" maxlength="700">${esc(P[k] || '')}</textarea></label>`).join('')}
      <div class="row"><button class="btn" type="button" id="gkX">Cancel</button><button class="btn primary" type="button" id="gkOk">Save</button></div>`, () => {
      $('gkX').onclick = closeModal;
      $('gkOk').onclick = () => { const o = {}; PRACT.forEach(([k]) => { o[k] = $('gk_' + k).value; }); T.practical = sanePractical(o); T.practicalFor = str($('gkWho2').value.trim(), 80); T.practicalCountry = vsCode($('gkCc').value); closeModal(); save('trip', 'Saved'); };
    });
  }
  // ---------- trip tab: sharing, name, long reads, delete ----------
  const rootUrl = () => new URL(HOME || './', location.href).href;
  async function loadPeople() { if (!synced) return; try { const { data, error } = await sb.rpc('srp_admin_list', { p_pass: '' }); people = error || !Array.isArray(data) ? [] : data; if (view === 'set' && $('modal').hidden) render(); } catch (x) { } }
  function backupTrip() {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ format: 'trip-v1', trip: T, days: plan.days, private: priv }, null, 1)], { type: 'application/json' }));
    a.download = 'trip-' + T.id + '.json'; document.body.appendChild(a); a.click(); a.remove(); toast('Backup downloaded');
  }
  function renderSettings() {
    if (!(uid || assumed)) return '<div class="info"><p>Sign in to manage the trip.</p></div>';
    const noRead = CAT.filter(c => !G[c.id]).length, own = canEdit(); let h = (canTrip() ? settingsExtra() : '') + offlineHtml();
    h += shareHtml() + `
      <div class="info"><h3>Export the guide</h3><p>One document with the itinerary, the checklist, Good to know, getting around and every place with its long read.</p>
      <label class="chk"><input type="checkbox" id="exPriv" checked> Include bookings and notes (keep the document private)</label>
      <p class="linkrow"><button class="btn sm primary" id="exWord">Word document</button><button class="btn sm" id="exPdf">PDF</button></p>
      <p class="hint">PDF opens your browser's print window: choose "Save as PDF" as the printer.</p></div>
      <div class="info"><h3>Backup</h3><p>Saves this trip with its plan and bookings as one file. The same file can be imported again from the Travel guides page.</p><button class="btn sm" id="sBackup">Download a backup of this trip</button></div>`;
    if (own) h += `<div class="info"><h3>Places to stay</h3><p>For a road trip, add each place where you sleep and choose it night by night. A day starts where you slept the night before.</p>
      ${(T.stays || []).map(s => `<p><b>${esc(s.name)}</b> <button class="linkbtn" data-stay="${esc(s.id)}">Edit ✎</button></p>`).join('') || '<p class="hint">One base for the whole trip.</p>'}
      <p><button class="btn sm" id="addStay">+ Add a place to stay</button></p>
      ${(T.stays || []).length ? DAYS.map(d => `<label class="fld">Night of ${esc(d.label)}<select data-night="${esc(d.k)}">${T.stays.map(s => `<option value="${esc(s.id)}" ${d.stay === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>`).join('') : ''}
      <label class="chk"><input type="checkbox" id="roadMode" ${ROAD ? 'checked' : ''}> We move by car between stops</label></div>
      <div class="info"><h3>Archive</h3><p>${T.archived ? 'This trip is archived.' : 'Moves the trip to the Archived list on the Travel guides page. Nothing is deleted.'}</p><button class="btn sm" id="sArch">${T.archived ? 'Restore the trip' : 'Archive the trip'}</button></div>`;
    if (own) h += `<div class="info"><h3>Name of the trip</h3><label class="fld"><input id="sName" maxlength="40" value="${esc(T.title || '')}"></label><button class="btn sm" id="sRename">Save the name</button></div>
      <div class="info"><h3>Long reads</h3><p>${noRead ? noRead + ' places have no long read.' : 'Every place has a long read.'}</p>${noRead ? '<button class="btn sm" id="sReads">Add long reads with AI</button>' : ''}</div>
      <div class="info"><h3>Delete</h3><p>Removes the trip, its plan, its bookings and tickets, and ends its link for everyone it was shared with. This cannot be undone.</p><button class="btn sm" id="sDel">Delete the trip</button></div>
      <p class="asof">Catalogue written by an AI assistant: opening hours, prices and positions can be wrong. Check them before you travel.</p>`;
    return h;
  }
  function bindSettings() {
    const on = (id, fn) => { const e = $(id); if (e) e.onclick = fn; };
    bindExtra(); bindOffline(); bindShare();
    on('sBackup', backupTrip);
    viewEl.querySelectorAll('[data-catt]').forEach(b => b.onclick = async () => {
      const tok = b.dataset.catt, pp = (people || []).find(x => x.token === tok), inp = viewEl.querySelector(`[data-cpw="${tok}"]`), pw = inp ? inp.value.trim() : '';
      if (!pp) return;
      if ((pw || !pp.has_pass) && pw.length < 6) { $('cErr').textContent = 'The password needs 6 characters or more.'; return; }
      if (!synced) { toast('You need a connection'); return; }
      try {
        const { data, error } = await sb.rpc('companion_attach', { p_token: tok, p_trip: T.id, p_pass: pw });
        if (error || data !== true) { $('cErr').textContent = error && /42883|PGRST202/.test(error.code || '') ? 'The database is not up to date: see "Updating" in WEBAPP.md.' : 'Could not add them (' + (error && (error.message || error.code) || 'error') + ').'; return; }
        compMsg[tok] = `${T.title || 'Trip'}: your personal link\n${rootUrl()}?invite=${tok}&n=${encodeURIComponent(pp.name)}\n${pw ? 'Password for the trip guide: ' + pw : 'For the trip guide, use the password you already have.'}`;
        suggest = randomPass(); toast('Added to this trip'); await loadPeople(); render();
      } catch (x) { toast('You need a connection'); }
    });
    viewEl.querySelectorAll('[data-cdet]').forEach(b => b.onclick = async () => {
      if (!confirm('Remove this person from the trip? Their link will no longer open this guide.')) return;
      try { const { error } = await sb.rpc('companion_detach', { p_token: b.dataset.cdet, p_trip: T.id }); delete compMsg[b.dataset.cdet]; toast(error ? 'That did not work' : 'Removed from this trip'); await loadPeople(); render(); } catch (x) { toast('You need a connection'); }
    });
    viewEl.querySelectorAll('[data-ccopy]').forEach(b => b.onclick = () => copyText(compMsg[b.dataset.ccopy] || '', b.closest('.share').querySelector('textarea')));
    on('addStay', () => stayForm(null));
    viewEl.querySelectorAll('[data-stay]').forEach(b => b.onclick = () => stayForm(stayOf(b.dataset.stay)));
    viewEl.querySelectorAll('[data-night]').forEach(sel => sel.onchange = () => { const d = DAYS.find(x => x.k === sel.dataset.night); if (d && stayOf(sel.value)) { d.stay = sel.value; derive(); save('trip', 'Saved'); } });
    on('roadMode', () => { T.mode = $('roadMode').checked ? 'road' : 'city'; derive(); save('trip', 'Saved'); });
    on('sArch', () => { T.archived = !T.archived; ls.del('triplist'); save('trip', T.archived ? 'Trip archived' : 'Trip restored'); });
    on('sRename', () => { const n = $('sName').value.trim(); if (!n) return; T.title = n; derive(); crumb(); save('trip', 'Name saved'); });
    on('sReads', readsForm);
    on('sDel', async () => {
      if (!synced) { toast('You need a connection'); return; }
      if (!confirm('Permanently delete the trip "' + (T.title || '') + '" with its plan and bookings?')) return;
      try { const files = allFiles(); const { error } = await sb.from('trips').delete().eq('id', T.id); if (error) { toast('Only the owner can delete a trip'); return; } await dropFiles(files); ['tripdata:', 'tripplan:', 'trippriv:', 'tripdone:', 'tripmaps:', 'tripdata:swipes:', 'tripdirty:swipes:'].forEach(p => ls.del(p + T.id)); ls.del('triplist'); location.href = './'; } catch (x) { toast('You need a connection'); }
    });
  }
  // ======================= version 2: editing, on-the-trip tools =======================
  const canTrip = () => ACC.role === 'owner' && !!(admin || assumed);      // the trip itself (days, dates, details): its owner only
  let arrange = false, nearOn = false, me = null;
  let done = ls.get('tripdone:' + T.id) || {};            // stops ticked off or skipped: kept on this device
  const setDone = (id, v) => { if (v) done[id] = v; else delete done[id]; ls.set('tripdone:' + T.id, done); render(); };
  function locate(then) {
    if (!navigator.geolocation) { toast('This device does not share its position'); return; }
    toast('Finding where you are…');
    navigator.geolocation.getCurrentPosition(p => { me = [p.coords.latitude, p.coords.longitude]; then(); }, () => toast('Your position is not available'), { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  }
  // ---------- sunset, worked out for each day from the date and the place ----------
  function sunOf(d) {
    const at = d ? (dayEnd(d) || dayStart(d)) : BASE, t = d && d.date && at ? TL.sunTimes(d.date, at[0], at[1]) : null;
    return t && t.sunset ? TL.clock(t.sunset, TL.validZone(T.tz) ? T.tz : '') : (T.sunset || '');
  }
  // ---------- a timetable for the day ----------
  function dayTimes(d) {
    const { legs } = dayLegs(d), stops = []; let li = 0;
    const start = TL.minutesOf(d.start) != null ? TL.minutesOf(d.start) : d.slots[0] === 'pm' ? 15 * 60 : 9 * 60;
    d.slots.forEach(s => plan.days[d.k][s].forEach(id => stops.push({ id, slot: s, travelMin: legs[li++] * PACE.minPerKm, visitMin: BY[id].hours * 60 })));
    const out = { start }; TL.timetable(start, stops, d.slots.length > 1 ? 60 : 0, d.slots.length > 1 ? 13.5 * 60 : null).forEach(x => { out[x.id] = x; });
    return out;
  }
  const bookName = b => (BT[b.type] || BT.altro) + (b.title ? ': ' + b.title : '');
  const dayBookings = d => canPriv() && Array.isArray(priv.bookings) ? priv.bookings.filter(b => b.date && b.date === d.date).sort((a, b) => String(a.start || '').localeCompare(String(b.start || ''))) : [];
  const bookLine = b => `<div class="brow"><span class="when">${esc(b.start || 'today')}</span><span>${esc(bookName(b))}${b.ref ? ` · code <span class="ref">${esc(b.ref)}</span> <button class="linkbtn" data-copy="${esc(b.ref)}">Copy</button>` : ''}</span></div>`;
  function nowCard(d, tt) {
    const ids = dayIds(d), next = ids.find(id => !done[id]), c = next && BY[next], now = new Date(), nm = now.getHours() * 60 + now.getMinutes();
    const nb = dayBookings(d).find(b => TL.minutesOf(b.start) == null || TL.minutesOf(b.start) >= nm - 30);
    let h = `<div class="nowcard" style="--c:var(--d${esc(d.k)})"><span class="tag now">Today</span>`;
    if (c) h += `<p class="nx">Next stop: <b>${esc(c.name)}</b></p><p class="hint">${tt[next] ? 'Planned for ' + TL.hhmm(tt[next].arrive) : ''}${me ? (tt[next] ? ' · ' : '') + fmtKm(km(me, [c.lat, c.lon])) + ' from you, ' + fmtMin(km(me, [c.lat, c.lon])) + ' ' + MOVE : ''}</p>
      <p class="linkrow"><a class="btn primary" href="${gmDir(c)}" target="_blank" rel="noopener">Directions ↗</a><button class="btn" data-nowdone="${esc(next)}">Done ✓</button><button class="btn" id="nowLoc">${me ? 'Update my position' : 'How far am I?'}</button></p>`;
    else h += `<p class="nx">${ids.length ? 'Every stop of today is done.' : 'Nothing is planned for today yet.'}</p>`;
    if (nb) h += `<div class="nb"><span class="hint">Next booking</span>${bookLine(nb)}</div>`;
    return h + '</div>';
  }
  // ---------- arranging: drag stops between days ----------
  function renderArrange() {
    const row = (id, dk) => { const c = BY[id]; return `<div class="arow" data-id="${esc(id)}"><span class="grip" aria-hidden="true">⋮⋮</span><span class="an">${esc(c.name)}</span><small>${fmtH(c.hours)}${dk && (c.closed || []).includes(dk) ? ' · <b class="bad">closed</b>' : ''}${c.sunset ? ' · ☼' : ''}</small></div>`; };
    const rest = CAT.filter(c => !whereIs(c.id)).sort((a, b) => b.stars - a.stars);
    return `<p class="linkrow"><button class="btn primary" id="arrOff">Done</button><button class="btn sm" id="evenOut">Even out the days</button></p><p class="hint">Drag ⋮⋮ to move a stop within a day, to another day, or out of the plan.</p>
      <div class="board">${DAYS.map((d, i) => `<section class="bday" style="--c:var(--d${esc(d.k)})"><h3><b>${i + 1}</b>${esc(d.label)}${d.title ? ' · ' + esc(d.title) : ''}</h3>${d.slots.map(s => { const ids = plan.days[d.k][s], h = hours(ids); return `<div class="bslot"><span class="bl">${s === 'am' ? 'Morning' : 'Afternoon'} <i class="${h > CAP[s] + 0.5 ? 'over' : ''}">${fmtH(h)} of ~${fmtH(CAP[s])}</i></span><div class="alist" data-day="${esc(d.k)}" data-slot="${s}">${ids.map(id => row(id, d.k)).join('')}</div></div>`; }).join('')}</section>`).join('')}
      <section class="bday rest" style="--c:var(--muted)"><h3>Not in the plan (${rest.length})</h3><div class="alist" data-day="" data-slot="">${rest.map(c => row(c.id, '')).join('')}</div></section></div>`;
  }
  function readLists(sel, itemSel) {   // after a drag: the page is the truth, the plan follows it
    const seen = new Set();
    viewEl.querySelectorAll(sel).forEach(l => { const dk = l.dataset.day, s = l.dataset.slot; if (!dk || !plan.days[dk] || !plan.days[dk][s]) return; plan.days[dk][s] = [...l.querySelectorAll(itemSel)].map(x => x.dataset.id).filter(id => BY[id] && !seen.has(id) && seen.add(id)); });
    save('plan');
  }
  // ---------- shortest order within a day; moving stops out of days that are too full ----------
  function optDay(d) {
    const ids = dayIds(d); if (ids.length < 3) { toast('Add at least three stops first'); return; }
    const sun = d.slots.includes('pm') ? ids.filter(id => BY[id].sunset).slice(0, 1) : [], rest = ids.filter(id => !sun.includes(id)), pts = rest.map(id => [BY[id].lat, BY[id].lon]);
    const order = TL.shortestOrder(dayStart(d), pts, sun.length ? [BY[sun[0]].lat, BY[sun[0]].lon] : dayEnd(d)).map(i => rest[i]).concat(sun), before = dayLegs(d).tot, next = {};
    d.slots.forEach(s => { next[s] = []; });
    if (d.slots.length === 1) next[d.slots[0]] = order;
    else { let h = 0; order.forEach(id => { const c = BY[id]; if (!sun.includes(id) && !next.pm.length && (h === 0 || h + c.hours <= CAP.am + 0.25)) { next.am.push(id); h += c.hours; } else next.pm.push(id); }); }
    const old = plan.days[d.k]; plan.days[d.k] = next; const after = dayLegs(d).tot;
    if (after >= before - 0.05) { plan.days[d.k] = old; toast('This is already the shortest order'); return; }
    if (!confirm(`Reorder the stops of ${d.label}? ${ROAD ? 'The drive' : 'The walk'} goes from ${fmtKm(before)} to ${fmtKm(after)}.`)) { plan.days[d.k] = old; return; }
    save('plan', 'Stops reordered');
  }
  function evenOut() {
    const p = JSON.parse(JSON.stringify(plan.days)), moves = [], pos = id => [BY[id].lat, BY[id].lon], sum = a => a.reduce((x, id) => x + BY[id].hours, 0);
    const idsOf = d => d.slots.flatMap(s => p[d.k][s]), hrs = d => sum(idsOf(d)), cap = d => d.slots.reduce((a, s) => a + CAP[s], 0);
    const centre = d => { const ids = idsOf(d); return ids.length ? [ids.reduce((a, id) => a + BY[id].lat, 0) / ids.length, ids.reduce((a, id) => a + BY[id].lon, 0) / ids.length] : dayStart(d); };
    for (let guard = 0; guard < 80; guard++) {
      const over = DAYS.filter(d => hrs(d) > cap(d) + 0.5).sort((a, b) => (hrs(b) - cap(b)) - (hrs(a) - cap(a)))[0]; if (!over) break;
      const oc = centre(over), cand = idsOf(over).filter(id => !BY[id].sunset).sort((a, b) => TL.km(oc, pos(b)) - TL.km(oc, pos(a))); let moved = false;
      for (const id of cand) {
        const c = BY[id], to = DAYS.filter(d => d !== over && !(c.closed || []).includes(d.k) && hrs(d) + c.hours <= cap(d) + 0.25).sort((a, b) => TL.km(centre(a), pos(id)) - TL.km(centre(b), pos(id)))[0];
        if (!to) continue;
        over.slots.forEach(s => { const i = p[over.k][s].indexOf(id); if (i >= 0) p[over.k][s].splice(i, 1); });
        const slot = to.slots.slice().sort((a, b) => (CAP[b] - sum(p[to.k][b])) - (CAP[a] - sum(p[to.k][a])))[0];
        p[to.k][slot].push(id); moves.push(c.name + ': ' + over.label + ' → ' + to.label); moved = true; break;
      }
      if (!moved) break;
    }
    if (!moves.length) { toast(DAYS.some(d => hrs(d) > cap(d) + 0.5) ? 'No other day has room for more stops' : 'No day is over its hours'); return; }
    if (!confirm('Move ' + moves.length + (moves.length === 1 ? ' stop' : ' stops') + ' from the fullest days to days with room?\n\n' + moves.slice(0, 8).join('\n') + (moves.length > 8 ? '\n…' : ''))) return;
    plan.days = p; save('plan', 'Days evened out');
  }
  // ---------- editing the days and the trip ----------
  // Older trips name the closed days themselves: turn them into weekdays before any date moves.
  function keepClosedDays() { T.catalog.forEach(c => { if ((c.closed || []).length && !(c.closedWd || []).length) c.closedWd = [...new Set(c.closed.map(k => { const d = DAYS.find(x => x.k === k); return d && d.date ? isoWd(pDate(d.date)) : 0; }).filter(Boolean))]; }); }
  function redate(days, startIso) {
    const s = pDate(startIso), long = spansMonths(s, days.length);
    days.forEach((d, i) => { const x = addDays(s, i); d.date = iso(x); d.label = dayLabelOf(x, long); });
    T.days = days; T.dates = fmtRange(s, addDays(s, days.length - 1));
    T.catalog.forEach(c => { c.closed = days.filter(d => (c.closedWd || []).includes(isoWd(pDate(d.date)))).map(d => d.k); });
  }
  function newDay(after) {
    let n = DAYS.reduce((a, d) => Math.max(a, +String(d.k).replace(/\D/g, '') || 0), 0) + 1; while (DAYS.some(d => d.k === 'd' + n)) n++;
    return Object.assign({ k: 'd' + n, title: '', note: '', rain: '', slots: ['am', 'pm'] }, after && after.stay ? { stay: after.stay } : {});
  }
  function afterDays(msg) { derive(); plan = normalize(plan); crumb(); save('plan'); save('trip', msg); }
  function dayForm(d) {
    const cur = /^#[0-9a-f]{6}$/i.test(d.color || '') ? d.color.toUpperCase() : '', first = DAYS[0] && DAYS[0].date; let col = cur;
    modal(`<h3>${esc(d.label)}</h3>
      <label class="fld">Title of the day<input id="dTitle" maxlength="60" value="${esc(d.title || '')}" placeholder="Old town and the river"></label>
      <label class="fld">Notes<textarea class="ta" id="dNote" rows="3" maxlength="800">${esc(d.note || '')}</textarea></label>
      <label class="fld">If it rains<textarea class="ta" id="dRain" rows="2" maxlength="400">${esc(d.rain || '')}</textarea></label>
      <div class="two"><label class="fld">The day starts at<input type="time" id="dStart" value="${TL.minutesOf(d.start) != null ? esc(d.start) : ''}"></label>
        <div class="fld">Parts of the day<label class="chk"><input type="checkbox" id="dAm" ${d.slots.includes('am') ? 'checked' : ''}> Morning</label><label class="chk"><input type="checkbox" id="dPm" ${d.slots.includes('pm') ? 'checked' : ''}> Afternoon</label></div></div>
      <p class="hint">Leave the start empty for 09:00, or 15:00 on a day with the afternoon only.</p>
      <div class="fld">Colour<div class="swatches" id="dCols"><button type="button" data-col="" aria-pressed="${!cur}" class="auto">Auto</button>${PALETTE.map(c => `<button type="button" data-col="${c}" aria-pressed="${cur === c}" style="background:${c}" aria-label="Colour ${c}"></button>`).join('')}</div></div>
      <p class="err" id="dErr" role="alert"></p>
      <div class="row"><button class="btn" type="button" id="dX">Cancel</button><button class="btn primary" type="button" id="dOk">Save</button></div>
      ${first ? `<p class="linkrow" style="margin-top:14px"><button class="btn sm" type="button" id="dAdd">Add a free day after this one</button>${DAYS.length > 1 ? '<button class="btn sm" type="button" id="dDel">Remove this day</button>' : ''}</p>` : ''}`, () => {
      $('dCols').querySelectorAll('button').forEach(b => b.onclick = () => { col = b.dataset.col; $('dCols').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); });
      $('dX').onclick = closeModal;
      $('dOk').onclick = () => {
        const slots = [$('dAm').checked && 'am', $('dPm').checked && 'pm'].filter(Boolean);
        if (!slots.length) { $('dErr').textContent = 'Keep the morning, the afternoon or both.'; return; }
        const lost = d.slots.filter(s => !slots.includes(s)).reduce((a, s) => a + plan.days[d.k][s].length, 0);
        if (lost && !confirm(lost + (lost === 1 ? ' stop goes' : ' stops go') + ' back to the catalogue. Continue?')) return;
        Object.assign(d, { title: $('dTitle').value.trim(), note: $('dNote').value.trim(), rain: $('dRain').value.trim(), slots }); const st = $('dStart').value;
        if (TL.minutesOf(st) != null) d.start = st; else delete d.start;
        if (col) d.color = col; else delete d.color;
        closeModal(); afterDays('Day saved');
      };
      if ($('dAdd')) $('dAdd').onclick = () => {
        if (DAYS.length >= MAXDAYS) { $('dErr').textContent = 'A trip has at most ' + MAXDAYS + ' days.'; return; }
        keepClosedDays(); const nd = newDay(d), days = DAYS.slice(); days.splice(DAYS.indexOf(d) + 1, 0, nd); redate(days, first);
        closeModal(); curDay = nd.k; afterDays('Day added');
      };
      if ($('dDel')) $('dDel').onclick = () => {
        const n = dayIds(d).length;
        if (!confirm('Remove ' + d.label + '?' + (n ? ' Its ' + n + (n === 1 ? ' stop goes' : ' stops go') + ' back to the catalogue.' : '') + ' The days after it move one day earlier.')) return;
        keepClosedDays(); redate(DAYS.filter(x => x !== d), first);
        closeModal(); curDay = null; afterDays('Day removed');
      };
    });
  }
  function tripForm() {
    let zones = []; try { zones = Intl.supportedValuesOf('timeZone'); } catch (e) { }
    const first = DAYS[0] && DAYS[0].date || '';
    modal(`<h3>Trip details</h3>
      <label class="fld">City or area<input id="tCity" maxlength="60" value="${esc(T.city || '')}"></label>
      <div class="two"><label class="fld">First day<input type="date" id="tStart" value="${esc(first)}"></label><label class="fld">Number of days<input type="number" id="tDays" min="1" max="${MAXDAYS}" value="${DAYS.length}" inputmode="numeric"></label></div>
      <p class="hint">Moving the first day moves every day with it. With fewer days, the last ones are removed and their stops go back to the catalogue. Bookings keep their own dates.</p>
      <div class="two"><label class="fld">Language of the texts<select id="tLang"><option ${/ital/i.test(T.lang || '') ? '' : 'selected'}>English</option><option ${/ital/i.test(T.lang || '') ? 'selected' : ''}>Italian</option></select></label>
        <label class="fld">Time zone<input id="tTz" list="tZones" value="${esc(T.tz || '')}" placeholder="Europe/Rome" autocomplete="off"><datalist id="tZones">${zones.map(z => `<option value="${esc(z)}">`).join('')}</datalist></label></div>
      <div class="two"><label class="fld">Morning: hours of visits<input id="tAm" type="number" step="0.5" min="1" max="8" value="${esc(CAP.am)}"></label><label class="fld">Afternoon: hours of visits<input id="tPm" type="number" step="0.5" min="1" max="10" value="${esc(CAP.pm)}"></label></div>
      <div class="two"><label class="fld">Walking pace, minutes per km<input id="tPace" type="number" min="8" max="30" value="${esc(Object.assign({ minPerKm: 15 }, T.pace).minPerKm)}"></label><label class="fld">Currency there (three letters)<input id="tCur" maxlength="3" autocapitalize="characters" value="${esc(T.cur || '')}" placeholder="${esc(guessCur() || 'EUR')}"></label></div>
      <label class="fld">Code of the place (three letters, used to mark it as visited on your Bucket list after the trip)<input id="tDest" maxlength="3" autocapitalize="characters" value="${esc(T.dest || '')}" placeholder="LIS"></label>
      <label class="fld">Getting around<textarea class="ta" id="tMov" rows="5" maxlength="3000">${esc(T.transport || '')}</textarea></label>
      <p class="err" id="tErr" role="alert"></p>
      <div class="row"><button class="btn" type="button" id="tX">Cancel</button><button class="btn primary" type="button" id="tOk">Save</button></div>`, () => {
      $('tX').onclick = closeModal;
      $('tOk').onclick = () => {
        const start = $('tStart').value, n = Math.round(num($('tDays').value, 0)), tz = $('tTz').value.trim(), cur = $('tCur').value.trim().toUpperCase(), dest = $('tDest').value.trim().toUpperCase(), E = m => { $('tErr').textContent = m; };
        if (!pDate(start)) return E('Choose the first day.');
        if (!(n >= 1 && n <= MAXDAYS)) return E('The number of days goes from 1 to ' + MAXDAYS + '.');
        if (tz && !TL.validZone(tz)) return E('Choose the time zone from the list, for example Europe/Rome, or leave it empty.');
        if (cur && !/^[A-Z]{3}$/.test(cur)) return E('The currency is three letters, for example EUR.');
        if (dest && !/^[A-Z0-9]{3}$/.test(dest)) return E('The code of the place is three letters, for example LIS.');
        const lost = DAYS.slice(n).reduce((a, d) => a + dayIds(d).length, 0);
        if (n < DAYS.length && !confirm('Remove the last ' + (DAYS.length - n) + (DAYS.length - n === 1 ? ' day' : ' days') + '?' + (lost ? ' ' + lost + (lost === 1 ? ' stop goes' : ' stops go') + ' back to the catalogue.' : ''))) return;
        keepClosedDays();
        const days = DAYS.slice(0, n); while (days.length < n) { const nd = newDay(days[days.length - 1]); nd.k = 'd' + (Math.max(0, ...DAYS.concat(days).map(d => +String(d.k).replace(/\D/g, '') || 0)) + 1); days.push(nd); }
        const lang = $('tLang').value === 'Italian' ? 'Italian' : 'English';
        Object.assign(T, { city: $('tCity').value.trim() || T.city, lang, wikiLang: wikiOf(lang), tz, cur, dest, transport: $('tMov').value.trim().slice(0, 3000),
          cap: { am: Math.min(8, Math.max(1, num($('tAm').value, 3.5))), pm: Math.min(10, Math.max(1, num($('tPm').value, 3.5))) }, pace: Object.assign({}, T.pace, { minPerKm: Math.min(30, Math.max(8, num($('tPace').value, 15))) }) });
        redate(days, start); closeModal(); afterDays('Trip saved');
      };
    });
  }
  function catsForm() {
    const used = k => CAT.filter(c => c.cat === k).length, rows = Object.entries(T.categories || {});
    modal(`<h3>Categories</h3><p class="hint">The filters at the top of the Catalogue. A category in use by a place cannot be deleted.</p>
      <div id="kList">${rows.map(([k, l]) => `<div class="two" data-k="${esc(k)}"><label class="fld">${used(k)} ${used(k) === 1 ? 'place' : 'places'}<input maxlength="30" value="${esc(l)}"></label><div class="fld">&nbsp;<button class="btn sm" type="button" data-kdel="${esc(k)}" ${used(k) ? 'disabled' : ''}>Delete</button></div></div>`).join('')}</div>
      <label class="fld">New category<input id="kNew" maxlength="30" placeholder="Markets"></label>
      <p class="err" id="kErr" role="alert"></p>
      <div class="row"><button class="btn" type="button" id="kX">Cancel</button><button class="btn primary" type="button" id="kOk">Save</button></div>`, () => {
      $('kX').onclick = closeModal;
      $('kList').querySelectorAll('[data-kdel]').forEach(b => b.onclick = () => b.closest('[data-k]').remove());
      $('kOk').onclick = () => {
        const out = {}; $('kList').querySelectorAll('[data-k]').forEach(r => { const l = r.querySelector('input').value.trim(); if (l) out[r.dataset.k] = str(l, 30); });
        Object.keys(T.categories || {}).forEach(k => { if (used(k) && !out[k]) out[k] = T.categories[k]; });
        const nw = $('kNew').value.trim(); if (nw) { const k = slug(nw).slice(0, 20); if (!k) { $('kErr').textContent = 'Use letters or numbers in the name.'; return; } if (Object.keys(out).length >= 12 && !out[k]) { $('kErr').textContent = 'Twelve categories at most.'; return; } out[k] = str(nw, 30); }
        T.categories = out; closeModal(); derive(); save('trip', 'Categories saved');
      };
    });
  }
  // A long read typed by hand: a line starting with "## " is the title of a section, every other line is a paragraph.
  const readToText = g => g && Array.isArray(g.sezioni) ? g.sezioni.map(s => (s.t ? '## ' + s.t + '\n' : '') + (s.p || []).join('\n')).join('\n\n') : '';
  function textToRead(t) {
    const secs = []; let cur = null;
    String(t || '').split('\n').forEach(l => { const s = l.trim(); if (/^##\s+/.test(s)) { cur = { t: str(s.replace(/^##\s+/, ''), 60), p: [] }; secs.push(cur); } else if (s) { if (!cur) { cur = { t: '', p: [] }; secs.push(cur); } cur.p.push(str(s, 1200)); } });
    const sezioni = secs.filter(s => s.p.length).slice(0, 6); if (!sezioni.length) return null;
    return { lettura: Math.min(15, Math.max(1, Math.round(sezioni.reduce((a, s) => a + s.p.join(' ').split(/\s+/).length, 0) / 200))) + ' min', sezioni };
  }
  function ckForm(x) {
    modal(`<h3>${x ? 'Edit step' : 'New step'}</h3>
      <label class="fld">What to do<input id="cText" maxlength="120" value="${esc(x ? x.text : '')}"></label>
      <label class="fld">Due how many days before the first day (empty for no date)<input id="cDue" type="number" min="0" max="365" inputmode="numeric" value="${x && x.due != null ? esc(x.due) : ''}"></label>
      <p class="err" id="cErr2" role="alert"></p>
      <div class="row"><button class="btn" type="button" id="cX">Cancel</button><button class="btn primary" type="button" id="cOk">Save</button></div>`, () => {
      $('cX').onclick = closeModal;
      $('cOk').onclick = () => {
        const text = $('cText').value.trim(), dv = $('cDue').value.trim(), due = dv === '' ? null : Math.round(num(dv, 0)), l = saneChecklist(T.checklist);
        if (!text) { $('cErr2').textContent = 'Write what to do.'; return; }
        if (x) l.forEach(y => { if (y.id === x.id) { y.text = text; y.due = due; } });
        else { if (l.length >= 40) { $('cErr2').textContent = 'The list is full.'; return; } l.push({ id: 'c' + Date.now().toString(36).slice(-8), text, done: false, due }); }
        closeModal(); setChecklist(l, 'Saved');
      };
    });
  }
  // ---------- bookings: shortcuts, tickets and documents, the emergency card ----------
  const httpUrl = u => /^https?:\/\/[^\s"'<>]+$/i.test(u || '') ? u : '';
  const telOf = p => { const t = String(p || '').replace(/[^\d+]/g, ''); return t.length >= 5 ? t : ''; };
  function bookShortcuts(b) {
    const addr = b.from || b.to || '', tel = telOf(b.phone), url = httpUrl(b.url), files = Array.isArray(b.files) ? b.files : [];
    const h = `${b.ref ? `<button class="btn sm" data-copy="${esc(b.ref)}">Copy code</button>` : ''}${addr ? `<a class="btn sm" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(addr)}" target="_blank" rel="noopener">Navigate ↗</a>` : ''}${tel ? `<a class="btn sm" href="tel:${esc(tel)}">Call</a>` : ''}${url ? `<a class="btn sm" href="${esc(url)}" target="_blank" rel="noopener">Open link ↗</a>` : ''}${files.map(f => `<button class="btn sm file" data-file="${esc(f.path)}">${esc(f.name)}</button>`).join('')}`;
    return h ? `<p class="linkrow sc">${h}</p>` : '';
  }
  const allFiles = () => (Array.isArray(priv.bookings) ? priv.bookings : []).flatMap(b => Array.isArray(b.files) ? b.files : []);
  async function fetchFile(f) {
    let blob = await cachedFile(f.path); if (blob) return blob;
    if (!sb || !online()) { toast('Not saved on this device yet: you need a connection'); return null; }
    try { const { data, error } = await sb.storage.from(BUCKET).download(f.path); if (error || !data) { toast('Could not open the file'); return null; } await cacheFile(f.path, data); return data; } catch (e) { toast('Could not open the file'); return null; }
  }
  async function openFile(path) {
    const f = allFiles().find(x => x.path === path); if (!f) return;
    const got = await fetchFile(f); if (!got) return;
    const blob = got.type ? got : new Blob([got], { type: f.type || 'application/octet-stream' }), url = URL.createObjectURL(blob);
    if (/^image\//.test(blob.type)) modal(`<h3>${esc(f.name)}</h3><p><img src="${url}" alt="${esc(f.name)}" style="width:100%;height:auto;border-radius:8px"></p><div class="row"><button class="btn" type="button" id="fX2">Close</button></div>`, () => { $('fX2').onclick = closeModal; modalCleanup = () => URL.revokeObjectURL(url); });
    else { const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
  }
  async function attach(bk, file) {
    if (!/^(image\/(png|jpeg|webp|gif|heic|heif)|application\/pdf)$/.test(file.type)) { toast('Attach a PDF or a picture'); return false; }
    const tooBig = TCLib.fileRefusal(file.size, 0); if (tooBig) { toast(tooBig); return false; }
    if ((bk.files || []).length >= 8) { toast('Eight files at most for one booking'); return false; }
    if (!sb || !synced || !online()) { toast('You need a connection to attach a file'); return false; }
    // How much of the 200 MB is used: asked as a courtesy, so the person is told before the upload. The database decides (db/4.0-profile.sql).
    const usedNow = async () => { try { const r = await sb.rpc('my_storage'); return r && !r.error && r.data ? +r.data.used || 0 : null; } catch (e) { return null; } };
    const full = TCLib.fileRefusal(file.size, await usedNow() || 0); if (full) { toast(full); return false; }
    const ext = (/\.([a-z0-9]{2,5})$/i.exec(file.name) || [0, 'bin'])[1].toLowerCase(), path = T.id + '/' + bk.id + '/' + Date.now().toString(36) + '-' + (slug(file.name.replace(/\.[^.]+$/, '')).slice(0, 40) || 'file') + '.' + ext;
    try {
      const { error } = await sb.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false });
      if (error) {
        const m = error.message || '';
        if (String(error.statusCode) === '413' || /maximum allowed size|too large/i.test(m)) toast('This file is too large. A file can be 8 MB at most: save a smaller copy and attach that.');
        else if (/row-level|policy/i.test(m)) { const u = await usedNow(); toast((u != null && TCLib.fileRefusal(file.size, u)) || 'Attachments need the latest update of the database: see WEBAPP.md'); }   // the database refused: say why if it is the 200 MB
        else toast(/bucket|not found/i.test(m) ? 'Attachments need the latest update of the database: see WEBAPP.md' : 'Could not upload the file');
        return false;
      }
    } catch (e) { toast('Could not upload the file'); return false; }
    await cacheFile(path, file);
    bk.files = (bk.files || []).concat([{ name: str(file.name, 80), path, type: file.type, size: file.size }]);
    return true;
  }
  async function dropFiles(files) { if (!files.length) return; files.forEach(f => uncacheFile(f.path)); try { if (sb && synced && online()) await sb.storage.from(BUCKET).remove(files.map(f => f.path)); } catch (e) { } }
  const EM = [['numbers', 'Local emergency numbers'], ['embassy', 'Embassy or consulate'], ['insurer', 'Travel insurance and policy number'], ['insphone', 'Insurance helpline'], ['hotel', 'Where you stay: name'], ['address', 'Where you stay: address, written the local way'], ['hotelphone', 'Where you stay: phone'], ['note', 'Anything else: allergies, blood group, a contact at home']];
  const emOf = () => priv.emergency && typeof priv.emergency === 'object' ? priv.emergency : {};
  function emergencyHtml() {
    const E = emOf(), has = EM.some(([k]) => E[k]), edit = canBook(), hint = sanePractical(T.practical).emergency;
    if (!has && !edit) return '';
    return `<div class="info emerg"><h3>Emergency card</h3>${has ? EM.filter(([k]) => E[k]).map(([k, l]) => `<p><span class="hint">${l}</span><br>${/phone$/.test(k) && telOf(E[k]) ? `<a href="tel:${esc(telOf(E[k]))}">${esc(E[k])}</a>` : md(E[k]).replace(/\n/g, '<br>')}</p>`).join('')
      : `<p style="color:var(--muted)">Local numbers, your embassy, the insurance policy and the address of where you stay: in one place, also without a connection.</p>${hint ? `<p class="hint">From Good to know: ${esc(hint)}</p>` : ''}`}
      <p class="linkrow">${E.hotel || E.address ? '<button class="btn sm primary" id="emTaxi">Show the address to a driver</button>' : ''}${edit ? `<button class="btn sm" id="emEdit">${has ? 'Edit the card' : 'Fill in the card'}</button>` : ''}</p></div>`;
  }
  function emergencyForm() {
    const E = emOf();
    modal(`<h3>Emergency card</h3><p class="hint">Visible only to the people on this trip. Leave a box empty to hide it.</p>
      ${EM.map(([k, l]) => `<label class="fld">${l}${k === 'address' || k === 'note' || k === 'numbers' ? `<textarea class="ta" id="em_${k}" rows="2" maxlength="400">${esc(E[k] || '')}</textarea>` : `<input id="em_${k}" maxlength="160" value="${esc(E[k] || '')}"${/phone$/.test(k) ? ' type="tel"' : ''}>`}</label>`).join('')}
      <div class="row"><button class="btn" type="button" id="emX">Cancel</button><button class="btn primary" type="button" id="emOk">Save</button></div>`, () => {
      $('emX').onclick = closeModal;
      $('emOk').onclick = () => { const o = {}; EM.forEach(([k]) => { const v = $('em_' + k).value.trim(); if (v) o[k] = v.slice(0, 400); }); priv.emergency = o; closeModal(); save('priv', 'Emergency card saved'); };
    });
  }
  function taxiCard() {
    const E = emOf();
    modal(`<div class="taxi"><p class="tl">Please take me to</p>${E.hotel ? `<p class="th">${esc(E.hotel)}</p>` : ''}${E.address ? `<p class="ta2">${esc(E.address).replace(/\n/g, '<br>')}</p>` : ''}${telOf(E.hotelphone) ? `<p class="tp">${esc(E.hotelphone)}</p>` : ''}</div><div class="row"><button class="btn" type="button" id="txX">Close</button></div>`, () => { $('txX').onclick = closeModal; });
  }
  // ---------- currency converter ----------
  const homeCur = () => { const h = ls.get('tc-home-cur'); return /^(GBP|EUR|USD)$/.test(h || '') ? h : 'GBP'; };
  function guessCur() {
    let list = []; try { list = Intl.supportedValuesOf('currency'); } catch (e) { }
    const m = String(sanePractical(T.practical).currency || '').match(/\b[A-Z]{3}\b/g) || [];
    return m.find(x => list.includes(x)) || '';
  }
  const curOf = () => /^[A-Z]{3}$/.test(T.cur || '') ? T.cur : guessCur();
  const money = (v, c) => { try { return new Intl.NumberFormat('en-GB', { style: 'currency', currency: c, maximumFractionDigits: v >= 100 ? 0 : 2 }).format(v); } catch (e) { return (Math.round(v * 100) / 100) + ' ' + c; } };
  function fxHtml() {
    const cur = curOf(), home = homeCur(), fx = cur ? (ls.get('tc-fx') || {})[home + '_' + cur] : null;
    if (!cur) return `<div class="info"><h3>Currency converter</h3><p>${canTrip() ? 'Set the currency of the place (three letters, for example JPY) under Trip settings → Trip details.' : 'The currency of this trip has not been set yet.'}</p></div>`;
    const quick = fx ? (() => { const mag = Math.pow(10, Math.round(Math.log10(fx.rate))); return [1, 2, 5, 10, 20, 50, 100].map(n => n * mag); })() : [];
    return `<div class="info fx" id="fxBox"><h3>Currency converter</h3>
      ${cur === home ? `<p>The place uses your own currency (${esc(home)}).</p>` : `<div class="two"><label class="fld">${esc(cur)}<input id="fxA" inputmode="decimal" autocomplete="off" placeholder="${fx ? esc(String(quick[4])) : ''}"></label><label class="fld">${esc(home)}<input id="fxB" inputmode="decimal" autocomplete="off"></label></div>
      <p class="hint" id="fxNote">${fx ? `1 ${esc(home)} = ${esc(String(+fx.rate.toPrecision(5)))} ${esc(cur)} · ${fx.by === 'hand' ? 'rate typed by you' : 'rate of ' + esc(shortDate(fx.date))}, kept on this device` : 'No rate saved yet: get today\u2019s rate while you are online, or type one.'}</p>
      ${fx ? `<p class="fxq">${quick.map(n => `<span><b>${esc(money(n, cur))}</b> ${esc(money(n / fx.rate, home))}</span>`).join('')}</p>` : ''}
      <p class="linkrow"><button class="btn sm primary" id="fxGet">Get today's rate</button><button class="btn sm" id="fxHand">Type the rate</button></p>`}
      <p class="linkrow"><label class="hint">Your currency <select id="fxHome">${['GBP', 'EUR', 'USD'].map(c => `<option ${c === home ? 'selected' : ''}>${c}</option>`).join('')}</select></label></p>
      <p class="asof">Exchange rates: Frankfurter (frankfurter.dev). Reference rates: a card or an exchange office charges a little more.</p></div>`;
  }
  function bindFx() {
    const box = $('fxBox'); if (!box) return;
    const cur = curOf(), home = homeCur(), key = home + '_' + cur, rate = () => { const f = (ls.get('tc-fx') || {})[key]; return f ? f.rate : 0; };
    const put = (r, by, date) => { const all = ls.get('tc-fx') || {}; all[key] = { rate: r, by, date: date || TL.todayIso() }; ls.set('tc-fx', all); render(); };
    const val = e => num(String(e.value).replace(/[^\d.,]/g, ''), NaN), show = v => isFinite(v) ? String(Math.round(v * 100) / 100) : '';
    if ($('fxA')) { $('fxA').oninput = () => { const r = rate(); $('fxB').value = r ? show(val($('fxA')) / r) : ''; }; $('fxB').oninput = () => { const r = rate(); $('fxA').value = r ? show(val($('fxB')) * r) : ''; }; }
    if ($('fxGet')) $('fxGet').onclick = async () => {
      if (!online()) { toast('You need a connection for today\u2019s rate'); return; }
      try { const r = await fetch('https://api.frankfurter.dev/v2/rate/' + home.toLowerCase() + '/' + cur.toLowerCase()), d = await r.json(); if (!r.ok || !(d.rate > 0)) throw 0; put(+d.rate, 'api', /^\d{4}-\d{2}-\d{2}$/.test(d.date || '') ? d.date : ''); toast('Rate updated'); }
      catch (e) { toast('No rate found for ' + cur + ': type it by hand'); }
    };
    if ($('fxHand')) $('fxHand').onclick = () => {
      modal(`<h3>Rate typed by hand</h3><label class="fld">How many ${esc(cur)} for 1 ${esc(home)}<input id="fxR" inputmode="decimal" value="${rate() ? esc(String(+rate().toPrecision(5))) : ''}"></label><p class="err" id="fxE" role="alert"></p><div class="row"><button class="btn" type="button" id="fxX">Cancel</button><button class="btn primary" type="button" id="fxOk">Save</button></div>`, () => {
        $('fxX').onclick = closeModal; $('fxOk').onclick = () => { const r = num($('fxR').value, 0); if (!(r > 0)) { $('fxE').textContent = 'Type a number greater than zero.'; return; } closeModal(); put(r, 'hand'); };
      });
    };
    $('fxHome').onchange = () => { ls.set('tc-home-cur', $('fxHome').value); render(); };
  }
  // ---------- use offline ----------
  function offlineHtml() {
    const files = canPriv() ? allFiles() : [], seen = ls.get('tripmaps:' + T.id) || {};
    return `<div class="info" id="offBox"><h3>Use offline</h3>
      <p>The plan, the guide, the bookings and Good to know are saved on this device and open without a connection. What you change offline is sent when the connection is back.</p>
      ${files.length && !SH ? `<p id="offFiles">Tickets and documents: checking…</p><p><button class="btn sm primary" id="offSave">Save all ${files.length} on this device</button></p>` : ''}
      <p><b>Maps.</b> A map stays on this device once you have looked at it. While you are online, open the map of each day: ${DAYS.map(d => `<button class="chip" data-offday="${esc(d.k)}" aria-pressed="${!!seen[d.k]}">${seen[d.k] ? '✓ ' : ''}${esc(d.label)}</button>`).join(' ')}</p>
      <p class="hint">There is no button to download a whole city: OpenStreetMap, which draws these maps, does not allow apps to fetch them in bulk.</p></div>`;
  }
  async function bindOffline() {
    viewEl.querySelectorAll('[data-offday]').forEach(b => b.onclick = () => { view = 'itin'; curDay = b.dataset.offday; render(); window.scrollTo({ top: 0 }); });
    const files = allFiles(), note = $('offFiles'); if (!note) return;
    const count = async () => { let n = 0; for (const f of files) if (await cachedFile(f.path)) n++; if ($('offFiles')) $('offFiles').textContent = `Tickets and documents: ${n} of ${files.length} saved on this device.`; return n; };
    count();
    $('offSave').onclick = async () => {
      $('offSave').disabled = true; try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { }
      for (const f of files) { if (!(await cachedFile(f.path))) await fetchFile(f); }
      const n = await count(); toast(n === files.length ? 'All saved on this device' : (files.length - n) + ' could not be saved'); if ($('offSave')) $('offSave').disabled = false;
    };
  }
  // ---------- after the trip ----------
  const flightLink = b => { const code = x => { const m = /\b([A-Z]{3})\b/.exec(x || ''); return m ? m[1] : ''; }; return `${HOME || '../'}flights/?add=1&date=${encodeURIComponent(b.date || '')}&airline=${encodeURIComponent(b.title || '')}&from=${code(b.from)}&to=${code(b.to)}`; };
  function wrapUp() {
    const last = DAYS[DAYS.length - 1]; if (!canTrip() || !last || !last.date || TL.todayIso() <= last.date || T.wrapped) return '';
    const all = DAYS.flatMap(d => dayIds(d)), dn = all.filter(id => done[id] === 'done').length, tot = DAYS.reduce((a, d) => a + dayLegs(d).tot, 0);
    const fl = canPriv() && Array.isArray(priv.bookings) ? priv.bookings.filter(b => b.type === 'volo') : [];
    return `<div class="info wrapup"><h3>${esc(T.title || 'The trip')} is over</h3>
      <p>${DAYS.length} ${DAYS.length === 1 ? 'day' : 'days'}, ${all.length} stops in the plan${dn ? ', ' + dn + ' ticked off on this device' : ''}${tot > 0 ? ', about ' + fmtKm(tot) + ' ' + MOVE : ''}.</p>
      <p class="linkrow">${T.dest ? `<button class="btn sm primary" id="wuVisited">Mark ${esc(T.dest)} as visited</button>` : ''}${fl.map(b => `<a class="btn sm" href="${esc(flightLink(b))}">Log the flight${b.title ? ' ' + esc(b.title) : ''}${b.date ? ', ' + esc(shortDate(b.date)) : ''}</a>`).join('')}${T.archived ? '' : '<button class="btn sm" id="wuArch">Archive the trip</button>'}<button class="btn sm" id="wuHide">Hide this</button></p>
      ${T.dest ? '' : '<p class="hint">To mark the place as visited on your Bucket list from here, add its three-letter code under Trip settings → Trip details.</p>'}</div>`;
  }
  async function markVisited() {
    if (!sb || !online()) { toast('You need a connection'); return; }
    try {
      const g = await sb.from('user_data').select('plan').maybeSingle(); if (g.error) throw 0;
      const st = g.data && g.data.plan && typeof g.data.plan === 'object' ? g.data.plan : {}; st.f = Object.assign({}, st.f, { [T.dest]: 'v' });
      const r = await sb.from('user_data').update({ plan: st, updated_at: new Date().toISOString() }).eq('user_id', uid); if (r.error) throw 0;
      const fl = ls.get('srp-flags'); if (fl && typeof fl === 'object') { if (fl.f && typeof fl.f === 'object') fl.f[T.dest] = 'v'; else fl[T.dest] = 'v'; ls.set('srp-flags', fl); }
      toast(T.dest + ' marked as visited');
    } catch (e) { toast('Could not mark it as visited'); }
  }
  // ---------- sharing this trip by link ----------
  let share, sharePeople = [];   // share: undefined = not asked yet, null = no link, else the link
  const shareUrl = t => rootUrl() + '?share=' + t;
  async function loadShare() {
    if (!synced) return;
    try {
      const { data, error } = await sb.from('shares').select('id, token, can_edit, with_bookings').eq('trip_id', T.id).maybeSingle();
      if (error) { share = null; return; }
      share = data || null; sharePeople = [];
      if (share) { const p = await sb.rpc('share_people', { p_id: share.id }); if (!p.error && Array.isArray(p.data)) sharePeople = p.data; }
      if (view === 'set' && $('modal').hidden) render();
    } catch (x) { }
  }
  function shareHtml() {
    if (share === undefined) return `<div class="info"><h3>Share this trip</h3><p class="hint">${synced ? 'Loading…' : 'Sharing needs a connection.'}</p></div>`;
    if (!share) return `<div class="info"><h3>Plan this trip together</h3><p>Create a link and send it to the people you travel with. Whoever opens it, signed in to their own account, finds this trip under "Shared with you" and can add places and change the plan with you. You can make the link view-only afterwards.</p><p><button class="btn sm primary" id="shMake">Create a link</button></p></div>`;
    const url = shareUrl(share.token);
    return `<div class="info"><h3>Plan this trip together</h3>
      <label class="fld">The link to send<input readonly id="shUrl" value="${esc(url)}"></label>
      <p class="linkrow"><button class="btn sm primary" id="shCopy">Copy the link</button><a class="btn sm" href="https://wa.me/?text=${encodeURIComponent((T.title || 'Trip') + ': ' + url)}" target="_blank" rel="noopener">Send on WhatsApp ↗</a></p>
      <label class="chk"><input type="checkbox" id="shEdit" ${share.can_edit ? 'checked' : ''}> People with the link can change the plan and the places</label>
      <label class="chk"><input type="checkbox" id="shBook" ${share.with_bookings ? 'checked' : ''}> They also see the bookings, the notes, the emergency card and the tickets</label>
      <p><b>Opened by</b></p>${sharePeople.length ? sharePeople.map(p => `<p class="frow2"><span class="who" style="background:${/^#[0-9a-f]{6}$/i.test(p.color || '') ? p.color : '#566579'}"></span>${esc(p.name)} <button class="linkbtn" data-shrm="${esc(p.user_id)}">Remove</button></p>`).join('') : '<p class="hint">Nobody yet.</p>'}
      <p class="linkrow"><button class="btn sm" id="shReset">Replace the link</button><button class="btn sm" id="shStop">Stop sharing</button></p>
      <p class="hint">A link can be passed on, so this list shows everyone who used it. Replacing the link makes the old one stop working; people already on the list stay until you remove them.</p></div>`;
  }
  function bindShare() {
    const on = (id, fn) => { const e = $(id); if (e) e.onclick = fn; }, need = () => { if (!synced || !online()) { toast('You need a connection'); return false; } return true; };
    if (share === undefined && synced) loadShare();
    const set = async (edit, book) => { if (!need()) return; const { data, error } = await sb.rpc('share_save', { p_kind: 'trip', p_trip: T.id, p_can_edit: edit, p_with_bookings: book }); if (error || !data) { toast('That did not work'); return; } share = data; render(); };
    on('shMake', () => set(true, false));   // a trip is planned together: a new link lets people change the plan and the places
    on('shCopy', () => copyText(shareUrl(share.token), $('shUrl')));
    if ($('shEdit')) $('shEdit').onchange = () => set($('shEdit').checked, null);
    if ($('shBook')) $('shBook').onchange = () => set(null, $('shBook').checked);
    on('shReset', async () => { if (!need() || !confirm('Replace the link? The old one stops working. People who already opened it keep their access.')) return; const { data, error } = await sb.rpc('share_reset', { p_id: share.id }); if (error || !data) { toast('That did not work'); return; } share.token = data; toast('New link ready'); render(); });
    on('shStop', async () => { if (!need() || !confirm('Stop sharing this trip? Everyone who opened the link loses access.')) return; const { error } = await sb.rpc('share_stop', { p_id: share.id }); if (error) { toast('That did not work'); return; } share = null; sharePeople = []; toast('No longer shared'); render(); });
    viewEl.querySelectorAll('[data-shrm]').forEach(b => b.onclick = async () => { if (!need() || !confirm('Remove this person from the trip?')) return; const { error } = await sb.rpc('share_remove', { p_id: share.id, p_user: b.dataset.shrm }); if (error) { toast('That did not work'); return; } sharePeople = sharePeople.filter(p => p.user_id !== b.dataset.shrm); toast('Removed'); render(); });
  }
  async function leaveTrip() {
    if (!synced || !online()) { toast('You need a connection'); return; }
    if (!confirm('Leave this trip? It disappears from your list; the link you were sent opens it again.')) return;
    const { error } = await sb.rpc('share_remove', { p_id: ACC.share, p_user: uid }); if (error) { toast('That did not work'); return; }
    ['tripdata:', 'tripplan:', 'trippriv:', 'triprole:', 'tripdata:swipes:', 'tripdirty:swipes:'].forEach(k => ls.del(k + T.id)); ls.del('triplist'); location.href = './';
  }
  // ---------- the extra parts of the Trip tab ----------
  function settingsExtra() {
    const zone = TL.validZone(T.tz) ? T.tz : '';
    return `<div class="info"><h3>Trip details</h3><p>${esc(T.city || '')}${T.dates ? ' · ' + esc(T.dates) : ''} · ${DAYS.length} ${DAYS.length === 1 ? 'day' : 'days'} · texts in ${esc(T.lang || 'English')} · ${zone ? 'time zone ' + esc(zone) : 'times shown in this phone\u2019s time zone'}${curOf() ? ' · currency ' + esc(curOf()) : ''}</p>
      <p class="linkrow"><button class="btn sm primary" id="sTrip">Change dates and details</button><button class="btn sm" id="sCats">Categories</button></p>
      <p class="hint">To change one day (title, notes, rain plan, colour, start time), open the day in Itinerary and press Edit day.</p></div>`;
  }
  function bindExtra() {
    const on = (id, fn) => { const e = $(id); if (e) e.onclick = fn; };
    on('sTrip', tripForm); on('sCats', catsForm);
  }

  // ---------- events ----------
  function bind() {
    const on = (id, fn) => { const e = $(id); if (e) e.onclick = fn; };
    viewEl.querySelectorAll('.chip[data-f]').forEach(b => b.onclick = () => { filter = b.dataset.f; render(); });
    viewEl.querySelectorAll('[data-mapday]').forEach(b => b.onclick = () => { mapDay = b.dataset.mapday; render(); });
    on('gkAi', practicalAi); on('gkEdit', practicalEdit);
    on('exWord', () => exportWord($('exPriv').checked)); on('exPdf', () => exportPdf($('exPriv').checked));
    viewEl.querySelectorAll('[data-ck]').forEach(b => b.onchange = () => setChecklist(saneChecklist(T.checklist).map(x => x.id === b.dataset.ck ? Object.assign({}, x, { done: b.checked }) : x)));
    viewEl.querySelectorAll('[data-ckdel]').forEach(b => b.onclick = () => setChecklist(saneChecklist(T.checklist).filter(x => x.id !== b.dataset.ckdel), 'Removed'));
    on('ckAdd', () => ckForm(null));
    viewEl.querySelectorAll('[data-ckedit]').forEach(b => b.onclick = () => ckForm(saneChecklist(T.checklist).find(x => x.id === b.dataset.ckedit)));
    on('ckReset', () => { if (!confirm('Replace the list with the ten standard steps, all not done?')) return; setChecklist(saneChecklist(null), 'Standard list restored'); });
    on('useDraft', () => { plan = draftPlan(); save('plan', planCount() ? 'Draft itinerary added' : 'Nothing to suggest yet'); });
    // version 2
    on('arrOn', () => { arrange = true; render(); }); on('arrOff', () => { arrange = false; render(); }); on('evenOut', evenOut);
    on('dayEdit', () => dayForm(DAYS.find(d => d.k === curDay))); on('dayOpt', () => optDay(DAYS.find(d => d.k === curDay)));
    on('nowLoc', () => locate(render)); on('nearBtn', () => { if (nearOn) { nearOn = false; render(); } else locate(() => { nearOn = true; render(); }); });
    viewEl.querySelectorAll('[data-nowdone]').forEach(b => b.onclick = () => { setDone(b.dataset.nowdone, 'done'); toast('Done'); });
    viewEl.querySelectorAll('[data-copy]').forEach(b => b.onclick = () => copyText(b.dataset.copy));
    viewEl.querySelectorAll('[data-file]').forEach(b => b.onclick = () => openFile(b.dataset.file));
    on('emEdit', emergencyForm); on('emTaxi', taxiCard);
    on('leaveTrip', leaveTrip);
    on('swipeBtn', () => { swipeOn = true; swTab = 'deck'; swMsg = ''; swLast = null; swFocus = '.tc-swipe-yes'; render(); window.scrollTo({ top: 0 }); swSync(); });
    if (view === 'cat' && swipeOn) bindSwipe();
    on('wuVisited', markVisited); on('wuHide', () => { T.wrapped = true; save('trip'); }); on('wuArch', () => { T.archived = true; T.wrapped = true; ls.del('triplist'); save('trip', 'Trip archived'); });
    if (view === 'info') bindFx();
    if (window.Sortable) {
      const S2 = window.Sortable, base = { handle: '.grip', animation: 150, forceFallback: true, fallbackTolerance: 4 };
      viewEl.querySelectorAll('.alist').forEach(l => S2.create(l, Object.assign({ group: 'board', draggable: '.arow', onEnd: () => readLists('.alist', '.arow') }, base)));
      viewEl.querySelectorAll('.list[data-day]').forEach(l => S2.create(l, Object.assign({ group: 'day', draggable: '.card', onEnd: () => readLists('.list[data-day]', '.card') }, base)));
      const ck = $('ckList'); if (ck && canTrip()) S2.create(ck, Object.assign({ draggable: 'li', onEnd: () => { const l = saneChecklist(T.checklist), order = [...ck.querySelectorAll('li')].map(x => x.dataset.id); setChecklist(order.map(id => l.find(x => x.id === id)).filter(Boolean)); } }, base));
    }
    viewEl.querySelectorAll('.ovc').forEach(b => b.onclick = () => { curDay = b.dataset.day; render(); window.scrollTo({ top: 0 }); });
    viewEl.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => { curDay = b.dataset.pick; render(); });
    viewEl.querySelectorAll('[data-goto]').forEach(b => b.onclick = () => { view = b.dataset.goto; render(); window.scrollTo({ top: 0 }); });
    viewEl.querySelectorAll('[data-book]').forEach(b => b.onclick = () => bookForm((priv.bookings || []).find(x => x.id === b.dataset.book)));
    on('lockLogin', openAuth); on('addBook', () => bookForm(null)); on('editNotes', notesForm); on('addPlace', () => placeForm(null)); on('morePlaces', morePlaces);
    on('locate', () => { if (lmap) lmap.locate({ setView: true, maxZoom: 16 }); });
    if (view === 'set') bindSettings();
    viewEl.querySelectorAll('.gstop .acc').forEach(b => b.onclick = () => { const id = b.closest('.gstop').dataset.id, y = window.scrollY; gopen.has(id) ? gopen.delete(id) : gopen.add(id); render(); window.scrollTo({ top: y }); if (gopen.has(id)) { const el = viewEl.querySelector(`.gstop[data-id="${id}"]`); if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); } });
    viewEl.querySelectorAll('.card [data-act]').forEach(b => b.onclick = () => {
      const id = b.closest('.card').dataset.id, act = b.dataset.act, w = whereIs(id);
      if (act === 'more') { open.has(id) ? open.delete(id) : open.add(id); const y = window.scrollY; render(); window.scrollTo({ top: y }); }
      else if (act === 'guide') { view = 'guide'; gopen.add(id); render(); const el = viewEl.querySelector(`.gstop[data-id="${id}"]`); if (el) el.scrollIntoView({ block: 'start' }); }
      else if (act === 'edit') placeForm(BY[id]);
      else if (act === 'done' || act === 'skip') setDone(id, done[id] === act ? '' : act);
      else if (act === 'add' || act === 'move') openSheet(id);
      else if (act === 'rm') { plan.days[w.day][w.slot].splice(w.i, 1); save('plan', 'Removed'); }
      else if (act === 'up' || act === 'down') { const a = plan.days[w.day][w.slot], j = act === 'up' ? w.i - 1 : w.i + 1; if (j < 0 || j >= a.length) return;[a[w.i], a[j]] = [a[j], a[w.i]]; save('plan'); }
    });
  }
  const sheet = $('sheet'), grid = $('sheetGrid');
  function openSheet(id) {
    const c = BY[id], closed = c.closed || []; $('sheetTitle').textContent = c.name;
    grid.innerHTML = DAYS.flatMap(d => d.slots.map(s => `<button data-day="${esc(d.k)}" data-slot="${s}" style="--c:var(--d${esc(d.k)})" class="${closed.includes(d.k) ? 'closed' : ''} ${c.suggest === d.k + '/' + s ? 'best' : ''}">${esc(d.label)}<small>${slotName(s)}${closed.includes(d.k) ? ' · closed' : ''}</small></button>`)).join('');
    grid.querySelectorAll('button').forEach(b => b.onclick = () => { const w = whereIs(id); if (w) plan.days[w.day][w.slot].splice(w.i, 1); plan.days[b.dataset.day][b.dataset.slot].push(id); sheet.hidden = true; if (lmap) lmap.closePopup(); if (view === 'itin') curDay = b.dataset.day; save('plan', 'Added to ' + dayLabel(b.dataset.day)); });
    sheet.hidden = false;
  }
  $('sheetCancel').onclick = () => sheet.hidden = true;
  sheet.addEventListener('click', e => { if (e.target === sheet) sheet.hidden = true; });

  // ---------- saving: device + Supabase ----------
  const CID = Math.random().toString(36).slice(2);
  let member = false, synced = false, channel = null, checked = false;
  const DOCS = {
    plan: { cache: 'tripplan:' + T.id, table: 'trip_plans', idcol: 'trip_id', col: 'days', get: () => plan.days, put: v => { plan = normalize({ days: v }); }, extra: () => ({ updated_by: uid, client_id: CID }) },
    priv: { cache: 'trippriv:' + T.id, table: 'trip_private', idcol: 'trip_id', col: 'data', get: () => priv, put: v => { priv = v && typeof v === 'object' ? v : {}; applyPriv(); } }
  };
  const putTrip = v => { if (!v || v.id !== T.id) return; Object.keys(T).forEach(k => delete T[k]); Object.assign(T, v); derive(); plan = normalize(plan); crumb(); };
  DOCS.trip = { cache: 'tripdata:' + T.id, table: 'trips', idcol: 'id', col: 'data', updateOnly: true, get: () => T, put: putTrip };
  const dkey = n => 'tripdirty:' + n + ':' + T.id, busy = {}, again = {};
  const anyDirty = () => Object.keys(DOCS).some(n => ls.get(dkey(n))) || Object.keys(swPend).length > 0;
  tripStatus = () => checked && uid && !member ? '○ No access to this trip' : anyDirty() ? '↻ Changes waiting to be sent' : synced ? '● Saved to your account' : '○ Not saved to your account yet';
  function save(n, msg) {
    if (ACC.role === 'view' || (ACC.role === 'edit' && n === 'priv')) { render(); return; }   // nothing of theirs to save
    ls.set(DOCS[n].cache, DOCS[n].get());
    render(); if (msg) toast(msg);
    if (uid || assumed) push(n);
  }
  // A person given "edit" saves the places through a function of the database that touches nothing else in the trip.
  async function pushCatalog() {
    if (!synced || !online()) { ls.set(dkey('trip'), 1); renderAcct(); return; }
    if (busy.trip) { again.trip = true; return; }
    busy.trip = true; let ok = false;
    try { const { data, error } = await sb.rpc('trip_save_catalog', { p_trip: T.id, new_catalog: T.catalog }); ok = !error && data === true; if (!ok) toast('Could not save: this trip may no longer be shared with you to edit'); } catch (x) { }
    busy.trip = false; if (ok) ls.del(dkey('trip')); else ls.set(dkey('trip'), 1);
    if (again.trip) { again.trip = false; pushCatalog(); }
    renderAcct();
  }
  async function push(n) {
    if (ACC.role !== 'owner') { if (n === 'trip' && ACC.role === 'edit') return pushCatalog(); if (n !== 'plan' || ACC.role !== 'edit') return; }
    const d = DOCS[n];
    if (!synced || !online()) { ls.set(dkey(n), 1); renderAcct(); return; }
    if (busy[n]) { again[n] = true; return; }
    busy[n] = true; let ok = false;
    try {
      const body = Object.assign({ [d.col]: d.get(), updated_at: new Date().toISOString() }, d.extra ? d.extra() : {});
      const { error } = await (d.updateOnly ? sb.from(d.table).update(body).eq(d.idcol, T.id) : sb.from(d.table).upsert(Object.assign({ [d.idcol]: T.id }, body)));
      ok = !error; if (error) toast('Could not save (' + (error.code || 'error') + ')');
    } catch (e) { }
    busy[n] = false; if (ok) ls.del(dkey(n)); else ls.set(dkey(n), 1);
    if (again[n]) { again[n] = false; push(n); }
    renderAcct();
  }
  async function pull(n) {
    const d = DOCS[n]; if (!synced || busy[n] || ls.get(dkey(n))) return false;
    try {
      const { data, error } = await sb.from(d.table).select(d.col).eq(d.idcol, T.id).maybeSingle();
      if (error || busy[n] || ls.get(dkey(n))) return false;
      if (data && data[d.col] != null) { if (JSON.stringify(data[d.col]) !== JSON.stringify(d.get())) { d.put(data[d.col]); ls.set(d.cache, d.get()); return true; } }
      else if (n === 'plan' && planCount() > 0 && canEdit()) push('plan');
    } catch (e) { }
    return false;
  }
  async function syncAll() {
    if (!synced || !online()) return; let ch = false;
    for (const n of ['trip', 'plan', 'priv']) { if (!DOCS[n]) continue; if (ls.get(dkey(n))) await push(n); else if (await pull(n)) ch = true; }
    if (ch && $('modal').hidden) render(); else renderAcct();
    swSync();
  }
  async function startSync() {
    if (!sb || !uid || synced) return;
    try {
      await adminReady; if (!adminSure && online()) await checkAdmin(); checked = adminSure;
      if (!admin) { if (adminSure) { member = false; priv = {}; ls.del('trippriv:' + T.id); applyPriv(); render(); } return; }
      member = true; if (!adminSure) { render(); return; }   // no connection: work from the copy on this device, sync later
      synced = true;
      if (ACC.role !== 'owner') {   // a shared trip: what I may do can change, and the trip can stop being shared
        const row = await sb.from('trips').select('owner').eq('id', T.id).maybeSingle();
        if (!row.error && !row.data) { ['tripdata:', 'tripplan:', 'trippriv:', 'triprole:', 'tripdata:swipes:', 'tripdirty:swipes:'].forEach(k => ls.del(k + T.id)); ls.del('triplist'); toast('This trip is no longer shared with you'); setTimeout(() => { location.href = './'; }, 1500); return; }
        if (row.data) { const a = await accessOf(T.id, row.data.owner); if (JSON.stringify(a) !== JSON.stringify(ACC)) { Object.assign(ACC, a); ls.set('triprole:' + T.id, ACC); if (!ACC.bookings) { priv = {}; ls.del('trippriv:' + T.id); applyPriv(); } crumb(); if ($('modal').hidden) render(); } }
      }
      await syncAll();
      channel = sb.channel('plan:' + T.id).on('postgres_changes', { event: '*', schema: 'public', table: 'trip_plans', filter: 'trip_id=eq.' + T.id }, payload => {
        const n = payload.new; if (!n || !n.days || n.client_id === CID || busy.plan || ls.get(dkey('plan'))) return;
        plan = normalize({ days: n.days }); ls.set(DOCS.plan.cache, plan.days); if ($('modal').hidden) render();
      }).subscribe();
      render();
    } catch (e) { }
  }
  // ---------- 4.0: swipe to decide ----------
  // Each traveller says Want or Not for me to each place of the catalogue. An answer is an opinion, not an edit: a person who can
  // only view the trip answers too, and the plan changes only through the usual "Add to…" sheet (openSheet). Answers live in
  // trip_swipes (own rows only: the database refuses anything else); who is on the trip comes from trip_people(). The deck and
  // the result come from TL.tripSwipes. The card, buttons, keys and words are those the bucket-list deck had (that deck was removed in 4.0.1).
  // On this device: 'tripdata:swipes:<trip>' = { people, answers } as last read from the database;
  // 'tripdirty:swipes:<trip>' = { placeId: 'y' | 'n' | '' } my answers not sent yet ('' = taken back). Both go at sign-out.
  const SWC = 'tripdata:swipes:' + T.id, SWD = 'tripdirty:swipes:' + T.id;
  const swMe = () => uid || (assumed ? ls.get('lastuid') : null);
  const swAnswers = o => { const out = {}; if (o && typeof o === 'object' && !Array.isArray(o)) Object.keys(o).slice(0, 2000).forEach(k => { if (k.length <= 80 && (o[k] === 'y' || o[k] === 'n' || o[k] === '')) out[k] = o[k]; }); return out; };
  const swPeople = l => { const seen = new Set(); return (Array.isArray(l) ? l : []).filter(p => p && typeof p.user_id === 'string' && p.user_id && !seen.has(p.user_id) && seen.add(p.user_id)).slice(0, 200).map(p => ({ user_id: p.user_id, name: str(p.name, 60) || 'Someone', color: /^#[0-9a-f]{6}$/i.test(p.color || '') ? p.color : '#566579' })); };
  const swRead = c => { const people = swPeople(c && c.people), answers = {}; people.forEach(p => { answers[p.user_id] = swAnswers(c && c.answers && c.answers[p.user_id]); }); return { people, answers }; };
  const swCached = ls.get(SWC);
  let swipeOn = false, swTab = 'deck', swState = swCached ? 'ok' : 'new', swLast = null, swMsg = '', swBusy = false, swSending = false, swStuck = false, swFocus = '';
  // swState: new (nothing read yet), ok, old (the database needs the 4.0 update), fail (asked, no answer)
  let swData = swRead(swCached), swPend = swAnswers(ls.get(SWD));
  const swKeep = () => { if (Object.keys(swPend).length) ls.set(SWD, swPend); else ls.del(SWD); };
  const swStill = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };
  const swMissing = e => !!e && (/PGRST202|PGRST204|PGRST205|42P01|42883/.test(String(e.code || '')) || (/trip_swipes|trip_people/.test(String(e.message || '')) && /could not find|does not exist|schema cache/i.test(String(e.message || ''))));
  // The picture now: the people, everyone's answers with mine not sent yet laid over them, and what TL.tripSwipes makes of it.
  function swNow() {
    const me = swMe(), people = swData.people.slice(); if (me && !people.some(p => p.user_id === me)) people.push({ user_id: me, name: 'You', color: '#566579' });
    const ids = CAT.slice().sort((a, b) => b.stars - a.stars).map(c => c.id), ans = {};
    people.forEach(p => { ans[p.user_id] = Object.assign({}, swData.answers[p.user_id]); });
    if (me) Object.keys(swPend).forEach(k => { if (swPend[k]) ans[me][k] = swPend[k]; else delete ans[me][k]; });
    const res = TL.tripSwipes(ids, people.map(p => p.user_id), ans);
    return { me, people, ids, ans, res, deck: me ? ids.filter(id => !ans[me][id]) : [] };
  }
  async function swLoad() {
    if (!synced || !online() || !uid) return;
    try {
      const [p, a] = await Promise.all([sb.rpc('trip_people', { p_trip: T.id }), sb.from('trip_swipes').select('user_id, place_id, answer').eq('trip_id', T.id)]);
      if (swMissing(p.error) || swMissing(a.error)) { swState = 'old'; return; }
      if (p.error || a.error || !Array.isArray(p.data) || !Array.isArray(a.data)) { if (swState !== 'ok') swState = 'fail'; return; }
      const raw = {}; a.data.forEach(r => { if (r && typeof r.user_id === 'string' && typeof r.place_id === 'string') (raw[r.user_id] = raw[r.user_id] || {})[r.place_id] = r.answer; });
      swData = swRead({ people: p.data, answers: raw });   // answers are kept only for the people trip_people names
      swState = 'ok'; ls.set(SWC, swData); crumb();
    } catch (e) { if (swState !== 'ok') swState = 'fail'; }
  }
  // Send my answers that are waiting, one at a time. An answer leaves the waiting list only once the database took it (or refused it).
  async function swSend() {
    if (swSending) return;
    let refused = false;
    if (synced && online() && uid && swState !== 'old') try {
      swSending = true;
      for (;;) {
        const id = Object.keys(swPend)[0]; if (id === undefined) break;
        const v = swPend[id];
        if (!BY[id]) { delete swPend[id]; swKeep(); continue; }   // the place has left the catalogue since
        const r = v ? await sb.from('trip_swipes').upsert({ trip_id: T.id, place_id: id, answer: v, updated_at: new Date().toISOString() }, { onConflict: 'trip_id,user_id,place_id' })
          : await sb.from('trip_swipes').delete().eq('trip_id', T.id).eq('user_id', uid).eq('place_id', id);
        if (r.error) {
          if (swMissing(r.error)) { swState = 'old'; break; }
          if (!/^(42501|23514|23503)$/.test(String(r.error.code || ''))) break;   // not reached: it stays waiting
          refused = true;                                                          // refused by the database's rules: it will not go through later either
        }
        if (swPend[id] === v) {
          delete swPend[id]; swKeep();
          if (!r.error) { const mine = swData.answers[uid] = swData.answers[uid] || {}; if (v) mine[id] = v; else delete mine[id]; if (swState === 'ok') ls.set(SWC, swData); }
        }
      }
    } catch (e) { }
    swSending = false; swKeep(); renderAcct();
    if (refused) toast('An answer could not be saved: the place may have left this trip');
    const stuck = Object.keys(swPend).length > 0; if (stuck !== swStuck) { swStuck = stuck; if (swipeOn) swRedraw(); }   // the line that says answers are waiting
  }
  // Draw again without losing the place of the keyboard.
  function swRedraw() {
    if (view !== 'cat' || swBusy || !$('modal').hidden || !sheet.hidden) return;
    const a = document.activeElement;
    if (swipeOn && a && viewEl.contains(a)) swFocus = a.id ? '#' + a.id : a.dataset.sw ? `[data-sw="${a.dataset.sw}"]` : a.dataset.swadd ? `[data-swadd="${a.dataset.swadd}"]` : a.classList.contains('tc-swipe-yes') ? '.tc-swipe-yes' : a.classList.contains('tc-swipe-no') ? '.tc-swipe-no' : '';
    render();
  }
  async function swSync() {
    const before = JSON.stringify([swState, swData, swPend]);
    await swSend(); await swLoad();
    if (before !== JSON.stringify([swState, swData, swPend])) swRedraw();
  }
  function swAnswer(id, v, card) {
    if (swBusy || !BY[id] || !swMe() || swState === 'old') return;
    const done = () => {
      swBusy = false; swPend[id] = v; swKeep(); swLast = { id, name: BY[id] ? BY[id].name : '' };
      swMsg = (v === 'y' ? 'Want: ' : 'Not for me: ') + swLast.name + '.'; swFocus = v === 'y' ? '.tc-swipe-yes' : '.tc-swipe-no';
      render(); swSend();
    };
    if (card && !swStill()) { swBusy = true; card.classList.add(v === 'y' ? 'tc-swipe-out-r' : 'tc-swipe-out-l'); setTimeout(done, 190); }
    else done();
  }
  function swUndo() {
    if (!swLast || swBusy) return;
    swPend[swLast.id] = ''; swKeep(); swMsg = 'Taken back: ' + swLast.name + '.'; swLast = null; swTab = 'deck'; swFocus = '.tc-swipe-yes';
    render(); swSend();
  }
  function renderSwipe() {
    const note = t => `<p class="tc-swipe-note">${t}</p>`, back = '<button type="button" class="tc-textbtn" id="swBack">‹ Catalogue</button>';
    const box = (inner, wide) => `<section class="tc-swipe${wide ? ' tc-swipe-wide' : ''}" aria-label="Swipe to decide">${back}<h2 class="tc-h">Swipe to decide</h2>${inner}</section>`;
    if (swState === 'old') return box(note('Swiping needs the 4.0 update of the database. Nothing is lost: the guide works as before.'));
    const n = swNow(), solo = n.people.length < 2;
    if (!n.me) return box(note('Sign in to swipe.'));
    if (swState === 'new' && synced && online()) return box(note('Loading…'));
    if (swState === 'fail' && online()) return box(note('The answers could not be loaded. Check the connection and try again.') + '<button type="button" class="tc-textbtn" id="swAgain">Try again</button>');
    const tabs = `<div class="tc-swipe-tabs"><button type="button" class="chip" aria-pressed="${swTab === 'deck'}" data-sw="deck">Swipe${n.deck.length ? ' · ' + n.deck.length : ''}</button><button type="button" class="chip" aria-pressed="${swTab === 'res'}" data-sw="res">${solo ? 'Your picks' : 'Matches · ' + n.res.matches.length}</button></div>`;
    const foot = `<p class="tc-swipe-foot"><span role="status">${esc(swMsg)}</span>${swLast ? '<button type="button" class="tc-textbtn" id="swUndo">Undo</button>' : ''}</p>`;
    const wait = !online() || swStuck ? note(online() ? 'Your last answers are kept on this device until they are sent.' : 'No connection: your answers are kept on this device and sent when it is back.') : '';
    if (swTab === 'res') return box(tabs + swResult(n, solo) + wait + foot, true);
    const c = BY[n.deck[0]];
    if (c) {
      const kick = [(T.categories || {})[c.cat], c.area].filter(Boolean).join(' · '), facts = [fmtH(c.hours), en(c.price)].filter(Boolean).join(' · ');
      return box(tabs + `<article class="tc-swipe-card" data-id="${esc(c.id)}">${kick ? `<p class="tc-swipe-kicker">${esc(kick)}</p>` : ''}<h3 class="tc-swipe-title">${esc(c.name)}</h3>${c.tip ? `<p class="tc-swipe-text">${esc(c.tip)}</p>` : ''}<p class="tc-swipe-text tc-swipe-facts">${esc(facts)}</p></article>
        <div class="tc-swipe-btns"><button type="button" class="tc-swipe-no">Not for me</button><button type="button" class="tc-swipe-yes">Want</button></div>
        <p class="tc-swipe-count">${n.deck.length === 1 ? 'Last card' : n.deck.length + ' cards left'}</p>` + wait + foot);
    }
    return box(tabs + note(CAT.length ? 'You have answered every place.' : 'Nothing to swipe yet. Add places to the catalogue first.') + (CAT.length ? `<button type="button" class="tc-textbtn" id="swSee" data-sw="res">${solo ? 'See your picks' : 'See the matches'}</button>` : '') + wait + foot);
  }
  // The result: what everyone wants, what some want and who, what nobody wants. Alone on the trip it is "your picks".
  function swResult(n, solo) {
    const nameOf = p => p.user_id === n.me ? 'You' : p.name, by = Object.fromEntries(n.people.map(p => [p.user_id, p]));
    const who = id => `<span class="tc-swipe-res-who">${n.res.wanted[id].map(u => `<span><i class="tc-swipe-dot" style="background:${esc(by[u].color)}"></i>${esc(nameOf(by[u]))}</span>`).join('')}</span>`;
    const add = id => { const w = whereIs(id), where = w ? dayLabel(w.day) + ' ' + slotName(w.slot) : ''; return canEdit() ? `<button type="button" class="btn sm${w ? '' : ' primary'}" data-swadd="${esc(id)}">${w ? esc(where) + ' ›' : '+ Add'}</button>` : w ? `<span class="tc-swipe-res-in">In the plan: ${esc(where)}</span>` : ''; };
    const list = (ids, f) => `<ul class="tc-swipe-res">${ids.map(id => `<li data-id="${esc(id)}"><span class="tc-swipe-res-name">${esc(BY[id].name)}</span>${f(id)}</li>`).join('')}</ul>`;
    const part = (title, ids, f, none) => ids.length || none ? `<h3 class="tc-swipe-sub">${title}</h3>${ids.length ? list(ids, f) : `<p class="tc-swipe-note">${none}</p>`}` : '';
    const said = id => n.people.some(p => n.ans[p.user_id][id]);
    if (solo) {
      const mine = n.ans[n.me] || {};
      return part('Your picks', n.ids.filter(id => mine[id] === 'y'), add, 'You have not picked a place yet.') + part('Not for you', n.ids.filter(id => mine[id] === 'n'), () => '', '')
        + (n.deck.length ? `<p class="tc-swipe-note">${n.deck.length === 1 ? 'One place' : n.deck.length + ' places'} not answered yet.</p>` : '');
    }
    const some = n.ids.filter(id => n.res.wanted[id].length > 0 && !n.res.matches.includes(id)), nobody = n.ids.filter(id => !n.res.wanted[id].length && said(id)), blank = n.ids.filter(id => !said(id));
    const late = n.people.filter(p => n.res.unanswered[p.user_id] > 0).map(p => esc(nameOf(p)) + ' (' + n.res.unanswered[p.user_id] + ')');
    return part('Everyone wants these', n.res.matches, add, 'No place is wanted by everyone yet.') + part('Some want these', some, who, '') + part('Nobody wants these', nobody, () => '', '') + part('No answers yet', blank, () => '', '')
      + (late.length ? `<p class="tc-swipe-note tc-swipe-late">Still to answer: ${late.join(', ')}.</p>` : '');
  }
  // A sideways drag answers too. The card follows the finger; past 90 px it counts. Up and down still scroll the page.
  function swDrag(card) {
    let x0 = null, dx = 0, pid = null;
    const end = go => { if (x0 === null) return; x0 = null; card.classList.remove('tc-swipe-drag'); if (go && Math.abs(dx) > 90) { swAnswer(card.dataset.id, dx > 0 ? 'y' : 'n', card); return; } card.style.transform = ''; };
    card.addEventListener('pointerdown', e => { if (swBusy || (e.button != null && e.button > 0)) return; x0 = e.clientX; dx = 0; pid = e.pointerId; try { card.setPointerCapture(pid); } catch (x) { } });
    card.addEventListener('pointermove', e => { if (x0 === null || e.pointerId !== pid) return; dx = e.clientX - x0; if (Math.abs(dx) > 6) { card.classList.add('tc-swipe-drag'); card.style.transform = 'translateX(' + dx + 'px) rotate(' + Math.max(-8, Math.min(8, dx / 20)) + 'deg)'; } });
    card.addEventListener('pointerup', e => { if (e.pointerId === pid) end(true); });
    card.addEventListener('pointercancel', () => end(false));
  }
  function bindSwipe() {
    const q = s => viewEl.querySelector(s), on = (s, fn) => { const e = q(s); if (e) e.onclick = fn; };
    on('#swBack', () => { swipeOn = false; render(); });
    viewEl.querySelectorAll('[data-sw]').forEach(b => b.onclick = () => { swTab = b.dataset.sw; swFocus = '[data-sw="' + swTab + '"]'; render(); });
    viewEl.querySelectorAll('[data-swadd]').forEach(b => b.onclick = () => openSheet(b.dataset.swadd));   // the same sheet as "+ Add" in the Catalogue
    on('#swAgain', () => { swState = 'new'; render(); swSync(); });
    on('#swUndo', swUndo);
    const card = q('.tc-swipe-card');
    if (card) { on('.tc-swipe-no', () => swAnswer(card.dataset.id, 'n', card)); on('.tc-swipe-yes', () => swAnswer(card.dataset.id, 'y', card)); swDrag(card); }
    if (swFocus) { const f = q(swFocus) || q('#swSee'); swFocus = ''; if (f) { try { f.focus({ preventScroll: true }); } catch (e) { } } }
  }
  document.addEventListener('keydown', e => {
    if (view !== 'cat' || !swipeOn || swTab !== 'deck' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    const t = e.target, tag = t && t.tagName ? t.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || (t && t.isContentEditable)) return;
    if (!$('modal').hidden || !sheet.hidden || document.querySelector('.acc-veil:not([hidden])')) return;   // a window is open on top
    const card = viewEl.querySelector('.tc-swipe-card'); if (!card) return;
    e.preventDefault(); swAnswer(card.dataset.id, e.key === 'ArrowRight' ? 'y' : 'n', card);
  });
  window.addEventListener('online', () => { Promise.resolve(startSync()).then(syncAll); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncAll(); });
  authListeners.push(startSync);
  render();
  authReady.then(() => { render(); startSync(); });
}

// Start only now, when everything above is defined (a trip saved on the device opens at once).
boot().catch(fail);
})();
