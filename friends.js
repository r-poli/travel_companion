/* Travel Companion: friends and the friends board (the Friends tab of Been, on the profile page).
   People become friends by a link, never by a search: there is no directory, no suggestion and no count of followers.
   Who may read what is decided by the database (db/4.0-profile.sql); this file only asks and shows.

   Asks:    friend_link(), friend_link_reset(), friend_peek(p_token), friend_accept(p_token), friend_end(p_user),
            friends(), friend_profile(p_user), friend_bucket(p_user); reads user_data.settings and user_data.bucket.
   Writes:  user_data.settings.share_bucket (every other setting is kept) and, for "Add to my list", one new entry at
            the end of the person's own user_data.bucket. Friendships are made and ended only by the functions above.
   Device:  sessionStorage 'tc-friend' (the secret part of a friend link that was opened, until it is answered) and
            'tc-friend-note' (which message to show after the page reloads). Nothing in localStorage.
   Address: a friend link is <site>profile/#friend=<token>. The token is after the #, so it is never sent to a server.
            This file takes it out of the address bar as soon as the page opens.
   Page:    profile.js calls TCFriends.mount(section, { sb, uid, name, data }) when #friends opens. A link that was
            opened makes this file send the page to #friends, so the question is asked as soon as the profile has loaded.

   Everything that comes from another person (names, objective labels, bucket list entries, country codes) is escaped
   with esc(); a colour is used only when it is six hexadecimal digits, and is set through the element, not in markup. */
