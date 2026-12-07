"""Phase 10 tests: an Android phone (or a camera) on its cable as a source for the import, and the
Favourites / Best photos tabs.

No phone is needed. Most tests use a stand-in for the Windows helper that answers the same commands from
a local folder. One test runs the real helper (PowerShell, Windows only) against a made-up folder that
stands in for "This PC"; it is skipped where that is not possible. Made-up files only.
"""
import datetime as dt
import json
import os
import shutil
import sys
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_archive                                      # noqa: E402
from photoatlas import catalog, health, importer, portable, settings   # noqa: E402
from photoatlas.server import App, make_server             # noqa: E402
from test_phase3 import BASE, ImportCase                   # noqa: E402

PHONE = "Galaxy S23"
WEB = Path(__file__).resolve().parent.parent / "photoatlas" / "web"
PNG = "2024_03_06_080000_android.png"                      # no camera name in the file: named after the source


class FakeHelper:
    """Answers like portable.Helper (the PowerShell helper), from a folder laid out as
    <This PC>/<device>/<storage>/DCIM/..."""

    def __init__(self, pc, unknown_sizes=False, fail=()):
        self.pc, self.unknown, self.fail = Path(pc), unknown_sizes, fail
        self.devices, self.files, self.fetched, self.closed = [], [], [], False

    def ask(self, command, quiet, cancel=None):
        do = command["do"]
        if do == "devices":
            self.devices = sorted(p for p in self.pc.iterdir() if p.is_dir())
            out = []
            for n, device in enumerate(self.devices):
                storages = [s for s in device.iterdir() if s.is_dir()]
                out.append({"n": n, "name": device.name, "storages": len(storages),
                            "photos": any((s / "DCIM").is_dir() for s in storages)})
            yield {"ok": True, "devices": out}
        elif do == "list":
            self.files, device = [], self.devices[command["d"]]
            for path in sorted(device.glob("*/DCIM/**/*")):
                rel = path.relative_to(device)
                if not path.is_file() or any(part.startswith(".") for part in rel.parts):
                    continue
                st = path.stat()
                self.files.append(path)
                yield {"f": [len(self.files) - 1, rel.as_posix(), path.name, -1 if self.unknown else st.st_size,
                             dt.datetime.fromtimestamp(int(st.st_mtime)).isoformat(timespec="seconds")]}
            yield {"ok": True, "count": len(self.files)}
        elif do == "fetch":
            path = self.files[command["n"]]
            if self.fail == "all" or path.name in self.fail:
                yield {"ok": False, "error": "the device did not hand over the file in time"}
                return
            assert not os.listdir(command["to"])           # always an empty folder of its own
            shutil.copyfile(path, Path(command["to"]) / path.name)
            self.fetched.append(path.name)
            yield {"ok": True, "file": path.name, "size": path.stat().st_size}

    def close(self):
        self.closed = True


class AndroidCase(ImportCase):
    """The camera roll of test_phase3, on a made-up Android phone."""

    def setUp(self):
        super().setUp()
        self.pc = self.tmp / "This PC"
        self.camera = self.pc / PHONE / "Internal storage" / "DCIM" / "Camera"
        shutil.copytree(self.card / "DCIM" / "100APPLE", self.camera)
        shutil.copy2(self.camera / "IMG_0002.JPG", self.camera / ".trashed-1700000000-IMG_0007.JPG")   # in the phone's bin
        (self.camera.parent / ".thumbnails").mkdir()
        shutil.copy2(self.camera / "IMG_0002.JPG", self.camera.parent / ".thumbnails" / "1.jpg")
        (self.pc / PHONE / "Internal storage" / "Download").mkdir()
        shutil.copy2(self.camera / "IMG_0002.JPG", self.pc / PHONE / "Internal storage" / "Download" / "saved.jpg")
        self.helpers = []
        self.before = set(self.scratch())                   # what the sample archive itself keeps in _incoming

    def source(self, **how):
        def make():
            self.helpers.append(FakeHelper(self.pc, **how))
            return self.helpers[-1]
        return portable.PortableSource(make)

    def scratch(self):
        incoming = self.archive / importer.INCOMING
        names = sorted(os.listdir(incoming)) if incoming.is_dir() else []
        return [n for n in names if n not in getattr(self, "before", ())]


