"""The file-name convention and the date / source rules, taken from organise_foto.py.

    YYYY_MM_DD_HHMMSS_source[_label][_N].ext      e.g. 2019_11_12_143005_canon_Beijing.jpg

- day 00 means only the month is known; time 000000 means the time is unknown
- source is lower-case letters, digits and hyphens (device or origin)
- label is optional, a place name, with hyphens instead of spaces and no underscores
- _N (2, 3, ...) is a counter added when two files would get the same name
Files live in <archive>/YYYY/YYYY_MM/ ; files with no trustworthy date in .../_undated/.
"""
import datetime as dt
import re

PHOTO = {"jpg", "jpeg", "heic", "png", "cr2", "dng", "tif", "tiff"}
VIDEO = {"mov", "mp4", "avi", "wmv"}
SIDECAR = {"aae", "xmp", "thm", "srt", "lrf"}
DOC = {"pdf", "docx", "doc", "xlsx", "pptx", "html", "zip"}
TRACK = {"gpx", "kml", "kmz"}

# Camera model (as stored in the photo, lower case, partial match) -> name used in file names.
MODEL_ALIASES = {
    "iphone 13 pro": "iphone13pro", "iphone se": "iphonese", "iphone 4": "iphone4",
    "eml-": "huaweip20", "eva-": "huaweip9", "dji": "drone",
    "canon": "canon",
}

_CONVENTION = re.compile(
    r"(\d{4})_(\d{2})_(\d{2})_(\d{2})(\d{2})(\d{2})_([a-z0-9\-]+)(?:_([^_]+))?(?:_(\d+))?")
_MONTH_FOLDER = re.compile(r"(?:^|/)(\d{4})/(\d{4})_(\d{2})(?:/|$)")


def kind_of(ext: str) -> str:
    for kind, exts in (("photo", PHOTO), ("video", VIDEO), ("sidecar", SIDECAR), ("doc", DOC), ("track", TRACK)):
        if ext in exts:
            return kind
    return "other"


def split_ext(name: str) -> tuple[str, str]:
    if "." in name.strip("."):
        stem, ext = name.rsplit(".", 1)
        return stem, ext.lower()
    return name, ""


def valid(y, m, d, hh=0, mm=0, ss=0):
    try:
        x = dt.datetime(y, m, d, hh, mm, ss)
    except ValueError:
        return None
    return x if dt.datetime(2000, 1, 1) <= x <= dt.datetime.now() + dt.timedelta(days=1) else None


def parse_name(name: str):
    """A file name in the convention -> dict(date, precision, source, label, counter); otherwise None.

    date is sortable text: 2019-11-12T14:30:05, 2019-11-12 (time unknown) or 2019-11 (month only).
    """
    stem, _ = split_ext(name)
    m = _CONVENTION.fullmatch(stem)
    if not m:
        return None
    y, mo, d, hh, mm, ss = (int(x) for x in m.groups()[:6])
    source, label, counter = m.group(7), m.group(8) or "", m.group(9)
    if label.isdigit() and counter is None:           # ..._canon_2 : a counter, not a place
        label, counter = "", label
    if d == 0:
        if not valid(y, mo, 1):
            return None
        date, precision = f"{y:04d}-{mo:02d}", "month"
    elif (hh, mm, ss) == (0, 0, 0):
        if not valid(y, mo, d):
            return None
        date, precision = f"{y:04d}-{mo:02d}-{d:02d}", "day"
    else:
        x = valid(y, mo, d, hh, mm, ss)
        if not x:
            return None
        date, precision = x.isoformat(), "second"
    return {"date": date, "precision": precision, "source": source, "label": label,
            "counter": int(counter) if counter else None}


def in_month_folder(relpath: str) -> bool:
    """True when the file sits in <archive>/YYYY/YYYY_MM/ (the approved layout)."""
    m = _MONTH_FOLDER.search(relpath.rsplit("/", 1)[0] if "/" in relpath else "")
    return bool(m and m.group(1) == m.group(2))


