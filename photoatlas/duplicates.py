"""Finding duplicates: exact copies (the same bytes) and look-alikes (the same picture, saved again).

Nothing here deletes anything. The screen shows the groups, the user chooses, and remove.py deletes.

  Exact copies  two tiles with the same sha256. Only files that share their size with another file
                are fingerprinted, so the whole archive does not have to be read.
  Look-alikes   photos whose small picture is nearly the same: two 64-bit "difference hashes" of the
                thumbnail (`files.look`). It finds a photo that was resized or saved again. It cannot
                tell a burst of near-identical shots from copies, which is why look-alikes are shown
                side by side and the app never chooses among them.

Tried on made-up pictures only. Not yet run on a real archive.
"""
import datetime as dt
import logging
import os
import re
import threading
import time
from pathlib import Path

from . import catalog, library, scanner, thumbs
from .importer import sha256_file

log = logging.getLogger("photoatlas.duplicates")
NEAR = 4                                   # look-alikes differ in at most this many of the 64 bits, in each half
TINT = 12                                  # and their average colour by at most this much (of 255) per channel
LOOK = 38                                  # the length of a look: 16 + 16 + 6 hex digits
PLAIN = 8                                  # fewer bits than this set (or unset): too plain a picture to compare
BANDS = ((0, 13), (13, 13), (26, 13), (39, 13), (52, 12))   # 5 pieces: two halves within NEAR share one of them
MAX_BUCKET = 300
MAX_GROUPS = 200                           # groups of each kind sent to the page at once
_COUNTER = re.compile(r"_\d{1,3}$")

# tiles that share their size with another tile: the only ones that can be exact copies
_SAME_SIZE = f"""size IN (SELECT size FROM files WHERE {library.SHOWN} GROUP BY size HAVING COUNT(*) > 1)"""


class Problem(Exception):
    """Something the user can fix. The message is shown as it is."""


# ---------------------------------------------------------------- the look of a picture

def look_of(image) -> str:
    """A description of what a picture looks like, as 38 hex digits. Two halves of 64 bits: for each of
    8 x 8 spots, is it brighter than the spot to its right; and is it brighter than the spot below it.
    Then the picture's average colour (red, green, blue).
    The same picture at another size, or saved again, gives (nearly) the same."""
    tint = image.convert("RGB").resize((1, 1), thumbs.Image.Resampling.BOX).tobytes()
    grey = image.convert("L")
    across = grey.resize((9, 8), thumbs.Image.Resampling.LANCZOS).tobytes()
    down = grey.resize((8, 9), thumbs.Image.Resampling.LANCZOS).tobytes()
    bits = 0
    for y in range(8):
        for x in range(8):
            bits = (bits << 1) | (across[y * 9 + x] > across[y * 9 + x + 1])
    for y in range(8):
        for x in range(8):
            bits = (bits << 1) | (down[y * 8 + x] > down[(y + 1) * 8 + x])
    return f"{bits:032x}{tint.hex()}"


def distance(a: int, b: int) -> int:
    return bin(a ^ b).count("1")


def _plain(value: int) -> bool:
    return not PLAIN <= bin(value).count("1") <= 64 - PLAIN


def alike(a: str, b: str) -> bool:
    """Do two looks belong to the same picture? Both halves and the average colour must be nearly the same."""
    return (distance(int(a[:16], 16), int(b[:16], 16)) <= NEAR
            and distance(int(a[16:32], 16), int(b[16:32], 16)) <= NEAR
            and all(abs(x - y) <= TINT for x, y in zip(bytes.fromhex(a[32:]), bytes.fromhex(b[32:]))))


# ---------------------------------------------------------------- the search (a background job)

def _looks_todo(con) -> list:
    rows = con.execute(f"""SELECT id, relpath, ext, kind, size, mtime, missing FROM files
                           WHERE {library.SHOWN} AND kind = 'photo' AND look IS NULL ORDER BY date DESC""").fetchall()
    return [r for r in rows if thumbs.supported(r["ext"])]


def waiting(con) -> dict:
    """How many files the search has not compared yet."""
    copies = con.execute(f"SELECT COUNT(*) FROM files WHERE {library.SHOWN} AND sha256 IS NULL AND {_SAME_SIZE}").fetchone()[0]
    return {"copies": copies, "looks": len(_looks_todo(con)) if thumbs.Image is not None else 0}


