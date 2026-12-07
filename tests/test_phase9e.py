"""Phase 9e tests: the Library sorted by size (biggest files first), and the slideshow's controls on the page.

The slideshow itself runs in the page (library.js) and has no Python side; it was tried in a browser.
Made-up files only."""
import json
import sys
import threading
import unittest
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from photoatlas import library, settings                    # noqa: E402
from photoatlas.server import App, make_server             # noqa: E402
from test_phase7 import CLIP, LIVE, LONG, MONTH, VideoCase   # noqa: E402

LIVE_CLIP = LIVE[:-3] + "mov"
RAW_LEAD = "2019_11_12_143005_canon_Beijing.jpg"           # a JPG with a RAW file of the same name
RAW = "2019_11_12_143005_canon_Beijing.cr2"
NOV = Path("2019") / "2019_11"
WEB = Path(__file__).resolve().parent.parent / "photoatlas" / "web"


class SizeCase(VideoCase):
    def setUp(self):
        super().setUp()
        self.page = library.PAGE
        self.addCleanup(setattr, library, "PAGE", self.page)

    def steps(self, **filters):
        return library.months(self.con, sort="size", **filters)

    def tiles(self, **filters):
        """Every tile, in the order of the steps."""
        out = []
        for step in self.steps(**filters)["months"]:
            out += library.items(self.con, step["month"], sort="size", **filters)
        return out

    def size(self, folder, name):
        return (self.archive / folder / name).stat().st_size


class Biggest(SizeCase):
    def test_the_biggest_files_come_first(self):
        tiles = self.tiles()
        weights = [t["weight"] for t in tiles]
        self.assertEqual(weights, sorted(weights, reverse=True))
        self.assertGreater(weights[0], weights[-1])
        heaviest = self.con.execute(f"SELECT MAX({library.WEIGHT}) FROM files WHERE {library.SHOWN}").fetchone()[0]
        self.assertEqual(weights[0], heaviest)

    def test_every_tile_is_there_once(self):
        by_date = library.months(self.con)
        ids = []
        for month in by_date["months"]:
            ids += [t["id"] for t in library.items(self.con, month["month"])]
        tiles = self.tiles()
        self.assertEqual(sorted(t["id"] for t in tiles), sorted(ids))
        self.assertEqual(len({t["id"] for t in tiles}), len(tiles))
        out = self.steps()
        self.assertEqual(out["total"], by_date["total"])
        self.assertEqual(out["bytes"], sum(t["weight"] for t in tiles))
        self.assertEqual(out["marks"], by_date["marks"])

    def test_a_tile_weighs_its_file_and_what_belongs_to_it(self):
        weight = {t["name"]: t["weight"] for t in self.tiles()}
        self.assertEqual(weight[LIVE], self.size(MONTH, LIVE) + self.size(MONTH, LIVE_CLIP))
        self.assertEqual(weight[RAW_LEAD], self.size(NOV, RAW_LEAD) + self.size(NOV, RAW))
        self.assertEqual(weight[CLIP], self.size(MONTH, CLIP))
        self.assertNotIn(LIVE_CLIP, weight)                # the clip is not a tile of its own
        self.assertNotIn(RAW, weight)
        live = next(t for t in self.tiles() if t["name"] == LIVE)
        self.assertEqual(live["size"], self.size(MONTH, LIVE))      # the file's own size is still there

    def test_the_list_comes_in_steps(self):
        library.PAGE = 3
        out, tiles = self.steps(), self.tiles()
        steps = out["months"]
        self.assertGreater(len(steps), 2)
        self.assertEqual([s["month"] for s in steps], [str(i) for i in range(len(steps))])
        self.assertTrue(all(s["n"] == 3 for s in steps[:-1]))
        self.assertTrue(1 <= steps[-1]["n"] <= 3)
        self.assertEqual(sum(s["n"] for s in steps), out["total"])
        for i, step in enumerate(steps):                   # a step says how big its first and last tile are
            part = library.items(self.con, step["month"], sort="size")
            self.assertEqual([t["id"] for t in part], [t["id"] for t in tiles[i * 3:i * 3 + 3]])
            self.assertEqual((step["big"], step["small"]), (part[0]["weight"], part[-1]["weight"]))
        for a, b in zip(steps, steps[1:]):
            self.assertGreaterEqual(a["small"], b["big"])

    def test_the_filters_and_the_search_still_apply(self):
        videos = self.tiles(kind="video")
        self.assertTrue(videos)
        self.assertTrue(all(t["kind"] == "video" for t in videos))
        self.assertEqual(self.steps(kind="video")["total"], library.months(self.con, kind="video")["total"])
        self.assertEqual([t["name"] for t in self.tiles(q="2022-06-19")], [LIVE])
        library.set_marks(self.con, self.id(LONG), best=True)
        library.set_marks(self.con, self.id(LIVE), best=True)
        best = self.tiles(mark="best")
        self.assertEqual({t["name"] for t in best}, {LONG, LIVE})
        self.assertGreaterEqual(best[0]["weight"], best[1]["weight"])
        none = self.steps(q="nosuchthinganywhere")
        self.assertEqual((none["months"], none["total"], none["bytes"]), ([], 0, 0))

    def test_a_step_that_does_not_exist_is_empty(self):
        first = library.items(self.con, "0", sort="size")
        for odd in ("", "x", "-1", "1.5", "0 OR 1"):
            self.assertEqual(library.items(self.con, odd, sort="size"), first, odd)
        for far in ("9999", "999999", "99999999999999999999"):
            self.assertIn(library.items(self.con, far, sort="size"), ([], first), far)
        self.assertEqual(library.items(self.con, "9999", sort="size"), [])

    def test_by_date_nothing_changed(self):
        out = library.months(self.con)
        self.assertNotIn("bytes", out)
        self.assertEqual(set(out["months"][0]), {"month", "n"})
        self.assertEqual(library.months(self.con, sort="name"), out)             # an unknown order is the usual one
        tiles = library.items(self.con, str(MONTH.name).replace("_", "-"))
        self.assertTrue(tiles)
        self.assertNotIn("weight", tiles[0])


