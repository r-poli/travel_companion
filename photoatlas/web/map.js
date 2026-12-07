/* Map: photos with GPS as thumbnail pins (clustered), and one dashed bubble per place name for
   photos placed by the label in their file name. Places: review of the name -> map matches.
   Uses $, h, num and api from index.html, Lib.view from library.js, Leaflet from web/vendor. */
"use strict";
const MapView = (() => {
  const state = {map: null, cluster: null, bubbles: null, data: null, stale: true, view: "map", fitted: false,
                 focus: null, open: false, filter: "all", places: null, timer: null};
  const words = label => label.replace(/-+/g, " ").trim();
  const OSM_TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
  const OSM_CREDIT = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

  /* ---------- the map ---------- */
  function init(){
    const map = state.map = L.map("map", {worldCopyJump: true, minZoom: 2});
    // CARTO's free basemap, the old Photo Atlas default, now answers "API key required": not used.
    const osm = L.tileLayer(OSM_TILES, {maxZoom: 19, attribution: OSM_CREDIT});
    const esri = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
      maxZoom: 18, attribution: "Imagery &copy; Esri and its data providers"});
    osm.addTo(map);
    L.control.layers({"Map": osm, "Satellite": esri}, null, {position: "topright"}).addTo(map);
    state.cluster = L.markerClusterGroup({chunkedLoading: true, showCoverageOnHover: false, maxClusterRadius: 60,
      iconCreateFunction: c => {
        const n = c.getChildCount(), s = n < 10 ? 34 : n < 100 ? 40 : n < 1000 ? 48 : 56;
        return L.divIcon({className: "", html: '<div class="clus" style="width:' + s + 'px;height:' + s + 'px">' + num(n) + "</div>", iconSize: [s, s]});
      }});
    state.bubbles = L.layerGroup();
    map.addLayer(state.bubbles);
    map.addLayer(state.cluster);
    map.setView([30, 10], 2);
  }
  async function load(){
    state.data = await api("/api/map/points");
    state.stale = false;
    draw();
  }
  function draw(){
    const d = state.data;
    state.cluster.clearLayers();
    state.bubbles.clearLayers();
    const pins = d.gps.map(p => {
      const m = L.marker([p[1], p[2]], {icon: L.divIcon({className: "", iconSize: [50, 50],
        html: '<div class="pin-in" style="background-image:url(/thumb/' + p[0] + "?v=" + p[3] + "-" + p[4] + ')"></div>'})});
      m.on("click", () => openPin(p));
      return m;
    });
    state.cluster.addLayers(pins);
    for (const b of d.places){
      const s = b.n < 10 ? 32 : b.n < 100 ? 40 : b.n < 1000 ? 50 : 60;
      const m = L.marker([b.lat, b.lon], {zIndexOffset: -1000, icon: L.divIcon({className: "", iconSize: [s, s],
        html: '<div class="bub" style="width:' + s + "px;height:" + s + 'px">' + num(b.n) + "</div>"})});
      // an element, not a string: Leaflet would read a string as HTML, and labels come from file names
      m.bindTooltip(h("span", null, words(b.label) + ": " + num(b.n) + (b.n === 1 ? " photo" : " photos") + " placed by name (approximate)"));
      m.on("click", () => openPlace(b));
      state.bubbles.addLayer(m);
    }
    const byName = d.places.reduce((a, b) => a + b.n, 0);
    $("map-count").textContent = num(d.gps.length) + " with GPS · " + num(byName) + " placed by name · " + num(d.without) + " without a position";
    const nothing = !d.gps.length && !d.places.length;
    $("map-msg").hidden = !nothing;
    if (nothing) $("map-msg-text").textContent = d.total
      ? "No photo has a position yet. Open Places to look up the place names in your file names."
      : "Nothing here yet. Go to Home and scan the archive first.";
    $("map-msg-btn").hidden = !d.total;
    if (state.focus) focusNow();
    else if (!state.fitted && !nothing){
      const all = d.gps.map(p => [p[1], p[2]]).concat(d.places.map(b => [b.lat, b.lon]));
      state.map.fitBounds(L.latLngBounds(all).pad(0.1), {maxZoom: 12});
      state.fitted = true;
    }
  }
  /* a pin opens the viewer on the photos in view, so the arrows stay in the area you are looking at */
  async function openPin(p){
    const bounds = state.map.getBounds();
    let near = state.data.gps.filter(q => bounds.contains([q[1], q[2]]));
    if (near.length > 300){
      const d2 = q => (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
      near = near.sort((a, b) => d2(a) - d2(b)).slice(0, 300);
    }
    const ids = near.map(q => q[0]);
    if (!ids.includes(p[0])) ids.push(p[0]);
    const r = await api("/api/map/items", {ids});
    const index = r.items.findIndex(it => it.id === p[0]);
    if (index >= 0) Lib.view(r.items, index);
  }
  async function openPlace(b){
    const r = await api("/api/map/place?label=" + encodeURIComponent(b.label));
    if (r.items.length) Lib.view(r.items, 0);
  }
  function focusNow(){
    const f = state.focus;
    state.focus = null;
    state.fitted = true;
    state.map.setView([f.lat, f.lon], f.approx ? 11 : 16);
    const ping = L.marker([f.lat, f.lon], {interactive: false, zIndexOffset: 2000,
      icon: L.divIcon({className: "", iconSize: [70, 70], html: '<div class="ping" style="width:70px;height:70px"></div>'})}).addTo(state.map);
    setTimeout(() => ping.remove(), 4000);
  }

  /* ---------- places ---------- */
  const STATE_TEXT = {new: "Not looked up yet", none: "Nothing found", skip: "Not a place"};
  async function loadPlaces(){
    clearTimeout(state.timer);
    if (!state.open || state.view !== "places") return;
    const r = state.places = await api("/api/places");
    bar(r);
    list(r);
    if (r.job.state === "running") state.timer = setTimeout(loadPlaces, 1200);
  }
  function bar(r){
    const el = $("pl-bar"), job = r.job, c = r.counts;
    const post = path => async () => { await api(path, {}); state.stale = true; loadPlaces(); };
    el.replaceChildren();
    if (job.state === "running"){
      el.append(h("p", null, "Looking up place names: " + num(job.done) + " of " + num(job.total)),
        h("div", {class: "progress"}, h("i", {style: "width:" + (job.total ? Math.round(100 * job.done / job.total) : 0) + "%"})),
        h("div", {class: "row"}, h("button", {type: "button", class: "btn", onclick: post("/api/places/lookup/cancel")}, "Stop"),
          h("span", {class: "small"}, "About one name per second. You can keep using the app.")));
      return;
    }
    if (job.state === "error") el.append(h("p", {class: "note bad", style: "margin-bottom:10px"}, job.message));
    if (job.state === "done") el.append(h("p", {class: "note", style: "margin-bottom:10px"},
      "Looked up " + num(job.done) + " names: " + num(job.found) + " found, " + num(job.none) + " not found."));
    if (c.new){
      el.append(h("p", null, num(c.new) + (c.new === 1 ? " place name has" : " place names have") + " not been looked up yet."),
        h("div", {class: "row", style: "margin-top:10px"},
          h("button", {type: "button", class: "btn primary", onclick: post("/api/places/lookup/start")}, "Look up " + num(c.new) + (c.new === 1 ? " name" : " names")),
          h("span", {class: "small"}, "Sends only the place names to OpenStreetMap's search. No photos, file names or dates.")));
    } else if (!r.places.length){
      el.append(h("p", null, "No file has a place in its name yet. Places appear here once files follow the naming convention, for example 2019_11_12_143005_canon_Beijing.jpg."));
    } else {
      el.append(h("p", null, "Every place name has been looked up. " + num(c.found + c.fixed) + " are on the map" +
        (c.none ? ", " + num(c.none) + " still need a place" : "") + (c.skip ? ", " + num(c.skip) + " marked as not a place" : "") + "."));
    }
  }
  function list(r){
    const keep = {all: p => p.state !== "skip", review: p => p.state === "new" || p.state === "none", skip: p => p.state === "skip"}[state.filter];
    const rows = r.places.filter(keep);
    $("pl-count").textContent = num(rows.length) + (rows.length === 1 ? " name" : " names");
    const act = (path, body) => async () => { await api(path, body); state.stale = true; loadPlaces(); };
    $("pl-list").replaceChildren(...(rows.length ? rows.map(p => {
      const found = p.state === "found" || p.state === "fixed";
      return h("div", {class: "pl-row"},
        h("div", {class: "lab"}, words(p.label), h("small", null, num(p.n) + (p.n === 1 ? " photo" : " photos") +
          (p.without_gps < p.n ? ", " + num(p.n - p.without_gps) + " with their own GPS" : ""))),
        h("div", {class: "found"}, found ? [p.name || (p.lat.toFixed(4) + ", " + p.lon.toFixed(4)), h("small", null, p.state === "fixed" ? "Chosen by you" : "Found automatically")]
          : h("span", {class: "state " + (p.state === "none" ? "off" : "none")}, STATE_TEXT[p.state])),
        h("div", {class: "acts"},
          p.state === "skip" ? h("button", {type: "button", class: "btn", onclick: act("/api/places/skip", {label: p.label, skip: false})}, "It is a place")
            : [h("button", {type: "button", class: "btn", onclick: () => Chooser.open(p)}, found ? "Change" : "Choose"),
               h("button", {type: "button", class: "btn", onclick: act("/api/places/skip", {label: p.label, skip: true})}, "Not a place")]));
    }) : [h("p", {class: "small", style: "padding:14px"}, "Nothing in this list.")]));
  }

  /* choose or correct the spot for one place name */
  const Chooser = (() => {
    const c = {map: null, marker: null, place: null, pick: null, wired: false};
    function setPick(pick, pan){
      c.pick = pick;
      $("pd-save").disabled = !pick;
      if (c.marker){ c.marker.remove(); c.marker = null; }
      if (pick){
        c.marker = L.circleMarker([pick.lat, pick.lon], {radius: 9, color: "#0B6E7A", weight: 3, fillColor: "#fff", fillOpacity: 0.9}).addTo(c.map);
        if (pan) c.map.setView([pick.lat, pick.lon], Math.max(c.map.getZoom(), 10));
      }
    }
    async function search(){
      const q = $("pd-q").value.trim(), box = $("pd-results");
      if (!q) return;
      box.replaceChildren(h("p", {class: "small"}, "Searching…"));
      let r;
      try { r = await api("/api/places/search?q=" + encodeURIComponent(q)); } catch (e) { r = {error: "The search did not answer."}; }
      if (r.error || !r.results.length){ box.replaceChildren(h("p", {class: "small"}, r.error || "Nothing found. Try a nearby town, or click the map.")); return; }
      box.replaceChildren(...r.results.map(res => {
        const b = h("button", {type: "button", "aria-pressed": "false"}, res.name);
        b.addEventListener("click", () => {
          for (const x of box.children) x.setAttribute("aria-pressed", String(x === b));
          setPick(res, true);
        });
        return b;
      }));
    }
    function wire(){
      c.map = L.map("pl-map", {worldCopyJump: true, minZoom: 1});
      L.tileLayer(OSM_TILES, {maxZoom: 19, attribution: OSM_CREDIT}).addTo(c.map);
      c.map.on("click", e => {
        for (const x of $("pd-results").children) if (x.setAttribute) x.setAttribute("aria-pressed", "false");
        setPick({lat: e.latlng.lat, lon: e.latlng.lng, name: ""}, false);
      });
      $("pd-form").addEventListener("submit", e => { e.preventDefault(); search(); });
      $("pd-cancel").addEventListener("click", () => $("placedlg").close());
      $("pd-save").addEventListener("click", async () => {
        if (c.save){ $("placedlg").close(); c.save(c.pick); return; }      // another page asked for a spot
        const r = await api("/api/places/set", {label: c.place.label, lat: c.pick.lat, lon: c.pick.lon, name: c.pick.name});
        if (!r.ok){ alert("That position could not be saved."); return; }
        $("placedlg").close();
        state.stale = true;
        loadPlaces();
      });
    }
    /* place: a row of the Places list, or {title, query} with save(pick) to use the dialog for something else */
    function open(place, save){
      c.place = place;
      c.save = save || null;
      $("pd-title").textContent = place.title || "Where is “" + words(place.label) + "”?";
      $("pd-q").value = place.label ? words(place.label) : place.query || "";
      $("pd-results").replaceChildren();
      $("placedlg").showModal();
      if (!c.wired){ wire(); c.wired = true; }
      c.map.invalidateSize();
      if (place.lat != null){ c.map.setView([place.lat, place.lon], 9); setPick({lat: place.lat, lon: place.lon, name: place.name || ""}, false); $("pd-save").disabled = true; }
      else { c.map.setView([30, 10], 1); setPick(null); }
    }
    return {open};
  })();

  /* ---------- wiring ---------- */
  function setView(view){
    state.view = view;
    for (const b of $("map-view").children) b.setAttribute("aria-pressed", String(b.dataset.v === view));
    $("map-wrap").hidden = view !== "map";
    $("places").hidden = view !== "places";
    $("map-count").hidden = view !== "map";
    if (view === "places") loadPlaces();
    else { state.map.invalidateSize(); if (state.stale) load(); }
  }
  function wire(){
    init();
    $("map-view").addEventListener("click", e => { const b = e.target.closest("button"); if (b) setView(b.dataset.v); });
    $("map-msg-btn").addEventListener("click", () => setView("places"));
    $("pl-filter").addEventListener("click", e => {
      const b = e.target.closest("button"); if (!b) return;
      state.filter = b.dataset.f;
      for (const x of $("pl-filter").children) x.setAttribute("aria-pressed", String(x === b));
      if (state.places) list(state.places);
    });
  }
  function open(){
    if (!state.map) wire();
    state.open = true;
    state.stale = true;                                  // a scan may have changed things since last time
    setView(state.view);
  }
  function close(){ state.open = false; clearTimeout(state.timer); }
  /* from the viewer: go to the Map tab and show this spot */
  function show(position){
    state.focus = position;
    state.view = "map";
    go("map");
  }
  const tiles = () => L.tileLayer(OSM_TILES, {maxZoom: 19, attribution: OSM_CREDIT});
  return {open, close, show, choose: Chooser.open, tiles, words};
})();