def find(data: Path, db_path: Path, archive: str, progress: dict, cancel: threading.Event) -> dict:
    """Fingerprint the files that could be exact copies, then note the look of every photo.
    Reads only. What it works out is kept per file, so a stopped search carries on where it was."""
    out = {"status": "error", "message": "", "hashed": 0, "looked": 0, "failed": 0}
    con = catalog.connect(db_path)
    last = time.monotonic()

    def step():
        nonlocal last
        progress["done"] += 1
        if cancel.is_set():
            raise scanner.Cancelled
        if time.monotonic() - last > 2:
            con.commit()
            last = time.monotonic()

    try:
        if not archive or not os.path.isdir(archive):
            raise Problem("The main drive is not connected. Plug it in, or check Settings.")
        rows = con.execute(f"""SELECT id, relpath, missing FROM files
                               WHERE {library.SHOWN} AND sha256 IS NULL AND {_SAME_SIZE} ORDER BY size""").fetchall()
        progress.update(stage="copies", done=0, total=len(rows), message="")
        for row in rows:
            path = thumbs.source_path(archive, row)
            try:
                if path is None:
                    raise OSError("not found")
                con.execute("UPDATE files SET sha256 = ? WHERE id = ?", (sha256_file(path), row["id"]))
                out["hashed"] += 1
            except OSError as e:
                if not os.path.isdir(archive):
                    raise Problem("The main drive was disconnected. What was compared so far is kept.") from e
                out["failed"] += 1
            step()
        con.commit()
        if thumbs.Image is not None:
            rows = _looks_todo(con)
            progress.update(stage="looks", done=0, total=len(rows), message="")
            for row in rows:
                look = ""                                  # '' = no picture to compare; not tried again
                picture = thumbs.thumbnail(data, archive, row)
                if picture is not None:
                    try:
                        with thumbs.Image.open(picture) as im:
                            look = look_of(im)
                    except Exception as e:
                        log.warning("cannot look at %s: %s", row["relpath"], e)
                elif not os.path.isdir(archive):
                    raise Problem("The main drive was disconnected. What was compared so far is kept.")
                con.execute("UPDATE files SET look = ? WHERE id = ?", (look, row["id"]))
                out["looked"] += 1
                step()
        catalog.set_meta(con, "dups_looked", dt.datetime.now().isoformat(timespec="seconds"))
        out["status"] = "done"
    except scanner.Cancelled:
        out["status"] = "cancelled"
    except Problem as e:
        out["message"] = str(e)
    except Exception as e:
        log.exception("the search for duplicates failed")
        out["message"] = f"The search stopped unexpectedly ({type(e).__name__}). Details are in the log file."
    finally:
        try:
            con.commit()
        finally:
            con.close()
    return out


# ---------------------------------------------------------------- the groups

_MEMBER = f"""SELECT {library.ITEM}, relpath, sha256, look, conforms, in_month,
                     (SELECT COUNT(*) FROM files t WHERE t.twin_of = files.id AND t.missing = 0) twins FROM files"""


def _member(row, keep=None) -> dict:
    m = {k: row[k] for k in ("id", "name", "ext", "kind", "date", "label", "mtime", "size", "placed", "duration",
                             "live", "fav", "best", "twins")}
    m["folder"] = row["relpath"].rpartition("/")[0]
    if keep is not None:
        m["keep"] = row["id"] == keep
    return m


def _best(rows):
    """Of exact copies, the one to keep: with its RAW or clip, filed and named by the convention, without
    a counter at the end of its name, the shortest name, the oldest in the catalog."""
    return min(rows, key=lambda r: (not r["twins"], not (r["conforms"] and r["in_month"]),
                                    bool(_COUNTER.search(r["name"].rsplit(".", 1)[0])), len(r["name"]), r["id"]))["id"]


def exact(con) -> dict:
    rows = con.execute(f"""{_MEMBER} WHERE {library.SHOWN} AND sha256 IN (
                               SELECT sha256 FROM files WHERE {library.SHOWN} AND sha256 IS NOT NULL AND sha256 <> ''
                               GROUP BY sha256 HAVING COUNT(*) > 1)
                           ORDER BY date DESC, sha256, name""").fetchall()
    by = {}
    for r in rows:
        by.setdefault(r["sha256"], []).append(r)
    groups, extra, size = [], 0, 0
    for members in by.values():
        keep = _best(members)
        extra += len(members) - 1
        size += sum(r["size"] for r in members if r["id"] != keep)
        groups.append([_member(r, keep) for r in sorted(members, key=lambda r: (r["id"] != keep, r["name"]))])
    return {"groups": groups[:MAX_GROUPS], "total": len(groups), "extra": extra, "bytes": size}


