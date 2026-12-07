"""Phase 1 tests: naming rules, settings, catalog, scanner and the local server. No hardware needed.

    python -m unittest discover tests
"""
import json
import os
import shutil
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_archive                                      # noqa: E402
from photoatlas import catalog, metadata, naming, scanner, settings   # noqa: E402
from photoatlas.server import App, browse, make_server, watch_for_closed_window   # noqa: E402

HAS_EXIF = metadata.reader_name() != "none" and sample_archive.Image is not None


def snapshot(root: Path) -> dict:
    """Every file under root with its size and modified time, ignoring the app's own folder."""
    out = {}
    for p in root.rglob("*"):
        rel = p.relative_to(root).as_posix()
        if p.is_file() and not rel.startswith("_photoatlas/"):
            st = p.stat()
            out[rel] = (st.st_size, int(st.st_mtime))
    return out


class Naming(unittest.TestCase):
    def test_convention(self):
        p = naming.parse_name("2019_11_12_143005_canon_Beijing.jpg")
        self.assertEqual((p["date"], p["precision"], p["source"], p["label"], p["counter"]),
                         ("2019-11-12T14:30:05", "second", "canon", "Beijing", None))

    def test_counter_label_and_unknown_parts(self):
        self.assertEqual(naming.parse_name("2019_11_12_143005_canon_2.jpg")["counter"], 2)
        self.assertEqual(naming.parse_name("2019_11_12_143005_canon_2.jpg")["label"], "")
        p = naming.parse_name("2013_06_16_210000_canon_Pisa---Luminara-2013_3.CR2")
        self.assertEqual((p["label"], p["counter"]), ("Pisa---Luminara-2013", 3))
        self.assertEqual(naming.parse_name("2019_11_12_000000_whatsapp.jpg")["date"], "2019-11-12")
        self.assertEqual(naming.parse_name("2019_11_00_000000_canon_Pisa.jpg")["date"], "2019-11")

    def test_not_the_convention(self):
        for name in ("IMG_0001.jpg", "2019_11_12 Beijing.jpg", "2019_13_12_143005_canon.jpg",
                     "2019_11_12_143005_Canon.jpg", "IMG_20180512_143005.jpg"):
            self.assertIsNone(naming.parse_name(name), name)

    def test_month_folder(self):
        self.assertTrue(naming.in_month_folder("2019/2019_11/a.jpg"))
        self.assertTrue(naming.in_month_folder("2024/2024_08/Anna & Marco/set/a.jpg"))
        self.assertFalse(naming.in_month_folder("2019/2018_11/a.jpg"))
        self.assertFalse(naming.in_month_folder("2014/2014_08_19 Delft/a.jpg"))
        self.assertFalse(naming.in_month_folder("2020/_undated/a.jpg"))

    def test_date_order_of_trust(self):
        mtime = 1420070400                                 # 1 Jan 2015
        self.assertEqual(naming.decide_date("x/IMG_20180512_143005.jpg", "IMG_20180512_143005.jpg", mtime, None, None),
                         ("2018-05-12T14:30:05", "File name"))
        self.assertEqual(naming.decide_date("x/IMG_1.jpg", "IMG_1.jpg", mtime, "2012-03-04T05:06:07", None)[1],
                         "Date taken")
        self.assertEqual(naming.decide_date("2014/2014_08_19 Delft/IMG_1.jpg", "IMG_1.jpg", mtime, None, None),
                         ("2014-08-19", "Folder name"))
        self.assertEqual(naming.decide_date("2020/_undated/a.jpg", "a.jpg", mtime, None, None),
                         (None, "No reliable date"))
        # the name wins over the date in the file once the organiser has decided
        self.assertEqual(naming.decide_date("2019/2019_11/2019_11_12_143005_canon.jpg", "2019_11_12_143005_canon.jpg",
                                            mtime, "2019-11-12T07:30:05", None)[0], "2019-11-12T14:30:05")

    def test_sources(self):
        self.assertEqual(naming.certain_source("Backup/WhatsApp Images/IMG-20200101-WA0001.jpg", "IMG-20200101-WA0001.jpg"), "whatsapp")
        self.assertEqual(naming.model_source("Apple", "iPhone 13 Pro"), "iphone13pro")
        self.assertEqual(naming.model_source("Canon", "Canon EOS 700D"), "canon")
        self.assertEqual(naming.model_source("Panasonic", "DMC-F4"), "panasonicdmcf4")


