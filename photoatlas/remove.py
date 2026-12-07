"""Deleting photos the user asked to delete: the only code that removes a file from either drive.

A photo goes together with what belongs to it (its RAW file, its Live Photo clip, its edit file).
It is sent to the Windows Recycle Bin when the drive has one, otherwise it is removed for good; the
page says which before the user confirms. Every deletion is written down in the catalog (`deleted`):
that is the list the user can read, what lets the next backup remove the same file from the second
drive (`sweep`), and what keeps an iPhone backup from bringing the photo back (`was_deleted`).

The Recycle Bin call has been run on made-up files only. Not yet tried on a real archive drive.
"""
import datetime as dt
import hashlib
import logging
import os

from . import catalog, library

log = logging.getLogger("photoatlas.remove")
MAX_AT_ONCE = 500                          # photos in one request
COLS = "id, relpath, name, ext, kind, size, mtime, sha256, date, missing, fav, best"
GONE = 2                                   # files.missing for a file the user deleted (1 = it just vanished)
DRIVE_FIXED = 3
# SHFileOperation: no progress window, no "are you sure" (the app has asked), keep it in the bin, no
# error window, and let Windows itself warn if it would destroy the file instead of keeping it.
FO_DELETE, FLAGS = 3, 0x0004 | 0x0010 | 0x0040 | 0x0400 | 0x4000


class Changed(Exception):
    """What would be deleted is no longer what the user was shown."""


# ---------------------------------------------------------------- taking a file away

def has_bin(path) -> bool:
    """Does the drive of this path keep deleted files in the Windows Recycle Bin? Built-in drives and
    USB hard drives do; memory sticks, cards and network folders do not."""
    if os.name != "nt":
        return False
    try:
        import ctypes
        root = os.path.splitdrive(os.path.abspath(str(path)))[0]
        return bool(root) and ctypes.windll.kernel32.GetDriveTypeW(root + "\\") == DRIVE_FIXED
    except Exception as e:
        log.warning("cannot tell whether %s has a Recycle Bin: %s", path, e)
        return False


def to_bin(path) -> None:
    """Send one file to the Windows Recycle Bin."""
    import ctypes
    from ctypes import wintypes

    class Operation(ctypes.Structure):
        _pack_ = 1 if ctypes.sizeof(ctypes.c_void_p) == 4 else 8
        _fields_ = [("hwnd", wintypes.HWND), ("func", wintypes.UINT), ("source", ctypes.c_void_p),
                    ("target", ctypes.c_void_p), ("flags", ctypes.c_ushort), ("aborted", wintypes.BOOL),
                    ("mappings", ctypes.c_void_p), ("title", ctypes.c_void_p)]

    names = ctypes.create_unicode_buffer(os.path.abspath(str(path)) + "\0")     # the list ends with two zeros
    op = Operation(None, FO_DELETE, ctypes.addressof(names), None, FLAGS, False, None, None)
    code = ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op))
    if code or op.aborted:
        raise OSError(f"Windows did not move it to the Recycle Bin (code {code})")


def discard(path) -> str:
    """Take one file away -> 'bin' (it can be restored from the Recycle Bin) or 'gone' (it cannot)."""
    if has_bin(path):
        to_bin(path)
        return "bin"
    os.remove(path)
    return "gone"


