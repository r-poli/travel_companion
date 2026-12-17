/* Travel Companion: accounts. One window for the whole site: sign in, create an account, forgotten password,
   your name and colour, delete your account. Each page hands over its own database client with TCAccount.init(client).
   - A bot check is shown when config.js names one (captcha: { provider: 'turnstile' or 'hcaptcha', siteKey: '...' }).
   - Everything typed here is escaped before it is shown. Passwords are sent to Supabase and kept nowhere else. */
(function () {
'use strict';
var CFG = window.TRIP_CONFIG || {};
var CAP = CFG.captcha && /^(turnstile|hcaptcha)$/.test(CFG.captcha.provider || '') && CFG.captcha.siteKey ? CFG.captcha : null;
var ROOT = /\/(guide|flights|profile)\/[^/]*$/.test(location.pathname) ? '../' : '';
var COLORS = ['#0A6C94', '#B33A2A', '#2E8B57', '#B8740F', '#7D4FA3', '#0F8A8A', '#C2478A', '#3F5873'];
var sb = null, me = null, veil = null, box = null, capToken = '', capWidget = null, capReady = null, hooks = {};
var esc = function (s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); };
var ls = { get: function (k) { try { var r = localStorage.getItem(k); return r == null ? null : JSON.parse(r); } catch (e) { return null; } },
           set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } } };
