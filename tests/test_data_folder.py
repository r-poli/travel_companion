"""Where the personal files live: outside the app's own folder, so the code holds nothing personal."""
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from photoatlas import settings                            # noqa: E402
from photoatlas.server import App                          # noqa: E402


class DataFolder(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.app_folder = self.tmp / "app"                 # stands for the folder that holds the code
        self.app_folder.mkdir()
        self.env = {"LOCALAPPDATA": str(self.tmp / "Local"), "PHOTOATLAS_DATA": ""}

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def data_dir(self, **env):
        with mock.patch.dict(os.environ, dict(self.env, **env)), mock.patch.object(settings, "ROOT", self.app_folder):
            return settings.data_dir()

    def test_the_users_own_folder_by_default(self):
        got = self.data_dir()
        self.assertEqual(got, self.tmp / "Local" / "PhotoAtlas")
        self.assertTrue(got.is_dir())
        self.assertFalse((self.app_folder / "data").exists())          # nothing personal next to the code

    def test_an_earlier_setup_next_to_the_app_is_still_used(self):
        old = self.app_folder / "data"
        old.mkdir()
        self.assertEqual(self.data_dir(), self.tmp / "Local" / "PhotoAtlas")   # an empty data folder is not a setup
        (old / "settings.json").write_text("{}", encoding="utf-8")
        self.assertEqual(self.data_dir(), old)

    def test_a_chosen_folder_wins(self):
        chosen = self.tmp / "elsewhere"
        self.assertEqual(self.data_dir(PHOTOATLAS_DATA=str(chosen)), chosen)
        self.assertTrue(chosen.is_dir())

    def test_the_app_says_where_the_data_is(self):
        data = self.tmp / "mine"
        data.mkdir()
        app = App(data)
        self.assertEqual(app.status()["data"], str(data))


class NothingPersonalInTheCode(unittest.TestCase):
    def test_the_git_ignore_list_keeps_personal_files_out(self):
        lines = (Path(__file__).resolve().parent.parent / ".gitignore").read_text(encoding="utf-8").splitlines()
        for needed in ("data/", "_dev/", "legacy/", "*.zip", "CLAUDE.local.md", ".claude/settings.local.json"):
            self.assertIn(needed, lines, needed)


if __name__ == "__main__":
    unittest.main()
