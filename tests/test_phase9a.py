"""Phase 9a tests: the heart (Favourite) and the star (Best photo), and the iPhone's hearts at import.

No phone is needed: the stand-in phone of test_phase3 serves a small hand-made copy of the photo
database the iPhone keeps its hearts in."""
import json
import os
import sqlite3
import sys
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from photoatlas import catalog, importer, iphone, library, settings   # noqa: E402
from photoatlas.server import App, make_server             # noqa: E402
from test_phase3 import BASE, FakePhone, ImportCase        # noqa: E402
from test_phase7 import CLIP, LIVE, LONG, MONTH, VideoCase  # noqa: E402


class Marks(VideoCase):
    def marks(self, name):
        row = self.row(name)
        return row["fav"], row["best"]

    def test_a_heart_and_a_star_are_kept(self):
        self.assertEqual(library.set_marks(self.con, self.id(LIVE), fav=True), {"fav": 1, "best": 0})
        self.assertEqual(library.set_marks(self.con, self.id(LIVE), best=True), {"fav": 1, "best": 1})
        self.assertEqual(library.set_marks(self.con, self.id(CLIP), best=True), {"fav": 0, "best": 1})
        self.assertEqual(library.set_marks(self.con, self.id(LIVE), fav=False), {"fav": 0, "best": 1})
        self.assertEqual((self.marks(LIVE), self.marks(CLIP), self.marks(LONG)), ((0, 1), (0, 1), (0, 0)))
        item = next(i for i in library.items(self.con, "2022-06") if i["name"] == LIVE)
        self.assertEqual((item["fav"], item["best"]), (0, 1))
        self.assertEqual(library.item(self.con, self.id(LIVE))["best"], 1)

    def test_only_a_tile_can_be_marked(self):
        clip = self.id(LIVE[:-3] + "mov")                  # the Live Photo's clip is not a tile of its own
        self.assertIsNone(library.set_marks(self.con, clip, fav=True))
        self.assertIsNone(library.set_marks(self.con, 10 ** 9, fav=True))
        self.assertIsNone(library.set_marks(self.con, "1", fav=True))
        self.assertIsNone(library.set_marks(self.con, True, fav=True))
        self.assertEqual(library.set_marks(self.con, self.id(LIVE), fav="yes", best=1), {"fav": 0, "best": 0})
        self.assertEqual(self.con.execute("SELECT SUM(fav) + SUM(best) FROM files").fetchone()[0], 0)

    def test_the_filter_and_the_search_words(self):
        library.set_marks(self.con, self.id(LIVE), fav=True)
        library.set_marks(self.con, self.id(CLIP), fav=True, best=True)
        total = lambda **kw: library.months(self.con, **kw)["total"]    # noqa: E731
        everything = total()
        self.assertEqual((total(mark="fav"), total(mark="best"), total(mark="nonsense")), (2, 1, everything))
        self.assertEqual((total(mark="fav", kind="video"), total(mark="fav", kind="live")), (1, 1))
        self.assertEqual((total(q="favourites"), total(q="Favorite"), total(q="preferiti")), (2, 2, 2))
        self.assertEqual((total(q="best"), total(q="best 2022"), total(q="best 2019")), (1, 1, 0))
        self.assertEqual(library.months(self.con, mark="best")["marks"], {"fav": 2, "best": 1})   # of the whole library
        self.assertEqual([i["name"] for i in library.items(self.con, "2022-06", mark="fav")], [LIVE, CLIP])

    def test_a_renamed_photo_keeps_its_marks(self):
        library.set_marks(self.con, self.id(CLIP), fav=True, best=True)
        renamed = CLIP.replace("Pisa", "Lucca")
        os.rename(self.archive / MONTH / CLIP, self.archive / MONTH / renamed)
        self.scan()
        self.assertEqual(self.marks(renamed), (1, 1))

    def test_an_older_catalog_gets_the_marks(self):
        self.con.close()
        raw = sqlite3.connect(self.db)                     # what phase 8 left behind
        for table, gone in (("files", ("fav", "best")), ("import_seen", ("heart",))):
            keep = ", ".join(r[1] for r in raw.execute(f"PRAGMA table_info({table})") if r[1] not in gone)
            raw.execute(f"ALTER TABLE {table} RENAME TO newer")
            raw.execute(f"CREATE TABLE {table} AS SELECT {keep} FROM newer")    # the same rows without the new columns
            raw.execute("DROP TABLE newer")
        raw.execute("UPDATE meta SET value = '7' WHERE key = 'schema_version'")
        raw.commit()
        raw.close()
        self.con = catalog.connect(self.db)
        self.assertEqual(self.marks(LIVE), (0, 0))
        self.assertEqual(catalog.get_meta(self.con, "schema_version"), str(catalog.SCHEMA_VERSION))
        self.assertEqual(library.set_marks(self.con, self.id(LIVE), best=True), {"fav": 0, "best": 1})
        self.con.execute("INSERT INTO import_seen(key, relpath, heart) VALUES('k', 'r', 1)")


