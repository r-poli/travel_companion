"""The second copy: bring the mirror drive up to date, and check it against the archive.

Additive. A file that is on the archive and not on the mirror is copied there. A file that is already
on the mirror is never replaced or renamed, even when it differs: differences are reported, and the
user decides. Two things are removed there: the app's own half-copied files (*.pa-part), and the copy
of a photo the user deleted in the app (remove.sweep: only a file the user confirmed, and only when
the mirror's copy has that file's size). The only thing replaced is the app's own catalog copy.
Nothing on the archive is written.

Two jobs:
  copy  - list both drives, copy what is missing, then look at the mirror again and compare (name and size)
  deep  - read every file on both drives and compare the contents byte for byte (sha256); slow, can be
          stopped and carried on later, because each file remembers when it was last checked
"""
import concurrent.futures
import datetime as dt
import json
import logging
import os
import shutil
import threading
import time
from pathlib import Path

from . import catalog, remove, scanner
from .importer import sha256_file

log = logging.getLogger("photoatlas.mirror")

PART = ".pa-part"                          # a file being copied; renamed when complete and checked
RESERVE = 200 * 1024 * 1024                # never fill the drive to the last byte
GIVE_UP_AFTER = 5                          # failures in a row: a drive has gone
MAX_PROBLEMS = 50                          # how many file names a run keeps for the page


class MirrorProblem(Exception):
    """Something the user can fix. The message is shown as it is."""


def _long(path: str) -> str:
    """Windows refuses paths over 260 characters unless they are written this way."""
    if os.name == "nt":
        path = os.path.abspath(path)
        if not path.startswith("\\\\"):
            return "\\\\?\\" + path
    return path


def _join(root: str, rel: str) -> str:
    return _long(os.path.join(root, rel.replace("/", os.sep)))


def listing(root: str, cancel, tick=None) -> tuple[dict, list]:
    """-> ({relpath in lower case: (relpath, size, mtime)}, [half-copied files]) for one drive."""
    files, parts = {}, []
    for rel, name, size, mtime in scanner.walk(root, cancel, tick):
        if name.endswith(PART):
            parts.append(rel)
        else:
            files[rel.lower()] = (rel, size, mtime)
    return files, parts


def _require(archive: str, mirror: str) -> None:
    if not archive or not os.path.isdir(archive):
        raise MirrorProblem("The main drive is not connected. Plug it in, or check Settings.")
    if not mirror:
        raise MirrorProblem("No second drive has been chosen yet. Add its folder in Settings.")
    if not os.path.isdir(mirror):
        raise MirrorProblem("The second drive is not connected. Plug it in, or check Settings.")


def _note(problems: list, text: str) -> None:
    log.warning("mirror: %s", text)
    if len(problems) < MAX_PROBLEMS:
        problems.append(text)


def _copy(src: str, dst: str, size: int, mtime: int) -> None:
    """Copy one file under a temporary name, check it, then give it its real name. Never replaces a file."""
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    part = dst + PART
    try:
        shutil.copyfile(src, part)
        if os.path.getsize(part) != size:
            raise OSError("the copy has a different size")
        os.utime(part, (mtime, mtime))
        if os.path.lexists(dst):
            raise FileExistsError("a file with this name is already there")
        os.rename(part, dst)
    except BaseException:
        try:
            os.remove(part)
        except OSError:
            pass
        raise


def _compare(a: dict, m: dict, counts: dict, problems: list) -> None:
    """Archive listing against mirror listing: what is missing, what differs, what is extra."""
    counts["checked"] = len(a)
    for key, (rel, size, _) in sorted(a.items()):
        there = m.get(key)
        if there is None:
            counts["missing"] += 1
            _note(problems, f"{rel}: not on the second drive")
        elif there[1] != size:
            counts["different"] += 1
            _note(problems, f"{rel}: the two copies have different sizes ({size:,} and {there[1]:,} bytes)")
    counts["extra"] = sum(1 for key in m if key not in a)


def _start(con, kind: str) -> int:
    run_id = con.execute("INSERT INTO mirror_runs(kind, started, status, generation) VALUES(?, ?, 'running', ?)",
                         (kind, dt.datetime.now().isoformat(timespec="seconds"), catalog.generation(con))).lastrowid
    con.commit()
    return run_id


def _finish(con, run_id: int, status: str, message: str, counts: dict, problems: list) -> None:
    con.execute("""UPDATE mirror_runs SET finished = ?, status = ?, copied = ?, bytes = ?, failed = ?, checked = ?,
                   missing = ?, different = ?, extra = ?, message = ?, problems = ?, removed = ? WHERE id = ?""",
                (dt.datetime.now().isoformat(timespec="seconds"), status, counts["copied"], counts["bytes"],
                 counts["failed"], counts["checked"], counts["missing"], counts["different"], counts["extra"],
                 message, json.dumps(problems), counts["removed"], run_id))
    con.commit()