class AndroidImport(AndroidCase):
    def test_the_camera_folder_is_imported(self):
        out = self.run_import(self.source())
        self.assertEqual((out["status"], out["new"], out["duplicate"], out["ignored"], out["failed"], out["hearts"]),
                         ("done", 5, 1, 1, 0, None))
        self.assertEqual(self.month_files(), [BASE + ".aae", BASE + ".jpg", BASE + ".mov", BASE + "_2.jpg", PNG])
        keys = [r["key"] for r in self.rows("SELECT key FROM import_seen ORDER BY key")]
        self.assertEqual(len(keys), 6)
        self.assertTrue(all(k.startswith(f"android|{PHONE}|Internal storage/DCIM/Camera/IMG_") for k in keys), keys)
        run = self.rows("SELECT source, origin, status FROM imports")[0]
        self.assertEqual(run, {"source": "android", "origin": PHONE, "status": "done"})
        self.assertTrue(self.helpers[-1].closed)
        self.assertEqual(self.scratch(), [])               # no folder of the copy is left behind
        mtime = (self.archive / "2024" / "2024_03" / PNG).stat().st_mtime
        self.assertEqual(int(mtime), int(dt.datetime(2024, 3, 6, 8, 0, 0).timestamp()))    # the phone's file date
        out = self.run_import(self.source())                # nothing is fetched twice
        self.assertEqual((out["new"], out["already"], self.helpers[-1].fetched), (0, 6, []))

    def test_the_memory_card_is_read_too(self):
        card = self.pc / PHONE / "SD card" / "DCIM" / "100ANDRO"
        card.mkdir(parents=True)
        shutil.move(str(self.camera / "IMG_0003.PNG"), str(card / "IMG_0003.PNG"))
        out = self.run_import(self.source())
        self.assertEqual((out["status"], out["new"]), ("done", 5))
        self.assertTrue(self.rows("SELECT 1 FROM import_seen WHERE key LIKE ?", f"android|{PHONE}|SD card/DCIM/%"))

    def test_no_phone_is_explained(self):
        shutil.rmtree(self.pc / PHONE)
        out = self.run_import(self.source())
        self.assertEqual(out["status"], "error")
        self.assertIn("No Android phone was found", out["message"])
        self.assertIn("File transfer", out["message"])
        self.assertTrue(self.helpers[-1].closed)
        with self.assertRaises(portable.NoDevice):
            self.source().check(str(self.archive))
        self.assertEqual(portable.find(lambda: FakeHelper(self.pc)), "")

    def test_a_phone_that_shows_nothing_is_explained(self):
        shutil.rmtree(self.pc / PHONE / "Internal storage")            # locked, or "Charging only"
        with self.assertRaises(importer.ImportProblem) as locked:
            self.source().check(str(self.archive))
        self.assertNotIsInstance(locked.exception, portable.NoDevice)
        self.assertIn("Unlock the phone", str(locked.exception))
        (self.pc / PHONE / "Internal storage" / "Music").mkdir(parents=True)
        with self.assertRaises(importer.ImportProblem) as empty:
            self.source().check(str(self.archive))
        self.assertIn("no camera folder", str(empty.exception))

    def test_two_phones_are_not_guessed_between(self):
        shutil.copytree(self.pc / PHONE, self.pc / "Pixel 8")
        with self.assertRaises(importer.ImportProblem) as both:
            self.source().check(str(self.archive))
        self.assertIn("Galaxy S23, Pixel 8", str(both.exception))
        with self.assertRaises(importer.ImportProblem):
            portable.find(lambda: FakeHelper(self.pc))
        (self.pc / "Printer").mkdir()                       # a device without photos does not count
        shutil.rmtree(self.pc / "Pixel 8")
        self.assertEqual(portable.find(lambda: FakeHelper(self.pc)), PHONE)

    def test_a_phone_that_does_not_say_the_sizes(self):
        out = self.run_import(self.source(unknown_sizes=True))
        self.assertEqual((out["status"], out["new"], out["duplicate"], out["failed"]), ("done", 5, 1, 0))
        self.assertEqual(out["bytes"], sum((self.archive / "2024" / "2024_03" / n).stat().st_size
                                           for n in self.month_files()))
        out = self.run_import(self.source(unknown_sizes=True))
        self.assertEqual((out["new"], out["already"]), (0, 6))

    def test_a_file_that_does_not_arrive_is_tried_again(self):
        out = self.run_import(self.source(fail=("IMG_0002.JPG",)))
        self.assertEqual((out["status"], out["new"], out["failed"]), ("done", 4, 1))
        self.assertEqual(self.scratch(), [])
        out = self.run_import(self.source())
        self.assertEqual((out["new"], out["failed"]), (1, 0))
        self.assertIn(BASE + "_2.jpg", self.month_files())

    def test_a_phone_that_stops_answering_ends_the_run(self):
        for n in range(8):                                  # enough single photos to give up on
            shutil.copy2(self.camera / "IMG_0002.JPG", self.camera / f"IMG_01{n:02d}.JPG")
        out = self.run_import(self.source(fail="all"))
        self.assertEqual((out["status"], out["new"]), ("error", 0))
        self.assertIn(f"{PHONE} stopped answering", out["message"])
        self.assertTrue(self.helpers[-1].closed)
        self.assertEqual(self.month_files(), [])

    def test_leftovers_of_a_cut_off_run_are_cleared(self):
        left = self.archive / importer.INCOMING / (portable.SCRATCH + "123-4")
        left.mkdir(parents=True)
        (left / "IMG_half.jpg").write_bytes(b"half a photo")
        keep = self.archive / importer.INCOMING / "my own folder"
        keep.mkdir()
        self.run_import(self.source())
        self.assertEqual(self.scratch(), ["my own folder"])            # only the app's own folders go

    def test_dates_from_the_helper(self):
        when = dt.datetime(2024, 5, 6, 12, 30, 0)
        self.assertEqual(portable._epoch("2024-05-06T12:30:00"), int(when.timestamp()))
        self.assertEqual((portable._epoch(""), portable._epoch(None), portable._epoch("yesterday")), (0, 0, 0))


