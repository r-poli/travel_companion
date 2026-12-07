"""Phase 3a tests: importing new photos from a folder and from the iPhone.

No phone is needed: a stand-in with the same functions as the real connection reads a local folder.
"""
import datetime as dt
import json
import os
import shutil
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
from photoatlas import catalog, importer, iphone, scanner, settings, thumbs   # noqa: E402
from photoatlas.server import App, make_server             # noqa: E402

T = dt.datetime(2024, 3, 5, 10, 20, 30)
MONTH = "2024/2024_03"
BASE = "2024_03_05_102030_iphone13pro"


class FakePhone:
    """Answers like pymobiledevice3's AfcService, from a local folder."""

    def __init__(self, root):
        self.root, self.pulled, self.closed = Path(root), [], False

    def _path(self, remote):
        return self.root / remote.lstrip("/")

    async def listdir(self, remote):
        return sorted(os.listdir(self._path(remote)))

    async def isdir(self, remote):
        return self._path(remote).is_dir()

    async def stat(self, remote):
        p = self._path(remote)
        st = p.stat()
        return {"st_size": st.st_size, "st_mtime": dt.datetime.fromtimestamp(st.st_mtime),
                "st_ifmt": "S_IFDIR" if p.is_dir() else "S_IFREG"}

    async def pull(self, src, dst, progress_bar=True):
        shutil.copyfile(self._path(src), dst)
        self.pulled.append(src)

    async def aclose(self):
        self.closed = True


class CountingFolder(importer.FolderSource):
    """A folder source that counts what it copies, and can be told to fail."""

    def __init__(self, path, fail=()):
        super().__init__(path)
        self.fetched, self.fail = [], fail

    def fetch(self, item, dest):
        if self.fail == "all" or item.name in self.fail:
            raise OSError("cable pulled")
        self.fetched.append(item.name)
        super().fetch(item, dest)


