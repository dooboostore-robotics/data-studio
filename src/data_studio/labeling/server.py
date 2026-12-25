"""Detection labeler: a model drafts boxes, a person corrects them and marks them reviewed, then exports a dataset.

    data-studio label --root <sessions> --classes <classes file>
    → http://127.0.0.1:7860/

- Opens session folders under ``--root`` (docs/session-format.md) and stores ``<session>/labels.jsonl``.
- Drafters: Grounding DINO · YOLO · an HTTP detection server (``--detect-url``); SAM2 / SAM refines a box into a
  mask (tighter box, outline, lying / long axis). Models are loaded on first use; CUDA → MPS → CPU.
- Served with the standard library ``http.server`` only.
"""
from __future__ import annotations

import json
import mimetypes
import threading
import time
import traceback
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from data_studio.drafters.grounding_dino import GroundingDinoDrafter
from data_studio.drafters.http import HttpDrafter
from data_studio.drafters.sam import SamRefiner
from data_studio.drafters.yolo import YoloDrafter
from data_studio.labeling import export as dataset_export
from data_studio.labeling.labels import StaticBox, apply_static_boxes, attach_faces, filter_objects, iou, normalize_objects
from data_studio.labeling.sessions import (LABELS, import_session, list_sessions, read_labels, resolve_rel,
                                           resolve_root, resolve_session, restore_labels, session_images,
                                           write_labels)
from data_studio.page import page
from data_studio.studio.login import own_page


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


class LabelerServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, address, config: Config, drafters: Drafters | None = None):
        super().__init__(address, Handler)
        self.config = config
        self.drafters = drafters or Drafters()
        self.labels_lock = threading.Lock()

    @property
    def root(self) -> Path:
        return self.config.root


FILES = {"/": "labeler.html", "/index.html": "labeler.html", "/app.js": "app.js", "/labeler.css": "labeler.css", "/lang.json": "lang.json"}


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


