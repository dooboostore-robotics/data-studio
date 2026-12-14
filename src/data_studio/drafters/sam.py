"""SAM2 (or SAM1 / segment-anything as a fallback): refines a box into a mask → tighter box, outline, orientation."""
from __future__ import annotations

import threading
from pathlib import Path

from data_studio.labeling.labels import clamp_box, mask_axis, mask_polygon


class SamRefiner:
    def __init__(self, sam2_checkpoint: str = "", sam2_config: str = "configs/sam2.1/sam2.1_hiera_t.yaml",
                 sam_checkpoint: str = "", sam_model_type: str = "vit_b"):
        self.checkpoints = {"sam2": sam2_checkpoint, "sam": sam_checkpoint}
        self.sam2_config = sam2_config
        self.sam_model_type = sam_model_type
        self.lock = threading.Lock()
        self.predictor = None
        self.kind = ""
        self.checkpoint = ""
        self.error = ""

    @staticmethod
    def available() -> str:
        try:
            import sam2  # noqa: F401
            return "sam2"
        except Exception:
            pass
        try:
            import segment_anything  # noqa: F401
            return "sam"
        except Exception:
            return ""

    def configured(self) -> bool:
        """Installed and its checkpoint file exists (the UI enables the button only then)."""
        kind = self.available()
        return bool(kind) and bool(self.checkpoints[kind]) and Path(self.checkpoints[kind]).exists()

    def health(self) -> dict:
        kind = self.available()
        return {"available": kind, "configured": self.configured(), "loaded": self.predictor is not None,
                "kind": self.kind, "checkpoint": self.checkpoint or (self.checkpoints[kind] if kind else ""),
                "error": self.error}

    def load(self):
        kind = self.available()
        if not kind:
            raise RuntimeError("SAM2 / SAM is not installed: ./setting-venv.sh --with-sam2 (or --with-sam)")
        if self.predictor is not None and self.kind == kind:
            return
        checkpoint = self.checkpoints[kind]
        if not checkpoint or not Path(checkpoint).exists():
            option = "--sam2-checkpoint / SAM2_CHECKPOINT" if kind == "sam2" else "--sam-checkpoint / SAM_CHECKPOINT"
            raise RuntimeError(f"{kind} checkpoint not found ({checkpoint or 'not set'}) — set {option}")
        import torch
        device = "cuda" if torch.cuda.is_available() else "cpu"
        if kind == "sam2":
            from sam2.build_sam import build_sam2
            from sam2.sam2_image_predictor import SAM2ImagePredictor
            self.predictor = SAM2ImagePredictor(build_sam2(self.sam2_config, checkpoint, device=device))
        else:
            from segment_anything import SamPredictor, sam_model_registry
            self.predictor = SamPredictor(sam_model_registry[self.sam_model_type](checkpoint=checkpoint).to(device))
        self.kind = kind
        self.checkpoint = checkpoint
        self.error = ""

    def refine(self, image, bbox: list[float]):
        """→ (box, score, orientation dict or None, polygon or None)."""
        import numpy as np
        with self.lock:
            try:
                self.load()
                self.predictor.set_image(np.asarray(image.convert("RGB")).copy())
                masks, scores, _ = self.predictor.predict(box=np.asarray(bbox, dtype=np.float32), multimask_output=False)
            except Exception as error:
                self.error = str(error)
                raise
            mask = masks[0]
            ys, xs = np.where(mask)
            if len(xs) == 0:
                raise RuntimeError("the SAM mask is empty")
            refined = clamp_box([float(xs.min()), float(ys.min()), float(xs.max() + 1), float(ys.max() + 1)],
                                image.width, image.height)
            if refined is None:
                raise RuntimeError("the SAM mask is too small")
            return refined, float(scores[0] if len(scores) else 0.0), mask_axis(mask), mask_polygon(mask)

    def polygons(self, image, objects: list[dict], skip: set[str] = frozenset()) -> None:
        """Fill ``polygon`` (and a mask-fitted box) for every drafted box — the image is encoded once.
        Boxes whose variant is in ``skip`` and boxes that fail are left as they are."""
        import numpy as np
        with self.lock:
            self.load()
            self.predictor.set_image(np.asarray(image.convert("RGB")).copy())
            for obj in objects:
                if str(obj.get("variant", "")) in skip:
                    continue
                try:
                    masks, _, _ = self.predictor.predict(box=np.asarray(obj["bbox"], dtype=np.float32), multimask_output=False)
                except Exception as error:  # noqa: BLE001 - one bad box does not spoil the rest
                    self.error = str(error)
                    continue
                mask = masks[0]
                ys, xs = np.where(mask)
                polygon = mask_polygon(mask) if len(xs) else None
                if not polygon:
                    continue
                box = clamp_box([float(xs.min()), float(ys.min()), float(xs.max() + 1), float(ys.max() + 1)], image.width, image.height)
                if box is not None:
                    obj["bbox"] = box
                obj["polygon"] = polygon
