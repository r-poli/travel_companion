"""Phase 2a tests: Library queries, twins, thumbnails, photo display and their routes. No hardware needed."""
import io
import json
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
from photoatlas import catalog, library, scanner, settings, thumbs   # noqa: E402
from photoatlas.server import App, make_server             # noqa: E402
from test_phase1 import snapshot                           # noqa: E402

HAS_PILLOW = thumbs.Image is not None
HAS_HEIC = thumbs.supported("heic")
MONTH = "2021/2021_05/"


@unittest.skipUnless(HAS_PILLOW, "needs Pillow")
class LibraryCase(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.archive = sample_archive.build(self.tmp / "Foto")
        sample_archive.build_library_extras(self.archive, heic=HAS_HEIC)
        self.data = self.tmp / "data"
        self.data.mkdir()
        self.db = self.data / "catalog.sqlite"
        scanner.scan(self.db, str(self.archive), {"done": 0, "total": 0}, threading.Event())
        self.con = catalog.connect(self.db)
        self.ids = {r["relpath"]: r["id"] for r in self.con.execute("SELECT id, relpath FROM files")}

    def tearDown(self):
        self.con.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def row(self, relpath):
        return library.file_row(self.con, self.ids[relpath])


class Queries(LibraryCase):
    def test_each_shot_is_listed_once(self):
        names = [i["name"] for i in library.items(self.con, "2019-11")]
        self.assertIn("2019_11_12_143005_canon_Beijing.jpg", names)
        self.assertNotIn("2019_11_12_143005_canon_Beijing.cr2", names)      # RAW with a JPG twin
        may = [i["name"] for i in library.items(self.con, "2021-05")]
        self.assertNotIn("2021_05_03_120000_iphone13pro.mov", may)          # Live Photo clip
        self.assertIn("2021_05_02_090000_canon.cr2", may)                   # RAW on its own stays
        detail = library.item(self.con, self.ids[MONTH + "2021_05_03_120000_iphone13pro.jpg"])
        self.assertEqual(detail["twins"], ["2021_05_03_120000_iphone13pro.mov"])

    def test_months_newest_first_and_undated_last(self):
        out = library.months(self.con)
        months = [m["month"] for m in out["months"]]
        self.assertEqual(months, sorted(months, reverse=True))
        self.assertEqual((months[0], months[-1]), ("2021-05", ""))
        self.assertEqual(out["total"], sum(len(library.items(self.con, m)) for m in months))

    def test_newest_first_inside_a_month(self):
        dates = [i["date"] for i in library.items(self.con, "2021-05")]
        self.assertEqual(dates, sorted(dates, reverse=True))

    def test_filters(self):
        everything = library.months(self.con)["total"]
        with_place = library.months(self.con, place="yes")["total"]
        without = library.months(self.con, place="no")["total"]
        self.assertEqual(with_place + without, everything)
        self.assertTrue(all(i["placed"] for i in library.items(self.con, "2021-05", place="yes")))
        canon = library.items(self.con, "2021-05", source="canon")
        self.assertEqual(len(canon), 3)
        self.assertEqual(library.months(self.con, source="nobody")["total"], 0)

    def test_old_catalog_is_upgraded(self):
        self.con.execute("DROP INDEX files_twin")          # a version 1 catalog had neither
        self.con.execute("ALTER TABLE files DROP COLUMN twin_of")
        catalog.set_meta(self.con, "schema_version", 1)
        self.con.commit()
        self.con.close()
        self.con = catalog.connect(self.db)
        self.assertEqual(catalog.get_meta(self.con, "schema_version"), str(catalog.SCHEMA_VERSION))
        self.assertIsNotNone(self.con.execute(
            "SELECT twin_of FROM files WHERE name = '2019_11_12_143005_canon_Beijing.cr2'").fetchone()[0])


class Pictures(LibraryCase):
    def thumb(self, relpath):
        path = thumbs.thumbnail(self.data, str(self.archive), self.row(relpath))
        return path, (thumbs.Image.open(path) if path else None)

    def test_thumbnail_size_and_cache(self):
        before = snapshot(self.archive)
        path, img = self.thumb(MONTH + "2021_05_05_120000_canon_Kyoto.jpg")
        self.assertEqual(img.size, (427, 320))
        img.close()
        self.assertTrue(str(path).startswith(str(self.data / "thumbs")))
        made = path.stat().st_mtime_ns
        again = thumbs.thumbnail(self.data, str(self.archive), self.row(MONTH + "2021_05_05_120000_canon_Kyoto.jpg"))
        self.assertEqual(again.stat().st_mtime_ns, made)   # second request reuses the saved thumbnail
        self.assertEqual(snapshot(self.archive), before)   # originals untouched, nothing written beside them

    def test_sideways_photo_is_shown_upright(self):
        _, img = self.thumb(MONTH + "2021_05_04_120000_canon_Kyoto.jpg")
        self.assertGreater(img.height, img.width)
        img.close()

    def test_small_photo_is_not_enlarged(self):
        _, img = self.thumb("2019/2019_11/2019_11_12_143005_canon_Beijing.jpg")
        self.assertEqual(img.size, (16, 12))
        img.close()

    def test_no_picture_for_video_raw_and_missing(self):
        self.assertIsNone(self.thumb("2019/2019_11/2019_11_12_160000_iphone13pro.mov")[0])
        self.assertIsNone(self.thumb(MONTH + "2021_05_02_090000_canon.cr2")[0])
        self.assertIsNone(thumbs.thumbnail(self.data, str(self.archive), None))

    def test_thumbnail_survives_unplugged_drive_and_rename(self):
        rel = MONTH + "2021_05_05_120000_canon_Kyoto.jpg"
        path, img = self.thumb(rel)
        img.close()
        self.assertEqual(thumbs.thumbnail(self.data, str(self.tmp / "unplugged"), self.row(rel)), path)
        other_rel = MONTH + "2021_05_03_120000_iphone13pro.jpg"
        self.assertIsNone(thumbs.thumbnail(self.data, str(self.tmp / "unplugged"), self.row(other_rel)))

    def test_only_files_inside_the_archive_are_served(self):
        bad = {"id": 1, "relpath": "../data/catalog.sqlite", "ext": "jpg", "missing": 0}
        self.assertIsNone(thumbs.source_path(str(self.archive), bad))

    def test_viewer_gets_the_original_jpg(self):
        kind, path = thumbs.view(str(self.archive), self.row(MONTH + "2021_05_05_120000_canon_Kyoto.jpg"))
        self.assertEqual((kind, Path(path).name), ("file", "2021_05_05_120000_canon_Kyoto.jpg"))

    @unittest.skipUnless(HAS_HEIC, "needs pillow-heif")
    def test_heic_thumbnail_and_view(self):
        rel = MONTH + "2021_05_01_101500_iphone13pro_Kyoto.heic"
        _, img = self.thumb(rel)
        self.assertEqual(img.size, (427, 320))
        img.close()
        data, mime = thumbs.view(str(self.archive), self.row(rel))
        self.assertEqual(mime, "image/jpeg")
        with thumbs.Image.open(io.BytesIO(data)) as shown:
            self.assertEqual((shown.format, shown.size), ("JPEG", (480, 360)))

    def test_make_all_thumbnails(self):
        job = thumbs.ThumbJob(self.data, self.db)
        self.assertTrue(job.start(str(self.archive)))
        job.wait(30)
        self.assertEqual(job.progress["state"], "done")
        self.assertEqual(job.progress["failed"], 0)
        self.assertEqual(thumbs.ready_count(self.data), job.progress["total"])
        self.assertGreater(job.progress["total"], 8)


class Routes(LibraryCase):
    def setUp(self):
        super().setUp()
        settings.save(self.data, {"archive": str(self.archive), "mirror": "", "port": 8000})
        self.app = App(self.data)
        self.server = make_server(self.app, 0)
        self.base = f"http://127.0.0.1:{self.app.port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.app.thumbs.wait(30)
        self.server.shutdown()
        self.server.server_close()
        super().tearDown()

    def get(self, path):
        try:
            with urllib.request.urlopen(self.base + path, timeout=15) as r:
                return r.status, r.headers.get("Content-Type"), r.read()
        except urllib.error.HTTPError as e:
            with e:
                return e.code, e.headers.get("Content-Type"), e.read()

    def test_library_api(self):
        code, _, body = self.get("/api/library/months")
        self.assertEqual(code, 200)
        self.assertEqual(json.loads(body)["months"][0]["month"], "2021-05")
        items = json.loads(self.get("/api/library/items?month=2021-05&source=canon")[2])["items"]
        self.assertEqual(len(items), 3)
        detail = json.loads(self.get(f"/api/library/item?id={items[0]['id']}")[2])
        self.assertEqual(detail["relpath"], MONTH + "2021_05_05_120000_canon_Kyoto.jpg")
        self.assertEqual(self.get("/api/library/item?id=999999")[0], 404)

    def test_pictures(self):
        rel = MONTH + "2021_05_05_120000_canon_Kyoto.jpg"
        code, ctype, body = self.get(f"/thumb/{self.ids[rel]}?v=1")
        self.assertEqual((code, ctype), (200, "image/jpeg"))
        self.assertEqual(body[:2], b"\xff\xd8")
        code, ctype, body = self.get(f"/photo/{self.ids[rel]}")
        self.assertEqual((code, ctype), (200, "image/jpeg"))
        self.assertEqual(body, (self.archive / rel).read_bytes())          # the original, byte for byte
        video = self.ids["2019/2019_11/2019_11_12_160000_iphone13pro.mov"]
        self.assertEqual(self.get(f"/photo/{video}")[0], 404)
        self.assertEqual(self.get("/thumb/999999")[0], 404)
        self.assertEqual(self.get("/thumb/abc")[0], 404)

    def test_static_files_are_a_fixed_list(self):
        self.assertEqual(self.get("/static/library.js")[0], 200)
        self.assertEqual(self.get("/static/../server.py")[0], 404)
        self.assertEqual(self.get("/static/index.html")[0], 404)

    def test_thumbnail_job_over_http(self):
        before = json.loads(self.get("/api/thumbs")[2])
        self.assertEqual((before["ready"], before["connected"]), (0, True))
        req = urllib.request.Request(self.base + "/api/thumbs/start", data=b"{}",
                                     headers={"Content-Type": "application/json", "Origin": self.base})
        with urllib.request.urlopen(req, timeout=15) as r:
            self.assertTrue(json.loads(r.read())["ok"])
        self.app.thumbs.wait(30)
        after = json.loads(self.get("/api/thumbs")[2])
        self.assertEqual(after["job"]["state"], "done")
        self.assertEqual(after["ready"], after["job"]["total"])


if __name__ == "__main__":
    unittest.main()
