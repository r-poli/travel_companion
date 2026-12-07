/* Library: a timeline of every photo, newest month first, and a full-screen viewer.
   Uses $, h, num, size and api from index.html. Only the months near the screen hold tiles,
   so the page stays light with tens of thousands of photos. */
"use strict";
const Lib = (() => {
  const GAP = 4, HEAD = 44, FOOT = 12, MIN_TILE = 150;
  const PICTURES = new Set(["jpg", "jpeg", "png", "heic", "tif", "tiff"]);
  const state = {place: "", source: "", q: "", kind: "", mark: "", sort: "", months: [], sections: [], cols: 0, tile: 0, items: new Map(),
                 wired: false, open: false, build: 0, thumbTimer: null, typing: null, marks: {fav: 0, best: 0}, stale: false,
                 select: false, picked: new Map(), anchor: null};
  const MAX_PICK = 500;                                  // photos marked or deleted in one go
  let observer = null;

  /* ---------- words ---------- */
  function monthName(m){
    if (!m) return "No date";
    return new Date(+m.slice(0, 4), +m.slice(5, 7) - 1, 1).toLocaleDateString("en-GB", {month: "long", year: "numeric"});
  }
  function dateText(d){
    if (!d) return "No date";
    if (d.length === 7) return monthName(d);
    const day = new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))
      .toLocaleDateString("en-GB", {day: "numeric", month: "short", year: "numeric"});
    return d.length > 10 ? day + ", " + d.slice(11, 16) : day;
  }
  const query = extra => new URLSearchParams(Object.assign({place: state.place, source: state.source, q: state.q, kind: state.kind, mark: state.mark, sort: state.sort}, extra || {})).toString();
  /* sorted by size the timeline is in steps of tiles, not months: a step is named by its biggest and smallest file */
  const stepName = m => size(m.big) + (size(m.small) !== size(m.big) ? " to " + size(m.small) : "");
  const version = it => it.mtime + "-" + it.size;

  /* ---------- timeline ---------- */
  /* stay: keep the place the timeline is scrolled to, and the selection (after a mark or a delete) */
  async function reload(stay){
    const build = ++state.build, top = stay ? $("lib-tl").scrollTop : 0;
    const r = await api("/api/library/months?" + query());
    if (build !== state.build) return;
    if (!stay) unpick();                                 // other filters: what was selected may no longer be shown
    state.months = r.months;
    state.items.clear();
    const sel = $("lib-source"), keep = state.source;
    sel.replaceChildren(h("option", {value: ""}, "All devices"),
      ...r.sources.map(s => h("option", {value: s.source}, s.source + " (" + num(s.n) + ")")));
    sel.value = keep;
    $("lib-count").textContent = num(r.total) + (r.total === 1 ? " item" : " items") + (r.bytes != null && r.total ? ", " + size(r.bytes) : "");
    state.sorted = !!r.months.length && r.months[0].big != null;   // what the list on screen is: steps by size, or months
    state.marks = r.marks; state.stale = false;
    markCounts();
    render(top);
  }
  /* the Show list says how many photos carry each mark */
  function markCounts(){
    const opts = $("lib-mark").options;
    opts[1].textContent = "Favourites (" + num(state.marks.fav) + ")";
    opts[2].textContent = "Best photos (" + num(state.marks.best) + ")";
  }
  function render(top){
    const tl = $("lib-tl"), empty = $("lib-empty");
    observer.disconnect();
    tl.replaceChildren();
    const none = !state.months.length;
    tl.hidden = none; $("lib-months").hidden = none; empty.hidden = !none;
    if (none){
      empty.textContent = state.q ? "Nothing found for “" + state.q + "”. Try a place, a year, a month, a device or part of a file name."
        : state.mark && !(state.place || state.source || state.kind) ? (state.mark === "fav"
            ? "No Favourites yet. Open a photo and press Favourite (or the F key)."
            : "No Best photos yet. Open a photo and press Best photo (or the B key).")
        : state.place || state.source || state.kind || state.mark ? "No photos match these filters."
        : "Nothing here yet. Go to Home and scan the archive first.";
      state.sections = [];
      return;
    }
    state.sections = state.months.map(m => {
      const sec = h("section", {class: "msec"}, h("h3", null, state.sorted ? stepName(m) : monthName(m.month), h("span", null, num(m.n))), h("div", {class: "tiles"}));
      sec._m = m; sec._on = false;
      tl.append(sec);
      observer.observe(sec);
      return sec;
    });
    state.cols = 0;
    layout();
    sideList();
    tl.scrollTop = top || 0;
  }
  function layout(){
    const tl = $("lib-tl"), width = tl.clientWidth - 24;
    if (width <= 0) return;
    const cols = Math.max(2, Math.floor((width + GAP) / (MIN_TILE + GAP)));
    const tile = Math.floor((width - GAP * (cols - 1)) / cols);
    if (cols === state.cols && tile === state.tile) return;
    state.cols = cols; state.tile = tile;
    tl.style.setProperty("--cols", cols);
    tl.style.setProperty("--tile", tile + "px");
    for (const sec of state.sections){
      const rows = Math.ceil(sec._m.n / cols);
      sec.style.height = (HEAD + rows * tile + (rows - 1) * GAP + FOOT) + "px";
    }
  }
  function monthItems(month){
    if (!state.items.has(month))
      state.items.set(month, api("/api/library/items?" + query({month})).then(r => r.items));
    return state.items.get(month);
  }
  async function fill(sec){
    if (sec._on) return;
    sec._on = true;
    const items = await monthItems(sec._m.month);
    if (!sec._on || !sec.isConnected) return;
    const frag = document.createDocumentFragment();
    items.forEach((it, i) => {
      const b = tile(it, e => state.select ? choose(e, sec._m.month, i, items) : viewMonth(sec._m.month, i));
      if (state.picked.has(it.id)) setSel(b, true);
      frag.append(b);
    });
    sec.lastChild.replaceChildren(frag);
  }

  /* ---------- choosing several photos (Select), to mark or delete them together ---------- */
  function setSel(b, on){
    b.classList.toggle("sel", on);
    const tick = b.querySelector(".tick");
    if (on && !tick) b.append(h("span", {class: "tick", "aria-hidden": "true"}, "✓"));
    if (!on && tick) tick.remove();
  }
  function pick(it, on){
    if (on && !state.picked.has(it.id) && state.picked.size >= MAX_PICK) return false;
    if (on) state.picked.set(it.id, it); else state.picked.delete(it.id);
    for (const b of $("lib-tl").querySelectorAll('.t[data-id="' + it.id + '"]')) setSel(b, on);
    return true;
  }
  function choose(e, month, i, items){
    let room = true;
    if (e.shiftKey && state.anchor && state.anchor.month === month){   // from the last click to this one
      for (let k = Math.min(state.anchor.i, i); k <= Math.max(state.anchor.i, i) && room; k++) room = pick(items[k], true);
    } else room = pick(items[i], !state.picked.has(items[i].id));
    if (!room) alert("At most " + num(MAX_PICK) + " photos at a time.");
    state.anchor = {month, i};
    selBar();
  }
  function selBar(){
    const n = state.picked.size;
    $("lib-sel").hidden = !state.select;
    $("lib-select").setAttribute("aria-pressed", String(state.select));
    $("sel-n").textContent = n ? num(n) + " selected" : "Click the photos you want";
    for (const id of ["sel-fav", "sel-best", "sel-export", "sel-del", "sel-clear"]) $(id).disabled = !n;
  }
  function unpick(){
    state.picked.clear(); state.anchor = null;
    for (const b of $("lib-tl").querySelectorAll(".t.sel")) setSel(b, false);
    selBar();
  }
  /* the heart or the star for everything selected; taken away when every one of them has it already */
  async function markPicked(which){
    const items = [...state.picked.values()], on = !items.every(it => it[which]);
    const r = await api("/api/library/mark", {ids: items.map(it => it.id), [which]: on});
    if (!r.ok){ alert("That could not be saved."); return; }
    unpick();
    reload(true);
  }
  async function deletePicked(){
    const r = await Del.ask([...state.picked.keys()]);
    if (!r) return;
    unpick();
    reload(true);
  }

  /* ---------- export for phone: the original files of chosen photos, copied into a folder ---------- */
  const Exp = (() => {
    let wired = false, timer = null, what = "", last = null, asked = 0;
    const el = id => $("ex-" + id);
    const plural = (n, one, many) => num(n) + " " + (n === 1 ? one : many);
    const chosen = () => what === "sel" ? {ids: [...state.picked.keys()]} : {mark: what};
    function wire(){
      el("close").addEventListener("click", () => { clearTimeout(timer); $("exdlg").close(); });
      $("exdlg").addEventListener("close", () => clearTimeout(timer));
      el("go").addEventListener("click", go);
      el("attached").addEventListener("change", sum);
      wired = true;
    }
    /* the three things that can be exported; one that has no photos cannot be chosen */
    function choices(){
      const n = {sel: state.picked.size, fav: state.marks.fav, best: state.marks.best};
      const text = {sel: n.sel ? "The " + plural(n.sel, "photo", "photos") + " you selected" : "Photos you select (press Select in the Library first)",
                    fav: "All Favourites (" + num(n.fav) + ")", best: "All Best photos (" + num(n.best) + ")"};
      if (!n[what]) what = n.sel ? "sel" : state.mark && n[state.mark] ? state.mark : n.fav ? "fav" : n.best ? "best" : "";
      el("what").replaceChildren(...["sel", "fav", "best"].map(k => h("label", {class: n[k] ? "" : "off"},
        h("input", {type: "radio", name: "ex-what", value: k, checked: k === what, disabled: !n[k],
                    onchange: () => { what = k; sum(); }}), text[k])));
    }
    /* how much would be copied */
    async function sum(){
      const mine = ++asked;
      el("go").disabled = true;
      if (!what){ el("sum").textContent = "Nothing to export yet: give some photos a heart or a star, or select some."; return; }
      let p;
      try { p = await api("/api/export/plan", Object.assign({attached: el("attached").checked}, chosen())); }
      catch (e) { return; }
      if (mine !== asked) return;
      el("sum").textContent = plural(p.files, "file", "files") + ", " + size(p.bytes) + "."
        + (p.files > p.photos ? " That counts the RAW files and clips." : "");
      el("go").disabled = !p.files || (last && last.job.state === "running");
    }
    /* the running export, or what the last one did */
    function show(d){
      last = d;
      const j = d.job, run = j.state === "running", r = j.result;
      el("go").hidden = run;
      if (run) for (const i of el("what").querySelectorAll("input")) i.disabled = true;
      el("folder").disabled = el("attached").disabled = run;
      el("prog").hidden = !run;
      if (run) el("prog").replaceChildren(
        h("p", null, "Copying " + num(Math.min(j.done + 1, j.total)) + " of " + num(j.total) + " · " + size(j.bytes_done) + " of " + size(j.bytes_total)),
        h("div", {class: "progress" + (j.total ? "" : " busy")}, h("i", {style: "width:" + (j.bytes_total ? pct(j.bytes_done, j.bytes_total) : 30) + "%"})),
        h("div", {class: "row"}, h("button", {type: "button", class: "btn", onclick: () => api("/api/export/cancel", {})}, "Stop"),
          h("span", {class: "small"}, "Safe to stop: what was copied stays in the folder.")));
      el("done").hidden = run || !r;
      if (!run && r){
        const parts = [r.status === "cancelled" ? "Stopped." : r.status === "done" ? "" : (r.message || "The export stopped.")];
        parts.push(r.copied ? plural(r.copied, "file", "files") + " (" + size(r.bytes) + ") copied into " + r.folder + "." : "Nothing new was copied into " + r.folder + ".");
        if (r.already) parts.push(plural(r.already, "was", "were") + " already there.");
        if (r.failed_n) parts.push(plural(r.failed_n, "file", "files") + " could not be copied: " + r.failed.join(", ") + (r.failed_n > r.failed.length ? " and others" : "") + ".");
        el("done").textContent = parts.filter(Boolean).join(" ");
        el("done").className = r.status === "done" && !r.failed_n ? "" : "err";
      }
    }
    async function poll(){
      clearTimeout(timer);
      let d;
      try { d = await api("/api/export"); } catch (e) { return; }
      const was = last && last.job.state === "running";
      show(d);
      if (d.job.state === "running") timer = setTimeout(poll, 700);
      else if (was){ choices(); sum(); }
    }
    async function go(){
      el("err").hidden = true;
      el("done").hidden = true;
      el("go").disabled = true;
      let r;
      try { r = await api("/api/export/start", Object.assign({folder: el("folder").value, attached: el("attached").checked}, chosen())); }
      catch (e) { r = {ok: false, error: "The app did not answer. Nothing was copied."}; }
      if (!r.ok){
        el("err").textContent = r.error || "The export could not start.";
        el("err").hidden = false;
        el("go").disabled = false;
        return;
      }
      el("folder").value = r.folder;
      poll();
    }
    async function open(){
      if (!wired) wire();
      const d = await api("/api/export");
      if (!el("folder").value) el("folder").value = d.folder || "";
      el("err").hidden = true;
      if (state.picked.size) what = "sel";                 // photos are selected: that is what is meant
      choices();
      if (d.job.state !== "running") d.job.result = null;  // an earlier export's result is not this one's
      show(d);
      $("exdlg").showModal();
      sum();
      if (d.job.state === "running") poll();
    }
    return {open};
  })();

  /* ---------- deleting: always through this pop-up, which says what goes and how final it is ---------- */
  const Del = (() => {
    let wired = false, settle = null, now = null;
    const el = id => $("dd-" + id);
    function close(result){
      $("deldlg").close();
      const done = settle;
      settle = null; now = null;
      if (done) done(result);
    }
    function wire(){
      el("cancel").addEventListener("click", () => close(null));
      $("deldlg").addEventListener("cancel", e => { e.preventDefault(); if (now && !now.busy) close(null); });   // Esc
      el("go").addEventListener("click", go);
      wired = true;
    }
    async function go(){
      const c = now;
      if (!c || c.busy) return;
      c.busy = true;
      el("go").disabled = el("cancel").disabled = true;
      el("go").textContent = "Deleting…";
      el("err").hidden = true;
      if (c.before){ c.before(); await new Promise(r => setTimeout(r, 400)); }   // let go of a video that is playing
      let r;
      try { r = await api("/api/delete", c.keep ? {ids: c.ids, token: c.plan.token, keep: c.keep} : {ids: c.ids, token: c.plan.token}); }
      catch (e) { r = {ok: false, error: "The app did not answer. Nothing was deleted."}; }
      c.busy = false;
      el("cancel").disabled = false;
      el("go").textContent = "Delete";
      if (!r.ok){                                          // nothing was deleted: say why, and leave only Cancel
        el("err").textContent = r.error || "Nothing was deleted.";
        el("err").hidden = false;
        return;
      }
      close(r);
      for (const id of r.ids) for (const b of document.querySelectorAll('.t[data-id="' + id + '"]')) b.remove();
      state.stale = true;
      if (r.failed.length) alert(num(r.failed.length) + " could not be deleted: " + r.failed.slice(0, 5).join(", ")
        + (r.failed.length > 5 ? " and others" : "") + ". Check that the drive is connected, scan the archive on Home, and try again.");
    }
    /* ids: the photos to delete; before: called once the user has said yes -> what was deleted, or null.
       keep (the Duplicates page): {id of a copy: id of the photo kept in its place} */
    async function ask(ids, before, keep){
      if (!wired) wire();
      const plan = await api("/api/delete/plan", keep ? {ids, keep} : {ids});
      if (!plan.ok){ alert(plan.error || "These photos cannot be deleted."); return null; }
      const items = plan.items, one = items.length === 1, it = one ? "it" : "them";
      now = {ids: items.map(i => i.id), plan, before, keep, busy: false};
      el("title").textContent = keep ? (one ? "Delete this duplicate?" : "Delete these " + num(items.length) + " duplicates?")
                                : one ? "Delete this " + (items[0].kind === "video" ? "video" : "photo") + "?"
                                    : "Delete these " + num(items.length) + " photos and videos?";
      const rows = items.slice(0, 6).map(i => h("li", null, i.name + " (" + size(i.size) + ")",
        i.keep ? h("small", null, "You keep: " + i.keep.name) : null,
        i.attached.length ? h("small", null, "Goes with it: " + i.attached.map(a => a.name).join(", ")) : null));
      if (items.length > 6) rows.push(h("li", null, "and " + num(items.length - 6) + " more"));
      el("list").replaceChildren(...rows);
      const extra = plan.files - items.length;
      const total = one && !extra ? "" : " " + num(plan.files) + " files in all, " + size(plan.bytes)
        + (extra ? ", counting the RAW files, clips and edit files that belong to " + (one ? "this photo" : "these photos") : "") + ".";
      el("how").className = plan.connected && !plan.bin ? "final" : "";
      el("how").textContent = !plan.connected ? "The main drive is not connected. Plug it in to delete photos."
        : plan.bin ? (one ? "It goes" : "They go") + " to the Windows Recycle Bin. You can get " + it + " back from there until the bin is emptied." + total
        : "This drive has no Recycle Bin: " + (one ? "it is" : "they are") + " removed for good and cannot be brought back." + total;
      el("more").textContent = (keep ? "A heart or a star on " + it + " moves to the photo you keep. " : "")
        + (!plan.mirror ? "" : keep ? "The copy on the second drive is removed at a Back up now, once the photo you keep is there too. "
                                    : "The copy on the second drive is removed at the next Back up now. ")
        + "An iPhone backup will not bring " + it + " back. Nothing is deleted on the iPhone itself.";
      el("err").hidden = true;
      el("go").textContent = "Delete";
      el("go").disabled = !plan.connected;
      el("cancel").disabled = false;
      $("deldlg").showModal();
      el("cancel").focus();                                // Enter cancels: deleting takes a deliberate click
      return new Promise(resolve => { settle = resolve; });
    }
    return {ask};
  })();
  function clear(sec){
    if (!sec._on) return;
    sec._on = false;
    sec.lastChild.replaceChildren();
  }
  function placeholder(it){
    const what = it.kind === "video" ? "Video" : PICTURES.has(it.ext) ? "No preview" : it.ext.toUpperCase() + " file";
    return h("span", {class: "lbl"}, h("b", null, what), it.name);
  }
  /* "0:42", "1:05:09" */
  function length(seconds){
    const s = Math.max(1, Math.round(seconds)), m = Math.floor(s / 60) % 60, hrs = Math.floor(s / 3600);
    return (hrs ? hrs + ":" + String(m).padStart(2, "0") : m) + ":" + String(s % 60).padStart(2, "0");
  }
  /* one square of the timeline; also used by the Trips page */
  function tile(it, click){
    const video = it.kind === "video";
    const b = h("button", {type: "button", class: "t" + (video ? " vid" : "") + (it.placed ? " geo" : ""), "data-id": it.id, title: it.name});
    const thumb = () => {
      const img = h("img", {loading: "lazy", decoding: "async", alt: "", src: "/thumb/" + it.id + "?v=" + version(it)});
      img.addEventListener("error", () => {
        const hold = placeholder(it);
        img.replaceWith(hold);
        // no picture of this video yet: take one from the video itself, when this window can play it
        if (video) Frames.want(it, b, () => hold.replaceWith(thumb()));
      });
      return img;
    };
    if (video || PICTURES.has(it.ext)) b.append(thumb()); else b.append(placeholder(it));
    if (video && it.duration) b.append(h("span", {class: "dur"}, length(it.duration)));
    if (it.live) b.append(h("span", {class: "live"}, "LIVE"));
    if (it.weight != null) b.append(h("span", {class: "sz"}, size(it.weight)));   // sorted by size: say how big
    badges(b, it);
    b.addEventListener("click", click);
    return b;
  }
  /* the heart and the star in a tile's corner; called again when a mark changes */
  function badges(b, it){
    const old = b.querySelector(".marks");
    if (old) old.remove();
    if (it.fav || it.best) b.append(h("span", {class: "marks", "aria-hidden": "true"},
      it.fav ? h("span", {class: "fav"}, "♥") : null, it.best ? h("span", {class: "best"}, "★") : null));
    b.setAttribute("aria-label", it.name + (it.kind === "video" ? ", video" : it.live ? ", Live Photo" : "")
      + (it.fav ? ", Favourite" : "") + (it.best ? ", Best photo" : ""));
  }

  /* pictures for video tiles: load the video unseen, take one frame, and give it to the app to keep */
  const Frames = (() => {
    const KEY = "photoatlas-no-frame";
    let failed, busy = false;
    const queue = [];
    function known(){
      if (!failed){ try { failed = new Set(JSON.parse(localStorage.getItem(KEY) || "[]")); } catch (e) { failed = new Set(); } }
      return failed;
    }
    function want(it, el, done){
      const key = it.id + "-" + version(it);
      if (known().has(key) || queue.length > 400) return;  // tried before and this window cannot play it
      queue.push({it, el, done, key});
      next();
    }
    async function next(){
      if (busy) return;
      busy = true;
      while (queue.length){
        const job = queue.shift();
        if (!job.el.isConnected) continue;                 // that month has left the screen
        const src = "/video/" + job.it.id + "?v=" + version(job.it);
        try {
          const there = await fetch(src, {headers: {Range: "bytes=0-0"}});
          if (!there.ok) continue;                         // the drive is unplugged: try again another time
          const jpeg = await grab(src);
          const r = await api("/api/thumbs/frame", {id: job.it.id, jpeg});
          if (!r.ok) throw new Error("not kept");
          if (job.el.isConnected) job.done();
        } catch (e) {
          known().add(job.key);
          try { localStorage.setItem(KEY, JSON.stringify([...failed].slice(-3000))); } catch (x) { /* storage is full: fine */ }
        }
      }
      busy = false;
    }
    function grab(src){
      return new Promise((resolve, reject) => {
        const v = document.createElement("video");
        let over = false;
        const end = (fn, value) => { if (over) return; over = true; clearTimeout(timer); v.removeAttribute("src"); v.load(); fn(value); };
        const timer = setTimeout(() => end(reject, new Error("too slow")), 20000);
        const shot = () => {
          try {
            const w = v.videoWidth, hgt = v.videoHeight;
            if (!w || !hgt) throw new Error("no picture");
            const scale = Math.min(1, 320 / Math.min(w, hgt));
            const c = h("canvas", {width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(hgt * scale))});
            c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
            const data = c.toDataURL("image/jpeg", 0.8).split(",")[1];
            end(resolve, data);
          } catch (e) { end(reject, e); }
        };
        v.muted = true; v.preload = "auto"; v.playsInline = true;
        v.addEventListener("error", () => end(reject, new Error("cannot play")));
        v.addEventListener("loadeddata", () => {
          const at = Math.min(1, (v.duration || 0) / 3);     // not the very first frame: it is often black
          if (at > 0.05) v.currentTime = at; else shot();
        });
        v.addEventListener("seeked", shot);
        v.src = src;
      });
    }
    return {want};
  })();
  function sideList(){
    const side = $("lib-months");
    side.replaceChildren();
    let year = null;
    if (state.sorted) side.append(h("div", {class: "yr"}, "Biggest first"));
    state.sections.forEach(sec => {
      const m = sec._m.month, y = m ? m.slice(0, 4) : "";
      if (!state.sorted && y !== year){ year = y; side.append(h("div", {class: "yr"}, y || "No date")); }
      const label = state.sorted ? size(sec._m.big)
        : m ? new Date(+y, +m.slice(5, 7) - 1, 1).toLocaleDateString("en-GB", {month: "long"}) : "Undated";
      const b = h("button", {type: "button"}, label, h("span", null, num(sec._m.n)));
      b.addEventListener("click", () => { $("lib-tl").scrollTop = sec.offsetTop; });
      sec._side = b;
      side.append(b);
    });
    mark();
  }
  let marked = null;
  function mark(){
    const top = $("lib-tl").scrollTop + 1, secs = state.sections;
    let lo = 0, hi = secs.length - 1;
    while (lo < hi){ const mid = (lo + hi + 1) >> 1; if (secs[mid].offsetTop <= top) lo = mid; else hi = mid - 1; }
    const side = secs[lo] && secs[lo]._side;
    if (side === marked) return;
    if (marked) marked.removeAttribute("aria-current");
    marked = side;
    if (side){ side.setAttribute("aria-current", "true"); side.scrollIntoView({block: "nearest"}); }
  }

  /* ---------- thumbnails banner ---------- */
  async function thumbs(){
    clearTimeout(state.thumbTimer);
    if (!state.open) return;
    let t;
    try { t = await api("/api/thumbs"); } catch (e) { return; }
    const bar = $("lib-thumbs"), job = t.job, post = path => async () => { const r = await api(path, {}); if (r.error) alert(r.error); thumbs(); };
    bar.replaceChildren();
    if (!t.pictures){
      bar.append(h("span", null, "Pictures cannot be shown because the Pillow package is not installed. Run Setup again."));
    } else if (job.state === "running"){
      bar.append(h("span", null, "Making thumbnails: " + num(job.done) + " of " + num(job.total)),
        h("div", {class: "progress"}, h("i", {style: "width:" + (job.total ? Math.round(100 * job.done / job.total) : 0) + "%"})),
        h("button", {type: "button", class: "btn", onclick: post("/api/thumbs/cancel")}, "Stop"));
    } else if (job.state === "error"){
      bar.append(h("span", null, "Thumbnails stopped: " + job.message));
    } else if (t.total && t.ready < t.total){
      bar.append(h("span", null, "Thumbnails are ready for " + num(t.ready) + " of " + num(t.total) + " photos. Make the rest now and the Library also works with the drive unplugged."),
        h("button", {type: "button", class: "btn", disabled: !t.connected, onclick: post("/api/thumbs/start")}, "Make all thumbnails"));
      if (!t.connected) bar.append(h("span", {class: "small"}, "Connect the archive drive first."));
    }
    if (t.pictures && !t.heic) bar.append(h("span", {class: "small"}, "HEIC photos cannot be shown until Setup has been run again."));
    bar.hidden = !bar.childNodes.length;
    layout();
    state.thumbTimer = setTimeout(thumbs, job.state === "running" ? 1500 : 20000);
  }

  /* ---------- wiring ---------- */
  function wire(){
    const tl = $("lib-tl");
    observer = new IntersectionObserver(entries => {
      for (const e of entries) e.isIntersecting ? fill(e.target) : clear(e.target);
    }, {root: tl, rootMargin: "700px 0px"});
    new ResizeObserver(layout).observe(tl);
    let pending = false;
    tl.addEventListener("scroll", () => { if (!pending){ pending = true; requestAnimationFrame(() => { pending = false; mark(); }); } }, {passive: true});
    $("lib-place").addEventListener("click", e => {
      const b = e.target.closest("button"); if (!b) return;
      state.place = b.dataset.place;
      for (const x of $("lib-place").children) x.setAttribute("aria-pressed", String(x === b));
      reload();
    });
    $("lib-source").addEventListener("change", e => { state.source = e.target.value; reload(); });
    $("lib-kind").addEventListener("change", e => { state.kind = e.target.value; reload(); });
    $("lib-mark").addEventListener("change", e => { state.mark = e.target.value; reload(); });
    $("lib-sort").addEventListener("change", e => { state.sort = e.target.value; reload(); });
    $("lib-select").addEventListener("click", () => { state.select = !state.select; if (state.select) selBar(); else unpick(); });
    $("sel-done").addEventListener("click", () => { state.select = false; unpick(); });
    $("sel-clear").addEventListener("click", unpick);
    $("sel-fav").addEventListener("click", () => markPicked("fav"));
    $("sel-best").addEventListener("click", () => markPicked("best"));
    $("sel-del").addEventListener("click", deletePicked);
    $("sel-export").addEventListener("click", () => Exp.open());
    $("lib-export").addEventListener("click", () => Exp.open());
    $("lib-q").addEventListener("input", e => {
      clearTimeout(state.typing);
      state.typing = setTimeout(() => { state.q = e.target.value.trim(); reload(); }, 300);
    });
  }
  /* from another page: show the Library with this search */
  function search(text){
    state.q = text;
    $("lib-q").value = text;
    go("library");
  }
  /* view: "" = the Library; "fav" or "best" = the Favourites or the Best photos tab (the same page, showing
     only that mark, without the Show list) */
  async function open(view){
    if (!state.wired){ wire(); state.wired = true; }
    state.open = true;
    state.view = view || "";
    $("lib-mark").closest("label").hidden = !!state.view;
    state.mark = state.view || $("lib-mark").value;
    await reload();
    thumbs();
  }
  function close(){ state.open = false; clearTimeout(state.thumbTimer); }

  /* ---------- viewer ---------- */
  const Viewer = (() => {
    const v = {i: 0, items: [], more: null, token: 0, info: false, wired: false, playing: null, outside: null,
               show: false, paused: false, timer: null, tipTimer: null, awake: null, ended: 0};
    const PACE = "photoatlas-pace";                        // seconds for each photo of the slideshow, remembered
    const el = id => $("v-" + id);
    /* items: a list of photos; more (optional): {has(d), get(d)} to carry on past either end of the list */
    function open(items, index, more){
      if (!v.wired){ wire(); v.wired = true; }
      v.items = items; v.i = index; v.more = more || null;
      $("viewer").hidden = false;
      el("close").focus();
      show();
    }
    function shut(){
      endShow();
      $("viewer").hidden = true; el("img").removeAttribute("src"); stop(); v.token++;
      if (state.stale && state.open) reload(true);       // a photo was deleted, or a mark changed in a list of marked photos
    }
    /* Delete: the pop-up asks first; then the viewer moves on to the next photo */
    async function del(){
      const it = v.items[v.i];
      let stopped = false;
      const r = await Del.ask([it.id], () => { stop(); stopped = true; });
      if ($("viewer").hidden || v.items[v.i] !== it) return;
      if (!r || !r.ids.includes(it.id)){ if (stopped) show(); return; }
      it.gone = true;
      if (!(await step(1)) && !(await step(-1))) shut();
    }
    /* the heart and the star: buttons in the viewer, kept in the catalog */
    function marks(it){
      el("fav").setAttribute("aria-pressed", String(!!it.fav));
      el("fav").textContent = (it.fav ? "♥" : "♡") + " Favourite";
      el("best").setAttribute("aria-pressed", String(!!it.best));
      el("best").textContent = (it.best ? "★" : "☆") + " Best photo";
    }
    async function mark(which){
      const it = v.items[v.i];
      const r = await api("/api/library/mark", {id: it.id, [which]: !it[which]});
      if (!r.ok){ alert("That could not be saved."); return; }
      state.marks.fav += r.fav - (it.fav || 0); state.marks.best += r.best - (it.best || 0);
      it.fav = r.fav; it.best = r.best;
      if (v.items[v.i] === it) marks(it);
      for (const b of document.querySelectorAll('.t[data-id="' + it.id + '"]')) badges(b, it);
      markCounts();
      if (state.mark || /favou?rit|preferiti|best|migliori/i.test(state.q)) state.stale = true;
    }
    /* ---- the slideshow: the photos one after the other by themselves, in the order of the list, full screen.
       A photo stays for the chosen seconds once it has loaded; a video plays to its end; a Live Photo is shown
       as a photo. It only looks: nothing is changed. ---- */
    const pace = () => (+el("pace").value || 5) * 1000;
    function tip(text, ms){
      clearTimeout(v.tipTimer);
      el("tip").textContent = text;
      el("tip").hidden = !text;
      if (text && ms) v.tipTimer = setTimeout(() => { el("tip").hidden = true; }, ms);
    }
    /* the next photo comes after this long; does nothing when no slideshow runs or it is paused */
    function wait(ms){
      clearTimeout(v.timer);
      if (v.show && !v.paused) v.timer = setTimeout(advance, ms);
    }
    async function advance(){
      if (!v.show || v.paused) return;
      if (!(await step(1))) endShow();                     // the last photo: the slideshow is over
    }
    function startShow(){
      if (v.show || $("viewer").hidden) return;
      v.show = true; v.paused = false;
      $("viewer").classList.add("show");
      try {                                                // full screen when the window allows it; otherwise as it is
        const asked = $("viewer").requestFullscreen();
        if (asked) asked.catch(() => {});
      } catch (e) { /* no full screen here */ }
      if (navigator.wakeLock)                              // keep the screen from going dark while it runs
        navigator.wakeLock.request("screen").then(lock => { if (v.show) v.awake = lock; else lock.release(); }).catch(() => {});
      tip("Slideshow: Space pauses, the arrow keys move, Esc or a click stops it.", 4000);
      show();                                              // start the clock with the photo that is on screen
    }
    function endShow(){
      if (!v.show) return;
      v.show = false; v.paused = false; v.ended = Date.now();
      clearTimeout(v.timer);
      $("viewer").classList.remove("show");
      tip("");
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      if (v.awake){ v.awake.release().catch(() => {}); v.awake = null; }
    }
    function pause(){
      const video = el("video");
      v.paused = !v.paused;
      if (v.paused){
        clearTimeout(v.timer);
        if (v.playing) video.pause();
        tip("Paused. Space carries on.");
      } else {
        tip("");
        if (v.playing && !video.ended) video.play().catch(() => {});
        else wait(pace());
      }
    }

    /* the player: a video, or the clip of a Live Photo */
    function stop(){
      const video = el("video");
      video.pause();
      if (video.hasAttribute("src")){ video.removeAttribute("src"); video.load(); }
      video.hidden = true;
      v.playing = null;
    }
    function play(it, clip){
      const video = el("video"), token = v.token;
      stop();
      v.playing = {id: it.id, clip};
      el("note").hidden = true;
      el("img").hidden = true;
      video.hidden = false;
      const src = (clip ? "/clip/" : "/video/") + it.id + "?v=" + version(it);
      video.onerror = async () => {
        if (token !== v.token) return;
        stop();
        let there = false;                                 // is the file there at all, or is the drive unplugged?
        try { there = (await fetch(src, {headers: {Range: "bytes=0-0"}})).ok; } catch (e) { /* the app is not answering */ }
        if (token !== v.token) return;
        if (!there){ endShow(); message("This video could not be opened. Check that the archive drive is connected."); }
        else {
          message(clip ? "Windows cannot play this Live Photo's clip inside the app." : "Windows cannot play this video inside the app. This is common for iPhone videos (HEVC) on a PC without the HEVC video extension.",
                  {id: it.id, clip});
          wait(2500);                                      // a slideshow passes it over
        }
      };
      video.onended = () => {
        if (token !== v.token) return;
        if (clip){ stop(); el("img").hidden = false; }
        else advance();                                    // a slideshow carries on when the video is over
      };
      video.src = src;
      video.play().catch(() => { /* the play button is there */ });
    }
    /* -> false when there is nothing further that way. Photos deleted a moment ago are passed over. */
    async function step(d){
      let items = v.items, i = v.i + d;
      for (;;){
        while (i >= 0 && i < items.length && items[i].gone) i += d;
        if (i >= 0 && i < items.length) break;
        if (!v.more || !v.more.has(d)) return false;
        const next = await v.more.get(d);
        if (!next || !next.length) return false;
        items = next;
        i = d > 0 ? 0 : next.length - 1;
      }
      v.items = items; v.i = i;
      show();
      return true;
    }
    /* outside: {id, clip} when the message is about a video that Windows' own player can open */
    function message(text, outside){
      el("img").hidden = true;
      el("note").hidden = false;
      el("msg").textContent = text;
      el("open").hidden = !outside;
      v.outside = outside || null;
    }
    function show(){
      const it = v.items[v.i], token = ++v.token, img = el("img");
      clearTimeout(v.timer);
      stop();
      el("name").textContent = it.name;
      el("date").textContent = dateText(it.date) + (it.label ? " · " + it.label.replace(/-/g, " ") : "")
        + (it.weight != null ? " · " + size(it.weight) : "");
      el("stage").classList.remove("zoom");
      el("prev").disabled = v.i === 0 && !(v.more && v.more.has(-1));
      el("next").disabled = v.i === v.items.length - 1 && !(v.more && v.more.has(1));
      el("live").hidden = !it.live;
      marks(it);
      if (it.kind === "video") play(it, false);
      else if (!PICTURES.has(it.ext)){
        message("This is a " + it.ext.toUpperCase() + " file without a JPG next to it, so there is no picture to show.");
        wait(1500);
      } else {
        el("note").hidden = true;
        img.hidden = false;
        img.classList.add("soft");                       // small picture first, sharp one when it has loaded
        img.src = "/thumb/" + it.id + "?v=" + version(it);
        const full = new Image();
        full.onload = () => { if (token === v.token){ img.src = full.src; img.classList.remove("soft"); wait(pace()); } };
        full.onerror = () => { if (token === v.token){ img.classList.remove("soft"); endShow();
          message("This photo could not be opened. Check that the archive drive is connected."); } };
        full.src = "/photo/" + it.id + "?v=" + version(it);
        const next = v.items[v.i + 1];                   // warm up the next one
        if (next && next.kind === "photo" && PICTURES.has(next.ext)) new Image().src = "/photo/" + next.id + "?v=" + version(next);
      }
      if (v.info) details(it, token);
    }
    async function details(it, token){
      const d = await api("/api/library/item?id=" + it.id);
      if (token !== v.token) return;
      const row = (k, val, note) => val ? [h("div", null, h("dt", null, k), h("dd", null, val, note ? h("small", null, note) : null))] : [];
      el("dl").replaceChildren(
        ...row("Date", dateText(d.date), d.date_basis ? "From: " + d.date_basis.toLowerCase() : ""),
        ...row("Device", d.source || "unknown"),
        ...row("Place in the file name", d.label ? d.label.replace(/-/g, " ") : "none"),
        ...row("GPS in the file", d.lat != null ? d.lat.toFixed(5) + ", " + d.lon.toFixed(5) : "none"),
        ...row("Camera", [d.make, d.model].filter(Boolean).join(" ")),
        ...row("Length", d.duration ? length(d.duration) : ""),
        ...row("Size", size(d.size)),
        ...row("File", d.relpath.replace(/\//g, "\\"), d.conforms ? "" : "Not yet named by the convention"),
        ...row("Belongs with it", d.twins.join(", ")));
    }
    function zoom(e){
      const stage = el("stage"), img = el("img");
      if (v.show || img.classList.contains("soft")) return;   // in a slideshow a click stops it (see wire)
      if (stage.classList.contains("zoom")){ stage.classList.remove("zoom"); return; }
      const fx = e.offsetX / img.clientWidth, fy = e.offsetY / img.clientHeight;
      stage.classList.add("zoom");
      stage.scrollLeft = fx * img.clientWidth - stage.clientWidth / 2;
      stage.scrollTop = fy * img.clientHeight - stage.clientHeight / 2;
    }
    function wire(){
      el("close").addEventListener("click", shut);
      el("prev").addEventListener("click", () => step(-1));
      el("next").addEventListener("click", () => step(1));
      el("img").addEventListener("click", zoom);
      el("live").addEventListener("click", () => {
        const it = v.items[v.i];
        if (v.playing){ stop(); el("img").hidden = false; }  // a second press goes back to the photo
        else play(it, true);
      });
      el("fav").addEventListener("click", () => mark("fav"));
      el("best").addEventListener("click", () => mark("best"));
      el("del").addEventListener("click", del);
      el("play").addEventListener("click", startShow);
      try { const kept = localStorage.getItem(PACE); if (kept && [...el("pace").options].some(o => o.value === kept)) el("pace").value = kept; } catch (e) { /* no storage */ }
      el("pace").addEventListener("change", () => {
        try { localStorage.setItem(PACE, el("pace").value); } catch (e) { /* no storage */ }
        el("pace").blur();                                 // the arrow keys go back to the photos
      });
      el("stage").addEventListener("click", e => { if (v.show && e.target !== el("video")) endShow(); });
      // Esc in full screen is taken by the window itself: leaving full screen ends the slideshow
      document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement) endShow(); });
      el("open").addEventListener("click", async () => {
        if (!v.outside) return;
        const r = await api("/api/open", v.outside);
        if (!r.ok) alert(r.error || "That video could not be opened.");
      });
      el("map").addEventListener("click", async () => {
        const it = v.items[v.i];
        const r = await api("/api/map/position?id=" + it.id);
        if (!r.position){ alert("This photo has no position yet: no GPS in the file, and no place found for its name."); return; }
        shut();
        MapView.show(r.position);
      });
      el("info").addEventListener("click", () => {
        v.info = !v.info;
        el("info").setAttribute("aria-pressed", String(v.info));
        el("panel").hidden = !v.info;
        if (v.info) details(v.items[v.i], v.token);
      });
      document.addEventListener("keydown", e => {
        if ($("viewer").hidden || $("deldlg").open) return;
        if (v.show){                                       // a slideshow runs: few keys, and Esc only stops it
          if (e.key === " ") pause();
          else if (e.key === "ArrowLeft") step(-1);
          else if (e.key === "ArrowRight") step(1);
          else if (e.key === "f" || e.key === "F") mark("fav");
          else if (e.key === "b" || e.key === "B") mark("best");
          else if (["Escape", "Enter", "Delete", "s", "S", "i", "I"].includes(e.key)) endShow();
          else return;
          e.preventDefault();
          return;
        }
        if (e.target.tagName === "SELECT") return;         // the seconds list has the keys while it is open
        if (e.key === "Escape"){ if (Date.now() - v.ended > 400) shut(); }   // not the Esc that just ended a slideshow
        else if (e.key === "s" || e.key === "S") startShow();
        else if (e.key === "Delete") del();
        else if (e.key === "ArrowLeft") step(-1);
        else if (e.key === "ArrowRight") step(1);
        else if (e.key === "i" || e.key === "I") el("info").click();
        else if (e.key === "f" || e.key === "F") mark("fav");
        else if (e.key === "b" || e.key === "B") mark("best");
        else return;
        e.preventDefault();
      });
    }
    return {open};
  })();

  /* open the viewer on one month of the timeline; stepping past its ends carries on in the next month */
  async function viewMonth(month, index){
    let mi = state.months.findIndex(m => m.month === month);
    const items = await monthItems(month);
    Viewer.open(items, index, {
      has: d => mi + d >= 0 && mi + d < state.months.length,
      get: async d => { const next = await monthItems(state.months[mi + d].month); if (next.length) mi += d; return next; },
    });
  }

  return {open, close, search, view: Viewer.open, tile, PICTURES, version, dateText, del: Del.ask};
})();
