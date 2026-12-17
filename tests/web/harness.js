/* Test harness: serves the site from this folder on a local port and opens it in a headless Chromium with
   tests/web/fake-supabase.js in place of the real database client. Map tiles and exchange rates are answered locally; the fonts are site files (vendor/fonts).
   Needs Playwright (npm i -D playwright). Used by smoke.js. */
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
function serve() {
  return new Promise(res => {
    const srv = http.createServer((req, rsp) => {
      let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
      const f = path.join(ROOT, p);
      if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { rsp.writeHead(404); rsp.end('not found'); return; }
      rsp.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); fs.createReadStream(f).pipe(rsp);
    }).listen(0, '127.0.0.1', () => res({ srv, base: 'http://127.0.0.1:' + srv.address().port + '/' }));
  });
}
async function open(browser, base, opts) {
  opts = opts || {};
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 390, height: 844 }, deviceScaleFactor: 2, geolocation: opts.geo || { latitude: 41.8986, longitude: 12.4769 }, permissions: ['geolocation'], timezoneId: opts.tz || 'Europe/London' });
  const errors = [];
  await ctx.route('**/vendor/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, 'fake-supabase.js'), 'utf8') }));
  await ctx.route(/tile\.openstreetmap\.org|arcgisonline\.com/, r => r.fulfill({ contentType: 'image/png', body: PNG }));
  await ctx.route(/api\.frankfurter\.dev/, r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ date: '2026-12-11', base: 'GBP', quote: 'EUR', rate: 1.19 }) }));
  if (opts.init) await ctx.addInitScript(opts.init);
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('dialog', d => d.accept());
  return { ctx, page, errors };
}

/* ---------- what the stand-in database holds before a page loads ----------
   Each seed is the text of a script that runs in the page before anything else (ctx.addInitScript). It writes once
   (the 'seeded' mark), so signing out, signing up and reloading inside a test keep what the test did.
   Only made-up people: "Owner" (the admin), "Bea", "Cy", "Nell", and one whose name is markup. */

// The first account (the admin, "Owner") with a sample trip to Rome.
const main = (shift, nDays) => `(() => {
  if (localStorage.getItem('seeded')) return; localStorage.setItem('seeded', '1');
  localStorage.setItem('fake-session', 'u-admin'); localStorage.setItem('tc-signed', '1');
  const WD = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'], start = new Date(); start.setDate(start.getDate() + (${shift}));
  const iso = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0'), days = [];
  for (let i = 0; i < ${nDays}; i++) { const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i); days.push({ k: 'd' + (i+1), date: iso(d), label: WD[d.getDay()] + ' ' + d.getDate(), title: '', note: '', rain: '', slots: ['am','pm'] }); }
  const P = [['Colosseum',41.8902,12.4922,2,5],['Roman Forum',41.8925,12.4853,1.5,5],['Pantheon',41.8986,12.4769,0.75,5],['Trevi Fountain',41.9009,12.4833,0.5,4],['Vatican Museums',41.9065,12.4536,3,5],['Piazza Navona',41.8992,12.4731,0.5,4],['Trastevere',41.8897,12.4700,2,4],['Borghese Gallery',41.9142,12.4921,2,5]];
  const catalog = P.map(p => ({ id: p[0].toLowerCase().replace(/[^a-z0-9]+/g,'-'), name: p[0], area: 'Centro', lat: p[1], lon: p[2], cat: 'sights', indoor: false, hours: p[3], kid: 1, closed: [], closedWd: p[0] === 'Borghese Gallery' ? [1] : [], times: '9–19', tip: 'Book ahead.', desc: 'Worth the visit.', wiki: '', suggest: '', stars: p[4], price: '€18', visit: 'Outside', sunset: false, free: false }));
  const T = { id: 'rome-test', db: true, title: 'Rome', city: 'Rome, Italy', lang: 'English', wikiLang: 'en', dates: '', base: [41.8986, 12.4769], sunset: '', cap: { am: 3.5, pm: 3.5 }, pace: { detour: 1.25, minPerKm: 13 }, days,
    categories: { sights: 'Sights' }, catalog, guide: {}, transport: '', strings: {}, mode: 'city', stays: [], tz: 'Europe/Rome', practical: { currency: 'Euro (EUR).' } };
  localStorage.setItem('fake-db', JSON.stringify({ admin: 'u-admin', users: [{ id: 'u-admin', email: 'owner@example.com', password: 'right-password', name: 'Owner' }],
    profiles: [{ user_id: 'u-admin', name: 'Owner', color: '#0A6C94' }], user_data: [{ user_id: 'u-admin', plan: { f: { LIS: 'w', FCO: 'v' } }, bucket: [], year: {} }],
    site_data: [{ key: 'prices', data: { LIS: { a: 90, t: 60 } }, is_public: false }],   // the admin's private prices (db/4.0-profile.sql): one destination has figures
    trips: [{ id: T.id, owner: 'u-admin', data: T, created_at: new Date().toISOString() }], trip_plans: [],
    trip_private: [{ trip_id: T.id, data: { bookings: [{ id: 'b1', type: 'biglietto', date: days[0].date, title: 'Colosseum', start: '10:30', from: 'Piazza del Colosseo, Roma', ref: 'COL-123' }] } }] }));
})();`;