(function (root) {
'use strict';
var L = root.TCLib || (typeof module !== 'undefined' && module.exports && typeof require === 'function' ? require('./lib.js') : null);
var doc = root.document;

// ---------- the logic (no page needed; tests/web/friends.test.js) ----------
var KEYS = [['countries', 'Countries', 'country', 'countries'], ['continents', 'Continents', 'continent', 'continents'], ['flights', 'Flights', 'flight', 'flights'], ['km', 'Km', 'km', 'km']];
var TOKEN = /^[A-Za-z0-9_-]{16,128}$/;
var SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
var esc = function (s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); };
var fmtN = function (n) { return Math.round(n).toLocaleString('en-GB'); };
var isObj = function (v) { return !!v && typeof v === 'object' && !Array.isArray(v); };
function txt(v, max) { return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : ''; }
// '#friend=<token>' -> the token, or '' when the address holds no usable one
function tokenOf(hash) { var m = /^#?friend=([^&]*)$/.exec(String(hash == null ? '' : hash)); return m && TOKEN.test(m[1]) ? m[1] : ''; }
function isLink(hash) { return /^#?friend=/.test(String(hash == null ? '' : hash)); }
function linkFor(site, token) { return TOKEN.test(String(token || '')) ? String(site || '') + 'profile/#friend=' + token : ''; }
function okColor(c) { return typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c) ? c : ''; }
function cleanName(n) { return txt(n, 60) || 'Someone'; }
function initials(name) { var w = String(name || '').trim().split(/\s+/).filter(Boolean); return ((w[0] || '?').charAt(0) + (w.length > 1 ? w[w.length - 1].charAt(0) : (w[0] || '').charAt(1))).toUpperCase(); }
function whole(v, max) { return typeof v === 'number' && isFinite(v) && v > 0 ? Math.min(max, Math.round(v)) : 0; }
// What a friend's summary may hold, checked again here: numbers in range, codes that look like codes, text cut to length.
function cleanSummary(s) {
  if (!isObj(s)) return null;
  var o = { countries: whole(s.countries, 250), continents: whole(s.continents, 6), flights: whole(s.flights, 1e6), km: whole(s.km, 1e10),
    countries_year: whole(s.countries_year, 250), continents_year: whole(s.continents_year, 6), flights_year: whole(s.flights_year, 1e6), km_year: whole(s.km_year, 1e10) };
  o.codes = (Array.isArray(s.codes) ? s.codes : []).filter(function (c) { return typeof c === 'string' && /^[A-Z]{2}$/.test(c); }).slice(0, 250);
  o.stamps = (Array.isArray(s.stamps) ? s.stamps : []).filter(function (e) { return isObj(e) && typeof e.cc === 'string' && /^[A-Z]{2}$/.test(e.cc); }).slice(0, 195)
    .map(function (e) { return { cc: e.cc, year: typeof e.year === 'number' && e.year >= 1900 && e.year <= 2200 ? Math.round(e.year) : null }; });
  o.objectives = (Array.isArray(s.objectives) ? s.objectives : []).filter(function (e) { return isObj(e) && txt(e.label, 80) && typeof e.value === 'number' && isFinite(e.value) && typeof e.target === 'number' && e.target > 0; }).slice(0, 5)
    .map(function (e) { return { label: txt(e.label, 80), value: Math.max(0, e.value), target: e.target }; });
  o.home = typeof s.home === 'string' && /^[A-Z0-9]{3,4}$/.test(s.home) ? s.home : '';
  return o;
}
function cleanFriend(f) { return isObj(f) && typeof f.user_id === 'string' && f.user_id ? { user_id: f.user_id, name: cleanName(f.name), color: okColor(f.color), summary: cleanSummary(f.summary) } : null; }
function pct(value, target) { return target > 0 && value > 0 ? Math.max(0, Math.min(100, Math.round(value / target * 100))) : 0; }
// The person's own row of the board, from what the profile page holds (TCProfile.data() and TCProfile.summary()).
function ownFigures(d, s, year) {
  d = isObj(d) ? d : {}; s = isObj(s) ? s : {};
  var t = isObj(d.totals) ? d.totals : {}, fy = 0, ky = 0;
  (Array.isArray(d.flights) ? d.flights : []).forEach(function (f) {
    var m = /^(\d{4})-\d{2}-\d{2}/.exec((f && f.date) || '');
    if (m && +m[1] === year && f.date.slice(0, 10) !== '2000-01-01') { fy++; ky += typeof f.distance_km === 'number' && isFinite(f.distance_km) ? f.distance_km : 0; }
  });
  return { countries: whole(t.countries, 250), continents: whole(t.continents, 6), flights: whole(t.flights, 1e6), km: whole(t.km, 1e10),
    countries_year: whole(s.countries_year, 250), continents_year: whole(s.continents_year, 6), flights_year: fy, km_year: Math.round(ky) };
}
// The board: the person and their friends, nobody else. A friend with no summary yet is not ranked (listed in "none").
// me: { user_id, name, color, figures }; friends: as cleanFriend gives them; key: 'countries' ... 'km_year'.
function board(me, friends, key) {
  var rows = [{ user_id: me.user_id, name: me.name, color: me.color, me: true }], none = [];
  rows[0][key] = (me.figures || {})[key];
  (friends || []).forEach(function (f) { if (!f.summary) { none.push(f); return; } var r = { user_id: f.user_id, name: f.name, color: f.color, me: false }; r[key] = f.summary[key]; rows.push(r); });
  return { rows: L.rankBoard(rows, key), none: none };
}
function unit(key, n) { var k = KEYS.filter(function (x) { return x[0] === String(key).replace(/_year$/, ''); })[0]; return k ? (n === 1 ? k[2] : k[3]) : ''; }
function totalsLine(s) { return fmtN(s.countries) + ' ' + unit('countries', s.countries) + ' · ' + fmtN(s.flights) + ' ' + unit('flights', s.flights) + ' · ' + fmtN(s.km) + ' km'; }
function onList(list, text) { var t = String(text || '').toLowerCase(); return (Array.isArray(list) ? list : []).some(function (y) { return y && typeof y.text === 'string' && y.text.toLowerCase() === t; }); }
// A friend's entry as it goes on the person's own bucket list: only the fields the list knows, a new id, not done,
// and the friend's name under "both" (wanted by both). Never a note: the database does not send one, and none is copied.
function entryFrom(e, from, id) {
  var t = txt(e && e.text, 120); if (!t) return null;
  var o = { id: String(id || '').slice(0, 12) || Math.random().toString(36).slice(2, 10), text: t, place: txt(e.place, 60), done: false }, c = txt(e.country, 60), f = txt(e.first, 60);
  if (c) o.country = c;
  if (typeof e.lat === 'number' && typeof e.lon === 'number' && Math.abs(e.lat) <= 90 && Math.abs(e.lon) <= 180) { o.lat = Math.round(e.lat * 1e4) / 1e4; o.lon = Math.round(e.lon * 1e4) / 1e4; if (f) o.first = f; }
  if (typeof e.best === 'string' && /^[01]{12}$/.test(e.best) && e.best.indexOf('1') >= 0) o.best = e.best;
  if (txt(from, 60)) o.both = [txt(from, 60)];
  return o;
}
function missing(err) { return !!err && (/PGRST202|PGRST204|42883|42703/.test(err.code || '') || /could not find the function/i.test(err.message || '')); }

var api = { mount: null, accept: null, pending: null,
  _test: { KEYS: KEYS, tokenOf: tokenOf, isLink: isLink, linkFor: linkFor, okColor: okColor, cleanName: cleanName, initials: initials, cleanSummary: cleanSummary, cleanFriend: cleanFriend, pct: pct,
    ownFigures: ownFigures, board: board, unit: unit, totalsLine: totalsLine, onList: onList, entryFrom: entryFrom, missing: missing, esc: esc } };
if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
root.TCFriends = api;
if (!doc) return;

// ---------- the page ----------
var $ = function (id) { return doc.getElementById(id); };
var OLD = 'Friends need the 4.0 update.', OFFLINE = 'Could not save. Are you offline?';
var ss = { get: function (k) { try { return root.sessionStorage.getItem(k) || ''; } catch (e) { return ''; } },
           set: function (k, v) { try { root.sessionStorage.setItem(k, v); } catch (e) { } },
           del: function (k) { try { root.sessionStorage.removeItem(k); } catch (e) { } } };
var st = 0;
function toast(m) { var s = $('status'); if (!s) return; s.textContent = m; s.classList.add('on'); clearTimeout(st); st = setTimeout(function () { s.classList.remove('on'); }, 2600); }
function rpc(sb, fn, args) {
  var bad = function (e) { return { data: null, error: { message: String((e && e.message) || e || 'no answer') } }; };
  try { return sb.rpc(fn, args || {}).then(function (r) { return r || bad(); }, bad); } catch (e) { return Promise.resolve(bad(e)); }
}
function ask(q) { var bad = function (e) { return { data: null, error: { message: String((e && e.message) || e || 'no answer') } }; }; try { return q.then(function (r) { return r || bad(); }, bad); } catch (e) { return Promise.resolve(bad(e)); } }
function paint(box) {   // colours and bar widths go on through the element, after the markup is in the page
  Array.prototype.forEach.call(box.querySelectorAll('[data-col]'), function (e) { var c = okColor(e.getAttribute('data-col')); if (c) { e.style.background = c; e.style.color = '#fff'; e.style.borderColor = c; } });
  Array.prototype.forEach.call(box.querySelectorAll('.tc-bar[data-p]'), function (b) { b.style.setProperty('--p', +b.getAttribute('data-p') || 0); });
  Array.prototype.forEach.call(box.querySelectorAll('[data-tilt]'), function (e) { e.style.setProperty('--tilt', +e.getAttribute('data-tilt') || 0); });
}
function avatar(p, cls) { return '<span class="' + cls + '" aria-hidden="true"' + (okColor(p.color) ? ' data-col="' + esc(p.color) + '"' : '') + '>' + esc(initials(p.name)) + '</span>'; }

// ---------- a friend link that was opened ----------
// The token leaves the address bar at once and waits in this tab only (sessionStorage) until it is answered.
var deadLink = false;
function takeHash() {
  if (!isLink(root.location.hash)) return false;
  var t = tokenOf(root.location.hash);
  if (t) ss.set('tc-friend', t); else deadLink = true;
  try { root.history.replaceState(null, '', root.location.pathname + root.location.search + '#friends'); } catch (e) { try { root.location.hash = '#friends'; } catch (e2) { } }
  return true;
}
function pending() { var t = ss.get('tc-friend'); return TOKEN.test(t) ? t : ''; }
// A visitor who is not signed in: the page's own "sign in" card gains one sentence. Nothing about the friend is shown.
function hint() {
  var card = doc.querySelector('#view .pf-signin'); if (!card || $('frInvited') || !(pending() || deadLink)) return;
  var p = doc.createElement('p'); p.id = 'frInvited'; p.className = 'tc-fr-invited';
  p.textContent = 'A friend invited you to be friends on Travel Companion. Sign in or create an account to answer.';
  var h = card.querySelector('h1'); if (h && h.nextSibling) card.insertBefore(p, h.nextSibling); else card.appendChild(p);
}

// ---------- the window: the page's own #modal sheet (theme.js keeps Tab inside; profile.js closes it on Escape) ----------
var mine = false, back = null, after = null;
function sheet(html, onMount, then) {
  var m = $('modal'), b = $('modalBody'); if (!m || !b) return false;
  var a = doc.activeElement; back = a && a !== doc.body ? a : null; after = then || null;
  b.innerHTML = html; m.hidden = false; mine = true;
  if (onMount) onMount();
  var f = b.querySelector('[data-first]') || b.querySelector('button, a[href], input'); if (f) try { f.focus(); } catch (e) { }
  return true;
}
function closeSheet() { var m = $('modal'); if (!m || m.hidden || !mine) return; m.hidden = true; $('modalBody').innerHTML = ''; closed(); }
// Runs once however the window was closed (a button here, Escape or a tap outside through profile.js): focus goes back.
function closed() {
  if (!mine) return; mine = false;
  var b = back, fn = after; back = null; after = null;
  if (fn) fn();
  var to = b && doc.body.contains(b) && b.offsetParent !== null ? b : (M && M.el && !M.el.hidden ? M.el.querySelector('[data-home]') : null);
  if (to) try { to.focus(); } catch (e) { }
}
function say(text, then) {
  sheet('<h3 id="modalTitle">Friend link</h3><p class="tc-fr-say" id="frSay">' + esc(text) + '</p><div class="row"><button type="button" class="btn" id="frOk" data-first>Close</button></div>', function () { $('frOk').onclick = closeSheet; }, then);
}

// ---------- answering an invitation ----------
var asking = false;
// Shows who invited (the name only) and asks. Resolves to what happened: 'asked', 'own', 'already', 'dead', 'old', 'offline' or 'busy'.
function accept(sb, token) {
  var forget = function () { if (ss.get('tc-friend') === token) ss.del('tc-friend'); };
  if (!sb || !TOKEN.test(String(token || ''))) { forget(); say('This friend link does not work. Ask your friend for a new one.'); return Promise.resolve('dead'); }
  if (asking || mine) return Promise.resolve('busy');
  asking = true;
  return rpc(sb, 'friend_peek', { p_token: token }).then(function (r) {
    asking = false;
    if (r.error) {
      if (missing(r.error)) { forget(); say(OLD); return 'old'; }
      say('Could not check this invitation. Are you offline? Open your profile again when you are back online.'); return 'offline';
    }
    var p = r.data;
    if (!isObj(p)) { forget(); say('This friend link no longer works. Ask your friend for a new one.'); return 'dead'; }
    var name = cleanName(p.name);
    if (p.mine === true) { forget(); say('This is your own friend link. Send it to a friend.'); return 'own'; }
    if (p.already === true) { forget(); say('You and ' + name + ' are already friends.'); return 'already'; }
    sheet('<h3 id="modalTitle">' + esc(name) + ' invited you to be friends</h3><p class="tc-fr-say" id="frSay">You will each see the other\'s totals, stamps and objectives. Nothing else.</p><p class="err" id="frErr" role="alert"></p>'
      + '<div class="row"><button type="button" class="btn" id="frNo">Not now</button><button type="button" class="btn primary" id="frYes" data-first>Accept</button></div>', function () {
      $('frNo').onclick = function () { forget(); closeSheet(); };
      $('frYes').onclick = function () {
        var b = $('frYes'); if (b.disabled) return; b.disabled = true;
        rpc(sb, 'friend_accept', { p_token: token }).then(function (a) {
          if (!$('frYes')) return;
          if (a.error) {
            var m = String(a.error.message || '');
            if (/own link/i.test(m)) { forget(); $('frErr').textContent = 'This is your own friend link.'; }
            else if (/does not work/i.test(m)) { forget(); $('frErr').textContent = 'This friend link no longer works. Ask your friend for a new one.'; }
            else if (/too many/i.test(m)) { forget(); $('frErr').textContent = 'You or ' + name + ' already have 200 friends, the most there can be.'; }
            else if (missing(a.error)) { forget(); $('frErr').textContent = OLD; }
            else { $('frErr').textContent = 'Could not save. Are you offline?'; b.disabled = false; return; }
            $('frNo').textContent = 'Close'; try { $('frNo').focus(); } catch (e) { }
            return;
          }
          forget(); closeSheet(); toast('You and ' + name + ' are now friends');
          if (M) load();
        });
      };
    }, forget);   // closing the window any other way (Escape, a tap outside) is "Not now"
    return 'asked';
  });
}
function takePending() {
  if (!M) return;
  if (deadLink) { deadLink = false; say('This friend link does not work. Ask your friend for a new one.'); return; }
  var t = pending(); if (t) accept(M.sb, t);
}

// ---------- the Friends tab ----------
var M = null, hooked = null;
function own() {
  var P = root.TCProfile, d = null, s = null;
  try { d = P && P.data ? P.data() : null; s = P && P.summary ? P.summary() : null; } catch (e) { }
  if (!d || !d.loaded) d = M.data;
  return { user_id: M.uid, name: cleanName((d && d.name) || M.name), color: okColor(d && d.color), figures: ownFigures(d, s, new Date().getFullYear()) };
}
function stopGlobe() { if (M && M.globe) { try { M.globe.stop(); } catch (e) { } M.globe = null; } }
function mount(el, ctx) {
  if (!el || !ctx || !ctx.sb) return;
  stopGlobe();
  M = { el: el, sb: ctx.sb, uid: ctx.uid, name: ctx.name, data: ctx.data || {}, state: 'loading', friends: [], token: '', joined: [], share: false, key: 'countries', year: false, view: null, globe: null, busy: false };
  el.onclick = onClick; el.onchange = onChange;
  if (hooked !== ctx.sb) { hooked = ctx.sb; try { ctx.sb.auth.onAuthStateChange(function (ev, s) { if (ev === 'SIGNED_OUT') ss.del('tc-friend'); if (!s || !s.user || (M && s.user.id !== M.uid)) { stopGlobe(); M = null; } }); } catch (e) { } }
  draw(); load(true);
}
function load(first) {
  var m = M; if (!m) return Promise.resolve();
  return Promise.all([rpc(m.sb, 'friends'), rpc(m.sb, 'friend_link'), ask(m.sb.from('user_data').select('settings').maybeSingle())]).then(function (r) {
    if (M !== m) return;
    var err = r[0].error || r[1].error;
    if (missing(r[0].error) || missing(r[1].error) || missing(r[2].error)) m.state = 'old';
    else if (err || r[2].error) m.state = 'fail';
    else {
      m.state = 'ok';
      m.friends = (Array.isArray(r[0].data) ? r[0].data : []).map(cleanFriend).filter(Boolean).slice(0, 200);
      var l = isObj(r[1].data) ? r[1].data : {};
      m.token = TOKEN.test(String(l.token || '')) ? l.token : '';
      m.joined = (Array.isArray(l.joined) ? l.joined : []).map(function (p) { return cleanName(p && p.name); }).slice(0, 200);
      var s = r[2].data && isObj(r[2].data.settings) ? r[2].data.settings : {};
      m.share = s.share_bucket === true;
      if (m.view && !m.friends.some(function (f) { return f.user_id === m.view.id; })) { stopGlobe(); m.view = null; }
    }
    draw();
    if (first) {
      var note = ss.get('tc-friend-note'); ss.del('tc-friend-note');
      if (note && m.state === 'ok') { toast(note === 'on' ? 'Friends can now see your bucket list' : 'Friends no longer see your bucket list'); var box = $('frShareBox'); if (box) try { box.focus(); } catch (e) { } }
      if (m.state === 'ok') takePending(); else if (m.state === 'old' && (pending() || deadLink)) { ss.del('tc-friend'); deadLink = false; }
    }
  });
}
function siteUrl() { try { if (root.TCAccount && root.TCAccount.siteUrl) return root.TCAccount.siteUrl(); } catch (e) { } return new root.URL('../', root.location.href).href.split(/[?#]/)[0]; }

function draw() {
  var m = M; if (!m) return;
  var act = doc.activeElement, fid = act && act.id && m.el.contains(act) ? act.id : '', more = $('frMore') && $('frMore').open, moreF = $('frMoreF') && $('frMoreF').open;
  if (m.state === 'loading') m.el.innerHTML = '<div class="tc-fr"><p class="empty">Loading…</p></div>';
  else if (m.state === 'old') m.el.innerHTML = '<div class="tc-fr"><div class="warnbox" id="frOld">' + OLD + '</div></div>';
  else if (m.state === 'fail') m.el.innerHTML = '<div class="tc-fr"><section class="tc-card" id="frFail"><p class="tc-fr-note">Could not load your friends. Are you offline?</p><button type="button" class="btn" id="frAgain">Try again</button></section></div>';
  else if (m.view) m.el.innerHTML = friendHtml();
  else m.el.innerHTML = listHtml();
  paint(m.el);
  if (more && $('frMore')) $('frMore').open = true;
  if (moreF && $('frMoreF')) $('frMoreF').open = true;
  var send = $('frSend'); if (send) send.hidden = !(root.navigator && typeof root.navigator.share === 'function');
  if (fid && $(fid) && !mine) try { $(fid).focus(); } catch (e) { }
  if (m.view && m.view.state === 'ok') globe();
}

function listHtml() {
  var m = M, has = m.friends.length > 0;
  var boardBox = '<h2 class="tc-h" id="frTitle" tabindex="-1" data-home>Friends board</h2><section class="tc-card" id="frBoardCard">' + boardHtml() + '</section>';
  var list = !has ? '' : '<h2 class="tc-h">Friends</h2><section class="tc-card tc-fr-list" id="frList">' + m.friends.map(function (f, i) {
    return '<button type="button" class="tc-fr-row" id="frRow-' + i + '" data-friend="' + i + '">' + avatar(f, 'tc-fr-av') + '<span class="tc-fr-name">' + esc(f.name) + '<small>' + (f.summary ? esc(totalsLine(f.summary)) : 'No totals yet') + '</small></span><span class="tc-fr-go" aria-hidden="true">›</span></button>'; }).join('') + '</section>';
  var link = linkFor(siteUrl(), m.token);
  var invite = '<h2 class="tc-h"' + (has ? '' : ' id="frTitle" tabindex="-1" data-home') + '>Invite a friend</h2><section class="tc-card" id="frInvite">'
    + '<p class="tc-fr-note">Send this link to someone you know. When they accept, you each see the other\'s totals, stamps and objectives. Nothing else.</p>'
    + '<label class="tc-fr-link">Your friend link<input type="text" id="frLink" readonly value="' + esc(link) + '"></label>'
    + '<div class="tc-fr-acts"><button type="button" class="btn primary" id="frCopy">Copy link</button><button type="button" class="btn" id="frSend" hidden>Send…</button></div>'
    + '<details class="pf-more" id="frMore"><summary>More</summary><div class="tc-card"><div class="pf-row"><span>Make a new link<small>The old link stops working. Your friends stay.</small></span><button type="button" class="btn" id="frReset">Make a new link</button></div>'
    + '<p class="tc-fr-note" id="frJoined">' + (m.joined.length ? 'Joined through your link: ' + esc(m.joined.join(', ')) + '.' : 'Nobody has joined through your link yet.') + '</p></div></details></section>';
  var share = '<h2 class="tc-h">Your bucket list</h2><section class="tc-card" id="frShare"><label class="tc-fr-switch"><input type="checkbox" role="switch" id="frShareBox"' + (m.share ? ' checked' : '') + '><span>Let friends see my bucket list</span></label>'
    + '<p class="tc-fr-note">Friends see the name, place and best months of each entry; your notes are never shown.</p></section>';
  return '<div class="tc-fr">' + (has ? '<div class="tc-fr-cols"><div>' + boardBox + '</div><div>' + list + invite + share + '</div></div>'
    : '<div class="tc-fr-cols"><div>' + invite + '</div><div><h2 class="tc-h">Friends board</h2><section class="tc-card" id="frBoardCard">' + boardHtml() + '</section>' + share + '</div></div>') + '</div>';
}
function boardHtml() {
  var m = M, key = m.key + (m.year ? '_year' : ''), b = board(own(), m.friends, key), has = m.friends.length > 0, kname = KEYS.filter(function (k) { return k[0] === m.key; })[0][1];
  var h = '';
  if (has) h += '<div class="tc-fr-seg" role="group" aria-label="Rank by">' + KEYS.map(function (k) { return '<button type="button" id="frK-' + k[0] + '" data-key="' + k[0] + '" aria-pressed="' + (k[0] === m.key) + '">' + k[1] + '</button>'; }).join('') + '</div>'
    + '<div class="tc-fr-seg" role="group" aria-label="Period"><button type="button" id="frP-all" data-year="0" aria-pressed="' + !m.year + '">All time</button><button type="button" id="frP-year" data-year="1" aria-pressed="' + m.year + '">This year</button></div>';
  h += '<ol class="tc-fr-board" id="frBoard" data-key="' + key + '" aria-label="' + esc('Friends board: ' + kname.toLowerCase() + ', ' + (m.year ? 'this year' : 'all time')) + '">' + b.rows.map(function (r) {
    return '<li' + (r.me ? ' class="me"' : '') + ' data-rank="' + r.rank + '" data-value="' + r.value + '"><span class="tc-fr-rank"><span class="vh">Place </span>' + r.rank + '</span>' + avatar(r, 'tc-fr-av')
      + '<span class="tc-fr-name">' + esc(r.name) + (r.me ? ' <em class="tc-fr-you">You</em>' : '') + '</span><b>' + esc(fmtN(r.value)) + '<span class="vh"> ' + esc(unit(key, r.value)) + '</span></b></li>'; }).join('') + '</ol>';
  if (b.none.length) h += '<p class="tc-fr-note" id="frNone">No totals yet: ' + esc(b.none.map(function (f) { return f.name; }).join(', ')) + '. They join the board after they next open their profile.</p>';
  if (!has) h += '<p class="tc-fr-note" id="frAlone">Only you so far. Send your friend link to start the board.</p>';
  return h;
}

// ---------- one friend's profile: what the database gives a friend, and nothing kept on this device ----------
function openFriend(i) {
  var m = M, f = m.friends[i]; if (!f) return;
  m.view = { id: f.user_id, row: i, state: 'loading', person: f, bucket: [], mineList: [] };
  draw(); root.scrollTo(0, 0);
  Promise.all([rpc(m.sb, 'friend_profile', { p_user: f.user_id }), rpc(m.sb, 'friend_bucket', { p_user: f.user_id }), ask(m.sb.from('user_data').select('bucket').maybeSingle())]).then(function (r) {
    if (M !== m || !m.view || m.view.id !== f.user_id) return;
    if (r[0].error) {
      var gone = /not your friend/i.test(r[0].error.message || '');
      m.view = null; draw(); toast(gone ? 'You and ' + f.name + ' are no longer friends' : 'Could not load this profile. Are you offline?');
      if (gone) load(); var row = $('frRow-' + i) || m.el.querySelector('[data-home]'); if (row) try { row.focus(); } catch (e) { }
      return;
    }
    var p = cleanFriend(r[0].data) || f;
    m.view.person = p; m.view.state = 'ok';
    m.view.bucket = (Array.isArray(r[1].data) ? r[1].data : []).filter(function (e) { return isObj(e) && txt(e.text, 120); }).slice(0, 200);
    m.view.mineList = r[2].data && Array.isArray(r[2].data.bucket) ? r[2].data.bucket : [];
    draw();
    var w = $('frWho'); if (w && !mine) try { w.focus(); } catch (e) { }
  });
}
function closeFriend() {
  var m = M; if (!m || !m.view) return;
  var i = m.view.row; stopGlobe(); m.view = null; draw();
  var row = $('frRow-' + i) || m.el.querySelector('[data-home]'); if (row) try { row.focus(); } catch (e) { }
}
var CN = null;
function countryName(cc) {
  if (!CN) { CN = {}; String(root.COUNTRIES || '').split('\n').forEach(function (l) { var p = l.split('|'); if (p.length === 3) CN[p[0]] = p[1]; }); }
  return CN[cc] || cc;
}
function friendHtml() {
  var v = M.view, p = v.person, s = p.summary, h = '<div class="tc-fr"><button type="button" class="tc-textbtn" id="frBack">‹ Back to friends</button>';
  h += '<section class="tc-fr-hero' + (s ? '' : ' flat') + '" id="frHero"><div class="tc-band-head">' + avatar(p, 'tc-avatar') + '<div><h2 class="tc-band-name" id="frWho" tabindex="-1" data-home>' + esc(p.name) + '</h2>'
    + '<p class="tc-band-sub">' + (s && s.home ? 'Home <b>' + esc(s.home) + '</b>' : 'Your friend') + '</p></div></div>'
    + (s && v.state === 'ok' && root.TCGlobe ? '<canvas class="tc-globe" id="frGlobe" width="320" height="320" tabindex="0" role="img" aria-label="' + esc(p.name + '\'s globe: ' + fmtN(s.countries) + ' ' + unit('countries', s.countries) + ' visited. The arrow keys turn it.') + '"></canvas>' : '') + '</section>';
  if (v.state === 'loading') return h + '<p class="empty">Loading…</p></div>';
  if (!s) h += '<section class="tc-card" id="frNoTotals"><p class="tc-fr-note">No totals yet. They show here after ' + esc(p.name) + ' next opens their profile.</p></section>';
  else {
    h += '<div class="tc-totals" id="frTotals">' + [['Countries', s.countries, 'main'], ['Flights', s.flights, ''], ['Km flown', s.km, '']].map(function (r) {
      return '<div' + (r[2] ? ' class="main"' : '') + ' title="' + esc(fmtN(r[1]) + ' ' + r[0].toLowerCase()) + '"><b>' + esc(r[1] < 10000 ? fmtN(r[1]) : r[1] < 999500 ? Math.round(r[1] / 1000) + 'k' : (Math.round(r[1] / 100000) / 10) + 'M') + '</b><span>' + r[0] + '</span></div>'; }).join('') + '</div>';
    h += '<p class="tc-fr-note" id="frConts">' + s.continents + ' of 6 continents. This year: ' + esc(fmtN(s.countries_year) + ' ' + unit('countries', s.countries_year) + ', ' + fmtN(s.flights_year) + ' ' + unit('flights', s.flights_year) + ', ' + fmtN(s.km_year) + ' km') + '.</p>';
    h += '<div class="tc-fr-cols"><div><h2 class="tc-h">Objectives</h2><section class="tc-card" id="frObjs">' + (s.objectives.length ? s.objectives.map(function (o, i) {
      var pc = pct(o.value, o.target), t = fmtN(o.value) + ' of ' + fmtN(o.target);
      return '<div class="tc-obj"><p class="tc-obj-top"><span>' + esc(o.label) + (o.value >= o.target ? ' · reached' : '') + '</span><b>' + esc(t) + '</b></p><div class="tc-bar' + (i % 2 ? ' alt' : '') + '" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pc + '" aria-label="' + esc(o.label + ': ' + t) + '" data-p="' + pc + '"><i></i></div></div>'; }).join('')
      : '<p class="tc-fr-note">No objectives yet.</p>') + '</section>';
    h += '<h2 class="tc-h">Stamps</h2><section class="tc-card" id="frStamps">' + (s.stamps.length ? '<div class="tc-stamps">' + s.stamps.map(function (e) {
      var a = L.stampAngle(e.cc), n = countryName(e.cc);
      return '<span class="tc-stamp' + (Math.abs(a) % 2 ? ' alt' : '') + '" role="img" data-cc="' + esc(e.cc) + '" data-tilt="' + a + '" title="' + esc(n) + '" aria-label="' + esc(n + (e.year ? ', ' + e.year : '')) + '"><b>' + esc(L.iso3(e.cc)) + '</b>' + (e.year ? '<small>' + e.year + '</small>' : '') + '</span>'; }).join('') + '</div>'
      : '<p class="tc-fr-note">No stamps yet.</p>') + '</section></div><div>';
  }
  if (v.bucket.length) {
    h += '<h2 class="tc-h">Bucket list</h2><section class="tc-card" id="frBucket"><ul class="tc-fr-bucket">' + v.bucket.map(function (e, i) {
      var sub = [txt(e.place, 60), txt(e.country, 60)].filter(Boolean).join(' · '), best = typeof e.best === 'string' && /^[01]{12}$/.test(e.best) && e.best.indexOf('1') >= 0 && L.monthRanges ? L.monthRanges(e.best, SHORT) : '';
      var have = onList(v.mineList, txt(e.text, 120));
      return '<li><span class="tc-fr-name">' + esc(txt(e.text, 120)) + '<small>' + esc([sub, best ? 'Best: ' + best : '', e.done === true ? 'Done' : ''].filter(Boolean).join(' · ')) + '</small></span>'
        + '<button type="button" class="btn" id="frAdd-' + i + '" data-add="' + i + '"' + (have ? ' aria-disabled="true"' : '') + ' aria-label="' + esc((have ? 'On your list: ' : 'Add to my list: ') + txt(e.text, 120)) + '">' + (have ? 'On your list' : 'Add to my list') + '</button></li>'; }).join('') + '</ul></section>';
  }
  if (s) h += '</div></div>';
  h += '<details class="pf-more" id="frMoreF"><summary>More</summary><div class="tc-card"><div class="pf-row"><span>Remove friend<small>You stop seeing each other\'s totals, stamps and objectives.</small></span><button type="button" class="btn" id="frEnd">Remove friend</button></div></div></details>';
  return h + '</div>';
}
function globe() {
  var cv = $('frGlobe'), s = M.view.person.summary; if (!cv || !s || !root.TCGlobe) return;
  stopGlobe();
  var vis = {}; s.codes.forEach(function (c) { vis[c] = 1; });
  try { M.globe = root.TCGlobe.mount(cv, { visited: vis, home: null, next: null, arcs: [] }); } catch (e) { M.globe = null; }
}
function addEntry(i) {
  var m = M, v = m.view, e = v && v.bucket[i], b = $('frAdd-' + i); if (!e || !b || b.getAttribute('aria-disabled') === 'true' || m.busy) return;
  m.busy = true;
  ask(m.sb.from('user_data').select('bucket').maybeSingle()).then(function (r) {   // the list as it is now, so nothing saved elsewhere is lost
    if (M !== m) return null;
    if (r.error || !r.data) { toast(OFFLINE); return null; }
    var list = Array.isArray(r.data.bucket) ? r.data.bucket.slice() : [], o = entryFrom(e, v.person.name);
    v.mineList = list;
    if (!o) return null;
    if (onList(list, o.text)) { toast('That is already on your list'); return 'have'; }
    if (list.length >= 200) { toast('Your list is full: remove something first'); return null; }
    while (list.some(function (y) { return y && y.id === o.id; })) o.id = Math.random().toString(36).slice(2, 10);
    list.push(o);
    return ask(m.sb.from('user_data').update({ bucket: list, updated_at: new Date().toISOString() }).eq('user_id', m.uid)).then(function (w) {
      if (w.error) { toast(/200,000/.test(w.error.message || '') ? 'Your list is full: remove something first' : OFFLINE); return null; }
      v.mineList = list; toast('Added to your list: ' + o.text);
      try { if (root.TCProfile && root.TCProfile.reload) root.TCProfile.reload(); } catch (err) { }
      return 'have';
    });
  }).then(function (res) {
    m.busy = false;
    var btn = $('frAdd-' + i); if (res !== 'have' || !btn) return;
    btn.setAttribute('aria-disabled', 'true'); btn.textContent = 'On your list'; btn.setAttribute('aria-label', 'On your list: ' + txt(e.text, 120));
  });
}
function endFriend() {
  var m = M, v = m.view; if (!v) return;
  var p = v.person;
  sheet('<h3 id="modalTitle">Remove ' + esc(p.name) + ' as a friend?</h3><p class="tc-fr-say">You will no longer see each other\'s totals, stamps and objectives. Nothing either of you saved is deleted. To be friends again, one of you sends a friend link.</p><p class="err" id="frErr" role="alert"></p>'
    + '<div class="row"><button type="button" class="btn" id="frKeep" data-first>Keep</button><button type="button" class="btn primary" id="frGo">Remove friend</button></div>', function () {
    $('frKeep').onclick = closeSheet;
    $('frGo').onclick = function () {
      var b = $('frGo'); if (b.disabled) return; b.disabled = true;
      rpc(m.sb, 'friend_end', { p_user: p.user_id }).then(function (r) {
        if (!$('frGo')) return;
        if (r.error) { $('frErr').textContent = 'Could not save. Are you offline?'; b.disabled = false; return; }
        closeSheet();
        if (M !== m) return;
        stopGlobe(); m.view = null; m.friends = m.friends.filter(function (f) { return f.user_id !== p.user_id; }); draw();
        toast(p.name + ' is no longer a friend');
        var t = m.el.querySelector('[data-home]'); if (t) try { t.focus(); } catch (e) { }
        load();
      });
    };
  });
}
function copyLink() {
  var inp = $('frLink'), v = inp ? inp.value : ''; if (!v) return;
  var done = function (ok) { if (ok) toast('Link copied'); else { try { inp.focus(); inp.select(); } catch (e) { } toast('Select the link and copy it'); } };
  try { root.navigator.clipboard.writeText(v).then(function () { done(true); }, function () { done(false); }); } catch (e) { done(false); }
}
function setShare(on) {
  var m = M, box = $('frShareBox'); if (m.busy) { if (box) box.checked = m.share; return; }
  m.busy = true; if (box) box.disabled = true;
  var fail = function () { m.busy = false; var b = $('frShareBox'); if (b) { b.checked = m.share; b.disabled = false; try { b.focus(); } catch (e) { } } toast(OFFLINE); };
  ask(m.sb.from('user_data').select('settings').maybeSingle()).then(function (r) {   // the settings as they are now: the home city and the rest stay
    if (M !== m) return;
    if (r.error || !r.data) { fail(); return; }
    var cur = isObj(r.data.settings) ? r.data.settings : {}, next = {}; for (var k in cur) next[k] = cur[k];
    next.share_bucket = on === true;
    ask(m.sb.from('user_data').update({ settings: next, updated_at: new Date().toISOString() }).eq('user_id', m.uid)).then(function (w) {
      if (M !== m) return;
      if (w.error) { fail(); return; }
      m.busy = false; m.share = next.share_bucket;
      // The profile page holds its own copy of the settings and would write the old ones back with the next home city:
      // it has to read them again. With no way to ask it (TCProfile.reload), the page itself is loaded again.
      if (root.TCProfile && root.TCProfile.reload) { var b = $('frShareBox'); if (b) { b.disabled = false; try { b.focus(); } catch (e) { } } toast(m.share ? 'Friends can now see your bucket list' : 'Friends no longer see your bucket list'); try { root.TCProfile.reload(); } catch (e) { } }
      else { ss.set('tc-friend-note', m.share ? 'on' : 'off'); root.location.reload(); }
    });
  });
}
function onChange(e) { if (e.target && e.target.id === 'frShareBox') setShare(e.target.checked); }
function onClick(e) {
  var m = M, b = e.target && e.target.closest ? e.target.closest('button') : null; if (!m || !b || !m.el.contains(b)) return;
  if (b.id === 'frAgain') { m.state = 'loading'; draw(); load(); }
  else if (b.hasAttribute('data-key')) { if (KEYS.some(function (k) { return k[0] === b.getAttribute('data-key'); })) { m.key = b.getAttribute('data-key'); draw(); } }
  else if (b.hasAttribute('data-year')) { m.year = b.getAttribute('data-year') === '1'; draw(); }
  else if (b.hasAttribute('data-friend')) openFriend(+b.getAttribute('data-friend'));
  else if (b.id === 'frBack') closeFriend();
  else if (b.id === 'frCopy') copyLink();
  else if (b.id === 'frSend') { try { root.navigator.share({ url: $('frLink').value }).then(function () { }, function () { }); } catch (err) { copyLink(); } }
  else if (b.id === 'frReset') {
    if (m.busy) return; m.busy = true; b.disabled = true;
    rpc(m.sb, 'friend_link_reset').then(function (r) {
      m.busy = false; if (M !== m) return;
      var t = r.data && TOKEN.test(String(r.data.token || '')) ? r.data.token : '';
      if (r.error || !t) { b.disabled = false; toast(OFFLINE); return; }
      m.token = t; draw(); toast('New link made. The old one no longer works'); var nb = $('frReset'); if (nb) try { nb.focus(); } catch (err) { }
    });
  }
  else if (b.hasAttribute('data-add')) addEntry(+b.getAttribute('data-add'));
  else if (b.id === 'frEnd') endFriend();
}

// ---------- start ----------
takeHash();
root.addEventListener('hashchange', function () { if (takeHash() && M && M.state === 'ok') { if (M.view) closeFriend(); takePending(); } });
var view = $('view'), modal = $('modal');
if (view && root.MutationObserver) { new root.MutationObserver(hint).observe(view, { childList: true, subtree: true }); hint(); }
if (modal && root.MutationObserver) new root.MutationObserver(function () { if (modal.hidden) closed(); }).observe(modal, { attributes: true, attributeFilter: ['hidden'] });

api.mount = mount;
api.accept = accept;
api.pending = pending;
})(typeof self !== 'undefined' ? self : this);
