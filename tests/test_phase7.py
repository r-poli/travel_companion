"""Phase 7 tests: videos and Live Photos. The videos are synthetic (sample_archive.mp4 writes small files
that really play). No Windows program is started: the tests replace the app's `opener`."""
import base64
import datetime as dt
import io
import json
import shutil
import sqlite3
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_archive                                      # noqa: E402
from photoatlas import catalog, library, metadata, scanner, settings, thumbs   # noqa: E402
from photoatlas.server import App, make_server             # noqa: E402

MONTH = Path("2022") / "2022_06"
CLIP = "2022_06_18_101500_iphone13pro_Pisa.mp4"            # 3 seconds, with a date, a position and a model
LONG = "2022_06_18_180000_iphone13pro.mov"                 # 65 seconds
LIVE = "2022_06_19_090000_iphone13pro.jpg"                 # a Live Photo: this photo and a .mov of the same name
BROKEN = "2022_06_20_120000_canon.avi"                     # not a video any program can read


def picture(size=(640, 360), fmt="JPEG") -> bytes:
    out = io.BytesIO()
    thumbs.Image.new("RGB", size, (200, 90, 40)).save(out, fmt)
    return out.getvalue()


class VideoCase(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.archive = sample_archive.build_videos(sample_archive.build(self.tmp / "Foto"))
        self.data = self.tmp / "data"
        self.data.mkdir()
        self.db = self.data / "catalog.sqlite"
        self.scan()
        self.con = catalog.connect(self.db)

    def tearDown(self):
        self.con.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def scan(self):
        scanner.scan(self.db, str(self.archive), {"done": 0, "total": 0}, threading.Event())

    def row(self, name):
        return self.con.execute("SELECT * FROM files WHERE name = ?", (name,)).fetchone()

    def id(self, name):
        return self.row(name)["id"]


class Data(VideoCase):
    def test_the_header_gives_length_date_place_and_model(self):
        meta = metadata.read_video(str(self.archive / MONTH / CLIP))
        self.assertEqual(meta["duration"], 3.0)
        self.assertEqual(meta["taken"], "2022-06-18T10:15:00")
        self.assertEqual(meta["header"], "2022-06-18T10:15:00")
        self.assertEqual((meta["make"], meta["model"]), ("Apple", "iPhone 13 Pro"))
        self.assertAlmostEqual(meta["lat"], sample_archive.PLACES["Pisa"][0], places=3)
        self.assertAlmostEqual(meta["lon"], sample_archive.PLACES["Pisa"][1], places=3)
        self.assertEqual(metadata.read_video(str(self.archive / MONTH / BROKEN)), {})

    def test_the_scan_keeps_the_length(self):
        self.assertEqual(self.row(CLIP)["duration"], 3.0)
        self.assertEqual(self.row(LONG)["duration"], 65.0)
        self.assertIsNone(self.row(BROKEN)["duration"])
        self.assertIsNone(self.row(LIVE)["duration"])
        self.assertEqual(library.item(self.con, self.id(CLIP))["duration"], 3.0)

    def test_tiles_say_what_they_are(self):
        items = library.items(self.con, "2022-06")
        self.assertEqual([(i["name"], i["kind"], i["duration"], i["live"]) for i in items], [
            (BROKEN, "video", None, 0),
            (LIVE, "photo", None, 1),                      # its clip is not a tile of its own
            (LONG, "video", 65.0, 0),
            (CLIP, "video", 3.0, 0)])
        self.assertEqual(set(items[0]), {"id", "name", "ext", "kind", "date", "label", "mtime", "size", "placed",
                                         "duration", "live", "fav", "best"})
        self.assertEqual(library.item(self.con, self.id(LIVE))["twins"], [LIVE[:-3] + "mov"])

    def test_a_clip_that_is_gone_is_no_live_photo(self):
        (self.archive / MONTH / (LIVE[:-3] + "mov")).unlink()
        self.scan()
        item = next(i for i in library.items(self.con, "2022-06") if i["name"] == LIVE)
        self.assertEqual(item["live"], 0)
        self.assertIsNone(library.clip_row(self.con, item["id"]))

    def test_the_type_filter(self):
        total = lambda **kw: library.months(self.con, **kw)["total"]    # noqa: E731
        self.assertEqual(total(kind="video"), 4)           # the three here and the one in the small archive
        self.assertEqual(total(kind="live"), 1)
        self.assertEqual(total(kind="photo") + total(kind="video"), total())
        self.assertEqual(total(kind="nonsense"), total())
        self.assertEqual(total(q="video"), 4)              # the search word still works
        self.assertEqual(total(kind="video", q="pisa"), 1)
        self.assertEqual([i["name"] for i in library.items(self.con, "2022-06", kind="live")], [LIVE])

    def test_an_older_catalog_gets_the_lengths_at_the_next_scan(self):
        self.con.close()
        raw = sqlite3.connect(self.db)                     # what phase 6 left behind: no duration column
        raw.execute("ALTER TABLE files DROP COLUMN duration")
        raw.execute("UPDATE meta SET value = '6' WHERE key = 'schema_version'")
        raw.commit()
        raw.close()
        self.con = catalog.connect(self.db)
        self.assertIsNone(self.row(CLIP)["duration"])
        self.assertEqual(self.row(CLIP)["meta_state"], 0)
        self.assertEqual(self.row(LIVE)["meta_state"], 1)  # photos are not read again
        self.scan()
        self.assertEqual(self.row(CLIP)["duration"], 3.0)


@unittest.skipUnless(thumbs.Image is not None, "needs Pillow")
class Frames(VideoCase):
    def test_a_picture_of_a_video_is_kept_small(self):
        row = library.file_row(self.con, self.id(CLIP))
        self.assertIsNone(thumbs.thumbnail(self.data, str(self.archive), row))
        self.assertTrue(thumbs.save_frame(self.data, row, picture((1280, 720))))
        kept = thumbs.thumbnail(self.data, str(self.archive), row)
        self.assertTrue(kept.name.endswith(".v.jpg"))
        with thumbs.Image.open(kept) as im:
            self.assertEqual((im.format, min(im.size)), ("JPEG", thumbs.SHORT_SIDE))
        self.assertEqual(thumbs.ready_count(self.data), 0)                 # not one of the photo thumbnails
        self.assertEqual(thumbs.thumbnail(self.data, "", row), kept)       # shown with the drive unplugged too

    def test_only_a_real_small_jpeg_of_a_video_is_kept(self):
        row = library.file_row(self.con, self.id(CLIP))
        for bad in (picture(fmt="PNG"), b"not a picture", b"", picture((5000, 10)), picture((4, 4))):
            self.assertFalse(thumbs.save_frame(self.data, row, bad))
        self.assertFalse(thumbs.save_frame(self.data, library.file_row(self.con, self.id(LIVE)), picture()))
        self.assertFalse(thumbs.save_frame(self.data, None, picture()))
        self.assertFalse((self.data / "thumbs").exists())


class Routes(VideoCase):
    def setUp(self):
        super().setUp()
        settings.save(self.data, {"archive": str(self.archive), "mirror": "", "port": 8000})
        self.app = App(self.data)
        self.app.schedule = lambda on: ""
        self.opened = []
        self.app.opener = self.opened.append               # never start a Windows program from a test
        self.server = make_server(self.app, 0)
        self.base = f"http://127.0.0.1:{self.app.port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        super().tearDown()

    def get(self, path, **headers):
        try:
            with urllib.request.urlopen(urllib.request.Request(self.base + path, headers=headers), timeout=15) as r:
                return r.status, r.headers, r.read()
        except urllib.error.HTTPError as e:
            with e:
                return e.code, e.headers, e.read()

    def post(self, path, body):
        req = urllib.request.Request(self.base + path, data=json.dumps(body).encode(),
                                     headers={"Content-Type": "application/json", "Origin": self.base})
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            with e:
                return e.code, json.loads(e.read() or b"{}")

    def test_a_video_is_sent_whole_or_in_pieces(self):
        data = (self.archive / MONTH / CLIP).read_bytes()
        path = f"/video/{self.id(CLIP)}"
        code, head, body = self.get(path)
        self.assertEqual((code, head["Content-Type"], head["Accept-Ranges"], body), (200, "video/mp4", "bytes", data))
        code, head, body = self.get(path, Range="bytes=0-99")
        self.assertEqual((code, head["Content-Range"], body), (206, f"bytes 0-99/{len(data)}", data[:100]))
        code, head, body = self.get(path, Range="bytes=1000-")
        self.assertEqual((code, head["Content-Range"], body), (206, f"bytes 1000-{len(data) - 1}/{len(data)}", data[1000:]))
        code, head, body = self.get(path, Range="bytes=-10")
        self.assertEqual((code, body), (206, data[-10:]))
        code, head, body = self.get(path, Range=f"bytes=50-{len(data) + 500}")     # past the end: up to the end
        self.assertEqual((code, body), (206, data[50:]))
        code, head, body = self.get(path, Range=f"bytes={len(data)}-")
        self.assertEqual((code, head["Content-Range"], body), (416, f"bytes */{len(data)}", b""))
        self.assertEqual(self.get(path, Range="lines=1-2")[0], 200)                # not understood: the whole file

    def test_only_videos_are_sent(self):
        self.assertEqual(self.get(f"/video/{self.id(LONG)}")[1]["Content-Type"], "video/mp4")     # a .mov plays as MP4
        self.assertEqual(self.get(f"/video/{self.id(LIVE)}")[0], 404)              # a photo
        self.assertEqual(self.get("/video/999999")[0], 404)
        self.assertEqual(self.get("/video/abc")[0], 404)
        self.assertEqual(self.get("/video/1/../2")[0], 404)
        (self.archive / MONTH / LONG).unlink()                                     # gone from the drive
        self.assertEqual(self.get(f"/video/{self.id(LONG)}")[0], 404)

    def test_the_clip_of_a_live_photo(self):
        clip = (self.archive / MONTH / (LIVE[:-3] + "mov")).read_bytes()
        code, head, body = self.get(f"/clip/{self.id(LIVE)}")
        self.assertEqual((code, head["Content-Type"], body), (200, "video/mp4", clip))
        self.assertEqual(self.get(f"/clip/{self.id(LIVE)}", Range="bytes=0-9")[2], clip[:10])
        self.assertEqual(self.get(f"/clip/{self.id(CLIP)}")[0], 404)               # a video has no clip
        self.assertEqual(self.get(f"/clip/{self.id('IMG_0001.jpg')}")[0], 404)     # an ordinary photo

    def test_the_window_gives_a_video_its_picture(self):
        vid = self.id(CLIP)
        self.assertEqual(self.get(f"/thumb/{vid}")[0], 404)
        frame = base64.b64encode(picture()).decode()
        self.assertEqual(self.post("/api/thumbs/frame", {"id": self.id(LIVE), "jpeg": frame})[0], 400)   # a photo
        self.assertEqual(self.post("/api/thumbs/frame", {"id": vid, "jpeg": "not base64 !!"})[0], 400)
        self.assertEqual(self.post("/api/thumbs/frame", {"id": vid})[0], 400)
        self.assertEqual(self.post("/api/thumbs/frame", {"id": str(vid), "jpeg": frame})[0], 400)
        try:                                               # too big: refused unread, so the line may simply drop
            self.assertEqual(self.post("/api/thumbs/frame", {"id": vid, "jpeg": "A" * 700_000})[0], 400)
        except (ConnectionError, urllib.error.URLError):
            pass
        self.assertEqual(self.get(f"/thumb/{vid}")[0], 404)
        self.assertEqual(self.post("/api/thumbs/frame", {"id": vid, "jpeg": frame}), (200, {"ok": True}))
        code, head, body = self.get(f"/thumb/{vid}")
        self.assertEqual((code, head["Content-Type"], body[:2]), (200, "image/jpeg", b"\xff\xd8"))

    def test_open_in_the_windows_player(self):
        self.assertEqual(self.post("/api/open", {"id": self.id(BROKEN)}), (200, {"ok": True}))
        self.assertEqual(self.post("/api/open", {"id": self.id(LIVE), "clip": True}), (200, {"ok": True}))
        self.assertEqual([Path(p) for p in self.opened],
                         [self.archive / MONTH / BROKEN, self.archive / MONTH / (LIVE[:-3] + "mov")])
        for bad in ({"id": self.id(LIVE)}, {"id": 999999}, {"id": "1"}, {"id": True}, {},
                    {"id": self.id(CLIP), "clip": True}):
            self.assertEqual(self.post("/api/open", bad)[0], 404, bad)
        self.assertEqual(len(self.opened), 2)                                      # nothing else was opened

        def refuses(path):
            raise OSError("no program")
        self.app.opener = refuses
        code, out = self.post("/api/open", {"id": self.id(BROKEN)})
        self.assertEqual((code, out["ok"]), (500, False))
        self.app.opener = None                                                     # not Windows
        self.assertEqual(self.post("/api/open", {"id": self.id(BROKEN)})[0], 501)

    def test_the_library_over_http(self):
        code, _, body = self.get("/api/library/months?kind=live")
        self.assertEqual((code, json.loads(body)["total"]), (200, 1))
        items = json.loads(self.get("/api/library/items?month=2022-06&kind=video")[2])["items"]
        self.assertEqual([(i["name"], i["duration"]) for i in items], [(BROKEN, None), (LONG, 65.0), (CLIP, 3.0)])


if __name__ == "__main__":
    unittest.main()
