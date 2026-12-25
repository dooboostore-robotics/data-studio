"""What the labeler page asks: sessions, their labels, drafts, the export. A model drafts boxes, a person corrects them and marks them reviewed.

- Opens session folders under ``root`` (docs/session-format.md) and stores ``<session>/labels.jsonl``.
- Drafters: Grounding DINO · YOLO · an HTTP detection server; SAM2 / SAM refines a box into a mask (tighter box, outline,
  lying / long axis). Models are loaded on first use; CUDA → MPS → CPU.
"""
from __future__ import annotations

import json
import mimetypes
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

from data_studio.drafters.grounding_dino import GroundingDinoDrafter
from data_studio.drafters.http import HttpDrafter
from data_studio.drafters.sam import SamRefiner
from data_studio.drafters.yolo import YoloDrafter
from data_studio.labeling import export as dataset_export
from data_studio.labeling.labels import StaticBox, apply_static_boxes, attach_faces, filter_objects, iou, normalize_objects
from data_studio.labeling.sessions import (LABELS, import_session, list_sessions, read_labels, resolve_rel,
                                           resolve_root, resolve_session, restore_labels, session_images,
                                           write_labels)


@dataclass
class Config:
    root: Path
    classes: list[str]
    aliases: dict[str, str] = field(default_factory=dict)
    datasets: Path = Path("datasets")
    import_from: Path | None = None
    prompt: str = ""
    include: str = ""
    exclude: str = ""
    static_boxes: list[StaticBox] = field(default_factory=list)
    add_static_boxes: bool = True
    train_command: str = ""


class Drafters:
    def __init__(self, yolo_model: str = "yolo11n.pt", detect_url: str = "", sam: SamRefiner | None = None):
        self.dino = GroundingDinoDrafter()
        self.yolo = YoloDrafter(yolo_model)
        self.http = HttpDrafter(detect_url)
        self.sam = sam or SamRefiner()

    def health(self) -> dict:
        return {"grounding-dino": self.dino.health(), "yolo": self.yolo.health(), "http": self.http.health(),
                "sam": self.sam.health()}


def carry_over(objects: list[dict], previous: list) -> None:
    """Fields the UI does not edit (direction, 3D pose) come from the previously saved box at the same place (IoU ≥ 0.5)."""
    for obj in objects:
        best_iou, best = 0.0, None
        for prev in previous:
            if isinstance(prev, dict) and prev.get("bbox"):
                value = iou(obj["bbox"], prev["bbox"])
                if value > best_iou:
                    best_iou, best = value, prev
        if best is None or best_iou < 0.5:
            continue
        for name in ("direction", "world", "yaw", "roll", "camera_xyz"):
            if name not in obj and name in best:
                obj[name] = best[name]
        if obj.get("axis_deg") is None and best.get("axis_deg") is not None and best.get("variant") == obj.get("variant"):
            obj["axis_deg"] = best["axis_deg"]


