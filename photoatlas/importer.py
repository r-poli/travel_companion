"""Bring new photos and videos into the archive: from the iPhone, from an Android phone or camera on its
cable (portable.py), or from a folder (SD card, a copy of the phone).

This is the only code that adds files to the archive. It never overwrites, renames or deletes anything
that is already there, and it only reads the place the files come from.

For each file: copy it to <archive>/_incoming, check its size, fingerprint it (sha256), skip it when the
same content is already in the archive under any name, otherwise name it by the convention and move it
to <archive>/YYYY/YYYY_MM/. Files that belong together (a Live Photo and its clip, a photo and its
edit list) get the same name. Every source file that was dealt with is remembered, so the next run
does not fetch it again.
"""
import dataclasses
import datetime as dt
import hashlib
import logging
import os
import re
import shutil
import tempfile
import threading
from pathlib import Path

from . import catalog, metadata, naming, remove, scanner

log = logging.getLogger("photoatlas.import")

INCOMING = "_incoming"                     # skipped by the scan, the mirror and the checks
TEMP_PREFIX = "pa-"                        # the app's own half-copied files; safe to clear
TAKE = ("photo", "video", "sidecar")       # everything else on the source is left alone
RESERVE = 200 * 1024 * 1024                # never fill the drive to the last byte
GIVE_UP_AFTER = 5                          # failures in a row: the source has gone (unplugged, locked)


class ImportProblem(Exception):
    """Something the user can fix. The message is shown as it is."""


@dataclasses.dataclass
class Item:
    key: str            # this exact file at the source: where | size | modified
    name: str
    size: int
    mtime: float        # modified time at the source, seconds
    group: str          # files that belong together share it
    ref: object = None  # whatever the source needs to fetch it


@dataclasses.dataclass
class _Group:
    todo: list = dataclasses.field(default_factory=list)      # items not dealt with before
    known: list = dataclasses.field(default_factory=list)     # archive paths of members that are already in


