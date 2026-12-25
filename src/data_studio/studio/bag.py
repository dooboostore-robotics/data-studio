"""Reading a recording through ``srf bag``: the file is never copied and never written."""
from __future__ import annotations

import json
import os
import re
import subprocess
from pathlib import Path
from typing import Iterator

from PIL import Image

IMAGE = "sensor_msgs/Image"
DEPTH_FAR_MM = 4000  # shown black at this distance and beyond


class Srf:
    def __init__(self, exe: str = "srf"):
        self.exe = exe

    def info(self, path: Path) -> dict:
        """{seconds, topics: {name: type}} from the summary at the end of the file."""
        try:
            text = subprocess.run([self.exe, "bag", "info", str(path)], capture_output=True, text=True, timeout=120,
                                  env={**os.environ, "LC_ALL": "C", "LANGUAGE": "en"}, check=True).stdout
        except FileNotFoundError:
            raise ValueError(f"no such program: {self.exe} (--srf)") from None
        except subprocess.CalledProcessError as error:
            raise ValueError((error.stderr or error.stdout).strip()[-300:] or "srf bag info failed") from None
        seconds = re.search(r"^duration:\s+([\d.]+)", text, re.M)
        table = re.findall(r"^(\S+)\s+(\w+/\w+)\s+\d+\s", text, re.M)  # whatever columns follow the count
        if not table:
            raise ValueError("srf bag info listed no topics")
        return {"seconds": float(seconds.group(1)) if seconds else 0.0, "topics": dict(table)}

    def read(self, path: Path, topics, start: float = 0.0, end: float = 0.0, every: float = 0.0) -> Iterator[tuple[dict, bytes]]:
        """Messages of the topics in recorded order: (row, image bytes). ``every`` = at most one image per topic per S seconds."""
        command = [self.exe, "bag", "export", str(path), "--format", "frames", "-o", "-", "--topics", ",".join(topics)]
        for name, value in (("--start", start), ("--end", end), ("--every", every)):
            if value > 0:
                command += [name, f"{value:.6f}"]
        process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=1 << 20)
        finished = False
        try:
            while line := process.stdout.readline():
                row = json.loads(line)
                data = process.stdout.read(row["bytes"]) if row.get("bytes") else b""
                if len(data) != row.get("bytes", 0):
                    raise ValueError("srf bag export stopped in the middle of an image")
                yield row, data
            finished = True
        finally:
            process.stdout.close()  # stopping early: srf ends on its next write
            note = process.stderr.read().decode(errors="replace").strip()
            process.stderr.close()
            if process.wait() != 0 and finished:
                raise ValueError(note[-300:] or "srf bag export failed (is this srf older than --format frames?)")


def to_image(row: dict, data: bytes) -> Image.Image:
    """A picture to look at. Depth: near = bright, black = no value."""
    import io

    info = row["data"]
    size, encoding, step = (info["width"], info["height"]), info["encoding"], info["step"]
    if encoding == "jpeg":
        return Image.open(io.BytesIO(data)).convert("RGB")
    if encoding in ("rgb8", "bgr8"):
        return Image.frombytes("RGB", size, data, "raw", encoding[:3].upper(), step)
    if encoding == "mono8":
        return Image.frombytes("L", size, data, "raw", "L", step)
    if encoding == "16UC1":
        depth = Image.frombytes("I;16", size, data, "raw", "I;16", step).convert("I")
        near = depth.point(lambda v: v * (-255 / DEPTH_FAR_MM) + 255).convert("L")
        seen = depth.point(lambda v: v * 255 + 0).convert("L")
        return Image.composite(near, Image.new("L", size), seen)
    raise ValueError(f"cannot show images encoded as {encoding}")