def _counts() -> dict:
    return {"copied": 0, "bytes": 0, "failed": 0, "checked": 0, "missing": 0, "different": 0, "extra": 0,
            "removed": 0}


def run_copy(db_path: Path, archive: str, mirror: str, progress: dict, cancel: threading.Event,
             remover=None) -> dict:
    """Remove from the mirror what the user deleted on the archive, copy what the mirror lacks, then
    compare the two drives by name and size. `remover` takes one file away (see remove.discard)."""
    counts, problems = _counts(), []
    progress.update(counts=counts, problems=problems)
    con = catalog.connect(db_path)
    run_id = _start(con, "copy")
    status, message = "error", ""

    def tick():
        progress["done"] += 1

    try:
        _require(archive, mirror)
        scanner.look(db_path, archive, progress, cancel)   # so the catalog, and its copy on the mirror, are current
        con.execute("UPDATE mirror_runs SET generation = ? WHERE id = ?", (catalog.generation(con), run_id))
        con.commit()                                       # what is on the drive from here on is what gets copied
        progress.update(stage="tidy", done=0, total=0, message="")
        counts["removed"] = remove.sweep(con, archive, mirror, remover, problems)   # the user's own deletions only
        progress.update(stage="list", done=0, total=0, message="")
        a, _ = listing(archive, cancel, tick)
        m, parts = listing(mirror, cancel, tick)
        for rel in parts:                                  # left by a run that was cut off: the app's own files
            try:
                os.remove(_join(mirror, rel))
            except OSError as e:
                log.warning("cannot clear %s: %s", rel, e)
        todo = sorted((a[key] for key in a if key not in m), key=lambda f: f[0].lower())
        progress.update(stage="copy", done=0, total=len(todo), bytes_done=0, bytes_total=sum(f[1] for f in todo),
                        message="")
        failures = 0
        for rel, size, mtime in todo:
            if cancel.is_set():
                raise scanner.Cancelled
            progress["message"] = rel
            if shutil.disk_usage(mirror).free < size + RESERVE:
                raise MirrorProblem("The second drive is full. What was copied so far is kept.")
            try:
                _copy(_join(archive, rel), _join(mirror, rel), size, mtime)
                counts["copied"] += 1
                counts["bytes"] += size
                failures = 0
            except OSError as e:
                counts["failed"] += 1
                failures += 1
                _note(problems, f"{rel}: could not be copied ({e})")
                if failures >= GIVE_UP_AFTER:
                    raise MirrorProblem("A drive stopped answering. What was copied so far is kept. "
                                        "Check both drives and start again.")
            progress["done"] += 1
            progress["bytes_done"] += size
        # duplicates wait until the photo kept in their place is here: the copy above may just have brought it
        counts["removed"] += remove.sweep(con, archive, mirror, remover, problems, copies=True)
        progress.update(stage="check", done=0, total=0, message="")
        m, _ = listing(mirror, cancel, tick)               # look at what is really there now
        _compare(a, m, counts, problems)
        try:
            catalog.backup_to(con, Path(mirror) / scanner.CATALOG_COPY)
        except Exception as e:
            log.warning("catalog copy not written to the mirror: %s", e)
        status = "done"
    except scanner.Cancelled:
        status = "cancelled"
    except MirrorProblem as e:
        message = str(e)
    except Exception as e:
        log.exception("mirror failed")
        message = f"The copy stopped unexpectedly ({type(e).__name__}). Details are in the log file."
    finally:
        try:
            _finish(con, run_id, status, message, counts, problems)
        finally:
            con.close()
    ok = status == "done" and not (counts["failed"] or counts["missing"] or counts["different"])
    return dict(counts, status=status, message=message, id=run_id, kind="copy", ok=ok)