def similar(con) -> dict:
    rows = [r for r in con.execute(f"{_MEMBER} WHERE {library.SHOWN} AND kind = 'photo' AND length(look) = {LOOK}")
            if not (_plain(int(r["look"][:16], 16)) or _plain(int(r["look"][16:32], 16)))]
    # A group is a photo (the biggest file first: most likely the original) and the photos that look like
    # *it*. Not "A like B, B like C": that would chain a long series of similar shots into one group.
    rows.sort(key=lambda r: (-r["size"], r["id"]))
    looks = [(int(r["look"][:16], 16), int(r["look"][16:32], 16), bytes.fromhex(r["look"][32:])) for r in rows]
    pieces = lambda value: [(n, (value >> shift) & ((1 << width) - 1)) for n, (shift, width) in enumerate(BANDS)]
    buckets = {}
    for i, look in enumerate(looks):                       # the first half finds the candidates
        for piece in pieces(look[0]):
            buckets.setdefault(piece, []).append(i)
    lead = {}                                              # photo -> the photo it looks like
    for i, (across, down, tint) in enumerate(looks):
        if i in lead:
            continue
        lead[i] = i
        for piece in pieces(across):
            for j in buckets[piece][:MAX_BUCKET]:
                if j not in lead and distance(across, looks[j][0]) <= NEAR and distance(down, looks[j][1]) <= NEAR \
                        and all(abs(x - y) <= TINT for x, y in zip(tint, looks[j][2])):
                    lead[j] = i
    by = {}
    for i, first in lead.items():
        by.setdefault(first, []).append(rows[i])
    skipped = {r["key"] for r in con.execute("SELECT key FROM not_dups")}
    groups = []
    for members in by.values():
        if len(members) < 2:
            continue
        same = {}                                          # exact copies are listed above: here they count as one photo
        for r in members:
            same.setdefault(r["sha256"] or r["id"], []).append(r)
        members = [next(r for r in rows_ if r["id"] == _best(rows_)) for rows_ in same.values()]
        if len(members) < 2 or _key(r["id"] for r in members) in skipped:
            continue
        members.sort(key=lambda r: (-r["size"], r["name"]))            # the biggest file first: most likely the original
        groups.append(members)
    groups.sort(key=lambda g: max(r["date"] or "" for r in g), reverse=True)
    return {"groups": [[_member(r) for r in g] for g in groups[:MAX_GROUPS]], "total": len(groups)}


def _key(ids) -> str:
    return "-".join(str(i) for i in sorted(ids))


def skip(con, ids) -> bool:
    """The user says these look-alikes are different photos: do not show this group again."""
    if not isinstance(ids, list) or len(ids) < 2 or not all(isinstance(i, int) and not isinstance(i, bool) for i in ids):
        return False
    con.execute("INSERT OR REPLACE INTO not_dups(key, at) VALUES(?, ?)",
                (_key(ids), dt.datetime.now().isoformat(timespec="seconds")))
    con.commit()
    return True


def listing(con) -> dict:
    """What the Duplicates page shows when no search is running (it reads the whole catalog once)."""
    return {"exact": exact(con), "similar": similar(con), "waiting": waiting(con),
            "looked": catalog.get_meta(con, "dups_looked"), "pictures": thumbs.Image is not None}


class DupJob:
    """Runs the search in the background and keeps its progress for the Duplicates page."""

    def __init__(self, data: Path, db_path: Path):
        self.data, self.db_path = data, db_path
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
            self.progress.update(state="running", stage="copies", done=0, total=0, message="", result=None)
            self._thread = threading.Thread(target=self._run, args=(archive,), name="duplicates", daemon=True)
            self._thread.start()
            return True

    def cancel(self) -> None:
        self._cancel.set()

    def wait(self, timeout=None) -> None:
        if self._thread:
            self._thread.join(timeout)

    def _run(self, archive):
        try:
            result = find(self.data, self.db_path, archive, self.progress, self._cancel)
            self.progress.update(state=result["status"], message=result["message"], result=result)
        except Exception as e:
            log.exception("duplicates job failed")
            self.progress.update(state="error", message=str(e), result=None)
