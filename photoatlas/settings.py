"""Settings: one small JSON file in the user's data folder, edited from the Settings page.

Everything personal (settings.json, the catalog, thumbnails, the log) lives in that data folder, which is
outside the app's own folder. The app's folder holds code only."""
import json
import os
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent          # the folder that holds the photoatlas package

DEFAULTS = {
    "archive": "",      # photo root on the main drive, e.g. D:\Photos
    "mirror": "",       # the same folder on the second drive; empty until there is one
    "port": 8000,
    "remind": False,    # a daily Windows task that reminds when the iPhone backup is old; off unless asked for
    "remind_days": 30,
    "homes": [],        # where the user lives or has lived, [{lat, lon, name}]: photos near them are not trips
    "export": "",       # the folder the last "Export for phone" copied into, offered again next time
}
MAX_HOMES = 10
APP_FOLDER = "PhotoAtlas"


def clean_homes(raw) -> list | None:
    """Validate the list of homes -> the list, or None when it is not one."""
    if not isinstance(raw, list) or len(raw) > MAX_HOMES:
        return None
    out = []
    for home in raw:
        try:
            lat, lon = float(home["lat"]), float(home["lon"])
        except (TypeError, ValueError, KeyError):
            return None
        if not (abs(lat) <= 90 and abs(lon) <= 180):
            return None
        out.append({"lat": round(lat, 5), "lon": round(lon, 5), "name": " ".join(str(home.get("name") or "").split())[:120]})
    return out


def default_data_dir() -> Path:
    """The user's own folder for this app, kept apart from the app's code so that the code can be replaced
    or shared without touching anything personal: %LOCALAPPDATA%\\PhotoAtlas on Windows."""
    old = ROOT / "data"
    if (old / "settings.json").is_file():                  # set up before the data moved out of the app folder
        return old
    base = os.environ.get("LOCALAPPDATA") or os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share"
    return Path(base) / APP_FOLDER


def data_dir() -> Path:
    """Where settings, the catalog, thumbnails and the log live. PHOTOATLAS_DATA (or --data) overrides it."""
    path = Path(os.environ.get("PHOTOATLAS_DATA") or default_data_dir())
    path.mkdir(parents=True, exist_ok=True)
    return path


def load(folder: Path) -> dict:
    out = dict(DEFAULTS)
    try:
        raw = json.loads((folder / "settings.json").read_text(encoding="utf-8"))
        out.update({k: raw[k] for k in DEFAULTS if k in raw})
    except (OSError, ValueError):
        pass
    out["homes"] = clean_homes(out["homes"]) or []
    out["export"] = str(out["export"] or "")[:400]
    return out


def clean(raw: dict) -> tuple[dict, dict]:
    """Validate values coming from the Settings page -> (settings, errors by field)."""
    out, errors = {}, {}
    for key in ("archive", "mirror"):
        text = str(raw.get(key, "") or "").strip().strip('"')
        out[key] = str(Path(text)) if text else ""
    if not out["archive"]:
        errors["archive"] = "Choose the folder that holds your photos."
    elif not Path(out["archive"]).is_absolute():
        errors["archive"] = "Use a full path, for example D:\\Photos."
    if out["mirror"]:
        if not Path(out["mirror"]).is_absolute():
            errors["mirror"] = "Use a full path, for example E:\\Photos."
        elif out["archive"] and _same_or_inside(out["mirror"], out["archive"]):
            errors["mirror"] = "The mirror must be a different folder, on the second drive."
    try:
        out["port"] = int(raw.get("port", DEFAULTS["port"]))
        if not 1024 <= out["port"] <= 65535:
            raise ValueError
    except (TypeError, ValueError):
        out["port"] = DEFAULTS["port"]
        errors["port"] = "Use a number between 1024 and 65535."
    out["remind"] = raw.get("remind") is True
    try:
        out["remind_days"] = int(raw.get("remind_days", DEFAULTS["remind_days"]))
        if not 1 <= out["remind_days"] <= 365:
            raise ValueError
    except (TypeError, ValueError):
        out["remind_days"] = DEFAULTS["remind_days"]
        errors["remind_days"] = "Use a number of days between 1 and 365."
    out["homes"] = clean_homes(raw.get("homes", [])) or []
    out["export"] = str(raw.get("export") or "")[:400]
    return out, errors


def save(folder: Path, values: dict) -> None:
    tmp = folder / "settings.json.tmp"
    tmp.write_text(json.dumps(values, indent=2), encoding="utf-8")
    os.replace(tmp, folder / "settings.json")


def _same_or_inside(a: str, b: str) -> bool:
    pa, pb = Path(os.path.normcase(os.path.abspath(a))), Path(os.path.normcase(os.path.abspath(b)))
    return pa == pb or pb in pa.parents or pa in pb.parents


def folder_state(path: str) -> dict:
    """What the Home page shows for a drive folder: is it there, and how full is the drive."""
    state = {"path": path, "set": bool(path), "connected": False, "free": None, "total": None}
    if path and os.path.isdir(path):
        state["connected"] = True
        try:
            usage = shutil.disk_usage(path)
            state["free"], state["total"] = usage.free, usage.total
        except OSError:
            pass
    return state