def run_deep(db_path: Path, archive: str, mirror: str, progress: dict, cancel: threading.Event) -> dict:
    """Compare the contents of both copies of every file. Files never checked, or checked longest ago, go first."""
    counts, problems = _counts(), []
    progress.update(counts=counts, problems=problems)
    con = catalog.connect(db_path)
    run_id = _start(con, "deep")
    status, message = "error", ""
    try:
        _require(archive, mirror)
        scanner.look(db_path, archive, progress, cancel)   # the catalog must know every file on the drive
        rows = con.execute("""SELECT id, relpath, size, sha256 FROM files WHERE missing = 0
                              ORDER BY verified IS NOT NULL, verified, relpath""").fetchall()
        progress.update(stage="deep", done=0, total=len(rows), bytes_done=0, bytes_total=sum(r["size"] for r in rows),
                        message="")
        last_commit, failures = time.monotonic(), 0
        with concurrent.futures.ThreadPoolExecutor(2) as pool:          # one reader per drive
            for row in rows:
                if cancel.is_set():
                    raise scanner.Cancelled
                rel = row["relpath"]
                progress["message"] = rel
                src, dst = _join(archive, rel), _join(mirror, rel)
                if not os.path.isfile(dst):
                    counts["missing"] += 1
                    _note(problems, f"{rel}: not on the second drive")
                else:
                    try:
                        ours, theirs = pool.submit(sha256_file, src), pool.submit(sha256_file, dst)
                        ours, theirs = ours.result(), theirs.result()
                        failures = 0
                    except OSError as e:
                        counts["failed"] += 1
                        failures += 1
                        _note(problems, f"{rel}: could not be read ({e})")
                        if failures >= GIVE_UP_AFTER:
                            raise MirrorProblem("A drive stopped answering. What was checked so far is kept.")
                        ours = theirs = None
                    if ours is not None:
                        counts["checked"] += 1
                        counts["bytes"] += row["size"]
                        if ours == theirs:
                            con.execute("UPDATE files SET sha256 = ?, verified = ? WHERE id = ?",
                                        (ours, dt.datetime.now().isoformat(timespec="seconds"), row["id"]))
                        else:
                            counts["different"] += 1
                            known = row["sha256"]
                            which = ("the copy on the second drive is damaged" if known == ours
                                     else "the copy on the main drive is damaged" if known == theirs
                                     else "the two copies differ")
                            _note(problems, f"{rel}: {which}")
                            con.execute("UPDATE files SET verified = NULL WHERE id = ?", (row["id"],))
                progress["done"] += 1
                progress["bytes_done"] += row["size"]
                if time.monotonic() - last_commit > 2:
                    con.commit()
                    last_commit = time.monotonic()
        status = "done"
    except scanner.Cancelled:
        status = "cancelled"
    except MirrorProblem as e:
        message = str(e)
    except Exception as e:
        log.exception("deep check failed")
        message = f"The check stopped unexpectedly ({type(e).__name__}). Details are in the log file."
    finally:
        try:
            con.commit()                                   # keep what was checked, also after Stop
            _finish(con, run_id, status, message, counts, problems)
        finally:
            con.close()
    ok = status == "done" and not (counts["failed"] or counts["missing"] or counts["different"])
    return dict(counts, status=status, message=message, id=run_id, kind="deep", ok=ok)


def runs(con, limit: int = 10) -> list:
    out = []
    for row in con.execute("SELECT * FROM mirror_runs WHERE status <> 'running' ORDER BY id DESC LIMIT ?", (limit,)):
        run = dict(row)
        try:
            run["problems"] = json.loads(run["problems"] or "[]")
        except ValueError:
            run["problems"] = []
        out.append(run)
    return out


class MirrorJob:
    """Runs one copy or deep check at a time in the background and keeps its progress for the Backup page."""

    def __init__(self, db_path: Path, remover=None):
        self.db_path = db_path
        self.remover = remover              # takes one file away (remove.discard); a stand-in in tests
        self.progress = {"state": "idle", "kind": "", "stage": "", "done": 0, "total": 0, "bytes_done": 0,
                         "bytes_total": 0, "message": "", "counts": None, "problems": [], "result": None}
        self._cancel = threading.Event()
        self._lock = threading.Lock()
        self._thread = None

    @property
    def running(self) -> bool:
        return self.progress["state"] == "running"

    def start(self, kind: str, archive: str, mirror: str) -> bool:
        with self._lock:
            if self.running:
                return False
            self._cancel.clear()
            self.progress.update(state="running", kind=kind, stage="list", done=0, total=0, bytes_done=0,
                                 bytes_total=0, message="", counts=None, problems=[], result=None)
            self._thread = threading.Thread(target=self._run, args=(kind, archive, mirror), name="mirror", daemon=True)
            self._thread.start()
            return True

    def cancel(self) -> None:
        self._cancel.set()

    def wait(self, timeout=None) -> None:
        if self._thread:
            self._thread.join(timeout)

    def _run(self, kind, archive, mirror):
        try:
            if kind == "deep":
                result = run_deep(self.db_path, archive, mirror, self.progress, self._cancel)
            else:
                result = run_copy(self.db_path, archive, mirror, self.progress, self._cancel, self.remover)
            self.progress.update(state=result["status"], message=result["message"], result=result)
        except Exception as e:
            log.exception("mirror job failed")
            self.progress.update(state="error", message=str(e), result=None)
