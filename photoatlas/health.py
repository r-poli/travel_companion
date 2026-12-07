"""Is the backup in good shape? The verdict on the Backup page, and the short list of health checks.

Everything here is worked out from what the catalog recorded (imports, copies to the mirror, checks)
and from the two folders being connected or not. Nothing is read from the drives.

The verdict says "Safe to clear Google Photos" only when the last copy to the mirror ended with every
file present and the same size on both drives, nothing has been added to the archive since, and a
phone (the iPhone, or an Android phone) has been backed up completely at least once.
"""
import datetime as dt

from . import catalog

DEEP_WINDOW = 365                          # a byte-for-byte check counts for this many days
LOW_SPACE = 10 * 1000 ** 3                 # warn below 10 GB free, or below 5% of the drive
# Imports that are "the phone's backup" (a folder import is not): what the source is called in a sentence.
PHONES = {"iphone": "iPhone", "android": "Android phone"}


def _phone(row) -> str:
    """What to call the phone of an import ('iPhone' when the row does not say)."""
    return PHONES.get((row or {}).get("source"), "iPhone")


def _when(iso: str) -> str:
    try:
        x = dt.datetime.fromisoformat(iso)
    except (TypeError, ValueError):
        return ""
    return f"{x.day} {x:%b %Y}, {x:%H:%M}"


def _days(iso: str, now: dt.datetime) -> int | None:
    try:
        return max(0, (now.date() - dt.datetime.fromisoformat(iso).date()).days)
    except (TypeError, ValueError):
        return None


def _ago(days: int) -> str:
    return "today" if days == 0 else "yesterday" if days == 1 else f"{days} days ago"


def _size(n: int) -> str:
    for unit in ("bytes", "KB", "MB", "GB"):
        if n < 1000:
            return f"{n:.0f} {unit}" if unit == "bytes" or n >= 100 else f"{n:.1f} {unit}"
        n /= 1000
    return f"{n:.1f} TB" if n < 100 else f"{n:.0f} TB"


def _files(n: int) -> str:
    return "1 file" if n == 1 else f"{n:,} files"


def _row(con, sql, *args):
    row = con.execute(sql, args).fetchone()
    return dict(row) if row else None


def facts(con, now: dt.datetime | None = None) -> dict:
    """What the catalog knows about past backups."""
    now = now or dt.datetime.now()
    copy = _row(con, "SELECT * FROM mirror_runs WHERE kind = 'copy' AND status = 'done' ORDER BY id DESC LIMIT 1")
    good = bool(copy and not (copy["failed"] or copy["missing"] or copy["different"]))
    cutoff = (now - dt.timedelta(days=DEEP_WINDOW)).isoformat(timespec="seconds")
    total, deep = con.execute("SELECT COUNT(*), COALESCE(SUM(verified >= ?), 0) FROM files WHERE missing = 0",
                              (cutoff,)).fetchone()
    # "iphone" is the name these two keys got before Android phones could be read: they stand for
    # whichever phone was backed up (the row's `source` says which).
    iphone = unfinished = None
    for source in PHONES:
        good_run = _row(con, """SELECT * FROM imports WHERE source = ? AND status = 'done' AND failed = 0
                                ORDER BY id DESC LIMIT 1""", source)
        latest = _row(con, "SELECT * FROM imports WHERE source = ? AND status <> 'running' ORDER BY id DESC LIMIT 1",
                      source)
        if good_run and (not iphone or good_run["id"] > iphone["id"]):
            iphone = good_run                              # the most recent complete backup of a phone
        if latest and (not good_run or latest["id"] != good_run["id"]) and (
                not unfinished or latest["id"] > unfinished["id"]):
            unfinished = latest                            # a phone whose latest backup did not run to the end
    return {
        "iphone": iphone,
        # the most recent phone backup that did not run to the end (stopped, failed, files left behind);
        # with two kinds of phone, each one's latest backup must be complete
        "iphone_unfinished": unfinished,
        "copy": copy, "copy_good": good,
        # files were added, changed or renamed since the mirror was last brought up to date
        "pending": not copy or catalog.generation(con) > (copy["generation"] or 0),
        "deep": _row(con, "SELECT * FROM mirror_runs WHERE kind = 'deep' AND status IN ('done', 'cancelled') "
                          "ORDER BY id DESC LIMIT 1"),
        "files": total, "deep_files": deep,
    }


