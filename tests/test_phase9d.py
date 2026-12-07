"""Phase 9d tests: Export for phone (the original files of chosen photos, copied into a folder).

Made-up files only, and every folder is a temporary one."""
import json
import os
import sys
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from photoatlas import export, library, settings          # noqa: E402
from photoatlas.server import App, make_server             # noqa: E402
from test_phase7 import BROKEN, CLIP, LIVE, LONG, MONTH, VideoCase   # noqa: E402

LIVE_CLIP = LIVE[:-3] + "mov"
RAW_LEAD = "2019_11_12_143005_canon_Beijing.jpg"           # a JPG with a RAW file of the same name
RAW = "2019_11_12_143005_canon_Beijing.cr2"
NOV = Path("2019") / "2019_11"


class ExportCase(VideoCase):
    def setUp(self):
        super().setUp()
        self.dest = self.tmp / "For the phone"

    def export(self, *names, mark="", attached=False, cancel=None, dest=None):
        ids = [self.id(n) for n in names] if names else None
        return export.run(self.db, str(self.archive), str(dest or self.dest), {"done": 0, "bytes_done": 0},
                          cancel or threading.Event(), ids, mark, attached)

    def copied(self):
        return sorted(os.listdir(self.dest)) if self.dest.is_dir() else []

    def source(self, name):
        return self.archive / (NOV if name.startswith("2019") else MONTH) / name


class Copying(ExportCase):
    def test_the_original_files_are_copied_byte_for_byte(self):
        out = self.export(LIVE, CLIP)
        self.assertEqual((out["status"], out["photos"], out["files"], out["copied"], out["already"], out["failed_n"]),
                         ("done", 2, 2, 2, 0, 0))
        self.assertEqual(self.copied(), sorted([LIVE, CLIP]))
        for name in (LIVE, CLIP):
            src, dst = self.source(name), self.dest / name
            self.assertEqual(dst.read_bytes(), src.read_bytes())               # not converted, not resized
            self.assertEqual(int(dst.stat().st_mtime), int(src.stat().st_mtime))
        self.assertEqual(out["bytes"], sum(self.source(n).stat().st_size for n in (LIVE, CLIP)))
        self.assertEqual(out["folder"], str(self.dest))
        self.assertTrue(self.source(LIVE).is_file())       # the archive is only read

    def test_what_belongs_to_a_photo_goes_only_when_asked(self):
        ids = [self.id(LIVE), self.id(RAW_LEAD)]
        self.assertEqual(export.plan(self.con, ids)["files"], 2)
        plan = export.plan(self.con, ids, attached=True)
        self.assertEqual((plan["photos"], plan["files"]), (2, 4))
        self.assertEqual(plan["bytes"], sum(self.source(n).stat().st_size for n in (LIVE, LIVE_CLIP, RAW_LEAD, RAW)))
        self.export(LIVE, RAW_LEAD, attached=True)
        self.assertEqual(self.copied(), sorted([LIVE, LIVE_CLIP, RAW_LEAD, RAW]))

    def test_a_mark_exports_every_photo_that_has_it(self):
        library.set_marks(self.con, self.id(LIVE), fav=True)
        library.set_marks(self.con, self.id(LONG), fav=True)
        library.set_marks(self.con, self.id(CLIP), best=True)
        self.assertEqual(export.plan(self.con, mark="fav")["photos"], 2)
        self.assertEqual(export.plan(self.con, [self.id(CLIP)], mark="fav")["photos"], 2)      # the mark is what counts
        out = self.export(mark="fav")
        self.assertEqual((out["status"], out["copied"], self.copied()), ("done", 2, sorted([LIVE, LONG])))
        self.assertEqual(self.export(mark="best")["copied"], 1)
        self.assertEqual(len(self.copied()), 3)

    def test_only_tiles_are_exported(self):
        for ids in ([self.id(LIVE_CLIP)], [10 ** 9], ["1"], [True], [], None, "all", {"id": 1}):
            self.assertEqual(export.plan(self.con, ids), {"photos": 0, "files": 0, "bytes": 0}, ids)
        self.assertEqual(export.plan(self.con, mark="everything")["files"], 0)
        out = export.run(self.db, str(self.archive), str(self.dest), {"done": 0, "bytes_done": 0}, threading.Event(), [])
        self.assertEqual(out["status"], "error")
        self.assertIn("nothing to export", out["message"])
        self.assertFalse(self.dest.exists())               # not even the folder is made
        ids = list(range(1, export.MAX_AT_ONCE + 200))
        self.assertLessEqual(export.plan(self.con, ids)["photos"], export.MAX_AT_ONCE)

    def test_a_second_export_copies_nothing_twice(self):
        self.export(LIVE, CLIP)
        out = self.export(LIVE, CLIP, LONG)
        self.assertEqual((out["copied"], out["already"]), (1, 2))
        self.assertEqual(self.copied(), sorted([LIVE, CLIP, LONG]))

    def test_a_file_in_the_folder_is_never_replaced(self):
        self.dest.mkdir()
        (self.dest / LIVE).write_bytes(b"something else that has this name")
        out = self.export(LIVE)
        self.assertEqual((out["copied"], out["already"]), (1, 0))
        self.assertEqual((self.dest / LIVE).read_bytes(), b"something else that has this name")
        second = LIVE[:-4] + " (2).jpg"
        self.assertEqual(self.copied(), sorted([LIVE, second]))
        self.assertEqual((self.dest / second).read_bytes(), self.source(LIVE).read_bytes())
        self.assertEqual(self.export(LIVE)["already"], 1)  # the copy under the second name is recognised
        self.assertEqual(len(self.copied()), 2)

    def test_a_file_that_is_missing_does_not_stop_the_rest(self):
        self.source(CLIP).unlink()                         # gone since the last scan
        out = self.export(CLIP, LIVE)
        self.assertEqual((out["status"], out["copied"], out["failed_n"], out["failed"]), ("done", 1, 1, [CLIP]))
        self.assertEqual(self.copied(), [LIVE])

    def test_a_stopped_export_leaves_no_half_file(self):
        stop = threading.Event()
        stop.set()
        out = self.export(LIVE, CLIP, cancel=stop)
        self.assertEqual((out["status"], out["copied"]), ("cancelled", 0))
        self.assertEqual(self.copied(), [])
        progress, cancel = {"done": 0, "bytes_done": 0}, threading.Event()
        with self.assertRaises(Exception):                 # stopped in the middle of one file
            cancel.set()
            export._copy(str(self.source(LIVE)), str(self.dest / LIVE), 1, 0, progress, cancel)
        self.assertEqual(self.copied(), [])

    def test_without_the_drive_nothing_is_copied(self):
        out = export.run(self.db, str(self.tmp / "unplugged"), str(self.dest), {"done": 0, "bytes_done": 0},
                         threading.Event(), [self.id(LIVE)])
        self.assertEqual(out["status"], "error")
        self.assertIn("not connected", out["message"])


