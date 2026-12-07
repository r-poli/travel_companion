"""Phase 9b tests: Delete (one photo or several), what goes with a photo, the second drive, the list.

No test touches the Windows Recycle Bin: wherever a file is taken away, a stand-in does it
(`binned`, `gone`), and the server's `discard` and `has_bin` are replaced."""
import datetime as dt
import json
import os
import shutil
import sqlite3
import sys
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_archive                                      # noqa: E402
from photoatlas import catalog, health, importer, library, mirror, remove, settings, thumbs   # noqa: E402
from photoatlas.server import App, make_server             # noqa: E402
from test_phase3 import BASE, ImportCase                   # noqa: E402
from test_phase7 import CLIP, LIVE, LONG, MONTH, VideoCase  # noqa: E402

LIVE_CLIP = LIVE[:-3] + "mov"
EDIT = LIVE[:-3] + "aae"
T = dt.datetime(2022, 6, 19, 9, 0, 0)


def binned(path):
    """Stands in for the Recycle Bin."""
    os.remove(path)
    return "bin"


def gone(path):
    os.remove(path)
    return "gone"


def refuses(path):
    raise OSError("the drive says no")


class DeleteCase(VideoCase):
    def setUp(self):
        super().setUp()
        sample_archive.other(self.archive / MONTH / EDIT, b"<plist>edit</plist>", T)     # the Live Photo's edit file
        self.scan()

    def there(self, name):
        return (self.archive / MONTH / name).is_file()

    def delete(self, *names, remover=binned):
        ids = [self.id(n) for n in names]
        return remove.run(self.con, str(self.archive), ids, remove.plan(self.con, ids)["token"], remover)

    def log(self):
        return [dict(r) for r in self.con.execute("SELECT * FROM deleted ORDER BY id")]