class Verdict(AndroidCase):
    def test_an_android_backup_counts_as_the_phones_backup(self):
        self.run_import(self.source())
        con = catalog.connect(self.db)
        try:
            f = health.facts(con)
            self.assertEqual((f["iphone"]["source"], f["iphone_unfinished"]), ("android", None))
            shutil.rmtree(self.pc / PHONE)                  # the next backup finds no phone and does not finish
            self.run_import(self.source())
            f = health.facts(con)
            self.assertEqual((f["iphone"]["source"], f["iphone_unfinished"]["source"]), ("android", "android"))
        finally:
            con.close()

    def test_the_sentences_name_the_phone(self):
        now = dt.datetime(2026, 6, 30, 12, 0, 0)
        done = {"source": "android", "started": "2026-06-01T10:00:00", "finished": "2026-06-01T10:05:00"}
        copy = {"finished": "2026-06-02T09:00:00", "checked": 10, "missing": 0, "different": 0, "failed": 0}
        drive = {"set": True, "connected": True, "total": 10 ** 12, "free": 10 ** 11}
        f = {"iphone": done, "iphone_unfinished": None, "copy": copy, "copy_good": True, "pending": False,
             "deep": None, "files": 10, "deep_files": 0}
        safe = health.verdict(f, drive, drive)
        self.assertEqual((safe["code"], safe["title"]), ("safe", "Safe to clear Google Photos"))
        self.assertIn("from the Android phone up to", safe["text"])
        self.assertIn("Android phone backed up", health.checks(f, drive, drive, 30, now)[0]["text"])
        self.assertEqual(health.overdue(f, 7, now), "Your Android phone was last backed up 29 days ago.")
        late = health.verdict(dict(f, iphone_unfinished=dict(done, started="2026-06-20T08:00:00")), drive, drive)
        self.assertEqual((late["code"], late["title"]), ("phone", "The last Android phone backup did not finish"))
        self.assertIn("Plug in the Android phone", late["text"])
        iphone = health.verdict(dict(f, iphone=dict(done, source="iphone")), drive, drive)     # as before
        self.assertIn("from the iPhone up to", iphone["text"])

    def test_two_kinds_of_phone_must_both_be_complete(self):
        con = catalog.connect(self.db)
        try:
            add = "INSERT INTO imports(started, finished, status, source, origin, failed) VALUES(?, ?, ?, ?, ?, ?)"
            con.execute(add, ("2026-06-01T10:00:00", "2026-06-01T10:05:00", "done", "android", PHONE, 0))
            con.execute(add, ("2026-06-02T10:00:00", "2026-06-02T10:05:00", "done", "iphone", "iPhone", 0))
            con.execute(add, ("2026-06-03T10:00:00", "2026-06-03T10:01:00", "error", "folder", "X", 0))
            f = health.facts(con)
            self.assertEqual((f["iphone"]["source"], f["iphone_unfinished"]), ("iphone", None))
            con.execute(add, ("2026-06-04T10:00:00", "2026-06-04T10:01:00", "cancelled", "android", PHONE, 0))
            f = health.facts(con)
            self.assertEqual((f["iphone"]["source"], f["iphone_unfinished"]["source"]), ("iphone", "android"))
        finally:
            con.close()