class Folder(ExportCase):
    def check(self, dest, mirror=""):
        return export.folder(dest, str(self.archive), mirror, self.data)

    def test_the_folder_must_be_one_of_its_own(self):
        mirror = self.tmp / "Second" / "Foto"
        mirror.mkdir(parents=True)
        for bad in ("", None, "For the phone", str(self.archive), str(self.archive / "2019"), str(self.archive.parent),
                    str(self.data), str(self.data / "out"), str(mirror), str(mirror / "x"),
                    str(self.tmp / "no" / "such" / "place")):
            with self.assertRaises(export.ExportProblem, msg=bad):
                self.check(bad, str(mirror))
        (self.tmp / "a file").write_bytes(b"x")
        with self.assertRaises(export.ExportProblem):
            self.check(str(self.tmp / "a file"))
        other = self.tmp / "elsewhere"
        other.mkdir()
        self.assertEqual(self.check(f'  "{other}" '), str(other))
        self.assertEqual(self.check(str(other / "New folder")), str(other / "New folder"))     # one new name is made
        self.assertFalse((other / "New folder").exists())  # checking makes nothing


class Routes(ExportCase):
    def setUp(self):
        super().setUp()
        settings.save(self.data, {"archive": str(self.archive), "mirror": "", "port": 8000})
        self.app = App(self.data)
        self.app.schedule = lambda on: ""
        self.app.opener = lambda path: None
        self.server = make_server(self.app, 0)
        self.base = f"http://127.0.0.1:{self.app.port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.app.exports.cancel()
        self.app.exports.wait(10)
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

    def test_export_over_http(self):
        ids = [self.id(LIVE), self.id(BROKEN)]
        first = self.call("/api/export")[1]
        self.assertEqual((first["job"]["state"], first["folder"], first["connected"], first["max"]),
                         ("idle", "", True, export.MAX_AT_ONCE))
        code, plan = self.call("/api/export/plan", {"ids": ids, "attached": True})
        self.assertEqual((code, plan["ok"], plan["photos"], plan["files"]), (200, True, 2, 3))
        for bad in ("", "Phone", str(self.archive / "out")):
            code, out = self.call("/api/export/start", {"ids": ids, "folder": bad})
            self.assertEqual((code, out["ok"]), (400, False), bad)
        self.assertEqual(self.call("/api/export/start", {"ids": [], "folder": str(self.dest)})[0], 400)
        self.assertEqual(self.call("/api/export/start", {"mark": "best", "folder": str(self.dest)})[0], 400)   # no stars yet
        code, out = self.call("/api/export/start", {"ids": ids, "attached": True, "folder": str(self.dest)})
        self.assertEqual((code, out), (200, {"ok": True, "folder": str(self.dest)}))
        self.app.exports.wait(30)
        job = self.call("/api/export")[1]
        self.assertEqual((job["job"]["state"], job["job"]["result"]["copied"], job["folder"]), ("done", 3, str(self.dest)))
        self.assertEqual(self.copied(), sorted([LIVE, LIVE_CLIP, BROKEN]))
        self.assertEqual(settings.load(self.data)["export"], str(self.dest))   # offered again next time
        code, saved = self.call("/api/settings", {"archive": str(self.archive), "mirror": "", "port": 8000})
        self.assertEqual((code, saved["settings"]["export"]), (200, str(self.dest)))   # the Settings form keeps it
        self.assertEqual(self.call("/api/export/cancel", {}), (200, {"ok": True}))

    def test_one_drive_job_at_a_time(self):
        body = {"ids": [self.id(LIVE)], "folder": str(self.dest)}
        self.app.chain = "mirror"                          # a backup is running
        self.assertEqual(self.call("/api/export/start", body)[0], 409)
        self.app.chain = ""
        self.app.exports.progress["state"] = "running"     # an export is running
        self.assertTrue(self.app.busy)
        self.assertIn("copied for the phone", self.app.drive_job())
        self.assertEqual(self.call("/api/scan/start", {})[0], 409)
        self.assertEqual(self.call("/api/delete", {"ids": [self.id(LIVE)], "token": "x"})[0], 409)
        self.app.exports.progress["state"] = "idle"
        self.app.settings = dict(self.app.settings, archive=str(self.tmp / "unplugged"))
        code, out = self.call("/api/export/start", body)
        self.assertEqual(code, 409)
        self.assertIn("not connected", out["error"])
        self.assertFalse(self.dest.exists())


if __name__ == "__main__":
    unittest.main()
