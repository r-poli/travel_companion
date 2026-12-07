/* Trips: cards for the trips the app found (days away from home), one trip with its small map and
   its photos day by day, and the list of homes. Uses $, h, num, api and go from index.html,
   Lib.view from library.js, MapView.choose and MapView.tiles from map.js.
   Titles and place names come from file names and from the user: they only ever go in as text. */
"use strict";
const Trips = (() => {
  const state = {data: null, homes: [], one: null, showHidden: false, wired: false, map: null, layer: null, after: null};
  const FULL = {day: "numeric", month: "short", year: "numeric"};
  const date = d => new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
  const plural = (n, one, many) => num(n) + " " + (n === 1 ? one : many);

  /* "12 – 18 Nov 2019", "28 Dec 2019 – 3 Jan 2020" */
  function span(t){
    const a = date(t.start), b = date(t.end);
    if (t.start === t.end) return a.toLocaleDateString("en-GB", FULL);
    const sameYear = a.getFullYear() === b.getFullYear(), sameMonth = sameYear && a.getMonth() === b.getMonth();
    const first = sameMonth ? String(a.getDate()) : a.toLocaleDateString("en-GB", sameYear ? {day: "numeric", month: "short"} : FULL);
    return first + " – " + b.toLocaleDateString("en-GB", FULL);
  }
  const facts = t => span(t) + " · " + plural(t.days, "day", "days") + " · " + plural(t.n, "photo", "photos");
  const spot = p => p.lat.toFixed(2) + ", " + p.lon.toFixed(2);
  const homeName = hm => hm.name ? hm.name.split(",")[0].trim() : spot(hm);
  const homesText = homes => homes.length ? homes.map(homeName).join(" · ") : "Not chosen yet";

  /* ---------- the list ---------- */
  async function load(){
    const d = state.data = await api("/api/trips");
    state.homes = d.homes;
    render();
  }
  function render(){
    const d = state.data, msg = $("tr-msg");
    const hidden = d.trips.filter(t => t.hidden).length;
    const shown = d.trips.filter(t => state.showHidden || !t.hidden);
    $("tr-count").textContent = !d.homes.length ? "" : plural(shown.length, "trip", "trips") + (hidden && !state.showHidden ? " · " + num(hidden) + " hidden" : "");
    $("tr-homes").textContent = "Home: " + homesText(d.homes);
    $("tr-hidden").closest("label").hidden = !hidden;
    msg.replaceChildren();
    msg.hidden = false;
    if (!d.homes.length){
      const s = d.suggestion, row = h("div", {class: "row", style: "margin-top:12px"});
      msg.append(h("h2", null, "Where is home?"),
        h("p", null, "A trip is two or more days in a row with photos more than " + d.away_km + " km from home. Tell the app where home is and it finds your trips by itself."));
      if (s){
        const name = s.name || "the area around " + spot(s);
        msg.append(h("p", {style: "margin-top:8px"}, "Most of your photo days (" + num(s.days) + ") are in " + name + "."));
        row.append(h("button", {type: "button", class: "btn primary", onclick: () => saveHomes([{lat: s.lat, lon: s.lon, name: s.name}])}, s.name ? "Use " + s.name + " as home" : "Use this area as home"));
      } else {
        msg.append(h("p", {class: "small", style: "margin-top:8px"}, "No photo has a position yet. Scan the archive on Home, and look up the place names in Map > Places."));
      }
      row.append(h("button", {type: "button", class: "btn" + (s ? "" : " primary"), onclick: addHome}, "Choose on the map"));
      msg.append(row);
    } else if (!shown.length){
      msg.append(h("p", null, hidden ? "Every trip is hidden. Tick Show hidden trips to see them."
        : "No trips found yet. A trip needs photos with a position (GPS in the file, or a place name looked up in Map > Places) on two or more days in a row, more than " + d.away_km + " km from home."));
    } else msg.hidden = true;
    $("tr-cards").replaceChildren(...shown.map(card));
  }
  function card(t){
    const pic = h("span", {class: "pic"});
    if (t.cover){
      const img = h("img", {loading: "lazy", decoding: "async", alt: "", src: "/thumb/" + t.cover.id + "?v=" + t.cover.v});
      img.addEventListener("error", () => img.remove());
      pic.append(img);
    }
    return h("button", {type: "button", class: "trip" + (t.hidden ? " off" : ""), onclick: () => openTrip(t.start)},
      pic, h("b", null, t.title), h("span", {class: "small"}, facts(t) + (t.hidden ? " · hidden" : "")));
  }
  function showList(){
    state.one = null;
    $("tr-one").hidden = true;
    $("tr-list").hidden = false;
  }

  /* ---------- one trip ---------- */
  async function openTrip(start){
    const d = await api("/api/trips/trip?start=" + encodeURIComponent(start));
    if (d.error){ showList(); load(); return; }           // it is no longer a trip (a home was added, photos changed)
    state.one = d;
    const t = d.trip;
    $("tr-list").hidden = true;
    $("tr-one").hidden = false;
    $("tr-title").textContent = t.title;
    $("tr-sub").textContent = facts(t) + (t.hidden ? " · hidden" : "");
    const note = async (path, body) => { const r = await api(path, Object.assign({start: t.start}, body)); if (!r.ok) alert("That could not be saved."); openTrip(t.start); };
    $("tr-acts").replaceChildren(
      h("button", {type: "button", class: "btn", onclick: () => {
        const title = prompt("Title for this trip. Leave it empty to go back to the automatic title.", t.title);
        if (title !== null) note("/api/trips/rename", {title});
      }}, "Rename"),
      h("button", {type: "button", class: "btn", onclick: () => note("/api/trips/hide", {hidden: !t.hidden})}, t.hidden ? "Show in the list again" : "Hide this trip"));
    const long = $("tr-long");
    long.hidden = !t.long;
    if (t.long) long.replaceChildren(
      h("p", {style: "margin-bottom:8px"}, "This one lasted " + num(t.days) + " days. If you lived " + (t.places[0] ? "in " + t.places[0] : "here") + ", add it as a home: photos taken there will no longer count as a trip."),
      h("button", {type: "button", class: "btn", onclick: () => saveHomes(state.homes.concat([{lat: t.lat, lon: t.lon, name: t.places[0] || ""}]))}, "I lived here"));
    drawDays(d);
    drawMap(d);
    document.querySelector("main").scrollTop = 0;
  }
  function drawDays(d){
    const days = new Map();
    d.items.forEach((it, i) => {
      const day = it.date.slice(0, 10);
      if (!days.has(day)) days.set(day, []);
      days.get(day).push(Lib.tile(it, () => Lib.view(d.items, i)));
    });
    $("tr-days").replaceChildren(...[...days].map(([day, tiles]) => h("section", {class: "tday"},
      h("h3", null, date(day).toLocaleDateString("en-GB", {weekday: "long", day: "numeric", month: "long", year: "numeric"}), h("span", null, num(tiles.length))),
      h("div", {class: "tgrid"}, tiles))));
  }
  function drawMap(d){
    if (!state.map){
      state.map = L.map("tr-map", {preferCanvas: true, worldCopyJump: true, minZoom: 1});
      MapView.tiles().addTo(state.map);
      state.layer = L.layerGroup().addTo(state.map);
    }
    state.map.invalidateSize();
    state.layer.clearLayers();
    const index = new Map(d.items.map((it, i) => [it.id, i])), all = [];   // all: where the map zooms to
    for (const p of d.gps){
      if (p[3]) all.push([p[1], p[2]]);
      L.circleMarker([p[1], p[2]], {radius: 6, color: "#fff", weight: 1.5, fillColor: "#0B6E7A", fillOpacity: 0.9})
        .on("click", () => Lib.view(d.items, index.get(p[0]) || 0)).addTo(state.layer);
    }
    for (const b of d.places){
      if (b.away) all.push([b.lat, b.lon]);
      const s = b.n < 10 ? 32 : b.n < 100 ? 40 : 50;
      const m = L.marker([b.lat, b.lon], {icon: L.divIcon({className: "", iconSize: [s, s],
        html: '<div class="bub" style="width:' + s + "px;height:" + s + 'px">' + num(b.n) + "</div>"})});
      // an element, not a string: labels come from file names
      m.bindTooltip(h("span", null, MapView.words(b.label) + ": " + plural(b.n, "photo", "photos") + " placed by name (approximate)"));
      m.on("click", () => Lib.view(d.items, Math.max(0, d.items.findIndex(it => it.label.toLowerCase() === b.label.toLowerCase()))));
      m.addTo(state.layer);
    }
    if (all.length) state.map.fitBounds(L.latLngBounds(all).pad(0.25), {maxZoom: 12});
    else state.map.setView([d.trip.lat, d.trip.lon], 8);
  }

  /* ---------- homes ---------- */
  async function saveHomes(homes){
    const r = await api("/api/trips/homes", {homes});
    if (!r.ok){ alert("That could not be saved."); return; }
    state.homes = r.homes;
    drawHomes();
    if (state.after) state.after(r.homes);
    if (!$("p-trips").hidden){ showList(); load(); }
  }
  function addHome(){
    MapView.choose({title: "Where is home?", query: ""},
      pick => saveHomes(state.homes.concat([{lat: pick.lat, lon: pick.lon, name: pick.name || ""}])));
  }
  function drawHomes(){
    const homes = state.homes;
    $("hd-list").replaceChildren(...(homes.length ? homes.map((hm, i) => h("div", {class: "pl-row"},
      h("div", {class: "lab"}, homeName(hm), h("small", null, !hm.name ? "Chosen on the map" : hm.name.includes(",") ? hm.name : spot(hm))),
      h("button", {type: "button", class: "btn", onclick: () => saveHomes(homes.filter((_, j) => j !== i))}, "Remove")))
      : [h("p", {class: "small"}, "No home chosen yet.")]));
    $("hd-add").disabled = homes.length >= 10;
  }
  /* the Home dialog; after(homes) is called on every change (the Settings page uses it) */
  async function editHomes(after){
    wire();
    state.after = after || null;
    state.homes = (await api("/api/settings")).homes;
    drawHomes();
    $("homedlg").showModal();
  }

  /* ---------- wiring ---------- */
  function wire(){
    if (state.wired) return;
    state.wired = true;
    $("tr-back").addEventListener("click", () => { showList(); load(); });
    $("tr-homes").addEventListener("click", () => editHomes(null));
    $("tr-hidden").addEventListener("change", e => { state.showHidden = e.target.checked; render(); });
    $("hd-add").addEventListener("click", addHome);
    $("hd-close").addEventListener("click", () => $("homedlg").close());
  }
  function open(){
    wire();
    if (state.one) openTrip(state.one.trip.start);        // back from the viewer's "Show on map": the same trip
    else load();
  }
  return {open, editHomes, homesText};
})();