class Routes(AndroidCase):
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

    def setUp(self):
        super().setUp()
        settings.save(self.data, {"archive": str(self.archive), "mirror": "", "port": 8000})
        self.app = App(self.data)
        self.app.schedule = lambda on: ""
        self.app.android = self.source
        self.app.android_ready = lambda: True
        self.app.phone_ready = lambda: False
        self.server = make_server(self.app, 0)
        self.base = f"http://127.0.0.1:{self.app.port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.app.imports.wait(30)
        self.server.shutdown()
        self.server.server_close()
        super().tearDown()

    def runs(self):
        return [r["status"] for r in self.rows("SELECT status FROM imports ORDER BY id")]

    def test_android_over_http(self):
        first = self.call("/api/backup")[1]
        self.assertEqual((first["android_ready"], first["android_used"]), (True, False))
        self.assertEqual(self.call("/api/backup/start", {})[0], 409)   # never used: "Back up now" does not look for it
        self.assertEqual(self.helpers, [])
        hidden = self.tmp / "unplugged"
        os.rename(self.pc / PHONE, hidden)
        code, out = self.call("/api/import/start", {"source": "android"})
        self.assertEqual((code, out["ok"]), (400, False))
        self.assertIn("No Android phone was found", out["error"])
        self.assertEqual(self.runs(), [])                   # nothing was started, nothing recorded
        os.rename(hidden, self.pc / PHONE)
        self.assertEqual(self.call("/api/import/start", {"source": "android"}), (200, {"ok": True}))
        self.app.imports.wait(30)
        after = self.call("/api/backup")[1]
        self.assertEqual((after["job"]["state"], after["job"]["source"], after["job"]["origin"],
                          after["job"]["result"]["new"]), ("done", "android", PHONE, 5))
        self.assertEqual((after["runs"][0]["source"], after["runs"][0]["origin"]), ("android", PHONE))
        self.assertTrue(after["android_used"])
        self.assertIn("Android phone backed up today", [c["text"] for c in after["checks"]][0])

    def test_back_up_now_takes_the_android_phone_once_it_was_used(self):
        self.assertEqual(self.call("/api/import/start", {"source": "android"})[0], 200)
        self.app.imports.wait(30)
        shutil.copy2(self.camera / "IMG_0002.JPG", self.camera / "IMG_0200.JPG")       # same picture: a duplicate
        sample = self.camera / "IMG_0300.JPG"
        sample_archive.jpeg(sample,dt.datetime(2024, 4, 1, 9, 0, 0), None, "samsung", "SM-S911B", colour=(10, 90, 200))
        self.assertEqual(self.call("/api/backup/start", {}), (200, {"ok": True, "steps": ["android"]}))
        self.wait_chain()
        self.assertEqual(self.runs(), ["done", "done"])
        last = self.rows("SELECT new, duplicate, already FROM imports ORDER BY id DESC LIMIT 1")[0]
        self.assertEqual(last, {"new": 1, "duplicate": 1, "already": 6})
        os.rename(self.pc / PHONE, self.tmp / "unplugged")             # no phone on the cable today
        self.assertEqual(self.call("/api/backup/start", {})[0], 200)
        self.wait_chain()
        self.assertEqual(self.runs(), ["done", "done"])     # nothing was run, and nothing counts as unfinished
        self.assertTrue(all(h.closed for h in self.helpers))
        self.assertEqual(self.call("/api/backup")[1]["verdict"]["code"], "single")

    def wait_chain(self):
        for _ in range(300):
            if not self.app.chain:
                break
            threading.Event().wait(0.1)
        self.app.imports.wait(30)
        self.assertEqual(self.app.chain, "")

    def test_it_needs_windows(self):
        self.app.android_ready = lambda: False
        code, out = self.call("/api/import/start", {"source": "android"})
        self.assertEqual(code, 400)
        self.assertIn("needs Windows", out["error"])
        self.assertFalse(self.call("/api/backup")[1]["android_ready"])


