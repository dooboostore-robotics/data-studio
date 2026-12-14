"""Grounding DINO (Hugging Face transformers): box drafts from a text prompt."""
from __future__ import annotations

import threading

from data_studio.classes import match_class
from data_studio.labeling.labels import clamp_box, dedupe_objects

MODEL_NAME = "IDEA-Research/grounding-dino-tiny"


def pick_device(torch) -> str:
    if torch.cuda.is_available():
        return "cuda"
    return "mps" if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available() else "cpu"


class GroundingDinoDrafter:
    """Loaded on first use, one inference at a time. CUDA → MPS → CPU; falls back to CPU if a device fails."""

    def __init__(self, model_name: str = MODEL_NAME):
        self.model_name = model_name
        self.lock = threading.Lock()
        self.processor = None
        self.model = None
        self.torch = None
        self.device = "cpu"
        self.loaded = False
        self.error = ""

    def health(self) -> dict:
        return {"loaded": self.loaded, "device": self.device, "model": self.model_name, "error": self.error}

    def load(self):
        if self.loaded:
            return
        import torch
        from transformers import AutoModelForZeroShotObjectDetection, AutoProcessor

        self.torch = torch
        self.processor = AutoProcessor.from_pretrained(self.model_name)
        self.model = AutoModelForZeroShotObjectDetection.from_pretrained(self.model_name)
        device = pick_device(torch)
        try:
            self.model.to(device)
            self.device = device
        except Exception as error:
            print(f"[data-studio] Grounding DINO on {device} failed → cpu: {error}", flush=True)
            self.model.to("cpu")
            self.device = "cpu"
        self.model.eval()
        self.loaded = True

    def detect(self, image, prompt: str, box_threshold: float, text_threshold: float,
               classes: list[str], aliases: dict[str, str]) -> tuple[list[dict], str]:
        prompt = prompt.strip()
        if not prompt.endswith("."):
            prompt += "."
        with self.lock:
            try:
                self.load()
                return self._run(image, prompt, box_threshold, text_threshold, classes, aliases, self.device), self.device
            except Exception as error:
                self.error = str(error)
                if not self.loaded or self.device == "cpu":
                    raise
                # An op the GPU does not support, or out of memory: stay on the CPU from now on.
                print(f"[data-studio] Grounding DINO on {self.device} failed → cpu: {error}", flush=True)
                self.model.to("cpu")
                self.device = "cpu"
                return self._run(image, prompt, box_threshold, text_threshold, classes, aliases, "cpu"), "cpu"

    def _run(self, image, prompt, box_threshold, text_threshold, classes, aliases, device):
        inputs = self.processor(images=image, text=prompt, return_tensors="pt").to(device)
        with self.torch.no_grad():
            outputs = self.model(**inputs)
        result = self.processor.post_process_grounded_object_detection(
            outputs,
            inputs.input_ids,
            threshold=max(0.01, min(0.99, float(box_threshold))),
            text_threshold=max(0.01, min(0.99, float(text_threshold))),
            target_sizes=[image.size[::-1]],
        )[0]
        scores = result.get("scores", [])
        texts = result.get("text_labels")
        if texts is None:
            texts = result.get("labels", [""] * len(scores))
        objects = []
        for box, score, text in zip(result.get("boxes", []), scores, texts):
            if isinstance(text, (list, tuple)):
                text = " ".join(str(item) for item in text)
            bbox = clamp_box([float(v) for v in box], image.width, image.height)
            variant = match_class(str(text), classes, aliases)
            if bbox is None or not variant:  # unknown phrases are dropped, not turned into the first class
                continue
            objects.append({"category": variant.split("/", 1)[0], "variant": variant, "bbox": bbox, "visible": True,
                            "visible_ratio": 1.0, "score": round(float(score), 4), "source_label": str(text)})
        return dedupe_objects(objects)
