"""Phase 6 tests: the Library search and the trips. The archive is synthetic: a home in Pisa, three trips,
a day out and a long stay (sample_archive.build_trips). Nothing touches the network."""
import datetime as dt
import json
import shutil
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_archive                                      # noqa: E402
from photoatlas import catalog, library, places, scanner, settings, thumbs, trips   # noqa: E402
from photoatlas.server import App, make_server             # noqa: E402

P = sample_archive.PLACES
PISA = {"lat": P["Pisa"][0], "lon": P["Pisa"][1], "name": "Pisa, Tuscany, Italy"}
LEICESTER = {"lat": P["Leicester"][0], "lon": P["Leicester"][1], "name": "Leicester, England"}
FULL = {"Pisa": "Pisa, Tuscany, Italy", "Beijing": "Beijing, China", "Kyoto": "Kyoto, Japan",
        "New-York": "New York, United States", "Leicester": "Leicester, England", "Delft": "Delft, Netherlands"}


@unittest.skipUnless(thumbs.Image is not None, "needs Pillow")
class TripsCase(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.archive = sample_archive.build_trips(self.tmp / "Foto")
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

    def look_up(self):
        """What Map > Places does: every label gets its position; one label is marked as not a place."""
        for label, name in FULL.items():
            places.save(self.con, label, "found", P[label][0], P[label][1], name)
        places.set_skip(self.con, "Marco-birthday", True)
        self.con.commit()

    def total(self, q, **kw):
        return library.months(self.con, q=q, **kw)["total"]


class Search(TripsCase):
    def test_dates(self):
        self.assertEqual(self.total(""), 55)
        self.assertEqual(self.total("2024"), 26)
        self.assertEqual(self.total("1999"), 0)
        self.assertEqual(self.total("may 2023"), 11)               # 9 on the trip, 2 at home on the 16th
        self.assertEqual(self.total("maggio 2023"), self.total("may 2023"))
        self.assertEqual(self.total("2023-05"), self.total("may 2023"))
        self.assertEqual(self.total("2023_05_12"), 4)
        self.assertEqual(self.total("2023-5-12"), 4)
        self.assertEqual({m["month"] for m in library.months(self.con, q="august")["months"]}, {"2023-08"})

    def test_names_devices_and_odd_input(self):
        self.assertEqual(self.total("canon"), 6 + 3 + 1)           # home, Beijing and New York shots from the Canon
        self.assertEqual(self.total("CANON beijing"), 3)           # every word must match; case does not matter
        self.assertEqual(self.total("marco birthday"), 1)
        self.assertEqual(self.total("2023_05_12_2000"), 1)         # part of a file name
        self.assertEqual(self.total("2023_05_12x2000"), 0)         # an underscore is an underscore, not "any letter"
        self.assertEqual(self.total("100%"), 0)
        self.assertEqual(self.total("'; DROP TABLE files; --"), 0)
        self.assertEqual(self.total("video"), 0)
        self.assertEqual(self.total("a b c d e f g h i j"), self.total("a b c d e f"))   # six words at most
        self.assertEqual(self.total("beijing", source="canon"), 3)
        items = library.items(self.con, "2023-05", q="beijing")
        self.assertEqual([i["name"][:17] for i in items], ["2023_05_14_100000", "2023_05_12_150000", "2023_05_11_150000"])

    def test_places_are_found_through_the_looked_up_labels(self):
        self.assertEqual(self.total("beijing"), 3)                 # only the files with the name in them
        self.assertEqual(self.total("kyoto"), 0)                   # GPS only, and nothing says where Kyoto is
        self.assertEqual(self.total("china"), 0)
        self.look_up()
        self.assertEqual(self.total("beijing"), 7)                 # plus the four with GPS in Beijing
        self.assertEqual(self.total("kyoto"), 3)
        self.assertEqual(self.total("china"), 7)                   # the full name of the place that was found
        self.assertEqual(self.total("new york"), 3)
        self.assertEqual(self.total("italy 2023"), 12 + 2)         # home days, and the two mornings at home
        self.assertEqual(self.total("japan canon"), 0)


class Trips(TripsCase):
    def titles(self, homes=(PISA,)):
        return [(t["title"], t["start"], t["end"], t["days"], t["n"]) for t in trips.listing(self.con, list(homes))["trips"]]

    def test_no_home_no_trips_but_a_suggestion(self):
        self.look_up()
        out = trips.listing(self.con, [])
        self.assertEqual(out["trips"], [])
        s = out["suggestion"]
        self.assertEqual((s["name"], s["days"]), ("Leicester", 26))            # where most photo days are
        self.assertLess(trips.km(s["lat"], s["lon"], *P["Leicester"]), 5)

    def test_trips_are_found(self):
        self.look_up()
        self.assertEqual(self.titles(), [
            ("Leicester", "2024-01-05", "2024-03-20", 76, 26),
            ("New York", "2023-11-01", "2023-11-02", 2, 2),        # the day at home ends it; one more day is no trip
            ("Kyoto", "2023-08-01", "2023-08-03", 3, 3),
            ("Beijing", "2023-05-10", "2023-05-14", 5, 9)])        # the day without photos is bridged
        by = {t["title"]: t for t in trips.listing(self.con, [PISA])["trips"]}
        self.assertTrue(by["Leicester"]["long"])
        self.assertFalse(by["Beijing"]["long"])
        self.assertEqual(by["Beijing"]["places"], ["Beijing"])     # "Marco birthday" is not a place
        self.assertEqual(by["Beijing"]["away_days"], 4)
        self.assertLess(trips.km(by["Beijing"]["lat"], by["Beijing"]["lon"], *P["Beijing"]), 1)
        cover = self.con.execute("SELECT date FROM files WHERE id = ?", (by["Kyoto"]["cover"]["id"],)).fetchone()
        self.assertEqual(cover["date"][:10], "2023-08-02")
        self.assertEqual(self.titles([PISA, LEICESTER])[0][0], "New York")     # a second home: no trip there

    def test_without_looked_up_places_gps_still_makes_trips(self):
        got = {t[1]: t[0] for t in self.titles()}
        self.assertEqual(got["2023-08-01"], "Trip")                # GPS says it is far away, nothing says what it is called
        self.assertEqual(got["2023-05-10"], "Beijing, Marco birthday")
        self.assertNotIn("2023-11-01", got)                        # the labelled day has no position yet: one away day
        self.assertEqual(self.titles()[-1][3], 3)                  # Beijing: 10 to 12 May; the 14th has no position yet

    def test_rename_and_hide_survive_new_photos(self):
        self.look_up()
        self.assertTrue(trips.rename(self.con, [PISA], "2023-05-10", "  China   with Marco "))
        self.assertTrue(trips.hide(self.con, [PISA], "2023-08-01", True))
        self.assertFalse(trips.rename(self.con, [PISA], "2023-09-09", "Not a trip"))
        sample_archive.jpeg(self.archive / "2023" / "2023_05" / "2023_05_15_090000_iphone13pro.jpg",
                            dt.datetime(2023, 5, 15, 9), P["Beijing"], "Apple", "iPhone 13 Pro")
        sample_archive.jpeg(self.archive / "2023" / "2023_05" / "2023_05_09_090000_iphone13pro.jpg",
                            dt.datetime(2023, 5, 9, 9), P["Beijing"], "Apple", "iPhone 13 Pro")
        self.scan()
        by = {t["start"]: t for t in trips.listing(self.con, [PISA])["trips"]}
        self.assertEqual((by["2023-05-09"]["title"], by["2023-05-09"]["end"], by["2023-05-09"]["renamed"]),
                         ("China with Marco", "2023-05-15", True))
        self.assertTrue(by["2023-08-01"]["hidden"])
        self.assertTrue(trips.hide(self.con, [PISA], "2023-05-09", True))
        self.assertTrue(trips.rename(self.con, [PISA], "2023-05-09", ""))      # back to the automatic title, still hidden
        t = trips.listing(self.con, [PISA])["trips"][-1]
        self.assertEqual((t["title"], t["renamed"], t["hidden"]), ("Beijing", False, True))
        self.assertTrue(trips.hide(self.con, [PISA], "2023-05-09", False))
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM trips").fetchone()[0], 1)   # only Kyoto's note is left

    def test_one_trip(self):
        self.look_up()
        d = trips.detail(self.con, [PISA], "2023-05-10")
        self.assertEqual(len(d["items"]), d["trip"]["n"])
        self.assertEqual([i["date"] for i in d["items"]], sorted(i["date"] for i in d["items"]))
        self.assertEqual(set(d["items"][0]), {"id", "name", "ext", "kind", "date", "label", "mtime", "size", "placed",
                                              "duration", "live", "fav", "best"})
        self.assertEqual(len(d["gps"]), 5)
        self.assertEqual(sorted(p[3] for p in d["gps"]), [0, 1, 1, 1, 1])      # the morning at home is not "away"
        self.assertEqual([(b["label"], b["n"], b["away"]) for b in d["places"]], [("Beijing", 3, 1)])
        self.assertIsNone(trips.detail(self.con, [PISA], "2023-05-11"))
        self.assertIsNone(trips.detail(self.con, [], "2023-05-10"))

    def test_homes_are_checked(self):
        self.assertEqual(settings.clean_homes([{"lat": "43.7", "lon": 10.4, "name": "  Pisa \n Italy "}]),
                         [{"lat": 43.7, "lon": 10.4, "name": "Pisa Italy"}])
        self.assertEqual(settings.clean_homes([]), [])
        for bad in (None, "Pisa", [{"lat": 91, "lon": 0}], [{"lon": 0}], [PISA] * 11, [["43", "10"]]):
            self.assertIsNone(settings.clean_homes(bad), bad)


class Routes(TripsCase):
    def setUp(self):
        super().setUp()
        self.look_up()
        settings.save(self.data, {"archive": str(self.archive), "mirror": "", "port": 8000})
        self.app = App(self.data)
        self.app.schedule = lambda on: ""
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

    def test_search_over_http(self):
        self.assertEqual(self.call("/api/library/months?q=" + urllib.parse.quote("new york"))[1]["total"], 3)
        code, out = self.call("/api/library/items?month=2023-08&q=kyoto")
        self.assertEqual((code, len(out["items"])), (200, 3))
        self.assertEqual(self.call("/api/library/months?q=" + "x" * 500)[0], 200)

    def test_trips_over_http(self):
        first = self.call("/api/trips")[1]
        self.assertEqual((first["homes"], first["trips"], first["suggestion"]["name"]), ([], [], "Leicester"))
        self.assertEqual(self.call("/api/trips/homes", {"homes": [{"lat": 200, "lon": 0}]})[0], 400)
        self.assertEqual(self.call("/api/trips/homes", {"homes": "Pisa"})[0], 400)
        code, out = self.call("/api/trips/homes", {"homes": [PISA]})
        self.assertEqual((code, out["homes"][0]["name"]), (200, "Pisa, Tuscany, Italy"))
        self.assertEqual(settings.load(self.data)["homes"], out["homes"])      # kept for the next start
        listed = self.call("/api/trips")[1]["trips"]
        self.assertEqual([t["title"] for t in listed], ["Leicester", "New York", "Kyoto", "Beijing"])
        code, one = self.call("/api/trips/trip?start=2023-08-01")
        self.assertEqual((code, one["trip"]["title"], len(one["items"]), len(one["gps"])), (200, "Kyoto", 3, 3))
        self.assertEqual(self.call("/api/trips/trip?start=2020-01-01")[0], 404)
        self.assertEqual(self.call("/api/trips/rename", {"start": "2023-08-01", "title": "Temples"}), (200, {"ok": True}))
        self.assertEqual(self.call("/api/trips/hide", {"start": "2023-11-01", "hidden": True}), (200, {"ok": True}))
        self.assertEqual(self.call("/api/trips/hide", {"start": "2020-01-01", "hidden": True})[0], 404)
        by = {t["start"]: t for t in self.call("/api/trips")[1]["trips"]}
        self.assertEqual((by["2023-08-01"]["title"], by["2023-11-01"]["hidden"]), ("Temples", True))

    def test_saving_the_settings_page_keeps_the_homes(self):
        self.call("/api/trips/homes", {"homes": [PISA, LEICESTER]})
        code, out = self.call("/api/settings", {"archive": str(self.archive), "mirror": "", "port": 8000,
                                                "remind": False, "remind_days": 20})
        self.assertEqual((code, len(out["settings"]["homes"]), out["settings"]["remind_days"]), (200, 2, 20))
        self.assertEqual(len(self.call("/api/settings")[1]["homes"]), 2)
        self.assertEqual([t["title"] for t in self.call("/api/trips")[1]["trips"]], ["New York", "Kyoto", "Beijing"])


if __name__ == "__main__":
    unittest.main()
