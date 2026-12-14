/* Look of the pages: light (the default), dark, or the device's own setting. The choice is kept on this device.
   Loaded in the <head>, before the page is drawn, so there is no flash of the wrong colours. */
(function () {
  var KEY = 'tc-theme', root = document.documentElement, ORDER = ['light', 'dark', 'auto'], NAME = { light: 'Light', dark: 'Dark', auto: 'Same as device' };
  function read() { try { var v = localStorage.getItem(KEY); return NAME[v] ? v : 'light'; } catch (e) { return 'light'; } }
  function apply(v) { root.setAttribute('data-theme', v); var m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute('content', isDark(v) ? '#0A121D' : '#0E1B2E'); }
  function isDark(v) { return v === 'dark' || (v === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); }
  apply(read());
  // Everyone but the admin has Places where the admin has Plan. This is only the word on the link: what a person
  // may see is decided by the database, and the main page checks the account again when it opens.
  function planName() { try { var me = JSON.parse(localStorage.getItem('tc-me') || 'null'); return me && !me.admin ? 'Places' : 'Flights'; } catch (e) { return 'Flights'; } }
  window.TCPlanName = planName;
  window.TCTheme = { get: read, set: function (v) { if (!NAME[v]) return; try { localStorage.setItem(KEY, v); } catch (e) { } apply(v); }, isDark: function () { return isDark(read()); } };
  // Keyboard focus stays inside an open window (the account window, and the sheets of Guides and Flights): Tab goes
  // round its own buttons and fields, and never reaches the page behind it.
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Tab') return;
    var seen = function (x) { return !!(x.offsetWidth || x.offsetHeight || x.getClientRects().length); };
    var open = Array.prototype.filter.call(document.querySelectorAll('.acc-veil, .sheet'), function (x) { return !x.hidden && seen(x); });
    var box = open[open.length - 1]; if (!box) return;
    var f = Array.prototype.filter.call(box.querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex]'), function (x) { return !x.disabled && x.tabIndex >= 0 && x.type !== 'hidden' && seen(x); });
    if (!f.length) return;
    var a = document.activeElement, first = f[0], last = f[f.length - 1];
    if (!box.contains(a)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && a === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
  });
  document.addEventListener('DOMContentLoaded', function () {
    apply(read());
    Array.prototype.forEach.call(document.querySelectorAll('.suite a[href$="#routes"]'), function (a) { a.textContent = planName(); });
    var contact = (window.TRIP_CONFIG && window.TRIP_CONFIG.contact) || '';   // shown on the privacy note
    Array.prototype.forEach.call(document.querySelectorAll('[data-contact]'), function (e) { if (/^[^@\s<>"']+@[^@\s<>"']+$/.test(contact)) { e.textContent = ''; var a = document.createElement('a'); a.href = 'mailto:' + contact; a.textContent = contact; e.appendChild(a); } });
    Array.prototype.forEach.call(document.querySelectorAll('.ver:not(.plain)'), function (p) {
      p.textContent = 'Version ' + (self.APP_VERSION || '') + ' · ';
      var b = document.createElement('button'); b.type = 'button'; b.className = 'themebtn';
      var label = function () { b.textContent = 'Theme: ' + NAME[read()]; };
      b.onclick = function () { window.TCTheme.set(ORDER[(ORDER.indexOf(read()) + 1) % ORDER.length]); label(); };
      label(); p.appendChild(b);
    });
  });
})();