/* The people of 4.0. Options (all optional):
     as       who is signed in: 'u-admin' | 'u-b' | 'u-c' | 'u-n' | 'u-x'; left out = a visitor
     fr       who is already a friend of Owner: any of 'b', 'c', 'x', 'n'
     obj      Owner has two objectives;  home: Owner's home city is London (LHR);  name: Owner's name
     shb      Bea sent Owner the link to her bucket list;  circle: Owner sent Bea the link to the wishlist
     trip     'edit' | 'view': Owner's trip "swipe-trip" with five places, shared with Bea and the person whose name is markup
     missing  tables the stand-in pretends not to have;  vis: country codes a visitor ticked on this device */
function world(o) {
  if (localStorage.getItem('seeded')) return; localStorage.setItem('seeded', '1');
  if (o.as) { localStorage.setItem('fake-session', o.as); localStorage.setItem('tc-signed', '1'); }
  var now = new Date().toISOString(), Y = new Date().getFullYear(), XN = '<img src=x onerror=alert(1)>', name = o.name || 'Owner', rep = function (c) { return new Array(33).join(c); };
  var mk = function (id, text, country, first, lat, lon, extra) { var e = { id: id, text: text, place: '', done: false, country: country, lat: lat, lon: lon, first: first }; for (var k in (extra || {})) e[k] = extra[k]; return e; };
  var mine = [mk('a1', 'Patagonia: glaciers and Torres del Paine', 'Argentina', 'Buenos Aires', -34.6, -58.38, { best: '111100000011' }), mk('a2', 'Rome', 'Italy', 'Colosseum', 41.89, 12.49)];
  var bea = [mk('b1', 'Japan in cherry blossom', 'Japan', 'Kyoto', 35.01, 135.77, { note: 'SECRET-NOTE late March', best: '001100000000', place: 'Kyoto', stops: [{ name: 'Nara', lat: 34.68, lon: 135.84 }] }), mk('b2', 'Iceland ring road', 'Iceland', 'Reykjavik', 64.15, -21.94),
    mk('b3', 'Rome', 'Italy', 'Colosseum', 41.89, 12.49, { done: true }), mk('b4', '<img src=x onerror=alert(2)>', 'Peru', 'Lima', -12.05, -77.04)];
  var cy = [mk('c1', 'CY-PRIVATE Namibia dunes', 'Namibia', 'Sossusvlei', -24.73, 15.29)];
  var sum = function (s) { var r = { countries: 0, codes: [], continents: 0, flights: 0, km: 0, countries_year: 0, continents_year: 0, flights_year: 0, km_year: 0, stamps: [], objectives: [], home: '', next: null }; for (var k in s) r[k] = s[k]; return r; };
  var AP = { LHR: [51.47, -0.45], JFK: [40.64, -73.78], LGW: [51.15, -0.19], FCO: [41.8, 12.25], NRT: [35.76, 140.39], STN: [51.885, 0.235], BGY: [45.67, 9.7] };
  var owner = { user_id: 'u-admin', plan: { f: {} }, bucket: mine, year: {} };
  if (o.obj) owner.objectives = [{ id: 'o1', type: 'countries', target: 40, by: '2031-06' }, { id: 'o2', type: 'km', target: 50000 }];
  if (o.home) owner.settings = { home: 'LHR', home_name: 'London', home_lat: 51.4706, home_lon: -0.4619 };
  var people = { b: 'u-b', c: 'u-c', x: 'u-x', n: 'u-n' }, t0 = Date.parse('2026-12-01T10:00:00Z');
  var ships = ['b', 'c', 'x', 'n'].filter(function (k) { return (o.fr || []).indexOf(k) >= 0; }).map(function (k, i) { return { a: 'u-admin', b: people[k], via: 'u-admin', created_at: new Date(t0 + i * 60000).toISOString() }; });
  var shares = [], members = [], trips = [], swipes = [];
  if (o.shb) { shares.push({ id: 'sh-b', owner: 'u-b', kind: 'bucket', trip_id: null, token: rep('e'), can_edit: false, with_bookings: false }); members.push({ share_id: 'sh-b', user_id: 'u-admin', joined_at: now }); }
  if (o.circle) { shares.push({ id: 'sh-w', owner: 'u-admin', kind: 'wishlist', trip_id: null, token: rep('f'), can_edit: false, with_bookings: false }); members.push({ share_id: 'sh-w', user_id: 'u-b', joined_at: now }); }
  if (o.trip) {
    var P = function (id, nm, stars, cat, tip) { return { id: id, name: nm, area: 'Old town', lat: 41.9 + stars / 1000, lon: 12.49, cat: cat, hours: 1.5, stars: stars, kid: 1, price: stars === 5 ? 'Free' : '12 EUR', tip: tip, desc: 'A made-up place.', times: '9-18' }; };
    var sw = function (u, p, a) { return { trip_id: 'swipe-trip', user_id: u, place_id: p, answer: a, created_at: now, updated_at: now }; };
    trips.push({ id: 'swipe-trip', owner: 'u-admin', created_at: now, data: { id: 'swipe-trip', db: true, title: 'Rome with friends', city: 'Rome', lang: 'English', wikiLang: 'en', dates: '4–5 May 2027', base: [41.9, 12.49], sunset: '', cap: { am: 3.5, pm: 3.5 }, pace: { detour: 1.25, minPerKm: 13 },
      days: [{ k: 'd1', date: '2027-05-04', label: 'Tue 4', title: '', note: '', rain: '', slots: ['am', 'pm'] }, { k: 'd2', date: '2027-05-05', label: 'Wed 5', title: '', note: '', rain: '', slots: ['am', 'pm'] }],
      categories: { sights: 'Sights', food: 'Food and drink' }, guide: {}, transport: '', strings: {}, mode: 'city', stays: [], tz: 'Europe/Rome',
      catalog: [P('p1', 'Colosseum', 5, 'sights', 'Go early, before the queues.'), P('p2', 'Trevi Fountain', 4, 'sights', 'Best after dark.'), P('p3', 'Market <b>hall</b>', 4, 'food', 'Lunch <i>here</i>.'), P('p4', 'Trastevere walk', 3, 'sights', 'An evening stroll.'), P('p5', 'Pasta class', 2, 'food', 'Two hours, hands on.')] } });
    shares.push({ id: 'sh-t', owner: 'u-admin', kind: 'trip', trip_id: 'swipe-trip', token: rep('9'), can_edit: o.trip === 'edit', with_bookings: false, created_at: now });
    members.push({ share_id: 'sh-t', user_id: 'u-b', joined_at: now }, { share_id: 'sh-t', user_id: 'u-x', joined_at: now });
    swipes = [sw('u-admin', 'p1', 'y'), sw('u-admin', 'p2', 'y'), sw('u-admin', 'p3', 'n'), sw('u-b', 'p1', 'y'), sw('u-b', 'p2', 'n'), sw('u-x', 'p1', 'y'), sw('u-x', 'p2', 'y'), sw('u-x', 'p4', 'y')];
  }
  localStorage.setItem('fake-db', JSON.stringify({ admin: 'u-admin',
    users: [{ id: 'u-admin', email: 'owner@example.com', password: 'right-password', name: name }, { id: 'u-b', email: 'bea@example.com', password: 'bea-password', name: 'Bea' }, { id: 'u-c', email: 'cy@example.com', password: 'x', name: 'Cy' }, { id: 'u-x', email: 'x@example.com', password: 'x', name: XN }, { id: 'u-n', email: 'nell@example.com', password: 'x', name: 'Nell' }],
    profiles: [{ user_id: 'u-admin', name: name, color: '#0A6C94' }, { user_id: 'u-b', name: 'Bea', color: '#993C1D' }, { user_id: 'u-c', name: 'Cy', color: '#2E8B57' }, { user_id: 'u-x', name: XN, color: 'red;background:url(//example.com/x)' }, { user_id: 'u-n', name: 'Nell', color: '#7D4FA3' }],
    user_data: [owner, { user_id: 'u-b', plan: { f: {} }, bucket: bea, year: {}, settings: { share_bucket: true } }, { user_id: 'u-c', plan: {}, bucket: cy, year: {}, settings: { home: 'CPT' } }, { user_id: 'u-x', plan: {}, bucket: [], year: {} }, { user_id: 'u-n', plan: {}, bucket: [], year: {} }],
    friend_links: [{ owner: 'u-b', token: rep('b'), created_at: now }, { owner: 'u-c', token: rep('c'), created_at: now }, { owner: 'u-admin', token: rep('a'), created_at: now }],
    friendships: ships,
    summaries: [{ user_id: 'u-b', updated_at: now, data: sum({ countries: 12, codes: ['ES', 'PT', 'JP', 'BR', 'ZA'], continents: 4, flights: 30, km: 45000, countries_year: 2, continents_year: 1, flights_year: 4, km_year: 6000, home: 'MAD',
        stamps: [{ cc: 'JP', year: Y }, { cc: 'BR', year: 2024 }, { cc: 'ES', year: null }, { cc: 'PT', year: 2019 }, { cc: 'ZA', year: 2018 }], objectives: [{ label: '20 countries', value: 12, target: 20 }, { label: '<b>bold</b> 100,000 km flown', value: 45000, target: 100000 }] }) },
      { user_id: 'u-c', updated_at: now, data: sum({ countries: 5, codes: ['NA', 'ZA', 'KE', 'EG', 'MA'], continents: 1, flights: 30, km: 1000, countries_year: 5, continents_year: 1, flights_year: 0, km_year: 0, home: 'CPT', stamps: [{ cc: 'NA', year: null }] }) },
      { user_id: 'u-x', updated_at: now, data: sum({ countries: 1, codes: ['FR'], continents: 1, flights: 1, km: 300 }) }],
    shares: shares, share_members: members, trips: trips, trip_plans: [], trip_private: [], trip_swipes: swipes, site_data: [],
    flights: [[Y + '-11-02', 'LHR', 'JFK', 5540], [Y + '-06-14', 'LGW', 'FCO', 1445], [Y + '-06-20', 'FCO', 'LGW', 1445], ['2025-03-01', 'LHR', 'NRT', 9590], ['2000-01-01', 'STN', 'BGY', 960]].map(function (r, i) { return { id: 'f' + i, owner: 'u-admin', date: r[0], from_code: r[1], from_name: r[1], to_code: r[2], to_name: r[2], airline: 'Example Air', aircraft: '', distance_km: r[3], cabin: 'economy', notes: '', aircraft_guess: false, from_lat: AP[r[1]][0], from_lon: AP[r[1]][1], to_lat: AP[r[2]][0], to_lon: AP[r[2]][1], created_at: now }; }),
    visited_countries: ['IT', 'GB', 'JP', 'US', 'FR'].map(function (c) { return { owner: 'u-admin', code: c, created_at: '2026-01-05T09:00:00.000Z' }; }).concat([{ owner: 'u-b', code: 'ES', created_at: now }]) }));
  (o.missing || []).forEach(function (t) { localStorage.setItem('fake-missing-' + t, '1'); });
  if (o.vis) localStorage.setItem('tc-visitor', JSON.stringify(o.vis));
}
const seeds = { main, world: o => '(' + world.toString() + ')(' + JSON.stringify(o || {}) + ');' };

