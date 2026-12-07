"""The catalog: one SQLite file that knows every file in the archive.

It lives in the app's data folder on the PC (fast, and safe if the drive is unplugged). After each
scan a copy is written to <archive>/_photoatlas/catalog.sqlite so it travels with the drive and is
mirrored with it. Rows are never deleted: a file that disappears is marked missing, so anything
attached to it later (a chosen place, a phone pick) is kept.
"""
import sqlite3
from pathlib import Path

SCHEMA_VERSION = 10         # 2 added files.twin_of, 3 places, 4 imports and import_seen,
                            # 5 mirror_runs and files.verified, 6 trips, 7 files.duration,
                            # 8 files.fav and files.best, 9 deleted and mirror_runs.removed,
                            # 10 files.look, deleted.kept and not_dups

SCHEMA = """
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS files(
    id INTEGER PRIMARY KEY,
    relpath TEXT NOT NULL UNIQUE COLLATE NOCASE,   -- relative to the archive, forward slashes
    name TEXT NOT NULL,
    ext TEXT NOT NULL,
    kind TEXT NOT NULL,                  -- photo, video, sidecar, doc, track, other
    size INTEGER NOT NULL,
    mtime INTEGER NOT NULL,              -- file modified time, whole seconds
    sha256 TEXT,                         -- filled by the backup (phase 3)
    conforms INTEGER NOT NULL DEFAULT 0, -- 1 when the name follows the convention
    in_month INTEGER NOT NULL DEFAULT 0, -- 1 when it sits in YYYY/YYYY_MM
    source TEXT NOT NULL DEFAULT '',     -- device or origin
    label TEXT NOT NULL DEFAULT '',      -- place label from the file name
    taken TEXT, header TEXT, make TEXT, model TEXT,   -- read from inside the file
    date TEXT, date_basis TEXT,          -- the date the app uses, and why
    lat REAL, lon REAL, loc_basis TEXT,  -- position, and where it came from ('gps' = in the file)
    meta_state INTEGER NOT NULL DEFAULT 0,   -- 0 not read yet, 1 read, 2 nothing readable
    missing INTEGER NOT NULL DEFAULT 0,  -- 1 the file vanished from the drive, 2 the user deleted it in the app
    first_scan INTEGER, last_scan INTEGER,
    twin_of INTEGER,                     -- RAW or Live Photo clip that belongs to this photo id: shown once
    verified TEXT,                       -- when both copies (archive and mirror) last matched byte for byte
    duration REAL,                       -- videos: how long they play, in seconds (from the header)
    fav INTEGER NOT NULL DEFAULT 0,      -- the user's heart: a Favourite (also set from the iPhone's hearts)
    best INTEGER NOT NULL DEFAULT 0,     -- the user's star: one of the Best photos
    look TEXT                            -- what the picture looks like (38 hex digits), for finding look-alikes;
                                         -- NULL not worked out yet, '' no picture to compare (see duplicates.py)
);
CREATE INDEX IF NOT EXISTS files_kind ON files(kind, missing);
CREATE INDEX IF NOT EXISTS files_date ON files(date);
CREATE INDEX IF NOT EXISTS files_sha ON files(sha256);
CREATE INDEX IF NOT EXISTS files_size ON files(size);
CREATE TABLE IF NOT EXISTS places(       -- where a place label from the file names is on the map
    label TEXT PRIMARY KEY COLLATE NOCASE,
    state TEXT NOT NULL,                 -- found (looked up), fixed (chosen by the user), none (nothing found),
                                         -- skip (the user said it is not a place)
    lat REAL, lon REAL,
    name TEXT,                           -- the full name of the place that was found
    updated TEXT
);
CREATE TABLE IF NOT EXISTS scans(
    id INTEGER PRIMARY KEY, started TEXT, finished TEXT, status TEXT, archive TEXT,
    seen INTEGER, added INTEGER, changed INTEGER, moved INTEGER, missing INTEGER, read INTEGER
);
CREATE TABLE IF NOT EXISTS imports(      -- one row per import run (iPhone or folder)
    id INTEGER PRIMARY KEY, started TEXT, finished TEXT, status TEXT,
    source TEXT,                         -- iphone, folder
    origin TEXT,                         -- "iPhone", or the folder that was imported
    found INTEGER, new INTEGER, duplicate INTEGER, already INTEGER, ignored INTEGER, failed INTEGER,
    bytes INTEGER, message TEXT
);
CREATE TABLE IF NOT EXISTS import_seen(  -- every source file an import has dealt with, so it is not fetched again
    key TEXT PRIMARY KEY,                -- where it was | size | modified
    relpath TEXT,                        -- where that content is in the archive
    sha256 TEXT,
    result TEXT,                         -- new (filed by the import), duplicate (was already in the archive)
    import_id INTEGER,
    heart INTEGER                        -- 1 once the source's heart (an iPhone Favourite) was taken over
);
CREATE TABLE IF NOT EXISTS mirror_runs(  -- one row per copy to the mirror (with its quick check) or deep check
    id INTEGER PRIMARY KEY, kind TEXT,   -- copy, deep
    started TEXT, finished TEXT, status TEXT,
    generation INTEGER,                  -- the archive's change counter when the run started (see generation())
    copied INTEGER, bytes INTEGER, failed INTEGER,
    checked INTEGER, missing INTEGER, different INTEGER, extra INTEGER,
    message TEXT,
    problems TEXT,                       -- JSON list: the first files that failed, are missing or differ
    removed INTEGER                      -- files the user had deleted on the main drive, removed here too
);
CREATE TABLE IF NOT EXISTS deleted(      -- every file the user deleted in the app (see remove.py); never cleared
    id INTEGER PRIMARY KEY,
    file_id INTEGER, relpath TEXT NOT NULL, name TEXT, kind TEXT, size INTEGER,
    sha256 TEXT,                         -- its content, so that an import can leave it out
    date TEXT,                           -- when the photo was taken
    at TEXT,                             -- when it was deleted
    how TEXT,                            -- bin (Windows Recycle Bin), gone (removed for good)
    why TEXT,                            -- delete (the user's Delete), duplicate (a copy of a photo that was kept)
    lead INTEGER,                        -- for a RAW, clip or edit file: the id of the photo it went with
    mirror TEXT,                         -- the second drive: NULL still to do, removed, absent (was not there),
                                         -- kept (another file under that name), restored (back on the main drive)
    kept INTEGER                         -- a duplicate: the id of the photo that was kept in its place
);
CREATE INDEX IF NOT EXISTS deleted_sha ON deleted(sha256);
CREATE TABLE IF NOT EXISTS not_dups(     -- look-alikes the user said are different photos: not shown again
    key TEXT PRIMARY KEY,                -- the ids of the group, sorted, joined by '-'
    at TEXT
);
CREATE TABLE IF NOT EXISTS trips(        -- what the user said about a trip; the trips themselves are worked out
    id INTEGER PRIMARY KEY,
    start TEXT NOT NULL, end TEXT NOT NULL,   -- the days the trip covered when the note was made
    title TEXT NOT NULL DEFAULT '',      -- the user's title; empty = the automatic one
    hidden INTEGER NOT NULL DEFAULT 0
);
"""

