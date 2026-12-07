"""Trips: runs of days with photos far from home, worked out from what the catalog already knows.

A photo's position is its own GPS, else the looked-up place of the label in its file name. A day is
"away" when it has a photo more than AWAY_KM from every home. Away days that follow each other (a
couple of days without photos in between are allowed, a day at home is not) make a trip.

Trips are worked out again each time they are shown, so they follow new photos and corrected places.
Only what the user said about a trip is stored (table `trips`): another title, or "hide this one".
Nothing here reads the drive or uses the internet.
"""
import bisect
import collections
import datetime as dt
import math

from . import geocode
from .library import ITEM, SHOWN

AWAY_KM = 50            # farther than this from every home counts as away
MIN_DAYS = 2            # away days a trip needs
GAP_DAYS = 2            # days without an away photo that one trip may bridge (travelling, no photos taken)
LONG_DAYS = 45          # a longer "trip" is probably a place lived in: the page offers to add it as a home
NAME_KM = 40            # a GPS photo takes the name of a known place this close
MAX_POINTS = 1500       # GPS points sent for the small map of one trip
PICTURES = ("jpg", "jpeg", "png", "heic", "tif", "tiff")
_ITEM = ITEM


def km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Distance over the globe between two positions."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 12742 * math.asin(min(1.0, math.sqrt(a)))


def short(label: str) -> str:
    """'Pisa---Luminara-2013' -> 'Pisa': the place part of a label, as words."""
    return geocode.fallback_query(label) or geocode.query_for(label)


class _Places:
    """The looked-up labels, for giving a photo a position and a name."""

    def __init__(self, con):
        self.known, self.skip, self._near = {}, set(), {}
        for r in con.execute("SELECT label, state, lat, lon FROM places"):
            if r["state"] in ("found", "fixed") and r["lat"] is not None:
                self.known[r["label"].lower()] = (r["lat"], r["lon"], short(r["label"]))
            elif r["state"] == "skip":
                self.skip.add(r["label"].lower())

    def near(self, lat: float, lon: float) -> str:
        """The name of the closest known place, or '' when none is within NAME_KM."""
        key = (round(lat, 2), round(lon, 2))
        if key not in self._near:
            best = min(self.known.values(), key=lambda p: km(lat, lon, p[0], p[1]), default=None)
            self._near[key] = best[2] if best and km(lat, lon, best[0], best[1]) <= NAME_KM else ""
        return self._near[key]

    def locate(self, row):
        """-> ((lat, lon) or None, place name or '') for one photo."""
        label = row["label"].lower()
        place = self.known.get(label)
        name = "" if not label or label in self.skip else short(row["label"])
        if row["lat"] is not None:
            return (row["lat"], row["lon"]), name or self.near(row["lat"], row["lon"])
        return ((place[0], place[1]), name) if place else (None, name)


def _photos(con, places):
    """Every shown photo that has a day, oldest first: (row, day, position or None, place name)."""
    for r in con.execute(f"""SELECT id, date, lat, lon, label, kind, ext, mtime, size FROM files
                             WHERE {SHOWN} AND length(date) >= 10 ORDER BY date, id"""):
        day = r["date"][:10]
        try:
            dt.date.fromisoformat(day)
        except ValueError:
            continue
        yield (r, day) + places.locate(r)


def find(con, homes: list) -> list[dict]:
    """The trips, oldest first, before the user's titles and hiding are applied."""
    if not homes:
        return []
    days = {}                                              # day -> photos that day, away photos, photos at home
    for r, day, pos, name in _photos(con, _Places(con)):
        d = days.setdefault(day, {"n": 0, "away": [], "home": 0, "named": []})
        d["n"] += 1
        if pos is None:
            if name:                                       # a place name that has not been looked up yet
                d["named"].append(name)
            continue
        if all(km(pos[0], pos[1], h["lat"], h["lon"]) > AWAY_KM for h in homes):
            d["away"].append((r, pos, name))
        else:
            d["home"] += 1
    order = sorted(days)
    trips, run = [], []

    def close():
        if len(run) >= MIN_DAYS:
            trips.append(_trip(run, days, order))
        run.clear()

    for day in order:
        d = days[day]
        if d["away"]:
            if run and (dt.date.fromisoformat(day) - dt.date.fromisoformat(run[-1])).days > GAP_DAYS + 1:
                close()
            run.append(day)
        elif d["home"]:                                    # a day at home ends the trip
            close()
    close()
    return trips