@unittest.skipUnless(portable.available(), "needs Windows with PowerShell")
class RealHelper(AndroidCase):
    """The real helper (portable.ps1 in PowerShell), reading a made-up folder in place of "This PC"."""

    def real(self):
        return portable.PortableSource(lambda: portable.Helper(root=str(self.pc)))

    def test_the_helper_reads_and_copies(self):
        odd = "Caffè con Zoë.jpg"
        shutil.copy2(self.camera / "IMG_0002.JPG", self.camera / odd)
        source = self.real()
        try:
            try:
                source.check(str(self.archive))
            except importer.ImportProblem as e:
                if "Windows could not look" in str(e):
                    self.skipTest("PowerShell cannot use the Windows shell on this PC")
                raise
            self.assertEqual(source.origin, PHONE)
            source.open()
            items = {i.name: i for i in source.items(threading.Event())}
            self.assertEqual(sorted(items), sorted(os.listdir(self.card / "DCIM" / "100APPLE") + [odd]))   # with extensions
            for name, item in items.items():
                st = (self.camera / name).stat()
                self.assertEqual(item.size, st.st_size, name)
                # For a folder, Windows' shell gives a summer date by today's clock rule (and the other
                # way round), so the time may be an hour off; a phone hands over its own local time.
                self.assertIn(abs(item.mtime - int(st.st_mtime)), (0, 3600), name)
                self.assertTrue(item.key.startswith(f"android|{PHONE}|Internal storage/DCIM/Camera/"), item.key)
            out = self.tmp / "out"
            out.mkdir()
            for name in ("IMG_0001.MOV", odd):
                source.fetch(items[name], out / "pa-0-0.bin")
                self.assertEqual((out / "pa-0-0.bin").read_bytes(), (self.camera / name).read_bytes())
                self.assertEqual(int((out / "pa-0-0.bin").stat().st_mtime), items[name].mtime)
                os.remove(out / "pa-0-0.bin")
            self.assertEqual(os.listdir(out), [])
            self.assertTrue((self.camera / odd).is_file())  # the device is only read
        finally:
            helper = source._helper
            source.close()
        if helper is not None:
            self.assertIsNotNone(helper._proc.wait(10))     # the helper has ended

    def test_a_whole_import_through_the_helper(self):
        source = self.real()
        try:
            source.check(str(self.archive))
        except importer.ImportProblem as e:
            if "Windows could not look" in str(e):
                self.skipTest("PowerShell cannot use the Windows shell on this PC")
            raise
        out = self.run_import(source)
        self.assertEqual((out["status"], out["new"], out["duplicate"], out["ignored"], out["failed"]),
                         ("done", 5, 1, 1, 0))
        files = self.month_files()
        self.assertEqual(files[:4], [BASE + ".aae", BASE + ".jpg", BASE + ".mov", BASE + "_2.jpg"])
        self.assertEqual(len(files), 5)                     # the PNG is named after its file date (see the hour above)
        self.assertRegex(files[4], r"^2024_03_06_0[789]0000_android\.png$")
        self.assertEqual(self.scratch(), [])


class Page(unittest.TestCase):
    def test_the_page_has_the_android_card_and_the_two_tabs(self):
        html = (WEB / "index.html").read_text(encoding="utf-8")
        for needed in ('id="bk-android"', 'data-tab="fav"', 'data-tab="best"', "<summary>From an Android phone</summary>"):
            self.assertIn(needed, html, needed)
        self.assertIn('$("bk-android")', (WEB / "backup.js").read_text(encoding="utf-8"))
        script = (Path(portable.SCRIPT)).read_bytes()
        self.assertTrue(all(b < 128 for b in script))       # the helper is plain ASCII
        for never in (b"Remove-Item", b"MoveHere", b"InvokeVerb", b"Delete(", b"Rename-Item"):
            self.assertNotIn(never, script)                 # it only reads the device


if __name__ == "__main__":
    unittest.main()