def verdict(f: dict, archive: dict, mirror: dict) -> dict:
    """-> {level: ok | warn | bad | none, code, title, text}. The one line that says whether it is safe."""
    def out(level, code, title, text):
        return {"level": level, "code": code, "title": title, "text": text}

    if not archive["set"]:
        return out("none", "unset", "No photo folder chosen yet", "Choose the folder that holds your photos in Settings.")
    if not mirror["set"]:
        return out("warn", "single", "On the main drive only",
                   "Your photos exist in one place. Add the second drive in Settings, then copy to it here. "
                   "Do not clear Google Photos yet.")
    copy = f["copy"]
    if copy and not f["copy_good"]:
        parts = [f"{_files(copy['missing'])} missing on the second drive" if copy["missing"] else "",
                 f"{_files(copy['different'])} not the same on both drives" if copy["different"] else "",
                 f"{_files(copy['failed'])} that could not be copied" if copy["failed"] else ""]
        fix = (" The app never replaces a file: find out which copy is the good one (Compare byte for byte can tell), "
               "remove the bad one in Windows, then back up again." if copy["different"] else "")
        return out("bad", "problem", "Problem: do not delete anything yet",
                   f"The last check ({_when(copy['finished'])}) found " + ", ".join(p for p in parts if p)
                   + ". The files are listed below." + fix)
    if f["pending"]:
        how = "Press Back up now. " if mirror["connected"] else "Plug in the second drive, then press Back up now. "
        return out("warn", "pending", "New photos are not on the second drive yet",
                   how + "Do not clear Google Photos yet.")
    checked = f"Last check: {_when(copy['finished'])}, {copy['checked']:,} files."
    if f.get("iphone_unfinished"):
        upto = (f" Everything up to {_when(f['iphone']['finished'])} is on both drives."
                if f["iphone"] else "")
        name = _phone(f["iphone_unfinished"])
        return out("warn", "phone", f"The last {name} backup did not finish",
                   f"It was started on {_when(f['iphone_unfinished']['started'])}." + upto
                   + f" Plug in the {name} and press Back up now. Do not clear Google Photos yet.")
    if f["iphone"]:
        return out("ok", "safe", "Safe to clear Google Photos",
                   f"Everything backed up from the {_phone(f['iphone'])} up to {_when(f['iphone']['finished'])} "
                   "is on both drives. Photos taken after that are not backed up yet. " + checked)
    return out("ok", "match", "Both drives hold the same files",
               checked + " No phone has been backed up with this app yet.")


def checks(f: dict, archive: dict, mirror: dict, remind_days: int = 30, now: dt.datetime | None = None) -> list:
    """-> [{level, text}] : the health list on Home and on the Backup page."""
    now = now or dt.datetime.now()
    out = []

    def add(level, text):
        out.append({"level": level, "text": text})

    if f.get("iphone_unfinished"):
        add("warn", f"The last {_phone(f['iphone_unfinished'])} backup did not finish"
                    + (f"; the last complete one was {_ago(_days(f['iphone']['finished'], now))}." if f["iphone"] else "."))
    elif f["iphone"]:
        days = _days(f["iphone"]["finished"], now)
        add("ok" if days <= remind_days else "warn", f"{_phone(f['iphone'])} backed up {_ago(days)}.")
    else:
        add("none", "No phone has been backed up with this app yet.")

    copy = f["copy"]
    if not mirror["set"]:
        add("warn", "No second drive yet: every photo exists in one place only.")
    elif not copy:
        add("warn", "Nothing has been copied to the second drive yet.")
    elif not f["copy_good"]:
        add("bad", "The last copy to the second drive ended with problems.")
    elif f["pending"]:
        add("warn", f"New files since the second drive was last brought up to date ({_ago(_days(copy['finished'], now))}).")
    else:
        add("ok", f"Second drive up to date, checked {_ago(_days(copy['finished'], now))}.")

    if mirror["set"]:
        deep = f["deep"]
        if deep and deep["different"]:
            add("bad", f"The last byte-for-byte check found {deep['different']:,} files that differ.")
        elif not f["deep_files"]:
            add("none", "The two copies have never been compared byte for byte.")
        else:
            share = 100 * f["deep_files"] // max(f["files"], 1)
            add("ok" if share >= 99 else "none",
                f"{share}% of the files compared byte for byte in the last 12 months.")

    for name, drive in (("Main drive", archive), ("Second drive", mirror)):
        if drive["connected"] and drive["total"]:
            low = drive["free"] < max(LOW_SPACE, drive["total"] // 20)
            add("warn" if low else "ok", f"{name}: {_size(drive['free'])} free" + (", almost full." if low else "."))
    return out


def overdue(f: dict, remind_days: int, now: dt.datetime | None = None) -> str | None:
    """The reminder's sentence when the phone's backup is older than the limit, otherwise None."""
    now = now or dt.datetime.now()
    if not f["iphone"]:
        return "Your phone has not been backed up with Photo Atlas yet."
    days = _days(f["iphone"]["finished"], now)
    if days is not None and days > remind_days:
        return f"Your {_phone(f['iphone'])} was last backed up {days} days ago."
    return None