class Deleting(DeleteCase):
    def test_the_plan_says_what_goes_and_touches_nothing(self):
        plan = remove.plan(self.con, [self.id(LIVE), self.id(CLIP)])
        self.assertEqual([(i["name"], i["kind"], [a["name"] for a in i["attached"]]) for i in plan["items"]],
                         [(CLIP, "video", []), (LIVE, "photo", [LIVE_CLIP, EDIT])])
        sizes = sum((self.archive / MONTH / n).stat().st_size for n in (CLIP, LIVE, LIVE_CLIP, EDIT))
        self.assertEqual((plan["files"], plan["bytes"]), (4, sizes))
        self.assertTrue(all(self.there(n) for n in (CLIP, LIVE, LIVE_CLIP, EDIT)))
        self.assertEqual(self.log(), [])
        self.assertNotEqual(plan["token"], remove.plan(self.con, [self.id(LIVE)])["token"])

    def test_a_photo_goes_with_what_belongs_to_it(self):
        live = self.id(LIVE)
        out = self.delete(LIVE)
        self.assertEqual((out["deleted"], out["files"], out["bin"], out["failed"], out["ids"]), (1, 3, 3, [], [live]))
        self.assertFalse(any(self.there(n) for n in (LIVE, LIVE_CLIP, EDIT)))
        self.assertTrue(self.there(CLIP))
        self.assertNotIn(LIVE, [i["name"] for i in library.items(self.con, "2022-06")])
        self.assertIn(CLIP, [i["name"] for i in library.items(self.con, "2022-06")])
        rows = self.log()
        self.assertEqual([(r["name"], r["how"], r["why"], r["lead"], r["mirror"]) for r in rows],
                         [(LIVE_CLIP, "bin", "delete", live, None), (EDIT, "bin", "delete", live, None),
                          (LIVE, "bin", "delete", None, None)])
        self.assertTrue(all(len(r["sha256"]) == 64 and r["at"] for r in rows))
        self.assertEqual({r["missing"] for r in self.con.execute(
            "SELECT missing FROM files WHERE name IN (?, ?, ?)", (LIVE, LIVE_CLIP, EDIT))}, {remove.GONE})
        listed = remove.listing(self.con)
        self.assertEqual([(r["name"], r["attached"], r["how"], r["back"]) for r in listed], [(LIVE, 2, "bin", 0)])

    def test_nothing_goes_unless_the_list_is_the_one_confirmed(self):
        ids = [self.id(LIVE)]
        token = remove.plan(self.con, ids)["token"]
        for wrong in ("", "0" * 64, remove.plan(self.con, [self.id(CLIP)])["token"]):
            with self.assertRaises(remove.Changed):
                remove.run(self.con, str(self.archive), ids, wrong, binned)
        (self.archive / MONTH / EDIT).unlink()             # the photo lost its edit file since the pop-up was shown
        self.scan()
        with self.assertRaises(remove.Changed):
            remove.run(self.con, str(self.archive), ids, token, binned)
        self.assertTrue(self.there(LIVE) and self.there(LIVE_CLIP))
        self.assertEqual(self.log(), [])

    def test_only_tiles_can_be_deleted(self):
        for ids in ([self.id(LIVE_CLIP)], [10 ** 9], ["1"], [True], [], None, "all", {"id": 1}):
            self.assertEqual(remove.plan(self.con, ids)["items"], [], ids)
            with self.assertRaises(remove.Changed):
                remove.run(self.con, str(self.archive), ids, remove.plan(self.con, ids)["token"], binned)
        self.assertTrue(self.there(LIVE_CLIP))

    def test_a_delete_that_fails_leaves_the_photo(self):
        out = self.delete(CLIP, remover=refuses)
        self.assertEqual((out["deleted"], out["files"], out["failed"]), (0, 0, [CLIP]))
        out = self.delete(CLIP, remover=lambda path: "bin")            # says it did, but the file is still there
        self.assertEqual((out["deleted"], out["failed"]), (0, [CLIP]))
        self.assertTrue(self.there(CLIP))
        self.assertEqual((self.row(CLIP)["missing"], self.log()), (0, []))
        out = self.delete(CLIP, LONG, remover=lambda path: refuses(path) if path.endswith(CLIP) else gone(path))
        self.assertEqual((out["deleted"], out["bin"], out["failed"]), (1, 0, [CLIP]))   # the other one still goes
        self.assertEqual((self.there(CLIP), self.there(LONG)), (True, False))

    def test_an_edit_file_stays_while_another_photo_of_that_name_does(self):
        stem = "2022_06_21_100000_canon"
        sample_archive.jpeg(self.archive / MONTH / f"{stem}.jpg", dt.datetime(2022, 6, 21, 10))
        sample_archive.jpeg(self.archive / MONTH / f"{stem}.png", dt.datetime(2022, 6, 21, 10), fmt="PNG")
        sample_archive.other(self.archive / MONTH / f"{stem}.aae", b"<plist/>")
        self.scan()
        self.assertEqual(self.delete(f"{stem}.jpg")["files"], 1)
        self.assertTrue(self.there(f"{stem}.aae") and self.there(f"{stem}.png"))
        self.assertEqual(self.delete(f"{stem}.png")["files"], 2)
        self.assertFalse(self.there(f"{stem}.aae"))

    def test_a_scan_does_not_count_it_as_lost_and_a_restored_photo_is_back(self):
        kept = {n: ((self.archive / MONTH / n).read_bytes(), (self.archive / MONTH / n).stat().st_mtime)
                for n in (LIVE, LIVE_CLIP, EDIT)}
        self.delete(LIVE)
        self.scan()
        self.assertEqual(catalog.summary(self.con)["missing"], 0)      # deleted on purpose is not "missing"
        self.assertEqual(self.row(LIVE)["missing"], remove.GONE)
        self.assertEqual(remove.pending(self.con), 3)
        for name, (data, mtime) in kept.items():                       # put back from the Recycle Bin
            (self.archive / MONTH / name).write_bytes(data)
            os.utime(self.archive / MONTH / name, (mtime, mtime))
        self.scan()
        item = next(i for i in library.items(self.con, "2022-06") if i["name"] == LIVE)
        self.assertEqual((item["live"], self.row(EDIT)["missing"]), (1, 0))
        self.assertEqual(remove.pending(self.con), 0)
        self.assertEqual(remove.listing(self.con)[0]["back"], 1)

    def test_the_recycle_bin_question_never_fails(self):
        self.assertIn(remove.has_bin(str(self.archive)), (True, False))
        self.assertIn(remove.has_bin("no such drive or folder"), (True, False))

    def test_an_older_catalog_gets_the_list(self):
        self.con.close()
        raw = sqlite3.connect(self.db)                     # what phase 9a left behind
        raw.execute("DROP TABLE deleted")
        keep = ", ".join(r[1] for r in raw.execute("PRAGMA table_info(mirror_runs)") if r[1] != "removed")
        raw.execute("ALTER TABLE mirror_runs RENAME TO newer")
        raw.execute(f"CREATE TABLE mirror_runs AS SELECT {keep} FROM newer")
        raw.execute("DROP TABLE newer")
        raw.execute("UPDATE meta SET value = '8' WHERE key = 'schema_version'")
        raw.commit()
        raw.close()
        self.con = catalog.connect(self.db)
        self.assertEqual(catalog.get_meta(self.con, "schema_version"), str(catalog.SCHEMA_VERSION))
        self.assertEqual(self.delete(CLIP)["deleted"], 1)
        self.con.execute("INSERT INTO mirror_runs(kind, removed) VALUES('copy', 1)")


