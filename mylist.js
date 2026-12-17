/* Bucket list: a person's own list with what the app knows about each place.
   The page has three sections, in this order, and then the lists other people share:
     Where to go      a map of the entries
     When to go       the year at a glance: which entries are good in which month
     My bucket list   the entries, as one list (the "Order" choice sorts it; no groups), each with its best months,
                      whether now is a good time, safety, cost, the UK travel advice link and the flight time from home
     Shared with you  the bucket lists other people share with this person, grouped by person, each entry with
                      "Add to my list": lists shared by link (3.1: TCPlan.sharedBuckets()) and the lists of friends who
                      switched on "Let friends see my bucket list" (friends(), then friend_bucket(friend) for each, at
                      most 20 friends). The database decides what comes through: never a friend's note. A database
                      without the 4.0 update, no friends or no connection: no friends' lists, and nothing fails.
                      A copy never carries the other person's note, and is marked both: ['their name'].

   The tabs of the section are links drawn with TCNav.subtabs in the navy band: Bucket list (#map), and Route planner
   (the admin) or Places (the admin's circle) at #routes. Who gets the last one is the database's answer, read through
   TCPlan.admin() and TCPlan.places(). Old addresses (#month, #swipe, #when) open the Bucket list.
   The flight time is "about", from the home city in user_data.settings (home_lat, home_lon, home_name): with no
   home city there is no time at all, and one link "Set your home city". Nothing is measured from London.
   Device: writes localStorage 'tc-best' ({ entryId: '010000000000' }, the best months of each entry: nothing reads it
   since the profile's "Next up" card went in 4.0.1); reads 'tc-profile' (the profile's saved copy) for the home city before the account
   answers. Both are wiped at sign-out by account.js.

   The list itself is kept by plan.js (user_data.bucket); this file reads and writes it through window.TCPlan.
   Figures come from window.TripCompass (map.js) and, for a city, from its destination. Shapes come from TCWorld.
   Nothing here calls an outside service, and the map has no tiles.

   An entry:  { id, text, place, done, country, lat, lon, first, code, stops, best, note }
              country = a shape's name; lat/lon = a pin (first = its name); code = one of the cities. All optional.
              stops = further places of the same entry, [{ lat, lon, country, name }], for a trip through several places.
              best = the months the person says are best (twelve 0s and 1s), in place of the app's; note = a line of their own.
              doneOn = the day it was ticked done ('YYYY-MM-DD'); both = the names of the people it was copied from.
   The places of an entry can be typed as pins, or pasted: an assistant's answer, Google Maps links or an export
   (TCLib.parsePlaces). Pasted text is data: it is checked, cut to length and escaped like everything else.
   "Plan this trip" hands the places to the trip form through sessionStorage (tc-newtrip), on this device only. */
