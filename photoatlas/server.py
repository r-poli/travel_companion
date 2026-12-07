"""The local web server: serves the page and a small JSON API. Standard library only.

It listens on 127.0.0.1 only, so nothing outside this PC can reach it. Requests are also checked
for the right Host and Origin, so another web page open in the browser cannot drive the app.
"""
import base64
import json
import logging
import os
import re
import shutil
import string
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from . import (APP_ID, __version__, catalog, duplicates, export, geocode, health, importer, iphone, library, metadata,
               mirror, places, portable, reminder, remove, settings, thumbs, trips)
from .scanner import ScanJob

log = logging.getLogger("photoatlas.server")
WEB = Path(__file__).resolve().parent / "web"
_JS, _CSS = "text/javascript; charset=utf-8", "text/css; charset=utf-8"
STATIC = {                                  # the only files served from web/; nothing else is reachable
    "library.js": _JS, "map.js": _JS, "backup.js": _JS, "trips.js": _JS, "duplicates.js": _JS,
    "vendor/leaflet.js": _JS, "vendor/leaflet.css": _CSS,
    "vendor/leaflet.markercluster.js": _JS, "vendor/MarkerCluster.css": _CSS,
    "vendor/images/layers.png": "image/png", "vendor/images/layers-2x.png": "image/png",
}
MAX_BODY = 64 * 1024
FRAME_BODY = 600 * 1024                     # one small JPEG as text: the picture the window grabbed from a video
# .mov is sent as video/mp4: the two are the same kind of file, and browsers only try to play the second
VIDEO_MIME = {"mp4": "video/mp4", "mov": "video/mp4", "avi": "video/x-msvideo", "wmv": "video/x-ms-wmv"}
HIDDEN_FOLDERS = {"$recycle.bin", "system volume information", "windows", "programdata", "$sysreset"}


