"""artifacts/web/dist is built with Node but kept in the repository: what is kept must be what src, assets and configs/lang say. Needs no Node."""
import hashlib
import json
import re
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parents[2]
WEB = HERE / "artifacts" / "web"


def files(folder, leave_out=()):
    return sorted((p.relative_to(folder).as_posix(), p) for p in folder.rglob("*") if p.is_file() and p.name not in (".DS_Store", *leave_out))


def digest(found):
    total = hashlib.sha256()
    for name, path in found:
        total.update(name.encode() + b"\n" + path.read_bytes())
    return total.hexdigest()


class BuiltTest(unittest.TestCase):
    def test_built_from_these_sources(self):
        note = json.loads((WEB / "dist" / "build.json").read_text())
        for part, folder in (("src", WEB / "src"), ("assets", WEB / "assets"), ("lang", HERE / "configs" / "lang")):
            self.assertEqual(note[part], digest(files(folder)), f"{folder.relative_to(HERE)} changed: run artifacts/web/build.sh")
        self.assertEqual(note["build"], digest([("build.mjs", WEB / "build.mjs")]), "artifacts/web/build.mjs changed: run artifacts/web/build.sh")
        self.assertEqual(note["dist"], digest(files(WEB / "dist", ["build.json"])), "dist was not made by artifacts/web/build.sh")
        self.assertRegex(note["packages"], r"^[0-9a-f]{40}$", "built from a packages checkout with changes")

    def test_features_of_swc_we_do_not_use(self):
        # @state, @applySlot and {{= }} are on their way out, and templates and {{= }} run text as a program
        for name, path in files(WEB / "src"):
            text = path.read_text(encoding="utf-8")
            self.assertIsNone(re.search(r"@(state|persistState)\b|\w*Slot\w*\(|<!--\[|\{\{=|\b[aep]::", text), name)
            for define in re.findall(r"@elementDefine\([^)]*\)", text):
                self.assertIn("window:", define, name)


if __name__ == "__main__":
    unittest.main()
