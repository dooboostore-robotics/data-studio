import json
import tempfile
import unittest
from pathlib import Path

from data_studio.classes import default_prompt, load_classes, match_class
from data_studio.labeling.labels import StaticBox, apply_static_boxes, clamp_box, filter_objects, normalize_objects

CLASSES = ["can/cola_250ml", "can/crushed_cola_250ml", "bottle", "box/cardboard"]


class LoadClasses(unittest.TestCase):
    def write(self, text: str) -> Path:
        folder = Path(tempfile.mkdtemp())
        path = folder / "classes"
        path.write_text(text, encoding="utf-8")
        return path

    def test_json_list(self):
        self.assertEqual(load_classes(self.write(json.dumps(CLASSES))), (CLASSES, {}))

    def test_text_lines(self):
        classes, aliases = load_classes(self.write("# comment\ncan/cola_250ml\n\nbottle\nbottle\n"))
        self.assertEqual(classes, ["can/cola_250ml", "bottle"])
        self.assertEqual(aliases, {})

    def test_json_object_with_aliases(self):
        path = self.write(json.dumps({"classes": CLASSES, "aliases": {"plastic bottle": "bottle"}}))
        self.assertEqual(load_classes(path), (CLASSES, {"plastic bottle": "bottle"}))

    def test_bad_files(self):
        for text in ("[]", "{\"classes\": [1]}", json.dumps({"classes": ["a"], "aliases": {"x": "missing"}})):
            with self.assertRaises(ValueError):
                load_classes(self.write(text))


class MatchClass(unittest.TestCase):
    def test_order(self):
        aliases = {"crushed": "can/crushed_cola_250ml", "aluminum can": "can/cola_250ml"}
        self.assertEqual(match_class("bottle", CLASSES), "bottle")  # exact
        self.assertEqual(match_class("crushed aluminum can", CLASSES, aliases), "can/crushed_cola_250ml")  # alias, file order
        self.assertEqual(match_class("cola 250ml", CLASSES), "can/cola_250ml")  # words of the last part
        self.assertEqual(match_class("Can", CLASSES), "can/cola_250ml")  # category → its first class
        self.assertEqual(match_class("person", CLASSES), "")  # unknown → dropped

    def test_default_prompt(self):
        self.assertEqual(default_prompt(CLASSES), "cola 250ml. crushed cola 250ml. bottle. cardboard.")


class Normalize(unittest.TestCase):
    def test_clamp_box(self):
        self.assertEqual(clamp_box([50, 40, -10, 5], 40, 30), [0.0, 5.0, 40.0, 30.0])  # sorted and clipped
        self.assertIsNone(clamp_box([1, 1, 2, 2], 40, 30))  # too small
        self.assertIsNone(clamp_box([0, 0, "x", 4], 40, 30))
        self.assertIsNone(clamp_box([0, 0, float("nan"), 4], 40, 30))

    def test_objects(self):
        objects = normalize_objects([
            {"variant": "bottle", "bbox": [1, 2, 30, 40], "lying": True, "axis_deg": 135, "score": 0.123456,
             "polygon": [[0, 0], [10, 0], [10, 99]], "direction": "Q", "faces": {"x": 1}},
            {"variant": "unknown", "bbox": [0, 0, 10, 10]},
            {"variant": "bottle", "bbox": [0, 0, 1, 1]},
            "junk",
        ], CLASSES, 32, 32)
        self.assertEqual(len(objects), 2)
        first, second = objects
        self.assertEqual(first["bbox"], [1.0, 2.0, 30.0, 32.0])
        self.assertEqual(first["axis_deg"], -45.0)
        self.assertEqual(first["score"], 0.1235)
        self.assertEqual(first["polygon"], [[0.0, 0.0], [10.0, 0.0], [10.0, 32.0]])
        self.assertNotIn("direction", first)
        self.assertNotIn("faces", first)  # display-only fields are never stored
        self.assertEqual(first["category"], "bottle")
        self.assertEqual((second["variant"], second["category"]), ("can/cola_250ml", "can"))  # unknown → first class

    def test_filter(self):
        objects = [
            {"variant": "box/cardboard", "category": "box", "bbox": [0, 0, 100, 100]},
            {"variant": "bottle", "category": "bottle", "bbox": [10, 10, 30, 30], "source_label": "plastic bottle"},
            {"variant": "can/cola_250ml", "category": "can", "bbox": [60, 60, 70, 70]},
        ]
        self.assertEqual([o["variant"] for o in filter_objects(list(objects), nested=True)], ["bottle", "can/cola_250ml"])
        self.assertEqual([o["variant"] for o in filter_objects(list(objects), exclude="plastic", nested=False)],
                         ["box/cardboard", "can/cola_250ml"])
        self.assertEqual([o["variant"] for o in filter_objects(list(objects), include="can", nested=False)], ["can/cola_250ml"])

    def test_static_box(self):
        static = StaticBox.parse("box/cardboard:0.5,0.5,1,1@/cam/")
        self.assertEqual(static.to_json(), {"label": "box/cardboard", "box": [0.5, 0.5, 1.0, 1.0], "match": "/cam/"})
        drafts = [{"variant": "bottle", "bbox": [60, 70, 90, 100]},  # inside the region, touching its bottom → dropped
                  {"variant": "bottle", "bbox": [0, 0, 20, 20]}]
        out = apply_static_boxes(list(drafts), [static], "a/cam/1.jpg", 100, 100, add=True)
        self.assertEqual([o["bbox"] for o in out], [[0, 0, 20, 20], [50.0, 50.0, 100.0, 100.0]])
        self.assertEqual(apply_static_boxes(list(drafts), [static], "a/other/1.jpg", 100, 100, add=True), drafts)
        for bad in ("nolabel", "x:0,0,1", "x:0.5,0,0.4,1", "x:0,0,2,1"):
            with self.assertRaises(ValueError):
                StaticBox.parse(bad)


if __name__ == "__main__":
    unittest.main()
