"""Phase 3b tests: the copy to the second drive, the two checks, the verdict, the health list, the reminder.

Both "drives" are temporary folders. Windows' task scheduler is never touched: a stand-in takes its place.
"""
import datetime as dt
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
from test_phase3 import FakePhone                          # noqa: E402
from photoatlas import catalog, health, importer, iphone, mirror, reminder, scanner, settings, thumbs   # noqa: E402
from photoatlas.server import App, make_server             # noqa: E402

PHOTO = "2019/2019_11/2019_11_12_143005_canon_Beijing.jpg"


def drive(path, free=500 * 1000 ** 3, total=2000 * 1000 ** 3):
    """What settings.folder_state() gives for a connected drive."""
    return {"path": str(path), "set": True, "connected": True, "free": free, "total": total}


NOT_SET = {"path": "", "set": False, "connected": False, "free": None, "total": None}


@unittest.skipUnless(thumbs.Image is not None, "needs Pillow")
class MirrorCase(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.archive = sample_archive.build(self.tmp / "Foto")
        self.mirror = self.tmp / "Second" / "Foto"
        self.mirror.mkdir(parents=True)
        self.data = self.tmp / "data"
        self.data.mkdir()
        self.db = self.data / "catalog.sqlite"
        self.files = sorted(rel for rel, *_ in scanner.walk(str(self.archive), threading.Event()))

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def copy(self):
        return mirror.run_copy(self.db, str(self.archive), str(self.mirror), {"done": 0}, threading.Event())

    def deep(self):
        return mirror.run_deep(self.db, str(self.archive), str(self.mirror), {"done": 0}, threading.Event())

    def on_mirror(self):
        return sorted(rel for rel, *_ in scanner.walk(str(self.mirror), threading.Event()))

    def one(self, sql, *args):
        con = catalog.connect(self.db)
        try:
            row = con.execute(sql, args).fetchone()
            return dict(row) if row else None
        finally:
            con.close()

    def state(self, second=None):
        """-> (verdict code, facts) as the Backup page would see them."""
        con = catalog.connect(self.db)
        try:
            f = health.facts(con)
        finally:
            con.close()
        return health.verdict(f, drive(self.archive), second or drive(self.mirror))["code"], f


class Copy(MirrorCase):
    def test_the_second_drive_is_brought_up_to_date(self):
        out = self.copy()
        self.assertEqual((out["status"], out["ok"], out["copied"], out["checked"]),
                         ("done", True, len(self.files), len(self.files)))
        self.assertEqual((out["missing"], out["different"], out["extra"], out["failed"]), (0, 0, 0, 0))
        self.assertEqual(self.on_mirror(), self.files)
        for rel in self.files:
            a, m = self.archive / rel, self.mirror / rel
            self.assertEqual(a.read_bytes(), m.read_bytes(), rel)
            self.assertEqual(int(a.stat().st_mtime), int(m.stat().st_mtime), rel)
        self.assertFalse((self.mirror / "_incoming").exists())             # the import's work folder stays behind
        self.assertTrue((self.mirror / "_photoatlas" / "catalog.sqlite").exists())
        again = self.copy()
        self.assertEqual((again["ok"], again["copied"]), (True, 0))

    def test_nothing_on_the_second_drive_is_replaced_or_deleted(self):
        self.copy()
        (self.mirror / PHOTO).write_bytes(b"something else")                # test data: the copies now differ
        (self.mirror / "2019" / "only_here.jpg").write_bytes(b"extra")
        sample_archive.jpeg(self.archive / "2022" / "2022_01" / "2022_01_01_100000_canon.jpg",
                            dt.datetime(2022, 1, 1, 10))
        out = self.copy()
        self.assertEqual((out["ok"], out["copied"], out["different"], out["extra"], out["missing"]),
                         (False, 1, 1, 1, 0))
        self.assertEqual((self.mirror / PHOTO).read_bytes(), b"something else")
        self.assertEqual((self.mirror / "2019" / "only_here.jpg").read_bytes(), b"extra")
        self.assertTrue(any(PHOTO in p and "different sizes" in p for p in self.one(
            "SELECT problems FROM mirror_runs ORDER BY id DESC")["problems"].split('", "')))

    def test_half_copied_files_are_cleared_and_never_left(self):
        left = self.mirror / "2019" / "2019_11" / ("x.jpg" + mirror.PART)
        left.parent.mkdir(parents=True)
        left.write_bytes(b"half")
        out = self.copy()
        self.assertTrue(out["ok"])
        self.assertFalse(left.exists())
        self.assertEqual([p for p in self.mirror.rglob("*" + mirror.PART)], [])

    def test_a_failed_copy_is_reported_and_tried_again(self):
        real = shutil.copyfile

        def flaky(src, dst):
            if "IMG_0002" in str(src):
                raise OSError("read error")
            return real(src, dst)
        mirror.shutil.copyfile = flaky
        try:
            out = self.copy()
        finally:
            mirror.shutil.copyfile = real
        self.assertEqual((out["status"], out["ok"], out["failed"], out["missing"]), ("done", False, 1, 1))
        self.assertEqual([p for p in self.mirror.rglob("*" + mirror.PART)], [])
        out = self.copy()
        self.assertEqual((out["ok"], out["copied"]), (True, 1))

    def test_a_full_second_drive_stops_the_copy(self):
        real = shutil.disk_usage
        mirror.shutil.disk_usage = lambda path: type(real(path))(10 ** 9, 10 ** 9, 1000)
        try:
            out = self.copy()
        finally:
            mirror.shutil.disk_usage = real
        self.assertEqual((out["status"], out["copied"]), ("error", 0))
        self.assertIn("full", out["message"])

    def test_drives_must_be_there(self):
        out = mirror.run_copy(self.db, str(self.archive), "", {"done": 0}, threading.Event())
        self.assertIn("No second drive", out["message"])
        out = mirror.run_copy(self.db, str(self.archive), str(self.tmp / "gone"), {"done": 0}, threading.Event())
        self.assertIn("second drive is not connected", out["message"])
        out = mirror.run_copy(self.db, str(self.tmp / "gone"), str(self.mirror), {"done": 0}, threading.Event())
        self.assertIn("main drive is not connected", out["message"])

    def test_stop(self):
        stop = threading.Event()
        stop.set()
        out = mirror.run_copy(self.db, str(self.archive), str(self.mirror), {"done": 0}, stop)
        self.assertEqual((out["status"], out["copied"], out["ok"]), ("cancelled", 0, False))


class Deep(MirrorCase):
    def test_identical_copies_pass_and_are_remembered(self):
        self.copy()
        out = self.deep()
        self.assertEqual((out["status"], out["ok"], out["checked"], out["different"], out["missing"]),
                         ("done", True, len(self.files), 0, 0))
        row = self.one("SELECT COUNT(*) n, SUM(verified IS NOT NULL) v, SUM(length(sha256) = 64) s FROM files")
        self.assertEqual((row["n"], row["v"], row["s"]), (len(self.files),) * 3)

    def test_a_damaged_copy_is_found_and_named(self):
        self.copy()
        self.deep()                                                # fingerprints are now known
        good = (self.archive / PHOTO).read_bytes()
        stamp = (self.archive / PHOTO).stat().st_mtime
        (self.mirror / PHOTO).write_bytes(good[:-1] + bytes([good[-1] ^ 1]))       # same size, one bit flipped
        out = self.deep()
        self.assertEqual((out["ok"], out["different"]), (False, 1))
        self.assertIn(f"{PHOTO}: the copy on the second drive is damaged", self.one(
            "SELECT problems FROM mirror_runs ORDER BY id DESC")["problems"])
        self.assertIsNone(self.one("SELECT verified FROM files WHERE relpath = ?", PHOTO)["verified"])
        self.assertTrue(self.copy()["ok"])                         # same size: only the deep check can see it
        (self.mirror / PHOTO).write_bytes(good)
        (self.archive / PHOTO).write_bytes(good[:-1] + bytes([good[-1] ^ 1]))      # test data: now the other side
        os.utime(self.archive / PHOTO, (stamp, stamp))
        out = self.deep()
        self.assertIn("the copy on the main drive is damaged", self.one(
            "SELECT problems FROM mirror_runs ORDER BY id DESC")["problems"])

    def test_files_not_copied_yet_are_counted(self):
        out = self.deep()
        self.assertEqual((out["ok"], out["missing"], out["checked"]), (False, len(self.files), 0))

    def test_stop_keeps_what_was_checked(self):
        self.copy()
        stop, progress = threading.Event(), {"done": 0}
        real = mirror.sha256_file

        def slow(path):
            if progress.get("stage") == "deep" and progress["done"] >= 3:
                stop.set()
            return real(path)
        mirror.sha256_file = slow
        try:
            out = mirror.run_deep(self.db, str(self.archive), str(self.mirror), progress, stop)
        finally:
            mirror.sha256_file = real
        self.assertEqual(out["status"], "cancelled")
        done = self.one("SELECT SUM(verified IS NOT NULL) v FROM files")["v"]
        self.assertTrue(3 <= done < len(self.files), done)
        self.assertEqual(self.deep()["checked"], len(self.files))  # the next run does them all, the rest first


class Verdict(MirrorCase):
    def phone_import(self):
        card = self.tmp / "card" / "DCIM" / "100APPLE"
        n = len(list(card.glob("*.JPG"))) if card.exists() else 0
        sample_archive.jpeg(card / f"IMG_{n:04d}.JPG", dt.datetime(2024, 3, 5, 10, n, 0), None, "Apple", "iPhone 13 Pro",
                            colour=(n * 20, 9, 9))
        phone = FakePhone(self.tmp / "card")

        async def connect():
            return phone, None
        return importer.run(self.db, str(self.archive), iphone.PhoneSource(connect=connect), {}, threading.Event())

    def test_safe_only_after_copy_and_check(self):
        scanner.scan(self.db, str(self.archive), {"done": 0, "total": 0}, threading.Event())
        self.assertEqual(self.state(NOT_SET)[0], "single")
        self.assertEqual(self.state()[0], "pending")               # a second drive, nothing copied yet
        self.assertTrue(self.copy()["ok"])
        self.assertEqual(self.state()[0], "match")                 # both drives match, no iPhone backup yet
        self.assertEqual(self.phone_import()["new"], 1)
        self.assertEqual(self.state()[0], "pending")               # new photos, the second drive is behind
        self.assertTrue(self.copy()["ok"])
        code, f = self.state()
        self.assertEqual(code, "safe")
        text = health.verdict(f, drive(self.archive), drive(self.mirror))
        self.assertEqual(text["title"], "Safe to clear Google Photos")
        self.assertEqual(self.state({"path": "E:\\Photos", "set": True, "connected": False, "free": None,
                                     "total": None})[0], "safe")   # the second drive may be unplugged afterwards

        async def no_phone():
            raise OSError("no phone")
        out = importer.run(self.db, str(self.archive), iphone.PhoneSource(connect=no_phone), {}, threading.Event())
        self.assertEqual(out["status"], "error")
        self.assertTrue(self.copy()["ok"])
        code, f = self.state()
        self.assertEqual(code, "phone")                            # a backup that did not finish is never "safe"
        self.assertEqual(health.checks(f, drive(self.archive), drive(self.mirror))[0]["level"], "warn")
        self.assertEqual(self.phone_import()["new"], 1)
        self.assertEqual(self.state()[0], "pending")
        self.assertTrue(self.copy()["ok"])
        self.assertEqual(self.state()[0], "safe")
        self.assertEqual(self.phone_import()["new"], 1)
        (self.mirror / PHOTO).write_bytes(b"something else")       # test data: the copies now differ
        self.assertFalse(self.copy()["ok"])
        code, f = self.state()
        self.assertEqual(code, "problem")
        self.assertIn("1 file not the same on both drives", health.verdict(f, drive(self.archive), drive(self.mirror))["text"])

    def test_files_found_by_a_scan_make_the_second_drive_behind(self):
        self.copy()
        self.assertEqual(self.state()[0], "match")                 # the copy looks through the drive itself first
        scanner.scan(self.db, str(self.archive), {"done": 0, "total": 0}, threading.Event())
        self.assertEqual(self.state()[0], "match")                 # a scan that finds nothing new changes nothing
        sample_archive.jpeg(self.archive / "2022" / "2022_01" / "new.jpg", dt.datetime(2022, 1, 1, 10))
        scanner.scan(self.db, str(self.archive), {"done": 0, "total": 0}, threading.Event())
        self.assertEqual(self.state()[0], "pending")

    def test_health_list(self):
        now = dt.datetime(2026, 12, 6, 12, 0)
        iso = lambda days: (now - dt.timedelta(days=days)).isoformat(timespec="seconds")
        f = {"iphone": {"finished": iso(40)}, "copy": {"finished": iso(2)}, "copy_good": True, "pending": False,
             "deep": None, "files": 200, "deep_files": 0}
        got = health.checks(f, drive("D:"), drive("E:", free=3 * 1000 ** 3), 30, now)
        self.assertEqual([(c["level"], c["text"]) for c in got], [
            ("warn", "iPhone backed up 40 days ago."),
            ("ok", "Second drive up to date, checked 2 days ago."),
            ("none", "The two copies have never been compared byte for byte."),
            ("ok", "Main drive: 500 GB free."),
            ("warn", "Second drive: 3.0 GB free, almost full.")])
        f.update(iphone=None, copy=None, copy_good=False, pending=True)
        got = health.checks(f, drive("D:"), NOT_SET, 30, now)
        self.assertEqual([c["level"] for c in got], ["none", "warn", "ok"])
        self.assertIn("one place only", got[1]["text"])
        self.assertEqual(health.overdue({"iphone": {"finished": iso(40)}}, 30, now),
                         "Your iPhone was last backed up 40 days ago.")
        self.assertIsNone(health.overdue({"iphone": {"finished": iso(30)}}, 30, now))
        self.assertIn("not been backed up", health.overdue({"iphone": None}, 30, now))


@unittest.skipUnless(os.name == "nt", "the reminder is a Windows scheduled task")
class Reminder(MirrorCase):
    def test_the_task_is_added_and_removed_through_one_script(self):
        calls = []
        self.assertEqual(reminder.schedule(True, run=lambda script, env: calls.append((script, env)) or ""), "")
        self.assertEqual(reminder.schedule(False, run=lambda script, env: calls.append((script, env)) or ""), "")
        (on, env), (off, _) = calls
        self.assertIn("Register-ScheduledTask", on)
        self.assertIn("--remind", on)
        self.assertIn("Unregister-ScheduledTask", off)
        self.assertNotIn("Register-ScheduledTask -", off)
        self.assertEqual(env["PA_TASK"], "Photo Atlas reminder")
        self.assertTrue(env["PA_TARGET"].lower().endswith(".exe"))
        self.assertNotRegex(on + off, r"(?i)runlevel|highest|-User\b|password")     # the user's own task, no admin
        self.assertIn("Access is denied", reminder.schedule(True, run=lambda script, env: "Access is denied"))

    def test_when_a_reminder_is_due(self):
        now = dt.datetime.now()
        settings.save(self.data, {"archive": str(self.archive), "mirror": "", "port": 8000, "remind": False,
                                  "remind_days": 30})
        self.assertIsNone(reminder.due(self.data, now))            # switched off
        settings.save(self.data, {"archive": str(self.archive), "mirror": "", "port": 8000, "remind": True,
                                  "remind_days": 30})
        self.assertIn("not been backed up", reminder.due(self.data, now))
        asked, opened = [], []
        shown = reminder.run(self.data, ask=lambda text: asked.append(text) or True,
                             open_app=lambda: opened.append(1), now=now)
        self.assertEqual((shown, len(asked), opened), (True, 1, [1]))
        self.assertIn("Open Photo Atlas now?", asked[0])
        self.assertFalse(reminder.run(self.data, ask=asked.append, open_app=lambda: opened.append(1),
                                      now=now + dt.timedelta(days=1)))             # not again the next day
        self.assertTrue(reminder.run(self.data, ask=lambda text: False, open_app=lambda: opened.append(1),
                                     now=now + dt.timedelta(days=4)))              # No: the app is not opened
        self.assertEqual(opened, [1])


class Routes(MirrorCase):
    def setUp(self):
        super().setUp()
        settings.save(self.data, {"archive": str(self.archive), "mirror": str(self.mirror), "port": 8000})
        self.app = App(self.data)
        self.scheduled = []
        self.app.schedule = lambda on: self.scheduled.append(on) or ""
        self.server = make_server(self.app, 0)
        self.base = f"http://127.0.0.1:{self.app.port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.wait()
        self.server.shutdown()
        self.server.server_close()
        super().tearDown()

    def wait(self):
        for _ in range(600):
            if not (self.app.chain or self.app.imports.running or self.app.mirror.running):
                return
            time.sleep(0.05)
        self.fail("the job did not finish")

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

    def test_copy_and_checks_over_http(self):
        first = self.call("/api/backup")[1]
        self.assertEqual((first["verdict"]["code"], first["mirror_runs"], first["chain"]), ("pending", [], ""))
        self.assertEqual(self.call("/api/mirror/start", {"kind": "sideways"})[0], 400)
        self.assertEqual(self.call("/api/mirror/start", {"kind": "copy"}), (200, {"ok": True}))
        self.wait()
        after = self.call("/api/backup")[1]
        self.assertEqual((after["mirror_job"]["state"], after["mirror_job"]["result"]["ok"]), ("done", True))
        self.assertEqual((after["mirror_runs"][0]["kind"], after["mirror_runs"][0]["copied"]), ("copy", len(self.files)))
        self.assertEqual(self.call("/api/mirror/start", {"kind": "deep"})[0], 200)
        self.wait()
        after = self.call("/api/backup")[1]
        self.assertEqual((after["mirror_runs"][0]["kind"], after["mirror_runs"][0]["checked"]), ("deep", len(self.files)))
        self.assertEqual(self.call("/api/status")[1]["health"]["verdict"]["level"], after["verdict"]["level"])

    def test_back_up_now_runs_both_steps(self):
        sample_archive.jpeg(self.tmp / "card" / "DCIM" / "100APPLE" / "IMG_0001.JPG", dt.datetime(2024, 3, 5, 10, 20, 30),
                            None, "Apple", "iPhone 13 Pro")
        phone = FakePhone(self.tmp / "card")

        async def connect():
            return phone, None
        self.app.phone = lambda: iphone.PhoneSource(connect=connect)
        self.app.phone_ready = lambda: True
        self.assertEqual(self.call("/api/backup/start", {}), (200, {"ok": True, "steps": ["iphone", "mirror"]}))
        self.wait()
        after = self.call("/api/backup")[1]
        self.assertEqual((after["job"]["result"]["new"], after["mirror_job"]["result"]["ok"]), (1, True))
        self.assertEqual((after["verdict"]["code"], after["verdict"]["title"]), ("safe", "Safe to clear Google Photos"))
        self.assertTrue((self.mirror / "2024" / "2024_03" / "2024_03_05_102030_iphone13pro.jpg").exists())
        self.assertEqual(self.call("/api/backup/cancel", {})[0], 200)

    def test_nothing_to_back_up_with(self):
        self.app.settings["mirror"] = ""
        self.app.phone_ready = lambda: False
        code, out = self.call("/api/backup/start", {})
        self.assertEqual(code, 409)
        self.assertIn("nothing to do", out["error"])
        self.assertEqual(self.call("/api/mirror/start", {"kind": "copy"})[0], 409)

    def test_the_reminder_switch(self):
        body = {"archive": str(self.archive), "mirror": str(self.mirror), "port": 8000, "remind": True, "remind_days": 14}
        code, out = self.call("/api/settings", body)
        self.assertEqual((code, out["settings"]["remind"], out["settings"]["remind_days"], out["warning"], self.scheduled),
                         (200, True, 14, "", [True]))
        self.call("/api/settings", body)                           # saved again unchanged: Windows is left alone
        self.assertEqual(self.scheduled, [True])
        self.call("/api/settings", dict(body, remind=False))
        self.assertEqual(self.scheduled, [True, False])
        self.app.schedule = lambda on: "The reminder could not be switched on (Access is denied)."
        code, out = self.call("/api/settings", body)
        self.assertEqual((code, out["settings"]["remind"]), (200, False))          # the switch stays off
        self.assertIn("Access is denied", out["warning"])
        self.assertEqual(self.call("/api/settings", dict(body, remind_days=0))[0], 400)


if __name__ == "__main__":
    unittest.main()