class App:
    """Everything the server needs: settings, the catalog and the running scan."""

    def __init__(self, data: Path):
        self.data = data
        self.settings = settings.load(data)
        self.db_path = data / "catalog.sqlite"
        self.scan = ScanJob(self.db_path)
        self.thumbs = thumbs.ThumbJob(data, self.db_path)
        self.lookup = places.LookupJob(self.db_path)
        self.search = geocode.search        # replaced in tests, so they never touch the network
        self.imports = importer.ImportJob(self.db_path)
        self.phone = iphone.PhoneSource     # replaced in tests by a stand-in phone
        self.phone_ready = iphone.available
        self.android = portable.PortableSource   # an Android phone or camera on its cable; a stand-in in tests
        self.android_ready = portable.available
        self.discard = remove.discard       # takes one file away (Recycle Bin or for good); replaced in tests
        self.has_bin = remove.has_bin
        self.mirror = mirror.MirrorJob(self.db_path, lambda path: self.discard(path))
        self.deleting = False               # a Delete is at work on the drive
        self.dups = duplicates.DupJob(data, self.db_path)  # the search for duplicates (reads only)
        self.exports = export.ExportJob(self.db_path)      # "Export for phone": copies originals into a folder
        self.schedule = reminder.schedule   # replaced in tests: they never touch Windows' scheduled tasks
        self.opener = getattr(os, "startfile", None)       # opens a file in its Windows program; replaced in tests
        self.chain = ""                     # "Back up now" in progress: the step it is on (iphone, mirror)
        self._chain_stop = threading.Event()
        self.port = None
        self.pings = 0                      # counted by the launcher to notice a closed window
        self._lock = threading.Lock()

    def ping(self) -> None:
        self.pings += 1

    @property
    def busy(self) -> bool:
        """A background job is running: the app must not stop even if the window is closed."""
        return (self.scan.running or self.thumbs.running or self.lookup.running or self.imports.running
                or self.mirror.running or bool(self.chain) or self.deleting or self.dups.running
                or self.exports.running)

    def drive_job(self) -> str:
        """The job that is reading or writing the drives right now; only one may run at a time."""
        if self.deleting:
            return "Photos are being deleted. Wait a moment."
        if self.dups.running:
            return "The app is looking for duplicates. Wait for it to finish, or stop it on the Duplicates page."
        if self.exports.running:
            return "Photos are being copied for the phone. Wait for it to finish, or stop it in the Library."
        if self.scan.running:
            return "A scan is running. Wait for it to finish."
        if self.imports.running:
            return "A backup is copying new photos. Wait for it to finish."
        if self.mirror.running:
            return "The second drive is being copied to or checked. Wait for it to finish."
        return "A backup is running. Wait for it to finish." if self.chain else ""

    def health(self) -> dict:
        """The verdict and the health list, for Home and for the Backup page."""
        archive = settings.folder_state(self.settings["archive"])
        second = settings.folder_state(self.settings["mirror"])
        f = self.query(health.facts)
        return {"verdict": health.verdict(f, archive, second),
                "checks": health.checks(f, archive, second, self.settings["remind_days"])}

    def backup_status(self) -> dict:
        """Everything the Backup page shows."""
        con = catalog.connect(self.db_path)
        try:
            runs, copies, last = importer.runs(con), mirror.runs(con), importer.last_good(con)
            gone = {"waiting": remove.pending(con) if self.settings["mirror"] else 0, "list": remove.listing(con)}
        finally:
            con.close()
        return dict(self.health(), last_iphone=last, archive=settings.folder_state(self.settings["archive"]),
                    deleted=gone,
                    mirror=settings.folder_state(self.settings["mirror"]),
                    iphone_ready=self.phone_ready(), android_ready=self.android_ready(),
                    android_used=self.android_used(), job=dict(self.imports.progress),
                    mirror_job=dict(self.mirror.progress), chain=self.chain,
                    scanning=self.scan.running, runs=runs, mirror_runs=copies)

    def start_mirror(self, kind: str) -> tuple[dict, int]:
        if kind not in ("copy", "deep"):
            return {"ok": False, "error": "bad request"}, 400
        if self.drive_job():
            return {"ok": False, "error": self.drive_job()}, 409
        try:
            mirror._require(self.settings["archive"], self.settings["mirror"])
        except mirror.MirrorProblem as e:
            return {"ok": False, "error": str(e)}, 409
        started = self.mirror.start(kind, self.settings["archive"], self.settings["mirror"])
        return ({"ok": True}, 200) if started else ({"ok": False, "error": "It is already running."}, 409)

    def android_used(self) -> bool:
        """Has an Android phone been backed up here before? Only then does "Back up now" look for one."""
        return bool(self.query(lambda con: con.execute(
            "SELECT 1 FROM imports WHERE source = 'android' LIMIT 1").fetchone()))

    def start_backup(self) -> tuple[dict, int]:
        """Back up now: the iPhone (when it can be read), an Android phone (when one was backed up here
        before and is on the cable now), then the second drive (when there is one)."""
        archive, second = self.settings["archive"], self.settings["mirror"]
        if not archive or not os.path.isdir(archive):
            return {"ok": False, "error": "The main drive is not connected."}, 409
        if self.drive_job():
            return {"ok": False, "error": self.drive_job()}, 409
        steps = ((["iphone"] if self.phone_ready() else [])
                 + (["android"] if self.android_ready() and self.android_used() else [])
                 + (["mirror"] if second and os.path.isdir(second) else []))
        if not steps:
            return {"ok": False, "error": "There is nothing to do yet: the iPhone reader is not installed "
                                          "and no second drive is connected."}, 409
        with self._lock:
            if self.chain:
                return {"ok": False, "error": "A backup is already running."}, 409
            self.chain = steps[0]
            self._chain_stop.clear()
        threading.Thread(target=self._run_chain, args=(steps, archive, second), name="backup", daemon=True).start()
        return {"ok": True, "steps": steps}, 200

    def _run_chain(self, steps, archive, second):
        try:
            for step in steps:
                if self._chain_stop.is_set():
                    break
                self.chain = step
                if step == "iphone":
                    self.imports.start(archive, self.phone())
                    self.imports.wait()
                elif step == "android":
                    source = self.android()
                    try:
                        source.check(archive)
                    except portable.NoDevice:
                        continue                           # no phone on the cable today: nothing to do, nothing recorded
                    except importer.ImportProblem:
                        pass                               # a phone is there but cannot be read: the run says why
                    if not self.imports.start(archive, source):
                        source.close()
                    self.imports.wait()
                else:
                    self.mirror.start("copy", archive, second)
                    self.mirror.wait()
        except Exception:
            log.exception("backup chain failed")
        finally:
            self.chain = ""

    def cancel_backup(self) -> None:
        self._chain_stop.set()
        self.imports.cancel()
        self.mirror.cancel()

    def start_import(self, body: dict) -> tuple[dict, int]:
        archive = self.settings["archive"]
        if not archive or not os.path.isdir(archive):
            return {"ok": False, "error": "The archive drive is not connected."}, 409
        if self.drive_job():
            return {"ok": False, "error": self.drive_job()}, 409
        if body.get("source") == "iphone":
            source = self.phone()
        elif body.get("source") == "android":
            if not self.android_ready():
                return {"ok": False, "error": "Reading a phone over its cable needs Windows."}, 400
            source = self.android()
        elif body.get("source") == "folder":
            path = str(body.get("path", "") or "").strip().strip('"')
            if not path or not os.path.isabs(path):
                return {"ok": False, "error": "Choose the folder that holds the new photos."}, 400
            source = importer.FolderSource(path)
        else:
            return {"ok": False, "error": "bad request"}, 400
        try:
            source.check(archive)
        except importer.ImportProblem as e:
            return {"ok": False, "error": str(e)}, 400
        started = self.imports.start(archive, source)
        if not started:
            source.close()
        return ({"ok": True}, 200) if started else ({"ok": False, "error": "An import is already running."}, 409)

    def query(self, fn, *args):
        """Run one catalog question on its own connection."""
        con = catalog.connect(self.db_path)
        try:
            return fn(con, *args)
        finally:
            con.close()

    def thumbs_status(self) -> dict:
        exts = [e for e in sorted(thumbs.DIRECT | thumbs.CONVERTED) if thumbs.supported(e)]
        marks = ",".join("?" * len(exts)) or "''"          # only photos that can have a thumbnail on this PC
        total = self.query(lambda con: con.execute(
            f"SELECT COUNT(*) FROM files WHERE {library.SHOWN} AND kind = 'photo' AND ext IN ({marks})",
            exts).fetchone()[0])
        return {"ready": thumbs.ready_count(self.data), "total": total, "job": dict(self.thumbs.progress),
                "connected": os.path.isdir(self.settings["archive"]) if self.settings["archive"] else False,
                "heic": thumbs.supported("heic"), "pictures": thumbs.supported("jpg")}

    def status(self) -> dict:
        con = catalog.connect(self.db_path)
        try:
            library = catalog.summary(con)
        finally:
            con.close()
        return {
            "version": __version__,
            "data": str(self.data),
            "configured": bool(self.settings["archive"]),
            "archive": settings.folder_state(self.settings["archive"]),
            "mirror": settings.folder_state(self.settings["mirror"]),
            "library": library,
            "scan": dict(self.scan.progress),
            "reader": metadata.reader_name(),
            "health": self.health(),
        }

    def media_row(self, file_id, clip: bool = False):
        """The catalog row of a video, or of a Live Photo's clip when `clip` (then the id is the photo's)."""
        if not isinstance(file_id, int) or isinstance(file_id, bool):
            return None
        row = self.query(library.clip_row if clip else library.file_row, file_id)
        return row if row is not None and row["kind"] == "video" else None

    def open_outside(self, body: dict) -> tuple[dict, int]:
        """Open a video in the Windows program for it, for the ones the app's own window cannot play."""
        path = thumbs.source_path(self.settings["archive"], self.media_row(body.get("id"), bool(body.get("clip"))))
        if path is None:
            return {"ok": False, "error": "The video could not be found. Check that the archive drive is connected."}, 404
        if self.opener is None:
            return {"ok": False, "error": "Opening a video in another program only works on Windows."}, 501
        try:
            self.opener(path)
        except OSError as e:
            log.warning("cannot open %s: %s", path, e)
            return {"ok": False, "error": "Windows has no program set up for this kind of video."}, 500
        return {"ok": True}, 200

    def delete_plan(self, body: dict) -> tuple[dict, int]:
        """What a Delete of these photos would take away, and how final it would be: for the pop-up."""
        plan = self.query(remove.plan, body.get("ids"), body.get("keep"))      # `keep`: sent by the Duplicates page
        if not plan["items"]:
            return {"ok": False, "error": "These photos are not in the Library any more."}, 404
        archive = self.settings["archive"]
        connected = bool(archive) and os.path.isdir(archive)
        return dict(plan, ok=True, connected=connected, bin=connected and self.has_bin(archive),
                    mirror=bool(self.settings["mirror"])), 200

    def delete(self, body: dict) -> tuple[dict, int]:
        """Delete the photos the user confirmed in the pop-up (`token` names exactly that list)."""
        archive = self.settings["archive"]
        if not archive or not os.path.isdir(archive):
            return {"ok": False, "error": "The main drive is not connected. Plug it in to delete photos."}, 409
        with self._lock:
            if self.drive_job():
                return {"ok": False, "error": self.drive_job()}, 409
            self.deleting = True
        try:
            out = self.query(remove.run, archive, body.get("ids"), str(body.get("token", "")), self.discard,
                             body.get("keep"))
        except remove.Changed:
            return {"ok": False, "error": "These photos changed in the meantime. Nothing was deleted; try again."}, 409
        finally:
            self.deleting = False
        for file_id in out["ids"]:                         # the small pictures are the app's own: drop them too
            thumbs.forget(self.data, file_id)
        return dict(out, ok=True), 200

    def duplicates_status(self) -> dict:
        """Everything the Duplicates page shows: the groups found so far and the search's progress."""
        archive = self.settings["archive"]
        connected = bool(archive) and os.path.isdir(archive)
        job = dict(self.dups.progress)                     # while it runs only the progress is sent: the lists are
        found = {} if job["state"] == "running" else self.query(duplicates.listing)   # worked out from the whole catalog
        return dict(found, job=job, connected=connected, bin=connected and self.has_bin(archive),
                    max=remove.MAX_AT_ONCE)

    def start_duplicates(self) -> tuple[dict, int]:
        archive = self.settings["archive"]
        if not archive or not os.path.isdir(archive):
            return {"ok": False, "error": "The main drive is not connected. Plug it in to look for duplicates."}, 409
        with self._lock:
            if self.drive_job():
                return {"ok": False, "error": self.drive_job()}, 409
            return {"ok": self.dups.start(archive)}, 200

    def export_status(self) -> dict:
        """What the Export dialog shows: the running or last export, and the folder used last time."""
        archive = self.settings["archive"]
        return {"job": dict(self.exports.progress), "folder": self.settings["export"],
                "connected": bool(archive) and os.path.isdir(archive), "max": export.MAX_AT_ONCE}

    def export_plan(self, body: dict) -> tuple[dict, int]:
        """How many files an export of these photos (`ids`) or of a mark (`mark`) would copy."""
        plan = self.query(export.plan, body.get("ids"), str(body.get("mark") or ""), body.get("attached") is True)
        return dict(plan, ok=True), 200

    def start_export(self, body: dict) -> tuple[dict, int]:
        archive = self.settings["archive"]
        if not archive or not os.path.isdir(archive):
            return {"ok": False, "error": "The main drive is not connected. Plug it in to export photos."}, 409
        ids, mark, attached = body.get("ids"), str(body.get("mark") or ""), body.get("attached") is True
        try:
            dest = export.folder(body.get("folder"), archive, self.settings["mirror"], self.data)
        except export.ExportProblem as e:
            return {"ok": False, "error": str(e)}, 400
        if not self.query(export.plan, ids, mark, attached)["files"]:
            return {"ok": False, "error": "There is nothing to export."}, 400
        with self._lock:
            if self.drive_job():
                return {"ok": False, "error": self.drive_job()}, 409
            if not self.exports.start(archive, dest, ids, mark, attached):
                return {"ok": False, "error": "An export is already running."}, 409
            self.settings = dict(self.settings, export=dest)       # offered again next time
            settings.save(self.data, self.settings)
        return {"ok": True, "folder": dest}, 200

    def mark(self, body: dict) -> tuple[dict, int]:
        """A heart or a star for one photo (`id`) or for several at once (`ids`)."""
        if isinstance(body.get("ids"), list):
            ids = [i for i in body["ids"] if isinstance(i, int) and not isinstance(i, bool)][:remove.MAX_AT_ONCE]
            done = self.query(lambda con: sum(
                1 for i in ids if library.set_marks(con, i, body.get("fav"), body.get("best")) is not None))
            return {"ok": True, "changed": done}, 200
        marks = self.query(library.set_marks, body.get("id"), body.get("fav"), body.get("best"))
        return (dict(marks, ok=True), 200) if marks else ({"ok": False}, 404)

    def keep_frame(self, body: dict) -> tuple[dict, int]:
        """The window sends a picture it took from a video: keep it as that video's thumbnail."""
        row = self.media_row(body.get("id"))
        try:
            jpeg = base64.b64decode(str(body.get("jpeg", "")), validate=True)
        except ValueError:
            jpeg = b""
        if row is None or not jpeg:
            return {"ok": False}, 400
        ok = thumbs.save_frame(self.data, row, jpeg)
        return {"ok": ok}, 200 if ok else 400

    def set_homes(self, raw) -> tuple[dict, int]:
        """The homes are chosen on the Trips page and in Settings, and saved at once."""
        homes = settings.clean_homes(raw)
        if homes is None:
            return {"ok": False, "error": "bad request"}, 400
        with self._lock:
            values = dict(self.settings, homes=homes)
            settings.save(self.data, values)
            self.settings = values
        return {"ok": True, "homes": homes}, 200

    def save_settings(self, raw: dict) -> dict:
        # the Settings form does not carry the homes or the last export folder
        raw = dict(raw, homes=self.settings["homes"], export=self.settings["export"])
        values, errors = settings.clean(raw)
        if errors:
            return {"ok": False, "errors": errors}
        warning = ""
        if values["remind"] != self.settings["remind"]:    # add or remove the daily Windows task
            warning = self.schedule(values["remind"])
            if warning:
                values["remind"] = self.settings["remind"]  # it did not work: the switch stays where it was
        with self._lock:
            settings.save(self.data, values)
            self.settings = values
        return {"ok": True, "settings": values, "warning": warning,
                "archive": settings.folder_state(values["archive"]),
                "mirror": settings.folder_state(values["mirror"])}


