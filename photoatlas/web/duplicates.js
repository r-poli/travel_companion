/* Duplicates: exact copies (the app proposes which one to keep) and look-alikes (you choose).
   Nothing is deleted here directly: every Delete goes through the same pop-up as in the Library (Lib.del).
   Uses $, h, num, size, when, pct and api from index.html, and Lib.tile, Lib.view, Lib.del, Lib.dateText. */
"use strict";
const Dups = (() => {
  const state = {open: false, timer: null, data: null, wired: false, refused: "",
                 keep: new Map(),          // exact copies: the group's key -> the copy the user chose to keep instead
                 drop: new Set()};         // look-alikes: the photos ticked for deleting
  const plural = (n, one, many) => num(n) + " " + (n === 1 ? one : many);
  const key = g => g.map(m => m.id).sort((a, b) => a - b).join("-");
  const running = () => !!state.data && state.data.job.state === "running";

  async function load(){
    clearTimeout(state.timer);
    if (!state.open) return;
    const was = running();
    try { state.data = await api("/api/duplicates"); }
    catch (e) { return; }                                  // the app was closed; keep the last view
    top();
    if (!running() || !was) groups();                      // while a search runs only the progress moves
    if (running()) state.timer = setTimeout(load, 1000);
  }

  /* ---------- the card at the top: what this is, the search, its progress ---------- */
  function top(){
    const d = state.data, j = d.job, el = $("du-top");
    el.replaceChildren(h("p", null, "Finds photos that are on the drive more than once. ", h("b", null, "Exact copies"),
      " are the same file twice. ", h("b", null, "Look-alikes"), " are the same picture saved again, for example smaller or sent through a chat app. "
      + "Nothing is deleted until you choose it and confirm it in a pop-up."));
    if (j.state === "running"){
      const text = j.stage === "looks" ? "Looking at the photos: " + num(j.done) + " of " + num(j.total)
                                       : "Comparing files of the same size: " + num(j.done) + " of " + num(j.total);
      el.append(h("p", {style: "margin-top:10px"}, text),
        h("div", {class: "progress" + (j.total ? "" : " busy")}, h("i", {style: "width:" + (j.total ? pct(j.done, j.total) : 30) + "%"})),
        h("div", {class: "row"}, h("button", {type: "button", class: "btn", onclick: async () => { await api("/api/duplicates/cancel", {}); load(); }}, "Stop"),
          h("span", {class: "small"}, "Safe to stop: what was compared is kept, and the next search carries on from there. The results appear when it ends.")));
      return;
    }
    const todo = d.waiting.copies + d.waiting.looks;
    if (j.state === "error" && j.message) el.append(h("p", {class: "note bad", style: "margin-top:10px"}, j.message));
    if (state.refused) el.append(h("p", {class: "note bad", style: "margin-top:10px"}, state.refused));
    const said = !d.connected ? "Plug in the main drive to look for duplicates."
      : !d.looked && todo ? "The first search reads every photo once. On a big archive that takes a long time (hours over USB); you can stop it and carry on another day."
      : todo ? plural(todo, "photo has", "photos have") + " not been compared yet" + (j.state === "cancelled" ? " (the search was stopped)." : ".")
      : d.looked ? "Every photo has been compared. Last search: " + when(d.looked) + "." : "";
    el.append(h("div", {class: "row", style: "margin-top:12px"},
      h("button", {type: "button", class: "btn primary", disabled: !d.connected, onclick: start}, d.looked || !todo ? "Look again" : "Look for duplicates"),
      h("span", {class: "small"}, said)));
    if (!d.pictures) el.append(h("p", {class: "small", style: "margin-top:8px"}, "Look-alikes cannot be searched on this PC (the picture library is not installed); exact copies can."));
  }
  async function start(){
    const r = await api("/api/duplicates/start", {});
    state.refused = r.ok ? "" : (r.error || "The search could not start.");
    load();
  }

  /* ---------- one photo of a group ---------- */
  function cell(m, items, i, cls, under){
    return h("div", {class: "dcell " + cls},
      Lib.tile(m, () => Lib.view(items, i)),
      h("div", {class: "nm"}, m.name),
      h("div", {class: "nm"}, (m.folder || "the top folder") + " · " + size(m.size)
        + (m.twins ? " · with " + plural(m.twins, "attached file", "attached files") : "")),
      under);
  }
  const day = g => Lib.dateText((g.find(m => m.date) || {}).date || "");

  /* ---------- deleting, always through the pop-up ---------- */
  async function remove(pairs){                            // pairs: [[id to delete, id kept in its place], ...]
    if (!pairs.length) return;
    const max = state.data.max;
    if (pairs.length > max){
      alert("That is more than " + num(max) + " at once. The first " + num(max) + " are next; press the button again for the rest.");
      pairs = pairs.slice(0, max);
    }
    const r = await Lib.del(pairs.map(p => p[0]), null, Object.fromEntries(pairs));
    if (r){ for (const id of r.ids) state.drop.delete(id); }
    load();
  }

  /* ---------- the two lists ---------- */
  function groups(){
    const d = state.data;
    if (running()){                                        // the lists come back when the search has ended
      for (const id of ["du-exact", "du-similar", "du-none"]) $(id).hidden = true;
      return;
    }
    exact($("du-exact"), d.exact, !d.connected);
    similar($("du-similar"), d.similar, !d.connected);
    $("du-none").hidden = d.exact.total > 0 || d.similar.total > 0 || !d.looked;
  }
  function exact(el, x, off){
    el.hidden = !x.total;
    if (el.hidden) return el.replaceChildren();
    const kept = g => { const k = state.keep.get(key(g)); return g.some(m => m.id === k) ? k : g.find(m => m.keep).id; };
    const pairsOf = g => { const k = kept(g); return g.filter(m => m.id !== k).map(m => [m.id, k]); };
    el.replaceChildren(h("h2", null, "Exact copies"),
      h("div", {class: "row"},
        h("p", {style: "flex:1;min-width:260px"}, plural(x.total, "photo is", "photos are") + " on the drive more than once: "
          + plural(x.extra, "extra copy", "extra copies") + ", " + size(x.bytes) + ". The app keeps the copy with the green frame; click ",
          h("b", null, "Keep this one"), " under another copy to keep that one instead. The files are identical, so nothing is lost either way."),
        h("button", {type: "button", class: "btn danger", disabled: off, onclick: () => remove(x.groups.flatMap(pairsOf))},
          "Delete all " + plural(x.extra, "extra copy", "extra copies") + "…")));
    for (const g of x.groups){
      const k = kept(g);
      el.append(h("div", {class: "dgroup"},
        h("div", {class: "dhead"}, h("b", null, day(g)), h("span", {class: "small"}, plural(g.length, "copy", "copies")), h("span", {class: "spacer"}),
          h("button", {type: "button", class: "btn", disabled: off, onclick: () => remove(pairsOf(g))},
            g.length === 2 ? "Delete the other copy…" : "Delete the other " + num(g.length - 1) + " copies…")),
        h("div", {class: "drow"}, g.map((m, i) => cell(m, g, i, m.id === k ? "keep" : "drop",
          m.id === k ? h("span", {class: "tag"}, "Keep")
                     : h("button", {type: "button", class: "btn mini", onclick: () => { state.keep.set(key(g), m.id); groups(); }}, "Keep this one"))))));
    }
    if (x.total > x.groups.length) el.append(h("p", {class: "small", style: "margin-top:10px"},
      "Showing the first " + num(x.groups.length) + " of " + num(x.total) + ". The rest appear as these are cleared."));
  }
  function similar(el, s, off){
    el.hidden = !s.total;
    if (el.hidden) return el.replaceChildren();
    const ticked = g => g.filter(m => state.drop.has(m.id));
    const pairsOf = g => { const stay = g.find(m => !state.drop.has(m.id)); return stay ? ticked(g).map(m => [m.id, stay.id]) : []; };
    const all = s.groups.flatMap(pairsOf);
    el.replaceChildren(h("h2", null, "Look-alikes"),
      h("div", {class: "row"},
        h("p", {style: "flex:1;min-width:260px"}, plural(s.total, "group of photos looks", "groups of photos look")
          + " the same. They can be one picture in two sizes, or two shots taken a moment apart, so look before you delete: click a photo to see it large. "
          + "Nothing is chosen for you. The biggest file comes first; it is usually the original."),
        h("button", {type: "button", class: "btn danger", disabled: off || !all.length, onclick: () => remove(all)},
          all.length ? "Delete the " + num(all.length) + " ticked…" : "Delete the ticked…")));
    for (const g of s.groups){
      const n = ticked(g).length;
      el.append(h("div", {class: "dgroup"},
        h("div", {class: "dhead"}, h("b", null, day(g)), h("span", {class: "small"}, plural(g.length, "photo", "photos")), h("span", {class: "spacer"}),
          h("button", {type: "button", class: "btn", onclick: () => skip(g)}, "These are different photos"),
          h("button", {type: "button", class: "btn", disabled: off || !n, onclick: () => remove(pairsOf(g))}, n ? "Delete the " + num(n) + " ticked…" : "Delete the ticked…")),
        h("div", {class: "drow"}, g.map((m, i) => cell(m, g, i, state.drop.has(m.id) ? "drop" : "",
          h("label", null, h("input", {type: "checkbox", checked: state.drop.has(m.id), onchange: e => tick(g, m, e.target)}), " Delete"))))));
    }
    if (s.total > s.groups.length) el.append(h("p", {class: "small", style: "margin-top:10px"},
      "Showing the first " + num(s.groups.length) + " of " + num(s.total) + ". The rest appear as these are dealt with."));
  }
  function tick(g, m, box){
    if (box.checked && g.every(o => o.id === m.id || state.drop.has(o.id))){
      box.checked = false;                                 // never the last photo of a group
      alert("Keep at least one photo of each group. If you want none of them, delete the last one in the Library.");
      return;
    }
    if (box.checked) state.drop.add(m.id); else state.drop.delete(m.id);
    groups();
  }
  async function skip(g){
    await api("/api/duplicates/skip", {ids: g.map(m => m.id)});
    for (const m of g) state.drop.delete(m.id);
    load();
  }

  function wire(){
    // a photo deleted or marked in the viewer: show the lists as they are now
    new MutationObserver(() => { if ($("viewer").hidden && state.open) load(); })
      .observe($("viewer"), {attributes: true, attributeFilter: ["hidden"]});
    state.wired = true;
  }
  function open(){
    if (!state.wired) wire();
    state.open = true;
    state.refused = "";
    load();
  }
  function close(){ state.open = false; clearTimeout(state.timer); }
  return {open, close};
})();
