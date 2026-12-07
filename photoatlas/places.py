"""Places: turn the place labels in file names into map positions, with the user's review.

Each distinct label is looked up once and the answer is kept in the catalog (table `places`).
The user can correct a match, or say a label is not a place. Photos with GPS in the file never
need this: their own position always wins.
"""
import datetime as dt
import logging
import threading
from pathlib import Path

from . import catalog, geocode
from .library import ITEM, SHOWN

log = logging.getLogger("photoatlas.places")
USABLE = "('found', 'fixed')"
SHOWN_F = "f.kind IN ('photo','video') AND f.missing = 0 AND f.twin_of IS NULL"   # library.SHOWN for alias f


def _now() -> str:
    return dt.datetime.now().isoformat(timespec="seconds")


def listing(con) -> dict:
    """Every label with its photo count and what is known about it. state 'new' = not looked up yet."""
    rows = con.execute(f"""
        SELECT f.label label, COUNT(*) n, SUM(f.lat IS NULL) without_gps,
               COALESCE(p.state, 'new') state, p.lat lat, p.lon lon, p.name name
        FROM files f LEFT JOIN places p ON p.label = f.label
        WHERE {SHOWN_F} AND f.label <> ''
        GROUP BY f.label COLLATE NOCASE ORDER BY n DESC, f.label COLLATE NOCASE""").fetchall()
    places = [dict(r) for r in rows]
    counts = {s: sum(1 for p in places if p["state"] == s) for s in ("new", "found", "fixed", "none", "skip")}
    return {"places": places, "counts": counts}


def new_labels(con) -> list[str]:
    return [p["label"] for p in listing(con)["places"] if p["state"] == "new"]


def save(con, label: str, state: str, lat=None, lon=None, name: str = "") -> None:
    con.execute("""INSERT INTO places(label, state, lat, lon, name, updated) VALUES(?, ?, ?, ?, ?, ?)
                   ON CONFLICT(label) DO UPDATE SET state = excluded.state, lat = excluded.lat, lon = excluded.lon,
                   name = excluded.name, updated = excluded.updated""", (label, state, lat, lon, name, _now()))


def set_position(con, label: str, lat, lon, name: str = "") -> bool:
    """The user chose where this label is."""
    try:
        lat, lon = float(lat), float(lon)
    except (TypeError, ValueError):
        return False
    if not label or not (abs(lat) <= 90 and abs(lon) <= 180):
        return False
    save(con, label, "fixed", round(lat, 5), round(lon, 5), str(name or "")[:200])
    con.commit()
    return True


def set_skip(con, label: str, skip: bool) -> bool:
    """skip=True: not a place (never looked up, never on the map). False: forget that, look it up again."""
    if not label:
        return False
    if skip:
        save(con, label, "skip")
    else:
        con.execute("DELETE FROM places WHERE label = ?", (label,))     # the app's own note, not a photo
    con.commit()
    return True


def lookup(label: str, search=geocode.search) -> dict | None:
    """Best match for one label, trying the first part of a 'Town---Event' label when the whole fails."""
    found = search(geocode.query_for(label), 1)
    if not found and geocode.fallback_query(label):
        found = search(geocode.fallback_query(label), 1)
    return found[0] if found else None


def map_points(con) -> dict:
    """What the Map draws: photos with their own GPS, and one bubble per label for the rest."""
    gps = [[r["id"], r["lat"], r["lon"], r["mtime"], r["size"]] for r in con.execute(
        f"SELECT id, lat, lon, mtime, size FROM files WHERE {SHOWN} AND lat IS NOT NULL")]
    bubbles = [dict(r) for r in con.execute(f"""
        SELECT p.label label, p.lat lat, p.lon lon, p.name name, p.state state, COUNT(*) n
        FROM files f JOIN places p ON p.label = f.label
        WHERE {SHOWN_F} AND f.lat IS NULL AND f.label <> '' AND p.state IN {USABLE}
        GROUP BY p.label ORDER BY n DESC""")]
    total = con.execute(f"SELECT COUNT(*) FROM files WHERE {SHOWN}").fetchone()[0]
    placed = len(gps) + sum(b["n"] for b in bubbles)
    return {"gps": gps, "places": bubbles, "total": total, "without": total - placed}


_ITEM = ITEM


def items_by_id(con, ids: list[int]) -> list[dict]:
    ids = [int(i) for i in ids][:500]
    if not ids:
        return []
    marks = ",".join("?" * len(ids))
    return [dict(r) for r in con.execute(
        f"SELECT {_ITEM} FROM files WHERE id IN ({marks}) AND {SHOWN} ORDER BY date DESC, name DESC", ids)]


def items_of_label(con, label: str) -> list[dict]:
    """The photos a place bubble stands for: that label, no GPS of their own."""
    return [dict(r) for r in con.execute(
        f"""SELECT {_ITEM} FROM files WHERE {SHOWN} AND label = ? COLLATE NOCASE AND lat IS NULL
            ORDER BY date DESC, name DESC""", (label,))]


def position_of(con, file_id: int) -> dict | None:
    """Where a photo is on the map, for 'Show on map': its GPS, else its label's place."""
    row = con.execute("SELECT lat, lon, label FROM files WHERE id = ?", (file_id,)).fetchone()
    if not row:
        return None
    if row["lat"] is not None:
        return {"lat": row["lat"], "lon": row["lon"], "approx": False}
    place = con.execute(f"SELECT lat, lon FROM places WHERE label = ? AND state IN {USABLE}",
                        (row["label"],)).fetchone() if row["label"] else None
    return {"lat": place["lat"], "lon": place["lon"], "approx": True} if place else None


class LookupJob:
    """Looks up every label that has not been looked up yet, one per second, in the background."""

    def __init__(self, db_path: Path, search=geocode.search):
        self.db_path, self.search = db_path, search
        self.progress = {"state": "idle", "done": 0, "total": 0, "found": 0, "none": 0, "message": ""}
        self._cancel = threading.Event()
        self._lock = threading.Lock()
        self._thread = None

    @property
    def running(self) -> bool:
        return self.progress["state"] == "running"

    def start(self) -> bool:
        with self._lock:
            if self.running:
                return False
            self._cancel.clear()
            self.progress.update(state="running", done=0, total=0, found=0, none=0, message="")
            self._thread = threading.Thread(target=self._run, name="places", daemon=True)
            self._thread.start()
            return True

    def cancel(self) -> None:
        self._cancel.set()

    def wait(self, timeout=None) -> None:
        if self._thread:
            self._thread.join(timeout)

    def _run(self):
        try:
            con = catalog.connect(self.db_path)
            try:
                labels = new_labels(con)
                self.progress["total"] = len(labels)
                for label in labels:
                    if self._cancel.is_set():
                        self.progress.update(state="cancelled")
                        return
                    try:
                        hit = lookup(label, self.search)
                    except OSError as e:                  # no internet, or the service is down: stop, keep the rest new
                        log.warning("place lookup stopped: %s", e)
                        self.progress.update(state="error",
                                             message="The place search could not be reached. Check the internet connection.")
                        return
                    if hit:
                        save(con, label, "found", hit["lat"], hit["lon"], hit["name"])
                        self.progress["found"] += 1
                    else:
                        save(con, label, "none")
                        self.progress["none"] += 1
                    con.commit()
                    self.progress["done"] += 1
                self.progress.update(state="done")
            finally:
                con.close()
        except Exception as e:
            log.exception("place lookup failed")
            self.progress.update(state="error", message=str(e))
