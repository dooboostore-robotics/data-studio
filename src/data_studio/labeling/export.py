"""Session labels (``<session>/labels.jsonl``) → a dataset ``<out>/{train,val,test}/labels.jsonl``.

- Only images a person reviewed (``source`` ≠ ``auto``) by default; ``include_auto`` adds unreviewed drafts.
- Split by step (the first folder of the image key), not by image: images in one step are nearly identical, so a
  per-image split would let val/test copy train. Steps are counted in name order within each session:
  ``index % 10 == 8`` → val, ``== 9`` → test, the rest train. A flat folder of images is split per image.
- ``image`` is written as an absolute path; object fields are copied as they are. Labels whose image file is gone
  are dropped.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

SPLITS = ("train", "val", "test")


def split_of(step_index: int) -> str:
    return {8: "val", 9: "test"}.get(step_index % 10, "train")


def export(sessions, out: Path, include_auto: bool = False) -> dict:
    rows = {split: [] for split in SPLITS}
    for session in sessions:
        session = Path(session).resolve()
        path = session / "labels.jsonl"
        labels = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()] if path.exists() else []
        steps = sorted({row["image"].split("/", 1)[0] for row in labels})
        for row in labels:
            if row.get("source") == "auto" and not include_auto:
                continue
            if not (session / row["image"]).is_file():
                continue
            split = split_of(steps.index(row["image"].split("/", 1)[0]))
            rows[split].append({**row, "image": str(session / row["image"])})
    out = Path(out)
    for split, items in rows.items():
        (out / split).mkdir(parents=True, exist_ok=True)
        with (out / split / "labels.jsonl").open("w", encoding="utf-8") as stream:
            for item in items:
                stream.write(json.dumps(item, ensure_ascii=False) + "\n")
    return {split: len(items) for split, items in rows.items()}


def class_counts(out: Path) -> dict[str, int]:
    """Visible boxes per class over all splits of an exported dataset."""
    counts: dict[str, int] = {}
    for split in SPLITS:
        path = Path(out) / split / "labels.jsonl"
        for line in path.read_text(encoding="utf-8").splitlines() if path.exists() else []:
            for obj in json.loads(line).get("objects", []):
                if obj.get("visible", True):
                    counts[obj["variant"]] = counts.get(obj["variant"], 0) + 1
    return counts


NAME_RE = re.compile(r"[A-Za-z0-9._-]{1,40}")


def next_name(datasets: Path) -> str:
    taken = {p.name for p in datasets.iterdir()} if datasets.is_dir() else set()
    number = 1
    while f"v{number}" in taken:
        number += 1
    return f"v{number}"


def export_named(sessions: list[Path], datasets: Path, name: str, include_auto: bool, train_command: str = "") -> dict:
    """Export into ``datasets/<name>`` (never overwrites) → counts, boxes per class and the training command."""
    if not NAME_RE.fullmatch(name or "") or name.startswith("."):
        raise ValueError("dataset names may only use letters, digits and . _ - (e.g. v2)")
    out = datasets / name
    if (out / "train" / "labels.jsonl").exists():
        raise ValueError(f"dataset already exists: {out} — pick another name (nothing is overwritten)")
    if not sessions:
        raise ValueError("pick at least one session")
    for session in sessions:
        if not (session / "labels.jsonl").exists():
            raise ValueError(f"session has no labels: {session.name}")
    counts = export(sessions, out, include_auto)
    command = train_command.replace("{data}", str(out)).replace("{name}", name) if train_command else ""
    return {"ok": True, "out": str(out), "counts": counts, "classes": class_counts(out), "command": command}


def main(argv=None):
    import argparse
    parser = argparse.ArgumentParser(prog="data-studio export", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--session", nargs="+", required=True, help="session folders")
    parser.add_argument("--out", type=Path, required=True, help="dataset folder to create")
    parser.add_argument("--all", action="store_true", help="also include unreviewed drafts (source=auto)")
    args = parser.parse_args(argv)
    counts = export(args.session, args.out, args.all)
    print(f"[export] {args.out}: train {counts['train']} · val {counts['val']} · test {counts['test']} images")
    for name, count in sorted(class_counts(args.out).items()):
        print(f"[export]   {name}: {count}")
    if not counts["train"]:
        print("[export] warning: train is empty — were the images saved as reviewed (Enter)? Or pass --all.")