class Routes(VideoCase):
    def setUp(self):
        super().setUp()
        settings.save(self.data, {"archive": str(self.archive), "mirror": "", "port": 8000})
        self.app = App(self.data)
        self.app.schedule = lambda on: ""
        self.app.opener = lambda path: None                # never start a Windows program from a test
        self.server = make_server(self.app, 0)
        self.base = f"http://127.0.0.1:{self.app.port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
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

    def test_marking_over_http(self):
        live, clip = self.id(LIVE), self.id(LIVE[:-3] + "mov")
        self.assertEqual(self.call("/api/library/mark", {"id": live, "fav": True}), (200, {"ok": True, "fav": 1, "best": 0}))
        self.assertEqual(self.call("/api/library/mark", {"id": live, "best": True}), (200, {"ok": True, "fav": 1, "best": 1}))
        self.assertEqual(self.call("/api/library/mark", {"id": live, "fav": False}), (200, {"ok": True, "fav": 0, "best": 1}))
        self.assertEqual(self.call("/api/library/mark", {"id": clip, "fav": True}), (404, {"ok": False}))
        self.assertEqual(self.call("/api/library/mark", {"id": "x", "fav": True})[0], 404)
        self.assertEqual(self.call("/api/library/mark", {"fav": True})[0], 404)
        months = self.call("/api/library/months?mark=best")[1]
        self.assertEqual((months["total"], months["marks"]), (1, {"fav": 0, "best": 1}))
        self.assertEqual([i["name"] for i in self.call("/api/library/items?month=2022-06&mark=best")[1]["items"]], [LIVE])
        self.assertEqual(self.call("/api/library/items?month=2022-06&mark=fav")[1]["items"], [])
        self.assertEqual(self.call(f"/api/library/item?id={live}")[1]["best"], 1)