MEDIA = "kind IN ('photo','video') AND missing = 0"


def connect(path: Path) -> sqlite3.Connection:
    con = sqlite3.connect(str(path), timeout=30)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode=WAL")
    con.executescript(SCHEMA)
    version = int(get_meta(con, "schema_version", 0))
    if version != SCHEMA_VERSION:                          # an older catalog: add the columns it lacks
        have = {r["name"] for r in con.execute("PRAGMA table_info(files)")}
        if "twin_of" not in have:
            con.execute("ALTER TABLE files ADD COLUMN twin_of INTEGER")
            link_twins(con)
        if "verified" not in have:
            con.execute("ALTER TABLE files ADD COLUMN verified TEXT")
        if "duration" not in have:
            con.execute("ALTER TABLE files ADD COLUMN duration REAL")
            con.execute("UPDATE files SET meta_state = 0 WHERE kind = 'video'")   # the next scan reads their length
        for mark in ("fav", "best"):
            if mark not in have:
                con.execute(f"ALTER TABLE files ADD COLUMN {mark} INTEGER NOT NULL DEFAULT 0")
        if "heart" not in {r["name"] for r in con.execute("PRAGMA table_info(import_seen)")}:
            con.execute("ALTER TABLE import_seen ADD COLUMN heart INTEGER")
        if "removed" not in {r["name"] for r in con.execute("PRAGMA table_info(mirror_runs)")}:
            con.execute("ALTER TABLE mirror_runs ADD COLUMN removed INTEGER")
        if "look" not in have:
            con.execute("ALTER TABLE files ADD COLUMN look TEXT")
        if "kept" not in {r["name"] for r in con.execute("PRAGMA table_info(deleted)")}:
            con.execute("ALTER TABLE deleted ADD COLUMN kept INTEGER")
        set_meta(con, "schema_version", SCHEMA_VERSION)
        con.commit()
    con.execute("CREATE INDEX IF NOT EXISTS files_twin ON files(twin_of)")       # needs the column, so not in SCHEMA
    return con


