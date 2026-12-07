"""What the Library page asks the catalog: months with counts, the photos of one month, one photo's details.

The search box is answered here too, from what the catalog already holds: folder and file names, devices,
dates, and the places looked up for the labels. Nothing is looked up on the internet for a search.
"""
import math
import re

# One tile per shot: photos and videos that are on the drive, without RAW / Live Photo twins.
SHOWN = "kind IN ('photo','video') AND missing = 0 AND twin_of IS NULL"


# A Live Photo: a photo with its short clip next to it (the clip is the photo's twin, see catalog.link_twins).
LIVE = "EXISTS(SELECT 1 FROM files t WHERE t.twin_of = files.id AND t.missing = 0 AND t.kind = 'video')"
# What every list of photos carries (Library, Map, Trips): the tile and the viewer need exactly this.
ITEM = (f"id, name, ext, kind, date, label, mtime, size, (label <> '' OR lat IS NOT NULL) placed, "
        f"duration, {LIVE} live, fav, best")
KINDS = {"photo": "kind = 'photo'", "video": "kind = 'video'", "live": LIVE}
# The user's own marks: a heart (Favourite) and a star (Best photo). They live in the catalog only.
MARKS = {"fav": "fav = 1", "best": "best = 1"}
MARK_WORDS = {"favourite": "fav", "favourites": "fav", "favorite": "fav", "favorites": "fav", "preferiti": "fav",
              "best": "best", "migliori": "best"}

# Biggest files first (sort=size): the timeline in steps of PAGE tiles instead of months. A tile weighs what
# deleting it would free: its file and the RAW file or clip that belongs to it.
PAGE = 200
WEIGHT = "(size + COALESCE((SELECT SUM(t.size) FROM files t WHERE t.twin_of = files.id AND t.missing = 0), 0))"

MONTHS = {name: f"{i % 12 + 1:02d}" for i, name in enumerate(
    "january february march april may june july august september october november december "
    "jan feb mar apr may jun jul aug sep oct nov dec "
    "gennaio febbraio marzo aprile maggio giugno luglio agosto settembre ottobre novembre dicembre".split())}
MAX_WORDS = 6
NEAR_KM = 10                # a photo's GPS this close to a known place also answers a search for that place
_DAY = re.compile(r"(\d{4})[-_/.](\d{1,2})(?:[-_/.](\d{1,2}))?$")


def _like(word: str) -> str:
    return "%" + word.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def _word(con, word: str):
    """One search word -> (sql, args). A year, a month or a date; 'video', 'favourites', 'best'; otherwise text in the file's
    folder and name, its device, or a place: the looked-up name of its label, or GPS close to that place."""
    if word in ("video", "videos"):
        return "kind = 'video'", []
    if word in MARK_WORDS:
        return MARKS[MARK_WORDS[word]], []
    if word.isdigit() and len(word) == 4 and 1900 <= int(word) <= 2100:
        return "substr(date, 1, 4) = ?", [word]
    day = _DAY.match(word)
    if day:
        y, m, d = day.groups()
        return "date LIKE ?", [f"{y}-{int(m):02d}" + (f"-{int(d):02d}" if d else "") + "%"]
    if word in MONTHS:
        return "(substr(date, 6, 2) = ? OR relpath LIKE ? ESCAPE '\\')", [MONTHS[word], _like(word)]
    like = _like(word)
    sql, args = ["relpath LIKE ? ESCAPE '\\'", "source LIKE ? ESCAPE '\\'"], [like, like]
    known = con.execute("""SELECT label, lat, lon FROM places WHERE state IN ('found', 'fixed')
                           AND (name LIKE ? ESCAPE '\\' OR replace(label, '-', ' ') LIKE ? ESCAPE '\\')
                           LIMIT 200""", (like, like)).fetchall()
    if known:
        sql.append("label COLLATE NOCASE IN (" + ",".join("?" * len(known)) + ")")
        args += [p["label"] for p in known]
        for p in known:                                    # photos with their own GPS near that place
            dlat = NEAR_KM / 111.0
            dlon = dlat / max(0.2, math.cos(math.radians(p["lat"])))
            sql.append("(lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?)")
            args += [p["lat"] - dlat, p["lat"] + dlat, p["lon"] - dlon, p["lon"] + dlon]
    return "(" + " OR ".join(sql) + ")", args


def _where(con, place: str = "", source: str = "", q: str = "", kind: str = "", mark: str = ""):
    sql, args = [SHOWN], []
    if kind in KINDS:
        sql.append(KINDS[kind])
    if mark in MARKS:
        sql.append(MARKS[mark])
    if place == "yes":
        sql.append("(label <> '' OR lat IS NOT NULL)")
    elif place == "no":
        sql.append("(label = '' AND lat IS NULL)")
    if source:
        sql.append("source = ?")
        args.append("" if source == "unknown" else source)
    for word in str(q or "").lower().split()[:MAX_WORDS]:  # every word must match
        part, more = _word(con, word[:60])
        sql.append(part)
        args += more
    return " AND ".join(sql), args


