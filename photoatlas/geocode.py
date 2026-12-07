"""Find a place name on the map with OpenStreetMap's search service (Nominatim).

This is the only code that sends anything about the photos off the PC, and all it sends is the
text of a place label, such as "Delft". No file names, dates, coordinates or pictures.
The service asks for at most one request per second and an app name in the User-Agent.
"""
import json
import threading
import time
import urllib.parse
import urllib.request

from . import __version__

URL = "https://nominatim.openstreetmap.org/search"
USER_AGENT = f"PhotoAtlas/{__version__} (personal photo catalogue, desktop app)"
PAUSE = 1.1                                              # seconds between requests

_lock = threading.Lock()
_last = 0.0


def query_for(label: str) -> str:
    """A label as written in a file name -> the words to search for (hyphens were spaces)."""
    return " ".join(label.replace("-", " ").split())


def fallback_query(label: str) -> str | None:
    """'Pisa---Luminara-2013' came from a folder called 'Pisa - Luminara 2013': try the first part alone."""
    if "---" not in label:
        return None
    first = query_for(label.split("---", 1)[0])
    return first if first and first != query_for(label) else None


def search(text: str, limit: int = 5) -> list[dict]:
    """-> [{lat, lon, name}], best match first. Raises OSError when the service cannot be reached."""
    global _last
    text = " ".join(text.split())
    if not text:
        return []
    url = URL + "?" + urllib.parse.urlencode({"q": text, "format": "jsonv2", "limit": limit, "accept-language": "en"})
    with _lock:                                          # one request at a time, politely spaced
        wait = PAUSE - (time.monotonic() - _last)
        if wait > 0:
            time.sleep(wait)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=20) as r:
                rows = json.load(r)
        finally:
            _last = time.monotonic()
    return parse(rows)


def parse(rows) -> list[dict]:
    """The service's answer -> [{lat, lon, name}]. Odd rows are dropped; a name is listed once
    (the service often returns a town twice: the town and its council area)."""
    out, seen = [], set()
    for row in rows if isinstance(rows, list) else []:
        try:
            lat, lon = float(row["lat"]), float(row["lon"])
        except (KeyError, TypeError, ValueError):
            continue
        name = str(row.get("display_name", ""))[:200]
        if abs(lat) <= 90 and abs(lon) <= 180 and name.lower() not in seen:
            seen.add(name.lower())
            out.append({"lat": round(lat, 5), "lon": round(lon, 5), "name": name})
    return out