(function () {
'use strict';
var P = window.TCPlan, tc = window.TripCompass, W = window.TCWorld, Lib = window.TCLib;
var $ = function (id) { return document.getElementById(id); };
var tabs = $('next-tabs'), pane = $('mylist');
if (!tabs || !pane) return;
if (!P || P.guest || !Lib) return;                       // not signed in: the front page, drawn by visitor.js

var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
var SHORT = MONTHS.map(function (m) { return m.slice(0, 3); }), MON = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
var RISK = ['', 'Low risk', 'Moderate-low risk', 'Moderate-high risk', 'Elevated risk', 'Extreme risk'];
// Shape names that are abbreviated in the map data, written out for people.
var FULL = { 'Bosnia and Herz.': 'Bosnia and Herzegovina', 'Central African Rep.': 'Central African Republic', 'Dem. Rep. Congo': 'DR Congo', 'Dominican Rep.': 'Dominican Republic',
  'Eq. Guinea': 'Equatorial Guinea', 'Falkland Is.': 'Falkland Islands', 'Fr. S. Antarctic Lands': 'French Southern Lands', 'N. Cyprus': 'Northern Cyprus', 'S. Sudan': 'South Sudan',
  'Solomon Is.': 'Solomon Islands', 'W. Sahara': 'Western Sahara', 'eSwatini': 'Eswatini', 'Macedonia': 'North Macedonia', 'Turkey': 'Türkiye', 'United States of America': 'United States' };
var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
var show = function (n) { return FULL[n] || n; };
var shapes = W ? W.shapes().filter(function (s) { return s.name !== 'Antarctica'; }) : [];
var isShape = {}; shapes.forEach(function (s) { isShape[s.name] = 1; });
var sort = 'soon', editing = '', pts = [], pinMode = false, map = null, layer = null, pins = null, note = '', best = '000000000000';
var MAXP = 20;   // places in one entry
var HOME = null;   // the person's home city, { at: [lat, lon], name }, from user_data.settings; null = none set
var FRIENDS = [];  // the bucket lists of friends who share theirs: [{ owner, name, color, entries }] (see loadFriends)
function lsGet(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
function homeOf(s) {
  if (!s || typeof s.home_lat !== 'number' || typeof s.home_lon !== 'number' || Math.abs(s.home_lat) > 90 || Math.abs(s.home_lon) > 180) return null;
  return { at: [s.home_lat, s.home_lon], name: String(s.home_name || s.home || 'home').slice(0, 60) };
}
function placesOf(x) {
  var out = []; if (typeof x.lat === 'number') out.push({ name: x.first || '', lat: x.lat, lon: x.lon });
  (x.stops || []).forEach(function (s) { out.push({ name: s.name || '', lat: s.lat, lon: s.lon }); });
  return out;
}
function namesOf(x) { return placesOf(x).map(function (p) { return p.name; }).filter(Boolean); }

// ---------- what the app knows about one entry ----------
function countryOf(x) { var d = x.code && P.known()[x.code]; return d ? P.countryOf(d) : (isShape[x.country] ? x.country : ''); }
function countries(x) {
  var out = [], add = function (c) { if (c && out.indexOf(c) < 0) out.push(c); };
  add(countryOf(x)); (x.stops || []).forEach(function (s) { add(isShape[s.country] ? s.country : ''); });
  return out;
}
function facts(x) {
  var d = x.code && P.known()[x.code], c = countryOf(x), f = { country: c, city: d ? d.n : '', best: '', wait: -1, safety: null, cost: null, nogo: false, url: '', mins: null };
  if (d) f.best = Lib.bestMonths(d.w);
  else if (c && tc && tc.tourismScore) {
    var v = []; for (var m = 0; m < 12; m++) { var a = tc.tourismScore(c, m, 'sight'), b = tc.tourismScore(c, m, 'beach'); v.push(a == null ? b : b == null ? a : Math.max(a, b)); }
    f.best = Lib.topMonths(v, 3);
  }
  if (f.best) f.wait = Lib.monthsUntil(f.best, new Date().getMonth());
  if (c && tc) {
    f.safety = tc.safety[c] || null; f.cost = tc.costTier ? tc.costTier(c) : null; f.nogo = !!(tc.noTravel && tc.noTravel.has(c)); f.url = (tc.fcdoURL && tc.fcdoURL(c)) || '';
  }
  // Flight time: from the person's home city, by great-circle distance to the pin, or to the country's main city. No home city, no time.
  var at = typeof x.lat === 'number' ? [x.lat, x.lon] : c && tc && tc.cityPoint ? tc.cityPoint(c) : null;
  if (HOME && at) { var far = Lib.km(HOME.at, at); if (far >= 100) { f.mins = Lib.flightMinutes(far); f.about = Lib.aboutFlight(far); } }
  // A trip through several countries: the months that are good in every one, and the highest risk and cost.
  f.all = countries(x); f.shared = false;
  if (f.all.length > 1) {
    var parts = f.all.map(function (n) { return facts({ country: n }); });
    var both = parts.reduce(function (a, p) { if (!p.best) return a; if (a === null) return p.best; return a.split('').map(function (ch, i) { return ch === '1' && p.best.charAt(i) === '1' ? '1' : '0'; }).join(''); }, null);
    if (both && both.indexOf('1') >= 0) { f.shared = true; f.best = both; f.wait = Lib.monthsUntil(both, new Date().getMonth()); }
    parts.forEach(function (p) { if (p.safety && (!f.safety || p.safety.l > f.safety.l)) f.safety = p.safety; if (p.cost && (!f.cost || p.cost.idx > f.cost.idx)) f.cost = p.cost; if (p.nogo) f.nogo = true; });
  }
  // The person's own months come before the app's.
  if (typeof x.best === 'string' && /^[01]{12}$/.test(x.best) && x.best.indexOf('1') >= 0) { f.best = x.best; f.own = true; f.wait = Lib.monthsUntil(x.best, new Date().getMonth()); }
  return f;
}
function whereOf(x, f) { return f.all.length > 1 ? f.all.map(show).join(' · ') : f.city ? f.city + ', ' + show(f.country) : f.country ? show(f.country) + (x.place ? ' · ' + x.place : '') : x.place || ''; }
// The same figures in one line, for a list someone shared (plan.js shows it under Sharing).
function line(x) {
  var f = facts(x), out = [];
  if (f.best) out.push('Best in ' + Lib.monthRanges(f.best, SHORT));
  if (f.safety) out.push(RISK[f.safety.l]);
  if (f.cost) out.push(f.cost.label + ' cost');
  if (f.mins != null) out.push(f.about + ' from ' + HOME.name);
  return out.join(' · ');
}
// What the app knows about an entry, as the inside of a card. Used for the person's own list and for a list shared with them.
function body(x, f) {
  var h = '', names = namesOf(x);
  if (names.length) h += '<p class="mlstop"><b>Places:</b> ' + esc(names.join(' \u00b7 ')) + '</p>';
  if (x.note) h += '<p class="mlstop">' + esc(x.note) + '</p>';
  if (f.country || f.mins != null || f.best) {
    h += '<dl class="mlfacts">';
    if (f.best) h += '<div><dt>' + (f.own ? 'Best months (chosen)' : 'Best months') + '</dt><dd>' + esc(Lib.monthRanges(f.best, SHORT) || 'all year') + '</dd></div>'
      + '<div><dt>Now</dt><dd' + (f.wait === 0 ? ' class="good"' : '') + '>' + (f.wait === 0 ? 'A good time to go' : 'Better from ' + MONTHS[(new Date().getMonth() + f.wait) % 12]) + '</dd></div>';
    if (f.safety) h += '<div><dt>Safety</dt><dd>' + RISK[f.safety.l].replace(' risk', '') + ' risk, ' + f.safety.l + '/5</dd></div>';
    if (f.cost) h += '<div><dt>Cost</dt><dd>' + esc(f.cost.label) + '</dd></div>';
    if (f.mins != null) h += '<div><dt>Flight from ' + esc(HOME.name) + '</dt><dd>' + esc(f.about) + '</dd></div>';
    h += '</dl>';
    if (f.all.length > 1) h += '<details class="mlby"><summary>By country</summary><p class="mlnote">' + (f.own ? 'The months are the ones chosen for this entry' : f.shared ? 'Months that are good at every stop' : 'No month is good at every stop: the months are for ' + esc(show(f.all[0]))) + '; the highest risk and cost of the ' + f.all.length + ' countries.</p>'
      + f.all.map(function (n) { return '<p class="mlstop"><b>' + esc(show(n)) + '</b> ' + esc(line({ country: n })) + '</p>'; }).join('') + '</details>';
    if (f.nogo) h += '<p class="mlwarn">The UK government advises against all travel ' + (f.all.length > 1 ? 'to one of these countries.' : 'here.') + '</p>';
    if (f.country && !f.best && !f.safety) h += '<p class="mlnote">The app has no figures for ' + esc(show(f.country)) + ' yet.</p>';
  } else h += '<p class="mlnote">' + (names.length ? '' : 'Add a country to see when to go and how far it is.') + '</p>';
  return h;
}
function card(x) {
  var f = facts(x), where = whereOf(x, f), h = '<li class="mlcard tc-card' + (x.done ? ' done' : '') + '" data-id="' + esc(x.id) + '"><label class="mlhead"><input type="checkbox" data-done="' + esc(x.id) + '"' + (x.done ? ' checked' : '') + ' aria-label="Done">'
    + '<span><b>' + esc(x.text) + '</b>' + (where ? '<small>' + esc(where) + '</small>' : '') + '</span></label>';
  if (x.both && x.both.length) h += '<p class="mlboth">Wanted by you and ' + esc(x.both.join(', ')) + '</p>';
  h += body(x, f);
  if (!f.best && !x.done) h += '<p class="mlnote">No season data for this entry yet.</p>';
  // what the people who opened the link to this list said about the entry
  var pk = (P.picksOnMine ? P.picksOnMine() : {})[x.id];
  if (pk && (pk.i.length || pk.x.length)) h += '<span class="wchips">' + pk.i.map(function (n) { return '<i class="wchip t" title="' + esc(n) + ': Interested">' + esc(n) + ' \u2605</i>'; }).join('')
    + pk.x.map(function (n) { return '<i class="wchip no" title="' + esc(n) + ': Not interested">' + esc(n) + ' \u2715</i>'; }).join('') + '</span>';
  h += '<p class="mlacts">' + (x.done ? '' : '<a class="btn" data-plan="' + esc(x.id) + '" href="' + esc(guideLink(x, f, where)) + '">Plan this trip</a>') + (f.url ? '<a class="tc-textbtn" href="' + esc(f.url) + '" target="_blank" rel="noopener">UK travel advice</a>' : '')
    + '<button type="button" class="tc-textbtn" data-edit="' + esc(x.id) + '">Change</button><button type="button" class="tc-textbtn" data-rm="' + esc(x.id) + '">Remove</button></p></li>';
  return h;
}
// Start a trip guide from an entry: its name, where it is, and the first good month go to the trip form.
function guideLink(x, f, where) {
  var q = 'guide/?new=1&name=' + encodeURIComponent(x.text.slice(0, 40)) + '&city=' + encodeURIComponent((where || x.text).slice(0, 60));
  if (f.best && f.wait >= 0) q += '&month=' + (new Date().getMonth() + f.wait) % 12;
  if (x.code && P.known()[x.code]) q += '&dest=' + encodeURIComponent(x.code);
  if (placesOf(x).length) q += '&from=' + encodeURIComponent(x.id);   // the places travel in sessionStorage, written when the link is pressed
  return q;
}
// ---------- Shared with you ----------
// One group per person: { key, owner, name, color, link (true = shared by link), items }. A list shared by link comes
// first; a friend's entry that the same person already shares by link (same name, same title) is shown once.
function sharedGroups() {
  var out = [], seen = {};
  (P.sharedBuckets ? P.sharedBuckets() : []).forEach(function (s) {
    s.items.forEach(function (x) { seen[String(s.name).toLowerCase() + '|' + String(x.text).toLowerCase()] = 1; });
    out.push({ key: s.id, name: s.name, color: s.color, link: true, items: s.items });
  });
  FRIENDS.forEach(function (g) {
    var items = g.entries.filter(function (x) { var twin = g.name.toLowerCase() + '|' + String(x.text).toLowerCase(); if (seen[twin]) return false; seen[twin] = 1; return true; });
    if (items.length) out.push({ key: 'f:' + g.owner, name: g.name, color: g.color, link: false, items: items });
  });
  return out;
}
// A list shared by link keeps what 3.1 showed (the figures, and two buttons to say what interests this person); a
// friend's list has the figures. Every entry has one button, "Add to my list", or says "On your list".
function sharedHtml() {
  var groups = sharedGroups(), mine = {};
  P.bucket().forEach(function (y) { mine[y.text.toLowerCase()] = 1; });
  if (!groups.length) return '<p class="mlquiet">Nothing is shared with you yet. Friends who share their bucket list appear here. <a href="profile/#friends">Invite a friend</a></p>';
  return groups.map(function (s) {
    var dot = '<i class="whodot" style="background:' + (/^#[0-9a-fA-F]{6}$/.test(s.color || '') ? s.color : '#566579') + '"></i>';
    return '<section class="tc-card mlshare" data-group="' + esc(s.key) + '"><div class="mlsh"><h3 class="mlshname">' + dot + esc(s.name) + '<small>' + (s.link ? 'Shared with a link' : 'A friend') + '</small></h3>'
      + (s.link ? '<button type="button" class="tc-textbtn" data-leave="' + esc(s.key) + '">Remove from my list</button>' : '') + '</div>'
      + (s.link ? '<p class="mlnote">Say which of these interest you. ' + esc(s.name) + ' sees your answers.</p>' : '')
      + '<ul class="mlrows">' + (s.items.length ? s.items.map(function (x) {
          var f = facts(x), where = whereOf(x, f), v = s.link ? P.pickOf(s.key, x.id) : '';
          return '<li' + (x.done ? ' class="done"' : '') + '><div class="mlhead"><span><b>' + esc(x.text) + '</b>' + (where ? '<small>' + esc(where) + '</small>' : '') + '</span></div>' + body(x, f)
            + (s.link ? '<div class="mlpick"><button type="button" data-share="' + esc(s.key) + '" data-item="' + esc(x.id) + '" data-v="i" aria-pressed="' + (v === 'i') + '">Interested</button>'
              + '<button type="button" data-share="' + esc(s.key) + '" data-item="' + esc(x.id) + '" data-v="x" aria-pressed="' + (v === 'x') + '">Not interested</button></div>' : '')
            + '<p class="mlacts">' + (mine[String(x.text).toLowerCase()] ? '<span class="mlhave">On your list</span>' : '<button type="button" class="btn" data-copy="' + esc(x.id) + '" data-from="' + esc(s.key) + '">Add to my list</button>') + '</p></li>';
        }).join('') : '<li class="mlnote">Empty for now.</li>') + '</ul></section>';
  }).join('');
}
// The bucket lists of friends. The database decides what comes through: friends() gives the person's friends, and
// friend_bucket(friend) gives a friend's entries only when that friend switched sharing on (never a note). At most 20
// friends are asked. A database without the 4.0 update, no friends or no connection: no lists.
var askedFriends = false;
function loadFriends() {
  var sb = P.sb && P.sb(), uid = P.uid && P.uid();
  if (askedFriends || !sb || !uid || !sb.rpc) return;
  askedFriends = true;
  var none = function () { return []; }, got;
  try {
    got = sb.rpc('friends').then(function (r) {
      if (!r || r.error || !Array.isArray(r.data)) return [];
      var list = r.data.filter(function (f) { return f && typeof f.user_id === 'string' && f.user_id && f.user_id !== uid; }).slice(0, 20);
      return Promise.all(list.map(function (f) {
        var skip = function () { return null; };
        try {
          return sb.rpc('friend_bucket', { p_user: f.user_id }).then(function (b) {
            if (!b || b.error || !Array.isArray(b.data) || !b.data.length) return null;
            var entries = b.data.slice(0, 200).filter(function (x) { return x && typeof x.text === 'string' && x.text.trim() && x.id != null; }).map(friendEntry);
            return entries.length ? { owner: f.user_id, name: String(typeof f.name === 'string' && f.name.trim() ? f.name.trim() : 'Someone').slice(0, 60), color: f.color, entries: entries } : null;
          }, skip);
        } catch (e) { return null; }
      })).then(function (groups) { return groups.filter(Boolean); }, none);
    }, none);
  } catch (e) { got = []; }
  Promise.resolve(got).then(function (list) { FRIENDS = Array.isArray(list) ? list : []; if (FRIENDS.length && !pane.hidden) render(); }, function () { });
}
// A friend's entry as the page uses it: only the fields the page knows, each checked. Whatever else arrives is dropped,
// a note included (the database does not send one).
function friendEntry(x) {
  var o = { id: String(x.id).slice(0, 40), text: String(x.text).trim().slice(0, 120), place: typeof x.place === 'string' ? x.place.slice(0, 60) : '', done: x.done === true };
  if (typeof x.country === 'string' && x.country) o.country = x.country.slice(0, 60);
  if (typeof x.lat === 'number' && typeof x.lon === 'number' && Math.abs(x.lat) <= 90 && Math.abs(x.lon) <= 180) { o.lat = x.lat; o.lon = x.lon; if (typeof x.first === 'string' && x.first) o.first = x.first.slice(0, 60); }
  if (typeof x.best === 'string' && /^[01]{12}$/.test(x.best)) o.best = x.best;
  if (Array.isArray(x.stops)) o.stops = x.stops.slice(0, 19).filter(function (s) { return s && typeof s.lat === 'number' && typeof s.lon === 'number'; }).map(function (s) { var q = { lat: s.lat, lon: s.lon }; if (typeof s.country === 'string' && s.country) q.country = s.country.slice(0, 60); if (typeof s.name === 'string' && s.name) q.name = s.name.slice(0, 60); return q; });
  return o;
}
// Copy an entry someone shares onto my own list: once (matched by its title), without their note, marked with their name.
function addShared(key, id) {
  var g = sharedGroups().filter(function (s) { return s.key === key; })[0], src = g && g.items.filter(function (y) { return String(y.id) === id; })[0], list = P.bucket().slice();
  var tell = function (m) { if ($('ml-shmsg')) $('ml-shmsg').textContent = m; };
  if (!src) return;
  if (list.some(function (y) { return y.text.toLowerCase() === String(src.text).toLowerCase(); })) { tell('That is already on your list.'); render(); return; }
  if (list.length >= 200) { tell('Your list is full: remove something first.'); return; }
  var copy = copyOf(src);
  delete copy.note;                 // a note is the other person's own: it is never copied
  copy.both = [g.name];
  list.push(copy); note = ''; P.setBucket(list, '');   // the same door as the form: cleaned, kept on the device, saved to the account
  tell('Added to your list: ' + src.text + '.');
}
function ordered(list) {
  var F = {}; list.forEach(function (x) { F[x.id] = facts(x); });
  var big = 1e9, key = { soon: function (f) { return f.wait < 0 ? big : f.wait; }, safety: function (f) { return f.safety ? f.safety.l * 1000 + f.safety.r : big; },
    cost: function (f) { return f.cost ? f.cost.idx : big; }, far: function (f) { return f.mins == null ? big : f.mins; } }[sort];
  return list.slice().sort(function (a, b) { return (a.done ? 1 : 0) - (b.done ? 1 : 0) || key(F[a.id]) - key(F[b.id]); });
}

// ---------- the page ----------
function render() {
  var list = P.bucket(), rows = ordered(list), now = new Date().getMonth(), F = {}, cache = {};
  list.forEach(function (x) { F[x.id] = facts(x); if (F[x.id].best) cache[x.id] = F[x.id].best; });
  try { localStorage.setItem('tc-best', JSON.stringify(cache)); } catch (e) { }   // kept on the device; nothing reads it since the profile's "Next up" card went (4.0.1)
  // One list, in the chosen order, the entries already done last. No groups.
  var open = rows.filter(function (x) { return !x.done; }), done = rows.length - open.length;
  $('ml-list').innerHTML = rows.length ? rows.map(card).join('')
    : '<li class="empty">Your bucket list is empty. Press Add a destination, or tap a country on the map, and the app shows when to go, how safe it is and what it costs.</li>';
  if (document.body.getAttribute('data-view') === 'map' && $('page-sub')) $('page-sub').textContent = rows.length ? open.length + (open.length === 1 ? ' place' : ' places') + ' to go' + (done ? ' \u00b7 ' + done + ' done' : '') : '';
  $('ml-sortwrap').hidden = list.length < 2;
  var farOpt = $('ml-sort').querySelector('option[value="far"]'); if (farOpt) farOpt.hidden = farOpt.disabled = !HOME;
  if (!HOME && sort === 'far') { sort = 'soon'; $('ml-sort').value = 'soon'; }
  $('ml-home').hidden = !!HOME || !list.length;
  $('ml-farnote').textContent = HOME ? 'Flight time is an estimate from ' + HOME.name + ', by straight-line distance.' : '';
  var timed = open.filter(function (x) { return F[x.id].best; });
  $('ml-when').hidden = !timed.length;
  $('ml-whennote').textContent = timed.length ? 'A filled square is a good month. Read down a column to see where you could go in that month.' : list.length ? 'No best months are known for these entries yet. Add a country or your own best months to an entry.' : 'Add a destination and its best months show here.';
  $('ml-when').innerHTML = '<div class="wrow whead"><span></span>' + MON.map(function (m, i) { return '<i' + (i === now ? ' class="now"' : '') + ' title="' + MONTHS[i] + '">' + m + '</i>'; }).join('') + '</div>'
    + timed.map(function (x) { var f = facts(x); return '<div class="wrow"><span>' + esc(x.text) + '</span>' + f.best.split('').map(function (c, i) { return '<i class="' + (c === '1' ? 'on' : '') + (i === now ? ' now' : '') + '" title="' + MONTHS[i] + (c === '1' ? ': a good month' : '') + '"></i>'; }).join('') + '</div>'; }).join('');
  $('ml-msg').textContent = note;
  $('ml-shared').innerHTML = sharedHtml();
  drawMap();
}
// The places of the entry in the form: one line each, with a name to fill in and a way to take it out.
function drawPlaces() {
  $('ml-placeswrap').hidden = !pts.length;
  $('ml-places').innerHTML = pts.map(function (p, i) {
    return '<li><span>' + (i + 1) + '</span><input data-pn="' + i + '" maxlength="60" value="' + esc(p[3] || '') + '" placeholder="Name of this place' + (p[2] ? ' in ' + esc(show(p[2])) : '') + '" aria-label="Name of place ' + (i + 1) + '" autocomplete="off">'
      + '<button type="button" class="x" data-px="' + i + '" aria-label="Remove place ' + (i + 1) + '">Remove</button></li>'; }).join('');
}
function drawBest() {
  $('ml-best').innerHTML = MON.map(function (m, i) { return '<button type="button" data-m="' + i + '" aria-pressed="' + (best.charAt(i) === '1') + '" title="' + MONTHS[i] + '" aria-label="' + MONTHS[i] + '">' + SHORT[i] + '</button>'; }).join('');
}
function addPlaces(text) {
  var r = Lib.parsePlaces(text), room = MAXP - pts.length, have = {}, added = 0;
  pts.forEach(function (p) { if (p[3]) have[p[3].toLowerCase()] = 1; });
  r.places.forEach(function (p) {
    if (added >= room || have[p.name.toLowerCase()]) return; have[p.name.toLowerCase()] = 1;
    pts.push([p.lat, p.lon, Lib.shapeAt(p.lon, p.lat, shapes) || Lib.shapeAt(p.lon + 360, p.lat, shapes) || '', p.name]); added++;
  });
  if (added) { $('ml-paste').value = ''; if (pts[0][2] && !$('ml-city').value && !$('ml-country').value) $('ml-country').value = pts[0][2]; }
  setPinMode(false); drawPlaces(); drawMap();
  $('ml-pinnote').textContent = added ? added + (added === 1 ? ' place added.' : ' places added.') + (r.skipped ? ' ' + r.skipped + (r.skipped === 1 ? ' line' : ' lines') + ' had no usable coordinates.' : '') + ' Press ' + $('ml-add').textContent + ' to keep them.'
    : !r.places.length ? 'No place with coordinates found in that text. Each place needs a name, a latitude and a longitude.' : pts.length >= MAXP ? 'An entry holds up to ' + MAXP + ' places.' : 'Those places are already in the list.';
}
function say(t) { note = t || ''; if ($('ml-msg')) $('ml-msg').textContent = note; }
function openForm(on) { $('ml-form').hidden = !on; $('ml-new').hidden = !!on; }
// A copy of an entry from a list someone shared, as a new entry of my own: the same places and months; not done.
// (addShared takes the note out before it is kept.)
function copyOf(x) {
  var o = { id: Math.random().toString(36).slice(2, 10), text: String(x.text || '').slice(0, 120), place: '', done: false };
  ['country', 'code', 'lat', 'lon', 'first', 'best', 'note'].forEach(function (k) { if (x[k] != null && x[k] !== '') o[k] = x[k]; });
  if (Array.isArray(x.stops)) o.stops = x.stops.slice(0, 19).map(function (s) { var q = { lat: s.lat, lon: s.lon }; if (s.country) q.country = s.country; if (s.name) q.name = s.name; return q; });
  return o;
}
function resetForm() {
  editing = ''; pts = []; best = '000000000000'; setPinMode(false); drawPlaces(); drawBest();
  $('ml-text').value = ''; $('ml-country').value = ''; $('ml-city').value = ''; $('ml-note').value = ''; $('ml-paste').value = ''; $('ml-more').open = false; $('ml-own').open = false;
  $('ml-add').textContent = 'Add to my bucket list'; $('ml-pinnote').textContent = ''; openForm(false);
}
function setPinMode(on) {
  pinMode = !!on; $('ml-pin').setAttribute('aria-pressed', String(pinMode)); $('ml-pin').textContent = pinMode ? 'Now tap the map' : (pts.length ? 'Add another pin' : 'Drop a pin on the map');
  $('ml-pin').hidden = !pinMode && pts.length >= MAXP; $('ml-unpin').hidden = !pts.length;
  pane.classList.toggle('pinning', pinMode);
}
function submit() {
  var text = String($('ml-text').value || '').trim().slice(0, 120), country = $('ml-country').value, code = $('ml-city').value, list = P.bucket().slice();
  if (code && !P.known()[code]) code = '';
  if (!text) text = code ? 'Visit ' + P.known()[code].n : country ? 'Visit ' + show(country) : '';
  if (!text) { say('Write what you would like to do, or choose a country.'); return; }
  var old = editing && list.filter(function (x) { return x.id === editing; })[0];
  if (!old && list.length >= 200) { say('The list is full: remove something first.'); return; }
  var x = old || { id: Math.random().toString(36).slice(2, 10), place: '', done: false };
  x.text = text; x.country = code ? '' : country; x.code = code;
  if (pts.length) { x.lat = pts[0][0]; x.lon = pts[0][1]; x.first = pts[0][3] || ''; } else { delete x.lat; delete x.lon; delete x.first; }
  if (pts.length > 1) x.stops = pts.slice(1).map(function (p) { var s = { lat: p[0], lon: p[1] }; if (p[2]) s.country = p[2]; if (p[3]) s.name = p[3]; return s; }); else delete x.stops;
  x.best = best; x.note = String($('ml-note').value || '').trim().slice(0, 200);   // cleanBucket drops an empty choice of months and an empty note
  if (!code && !x.country && pts.length && pts[0][2]) x.country = pts[0][2];
  if (!old) list.push(x);
  var msg = old ? 'Changed.' : 'Added.'; resetForm(); note = msg; P.setBucket(list, msg);
}
function edit(id) {
  var x = P.bucket().filter(function (y) { return y.id === id; })[0]; if (!x) return;
  editing = id; pts = typeof x.lat === 'number' ? [[x.lat, x.lon, '', x.first || '']].concat((x.stops || []).map(function (s) { return [s.lat, s.lon, s.country || '', s.name || '']; })) : [];
  best = x.best || '000000000000'; setPinMode(false); drawPlaces(); drawBest(); $('ml-note').value = x.note || ''; $('ml-own').open = !!(x.best || x.note);
  $('ml-text').value = x.text; $('ml-city').value = x.code && P.known()[x.code] ? x.code : ''; $('ml-country').value = !$('ml-city').value && isShape[x.country] ? x.country : '';
  $('ml-add').textContent = 'Save the change'; openForm(true); $('ml-pinnote').textContent = pts.length ? 'This entry has ' + (pts.length === 1 ? 'one place.' : pts.length + ' places.') : '';
  say(''); $('ml-text').focus(); if ($('ml-form').scrollIntoView) $('ml-form').scrollIntoView({ block: 'center' });
}

// ---------- the map of the list ----------
function drawMap() {
  var L = window.L; if (!L || !shapes.length || pane.hidden || !$('ml-map').offsetWidth) return;   // Leaflet needs a size: wait until Explore is on screen
  var list = P.bucket(), on = {}; list.forEach(function (x) { if (!x.done) countries(x).forEach(function (c) { on[c] = 1; }); });
  if (!map) {
    map = L.map($('ml-map'), { minZoom: 0, maxZoom: 6, zoomSnap: 0.25, attributionControl: false, maxBounds: [[-85, -200], [85, 200]] });
    layer = L.geoJSON(W.geojson(), {
      filter: function (f) { return f.properties.name !== 'Antarctica'; },
      style: function () { return { className: 'lshape', weight: 0.6 }; },
      onEachFeature: function (f, lyr) { var t = document.createElement('span'); t.textContent = show(f.properties.name); lyr.bindTooltip(t, { sticky: true }); lyr.on('click', function (e) { if (!pinMode) offer(f.properties.name, e.latlng); }); }
    }).addTo(map);
    pins = L.layerGroup().addTo(map);
    map.on('click', function (e) {
      if (!pinMode) return;
      var lat = Math.round(e.latlng.lat * 1e4) / 1e4, lon = Math.round(((e.latlng.lng + 540) % 360 - 180) * 1e4) / 1e4;
      var c = Lib.shapeAt(lon, lat, shapes) || Lib.shapeAt(lon + 360, lat, shapes);
      if (pts.length < MAXP) pts.push([lat, lon, c || '', '']); setPinMode(false); drawPlaces();
      if (c && pts.length === 1 && !$('ml-city').value) $('ml-country').value = c;
      var names = []; pts.forEach(function (p) { if (p[2] && names.indexOf(show(p[2])) < 0) names.push(show(p[2])); });
      $('ml-pinnote').textContent = (pts.length === 1 ? 'Pin set' : pts.length + ' pins set') + (names.length ? ' in ' + names.join(', ') : '') + '. Give it a name above, add another pin for the next stop, or press ' + $('ml-add').textContent + ' to keep ' + (pts.length === 1 ? 'it.' : 'them.');
      drawMap(); var last = $('ml-places').querySelector('[data-pn="' + (pts.length - 1) + '"]'); if (last) last.focus();
    });
    map.fitBounds([[-55, -168], [78, 180]]);
  }
  layer.eachLayer(function (l) { var el = l.getElement && l.getElement(); if (el) el.classList.toggle('on', !!on[l.feature.properties.name]); });
  pins.clearLayers();
  var dot = function (lat, lon, label, cls) { var t = document.createElement('span'); t.textContent = label; L.circleMarker([lat, lon], { radius: 6, weight: 2, className: 'lpin' + (cls || '') }).bindTooltip(t).addTo(pins); };
  list.forEach(function (x) {
    var d = x.code && P.known()[x.code];
    if (typeof x.lat === 'number') placesOf(x).forEach(function (p) { dot(p.lat, p.lon, p.name ? p.name + ' (' + x.text + ')' : x.text, x.done ? ' done' : ''); });
    else if (d && tc && tc.cityPoint) { var p = tc.cityPoint(P.countryOf(d)); if (p) dot(p[0], p[1], x.text + ' (' + d.n + ', shown at the country’s main city)', x.done ? ' done' : ''); }
  });
  if (!editing || pts.length) pts.forEach(function (p, i) { dot(p[0], p[1], p[3] || 'Place ' + (i + 1), ' fresh'); });
}
function offer(name, at) {
  var box = document.createElement('div'), b = document.createElement('b'), p = document.createElement('p'), btn = document.createElement('button');
  var have = P.bucket().some(function (x) { return countries(x).indexOf(name) >= 0; });
  b.textContent = show(name); p.textContent = have ? 'On your bucket list.' : ''; btn.type = 'button'; btn.className = 'btn'; btn.textContent = have ? 'Add another entry here' : 'Add to my bucket list';
  btn.onclick = function () { map.closePopup(); openForm(true); $('ml-city').value = ''; $('ml-country').value = name; if (!$('ml-text').value) $('ml-text').value = 'Visit ' + show(name); say(''); $('ml-text').focus(); $('ml-text').select(); };
  box.appendChild(b); if (have) box.appendChild(p); box.appendChild(btn);
  window.L.popup().setLatLng(at).setContent(box).openOn(map);
}

// ---------- the tabs of the section ----------
function drawTabs() {
  var items = [{ id: 'when', label: 'Bucket list', href: '#map' }];
  if (P.admin && P.admin()) items.push({ id: 'routes', label: 'Route planner', href: '#routes' });       // the admin's own tool
  else if (P.places && P.places()) items.push({ id: 'routes', label: 'Places', href: '#routes' });       // the admin's circle; the database says who
  var view = document.body.getAttribute('data-view');
  if (window.TCNav) window.TCNav.subtabs(tabs, items, view === 'routes' ? 'routes' : 'when');
  var home = view === 'home';
  tabs.hidden = home;
  if ($('next-foot')) $('next-foot').hidden = home;
}
// The Bucket list is the only view this file draws; plan.js calls this whenever it opens (old addresses included).
function showList() {
  pane.hidden = false;
  render(); if (map) map.invalidateSize();
  drawTabs();
}
// The home city: first from the profile's saved copy on this device, then from the account.
function setHome(h) {
  var was = HOME ? HOME.at.join() + HOME.name : '', now = h ? h.at.join() + h.name : '';
  HOME = h; if (tc && tc.setHome) tc.setHome(h);
  if (was !== now && !pane.hidden) render();
}
var asked = false;
function loadHome() {
  var sb = P.sb && P.sb(), uid = P.uid && P.uid();
  if (!HOME) { var c = lsGet('tc-profile'); if (c && c.settings && (!uid || c.uid === uid)) setHome(homeOf(c.settings)); }
  if (asked || !sb || !uid) return; asked = true;
  sb.from('user_data').select('settings').maybeSingle().then(function (r) { if (!r.error) setHome(homeOf(r.data && r.data.settings)); }, function () { });   // an old database has no settings: no home city, no flight time
}

// ---------- start ----------
$('ml-country').innerHTML = '<option value="">No country</option>' + shapes.map(function (s) { return [show(s.name), s.name]; }).sort(function (a, b) { return a[0] < b[0] ? -1 : 1; })
  .map(function (s) { return '<option value="' + esc(s[1]) + '">' + esc(s[0]) + '</option>'; }).join('');
$('ml-city').innerHTML = '<option value="">No city</option>' + P.dests().slice().sort(function (a, b) { return a.n < b.n ? -1 : 1; })
  .map(function (d) { return '<option value="' + esc(d.i) + '">' + esc(d.n + ', ' + d.co) + '</option>'; }).join('');
$('ml-city').onchange = function () { if ($('ml-city').value) $('ml-country').value = ''; };
$('ml-country').onchange = function () { if ($('ml-country').value) $('ml-city').value = ''; };
$('ml-form').addEventListener('submit', function (e) { e.preventDefault(); submit(); });
$('ml-cancel').onclick = function () { resetForm(); say(''); drawMap(); };
$('ml-new').onclick = function () { resetForm(); openForm(true); say(''); drawMap(); $('ml-text').focus(); if ($('ml-form').scrollIntoView) $('ml-form').scrollIntoView({ block: 'nearest' }); };
$('ml-unpin').onclick = function () { pts = []; setPinMode(false); drawPlaces(); $('ml-pinnote').textContent = 'Places removed.'; drawMap(); };
$('ml-places').addEventListener('input', function (e) { var i = e.target.getAttribute && e.target.getAttribute('data-pn'); if (i != null && pts[+i]) pts[+i][3] = String(e.target.value || '').trim().slice(0, 60); });
$('ml-places').addEventListener('click', function (e) { var b = e.target.closest('[data-px]'); if (!b) return; pts.splice(+b.getAttribute('data-px'), 1); setPinMode(false); drawPlaces(); drawMap(); $('ml-pinnote').textContent = 'Place removed.'; });
$('ml-best').addEventListener('click', function (e) { var b = e.target.closest('[data-m]'); if (!b) return; var i = +b.getAttribute('data-m'); best = best.slice(0, i) + (best.charAt(i) === '1' ? '0' : '1') + best.slice(i + 1); drawBest(); var again = $('ml-best').querySelector('[data-m="' + i + '"]'); if (again) again.focus(); });
// The question for an assistant holds the name of the entry and nothing else about the person.
$('ml-ask').onclick = function () {
  var what = String($('ml-text').value || '').trim().slice(0, 120);
  if (!what) { $('ml-pinnote').textContent = 'Write the name of the trip first, under What.'; $('ml-text').focus(); return; }
  var q = 'List the main places to visit on this trip: "' + what.replace(/"/g, '') + '".\nAnswer only with JSON and nothing else, in exactly this shape:\n{"places":[{"name":"Place name","lat":0.0000,"lon":0.0000}]}\nUp to 15 places, in the order a traveller would visit them. Use towns, parks and sights that have a clear point on the map, with accurate coordinates.';
  var done = function (ok) { $('ml-pinnote').textContent = ok ? 'Question copied. Paste it into ChatGPT or Claude, then paste the answer here and press Add these places.' : 'Copy the question from the box, paste it into ChatGPT or Claude, then replace it here with the answer.'; if (!ok) { $('ml-paste').value = q; $('ml-paste').select(); } };
  try { navigator.clipboard.writeText(q).then(function () { done(true); }, function () { done(false); }); } catch (e) { done(false); }
};
$('ml-use').onclick = function () { addPlaces($('ml-paste').value); };
$('ml-file').onchange = function () {
  var f = $('ml-file').files && $('ml-file').files[0]; if (!f) return;
  if (f.size > 2000000) { $('ml-pinnote').textContent = 'That file is too large: 2 MB at most.'; $('ml-file').value = ''; return; }
  var r = new FileReader(); r.onload = function () { addPlaces(String(r.result || '')); $('ml-file').value = ''; }; r.onerror = function () { $('ml-pinnote').textContent = 'That file could not be read.'; }; r.readAsText(f);   // read on this device; nothing is uploaded
};
$('ml-shared').addEventListener('click', function (e) {
  var b = e.target.closest('button'); if (!b) return;
  if (b.hasAttribute('data-copy')) { addShared(b.getAttribute('data-from'), b.getAttribute('data-copy')); return; }
  if (b.hasAttribute('data-leave')) { if (confirm('Remove this list from yours? The link opens it again.')) P.leave(b.getAttribute('data-leave')); return; }
  if (b.hasAttribute('data-share')) P.setPick(b.getAttribute('data-share'), b.getAttribute('data-item'), b.getAttribute('aria-pressed') === 'true' ? '' : b.getAttribute('data-v'));
});
$('ml-pin').onclick = function () { setPinMode(!pinMode); if (pinMode && $('ml-map').scrollIntoView) $('ml-map').scrollIntoView({ block: 'center' }); };
$('ml-sort').onchange = function () { sort = $('ml-sort').value; render(); };
$('ml-list').addEventListener('change', function (e) {
  var c = e.target.closest('[data-done]'); if (!c) return;
  var list = P.bucket().slice(), today = new Date(), day = today.getFullYear() + '-' + ('0' + (today.getMonth() + 1)).slice(-2) + '-' + ('0' + today.getDate()).slice(-2);
  list.forEach(function (x) { if (x.id === c.getAttribute('data-done')) { x.done = c.checked; if (c.checked) x.doneOn = day; else delete x.doneOn; } }); note = ''; P.setBucket(list, '');
});
$('ml-list').addEventListener('click', function (e) {
  var a = e.target.closest('a[data-plan]');
  if (a) {   // hand the places of this entry to the trip form, on this device only
    var it = P.bucket().filter(function (y) { return y.id === a.getAttribute('data-plan'); })[0];
    try { if (it && placesOf(it).length) sessionStorage.setItem('tc-newtrip', JSON.stringify({ id: it.id, name: it.text, places: placesOf(it).map(function (p, i) { return { name: p.name || 'Stop ' + (i + 1), lat: p.lat, lon: p.lon }; }) })); else sessionStorage.removeItem('tc-newtrip'); } catch (err) { }
    return;
  }
  var b = e.target.closest('button'); if (!b) return;
  if (b.hasAttribute('data-edit')) edit(b.getAttribute('data-edit'));
  if (b.hasAttribute('data-rm')) { var id = b.getAttribute('data-rm'), x = P.bucket().filter(function (y) { return y.id === id; })[0]; if (!x || !confirm('Remove "' + x.text + '" from your bucket list?')) return; if (editing === id) resetForm(); note = 'Removed.'; P.setBucket(P.bucket().filter(function (y) { return y.id !== id; }), 'Removed.'); }
});
drawBest();
window.TCMyList = { render: function () { if (!pane.hidden) render(); }, say: say, line: line, shown: showList };
window.addEventListener('tc-plan', function () { loadHome(); loadFriends(); drawTabs(); });
loadHome(); loadFriends();
showList();
if (P.redrawSharing) P.redrawSharing();   // lists shared with this person may have been drawn before this file loaded: add their figures
})();
