"""The page is built with Node but kept in the repository: what is kept must be what web/src says. Needs no Node."""
import hashlib
import json
import re
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parents[1]
SOURCE, BUILT = HERE / "web" / "src", HERE / "src" / "data_studio" / "web" / "studio"
FILES = sorted((p.relative_to(SOURCE).as_posix(), p) for p in SOURCE.rglob("*.ts"))


class StudioPageTest(unittest.TestCase):
    def test_built_from_these_sources(self):
        note = json.loads((BUILT / "build.json").read_text())
        source = hashlib.sha256()
        for name, path in FILES:
            source.update(name.encode() + b"\n" + path.read_bytes())
        self.assertEqual(note["source"], source.hexdigest(), "web/src changed: run web/build.sh")
        self.assertEqual(note["bundle"], hashlib.sha256((BUILT / "studio.js").read_bytes()).hexdigest(), "studio.js was not made by web/build.sh")
        self.assertRegex(note["packages"], r"^[0-9a-f]{40}$", "built from a packages checkout with changes")

    def test_features_of_swc_we_do_not_use(self):
        # @state, @applySlot and {{= }} are on their way out, and templates and {{= }} run text as a program
        for name, path in FILES:
            self.assertIsNone(re.search(r"@(state|persistState)\b|\w*Slot\w*\(|<!--\[|\{\{=|\b[aep]::", path.read_text(encoding="utf-8")), name)

            for define in re.findall(r"@elementDefine\([^)]*\)", path.read_text(encoding="utf-8")):
                self.assertIn("window:", define, name)

    def test_general_parts_know_nothing_of_robots(self):
        for name, path in FILES:
            if name.startswith("general/"):
                text = path.read_text(encoding="utf-8")
                self.assertNotRegex(text, r"(?i)\b(bag|topic|episode|success|failure|robot|recording|gripper)s?\b", name)
                self.assertNotRegex(text, r"from '\.\./", name)


if __name__ == "__main__":
    unittest.main()
