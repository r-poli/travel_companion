/* Travel Companion 1.2: trip guide engine.
   - Trips live in Supabase: created in the app or imported from a backup file.
   - The admin signs in and can do everything. A travel companion opens a personal link, enters a password,
     and can change the day plan and the catalogue of the trips they were added to, and read the bookings.
   - Opened trips are kept on the device, work offline, and sync through Supabase.
   - Everything that comes from the database or from ChatGPT/Claude is escaped before it is shown. */
(function () {
'use strict';
const CFG = window.TRIP_CONFIG || {};
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const md = s => esc(s).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/https?:\/\/[^\s<]+[^\s<.,;:)]/g, u => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
const mdBlock = t => { let h = '', ul = false; String(t || '').split('\n').forEach(l => { const s = l.trim(); if (/^[-•] /.test(s)) { if (!ul) { h += '<ul>'; ul = true; } h += '<li>' + md(s.slice(2)) + '</li>'; } else { if (ul) { h += '</ul>'; ul = false; } if (s) h += '<p>' + md(s) + '</p>'; } }); return h + (ul ? '</ul>' : ''); };
const ls = {
  get(k) { try { const r = localStorage.getItem(k); return r == null ? null : JSON.parse(r); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { } },
  wipe() { try { Object.keys(localStorage).filter(k => /^(tripplan:|trippriv:|tripdata:|tripdirty:|triplist$|lastuid$|adminok$)/.test(k)).forEach(k => localStorage.removeItem(k)); } catch (e) { } }
};
const online = () => navigator.onLine !== false;
// When the guides live beside the route planner, config.js sets planner: "../" (a relative path only).
const HOME = /^(\.\.\/)+$/.test(CFG.planner || '') ? CFG.planner : '';
// Ribbon: everyone gets Explore; Plan needs a personal link or the admin sign-in; Flights is the admin's.
function setSuite(mode, inv) {
  if (!HOME || !$('suite')) return;
  const q = inv ? '?invite=' + encodeURIComponent(inv.token) + '&n=' + encodeURIComponent(inv.name || '') : '';
  $('suite').innerHTML = `<a href="${HOME}${q}#map">Explore</a>${mode ? `<a href="${HOME}${q}#routes">Plan</a>` : ''}<b aria-current="page">Guides</b>${mode === 'admin' ? `<a href="${HOME}flights/">Flights</a>` : ''}`;
  $('suite').hidden = false;
  const logo = document.querySelector('.mast h1 a'); if (logo) logo.setAttribute('href', HOME + q + (q ? '#routes' : '#home'));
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
const COLORS = ['#c0392b', '#b8740f', '#2e8b57', '#2f6fb3', '#7d4fa3', '#0f8a8a', '#a8456e', '#6b7a1f'];
const randomPass = () => { const A = 'abcdefghjkmnpqrstuvwxyz23456789', b = new Uint8Array(8); try { crypto.getRandomValues(b); } catch (e) { for (let i = 0; i < 8; i++) b[i] = Math.random() * 256; } return [...b].map(x => A[x % A.length]).join(''); };

// ---------- Supabase and sign-in ----------
let sb = null, uid = null, email = '', assumed = false, authKnown = false, tripStatus = null, shareMode = false;
const authWaiters = [], authListeners = [];
const authReady = new Promise(r => authWaiters.push(r));
// There is one admin: the account named in the database. Any other sign-in gets nothing.
// adminSure: the server answered. Without an answer (no connection) the device trusts what the server last confirmed here,
// so a trip saved on the phone still opens on a plane; the database itself never relies on this.
let admin = false, adminKnown = false, adminSure = false;
async function checkAdmin() {
  if (!sb || !uid) return;
  let res = null;
  try { const { data, error } = await sb.rpc('is_admin'); if (!error) res = data === true; } catch (x) { }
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
  if (uid) a.innerHTML = `<span>${adminKnown && !admin ? '○ This account has no access to this app' : tripStatus ? esc(tripStatus()) : '● Signed in'} · ${esc(email)}</span><button class="btn sm" id="acctOut">Sign out</button>`;
  else if (assumed) a.innerHTML = '<span>Offline · changes stay on this device until the connection is back.</span>';
  else a.innerHTML = local + '<button class="btn sm" id="acctIn">Sign in</button>';
  const i = $('acctIn'), o = $('acctOut');
  if (i) i.onclick = openAuth;
  if (o) o.onclick = async () => { if (!confirm('Sign out? Private data saved on this device will be removed.')) return; try { await sb.auth.signOut(); } catch (e) { } };
}
function openAuth() { if (!sb) { toast('Sync is not set up'); return; } $('authErr').textContent = ''; $('auth').hidden = false; $('authEmail').focus(); }
$('authCancel').onclick = () => $('auth').hidden = true;
$('auth').addEventListener('click', e => { if (e.target === $('auth')) $('auth').hidden = true; });
$('authForm').onsubmit = async e => {
  e.preventDefault(); const btn = $('authGo'); btn.disabled = true; $('authErr').textContent = '';
  try {
    const { error } = await sb.auth.signInWithPassword({ email: $('authEmail').value.trim(), password: $('authPass').value });
    if (error) $('authErr').textContent = 'Sign-in failed: check email and password.';
    else { $('authPass').value = ''; $('auth').hidden = true; }
  } catch (err) { $('authErr').textContent = 'Sign-in failed: are you offline?'; }
  btn.disabled = false;
};

// ---------- start ----------
const BACK = '<a href="./">‹ All trips</a>';
function showApp(crumb) { $('app').hidden = false; $('crumb').innerHTML = crumb || ''; }
function fail(e) { showApp(shareMode ? '' : BACK); $('tabs').innerHTML = ''; $('view').innerHTML = `<div class="warnbox">${esc(e && e.message || e)}</div>`; }
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register((HOME || '') + 'sw.js').catch(() => { });
initSupabase();

async function boot() {
  const p = new URLSearchParams(location.search), q = p.get('trip'), comp = p.get('p');
  if (comp) return openCompanion(comp, q);
  if (p.has('new')) return wizard();
  if (!q) return home();
  return openDbTrip(q);
}
async function openDbTrip(id) {
  if (!/^[a-z0-9][a-z0-9-]{2,49}$/.test(id)) throw new Error('Trip not found.');
  const cached = ls.get('tripdata:' + id);
  if (cached && cached.id === id) return start(cached, null);
  showApp(BACK); $('view').innerHTML = '<div class="empty">Loading…</div>'; renderAcct();
  await adminReady;
  if (!admin) { $('view').innerHTML = `<div class="info"><h3>Private trip</h3><p>Sign in to open this trip.</p><p><button class="btn primary" id="needLogin">Sign in</button></p></div>`; $('needLogin').onclick = openAuth; return; }
  const { data, error } = await sb.from('trips').select('data').eq('id', id).maybeSingle();
  if (error || !data) throw new Error('Trip not found, or this account has no access to it.');
  ls.set('tripdata:' + id, data.data); start(data.data, null);
}
async function openCompanion(token, tripId) {
  shareMode = true; showApp(''); $('tabs').innerHTML = ''; renderAcct();
  if (!/^[A-Za-z0-9]{4,20}$/.test(token)) throw new Error('This link is not valid. Check that you copied all of it.');
  if (tripId && !/^[a-z0-9][a-z0-9-]{2,49}$/.test(tripId)) throw new Error('Trip not found.');
  if (!sb) throw new Error('The guides need the database connection.');
  const key = 'comp:' + token, saved = ls.get(key) || {};
  const call = async (fn, args) => { const { data, error } = await sb.rpc(fn, args); if (error) throw new Error(/locked/.test(error.message || '') ? 'locked' : /not found/.test(error.message || '') ? 'gone' : /not on this trip/.test(error.message || '') ? 'off' : 'net'); return data; };
  const remember = (pass, name, extra) => ls.set(key, Object.assign({}, ls.get(key) || {}, { pass, name }, extra || {}));
  const list = (pass, d) => {
    remember(pass, d.name, { trips: d.trips }); setSuite('companion', { token, name: d.name }); document.title = 'Trip guides';
    $('crumb').innerHTML = `<b class="brand">Trip guides</b><span class="when">for ${esc(d.name || 'you')}</span>`;
    $('view').innerHTML = (d.trips || []).length ? `<div class="ov">${d.trips.map(t => `<a class="ovc" href="?p=${encodeURIComponent(token)}&trip=${encodeURIComponent(t.id)}"><span class="arrow">›</span><div class="d">${esc(t.dates || '')}</div><h2>${esc(t.title || t.id)}</h2></a>`).join('')}</div>` : '<div class="empty">No trip is shared with you at the moment.</div>';
    renderAcct();
  };
  const trip = (pass, name, d) => { ls.set(key + ':' + tripId, d); setSuite('companion', { token, name }); start(d.trip, { token, pass, name: name || '', days: d.days, priv: d.private || {} }); };
  const go = async pass => {
    if (!tripId) { const d = await call('companion_open', { p_token: token, p_pass: pass }); if (!d) return false; list(pass, d); return true; }
    const d = await call('companion_trip', { p_token: token, p_pass: pass, p_trip: tripId }); if (!d) return false;
    if (!d.trip) throw new Error('off');
    remember(pass, d.name); trip(pass, d.name, d); return true;
  };
  const offline = () => { if (!tripId) { if (saved.trips) { list(saved.pass, { name: saved.name, trips: saved.trips }); return true; } return false; } const d = ls.get(key + ':' + tripId); if (d && d.trip) { trip(saved.pass, saved.name, d); return true; } return false; };
  if (saved.pass) {
    if (!online()) { if (offline()) return; }
    else {
      // Access ended (removed from the trip, password changed, link deleted or locked): drop the copy kept on this device.
      const forget = all => { try { Object.keys(localStorage).filter(k => all ? k === key || k.startsWith(key + ':') : k === key + ':' + tripId).forEach(k => localStorage.removeItem(k)); } catch (e) { } };
      try { if (await go(saved.pass)) return; forget(true); }
      catch (x) { if (x.message === 'net' && offline()) return; if (x.message === 'off') { forget(false); throw new Error('This trip is no longer shared with you.'); } if (x.message !== 'net') forget(true); }
    }
  }
  $('crumb').innerHTML = '<b class="brand">Trip guides</b>';
  $('view').innerHTML = `<form class="info" id="shForm"><h3>Your trip guides</h3><p>Enter the password you were sent with your link.</p><label class="fld">Password<input id="shPass" type="password" autocomplete="off" required></label><p class="err" id="shErr" role="alert"></p><button class="btn primary" type="submit" id="shGo">Open</button></form>`;
  $('shForm').onsubmit = async ev => {
    ev.preventDefault(); const pass = $('shPass').value; $('shErr').textContent = ''; $('shGo').disabled = true;
    try { if (await go(pass)) return; $('shErr').textContent = 'Wrong password.'; }
    catch (x) { $('shErr').textContent = x.message === 'locked' ? 'Too many wrong passwords: this link is locked. Ask for a new password.' : x.message === 'gone' ? 'This link has no guides. Ask the person who sent it.' : x.message === 'off' ? 'This trip is no longer shared with you.' : 'Could not reach the server. Are you offline?'; }
    $('shGo').disabled = false;
  };
}
// Admin: bring in a trip from a backup file (also how Roma moved from the repository into the database).
async function importTrip(file, done) {
  try {
    const o = JSON.parse(await file.text());
    if (!o || o.format !== 'trip-v1' || !o.trip || !/^[a-z0-9][a-z0-9-]{2,49}$/.test(o.trip.id || '') || !Array.isArray(o.trip.catalog) || !Array.isArray(o.trip.days)) { toast('This is not a trip file'); return; }
    const id = o.trip.id, ex = await sb.from('trips').select('id').eq('id', id).maybeSingle();
    if (ex.data) { toast('This trip is already here. Delete it first to import it again.'); return; }
    if (!confirm('Import the trip "' + (o.trip.title || id) + '" with ' + o.trip.catalog.length + ' places?')) return;
    const r = await sb.from('trips').insert({ id, data: Object.assign({}, o.trip, { db: true }) });
    if (r.error) { toast(/42P01|PGRST205/.test(r.error.code || '') ? 'The database is not up to date: run setup.sql again' : 'Import failed (' + (r.error.code || 'error') + ')'); return; }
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
  document.title = 'Trip guides';
  showApp('<b class="brand">Trip guides</b>'); $('tabs').innerHTML = '';
  let manage = false;
  const draw = () => {
    if (!admin && (adminKnown || !ls.get('lastuid'))) {
      $('view').innerHTML = adminKnown || !sb ? `<div class="info"><h3>Private section</h3><p>Trip guides are private. If you were sent a personal link, open that link instead.</p>${sb && !uid ? '<p><button class="btn primary" id="needLogin">Admin sign-in</button></p>' : ''}</div>` : '<div class="empty">Loading…</div>';
      if ($('needLogin')) $('needLogin').onclick = openAuth; renderAcct(); return;
    }
    const mine = (ls.get('triplist') || []).map(t => Object.assign({}, t, { db: true, arch: t.archived === true || t.archived === 'true' }));
    const all = mine, live = all.filter(t => !t.arch), arch = all.filter(t => t.arch);
    const cardT = t => `<div class="tripcard"><a class="ovc" href="?trip=${encodeURIComponent(t.id)}"><span class="arrow">›</span><div class="d">${esc(t.dates || '')}</div><h2>${esc(t.title || t.id)}</h2></a>${manage ? `<div class="linkrow"><button class="btn sm" data-arch="${esc(t.id)}">${t.arch ? 'Restore' : 'Archive'}</button><button class="btn sm" data-del="${esc(t.id)}">Delete</button></div>` : ''}</div>`;
    $('view').innerHTML = `<div class="ov">${live.map(cardT).join('')}</div>${!live.length ? '<div class="empty">No trips yet.</div>' : ''}
      <p class="linkrow" style="margin-top:16px"><button class="btn primary" id="newTrip">+ New trip</button><button class="btn" id="impTrip">Import a trip from a file</button><input type="file" id="impFile" accept=".json,application/json" hidden>${all.length ? `<button class="btn" id="manage">${manage ? 'Done' : 'Archive or delete'}</button>` : ''}</p>
      ${arch.length ? `<details class="dnote"${manage ? ' open' : ''}><summary>Archived (${arch.length})</summary><div class="ov" style="margin-top:8px">${arch.map(cardT).join('')}</div></details>` : ''}`;
    $('newTrip').onclick = () => { if (!sb) toast('Creating trips needs sync to be set up (config.js)'); else if (!uid) openAuth(); else location.href = '?new=1'; };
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
        if (error || chk.data) { toast('Only the admin can delete a trip'); return; }
        ['tripdata:', 'tripplan:', 'trippriv:'].forEach(k => ls.del(k + t.id)); toast('Trip deleted'); refresh();
      } catch (x) { toast('You need a connection'); }
    });
    renderAcct();
  };
  async function refresh() {
    try {
      const { data, error } = await sb.from('trips').select('id, title:data->>title, dates:data->>dates, archived:data->>archived').order('created_at', { ascending: false });
      if (!error && data) ls.set('triplist', data);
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
function promptCatalog(f, days) {
  const n = Math.max(12, Math.min(28, 10 + 4 * days.length));
  return `You are an expert travel guide. Prepare the catalogue of places for a trip to ${f.city}.
Dates: ${days.map(d => WDL[pDate(d.date).getDay()] + ' ' + pDate(d.date).getDate() + ' ' + MON[pDate(d.date).getMonth()]).join(', ')} ${pDate(days[0].date).getFullYear()}.
Staying in: ${f.stay || 'the centre'}.
Travellers and interests: ${f.who || 'adults, general interests'}.${f.road ? '\nTrip type: a road trip by car, sleeping in different places along the way.' : ''}

Exact structure of the answer:
{"base":{"lat":0.0000,"lon":0.0000},${f.road ? '"stays":[{"name":"town or area where we sleep","lat":0.0000,"lon":0.0000,"nights":2}],' : ''}"sunset":"HH:MM","categories":{"key":"Label"},"places":[${SCHEMA_PLACE}],"transport":"text"}

- "base": the coordinates of the area where we are staying${f.road ? ' on the first night' : ''}.${f.road ? '\n- "stays": the places where we sleep, in travel order, with the nights in each; the nights must add up to ' + Math.max(1, days.length - 1) + '. Spread the places to visit along the whole route, near these stays and between them.' : ''}
- "sunset": the time of sunset on those dates.
- "categories": 4 to 6 categories that suit the city, with short lowercase keys without spaces.
- "places": ${n} places, from the most important to the lesser known, mixing museums, walks, viewpoints, food and places that suit the travellers described.
- "transport": 5 to 8 sentences on getting around: tickets, the airport link, useful lines.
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
const CHECK_DEFAULT = ['Book annual leave', 'Flight', 'High level itinerary', 'Visa requirements', 'Hotels', 'Detailed itinerary', 'Local transportation (book where needed)', 'Offline maps with hotels', 'Travel insurance', 'Covid requirements'];
function saneChecklist(a) {
  if (!Array.isArray(a)) return CHECK_DEFAULT.map((t, i) => ({ id: 'c' + (i + 1), text: t, done: false }));
  const ids = new Set();
  return a.slice(0, 40).map((x, i) => {
    const text = str(x && x.text, 120).trim(); if (!text) return null;
    let id = /^[a-z0-9]{1,12}$/.test(String(x && x.id || '')) ? String(x.id) : 'c' + (i + 1); while (ids.has(id)) id = 'c' + Math.random().toString(36).slice(2, 8); ids.add(id);
    return { id, text, done: x.done === true };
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
    days.push({ k: 'd' + (i + 1), date: iso(d), label: WD[d.getDay()] + ' ' + d.getDate(), title: '', note: '', rain: '', slots: n > 1 && i === 0 && arrivePm ? ['pm'] : n > 1 && i === n - 1 && leaveAm ? ['am'] : ['am', 'pm'] });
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
    <div class="two"><label class="fld">First day<input type="date" id="wStart"></label><label class="fld">Number of days<input type="number" id="wDays" min="1" max="14" value="4" inputmode="numeric"></label></div>
    <p class="hint" id="wMonth"></p>
    <label class="chk"><input type="checkbox" id="wArr" checked> I arrive in the afternoon of the first day</label>
    <label class="chk"><input type="checkbox" id="wDep" checked> I leave around midday on the last day</label>
    <label class="chk"><input type="checkbox" id="wRoad"> Road trip: several places to stay, moving by car</label>
    <label class="fld">Where I am staying (the neighbourhood is enough)<input id="wStay" maxlength="80" placeholder="Alfama"></label>
    <label class="fld">Who is travelling and what you like<textarea class="ta" id="wWho" rows="3" maxlength="400" placeholder="Two adults and a 2-year-old in a stroller. Art, food, parks."></textarea></label>
    <label class="fld">Language of the guide texts<select id="wLang"><option>English</option><option>Italian</option></select></label>
    <p class="err" id="wErr1" role="alert"></p>
    <button class="btn primary" id="wMake">Next</button>
  </div>
  <div class="info" id="wStep2" hidden><h3>2 · The catalogue of places</h3><div id="wAi"></div></div>`;
  // Arriving from the route planner: name, city, length and month are passed in the address.
  const pre = new URLSearchParams(location.search), pd = Math.round(num(pre.get('days'), 0)), pm = Math.round(num(pre.get('month'), -1));
  if (pre.get('name')) $('wName').value = pre.get('name').slice(0, 40);
  if (pre.get('city')) $('wCity').value = pre.get('city').slice(0, 60);
  if (pd >= 1) $('wDays').value = Math.min(14, pd);
  if (pm >= 0 && pm <= 11) $('wMonth').textContent = 'Month chosen in the planner: ' + MON[pm] + '.';
  let form = null, days = null;
  $('wMake').onclick = () => {
    const f = { name: $('wName').value.trim(), city: $('wCity').value.trim(), start: $('wStart').value, n: Math.round(num($('wDays').value, 0)), stay: $('wStay').value.trim(), who: $('wWho').value.trim(), road: $('wRoad').checked, lang: $('wLang').value === 'Italian' ? 'Italian' : 'English' };
    if (!f.city) f.city = f.name;
    $('wErr1').textContent = !f.name ? 'Give the trip a name.' : !pDate(f.start) ? 'Choose the first day.' : !(f.n >= 1 && f.n <= 14) ? 'The number of days goes from 1 to 14.' : '';
    if ($('wErr1').textContent) return;
    form = f; days = buildDays(f.start, f.n, $('wArr').checked, $('wDep').checked);
    $('wAi').innerHTML = aiBox('w', promptCatalog(f, days), 'Create the trip'); $('wStep2').hidden = false;
    $('wC').onclick = () => copyText($('wP').value, $('wP'));
    $('wX').onclick = () => { location.href = './'; };
    $('wG').onclick = create;
    $('wStep2').scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  async function create() {
    const btn = $('wG'), err = $('wE'); err.textContent = '';
    let T, partial = false;
    try {
      const o = parseAi($('wJ').value), categories = {};
      Object.entries(o.categories && typeof o.categories === 'object' ? o.categories : {}).slice(0, 10).forEach(([k, v]) => { const s = slug(k); if (s) categories[s] = str(v, 30); });
      const { out, dropped } = cleanPlaces(o.places, days, categories, new Set());
      if (out.length < 3) throw new Error('I found only ' + out.length + ' valid places in the answer. Ask for the complete JSON again.');
      const blat = num(o.base && o.base.lat, NaN), blon = num(o.base && o.base.lon, NaN);
      const base = Math.abs(blat) <= 90 && Math.abs(blon) <= 180 && !(blat === 0 && blon === 0) ? [+blat.toFixed(4), +blon.toFixed(4)] : [out[0].lat, out[0].lon];
      const stays = [];
      if (form.road) (Array.isArray(o.stays) ? o.stays : []).slice(0, 14).forEach(x => {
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
        mode: form.road ? 'road' : 'city', stays: stays.map(x => ({ id: x.id, name: x.name, lat: x.lat, lon: x.lon }))
      };
      partial = !!o.partial;
      if (partial) toast('The answer was cut off: recovered ' + out.length + ' places');
      else if (dropped) toast(dropped + ' places skipped: no coordinates');
    } catch (e) { err.textContent = e.message; return; }
    btn.disabled = true;
    try {
      const { error } = await sb.from('trips').insert({ id: T.id, data: T });
      if (error) { err.textContent = error.code === '42501' ? 'This account cannot create trips: only the admin can.' : error.code === '42P01' || error.code === 'PGRST205' ? 'The database is not up to date: run setup.sql again in Supabase.' : 'Could not create the trip (' + (error.code || 'error') + ').'; btn.disabled = false; return; }
      ls.set('tripdata:' + T.id, T); setTimeout(() => { location.href = '?trip=' + encodeURIComponent(T.id); }, partial ? 1500 : 0);   // leave the notice readable
    } catch (e) { err.textContent = 'Could not create the trip: are you offline?'; btn.disabled = false; }
  }
}

// ---------- one trip ----------
function start(T, SH) {
  let CAT, BY, DAYS, CAP, PACE, G, PH, SUN, S, FILTERS, BASE, SECTIONS, ROAD, MOVE;
  const ACC = '#B33A2A';   // one colour for every day: the Guides red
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
    SECTIONS = T.transport ? [{ id: 'mov', label: T.transportLabel || 'Getting around', html: `<div class="info">${mdBlock(T.transport)}</div><p class="asof">Text written by an AI assistant: check times and prices before you travel.</p>` }] : [];
    DAYS.forEach(d => document.documentElement.style.setProperty('--d' + d.k, 'var(--accent)'));
    applyPriv(); document.title = T.title || 'Trip';
  }
  function applyPriv() { const s0 = (T.stays || [])[0]; BASE = priv && Array.isArray(priv.base) && priv.base.length === 2 ? priv.base : s0 ? [s0.lat, s0.lon] : T.base; }
  const gpar = p => md(p);   // text from the database is always shown as text, with **bold** only
  derive();
  const pc = SH && !ls.get('tripdirty:plan:' + T.id) ? SH.days : ls.get('tripplan:' + T.id); plan = normalize(pc && pc.days ? pc : { days: pc });

  // header
  $('app').hidden = false;
  const crumb = () => { $('crumb').innerHTML = `${SH ? `<a href="?p=${encodeURIComponent(SH.token)}">‹ All trips</a>` : BACK}<b class="brand">${esc(T.title || '')}</b><span class="when">${esc(T.dates || '')}${SH ? ' · shared with ' + esc(SH.name || 'you') : ''}</span>`; };
  crumb();

  // ---------- state ----------
  let view = 'itin', curDay = null, filter = 'all', mapDay = 'all', lmap = null, people = null, suggest = randomPass();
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
    if (suns.length > 1) out.push(`Two sunset stops in the same afternoon (${suns.map(id => BY[id].name).join(' and ')}): the sun sets only once${SUN ? ', at about ' + SUN : ''}. Keep one for sunset and do the other earlier.`);
    d.slots.forEach(s => { const h = hours(plan.days[d.k][s]); if (h > CAP[s] + 0.5) out.push(`${s === 'am' ? 'Morning' : 'Afternoon'} is full: ${fmtH(h)} of about ${fmtH(CAP[s])}. ${s === 'pm' ? S.pmFull : S.amFull}`); });
    dayIds(d).forEach(id => { if ((BY[id].closed || []).includes(d.k)) out.push(`${BY[id].name} is closed on ${d.label}.`); });
    return out;
  }
  function emptyPlan() { const p = { days: {} }; DAYS.forEach(d => { p.days[d.k] = {}; d.slots.forEach(s => p.days[d.k][s] = []); }); return p; }
  function normalize(p) { const n = emptyPlan(), seenIds = new Set(); if (p && p.days) for (const d of DAYS) for (const s of d.slots) { const arr = p.days[d.k] && p.days[d.k][s]; if (Array.isArray(arr)) n.days[d.k][s] = arr.filter(id => BY[id] && !seenIds.has(id) && seenIds.add(id)); } return n; }
  function whereIs(id) { for (const d of DAYS) for (const s of d.slots) { const i = plan.days[d.k][s].indexOf(id); if (i >= 0) return { day: d.k, slot: s, i }; } return null; }
  const planCount = () => DAYS.reduce((a, d) => a + dayIds(d).length, 0);
  const ll = c => c.lat + ',' + c.lon;
  const gmDir = c => `https://www.google.com/maps/dir/?api=1&destination=${ll(c)}&travelmode=walking`;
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
  const sunTag = () => `sunset ☼${SUN ? ' ~' + esc(SUN) : ''}`;
  const canEdit = () => SH ? true : !!(admin || assumed);     // places: the admin and travel companions
  const canPriv = () => SH ? true : !!(uid ? member : assumed);        // see bookings
  const canBook = () => !SH && canPriv();                             // change bookings

  // ---------- render ----------
  const tabsEl = $('tabs'), viewEl = $('view');
  function tabList() {
    const t = [['itin', `Itinerary <span class="cnt">${planCount()}</span>`], ['map', 'Map'], ['guide', 'Guide'], ['cat', 'Catalogue']];
    if (SH || sb || assumed) t.push(['book', 'Bookings']);
    if (Array.isArray(T.checklist) || (!SH && (admin || assumed))) t.push(['check', 'Checklist']);
    if (Object.keys(sanePractical(T.practical)).length || (!SH && (admin || assumed))) t.push(['info', 'Good to know']);
    SECTIONS.forEach(s => t.push([s.id, esc(s.label)]));
    if (!SH && (admin || assumed)) t.push(['set', 'Trip ⚙']);
    return t;
  }
  function render() {
    if (lmap) { try { lmap.remove(); } catch (e) { } lmap = null; }
    const tl = tabList(); if (!tl.find(x => x[0] === view)) view = 'itin';
    tabsEl.innerHTML = tl.map(([v, label]) => `<button class="tab" role="tab" aria-selected="${view === v}" data-v="${esc(v)}">${label}</button>`).join('');
    tabsEl.querySelectorAll('.tab').forEach(b => b.onclick = () => { view = b.dataset.v; if (view === 'itin') curDay = null; render(); window.scrollTo({ top: 0 }); });
    const sec = SECTIONS.find(s => s.id === view);
    viewEl.innerHTML = sec ? sec.html : view === 'cat' ? renderCat() : view === 'map' ? renderMap() : view === 'guide' ? renderGuide() : view === 'book' ? renderBook() : view === 'check' ? renderCheck() : view === 'info' ? renderInfo() : view === 'set' ? renderSettings() : (curDay && DAYS.find(d => d.k === curDay) ? renderDay(DAYS.find(d => d.k === curDay)) : renderOverview());
    bind(); mountMap(); renderAcct();
  }
  function renderOverview() {
    if (!CAT.length) return '<div class="empty">The catalogue is empty. Add places from the Catalogue tab.</div>';
    return (planCount() === 0 ? '<p><button class="btn primary" id="useDraft">Suggest an itinerary</button> <span class="hint">A first draft that you can then change.</span></p>' : '') + `<div class="ov">` + DAYS.map(d => {
      const ids = dayIds(d), { tot } = dayLegs(d), h = hours(ids), iss = dayIssues(d).length, pm = plan.days[d.k].pm || [], st = stayOf(d.stay);
      return `<button class="ovc" data-day="${esc(d.k)}" style="--c:var(--d${esc(d.k)})"><span class="arrow">›</span><div class="d">${esc(d.label)}</div>${d.title ? `<h2>${esc(d.title)}</h2>` : ''}
      <p class="stops">${ids.length ? ids.map(id => `${BY[id].sunset && pm.includes(id) ? '<span style="color:var(--warn)">☼</span> ' : ''}${esc(BY[id].name)}`).join(' · ') : '<span style="color:var(--muted)">Free day: choose the stops from the Catalogue</span>'}</p>
      <div class="stats"><span><b>${ids.length}</b> stops</span><span><b>${fmtH(h)}</b> of visits</span><span><b>${tot > 0 ? fmtKm(tot) : '—'}</b> ${MOVE}</span>${st ? `<span>🏠 ${esc(st.name)}</span>` : ''}${iss ? `<span style="color:var(--warn)">⚠ ${iss}</span>` : ''}</div></button>`;
    }).join('') + `</div>`;
  }
  const starsHtml = n => `<span class="stars" title="${n} out of 5">${'★'.repeat(n)}<span class="off">${'★'.repeat(5 - n)}</span></span>`;
  function card(c, opts) {
    const id = c.id, w = whereIs(id), d = w && DAYS.find(x => x.k === w.day), closed = c.closed || [];
    const closedHere = opts.day && closed.includes(opts.day);
    const [sd, ss] = (c.suggest || '').split('/');
    const isOpen = open.has(id);
    const cc = opts.day ? `var(--d${esc(opts.day)})` : (w ? `var(--d${esc(w.day)})` : 'var(--line)');
    const sunset = c.sunset && opts.slot === 'pm';
    return `<div class="card ${w && !opts.day ? 'placed' : ''} ${sunset ? 'sunset' : ''}" data-id="${esc(id)}" style="--c:${cc}">
      <h3>${esc(c.name)} ${starsHtml(c.stars)}</h3>
      <div class="actions">${opts.day
        ? `<div style="display:flex;gap:4px"><button class="btn sm" data-act="up" title="Move up">↑</button><button class="btn sm" data-act="down" title="Move down">↓</button><button class="btn sm" data-act="move">Move</button><button class="btn sm" data-act="rm" title="Remove">✕</button></div>`
        : (w ? `<button class="btn sm" data-act="move">${esc(d.label)} ${slotName(w.slot)} ›</button>` : `<button class="btn sm primary" data-act="add">+ Add</button>`)}</div>
      <div class="meta"><span>${esc(c.area)}</span><span>${fmtH(c.hours)}</span>${c.visit ? `<span class="tag ${c.indoor ? 'in' : ''}">${esc(c.visit)}</span>` : ''}<span class="price">${esc(c.price)}</span>${c.kid === 2 ? `<span class="tag kid">${esc(S.kid)}</span>` : ''}${c.sunset ? `<span class="tag sun">${sunTag()}</span>` : ''}${closedHere ? '<span class="tag closed">closed on this day</span>' : ''}${!opts.day && closed.length ? `<span class="tag">closed: ${esc(closed.map(dayLabel).join(', '))}</span>` : ''}</div>
      <p class="why">${esc(c.tip)}${sd && !w ? ` <span class="sugg" style="--c:var(--d${esc(sd)})">Suggested: <b>${esc(dayLabel(sd))} ${slotName(ss)}</b></span>` : ''}</p>
      ${isOpen ? `<div class="desc"><p>${esc(c.desc)}</p><p style="color:var(--muted)">${esc(c.times)}</p><div class="links"><button data-act="guide">Read the guide${G[id] ? ' (' + esc(G[id].lettura) + ')' : ''} →</button><a href="${photoUrl(c)}" target="_blank" rel="noopener">Photos ↗</a><a href="${wikiUrl(c)}" target="_blank" rel="noopener">Wikipedia ↗</a><a href="${gmPin(c)}" target="_blank" rel="noopener">Google Maps ↗</a>${canEdit() ? '<button data-act="edit">Edit ✎</button>' : ''}</div></div>` : ''}
      <button class="more" data-act="more">${isOpen ? 'Less ▴' : 'More ▾'}</button>
    </div>`;
  }
  function renderCat() {
    const items = CAT.filter(c => filter === 'all' || (filter === 'indoor' ? c.indoor : filter === 'top' ? c.stars === 5 : filter === 'free' ? c.free : filter === 'sunset' ? c.sunset : c.cat === filter)).slice().sort((a, b) => b.stars - a.stars);
    return `<div class="filters">${Object.entries(FILTERS).map(([k, v]) => `<button class="chip" aria-pressed="${filter === k}" data-f="${esc(k)}">${esc(v)}</button>`).join('')}</div>
     ${canEdit() ? '<p><button class="btn sm" id="addPlace">+ Add a place</button> <button class="btn sm" id="morePlaces">More places with AI</button></p>' : ''}
     <div class="list">${items.map(c => card(c, {})).join('') || '<div class="empty">No places match this filter.</div>'}</div>`;
  }
  function renderDay(d) {
    const all = dayIds(d), maps = routeUrl(d), { legs, tot, back } = dayLegs(d), st0 = startStay(d), st1 = stayOf(d.stay);
    let html = `<div class="daypick">${DAYS.map(x => `<button class="tab" data-pick="${esc(x.k)}" aria-selected="${x.k === d.k}" style="--c:var(--d${esc(x.k)})"><span class="dot"></span>${esc(x.label)}</button>`).join('')}</div>`;
    html += `<div class="dayhead"><p><b style="color:var(--d${esc(d.k)})">${esc(d.title || d.label)}</b></p></div>`;
    if (st1) html += `<p class="stayline">${st0 && st0.id !== st1.id ? '🚗 ' + esc(st0.name) + ' → ' + esc(st1.name) : '🏠 ' + esc(st1.name)}</p>`;
    if (d.note || d.rain) html += `<details class="dnote"><summary>Notes for the day${d.rain ? ' and rain plan' : ''}</summary>${d.note ? `<p>${esc(d.note)}</p>` : ''}${d.rain ? `<p>☔ <b>If it rains:</b> ${esc(d.rain)}</p>` : ''}</details>`;
    if (all.length || back > 0) html += `<div class="dmap"><div id="daymap" class="lmap day"></div></div><div class="dstats"><span><b>${fmtKm(tot)}</b> ${MOVE} in all · <b>${fmtMin(tot)}</b> ${ROAD ? 'driving' : esc(S.walkWith)}</span><span><b>${fmtH(hours(all))}</b> of visits</span><a class="btn sm" href="${maps}" target="_blank" rel="noopener">Route in Google Maps ↗</a></div>`;
    dayIssues(d).forEach(w => { html += `<div class="warnbox">⚠ ${esc(w)}</div>`; });
    let li = 0;
    d.slots.forEach(s => {
      const ids = plan.days[d.k][s], h = hours(ids);
      html += `<div class="slot"><h2>${s === 'am' ? 'Morning' : 'Afternoon and evening'}</h2><span class="budget ${h > CAP[s] ? 'over' : ''}">${fmtH(h)} of ~${fmtH(CAP[s])}</span></div>`;
      if (ids.length) { html += `<div class="list" data-slot="${s}">`; ids.forEach(id => { const dkm = legs[li++]; html += `<div class="leg ${!ROAD && dkm > 2 ? 'far' : ''}">${li === 1 ? esc(st0 ? 'from ' + st0.name : S.fromBase) : ''} ${fmtKm(dkm)} · ${fmtMin(dkm)} ${MOVE}${!ROAD && dkm > 2 ? ' · ' + esc(S.longLeg) : ''}</div>` + card(BY[id], { day: d.k, slot: s }); }); html += `</div>`; }
      else html += `<div class="empty">Nothing yet. <button class="linkbtn" data-goto="cat">Choose from the Catalogue</button></div>`;
      if (s === 'am' && d.slots.length > 1 && S.nap) html += `<p class="nap">${esc(S.nap)}</p>`;
    });
    if (st1 && back > 0) html += `<div class="leg">to ${esc(st1.name)}: ${fmtKm(back)} · ${fmtMin(back)} ${MOVE}</div>`;
    return html;
  }
  // ---------- guide ----------
  function gstop(id, n, col) {
    const c = BY[id], g = G[id], isOpen = gopen.has(id);
    const facts = [c.times, c.price, c.visit].filter(Boolean).map(esc).join(' · ') + (c.sunset ? ' · <span style="color:var(--warn)">sunset ☼</span>' : '') + (c.kid === 2 ? ` · <span style="color:var(--accent)">${esc(S.kid)}</span>` : '');
    let body = '';
    if (isOpen) {
      body = `<div class="gbody"><p class="facts">${facts}</p><p>${esc(c.desc)}</p>` + (g && Array.isArray(g.sezioni) ? g.sezioni.map(s => `<h4>${esc(s.t)}</h4>${(s.p || []).map(p => `<p>${gpar(p)}</p>`).join('')}`).join('') : `<p style="color:var(--muted)">No long read for this place yet.${canEdit() && !SH ? ' You can add one from the Trip tab.' : ''}</p>`) +
        (Array.isArray(PH[id]) ? `<h4>📷 Photo tips</h4>${PH[id].map(p => `<p>${esc(p)}</p>`).join('')}` : '') +
        `<div class="links"><a href="${gmDir(c)}" target="_blank" rel="noopener">Walking directions ↗</a><a href="${wikiUrl(c)}" target="_blank" rel="noopener">Wikipedia ↗</a><a href="${photoUrl(c)}" target="_blank" rel="noopener">Photos ↗</a></div></div>`;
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
    return `<div class="filters">${chips}</div><div class="mapbox"><div id="ovmap" class="lmap"></div></div><p><button class="btn sm" id="locate">📍 Where am I</button></p><p class="note">Tap a pin to see its name and add or move it. Numbers are the order within the day; small dots are places not in the plan; the star is where you stay.</p>`;
  }
  const pin = (label, color, cls) => window.L.divIcon({ className: '', html: `<span class="pin ${cls || ''}" style="background:${esc(color)}">${esc(label)}</span>`, iconSize: [26, 26], iconAnchor: [13, 13] });
  function baseMap(el, opts, homes) {
    const L = window.L, m = L.map(el, Object.assign({ zoomControl: true, attributionControl: true }, opts));
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, crossOrigin: true, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(m);
    (homes && homes.length ? homes : [[BASE, S.base]]).forEach(([at, label]) => L.marker(at, { icon: pin('★', '#101D30', 'home'), zIndexOffset: 500 }).addTo(m).bindTooltip(label));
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
        L.polyline(line, { color: ACC, weight: 3, dashArray: '5 7', opacity: .85 }).addTo(lmap);
        ids.forEach((id, i) => { const c = BY[id]; L.marker([c.lat, c.lon], { icon: pin(i + 1, c.sunset && pm.includes(id) ? '#e0a233' : ACC) }).addTo(lmap).bindTooltip(c.name); });
        lmap.fitBounds(L.latLngBounds(line).pad(0.18), { maxZoom: 16 });
      } else {
        const homes = (T.stays || []).map(s => [[s.lat, s.lon], s.name]);
        lmap = baseMap(ov, {}, homes);
        const planned = homes.map(h => h[0]);
        CAT.forEach(c => { const w = whereIs(c.id); if (w && (mapDay === 'all' || w.day === mapDay)) return; L.marker([c.lat, c.lon], { icon: pin('', '#fff', 'dim') }).addTo(lmap).on('click', () => pinPopup(c)); });
        DAYS.filter(d => mapDay === 'all' || d.k === mapDay).forEach(d => {
          const ids = dayIds(d), pts = ids.map(id => [BY[id].lat, BY[id].lon]);
          if (pts.length > 1) L.polyline(pts, { color: ACC, weight: 2.5, dashArray: '4 6', opacity: .8 }).addTo(lmap);
          ids.forEach((id, i) => { const c = BY[id]; planned.push([c.lat, c.lon]); L.marker([c.lat, c.lon], { icon: pin(i + 1, ACC), zIndexOffset: 200 }).addTo(lmap).bindTooltip(d.label + ' · ' + c.name).on('click', () => pinPopup(c)); });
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
    const b = document.createElement('button'); b.className = 'btn sm primary'; b.textContent = w ? 'Move' : '+ Add'; b.onclick = () => openSheet(c.id); box.appendChild(b);
    window.L.popup({ offset: [0, -8] }).setLatLng([c.lat, c.lon]).setContent(box).openOn(lmap);
  }
  // ---------- bookings ----------
  const BT = { volo: '✈ Flight', treno: '🚆 Train', bus: '🚌 Bus', alloggio: '🏠 Stay', auto: '🚗 Car', ristorante: '🍽 Restaurant', biglietto: '🎟 Ticket', altro: '📌 Other' };
  function renderBook() {
    if (!canPriv()) return `<div class="info"><h3>Private section</h3><p>Bookings, travel times and where you stay are visible only to the people on this trip.</p>${uid ? '<p style="color:var(--muted)">This account has no access to this trip.</p>' : sb ? '<p><button class="btn primary" id="lockLogin">Sign in</button></p>' : ''}</div>`;
    const edit = canBook();
    const B = (Array.isArray(priv.bookings) ? priv.bookings : []).slice().sort((a, b) => ((a.date || '9999') + (a.start || '')).localeCompare((b.date || '9999') + (b.start || '')));
    let html = `<p class="sub">Flights, trains, where you stay and anything with a time or a code. Visible only to the people on this trip.</p>${edit ? '<p><button class="btn primary" id="addBook">+ Add booking</button></p>' : ''}`, last = null;
    if (!B.length) html += '<div class="empty">No bookings yet.</div>';
    html += '<div class="trip">';
    B.forEach(b => {
      if (b.date !== last) { last = b.date; html += `<h3 class="bdate">${esc(longDate(b.date))}</h3>`; }
      html += `<div class="tleg" style="--c:var(--accent)"><div class="tt">${esc(b.start || '')}<span>${esc(b.end || '')}</span></div><div><h3>${esc((BT[b.type] || BT.altro).split(' ')[0])} ${esc(b.title || (BT[b.type] || BT.altro).split(' ')[1])}</h3>${b.from || b.to ? `<p>${esc(b.from || '')}${b.to ? ' → ' + esc(b.to) : ''}</p>` : ''}${b.ref ? `<p>Code <span class="ref">${esc(b.ref)}</span></p>` : ''}${b.notes ? `<p class="m">${esc(b.notes)}</p>` : ''}${edit ? `<p><button class="linkbtn" data-book="${esc(b.id)}">Edit ✎</button></p>` : ''}</div></div>`;
    });
    html += '</div>';
    if (priv.notes || edit) html += `<div class="info"><h3>Notes</h3>${priv.notes ? mdBlock(priv.notes) : '<p style="color:var(--muted)">Free notes: transfers, door codes, things to remember.</p>'}${edit ? '<p><button class="btn sm" id="editNotes">Edit notes</button></p>' : ''}</div>`;
    return html;
  }
  function bookForm(b) {
    const v = b || { id: 'b' + Date.now().toString(36), type: 'volo', date: DAYS[0] && DAYS[0].date || '' }, f = (k) => esc(v[k] || '');
    modal(`<h3>${b ? 'Edit booking' : 'New booking'}</h3>
      <div class="two"><label class="fld">Type<select id="bType">${Object.entries(BT).map(([k, l]) => `<option value="${k}" ${v.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label><label class="fld">Date<input type="date" id="bDate" value="${f('date')}"></label></div>
      <label class="fld">Title<input id="bTitle" maxlength="80" value="${f('title')}" placeholder="Airline and number, name of the hotel…"></label>
      <div class="two"><label class="fld">Start time<input type="time" id="bStart" value="${f('start')}"></label><label class="fld">End time<input type="time" id="bEnd" value="${f('end')}"></label></div>
      <label class="fld">From / address<input id="bFrom" maxlength="120" value="${f('from')}"></label>
      <label class="fld">To<input id="bTo" maxlength="120" value="${f('to')}"></label>
      <label class="fld">Booking code<input id="bRef" maxlength="40" value="${f('ref')}" autocapitalize="characters"></label>
      <label class="fld">Notes<textarea class="ta" id="bNotes" rows="3" maxlength="800">${f('notes')}</textarea></label>
      <div class="row">${b ? '<button class="btn" type="button" id="bDel">Delete</button>' : ''}<button class="btn" type="button" id="bX">Cancel</button><button class="btn primary" type="button" id="bOk">Save</button></div>`, () => {
      $('bX').onclick = closeModal;
      $('bOk').onclick = () => {
        const n = { id: v.id, type: $('bType').value, date: $('bDate').value, title: $('bTitle').value.trim(), start: $('bStart').value, end: $('bEnd').value, from: $('bFrom').value.trim(), to: $('bTo').value.trim(), ref: $('bRef').value.trim(), notes: $('bNotes').value.trim() };
        const list = Array.isArray(priv.bookings) ? priv.bookings.filter(x => x.id !== v.id) : []; list.push(n); priv.bookings = list; closeModal(); save('priv', 'Booking saved');
      };
      if (b) $('bDel').onclick = () => { if (!confirm('Delete this booking?')) return; priv.bookings = priv.bookings.filter(x => x.id !== v.id); closeModal(); save('priv', 'Deleted'); };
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
    modal(`<h3>${c ? 'Edit place' : 'New place'}</h3>
      <label class="fld">Name<input id="pName" maxlength="80" value="${f('name')}"></label>
      <div class="two"><label class="fld">Neighbourhood<input id="pArea" maxlength="40" value="${f('area')}"></label><label class="fld">Category<select id="pCat">${Object.entries(T.categories).map(([k, l]) => `<option value="${esc(k)}" ${v.cat === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label></div>
      <div class="two"><label class="fld">Length (hours)<input id="pHours" type="number" step="0.25" min="0.25" max="12" value="${f('hours')}"></label><label class="fld">Stars (1–5)<input id="pStars" type="number" min="1" max="5" value="${f('stars')}"></label></div>
      <label class="fld">Tip<input id="pTip" maxlength="200" value="${f('tip')}"></label>
      <label class="fld">Description<textarea class="ta" id="pDesc" rows="3" maxlength="600">${f('desc')}</textarea></label>
      <div class="two"><label class="fld">Opening hours<input id="pTimes" maxlength="160" value="${f('times')}"></label><label class="fld">Price<input id="pPrice" maxlength="80" value="${f('price')}"></label></div>
      <label class="chk"><input type="checkbox" id="pIndoor" ${v.indoor ? 'checked' : ''}> Indoors</label>
      <label class="chk"><input type="checkbox" id="pSunset" ${v.sunset ? 'checked' : ''}> Good at sunset</label>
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
        const price = $('pPrice').value.trim(), indoor = $('pIndoor').checked;
        const n = Object.assign({ closed: [], suggest: '', wiki: '', kid: 1, visit: indoor ? 'Inside' : 'Outside' }, c || {}, {
          name, area: $('pArea').value.trim(), cat: $('pCat').value, hours: Math.min(12, Math.max(0.25, num($('pHours').value, 1))), stars: Math.min(5, Math.max(1, Math.round(num($('pStars').value, 3)))),
          tip: $('pTip').value.trim(), desc: $('pDesc').value.trim(), times: $('pTimes').value.trim(), price, free: isFree(price), indoor, sunset: $('pSunset').checked, lat: +lat.toFixed(5), lon: +lon.toFixed(5)
        });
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
    const list = saneChecklist(T.checklist), own = !SH && (admin || assumed), done = list.filter(x => x.done).length;
    return `<h1 class="pagetitle">Checklist</h1><p class="hint" id="ckCount">${done} of ${list.length} done</p>
      <ol class="cklist">${list.map(x => `<li class="${x.done ? 'done' : ''}"><label><input type="checkbox" data-ck="${esc(x.id)}" ${x.done ? 'checked' : ''} ${own ? '' : 'disabled'}><span>${esc(x.text)}</span></label>${own ? `<button class="linkbtn" data-ckdel="${esc(x.id)}" aria-label="Remove ${esc(x.text)}">Remove</button>` : ''}</li>`).join('')}</ol>`
      + (own ? `<div class="info"><label class="fld">Add a step<input id="ckNew" maxlength="120" placeholder="Book airport parking"></label><p class="linkrow"><button class="btn sm primary" id="ckAdd">Add</button><button class="btn sm" id="ckReset">Back to the standard list</button></p></div>` : '');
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
        ids.forEach(id => { const c = BY[id]; add('li', '**' + plain(c.name) + '**' + [c.area, c.times, c.hours ? fmtH(c.hours) : '', c.price].filter(Boolean).map(x => ' · ' + plain(x)).join('')); });
      });
    });
    if (withPriv && canPriv()) {
      const bk = (Array.isArray(priv.bookings) ? priv.bookings : []).slice().sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.start || '').localeCompare(String(b.start || '')));
      if (bk.length || priv.notes) add('h1', 'Bookings', true);
      bk.forEach(b => {
        add('h3', plain((BT[b.type] || BT.altro).replace(/^[^A-Za-z]+/, '') + (b.title ? ': ' + b.title : '')));
        add('li', plain([b.date, [b.start, b.end].filter(Boolean).join('–')].filter(Boolean).join(', ')));
        if (b.from) add('li', '**From:** ' + plain(b.from)); if (b.to) add('li', '**To:** ' + plain(b.to));
        if (b.ref) add('li', '**Booking code:** ' + plain(b.ref)); if (b.notes) add('li', plain(b.notes));
      });
      if (priv.notes) { add('h2', 'Notes'); text(priv.notes); }
    }
    const ck = saneChecklist(T.checklist); add('h1', 'Checklist', true); ck.forEach((x, i) => add('p', (x.done ? '[x] ' : '[  ] ') + (i + 1) + '. ' + plain(x.text)));
    const P = sanePractical(T.practical);
    add('h1', 'Good to know', true); add('p', 'Official source for Italian travellers: Viaggiare Sicuri, ' + vsLink(T.practicalCountry));
    PRACT.forEach(([k, l]) => { if (P[k]) { add('h3', l); text(P[k]); } });
    if (T.transport) { add('h1', plain(T.transportLabel || 'Getting around'), true); text(T.transport); }
    const order = DAYS.flatMap(d => dayIds(d)), rest = CAT.filter(c => !order.includes(c.id)).sort((a, b) => b.stars - a.stars).map(c => c.id);
    add('h1', 'Places', true); add('small', 'First the places in the plan, in order; then the rest of the catalogue.');
    order.concat(rest).forEach(id => {
      const c = BY[id], g = G[id], w = whereIs(id);
      add('h2', plain(c.name));
      add('small', plain([w ? dayLabel(w.day) + ' ' + slotName(w.slot) : 'Not in the plan', c.area, FILTERS[c.cat], c.stars + ' out of 5', c.hours ? fmtH(c.hours) : '', c.price, c.times].filter(Boolean).join(' · ')));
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
    const P = sanePractical(T.practical), own = !SH && (admin || assumed), has = Object.keys(P).length > 0, code = vsCode(T.practicalCountry);
    return `<h1 class="pagetitle">Good to know</h1>
      <div class="info" id="vsBox"><h3>Viaggiare Sicuri</h3><p>The official page of the Italian Foreign Ministry for each country: entry documents and visas, safety, health, currency, driving and useful numbers. It is the source to trust; the notes below are a summary.</p>
      <p class="linkrow"><a class="btn sm primary" id="vsLink" href="${vsLink(code)}" target="_blank" rel="noopener">${code ? 'Open the country page on Viaggiare Sicuri ↗' : 'Open Viaggiare Sicuri and choose the country ↗'}</a></p></div>`
      + (has ? PRACT.filter(([k]) => P[k]).map(([k, l]) => `<div class="info" data-pk="${k}"><h3>${l}</h3>${mdBlock(P[k])}</div>`).join('')
             : `<div class="empty">${own ? 'No notes yet. Add the currency, plugs, entry rules and other practical facts for this trip.' : 'No notes yet.'}</div>`)
      + (has ? `<p class="asof">${T.practicalFor ? 'Entry rules written for: ' + esc(T.practicalFor) + '. ' : ''}These notes were written with an AI assistant or by hand, and rules change: before you travel, check the country page on <a href="${vsLink(code)}" target="_blank" rel="noopener">Viaggiare Sicuri</a>.</p>` : '')
      + (own ? `<p class="linkrow"><button class="btn primary" id="gkAi">${has ? 'Redo with ChatGPT or Claude' : 'Fill in with ChatGPT or Claude'}</button><button class="btn" id="gkEdit">${has ? 'Edit by hand' : 'Write by hand'}</button></p>` : '');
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
    const noRead = CAT.filter(c => !G[c.id]).length, own = canEdit(); let h = '';
    h += `<div class="info"><h3>Travel companions</h3><p>People who travel with you on this trip. Through their personal link and a password they can change the plan and the places, and see the bookings. Create a person's link in Plan, under Share with friends, then add them here.</p>
      ${people == null ? '<p class="hint">' + (synced ? 'Loading people…' : 'People appear here when you are online.') + '</p>' : !people.length ? '<p class="hint">No personal links yet. Create one in Plan first.</p>' : people.map(pp => { const on = (pp.trips || []).includes(T.id); return `<div class="share"><p><b>${esc(pp.name)}</b> <span class="hint">${on ? 'on this trip' : 'not on this trip'}${pp.has_pass ? '' : ' · no password yet'}${pp.locked ? ' · locked after too many wrong passwords' : ''}</span></p>
        ${on ? '' : `<label class="fld">${pp.has_pass ? 'New password (leave empty to keep the one they have)' : 'Password for their guides (6 characters or more)'}<input data-cpw="${esc(pp.token)}" maxlength="40" autocomplete="off" value="${pp.has_pass ? '' : esc(suggest)}"></label>`}
        ${compMsg[pp.token] ? `<textarea class="ta" rows="4" readonly>${esc(compMsg[pp.token])}</textarea><div class="linkrow"><button class="btn sm" data-ccopy="${esc(pp.token)}">Copy message</button><a class="btn sm" href="https://wa.me/?text=${encodeURIComponent(compMsg[pp.token])}" target="_blank" rel="noopener">Send on WhatsApp ↗</a></div>` : ''}
        <div class="linkrow"><button class="btn sm${on ? '' : ' primary'}" data-${on ? 'cdet' : 'catt'}="${esc(pp.token)}">${on ? 'Remove from this trip' : 'Add to this trip'}</button></div></div>`; }).join('')}
      <p class="err" id="cErr" role="alert"></p></div>
      <div class="info"><h3>Export the guide</h3><p>One document with the itinerary, the checklist, Good to know, getting around and every place with its long read.</p>
      <label class="chk"><input type="checkbox" id="exPriv" checked> Include bookings and notes (keep the document private)</label>
      <p class="linkrow"><button class="btn sm primary" id="exWord">Word document</button><button class="btn sm" id="exPdf">PDF</button></p>
      <p class="hint">PDF opens your browser's print window: choose "Save as PDF" as the printer.</p></div>
      <div class="info"><h3>Backup</h3><p>Saves this trip with its plan and bookings as one file. The same file can be imported again from the Guides page.</p><button class="btn sm" id="sBackup">Download a backup of this trip</button></div>`;
    if (own) h += `<div class="info"><h3>Places to stay</h3><p>For a road trip, add each place where you sleep and choose it night by night. A day starts where you slept the night before.</p>
      ${(T.stays || []).map(s => `<p><b>${esc(s.name)}</b> <button class="linkbtn" data-stay="${esc(s.id)}">Edit ✎</button></p>`).join('') || '<p class="hint">One base for the whole trip.</p>'}
      <p><button class="btn sm" id="addStay">+ Add a place to stay</button></p>
      ${(T.stays || []).length ? DAYS.map(d => `<label class="fld">Night of ${esc(d.label)}<select data-night="${esc(d.k)}">${T.stays.map(s => `<option value="${esc(s.id)}" ${d.stay === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>`).join('') : ''}
      <label class="chk"><input type="checkbox" id="roadMode" ${ROAD ? 'checked' : ''}> We move by car between stops</label></div>
      <div class="info"><h3>Archive</h3><p>${T.archived ? 'This trip is archived.' : 'Moves the trip to the Archived list on the Guides page. Nothing is deleted.'}</p><button class="btn sm" id="sArch">${T.archived ? 'Restore the trip' : 'Archive the trip'}</button></div>`;
    if (own) h += `<div class="info"><h3>Name of the trip</h3><label class="fld"><input id="sName" maxlength="40" value="${esc(T.title || '')}"></label><button class="btn sm" id="sRename">Save the name</button></div>
      <div class="info"><h3>Long reads</h3><p>${noRead ? noRead + ' places have no long read.' : 'Every place has a long read.'}</p>${noRead ? '<button class="btn sm" id="sReads">Add long reads with AI</button>' : ''}</div>
      <div class="info"><h3>Delete</h3><p>Removes the trip, its plan and its bookings, and ends the access of its travel companions. This cannot be undone.</p><button class="btn sm" id="sDel">Delete the trip</button></div>
      <p class="asof">Catalogue written by an AI assistant: opening hours, prices and positions can be wrong. Check them before you travel.</p>`;
    return h;
  }
  function bindSettings() {
    const on = (id, fn) => { const e = $(id); if (e) e.onclick = fn; };
    if (people == null && synced) loadPeople();
    on('sBackup', backupTrip);
    viewEl.querySelectorAll('[data-catt]').forEach(b => b.onclick = async () => {
      const tok = b.dataset.catt, pp = (people || []).find(x => x.token === tok), inp = viewEl.querySelector(`[data-cpw="${tok}"]`), pw = inp ? inp.value.trim() : '';
      if (!pp) return;
      if ((pw || !pp.has_pass) && pw.length < 6) { $('cErr').textContent = 'The password needs 6 characters or more.'; return; }
      if (!synced) { toast('You need a connection'); return; }
      try {
        const { data, error } = await sb.rpc('companion_attach', { p_token: tok, p_trip: T.id, p_pass: pw });
        if (error || data !== true) { $('cErr').textContent = error && /42883|PGRST202/.test(error.code || '') ? 'The database is not up to date: run setup.sql again in Supabase.' : 'Could not add them (' + (error && (error.message || error.code) || 'error') + ').'; return; }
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
      try { const { error } = await sb.from('trips').delete().eq('id', T.id); if (error) { toast('Only the admin can delete a trip'); return; } ['tripdata:', 'tripplan:', 'trippriv:'].forEach(p => ls.del(p + T.id)); ls.del('triplist'); location.href = './'; } catch (x) { toast('You need a connection'); }
    });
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
    on('ckAdd', () => { const t = $('ckNew').value.trim(); if (!t) return; const l = saneChecklist(T.checklist); if (l.length >= 40) { toast('The list is full'); return; } l.push({ id: 'c' + Date.now().toString(36).slice(-8), text: t, done: false }); setChecklist(l, 'Added'); });
    on('ckReset', () => { if (!confirm('Replace the list with the ten standard steps, all not done?')) return; setChecklist(saneChecklist(null), 'Standard list restored'); });
    on('useDraft', () => { plan = draftPlan(); save('plan', planCount() ? 'Draft itinerary added' : 'Nothing to suggest yet'); });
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
  const anyDirty = () => Object.keys(DOCS).some(n => ls.get(dkey(n)));
  tripStatus = () => SH ? (anyDirty() ? '↻ Changes waiting to be sent' : 'Shared trip guide · your changes are saved for everyone')
    : checked && uid && !member ? '○ No access to this trip' : anyDirty() ? '↻ Changes waiting to be sent' : synced ? '● Synced' : '○ Not synced';
  function save(n, msg) {
    if (!SH || n === 'plan') ls.set(DOCS[n].cache, DOCS[n].get());
    render(); if (msg) toast(msg);
    if (SH) { if (n !== 'priv') pushShare(n); } else if (uid || assumed) push(n);
  }
  async function push(n) {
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
      else if (n === 'plan' && planCount() > 0) push('plan');
    } catch (e) { }
    return false;
  }
  async function syncAll() {
    if (SH) return syncShare();
    if (!synced || !online()) return; let ch = false;
    for (const n of ['trip', 'plan', 'priv']) { if (!DOCS[n]) continue; if (ls.get(dkey(n))) await push(n); else if (await pull(n)) ch = true; }
    if (ch && $('modal').hidden) render(); else renderAcct();
  }
  async function startSync() {
    if (SH) return syncShare();
    if (!sb || !uid || synced) return;
    try {
      await adminReady; if (!adminSure && online()) await checkAdmin(); checked = adminSure;
      if (!admin) { if (adminSure) { member = false; priv = {}; ls.del('trippriv:' + T.id); applyPriv(); render(); } return; }
      member = true; if (!adminSure) { render(); return; }   // no connection: work from the copy on this device, sync later
      synced = true;
      await syncAll();
      channel = sb.channel('plan:' + T.id).on('postgres_changes', { event: '*', schema: 'public', table: 'trip_plans', filter: 'trip_id=eq.' + T.id }, payload => {
        const n = payload.new; if (!n || !n.days || n.client_id === CID || busy.plan || ls.get(dkey('plan'))) return;
        plan = normalize({ days: n.days }); ls.set(DOCS.plan.cache, plan.days); if ($('modal').hidden) render();
      }).subscribe();
      render();
    } catch (e) { }
  }
  // Travel companions: everything goes through server functions that check the personal link and its password.
  async function pushShare(n) {
    if (!sb || !online()) { ls.set(dkey(n), 1); renderAcct(); return; }
    if (busy[n]) { again[n] = true; return; }
    busy[n] = true; let ok = false;
    try {
      const base = { p_token: SH.token, p_pass: SH.pass, p_trip: T.id };
      const { data, error } = n === 'trip' ? await sb.rpc('companion_save_catalog', Object.assign(base, { new_catalog: T.catalog })) : await sb.rpc('companion_save_plan', Object.assign(base, { new_days: plan.days }));
      ok = !error && data === true; if (!ok) toast(error ? 'Could not save (' + (error.code || 'error') + ')' : 'This link no longer works');
    } catch (x) { }
    busy[n] = false; if (ok) ls.del(dkey(n)); else ls.set(dkey(n), 1);
    if (again[n]) { again[n] = false; pushShare(n); }
    renderAcct();
  }
  async function syncShare() {
    if (!sb || !online() || busy.plan || busy.trip) return;
    for (const n of ['trip', 'plan']) if (ls.get(dkey(n))) await pushShare(n);
    if (anyDirty()) return;
    try {
      const { data, error } = await sb.rpc('companion_trip', { p_token: SH.token, p_pass: SH.pass, p_trip: T.id });
      if (error || !data || !data.trip || busy.plan || busy.trip || anyDirty()) return;
      ls.set('comp:' + SH.token + ':' + T.id, data);
      const before = JSON.stringify([T, priv, plan.days]);
      putTrip(data.trip); priv = data.private || {}; applyPriv();
      if (data.days) { plan = normalize({ days: data.days }); ls.set(DOCS.plan.cache, plan.days); }
      if (before !== JSON.stringify([T, priv, plan.days]) && $('modal').hidden && sheet.hidden) render();
    } catch (x) { }
  }
  window.addEventListener('online', () => { Promise.resolve(startSync()).then(syncAll); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncAll(); });
  authListeners.push(startSync);
  render();
  if (SH) ['trip', 'plan'].forEach(n => { if (ls.get(dkey(n))) pushShare(n); });
  else authReady.then(() => { render(); startSync(); });
}

// Start only now, when everything above is defined (a trip saved on the device opens at once).
boot().catch(fail);
})();
