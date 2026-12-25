"""YOLO (ultralytics): COCO-pretrained or your own ``.pt`` / ``.onnx``."""
from __future__ import annotations

import threading
from pathlib import Path

from data_studio.classes import match_class
from data_studio.labeling.labels import clamp_box, dedupe_objects


class YoloDrafter:
    """A model trained on your classes is used as is (its names are your class names); other names go through
    ``match_class`` (aliases, then words) and are dropped when nothing fits."""

    def __init__(self, default_model: str = "yolo11n.pt"):
        self.default_model = default_model
        self.lock = threading.Lock()
        self.model = None
        self.name = ""
        self.error = ""

    def health(self) -> dict:
        return {"loaded": self.model is not None, "model": self.name or self.default_model, "error": self.error}

    def path_of(self, name: str) -> str:
        """The page chooses among the files beside the ``--yolo-model``: opening a ``.pt`` runs the code in it."""
        if name == self.default_model:
            return name
        folder = Path(self.default_model).expanduser().resolve().parent
        path = (folder / name).resolve()
        if path.parent != folder or not path.is_file():
            raise ValueError(f"no such YOLO model in {folder}: {name} (--yolo-model chooses the folder)")
        return str(path)

    def load(self, model_name: str | None):
        name = (model_name or self.default_model).strip()
        if self.model is not None and self.name == name:
            return
        path = self.path_of(name)
        from ultralytics import YOLO
        self.model = YOLO(path)
        self.name = name
        self.error = ""

    def detect(self, image, model_name: str | None, conf: float, classes: list[str],
               aliases: dict[str, str]) -> tuple[list[dict], str]:
        with self.lock:
            try:
                self.load(model_name)
                results = self.model.predict(source=image, conf=max(0.01, min(0.99, float(conf))), verbose=False)
            except Exception as error:
                self.error = str(error)
                raise
            objects: list[dict] = []
            for result in results:
                names = getattr(result, "names", {}) or {}
                boxes = getattr(result, "boxes", None)
                if boxes is None:
                    continue
                for box in boxes:
                    bbox = clamp_box(box.xyxy[0].tolist(), image.width, image.height)
                    if bbox is None:
                        continue
                    cls_id = int(box.cls[0].item()) if hasattr(box.cls[0], "item") else int(box.cls[0])
                    score = float(box.conf[0].item()) if hasattr(box.conf[0], "item") else float(box.conf[0])
                    raw = names.get(cls_id, str(cls_id)) if isinstance(names, dict) else str(cls_id)
                    variant = match_class(str(raw), classes, aliases)
                    if not variant:
                        continue
                    objects.append({"category": variant.split("/", 1)[0], "variant": variant, "bbox": bbox,
                                    "visible": True, "visible_ratio": 1.0, "score": round(score, 4),
                                    "source_label": str(raw)})
            try:
                import torch
                device = "cuda" if torch.cuda.is_available() else "cpu"
            except Exception:
                device = "yolo"
            return dedupe_objects(objects), device