def sha256_file(path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _same_or_inside(a: str, b: str) -> bool:
    pa, pb = Path(os.path.normcase(os.path.abspath(a))), Path(os.path.normcase(os.path.abspath(b)))
    return pa == pb or pb in pa.parents or pa in pb.parents


class FolderSource:
    """Photos in a folder on this PC: an SD card, or pictures copied off the phone by hand."""
    kind, fallback = "folder", "unknown"

    def __init__(self, path: str):
        self.path = os.path.abspath(path)
        self.origin = self.path

    def check(self, archive: str) -> None:
        if not os.path.isdir(self.path):
            raise ImportProblem("That folder does not exist. Choose the folder that holds the new photos.")
        if _same_or_inside(self.path, archive):
            raise ImportProblem("Choose a folder outside the photo archive. Photos inside it are already there.")

    def open(self) -> None:
        pass

    def close(self) -> None:
        pass

    def items(self, cancel):
        for rel, name, size, mtime in scanner.walk(self.path, cancel):
            full = os.path.join(self.path, rel.replace("/", os.sep))
            yield Item(key=f"folder|{full}|{size}|{mtime}", name=name, size=size, mtime=mtime,
                       group=rel.rsplit(".", 1)[0].lower(), ref=full)

    def fetch(self, item: Item, dest: Path) -> None:
        shutil.copyfile(item.ref, dest)
        os.utime(dest, (item.mtime, item.mtime))


# ---------------------------------------------------------------- naming

def shot_date(meta: dict, name: str, mtime: float) -> dt.datetime:
    """The date for the file name: date taken, then a date in the name, the video header, the modified date."""
    if meta.get("taken"):
        return dt.datetime.fromisoformat(meta["taken"])
    named, has_time = naming.name_date(name)
    if named and has_time:
        return named
    try:
        modified = dt.datetime.fromtimestamp(int(mtime))
    except (OverflowError, OSError, ValueError):
        modified = None
    if named:                                              # only the day is in the name
        return modified if modified and modified.date() == named.date() else named
    if meta.get("header"):
        return dt.datetime.fromisoformat(meta["header"])
    if modified and naming.valid(modified.year, modified.month, modified.day, modified.hour, modified.minute,
                                 modified.second):
        return modified
    return dt.datetime.now().replace(microsecond=0)        # no usable date at all: the day it was imported


def shot_source(metas: list, name: str, fallback: str) -> str:
    """The device part of the file name."""
    found = naming.certain_source("", name)
    for meta in metas:
        found = found or naming.model_source(meta.get("make", ""), meta.get("model", ""))
    return re.sub(r"[^a-z0-9\-]", "", found.lower()) or fallback


class _Names:
    """Which base names are taken in each month folder, counting the files of this run."""

    def __init__(self, archive: str):
        self.archive, self._taken = archive, {}

    def taken(self, folder: str) -> set:
        if folder not in self._taken:
            try:
                names = os.listdir(os.path.join(self.archive, folder))
            except OSError:
                names = []
            self._taken[folder] = {naming.split_ext(n)[0].lower() for n in names}
        return self._taken[folder]

    def free(self, folder: str, base: str) -> str:
        """base, base_2, base_3 ...: the first one no file in the folder uses, whatever its type."""
        taken, stem, n = self.taken(folder), base, 1
        while stem.lower() in taken:
            n += 1
            stem = f"{base}_{n}"
        return stem

    def use(self, folder: str, stem: str) -> None:
        self.taken(folder).add(stem.lower())


# ---------------------------------------------------------------- the run

def run(db_path: Path, archive: str, source, progress: dict, cancel: threading.Event) -> dict:
    """One import. `progress` is updated in place for the Backup page. Returns the counts and the outcome."""
    counts = {"found": 0, "new": 0, "duplicate": 0, "already": 0, "ignored": 0, "failed": 0, "bytes": 0,
              "deleted": 0}                                # deleted = left out because the user deleted it in the app
    progress.update(counts=counts, problems=[])
    con = catalog.connect(db_path)
    import_id = con.execute("INSERT INTO imports(started, status, source, origin) VALUES(?, 'running', ?, ?)",
                            (dt.datetime.now().isoformat(timespec="seconds"), source.kind, source.origin)).lastrowid
    con.commit()
    status, message, hearts = "error", "", None
    try:
        if not archive or not os.path.isdir(archive):
            raise ImportProblem("The archive drive is not connected. Plug it in, or check Settings.")
        source.check(archive)
        if source.origin:                                  # a phone on a cable has its name only once it is found
            con.execute("UPDATE imports SET origin = ? WHERE id = ?", (source.origin, import_id))
            con.commit()
            progress.update(origin=source.origin)
        scanner.look(db_path, archive, progress, cancel)   # know what is on the drive before comparing
        progress.update(stage="list", done=0, total=0, message="")
        source.open()
        try:
            listed = []                                    # (key, where it is at the source) of every file taken
            groups = _plan(con, source, counts, progress, cancel, listed)
            incoming = Path(archive) / INCOMING
            incoming.mkdir(exist_ok=True)
            _clear_incoming(incoming)
            progress.update(stage="copy", done=0, total=sum(len(g.todo) for g in groups), bytes_done=0,
                            bytes_total=sum(i.size for g in groups for i in g.todo), message="")
            names, failures = _Names(archive), 0
            for n, group in enumerate(groups):
                if cancel.is_set():
                    raise scanner.Cancelled
                ok = _import_group(con, archive, incoming, source, group, n, import_id, names, counts, progress)
                failures = 0 if ok else failures + 1
                if failures >= GIVE_UP_AFTER:
                    raise ImportProblem(f"The {source.origin} stopped answering. What was copied so far is kept. "
                                        "Check the connection and start again.")
            if not cancel.is_set():
                hearts = _hearts(con, source, listed, db_path.parent, progress)
        finally:
            source.close()
        status = "done"
    except scanner.Cancelled:
        status = "cancelled"
    except ImportProblem as e:
        message = str(e)
    except Exception as e:
        log.exception("import failed")
        message = f"The import stopped unexpectedly ({type(e).__name__}). Details are in the log file."
    finally:
        try:
            source.close()                                 # also when the run ended before the source was opened
        except Exception as e:
            log.debug("closing the source: %s", e)
        try:
            con.rollback()
            if counts["new"]:
                catalog.link_twins(con)
                catalog.bump_generation(con)               # the mirror is now behind
            con.execute("""UPDATE imports SET finished = ?, status = ?, found = ?, new = ?, duplicate = ?, already = ?,
                           ignored = ?, failed = ?, bytes = ?, message = ? WHERE id = ?""",
                        (dt.datetime.now().isoformat(timespec="seconds"), status, counts["found"], counts["new"],
                         counts["duplicate"], counts["already"], counts["ignored"], counts["failed"], counts["bytes"],
                         message, import_id))
            con.commit()
            if counts["new"] and os.path.isdir(archive):
                try:
                    catalog.backup_to(con, Path(archive) / scanner.CATALOG_COPY)
                except Exception as e:                     # the photos are in; only the catalog copy is not
                    log.warning("catalog copy not written: %s", e)
        finally:
            con.close()
    return dict(counts, status=status, message=message, id=import_id, hearts=hearts)


def _hearts(con, source, listed, workdir: Path, progress) -> int | None:
    """Take over the hearts the source knows about (the iPhone's Favourites) -> how many photos newly got
    one, or None when the source has none to give. An extra: nothing in here may stop or fail an import.
    A source file's heart is taken over once, so a heart removed in the app later stays removed."""
    read = getattr(source, "favourites", None)
    if read is None:
        return None
    progress.update(stage="hearts", message="")
    try:
        with tempfile.TemporaryDirectory(dir=workdir, prefix=TEMP_PREFIX + "phone-", ignore_cleanup_errors=True) as tmp:
            hearts = read(Path(tmp))
        if hearts is None:
            return None
        marked = 0
        for key, ref in listed:
            if str(ref).lower() not in hearts:
                continue
            row = con.execute("""SELECT COALESCE(f.twin_of, f.id) id FROM import_seen s
                                 JOIN files f ON f.relpath = s.relpath
                                 WHERE s.key = ? AND s.heart IS NULL""", (key,)).fetchone()
            if row:
                marked += con.execute("UPDATE files SET fav = 1 WHERE id = ? AND fav = 0", (row["id"],)).rowcount
                con.execute("UPDATE import_seen SET heart = 1 WHERE key = ?", (key,))
        con.commit()
        return marked
    except Exception as e:
        con.rollback()
        log.warning("the favourites could not be taken over: %s: %s", type(e).__name__, e)
        return None


def _plan(con, source, counts, progress, cancel, listed=None) -> list:
    """List the source and sort its files into groups that still have something to fetch."""
    seen = {r["key"]: r["relpath"] for r in con.execute("SELECT key, relpath FROM import_seen")}
    groups = {}
    for item in source.items(cancel):
        progress["done"] += 1
        if naming.kind_of(naming.split_ext(item.name)[1]) not in TAKE:
            counts["ignored"] += 1
            continue
        counts["found"] += 1
        if listed is not None:
            listed.append((item.key, item.ref))
        group = groups.setdefault(item.group, _Group())
        if item.key in seen:
            counts["already"] += 1
            if seen[item.key]:
                group.known.append(seen[item.key])
        else:
            group.todo.append(item)
    return [g for g in groups.values() if g.todo]


def _clear_incoming(incoming: Path) -> None:
    """Remove half-copied files a stopped run left behind. Only the app's own temporary files, and the
    app's own one-file folders a phone on a cable is copied through (pa-mtp-*, see portable.py)."""
    for entry in os.scandir(incoming):
        if entry.is_file(follow_symlinks=False) and entry.name.startswith(TEMP_PREFIX):
            try:
                os.remove(entry.path)
            except OSError as e:
                log.warning("cannot clear %s: %s", entry.path, e)
        elif entry.is_dir(follow_symlinks=False) and entry.name.startswith(TEMP_PREFIX + "mtp-"):
            shutil.rmtree(entry.path, ignore_errors=True)


def _known(con, archive: str, sha: str, size: int) -> str | None:
    """Where this content already is in the archive, if anywhere.

    Files the catalog knows but never fingerprinted are fingerprinted only when their size matches,
    so the whole archive does not have to be read first.
    """
    for row in con.execute("SELECT relpath FROM files WHERE sha256 = ? AND missing = 0", (sha,)).fetchall():
        if os.path.isfile(os.path.join(archive, row["relpath"])):
            return row["relpath"]
    for row in con.execute("SELECT id, relpath FROM files WHERE size = ? AND missing = 0 AND sha256 IS NULL",
                           (size,)).fetchall():
        try:
            digest = sha256_file(os.path.join(archive, row["relpath"]))
        except OSError:
            continue
        con.execute("UPDATE files SET sha256 = ? WHERE id = ?", (digest, row["id"]))
        if digest == sha:
            return row["relpath"]
    return None


def _place(tmp: Path, dest: Path) -> None:
    """Move a checked file to its final name. Never replaces a file."""
    if os.path.lexists(dest):
        raise FileExistsError(f"{dest.name} is already there")
    os.rename(tmp, dest)                                   # same drive: instant


def _target(archive: str, group: _Group, fresh: list, fallback: str, names: _Names) -> tuple[str, str]:
    """-> (folder, base name) for the new files of a group."""
    for rel in group.known:                                # a member is already filed by the convention: join it
        folder, _, name = rel.rpartition("/")
        stem = naming.split_ext(name)[0]
        if (naming.parse_name(name) and naming.in_month_folder(rel) and os.path.isfile(os.path.join(archive, rel))
                and not any(os.path.lexists(os.path.join(archive, folder, f"{stem}.{f['ext']}")) for f in fresh)):
            return folder, stem
    lead = fresh[0]
    when = shot_date(lead["meta"], lead["item"].name, lead["item"].mtime)
    source = shot_source([f["meta"] for f in fresh], lead["item"].name, fallback)
    folder = f"{when:%Y}/{when:%Y_%m}"
    return folder, names.free(folder, f"{when:%Y_%m_%d_%H%M%S}_{source}")


def _register(con, rel: str, name: str, size: int, mtime: int, sha: str, kind: str, meta: dict) -> None:
    row = con.execute("SELECT id FROM files WHERE relpath = ?", (rel,)).fetchone()
    if row:                                                # a file with this name was here once and is back
        file_id = row["id"]
        con.execute("UPDATE files SET name = ?, size = ?, mtime = ?, sha256 = ?, missing = 0, meta_state = 0 "
                    "WHERE id = ?", (name, size, mtime, sha, file_id))
    else:
        file_id = scanner.add_file(con, rel, name, size, mtime, None, sha)
    if kind in ("photo", "video"):
        scanner.apply_meta(con, file_id, rel, name, mtime, meta)


def _import_group(con, archive, incoming, source, group, n, import_id, names, counts, progress) -> bool:
    """Fetch, check and file the members of one group. False when the source could not be read."""
    fetched, temps = [], []
    remember = "INSERT OR REPLACE INTO import_seen(key, relpath, sha256, result, import_id) VALUES(?, ?, ?, ?, ?)"
    size_all = sum(i.size for i in group.todo)

    def problem(text):
        log.warning("import: %s", text)
        if len(progress["problems"]) < 5:
            progress["problems"].append(text)

    def done(items):
        progress["done"] += len(items)
        progress["bytes_done"] += sum(i.size for i in items)

    try:
        if shutil.disk_usage(archive).free < size_all + RESERVE:
            raise ImportProblem("The archive drive is full. What was copied so far is kept.")
        for k, item in enumerate(group.todo):
            progress["message"] = item.name
            ext = naming.split_ext(item.name)[1]
            tmp = incoming / f"{TEMP_PREFIX}{n}-{k}.{ext or 'bin'}"
            temps.append(tmp)
            source.fetch(item, tmp)
            if tmp.stat().st_size != item.size:
                raise OSError("the copy has a different size")
            kind = naming.kind_of(ext)
            fetched.append({"item": item, "tmp": tmp, "ext": ext, "kind": kind, "sha": sha256_file(tmp),
                            "meta": metadata.read(str(tmp), kind) if kind in ("photo", "video") else {}})
    except ImportProblem:
        _discard(temps)
        raise
    except Exception as e:                                 # this group is tried again on the next run
        _discard(temps)
        counts["failed"] += len(group.todo)
        problem(f"{group.todo[0].name}: could not be copied ({e})")
        done(group.todo)
        return False

    fresh = []
    for f in fetched:
        rel = _known(con, archive, f["sha"], f["item"].size)
        if rel:
            _discard([f["tmp"]])
            con.execute(remember, (f["item"].key, rel, f["sha"], "duplicate", import_id))
            counts["duplicate"] += 1
            group.known.append(rel)
        elif remove.was_deleted(con, f["sha"]):            # the user deleted this photo in the app: leave it out
            _discard([f["tmp"]])
            con.execute(remember, (f["item"].key, None, f["sha"], "deleted", import_id))
            counts["deleted"] += 1
        else:
            fresh.append(f)
    # the photo names the group, then a video; of two photos (RAW + JPG) the one whose date could be read
    fresh.sort(key=lambda f: (TAKE.index(f["kind"]), not f["meta"].get("taken")))
    if fresh:
        folder, stem = _target(archive, group, fresh, source.fallback, names)
        os.makedirs(os.path.join(archive, folder), exist_ok=True)
        names.use(folder, stem)
        for f in fresh:
            name = f"{stem}.{f['ext']}" if f["ext"] else stem
            rel, dest = f"{folder}/{name}", Path(archive) / folder / name
            try:
                _place(f["tmp"], dest)
            except OSError as e:
                _discard([f["tmp"]])
                counts["failed"] += 1
                problem(f"{f['item'].name}: could not be filed ({e})")
                continue
            _register(con, rel, name, f["item"].size, int(dest.stat().st_mtime), f["sha"], f["kind"], f["meta"])
            con.execute(remember, (f["item"].key, rel, f["sha"], "new", import_id))
            counts["new"] += 1
            counts["bytes"] += f["item"].size
    con.commit()
    done(group.todo)
    return True


def _discard(temps) -> None:
    for tmp in temps:
        try:
            os.remove(tmp)
        except OSError:
            pass


# ---------------------------------------------------------------- for the Backup page

def runs(con, limit: int = 15) -> list:
    """Past imports, newest first, each with the month folders it added to."""
    out = []
    for row in con.execute("SELECT * FROM imports WHERE status <> 'running' ORDER BY id DESC LIMIT ?", (limit,)):
        run_ = dict(row)
        run_["months"] = sorted({r["relpath"].rsplit("/", 1)[0].rsplit("/", 1)[-1] for r in con.execute(
            "SELECT relpath FROM import_seen WHERE import_id = ? AND result = 'new'", (row["id"],))})
        out.append(run_)
    return out


def last_good(con, source: str = "iphone"):
    """The last import from this source that ran to the end with nothing failed."""
    row = con.execute("""SELECT * FROM imports WHERE source = ? AND status = 'done' AND failed = 0
                         ORDER BY id DESC LIMIT 1""", (source,)).fetchone()
    return dict(row) if row else None


class ImportJob:
    """Runs one import at a time in the background and keeps its progress for the Backup page."""

    def __init__(self, db_path: Path):
        self.db_path = db_path
        self.progress = {"state": "idle", "stage": "", "done": 0, "total": 0, "bytes_done": 0, "bytes_total": 0,
                         "message": "", "source": "", "origin": "", "counts": None, "problems": [], "result": None}
        self._cancel = threading.Event()
        self._lock = threading.Lock()
        self._thread = None

    @property
    def running(self) -> bool:
        return self.progress["state"] == "running"

    def start(self, archive: str, source) -> bool:
        with self._lock:
            if self.running:
                return False
            self._cancel.clear()
            self.progress.update(state="running", stage="look", done=0, total=0, bytes_done=0, bytes_total=0,
                                 message="", source=source.kind, origin=source.origin, counts=None, problems=[],
                                 result=None)
            self._thread = threading.Thread(target=self._run, args=(archive, source), name="import", daemon=True)
            self._thread.start()
            return True

    def cancel(self) -> None:
        self._cancel.set()

    def wait(self, timeout=None) -> None:
        if self._thread:
            self._thread.join(timeout)

    def _run(self, archive, source):
        try:
            result = run(self.db_path, archive, source, self.progress, self._cancel)
            self.progress.update(state=result["status"], message=result["message"], result=result)
        except Exception as e:
            log.exception("import failed")
            self.progress.update(state="error", message=str(e), result=None)