def _trip(run: list, days: dict, order: list) -> dict:
    start, end = run[0], run[-1]
    away = [photo for day in run for photo in days[day]["away"]]
    names = collections.Counter(name for _, _, name in away if name)
    names.update(name for day in run for name in days[day]["named"])
    top = [name for name, _ in names.most_common(3)]
    # the map centre: the main place, not a point somewhere between two places
    main = [pos for _, pos, name in away if top and name == top[0]] or [pos for _, pos, _ in away]
    covers = [r for r, _, _ in away if r["kind"] == "photo" and r["ext"] in PICTURES]
    cover = covers[len(covers) // 2] if covers else None
    span = order[bisect.bisect_left(order, start):bisect.bisect_right(order, end)]
    length = (dt.date.fromisoformat(end) - dt.date.fromisoformat(start)).days + 1
    return {
        "start": start, "end": end, "days": length, "away_days": len(run),
        "n": sum(days[d]["n"] for d in span),
        "places": top, "more_places": max(0, len(names) - len(top)),
        "auto": (", ".join(top) + (" and more" if len(names) > len(top) else "")) or "Trip",
        "lat": round(sum(p[0] for p in main) / len(main), 5), "lon": round(sum(p[1] for p in main) / len(main), 5),
        "cover": {"id": cover["id"], "v": f"{cover['mtime']}-{cover['size']}"} if cover else None,
        "long": length > LONG_DAYS,
    }


def _notes(con, trip: dict) -> list:
    """What the user said about the trips that share days with this one, oldest note first."""
    return con.execute("SELECT * FROM trips WHERE start <= ? AND end >= ? ORDER BY id",
                       (trip["end"], trip["start"])).fetchall()


def listing(con, homes: list) -> dict:
    """What the Trips page shows: trips newest first, with the user's titles; a home to suggest when none is set."""
    trips = find(con, homes)
    for t in trips:
        notes = _notes(con, t)
        note = notes[-1] if notes else None
        t["title"] = (note["title"] if note and note["title"] else t["auto"])
        t["renamed"] = bool(note and note["title"])
        t["hidden"] = bool(note and note["hidden"])
    trips.reverse()
    return {"homes": homes, "trips": trips, "suggestion": None if homes else suggest_home(con),
            "away_km": AWAY_KM}


def _one(con, homes: list, start: str):
    return next((t for t in listing(con, homes)["trips"] if t["start"] == start), None)


def _note(con, homes: list, start: str, **change) -> bool:
    trip = _one(con, homes, str(start))
    if not trip:
        return False
    keep = {"title": trip["title"] if trip["renamed"] else "", "hidden": int(trip["hidden"])}
    keep.update(change)
    # the app's own notes about trips, not photos: the old note for these days is replaced by the new one
    con.execute("DELETE FROM trips WHERE start <= ? AND end >= ?", (trip["end"], trip["start"]))
    if keep["title"] or keep["hidden"]:
        con.execute("INSERT INTO trips(start, end, title, hidden) VALUES(?, ?, ?, ?)",
                    (trip["start"], trip["end"], keep["title"], keep["hidden"]))
    con.commit()
    return True


def rename(con, homes: list, start: str, title: str) -> bool:
    """Give a trip another title; an empty title brings the automatic one back."""
    return _note(con, homes, start, title=" ".join(str(title or "").split())[:120])


def hide(con, homes: list, start: str, hidden: bool) -> bool:
    return _note(con, homes, start, hidden=int(bool(hidden)))


def detail(con, homes: list, start: str) -> dict | None:
    """One trip with its photos (oldest first) and what its small map draws."""
    trip = _one(con, homes, str(start))
    if not trip:
        return None
    rows = con.execute(f"""SELECT {_ITEM}, lat, lon FROM files WHERE {SHOWN} AND length(date) >= 10
                           AND substr(date, 1, 10) BETWEEN ? AND ? ORDER BY date, name""",
                       (trip["start"], trip["end"])).fetchall()
    places = _Places(con)
    away = lambda lat, lon: int(all(km(lat, lon, h["lat"], h["lon"]) > AWAY_KM for h in homes))
    # [id, lat, lon, away]: the map shows them all, and zooms to the ones that are away
    gps = [[r["id"], r["lat"], r["lon"], away(r["lat"], r["lon"])] for r in rows if r["lat"] is not None]
    step = max(1, math.ceil(len(gps) / MAX_POINTS))
    by_name = {}
    for r in rows:
        place = places.known.get(r["label"].lower()) if r["lat"] is None else None
        if place:
            b = by_name.setdefault(r["label"].lower(), {"label": r["label"], "lat": place[0], "lon": place[1], "n": 0,
                                                        "away": away(place[0], place[1])})
            b["n"] += 1
    items = [{k: r[k] for k in r.keys() if k not in ("lat", "lon")} for r in rows]
    return {"trip": trip, "items": items, "gps": gps[::step], "places": list(by_name.values())}


def suggest_home(con) -> dict | None:
    """Where most photo days are: a home to offer when none has been chosen yet."""
    places = _Places(con)
    cells = {}                                             # half-degree squares
    for _, day, pos, _ in _photos(con, places):
        if pos:
            c = cells.setdefault((round(pos[0] * 2), round(pos[1] * 2)), {"days": set(), "lat": 0.0, "lon": 0.0, "n": 0})
            c["days"].add(day)
            c["lat"] += pos[0]
            c["lon"] += pos[1]
            c["n"] += 1
    if not cells:
        return None
    best = max(cells.values(), key=lambda c: (len(c["days"]), c["n"]))
    lat, lon = round(best["lat"] / best["n"], 5), round(best["lon"] / best["n"], 5)
    return {"lat": lat, "lon": lon, "name": places.near(lat, lon), "days": len(best["days"])}
