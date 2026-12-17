/* The main page's own small script (4.0): the bar (My profile / Bucket list / Travel guides), the front page for a visitor, and the one-time
   move of a visitor's ticks into their account.

   The bar.  TCNav.render() is called here for index.html: "My profile" is current on the front page, "Bucket list" everywhere
             else on this page. It is drawn again whenever plan.js says the view or the account changed ('tc-plan').

   A visitor (not signed in) at "/" sees the front page: what the site is in one line, the tap-the-map start
   ("Tap the countries you have been to", with a live count), and one main action, "Keep this: create a free account".
   The ticks are kept on this device only, in localStorage['tc-visitor'] (a list of two-letter country codes).
   Nothing is sent anywhere and nothing about any person is shown.

   After signing up or signing in, the ticks are moved into the account once: TCVisitor.merge(sb, uid) reads the
   person's visited_countries, inserts only the codes that are missing (it never removes one), and then clears the
   device copy. With the device copy gone a second run adds nothing. If the database cannot be reached the device
   copy stays for the next visit. plan.js calls merge() before it sends a signed-in person from "/" to the profile.

   window.TCVisitor = { merge(sb, uid) -> Promise of how many countries were added, codes() -> the ticks on this device }
   A signed-in person never gets the front page: plan.js sends them to profile/ (the link "Open your profile" is
   what they see for the moment that takes). */
(function () {
'use strict';
var KEY = 'tc-visitor', P = null, $ = function (id) { return document.getElementById(id); };
function known() { var k = {}; String(window.COUNTRIES || '').split('\n').forEach(function (l) { var p = l.split('|'); if (p.length === 3 && /^[A-Z]{2}$/.test(p[0])) k[p[0]] = 1; }); return k; }
function codes() {
  var out = [], seen = {}, ok = known(), raw = null;
  try { raw = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { raw = null; }
  (Array.isArray(raw) ? raw : []).slice(0, 300).forEach(function (c) { if (typeof c === 'string' && ok[c] && !seen[c]) { seen[c] = 1; out.push(c); } });
  return out.sort();
}
function keep(list) { try { if (list && list.length) localStorage.setItem(KEY, JSON.stringify(list)); else localStorage.removeItem(KEY); } catch (e) { } }

// ---------- the one-time move into the account ----------
var running = null;
function merge(sb, uid) {
  if (running) return running;
  var mine = codes();
  if (!mine.length || !sb || !uid) return Promise.resolve(0);
  running = sb.from('visited_countries').select('code').then(function (r) {
    if (r.error || !Array.isArray(r.data)) throw new Error('could not read');
    var have = {}; r.data.forEach(function (x) { if (x && x.code) have[x.code] = 1; });
    var add = mine.filter(function (c) { return !have[c]; });
    if (!add.length) { keep(null); return 0; }
    return sb.from('visited_countries').insert(add.map(function (c) { return { code: c }; })).then(function (i) {
      if (i.error) throw new Error('could not save');
      keep(null); return add.length;
    });
  }).then(function (n) { running = null; return n; }, function () { running = null; return 0; });   // on failure the device copy stays for next time
  return running;
}
window.TCVisitor = { merge: merge, codes: codes };

// ---------- the bar ----------
function bar() {
  if (!window.TCNav) return;
  window.TCNav.render({ current: document.body.getAttribute('data-view') === 'home' ? 'been' : 'next', signed: P ? !P.guest : undefined });
}
function changed() { P = window.TCPlan || null; bar(); if (P && !P.guest && P.sb && P.uid && P.uid()) merge(P.sb(), P.uid()); }
window.addEventListener('tc-plan', changed);

// ---------- the front page ----------
// This file is loaded before plan.js (which may need merge() the moment it learns who is signed in), so the page
// is drawn once every script has run.
function start() {
  changed();
  var front = $('front');
  if (front && P && P.guest) {
    front.hidden = false;
    if (window.TCTapMap && $('front-map')) {
      var map = window.TCTapMap.mount($('front-map'), { visited: codes(), onToggle: function () { keep(map.visited()); } });
    }
  } else if ($('home-go') && P && !P.guest) $('home-go').hidden = false;
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
