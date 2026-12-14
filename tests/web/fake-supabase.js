/* A stand-in for vendor/supabase.js, used only by tests/web/smoke.js. It keeps its "database" in localStorage so that it
   survives a page reload, knows several people, and applies the same who-sees-what rules as db/3.0-accounts.sql
   (those rules themselves are tested for real in tests/db). No network is involved. */
(function () {
  var LS = window.localStorage, listeners = [], files = {};
  function db() { try { return JSON.parse(LS.getItem('fake-db')) || {}; } catch (e) { return {}; } }
  function put(d) { LS.setItem('fake-db', JSON.stringify(d)); }
  function me() { return LS.getItem('fake-session') || null; }
  function session() { var u = (db().users || []).filter(function (x) { return x.id === me(); })[0]; return u ? { user: { id: u.id, email: u.email } } : null; }
  function emit(ev) { var s = session(); listeners.forEach(function (cb) { setTimeout(function () { cb(ev, s); }, 0); }); }
  var rnd = function (n) { var s = ''; while (s.length < n) s += Math.floor(Math.random() * 16).toString(16); return s; };
  var IDCOL = { trips: 'id', trip_plans: 'trip_id', trip_private: 'trip_id', flights: 'id', visited_countries: 'code', site_data: 'key', user_data: 'user_id', profiles: 'user_id', shares: 'id' };
  var OWNERCOL = { trips: 'owner', flights: 'owner', visited_countries: 'owner' };
  // ---- who may see or change a row ----
  function linkOf(d, trip) { return (d.shares || []).filter(function (x) { return x.kind === 'trip' && x.trip_id === trip; })[0]; }
  function isMember(d, s, u) { return !!s && (d.share_members || []).some(function (m) { return m.share_id === s.id && m.user_id === u; }); }
  function access(d, trip, u) { var t = (d.trips || []).filter(function (x) { return x.id === trip; })[0]; if (!t || !u) return null; if (t.owner === u) return 'owner'; var s = linkOf(d, trip); return isMember(d, s, u) ? (s.can_edit ? 'edit' : 'view') : null; }
  function seesBookings(d, trip, u) { var a = access(d, trip, u); return a === 'owner' || (!!a && linkOf(d, trip).with_bookings); }
  var own = function (col) { var f = function (d, r, u) { return r[col] === u; }; return { read: f, write: f }; };
  var CAN = {
    trips: { read: function (d, r, u) { return !!access(d, r.id, u); }, write: function (d, r, u) { return r.owner === u; } },
    trip_plans: { read: function (d, r, u) { return !!access(d, r.trip_id, u); }, write: function (d, r, u) { return /owner|edit/.test(access(d, r.trip_id, u) || ''); } },
    trip_private: { read: function (d, r, u) { return seesBookings(d, r.trip_id, u); }, write: function (d, r, u) { return access(d, r.trip_id, u) === 'owner'; } },
    flights: own('owner'), visited_countries: own('owner'), user_data: own('user_id'), profiles: own('user_id'),
    shares: { read: function (d, r, u) { return r.owner === u; }, write: function () { return false; } },
    site_data: { read: function (d, r, u) { return r.is_public || d.admin === u; }, write: function (d, r, u) { return d.admin === u; } }
  };
  var DENIED = { code: '42501', message: 'new row violates row-level security policy' };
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
    var d = db(), t = this.t, rows = d[t] || (d[t] = []), f = this.f, id = IDCOL[t] || 'id', self = this, u = me(), can = CAN[t], res = [];
    if (LS.getItem('fake-missing-' + t) === '1' || !can) return { data: null, error: { code: 'PGRST205', message: 'table not found in the schema cache' } };
    if (!u && !(t === 'site_data' && this.op === 'select')) return { data: null, error: { code: '42501', message: 'permission denied for table ' + t } };
    var match = function (r) { return f.every(function (x) { return r[x[0]] === x[1]; }); };
    var fresh = function (v) { var r = Object.assign({ created_at: new Date().toISOString() }, v); if (OWNERCOL[t]) r[OWNERCOL[t]] = u; if (r[id] == null) r[id] = 'id' + rnd(8); return r; };
    if (this.op === 'select') res = rows.filter(match).filter(function (r) { return can.read(d, r, u); }).map(function (r) { return project(r, self.cols); });
    else if (this.op === 'insert') {
      var list = (Array.isArray(this.v) ? this.v : [this.v]).map(fresh);
      if (list.some(function (r) { return rows.some(function (x) { return x[id] === r[id] && (t !== 'visited_countries' || x.owner === u); }); })) return { data: null, error: { code: '23505', message: 'duplicate key' } };
      if (!list.every(function (r) { return can.write(d, r, u); })) return { data: null, error: DENIED };
      list.forEach(function (r) { rows.push(r); res.push(r); }); put(d);
    }
    else if (this.op === 'update') { rows.filter(match).filter(function (r) { return can.write(d, r, u); }).forEach(function (r) { Object.assign(r, self.v); res.push(r); }); put(d); }
    else if (this.op === 'upsert') { var v = this.v, ex = rows.filter(function (r) { return r[id] === v[id]; })[0]; if (!can.write(d, ex || fresh(v), u)) return { data: null, error: DENIED }; if (ex) Object.assign(ex, v); else rows.push(fresh(v)); res = [v]; put(d); }
    else if (this.op === 'delete') { d[t] = rows.filter(function (r) { return !(match(r) && can.write(d, r, u)); }); if (t === 'trips') ['trip_plans', 'trip_private'].forEach(function (x) { d[x] = (d[x] || []).filter(function (r) { return d.trips.some(function (tr) { return tr.id === r.trip_id; }); }); }); put(d); }
    return { data: this.single ? (res[0] || null) : res, error: null };
  };
  Q.prototype.then = function (a, b) { var self = this; return Promise.resolve().then(function () { return self.run(); }).then(a, b); };
  // ---- the functions of db/3.0-accounts.sql ----
  var nameOf = function (d, u) { var p = (d.profiles || []).filter(function (x) { return x.user_id === u; })[0]; return p ? p.name : 'Someone'; };
  var colorOf = function (d, u) { var p = (d.profiles || []).filter(function (x) { return x.user_id === u; })[0]; return p ? p.color : '#566579'; };
  var need = function () { var u = me(); if (!u) throw new Error('permission denied'); return u; };
  var mine = function (d, id, u) { var s = (d.shares || []).filter(function (x) { return x.id === id && x.owner === u; })[0]; if (!s) throw new Error('not your link'); return s; };
  var RPC = {
    is_admin: function () { return !!me() && db().admin === me(); },
    my_account: function () {
      var u = need(), d = db(), usr = (d.users || []).filter(function (x) { return x.id === u; })[0]; d.profiles = d.profiles || []; d.user_data = d.user_data || [];
      if (!d.profiles.some(function (p) { return p.user_id === u; })) d.profiles.push({ user_id: u, name: (usr && usr.name) || (usr && usr.email.split('@')[0]) || 'Traveller', color: '#0A6C94' });
      if (!d.user_data.some(function (p) { return p.user_id === u; })) d.user_data.push({ user_id: u, plan: {}, bucket: [], year: {} });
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
    trip_save_catalog: function (a) { var u = need(), d = db(); if (!/owner|edit/.test(access(d, a.p_trip, u) || '')) throw new Error('not allowed'); d.trips.filter(function (x) { return x.id === a.p_trip; })[0].data.catalog = a.new_catalog; put(d); return true; },
    delete_my_account: function () {
      var u = need(), d = db(); if (d.admin === u) throw new Error('The admin account cannot be deleted from the app.');
      var gone = (d.trips || []).filter(function (t) { return t.owner === u; }).map(function (t) { return t.id; }), sh = (d.shares || []).filter(function (s) { return s.owner === u; }).map(function (s) { return s.id; });
      d.trips = (d.trips || []).filter(function (t) { return t.owner !== u; });
      ['trip_plans', 'trip_private'].forEach(function (x) { d[x] = (d[x] || []).filter(function (r) { return gone.indexOf(r.trip_id) < 0; }); });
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
          upload: function (path, file) { if (LS.getItem('fake-missing-bucket') === '1') return Promise.resolve({ data: null, error: { message: 'Bucket not found' } }); if (access(db(), path.split('/')[0], me()) !== 'owner') return Promise.resolve({ data: null, error: { message: 'new row violates row-level security policy' } }); files[bucket + '/' + path] = file; return Promise.resolve({ data: { path: path }, error: null }); },
          download: function (path) { var f = files[bucket + '/' + path]; return Promise.resolve(f && seesBookings(db(), path.split('/')[0], me()) ? { data: f, error: null } : { data: null, error: { message: 'Object not found' } }); },
          remove: function (paths) { paths.forEach(function (p) { delete files[bucket + '/' + p]; }); return Promise.resolve({ data: [], error: null }); }
        }; } }
      };
    }
  };
})();
