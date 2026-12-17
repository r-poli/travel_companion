/* Service worker for the whole site: the front page and Next (root), the profile (profile/), trip guides (guide/), flight log (flights/).
   - Site files: network first (so updates show up at once), saved copy when offline.
   - Fonts and libraries are part of the site (vendor/). The main font files are saved at install, the others when first used.
   - Map tiles: saved as you view them, up to a limit.
   - Supabase requests and exchange rates are never cached here.
   - The version number comes from version.js: change it there and every device refreshes its saved copy. */
importScripts('version.js');
const V = self.APP_VERSION || 'dev';
const SHELL = 'shell-' + V, LIBS = 'libs-' + V, TILES = 'tiles-1', FILES = 'tripfiles';   // map tiles and saved tickets survive an update
const CORE = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'logo.png', 'version.js', 'theme.js', 'lib.js', 'account.js', 'privacy.html', 'map.js', 'plan.js', 'world.js', 'mylist.js', 'data/world.js', 'data/destinations.js',
  'guide/', 'guide/index.html', 'guide/engine.js', 'guide/styles.css', 'config.js', 'vendor/supabase.js', 'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css', 'vendor/sortable.min.js',
  'flights/', 'flights/index.html', 'flights/flights.js', 'flights/countries.js', 'flights/airports.js',
  'profile/', 'profile/index.html', 'profile/profile.js', 'nav.js', 'tapmap.js', 'visitor.js', 'swipe.js', 'share.js', 'share.css', 'friends.js',
  'vendor/fonts/fonts.css', 'tc.css', 'globe.js', 'vendor/fonts/BarlowCondensed-Medium.woff2', 'vendor/fonts/BarlowCondensed-SemiBold.woff2', 'vendor/fonts/IBMPlexSans-Regular-Latin1.woff2', 'vendor/fonts/IBMPlexSans-Medium-Latin1.woff2', 'vendor/fonts/IBMPlexSans-SemiBold-Latin1.woff2', 'vendor/fonts/IBMPlexMono-Regular-Latin1.woff2', 'vendor/fonts/IBMPlexMono-Medium-Latin1.woff2', 'vendor/fonts/IBMPlexMono-SemiBold-Latin1.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => Promise.all(CORE.map(u => c.add(u).catch(() => null)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => ![SHELL, LIBS, TILES, FILES].includes(k)).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

async function trim(name, max) { const c = await caches.open(name), ks = await c.keys(); for (let i = 0; i < ks.length - max; i++) await c.delete(ks[i]); }
async function networkFirst(req) {
  const c = await caches.open(SHELL);
  try {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 6000);
    const r = await fetch(req, { signal: ctl.signal }); clearTimeout(t);
    if (r && r.ok) c.put(req, r.clone());
    return r;
  } catch (e) {
    const nav = req.mode === 'navigate';
    const hit = await c.match(req, { ignoreSearch: nav })
      || (nav ? await c.match(/\/guide\//.test(new URL(req.url).pathname) ? 'guide/index.html' : /\/flights\//.test(new URL(req.url).pathname) ? 'flights/index.html' : /\/profile\//.test(new URL(req.url).pathname) ? 'profile/index.html' : 'index.html') : null);
    if (hit) return hit;
    throw e;
  }
}
async function cacheFirst(req, name, max) {
  const c = await caches.open(name), hit = await c.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r && (r.ok || r.type === 'opaque')) { c.put(req, r.clone()); if (max) trim(name, max); }
  return r;
}

self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.hostname.endsWith('.supabase.co')) return;
  if (u.origin === self.location.origin) { e.respondWith(networkFirst(req)); return; }
  if (u.hostname === 'tile.openstreetmap.org') { e.respondWith(cacheFirst(req, TILES, 2000)); return; }
  if (u.hostname === 'services.arcgisonline.com') { e.respondWith(cacheFirst(req, TILES, 2000)); return; }
});
