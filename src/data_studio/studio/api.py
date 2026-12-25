"""What the editor page asks: recordings, their pictures, the cuts, the export.

The recordings are never written. Cuts go to ``<recording>.studio/episodes.jsonl``."""
from __future__ import annotations

import threading
from dataclasses import dataclass, field
from pathlib import Path

from data_studio.studio import project
from data_studio.studio.export import Exporter
from data_studio.studio.pictures import BLOCK, Pictures


@dataclass
class Editor:
    root: Path
    pictures: Pictures
    exporter: Exporter
    save_lock: threading.Lock = field(default_factory=threading.Lock)
    seconds: dict[tuple, float] = field(default_factory=dict)  # lengths for the list, by (path, size, time)

    def about(self) -> list[str]:
        return [f"recordings in {self.root}"]

    def get(self, path: str, query: dict):
        if path == "/api/recordings":
            return {"recordings": [self.summary(name) for name in project.recordings(self.root)]}
        if path == "/api/episodes/export":
            return self.exporter.status()
        if path not in ("/api/recording", "/api/small", "/api/block", "/api/picture"):
            return None
        recording = project.resolve(self.root, query["name"])
        if path == "/api/recording":
            episodes, revision = project.read(recording)
            return {**self.pictures.overview(recording), "episodes": episodes, "revision": revision, "block": BLOCK}
        if path == "/api/small":
            return self.pictures.small(recording, int(query["camera"]), int(query["index"])), "image/jpeg"
        if path == "/api/block":
            return self.pictures.block(recording, int(query["block"]))
        return self.pictures.picture(recording, int(query["block"]), int(query["camera"]), int(query["index"])), "image/jpeg"

    def post(self, path: str, body: dict):
        if path == "/api/episodes":
            recording = project.resolve(self.root, str(body["name"]))
            with self.save_lock:
                return {"revision": project.write(recording, body["episodes"], str(body["revision"]))}
        if path == "/api/episodes/export":
            recordings = [project.resolve(self.root, str(name)) for name in body.pop("recordings")]
            return self.exporter.start(self.root, recordings, body)
        return None

    def summary(self, name: str) -> dict:
        path = self.root / name
        row = {"name": name, "bytes": 0, "seconds": None, "episodes": 0, "reviewed": 0}
        try:
            stat = path.stat()
            key = (name, stat.st_size, stat.st_mtime_ns)
            if key not in self.seconds:
                self.seconds[key] = self.pictures.srf.info(path)["seconds"]
            episodes = project.read(path)[0]
            return {**row, "bytes": stat.st_size, "seconds": self.seconds[key], "episodes": len(episodes),
                    "reviewed": sum(e.get("reviewed") is True for e in episodes)}
        except (OSError, ValueError) as error:  # one bad file does not hide the others
            return {**row, "error": str(error)}