@unittest.skipUnless(thumbs.Image is not None, "needs Pillow")
class ImportCase(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.archive = sample_archive.build(self.tmp / "Foto")
        self.card = self.tmp / "card"
        roll = self.roll = self.card / "DCIM" / "100APPLE"
        sample_archive.jpeg(roll / "IMG_0001.JPG", T, sample_archive.PLACES["Delft"], "Apple", "iPhone 13 Pro")
        sample_archive.other(roll / "IMG_0001.MOV", b"\x00\x00\x00\x08free live clip", T)        # its Live Photo clip
        sample_archive.other(roll / "IMG_0001.AAE", b"<plist>edit</plist>", T)
        sample_archive.jpeg(roll / "IMG_0002.JPG", T, None, "Apple", "iPhone 13 Pro", colour=(200, 60, 60))  # same second
        sample_archive.jpeg(roll / "IMG_0003.PNG", None, None, mtime=dt.datetime(2024, 3, 6, 8, 0, 0), fmt="PNG")
        shutil.copy2(self.archive / "2014" / "2014_08_19 Delft" / "IMG_0001.jpg", roll / "IMG_0099.JPG")  # already in
        sample_archive.other(roll / "notes.txt", b"not a photo")
        self.data = self.tmp / "data"
        self.data.mkdir()
        self.db = self.data / "catalog.sqlite"

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def run_import(self, source=None):
        return importer.run(self.db, str(self.archive), source or importer.FolderSource(str(self.card)), {},
                            threading.Event())

    def month_files(self):
        folder = self.archive / "2024" / "2024_03"
        return sorted(os.listdir(folder)) if folder.is_dir() else []

    def rows(self, sql, *args):
        con = catalog.connect(self.db)
        try:
            return [dict(r) for r in con.execute(sql, args)]
        finally:
            con.close()


class FolderImport(ImportCase):
    def test_files_are_named_and_filed(self):
        before = {p.name: p.read_bytes() for p in self.roll.iterdir()}
        out = self.run_import()
        self.assertEqual((out["status"], out["found"], out["new"], out["duplicate"], out["ignored"], out["failed"]),
                         ("done", 6, 5, 1, 1, 0))
        self.assertEqual(self.month_files(), [
            BASE + ".aae", BASE + ".jpg", BASE + ".mov",          # the Live Photo and its edit list share a name
            BASE + "_2.jpg",                                       # same second, another shot
            "2024_03_06_080000_unknown.png"])                      # no camera in the file: dated by the file date
        self.assertEqual({p.name: p.read_bytes() for p in self.roll.iterdir()}, before)   # the source is untouched
        self.assertEqual((self.archive / "2024" / "2024_03" / (BASE + ".jpg")).read_bytes(), before["IMG_0001.JPG"])
        self.assertEqual([n for n in os.listdir(self.archive / "_incoming") if n.startswith("pa-")], [])
        self.assertTrue((self.archive / "_photoatlas" / "catalog.sqlite").exists())
        photo = self.rows("SELECT * FROM files WHERE relpath = ?", f"{MONTH}/{BASE}.jpg")[0]
        self.assertEqual((photo["conforms"], photo["in_month"], photo["source"], photo["date"], len(photo["sha256"])),
                         (1, 1, "iphone13pro", "2024-03-05T10:20:30", 64))
        self.assertAlmostEqual(photo["lat"], 52.0116, places=3)
        clip = self.rows("SELECT twin_of FROM files WHERE relpath = ?", f"{MONTH}/{BASE}.mov")[0]
        self.assertEqual(clip["twin_of"], photo["id"])             # shown once in the Library
        again = scanner.scan(self.db, str(self.archive), {"done": 0, "total": 0}, threading.Event())
        self.assertEqual((again["added"], again["changed"], again["missing"]), (0, 0, 0))   # the catalog was right

    def test_second_run_copies_nothing(self):
        self.run_import()
        source = CountingFolder(str(self.card))
        out = self.run_import(source)
        self.assertEqual((out["new"], out["duplicate"], out["already"], source.fetched), (0, 0, 6, []))
        self.assertEqual(len(self.month_files()), 5)

    def test_nothing_is_overwritten(self):
        mine = self.archive / "2024" / "2024_03" / (BASE + ".jpg")
        sample_archive.jpeg(mine, T, colour=(1, 2, 3))             # the name the import would have chosen
        kept = mine.read_bytes()
        out = self.run_import()
        self.assertEqual((out["new"], out["failed"]), (5, 0))
        self.assertEqual(mine.read_bytes(), kept)
        self.assertEqual(self.month_files(), [BASE + ".jpg", BASE + "_2.aae", BASE + "_2.jpg", BASE + "_2.mov",
                                              BASE + "_3.jpg", "2024_03_06_080000_unknown.png"])

    def test_a_late_sidecar_joins_its_photo(self):
        aae = self.roll / "IMG_0001.AAE"
        text = aae.read_bytes()
        aae.unlink()                                               # test data only: the photo is not edited yet
        self.run_import()
        sample_archive.other(aae, text, dt.datetime(2024, 4, 1))   # edited on the phone a month later
        out = self.run_import()
        self.assertEqual((out["new"], out["already"]), (1, 5))
        self.assertIn(BASE + ".aae", self.month_files())

    def test_a_failed_copy_is_tried_again(self):
        out = self.run_import(CountingFolder(str(self.card), fail=("IMG_0002.JPG",)))
        self.assertEqual((out["status"], out["new"], out["failed"]), ("done", 4, 1))
        self.assertEqual([n for n in os.listdir(self.archive / "_incoming") if n.startswith("pa-")], [])
        out = self.run_import()
        self.assertEqual((out["new"], out["failed"], out["already"]), (1, 0, 5))
        self.assertIn(BASE + "_2.jpg", self.month_files())

    def test_a_source_that_went_away_stops_the_run(self):
        for n in range(10, 16):
            sample_archive.jpeg(self.roll / f"IMG_00{n}.JPG", T.replace(minute=n), colour=(n, n, n))
        out = self.run_import(CountingFolder(str(self.card), fail="all"))
        self.assertEqual((out["status"], out["new"]), ("error", 0))
        self.assertIn("stopped answering", out["message"])
        self.assertEqual(self.month_files(), [])
        run = self.rows("SELECT status, failed FROM imports ORDER BY id DESC LIMIT 1")[0]
        # it gave up after 5 groups in a row: the Live Photo group has 3 files, the other 4 have one each
        self.assertEqual((run["status"], run["failed"]), ("error", 7))

    def test_a_full_drive_stops_before_copying(self):
        real = shutil.disk_usage
        importer.shutil.disk_usage = lambda path: type(real(path))(10 ** 9, 10 ** 9, 1000)
        try:
            out = self.run_import()
        finally:
            importer.shutil.disk_usage = real
        self.assertEqual((out["status"], out["new"]), ("error", 0))
        self.assertIn("full", out["message"])
        self.assertEqual(self.month_files(), [])

    def test_a_folder_inside_the_archive_is_refused(self):
        out = self.run_import(importer.FolderSource(str(self.archive / "2019")))
        self.assertEqual(out["status"], "error")
        self.assertIn("outside the photo archive", out["message"])

    def test_stop(self):
        stop = threading.Event()
        stop.set()
        out = importer.run(self.db, str(self.archive), importer.FolderSource(str(self.card)), {}, stop)
        self.assertEqual((out["status"], out["new"]), ("cancelled", 0))

    def test_dates_and_devices(self):
        day = dt.datetime(2024, 3, 6, 8, 0, 0).timestamp()
        self.assertEqual(importer.shot_date({"taken": "2024-03-05T10:20:30", "header": "2024-01-01T00:00:00"},
                                            "IMG_1.JPG", day), T)
        self.assertEqual(importer.shot_date({}, "IMG_20180512_143005.jpg", day), dt.datetime(2018, 5, 12, 14, 30, 5))
        self.assertEqual(importer.shot_date({}, "IMG-20240306-WA0001.jpg", day), dt.datetime(2024, 3, 6, 8, 0, 0))
        self.assertEqual(importer.shot_date({}, "IMG-20240101-WA0001.jpg", day), dt.datetime(2024, 1, 1))
        self.assertEqual(importer.shot_date({"header": "2024-02-02T09:00:00"}, "clip.mov", day),
                         dt.datetime(2024, 2, 2, 9))
        self.assertEqual(importer.shot_date({}, "IMG_1.PNG", day), dt.datetime(2024, 3, 6, 8, 0, 0))
        self.assertEqual(importer.shot_date({}, "IMG_1.PNG", 0).date(), dt.date.today())     # 1970: no usable date
        self.assertEqual(importer.shot_source([{}, {"make": "Apple", "model": "iPhone 13 Pro"}], "IMG_1.MOV", "iphone"),
                         "iphone13pro")
        self.assertEqual(importer.shot_source([{}], "IMG-20240306-WA0001.jpg", "iphone"), "whatsapp")
        self.assertEqual(importer.shot_source([{}], "IMG_1.PNG", "iphone"), "iphone")


class PhoneImport(ImportCase):
    def phone_source(self):
        self.phone = FakePhone(self.card)

        async def connect():
            return self.phone, None
        return iphone.PhoneSource(connect=connect)

    def test_the_camera_roll_is_imported(self):
        out = self.run_import(self.phone_source())
        self.assertEqual((out["status"], out["new"], out["duplicate"], out["ignored"], out["failed"]),
                         ("done", 5, 1, 1, 0))
        self.assertEqual(self.month_files(), [BASE + ".aae", BASE + ".jpg", BASE + ".mov", BASE + "_2.jpg",
                                              "2024_03_06_080000_iphone.png"])
        self.assertTrue(self.phone.closed)
        keys = [r["key"] for r in self.rows("SELECT key FROM import_seen ORDER BY key")]
        self.assertTrue(all(k.startswith("iphone|/DCIM/100APPLE/IMG_") for k in keys), keys)
        mtime = (self.archive / "2024" / "2024_03" / "2024_03_06_080000_iphone.png").stat().st_mtime
        self.assertEqual(int(mtime), int(dt.datetime(2024, 3, 6, 8, 0, 0).timestamp()))    # the phone's file date
        out = self.run_import(self.phone_source())
        self.assertEqual((out["new"], out["already"], self.phone.pulled), (0, 6, []))

    def test_no_phone_is_explained(self):
        class NoDeviceConnectedError(Exception):
            pass

        async def connect():
            raise NoDeviceConnectedError()
        out = self.run_import(iphone.PhoneSource(connect=connect))
        self.assertEqual(out["status"], "error")
        self.assertIn("No iPhone was found", out["message"])
        self.assertIn("Trust", out["message"])


class Routes(ImportCase):
    def setUp(self):
        super().setUp()
        settings.save(self.data, {"archive": str(self.archive), "mirror": "", "port": 8000})
        self.app = App(self.data)
        self.server = make_server(self.app, 0)
        self.base = f"http://127.0.0.1:{self.app.port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.app.imports.wait(30)
        self.server.shutdown()
        self.server.server_close()
        super().tearDown()

    def call(self, path, body=None):
        req = urllib.request.Request(self.base + path)
        if body is not None:
            req.data = json.dumps(body).encode()
            req.add_header("Content-Type", "application/json")
            req.add_header("Origin", self.base)
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            with e:
                return e.code, json.loads(e.read() or b"{}")

    def test_import_over_http(self):
        first = self.call("/api/backup")[1]
        self.assertEqual((first["job"]["state"], first["runs"], first["last_iphone"]), ("idle", [], None))
        self.assertEqual(self.call("/api/import/start", {"source": "folder", "path": ""})[0], 400)
        self.assertEqual(self.call("/api/import/start", {"source": "folder", "path": str(self.archive)})[0], 400)
        self.assertEqual(self.call("/api/import/start", {"source": "cloud"})[0], 400)
        self.assertEqual(self.call("/api/import/start", {"source": "folder", "path": str(self.card)}), (200, {"ok": True}))
        self.app.imports.wait(30)
        after = self.call("/api/backup")[1]
        self.assertEqual((after["job"]["state"], after["job"]["result"]["new"]), ("done", 5))
        self.assertEqual((after["runs"][0]["new"], after["runs"][0]["months"], after["runs"][0]["source"]),
                         (5, ["2024_03"], "folder"))
        self.assertIsNone(after["last_iphone"])                    # a folder import is not an iPhone backup

    def test_iphone_over_http(self):
        phone = FakePhone(self.card)

        async def connect():
            return phone, None
        self.app.phone = lambda: iphone.PhoneSource(connect=connect)
        self.assertEqual(self.call("/api/import/start", {"source": "iphone"})[0], 200)
        self.app.imports.wait(30)
        after = self.call("/api/backup")[1]
        self.assertEqual((after["job"]["state"], after["last_iphone"]["new"], after["runs"][0]["origin"]),
                         ("done", 5, "iPhone"))
        self.assertEqual(self.call("/api/import/cancel", {})[0], 200)

    def test_page_script_is_served(self):
        with urllib.request.urlopen(self.base + "/static/backup.js", timeout=15) as r:
            self.assertEqual(r.status, 200)


if __name__ == "__main__":
    unittest.main()
