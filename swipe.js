/* Next, "Swipe": one card at a time, Want or Not for me, on the bucket-list entries other people created.
   The app suggests no places of its own. The cards are:
     - the entries of the bucket lists shared with this person by link (3.1: TCPlan.sharedBuckets());
     - whatever TCSwipe.extraCards() returns: the bucket lists of friends who share theirs (friends(), then
       friend_bucket(friend) for each, at most 20 friends; see below).
   A card shows the entry's name, where it is, its best months and whose it is. A private note is never shown or copied.

   Want     adds a copy of the entry to the person's own bucket list, through the same door as "Add to my list"
            (TCPlan.setBucket), marked both: ['Name of the person it came from'] ("wanted by both").
   Not for me  is remembered, so the card does not come back.
   Answers are kept in user_data.swipes: { "<owner>:<entry id>": 'y' | 'n' }. They never touch user_data.plan.
   For a list shared by link the page is not told who the owner's account is, so <owner> is the id of the link;
   for a friend's list (extraCards) it is the friend's user id.
   Undo takes the last answer back (and the copy it added). Buttons do the work; the left and right arrow keys and
   a sideways drag do the same. With "reduce motion" the card does not fly.
   If the database has no swipes column yet (the 4.0 script has not been run) the page says so and nothing fails.

   window.TCSwipe = {
     show(el)        draw the deck into el (called by mylist.js when Next > Swipe opens, and after the list changes)
     extraCards()    friends' bucket lists. It returns, or resolves to, a list of
                       { owner: 'the friend's user id', name: 'Bea', color: '#993C1D', entries: [ ...friend_bucket(owner) rows... ] }
                     one item per friend who shares their bucket list. Entries are the rows friend_bucket gives
                     ({ id, text, place, country, first, lat, lon, best, done, stops }). A test may replace it.
     reload()        ask extraCards() again and redraw (if the deck is on screen)
     cards()         the cards known now: [{ key, best, owner, name, color, entry }]
   }
   Everything shown is set as text (textContent), never as markup. Nothing is kept on the device. */