def photo_db(path, rows, table="ZASSET", columns="ZFAVORITE INTEGER, ZDIRECTORY TEXT, ZFILENAME TEXT"):
    """A small file shaped like the part of the iPhone's photo database the app reads."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        path.unlink()
    con = sqlite3.connect(path)
    con.execute(f"CREATE TABLE {table}(Z_PK INTEGER PRIMARY KEY, {columns})")
    if rows:
        con.executemany(f"INSERT INTO {table}(ZFAVORITE, ZDIRECTORY, ZFILENAME) VALUES(?, ?, ?)", rows)
    con.commit()
    con.close()


class Hearts(ImportCase):
    ROLL = "DCIM/100APPLE"
    OLD = "2014/2014_08_19 Delft/IMG_0001.jpg"             # already in the archive; on the phone as IMG_0099.JPG

    def setUp(self):
        super().setUp()
        self.phone_db = self.card / "PhotoData" / "Photos.sqlite"

    def phone_source(self):
        self.phone = FakePhone(self.card)

        async def connect():
            return self.phone, None
        return iphone.PhoneSource(connect=connect)

    def favourites(self):
        return sorted(r["relpath"] for r in self.rows("SELECT relpath FROM files WHERE fav = 1"))

    def test_the_database_is_read(self):
        photo_db(self.phone_db, [(1, self.ROLL, "IMG_0001.JPG"), (0, self.ROLL, "IMG_0002.JPG"),
                                 (1, "DCIM/101APPLE/", "IMG_1000.HEIC"), (1, None, "IMG_3.JPG")])
        self.assertEqual(iphone.read_hearts(self.phone_db), {"/dcim/100apple/img_0001.jpg", "/dcim/101apple/img_1000.heic"})
        photo_db(self.phone_db, [(1, self.ROLL, "IMG_0001.JPG")], table="ZGENERICASSET")    # older iPhones
        self.assertEqual(iphone.read_hearts(self.phone_db), {"/dcim/100apple/img_0001.jpg"})
        photo_db(self.phone_db, [])
        self.assertEqual(iphone.read_hearts(self.phone_db), set())

    def test_an_unknown_database_means_not_known(self):
        photo_db(self.phone_db, [], table="SOMETHING")
        self.assertIsNone(iphone.read_hearts(self.phone_db))
        photo_db(self.phone_db, [], columns="ZFAVORITE INTEGER, ZFILENAME TEXT")
        self.assertIsNone(iphone.read_hearts(self.phone_db))
        self.phone_db.write_bytes(b"this is not a database at all" * 50)
        self.assertIsNone(iphone.read_hearts(self.phone_db))
        self.assertIsNone(iphone.read_hearts(self.card / "nothing-here.sqlite"))

    def test_the_iphones_hearts_become_favourites(self):
        photo_db(self.phone_db, [(1, self.ROLL, "IMG_0001.JPG"), (0, self.ROLL, "IMG_0002.JPG"),
                                 (1, self.ROLL, "IMG_0099.JPG"), (1, self.ROLL, "IMG_7777.JPG")])
        out = self.run_import(self.phone_source())
        self.assertEqual((out["status"], out["new"], out["hearts"]), ("done", 5, 2))
        self.assertEqual(self.favourites(), [self.OLD, f"2024/2024_03/{BASE}.jpg"])    # the new one and the one it had
        self.assertEqual([p.name for p in self.data.iterdir() if p.name.startswith(importer.TEMP_PREFIX)], [])
        self.assertEqual(sorted(os.listdir(self.card / "PhotoData")), ["Photos.sqlite"])    # nothing written on the phone

    def test_a_heart_is_taken_over_only_once(self):
        photo_db(self.phone_db, [(1, self.ROLL, "IMG_0001.JPG")])
        self.assertEqual(self.run_import(self.phone_source())["hearts"], 1)
        con = catalog.connect(self.db)
        shot = con.execute("SELECT id FROM files WHERE relpath = ?", (f"2024/2024_03/{BASE}.jpg",)).fetchone()["id"]
        library.set_marks(con, shot, fav=False)            # the user takes the heart away in the app
        con.close()
        out = self.run_import(self.phone_source())
        self.assertEqual((out["status"], out["new"], out["hearts"]), ("done", 0, 0))
        self.assertEqual(self.favourites(), [])
        photo_db(self.phone_db, [(1, self.ROLL, "IMG_0001.JPG"), (1, self.ROLL, "IMG_0002.JPG")])   # a heart given later
        self.assertEqual(self.run_import(self.phone_source())["hearts"], 1)
        self.assertEqual(self.favourites(), [f"2024/2024_03/{BASE}_2.jpg"])

    def test_an_import_never_fails_over_the_hearts(self):
        out = self.run_import(self.phone_source())         # a phone that does not let the database be read
        self.assertEqual((out["status"], out["new"], out["hearts"]), ("done", 5, None))
        self.phone_db.parent.mkdir()
        self.phone_db.write_bytes(b"scrambled" * 100)
        out = self.run_import(self.phone_source())
        self.assertEqual((out["status"], out["hearts"]), ("done", None))
        self.assertEqual(self.favourites(), [])
        self.assertEqual([p.name for p in self.data.iterdir() if p.name.startswith(importer.TEMP_PREFIX)], [])

    def test_a_folder_has_no_hearts(self):
        photo_db(self.phone_db, [(1, self.ROLL, "IMG_0001.JPG")])
        out = self.run_import()
        self.assertEqual((out["status"], out["hearts"]), ("done", None))
        self.assertEqual(self.favourites(), [])


if __name__ == "__main__":
    unittest.main()
