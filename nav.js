/* Travel Companion: the main bar (My profile, Bucket list, Travel guides; ids been / next / plan), shared by every page. A page has no bar markup of its own.

   How a page uses it:
     <script src="nav.js" data-root="./"></script>            on a page at the root (index.html)
     <script src="../nav.js" data-root="../"></script>        on a page one folder down (profile/, flights/, guide/)
   and then, from the page's own script, once it knows whether somebody is signed in (call it again when that changes):
     TCNav.render({ current: 'been' | 'next' | 'plan', signed: true | false });
   The page also links tc.css (the look: tc-tabbar, tc-topnav, tc-subtabs).

   TCNav.render(o)   draws the bar at the bottom of a phone (tc-tabbar, appended to <body>, which gets the class
                     "has-tc-tabbar") and the same three links for wide screens (tc-topnav). The wide one goes, in this
                     order of preference: into o.top (an element), into the element marked data-tc-topnav, as the first
                     thing in the page's .tc-band, or at the end of its .mast header. With none of those the bottom bar
                     stays on wide screens too. Calling it again replaces what it drew. When o.signed is left out it is
                     read from localStorage['tc-signed'], the same guess index.html makes; it only chooses where "My profile"
                     leads (the profile, or the front page for a visitor) and decides nothing about what a person may see.
                     It also shows, to a signed-in person in Safari on an iPhone, one line on how to add the site to the
                     home screen, until they press "Got it" (see installHint below).
   TCNav.subtabs(el, items, current)
                     fills el with a row of links, the tabs inside one section. items: [{ id, label, href }];
                     current: the id of the one that is open. Uses the .tabs / .tab look of guide/styles.css.
   TCNav.profileTabs(el, current, here, friends)
                     the tabs inside My profile, the same on every page of the section: Profile, Flight log, Countries,
                     Friends. current: 'profile' | 'flights' | 'countries' | 'friends'. here: 'profile' on the profile page,
                     'flights' on the flight log page (which also shows Countries), so a tab of the page itself is a
                     #link and does not reload it. friends: false leaves the Friends tab out.
   TCNav.links(signed)   the three addresses, { been, next, plan }, relative to the page.
   TCNav.icon(name)      an inline SVG line drawing (1.8 px stroke): 'been', 'next', 'plan', 'plane', 'share', 'more'.

   Nothing here comes from a person: labels and addresses are fixed. No emoji, no icon font. */