(function () {
'use strict';
var P = window.TCPlan, Lib = window.TCLib;
if (!P || P.guest || !Lib) return;
var SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
var host = null, S = null, state = 'new', extra = [], last = null, msg = '', busy = false;
// state: new (nothing asked yet), loading, ok, old (the database needs the 4.0 update), fail (no connection)

function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function still() { try { return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } }
function missing(err) { return !!err && /42703|PGRST204|PGRST205|42P01/.test(String(err.code || '')) || !!err && /swipes/.test(String(err.message || '')) && /column|schema/.test(String(err.message || '')); }
function cleanAnswers(o) {
  var out = {}; if (!o || typeof o !== 'object' || Array.isArray(o)) return out;
  Object.keys(o).slice(0, 4000).forEach(function (k) { if (k.length <= 80 && (o[k] === 'y' || o[k] === 'n')) out[k] = o[k]; });
  return out;
}
function M() { return window.TCMyList || {}; }

// ---------- the cards ----------
function cards() {
  var out = [], seen = {}, add = function (owner, name, color, x) {
    if (!x || !x.id || !x.text) return;
    var key = String(owner) + ':' + String(x.id), twin = String(name).toLowerCase() + '|' + String(x.text).toLowerCase();
    if (key.length > 80 || seen[key] || seen[twin]) return;   // the same entry through a link and through a friendship is one card
    seen[key] = seen[twin] = 1;
    var f = M().facts ? M().facts(x) : { best: /^[01]{12}$/.test(x.best || '') ? x.best : '' };
    out.push({ key: key, best: f.best || '', owner: String(owner), name: String(name || 'Someone'), color: /^#[0-9a-fA-F]{6}$/.test(color || '') ? color : '#566579', entry: x, where: M().whereOf ? M().whereOf(x, f) : '' });
  };
  (P.sharedBuckets ? P.sharedBuckets() : []).forEach(function (s) { s.items.forEach(function (x) { add(s.id, s.name, s.color, x); }); });
  extra.forEach(function (g) { if (g && g.owner && Array.isArray(g.entries)) g.entries.slice(0, 200).forEach(function (x) { add(g.owner, g.name, g.color, x); }); });
  return out;
}
function mine() { var m = {}; P.bucket().forEach(function (y) { m[String(y.text).toLowerCase()] = y.id; }); return m; }
// Not yet answered, and not already on my own list (nothing to decide there); best soonest first.
function deck() {
  var have = mine();
  return Lib.swipeDeck(cards().filter(function (c) { return !have[String(c.entry.text).toLowerCase()]; }), S || {}, new Date().getMonth());
}

// ---------- the account ----------
function load() {
  var sb = P.sb && P.sb(), uid = P.uid && P.uid();
  if (!sb || !uid) { state = 'new'; return; }   // the account is not known yet: mylist.js calls show() again when it is
  state = 'loading';
  var fail = function () { state = 'fail'; draw(); };
  sb.from('user_data').select('swipes').maybeSingle().then(function (r) {
    if (r.error) { state = missing(r.error) ? 'old' : 'fail'; draw(); return; }
    S = cleanAnswers(r.data && r.data.swipes); state = 'ok'; reload();
  }, fail);
}
function save() {
  var sb = P.sb && P.sb(), uid = P.uid && P.uid(); if (!sb || !uid || !S) return;
  var bad = function (err) { if (missing(err)) state = 'old'; msg = 'That answer could not be saved to your account. It is kept until you leave this page.'; draw(); };
  sb.from('user_data').update({ swipes: S, updated_at: new Date().toISOString() }).eq('user_id', uid).then(function (r) { if (r.error) bad(r.error); }, function () { bad(null); });
}
function reload() {
  var got; try { got = api.extraCards(); } catch (e) { got = []; }
  Promise.resolve(got).then(function (list) { extra = Array.isArray(list) ? list.slice(0, 200) : []; draw(); }, function () { extra = []; draw(); });
}

// ---------- answering ----------
function answer(card, v, flyFrom) {
  if (busy || state !== 'ok' || !card) return;
  var addedId = '';
  if (v === 'y') {
    var list = P.bucket().slice();
    if (list.length >= 200) { msg = 'Your bucket list is full: remove something first.'; draw(); return; }
    var copy = M().copyOf ? M().copyOf(card.entry) : null; if (!copy) return;
    delete copy.note;                 // a note is the other person's own: it is never copied
    copy.both = [card.name];
    list.push(copy); addedId = copy.id;
  }
  var done = function () {
    busy = false; S[card.key] = v; last = { key: card.key, v: v, addedId: addedId, text: card.entry.text };
    msg = v === 'y' ? 'Added to your bucket list: ' + card.entry.text + '.' : '';
    save();
    if (v === 'y') P.setBucket(list, '');   // redraws the list, and this deck through TCMyList.render
    else draw();
    var b = host && host.querySelector(v === 'y' ? '.tc-swipe-yes' : '.tc-swipe-no'); if (b && !b.disabled) { try { b.focus(); } catch (e) { } }
  };
  if (flyFrom && !still()) { busy = true; flyFrom.classList.add(v === 'y' ? 'tc-swipe-out-r' : 'tc-swipe-out-l'); setTimeout(done, 190); }
  else done();
}
function undo() {
  if (!last || busy || !S) return;
  delete S[last.key];
  var id = last.addedId; msg = 'Taken back: ' + last.text + '.'; last = null; save();
  if (id) P.setBucket(P.bucket().filter(function (y) { return y.id !== id; }), ''); else draw();
  var b = host && host.querySelector('.tc-swipe-yes'); if (b) { try { b.focus(); } catch (e) { } }
}

// ---------- the screen ----------
function note(text) { var p = el('p', 'tc-swipe-note', text); return p; }
function draw() {
  if (!host || host.hidden) return;
  host.textContent = '';
  var box = el('section', 'tc-swipe'); box.setAttribute('aria-label', 'Swipe to decide');
  box.appendChild(el('h2', 'tc-h', 'Swipe to decide'));
  host.appendChild(box);
  if (state === 'old') { box.appendChild(note('Swiping needs the 4.0 update of the database. Nothing is lost: your bucket list works as before.')); return; }
  if (state === 'fail') {
    box.appendChild(note('Your answers could not be loaded. Check the connection and try again.'));
    var again = el('button', 'tc-textbtn', 'Try again'); again.type = 'button'; again.onclick = function () { load(); draw(); }; box.appendChild(again); return;
  }
  if (state !== 'ok') { box.appendChild(note('Loading…')); return; }
  var all = cards(), left = deck(), c = left[0];
  if (c) {
    var card = el('article', 'tc-swipe-card'), who = el('p', 'tc-swipe-who'), dot = el('i', 'tc-swipe-dot');
    card.appendChild(el('p', 'tc-swipe-kicker', c.best ? 'Good in ' + (Lib.monthRanges(c.best, SHORT) || 'every month') : 'Season not known'));
    card.appendChild(el('h3', 'tc-swipe-title', c.entry.text));
    if (c.where) card.appendChild(el('p', 'tc-swipe-text', c.where));
    dot.style.background = c.color; who.appendChild(dot); who.appendChild(document.createTextNode('On ' + c.name + '’s bucket list'));
    card.appendChild(who);
    box.appendChild(card);
    var btns = el('div', 'tc-swipe-btns'), no = el('button', 'tc-swipe-no', 'Not for me'), yes = el('button', 'tc-swipe-yes', 'Want');
    no.type = yes.type = 'button';
    no.onclick = function () { answer(c, 'n', card); }; yes.onclick = function () { answer(c, 'y', card); };
    btns.appendChild(no); btns.appendChild(yes); box.appendChild(btns);
    box.appendChild(el('p', 'tc-swipe-count', left.length === 1 ? 'Last card' : left.length + ' cards left'));
    drag(card, c);
  } else if (!all.length) {
    box.appendChild(note('Nothing to swipe yet. Cards are the bucket-list entries of friends who share theirs, and of lists shared with you by link.'));
    var a = el('a', 'tc-textbtn', 'Send a friend link'); a.href = 'profile/#friends'; box.appendChild(a);
  } else {
    box.appendChild(note('You have answered every card.'));
    var have = mine(), by = {}, order = [];
    all.forEach(function (k) { if (S[k.key] === 'y' || have[String(k.entry.text).toLowerCase()]) { if (!by[k.name]) { by[k.name] = []; order.push(k.name); } by[k.name].push(k.entry.text); } });
    order.forEach(function (n) {
      box.appendChild(el('h3', 'tc-swipe-sub', 'You and ' + n + ' both want'));
      var ul = el('ul', 'tc-swipe-both'); by[n].forEach(function (t) { ul.appendChild(el('li', '', t)); }); box.appendChild(ul);
    });
  }
  var foot = el('p', 'tc-swipe-foot'), say = el('span', '', msg); say.setAttribute('role', 'status'); foot.appendChild(say);
  if (last) { var u = el('button', 'tc-textbtn', 'Undo'); u.type = 'button'; u.setAttribute('data-undo', '1'); u.onclick = undo; foot.appendChild(u); }
  box.appendChild(foot);
}
// A sideways drag answers too. The card follows the finger; past 90 px it counts. Up and down still scroll the page.
function drag(card, c) {
  var x0 = null, dx = 0, id = null;
  var end = function (go) {
    if (x0 === null) return; x0 = null; card.classList.remove('tc-swipe-drag');
    if (go && Math.abs(dx) > 90) { answer(c, dx > 0 ? 'y' : 'n', card); return; }
    card.style.transform = '';
  };
  card.addEventListener('pointerdown', function (e) { if (busy || (e.button != null && e.button > 0)) return; x0 = e.clientX; dx = 0; id = e.pointerId; try { card.setPointerCapture(id); } catch (x) { } });
  card.addEventListener('pointermove', function (e) {
    if (x0 === null || e.pointerId !== id) return; dx = e.clientX - x0;
    if (Math.abs(dx) > 6) { card.classList.add('tc-swipe-drag'); card.style.transform = 'translateX(' + dx + 'px) rotate(' + Math.max(-8, Math.min(8, dx / 20)) + 'deg)'; }
  });
  card.addEventListener('pointerup', function (e) { if (e.pointerId === id) end(true); });
  card.addEventListener('pointercancel', function () { end(false); });
}
document.addEventListener('keydown', function (e) {
  if (!host || host.hidden || state !== 'ok' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  var t = e.target, tag = t && t.tagName ? t.tagName.toLowerCase() : '';
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || (t && t.isContentEditable)) return;
  if (document.querySelector('.acc-veil:not([hidden])')) return;   // the account window is open
  var c = deck()[0]; if (!c) return;
  e.preventDefault(); answer(c, e.key === 'ArrowRight' ? 'y' : 'n', host.querySelector('.tc-swipe-card'));
});

function show(elm) {
  if (elm) host = elm;
  if (state === 'new' || (state === 'fail' && !S)) load();
  draw();
}
// The door for friends' bucket lists: see the header. The database decides what comes through it: friends() gives the
// person's friends, and friend_bucket(friend) gives a friend's entries only when that friend switched sharing on (never
// a note). At most 20 friends are asked. A database without the 4.0 update, no friends or no connection: no cards.
function extraCards() {
  var sb = P.sb && P.sb(), uid = P.uid && P.uid(), none = function () { return []; };
  if (!sb || !uid || !sb.rpc) return [];
  try {
    return sb.rpc('friends').then(function (r) {
      if (!r || r.error || !Array.isArray(r.data)) return [];
      var list = r.data.filter(function (f) { return f && typeof f.user_id === 'string' && f.user_id && f.user_id !== uid; }).slice(0, 20);
      return Promise.all(list.map(function (f) {
        var skip = function () { return null; };
        try {
          return sb.rpc('friend_bucket', { p_user: f.user_id }).then(function (b) {
            if (!b || b.error || !Array.isArray(b.data) || !b.data.length) return null;
            return { owner: f.user_id, name: String(typeof f.name === 'string' && f.name.trim() ? f.name.trim() : 'Someone').slice(0, 60), color: f.color, entries: b.data.slice(0, 200) };
          }, skip);
        } catch (e) { return null; }
      })).then(function (groups) { return groups.filter(Boolean); }, none);
    }, none);
  } catch (e) { return []; }
}
var api = window.TCSwipe = { show: show, extraCards: extraCards, reload: function () { if (state === 'ok') reload(); }, cards: cards };
})();