class SecondDrive(DeleteCase):
    def setUp(self):
        super().setUp()
        self.mirror = self.tmp / "Second" / "Foto"
        self.mirror.mkdir(parents=True)
        self.assertTrue(self.copy()["ok"])

    def copy(self, remover=binned):
        return mirror.run_copy(self.db, str(self.archive), str(self.mirror), {"done": 0}, threading.Event(), remover)

    def on_mirror(self, name):
        return (self.mirror / MONTH / name).is_file()

    def states(self):
        return {r["name"]: r["mirror"] for r in self.log()}

    def test_the_next_copy_removes_it_there_too(self):
        self.delete(LIVE)
        self.assertTrue(all(self.on_mirror(n) for n in (LIVE, LIVE_CLIP, EDIT)))       # until the next backup
        self.assertEqual(remove.pending(self.con), 3)
        out = self.copy()
        self.assertEqual((out["ok"], out["removed"], out["copied"], out["extra"], out["missing"]), (True, 3, 0, 0, 0))
        self.assertFalse(any(self.on_mirror(n) for n in (LIVE, LIVE_CLIP, EDIT)))
        self.assertTrue(self.on_mirror(CLIP))
        self.assertEqual(self.states(), {LIVE: "removed", LIVE_CLIP: "removed", EDIT: "removed"})
        self.assertEqual((remove.pending(self.con), mirror.runs(self.con)[0]["removed"]), (0, 3))
        self.assertEqual(self.copy()["removed"], 0)
        facts = health.facts(self.con)
        verdict = health.verdict(facts, settings.folder_state(str(self.archive)), settings.folder_state(str(self.mirror)))
        self.assertEqual(verdict["code"], "match")

    def test_only_the_file_that_was_deleted_is_removed(self):
        self.delete(LIVE, CLIP)
        (self.mirror / MONTH / CLIP).write_bytes(b"another file that took this name")
        (self.mirror / MONTH / EDIT).unlink()              # it never was on the second drive
        out = self.copy()
        self.assertEqual((out["removed"], out["ok"]), (2, True))
        self.assertTrue(self.on_mirror(CLIP))
        self.assertEqual(self.states(), {LIVE: "removed", LIVE_CLIP: "removed", EDIT: "absent", CLIP: "kept"})
        self.assertTrue(any(CLIP in line for line in mirror.runs(self.con)[0]["problems"]))

    def test_a_restored_photo_keeps_its_copy(self):
        data, mtime = (self.archive / MONTH / CLIP).read_bytes(), (self.archive / MONTH / CLIP).stat().st_mtime
        self.delete(CLIP)
        (self.archive / MONTH / CLIP).write_bytes(data)
        os.utime(self.archive / MONTH / CLIP, (mtime, mtime))
        out = self.copy()
        self.assertEqual((out["removed"], out["ok"]), (0, True))
        self.assertTrue(self.on_mirror(CLIP))
        self.assertEqual(self.states(), {CLIP: "restored"})
        self.assertFalse(remove.was_deleted(self.con, self.log()[0]["sha256"]))

    def test_a_file_that_cannot_be_removed_is_tried_again(self):
        self.delete(CLIP)
        out = self.copy(remover=refuses)
        self.assertEqual((out["removed"], out["ok"], self.on_mirror(CLIP)), (0, True, True))
        self.assertEqual((self.states(), remove.pending(self.con)), ({CLIP: None}, 1))
        self.assertEqual(self.copy()["removed"], 1)
        self.assertFalse(self.on_mirror(CLIP))

    def test_nothing_outside_the_two_folders_is_touched(self):
        outside = self.tmp / "Second" / "keep.txt"         # next to the mirror folder, not in it
        outside.write_bytes(b"x")
        self.con.execute("INSERT INTO deleted(file_id, relpath, name, size) VALUES(0, '../keep.txt', 'keep.txt', 1)")
        self.con.commit()
        self.assertEqual(self.copy()["removed"], 0)
        self.assertTrue(outside.is_file())
        self.assertEqual(self.states()["keep.txt"], "kept")