def browse(path: str) -> dict:
    """Folders inside `path` for the folder chooser; an empty path lists the drives."""
    if not path:
        drives = os.listdrives() if hasattr(os, "listdrives") else \
            [f"{c}:\\" for c in string.ascii_uppercase if os.path.exists(f"{c}:\\")]
        if not drives:                                     # not Windows
            drives = ["/"]
        return {"path": "", "parent": None, "folders": [{"name": d, "path": d} for d in drives]}
    path = os.path.abspath(path)
    if not os.path.isdir(path):
        return {"error": "That folder does not exist.", "path": path, "parent": "", "folders": []}
    folders = []
    try:
        with os.scandir(path) as it:
            for entry in it:
                try:
                    if entry.is_dir() and not entry.name.startswith(".") and entry.name.lower() not in HIDDEN_FOLDERS:
                        folders.append({"name": entry.name, "path": entry.path})
                except OSError:
                    pass
    except OSError:
        return {"error": "Windows does not allow opening that folder.", "path": path,
                "parent": os.path.dirname(path), "folders": []}
    folders.sort(key=lambda f: f["name"].lower())
    parent = os.path.dirname(path)
    return {"path": path, "parent": "" if parent == path else parent, "folders": folders}


class Handler(BaseHTTPRequestHandler):
    server_version = "PhotoAtlas/" + __version__

    @property
    def app(self) -> App:
        return self.server.app

    def log_message(self, fmt, *args):                    # pythonw has no console: never write to stderr
        log.debug("%s %s", self.address_string(), fmt % args)

    # ---- helpers
    def _send(self, code, body: bytes, ctype: str, keep: bool = False):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        # pictures have their file date in the address, so the browser may keep them
        self.send_header("Cache-Control", "private, max-age=31536000, immutable" if keep else "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def _send_file(self, path, ctype: str):
        size = os.path.getsize(path)
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(size))
        self.send_header("Cache-Control", "private, max-age=31536000, immutable")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        with open(path, "rb") as fh:
            shutil.copyfileobj(fh, self.wfile, 1024 * 1024)

    def _video(self, tail: str, clip: bool):
        """/video/<id> and /clip/<photo id>: the file itself, in the pieces the player asks for (so it can seek)."""
        row = self.app.media_row(int(tail), clip) if tail.isdigit() else None
        path = thumbs.source_path(self.app.settings["archive"], row)
        if path is None:
            return self._json({"error": "no video"}, 404)
        size = os.path.getsize(path)
        start, end, code = 0, size - 1, 200
        asked = re.fullmatch(r"bytes=(\d*)-(\d*)", self.headers.get("Range", "").strip())
        if asked and (asked[1] or asked[2]):
            if asked[1]:
                start, end = int(asked[1]), min(int(asked[2]), size - 1) if asked[2] else size - 1
            else:                                          # "-500": the last 500 bytes
                start = max(0, size - int(asked[2]))
            if start > end or start >= size:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            code = 206
        self.send_response(code)
        self.send_header("Content-Type", VIDEO_MIME.get(row["ext"], "application/octet-stream"))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        if code == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Cache-Control", "private, max-age=31536000, immutable")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        left = end - start + 1
        with open(path, "rb") as fh:
            fh.seek(start)
            while left > 0:
                block = fh.read(min(left, 1024 * 1024))
                if not block:
                    break
                self.wfile.write(block)
                left -= len(block)

    def _picture(self, kind: str, tail: str):
        """/thumb/<id> and /photo/<id>: a picture for one catalog row, or 404 when there is none."""
        if not tail.isdigit():
            return self._json({"error": "not found"}, 404)
        row = self.app.query(library.file_row, int(tail))
        archive = self.app.settings["archive"]
        if kind == "thumb":
            path = thumbs.thumbnail(self.app.data, archive, row)
            if path:
                return self._send_file(path, "image/jpeg")
        else:
            shown = thumbs.view(archive, row)
            if shown and shown[0] == "file":
                return self._send_file(shown[1], thumbs.MIME[row["ext"]])
            if shown:
                return self._send(200, shown[0], shown[1], keep=True)
        return self._json({"error": "no picture"}, 404)

    def _json(self, obj, code=200):
        self._send(code, json.dumps(obj).encode("utf-8"), "application/json; charset=utf-8")

    def _allowed(self) -> bool:
        """Only this PC's own page may talk to the app."""
        port = self.server.server_address[1]
        hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
        if self.headers.get("Host", "") not in hosts:
            return False
        origin = self.headers.get("Origin")
        return origin is None or origin in {f"http://{h}" for h in hosts}

    def _body(self, limit: int = MAX_BODY):
        try:
            n = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return None
        if n < 0 or n > limit or "application/json" not in self.headers.get("Content-Type", ""):
            return None
        try:
            data = json.loads(self.rfile.read(n) or b"{}")
        except ValueError:
            return None
        return data if isinstance(data, dict) else None

    # ---- routes
    def do_GET(self):
        if not self._allowed():
            return self._json({"error": "forbidden"}, 403)
        url = urlparse(self.path)
        try:
            if url.path == "/":
                return self._send(200, (WEB / "index.html").read_bytes(), "text/html; charset=utf-8")
            if url.path == "/icon.ico":
                return self._send(200, (WEB / "icon.ico").read_bytes(), "image/x-icon")
            if url.path == "/api/ping":
                self.app.ping()
                return self._json({"app": APP_ID, "version": __version__})
            if url.path == "/api/status":
                self.app.ping()
                return self._json(self.app.status())
            if url.path == "/api/settings":
                return self._json(self.app.settings)
            if url.path == "/api/browse":
                return self._json(browse(parse_qs(url.query).get("path", [""])[0]))
            q = {k: v[0] for k, v in parse_qs(url.query).items()}
            if url.path.startswith("/static/") and url.path[8:] in STATIC:
                return self._send(200, (WEB / url.path[8:]).read_bytes(), STATIC[url.path[8:]])
            if url.path == "/api/library/months":
                return self._json(self.app.query(library.months, q.get("place", ""), q.get("source", ""),
                                                 q.get("q", "")[:120], q.get("kind", ""), q.get("mark", ""),
                                                 q.get("sort", "")))
            if url.path == "/api/library/items":
                return self._json({"items": self.app.query(library.items, q.get("month", ""), q.get("place", ""),
                                                           q.get("source", ""), q.get("q", "")[:120],
                                                           q.get("kind", ""), q.get("mark", ""),
                                                           q.get("sort", ""))})
            if url.path == "/api/library/item":
                found = self.app.query(library.item, int(q["id"])) if q.get("id", "").isdigit() else None
                return self._json(found, 200) if found else self._json({"error": "not found"}, 404)
            if url.path == "/api/thumbs":
                return self._json(self.app.thumbs_status())
            if url.path == "/api/backup":
                self.app.ping()
                return self._json(self.app.backup_status())
            if url.path == "/api/duplicates":
                self.app.ping()
                return self._json(self.app.duplicates_status())
            if url.path == "/api/export":
                self.app.ping()
                return self._json(self.app.export_status())
            if url.path == "/api/places":
                return self._json(dict(self.app.query(places.listing), job=dict(self.app.lookup.progress)))
            if url.path == "/api/places/search":
                try:
                    return self._json({"results": self.app.search(q.get("q", "")[:120])})
                except OSError:
                    return self._json({"error": "The place search could not be reached. "
                                                "Check the internet connection."}, 502)
            if url.path == "/api/map/points":
                return self._json(self.app.query(places.map_points))
            if url.path == "/api/map/place":
                return self._json({"items": self.app.query(places.items_of_label, q.get("label", ""))})
            if url.path == "/api/map/position":
                found = self.app.query(places.position_of, int(q["id"])) if q.get("id", "").isdigit() else None
                return self._json({"position": found})
            if url.path == "/api/trips":
                return self._json(self.app.query(trips.listing, self.app.settings["homes"]))
            if url.path == "/api/trips/trip":
                found = self.app.query(trips.detail, self.app.settings["homes"], q.get("start", ""))
                return self._json(found, 200) if found else self._json({"error": "not found"}, 404)
            if url.path.startswith("/thumb/"):
                return self._picture("thumb", url.path[7:])
            if url.path.startswith("/photo/"):
                return self._picture("photo", url.path[7:])
            if url.path.startswith("/video/"):
                return self._video(url.path[7:], False)
            if url.path.startswith("/clip/"):
                return self._video(url.path[6:], True)
            return self._json({"error": "not found"}, 404)
        except (BrokenPipeError, ConnectionError):
            pass
        except Exception:
            log.exception("GET %s failed", url.path)
            self._json({"error": "Something went wrong. Details are in the log file."}, 500)

    def do_POST(self):
        if not self._allowed() or self.headers.get("Origin") is None:
            return self._json({"error": "forbidden"}, 403)
        url = urlparse(self.path)
        body = self._body(FRAME_BODY if url.path == "/api/thumbs/frame" else MAX_BODY)
        if body is None:
            return self._json({"error": "bad request"}, 400)
        try:
            if url.path == "/api/thumbs/frame":
                return self._json(*self.app.keep_frame(body))
            if url.path == "/api/open":
                return self._json(*self.app.open_outside(body))
            if url.path == "/api/library/mark":
                return self._json(*self.app.mark(body))
            if url.path == "/api/delete/plan":
                return self._json(*self.app.delete_plan(body))
            if url.path == "/api/delete":
                return self._json(*self.app.delete(body))
            if url.path == "/api/export/plan":
                return self._json(*self.app.export_plan(body))
            if url.path == "/api/export/start":
                return self._json(*self.app.start_export(body))
            if url.path == "/api/export/cancel":
                self.app.exports.cancel()
                return self._json({"ok": True})
            if url.path == "/api/duplicates/start":
                return self._json(*self.app.start_duplicates())
            if url.path == "/api/duplicates/cancel":
                self.app.dups.cancel()
                return self._json({"ok": True})
            if url.path == "/api/duplicates/skip":
                ok = self.app.query(duplicates.skip, body.get("ids"))
                return self._json({"ok": ok}, 200 if ok else 400)
            if url.path == "/api/settings":
                out = self.app.save_settings(body)
                return self._json(out, 200 if out["ok"] else 400)
            if url.path == "/api/scan/start":
                archive = self.app.settings["archive"]
                if not archive or not os.path.isdir(archive):
                    return self._json({"ok": False, "error": "The archive folder is not connected."}, 409)
                if self.app.drive_job():
                    return self._json({"ok": False, "error": self.app.drive_job()}, 409)
                return self._json({"ok": self.app.scan.start(archive)})
            if url.path == "/api/import/start":
                return self._json(*self.app.start_import(body))
            if url.path == "/api/import/cancel":
                self.app.imports.cancel()
                return self._json({"ok": True})
            if url.path == "/api/mirror/start":
                return self._json(*self.app.start_mirror(str(body.get("kind", "copy"))))
            if url.path == "/api/backup/start":
                return self._json(*self.app.start_backup())
            if url.path in ("/api/backup/cancel", "/api/mirror/cancel"):
                self.app.cancel_backup()
                return self._json({"ok": True})
            if url.path == "/api/scan/cancel":
                self.app.scan.cancel()
                return self._json({"ok": True})
            if url.path == "/api/thumbs/start":
                archive = self.app.settings["archive"]
                if not archive or not os.path.isdir(archive):
                    return self._json({"ok": False, "error": "The archive folder is not connected."}, 409)
                return self._json({"ok": self.app.thumbs.start(archive)})
            if url.path == "/api/thumbs/cancel":
                self.app.thumbs.cancel()
                return self._json({"ok": True})
            if url.path == "/api/places/lookup/start":
                self.app.lookup.search = self.app.search
                return self._json({"ok": self.app.lookup.start()})
            if url.path == "/api/places/lookup/cancel":
                self.app.lookup.cancel()
                return self._json({"ok": True})
            if url.path == "/api/places/set":
                ok = self.app.query(places.set_position, str(body.get("label", "")), body.get("lat"),
                                    body.get("lon"), body.get("name", ""))
                return self._json({"ok": ok}, 200 if ok else 400)
            if url.path == "/api/places/skip":
                ok = self.app.query(places.set_skip, str(body.get("label", "")), bool(body.get("skip")))
                return self._json({"ok": ok}, 200 if ok else 400)
            if url.path == "/api/trips/homes":
                return self._json(*self.app.set_homes(body.get("homes")))
            if url.path == "/api/trips/rename":
                ok = self.app.query(trips.rename, self.app.settings["homes"], str(body.get("start", "")),
                                    body.get("title", ""))
                return self._json({"ok": ok}, 200 if ok else 404)
            if url.path == "/api/trips/hide":
                ok = self.app.query(trips.hide, self.app.settings["homes"], str(body.get("start", "")),
                                    bool(body.get("hidden")))
                return self._json({"ok": ok}, 200 if ok else 404)
            if url.path == "/api/map/items":
                ids = body.get("ids")
                if not isinstance(ids, list) or not all(isinstance(i, int) for i in ids):
                    return self._json({"error": "bad request"}, 400)
                return self._json({"items": self.app.query(places.items_by_id, ids)})
            return self._json({"error": "not found"}, 404)
        except (BrokenPipeError, ConnectionError):
            pass
        except Exception:
            log.exception("POST %s failed", url.path)
            self._json({"error": "Something went wrong. Details are in the log file."}, 500)


def make_server(app: App, port: int, tries: int = 20) -> ThreadingHTTPServer:
    """Listen on the first free port from `port` upwards (this PC only)."""
    last = None
    for p in range(port, port + tries + 1) if port else [0]:
        try:
            server = ThreadingHTTPServer(("127.0.0.1", p), Handler)
        except OSError as e:
            last = e
            continue
        server.daemon_threads = True
        server.app = app
        app.port = server.server_address[1]
        return server
    raise OSError(f"No free port found from {port} upwards: {last}")


def watch_for_closed_window(app: App, server: ThreadingHTTPServer, checks: int = 5, every: float = 30) -> None:
    """Stop the app when the window has gone: no sign of life from the page for `checks` checks in a row.

    Counting checks instead of clock time means a sleeping PC does not look like a closed window.
    A background window still reports about once a minute, and a running scan always keeps the app alive.
    """
    quiet, last = 0, app.pings
    while quiet < checks:
        time.sleep(every)
        if app.pings != last or app.busy:
            quiet, last = 0, app.pings
        else:
            quiet += 1
    log.info("window closed, stopping")
    server.shutdown()
