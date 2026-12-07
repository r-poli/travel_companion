"""Export for phone: copies the original files of chosen photos into a folder the user names.

The files are copied byte for byte: no conversion, no resizing, nothing written into them. The archive
is only read. In the folder nothing is ever replaced: a file that is already there (same name, size
and date) is left as it is, and another file that has the name makes the copy "name (2).jpg".
The only thing removed there is the app's own half-written file (*.pa-part) when a copy fails.

Tried on made-up files and a folder on the PC only. Not yet tried with a phone or a cloud folder.
"""
import logging
import os
import shutil
import threading
from pathlib import Path

from . import catalog, library, scanner, settings, thumbs

log = logging.getLogger("photoatlas.export")
MAX_AT_ONCE = 500                          # hand-picked photos in one request; a whole mark has no limit
PART = ".pa-part"                          # a file being copied; renamed when complete and checked
RESERVE = 50 * 1024 * 1024                 # never fill the drive to the last byte
GIVE_UP_AFTER = 5                          # failures in a row: a drive has gone
BLOCK = 1024 * 1024
COLS = "id, relpath, name, ext, kind, size, mtime, missing"


class ExportProblem(Exception):
    """Something the user can fix. The message is shown as it is."""


def files(con, ids=None, mark: str = "", attached: bool = False) -> tuple[int, list]:
    """-> (how many photos, the rows of the files to copy). Either a mark (every Favourite, every Best
    photo) or a list of ids. `attached`: the RAW file and the Live Photo clip of a photo go too."""
    if mark in library.MARKS:
        leads = con.execute(f"""SELECT {COLS} FROM files WHERE {library.SHOWN} AND {library.MARKS[mark]}
                                ORDER BY date, name, id""").fetchall()
    elif isinstance(ids, list):
        ids = [i for i in dict.fromkeys(ids) if isinstance(i, int) and not isinstance(i, bool)][:MAX_AT_ONCE]
        leads = con.execute(f"""SELECT {COLS} FROM files WHERE id IN ({",".join("?" * len(ids)) or "NULL"})
                                AND {library.SHOWN} ORDER BY date, name, id""", ids).fetchall()
    else:
        leads = []
    rows = []
    for lead in leads:
        rows.append(lead)
        if attached:
            rows += con.execute(f"SELECT {COLS} FROM files WHERE twin_of = ? AND missing = 0 ORDER BY name",
                                (lead["id"],)).fetchall()
    return len(leads), rows


def plan(con, ids=None, mark: str = "", attached: bool = False) -> dict:
    """What an export would copy, for the dialog. Nothing is touched."""
    photos, rows = files(con, ids, mark, attached)
    return {"photos": photos, "files": len(rows), "bytes": sum(r["size"] for r in rows)}


def folder(dest, archive: str, mirror: str, data) -> str:
    """The folder to copy into, checked -> its full path. It must not be part of the archive, of the
    second drive's copy or of the app's own data: the app writes there by other rules."""
    text = str(dest or "").strip().strip('"')
    if not text or not os.path.isabs(text):
        raise ExportProblem("Choose the folder to copy the photos into.")
    text = os.path.abspath(text)
    for other, what in ((archive, "your photo archive"), (mirror, "the second drive's copy of your photos"),
                        (str(data), "the app's own data folder")):
        if other and settings._same_or_inside(text, other):
            raise ExportProblem(f"Choose a folder of its own, away from {what}.")
    if os.path.lexists(text) and not os.path.isdir(text):
        raise ExportProblem("That is a file, not a folder.")
    if not os.path.isdir(text) and not os.path.isdir(os.path.dirname(text)):
        raise ExportProblem("That folder does not exist. Choose one that does, or add one new name at its end.")
    return text


def _same(path: str, size: int, mtime: int) -> bool:
    """Is this the file an earlier export put there? Same size and the same date, to 2 seconds (the
    date steps of the drives phones and memory cards use)."""
    try:
        st = os.stat(path)
    except OSError:
        return False
    return st.st_size == size and abs(int(st.st_mtime) - mtime) <= 2


def _target(dest: str, name: str, size: int, mtime: int) -> str | None:
    """Where a file goes in the folder: under its own name, or "name (2).ext" when another file has it.
    None when the file is already there."""
    stem, dot, ext = name.rpartition(".")
    if not dot:
        stem, ext = name, ""
    for n in range(1, 1000):
        path = os.path.join(dest, name if n == 1 else f"{stem} ({n}){dot}{ext}")
        if not os.path.lexists(path):
            return path
        if _same(path, size, mtime):
            return None
    raise OSError("too many files with this name in the folder")


