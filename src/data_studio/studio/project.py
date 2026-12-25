"""``<recording>.studio/episodes.jsonl`` next to the recording: where it is cut and what a person said about each piece."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path

RESULTS = ("success", "failure", None)


class Changed(ValueError):
    """Somebody else saved since this page read the file."""


def recordings(root: Path) -> list[str]:
    return sorted(p.relative_to(root).as_posix() for p in root.rglob("*.mcap") if p.is_file())


def resolve(root: Path, name: str) -> Path:
    path = (root / name).resolve()
    if path.suffix != ".mcap" or not path.is_relative_to(root.resolve()) or not path.is_file():
        raise ValueError("no such recording")
    return path


def episodes_file(recording: Path) -> Path:
    return recording.with_suffix(".studio") / "episodes.jsonl"


def read(recording: Path) -> tuple[list[dict], str]:
    """(episodes, revision). The revision goes back with the next save."""
    try:
        raw = episodes_file(recording).read_bytes()
    except FileNotFoundError:
        return [], ""
    return [json.loads(line) for line in raw.decode("utf-8").splitlines() if line.strip()], hashlib.sha256(raw).hexdigest()


def clean(episodes) -> list[dict]:
    rows = []
    for item in episodes:
        start, end = float(item["start"]), float(item["end"])
        if not 0 <= start < end < 9e9:
            raise ValueError("an episode must end after it starts")
        if item.get("result") not in RESULTS:
            raise ValueError("result is success, failure or null")
        rows.append({"start": round(start, 6), "end": round(end, 6), "result": item.get("result"),
                     "reviewed": item.get("reviewed") is True, "task": str(item.get("task") or "").strip()[:500],
                     "cut_by": str(item.get("cut_by") or "person")[:40]})
    rows.sort(key=lambda row: row["start"])
    if any(b["start"] < a["end"] - 1e-6 for a, b in zip(rows, rows[1:])):
        raise ValueError("episodes overlap")
    return rows


def write(recording: Path, episodes, revision: str) -> str:
    rows = clean(episodes)
    if read(recording)[1] != revision:
        raise Changed("changed in another window")
    path = episodes_file(recording)
    path.parent.mkdir(exist_ok=True)
    part = path.with_suffix(".part")
    with part.open("w", encoding="utf-8") as stream:
        stream.writelines(json.dumps(row, ensure_ascii=False) + "\n" for row in rows)
        stream.flush()
        os.fsync(stream.fileno())
    part.replace(path)
    return read(recording)[1]