def months(con, place: str = "", source: str = "", q: str = "", kind: str = "", mark: str = "", sort: str = "") -> dict:
    """Newest month first; files without a date come last under month ''.
    sort='size': instead of months, steps of PAGE tiles, the biggest first. A step's `month` is its number
    ('0', '1', ...); `big` and `small` are the sizes of its first and last tile, `bytes` the size of all."""
    where, args = _where(con, place, source, q, kind, mark)
    if sort == "size":
        rows = con.execute(f"""SELECT CAST(page AS TEXT) month, COUNT(*) n, MAX(weight) big, MIN(weight) small,
                                      SUM(weight) bytes
                               FROM (SELECT (ROW_NUMBER() OVER (ORDER BY {WEIGHT} DESC, id) - 1) / {PAGE} page,
                                            {WEIGHT} weight FROM files WHERE {where})
                               GROUP BY page ORDER BY page""", args).fetchall()
    else:
        rows = con.execute(f"""SELECT COALESCE(substr(date, 1, 7), '') month, COUNT(*) n FROM files
                               WHERE {where} GROUP BY 1 ORDER BY 1 DESC""", args).fetchall()
    devices = con.execute(f"""SELECT CASE WHEN source = '' THEN 'unknown' ELSE source END source, COUNT(*) n
                              FROM files WHERE {SHOWN} GROUP BY 1 ORDER BY n DESC, 1""").fetchall()
    marked = con.execute(f"SELECT COALESCE(SUM(fav), 0) fav, COALESCE(SUM(best), 0) best FROM files WHERE {SHOWN}").fetchone()
    out = {"months": [dict(r) for r in rows], "total": sum(r["n"] for r in rows),
           "sources": [dict(r) for r in devices], "marks": dict(marked)}
    if sort == "size":
        out["bytes"] = sum(r["bytes"] for r in rows)
    return out


def items(con, month: str, place: str = "", source: str = "", q: str = "", kind: str = "", mark: str = "",
          sort: str = "") -> list[dict]:
    """The tiles of one month. sort='size': the tiles of one step (`month` is its number), each with its `weight`."""
    where, args = _where(con, place, source, q, kind, mark)
    if sort == "size":
        page = int(month) if month.isdigit() and len(month) < 7 else 0
        rows = con.execute(f"""SELECT {ITEM}, {WEIGHT} weight FROM files WHERE {where}
                               ORDER BY weight DESC, id LIMIT {PAGE} OFFSET ?""", args + [page * PAGE])
        return [dict(r) for r in rows]
    if month:
        where += " AND substr(date, 1, 7) = ?"
        args.append(month)
    else:
        where += " AND date IS NULL"
    rows = con.execute(f"SELECT {ITEM} FROM files WHERE {where} ORDER BY date DESC, name DESC", args)
    return [dict(r) for r in rows]


def item(con, file_id: int) -> dict | None:
    row = con.execute("""SELECT id, relpath, name, ext, kind, size, mtime, date, date_basis, source, label,
                         make, model, lat, lon, loc_basis, conforms, missing, duration, fav, best
                         FROM files WHERE id = ?""",
                      (file_id,)).fetchone()
    if not row:
        return None
    out = dict(row)
    out["twins"] = [r["name"] for r in con.execute(
        "SELECT name FROM files WHERE twin_of = ? AND missing = 0 ORDER BY name", (file_id,))]
    return out


def set_marks(con, file_id, fav=None, best=None) -> dict | None:
    """Put or take away the heart and the star of one shown photo or video -> its marks, or None when
    there is no such tile. Only the catalog changes; the file is not touched."""
    if not isinstance(file_id, int) or isinstance(file_id, bool):
        return None
    for column, value in (("fav", fav), ("best", best)):
        if isinstance(value, bool):
            con.execute(f"UPDATE files SET {column} = ? WHERE id = ? AND {SHOWN}", (int(value), file_id))
    con.commit()
    row = con.execute(f"SELECT fav, best FROM files WHERE id = ? AND {SHOWN}", (file_id,)).fetchone()
    return dict(row) if row else None


def file_row(con, file_id: int):
    """The few columns needed to find and cache a file's picture."""
    return con.execute("SELECT id, relpath, ext, kind, size, mtime, missing FROM files WHERE id = ?",
                       (file_id,)).fetchone()


def clip_row(con, photo_id: int):
    """The clip of a Live Photo, given the photo."""
    return con.execute("""SELECT id, relpath, ext, kind, size, mtime, missing FROM files
                          WHERE twin_of = ? AND missing = 0 AND kind = 'video' ORDER BY id LIMIT 1""",
                       (photo_id,)).fetchone()
