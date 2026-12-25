"""Session folders: finding them, listing their images, reading and writing ``labels.jsonl``.

A session is a folder that holds ``session.json`` or ``frames.jsonl`` (a collector's session, see
docs/session-format.md), or simply images — directly, one level down (``<step>/*.jpg``) or two levels down
(``<step>/<camera>/*.jpg``). Image keys are paths relative to the session, with ``/``.
"""
from __future__ import annotations

import json
import os
import re
import shutil
from pathlib import Path

IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png"}
LABELS = "labels.jsonl"
IMPORTED_FROM = "imported_from.txt"  # written into an imported copy: where the original is (used to restore labels)


def natural_key(path: Path):
    stem = path.stem
    return (0, int(stem), "") if stem.isdigit() else (1, 0, stem)


def _images_in(folder: Path) -> list[Path]:
    try:
        return sorted((p for p in folder.iterdir() if p.is_file() and p.suffix.lower() in IMAGE_SUFFIXES), key=natural_key)
    except OSError:
        return []


def _subdirs(folder: Path) -> list[Path]:
    try:
        return sorted(p for p in folder.iterdir() if p.is_dir() and not p.name.startswith("."))
    except OSError:
        return []


def is_auxiliary(camera: str) -> bool:
    """Image folders that are not labeled (depth maps and their previews)."""
    return "depth" in camera.lower()


def iter_images(session: Path, step_order: list[str] | None = None):
    """Yield (key, step, camera) for every labelable image: ``<file>`` (step "."), ``<step>/<file>`` (camera "")
    and ``<step>/<camera>/<file>``. Steps follow ``step_order`` first, then name order."""
    for image in _images_in(session):
        yield image.name, ".", ""
    steps = _subdirs(session)
    if step_order:
        rank = {name: i for i, name in enumerate(step_order)}
        steps.sort(key=lambda p: (rank.get(p.name, len(rank)), p.name))
    for step in steps:
        for image in _images_in(step):
            yield f"{step.name}/{image.name}", step.name, ""
        for camera in _subdirs(step):
            if is_auxiliary(camera.name):
                continue
            for image in _images_in(camera):
                yield f"{step.name}/{camera.name}/{image.name}", step.name, camera.name


def is_session(path: Path) -> bool:
    if not path.is_dir():
        return False
    if (path / "session.json").exists() or (path / "frames.jsonl").exists():
        return True
    if _images_in(path):
        return True
    for step in _subdirs(path):
        if _images_in(step) or any(_images_in(c) for c in _subdirs(step) if not is_auxiliary(c.name)):
            return True
    return False


def session_dirs(root: Path, depth: int = 3, skip: Path | None = None):
    """Top-most session folders under ``root``, up to ``depth`` levels down. ``root`` itself counts only when it
    holds ``session.json`` / ``frames.jsonl`` or images directly (a folder of image folders lists each one)."""
    if (root / "session.json").exists() or (root / "frames.jsonl").exists() or _images_in(root):
        yield root
        return

    def walk(path: Path, level: int):
        for child in _subdirs(path):
            if skip is not None and child.resolve() == skip:
                continue
            if is_session(child):
                yield child
            elif level < depth:
                yield from walk(child, level + 1)

    yield from walk(root, 0)


def resolve_root(text: str | None, default: Path) -> Path:
    """The folder asked for: ``default`` or one below it. The page may not open the rest of the disk."""
    root = Path(text).expanduser() if text else default
    root = (root if root.is_absolute() else Path.cwd() / root).resolve()
    if not root.is_relative_to(default.resolve()):
        raise ValueError(f"not below {default} (--root)")
    return root


def resolve_session(root: Path, text: str | None, import_from: Path | None = None) -> Path:
    if not text:
        raise ValueError("no session path")
    path = Path(text).expanduser()
    if not path.is_absolute():
        candidates = [root / path, Path.cwd() / path, *root.glob(f"*/{path}"), *root.glob(f"*/*/{path}")]
        path = next((c for c in candidates if c.exists()), root / path)
    path = path.resolve()
    if not path.is_relative_to(root.resolve()):
        raise ValueError(f"not a session below {root}")
    if not path.is_dir():
        raise ValueError(f"not a folder: {path}")
    if import_from is not None and path.is_relative_to(import_from):
        raise ValueError(f"this is an original under the import folder: {path} — import a copy and edit that")
    if not is_session(path):
        raise ValueError(f"not a session (no session.json, frames.jsonl or images): {path}")
    return path


def resolve_rel(session: Path, rel: str) -> Path:
    if not rel:
        raise ValueError("no file path")
    candidate = (session / rel).resolve()
    if candidate != session and session not in candidate.parents:
        raise ValueError("paths outside the session are not allowed")
    if not candidate.is_file():
        raise ValueError(f"no such file: {rel}")
    return candidate


def read_labels(path: Path) -> dict:
    labels: dict[str, dict] = {}
    if not path.exists():
        return labels
    try:
        with path.open(encoding="utf-8") as stream:
            for line in stream:
                line = line.strip()
                if not line:
                    continue
                item = json.loads(line)
                image = item.get("image")
                if isinstance(image, str) and image:
                    item["image"] = Path(image).as_posix()
                    labels[item["image"]] = item
    except Exception:
        # A broken file must not take the server down: move it aside and start fresh.
        try:
            path.replace(path.with_suffix(path.suffix + ".broken"))
        except Exception:
            pass
    return labels