class NotAgain(ImportCase):
    def test_a_deleted_photo_is_not_imported_again(self):
        self.assertEqual(self.run_import()["new"], 5)
        con = catalog.connect(self.db)
        shot = con.execute("SELECT id FROM files WHERE relpath = ?", (f"2024/2024_03/{BASE}.jpg",)).fetchone()["id"]
        out = remove.run(con, str(self.archive), [shot], remove.plan(con, [shot])["token"], binned)
        con.close()
        self.assertEqual((out["deleted"], out["files"]), (1, 3))       # the photo, its clip and its edit file
        self.assertEqual(self.month_files(), [BASE + "_2.jpg", "2024_03_06_080000_unknown.png"])
        out = self.run_import()                                        # the same card again
        self.assertEqual((out["new"], out["already"], out["deleted"]), (0, 6, 0))
        again = self.tmp / "card-copy"                                 # the same photos from somewhere else
        shutil.copytree(self.card, again)
        out = importer.run(self.db, str(self.archive), importer.FolderSource(str(again)), {}, threading.Event())
        self.assertEqual((out["status"], out["new"], out["deleted"], out["duplicate"]), ("done", 0, 3, 3))
        self.assertEqual(self.month_files(), [BASE + "_2.jpg", "2024_03_06_080000_unknown.png"])
        self.assertEqual([n for n in os.listdir(self.archive / "_incoming") if n.startswith(importer.TEMP_PREFIX)], [])


class Routes(DeleteCase):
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

    def test_deleting_over_http(self):
        live = self.id(LIVE)
        picture = thumbs.cache_path(self.data, self.row(LIVE))
        picture.parent.mkdir(parents=True)
        picture.write_bytes(b"small picture")
        code, plan = self.call("/api/delete/plan", {"ids": [live]})
        self.assertEqual((code, plan["ok"], plan["bin"], plan["connected"], plan["mirror"], plan["files"]),
                         (200, True, True, True, False, 3))
        self.assertEqual(self.call("/api/delete", {"ids": [live], "token": "wrong"})[0], 409)
        self.assertEqual(self.call("/api/delete", {"ids": [live]})[0], 409)
        self.assertTrue(self.there(LIVE) and picture.is_file())
        code, out = self.call("/api/delete", {"ids": [live], "token": plan["token"]})
        self.assertEqual((code, out["ok"], out["deleted"], out["files"], out["bin"], out["ids"]), (200, True, 1, 3, 3, [live]))
        self.assertFalse(self.there(LIVE) or self.there(LIVE_CLIP) or picture.exists())
        names = [i["name"] for i in self.call("/api/library/items?month=2022-06")[1]["items"]]
        self.assertNotIn(LIVE, names)
        self.assertEqual(self.call("/api/delete/plan", {"ids": [live]})[0], 404)
        self.assertEqual(self.call("/api/delete/plan", {"ids": "all"})[0], 404)
        gone_list = self.call("/api/backup")[1]["deleted"]
        self.assertEqual((gone_list["waiting"], [r["name"] for r in gone_list["list"]]), (0, [LIVE]))   # no second drive set
        self.assertEqual(self.call("/api/status")[1]["library"]["missing"], 0)
        self.assertFalse(self.app.deleting)

    def test_delete_is_refused_while_the_drive_is_busy_or_away(self):
        clip = self.id(CLIP)
        token = self.call("/api/delete/plan", {"ids": [clip]})[1]["token"]
        self.app.chain = "mirror"                          # a backup is running
        self.assertEqual(self.call("/api/delete", {"ids": [clip], "token": token})[0], 409)
        self.app.chain = ""
        self.app.deleting = True
        self.assertIn("deleted", self.app.drive_job())
        self.assertEqual(self.call("/api/scan/start", {})[0], 409)
        self.app.deleting = False
        self.app.settings = dict(self.app.settings, archive=str(self.tmp / "unplugged"))
        code, plan = self.call("/api/delete/plan", {"ids": [clip]})
        self.assertEqual((code, plan["connected"], plan["bin"]), (200, False, False))
        code, out = self.call("/api/delete", {"ids": [clip], "token": token})
        self.assertEqual(code, 409)
        self.assertIn("not connected", out["error"])
        self.assertTrue(self.there(CLIP))

    def test_marks_for_several_photos_at_once(self):
        ids = [self.id(LIVE), self.id(CLIP), self.id(LIVE_CLIP), 10 ** 9, "x"]
        self.assertEqual(self.call("/api/library/mark", {"ids": ids, "best": True}), (200, {"ok": True, "changed": 2}))
        self.assertEqual(self.call("/api/library/months?mark=best")[1]["total"], 2)
        self.assertEqual(self.call("/api/library/mark", {"ids": ids[:1], "best": False, "fav": True})[1]["changed"], 1)
        self.assertEqual(self.call("/api/library/months")[1]["marks"], {"fav": 1, "best": 1})


if __name__ == "__main__":
    unittest.main()
