"""Class list: loading it from a file and matching drafter labels to it.

A class file is one of:

- a JSON list of class names: ``["can/cola", "bottle", ...]``
- a JSON object: ``{"classes": [...], "aliases": {"plastic bottle": "bottle", ...}}``
- plain text, one class name per line (blank lines and ``#`` comments are ignored)

Class names are free-form. A ``category/name`` form is common: the part before the first ``/`` is stored as
``category`` in the labels. ``aliases`` map words a drafter may produce (a Grounding DINO phrase, a COCO name)
to a class; they are checked in file order as case-insensitive substrings.
"""
from __future__ import annotations

import json
import re
from pathlib import Path


def load_classes(path: str | Path) -> tuple[list[str], dict[str, str]]:
    """Read a class file → (classes, aliases). Raises ValueError on a malformed file."""
    text = Path(path).expanduser().read_text(encoding="utf-8")
    stripped = text.strip()
    aliases: dict = {}
    if stripped.startswith(("[", "{")):
        data = json.loads(stripped)
        if isinstance(data, dict):
            classes = data.get("classes")
            aliases = data.get("aliases") or {}
        else:
            classes = data
    else:
        classes = [line.strip() for line in text.splitlines() if line.strip() and not line.strip().startswith("#")]
    if not isinstance(classes, list) or not classes or not all(isinstance(c, str) and c.strip() for c in classes):
        raise ValueError(f"{path}: the class list must be a non-empty list of names")
    classes = list(dict.fromkeys(c.strip() for c in classes))
    if not isinstance(aliases, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in aliases.items()):
        raise ValueError(f"{path}: \"aliases\" must map words to class names")
    unknown = sorted({v for v in aliases.values() if v not in classes})
    if unknown:
        raise ValueError(f"{path}: aliases point to unknown classes: {', '.join(unknown)}")
    return classes, aliases


def _words(text: str) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", text.lower()))


def match_class(text: str, classes: list[str], aliases: dict[str, str] | None = None) -> str:
    """A drafter's label → one of ``classes``, or "" when nothing fits (the box is then dropped, not guessed).

    Order: exact name · aliases (substring, file order) · same words as the whole name or its last ``/`` part ·
    same words as a category (first class of that category).
    """
    raw = (text or "").strip()
    if raw in classes:
        return raw
    low = raw.lower()
    for word, target in (aliases or {}).items():
        if word.lower() in low and target in classes:
            return target
    words = _words(raw)
    if not words:
        return ""
    for name in classes:
        if words in (_words(name), _words(name.rsplit("/", 1)[-1])):
            return name
    for name in classes:
        if "/" in name and words == _words(name.split("/", 1)[0]):
            return name
    return ""


def default_prompt(classes: list[str]) -> str:
    """Grounding DINO prompt from the last part of each class name ("cup/paper_cup" → "paper cup. ...")."""
    phrases = dict.fromkeys(name.rsplit("/", 1)[-1].replace("_", " ").replace("-", " ").strip() for name in classes)
    return ". ".join(p for p in phrases if p) + "."