def name_date(name: str):
    """Date written in an ordinary camera / app file name -> (datetime, has_time)."""
    m = re.search(r"(?<!\d)(20[0-2]\d)(0[1-9]|1[0-2])([0-3]\d)[_\-T ]?([0-2]\d)([0-5]\d)([0-5]\d)(?!\d)", name)
    if m:
        x = valid(*map(int, m.groups()))
        if x:
            return x, True
    m = re.search(r"(?<!\d)(20[0-2]\d)-(\d\d)-(\d\d)[ _](\d\d)\.(\d\d)\.(\d\d)", name)
    if m:
        x = valid(*map(int, m.groups()))
        if x:
            return x, True
    m = re.match(r"Photo (\d\d)-(\d\d)-(20\d\d) (\d\d) (\d\d) (\d\d)", name)
    if m:
        d, mo, y, hh, mm, ss = map(int, m.groups())
        x = valid(y, mo, d, hh, mm, ss)
        if x:
            return x, True
    m = re.search(r"(?<!\d)(20[0-2]\d)(0[1-9]|1[0-2])([0-3]\d)(?!\d)", name)
    if m:
        x = valid(*map(int, m.groups()))
        if x:
            return x, False
    return None, False


def folder_date(relpath: str):
    """Date written in a folder name -> (datetime, 'day' | 'month')."""
    for c in reversed(relpath.split("/")[:-1]):
        m = re.match(r"(\d{4})_(\d{1,2})_(\d{1,2})(?!\d)", c)
        if m and valid(*map(int, m.groups())):
            return valid(*map(int, m.groups())), "day"
        m = (re.match(r"(\d{4})_(\d{1,2})(?![\d_])", c) or re.fullmatch(r"(20\d{2})(\d{2})_[a-z]", c)
             or re.fullmatch(r"(20\d{2})-(\d{2})", c))
        if m and valid(int(m[1]), int(m[2]), 1):
            return valid(int(m[1]), int(m[2]), 1), "month"
    return None, None


def year_folder(relpath: str):
    """The year folder a file sits under, if any (2009 ... this year)."""
    for c in relpath.split("/")[:-1]:
        if re.fullmatch(r"(19|20)\d{2}", c):
            return int(c)
    return None


def decide_date(relpath: str, name: str, mtime: float, taken: str | None, header: str | None):
    """Order of trust for the date of a file -> (date text or None, basis).

    1 the name, when it follows the convention (the organiser already decided)
    2 date taken stored in the file      3 date in the file name
    4 video header date                  5 date in the folder name
    6 file modified date, only inside the right year folder      7 none
    """
    parsed = parse_name(name)
    if parsed:
        return parsed["date"], "File name (convention)"
    if taken:
        return taken, "Date taken"
    nd, has_time = name_date(name)
    if nd:
        return (nd.isoformat(), "File name") if has_time else (nd.date().isoformat(), "File name (no time)")
    if header:
        return header, "Video header"
    fd, precision = folder_date(relpath)
    md = dt.datetime.fromtimestamp(int(mtime))
    if fd and precision == "day":
        return fd.date().isoformat(), "Folder name"
    if fd:
        if (md.year, md.month) == (fd.year, fd.month):
            return md.isoformat(), "File modified date (inside folder month)"
        return f"{fd.year:04d}-{fd.month:02d}", "Folder name (month only)"
    yf = year_folder(relpath)
    if yf is not None and md.year == yf:
        return md.isoformat(), "File modified date"
    return None, "No reliable date"


def certain_source(relpath: str, name: str) -> str:
    low = "/" + relpath.lower()
    if name.startswith("DJI_") or "/drone/" in low:
        return "drone"
    if re.match(r"(IMG|VID)-\d{8}-WA", name) or "whatsapp" in low:
        return "whatsapp"
    for word in ("telegram", "instagram", "messenger"):
        if word in low:
            return word
    if name.startswith("FB_IMG"):
        return "messenger"
    if "/screenshots/" in low or name.startswith("Screenshot"):
        return "screenshot"
    return ""


def model_source(make: str, model: str) -> str:
    both = (make + " " + model).lower()
    if not both.strip():
        return ""
    for needle in sorted(MODEL_ALIASES, key=len, reverse=True):
        if needle in both:
            return MODEL_ALIASES[needle]
    slug = re.sub(r"[^a-z0-9]", "", model.lower())
    brand = re.sub(r"[^a-z0-9]", "", make.lower().split(" ")[0]) if make else ""
    if brand and brand not in slug and not slug.startswith("iphone"):
        slug = brand + slug
    return slug[:24]