def _sha256(path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _inside(root: str, rel: str) -> str | None:
    """The full path of a catalog name under a drive's folder, never outside it."""
    if not root:
        return None
    root = os.path.abspath(root)
    full = os.path.abspath(os.path.join(root, rel))
    return full if os.path.commonpath([root, full]) == root and full != root else None


# ---------------------------------------------------------------- what goes with a photo

def _same_stem(con, stem: str, where: str) -> list:
    """Files in the same folder with the same name before the dot."""
    rows = con.execute(f"SELECT {COLS} FROM files WHERE relpath >= ? AND relpath < ? AND missing = 0 AND {where}",
                       (stem + ".", stem + "/")).fetchall()
    return [r for r in rows if r["relpath"].rsplit(".", 1)[0].lower() == stem.lower()]


def _pairs(keep) -> dict:
    """{id of a copy to delete: id of the photo kept in its place}, from what the Duplicates page sent."""
    out = {}
    if isinstance(keep, dict):
        for drop, kept in keep.items():
            try:
                drop = int(drop)                           # the keys of a JSON object arrive as text
            except (TypeError, ValueError):
                continue
            if isinstance(kept, int) and not isinstance(kept, bool) and kept != drop:
                out[drop] = kept
    return out


def _groups(con, ids, keep=None) -> tuple[list, str]:
    """-> ([(photo row, [rows of the files that go with it], id of the photo kept in its place or None)],
    a fingerprint of exactly that list).

    With `keep` (duplicates) a photo is only in the list when the photo kept in its place is a tile of the
    Library that is not being deleted in the same go: the last photo of a group can never be deleted this way."""
    if not isinstance(ids, list):
        return [], ""
    ids = [i for i in dict.fromkeys(ids) if isinstance(i, int) and not isinstance(i, bool)][:MAX_AT_ONCE]
    if not ids:
        return [], ""
    leads = con.execute(f"""SELECT {COLS} FROM files WHERE id IN ({",".join("?" * len(ids))}) AND {library.SHOWN}
                            ORDER BY date, name, id""", ids).fetchall()
    going = {r["id"] for r in leads}
    pairs = {}
    if keep is not None:
        pairs = {k: v for k, v in _pairs(keep).items() if k in going and v not in going}
        wanted = sorted(set(pairs.values()))
        staying = {r["id"] for r in con.execute(
            f"SELECT id FROM files WHERE id IN ({','.join('?' * len(wanted))}) AND {library.SHOWN}", wanted)} if wanted else set()
        leads = [r for r in leads if pairs.get(r["id"]) in staying]
        going = {r["id"] for r in leads}
    groups = []
    for lead in leads:
        attached = con.execute(f"SELECT {COLS} FROM files WHERE twin_of = ? AND missing = 0 ORDER BY name",
                               (lead["id"],)).fetchall()
        stem = lead["relpath"].rsplit(".", 1)[0]
        others = [r for r in _same_stem(con, stem, library.SHOWN) if r["id"] not in going]
        if not others:                                     # an edit file stays while another photo of that name does
            attached += [r for r in _same_stem(con, stem, "kind = 'sidecar'") if r["id"] not in going]
        attached = [r for r in attached if r["id"] not in going]
        going.update(r["id"] for r in attached)
        groups.append((lead, attached, pairs.get(lead["id"])))
    parts = sorted(f"{r['id']}:{r['relpath']}:{r['size']}" for lead, attached, _ in groups for r in [lead] + attached)
    parts += sorted(f"{lead['id']}>{kept}" for lead, _, kept in groups if kept is not None)
    return groups, hashlib.sha256("|".join(parts).encode()).hexdigest()


def plan(con, ids, keep=None) -> dict:
    """What a Delete of these photos would take away, for the pop-up. Nothing is touched.
    `keep` (duplicates): for each photo, the id of the photo that is kept in its place."""
    groups, token = _groups(con, ids, keep)
    items = []
    for lead, attached, kept in groups:
        item = {"id": lead["id"], "name": lead["name"], "kind": lead["kind"], "size": lead["size"],
                "attached": [{"name": r["name"], "size": r["size"]} for r in attached]}
        if kept is not None:
            item["keep"] = {"id": kept, "name": con.execute("SELECT name FROM files WHERE id = ?", (kept,)).fetchone()[0]}
        items.append(item)
    return {"items": items, "files": sum(1 + len(i["attached"]) for i in items),
            "bytes": sum(i["size"] + sum(a["size"] for a in i["attached"]) for i in items), "token": token}


# ---------------------------------------------------------------- deleting

def run(con, archive: str, ids, token: str, remover=None, keep=None) -> dict:
    """Delete these photos, with what belongs to them, from the archive. `token` is the one `plan` gave
    for the list the user confirmed; if the list is different now, nothing is deleted.

    With `keep` (duplicates) each photo goes only while the photo kept in its place is on the drive, and
    its heart and star move to that photo."""
    remover = remover or discard
    groups, current = _groups(con, ids, keep)
    if not groups or not token or current != token:
        raise Changed
    out = {"deleted": 0, "files": 0, "bytes": 0, "bin": 0, "failed": [], "ids": []}
    for lead, attached, kept in groups:
        why = "delete" if kept is None else "duplicate"
        try:
            if kept is not None:
                stays = con.execute(f"SELECT relpath FROM files WHERE id = ? AND {library.SHOWN}", (kept,)).fetchone()
                path = _inside(archive, stays["relpath"]) if stays else None
                if path is None or not os.path.isfile(path):
                    raise OSError("the photo to keep was not found on the drive")
            for row in attached + [lead]:                  # the photo last: if something fails, it is still shown
                path = _inside(archive, row["relpath"])
                if path is None or not os.path.isfile(path):
                    raise OSError("the file was not found on the drive")
                sha = row["sha256"] or _sha256(path)       # so that a backup can recognise it and leave it out
                how = remover(path)
                if os.path.lexists(path):
                    raise OSError("the file is still there")
                con.execute("UPDATE files SET missing = ? WHERE id = ?", (GONE, row["id"]))
                con.execute("""INSERT INTO deleted(file_id, relpath, name, kind, size, sha256, date, at, how, why, lead, kept)
                               VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                            (row["id"], row["relpath"], row["name"], row["kind"], row["size"], sha, row["date"],
                             dt.datetime.now().isoformat(timespec="seconds"), how, why,
                             None if row["id"] == lead["id"] else lead["id"], kept))
                if kept is not None and row["id"] == lead["id"]:       # its heart and star live on with the kept photo
                    con.execute("UPDATE files SET fav = MAX(fav, ?), best = MAX(best, ?) WHERE id = ?",
                                (lead["fav"], lead["best"], kept))
                con.commit()
                out["files"] += 1
                out["bytes"] += row["size"]
                out["bin"] += how == "bin"
            out["deleted"] += 1
            out["ids"].append(lead["id"])
        except OSError as e:
            con.rollback()
            log.warning("cannot delete %s: %s", lead["relpath"], e)
            out["failed"].append(lead["name"])
    catalog.link_twins(con)
    con.commit()
    return out


def was_deleted(con, sha: str) -> bool:
    """Did the user delete a file with exactly this content? Then an import leaves it out."""
    return con.execute("SELECT 1 FROM deleted WHERE sha256 = ? AND (mirror IS NULL OR mirror <> 'restored') LIMIT 1",
                       (sha,)).fetchone() is not None


# ---------------------------------------------------------------- the second drive, and the list

# a deletion still to be repeated on the second drive; not one whose file is back (restored from the bin)
_WAITING = """d.mirror IS NULL AND NOT EXISTS(SELECT 1 FROM files f WHERE f.id = d.file_id AND f.missing = 0)"""


def pending(con) -> int:
    return con.execute(f"SELECT COUNT(*) FROM deleted d WHERE {_WAITING}").fetchone()[0]


def _kept_there(con, mirror: str, kept: int):
    """A duplicate may leave the second drive once the photo kept in its place is there too.
    -> True (go ahead), None (not yet: the copy that follows brings it), False (never: the kept photo is lost)."""
    k = con.execute("SELECT relpath, size, missing FROM files WHERE id = ?", (kept,)).fetchone()
    if k is None:
        return False
    if k["missing"] == GONE:
        return True                                        # the user deleted that one as well, on purpose
    path = _inside(mirror, k["relpath"])
    if path and os.path.isfile(path) and os.path.getsize(path) == k["size"]:
        return True
    return None if k["missing"] == 0 else False


def sweep(con, archive: str, mirror: str, remover=None, problems: list | None = None, copies: bool = False) -> int:
    """Repeat on the second drive the deletions made on the main one -> how many files were removed there.

    A file is removed only when it is no longer on the main drive and the second drive's copy has the
    size the deleted file had. A duplicate is removed only once the photo that was kept in its place is
    on the second drive as well. Anything else is left alone and written down.
    `copies`: only the duplicates (the second look, after the copy has brought the kept photos)."""
    remover = remover or discard
    removed = 0

    def note(line):
        if problems is not None and len(problems) < 50 and line not in problems:
            problems.append(line)

    for d in con.execute(f"""SELECT id, relpath, size, kept FROM deleted WHERE mirror IS NULL
                             {"AND kept IS NOT NULL" if copies else ""} ORDER BY id""").fetchall():
        src, dst = _inside(archive, d["relpath"]), _inside(mirror, d["relpath"])
        ready = True
        if src is None or dst is None:
            state = "kept"
        elif os.path.isfile(src) and os.path.getsize(src) == d["size"]:
            state = "restored"                             # it is back on the main drive: keep both
        elif not os.path.isfile(dst):
            state = "absent"                               # it never reached the second drive
        elif os.path.getsize(dst) != d["size"]:
            state = "kept"
            note(f"{d['relpath']}: the second drive holds a different file under this name; it was left alone")
        elif d["kept"] is not None and (ready := _kept_there(con, mirror, d["kept"])) is not True:
            if ready is None:
                continue                                   # wait for the kept photo to be copied
            state = "kept"
            note(f"{d['relpath']}: left on the second drive, because the photo kept in its place is no longer "
                 "on the main drive")
        else:
            try:
                remover(dst)
                if os.path.lexists(dst):
                    raise OSError("the file is still there")
            except OSError as e:                           # tried again at the next backup
                log.warning("cannot remove %s from the second drive: %s", d["relpath"], e)
                note(f"{d['relpath']}: could not be removed from the second drive ({e})")
                continue
            state, removed = "removed", removed + 1
        con.execute("UPDATE deleted SET mirror = ? WHERE id = ?", (state, d["id"]))
        con.commit()
    return removed


def listing(con, limit: int = 100) -> list:
    """The latest deletions, newest first: one line per photo, with how many files went with it."""
    rows = con.execute("""SELECT d.id, d.file_id, d.name, d.relpath, d.at, d.how, d.why, d.mirror,
                               (SELECT k.name FROM files k WHERE k.id = d.kept) copy_of, d.size
                               + COALESCE((SELECT SUM(a.size) FROM deleted a WHERE a.lead = d.file_id), 0) bytes,
                               (SELECT COUNT(*) FROM deleted a WHERE a.lead = d.file_id) attached,
                               EXISTS(SELECT 1 FROM files f WHERE f.id = d.file_id AND f.missing = 0) back
                          FROM deleted d WHERE d.lead IS NULL ORDER BY d.id DESC LIMIT ?""", (limit,)).fetchall()
    return [dict(r) for r in rows]