class Routes(SizeCase):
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
        self.server.shutdown()
        self.server.server_close()
        super().tearDown()

    def get(self, path):
        with urllib.request.urlopen(self.base + path, timeout=15) as r:
            return json.loads(r.read())

    def test_sorted_by_size_over_http(self):
        out = self.get("/api/library/months?sort=size&kind=video")
        self.assertEqual(out["total"], library.months(self.con, kind="video")["total"])
        self.assertEqual(out["months"][0]["month"], "0")
        self.assertGreater(out["bytes"], 0)
        tiles = self.get("/api/library/items?month=0&sort=size&kind=video")["items"]
        self.assertEqual(len(tiles), out["months"][0]["n"])
        self.assertEqual(tiles[0]["weight"], out["months"][0]["big"])
        self.assertEqual(tiles[0]["name"], LONG)           # the 65-second video is the biggest one
        self.assertNotIn("bytes", self.get("/api/library/months"))


class Page(unittest.TestCase):
    """The page has what library.js reaches for, and the Help says how it works."""

    def test_the_controls_are_on_the_page(self):
        html = (WEB / "index.html").read_text(encoding="utf-8")
        script = (WEB / "library.js").read_text(encoding="utf-8")
        for needed in ('id="lib-sort"', 'value="size"', 'id="v-play"', 'id="v-pace"', 'id="v-tip"',
                       "<b>Biggest files first</b>", "<summary>Slideshow</summary>"):
            self.assertIn(needed, html, needed)
        for needed in ('$("lib-sort")', 'el("play")', 'el("pace")', 'el("tip")', "startShow", "endShow"):
            self.assertIn(needed, script, needed)


if __name__ == "__main__":
    unittest.main()
