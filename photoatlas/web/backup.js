/* Backup: the verdict, Back up now, new photos in (iPhone or folder), the second drive, past runs.
   Uses $, h, num, size, when, pct, api and healthList from index.html. */
"use strict";
const Backup = (() => {
  const state = {open: false, timer: null, data: null, refused: "", wired: false};
  const plural = (n, one, many) => num(n) + " " + (n === 1 ? one : many);
  const running = d => d.job.state === "running" || d.mirror_job.state === "running" || !!d.chain;

  async function load(){
    clearTimeout(state.timer);
    if (!state.open) return;
    try { state.data = await api("/api/backup"); render(); }
    catch (e) { /* the app was closed; keep the last view */ }
    state.timer = setTimeout(load, state.data && running(state.data) ? 1000 : 15000);
  }

  /* ---------- what a finished run did, in sentences ---------- */
  function story(r, months){
    const parts = [];
    if (r.new){
      let where = "";
      if (months && months.length) where = " into " + (months.length > 3 ? months.length + " month folders" : months.join(", "));
      parts.push(plural(r.new, "new file", "new files") + " (" + size(r.bytes) + ") filed" + where + ".");
    } else if (!r.failed && r.status === "done"){
      parts.push("Nothing new: everything there is already in the archive.");
    }
    if (r.duplicate) parts.push(plural(r.duplicate, "was", "were") + " already in the archive under another name.");
    if (r.already) parts.push(plural(r.already, "was", "were") + " dealt with by an earlier run.");
    if (r.ignored) parts.push(plural(r.ignored, "other file (not a photo or video) was", "other files (not photos or videos) were") + " left alone.");
    if (r.failed) parts.push(plural(r.failed, "file", "files") + " could not be copied and will be tried again next time.");
    if (r.deleted) parts.push(plural(r.deleted, "file that you deleted in the app was", "files that you deleted in the app were") + " left out.");
    if (r.hearts) parts.push(plural(r.hearts, "photo with a heart on the iPhone is", "photos with a heart on the iPhone are") + " now in Favourites.");
    return parts.join(" ");
  }
  function mirrorStory(r){
    const parts = [], bad = r.missing || r.different || r.failed;
    if (r.kind === "deep"){
      parts.push(plural(r.checked, "file", "files") + " compared byte for byte (" + size(r.bytes) + ")" + (r.different ? "." : ": all identical."));
      if (r.different) parts.push(plural(r.different, "file differs", "files differ") + " between the two drives.");
      if (r.missing) parts.push(plural(r.missing, "file is", "files are") + " not on the second drive yet: copy to it first.");
      if (r.failed) parts.push(plural(r.failed, "file", "files") + " could not be read.");
      return parts.join(" ");
    }
    if (r.removed) parts.push(plural(r.removed, "file that you deleted was", "files that you deleted were") + " removed from the second drive too.");
    parts.push(r.copied ? plural(r.copied, "file", "files") + " (" + size(r.bytes) + ") copied to the second drive." : "Nothing to copy: the second drive already had every file.");
    if (r.status === "done") parts.push(bad ? "Checked " + plural(r.checked, "file", "files") + "."
                                            : "Checked " + plural(r.checked, "file", "files") + ": each one is on both drives with the same size.");
    if (r.missing) parts.push(plural(r.missing, "file is", "files are") + " still missing on the second drive.");
    if (r.different) parts.push(plural(r.different, "file has", "files have") + " a different size on the two drives. Nothing was replaced.");
    if (r.failed) parts.push(plural(r.failed, "file", "files") + " could not be copied.");
    if (r.extra) parts.push(plural(r.extra, "file is", "files are") + " only on the second drive and were left alone.");
    return parts.join(" ");
  }
  const problemList = items => h("ul", {class: "small", style: "margin:8px 0 0;padding-left:18px;overflow-wrap:anywhere"}, items.map(p => h("li", null, p)));
  const stopRow = hint => h("div", {class: "row", style: "margin-top:10px"},
    h("button", {type: "button", class: "btn", onclick: async () => { await api("/api/backup/cancel", {}); load(); }}, "Stop"),
    h("span", {class: "small"}, hint));

  /* ---------- the top card ---------- */
  function verdict(d){
    const el = $("bk-verdict"), v = d.verdict, busy = running(d) || d.scanning;
    // "Back up now" also looks for an Android phone once one has been backed up here
    const droid = d.android_ready && d.android_used, phone = d.iphone_ready || droid, second = d.mirror.connected;
    const which = d.iphone_ready && droid ? "the iPhone and the Android phone (whichever is plugged in)" : droid ? "the Android phone, when it is plugged in" : "the iPhone";
    const will = phone && second ? "Copies new photos from " + which + ", then brings the second drive up to date and checks it."
               : second ? "Brings the second drive up to date and checks it. (The iPhone reader is not installed on this PC.)"
               : phone ? "Copies new photos from " + which + ". Connect the second drive to copy them there too."
               : "Needs the iPhone reader or a connected second drive.";
    el.replaceChildren(h("p", {class: "state verdict " + v.level}, v.title), h("p", {style: "margin-top:6px"}, v.text));
    if (v.code === "unset"){
      el.append(h("div", {class: "row", style: "margin-top:12px"}, h("button", {type: "button", class: "btn primary", "data-go": "settings"}, "Open Settings")));
      return;
    }
    if (v.code === "problem" && d.mirror_runs.length && d.mirror_runs[0].problems.length) el.append(problemList(d.mirror_runs[0].problems));
    if (d.deleted.waiting) el.append(h("p", {class: "note", style: "margin-top:10px"},
      plural(d.deleted.waiting, "file that you deleted is", "files that you deleted are") + " still on the second drive. Back up now removes "
      + (d.deleted.waiting === 1 ? "it" : "them") + " there too."));
    el.append(h("div", {class: "row", style: "margin-top:12px"},
        h("button", {type: "button", class: "btn primary", disabled: busy || !d.archive.connected || !(phone || second), onclick: () => start("/api/backup/start", {})}, "Back up now"),
        h("span", {class: "small"}, d.archive.connected ? will : "Plug in the main drive to back up.")),
      healthList(d.checks));
  }

  /* ---------- running and finished jobs ---------- */
  function job(d){
    const el = $("bk-job"), j = d.job, c = j.counts || {};
    el.hidden = j.state === "idle";
    el.replaceChildren();
    if (j.state === "idle") return;
    const from = j.source === "iphone" ? "the iPhone" : j.source === "android" ? (j.origin || "the phone") : "the folder";
    el.append(h("h2", null, (j.state === "running" ? "Copying from " : "Last run: from ") + from));
    if (j.state === "running"){
      const copying = j.stage === "copy";
      const text = j.stage === "look" ? "Checking what is already on the drive: " + num(j.done) + " files so far"
                 : j.stage === "list" ? "Looking at what is on " + from + ": " + num(j.done) + " files so far"
                 : j.stage === "hearts" ? "Reading which photos have a heart on the iPhone"
                 : "Copying " + num(Math.min(j.done + 1, j.total)) + " of " + num(j.total) + " · " + size(j.bytes_done) + " of " + size(j.bytes_total);
      el.append(h("p", null, text),
        h("div", {class: "progress" + (copying ? "" : " busy")}, h("i", {style: "width:" + (copying ? pct(j.bytes_done, j.bytes_total || 1) : 30) + "%"})));
      if (copying) el.append(h("p", {class: "small path"}, j.message),
        h("p", {class: "small", style: "margin-top:4px"}, plural(c.new || 0, "new file", "new files") + " so far · " + num(c.duplicate || 0) + " already in the archive · " + num(c.failed || 0) + " failed"));
      el.append(stopRow("Safe to stop: what was copied is kept, and the next run carries on."));
      return;
    }
    const r = j.result;
    if (j.state === "error" && j.message) el.append(h("p", {class: "note bad", style: "margin-bottom:8px"}, j.message));
    if (j.state === "cancelled") el.append(h("p", {class: "note", style: "margin-bottom:8px"}, "Stopped. What was copied so far is kept."));
    if (r){
      const run = d.runs.find(x => x.id === r.id);
      const text = story(r, run && run.months);
      if (text) el.append(h("p", {class: j.state === "done" && !r.failed ? "note" : ""}, text));
    }
    if (j.problems && j.problems.length) el.append(problemList(j.problems));
  }
  function mirrorJob(d){
    const el = $("bk-mjob"), j = d.mirror_job, c = j.counts || {}, deep = j.kind === "deep";
    el.hidden = j.state === "idle";
    el.replaceChildren();
    if (j.state === "idle") return;
    el.append(h("h2", null, j.state === "running" ? (deep ? "Comparing the two drives byte for byte" : "Copying to the second drive")
                                                 : (deep ? "Last run: byte-for-byte check" : "Last run: second drive")));
    if (j.state === "running"){
      const known = j.stage === "copy" || j.stage === "deep";
      const text = j.stage === "look" ? "Checking what is on the main drive: " + num(j.done) + " files so far"
                 : j.stage === "tidy" ? "Removing the photos you deleted from the second drive"
                 : j.stage === "list" ? "Looking at both drives: " + num(j.done) + " files so far"
                 : j.stage === "check" ? "Checking the second drive: " + num(j.done) + " files so far"
                 : (deep ? "Comparing " : "Copying ") + num(Math.min(j.done + 1, j.total)) + " of " + num(j.total) + " · " + size(j.bytes_done) + " of " + size(j.bytes_total);
      el.append(h("p", null, text),
        h("div", {class: "progress" + (known ? "" : " busy")}, h("i", {style: "width:" + (known ? pct(j.bytes_done, j.bytes_total || 1) : 30) + "%"})));
      if (known) el.append(h("p", {class: "small path"}, j.message));
      if (deep && known) el.append(h("p", {class: "small", style: "margin-top:4px"}, plural(c.different || 0, "file differs", "files differ") + " so far"));
      el.append(stopRow(deep ? "Safe to stop: what was compared is remembered, and the next run starts with the rest."
                             : "Safe to stop: what was copied is kept, and the next run carries on."));
      return;
    }
    const r = j.result;
    if (j.state === "error" && j.message) el.append(h("p", {class: "note bad", style: "margin-bottom:8px"}, j.message));
    if (j.state === "cancelled") el.append(h("p", {class: "note", style: "margin-bottom:8px"}, deep ? "Stopped. What was compared so far is remembered." : "Stopped. What was copied so far is kept."));
    if (r) el.append(h("p", {class: r.ok ? "note" : ""}, mirrorStory(r)));
    if (j.problems && j.problems.length) el.append(problemList(j.problems));
  }

  function controls(d){
    const busy = running(d) || d.scanning, ready = d.archive.connected && !busy;
    $("bk-phone").disabled = !ready || !d.iphone_ready;
    $("bk-folder").disabled = !ready;
    $("bk-android").disabled = !ready || !d.android_ready;
    $("bk-android-note").hidden = d.android_ready;
    $("bk-android-note").textContent = d.android_ready ? "" : "Reading a phone over its cable needs Windows. Copy the photos off the phone by hand and use From a folder.";
    $("bk-copy").disabled = $("bk-deep").disabled = !ready || !d.mirror.connected;
    const note = $("bk-phone-note");
    note.hidden = d.iphone_ready;
    note.textContent = d.iphone_ready ? "" : "The iPhone reader is not installed on this PC. Run Setup.bat again. Until then, copy the photos off the phone with Windows and use From a folder.";
    $("bk-busy").hidden = !d.scanning;
    $("bk-refused").hidden = !state.refused;
    $("bk-refused").textContent = state.refused;
  }

  /* ---------- past runs ---------- */
  function table(el, heads, rows){
    if (!rows.length){ el.replaceChildren(h("p", {class: "small"}, "No runs yet.")); return; }
    el.replaceChildren(h("table", {class: "runs"},
      h("thead", null, h("tr", null, heads.map(t => h("th", null, t)))),
      h("tbody", null, rows.map(cells => h("tr", null, cells.map(c => c instanceof Node ? c : h("td", null, c)))))));
  }
  function runs(d){
    const outcome = r => r.status === "done" ? (r.failed ? "Finished, " + num(r.failed) + " failed" : "Finished")
                       : r.status === "cancelled" ? "Stopped" : (r.message || "Did not finish");
    table($("bk-runs"), ["When", "From", "New", "Already there", "Result"], d.runs.map(r => [
      when(r.finished || r.started), h("td", {class: r.source === "folder" ? "path" : ""}, r.origin),
      num(r.new) + (r.new ? " (" + size(r.bytes) + ")" : ""), num((r.duplicate || 0) + (r.already || 0)), outcome(r)]));
    const result = r => r.status === "cancelled" ? "Stopped" : r.status !== "done" ? (r.message || "Did not finish")
                      : (r.missing || r.different || r.failed) ? [r.missing ? num(r.missing) + " missing" : "", r.different ? num(r.different) + " not the same" : "", r.failed ? num(r.failed) + " failed" : ""].filter(Boolean).join(", ")
                      : (r.kind === "deep" ? "All identical" : "Both drives match");
    table($("bk-mruns"), ["When", "What", "Copied", "Checked", "Result"], d.mirror_runs.map(r => [
      when(r.finished || r.started), h("td", null, r.kind === "deep" ? "Byte-for-byte check" : "Copy and check"),
      r.kind === "deep" ? "–" : num(r.copied) + (r.copied ? " (" + size(r.bytes) + ")" : ""), num(r.checked), result(r)]));
    /* the plain list of what was deleted in the app */
    const there = {removed: "Removed there too", absent: "Was not there", kept: "Left alone there (see the run's notes)", restored: "Back on the main drive"};
    const second = r => r.back ? "Back on the main drive" : r.mirror ? (there[r.mirror] || r.mirror)
                      : d.mirror.set ? "Still there: removed at the next Back up now" : "–";
    $("bk-gone-card").hidden = !d.deleted.list.length;
    table($("bk-gone"), ["When", "Photo", "Where it went", "Second drive"], d.deleted.list.map(r => [
      when(r.at), h("td", {class: "path"}, r.name + (r.attached ? " and " + plural(r.attached, "file", "files") + " that went with it" : "")
        + (r.why === "duplicate" ? " (a duplicate" + (r.copy_of ? " of " + r.copy_of : "") + ")" : "")),
      r.how === "bin" ? "Windows Recycle Bin" : "Removed for good", second(r)]));
  }

  function render(){
    const d = state.data;
    verdict(d); job(d); mirrorJob(d); controls(d); runs(d);
  }

  async function start(path, body){
    const r = await api(path, body);
    state.refused = r.ok ? "" : (r.error || "It could not be started.");
    load();
  }
  function wire(){
    $("bk-phone").addEventListener("click", () => start("/api/import/start", {source: "iphone"}));
    $("bk-folder").addEventListener("click", () => start("/api/import/start", {source: "folder", path: $("bk-path").value}));
    $("bk-android").addEventListener("click", async e => {      // looking for the phone takes a moment
      e.target.disabled = true; e.target.textContent = "Looking for the phone…";
      try { await start("/api/import/start", {source: "android"}); }
      finally { e.target.textContent = "Back up the Android phone"; }
    });
    $("bk-copy").addEventListener("click", () => start("/api/mirror/start", {kind: "copy"}));
    $("bk-deep").addEventListener("click", () => start("/api/mirror/start", {kind: "deep"}));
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
