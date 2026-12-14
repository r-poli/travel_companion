// Plan (the admin) and Places (everyone else); a person's lists; sharing by link. Moved out of index.html in 3.1.
(function(){
  var D = window.TC_DESTINATIONS;
  var KNOWN = {}; D.forEach(function(d){ KNOWN[d.i] = d; });
  var BASE_D = JSON.parse(JSON.stringify(D));   // the built-in list, before your own changes
  var META = {"standalone":true,"site":true,"savedAt":0,"api":null};
  // The Supabase address and key come from config.js, shared with the trip guides.
  var TC = window.TRIP_CONFIG || {};
  if(/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(TC.supabaseUrl || '') && TC.supabaseKey && !/^sb_secret_/.test(TC.supabaseKey)) META.api = {url:String(TC.supabaseUrl).replace(/\/$/, ''), key:String(TC.supabaseKey)};
  var QS = location.search;
  var OLDLINK = /[?&](invite|p)=/.test(QS);
  var SHARE = (QS.match(/[?&]share=([0-9a-f]{32})/) || [])[1] || '';
  if(SHARE){ try{ sessionStorage.setItem('tc-share', SHARE); }catch(e){} }
  var OWNER_URL = /[?&]owner\b/.test(QS);
  var API = (META.api && META.api.url && META.api.key) ? META.api : null;
  var PASS = (API && load('tc-signed') === 1) ? 'session' : '';   // signed in on this device (checked against the server further down)
  try{ localStorage.removeItem('srp-pass'); }catch(e){}
  var GUEST = !!META.guest || (!!META.site && (load('tc-signed') !== 1 || (!!API && !PASS)));
  var ME = (!GUEST && load('tc-me')) || {}, ADMIN = !GUEST && !!ME.admin, UID = '', BUCKET = [], MYLINKS = {}, SHARED = [], shareNote = '';
  var PLACES = !GUEST && !ADMIN;   // everyone but the admin gets Places in place of Plan; the server's answer (my_account) corrects a stale guess
  var PUBLIC = !!META.site && GUEST;   // not signed in: Explore only
  if(!GUEST){ ['tab-guides','home-guides','tab-flights','home-flights'].forEach(function(id){ var x = document.getElementById(id); if(x) x.hidden = false; }); }
  if(PUBLIC){
    var pubTab = document.getElementById('tab-routes'); if(pubTab) pubTab.hidden = true;
    var pubCard = document.querySelector('.homecard[href="#routes"]'); if(pubCard) pubCard.hidden = true;
    document.getElementById('home-private').hidden = false;
    if(SHARE) document.getElementById('home-note').textContent = 'Someone shared a list or a trip with you. Sign in, or create an account, to open it.';
    else if(OLDLINK) document.getElementById('home-note').textContent = 'Personal links have been replaced by accounts. Create one, and ask the person who sent you the link for a new one.';
    document.getElementById('h-open').addEventListener('click', function(){ if(window.TCAccount) window.TCAccount.open('signin'); });
    document.getElementById('h-new').addEventListener('click', function(){ if(window.TCAccount) window.TCAccount.open('signup'); });
    if(OWNER_URL || SHARE) setTimeout(function(){ if(window.TCAccount) window.TCAccount.open(SHARE ? 'signup' : 'signin'); }, 400);
  }
  var stateTimer = null;
  var SB = null;
  try{ if(API && window.supabase && window.supabase.createClient) SB = window.supabase.createClient(API.url, API.key); }catch(e){ SB = null; }
  function pushState(){
    if(!API || GUEST || !UID) return;
    clearTimeout(stateTimer);
    stateTimer = setTimeout(function(){
      var f = {}; D.forEach(function(d){ var s = status(d); if(s !== 'n') f[d.i] = s; });
      var plan = {f:f}; if(Object.keys(BPICKS).length) plan.b = BPICKS;   // b: what this person said about bucket lists shared with them
      SB.from('user_data').update({plan:plan, updated_at:new Date().toISOString()}).eq('user_id', UID).then(
        function(r){ el('sync').textContent = r.error ? 'Could not save your lists to your account. They are kept in this browser.' : 'Your lists are saved to your account.'; },
        function(){ el('sync').textContent = 'Could not save your lists to your account. They are kept in this browser.'; });
    }, 800);
  }
  var FKEY = 'srp-flags';
  var friends = {};
  var BPICKS = {};    // my picks on bucket lists shared with me: { share id: { entry id: 'i' or 'x' } }
  var MYPICKS = [];   // what the people on my bucket list link said: [{ name, color, picks }]
  var MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  var MON = ['J','F','M','A','M','J','J','A','S','O','N','D'];
  var WX = {1:'Off-season',2:'Poor',3:'Mixed',4:'Good',5:'Ideal'};
  var ST = {n:'Undecided', w:'Wishlist', v:'Visited', x:'Not interested', i:'Interested'};   // i: only people on Places choose it
  var LBL = ST;
  var SHOWS = {seen:"you've visited", wish:GUEST ? 'in your picks' : 'on your wishlist', top:'in your top 10', 'int':"you've marked interested", skip:"you've marked not interested", 'new':'still undecided', all:'in total'};
  var APT = {H:'Heathrow', G:'Gatwick', C:'London City'};
  var COUNTRY_ALIAS = {'United States':'United States of America', 'Dominican Republic':'Dominican Rep.', 'Trinidad & Tobago':'Trinidad and Tobago'};
  var RISK = ['', 'low', 'moderate-low', 'moderate-high', 'elevated', 'extreme'];

  var state = {nights:3, month:new Date().getMonth(), show:'all', maxh:0, poor:false, safe:0, cost:-1, nogo:true, q:'', sort:'match', apt:'', season:false};
  var overrides = {};
  var open = {};
  var pushing = false;

  // ---------- data you can change in the app: destinations, country figures, the year planner ----------
  // Kept in the database table site_data (see db/2.0-additions.sql) and, as a copy, on this device.
  var MON3 = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  var REGIONS = {EU:'Europe', NA:'North America', CL:'Caribbean and Latin America', AF:'Africa', ME:'Middle East', AS:'Asia'};
  var SORTS = {match:'ranked by beauty and weather with wishlist places lifted', price:'cheapest first', flight:'shortest flight first', beauty:'most beautiful first', wx:'best weather first'};
  var PRESETS = [3, 8, 14];
  var SNAP = {routes:'2026-11', safety:'2026-10', nogo:'2026-01', cost:'2026-01'};   // when the built-in figures were taken
  var SITE = {routes:null, countries:null, year:null}, siteState = '';
  var tc0 = window.TripCompass;
  var BASE_C = tc0 && tc0.cost ? {safety:JSON.parse(JSON.stringify(tc0.safety)), cost:JSON.parse(JSON.stringify(tc0.cost)), nogo:Array.from(tc0.noTravel)} : null;
  var mgSel = '', mgNew = false, mcSel = '';
  function txt(v, n){ return String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n); }
  function numIn(v, lo, hi, dflt){ var x = +v; return isFinite(x) && String(v).trim() !== '' ? Math.min(hi, Math.max(lo, x)) : dflt; }
  // One destination, brought within limits. Anything that cannot be a destination comes back as null.
  function cleanDest(o){
    if(!o || typeof o !== 'object') return null;
    var i = txt(o.i, 3).toUpperCase(), n = txt(o.n, 40), co = txt(o.co, 40), ap = txt(o.ap, 3).toUpperCase().replace(/[^HGC]/g, '');
    if(!/^[A-Z0-9]{3}$/.test(i) || !n || !co || !ap) return null;
    var lo = Math.round(numIn(o.lo, 1, 30, 2)), hi = Math.max(lo, Math.round(numIn(o.hi, 1, 60, lo + 2)));
    var h = (Array.isArray(o.h) ? o.h : []).map(function(x){ return txt(x, 80); }).filter(Boolean).slice(0, 6);
    var d = {i:i, c:txt(o.c, 12) || i, n:n, co:co, r:REGIONS[o.r] ? o.r : 'EU', b:Math.round(numIn(o.b, 0, 10, 7) * 10) / 10, w:/^[1-5]{12}$/.test(o.w || '') ? o.w : '333333333333',
      a:Math.round(numIn(o.a, 0, 5000, 100)), lo:lo, hi:hi, t:Math.round(numIn(o.t, 0, 2000, 60)), m:Math.round(numIn(o.m, 20, 1500, 120)), ap:ap, h:h.length ? h : [n], s:'n'};
    if(/^[01]{12}$/.test(o.mo || '') && o.mo.indexOf('0') >= 0) d.mo = o.mo;
    var fw = numIn(o.fw, 0, 400, -1); if(fw > 0) d.fw = Math.round(fw);
    if(TCLib.parseIso(o.ck)) d.ck = o.ck;
    return d;
  }
  function applySite(){
    var R = SITE.routes && typeof SITE.routes === 'object' ? SITE.routes : {}, ed = R.edits || {}, gone = R.retired || {}, list = [];
    BASE_D.forEach(function(b){ if(gone[b.i]) return; var d = cleanDest(Object.assign({}, b, ed[b.i] || {}, {i:b.i})); if(d) list.push(d); });
    (Array.isArray(R.added) ? R.added : []).forEach(function(a){ var d = cleanDest(a); if(d && !list.some(function(x){ return x.i === d.i; })) list.push(d); });
    D.length = 0; list.forEach(function(d){ D.push(d); });
    Object.keys(KNOWN).forEach(function(k){ delete KNOWN[k]; }); D.forEach(function(d){ KNOWN[d.i] = d; });
    var tc = window.TripCompass; if(!tc || !BASE_C) return;
    var C = SITE.countries && typeof SITE.countries === 'object' ? SITE.countries : {};
    Object.keys(tc.safety).forEach(function(k){ delete tc.safety[k]; }); Object.assign(tc.safety, JSON.parse(JSON.stringify(BASE_C.safety)));
    Object.keys(tc.cost).forEach(function(k){ delete tc.cost[k]; }); Object.assign(tc.cost, JSON.parse(JSON.stringify(BASE_C.cost)));
    tc.noTravel.clear(); BASE_C.nogo.forEach(function(n){ tc.noTravel.add(n); });
    Object.keys(C.safety || {}).forEach(function(n){ var v = C.safety[n] || {}, l = Math.round(+v.l); if(l >= 1 && l <= 5) tc.safety[txt(n, 60)] = {l:l, r:Math.round(numIn(v.r, 0, 100, l * 20 - 10))}; });
    Object.keys(C.cost || {}).forEach(function(n){ var v = +((C.cost[n] || {}).d); if(v > 0 && v < 5000) tc.cost[txt(n, 60)] = {d:Math.round(v), est:false}; });
    Object.keys(C.nogo || {}).forEach(function(n){ if(C.nogo[n]) tc.noTravel.add(txt(n, 60)); else tc.noTravel.delete(txt(n, 60)); });
    try{ tc.redraw(); }catch(e){}
  }
  function siteMissing(e){ return /42P01|PGRST205|PGRST204|42703|does not exist|schema cache/.test(((e && e.code) || '') + ' ' + ((e && e.message) || '')); }
  function siteCached(){ ['routes','countries','year'].forEach(function(k){ var v = load('tc-site-' + k); if(v && typeof v === 'object') SITE[k] = v; }); }
  function siteNote(msg){
    var m = el('site-msg'); if(!m || GUEST) return;
    m.textContent = siteState === 'nosql' && ADMIN ? 'Your changes to destinations, country data and the year planner are kept on this device. To have them on all your devices and on your friends\u2019 links, run db/2.0-additions.sql once in Supabase (see WEBAPP.md).'
      : siteState === 'offline' ? 'Could not reach the database: your latest changes are kept on this device and are sent the next time you open Plan.' : (msg || '');
  }
  function sitePush(k, msg){
    save('tc-site-' + k, SITE[k]);
    if(k === 'year'){   // the year planner is each person's own
      if(!SB || GUEST || !UID){ save('tc-site-dirty-year', 1); siteNote(msg); return; }
      save('tc-site-dirty-year', 1);
      SB.from('user_data').update({year:SITE.year, updated_at:new Date().toISOString()}).eq('user_id', UID).then(function(r){ if(!r.error){ try{ localStorage.removeItem('tc-site-dirty-year'); }catch(e){} } siteNote(r.error ? '' : msg); }, function(){});
      return;
    }
    if(!SB || GUEST || !ADMIN){ siteNote(msg); return; }
    save('tc-site-dirty-' + k, 1);
    SB.from('site_data').upsert({key:k, data:SITE[k], is_public:k !== 'year', updated_at:new Date().toISOString()}).then(function(r){
      if(r.error) siteState = siteMissing(r.error) ? 'nosql' : 'offline';
      else { siteState = 'ok'; try{ localStorage.removeItem('tc-site-dirty-' + k); }catch(e){} }
      siteNote(r.error ? '' : msg);
    }, function(){ siteState = 'offline'; siteNote(); });
  }
  function sitePull(){
    if(!SB) return;
    SB.from('site_data').select('key,data').then(function(r){
      if(r.error){ siteState = siteMissing(r.error) ? 'nosql' : 'offline'; siteNote(); return; }
      siteState = 'ok'; var changed = false;
      (r.data || []).forEach(function(row){
        if(!row || row.key === 'year' || !(row.key in SITE) || !row.data || typeof row.data !== 'object') return;
        if(!GUEST && load('tc-site-dirty-' + row.key) === 1) return;   // a change made here has not reached the database yet: it is sent below
        if(JSON.stringify(SITE[row.key]) !== JSON.stringify(row.data)){ SITE[row.key] = row.data; save('tc-site-' + row.key, row.data); changed = true; }
      });
      if(ADMIN) ['routes', 'countries'].forEach(function(k){ if(SITE[k] && load('tc-site-dirty-' + k) === 1) sitePush(k); });
      if(changed){ applySite(); render(); renderManage(); renderYear(); }
      siteNote();
    }, function(){ siteState = 'offline'; siteNote(); });
  }
  function stamp(s){ var m = /^(\d{4})-(\d{2})/.exec(s || ''); return m ? MON3[+m[2] - 1] + ' ' + m[1] : 'date not set'; }
  function renderFresh(){
    var R = SITE.routes || {}, C = (SITE.countries || {}).dates || {}, items = [['routes', R.checked || SNAP.routes]];
    if(window.TripCompass) items.push(['safety', C.safety || SNAP.safety], ['UK no-travel list', C.nogo || SNAP.nogo], ['costs', C.cost || SNAP.cost]);
    var old = items.filter(function(it){ return TCLib.isStale(it[1], 6); }).map(function(it){ return it[0]; });
    el('fresh').innerHTML = 'Figures checked: ' + items.map(function(it){ return '<span' + (TCLib.isStale(it[1], 6) ? ' class="stale"' : '') + '>' + esc(it[0] + ' ' + stamp(it[1])) + '</span>'; }).join(', ')
      + '. Air Passenger Duty at 2026/27 rates.' + (old.length ? ' <b class="stale">More than six months old: ' + esc(old.join(', ')) + '.</b>' + (ADMIN ? ' Check the sources and update them under Manage, below the list.' : '') : '');
  }
  function seasonHtml(d){
    var r = TCLib.monthRanges(d.mo, MON3), bits = [];
    if(r) bits.push('<b>Flies:</b> ' + esc(r) + (TCLib.fliesIn(d.mo, state.month) ? '' : ' (not in ' + MONTHS[state.month] + ')'));
    if(d.fw) bits.push('<b>Frequency:</b> about ' + d.fw + (d.fw === 1 ? ' flight' : ' flights') + ' a week');
    if(d.ck) bits.push('route checked ' + esc(stamp(d.ck)));
    return bits.length ? '<p>' + bits.join('. ') + '.</p>' : '';
  }
  function mf(label, html, cls){ return '<label class="mf' + (cls ? ' ' + cls : '') + '"><span>' + label + '</span>' + html + '</label>'; }
  function opt(v, label, cur){ return '<option value="' + esc(v) + '"' + (String(v) === String(cur) ? ' selected' : '') + '>' + esc(label) + '</option>'; }

  // ---------- manage destinations ----------
  function destForm(d, isBase, isGone, isEdited){
    var v = d || {i:'', c:'', n:'', co:'', r:'EU', b:7.5, w:'333333333333', a:100, lo:3, hi:7, t:55, m:120, ap:'H', h:[], mo:'', fw:''}, mo = /^[01]{12}$/.test(v.mo || '') ? v.mo : '111111111111';
    var h = '<div class="mform">'
      + mf('Airport code (3 letters)', '<input id="md-i" maxlength="3" autocapitalize="characters" value="' + esc(v.i) + '"' + (d ? ' disabled' : '') + '>')
      + mf('Code shown on the card', '<input id="md-c" maxlength="12" value="' + esc(v.c) + '" placeholder="LIN/MXP">')
      + mf('City or place', '<input id="md-n" maxlength="40" value="' + esc(v.n) + '">')
      + mf('Country', '<input id="md-co" maxlength="40" value="' + esc(v.co) + '">')
      + mf('Region', '<select id="md-r">' + Object.keys(REGIONS).map(function(k){ return opt(k, REGIONS[k], v.r); }).join('') + '</select>')
      + '<div class="mf"><span>Non-stop from</span><div class="mchk">' + ['H','G','C'].map(function(k){ return '<label><input type="checkbox" data-ap="' + k + '"' + (v.ap.indexOf(k) >= 0 ? ' checked' : '') + '> ' + APT[k] + '</label>'; }).join('') + '</div></div>'
      + mf('Flight time, minutes', '<input id="md-m" type="number" min="20" max="1500" value="' + esc(v.m) + '">')
      + mf('Taxes and fees, £ return', '<input id="md-t" type="number" min="0" max="2000" value="' + esc(v.t) + '">')
      + mf('Stay, £ a night', '<input id="md-a" type="number" min="0" max="5000" value="' + esc(v.a) + '">')
      + mf('Beauty, 0 to 10', '<input id="md-b" type="number" min="0" max="10" step="0.1" value="' + esc(v.b) + '">')
      + mf('Fewest nights', '<input id="md-lo" type="number" min="1" max="30" value="' + esc(v.lo) + '">')
      + mf('Most nights', '<input id="md-hi" type="number" min="1" max="60" value="' + esc(v.hi) + '">')
      + mf('Flights a week (leave empty if unknown)', '<input id="md-fw" type="number" min="0" max="400" value="' + esc(v.fw || '') + '">')
      + '</div>'
      + '<div class="mf"><span>Weather, month by month</span><div class="mmonths">' + MON3.map(function(m, k){ return '<label>' + m + '<select data-w="' + k + '">' + [5,4,3,2,1].map(function(x){ return opt(x, x + ' ' + WX[x], v.w.charAt(k)); }).join('') + '</select></label>'; }).join('') + '</div></div>'
      + '<div class="mf"><span>Months the route flies</span><div class="mmonths chk">' + MON3.map(function(m, k){ return '<label><input type="checkbox" data-mo="' + k + '"' + (mo.charAt(k) === '1' ? ' checked' : '') + '> ' + m + '</label>'; }).join('') + '</div></div>'
      + '<div class="mf"><span>Highlights (one per line, up to six)</span><textarea id="md-h" rows="4">' + esc((v.h || []).join('\n')) + '</textarea></div>'
      + '<p id="md-msg" role="alert"></p>'
      + '<div class="mrow">' + (isGone ? '<button type="button" class="btn" id="md-back">Bring this route back</button>'
        : '<button type="button" class="btn" id="md-save">' + (d ? 'Save changes' : 'Add destination') + '</button>'
          + (d ? '<button type="button" class="btn ghost" id="md-retire">' + (isBase ? 'Retire this route' : 'Delete this destination') + '</button>' : '')
          + (isEdited ? '<button type="button" class="btn ghost" id="md-reset">Back to the built-in figures</button>' : ''))
      + '</div>';
    return h;
  }
  function renderManage(){
    if(GUEST || !ADMIN){ el('mg-routes').hidden = true; el('mg-countries').hidden = true; return; }
    el('mg-routes').hidden = false;
    var R = SITE.routes && typeof SITE.routes === 'object' ? SITE.routes : {}, ed = R.edits || {}, gone = R.retired || {}, added = Array.isArray(R.added) ? R.added : [];
    var baseOf = function(c){ return BASE_D.filter(function(b){ return b.i === c; })[0] || null; };
    var all = BASE_D.map(function(b){ return {i:b.i, n:(ed[b.i] && ed[b.i].n) || b.n, tag:gone[b.i] ? ', retired' : ed[b.i] ? ', edited' : ''}; })
      .concat(added.map(function(a){ return {i:a.i, n:a.n, tag:', added by you'}; })).sort(function(a, b){ return String(a.n).localeCompare(String(b.n)); });
    var cur = mgNew ? null : (KNOWN[mgSel] || (gone[mgSel] ? baseOf(mgSel) : null));
    var changed = Object.keys(ed).length + Object.keys(gone).length + added.length;
    var h = '<p>When British Airways changes a route, change it here: other airports, a new price, the months it flies, or a route that has gone. '
      + (changed ? changed + (changed === 1 ? ' destination differs' : ' destinations differ') + ' from the built-in list of ' + BASE_D.length + '.' : 'Nothing has been changed yet: the list is the built-in one, ' + BASE_D.length + ' destinations from ' + stamp(SNAP.routes) + '.') + '</p>'
      + '<div class="mrow"><select id="mg-pick" aria-label="Destination to change"><option value="">Choose a destination…</option>' + all.map(function(o){ return opt(o.i, o.n + ' (' + o.i + ')' + o.tag, mgNew ? '' : mgSel); }).join('') + '</select>'
      + '<button type="button" class="btn ghost" id="mg-new">+ New destination</button></div>';
    if(cur || mgNew) h += destForm(cur, !!(cur && baseOf(cur.i)), !!(cur && gone[cur.i]), !!(cur && ed[cur.i]));
    el('mg-routes-body').innerHTML = h;
    el('mg-pick').onchange = function(){ mgSel = this.value; mgNew = false; renderManage(); };
    el('mg-new').onclick = function(){ mgNew = true; mgSel = ''; renderManage(); el('md-i').focus(); };
    var put = function(msg){ R.checked = TCLib.todayIso().slice(0, 7); SITE.routes = R; applySite(); render(); renderManage(); renderYear(); sitePush('routes', msg); };
    if(el('md-save')) el('md-save').onclick = function(){
      var q = function(sel){ return Array.prototype.slice.call(el('mg-routes-body').querySelectorAll(sel)); }, msg = el('md-msg');
      var o = {i:cur ? cur.i : el('md-i').value, c:el('md-c').value, n:el('md-n').value, co:el('md-co').value, r:el('md-r').value, m:el('md-m').value, t:el('md-t').value, a:el('md-a').value, b:el('md-b').value,
        lo:el('md-lo').value, hi:el('md-hi').value, fw:el('md-fw').value, ap:q('[data-ap]').filter(function(x){ return x.checked; }).map(function(x){ return x.getAttribute('data-ap'); }).join(''),
        w:q('[data-w]').map(function(x){ return x.value; }).join(''), mo:q('[data-mo]').map(function(x){ return x.checked ? '1' : '0'; }).join(''), h:el('md-h').value.split('\n'), ck:TCLib.todayIso()};
      var d = cleanDest(o);
      if(!d){ msg.textContent = 'Fill in a three-letter code, the place, the country and at least one London airport.'; return; }
      if(!/1/.test(o.mo)){ msg.textContent = 'Tick at least one month, or retire the route instead.'; return; }
      if(+o.hi < +o.lo){ msg.textContent = 'Most nights cannot be fewer than fewest nights.'; return; }
      if(!cur && (baseOf(d.i) || added.some(function(a){ return a.i === d.i; }))){ msg.textContent = d.i + ' is already in the list: choose it above to change it.'; return; }
      delete d.s;
      if(cur && baseOf(d.i)){ R.edits = ed; ed[d.i] = d; }
      else { R.added = added.filter(function(a){ return a.i !== d.i; }).concat([d]); }
      mgSel = d.i; mgNew = false; put(d.n + ' saved.');
    };
    if(el('md-retire')) el('md-retire').onclick = function(){
      if(!confirm((baseOf(cur.i) ? 'Retire ' : 'Delete ') + cur.n + '? It will no longer be listed in Plan.' + (baseOf(cur.i) ? ' You can bring it back later.' : ''))) return;
      if(baseOf(cur.i)){ R.retired = gone; gone[cur.i] = 1; } else { R.added = added.filter(function(a){ return a.i !== cur.i; }); mgSel = ''; }
      put(cur.n + (baseOf(cur.i) ? ' retired.' : ' deleted.'));
    };
    if(el('md-back')) el('md-back').onclick = function(){ delete gone[cur.i]; R.retired = gone; put(cur.n + ' is back in the list.'); };
    if(el('md-reset')) el('md-reset').onclick = function(){ if(!confirm('Go back to the built-in figures for ' + cur.n + '?')) return; delete ed[cur.i]; R.edits = ed; put('Built-in figures restored.'); };
    renderCountries();
  }

  // ---------- manage country data ----------
  function countryNames(){
    var tc = window.TripCompass, set = {};
    Object.keys(tc.safety).concat(Object.keys(tc.cost)).forEach(function(k){ set[k] = 1; }); D.forEach(function(d){ set[cname(d)] = 1; });
    return Object.keys(set).sort(function(a, b){ return a.localeCompare(b); });
  }
  function renderCountries(){
    var tc = window.TripCompass; if(!tc || !BASE_C){ return; }
    el('mg-countries').hidden = false;
    var C = SITE.countries && typeof SITE.countries === 'object' ? SITE.countries : {}, dates = C.dates || {}, missing = {};
    D.forEach(function(d){ var n = cname(d); if(!tc.safety[n] || !tc.cost[n]) missing[n] = 1; });
    var miss = Object.keys(missing).sort(), isEdited = function(n){ return !!((C.safety && C.safety[n]) || (C.cost && C.cost[n]) || (C.nogo && (n in C.nogo))); };
    var h = '<p>These figures drive the safety, cost and no-travel filters in Plan and Explore. Take them from the sources named at the foot of the Explore map, and note the day you checked.</p>'
      + (miss.length ? '<p><b>' + miss.length + (miss.length === 1 ? ' country' : ' countries') + ' you can fly to ' + (miss.length === 1 ? 'has' : 'have') + ' no safety or cost figure, so the filters cannot act on ' + (miss.length === 1 ? 'it' : 'them') + ':</b> '
        + miss.map(function(n){ return '<button type="button" class="x" data-c="' + esc(n) + '">' + esc(n) + '</button>'; }).join(' ') + '</p>' : '')
      + '<div class="mrow"><select id="mc-pick" aria-label="Country to change"><option value="">Choose a country…</option>' + countryNames().map(function(n){ return opt(n, n + (isEdited(n) ? ', edited' : missing[n] ? ', no figures' : ''), mcSel); }).join('') + '</select></div>';
    if(mcSel){
      var s = tc.safety[mcSel], c = tc.cost[mcSel], url = tc.fcdoURL(mcSel), tier = tc.costTier(mcSel);
      h += '<div class="mform">'
        + mf('Safety risk', '<select id="mc-l">' + opt(0, 'No figure', s ? s.l : 0) + [1,2,3,4,5].map(function(l){ return opt(l, l + ', ' + RISK[l], s ? s.l : 0); }).join('') + '</select>')
        + mf('Risk score, 0 safest to 100 (optional)', '<input id="mc-r" type="number" min="0" max="100" value="' + esc(s ? s.r : '') + '">')
        + mf('A day there, in US dollars' + (tier ? ' (now: ' + esc(String(tier.label).toLowerCase()) + ')' : ''), '<input id="mc-d" type="number" min="0" max="5000" value="' + esc(c ? c.d : '') + '">')
        + '<label class="mf chk"><input type="checkbox" id="mc-nogo"' + (tc.noTravel.has(mcSel) ? ' checked' : '') + '> <span>The UK advises against all travel</span></label></div>'
        + '<p>Cost levels: under $' + tc.costLimits[0] + ' a day is low, under $' + tc.costLimits[1] + ' medium, under $' + tc.costLimits[2] + ' high.' + (url ? ' <a href="' + esc(url) + '" target="_blank" rel="noopener">UK travel advice for ' + esc(mcSel) + '</a>' : '') + '</p>'
        + '<div class="mrow"><button type="button" class="btn" id="mc-save">Save ' + esc(mcSel) + '</button>' + (isEdited(mcSel) ? '<button type="button" class="btn ghost" id="mc-reset">Back to the built-in figures</button>' : '') + '</div>';
    }
    h += '<div class="mform dates">' + [['safety', 'Safety figures checked on'], ['cost', 'Cost figures checked on'], ['nogo', 'UK no-travel list checked on']].map(function(x){
      return mf(x[1], '<input type="date" data-dt="' + x[0] + '" value="' + esc(/^\d{4}-\d{2}-\d{2}$/.test(dates[x[0]] || '') ? dates[x[0]] : '') + '">'); }).join('') + '</div>'
      + '<div class="mrow"><button type="button" class="btn ghost" id="mc-dates">Save the dates</button><span id="mc-msg" role="status"></span></div>';
    var body = el('mg-countries-body'); body.innerHTML = h;
    el('mc-pick').onchange = function(){ mcSel = this.value; renderCountries(); };
    Array.prototype.forEach.call(body.querySelectorAll('button[data-c]'), function(b){ b.onclick = function(){ mcSel = b.getAttribute('data-c'); renderCountries(); }; });
    var put = function(msg){ SITE.countries = C; applySite(); render(); renderCountries(); sitePush('countries', msg); };
    if(el('mc-save')) el('mc-save').onclick = function(){
      var l = +el('mc-l').value, r = el('mc-r').value, dd = +el('mc-d').value, ng = el('mc-nogo').checked, wasNg = BASE_C.nogo.indexOf(mcSel) >= 0;
      C.safety = C.safety || {}; C.cost = C.cost || {}; C.nogo = C.nogo || {};
      if(l >= 1 && l <= 5) C.safety[mcSel] = {l:l, r:Math.round(numIn(r, 0, 100, l * 20 - 10))}; else delete C.safety[mcSel];
      if(dd > 0) C.cost[mcSel] = {d:Math.round(dd)}; else delete C.cost[mcSel];
      if(ng !== wasNg) C.nogo[mcSel] = ng; else delete C.nogo[mcSel];
      put(mcSel + ' saved.');
    };
    if(el('mc-reset')) el('mc-reset').onclick = function(){ ['safety','cost','nogo'].forEach(function(k){ if(C[k]) delete C[k][mcSel]; }); put('Built-in figures restored.'); };
    el('mc-dates').onclick = function(){
      C.dates = C.dates || {};
      Array.prototype.forEach.call(body.querySelectorAll('[data-dt]'), function(x){ if(TCLib.parseIso(x.value)) C.dates[x.getAttribute('data-dt')] = x.value; else delete C.dates[x.getAttribute('data-dt')]; });
      put('Dates saved.');
    };
  }

  // ---------- year planner ----------
  function tourismAt(d, m){
    var tc = window.TripCompass; if(!tc || !tc.tourismScore) return null;
    var a = tc.tourismScore(cname(d), m, 'sight'), b = tc.tourismScore(cname(d), m, 'beach');
    return a == null ? b : b == null ? a : Math.max(a, b);
  }
  function scoreAt(d, m){ var t = tourismAt(d, m), w = wx(d, m); return Math.round(t == null ? 6.5 * d.b + 7 * w : 5.5 * d.b + 6 * w + 1.5 * t); }
  function shortRange(start, nights){
    var a = TCLib.parseIso(start), b = TCLib.parseIso(TCLib.addDays(start, nights)); if(!a || !b) return '';
    return a.getUTCDate() + (a.getUTCMonth() === b.getUTCMonth() ? '' : ' ' + MON3[a.getUTCMonth()]) + '–' + b.getUTCDate() + ' ' + MON3[b.getUTCMonth()];
  }
  function renderYear(){
    if(GUEST || PLACES){ el('yearplan').hidden = true; return; }
    el('yearplan').hidden = false;
    var Y = SITE.year && typeof SITE.year === 'object' ? SITE.year : {}, trips = Array.isArray(Y.trips) ? Y.trips.filter(function(t){ return t && TCLib.parseIso(t.start); }) : [];
    var thisYear = new Date().getFullYear(), year = +Y.year >= thisYear - 1 && +Y.year <= thisYear + 3 ? +Y.year : thisYear, allow = Math.round(numIn(Y.allow, 0, 80, 25));
    var mine = trips.filter(function(t){ return +String(t.start).slice(0, 4) === year; }).sort(function(a, b){ return String(a.start).localeCompare(String(b.start)); });
    var used = mine.reduce(function(a, t){ return a + (+t.leave || 0); }, 0), wish = D.filter(function(d){ return status(d) === 'w'; });
    el('yp-sum').textContent = 'Year planner: ' + mine.length + (mine.length === 1 ? ' trip' : ' trips') + ' in ' + year + ', ' + (allow - used) + ' of ' + allow + ' leave days left';
    var put = function(msg){ SITE.year = {year:year, allow:allow, trips:trips}; renderYear(); sitePush('year', msg); };
    var h = '<div class="mrow">' + mf('Year', '<select id="yp-year">' + [thisYear, thisYear + 1, thisYear + 2].map(function(y){ return opt(y, y, year); }).join('') + '</select>')
      + mf('Leave days a year', '<input id="yp-allow" type="number" min="0" max="80" value="' + allow + '">')
      + '<p class="ypleft"><b>' + (allow - used) + '</b> of ' + allow + ' leave days left' + (allow - used < 0 ? ': over by ' + (used - allow) : '') + '</p></div>'
      + (wish.length ? '' : '<p>Put places on your wishlist and the best ones for each month appear here.</p>')
      + '<div class="ypgrid">' + MON3.map(function(mn, m){
        var best = wish.filter(function(d){ return TCLib.fliesIn(d.mo, m) && wx(d, m) >= 4; }).sort(function(a, b){ return scoreAt(b, m) - scoreAt(a, m); }).slice(0, 3);
        var here = mine.filter(function(t){ return +String(t.start).slice(5, 7) === m + 1; });
        return '<div class="ypm' + (here.length ? ' has' : '') + '"><h4>' + MONTHS[m] + '</h4>'
          + here.map(function(t){ var d = KNOWN[t.code]; return '<div class="yptrip"><b>' + esc(d ? d.n : t.code) + '</b><span>' + esc(shortRange(t.start, t.nights)) + ', ' + t.nights + (t.nights === 1 ? ' night' : ' nights') + '</span>'
            + '<label>Leave days <input type="number" min="0" max="60" value="' + (+t.leave || 0) + '" data-leave="' + esc(t.id) + '"></label>'
            + '<span class="acts">' + (d ? '<a class="x" href="guide/?new=1&amp;name=' + encodeURIComponent(d.n) + '&amp;city=' + encodeURIComponent(d.n + ', ' + d.co) + '&amp;days=' + Math.min(45, t.nights + 1) + '&amp;start=' + esc(t.start) + '&amp;dest=' + d.i + '">Create travel guide</a>' : '')
            + '<button type="button" class="x" data-yprm="' + esc(t.id) + '">Remove</button></span></div>'; }).join('')
          + (best.length ? '<p class="yppick">Good now: ' + best.map(function(d){ return '<button type="button" class="x" data-ypc="' + d.i + '" data-ypm="' + m + '">' + esc(d.n) + '</button>'; }).join(' ') + '</p>' : (here.length ? '' : '<p class="yppick none">No wishlist place is at its best.</p>'))
          + '</div>'; }).join('') + '</div>'
      + '<div class="mform ypadd">' + mf('Pencil in a trip to', '<select id="yp-code"><option value="">Choose…</option>' + wish.concat(D.filter(function(d){ return status(d) !== 'w'; })).map(function(d){ return opt(d.i, d.n + (status(d) === 'w' ? ' ★' : ''), ''); }).join('') + '</select>')
      + mf('Leaving on', '<input type="date" id="yp-start">') + mf('Nights', '<input type="number" id="yp-nights" min="1" max="30" value="' + state.nights + '">')
      + '<button type="button" class="btn" id="yp-add">Add to the year</button></div><p id="yp-msg" role="alert"></p>'
      + '<p>Leave days are counted Monday to Friday, from the day you leave to the day you come back. Bank holidays are not taken off: change the number on a trip where it differs.</p>';
    var body = el('yp-body'); body.innerHTML = h;
    el('yp-year').onchange = function(){ year = +this.value; put(); };
    el('yp-allow').onchange = function(){ allow = Math.round(numIn(this.value, 0, 80, 25)); put(); };
    Array.prototype.forEach.call(body.querySelectorAll('[data-ypc]'), function(b){ b.onclick = function(){
      el('yp-code').value = b.getAttribute('data-ypc'); var m = +b.getAttribute('data-ypm');
      if(!el('yp-start').value || +el('yp-start').value.slice(5, 7) !== m + 1) el('yp-start').value = year + '-' + String(m + 1).padStart(2, '0') + '-01';
      el('yp-start').focus();
    }; });
    Array.prototype.forEach.call(body.querySelectorAll('[data-yprm]'), function(b){ b.onclick = function(){ trips = trips.filter(function(t){ return t.id !== b.getAttribute('data-yprm'); }); put('Removed.'); }; });
    Array.prototype.forEach.call(body.querySelectorAll('[data-leave]'), function(x){ x.onchange = function(){ trips.forEach(function(t){ if(t.id === x.getAttribute('data-leave')) t.leave = Math.round(numIn(x.value, 0, 60, 0)); }); put(); }; });
    el('yp-add').onclick = function(){
      var c = el('yp-code').value, st = el('yp-start').value, n = Math.round(numIn(el('yp-nights').value, 1, 30, 0)), msg = el('yp-msg');
      if(!KNOWN[c] || !TCLib.parseIso(st) || !n){ msg.textContent = 'Choose a place, the day you leave and the number of nights.'; return; }
      year = +st.slice(0, 4) >= thisYear - 1 && +st.slice(0, 4) <= thisYear + 3 ? +st.slice(0, 4) : year;
      trips.push({id:Date.now().toString(36), code:c, start:st, nights:n, leave:TCLib.leaveDays(st, n)}); put(KNOWN[c].n + ' added.');
    };
  }
  siteCached(); applySite();

  function load(key){ try{ var v = localStorage.getItem(key); return v ? JSON.parse(v) : null; }catch(e){ return null; } }
  function save(key,val){ try{ localStorage.setItem(key, JSON.stringify(val)); }catch(e){} }
  // Leaving the admin view: remove what was saved on this device for it (friends' links and picks, opened trips and bookings).
  // The wishlist copy stays; it is also stored online and is not shown without the sign-in.
  function forgetAdmin(){
    try{
      Object.keys(localStorage).filter(function(k){ return /^(srp-owner$|srp-pass$|srp-friends$|srp-invites$|tripplan:|trippriv:|tripdata:|tripdirty:|triplist$|lastuid$|adminok$|tc-site-year$|tc-site-dirty-)/.test(k); })
        .forEach(function(k){ localStorage.removeItem(k); });
    }catch(e){}
    if(window.TCAccount) window.TCAccount.wipe();
    try{ caches.delete('tripfiles'); }catch(e){}   // tickets and documents saved for offline use
  }
  (function(){
    var p = load('srp-prefs');
    if(p && typeof p === 'object'){
      ['show','maxh','safe','cost','nogo','sort','apt','season'].forEach(function(k){ if(k in p) state[k] = p[k]; });
      state.safe = +state.safe || 0; state.cost = (state.cost === 0 || state.cost === 1 || state.cost === 2) ? state.cost : -1;
      state.season = !!state.season;
      if(!SORTS[state.sort]) state.sort = 'match';
      if(!/^[HGC]?$/.test(state.apt || '')) state.apt = '';
      if(!SHOWS[state.show]) state.show = 'all';
    }
    var f = load(FKEY);
    if(META.standalone) f = (f && f.t > META.savedAt) ? f.f : null;
    if(f && typeof f === 'object'){ Object.keys(f).forEach(function(k){ if(KNOWN[k] && LBL[f[k]]) overrides[k] = f[k]; }); }
  })();
  BUCKET = GUEST ? [] : cleanBucket(load('tc-bucket'));

  function cleanName(s){ return String(s).replace(/[^\p{L}\p{N} .'-]/gu, '').trim().slice(0, 30); }
  function cleanCodes(a, max){ var out = []; (Array.isArray(a) ? a : []).forEach(function(c){ if(KNOWN[c] && out.indexOf(c) < 0 && out.length < max) out.push(c); }); return out; }
  function pickedBy(d){
    var names = Object.keys(friends).sort();
    return {top: names.filter(function(n){ return friends[n].t.indexOf(d.i) >= 0; }), int: names.filter(function(n){ return friends[n].i.indexOf(d.i) >= 0; })};
  }
  function renderFriends(){ renderSharing(); }
  function placeName(c){ return KNOWN[c] ? KNOWN[c].n : c; }
  function picks(k){ return D.filter(function(d){ return status(d) === k; }); }
  function saveFlags(){ save(FKEY, META.standalone ? {t:Date.now(), f:overrides} : overrides); }
  function esc(s){ return String(s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function gbp(n){ return '£' + Math.round(n).toLocaleString('en-GB'); }
  function dur(m){ var h = Math.floor(m/60), r = m % 60; return h + 'h' + (r ? ' ' + (r < 10 ? '0' : '') + r + 'm' : ''); }
  function status(d){ return overrides[d.i] || d.s; }
  function wx(d, m){ return +d.w.charAt(m); }
  function cname(d){ return COUNTRY_ALIAS[d.co] || d.co; }
  function tourism(d){
    var tc = window.TripCompass; if(!tc || !tc.tourismScore) return null;
    var a = tc.tourismScore(cname(d), state.month, 'sight'), b = tc.tourismScore(cname(d), state.month, 'beach');
    return a == null ? b : b == null ? a : Math.max(a, b);
  }
  function score(d){
    var t = tourism(d), w = wx(d, state.month);
    return Math.round(t == null ? 6.5 * d.b + 7 * w : 5.5 * d.b + 6 * w + 1.5 * t);
  }
  function renderBackup(){
    if(GUEST) return;
    document.getElementById('own-name').textContent = ME.name || 'you';
    document.getElementById('home-name').textContent = ME.name || 'you'; document.getElementById('home-acct').hidden = !META.site;
    document.getElementById('ownerbar').hidden = false; document.getElementById('sharebtn').hidden = !META.site; document.getElementById('signout').hidden = !META.site;
  }
  function rank(d){ var s = status(d); return score(d) + (s === 'w' ? 10 : s === 'i' ? 5 : 0); }
  function price(d, n){ var stay = d.a * n; return {tax:d.t, stay:stay, total:d.t + stay}; }
  function snapshot(d){
    var tc = window.TripCompass; if(!tc) return '';
    var name = cname(d), bits = [], t = tourism(d);
    if(t != null) bits.push('tourism score ' + t.toFixed(1) + '/10 in ' + MONTHS[state.month]);
    var s = tc.safety[name]; if(s && RISK[s.l]) bits.push(RISK[s.l] + ' safety risk (' + s.l + '/5)');
    var c = tc.costTier(name); if(c) bits.push(String(c.label).toLowerCase() + ' cost level');
    if(!bits.length) return '';
    var url = tc.fcdoURL(name);
    var warn = tc.noTravel && tc.noTravel.has(name) ? ' The UK advises against all travel here.' : '';
    return '<p><b>Country snapshot:</b> ' + esc(bits.join(', ')) + '.' + warn + (url ? ' <a href="' + esc(url) + '" target="_blank" rel="noopener">UK travel advice</a>' : '') + '</p>';
  }

  function visible(){
    var q = String(state.q || '').trim().toLowerCase();
    var hidden = 0, filtered = 0, offseason = 0, tc = window.TripCompass;
    var rows = D.filter(function(d){
      var s = status(d);
      if(q && (d.n + ' ' + d.co + ' ' + d.c + ' ' + d.i).toLowerCase().indexOf(q) < 0) return false;
      if(tc){
        var nm = cname(d), sf = tc.safety[nm], ct = tc.costTier(nm);
        if((state.safe && sf && sf.l > state.safe) || (state.cost >= 0 && ct && ct.idx > state.cost) || (state.nogo && tc.noTravel && tc.noTravel.has(nm))){ filtered++; return false; }
      }
      if(state.show === 'seen' && s !== 'v') return false;
      if(state.show === 'wish' && s !== 'w' && s !== 'i') return false;
      if(state.show === 'top' && s !== 'w') return false;
      if(state.show === 'int' && s !== 'i') return false;
      if(state.show === 'skip' && s !== 'x') return false;
      if(state.show === 'new' && s !== 'n') return false;
      if(state.maxh && d.m > state.maxh * 60) return false;
      if(state.apt && d.ap.indexOf(state.apt) < 0) return false;
      if(!state.season && !TCLib.fliesIn(d.mo, state.month)){ offseason++; return false; }
      return true;
    });
    rows.sort(function(a,b){
      var k = state.sort;
      var by = k === 'price' ? price(a, a.lo).total - price(b, b.lo).total : k === 'flight' ? a.m - b.m : k === 'beauty' ? b.b - a.b : k === 'wx' ? wx(b, state.month) - wx(a, state.month) : 0;
      return by || rank(b) - rank(a) || b.b - a.b;
    });
    return {rows:rows, hidden:hidden, filtered:filtered, offseason:offseason};
  }

  function rowHtml(d, idx){
    var n = d.lo, m = state.month, w = wx(d,m), p = price(d,n), s = status(d), ok = true, fp = pickedBy(d);   // priced at its own shortest recommended stay
    var h = '<li><details class="row' + (ok ? '' : ' poor') + '" data-i="' + d.i + '"' + (open[d.i] ? ' open' : '') + '><summary>'
      + '<span class="rk">' + (idx + 1) + '</span>'
      + '<span class="code">' + d.i + '</span>'
      + '<span class="place"><b>' + esc(d.n) + '</b><small>' + esc(d.co) + ' · ' + 'best with ' + d.lo + '–' + d.hi + ' nights' + '</small>'
      + chips(fp)
      + '</span>'
      + '<span class="metrics">'
      + '<span class="m"><b>' + rank(d) + '</b><small>' + (GUEST ? 'match' : s === 'w' ? 'match + wishlist' : 'match') + '</small></span>'
      + '<span class="m"><b>' + d.b.toFixed(1) + '</b><small>beauty</small></span>'
      + '<span class="m"><b><i class="dot w' + w + '"></i>' + WX[w] + '</b><small>' + MONTHS[m].slice(0,3) + ' weather</small></span>'
      + '<span class="m"><b>~' + dur(d.m) + '</b><small>flight</small></span>'
      + '<span class="m price"><b>' + gbp(p.total) + '</b><small>' + n + (n === 1 ? ' night: ' : ' nights: ') + gbp(p.tax) + ' tax + ' + gbp(p.stay) + ' stay</small></span>'
      + '</span>'
      + (GUEST ? '' : '<select class="st" data-s="' + s + '" data-i="' + d.i + '" aria-label="Status for ' + esc(d.n) + '">'
      + ['n','w','v','x'].map(function(k){ return '<option value="' + k + '"' + (k === s ? ' selected' : '') + '>' + LBL[k] + '</option>'; }).join('') + '</select>')
      + '</summary><div class="detail"><div>'
      + '<div class="block"><h3>Highlights</h3><ul>' + d.h.map(function(x){ return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>'
      + '<p><b>Recommended stay:</b> ' + d.lo + ' to ' + d.hi + ' nights. <b>Non-stop from:</b> ' + d.ap.split('').map(function(k){ return APT[k]; }).join(', ')
      + ' (' + esc(d.c) + ').</p>'
      + seasonHtml(d)
      + snapshot(d)
      + '<p><a href="https://www.google.com/maps/search/?api=1&amp;query=' + encodeURIComponent(d.n + ', ' + d.co) + '" target="_blank" rel="noopener">Open in Google Maps</a> · '
      + '<a href="https://www.google.com/maps/search/?api=1&amp;query=' + encodeURIComponent('things to do in ' + d.n + ', ' + d.co) + '" target="_blank" rel="noopener">Things to do on the map</a>'
      + (GUEST ? '' : ' · <a href="guide/?new=1&amp;name=' + encodeURIComponent(d.n) + '&amp;city=' + encodeURIComponent(d.n + ', ' + d.co) + '&amp;days=' + Math.min(45, n + 1) + '&amp;month=' + m + '&amp;dest=' + d.i + '">Create travel guide</a>') + '</p>'
      + '</div></div><div>'
      + '<div class="block"><h3>Price, one traveller</h3><div class="scroll"><table><thead><tr><th>Trip</th><th>Taxes &amp; fees</th><th>Stay</th><th>Total</th></tr></thead><tbody>';
    PRESETS.concat(PRESETS.indexOf(n) < 0 ? [n] : []).sort(function(x, y){ return x - y; }).forEach(function(k){
      var q = price(d,k);
      h += '<tr' + (k === n ? ' class="on"' : '') + '><td>' + k + (k === 1 ? ' night' : ' nights') + '</td><td>' + gbp(q.tax) + '</td><td>' + gbp(q.stay) + '</td><td>' + gbp(q.total) + '</td></tr>';
    });
    h += '</tbody></table></div><p>Stay is about ' + gbp(d.a) + ' a night; taxes and fees about ' + gbp(d.t) + ' per person return.</p></div>'
      + '<div class="block"><h3>Weather through the year</h3><div class="wx">';
    for(var i = 0; i < 12; i++){ h += '<div' + (i === m ? ' class="on"' : '') + ' title="' + MONTHS[i] + ': ' + WX[wx(d,i)] + '"><i class="w' + wx(d,i) + '"></i><span>' + MON[i] + '</span></div>'; }
    h += '</div><div class="wxkey">' + [5,4,3,2,1].map(function(k){ return '<span><i class="dot w' + k + '"></i>' + WX[k] + '</span>'; }).join('') + '</div></div>'
      + '</div></div></details></li>';
    return h;
  }

  // ---------- Places: what everyone but the admin sees in place of Plan ----------
  var plShow = 'all', SHORT = MONTHS.map(function(m){ return m.slice(0, 3); });
  function applyRole(){
    document.body.classList.toggle('places', PLACES); document.body.classList.toggle('signed', !GUEST);
    // The four sections, as a signed-in person reads them: Bucket list, Flights (Places for everyone but the admin), Guides, Log.
    el('tab-routes').textContent = PLACES ? 'Places' : 'Flights';
    el('tab-map').textContent = GUEST ? 'Explore' : 'Bucket list'; el('tab-flights').textContent = 'Log';
    var hc = function(sel, t){ var c = document.querySelector(sel + ' b'); if(c) c.textContent = t; };
    hc('.homecard[href="#map"]', GUEST ? 'Explore' : 'Bucket list'); hc('#home-flights', 'Log');
    el('pl-controls').hidden = !PLACES;
    var card = document.querySelector('.homecard[href="#routes"]');
    if(card){ card.querySelector('b').textContent = PLACES ? 'Places' : 'Flights'; card.querySelector('span').textContent = PLACES ? 'Say which cities interest you.' : 'Rank the non-stop destinations for a month and keep a wishlist.'; }
  }
  function bestOf(d){ return TCLib.monthRanges(TCLib.bestMonths(d.w), SHORT) || 'all year'; }
  // What the people who shared their list with you chose for this place: one small box each, three stars for Top 10 (or Wishlist), one for Interested.
  function chips(fp){
    if(!fp.top.length && !fp.int.length) return '';
    return '<span class="wchips">' + fp.top.map(function(n){ return '<i class="wchip t" title="' + esc(n) + ': Top 10">' + esc(n) + ' \u2605\u2605\u2605</i>'; }).join('')
      + fp.int.map(function(n){ return '<i class="wchip" title="' + esc(n) + ': Interested">' + esc(n) + ' \u2605</i>'; }).join('') + '</span>';
  }
  // Everything the app knows about a place, for a person who is not the admin: all of it but the prices.
  function placeMore(d){
    var m = state.month, h = '<details class="pmore" data-i="' + d.i + '"' + (open[d.i] ? ' open' : '') + '><summary>More about ' + esc(d.n) + '</summary><div class="pmorein">'
      + '<h3>Highlights</h3><ul>' + d.h.map(function(x){ return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>'
      + '<p><b>Best time to visit:</b> ' + esc(bestOf(d)) + '. <b>Recommended stay:</b> ' + d.lo + ' to ' + d.hi + ' nights.</p>'
      + '<p><b>Flight:</b> about ' + dur(d.m) + ' non-stop from ' + d.ap.split('').map(function(k){ return APT[k]; }).join(', ') + ' (' + esc(d.c) + ').</p>'
      + seasonHtml(d) + snapshot(d)
      + '<h3>Weather through the year</h3><div class="wx">';
    for(var i = 0; i < 12; i++){ h += '<div' + (i === m ? ' class="on"' : '') + ' title="' + MONTHS[i] + ': ' + WX[wx(d,i)] + '"><i class="w' + wx(d,i) + '"></i><span>' + MON[i] + '</span></div>'; }
    h += '</div><div class="wxkey">' + [5,4,3,2,1].map(function(k){ return '<span><i class="dot w' + k + '"></i>' + WX[k] + '</span>'; }).join('') + '</div>'
      + '<p><a href="https://www.google.com/maps/search/?api=1&amp;query=' + encodeURIComponent(d.n + ', ' + d.co) + '" target="_blank" rel="noopener">Open in Google Maps</a> \u00b7 '
      + '<a href="https://www.google.com/maps/search/?api=1&amp;query=' + encodeURIComponent('things to do in ' + d.n + ', ' + d.co) + '" target="_blank" rel="noopener">Things to do on the map</a> \u00b7 '
      + '<a href="guide/?new=1&amp;name=' + encodeURIComponent(d.n) + '&amp;city=' + encodeURIComponent(d.n + ', ' + d.co) + '&amp;days=' + Math.min(45, d.lo + 1) + '&amp;dest=' + d.i + '">Create travel guide</a></p>'
      + '</div></details>';
    return h;
  }
  function placeCard(d){
    var s = status(d);
    return '<li class="pcard" data-s="' + s + '"><div class="ptext"><b>' + esc(d.n) + '</b><small>' + esc(d.co) + '</small>'
      + '<p>' + d.h.slice(0, 2).map(esc).join(' \u00b7 ') + '</p><p class="pbest">Best in: ' + esc(bestOf(d)) + '</p>' + chips(pickedBy(d)) + '</div>'
      + '<div class="pbtns">' + [['w', 'Top 10'], ['i', 'Interested'], ['x', 'Not interested'], ['n', 'Undecided']].map(function(b){
          return '<button type="button" data-pl="' + b[0] + '" data-i="' + d.i + '" aria-pressed="' + (plKind(s) === b[0]) + '">' + b[1] + '</button>'; }).join('') + '</div>'
      + placeMore(d) + '</li>';
  }
  function plKind(s){ return s === 'w' || s === 'i' || s === 'x' ? s : 'n'; }   // the four choices of Places
  function renderPlaces(){
    var q = String(el('pl-q').value || '').trim().toLowerCase();
    var rows = D.filter(function(d){
      var s = status(d);
      if(q && (d.n + ' ' + d.co).toLowerCase().indexOf(q) < 0) return false;
      return plShow === 'all' || plKind(s) === plShow;
    }).sort(function(a, b){ return a.n < b.n ? -1 : a.n > b.n ? 1 : 0; });
    var nW = picks('w').length, nI = picks('i').length, nX = picks('x').length;
    el('summary').innerHTML = '<b>' + rows.length + (rows.length === 1 ? ' city' : ' cities') + ' shown.</b> Top 10: ' + nW + ' of 10 \u00b7 Interested: ' + nI + ' \u00b7 Not interested: ' + nX + ' \u00b7 Undecided: ' + (D.length - nW - nI - nX) + '.';
    el('fresh').textContent = ''; el('wanted').hidden = true;
    el('list').innerHTML = rows.length ? rows.map(placeCard).join('')
      : '<li class="empty">' + (q ? 'No city matches that search.' : plShow === 'w' ? 'Nothing yet. Press Top 10 on the cities you most want to see.' : plShow === 'n' ? 'You have decided on every city.' : 'Nothing here yet.') + '</li>';
    setSeg('pl-show', plShow);
    renderFriends(); renderBucket(); renderBackup();
  }

  function render(){
    if(PLACES){ renderPlaces(); return; }
    var v = visible(), list = document.getElementById('list');
    var shown = v.rows.length;
    var txt = '<b>' + shown + (shown === 1 ? ' destination' : ' destinations') + '</b> ' + SHOWS[state.show] + ' in ' + MONTHS[state.month] + ', ' + SORTS[state.sort] + '.';
    txt += ' Prices are for one traveller and the shortest stay recommended for each place, split into taxes and fees and accommodation.';
    if(v.filtered) txt += ' ' + v.filtered + ' hidden by the safety and cost filters.';
    if(v.offseason) txt += ' ' + v.offseason + ' hidden because the route does not fly in ' + MONTHS[state.month] + '.';
    if(GUEST) txt = txt.replace(' with wishlist places lifted', '');
    document.getElementById('summary').innerHTML = txt;
    el('wanted').hidden = true;   // what other people chose is shown as stars on each destination
    list.innerHTML = shown ? v.rows.map(rowHtml).join('') : '<li class="empty">Nothing matches these filters. Try Show all, or a longer flight time.</li>';
    renderFriends(); renderBucket(); renderBackup(); renderFresh();
    var on = [state.q, state.sort !== 'match', state.apt, state.maxh, state.safe, state.cost >= 0, state.season].filter(Boolean).length;
    el('f-more-sum').textContent = 'More filters' + (on ? ' (' + on + ' in use)' : '');
  }

  function setSeg(id, val){
    Array.prototype.forEach.call(document.querySelectorAll('#' + id + ' button'), function(b){ b.setAttribute('aria-pressed', String(b.getAttribute('data-v') === String(val))); });
  }
  function prefs(){ save('srp-prefs', {show:state.show, maxh:state.maxh, safe:state.safe, cost:state.cost, nogo:state.nogo, sort:state.sort, apt:state.apt, season:state.season}); }
  function el(id){ return document.getElementById(id); }
  function pushFilters(){
    if(!window.TripCompass || !el('filterFcdoOn')) return;
    el('filterSafetyOn').checked = state.safe > 0; if(state.safe > 0) el('filterSafetyBand').value = state.safe;
    el('filterCostOn').checked = state.cost >= 0; if(state.cost >= 0) el('filterCostMax').value = state.cost;
    el('filterFcdoOn').checked = !!state.nogo;
    pushing = true; el('filterFcdoOn').dispatchEvent(new Event('change')); pushing = false;
  }
  function pullFilters(){
    if(pushing) return;
    state.safe = el('filterSafetyOn').checked ? +el('filterSafetyBand').value : 0;
    var c = el('filterCostOn').checked ? +el('filterCostMax').value : -1; state.cost = c > 2 ? -1 : c;
    state.nogo = el('filterFcdoOn').checked;
    syncControls(); prefs(); render();
  }
  function syncControls(){
    setSeg('f-show', state.show);
    el('f-sort').value = state.sort; el('f-apt').value = state.apt; el('f-season').checked = !!state.season;
    el('f-safe').value = state.safe; el('f-cost').value = state.cost; el('f-nogo').checked = !!state.nogo;
    document.getElementById('f-month').value = state.month;
    document.getElementById('f-maxh').value = state.maxh;
  }

  document.getElementById('f-month').innerHTML = MONTHS.map(function(x,i){ return '<option value="' + i + '">' + x + '</option>'; }).join('');
  document.getElementById('f-show').addEventListener('click', function(e){ var b = e.target.closest('button'); if(!b) return; state.show = b.getAttribute('data-v'); syncControls(); prefs(); render(); });
  document.getElementById('f-month').addEventListener('change', function(e){
    state.month = +e.target.value; render();
    if(window.TripCompass) window.TripCompass.setMonth(state.month);
  });
  document.getElementById('f-maxh').addEventListener('change', function(e){ state.maxh = +e.target.value; prefs(); render(); });
  el('f-q').addEventListener('input', function(e){ state.q = e.target.value; render(); });
  el('f-sort').addEventListener('change', function(e){ state.sort = SORTS[e.target.value] ? e.target.value : 'match'; prefs(); render(); });
  el('f-apt').addEventListener('change', function(e){ state.apt = e.target.value; prefs(); render(); });
  el('f-season').addEventListener('change', function(e){ state.season = e.target.checked; prefs(); render(); });
  el('f-safe').addEventListener('change', function(e){ state.safe = +e.target.value; prefs(); render(); pushFilters(); });
  el('f-cost').addEventListener('change', function(e){ state.cost = +e.target.value; prefs(); render(); pushFilters(); });
  el('f-nogo').addEventListener('change', function(e){ state.nogo = e.target.checked; prefs(); render(); pushFilters(); });
  if(window.TripCompass){
    window.TripCompass.monthSelect.addEventListener('change', function(e){ state.month = +e.target.value; syncControls(); render(); });
    ['filterSafetyOn','filterSafetyBand','filterCostOn','filterCostMax','filterFcdoOn'].forEach(function(id){ if(el(id)) el(id).addEventListener('change', pullFilters); });
  } else {
    Array.prototype.forEach.call(document.querySelectorAll('.tcdep'), function(n){ n.hidden = true; });
  }
  var list = document.getElementById('list');
  list.addEventListener('change', function(e){
    var b = e.target.closest('select.st'); if(!b) return;
    var i = b.getAttribute('data-i'), d = KNOWN[i], s = b.value; if(!d || !LBL[s]) return;
    if(GUEST){ render(); return; }
    overrides[i] = s; saveFlags(); pushState();
    render();
  });
  document.getElementById('accountbtn').addEventListener('click', function(){ if(window.TCAccount) window.TCAccount.open('account'); });
  document.getElementById('home-account').addEventListener('click', function(){ if(window.TCAccount) window.TCAccount.open('account'); });
  document.getElementById('home-out').addEventListener('click', function(){ document.getElementById('signout').click(); });
  document.getElementById('signout').addEventListener('click', function(){
    if(window.TCAccount){ window.TCAccount.signOut(); return; }
    forgetAdmin();
    var go = function(){ location.href = location.pathname; };
    if(SB) SB.auth.signOut().then(go, go); else go();
  });
  document.getElementById('sharebtn').addEventListener('click', function(){
    var p = document.getElementById('friends'); p.open = true;
    if(p.scrollIntoView) p.scrollIntoView({block:'start'});
  });
  if(GUEST){
    document.getElementById('lede').textContent = 'Explore where is good to visit in each month.';
    state.show = 'all';
  }
  list.addEventListener('toggle', function(e){
    var el = e.target; if(!el.classList || !(el.classList.contains('row') || el.classList.contains('pmore'))) return;
    var i = el.getAttribute('data-i'); if(el.open) open[i] = 1; else delete open[i];
  }, true);

  var views = {routes:document.getElementById('view-routes'), map:document.getElementById('view-map')};
  var mapShown = false;
  var homeView = document.getElementById('view-home');
  function showView(v){
    if(PUBLIC && v !== 'map') v = 'home';   // Plan is not available without a personal link or the sign-in
    var isHome = !views[v] && !!homeView && (!OWNER_URL || PUBLIC);
    if(!views[v]) v = 'routes';
    if(homeView) homeView.hidden = !isHome;
    document.body.setAttribute('data-view', isHome ? 'home' : v);   // sets the section colour
    views.routes.hidden = isHome || v !== 'routes'; views.map.hidden = isHome || v !== 'map';
    Array.prototype.forEach.call(document.querySelectorAll('.tabs button'), function(b){ b.setAttribute('aria-selected', String(!isHome && b.getAttribute('data-view') === v)); });
    if(isHome) return;
    var tc = window.TripCompass;
    if(v === 'map' && tc && tc.map){ tc.map.invalidateSize(); if(!mapShown){ tc.map.setView([18, 12], 2); mapShown = true; } }
    if(v === 'map' && window.TCMyList) window.TCMyList.shown();
  }
  document.querySelector('.tabs').addEventListener('click', function(e){
    var b = e.target.closest('button'); if(!b) return;
    var v = b.getAttribute('data-view');
    try{ location.hash = v; }catch(err){}
    showView(v);
  });
  window.addEventListener('hashchange', function(){ showView(location.hash.slice(1)); });

  if(window.matchMedia && window.matchMedia('(min-width:760px)').matches) el('f-more').open = true;
  el('pl-q').addEventListener('input', function(){ if(PLACES) renderPlaces(); });
  el('pl-show').addEventListener('click', function(e){ var b = e.target.closest('button'); if(!b) return; plShow = b.getAttribute('data-v'); renderPlaces(); });
  list.addEventListener('click', function(e){
    var b = e.target.closest('button[data-pl]'); if(!b || !PLACES) return;
    var i = b.getAttribute('data-i'), d = KNOWN[i], k = b.getAttribute('data-pl'); if(!d) return;
    var was = plKind(status(d)); el('pl-msg').textContent = '';
    if(k === 'w' && was !== 'w' && picks('w').length >= 10){ el('pl-msg').textContent = 'Your Top 10 is full. Take one out first, or choose Interested.'; return; }
    overrides[i] = was === k ? 'n' : k;   // pressing the lit button again takes the choice back
    saveFlags(); pushState(); renderPlaces();
  });
  el('wl-name').addEventListener('click', function(){ if(window.TCAccount) window.TCAccount.open('account'); });
  el('wl-hide').addEventListener('click', function(){ save('tc-welcomed', 1); renderWelcome(); });
  applyRole();
  syncControls(); pushFilters(); render(); renderManage(); renderYear(); showView(location.hash.slice(1));
  sitePull();
  // ---------- accounts (version 3): each person's own lists, and what is shared by link ----------
  function reloadAs(signed){ if(signed) save('tc-signed', 1); else forgetAdmin(); location.href = location.pathname + location.hash; }
  function cleanBucket(a){
    return (Array.isArray(a) ? a : []).map(function(x){ var t = txt(x && x.text, 120); if(!t) return null;
      var o = {id:txt(x.id, 12) || Math.random().toString(36).slice(2, 10), text:t, place:txt(x.place, 60), done:x.done === true};
      // a place for the entry (Explore, My list): a country by name, a city by its code, a pin. Each is optional and checked.
      var c = txt(x.country, 60); if(c) o.country = c;
      if(typeof x.code === 'string' && KNOWN[x.code]) o.code = x.code;
      if(typeof x.lat === 'number' && typeof x.lon === 'number' && Math.abs(x.lat) <= 90 && Math.abs(x.lon) <= 180){ o.lat = Math.round(x.lat * 1e4) / 1e4; o.lon = Math.round(x.lon * 1e4) / 1e4; }
      // further stops of the same entry (a trip through several places): up to nine more pins, each with its country if it has one
      if(Array.isArray(x.stops)){ var st = x.stops.map(function(p){ if(!p || typeof p.lat !== 'number' || typeof p.lon !== 'number' || Math.abs(p.lat) > 90 || Math.abs(p.lon) > 180) return null;
        var q = {lat:Math.round(p.lat * 1e4) / 1e4, lon:Math.round(p.lon * 1e4) / 1e4}, pc = txt(p.country, 60), pn = txt(p.name, 60); if(pc) q.country = pc; if(pn) q.name = pn; return q; }).filter(Boolean).slice(0, 19); if(st.length) o.stops = st; }
      // the name of the first pin, the months the person says are best (twelve 0s and 1s), and a note of their own
      var fn = txt(x.first, 60); if(fn && o.lat != null) o.first = fn;
      if(typeof x.best === 'string' && /^[01]{12}$/.test(x.best) && x.best.indexOf('1') >= 0) o.best = x.best;
      var nt = txt(x.note, 200); if(nt) o.note = nt;
      return o; }).filter(Boolean).slice(0, 200);
  }
  function saveBucket(msg){
    save('tc-bucket', BUCKET); renderBucket();
    var tell = function(t){ if(window.TCMyList) window.TCMyList.say(t); };
    if(!SB || !UID){ tell('Kept on this device for now.'); return; }
    SB.from('user_data').update({bucket:BUCKET, updated_at:new Date().toISOString()}).eq('user_id', UID).then(function(r){ tell(r.error ? 'Kept on this device; could not save it to your account.' : (msg || '')); }, function(){ tell('Kept on this device; it will be saved when you are back online and change the list.'); });
  }
  // The bucket list is shown and changed in Explore, under My list (mylist.js), through this small door.
  window.TCPlan = {guest:GUEST, dests:function(){ return D; }, known:function(){ return KNOWN; }, countryOf:cname, bucket:function(){ return BUCKET; },
    setBucket:function(list, msg){ BUCKET = cleanBucket(list); saveBucket(msg); }, redrawSharing:function(){ renderSharing(); },
    // bucket lists other people shared with this person, and what this person said about each entry
    sharedBuckets:function(){ return SHARED.filter(function(s){ return s.kind === 'bucket' && s.list; }).map(function(s){ return {id:String(s.id), name:cleanName(s.owner_name) || 'Someone', color:s.owner_color, items:cleanBucket(s.list.items)}; }); },
    pickOf:function(share, item){ return (BPICKS[share] || {})[item] || ''; },
    setPick:function(share, item, v){
      if(!/^[0-9A-Za-z-]{1,40}$/.test(share) || !item) return;
      var m = BPICKS[share] = BPICKS[share] || {}; if(v === 'i' || v === 'x') m[item] = v; else delete m[item];
      if(!Object.keys(m).length) delete BPICKS[share];
      save('tc-bpicks', BPICKS); pushState(); renderBucket();
    },
    leave:function(share){ if(!SB) return; SB.rpc('share_remove', {p_id:share, p_user:UID}).then(function(){ delete BPICKS[share]; save('tc-bpicks', BPICKS); pushState(); shareNote = 'Removed from your list. The link opens it again.'; loadSharing(); }, function(){}); },
    // what the people on my own bucket list link said, per entry: { entry id: { i: [names], x: [names] } }
    picksOnMine:function(){ var out = {}; MYPICKS.forEach(function(p){ Object.keys(p.picks).forEach(function(id){ var o = out[id] = out[id] || {i:[], x:[]}; o[p.picks[id]].push(p.name); }); }); return out; }};
  function cleanPicks(o){
    var out = {}; if(!o || typeof o !== 'object') return out;
    Object.keys(o).slice(0, 30).forEach(function(sh){ var m = o[sh], c = {}; if(!/^[0-9A-Za-z-]{1,40}$/.test(sh) || !m || typeof m !== 'object') return;
      Object.keys(m).slice(0, 200).forEach(function(id){ if(id.length <= 12 && (m[id] === 'i' || m[id] === 'x')) c[id] = m[id]; }); if(Object.keys(c).length) out[sh] = c; });
    return out;
  }
  BPICKS = GUEST ? {} : cleanPicks(load('tc-bpicks'));
  function renderBucket(){
    if(window.TCMyList) window.TCMyList.render();
    renderWelcome();
  }
  // The first minutes (home page): three steps, until something is on a list or the person hides it.
  function renderWelcome(){
    var w = el('welcome'); if(!w) return;
    var started = BUCKET.length || D.some(function(d){ var s = status(d); return !!s && s !== 'n'; });
    w.hidden = GUEST || !UID || !!started || load('tc-welcomed') === 1;
  }
  function linkUrl(t){ return location.origin + location.pathname + '?share=' + t; }
  function loadSharing(){
    if(!SB || GUEST) return;
    SB.from('shares').select('id,kind,trip_id,token').then(function(r){
      if(r.error) return;
      MYLINKS = {};
      (r.data || []).forEach(function(s){
        if(s.trip_id) return;
        MYLINKS[s.kind] = {id:s.id, token:s.token, people:[]};
        // what the people on my bucket list link said about its entries (needs db/3.1-lists.sql; without it, nothing is shown)
        if(s.kind === 'bucket') SB.rpc('share_picks', {p_id:s.id}).then(function(p){ if(p.error || !Array.isArray(p.data)) return;
          MYPICKS = p.data.slice(0, 200).map(function(x){ return {name:cleanName(x && x.name) || 'Someone', color:x && x.color, picks:(cleanPicks({x:x && x.picks}).x) || {}}; }); renderBucket(); }, function(){});
        SB.rpc('share_people', {p_id:s.id}).then(function(p){ if(!p.error && Array.isArray(p.data) && MYLINKS[s.kind]){ MYLINKS[s.kind].people = p.data; renderSharing(); } }, function(){});
      });
      renderSharing();
    }, function(){});
    SB.rpc('shared_with_me').then(function(r){
      if(r.error || !Array.isArray(r.data)) return;
      SHARED = r.data; friends = {};
      var lists = SHARED.filter(function(s){ return s.kind !== 'trip'; }), left = lists.length, done = function(){ if(--left <= 0){ render(); } };
      if(!left){ render(); return; }
      lists.forEach(function(s){
        SB.rpc('shared_list', {p_id:s.id}).then(function(l){
          if(!l.error && l.data){ s.list = l.data; if(s.kind === 'wishlist'){ var n = cleanName(s.owner_name) || 'Someone', k = n, i = 2; while(friends[k]) k = n + ' ' + i++; friends[k] = {t:cleanCodes(l.data.codes, 400), i:cleanCodes(l.data.interested, 400), s:0}; } }
          done();
        }, done);
      });
    }, function(){});
  }
  function renderSharing(){
    if(GUEST) return;
    el('friends').hidden = false;
    var theirs = SHARED.filter(function(s){ return s.kind !== 'trip'; }), trips = SHARED.filter(function(s){ return s.kind === 'trip'; }), mine = picks('w').map(function(d){ return d.i; });
    el('fr-sum').textContent = 'Sharing' + (SHARED.length ? ': ' + SHARED.length + ' shared with you' : '');
    var dot = function(c){ return '<i class="whodot" style="background:' + (/^#[0-9a-fA-F]{6}$/.test(c || '') ? c : '#566579') + '"></i>'; };
    var linkBox = function(kind, label, what){
      var L = MYLINKS[kind];
      if(!L) return '<div class="shbox"><h4>' + label + '</h4><p>' + what + '</p><div class="mrow"><button type="button" class="btn" data-mk="' + kind + '">Create a link</button></div></div>';
      var url = linkUrl(L.token);
      return '<div class="shbox"><h4>' + label + '</h4><input readonly value="' + esc(url) + '" aria-label="The link to ' + label.toLowerCase() + '" id="sh-url-' + kind + '">'
        + '<div class="mrow"><button type="button" class="btn" data-cp="' + kind + '">Copy the link</button><a class="btn ghost" href="https://wa.me/?text=' + encodeURIComponent(url) + '" target="_blank" rel="noopener">Send on WhatsApp</a>'
        + '<button type="button" class="btn ghost" data-rs="' + kind + '">Replace the link</button><button type="button" class="btn ghost" data-st="' + kind + '">Stop sharing</button></div>'
        + '<p>Opened by: ' + (L.people.length ? L.people.map(function(p){ return dot(p.color) + esc(p.name) + ' <button type="button" class="x" data-rm="' + kind + '" data-u="' + esc(p.user_id) + '">Remove</button>'; }).join(', ') : 'nobody yet') + '.</p></div>';
    };
    var h = '<p>Nothing of yours is visible to anyone until you send a link. Whoever opens it, signed in to their own account, sees that list. A link can be passed on, so each one shows who has opened it.</p>'
      + linkBox('wishlist', 'Your wishlist', PLACES ? 'Your Top 10 and the cities you marked Interested in Places.' : 'The places you marked Wishlist under Flights: where you would like to fly.')
      + linkBox('bucket', 'Your bucket list', 'The list you keep under Bucket list.')
      + '<h4 class="shhead">Shared with you</h4>' + (SHARED.length ? '' : '<p>Nothing yet. When someone sends you a link, open it while you are signed in and it appears here.</p>')
      + theirs.map(function(s){
          var l = s.list || {}, who = dot(s.owner_color) + esc(s.owner_name), leave = '<button type="button" class="x" data-lv="' + esc(s.id) + '">Remove from my list</button>';
          if(s.kind === 'wishlist'){
            var codes = cleanCodes(l.codes, 400), ints = cleanCodes(l.interested, 400);
            return '<div class="shbox"><h4>' + who + '\u2019s wishlist</h4><p>' + (codes.length || ints.length ? 'Top 10: ' + codes.length + ' \u00b7 Interested: ' + ints.length + '. Shown as stars on each destination in the list above: three for Top 10, one for Interested.' : 'Empty for now.') + '</p>' + leave + '</div>';
          }
          var items = cleanBucket(l.items);
          return '<div class="shbox"><h4>' + who + '\u2019s bucket list</h4><p>' + (items.length ? items.length + (items.length === 1 ? ' entry' : ' entries') + '. <a href="#map">Open Bucket list</a> to read them and say which interest you.' : 'Empty for now.') + '</p>' + leave + '</div>';
        }).join('')
      + (trips.length ? '<div class="shbox"><h4>Trips</h4><ul>' + trips.map(function(s){ return '<li><a href="guide/?trip=' + encodeURIComponent(s.trip_id) + '">' + esc(s.title || 'Trip') + '</a> from ' + esc(s.owner_name) + (s.can_edit ? ', you can edit' : ', to view') + '</li>'; }).join('') + '</ul></div>' : '')
      + '<p id="sh-msg" role="status">' + esc(shareNote) + '</p>';
    var body = el('share-body'); body.innerHTML = h;
    var q = function(sel, fn){ Array.prototype.forEach.call(body.querySelectorAll(sel), function(b){ b.onclick = function(){ fn(b); }; }); }, note = function(t){ shareNote = t; renderSharing(); };
    var call = function(fn, args, ok){ if(!SB){ return; } SB.rpc(fn, args).then(function(r){ if(r.error || r.data == null || r.data === false){ note('That did not work. Are you offline?'); return; } ok(r.data); }, function(){ note('That did not work. Are you offline?'); }); };
    q('[data-mk]', function(b){ var k = b.getAttribute('data-mk'); call('share_save', {p_kind:k, p_trip:null, p_can_edit:null, p_with_bookings:null}, function(d){ MYLINKS[k] = {id:d.id, token:d.token, people:[]}; note('Link ready: send it to the people you want to see this list.'); }); });
    q('[data-cp]', function(b){ var k = b.getAttribute('data-cp'), u = linkUrl(MYLINKS[k].token); try{ navigator.clipboard.writeText(u).then(function(){ note('Link copied.'); }, function(){ el('sh-url-' + k).select(); }); }catch(e){ el('sh-url-' + k).select(); } });
    q('[data-rs]', function(b){ var k = b.getAttribute('data-rs'); if(!confirm('Replace the link? The old one stops working. People who already opened it keep seeing the list.')) return; call('share_reset', {p_id:MYLINKS[k].id}, function(t){ MYLINKS[k].token = t; note('New link ready.'); }); });
    q('[data-st]', function(b){ var k = b.getAttribute('data-st'); if(!confirm('Stop sharing? Everyone who opened the link stops seeing this list.')) return; call('share_stop', {p_id:MYLINKS[k].id}, function(){ delete MYLINKS[k]; note('No longer shared.'); }); });
    q('[data-rm]', function(b){ var k = b.getAttribute('data-rm'), u = b.getAttribute('data-u'); call('share_remove', {p_id:MYLINKS[k].id, p_user:u}, function(){ MYLINKS[k].people = MYLINKS[k].people.filter(function(p){ return p.user_id !== u; }); note('Removed.'); }); });
    q('[data-lv]', function(b){ var id = b.getAttribute('data-lv'); call('share_remove', {p_id:id, p_user:UID}, function(){ shareNote = 'Removed from your list. The link opens it again.'; loadSharing(); }); });
  }
  function openShareLink(){
    var tok = ''; try{ tok = sessionStorage.getItem('tc-share') || ''; }catch(e){}
    if(!/^[0-9a-f]{32}$/.test(tok)){ loadSharing(); return; }
    SB.rpc('share_open', {p_token:tok}).then(function(r){
      try{ sessionStorage.removeItem('tc-share'); }catch(e){}
      if(r.error) shareNote = 'That link could not be opened just now. Try it again later.';
      else if(!r.data) shareNote = 'That link no longer works. Ask the person who sent it for a new one.';
      else if(r.data.kind === 'trip'){ location.href = 'guide/?trip=' + encodeURIComponent(r.data.trip_id); return; }
      else shareNote = r.data.mine ? 'That is your own link.' : 'Added ' + r.data.owner_name + '\u2019s ' + (r.data.kind === 'wishlist' ? 'wishlist' : 'bucket list') + '.';
      el('friends').open = true; try{ location.hash = 'routes'; }catch(e){} showView('routes'); loadSharing(); renderSharing();
      if(el('friends').scrollIntoView) el('friends').scrollIntoView({block:'start'});
    }, function(){ loadSharing(); });
  }
  function loadMine(){
    SB.from('user_data').select('plan,bucket,year').maybeSingle().then(function(r){
      if(r.error){ el('sync').textContent = 'Could not load your lists from your account. Showing the copy on this device.'; return; }
      var d = r.data || {}, f = d.plan && d.plan.f;
      if(d.plan && d.plan.b){ BPICKS = cleanPicks(d.plan.b); save('tc-bpicks', BPICKS); }
      if(f && typeof f === 'object'){ D.forEach(function(x){ overrides[x.i] = ST[f[x.i]] ? f[x.i] : 'n'; }); saveFlags(); el('sync').textContent = 'Your lists are saved to your account.'; }
      else pushState();
      if(Array.isArray(d.bucket)){ BUCKET = cleanBucket(d.bucket); save('tc-bucket', BUCKET); }
      if(load('tc-site-dirty-year') === 1 && SITE.year) sitePush('year');
      else if(d.year && typeof d.year === 'object' && Object.keys(d.year).length){ SITE.year = d.year; save('tc-site-year', d.year); }
      render(); renderYear();
    }, function(){ el('sync').textContent = 'Could not load your lists from your account. Showing the copy on this device.'; });
  }
  function startAccount(){
    window.TCAccount.refresh().then(function(a){
      if(a && a.needsUpdate){ el('sync').textContent = 'The database needs the 3.0 update: run db/3.0-accounts.sql in Supabase.'; return; }
      loadMine(); openShareLink();
    });
  }
  if(window.TCAccount) window.TCAccount.init(SB, {onAccount:function(a){
    if(!a || GUEST) return;
    var was = ADMIN; ME = a; ADMIN = !!a.admin; el('own-name').textContent = a.name || 'you'; el('home-name').textContent = a.name || 'you';
    if(was !== ADMIN){ PLACES = !ADMIN; applyRole(); render(); renderManage(); renderYear(); if(!PLACES) renderFresh(); }
  }});
  if(API && SB){
    SB.auth.getSession().then(function(r){
      var s = r.data && r.data.session;
      if(s && GUEST){ reloadAs(true); return; }                                         // signed in on this device, from another page
      if(!s && !GUEST){ if(navigator.onLine !== false) reloadAs(false); return; }      // the sign-in has ended
      if(!s) return;
      if(load('tc-uid') && load('tc-uid') !== s.user.id){ if(window.TCAccount) window.TCAccount.wipe(); save('tc-uid', s.user.id); reloadAs(true); return; }   // another person on the same device starts clean
      UID = s.user.id; save('tc-uid', UID); startAccount();
    }, function(){});
    SB.auth.onAuthStateChange(function(ev){
      if(ev === 'SIGNED_IN' && GUEST) setTimeout(function(){ reloadAs(true); }, 0);
      if(ev === 'SIGNED_OUT' && !GUEST) setTimeout(function(){ reloadAs(false); }, 0);
    });
  }

})();
if('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(function(){});
