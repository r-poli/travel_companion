"""Scan the archive into the catalog. Read-only on the photos: nothing is renamed, moved or deleted.

Two stages, both safe to stop and repeat:
  1. look  - list every file (name, size, date modified); spot new, changed, moved and missing files
  2. read  - open each new photo and video once to read its date taken, position and camera
The only thing written to the drive is the catalog copy in <archive>/_photoatlas/.
"""
import datetime as dt
import logging
import os
import threading
import time
from pathlib import Path

from . import catalog, metadata, naming

log = logging.getLogger("photoatlas.scan")

SKIP_DIRS = {"_incoming", "_photoatlas", "$recycle.bin", "system volume information"}
SKIP_FILES = {"_manifest.sqlite", "_manifest.sqlite-wal", "_manifest.sqlite-shm", "_manifest.sqlite-journal",
              "_locations.csv"}
CATALOG_COPY = "_photoatlas/catalog.sqlite"


class Cancelled(Exception):
    pass


def walk(root: str, cancel: threading.Event, tick=None):
    """Yield (relpath, name, size, mtime) for every file under root, skipping the app's own folders."""
    stack = [""]
    while stack:
        rel_dir = stack.pop()
        if cancel.is_set():
            raise Cancelled
        try:
            entries = list(os.scandir(os.path.join(root, rel_dir) if rel_dir else root))
        except OSError as e:
            log.warning("cannot list %s: %s", rel_dir or root, e)
            continue
        for entry in entries:
            rel = f"{rel_dir}/{entry.name}" if rel_dir else entry.name
            try:
                if entry.is_dir(follow_symlinks=False):
                    if entry.name.lower() not in SKIP_DIRS and not entry.name.startswith("."):
                        stack.append(rel)
                elif entry.is_file(follow_symlinks=False):
                    if entry.name.lower() in SKIP_FILES:
                        continue
                    st = entry.stat(follow_symlinks=False)
                    yield rel, entry.name, st.st_size, int(st.st_mtime)
                    if tick:
                        tick()
            except OSError as e:
                log.warning("cannot read %s: %s", rel, e)


def derive(relpath, name, mtime, taken=None, header=None, make="", model="") -> dict:
    """Everything the app works out from the name, the folder and the stored metadata."""
    parsed = naming.parse_name(name)
    date, basis = naming.decide_date(relpath, name, mtime, taken, header)
    if parsed:
        source, label = parsed["source"], parsed["label"]
    else:
        source = naming.certain_source(relpath, name) or naming.model_source(make or "", model or "")
        label = ""
    return {"conforms": 1 if parsed else 0, "in_month": 1 if naming.in_month_folder(relpath) else 0,
            "source": source, "label": label, "date": date, "date_basis": basis}


def add_file(con, rel, name, size, mtime, scan_id=None, sha256=None) -> int:
    """A file the catalog has not seen before -> its new row id. Also used by the import."""
    ext = naming.split_ext(name)[1]
    d = derive(rel, name, mtime)
    return con.execute("""INSERT INTO files(relpath, name, ext, kind, size, mtime, sha256, conforms, in_month, source,
                          label, date, date_basis, first_scan, last_scan)
                          VALUES(:relpath, :name, :ext, :kind, :size, :mtime, :sha256, :conforms, :in_month, :source,
                          :label, :date, :date_basis, :scan, :scan)""",
                       dict(d, relpath=rel, name=name, ext=ext, kind=naming.kind_of(ext), size=size, mtime=mtime,
                            sha256=sha256, scan=scan_id)).lastrowid


def apply_meta(con, file_id, relpath, name, mtime, meta) -> None:
    """Store what was read from inside a file, and what follows from it (date, source)."""
    d = derive(relpath, name, mtime, meta.get("taken"), meta.get("header"), meta.get("make", ""), meta.get("model", ""))
    found = any(meta.get(k) for k in ("taken", "header", "lat", "model"))
    con.execute("""UPDATE files SET taken = :taken, header = :header, make = :make, model = :model,
                   lat = COALESCE(:lat, lat), lon = COALESCE(:lon, lon),
                   loc_basis = CASE WHEN :lat IS NOT NULL THEN 'gps' ELSE loc_basis END,
                   meta_state = :state, source = :source, label = :label, duration = :duration,
                   date = :date, date_basis = :date_basis WHERE id = :id""",
                dict(d, taken=meta.get("taken"), header=meta.get("header"), make=meta.get("make") or None,
                     model=meta.get("model") or None, lat=meta.get("lat"), lon=meta.get("lon"),
                     duration=meta.get("duration"), state=1 if found else 2, id=file_id))


def _move_key(ext, size, mtime):
    return ("jpg" if ext == "jpeg" else ext, size, mtime)


