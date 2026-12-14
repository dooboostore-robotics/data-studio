import json
import tempfile
import unittest
from pathlib import Path

from data_studio.labeling.sessions import (import_session, list_sessions, read_labels, resolve_rel, resolve_session,
                                           restore_labels, session_images, write_labels)


def touch(path: Path, data: bytes = b"x") -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


class Sessions(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp()).resolve()
        # A collector session: session.json, <step>/<camera>/<frame>, depth folders next to color.
        self.collected = self.root / "robot" / "session_1"
        (self.collected).mkdir(parents=True)
        (self.collected / "session.json").write_text(json.dumps(
            {"steps": [{"dir": "02_turn", "title": "Turn", "count": 1}, {"dir": "01_forward", "title": "Forward", "count": 2}]}))
        for name in ("0001.jpg", "0002.jpg", "0010.jpg"):
            touch(self.collected / "01_forward" / "rs_color" / name)
        touch(self.collected / "01_forward" / "rs_depth" / "0001.png")
        touch(self.collected / "01_forward" / "rs_depth_vis" / "0001.jpg")
        touch(self.collected / "02_turn" / "pi_color" / "0001.jpg")
        # A plain folder of images, and one with a step level.
        self.flat = self.root / "phone_photos"
        touch(self.flat / "b.png")
        touch(self.flat / "a.jpg")
        touch(self.flat / "notes.txt")
        self.stepped = self.root / "bench"
        touch(self.stepped / "day1" / "1.jpg")

    def test_discovery(self):
        names = sorted(s["name"] for s in list_sessions(self.root))
        self.assertEqual(names, ["bench", "phone_photos", "session_1"])
        counts = {s["name"]: s["images"] for s in list_sessions(self.root)}
        self.assertEqual(counts, {"bench": 1, "phone_photos": 2, "session_1": 4})

    def test_collector_layout(self):
        steps, images, cameras = session_images(self.collected)
        self.assertEqual([s["dir"] for s in steps], ["02_turn", "01_forward"])  # session.json order
        self.assertEqual(cameras, ["pi_color", "rs_color"])  # depth folders are not labeled
        keys = [i["key"] for i in images]
        self.assertEqual(keys, ["02_turn/pi_color/0001.jpg", "01_forward/rs_color/0001.jpg",
                                "01_forward/rs_color/0002.jpg", "01_forward/rs_color/0010.jpg"])  # natural order
        self.assertEqual(images[1]["depth"], "01_forward/rs_depth_vis/0001.jpg")
        self.assertEqual(images[1]["title"], "Forward")

    def test_plain_folders(self):
        steps, images, cameras = session_images(self.flat)
        self.assertEqual([i["key"] for i in images], ["a.jpg", "b.png"])
        self.assertEqual((cameras, steps[0]["dir"], steps[0]["title"]), ([""], ".", "phone_photos"))
        _, images, cameras = session_images(self.stepped)
        self.assertEqual(([i["key"] for i in images], cameras), (["day1/1.jpg"], [""]))
        # --root pointing at a folder of images is itself the session
        self.assertEqual([s["name"] for s in list_sessions(self.flat)], ["phone_photos"])

    def test_resolve(self):
        self.assertEqual(resolve_session(self.root, "phone_photos"), self.flat)
        self.assertEqual(resolve_session(self.root, "session_1"), self.collected)  # found one level down
        with self.assertRaises(ValueError):
            resolve_session(self.root, "robot", import_from=self.root / "robot")
        with self.assertRaises(ValueError):
            resolve_rel(self.flat, "../bench/day1/1.jpg")
        self.assertEqual(resolve_rel(self.flat, "a.jpg"), self.flat / "a.jpg")

    def test_labels_roundtrip_and_restore(self):
        work = self.root / "work"
        work.mkdir()
        write_labels(self.collected / "labels.jsonl", {"01_forward/rs_color/0001.jpg": {"image": "01_forward/rs_color/0001.jpg", "objects": []}})
        copy = Path(import_session(self.root / "robot", work, str(self.collected), "")["path"])
        self.assertEqual(copy, work / "session_1")
        with self.assertRaises(ValueError):  # never overwrites
            import_session(self.root / "robot", work, str(self.collected), "session_1")
        labels = read_labels(copy / "labels.jsonl")
        labels["01_forward/rs_color/0002.jpg"] = {"image": "01_forward/rs_color/0002.jpg", "objects": [1]}
        labels["01_forward/rs_color/0001.jpg"]["objects"] = [2]
        write_labels(copy / "labels.jsonl", labels)
        self.assertTrue((copy / "labels.jsonl.bak").exists())
        restored = restore_labels(None, copy, None)["labels"]
        self.assertEqual(restored, {"01_forward/rs_color/0001.jpg": {"image": "01_forward/rs_color/0001.jpg", "objects": []}})

    def test_broken_labels_are_moved_aside(self):
        path = self.flat / "labels.jsonl"
        path.write_text("{not json\n")
        self.assertEqual(read_labels(path), {})
        self.assertTrue((self.flat / "labels.jsonl.broken").exists())


if __name__ == "__main__":
    unittest.main()