class Labeler:
    def __init__(self, config: Config, drafters: Drafters | None = None):
        self.config = config
        self.drafters = drafters or Drafters()
        self.labels_lock = threading.Lock()

    def about(self) -> list[str]:
        config, drafters = self.config, self.drafters
        return [f"sessions in {config.root}, {len(config.classes)} classes, datasets to {config.datasets}",
                f"drafts by Grounding DINO, YOLO ({drafters.yolo.default_model}), HTTP ({drafters.http.url or 'off'}), SAM ({drafters.sam.available() or 'not installed'})"]

    def _root(self, text) -> Path:
        return resolve_root(text, self.config.root)

    def _session(self, root: Path, text) -> Path:
        return resolve_session(root, text, self.config.import_from)

    def get(self, path: str, query: dict):
        config = self.config
        if path == "/api/health":
            return {
                "ok": True,
                "root": str(config.root),
                "classes": config.classes,
                "prompt": config.prompt,
                "include": config.include,
                "exclude": config.exclude,
                "static_boxes": [s.to_json() for s in config.static_boxes],
                "add_static_boxes": config.add_static_boxes,
                "import_from": str(config.import_from or ""),
                "datasets": str(config.datasets),
                "train_command": config.train_command,
                "model": self.drafters.dino.model_name,
                "model_loaded": self.drafters.dino.loaded,
                "backends": self.drafters.health(),
            }
        elif path == "/api/sessions":
            root = self._root(query.get("root", ""))
            return {"ok": True, "root": str(root), "sessions": list_sessions(root, config.import_from)}
        elif path == "/api/importable":
            base = config.import_from
            return {"ok": True, "root": str(base or ""), "sessions": list_sessions(base) if base else []}
        elif path == "/api/export-info":
            root = self._root(query.get("root", ""))
            sessions = []
            for item in list_sessions(root, config.import_from):
                labels = read_labels(Path(item["path"]) / LABELS)
                done = sum(1 for row in labels.values() if row.get("source") != "auto")
                sessions.append({"path": item["path"], "name": item["name"], "labeled": len(labels), "done": done})
            return {"ok": True, "sessions": sessions, "next": dataset_export.next_name(config.datasets),
                    "out_root": str(config.datasets)}
        elif path == "/api/session":
            root = self._root(query.get("root", ""))
            session = self._session(root, query.get("path", ""))
            steps, images, cameras = session_images(session)
            labels = read_labels(session / LABELS)
            for row in labels.values():
                attach_faces(row)
            return {"ok": True, "root": str(root), "path": str(session), "name": session.name,
                    "phases": steps, "images": images, "cameras": cameras, "labels": labels,
                    "classes": config.classes, "prompt": config.prompt}
        elif path == "/api/image":
            session = self._session(self._root(query.get("root", "")), query.get("session", ""))
            file = resolve_rel(session, query.get("path", ""))
            return (file.read_bytes(), mimetypes.guess_type(file.name)[0] or "application/octet-stream")
        elif path == "/api/labels":
            session = self._session(self._root(query.get("root", "")), query.get("path", ""))
            return {"ok": True, "labels": read_labels(session / LABELS)}
        return None

    def post(self, path: str, body: dict):
        from PIL import Image

        config, drafters = self.config, self.drafters
        if path == "/api/restore":  # back to the original's labels: images=[keys] or all=true
            session = self._session(self._root(body.get("root")), body.get("session"))
            images = None if body.get("all") else [str(k) for k in body.get("images") or []]
            if images is not None and not images:
                raise ValueError("nothing to restore (images or all)")
            with self.labels_lock:
                return restore_labels(config.import_from, session, images)
        elif path == "/api/label":
            session = self._session(self._root(body.get("root")), body.get("session"))
            image_key = body.get("image")
            with Image.open(resolve_rel(session, image_key)) as image:
                width, height = image.size
            objects = normalize_objects(body.get("objects", []), config.classes, width, height)
            labels_path = session / LABELS
            with self.labels_lock:
                labels = read_labels(labels_path)
                key = Path(image_key).as_posix()
                previous = labels.get(key) if isinstance(labels.get(key), dict) else {}
                carry_over(objects, previous.get("objects", []))
                entry = dict(previous)  # extra row fields (camera, markers, robot ...) survive a save
                entry.update({"image": key, "width": width, "height": height, "objects": objects,
                              # labeler = reviewed by a person, auto = a draft nobody reviewed yet
                              "source": "labeler" if body.get("reviewed", True) else "auto"})
                if body.get("edited"):  # edited by hand: "draft all" leaves it alone
                    entry["edited"] = True
                labels[key] = entry
                write_labels(labels_path, labels)
                entry = json.loads(json.dumps(entry))
                attach_faces(entry)  # returned with faces so the overlay survives the client replacing its state
            return {"ok": True, "width": width, "height": height, "count": len(objects), "label": entry}
        elif path == "/api/import":
            if config.import_from is None:
                raise ValueError("import is off: start data-studio with --import-from")
            return import_session(config.import_from, self._root(body.get("root")),
                                           str(body.get("source") or ""), str(body.get("name") or ""))
        elif path == "/api/export":
            root = self._root(body.get("root"))
            sessions = [self._session(root, text) for text in body.get("sessions") or []]
            with self.labels_lock:  # do not read a labels.jsonl that is being written
                return dataset_export.export_named(
                    sessions, config.datasets, str(body.get("name") or "").strip(),
                    bool(body.get("include_auto")), config.train_command)
        elif path == "/api/review":  # mark labeled images reviewed without touching their boxes
            session = self._session(self._root(body.get("root")), body.get("session"))
            images = [Path(str(item)).as_posix() for item in body.get("images", []) if item]
            labels_path = session / LABELS
            with self.labels_lock:
                labels = read_labels(labels_path)
                changed = 0
                for image in images:
                    row = labels.get(image)
                    if row is not None and row.get("source") != "labeler":
                        row["source"] = "labeler"
                        changed += 1
                if changed:
                    write_labels(labels_path, labels)
            return {"ok": True, "changed": changed}
        elif path == "/api/autolabel":
            session = self._session(self._root(body.get("root")), body.get("session"))
            image_key = Path(str(body.get("image") or "")).as_posix()
            image_path = resolve_rel(session, image_key)
            backend = str(body.get("backend") or "grounding-dino").strip().lower()
            box_threshold = float(body.get("box_threshold", 0.3))
            conf = float(body.get("conf", box_threshold))
            started = time.time()
            with Image.open(image_path) as image:
                rgb = image.convert("RGB")
                width, height = image.size
            if backend in ("http", "detector"):
                objects, device = drafters.http.detect(rgb, str(body.get("http_model") or body.get("detector_model") or ""),
                                                       conf, config.classes, config.aliases)
                backend = "http"
            elif backend == "yolo":
                objects, device = drafters.yolo.detect(rgb, body.get("yolo_model") or None, conf, config.classes, config.aliases)
            elif backend in ("grounding-dino", "dino", "grounding_dino"):
                objects, device = drafters.dino.detect(rgb, body.get("prompt") or config.prompt, box_threshold,
                                                       float(body.get("text_threshold", 0.25)), config.classes, config.aliases)
                backend = "grounding-dino"
            else:
                raise ValueError(f"unknown drafter: {backend} (grounding-dino | yolo | http)")
            found = objects
            objects = filter_objects(objects, str(body.get("exclude", config.exclude) or ""),
                                     bool(body.get("nested", True)), str(body.get("include", config.include) or ""))
            objects = apply_static_boxes(objects, config.static_boxes, image_key, width, height, add=False)
            # Filtered-out boxes go back too: the UI shows them grey and a person may still use one (not saved).
            # A box at nearly the same place as a kept one (IoU > 0.5) is a duplicate and is not shown at all.
            dropped = [o for o in found if not any(o is k or iou(o["bbox"], k["bbox"]) > 0.5 for k in objects)]
            if body.get("polygon", True) and objects and drafters.sam.configured():  # outlines too, when SAM is set up
                drafters.sam.polygons(rgb, objects, skip={s.label for s in config.static_boxes})
            objects = apply_static_boxes(objects, config.static_boxes, image_key, width, height,
                                         add=bool(body.get("static_boxes", config.add_static_boxes)))
            return {"ok": True, "objects": objects, "dropped": dropped, "width": width, "height": height,
                    "elapsed_ms": round((time.time() - started) * 1000.0), "device": device,
                    "backend": backend}
        elif path == "/api/refine":
            session = self._session(self._root(body.get("root")), body.get("session"))
            image_path = resolve_rel(session, body.get("image"))
            bbox = body.get("bbox")
            if not isinstance(bbox, list) or len(bbox) != 4:
                raise ValueError("bbox [x0,y0,x1,y1] is required")
            started = time.time()
            with Image.open(image_path) as image:
                rgb = image.convert("RGB")
                width, height = image.size
            refined, score, axis, polygon = drafters.sam.refine(rgb, [float(v) for v in bbox])
            return {"ok": True, "bbox": refined, "score": round(float(score), 4), "width": width,
                    "height": height, "kind": drafters.sam.kind,
                    **(axis or {}),  # lying · axis_deg · elongation (mask PCA); absent → UI keeps orientation
                    "polygon": polygon, "elapsed_ms": round((time.time() - started) * 1000.0)}
        return None
