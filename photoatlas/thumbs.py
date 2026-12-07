"""Thumbnails and on-screen copies of photos. The originals are only ever read.

Thumbnails are small JPEGs kept in <data>/thumbs on the PC, made the first time a photo is shown
(or all at once from the Library page). HEIC and TIFF photos are converted in memory when opened,
because browsers on Windows cannot show them; nothing is saved next to the original.
"""
import io
import logging
import os
import threading
from collections import OrderedDict
from pathlib import Path

from . import catalog, library

try:
    from PIL import Image, ImageOps
except ImportError:
    Image = None
try:
    import pillow_heif
    pillow_heif.register_heif_opener()
except ImportError:
    pillow_heif = None

log = logging.getLogger("photoatlas.thumbs")

SHORT_SIDE = 320                                   # pixels; tiles are square crops of this
DIRECT = {"jpg", "jpeg", "png"}                    # the browser shows these as they are
CONVERTED = {"heic", "tif", "tiff"}                # shown through an in-memory JPEG copy
MIME = {"jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png"}

_workers = threading.Semaphore(4)                  # decode at most four photos at once
_views: "OrderedDict[tuple, bytes]" = OrderedDict()
_views_lock = threading.Lock()


def supported(ext: str) -> bool:
    """Can this file type be turned into a picture on this PC?"""
    if Image is None:
        return False
    return ext in DIRECT or ext in ("tif", "tiff") or (ext == "heic" and pillow_heif is not None)


def cache_path(data: Path, row) -> Path:
    """Named by catalog id, so a rename keeps the thumbnail; by size and date, so an edit replaces it.
    A video's picture ends in .v.jpg, so it is not counted among the photo thumbnails."""
    end = ".v.jpg" if row["kind"] == "video" else ".jpg"
    return data / "thumbs" / f"{row['id'] // 1000:03d}" / f"{row['id']}-{row['mtime']}-{row['size']}{end}"


def forget(data: Path, file_id: int) -> None:
    """Drop the small pictures of a photo the user deleted. Only the app's own files in its thumbs folder."""
    folder = data / "thumbs" / f"{file_id // 1000:03d}"
    if not folder.is_dir():
        return
    for entry in os.scandir(folder):
        if entry.is_file(follow_symlinks=False) and entry.name.startswith(f"{file_id}-") and entry.name.endswith(".jpg"):
            try:
                os.remove(entry.path)
            except OSError as e:
                log.debug("cannot drop %s: %s", entry.path, e)


def save_frame(data: Path, row, jpeg: bytes) -> bool:
    """Keep a picture of a video as its thumbnail. The app's own window grabs it while it can play the video
    (Python cannot decode video without extra programs). The picture is decoded and saved again here, so
    only a real, small JPEG ever reaches the thumbnail folder."""
    if Image is None or row is None or row["kind"] != "video" or row["missing"]:
        return False
    try:
        with _workers:
            with Image.open(io.BytesIO(jpeg)) as im:
                if im.format != "JPEG" or max(im.size) > 4096 or min(im.size) < 8:
                    return False
                scale = SHORT_SIDE / min(im.size)
                if scale < 1:
                    im = im.resize((max(1, round(im.width * scale)), max(1, round(im.height * scale))),
                                   Image.Resampling.LANCZOS)
                dest = cache_path(data, row)
                dest.parent.mkdir(parents=True, exist_ok=True)
                tmp = dest.with_suffix(f".{threading.get_ident()}.tmp")
                im.convert("RGB").save(tmp, "JPEG", quality=80)
        os.replace(tmp, dest)
        return True
    except Exception as e:
        log.warning("video picture for %s not kept: %s", row["relpath"], e)
        return False


def make(source: str, dest: Path) -> None:
    with _workers:
        with Image.open(source) as im:
            im.draft("RGB", (SHORT_SIDE, SHORT_SIDE))      # JPEG: decode at reduced size, much faster
            im = ImageOps.exif_transpose(im)
            scale = SHORT_SIDE / min(im.size)
            if scale < 1:
                im = im.resize((max(1, round(im.width * scale)), max(1, round(im.height * scale))),
                               Image.Resampling.LANCZOS)
            dest.parent.mkdir(parents=True, exist_ok=True)
            tmp = dest.with_suffix(f".{threading.get_ident()}.tmp")
            im.convert("RGB").save(tmp, "JPEG", quality=80)
        os.replace(tmp, dest)