class Settings(unittest.TestCase):
    def test_round_trip_and_validation(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            self.assertEqual(settings.load(folder), settings.DEFAULTS)
            values, errors = settings.clean({"archive": str(folder / "Foto"), "mirror": "", "port": "8000"})
            self.assertEqual(errors, {})
            settings.save(folder, values)
            self.assertEqual(settings.load(folder), values)
        self.assertIn("archive", settings.clean({"archive": "", "port": 8000})[1])
        self.assertIn("archive", settings.clean({"archive": "Foto", "port": 8000})[1])
        self.assertIn("port", settings.clean({"archive": tmp, "port": "abc"})[1])
        self.assertIn("mirror", settings.clean({"archive": tmp, "mirror": os.path.join(tmp, "sub"), "port": 8000})[1])


class Scanning(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.archive = sample_archive.build(self.tmp / "Foto")
        self.db = self.tmp / "data" / "catalog.sqlite"
        self.db.parent.mkdir()

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def scan(self):
        progress = {"done": 0, "total": 0}
        return scanner.scan(self.db, str(self.archive), progress, threading.Event())

    def rows(self):
        con = catalog.connect(self.db)
        try:
            return {r["relpath"]: dict(r) for r in con.execute("SELECT * FROM files")}
        finally:
            con.close()

    def test_scan_finds_everything_and_changes_nothing(self):
        before = snapshot(self.archive)
        result = self.scan()
        self.assertEqual(snapshot(self.archive), before)   # the photos are untouched
        self.assertTrue((self.archive / "_photoatlas" / "catalog.sqlite").exists())
        rows = self.rows()
        self.assertEqual(result["added"], 11)
        self.assertNotIn("_incoming/half.jpg", rows)
        self.assertNotIn("_manifest.sqlite", rows)
        r = rows["2019/2019_11/2019_11_12_143005_canon_Beijing.jpg"]
        self.assertEqual((r["kind"], r["conforms"], r["in_month"], r["source"], r["label"], r["date"]),
                         ("photo", 1, 1, "canon", "Beijing", "2019-11-12T14:30:05"))
        self.assertEqual(rows["2019/2019_11/2019_11_00_000000_canon_Pisa_2.jpg"]["date"], "2019-11")
        self.assertEqual(rows["2019/2019_11/IMG_0003.AAE"]["kind"], "sidecar")
        self.assertEqual(rows["notes.pdf"]["kind"], "doc")
        self.assertEqual(rows["Backup Huawei P9/IMG_20180512_143005.jpg"]["date_basis"], "File name")
        self.assertIsNone(rows["2020/_undated/scan.jpg"]["date"])
        self.assertEqual(rows["2014/2014_08_19 Delft/IMG_0002.jpg"]["date"], "2014-08-19")

    @unittest.skipUnless(HAS_EXIF, "needs Pillow or exifread")
    def test_reads_date_place_and_camera_from_the_file(self):
        self.scan()
        rows = self.rows()
        r = rows["2019/2019_11/2019_11_12_150000_iphone13pro.jpg"]
        self.assertAlmostEqual(r["lat"], 39.9042, places=3)
        self.assertAlmostEqual(r["lon"], 116.4074, places=3)
        self.assertEqual(r["loc_basis"], "gps")
        old = rows["2014/2014_08_19 Delft/IMG_0001.jpg"]
        self.assertEqual((old["date"], old["date_basis"], old["source"], old["conforms"]),
                         ("2014-08-19T10:00:00", "Date taken", "canon", 0))
        con = catalog.connect(self.db)
        s = catalog.summary(con)
        con.close()
        self.assertEqual((s["photos"], s["videos"], s["conforms"], s["labelled"], s["gps"], s["undated"]),
                         (8, 1, 5, 3, 2, 1))           # labels: Beijing jpg + raw, Pisa
        self.assertEqual(s["placed"], 4)                   # those three plus the iPhone photo with GPS only

    def test_second_scan_changes_nothing(self):
        self.scan()
        again = self.scan()
        self.assertEqual((again["added"], again["changed"], again["moved"], again["missing"], again["read"]),
                         (0, 0, 0, 0, 0))

    def test_renamed_file_keeps_its_row(self):
        self.scan()
        old = "2014/2014_08_19 Delft/IMG_0001.jpg"
        new = "2014/2014_08/2014_08_19_100000_canon_Delft.jpg"
        file_id = self.rows()[old]["id"]
        (self.archive / "2014" / "2014_08").mkdir()
        os.replace(self.archive / old, self.archive / new)
        result = self.scan()
        rows = self.rows()
        self.assertEqual((result["moved"], result["added"], result["missing"]), (1, 0, 0))
        self.assertNotIn(old, rows)
        self.assertEqual((rows[new]["id"], rows[new]["conforms"], rows[new]["label"]), (file_id, 1, "Delft"))

    def test_missing_file_is_kept_and_comes_back(self):
        self.scan()
        rel = "notes.pdf"
        data = (self.archive / rel).read_bytes()
        os.remove(self.archive / rel)                      # only ever done on the synthetic archive
        self.assertEqual(self.scan()["missing"], 1)
        self.assertEqual(self.rows()[rel]["missing"], 1)
        (self.archive / rel).write_bytes(data)
        self.scan()
        self.assertEqual(self.rows()[rel]["missing"], 0)

    def test_archive_not_connected(self):
        with self.assertRaises(FileNotFoundError):
            scanner.scan(self.db, str(self.tmp / "nowhere"), {"done": 0}, threading.Event())

    def test_stopped_scan_leaves_catalog_usable(self):
        cancel = threading.Event()
        cancel.set()
        result = scanner.scan(self.db, str(self.archive), {"done": 0, "total": 0}, cancel)
        self.assertEqual(result["status"], "cancelled")
        self.assertEqual(self.rows(), {})
        self.assertEqual(self.scan()["added"], 11)


class Server(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.archive = sample_archive.build(self.tmp / "Foto")
        (self.tmp / "data").mkdir()
        self.app = App(self.tmp / "data")
        self.server = make_server(self.app, 0)
        self.base = f"http://127.0.0.1:{self.app.port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.app.scan.wait(20)
        self.server.shutdown()
        self.server.server_close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def call(self, path, body=None, headers=None):
        req = urllib.request.Request(self.base + path, headers=headers or {})
        if body is not None:
            req.data = json.dumps(body).encode()
            req.add_header("Content-Type", "application/json")
            if "Origin" not in (headers or {}):
                req.add_header("Origin", self.base)
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            with e:
                return e.code, json.loads(e.read() or b"{}")

    def test_page_and_ping(self):
        with urllib.request.urlopen(self.base + "/", timeout=10) as r:
            self.assertIn(b"Photo Atlas", r.read())
        self.assertEqual(self.call("/api/ping")[1]["app"], "photoatlas")

    def test_settings_then_scan(self):
        self.assertFalse(self.call("/api/status")[1]["configured"])
        code, out = self.call("/api/settings", {"archive": "", "mirror": "", "port": 8000})
        self.assertEqual(code, 400)
        code, out = self.call("/api/settings", {"archive": str(self.archive), "mirror": "", "port": 8000})
        self.assertEqual((code, out["archive"]["connected"]), (200, True))
        self.assertEqual(self.call("/api/scan/start", {})[1], {"ok": True})
        self.app.scan.wait(20)
        status = self.call("/api/status")[1]
        self.assertEqual(status["scan"]["state"], "done")
        self.assertEqual(status["library"]["files"], 11)
        self.assertFalse(status["mirror"]["set"])

    def test_other_web_pages_cannot_drive_the_app(self):
        good = {"archive": str(self.archive), "mirror": "", "port": 8000}
        self.assertEqual(self.call("/api/settings", good, {"Origin": "https://evil.example"})[0], 403)
        self.assertEqual(self.call("/api/ping", headers={"Host": "evil.example"})[0], 403)
        req = urllib.request.Request(self.base + "/api/settings", data=json.dumps(good).encode(),
                                     headers={"Content-Type": "application/json"})     # no Origin at all
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            urllib.request.urlopen(req, timeout=10)
        self.assertEqual(ctx.exception.code, 403)
        ctx.exception.close()
        self.assertEqual(self.app.settings["archive"], "")

    def test_app_stops_only_after_the_window_is_gone(self):
        class FakeServer:
            stopped = False

            def shutdown(self):
                self.stopped = True

        fake = FakeServer()
        watcher = threading.Thread(target=watch_for_closed_window, args=(self.app, fake, 3, 0.05), daemon=True)
        watcher.start()
        for _ in range(40):                                # an open window keeps reporting
            self.app.ping()
            time.sleep(0.01)
        self.assertFalse(fake.stopped)
        watcher.join(5)                                    # the window is closed: no more reports
        self.assertTrue(fake.stopped)

    def test_folder_chooser(self):
        out = browse(str(self.archive))
        self.assertEqual([f["name"] for f in out["folders"]], ["2014", "2019", "2020", "_incoming", "Backup Huawei P9"])
        self.assertEqual(out["parent"], str(self.tmp))
        self.assertTrue(browse("")["folders"])
        self.assertIn("error", browse(str(self.tmp / "nowhere")))


if __name__ == "__main__":
    unittest.main()
