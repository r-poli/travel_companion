/* A stand-in for vendor/supabase.js, used only by tests/web/smoke.js. It keeps its "database" in localStorage so that it
   survives a page reload, knows several people, and applies the same who-sees-what rules as db/3.0-accounts.sql and db/4.0-profile.sql
   (those rules themselves are tested for real in tests/db). No network is involved. */
(function () {
  var LS = window.localStorage, listeners = [], files = {};
  function db() { try { return JSON.parse(LS.getItem('fake-db')) || {}; } catch (e) { return {}; } }
  function put(d) { LS.setItem('fake-db', JSON.stringify(d)); }
  function me() { return LS.getItem('fake-session') || null; }
  function session() { var u = (db().users || []).filter(function (x) { return x.id === me(); })[0]; return u ? { user: { id: u.id, email: u.email } } : null; }
  function emit(ev) { var s = session(); listeners.forEach(function (cb) { setTimeout(function () { cb(ev, s); }, 0); }); }
  var rnd = function (n) { var s = ''; while (s.length < n) s += Math.floor(Math.random() * 16).toString(16); return s; };
  var IDCOL = { trips: 'id', trip_plans: 'trip_id', trip_private: 'trip_id', flights: 'id', visited_countries: 'code', site_data: 'key', user_data: 'user_id', profiles: 'user_id', shares: 'id', summaries: 'user_id' };
  var KEYS = { trip_swipes: ['trip_id', 'user_id', 'place_id'] };            // a row of trip_swipes is one trip, one person, one place
  var CLOSED = { friend_links: 1, friendships: 1 };                           // db/4.0-profile.sql: reached through functions only
  var OWNERCOL = { trips: 'owner', flights: 'owner', visited_countries: 'owner' };
  // ---- who may see or change a row ----
  function linkOf(d, trip) { return (d.shares || []).filter(function (x) { return x.kind === 'trip' && x.trip_id === trip; })[0]; }
  function isMember(d, s, u) { return !!s && (d.share_members || []).some(function (m) { return m.share_id === s.id && m.user_id === u; }); }
  function access(d, trip, u) { var t = (d.trips || []).filter(function (x) { return x.id === trip; })[0]; if (!t || !u) return null; if (t.owner === u) return 'owner'; var s = linkOf(d, trip); return isMember(d, s, u) ? (s.can_edit ? 'edit' : 'view') : null; }
  function hasPlace(d, trip, place, u) { var t = (d.trips || []).filter(function (x) { return x.id === trip; })[0], c = t && t.data && t.data.catalog; return !!access(d, trip, u) && Array.isArray(c) && c.some(function (p) { return p && String(p.id) === place; }); }
  // db/4.0-profile.sql, trigger trips_swipes_tidy: answers about a place that is no longer in the trip's list of places are removed
  function tidy(d, tr) { var c = tr && tr.data && tr.data.catalog; if (!Array.isArray(c)) return; d.trip_swipes = (d.trip_swipes || []).filter(function (s) { return s.trip_id !== tr.id || c.some(function (p) { return p && String(p.id) === s.place_id; }); }); }
  function seesBookings(d, trip, u) { var a = access(d, trip, u); return a === 'owner' || (!!a && linkOf(d, trip).with_bookings); }
  var own = function (col) { var f = function (d, r, u) { return r[col] === u; }; return { read: f, write: f }; };
  var CAN = {
    trips: { read: function (d, r, u) { return !!access(d, r.id, u); }, write: function (d, r, u) { return r.owner === u; } },
    trip_plans: { read: function (d, r, u) { return !!access(d, r.trip_id, u); }, write: function (d, r, u) { return /owner|edit/.test(access(d, r.trip_id, u) || ''); } },
    trip_private: { read: function (d, r, u) { return seesBookings(d, r.trip_id, u); }, write: function (d, r, u) { return access(d, r.trip_id, u) === 'owner'; } },
    flights: own('owner'), visited_countries: own('owner'), user_data: own('user_id'), profiles: own('user_id'),
    shares: { read: function (d, r, u) { return r.owner === u; }, write: function () { return false; } },
    site_data: { read: function (d, r, u) { return r.is_public || d.admin === u; }, write: function (d, r, u) { return d.admin === u; } },
    summaries: own('user_id'),                                                // read your own; written only by summary_save (see run)
    // everyone on the trip reads; each person writes their own answer, about a place that is in the trip ("old": the row as it is, "write": the row as it would be)
    trip_swipes: { read: function (d, r, u) { return !!access(d, r.trip_id, u); }, old: function (d, r, u) { return r.user_id === u && !!access(d, r.trip_id, u); }, write: function (d, r, u) { return r.user_id === u && hasPlace(d, r.trip_id, r.place_id, u); } }
  };
  var DENIED = { code: '42501', message: 'new row violates row-level security policy' };
  // ---- db/4.0-profile.sql: what a row may hold, whoever writes it ----
  var FILE_MAX = 8388608, FILES_MAX = 209715200, JSON_MAX = 200000, SITE_KEYS = { routes: 1, countries: 1, year: 1, prices: 1 };
  var bytes = function (v) { return unescape(encodeURIComponent(JSON.stringify(v))).length; };
  function refused(t, r, v) {   // r: the row as it would be saved; v: the values being written
    if (t === 'site_data' && (!SITE_KEYS[r.key] || ((r.key === 'prices' || r.key === 'year') && r.is_public))) return { code: '23514', message: 'new row for relation "site_data" violates check constraint' };
    if (t === 'user_data') { var k = Object.keys(v).filter(function (c) { return c !== 'user_id' && c !== 'updated_at' && v[c] != null && bytes(v[c]) > JSON_MAX; })[0]; if (k) return { code: '23514', message: 'Too much is saved in "' + k + '": the limit is 200,000 bytes. Remove some entries, then save again.' }; }
    if (t === 'user_data' && ((v.objectives != null && !Array.isArray(v.objectives)) || ['settings', 'swipes'].some(function (c) { return v[c] != null && (typeof v[c] !== 'object' || Array.isArray(v[c])); }))) return { code: '23514', message: 'new row for relation "user_data" violates check constraint' };
    if (t === 'trip_swipes' && (!/^[yn]$/.test(r.answer || '') || typeof r.place_id !== 'string' || !r.place_id || r.place_id.length > 80)) return { code: '23514', message: 'new row for relation "trip_swipes" violates check constraint' };
    return null;
  }
  // bytes stored under the trips one person owns (file_sizes: { 'trip-files/<trip>/<booking>/<file>': bytes })
  function storageUsed(d, u) { var s = d.file_sizes || {}; return Object.keys(s).reduce(function (n, k) { var p = k.split('/'); return n + (p[0] === 'trip-files' && access(d, p[1], u) === 'owner' ? +s[k] || 0 : 0); }, 0); }
  function project(row, cols) {
    if (!cols || cols === '*') return row;
    var out = {};
    cols.split(',').forEach(function (c) { c = c.trim(); var m = /^(\w+):(\w+)->>(\w+)$/.exec(c); if (m) out[m[1]] = row[m[2]] == null || row[m[2]][m[3]] == null ? null : String(row[m[2]][m[3]]); else out[c] = row[c]; });
    return out;
  }
  function Q(table) { this.t = table; this.f = []; this.op = 'select'; this.cols = '*'; this.single = false; }
  Q.prototype.select = function (c) { if (this.op === 'select') this.cols = c || '*'; return this; };
  Q.prototype.eq = function (k, v) { this.f.push([k, v]); return this; };
  Q.prototype.order = function () { return this; };
  Q.prototype.maybeSingle = function () { this.single = true; return this; };
  Q.prototype.insert = function (v) { this.op = 'insert'; this.v = v; return this; };
  Q.prototype.update = function (v) { this.op = 'update'; this.v = v; return this; };
  Q.prototype.upsert = function (v) { this.op = 'upsert'; this.v = v; return this; };
  Q.prototype.delete = function () { this.op = 'delete'; return this; };
  Q.prototype.run = function () {
    var d = db(), t = this.t, rows = d[t] || (d[t] = []), f = this.f, id = IDCOL[t] || 'id', self = this, u = me(), can = CAN[t], res = [], keys = KEYS[t] || [id];
    if (LS.getItem('fake-missing-' + t) === '1' || (!can && !CLOSED[t])) return { data: null, error: { code: 'PGRST205', message: 'table not found in the schema cache' } };
    if (!u && !(t === 'site_data' && this.op === 'select')) return { data: null, error: { code: '42501', message: 'permission denied for table ' + t } };
    if (CLOSED[t] || (t === 'summaries' && this.op !== 'select')) return { data: null, error: { code: '42501', message: 'permission denied for table ' + t } };
    var match = function (r) { return f.every(function (x) { return r[x[0]] === x[1]; }); };
    var same = function (a, b) { return keys.every(function (k) { return a[k] === b[k]; }); }, old = can.old || can.write;
    var fresh = function (v) { var r = Object.assign({ created_at: new Date().toISOString() }, v); if (OWNERCOL[t]) r[OWNERCOL[t]] = u; if (t === 'trip_swipes') { if (r.user_id == null) r.user_id = u; if (!r.updated_at) r.updated_at = r.created_at; } else if (r[id] == null) r[id] = 'id' + rnd(8); return r; };
    if (this.op === 'select') res = rows.filter(match).filter(function (r) { return can.read(d, r, u); }).map(function (r) { return project(t === 'user_data' ? Object.assign({ objectives: [], settings: {}, swipes: {} }, r) : r, self.cols); });
    else if (this.op === 'insert') {
      var list = (Array.isArray(this.v) ? this.v : [this.v]).map(fresh);
      if (list.some(function (r) { return rows.some(function (x) { return same(x, r) && (t !== 'visited_countries' || x.owner === u); }); })) return { data: null, error: { code: '23505', message: 'duplicate key' } };
      if (!list.every(function (r) { return can.write(d, r, u); })) return { data: null, error: DENIED };
      var bad = list.map(function (r) { return refused(t, r, r); }).filter(Boolean)[0]; if (bad) return { data: null, error: bad };
      list.forEach(function (r) { rows.push(r); res.push(r); }); put(d);
    }
    else if (this.op === 'update') {
      var hit = rows.filter(match).filter(function (r) { return old(d, r, u); });
      if (can.old && hit.some(function (r) { return !can.write(d, Object.assign({}, r, self.v), u); })) return { data: null, error: DENIED };
      var no = hit.map(function (r) { return refused(t, Object.assign({}, r, self.v), self.v); }).filter(Boolean)[0];
      if (no) return { data: null, error: no };
      hit.forEach(function (r) { Object.assign(r, self.v); res.push(r); if (t === 'trips') tidy(d, r); }); put(d);
    }
    else if (this.op === 'upsert') { var v = this.v, probe = t === 'trip_swipes' && v.user_id == null ? Object.assign({ user_id: u }, v) : v, ex = rows.filter(function (r) { return same(r, probe); })[0]; if (can.old ? (ex ? !can.old(d, ex, u) || !can.write(d, Object.assign({}, ex, v), u) : !can.write(d, fresh(v), u)) : !can.write(d, ex || fresh(v), u)) return { data: null, error: DENIED }; var nope = refused(t, Object.assign({}, ex || {}, v), v); if (nope) return { data: null, error: nope }; if (ex) Object.assign(ex, v); else rows.push(ex = fresh(v)); if (t === 'trips') tidy(d, ex); res = [v]; put(d); }
    else if (this.op === 'delete') { d[t] = rows.filter(function (r) { return !(match(r) && old(d, r, u)); }); if (t === 'trips') ['trip_plans', 'trip_private', 'trip_swipes'].forEach(function (x) { d[x] = (d[x] || []).filter(function (r) { return d.trips.some(function (tr) { return tr.id === r.trip_id; }); }); }); put(d); }
    return { data: this.single ? (res[0] || null) : res, error: null };
  };
  Q.prototype.then = function (a, b) { var self = this; return Promise.resolve().then(function () { return self.run(); }).then(a, b); };
  // ---- the functions of db/3.0-accounts.sql ----
  var nameOf = function (d, u) { var p = (d.profiles || []).filter(function (x) { return x.user_id === u; })[0]; return p ? p.name : 'Someone'; };
  var colorOf = function (d, u) { var p = (d.profiles || []).filter(function (x) { return x.user_id === u; })[0]; return p ? p.color : '#566579'; };
  var need = function () { var u = me(); if (!u) throw new Error('permission denied'); return u; };
  var mine = function (d, id, u) { var s = (d.shares || []).filter(function (x) { return x.id === id && x.owner === u; })[0]; if (!s) throw new Error('not your link'); return s; };
  // ---- helpers for the functions of db/4.0-profile.sql ----
  var isObj = function (v) { return !!v && typeof v === 'object' && !Array.isArray(v); };
  var card = function (d, u) { return { user_id: u, name: nameOf(d, u), color: colorOf(d, u) }; };   // all that anyone is told about another person
  var byAge = function (x, y) { return x.created_at < y.created_at ? -1 : x.created_at > y.created_at ? 1 : 0; };
  var areFriends = function (d, x, y) { return (d.friendships || []).some(function (f) { return (f.a === x && f.b === y) || (f.a === y && f.b === x); }); };
  var linkBy = function (d, token) { return typeof token === 'string' && token ? (d.friend_links || []).filter(function (l) { return l.token === token; })[0] : null; };
  var myLink = function (d, u, make) { d.friend_links = d.friend_links || []; var l = d.friend_links.filter(function (x) { return x.owner === u; })[0]; if (!l && make) { l = { owner: u, token: rnd(32), created_at: new Date().toISOString() }; d.friend_links.push(l); } return l; };
  var summaryOf = function (d, u) { var s = (d.summaries || []).filter(function (r) { return r.user_id === u; })[0]; return s ? s.data : null; };
  var sumNum = function (o, k, lo, hi, whole) { var v = o[k]; if (v == null) return lo; if (typeof v !== 'number' || !isFinite(v)) throw new Error('summary: "' + k + '" is not a number'); if (v < lo || v > hi || (whole && v !== Math.floor(v))) throw new Error('summary: "' + k + '" is out of range'); return v; };
  var RPC = {
    is_admin: function () { return !!me() && db().admin === me(); },
    my_account: function () {
      var u = need(), d = db(), usr = (d.users || []).filter(function (x) { return x.id === u; })[0]; d.profiles = d.profiles || []; d.user_data = d.user_data || [];
      if (!d.profiles.some(function (p) { return p.user_id === u; })) d.profiles.push({ user_id: u, name: (usr && usr.name) || (usr && usr.email.split('@')[0]) || 'Traveller', color: '#0A6C94' });
      if (!d.user_data.some(function (p) { return p.user_id === u; })) d.user_data.push({ user_id: u, plan: {}, bucket: [], year: {}, objectives: [], settings: {}, swipes: {} });
      put(d); return { user_id: u, name: nameOf(d, u), color: colorOf(d, u), admin: d.admin === u };
    },
    trip_access: function (a) { return access(db(), a.p_trip, need()); },
    can_see_bookings: function (a) { return seesBookings(db(), a.p_trip, need()); },
    share_save: function (a) {
      var u = need(), d = db(), s; d.shares = d.shares || [];
      if (a.p_kind === 'trip') {
        if (access(d, a.p_trip, u) !== 'owner') throw new Error('not your trip');
        s = linkOf(d, a.p_trip);
        if (!s) { s = { id: 'sh' + rnd(8), owner: u, kind: 'trip', trip_id: a.p_trip, token: rnd(32), can_edit: !!a.p_can_edit, with_bookings: !!a.p_with_bookings }; d.shares.push(s); }
        else { if (a.p_can_edit != null) s.can_edit = !!a.p_can_edit; if (a.p_with_bookings != null) s.with_bookings = !!a.p_with_bookings; }
      } else {
        s = d.shares.filter(function (x) { return x.owner === u && x.kind === a.p_kind && !x.trip_id; })[0];
        if (!s) { s = { id: 'sh' + rnd(8), owner: u, kind: a.p_kind, trip_id: null, token: rnd(32), can_edit: false, with_bookings: false }; d.shares.push(s); }
      }
      put(d); return { id: s.id, kind: s.kind, trip_id: s.trip_id, token: s.token, can_edit: s.can_edit, with_bookings: s.with_bookings };
    },
    share_reset: function (a) { var d = db(), s = mine(d, a.p_id, need()); s.token = rnd(32); put(d); return s.token; },
    share_stop: function (a) { var d = db(), s = mine(d, a.p_id, need()); d.shares = d.shares.filter(function (x) { return x !== s; }); d.share_members = (d.share_members || []).filter(function (m) { return m.share_id !== s.id; }); put(d); return true; },
    share_remove: function (a) { var u = need(), d = db(); if (a.p_user !== u) mine(d, a.p_id, u); var n = (d.share_members || []).length; d.share_members = (d.share_members || []).filter(function (m) { return !(m.share_id === a.p_id && m.user_id === a.p_user); }); put(d); return d.share_members.length < n; },
    share_people: function (a) { var d = db(); mine(d, a.p_id, need()); return (d.share_members || []).filter(function (m) { return m.share_id === a.p_id; }).map(function (m) { return { user_id: m.user_id, name: nameOf(d, m.user_id), color: colorOf(d, m.user_id), joined_at: m.joined_at }; }); },
    share_open: function (a) {
      var u = need(), d = db(), s = (d.shares || []).filter(function (x) { return x.token === a.p_token; })[0]; if (!s) return null;
      d.share_members = d.share_members || [];
      if (s.owner !== u && !isMember(d, s, u)) { d.share_members.push({ share_id: s.id, user_id: u, joined_at: new Date().toISOString() }); put(d); }
      var t = (d.trips || []).filter(function (x) { return x.id === s.trip_id; })[0];
      return { id: s.id, kind: s.kind, trip_id: s.trip_id, mine: s.owner === u, can_edit: s.can_edit, with_bookings: s.with_bookings, owner_name: nameOf(d, s.owner), title: t ? t.data.title : null };
    },
    shared_with_me: function () {
      var u = need(), d = db();
      return (d.share_members || []).filter(function (m) { return m.user_id === u; }).map(function (m) {
        var s = d.shares.filter(function (x) { return x.id === m.share_id; })[0], t = (d.trips || []).filter(function (x) { return x.id === s.trip_id; })[0];
        return { id: s.id, kind: s.kind, trip_id: s.trip_id, can_edit: s.can_edit, with_bookings: s.with_bookings, owner_name: nameOf(d, s.owner), owner_color: colorOf(d, s.owner), title: t ? t.data.title : null, dates: t ? t.data.dates : null, archived: !!(t && t.data.archived), joined_at: m.joined_at };
      });
    },
    shared_list: function (a) {
      var u = need(), d = db(), s = (d.shares || []).filter(function (x) { return x.id === a.p_id; })[0]; if (!s || (s.owner !== u && !isMember(d, s, u))) throw new Error('not shared with you');
      var ud = (d.user_data || []).filter(function (x) { return x.user_id === s.owner; })[0] || {}, who = { owner_name: nameOf(d, s.owner), owner_color: colorOf(d, s.owner) };
      if (s.kind === 'wishlist') { var f = (ud.plan && ud.plan.f) || {}; return Object.assign(who, { kind: 'wishlist', codes: Object.keys(f).filter(function (k) { return f[k] === 'w'; }).sort(), interested: Object.keys(f).filter(function (k) { return f[k] === 'i'; }).sort() }); }
      return Object.assign(who, { kind: 'bucket', items: ud.bucket || [] });
    },
    // db/3.1-lists.sql: the owner of a bucket list link reads the picks of the people on it
    share_picks: function (a) {
      var d = db(), s = mine(d, a.p_id, need()); if (s.kind !== 'bucket') return [];
      return (d.share_members || []).filter(function (m) { return m.share_id === s.id; }).map(function (m) {
        var ud = (d.user_data || []).filter(function (x) { return x.user_id === m.user_id; })[0] || {};
        return { name: nameOf(d, m.user_id), color: colorOf(d, m.user_id), picks: (ud.plan && ud.plan.b && ud.plan.b[s.id]) || {} };
      });
    },
    // db/4.0-profile.sql: how much of the 200 MB the signed-in person uses
    my_storage: function () { var u = me(); if (!u) throw new Error('permission denied'); return { used: storageUsed(db(), u), max: FILES_MAX, file_max: FILE_MAX }; },
    // ---- db/4.0-profile.sql: friends, the summary, who sees Places, the people on a trip ----
    friend_link: function () {
      var u = need(), d = db(), l = myLink(d, u, true); put(d);
      return { token: l.token, joined: (d.friendships || []).filter(function (f) { return f.via === u && (f.a === u || f.b === u); }).sort(byAge).map(function (f) { return Object.assign(card(d, f.a === u ? f.b : f.a), { since: f.created_at }); }) };
    },
    friend_link_reset: function () { var u = need(), d = db(), l = myLink(d, u, true); l.token = rnd(32); l.created_at = new Date().toISOString(); put(d); return { token: l.token }; },
    friend_peek: function (a) { var u = need(), d = db(), l = linkBy(d, a.p_token); return l ? { name: nameOf(d, l.owner), color: colorOf(d, l.owner), mine: l.owner === u, already: areFriends(d, u, l.owner) } : null; },
    friend_accept: function (a) {
      var u = need(), d = db(), l = linkBy(d, a.p_token); if (!l) throw new Error('this link does not work'); if (l.owner === u) throw new Error('this is your own link');
      if (!areFriends(d, u, l.owner)) {
        var n = function (x) { return (d.friendships || []).filter(function (f) { return f.a === x || f.b === x; }).length; }; if (n(u) >= 200 || n(l.owner) >= 200) throw new Error('too many friends');
        d.friendships = d.friendships || []; d.friendships.push({ a: u < l.owner ? u : l.owner, b: u < l.owner ? l.owner : u, via: l.owner, created_at: new Date().toISOString() }); put(d);
      }
      return card(d, l.owner);
    },
    friend_end: function (a) { var u = need(), d = db(); d.friendships = (d.friendships || []).filter(function (f) { return !((f.a === u && f.b === a.p_user) || (f.b === u && f.a === a.p_user)); }); put(d); return true; },
    friends: function () {
      var u = need(), d = db();
      return (d.friendships || []).filter(function (f) { return f.a === u || f.b === u; }).sort(byAge).map(function (f) { var o = f.a === u ? f.b : f.a; return Object.assign(card(d, o), { since: f.created_at, summary: summaryOf(d, o) }); });
    },
    friend_profile: function (a) { var u = need(), d = db(); if (a.p_user == null || (a.p_user !== u && !areFriends(d, u, a.p_user))) throw new Error('not your friend'); return Object.assign(card(d, a.p_user), { summary: summaryOf(d, a.p_user) }); },
    // the entries rebuilt from a fixed list of fields: never the note
    friend_bucket: function (a) {
      var u = need(), d = db(); if (a.p_user == null || (a.p_user !== u && !areFriends(d, u, a.p_user))) return [];
      var ud = (d.user_data || []).filter(function (x) { return x.user_id === a.p_user; })[0]; if (!ud || !ud.settings || ud.settings.share_bucket !== true || !Array.isArray(ud.bucket)) return [];
      return ud.bucket.filter(isObj).map(function (e) {
        var o = {}; ['id', 'text', 'place', 'country', 'first', 'lat', 'lon', 'best', 'done'].forEach(function (k) { if (e[k] != null) o[k] = e[k]; });
        if (Array.isArray(e.stops)) o.stops = e.stops.map(function (s) { return s && s.name != null ? { name: s.name } : {}; });
        return o;
      });
    },
    // countries, codes, flights and kilometres are counted here from the person's own rows; the rest is range-checked, and a refused call stores nothing
    summary_save: function (a) {
      var u = need(), d = db(), p = a.p, yr = new Date().getUTCFullYear(); if (!isObj(p)) throw new Error('summary: not an object');
      var codes = (d.visited_countries || []).filter(function (r) { return r.owner === u; }).map(function (r) { return r.code; }).sort();
      var fl = (d.flights || []).filter(function (r) { return r.owner === u; }), km = function (list) { return Math.round(list.reduce(function (n, f) { var k = +f.distance_km; return n + (k >= 0 && k <= 100000 ? k : 0); }, 0)); };
      var thisYear = fl.filter(function (f) { var s = String(f.date || '').slice(0, 10); return s !== '2000-01-01' && +s.slice(0, 4) === yr; });
      var cont = sumNum(p, 'continents', 0, 6, true), cy = sumNum(p, 'countries_year', 0, codes.length, true), conty = sumNum(p, 'continents_year', 0, cont, true), stamps = [], objs = [], home, next = null;
      if (p.stamps != null) {
        if (!Array.isArray(p.stamps) || p.stamps.length > 195) throw new Error('summary: "stamps" is out of range');
        p.stamps.forEach(function (e) { if (!isObj(e) || typeof e.cc !== 'string' || !/^[A-Z]{2}$/.test(e.cc) || codes.indexOf(e.cc) < 0) throw new Error('summary: a stamp is out of range'); stamps.push({ cc: e.cc, year: e.year == null ? null : sumNum(e, 'year', 1900, yr + 1, true) }); });
      }
      if (p.objectives != null) {
        if (!Array.isArray(p.objectives) || p.objectives.length > 5) throw new Error('summary: "objectives" is out of range');
        p.objectives.forEach(function (e) { if (!isObj(e) || typeof e.label !== 'string' || e.label.length > 80 || typeof e.value !== 'number' || typeof e.target !== 'number') throw new Error('summary: an objective is out of range'); objs.push({ label: e.label, value: sumNum(e, 'value', 0, 1e9, false), target: sumNum(e, 'target', 1, 1e9, false) }); });
      }
      home = p.home == null ? '' : p.home; if (typeof home !== 'string' || !/^[A-Z0-9]{0,4}$/.test(home)) throw new Error('summary: "home" is out of range');
      if (p.next != null) {
        var e = p.next; if (!isObj(e) || typeof e.text !== 'string' || e.text.length > 80 || (e.code != null && (typeof e.code !== 'string' || e.code.length > 3))) throw new Error('summary: "next" is out of range');
        next = { text: e.text, code: e.code == null ? '' : e.code };
      }
      var res = { countries: codes.length, codes: codes, continents: cont, flights: fl.length, km: km(fl), countries_year: cy, continents_year: conty, flights_year: thisYear.length, km_year: km(thisYear), stamps: stamps, objectives: objs, home: home, next: next };
      d.summaries = (d.summaries || []).filter(function (r) { return r.user_id !== u; }); d.summaries.push({ user_id: u, data: res, updated_at: new Date().toISOString() }); put(d);
      return res;
    },
    my_summary: function () { return summaryOf(db(), need()); },
    my_places: function () { var u = need(), d = db(); return d.admin === u || (d.shares || []).some(function (s) { return s.owner === d.admin && s.kind === 'wishlist' && isMember(d, s, u); }); },
    trip_has_place: function (a) { return hasPlace(db(), a.p_trip, a.p_place, need()); },
    trip_people: function (a) {
      var u = need(), d = db(); if (!access(d, a.p_trip, u)) throw new Error('not allowed');
      var t = d.trips.filter(function (x) { return x.id === a.p_trip; })[0], s = linkOf(d, a.p_trip);
      return [card(d, t.owner)].concat(!s ? [] : (d.share_members || []).filter(function (m) { return m.share_id === s.id; }).map(function (m) { return card(d, m.user_id); }));
    },
    trip_save_catalog: function (a) { var u = need(), d = db(); if (!/owner|edit/.test(access(d, a.p_trip, u) || '')) throw new Error('not allowed'); var tr = d.trips.filter(function (x) { return x.id === a.p_trip; })[0]; tr.data.catalog = a.new_catalog; tidy(d, tr); put(d); return true; },
    delete_my_account: function () {
      var u = need(), d = db(); if (d.admin === u) throw new Error('The admin account cannot be deleted from the app.');
      var gone = (d.trips || []).filter(function (t) { return t.owner === u; }).map(function (t) { return t.id; }), sh = (d.shares || []).filter(function (s) { return s.owner === u; }).map(function (s) { return s.id; });
      d.trips = (d.trips || []).filter(function (t) { return t.owner !== u; });
      ['trip_plans', 'trip_private', 'trip_swipes'].forEach(function (x) { d[x] = (d[x] || []).filter(function (r) { return gone.indexOf(r.trip_id) < 0; }); });
      // db/4.0-profile.sql: the friend link, the friendships, the summary and the answers on other people's trips go too
      d.trip_swipes = d.trip_swipes.filter(function (r) { return r.user_id !== u; });
      d.friendships = (d.friendships || []).filter(function (r) { return r.a !== u && r.b !== u; });
      d.friend_links = (d.friend_links || []).filter(function (r) { return r.owner !== u; });
      d.summaries = (d.summaries || []).filter(function (r) { return r.user_id !== u; });
      ['flights', 'visited_countries'].forEach(function (x) { d[x] = (d[x] || []).filter(function (r) { return r.owner !== u; }); });
      ['profiles', 'user_data'].forEach(function (x) { d[x] = (d[x] || []).filter(function (r) { return r.user_id !== u; }); });
      d.shares = (d.shares || []).filter(function (s) { return s.owner !== u && gone.indexOf(s.trip_id) < 0; });
      d.share_members = (d.share_members || []).filter(function (m) { return m.user_id !== u && sh.indexOf(m.share_id) < 0; });
      d.users = (d.users || []).filter(function (x) { return x.id !== u; }); put(d); return true;
    }
  };
  window.supabase = {
    createClient: function () {
      return {
        auth: {
          onAuthStateChange: function (cb) { listeners.push(cb); setTimeout(function () { cb('INITIAL_SESSION', session()); }, 0); return { data: { subscription: { unsubscribe: function () { } } } }; },
          getSession: function () { return Promise.resolve({ data: { session: session() } }); },
          signInWithPassword: function (c) { var u = (db().users || []).filter(function (x) { return x.email === c.email && x.password === c.password; })[0]; if (!u) return Promise.resolve({ error: { message: 'Invalid login credentials' } }); LS.setItem('fake-session', u.id); emit('SIGNED_IN'); return Promise.resolve({ data: { session: session() }, error: null }); },
          signUp: function (c) {
            var d = db(); d.users = d.users || [];
            if (d.users.some(function (x) { return x.email === c.email; })) return Promise.resolve({ data: { user: { identities: [] }, session: null }, error: null });
            var u = { id: 'u-' + rnd(8), email: c.email, password: c.password, name: c.options && c.options.data && c.options.data.name }; d.users.push(u); put(d);
            if (LS.getItem('fake-confirm') === '1') return Promise.resolve({ data: { user: { id: u.id }, session: null }, error: null });
            LS.setItem('fake-session', u.id); emit('SIGNED_IN'); return Promise.resolve({ data: { user: { id: u.id }, session: session() }, error: null });
          },
          resetPasswordForEmail: function () { return Promise.resolve({ data: {}, error: null }); },
          updateUser: function (c) { var d = db(), u = (d.users || []).filter(function (x) { return x.id === me(); })[0]; if (u && c.password) { u.password = c.password; put(d); } return Promise.resolve({ data: {}, error: u ? null : { message: 'no session' } }); },
          signOut: function () { LS.removeItem('fake-session'); emit('SIGNED_OUT'); return Promise.resolve({ error: null }); }
        },
        from: function (t) { return new Q(t); },
        rpc: function (fn, args) { return Promise.resolve().then(function () { if (!RPC[fn]) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function ' + fn } }; try { var v = RPC[fn](args || {}); return { data: v === undefined ? null : v, error: null }; } catch (e) { return { data: null, error: { message: e.message } }; } }); },
        channel: function () { var c = { on: function () { return c; }, subscribe: function () { return c; } }; return c; },
        storage: { from: function (bucket) { return {
          upload: function (path, file) { if (LS.getItem('fake-missing-bucket') === '1') return Promise.resolve({ data: null, error: { message: 'Bucket not found' } }); if (access(db(), path.split('/')[0], me()) !== 'owner') return Promise.resolve({ data: null, error: { message: 'new row violates row-level security policy' } });
            var d = db(), size = (file && +file.size) || 0;
            if (size > FILE_MAX) return Promise.resolve({ data: null, error: { statusCode: '413', error: 'Payload too large', message: 'The object exceeded the maximum allowed size' } });   // the bucket's own limit
            if (storageUsed(d, me()) + size > FILES_MAX) return Promise.resolve({ data: null, error: { message: 'new row violates row-level security policy' } });                      // the account's 200 MB
            d.file_sizes = d.file_sizes || {}; d.file_sizes[bucket + '/' + path] = size; put(d);
            files[bucket + '/' + path] = file; return Promise.resolve({ data: { path: path }, error: null }); },
          download: function (path) { var f = files[bucket + '/' + path]; return Promise.resolve(f && seesBookings(db(), path.split('/')[0], me()) ? { data: f, error: null } : { data: null, error: { message: 'Object not found' } }); },
          remove: function (paths) { var d = db(); paths.forEach(function (p) { delete files[bucket + '/' + p]; if (d.file_sizes && access(d, p.split('/')[0], me()) === 'owner') delete d.file_sizes[bucket + '/' + p]; }); put(d); return Promise.resolve({ data: [], error: null }); }
        }; } }
      };
    }
  };
})();
