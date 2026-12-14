import json
import tempfile
import unittest
from pathlib import Path

from data_studio.labeling.export import class_counts, export, export_named, next_name, split_of


def row(image, source="labeler", variant="bottle"):
    return {"image": image, "width": 4, "height": 4, "source": source,
            "objects": [{"category": variant.split("/")[0], "variant": variant, "bbox": [0, 0, 2, 2], "visible": True}]}


class Export(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp()).resolve()
        self.session = self.tmp / "s"
        rows = []
        for step in range(10):  # 10 steps: index 8 → val, 9 → test
            for frame in range(2):
                key = f"{step:02d}_step/cam/{frame}.jpg"
                (self.session / key).parent.mkdir(parents=True, exist_ok=True)
                (self.session / key).write_bytes(b"x")
                rows.append(row(key, source="auto" if (step, frame) == (0, 1) else "labeler"))
        rows.append(row("00_step/cam/deleted.jpg"))  # its image is gone
        (self.session / "labels.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows))

    def read(self, out, split):
        return [json.loads(line) for line in (out / split / "labels.jsonl").read_text().splitlines()]

    def test_split_by_step(self):
        self.assertEqual([split_of(i) for i in (0, 7, 8, 9, 18, 19)], ["train", "train", "val", "test", "val", "test"])
        out = self.tmp / "ds"
        counts = export([self.session], out)
        self.assertEqual(counts, {"train": 15, "val": 2, "test": 2})  # 8 steps × 2 − 1 unreviewed
        val = self.read(out, "val")
        self.assertTrue(all("/08_step/" in r["image"] for r in val))
        self.assertTrue(all(Path(r["image"]).is_absolute() for r in val))
        self.assertEqual(export([self.session], self.tmp / "all", include_auto=True)["train"], 16)

    def test_named_export(self):
        datasets = self.tmp / "datasets"
        self.assertEqual(next_name(datasets), "v1")
        result = export_named([self.session], datasets, "v1", False, "train --data {data} --run {name}")
        self.assertEqual(result["command"], f"train --data {datasets / 'v1'} --run v1")
        self.assertEqual(result["classes"], {"bottle": 19})
        self.assertEqual(class_counts(datasets / "v1"), {"bottle": 19})
        self.assertEqual(next_name(datasets), "v2")
        with self.assertRaises(ValueError):  # never overwrites
            export_named([self.session], datasets, "v1", False)
        with self.assertRaises(ValueError):
            export_named([self.session], datasets, "../x", False)
        self.assertEqual(export_named([self.session], datasets, "v2", False)["command"], "")

    def test_flat_folder_splits_per_image(self):
        flat = self.tmp / "flat"
        flat.mkdir()
        rows = []
        for i in range(10):
            (flat / f"{i}.jpg").write_bytes(b"x")
            rows.append(row(f"{i}.jpg"))
        (flat / "labels.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows))
        self.assertEqual(export([flat], self.tmp / "flat_ds"), {"train": 8, "val": 1, "test": 1})


if __name__ == "__main__":
    unittest.main()
