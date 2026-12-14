"""HTTP drafter: asks an external detection server, so any model (your own detector, any framework) can draft.

Protocol (the server side is yours; see docs/http-drafter.md):

- ``GET  <url>/health`` → ``{"ok": true, "models": ["name", ...]}``
- ``POST <url>/detect/<model>``, ``multipart/form-data`` with two parts:
  ``info`` = JSON ``{"encoding": "png", "width": W, "height": H}`` and ``image`` = the image bytes
  → ``{"ok": true, "objects": [{"category", "label", "bbox": [x0,y0,x1,y1] in 0..1000, "score"?, "polygon"? (px)}]}``

``label`` may be the full class name or the part after ``category/``.
"""
from __future__ import annotations

import io
import json
import threading
import uuid
from urllib.parse import quote
from urllib.request import Request, urlopen

from data_studio.classes import match_class
from data_studio.labeling.labels import clamp_box, clamp_polygon


def encode_multipart(fields: dict[str, tuple[bytes, str]]) -> tuple[bytes, str]:
    """{name: (bytes, content type)} → (body, Content-Type header)."""
    boundary = uuid.uuid4().hex
    body = io.BytesIO()
    for name, (data, content_type) in fields.items():
        body.write(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"; filename=\"{name}\"\r\n"
                   f"Content-Type: {content_type}\r\n\r\n".encode())
        body.write(data)
        body.write(b"\r\n")
    body.write(f"--{boundary}--\r\n".encode())
    return body.getvalue(), f"multipart/form-data; boundary={boundary}"


class HttpDrafter:
    def __init__(self, url: str = "", timeout: float = 120.0):
        self.url = url.rstrip("/")
        self.timeout = timeout
        self.lock = threading.Lock()
        self.error = ""

    def models(self) -> list[str]:
        if not self.url:
            return []
        with urlopen(f"{self.url}/health", timeout=2.0) as response:
            data = json.loads(response.read().decode("utf-8"))
        return [str(name) for name in data.get("models", [])]

    def health(self) -> dict:
        try:
            return {"url": self.url, "models": self.models(), "error": self.error}
        except Exception as error:  # noqa: BLE001 - a server that is down is reported, not raised
            return {"url": self.url, "models": [], "error": f"{self.url}/health: {error}"}

    def detect(self, image, model: str, conf: float, classes: list[str],
               aliases: dict[str, str]) -> tuple[list[dict], str]:
        if not self.url:
            raise RuntimeError("no detection server: start data-studio with --detect-url")
        try:
            if not model:
                names = self.models()
                if not names:
                    raise RuntimeError(f"{self.url} has no models")
                model = names[-1]
            png = io.BytesIO()
            image.save(png, format="PNG")
            info = json.dumps({"encoding": "png", "width": image.width, "height": image.height}).encode()
            body, content_type = encode_multipart({"info": (info, "application/json"), "image": (png.getvalue(), "image/png")})
            request = Request(f"{self.url}/detect/{quote(model, safe='')}", data=body, method="POST",
                              headers={"Content-Type": content_type})
            try:
                with urlopen(request, timeout=self.timeout) as response:
                    reply = json.loads(response.read().decode("utf-8"))
            except Exception as error:
                body_text = getattr(error, "read", lambda: b"")().decode("utf-8", "replace")
                raise RuntimeError(f"{self.url}/detect/{model}: {error} {body_text}".strip()) from error
            if not reply.get("ok", True):
                raise RuntimeError(f"{self.url}/detect/{model}: {reply.get('error')}")
        except Exception as error:
            self.error = str(error)
            raise
        self.error = ""
        return parse_objects(reply.get("objects", []), image.width, image.height, conf, classes, aliases), f"{model} @ {self.url}"


def parse_objects(found, width: int, height: int, conf: float, classes: list[str], aliases: dict[str, str]) -> list[dict]:
    objects = []
    for item in found if isinstance(found, list) else []:
        if not isinstance(item, dict):
            continue
        category, label = str(item.get("category") or ""), str(item.get("label") or "")
        variant = next((name for name in (label, f"{category}/{label}") if name in classes), "") \
            or match_class(f"{category} {label}".strip(), classes, aliases)
        box = item.get("bbox")
        if not variant or not isinstance(box, (list, tuple)) or len(box) != 4:
            continue
        bbox = clamp_box([float(v) / 1000.0 * (width if i % 2 == 0 else height) for i, v in enumerate(box)], width, height)
        score = item.get("score")
        if bbox is None or (isinstance(score, (int, float)) and score < conf):
            continue
        obj = {"category": variant.split("/", 1)[0], "variant": variant, "bbox": bbox, "visible": True,
               "visible_ratio": 1.0, "source_label": f"{category}/{label}" if category else label}
        if isinstance(score, (int, float)):
            obj["score"] = round(float(score), 4)
        polygon = clamp_polygon(item.get("polygon"), width, height)
        if polygon:
            obj["polygon"] = polygon
        objects.append(obj)
    return objects