/* ---------- questions asked inside the page (page.evaluate) ----------
   Each one works out what the page should show from the stand-in database and the shared logic (lib.js), reads what
   the page does show, and returns both. They use nothing but window, document and localStorage. */
const inPage = {
  // When to go: the entries of each group, against TCLib.seasonSplit for the coming months; and the cache of best months
  groups: function () {
    var L = window.TCLib, M = window.TCMyList, now = new Date().getMonth(), list = window.TCPlan.bucket(), out = { bad: [], want: {}, n: list.length };
    var split = L.seasonSplit(list.filter(function (x) { return !x.done; }).map(function (x) { return { id: x.id, best: M.facts(x).best || '' }; }), now);
    ['soon', 'later', 'unknown'].forEach(function (g) {
      var dom = Array.prototype.map.call(document.querySelectorAll('#ml-list section[data-group="' + g + '"] li[data-id]'), function (li) { return li.getAttribute('data-id'); }), want = split[g].map(function (e) { return e.id; });
      if (JSON.stringify(dom) !== JSON.stringify(want)) out.bad.push([g, dom, want]);
    });
    var names = L.comingMonths(now).map(function (m) { return L.MONTH_NAME[m]; }), h = document.querySelector('#ml-list section[data-group="soon"] h2');
    out.heading = !h || names.every(function (n) { return h.textContent.indexOf(n) >= 0; });
    list.forEach(function (x) { var b = M.facts(x).best; if (b) out.want[x.id] = b; });
    out.best = JSON.parse(localStorage.getItem('tc-best') || 'null');
    return out;
  },
  // Profile: the three totals, the first objective and Next up, against TCLib
  profile: function (uid) {
    var d = JSON.parse(localStorage.getItem('fake-db')), L = window.TCLib, cont = {}; String(window.COUNTRIES).split('\n').forEach(function (l) { var p = l.split('|'); if (p.length === 3) cont[p[0]] = p[2]; });
    var mine = function (t) { return (d[t] || []).filter(function (r) { return r.owner === uid; }); }, row = d.user_data.filter(function (r) { return r.user_id === uid; })[0];
    var flights = mine('flights'), visited = mine('visited_countries').map(function (r) { return r.code; }), t = L.totals(flights, visited, cont), out = {};
    out.totals = { want: [t.countries, t.flights, t.km], shown: Array.prototype.map.call(document.querySelectorAll('#totals b[data-n]'), function (b) { return +b.getAttribute('data-n'); }) };
    var o = (row.objectives || [])[0], el = document.querySelector('#objectives .tc-obj'), bar = el && el.querySelector('.tc-bar');
    if (o && bar) { var p = L.objectiveProgress(o, { flights: flights, visited: visited, contOf: cont, bucket: row.bucket }); out.objective = { want: [Math.round(p.fraction * 100), p.text], shown: [+bar.style.getPropertyValue('--p'), el.querySelector('b').textContent] }; }
    var cache = JSON.parse(localStorage.getItem('tc-best') || '{}'), open = row.bucket.filter(function (x) { return !x.done; }).map(function (x) { return { id: x.id, done: false, best: /^[01]{12}$/.test(x.best || '') ? x.best : (cache[x.id] || '') }; });
    var pick = L.nextUp(open, new Date().getMonth()), card = document.getElementById('nextup');
    out.next = { want: pick ? pick.id : null, shown: card ? card.getAttribute('data-entry') : null };
    return out;
  },
  // Friends board: the rows on the page against TCLib.rankBoard for one key ('countries', 'km_year', ...)
  board: function (k) {
    var d = JSON.parse(localStorage.getItem('fake-db')), me = localStorage.getItem('fake-session'), Y = new Date().getFullYear(), P = window.TCProfile, s = P.summary(), t = P.data().totals;
    var nameOf = function (u) { return d.profiles.filter(function (p) { return p.user_id === u; })[0].name; }, sumKm = function (l) { return Math.round(l.reduce(function (n, f) { return n + f.distance_km; }, 0)); };
    var fl = d.flights.filter(function (f) { return f.owner === me; }), fy = fl.filter(function (f) { return f.date !== '2000-01-01' && +f.date.slice(0, 4) === Y; });
    var mine = { countries: d.visited_countries.filter(function (r) { return r.owner === me; }).length, continents: t.continents, flights: fl.length, km: sumKm(fl), countries_year: s.countries_year, continents_year: s.continents_year, flights_year: fy.length, km_year: sumKm(fy) };
    var first = { name: nameOf(me), me: true }; first[k] = mine[k]; var rows = [first];
    (d.friendships || []).forEach(function (f) { if (f.a !== me && f.b !== me) return; var o = f.a === me ? f.b : f.a, sm = ((d.summaries || []).filter(function (x) { return x.user_id === o; })[0] || {}).data; if (sm) { var r = { name: nameOf(o), me: false }; r[k] = sm[k]; rows.push(r); } });
    var want = window.TCLib.rankBoard(rows, k).map(function (r) { return r.rank + '|' + r.name + '|' + r.value + (r.me ? '|You' : ''); });
    var shown = Array.prototype.map.call(document.querySelectorAll('#frBoard li'), function (li) { var n = li.querySelector('.tc-fr-name'), you = !!n.querySelector('.tc-fr-you'), c = n.cloneNode(true); if (you) c.removeChild(c.querySelector('.tc-fr-you')); return li.getAttribute('data-rank') + '|' + c.textContent.trim() + '|' + li.getAttribute('data-value') + (you ? '|You' : ''); });
    return { want: want, shown: shown, key: document.getElementById('frBoard').getAttribute('data-key') };
  },
  // The bucket-list swipe deck in the order the page should deal it, before any answer
  deck: function () { return window.TCLib.swipeDeck(window.TCSwipe.cards(), {}, new Date().getMonth()).map(function (c) { return { key: c.key, text: c.entry.text }; }); },
  // Itinerary swipe, result view: the places under "Everyone wants these" against TCLib.tripSwipes
  matches: function () {
    var d = JSON.parse(localStorage.getItem('fake-db')), t = d.trips.filter(function (x) { return x.id === 'swipe-trip'; })[0], ids = t.data.catalog.slice().sort(function (a, b) { return b.stars - a.stars; }).map(function (c) { return c.id; });
    var s = (d.shares || []).filter(function (x) { return x.trip_id === t.id; })[0], people = [t.owner].concat((d.share_members || []).filter(function (m) { return s && m.share_id === s.id; }).map(function (m) { return m.user_id; })), ans = {};
    (d.trip_swipes || []).forEach(function (r) { (ans[r.user_id] = ans[r.user_id] || {})[r.place_id] = r.answer; });
    var shown = null; Array.prototype.forEach.call(document.querySelectorAll('#view .tc-swipe-sub'), function (h) { if (h.textContent === 'Everyone wants these') { var ul = h.nextElementSibling; shown = ul && ul.tagName === 'UL' ? Array.prototype.map.call(ul.querySelectorAll('li[data-id]'), function (li) { return li.getAttribute('data-id'); }) : []; } });
    return { want: window.TCLib.tripSwipes(ids, people, ans).matches, shown: shown };
  }
};
module.exports = { serve, open, seeds, inPage, ROOT };