var $ = function (id) { return document.getElementById(id); };
// A link from a "forgotten password" email: remember it across the reload the pages do when somebody signs in.
try { if (/[#&?]type=recovery/.test(location.hash + location.search)) sessionStorage.setItem('tc-newpass', '1'); } catch (e) { }
var pending = function (on) { try { if (on === undefined) return sessionStorage.getItem('tc-newpass') === '1'; if (on) sessionStorage.setItem('tc-newpass', '1'); else sessionStorage.removeItem('tc-newpass'); } catch (e) { } return false; };
function siteUrl() { return new URL(ROOT || './', location.href).href.split(/[?#]/)[0]; }
// What this device keeps for the person who is signed in. All of it goes at sign-out, so the next person starts clean.
function wipe() {
  try {
    Object.keys(localStorage).filter(function (k) { return /^(srp-owner$|srp-pass$|srp-friends$|srp-invites$|srp-flags$|srp-picks-|srp-name$|tripplan:|trippriv:|tripdata:|tripdirty:|triprole:|tripdone:|tripmaps:|triplist$|lastuid$|adminok$|tc-site-year$|tc-site-prices$|tc-site-dirty-|tc-me$|tc-signed$|tc-uid$|tc-shared$|tc-bucket$|tc-bpicks$|tc-welcomed$|tc-profile$|tc-stamps-seen$|tc-best$|tc-places$|tc-visitor$|comp:)/.test(k); })
      .forEach(function (k) { localStorage.removeItem(k); });
  } catch (e) { }
  try { sessionStorage.removeItem('tc-friend'); sessionStorage.removeItem('tc-friend-note'); } catch (e) { }
  try { caches.delete('tripfiles'); } catch (e) { }
  me = null;
}

// ---------- the window ----------
function build() {
  if (veil) return;
  var st = document.createElement('style');
  st.textContent = '.acc-veil{position:fixed;inset:0;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;z-index:60;padding:12px}.acc-veil[hidden]{display:none}'
    + '.acc-box{background:var(--card,var(--surface,#fff));color:var(--fg,var(--ink,#101D30));width:100%;max-width:420px;max-height:92vh;overflow:auto;border-radius:14px;padding:18px 18px 16px;font:400 15px/1.5 var(--body,system-ui,sans-serif);box-shadow:0 12px 40px rgba(0,0,0,.3)}'
    + '.acc-box h3{margin:0 0 10px;font:600 1.5rem/1.1 var(--display,inherit);letter-spacing:.02em;text-transform:uppercase}'
    + '.acc-box label{display:block;font-weight:500;font-size:.82rem;color:var(--muted,#566579);margin:0 0 10px}'
    + '.acc-box input{display:block;width:100%;margin-top:4px;padding:10px;border:1px solid var(--line,#D3DBE4);border-radius:8px;background:var(--field,var(--bg,#fff));color:inherit;font:400 16px var(--body,system-ui,sans-serif);box-sizing:border-box}'
    + '.acc-box p{margin:0 0 10px}.acc-box .acc-msg{min-height:1.3em;color:var(--bad,#B3261E);font-size:.9rem}.acc-box .acc-ok{color:inherit}'
    + '.acc-row{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px}.acc-row button,.acc-go{flex:1 1 auto;min-height:44px;padding:0 14px;border-radius:8px;border:1px solid var(--line,#D3DBE4);background:none;color:inherit;font:500 .95rem var(--body,system-ui,sans-serif);cursor:pointer}'
    + '.acc-row button.acc-main{background:var(--accent,#0A6C94);border-color:var(--accent,#0A6C94);color:var(--accent-ink,#fff)}.acc-row button:disabled{opacity:.5}'
    + '.acc-links{display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:12px;font-size:.9rem}.acc-links button,.acc-links a{border:0;background:none;padding:0;color:var(--link,var(--accent,#0A6C94));font:inherit;cursor:pointer;text-decoration:underline}'
    + '.acc-sw{display:flex;flex-wrap:wrap;gap:8px;margin:4px 0 12px}.acc-sw button{width:34px;height:34px;border-radius:50%;border:2px solid var(--card,var(--surface,#fff));box-shadow:0 0 0 1px var(--line,#D3DBE4);cursor:pointer;padding:0}.acc-sw button[aria-pressed="true"]{box-shadow:0 0 0 3px currentColor}'
    + '.acc-data{margin:0 0 6px;padding-left:1.1rem;font-size:.9rem}.acc-data li{margin:0 0 4px}.acc-more summary{display:inline-flex;align-items:center;min-height:44px;cursor:pointer;color:var(--link,var(--accent,#0A6C94));font-size:.9rem;text-decoration:underline}.acc-more .acc-data{font-size:.84rem;color:var(--muted,#566579)}'
    + '.acc-cap{margin:4px 0 10px;min-height:20px}.acc-danger{border-top:1px solid var(--line,#D3DBE4);margin-top:14px;padding-top:12px}.acc-small{font-size:.84rem;color:var(--muted,#566579)}';
  document.head.appendChild(st);
  veil = document.createElement('div'); veil.className = 'acc-veil'; veil.hidden = true;
  veil.innerHTML = '<div class="acc-box" role="dialog" aria-modal="true" aria-labelledby="accTitle"></div>';
  document.body.appendChild(veil); box = veil.firstChild;
  veil.addEventListener('click', function (e) { if (e.target === veil && veil.getAttribute('data-lock') !== '1') close(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && veil && !veil.hidden && veil.getAttribute('data-lock') !== '1') close(); });
}
function close() { if (veil) { veil.hidden = true; box.innerHTML = ''; capWidget = null; capToken = ''; } }
function say(t, ok) { var m = $('accMsg'); if (m) { m.textContent = t || ''; m.className = 'acc-msg' + (ok ? ' acc-ok' : ''); } }
function busy(on) { Array.prototype.forEach.call(box.querySelectorAll('button'), function (b) { b.disabled = !!on; }); }
var links = function (list) { return '<div class="acc-links">' + list.map(function (x) { return x[2] ? '<a href="' + esc(x[2]) + '" target="_blank" rel="noopener">' + x[1] + '</a>' : '<button type="button" data-go="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div>'; };
function wire() { Array.prototype.forEach.call(box.querySelectorAll('[data-go]'), function (b) { b.onclick = function () { open(b.getAttribute('data-go')); }; }); var x = $('accClose'); if (x) x.onclick = close; }

// ---------- the bot check (only when config.js names one) ----------
function capHtml() { return CAP ? '<div class="acc-cap" id="accCap"></div>' : ''; }
function capMount() {
  var el = $('accCap'); if (!CAP || !el) return;
  capToken = ''; capWidget = null;
  if (!capReady) capReady = new Promise(function (res, rej) {
    var s = document.createElement('script');
    s.src = CAP.provider === 'turnstile' ? 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit' : 'https://js.hcaptcha.com/1/api.js?render=explicit';
    s.async = true; s.onload = res; s.onerror = function () { capReady = null; rej(new Error('blocked')); };
    document.head.appendChild(s);
  });
  capReady.then(function () {
    var api = CAP.provider === 'turnstile' ? window.turnstile : window.hcaptcha;
    if (!api || !$('accCap')) return;
    try { capWidget = api.render($('accCap'), { sitekey: CAP.siteKey, callback: function (t) { capToken = t; }, 'expired-callback': function () { capToken = ''; }, 'error-callback': function () { capToken = ''; } }); } catch (e) { }
  }, function () { say('The check that you are a person could not load. Switch off any content blocker for this site and try again.'); });
}
function capReset() { var api = CAP && (CAP.provider === 'turnstile' ? window.turnstile : window.hcaptcha); capToken = ''; try { if (api && capWidget != null) api.reset(capWidget); } catch (e) { } }
function capMissing() { if (CAP && !capToken) { say('Wait for the check that you are a person to finish, then try again.'); return true; } return false; }
var withCap = function (o) { if (CAP && capToken) o.captchaToken = capToken; return o; };

// ---------- the screens ----------
function open(view, asked) {
  build(); if (!sb) return;
  // "Your account" needs to know who is signed in. A page that never asked (the profile) is asked for here, once.
  if (view === 'account' && !asked && !(me && me.user_id)) { var again = function () { open('account', true); }; refresh().then(again, again); return; }
  veil.hidden = false; veil.removeAttribute('data-lock');
  var f = { signin: vSignin, signup: vSignup, forgot: vForgot, newpass: vNewpass, account: vAccount }[view] || vSignin;
  f(); wire(); capMount();
  var first = box.querySelector('input'); if (first) try { first.focus(); } catch (e) { }
}
function vSignin() {
  box.innerHTML = '<h3 id="accTitle">Sign in</h3><form id="accForm"><label>Email<input id="accEmail" type="email" autocomplete="username" required></label><label>Password<input id="accPass" type="password" autocomplete="current-password" required></label>'
    + capHtml() + '<p class="acc-msg" id="accMsg" role="alert"></p><div class="acc-row"><button type="button" id="accClose">Cancel</button><button type="submit" class="acc-main">Sign in</button></div></form>'
    + links([['signup', 'Create an account'], ['forgot', 'Forgotten password']]);
  $('accForm').onsubmit = function (e) {
    e.preventDefault(); if (capMissing()) return; busy(true); say('');
    sb.auth.signInWithPassword({ email: $('accEmail').value.trim(), password: $('accPass').value, options: withCap({}) }).then(function (r) {
      busy(false); capReset();
      if (r.error) { say(/confirm/i.test(r.error.message || '') ? 'Confirm your email address first: open the message we sent you.' : /captcha/i.test(r.error.message || '') ? 'The check that you are a person did not pass. Try again.' : 'Wrong email or password.'); return; }
      close();
    }, function () { busy(false); say('Could not reach the server. Are you offline?'); });
  };
}
function vSignup() {
  box.innerHTML = '<h3 id="accTitle">Create an account</h3><form id="accForm"><label>Your name, as friends will see it<input id="accName" maxlength="40" autocomplete="name" required></label><label>Email<input id="accEmail" type="email" autocomplete="username" required></label>'
    + '<label>Password (8 characters or more)<input id="accPass" type="password" autocomplete="new-password" minlength="8" required></label>' + capHtml()
    + '<p class="acc-small">Your trips, lists and flights are kept under this account and are yours alone until you share a link. See the <a href="' + ROOT + 'privacy.html" target="_blank" rel="noopener">privacy note</a>.</p>'
    + '<p class="acc-msg" id="accMsg" role="alert"></p><div class="acc-row"><button type="button" id="accClose">Cancel</button><button type="submit" class="acc-main">Create account</button></div></form>'
    + links([['signin', 'I already have an account']]);
  $('accForm').onsubmit = function (e) {
    e.preventDefault();
    var name = $('accName').value.trim().slice(0, 40), pw = $('accPass').value;
    if (!name) { say('Add your name.'); return; } if (pw.length < 8) { say('The password needs 8 characters or more.'); return; }
    if (capMissing()) return; busy(true); say('');
    sb.auth.signUp({ email: $('accEmail').value.trim(), password: pw, options: withCap({ data: { name: name }, emailRedirectTo: siteUrl() }) }).then(function (r) {
      busy(false); capReset();
      if (r.error) { say(/captcha/i.test(r.error.message || '') ? 'The check that you are a person did not pass. Try again.' : /rate|limit/i.test(r.error.message || '') ? 'Too many tries just now. Wait a few minutes.' : /signup|disabled|not allowed/i.test(r.error.message || '') ? 'New accounts are switched off at the moment.' : /password/i.test(r.error.message || '') ? 'Choose a longer or less common password.' : 'Could not create the account. Check the email address.'); return; }
      if (r.data && r.data.session) { close(); return; }
      box.innerHTML = '<h3 id="accTitle">Check your email</h3><p>If this address is new here, a message is on its way. Open it and press the link to finish; then sign in.</p><p class="acc-small">Nothing after a few minutes? Look in the spam folder, or use Forgotten password if you already have an account.</p><div class="acc-row"><button type="button" id="accClose" class="acc-main">Close</button></div>';
      wire();
    }, function () { busy(false); say('Could not reach the server. Are you offline?'); });
  };
}
function vForgot() {
  box.innerHTML = '<h3 id="accTitle">Forgotten password</h3><form id="accForm"><p>Type the email address of your account. We send a link to choose a new password.</p><label>Email<input id="accEmail" type="email" autocomplete="username" required></label>' + capHtml()
    + '<p class="acc-msg" id="accMsg" role="alert"></p><div class="acc-row"><button type="button" id="accClose">Cancel</button><button type="submit" class="acc-main">Send the link</button></div></form>' + links([['signin', 'Back to sign in']]);
  $('accForm').onsubmit = function (e) {
    e.preventDefault(); if (capMissing()) return; busy(true); say('');
    sb.auth.resetPasswordForEmail($('accEmail').value.trim(), withCap({ redirectTo: siteUrl() })).then(function (r) {
      busy(false); capReset();
      if (r.error && /rate|limit/i.test(r.error.message || '')) { say('Too many tries just now. Wait a few minutes.'); return; }
      say('If an account uses that address, the link is on its way.', true);
    }, function () { busy(false); say('Could not reach the server. Are you offline?'); });
  };
}
function vNewpass() {
  veil.setAttribute('data-lock', '1');
  box.innerHTML = '<h3 id="accTitle">Choose a new password</h3><form id="accForm"><label>New password (8 characters or more)<input id="accPass" type="password" autocomplete="new-password" minlength="8" required></label>'
    + '<p class="acc-msg" id="accMsg" role="alert"></p><div class="acc-row"><button type="button" id="accLater">Not now</button><button type="submit" class="acc-main">Save the password</button></div></form>';
  $('accLater').onclick = function () { pending(false); veil.removeAttribute('data-lock'); close(); };
  $('accForm').onsubmit = function (e) {
    e.preventDefault(); var pw = $('accPass').value; if (pw.length < 8) { say('The password needs 8 characters or more.'); return; }
    busy(true); say('');
    sb.auth.updateUser({ password: pw }).then(function (r) {
      busy(false);
      if (r.error) { say(/same|different/i.test(r.error.message || '') ? 'Choose a password you have not used here before.' : 'Could not save the password. Ask for a new link and try again.'); return; }
      pending(false); veil.removeAttribute('data-lock'); box.innerHTML = '<h3 id="accTitle">Password saved</h3><p>You are signed in.</p><div class="acc-row"><button type="button" id="accClose" class="acc-main">Continue</button></div>'; wire();
    }, function () { busy(false); say('Could not reach the server. Are you offline?'); });
  };
}
function vAccount() {
  var a = me || ls.get('tc-me') || {}, col = a.color || COLORS[0];
  box.innerHTML = '<h3 id="accTitle">Your account</h3><form id="accForm"><p class="acc-small" id="accWho"></p><label>Your name, as people you share with see it<input id="accName" maxlength="40" value="' + esc(a.name || '') + '" required></label>'
    + '<span class="acc-small">Your colour</span><div class="acc-sw" id="accSw">' + COLORS.map(function (c) { return '<button type="button" data-c="' + c + '" style="background:' + c + '" aria-pressed="' + (c.toLowerCase() === String(col).toLowerCase()) + '" aria-label="Colour ' + c + '"></button>'; }).join('') + '</div>'
    + '<p class="acc-msg" id="accMsg" role="alert"></p><div class="acc-row"><button type="button" id="accClose">Close</button><button type="submit" class="acc-main">Save</button></div></form>'
    + links([['out', 'Sign out'], ['forgot', 'Change password by email'], ['', 'Privacy note', ROOT + 'privacy.html']])
    + dataHtml()
    + '<div class="acc-danger"><p><b>Download everything I saved</b></p><p class="acc-small">One file with your trips, plans, bookings and notes, your flight log, the countries you ticked, your lists, objectives, home city and swipe answers, the names of your friends and the summary they can read. Tickets and documents you attached are not in it: open each booking to save them. The file holds private details, so keep it somewhere safe.</p>'
    + '<div class="acc-row"><button type="button" id="accExport">Download my data</button></div><p class="acc-small" id="accExpMsg" role="status"></p></div>'
    + (a.admin ? '<p class="acc-small acc-danger">This is the admin account: it looks after the destinations and country figures, and it cannot be deleted from the app.</p>'
      : '<div class="acc-danger"><p><b>Delete my account</b></p><p class="acc-small">Removes your login and everything saved under it: trips with their plans, bookings and tickets, your flight log, your lists and objectives, your friendships and the summary friends read, your swipe answers and every link you shared. It cannot be undone.</p>'
        + '<label>Type DELETE to confirm<input id="accDel" autocomplete="off" autocapitalize="characters"></label><div class="acc-row"><button type="button" id="accDelGo">Delete my account for good</button></div></div>');
  sb.auth.getSession().then(function (r) { var w = $('accWho'); if (w && r.data && r.data.session) w.textContent = 'Signed in as ' + (r.data.session.user.email || ''); }, function () { });
  Array.prototype.forEach.call(box.querySelectorAll('#accSw button'), function (b) { b.onclick = function () { col = b.getAttribute('data-c'); Array.prototype.forEach.call(box.querySelectorAll('#accSw button'), function (x) { x.setAttribute('aria-pressed', String(x === b)); }); }; });
  storageLine();
  var out = box.querySelector('[data-go="out"]'); if (out) { out.removeAttribute('data-go'); out.onclick = function () { signOut(); }; }
  $('accForm').onsubmit = function (e) {
    e.preventDefault(); var name = $('accName').value.trim().slice(0, 40); if (!name) { say('Add your name.'); return; }
    busy(true); say('');
    sb.from('profiles').update({ name: name, color: col }).eq('user_id', a.user_id).then(function (r) {
      busy(false); if (r.error) { say('Could not save. Are you offline?'); return; }
      me = Object.assign({}, a, { name: name, color: col }); ls.set('tc-me', me); say('Saved.', true); if (hooks.onAccount) hooks.onAccount(me);
    }, function () { busy(false); say('Could not save. Are you offline?'); });
  };
  $('accExport').onclick = function () {
    var note = function (t) { if ($('accExpMsg')) $('accExpMsg').textContent = t; };
    busy(true); note('Collecting…');
    exportAll(a).then(function (n) { busy(false); note('Saved as travel-companion-my-data.json: ' + n.trips + (n.trips === 1 ? ' trip, ' : ' trips, ') + n.flights + (n.flights === 1 ? ' flight.' : ' flights.')); },
      function (e) { busy(false); note(e && e.message === 'offline' ? 'You need a connection to download your data.' : 'Could not collect everything. Nothing was saved; try again.'); });
  };
  if ($('accDelGo')) $('accDelGo').onclick = function () {
    if ($('accDel').value.trim() !== 'DELETE') { say('Type DELETE in capitals to confirm.'); return; }
    busy(true); say('Deleting…', true);
    removeAccount(a.user_id).then(function () { wipe(); try { sb.auth.signOut(); } catch (e) { } location.href = siteUrl(); },
      function (e) { busy(false); say(e && e.message === 'offline' ? 'You need a connection to delete the account.' : 'Could not delete the account. Nothing was removed from your lists; try again.'); });
  };
}
// "Your data": four lines on what is stored, where, and who can see it; the detail is behind "More". Fixed text: nothing
// here comes from a person. Each sentence states a rule of the database scripts (db/3.0-accounts.sql, db/3.1-lists.sql,
// db/4.0-profile.sql) or something this file does: when a rule changes, change the sentence, and privacy.html with it.
function dataHtml() {
  return '<div class="acc-danger" id="accData"><p><b>Your data</b></p><ul class="acc-data">'
    + '<li><b>What is stored:</b> your account, trips, bucket list, flights, visited countries, objectives, home city and settings, swipe answers, friendships, the summary your friends see, and the files you attach.</li>'
    + '<li><b>Where:</b> in the site&rsquo;s database. This device keeps a copy so that things open without a connection. Signing out removes that copy.</li>'
    + '<li><b>Who can see it:</b> only you, until you share. People on a trip see that trip. Friends see your summary only.</li>'
    + '<li id="accStore" hidden></li>'
    + '<li><b>Yours to take or remove:</b> download everything, or delete your account, just below.</li></ul>'
    + '<details class="acc-more"><summary>More</summary><ul class="acc-data">'
    + '<li><b>Only you, always:</b> each flight in your flight log, your settings, any swipe answers you gave on bucket lists while that was offered, and the email address of your account.</li>'
    + '<li><b>People on a trip</b> (they opened the link you sent for it): the trip, its plan, and each traveller&rsquo;s Want or Not for me on its places. They see bookings, notes, the emergency card and attached files only if you chose that for the link. You see who opened it, and you can remove a person, replace the link or stop sharing.</li>'
    + '<li><b>People who opened a link to a list:</b> your wishlist link shows the places you marked Top 10 or Interested. Your bucket list link shows the whole bucket list, with its notes. When you answer on a bucket list someone sent you, they see your answers with your name.</li>'
    + '<li><b>Friends</b> (they opened your friend link, or you opened theirs): your name, your colour and your summary: totals, the countries you visited, stamps, progress on your objectives, and your home city code. Your bucket list only if you switched that on, and then without its notes. Never your trips, bookings, files, flight log or email address. Either of you can end it.</li>'
    + '<li><b>Everyone you share with</b> sees your name and colour, never your email address. Nobody who is not signed in sees anything about you.</li>'
    + '<li><b>The site&rsquo;s admin account:</b> the rules of the database give it nothing of yours. It sees what you share with it, like anyone else.</li>'
    + '<li><b>The person who runs the site</b> also looks after the database itself, as with any hosted service, and can reach what is stored in it from its control panel. Passwords are kept scrambled and cannot be read back by anyone.</li>'
    + '<li><b>Files:</b> each account can attach up to 200 MB of tickets and documents, 8 MB a file.</li>'
    + '<li><b>On this device:</b> saved copies of your trips, lists, profile and the tickets you opened. They go when you sign out. The theme you chose stays.</li>'
    + '<li><b>Not stored:</b> your position, and anything about how you use the site. There are no adverts and no visitor statistics.</li>'
    + '</ul></details></div>';
}
// How much of the 200 MB is used, asked from the database (my_storage, db/4.0-profile.sql). On a database without that
// script, or without a connection, the line is left out.
function fmtSize(n) {
  var L = window.TCLib; if (L && L.fmtBytes) return L.fmtBytes(n);
  n = +n || 0; return n >= 1048576 ? (Math.round(n / 104857.6) / 10) + ' MB' : n >= 1024 ? Math.round(n / 1024) + ' KB' : n + ' bytes';
}
function storageLine() {
  if (!sb || navigator.onLine === false) return;
  var show = function (r) {
    var el = $('accStore'), d = r && !r.error && r.data;
    if (!el || !d || typeof d.used !== 'number' || typeof d.max !== 'number' || !(d.max > 0)) return;
    var b = document.createElement('b'); b.textContent = 'Attached files:';
    el.textContent = ''; el.appendChild(b); el.appendChild(document.createTextNode(' ' + fmtSize(d.used) + ' of ' + fmtSize(d.max) + ' used.')); el.hidden = false;
  };
  try { sb.rpc('my_storage').then(show, function () { }); } catch (e) { }
}
// Everything saved under the account, as one JSON file made in the browser. Only the person's own rows: trips shared
// with them by others are left out, and so are the secret parts of their links. Nothing is sent anywhere.
async function exportAll(a) {
  if (navigator.onLine === false) throw new Error('offline');
  var uid = a.user_id, rows = async function (q) { var r = await q; if (r.error) throw new Error('db'); return r.data || []; };
  var trips = await rows(sb.from('trips').select('id,data,created_at').eq('owner', uid)), ids = trips.map(function (t) { return t.id; });
  var mine = function (r) { return ids.indexOf(r.trip_id) >= 0; }, by = function (list) { var o = {}; list.forEach(function (r) { o[r.trip_id] = r; }); return o; };
  var plans = by((await rows(sb.from('trip_plans').select('trip_id,days'))).filter(mine)), priv = by((await rows(sb.from('trip_private').select('trip_id,data'))).filter(mine));
  // 4.0 adds objectives, settings (the home city, the bucket list switch) and swipes, friends, the summary friends read and the
  // answers given in trips. Until db/4.0-profile.sql has been run those do not exist: the file is then made without them.
  var notYet = function (r) { return !!r.error && /PGRST20[245]|42703|42883|42P01|could not find|does not exist|schema cache/i.test((r.error.code || '') + ' ' + (r.error.message || '')); };
  var extra = async function (q) { var r = await q; if (notYet(r)) return null; if (r.error) throw new Error('db'); return r.data == null ? null : r.data; };
  var lists = await sb.from('user_data').select('plan,bucket,year,objectives,settings,swipes').maybeSingle();
  if (notYet(lists)) lists = await sb.from('user_data').select('plan,bucket,year').maybeSingle();
  if (lists.error) throw new Error('db');
  var friends = await extra(sb.rpc('friends')), summary = await extra(sb.rpc('my_summary')), answers = await extra(sb.from('trip_swipes').select('trip_id,place_id,answer,updated_at').eq('user_id', uid));
  var flights = await rows(sb.from('flights').select('*').eq('owner', uid)), seen = await rows(sb.from('visited_countries').select('code'));
  var links = await rows(sb.from('shares').select('id,kind,trip_id,can_edit,with_bookings'));
  var ses = await sb.auth.getSession(), email = (ses.data && ses.data.session && ses.data.session.user.email) || '';
  // A swipe answer is kept under "<the other person's id>:<entry id>". The file is about this person only, so each other
  // person's id is written as "person-1", "person-2"...: the answers stay grouped, and nobody else's id is in the file.
  var mine4 = Object.assign({}, lists.data || {});
  if (mine4.swipes && typeof mine4.swipes === 'object') {
    var seenIds = {}, count = 0, sw = {};
    Object.keys(mine4.swipes).forEach(function (k) { var i = k.indexOf(':'), who = i < 0 ? '' : k.slice(0, i); if (who && who !== uid && !seenIds[who]) seenIds[who] = 'person-' + (++count); sw[(who === uid ? 'me' : seenIds[who] || 'person') + ':' + k.slice(i + 1)] = mine4.swipes[k]; });
    mine4.swipes = sw;
  }
  lists = { data: mine4 };
  var out = { about: 'Travel Companion: everything saved under your account. Attached tickets and documents are not included.', made: new Date().toISOString(),
    account: { name: a.name || '', color: a.color || '', email: email },
    lists: lists.data || {},
    trips: trips.map(function (t) { return { id: t.id, created_at: t.created_at, trip: t.data, plan: plans[t.id] ? plans[t.id].days : null, private: priv[t.id] ? priv[t.id].data : null }; }),
    flights: flights, countries_visited: seen.map(function (r) { return r.code; }).sort(), links: links,
    // friends by name only (never their id, their figures or anything else of theirs); the summary is what your friends can read about you
    friends: (friends || []).map(function (f) { return { name: f.name || '', since: f.since || null }; }),
    summary: summary, trip_swipes: answers || [] };
  var url = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' })), link = document.createElement('a');
  link.href = url; link.download = 'travel-companion-my-data.json'; document.body.appendChild(link); link.click(); link.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
  return { trips: trips.length, flights: flights.length };
}
// Files first (they are not rows of the database), then the account with everything else.
async function removeAccount(uid) {
  if (navigator.onLine === false) throw new Error('offline');
  var own = await sb.from('trips').select('id').eq('owner', uid); if (own.error) throw new Error('db');
  var ids = (own.data || []).map(function (r) { return r.id; }), paths = [];
  if (ids.length) {
    var pr = await sb.from('trip_private').select('trip_id,data'); if (pr.error) throw new Error('db');
    (pr.data || []).forEach(function (r) { if (ids.indexOf(r.trip_id) >= 0) ((r.data && r.data.bookings) || []).forEach(function (b) { (b.files || []).forEach(function (f) { if (f && f.path) paths.push(f.path); }); }); });
  }
  try { if (paths.length) await sb.storage.from('trip-files').remove(paths); } catch (e) { }
  var d = await sb.rpc('delete_my_account'); if (d.error || d.data !== true) throw new Error('db');
}
function signOut() { wipe(); var go = function () { location.href = siteUrl(); }; if (sb) sb.auth.signOut().then(go, go); else go(); }

// ---------- for the pages ----------
// Who is signed in: asks the database (which also gives a new person their profile). Offline, the last answer is used.
function refresh() {
  if (!sb) return Promise.resolve(null);
  return sb.rpc('my_account').then(function (r) {
    if (r.error) { if (/PGRST202|42883|could not find/i.test((r.error.code || '') + ' ' + (r.error.message || ''))) return { needsUpdate: true }; return me || ls.get('tc-me'); }
    me = r.data && r.data.user_id ? r.data : null; if (me) ls.set('tc-me', me); if (hooks.onAccount) hooks.onAccount(me);
    return me;
  }, function () { return me || ls.get('tc-me'); });
}
function init(client, h) {
  sb = client; hooks = h || {}; if (!sb) return;
  try { sb.auth.onAuthStateChange(function (ev) { if (ev === 'PASSWORD_RECOVERY') { pending(true); setTimeout(function () { open('newpass'); }, 0); } }); } catch (e) { }
  if (pending()) setTimeout(function () { sb.auth.getSession().then(function (r) { if (r.data && r.data.session && pending()) open('newpass'); }, function () { }); }, 700);
}
window.TCAccount = { init: init, open: open, close: close, refresh: refresh, account: function () { return me || ls.get('tc-me'); }, signOut: signOut, wipe: wipe, siteUrl: siteUrl };
})();
