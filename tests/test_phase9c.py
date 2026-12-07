"""Phase 9c tests: finding duplicates (exact copies, look-alikes), and deleting them while one is kept.

Made-up pictures only. No test touches the Windows Recycle Bin: a stand-in takes the files away."""
import datetime as dt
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
from photoatlas import catalog, duplicates, library, mirror, remove, scanner, settings, thumbs   # noqa: E402
from photoatlas.server import App, make_server             # noqa: E402
from test_phase9b import binned, refuses                   # noqa: E402

MAY = Path("2023") / "2023_05"
ORIG = "2023_05_01_100000_canon.jpg"
COPY2 = "2023_05_01_100000_canon_2.jpg"                    # the same file again
COPY3 = "2023_05_01_100000_canon_3.jpg"                    # and again
SMALL = "2023_05_01_100500_unknown.jpg"                    # the same picture, smaller and saved again
OTHER = "2023_05_02_090000_canon.jpg"                      # another picture
LIVE = "2023_05_03_080000_iphone.jpg"
LIVE_CLIP = "2023_05_03_080000_iphone.mov"
PLAIN_A = "2023_05_04_070000_canon.jpg"                    # one colour all over: nothing to compare
PLAIN_B = "2023_05_04_070500_canon.jpg"


textured = sample_archive.textured                         # a picture with something in it