def look(db_path: Path, archive: str, progress: dict, cancel: threading.Event) -> None:
    """Only the first stage: bring the catalog's list of files up to date (used before an import)."""
    con = catalog.connect(db_path)
    try:
        scan_id = con.execute("INSERT INTO scans(started, status, archive) VALUES(?, 'running', ?)",
                              (dt.datetime.now().isoformat(timespec="seconds"), archive)).lastrowid
        con.commit()
        result = {"seen": 0, "added": 0, "changed": 0, "moved": 0, "missing": 0, "read": 0}
        status = "cancelled"
        try:
            _look(con, archive, scan_id, progress, cancel, result)
            status = "look"                                # not 'done': the files have not been read yet
        finally:
            if status == "cancelled":
                con.rollback()
            con.execute("""UPDATE scans SET finished = ?, status = ?, seen = ?, added = ?, changed = ?, moved = ?,
                           missing = ? WHERE id = ?""",
                        (dt.datetime.now().isoformat(timespec="seconds"), status, result["seen"], result["added"],
                         result["changed"], result["moved"], result["missing"], scan_id))
            con.commit()
    finally:
        con.close()


def scan(db_path: Path, archive: str, progress: dict, cancel: threading.Event) -> dict:
    """Run both stages. `progress` is updated in place for the Home page. Returns the result counts."""
    if not archive or not os.path.isdir(archive):
        raise FileNotFoundError("The archive folder is not connected. Plug in the drive, or check Settings.")
    con = catalog.connect(db_path)
    try:
        started = dt.datetime.now().isoformat(timespec="seconds")
        scan_id = con.execute("INSERT INTO scans(started, status, archive) VALUES(?, 'running', ?)",
                              (started, archive)).lastrowid
        con.commit()
        result = {"seen": 0, "added": 0, "changed": 0, "moved": 0, "missing": 0, "read": 0, "warning": ""}
        try:
            _look(con, archive, scan_id, progress, cancel, result)
            _read(con, archive, progress, cancel, result)
            status = "done"
        except Cancelled:
            con.rollback()
            status = "cancelled"
        con.execute("""UPDATE scans SET finished = ?, status = ?, seen = ?, added = ?, changed = ?, moved = ?,
                       missing = ?, read = ? WHERE id = ?""",
                    (dt.datetime.now().isoformat(timespec="seconds"), status, result["seen"], result["added"],
                     result["changed"], result["moved"], result["missing"], result["read"], scan_id))
        con.commit()
        result["status"] = status
        if status == "done":
            progress.update(stage="save", message="Saving a copy of the catalog on the drive")
            try:
                catalog.backup_to(con, Path(archive) / CATALOG_COPY)
            except Exception as e:                       # a read-only or full drive must not fail the scan
                log.warning("catalog copy not written: %s", e)
                result["warning"] = f"The catalog copy could not be saved on the drive ({e})."
        return result
    finally:
        con.close()