def write_labels(path: Path, labels: dict) -> None:
    """Atomic write; the previous file is kept as ``labels.jsonl.bak``."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        try:
            path.with_suffix(path.suffix + ".bak").write_bytes(path.read_bytes())
        except Exception:
            pass
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8") as stream:
        for image in sorted(labels):
            stream.write(json.dumps(labels[image], ensure_ascii=False) + "\n")
    os.replace(tmp, path)


def _read_meta(path: Path) -> dict:
    try:
        meta = json.loads((path / "session.json").read_text(encoding="utf-8"))
        return meta if isinstance(meta, dict) else {}
    except Exception:
        return {}


def session_images(path: Path) -> tuple[list[dict], list[dict], list[str]]:
    """→ (steps, images, cameras) for the UI."""
    steps: list[dict] = []
    meta = _read_meta(path)
    for step in meta.get("steps", []) if isinstance(meta.get("steps"), list) else []:
        if isinstance(step, dict) and isinstance(step.get("dir"), str) and step["dir"]:
            steps.append({"dir": step["dir"], "title": step.get("title", step["dir"]), "count": step.get("count", 0)})
    titles = {s["dir"]: s["title"] for s in steps}
    known = set(titles)
    images, cameras = [], []
    for key, step, camera in iter_images(path, [s["dir"] for s in steps]):
        if step not in known:
            steps.append({"dir": step, "title": path.name if step == "." else step, "count": 0})
            titles[step] = steps[-1]["title"]
            known.add(step)
        if camera not in cameras:
            cameras.append(camera)
        depth = ""
        if camera.endswith("_color"):  # rs_color → rs_depth_vis preview next to it
            name = Path(key).stem + ".jpg"
            preview = path / step / (camera[: -len("_color")] + "_depth_vis") / name
            if preview.is_file():
                depth = f"{step}/{preview.parent.name}/{name}"
        images.append({"key": key, "phase": step, "title": titles[step], "camera": camera,
                       "name": Path(key).name, "depth": depth})
    present = {image["phase"] for image in images}
    return [s for s in steps if s["dir"] in present], images, cameras


def list_sessions(base: Path, skip: Path | None = None) -> list[dict]:
    sessions = []
    for path in session_dirs(base, skip=skip):
        labels = 0
        if (path / LABELS).exists():
            try:
                labels = sum(1 for line in (path / LABELS).read_text(encoding="utf-8").splitlines() if line.strip())
            except Exception:
                labels = 0
        sessions.append({"path": str(path), "name": path.name, "images": sum(1 for _ in iter_images(path)),
                         "labels": labels, "mtime": path.stat().st_mtime})
    sessions.sort(key=lambda item: item["mtime"], reverse=True)
    return sessions


NAME_RE = re.compile(r"[A-Za-z0-9._-]{1,80}")


def import_session(import_from: Path, root: Path, source: str, name: str) -> dict:
    """Copy an original session from ``import_from`` to ``root/<name>`` (refuses to overwrite)."""
    src = Path(source).expanduser().resolve()
    if not (is_session(src) and src.is_relative_to(import_from)):
        raise ValueError(f"not a session under {import_from}: {src}")
    name = (name or src.name).strip()
    if not NAME_RE.fullmatch(name) or name.startswith("."):
        raise ValueError("names may only use letters, digits and . _ -")
    dest = root / name
    if dest.exists():
        raise ValueError(f"already exists: {dest} — pick another name (nothing is overwritten)")
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(src, dest)
    (dest / IMPORTED_FROM).write_text(str(src) + "\n", encoding="utf-8")
    return {"ok": True, "path": str(dest), "name": name}


def source_of(import_from: Path | None, session: Path) -> Path:
    """The original an imported session came from: ``imported_from.txt``, else a same-named session under ``import_from``."""
    marker = session / IMPORTED_FROM
    candidates = [Path(marker.read_text(encoding="utf-8").strip())] if marker.exists() else []
    if import_from is not None:
        candidates += [import_from / session.name, *sorted(import_from.glob(f"*/{session.name}")),
                       *sorted(import_from.glob(f"*/*/{session.name}"))]
    for src in candidates:
        if is_session(src) and (src / LABELS).exists():
            return src
    raise ValueError(f"original session not found for {session.name} (only imported sessions can be restored)")


def restore_labels(import_from: Path | None, session: Path, images: list | None) -> dict:
    """Put the original labels back — for ``images`` or, when None, all of them. Images the original has no label
    for lose theirs. The file before the change stays as ``labels.jsonl.bak``."""
    src = source_of(import_from, session)
    original = read_labels(src / LABELS)
    labels = read_labels(session / LABELS)
    keys = [Path(str(k)).as_posix() for k in images] if images else sorted(set(original) | set(labels))
    for key in keys:
        if key in original:
            labels[key] = original[key]
        else:
            labels.pop(key, None)
    write_labels(session / LABELS, labels)
    return {"ok": True, "restored": len(keys), "source": str(src), "labels": labels}