@unittest.skipIf(thumbs.Image is None, "needs Pillow")
class DupCase(unittest.TestCase):
    """An archive of its own: the sample archive's plain pictures hold copies of one another."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.archive = self.tmp / "Foto"
        month = self.archive / MAY
        textured(month / ORIG, 1)
        shutil.copy2(month / ORIG, month / COPY2)
        shutil.copy2(month / ORIG, month / COPY3)
        textured(month / SMALL, 1, (320, 240), 60)
        textured(month / OTHER, 2)
        textured(month / LIVE, 4)                          # a Live Photo: the photo and its clip
        sample_archive.other(month / LIVE_CLIP, b"\x00\x00\x00\x08free")
        for name, colour, size in ((PLAIN_A, (30, 60, 200), (400, 300)), (PLAIN_B, (34, 64, 196), (800, 600))):
            thumbs.Image.new("RGB", size, colour).save(month / name, "JPEG")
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

    def find(self, cancel=None):
        return duplicates.find(self.data, self.db, str(self.archive), {"done": 0}, cancel or threading.Event())

    def there(self, name):
        return (self.archive / MAY / name).is_file()

    def names(self, groups):
        return [[m["name"] for m in g] for g in groups]

    def clear(self, pairs, remover=binned):
        """pairs: {name to delete: name kept in its place}"""
        keep = {str(self.id(a)): self.id(b) for a, b in pairs.items()}
        ids = [self.id(a) for a in pairs]
        return remove.run(self.con, str(self.archive), ids, remove.plan(self.con, ids, keep)["token"], remover, keep)

    def log(self):
        return [dict(r) for r in self.con.execute("SELECT * FROM deleted ORDER BY id")]


class Finding(DupCase):
    def test_exact_copies_are_found_and_one_is_proposed(self):
        before = duplicates.waiting(self.con)
        self.assertEqual(before, {"copies": 3, "looks": 8})                    # only files that share their size are read
        out = self.find()
        self.assertEqual((out["status"], out["hashed"], out["failed"]), ("done", 3, 0))
        self.assertEqual(duplicates.waiting(self.con), {"copies": 0, "looks": 0})
        x = duplicates.exact(self.con)
        self.assertEqual(self.names(x["groups"]), [[ORIG, COPY2, COPY3]])      # the one to keep comes first
        self.assertEqual([m["keep"] for m in x["groups"][0]], [True, False, False])
        size = (self.archive / MAY / ORIG).stat().st_size
        self.assertEqual((x["total"], x["extra"], x["bytes"]), (1, 2, 2 * size))
        self.assertEqual(x["groups"][0][0]["folder"], "2023/2023_05")
        self.assertIsNone(self.row(OTHER)["sha256"])       # nothing else has its size: it was not read
        self.assertEqual(self.find()["hashed"], 0)         # a second search has nothing left to read
        self.assertTrue(all(self.there(n) for n in (ORIG, COPY2, COPY3, SMALL, OTHER)))

    def test_look_alikes_are_found_and_nothing_is_proposed(self):
        self.find()
        s = duplicates.similar(self.con)
        self.assertEqual(self.names(s["groups"]), [[ORIG, SMALL]])             # the bigger file first; exact copies once
        self.assertTrue(all("keep" not in m for m in s["groups"][0]))
        self.assertEqual(len(self.row(ORIG)["look"]), duplicates.LOOK)
        self.assertTrue(duplicates.alike(self.row(ORIG)["look"], self.row(SMALL)["look"]))
        self.assertFalse(duplicates.alike(self.row(ORIG)["look"], self.row(OTHER)["look"]))
        self.assertTrue(duplicates.alike(self.row(PLAIN_A)["look"], self.row(PLAIN_B)["look"]))   # alike, but too plain to say
        self.assertIsNone(self.row(LIVE_CLIP)["look"])     # only photos are looked at
        listing = duplicates.listing(self.con)
        self.assertEqual((listing["exact"]["total"], listing["similar"]["total"], listing["pictures"]), (1, 1, True))
        self.assertTrue(listing["looked"])

    def test_a_series_of_similar_shots_is_not_chained_into_one_group(self):
        self.find()
        base = 0x0F0F33335555AAAA
        flip = lambda value, bits: value ^ sum(1 << b for b in bits)
        looks = [base, flip(base, (0, 1, 2, 3)), flip(base, (0, 1, 2, 3, 20, 21, 22, 23))]     # 0, 4 and 8 bits away
        for name, across, size in zip((OTHER, LIVE, PLAIN_A), looks, (900, 800, 700)):
            self.con.execute("UPDATE files SET look = ?, size = ? WHERE name = ?",
                             (f"{across:016x}{base:016x}808080", size, name))
        self.con.commit()
        groups = self.names(duplicates.similar(self.con)["groups"])
        self.assertIn([OTHER, LIVE], groups)               # the second looks like the first
        self.assertFalse(any(PLAIN_A in g for g in groups))                    # the third only looks like the second
        self.con.execute("UPDATE files SET look = ? WHERE name = ?", (f"{looks[1]:016x}{base:016x}80a080", LIVE))
        self.con.commit()                                  # the same shapes in another colour: not the same picture
        self.assertFalse(any(LIVE in g for g in self.names(duplicates.similar(self.con)["groups"])))

    def test_the_copy_with_its_raw_file_is_the_one_to_keep(self):
        sample_archive.other(self.archive / MAY / (COPY3[:-3] + "cr2"), b"raw file of the third copy")
        self.scan()
        self.find()
        group = duplicates.exact(self.con)["groups"][0]
        self.assertEqual([(m["name"], m["keep"], m["twins"]) for m in group],
                         [(COPY3, True, 1), (ORIG, False, 0), (COPY2, False, 0)])

    def test_a_stopped_search_carries_on(self):
        stop = threading.Event()
        stop.set()
        self.assertEqual(self.find(stop)["status"], "cancelled")
        left = duplicates.waiting(self.con)
        self.assertEqual(left["copies"], 2)                # one file was read before it stopped, and is kept
        self.assertEqual(self.find()["status"], "done")
        self.assertEqual(duplicates.waiting(self.con), {"copies": 0, "looks": 0})

    def test_a_changed_file_is_compared_again(self):
        self.find()
        textured(self.archive / MAY / COPY2, 3, (600, 400))
        self.scan()
        self.assertEqual((self.row(COPY2)["sha256"], self.row(COPY2)["look"]), (None, None))
        self.find()
        self.assertEqual(self.names(duplicates.exact(self.con)["groups"]), [[ORIG, COPY3]])

    def test_without_the_drive_nothing_is_searched(self):
        out = duplicates.find(self.data, self.db, str(self.tmp / "unplugged"), {"done": 0}, threading.Event())
        self.assertEqual(out["status"], "error")
        self.assertIn("not connected", out["message"])

    def test_different_photos_are_not_shown_again(self):
        self.find()
        ids = [m["id"] for m in duplicates.similar(self.con)["groups"][0]]
        for bad in (None, [], [ids[0]], ["1", "2"], [True, False], "all"):
            self.assertFalse(duplicates.skip(self.con, bad), bad)
        self.assertTrue(duplicates.skip(self.con, ids[::-1]))
        self.assertEqual(duplicates.similar(self.con)["groups"], [])
        self.assertEqual(duplicates.exact(self.con)["total"], 1)               # the exact copies are another matter

    def test_an_older_catalog_gets_the_columns(self):
        self.con.close()
        raw = sqlite3.connect(self.db)                     # what phase 9b left behind
        for table, gone in (("files", "look"), ("deleted", "kept")):
            keep = ", ".join(r[1] for r in raw.execute(f"PRAGMA table_info({table})") if r[1] != gone)
            raw.execute(f"ALTER TABLE {table} RENAME TO newer")
            raw.execute(f"CREATE TABLE {table} AS SELECT {keep} FROM newer")
            raw.execute("DROP TABLE newer")
        raw.execute("DROP TABLE not_dups")
        raw.execute("UPDATE meta SET value = '9' WHERE key = 'schema_version'")
        raw.commit()
        raw.close()
        self.con = catalog.connect(self.db)
        self.assertEqual(catalog.get_meta(self.con, "schema_version"), str(catalog.SCHEMA_VERSION))
        self.assertEqual(self.find()["status"], "done")
        self.assertEqual(duplicates.listing(self.con)["exact"]["extra"], 2)
        self.con.execute("INSERT INTO deleted(relpath, kept) VALUES('x', 1)")


class Clearing(DupCase):
    def setUp(self):
        super().setUp()
        self.find()

    def test_the_plan_names_the_photo_that_is_kept(self):
        ids = [self.id(COPY2), self.id(COPY3)]
        keep = {str(i): self.id(ORIG) for i in ids}        # the keys of a JSON object are text
        plan = remove.plan(self.con, ids, keep)
        self.assertEqual([(i["name"], i["keep"]["name"]) for i in plan["items"]], [(COPY2, ORIG), (COPY3, ORIG)])
        self.assertEqual(plan["files"], 2)
        self.assertNotEqual(plan["token"], remove.plan(self.con, ids)["token"])
        self.assertNotEqual(plan["token"], remove.plan(self.con, ids, {str(ids[0]): ids[1], str(ids[1]): self.id(ORIG)})["token"])
        with self.assertRaises(remove.Changed):            # what was confirmed as a plain Delete is not this
            remove.run(self.con, str(self.archive), ids, remove.plan(self.con, ids)["token"], binned, keep)
        with self.assertRaises(remove.Changed):
            remove.run(self.con, str(self.archive), ids, plan["token"], binned)
        self.assertTrue(self.there(COPY2) and self.there(COPY3))

    def test_the_copies_go_and_their_marks_move_to_the_kept_photo(self):
        library.set_marks(self.con, self.id(COPY2), fav=True)
        library.set_marks(self.con, self.id(COPY3), best=True)
        orig = self.id(ORIG)
        out = self.clear({COPY2: ORIG, COPY3: ORIG})
        self.assertEqual((out["deleted"], out["files"], out["bin"], out["failed"]), (2, 2, 2, []))
        self.assertEqual((self.there(ORIG), self.there(COPY2), self.there(COPY3)), (True, False, False))
        self.assertEqual((self.row(ORIG)["fav"], self.row(ORIG)["best"]), (1, 1))
        self.assertEqual([(r["name"], r["why"], r["kept"]) for r in self.log()],
                         [(COPY2, "duplicate", orig), (COPY3, "duplicate", orig)])
        self.assertEqual(duplicates.exact(self.con)["groups"], [])
        self.assertEqual([(r["name"], r["why"], r["copy_of"]) for r in remove.listing(self.con)],
                         [(COPY3, "duplicate", ORIG), (COPY2, "duplicate", ORIG)])
        self.assertTrue(remove.was_deleted(self.con, self.log()[0]["sha256"]))

    def test_a_look_alike_can_go_either_way(self):
        out = self.clear({ORIG: SMALL})                    # the user's choice, even if it is the bigger one
        self.assertEqual((out["deleted"], self.there(ORIG), self.there(SMALL)), (1, False, True))
        self.assertEqual(self.names(duplicates.similar(self.con)["groups"]), [[COPY2, SMALL]])   # a copy takes its place

    def test_the_last_photo_of_a_group_cannot_go(self):
        a, b, c, clip = self.id(COPY2), self.id(COPY3), self.id(ORIG), self.id(LIVE_CLIP)
        for ids, keep in (([a], {}), ([a], {str(a): a}), ([a], {str(a): 10 ** 9}), ([a], {str(a): clip}),
                          ([a], {str(a): "x"}), ([a], {"x": c}), ([a], {str(a): True}), ([a], []), ([a], "all"),
                          ([a, b], {str(a): b, str(b): a}), ([a, b, c], {str(a): b, str(b): c, str(c): a})):
            self.assertEqual(remove.plan(self.con, ids, keep)["items"], [], keep)
            with self.assertRaises(remove.Changed):
                remove.run(self.con, str(self.archive), ids, remove.plan(self.con, ids, keep)["token"], binned, keep)
        plan = remove.plan(self.con, [a, b], {str(a): b, str(b): c})           # a's keeper is going too: only b goes
        self.assertEqual([i["name"] for i in plan["items"]], [COPY3])
        self.assertTrue(all(self.there(n) for n in (ORIG, COPY2, COPY3)))
        self.assertEqual(self.log(), [])

    def test_nothing_goes_when_the_kept_photo_is_not_on_the_drive(self):
        (self.archive / MAY / ORIG).unlink()               # it went missing after the search
        out = self.clear({COPY2: ORIG})
        self.assertEqual((out["deleted"], out["failed"], self.there(COPY2)), (0, [COPY2], True))
        self.assertEqual(self.log(), [])

    def test_a_copy_that_cannot_be_removed_stays_listed(self):
        library.set_marks(self.con, self.id(COPY2), fav=True)
        out = self.clear({COPY2: ORIG}, remover=refuses)
        self.assertEqual((out["deleted"], out["failed"]), (0, [COPY2]))
        self.assertEqual((self.row(ORIG)["fav"], self.row(COPY2)["missing"]), (0, 0))
        self.assertEqual(duplicates.exact(self.con)["extra"], 2)


class SecondDrive(DupCase):
    def setUp(self):
        super().setUp()
        self.find()
        self.mirror = self.tmp / "Second" / "Foto"
        self.mirror.mkdir(parents=True)
        self.assertTrue(self.copy()["ok"])

    def copy(self, remover=binned):
        return mirror.run_copy(self.db, str(self.archive), str(self.mirror), {"done": 0}, threading.Event(), remover)

    def on_mirror(self, name):
        return (self.mirror / MAY / name).is_file()

    def states(self):
        return {r["name"]: r["mirror"] for r in self.log()}

    def test_the_copy_is_removed_once_the_kept_photo_is_there(self):
        self.clear({COPY2: ORIG, COPY3: ORIG})
        self.assertTrue(self.on_mirror(COPY2) and self.on_mirror(COPY3))       # until the next backup
        out = self.copy()
        self.assertEqual((out["ok"], out["removed"], out["extra"]), (True, 2, 0))
        self.assertEqual((self.on_mirror(ORIG), self.on_mirror(COPY2), self.on_mirror(COPY3)), (True, False, False))
        self.assertEqual(self.states(), {COPY2: "removed", COPY3: "removed"})

    def test_it_waits_for_the_kept_photo_to_be_copied(self):
        (self.mirror / MAY / ORIG).unlink()                # the second drive does not have the kept photo
        self.clear({COPY2: ORIG})
        self.assertEqual(remove.sweep(self.con, str(self.archive), str(self.mirror), binned), 0)
        self.assertEqual((self.on_mirror(COPY2), self.states(), remove.pending(self.con)), (True, {COPY2: None}, 1))
        out = self.copy()                                  # brings the kept photo, then removes the copy
        self.assertEqual((out["ok"], out["copied"], out["removed"]), (True, 1, 1))
        self.assertEqual((self.on_mirror(ORIG), self.on_mirror(COPY2)), (True, False))
        self.assertEqual(self.states(), {COPY2: "removed"})

    def test_it_stays_when_the_kept_photo_is_lost(self):
        self.clear({COPY2: ORIG})
        (self.archive / MAY / ORIG).unlink()               # lost outside the app, on both drives
        (self.mirror / MAY / ORIG).unlink()
        self.scan()
        out = self.copy()
        self.assertEqual((out["removed"], self.on_mirror(COPY2)), (0, True))   # the only copy of that picture left
        self.assertEqual(self.states(), {COPY2: "kept"})
        self.assertTrue(any(COPY2 in line and "kept in its place" in line for line in mirror.runs(self.con)[0]["problems"]))

    def test_a_kept_photo_deleted_later_takes_the_copy_with_it(self):
        self.clear({COPY2: ORIG})
        orig = [self.id(ORIG)]
        remove.run(self.con, str(self.archive), orig, remove.plan(self.con, orig)["token"], binned)   # a plain Delete
        out = self.copy()
        self.assertEqual((out["ok"], out["removed"]), (True, 2))
        self.assertFalse(self.on_mirror(ORIG) or self.on_mirror(COPY2))
        self.assertTrue(self.on_mirror(COPY3))


class Routes(DupCase):
    def setUp(self):
        super().setUp()
        settings.save(self.data, {"archive": str(self.archive), "mirror": "", "port": 8000})
        self.app = App(self.data)
        self.app.schedule = lambda on: ""
        self.app.opener = lambda path: None
        self.app.discard = binned                          # never the real Recycle Bin
        self.app.has_bin = lambda path: True
        self.server = make_server(self.app, 0)
        self.base = f"http://127.0.0.1:{self.app.port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.app.dups.cancel()
        self.app.dups.wait(10)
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

    def test_search_and_clear_over_http(self):
        code, first = self.call("/api/duplicates")
        self.assertEqual((code, first["job"]["state"], first["exact"]["total"], first["connected"], first["bin"]),
                         (200, "idle", 0, True, True))
        self.assertEqual((first["waiting"]["copies"], first["looked"], first["max"]), (3, None, remove.MAX_AT_ONCE))
        self.assertEqual(self.call("/api/duplicates/start", {}), (200, {"ok": True}))
        self.app.dups.wait(60)
        found = self.call("/api/duplicates")[1]
        self.assertEqual((found["job"]["state"], found["exact"]["extra"], found["similar"]["total"]), ("done", 2, 1))
        group = found["exact"]["groups"][0]
        keeper = next(m["id"] for m in group if m["keep"])
        drop = [m["id"] for m in group if not m["keep"]]
        keep = {str(i): keeper for i in drop}
        code, plan = self.call("/api/delete/plan", {"ids": drop, "keep": keep})
        self.assertEqual((code, [i["keep"]["name"] for i in plan["items"]]), (200, [ORIG, ORIG]))
        self.assertEqual(self.call("/api/delete", {"ids": drop, "token": plan["token"]})[0], 409)   # not what was confirmed
        self.assertEqual(self.call("/api/delete/plan", {"ids": [keeper] + drop, "keep": {}})[0], 404)
        code, out = self.call("/api/delete", {"ids": drop, "token": plan["token"], "keep": keep})
        self.assertEqual((code, out["ok"], out["deleted"]), (200, True, 2))
        self.assertEqual((self.there(ORIG), self.there(COPY2), self.there(COPY3)), (True, False, False))
        after = self.call("/api/duplicates")[1]
        self.assertEqual((after["exact"]["total"], after["similar"]["total"]), (0, 1))
        ids = [m["id"] for m in after["similar"]["groups"][0]]
        self.assertEqual(self.call("/api/duplicates/skip", {"ids": "all"})[0], 400)
        self.assertEqual(self.call("/api/duplicates/skip", {"ids": ids}), (200, {"ok": True}))
        self.assertEqual(self.call("/api/duplicates")[1]["similar"]["total"], 0)
        gone = self.call("/api/backup")[1]["deleted"]["list"]
        self.assertEqual({(r["why"], r["copy_of"]) for r in gone}, {("duplicate", ORIG)})

    def test_one_drive_job_at_a_time(self):
        self.app.chain = "mirror"                          # a backup is running
        code, out = self.call("/api/duplicates/start", {})
        self.assertEqual((code, out["ok"]), (409, False))
        self.app.chain = ""
        self.app.dups.progress["state"] = "running"        # the search is running
        self.assertTrue(self.app.busy)
        self.assertIn("duplicates", self.app.drive_job())
        self.assertEqual(self.call("/api/scan/start", {})[0], 409)
        self.assertEqual(self.call("/api/delete", {"ids": [self.id(OTHER)], "token": "x"})[0], 409)
        self.app.dups.progress["state"] = "idle"
        self.assertEqual(self.call("/api/duplicates/cancel", {}), (200, {"ok": True}))
        self.app.settings = dict(self.app.settings, archive=str(self.tmp / "unplugged"))
        code, out = self.call("/api/duplicates/start", {})
        self.assertEqual(code, 409)
        self.assertIn("not connected", out["error"])
        self.assertEqual(self.call("/api/duplicates")[1]["connected"], False)

    def test_the_page_script_is_served(self):
        with urllib.request.urlopen(self.base + "/static/duplicates.js", timeout=15) as r:
            self.assertEqual(r.status, 200)
            self.assertIn(b"const Dups", r.read())
        with urllib.request.urlopen(self.base + "/", timeout=15) as r:
            page = r.read()
        self.assertIn(b'id="p-dups"', page)
        self.assertIn(b"/static/duplicates.js", page)


if __name__ == "__main__":
    unittest.main()