def link_twins(con) -> int:
    """Mark files that belong to a photo with the same name, so the Library shows the shot once.

    A Canon RAW next to its JPG, and a Live Photo clip (MOV) next to its photo, share one base name.
    """
    con.execute("UPDATE files SET twin_of = NULL WHERE twin_of IS NOT NULL")
    stem = lambda relpath: relpath.rsplit(".", 1)[0].lower()
    lead = {}
    for r in con.execute("""SELECT id, relpath, ext FROM files WHERE missing = 0
                            AND ext IN ('jpg', 'jpeg', 'heic', 'png') ORDER BY ext = 'heic', id"""):
        lead.setdefault(stem(r["relpath"]), r["id"])       # JPG first, so a RAW + JPG + HEIC set shows the JPG
    links = [(lead[stem(r["relpath"])], r["id"]) for r in con.execute(
        "SELECT id, relpath FROM files WHERE missing = 0 AND ext IN ('cr2', 'dng', 'mov', 'mp4')")
        if stem(r["relpath"]) in lead]
    con.executemany("UPDATE files SET twin_of = ? WHERE id = ?", links)
    return len(links)


def get_meta(con, key, default=None):
    row = con.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
    return row[0] if row else default


def set_meta(con, key, value) -> None:
    con.execute("INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (key, str(value)))


def generation(con) -> int:
    """A counter that goes up whenever files are added to the archive, or found added, changed or renamed.
    A copy to the mirror remembers the value it started with, so the app knows when the mirror is behind."""
    return int(get_meta(con, "generation", 0))


def bump_generation(con) -> None:
    set_meta(con, "generation", generation(con) + 1)


def summary(con) -> dict:
    """Everything the Home page shows about the library."""
    one = lambda sql: con.execute(sql).fetchone()
    total = one("SELECT COUNT(*), COALESCE(SUM(size), 0) FROM files WHERE missing = 0")
    kinds = {r["kind"]: r["n"] for r in con.execute(
        "SELECT kind, COUNT(*) n FROM files WHERE missing = 0 GROUP BY kind")}
    m = one(f"""SELECT COUNT(*) n, COALESCE(SUM(size), 0) bytes,
                   COALESCE(SUM(conforms), 0) conforms, COALESCE(SUM(in_month), 0) in_month,
                   COALESCE(SUM(date IS NULL), 0) undated,
                   COALESCE(SUM(label <> ''), 0) labelled,
                   COALESCE(SUM(lat IS NOT NULL), 0) gps,
                   COALESCE(SUM(label <> '' OR lat IS NOT NULL), 0) placed,
                   COALESCE(SUM(meta_state = 0), 0) unread,
                   MIN(date) first, MAX(date) last
            FROM files WHERE {MEDIA}""")
    years = [dict(r) for r in con.execute(
        f"""SELECT substr(date, 1, 4) year, SUM(kind = 'photo') photos, SUM(kind = 'video') videos
            FROM files WHERE {MEDIA} AND date IS NOT NULL GROUP BY 1 ORDER BY 1""")]
    sources = [dict(r) for r in con.execute(
        f"""SELECT CASE WHEN source = '' THEN 'unknown' ELSE source END source, COUNT(*) n
            FROM files WHERE {MEDIA} GROUP BY 1 ORDER BY n DESC, 1 LIMIT 8""")]
    last = con.execute("SELECT * FROM scans WHERE status = 'done' ORDER BY id DESC LIMIT 1").fetchone()
    return {
        "files": total[0], "bytes": total[1],
        "photos": kinds.get("photo", 0), "videos": kinds.get("video", 0),
        "other": total[0] - kinds.get("photo", 0) - kinds.get("video", 0),
        "media": m["n"], "media_bytes": m["bytes"],
        "conforms": m["conforms"], "in_month": m["in_month"], "undated": m["undated"],
        "labelled": m["labelled"], "gps": m["gps"], "placed": m["placed"], "unread": m["unread"],
        "first": m["first"], "last": m["last"],
        "years": years, "sources": sources,
        "missing": one("SELECT COUNT(*) FROM files WHERE missing = 1")[0],
        "last_scan": dict(last) if last else None,
    }


def backup_to(con, dest: Path) -> None:
    """Write a consistent copy of the catalog (SQLite's own backup, safe while the app is running)."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(".tmp")
    out = sqlite3.connect(str(tmp))
    try:
        con.backup(out)
        out.execute("PRAGMA journal_mode=DELETE")
    finally:
        out.close()
    tmp.replace(dest)