def _look(con, archive, scan_id, progress, cancel, result):
    progress.update(stage="look", done=0, total=0, message="Looking through the folders")
    existing = {r["relpath"].lower(): r for r in con.execute(
        "SELECT id, relpath, ext, size, mtime, missing, taken, header, make, model FROM files")}
    seen_ids, new, changed, touched = set(), [], [], []

    def tick():
        progress["done"] += 1

    for rel, name, size, mtime in walk(archive, cancel, tick):
        row = existing.get(rel.lower())
        if row is None:
            new.append((rel, name, size, mtime))
            continue
        seen_ids.add(row["id"])
        if row["size"] != size or row["mtime"] != mtime:
            changed.append((row["id"], rel, name, size, mtime))
        elif row["missing"] or row["relpath"] != rel:
            touched.append((row, rel, name))
    result["seen"] = progress["done"]

    # A file that vanished and one that appeared with the same size, date and type: it was moved or renamed.
    gone = {}
    for row in existing.values():
        if row["id"] not in seen_ids and not row["missing"]:
            gone.setdefault(_move_key(row["ext"], row["size"], row["mtime"]), []).append(row)
    fresh = {}
    for item in new:
        fresh.setdefault(_move_key(naming.split_ext(item[1])[1], item[2], item[3]), []).append(item)
    moved_ids, moved_rels = set(), set()
    for key, items in fresh.items():
        rows = gone.get(key, [])
        if len(items) == 1 and len(rows) == 1:
            row, (rel, name, size, mtime) = rows[0], items[0]
            d = derive(rel, name, mtime, row["taken"], row["header"], row["make"], row["model"])
            ext = naming.split_ext(name)[1]
            con.execute("""UPDATE files SET relpath = :relpath, name = :name, ext = :ext, kind = :kind,
                           missing = 0, last_scan = :scan,
                           conforms = :conforms, in_month = :in_month, source = :source, label = :label,
                           date = :date, date_basis = :date_basis WHERE id = :id""",
                        dict(d, relpath=rel, name=name, ext=ext, kind=naming.kind_of(ext), scan=scan_id,
                             id=row["id"]))
            moved_ids.add(row["id"])
            moved_rels.add(rel)
    result["moved"] = len(moved_ids)

    for rel, name, size, mtime in new:
        if rel in moved_rels:
            continue
        add_file(con, rel, name, size, mtime, scan_id)
        result["added"] += 1

    for file_id, rel, name, size, mtime in changed:      # content changed: read it again, forget the old hash
        d = derive(rel, name, mtime)
        con.execute("""UPDATE files SET relpath = :relpath, name = :name, size = :size, mtime = :mtime, sha256 = NULL, look = NULL,
                       taken = NULL, header = NULL, make = NULL, model = NULL, meta_state = 0, missing = 0,
                       lat = CASE WHEN loc_basis = 'gps' THEN NULL ELSE lat END,
                       lon = CASE WHEN loc_basis = 'gps' THEN NULL ELSE lon END,
                       loc_basis = CASE WHEN loc_basis = 'gps' THEN NULL ELSE loc_basis END,
                       conforms = :conforms, in_month = :in_month, source = :source, label = :label,
                       date = :date, date_basis = :date_basis, last_scan = :scan WHERE id = :id""",
                    dict(d, relpath=rel, name=name, size=size, mtime=mtime, scan=scan_id, id=file_id))
    result["changed"] = len(changed)

    for row, rel, name in touched:                       # came back after being missing, or only the case changed
        con.execute("UPDATE files SET relpath = ?, name = ?, missing = 0 WHERE id = ?", (rel, name, row["id"]))

    lost = [row["id"] for rows in gone.values() for row in rows if row["id"] not in moved_ids]
    con.executemany("UPDATE files SET missing = 1 WHERE id = ?", [(i,) for i in lost])
    result["missing"] = len(lost)
    con.executemany("UPDATE files SET last_scan = ? WHERE id = ?", [(scan_id, i) for i in seen_ids])
    catalog.link_twins(con)
    catalog.set_meta(con, "archive", archive)
    if result["added"] or result["changed"] or result["moved"]:
        catalog.bump_generation(con)                       # the mirror is now behind
    con.commit()


def _read(con, archive, progress, cancel, result):
    reader = metadata.reader_name()
    if catalog.get_meta(con, "reader") != reader:        # a better reader was installed: retry the unreadable ones
        con.execute("UPDATE files SET meta_state = 0 WHERE meta_state = 2")
        catalog.set_meta(con, "reader", reader)
        con.commit()
    todo = con.execute(f"""SELECT id, relpath, name, kind, mtime FROM files
                           WHERE {catalog.MEDIA} AND meta_state = 0 ORDER BY relpath""").fetchall()
    progress.update(stage="read", done=0, total=len(todo), message="Reading dates and places from new files")
    last_commit = time.monotonic()
    for row in todo:
        if cancel.is_set():
            con.commit()                                 # keep what was read; the next scan carries on
            raise Cancelled
        meta = metadata.read(os.path.join(archive, row["relpath"]), row["kind"])
        apply_meta(con, row["id"], row["relpath"], row["name"], row["mtime"], meta)
        progress["done"] += 1
        result["read"] += 1
        if time.monotonic() - last_commit > 2:
            con.commit()
            last_commit = time.monotonic()
    con.commit()


class ScanJob:
    """Runs one scan at a time in the background and keeps its progress for the Home page."""

    def __init__(self, db_path: Path):
        self.db_path = db_path
        self.progress = {"state": "idle", "stage": "", "done": 0, "total": 0, "message": "", "result": None}
        self._cancel = threading.Event()
        self._lock = threading.Lock()
        self._thread = None

    @property
    def running(self) -> bool:
        return self.progress["state"] == "running"

    def start(self, archive: str) -> bool:
        with self._lock:
            if self.running:
                return False
            self._cancel.clear()
            self.progress.update(state="running", stage="look", done=0, total=0,
                                 message="Looking through the folders", result=None)
            self._thread = threading.Thread(target=self._run, args=(archive,), name="scan", daemon=True)
            self._thread.start()
            return True

    def cancel(self) -> None:
        self._cancel.set()

    def wait(self, timeout=None) -> None:
        if self._thread:
            self._thread.join(timeout)

    def _run(self, archive):
        try:
            result = scan(self.db_path, archive, self.progress, self._cancel)
            self.progress.update(state="cancelled" if result["status"] == "cancelled" else "done",
                                 message="", result=result)
        except Exception as e:
            log.exception("scan failed")
            self.progress.update(state="error", message=str(e), result=None)