(function (root) {
'use strict';
var doc = root.document, NS = 'http://www.w3.org/2000/svg';
var tag = doc.currentScript || doc.querySelector('script[data-root][src$="nav.js"]');
var ROOT = tag && /^(\.\/|(\.\.\/)+)$/.test(tag.getAttribute('data-root') || '') ? tag.getAttribute('data-root') : './';

// Each icon is a list of shapes on a 24 x 24 grid: ['path', d] or ['circle', cx, cy, r] or ['rect', x, y, w, h, rx].
var ICONS = {
  been: [['circle', 12, 12, 9], ['path', 'M3 12h18'], ['path', 'M12 3c2.6 2.4 4 5.6 4 9s-1.4 6.6-4 9c-2.6-2.4-4-5.6-4-9s1.4-6.6 4-9z']],
  next: [['path', 'M12 21s7-6.1 7-11.5A7 7 0 0 0 5 9.5C5 14.9 12 21 12 21z'], ['circle', 12, 9.5, 2.6]],
  plan: [['rect', 4, 5.5, 16, 14.5, 2.5], ['path', 'M4 10h16'], ['path', 'M8.5 3.5v4'], ['path', 'M15.5 3.5v4']],
  plane: [['path', 'M21 3L3 10.5l6.5 2.5L12 19.5 21 3z'], ['path', 'M9.5 13L21 3']],
  share: [['path', 'M12 15V4'], ['path', 'M8 8l4-4 4 4'], ['path', 'M5 12v6.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V12']],
  more: [['circle', 5.5, 12, 1.2], ['circle', 12, 12, 1.2], ['circle', 18.5, 12, 1.2]]
};
function icon(name) {
  var svg = doc.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'tc-ico'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
  (ICONS[name] || []).forEach(function (s) {
    var e = doc.createElementNS(NS, s[0]);
    if (s[0] === 'path') e.setAttribute('d', s[1]);
    else if (s[0] === 'circle') { e.setAttribute('cx', s[1]); e.setAttribute('cy', s[2]); e.setAttribute('r', s[3]); }
    else { e.setAttribute('x', s[1]); e.setAttribute('y', s[2]); e.setAttribute('width', s[3]); e.setAttribute('height', s[4]); e.setAttribute('rx', s[5]); }
    svg.appendChild(e);
  });
  return svg;
}

function guess() { try { return root.localStorage.getItem('tc-signed') === '1'; } catch (e) { return false; } }
function links(signed) { return { been: signed ? ROOT + 'profile/' : ROOT, next: ROOT + 'index.html#map', plan: ROOT + 'guide/' }; }
var ITEMS = [['been', 'My profile'], ['next', 'Bucket list'], ['plan', 'Travel guides']];   // the names people see; the ids been / next / plan stay in the code

function bar(cls, o, to) {
  var nav = doc.createElement('nav');
  nav.className = cls; nav.setAttribute('aria-label', 'Sections'); nav.setAttribute('data-tcnav', '1');
  ITEMS.forEach(function (it) {
    var a = doc.createElement('a'), s = doc.createElement('span');
    a.href = to[it[0]]; if (o.current === it[0]) a.setAttribute('aria-current', 'page');
    s.textContent = it[1]; a.appendChild(icon(it[0])); a.appendChild(s); nav.appendChild(a);
  });
  return nav;
}

function render(o) {
  o = o || {};
  var signed = typeof o.signed === 'boolean' ? o.signed : guess(), to = links(signed);
  Array.prototype.forEach.call(doc.querySelectorAll('nav[data-tcnav]'), function (n) { if (n.parentNode) n.parentNode.removeChild(n); });
  var top = bar('tc-topnav', o, to), bottom = bar('tc-tabbar', o, to);
  var host = (o.top && o.top.nodeType === 1 ? o.top : null) || doc.querySelector('[data-tc-topnav]'), band = host ? null : doc.querySelector('.tc-band'), mast = host || band ? null : doc.querySelector('.mast');
  if (host) host.appendChild(top);
  else if (band) band.insertBefore(top, band.firstChild);
  else if (mast) mast.appendChild(top);
  else bottom.className += ' tc-tabbar-wide';   // nowhere for the wide links: the bottom bar stays
  doc.body.appendChild(bottom);
  doc.body.classList.add('has-tc-tabbar');
  installHint(signed);
  return { top: host || band || mast ? top : null, bottom: bottom };
}

// Safari on an iPhone has no "install" prompt of its own. A signed-in person there, who is not already running the site
// from the home screen, is told once how to add it. "Got it" is remembered on this device in localStorage['tc-ios-hint'];
// it is a choice about the device, not about the person, so it stays after sign-out. Look: tc-ioshint in tc.css.
var HINT_KEY = 'tc-ios-hint';
function wantsHint(signed) {
  var n = root.navigator || {}, ua = String(n.userAgent || '');
  if (!signed || !/iPhone|iPod/.test(ua)) return false;
  if (!/Safari\//.test(ua) || /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|GSA\/|FBAN|FBAV|Instagram/.test(ua)) return false;   // Safari itself, not another browser or an app's own window
  if (n.standalone === true) return false;
  try { if (root.matchMedia && root.matchMedia('(display-mode: standalone)').matches) return false; } catch (e) { }
  try { return root.localStorage.getItem(HINT_KEY) !== '1'; } catch (e) { return false; }   // nowhere to remember "Got it": do not nag
}
function installHint(signed) {
  Array.prototype.forEach.call(doc.querySelectorAll('[data-tcnav-hint]'), function (n) { if (n.parentNode) n.parentNode.removeChild(n); });
  if (!wantsHint(signed)) return;
  var box = doc.createElement('div'), p = doc.createElement('p'), b = doc.createElement('button');
  box.className = 'tc-ioshint'; box.setAttribute('role', 'status'); box.setAttribute('data-tcnav-hint', '1');
  p.textContent = 'Add to Home Screen: tap Share, then Add to Home Screen.';
  b.type = 'button'; b.className = 'tc-ioshint-x'; b.textContent = 'Got it';
  b.addEventListener('click', function () {
    try { root.localStorage.setItem(HINT_KEY, '1'); } catch (e) { }
    if (box.parentNode) box.parentNode.removeChild(box);
  });
  box.appendChild(p); box.appendChild(b); doc.body.appendChild(box);
}

function subtabs(el, items, current) {
  if (!el) return;
  el.textContent = '';
  el.classList.add('tabs'); el.classList.add('tc-subtabs');
  if (!el.getAttribute('aria-label')) el.setAttribute('aria-label', 'In this section');
  (items || []).forEach(function (it) {
    if (!it || !it.label || !it.href) return;
    var a = doc.createElement('a');
    a.className = 'tab'; a.href = it.href; a.textContent = it.label; a.setAttribute('data-tab', it.id || '');
    if (it.id === current) a.setAttribute('aria-current', 'page');
    el.appendChild(a);
  });
}

function profileTabs(el, current, here, friends) {
  if (!el) return;
  var p = here === 'profile', f = here === 'flights';
  el.setAttribute('aria-label', 'In My profile'); el.classList.add('tc-subtabs-4');   // four tabs: they share one row on a phone (tc.css)
  var items = [{ id: 'profile', label: 'Profile', href: p ? '#profile' : ROOT + 'profile/' },
    { id: 'flights', label: 'Flight log', href: f ? '#log' : ROOT + 'flights/' },
    { id: 'countries', label: 'Countries', href: f ? '#countries' : ROOT + 'flights/#countries' }];
  if (friends !== false) items.push({ id: 'friends', label: 'Friends', href: p ? '#friends' : ROOT + 'profile/#friends' });
  subtabs(el, items, current);
}

root.TCNav = { render: render, subtabs: subtabs, profileTabs: profileTabs, links: links, icon: icon, root: ROOT };
})(typeof self !== 'undefined' ? self : this);