class Handler(BaseHTTPRequestHandler):
    server: LabelerServer

    def log_message(self, fmt, *args):
        if args and str(args[0]).startswith("4"):
            super().log_message(fmt, *args)

    def _send_json(self, payload, status=200):
        self._send_bytes(json.dumps(payload, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8", status)

    def _send_bytes(self, data: bytes, content_type: str, status=200, headers=()):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        for name, value in headers:
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(data)

    def _query(self, name, default=""):
        values = parse_qs(urlparse(self.path).query).get(name)
        return values[0] if values else default

    def _body(self):
        length = int(self.headers.get("Content-Length", "0") or 0)
        if not self.headers.get("Content-Type", "").startswith("application/json"):  # a form of a stranger's page cannot say this
            raise ValueError("a JSON body is needed")
        raw = self.rfile.read(length) if length > 0 else b"{}"
        return json.loads(raw.decode("utf-8") or "{}")

    def _own_page(self) -> bool:
        """In front of every address. False = already answered."""
        if not own_page(self.headers):
            self._send_json({"ok": False, "error": "wrong address"}, 403)
            return False
        return True

    def _root(self, text) -> Path:
        return resolve_root(text, self.server.root)

    def _session(self, root: Path, text) -> Path:
        return resolve_session(root, text, self.server.config.import_from)

    def do_GET(self):
        config = self.server.config
        try:
            if not self._own_page():
                return
            path = urlparse(self.path).path
            if path in FILES:
                data, kind, headers = page(FILES[path])
                self._send_bytes(data, kind, headers=headers)
            elif path == "/api/health":
                self._send_json({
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
                    "model": self.server.drafters.dino.model_name,
                    "model_loaded": self.server.drafters.dino.loaded,
                    "backends": self.server.drafters.health(),
                })
            elif path == "/api/sessions":
                root = self._root(self._query("root"))
                self._send_json({"ok": True, "root": str(root), "sessions": list_sessions(root, config.import_from)})
            elif path == "/api/importable":
                base = config.import_from
                self._send_json({"ok": True, "root": str(base or ""), "sessions": list_sessions(base) if base else []})
            elif path == "/api/export-info":
                root = self._root(self._query("root"))
                sessions = []
                for item in list_sessions(root, config.import_from):
                    labels = read_labels(Path(item["path"]) / LABELS)
                    done = sum(1 for row in labels.values() if row.get("source") != "auto")
                    sessions.append({"path": item["path"], "name": item["name"], "labeled": len(labels), "done": done})
                self._send_json({"ok": True, "sessions": sessions, "next": dataset_export.next_name(config.datasets),
                                 "out_root": str(config.datasets)})
            elif path == "/api/session":
                root = self._root(self._query("root"))
                session = self._session(root, self._query("path"))
                steps, images, cameras = session_images(session)
                labels = read_labels(session / LABELS)
                for row in labels.values():
                    attach_faces(row)
                self._send_json({"ok": True, "root": str(root), "path": str(session), "name": session.name,
                                 "phases": steps, "images": images, "cameras": cameras, "labels": labels,
                                 "classes": config.classes, "prompt": config.prompt})
            elif path == "/api/image":
                session = self._session(self._root(self._query("root")), self._query("session"))
                file = resolve_rel(session, self._query("path"))
                self._send_bytes(file.read_bytes(), mimetypes.guess_type(file.name)[0] or "application/octet-stream")
            elif path == "/api/labels":
                session = self._session(self._root(self._query("root")), self._query("path"))
                self._send_json({"ok": True, "labels": read_labels(session / LABELS)})
            elif path == "/favicon.ico":
                self.send_response(204)
                self.end_headers()
            else:
                self._send_json({"ok": False, "error": "not found"}, 404)
        except Exception as error:
            traceback.print_exc()
            self._send_json({"ok": False, "error": str(error)}, 400)

    def do_POST(self):
        from PIL import Image

        config = self.server.config
        drafters = self.server.drafters
        try:
            if not self._own_page():
                return
            path = urlparse(self.path).path
            body = self._body()
            if path == "/api/restore":  # back to the original's labels: images=[keys] or all=true
                session = self._session(self._root(body.get("root")), body.get("session"))
                images = None if body.get("all") else [str(k) for k in body.get("images") or []]
                if images is not None and not images:
                    raise ValueError("nothing to restore (images or all)")
                with self.server.labels_lock:
                    self._send_json(restore_labels(config.import_from, session, images))
            elif path == "/api/label":
                session = self._session(self._root(body.get("root")), body.get("session"))
                image_key = body.get("image")
                with Image.open(resolve_rel(session, image_key)) as image:
                    width, height = image.size
                objects = normalize_objects(body.get("objects", []), config.classes, width, height)
                labels_path = session / LABELS
                with self.server.labels_lock:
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
                self._send_json({"ok": True, "width": width, "height": height, "count": len(objects), "label": entry})
            elif path == "/api/import":
                if config.import_from is None:
                    raise ValueError("import is off: start data-studio with --import-from")
                self._send_json(import_session(config.import_from, self._root(body.get("root")),
                                               str(body.get("source") or ""), str(body.get("name") or "")))
            elif path == "/api/export":
                root = self._root(body.get("root"))
                sessions = [self._session(root, text) for text in body.get("sessions") or []]
                with self.server.labels_lock:  # do not read a labels.jsonl that is being written
                    self._send_json(dataset_export.export_named(
                        sessions, config.datasets, str(body.get("name") or "").strip(),
                        bool(body.get("include_auto")), config.train_command))
            elif path == "/api/review":  # mark labeled images reviewed without touching their boxes
                session = self._session(self._root(body.get("root")), body.get("session"))
                images = [Path(str(item)).as_posix() for item in body.get("images", []) if item]
                labels_path = session / LABELS
                with self.server.labels_lock:
                    labels = read_labels(labels_path)
                    changed = 0
                    for image in images:
                        row = labels.get(image)
                        if row is not None and row.get("source") != "labeler":
                            row["source"] = "labeler"
                            changed += 1
                    if changed:
                        write_labels(labels_path, labels)
                self._send_json({"ok": True, "changed": changed})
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
                self._send_json({"ok": True, "objects": objects, "dropped": dropped, "width": width, "height": height,
                                 "elapsed_ms": round((time.time() - started) * 1000.0), "device": device,
                                 "backend": backend})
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
                self._send_json({"ok": True, "bbox": refined, "score": round(float(score), 4), "width": width,
                                 "height": height, "kind": drafters.sam.kind,
                                 **(axis or {}),  # lying · axis_deg · elongation (mask PCA); absent → UI keeps orientation
                                 "polygon": polygon, "elapsed_ms": round((time.time() - started) * 1000.0)})
            else:
                self._send_json({"ok": False, "error": "not found"}, 404)
        except Exception as error:
            traceback.print_exc()
            self._send_json({"ok": False, "error": str(error)}, 500)


def serve(host: str, port: int, config: Config, drafters: Drafters) -> None:
    server = LabelerServer((host, port), config, drafters)
    print(f"[data-studio] labeler http://{host}:{port}/", flush=True)
    print(f"[data-studio] sessions: {config.root}", flush=True)
    print(f"[data-studio] datasets: {config.datasets}", flush=True)
    print(f"[data-studio] classes: {len(config.classes)}", flush=True)
    print(f"[data-studio] drafters: Grounding DINO, YOLO ({drafters.yolo.default_model}), "
          f"HTTP ({drafters.http.url or 'off'}), SAM ({drafters.sam.available() or 'not installed'})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
