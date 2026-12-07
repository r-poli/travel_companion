"""Phase 2b tests: place lookup, the Places review and the Map data. The network is never used:
a stand-in search function answers instead of OpenStreetMap."""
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
from photoatlas import catalog, geocode, places, scanner, settings, thumbs   # noqa: E402
from photoatlas.server import App, make_server             # noqa: E402

KNOWN = {"beijing": (39.9042, 116.4074, "Beijing, China"), "kyoto": (35.0116, 135.7681, "Kyoto, Japan"),
         "pisa": (43.7228, 10.4017, "Pisa, Tuscany, Italy")}


class FakeSearch:
    """Answers like the search service, and remembers what it was asked."""

    def __init__(self, fail=False):
        self.asked, self.fail = [], fail

    def __call__(self, text, limit=5):
        self.asked.append(text)
        if self.fail:
            raise OSError("no internet")
        hit = KNOWN.get(text.lower())
        return [{"lat": hit[0], "lon": hit[1], "name": hit[2]}] if hit else []


@unittest.skipUnless(thumbs.Image is not None, "needs Pillow")
class PlacesCase(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.archive = sample_archive.build(self.tmp / "Foto")
        sample_archive.build_library_extras(self.archive, heic=False)
        month = self.archive / "2013" / "2013_06"
        sample_archive.jpeg(month / "2013_06_16_210000_canon_Pisa---Luminara-2013.jpg")
        sample_archive.jpeg(month / "2013_06_17_100000_canon_Papà.jpg")
        self.data = self.tmp / "data"
        self.data.mkdir()
        self.db = self.data / "catalog.sqlite"
        scanner.scan(self.db, str(self.archive), {"done": 0, "total": 0}, threading.Event())
        self.con = catalog.connect(self.db)

    def tearDown(self):
        self.con.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def states(self):
        return {p["label"]: p["state"] for p in places.listing(self.con)["places"]}

    def run_lookup(self, search):
        job = places.LookupJob(self.db, search)
        self.assertTrue(job.start())
        job.wait(20)
        return job.progress


class Lookup(PlacesCase):
    def test_labels_are_listed_with_counts(self):
        out = places.listing(self.con)
        by = {p["label"]: p for p in out["places"]}
        self.assertEqual(set(by), {"Beijing", "Kyoto", "Pisa", "Pisa---Luminara-2013", "Papà"})
        self.assertEqual((by["Kyoto"]["n"], by["Kyoto"]["without_gps"]), (2, 1))   # one Kyoto photo has its own GPS
        self.assertEqual(out["counts"]["new"], 5)

    def test_only_place_words_are_sent(self):
        search = FakeSearch()
        progress = self.run_lookup(search)
        self.assertEqual((progress["state"], progress["found"], progress["none"]), ("done", 4, 1))
        self.assertEqual(sorted(search.asked), ["Beijing", "Kyoto", "Papà", "Pisa", "Pisa", "Pisa Luminara 2013"])
        for text in search.asked:                          # never a file name, a date or a path
            self.assertNotRegex(text, r"\d{4}_\d{2}|\.jpg|[\\/]")
        states = self.states()
        self.assertEqual(states["Pisa---Luminara-2013"], "found")      # found through its first part
        self.assertEqual(states["Papà"], "none")

    def test_lookup_is_not_repeated(self):
        self.run_lookup(FakeSearch())
        again = FakeSearch()
        self.assertEqual(self.run_lookup(again)["total"], 0)
        self.assertEqual(again.asked, [])

    def test_no_internet_keeps_everything_for_later(self):
        progress = self.run_lookup(FakeSearch(fail=True))
        self.assertEqual(progress["state"], "error")
        self.assertIn("internet", progress["message"])
        self.assertEqual(set(self.states().values()), {"new"})

    def test_query_words(self):
        self.assertEqual(geocode.query_for("New-York"), "New York")
        self.assertEqual(geocode.fallback_query("Pisa---Luminara-2013-e-San-Ranieri"), "Pisa")
        self.assertIsNone(geocode.fallback_query("New-York"))
        self.assertEqual(geocode.search("   "), [])         # nothing to ask: no request is made

    def test_answer_is_cleaned(self):
        rows = [{"lat": "43.8430", "lon": "10.5027", "display_name": "Lucca, Tuscany, Italy"},
                {"lat": "43.8376", "lon": "10.4951", "display_name": "Lucca, Tuscany, Italy"},     # same name again
                {"lat": "north", "lon": "10.5", "display_name": "Broken"},
                {"lat": "143.0", "lon": "10.5", "display_name": "Off the globe"},
                {"lon": "10.5"}]
        self.assertEqual(geocode.parse(rows), [{"lat": 43.843, "lon": 10.5027, "name": "Lucca, Tuscany, Italy"}])
        self.assertEqual(geocode.parse({"error": "busy"}), [])


class Review(PlacesCase):
    def test_correct_skip_and_restore(self):
        self.run_lookup(FakeSearch())
        self.assertTrue(places.set_position(self.con, "Papà", 43.84, 10.50, "Lucca"))
        self.assertEqual(self.states()["Papà"], "fixed")
        self.assertTrue(places.set_skip(self.con, "Papà", True))
        self.assertEqual(self.states()["Papà"], "skip")
        self.assertNotIn("Papà", [b["label"] for b in places.map_points(self.con)["places"]])
        self.assertTrue(places.set_skip(self.con, "Papà", False))
        self.assertEqual(self.states()["Papà"], "new")
        self.assertFalse(places.set_position(self.con, "Papà", 143.0, 10.5))
        self.assertFalse(places.set_position(self.con, "Papà", "north", 10.5))
        self.assertFalse(places.set_position(self.con, "", 43.0, 10.5))

    def test_map_points(self):
        before = places.map_points(self.con)
        self.assertEqual((len(before["gps"]), before["places"]), (4, []))
        self.run_lookup(FakeSearch())
        after = places.map_points(self.con)
        bubbles = {b["label"]: b["n"] for b in after["places"]}
        self.assertEqual(bubbles, {"Kyoto": 1, "Pisa": 1, "Pisa---Luminara-2013": 1})
        # Beijing has no bubble: its only tile carries its own GPS, which always wins
        self.assertEqual(after["total"], len(after["gps"]) + sum(bubbles.values()) + after["without"])

    def test_bubble_photos_and_positions(self):
        self.run_lookup(FakeSearch())
        kyoto = places.items_of_label(self.con, "kyoto")                 # labels match whatever the case
        self.assertEqual([i["name"] for i in kyoto], ["2021_05_04_120000_canon_Kyoto.jpg"])
        ids = {r["name"]: r["id"] for r in self.con.execute("SELECT id, name FROM files")}
        exact = places.position_of(self.con, ids["2021_05_05_120000_canon_Kyoto.jpg"])
        self.assertEqual((exact["approx"], round(exact["lat"], 2)), (False, 35.01))
        by_name = places.position_of(self.con, ids["2021_05_04_120000_canon_Kyoto.jpg"])
        self.assertEqual((by_name["approx"], by_name["lat"]), (True, 35.0116))
        self.assertIsNone(places.position_of(self.con, ids["2021_05_02_090000_canon.cr2"]))
        some = places.items_by_id(self.con, [ids["2021_05_05_120000_canon_Kyoto.jpg"], ids["2021_05_04_120000_canon_Kyoto.jpg"], 999999])
        self.assertEqual([i["date"][:10] for i in some], ["2021-05-05", "2021-05-04"])


class Routes(PlacesCase):
    def setUp(self):
        super().setUp()
        settings.save(self.data, {"archive": str(self.archive), "mirror": "", "port": 8000})
        self.app = App(self.data)
        self.app.search = FakeSearch()
        self.server = make_server(self.app, 0)
        self.base = f"http://127.0.0.1:{self.app.port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.app.lookup.wait(20)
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

    def test_lookup_review_and_map_over_http(self):
        self.assertEqual(self.call("/api/places")[1]["counts"]["new"], 5)
        self.assertEqual(self.call("/api/places/lookup/start", {})[1], {"ok": True})
        self.app.lookup.wait(20)
        out = self.call("/api/places")[1]
        self.assertEqual((out["job"]["state"], out["counts"]["found"], out["counts"]["none"]), ("done", 4, 1))
        self.assertEqual(self.call("/api/places/search?q=Pisa")[1]["results"][0]["name"], "Pisa, Tuscany, Italy")
        self.assertEqual(self.call("/api/places/set", {"label": "Papà", "lat": 43.84, "lon": 10.5, "name": "Lucca"})[0], 200)
        self.assertEqual(self.call("/api/places/set", {"label": "Papà", "lat": 999, "lon": 10.5})[0], 400)
        self.assertEqual(self.call("/api/places/skip", {"label": "Kyoto", "skip": True})[0], 200)
        points = self.call("/api/map/points")[1]
        self.assertEqual(sorted(b["label"] for b in points["places"]), ["Papà", "Pisa", "Pisa---Luminara-2013"])
        first = points["gps"][0][0]
        self.assertEqual(self.call("/api/map/items", {"ids": [first]})[1]["items"][0]["id"], first)
        self.assertEqual(self.call("/api/map/items", {"ids": "all"})[0], 400)
        self.assertEqual(len(self.call("/api/map/place?label=Pap%C3%A0")[1]["items"]), 1)
        self.assertFalse(self.call(f"/api/map/position?id={first}")[1]["position"]["approx"])

    def test_search_without_internet(self):
        self.app.search = FakeSearch(fail=True)
        code, out = self.call("/api/places/search?q=Pisa")
        self.assertEqual(code, 502)
        self.assertIn("internet", out["error"])

    def test_map_files_are_served(self):
        for name in ("map.js", "vendor/leaflet.js", "vendor/leaflet.css", "vendor/leaflet.markercluster.js",
                     "vendor/MarkerCluster.css", "vendor/images/layers.png"):
            with urllib.request.urlopen(f"{self.base}/static/{name}", timeout=15) as r:
                self.assertEqual(r.status, 200, name)


if __name__ == "__main__":
    unittest.main()