def _copy(src: str, dst: str, size: int, mtime: int, progress: dict, cancel: threading.Event) -> None:
    """Copy one file under a temporary name, check it, then give it its real name. Never replaces a file."""
    part = dst + PART
    try:
        with open(src, "rb") as fin, open(part, "wb") as fout:
            while True:
                if cancel.is_set():
                    raise scanner.Cancelled
                block = fin.read(BLOCK)
                if not block:
                    break
                fout.write(block)
                progress["bytes_done"] += len(block)
        if os.path.getsize(part) != size:
            raise OSError("the copy has a different size")
        os.utime(part, (mtime, mtime))
        if os.path.lexists(dst):
            raise FileExistsError("a file with this name is already there")
        os.rename(part, dst)
    except BaseException:
        try:
            os.remove(part)                                # the app's own half-written file, nothing else
        except OSError:
            pass
        raise


def run(db_path: Path, archive: str, dest: str, progress: dict, cancel: threading.Event,
        ids=None, mark: str = "", attached: bool = False) -> dict:
    """Copy the chosen photos' files into `dest` (already checked by `folder`)."""
    out = {"status": "error", "message": "", "folder": dest, "photos": 0, "files": 0, "copied": 0, "already": 0,
           "bytes": 0, "failed": [], "failed_n": 0}
    try:
        if not archive or not os.path.isdir(archive):
            raise ExportProblem("The main drive is not connected. Plug it in to export photos.")
        con = catalog.connect(db_path)
        try:
            out["photos"], rows = files(con, ids, mark, attached)
        finally:
            con.close()
        if not rows:
            raise ExportProblem("There is nothing to export.")
        out["files"] = len(rows)
        progress.update(done=0, total=len(rows), bytes_done=0, bytes_total=sum(r["size"] for r in rows), message="")
        os.makedirs(dest, exist_ok=True)
        failures = 0
        for row in rows:
            if cancel.is_set():
                raise scanner.Cancelled
            progress["message"] = row["name"]
            before = progress["bytes_done"]
            try:
                src = thumbs.source_path(archive, row)
                if src is None:
                    raise OSError("the file was not found on the drive")
                target = _target(dest, row["name"], row["size"], row["mtime"])
                if target is None:
                    out["already"] += 1
                else:
                    if shutil.disk_usage(dest).free < row["size"] + RESERVE:
                        raise ExportProblem("The folder's drive is full. What was copied so far is kept.")
                    _copy(src, target, row["size"], row["mtime"], progress, cancel)
                    out["copied"] += 1
                    out["bytes"] += row["size"]
                failures = 0
            except OSError as e:
                log.warning("cannot export %s: %s", row["relpath"], e)
                out["failed_n"] += 1
                failures += 1
                if len(out["failed"]) < 20:
                    out["failed"].append(row["name"])
                if failures >= GIVE_UP_AFTER:
                    raise ExportProblem("A drive stopped answering. What was copied so far is kept. "
                                        "Check the drive and the folder, and export again.") from e
            progress["bytes_done"] = before + row["size"]
            progress["done"] += 1
        out["status"] = "done"
    except scanner.Cancelled:
        out["status"] = "cancelled"
    except ExportProblem as e:
        out["message"] = str(e)
    except OSError as e:
        log.warning("export to %s failed: %s", dest, e)
        out["message"] = f"The folder could not be written to ({e.strerror or type(e).__name__})."
    except Exception as e:
        log.exception("export failed")
        out["message"] = f"The export stopped unexpectedly ({type(e).__name__}). Details are in the log file."
    return out


class ExportJob:
    """Runs one export in the background and keeps its progress for the dialog."""

    def __init__(self, db_path: Path):
        self.db_path = db_path
        self.progress = {"state": "idle", "done": 0, "total": 0, "bytes_done": 0, "bytes_total": 0, "message": "",
                         "result": None}
        self._cancel = threading.Event()
        self._lock = threading.Lock()
        self._thread = None

    @property
    def running(self) -> bool:
        return self.progress["state"] == "running"

    def start(self, archive: str, dest: str, ids=None, mark: str = "", attached: bool = False) -> bool:
        with self._lock:
            if self.running:
                return False
            self._cancel.clear()
            self.progress.update(state="running", done=0, total=0, bytes_done=0, bytes_total=0, message="", result=None)
            self._thread = threading.Thread(target=self._run, args=(archive, dest, ids, mark, attached),
                                            name="export", daemon=True)
            self._thread.start()
            return True

    def cancel(self) -> None:
        self._cancel.set()

    def wait(self, timeout=None) -> None:
        if self._thread:
            self._thread.join(timeout)

    def _run(self, archive, dest, ids, mark, attached):
        try:
            result = run(self.db_path, archive, dest, self.progress, self._cancel, ids, mark, attached)
            self.progress.update(state=result["status"], message=result["message"], result=result)
        except Exception as e:
            log.exception("export job failed")
            self.progress.update(state="error", message=str(e), result=None)