def thumbnail(data: Path, archive: str, row) -> Path | None:
    """Path of the thumbnail for a catalog row, making it if needed. None when there is no picture."""
    if row is None:
        return None
    dest = cache_path(data, row)
    if row["kind"] == "video":                             # only what save_frame() kept earlier
        return dest if dest.exists() else None
    if not supported(row["ext"]):
        return None
    if dest.exists():
        return dest                                        # works with the drive unplugged
    source = source_path(archive, row)
    if source is None:
        return None
    try:
        make(source, dest)
    except Exception as e:                                 # a damaged file must not break the page
        log.warning("no thumbnail for %s: %s", row["relpath"], e)
        return None
    return dest


def source_path(archive: str, row) -> str | None:
    """Full path of the original, only if it is really inside the archive and still there."""
    if not archive or row is None or row["missing"]:
        return None
    root = os.path.abspath(archive)
    full = os.path.abspath(os.path.join(root, row["relpath"]))
    if os.path.commonpath([root, full]) != root or not os.path.isfile(full):
        return None
    return full


def view(archive: str, row) -> tuple[bytes, str] | tuple[str, str] | None:
    """What the viewer shows for a photo: ('file', path) for browser-native types, else (jpeg bytes, mime)."""
    source = source_path(archive, row)
    if source is None:
        return None
    ext = row["ext"]
    if ext in DIRECT:
        return "file", source
    if ext not in CONVERTED or not supported(ext):
        return None
    key = (row["id"], row["mtime"], row["size"])
    with _views_lock:
        if key in _views:
            _views.move_to_end(key)
            return _views[key], "image/jpeg"
    try:
        with _workers:
            with Image.open(source) as im:
                out = io.BytesIO()
                ImageOps.exif_transpose(im).convert("RGB").save(out, "JPEG", quality=90)
    except Exception as e:
        log.warning("cannot convert %s: %s", row["relpath"], e)
        return None
    data = out.getvalue()
    with _views_lock:
        _views[key] = data
        while len(_views) > 6:                             # keep the last few, for back-and-forth browsing
            _views.popitem(last=False)
    return data, "image/jpeg"


def ready_count(data: Path) -> int:
    folder = data / "thumbs"
    if not folder.is_dir():
        return 0
    return sum(1 for sub in os.scandir(folder) if sub.is_dir()
               for f in os.scandir(sub.path) if f.name.endswith(".jpg") and not f.name.endswith(".v.jpg"))


class ThumbJob:
    """Makes every missing thumbnail in the background, so the Library also works with the drive unplugged."""

    def __init__(self, data: Path, db_path: Path):
        self.data, self.db_path = data, db_path
        self.progress = {"state": "idle", "done": 0, "total": 0, "made": 0, "failed": 0, "message": ""}
        self._cancel = threading.Event()
        self._lock = threading.Lock()
        self._thread = None

    @property
    def running(self) -> bool:
        return self.progress["state"] == "running"

    def start(self, archive: str) -> bool:
        with self._lock:
            if self.running:
                return False
            self._cancel.clear()
            self.progress.update(state="running", done=0, total=0, made=0, failed=0, message="")
            self._thread = threading.Thread(target=self._run, args=(archive,), name="thumbs", daemon=True)
            self._thread.start()
            return True

    def cancel(self) -> None:
        self._cancel.set()

    def wait(self, timeout=None) -> None:
        if self._thread:
            self._thread.join(timeout)

    def _run(self, archive):
        try:
            con = catalog.connect(self.db_path)
            try:
                rows = con.execute(f"""SELECT id, relpath, ext, kind, size, mtime, missing FROM files
                                       WHERE {library.SHOWN} AND kind = 'photo' ORDER BY date DESC""").fetchall()
            finally:
                con.close()
            rows = [r for r in rows if supported(r["ext"])]
            self.progress["total"] = len(rows)
            for row in rows:
                if self._cancel.is_set():
                    self.progress.update(state="cancelled")
                    return
                dest = cache_path(self.data, row)
                if not dest.exists():
                    if not os.path.isdir(archive):
                        self.progress.update(state="error", message="The archive drive was disconnected.")
                        return
                    if thumbnail(self.data, archive, row):
                        self.progress["made"] += 1
                    else:
                        self.progress["failed"] += 1
                self.progress["done"] += 1
            self.progress.update(state="done")
        except Exception as e:
            log.exception("thumbnail job failed")
            self.progress.update(state="error", message=str(e))
