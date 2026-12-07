"""Read the date taken, GPS position and camera from a photo or video. Never writes to the file.

Photos: exifread when installed (reads JPG, HEIC and Canon RAW; proven on the real drive by
organise_foto.py), otherwise Pillow (JPG, PNG, TIFF). Videos: the MP4 / MOV header, standard library only.
"""
import datetime as dt
import os
import re
import struct

from .naming import valid

try:
    import exifread
    import logging
    logging.getLogger("exifread").setLevel(logging.CRITICAL)
except ImportError:
    exifread = None
try:
    from PIL import Image
except ImportError:
    Image = None


def reader_name() -> str:
    return "exifread" if exifread else ("Pillow (JPG only)" if Image else "none")


def read(path: str, kind: str) -> dict:
    """-> dict with any of: taken, header, lat, lon, make, model. Empty when nothing could be read."""
    if kind == "video":
        return read_video(path)
    if exifread:
        return _photo_exifread(path)
    if Image:
        return _photo_pillow(path)
    return {}


def _taken(text) -> str | None:
    m = re.match(r"(\d{4})\D(\d\d)\D(\d\d)\D(\d\d)\D(\d\d)\D(\d\d)", str(text or ""))
    x = valid(*map(int, m.groups())) if m else None
    return x.isoformat() if x else None


def _position(lat, lat_ref, lon, lon_ref) -> tuple[float, float] | None:
    try:
        la = float(lat[0]) + float(lat[1]) / 60 + float(lat[2]) / 3600
        lo = float(lon[0]) + float(lon[1]) / 60 + float(lon[2]) / 3600
    except (TypeError, ValueError, IndexError, ZeroDivisionError):
        return None
    if str(lat_ref or "N").upper().startswith("S"):
        la = -la
    if str(lon_ref or "E").upper().startswith("W"):
        lo = -lo
    if (la, lo) != (0.0, 0.0) and abs(la) <= 90 and abs(lo) <= 180:
        return round(la, 5), round(lo, 5)
    return None


def _photo_exifread(path: str) -> dict:
    meta = {}
    try:
        with open(path, "rb") as fh:
            tags = exifread.process_file(fh, details=False)
    except Exception:
        return meta
    for key in ("EXIF DateTimeOriginal", "EXIF DateTimeDigitized"):
        taken = _taken(tags.get(key))
        if taken:
            meta["taken"] = taken
            break
    meta["make"] = str(tags.get("Image Make", "")).strip()
    meta["model"] = str(tags.get("Image Model", "")).strip()
    try:
        ratio = lambda v: float(v.num) / float(v.den) if getattr(v, "den", 1) else 0.0
        pos = _position([ratio(v) for v in tags["GPS GPSLatitude"].values], tags.get("GPS GPSLatitudeRef"),
                        [ratio(v) for v in tags["GPS GPSLongitude"].values], tags.get("GPS GPSLongitudeRef"))
        if pos:
            meta["lat"], meta["lon"] = pos
    except Exception:
        pass
    return meta


def _photo_pillow(path: str) -> dict:
    meta = {}
    try:
        with Image.open(path) as img:
            exif = img.getexif()
            sub = exif.get_ifd(0x8769)
            gps = exif.get_ifd(0x8825)
    except Exception:
        return meta
    taken = _taken(sub.get(0x9003)) or _taken(sub.get(0x9004))
    if taken:
        meta["taken"] = taken
    meta["make"] = str(exif.get(0x010F, "") or "").strip("\x00 ").strip()
    meta["model"] = str(exif.get(0x0110, "") or "").strip("\x00 ").strip()
    if gps.get(2) and gps.get(4):
        pos = _position(gps[2], gps.get(1), gps[4], gps.get(3))
        if pos:
            meta["lat"], meta["lon"] = pos
    return meta


def read_video(path: str) -> dict:
    """MOV / MP4: creation date, length and GPS from the 'moov' block."""
    meta = {}
    try:
        size = os.path.getsize(path)
        with open(path, "rb") as fh:
            pos, moov = 0, b""
            while pos + 8 <= size:
                fh.seek(pos)
                n, kind = struct.unpack(">I4s", fh.read(8))
                head = 8
                if n == 1:
                    n = struct.unpack(">Q", fh.read(8))[0]
                    head = 16
                elif n == 0:
                    n = size - pos
                if n < head:
                    break
                if kind == b"moov":
                    moov = fh.read(min(n - head, 16 * 1024 * 1024))
                    break
                pos += n
    except Exception:
        return meta
    if not moov:
        return meta
    m = re.search(rb"(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)[+-]\d{2}:?\d{2}", moov)
    if m and valid(*map(int, m.groups())):
        meta["taken"] = valid(*map(int, m.groups())).isoformat()      # Apple: local time as shot
    i = moov.find(b"mvhd")
    if i >= 0:
        try:
            ver = moov[i + 4]
            secs = struct.unpack(">Q", moov[i + 8:i + 16])[0] if ver == 1 else struct.unpack(">I", moov[i + 8:i + 12])[0]
            if secs > 2082844800 + 946684800:                              # after year 2000
                x = dt.datetime.fromtimestamp(secs - 2082844800)
                if x <= dt.datetime.now() + dt.timedelta(days=1):
                    meta["header"] = x.replace(microsecond=0).isoformat()
            scale, length = struct.unpack(">IQ", moov[i + 24:i + 36]) if ver == 1 else struct.unpack(">II", moov[i + 16:i + 24])
            if scale and 0 < length / scale < 48 * 3600:                   # how long it plays, in seconds
                meta["duration"] = round(length / scale, 2)
        except Exception:
            pass
    m = re.search(rb"([+-]\d{2}\.\d{3,})([+-]\d{3}\.\d{3,})", moov)
    if m:
        la, lo = float(m[1]), float(m[2])
        if (la, lo) != (0.0, 0.0) and abs(la) <= 90 and abs(lo) <= 180:
            meta["lat"], meta["lon"] = round(la, 5), round(lo, 5)
    m = re.search(rb"(iPhone [0-9A-Za-z ]{1,12})", moov)
    if m:
        meta["make"], meta["model"] = "Apple", m[1].decode("ascii", "ignore").strip()
    return meta
