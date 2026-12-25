"""What the page shows of a recording: numbers and a strip of small pictures at once, full pictures only around the playhead.

Everything here is a throw-away copy in the scratch folder; the oldest goes first when it grows past its limit."""
from __future__ import annotations

import hashlib
import json
import re
import shutil
import threading
from pathlib import Path

from data_studio.studio.bag import IMAGE, Srf, to_image

BLOCK = 5.0  # seconds of full pictures unpacked at a time
LIMIT = 2 * 1000**3  # bytes of scratch
KEEP_FREE = 20 * 1000**3  # bytes left on the disk
STRIP_WIDTH = 160
POINTS = 6000  # per line; shortcut: longer recordings show every n-th value, raise when a spike must be seen
OURS = re.compile("[0-9a-f]{20}")  # names of folder(): nothing else in the scratch folder is ever deleted
NUMBERS = ("sensor_msgs/JointState", "geometry_msgs/Twist")


class Pictures:
    def __init__(self, scratch: Path, srf: Srf, limit: int = LIMIT, keep_free: int = KEEP_FREE):
        self.scratch, self.srf, self.limit, self.keep_free = scratch, srf, limit, keep_free
        self.lock = threading.Lock()
        self.busy: dict[Path, threading.Lock] = {}
        scratch.mkdir(parents=True, exist_ok=True)

    def folder(self, recording: Path) -> Path:
        stat = recording.stat()
        return self.scratch / hashlib.sha256(f"{recording}|{stat.st_size}|{stat.st_mtime_ns}".encode()).hexdigest()[:20]

    def _once(self, folder: Path, name: str, make) -> dict:
        """make(folder) → dict, run once for a folder however many requests ask for it."""
        with self.lock:
            busy = self.busy.setdefault(folder, threading.Lock())
        with busy:
            done = folder / name
            if done.exists():
                folder.touch()  # used now: goes last
                return json.loads(done.read_text())
            self._make_room()
            folder.mkdir(parents=True, exist_ok=True)
            result = make(folder)
            done.write_text(json.dumps(result))
            return result

    def _make_room(self) -> None:
        with self.lock:
            sizes = {f: sum(p.stat().st_size for p in f.iterdir()) for f in self.scratch.glob("*/*") if f.is_dir() and OURS.fullmatch(f.parent.name)}
            total = sum(sizes.values())
            for folder in sorted(sizes, key=lambda f: f.stat().st_mtime):
                if total <= self.limit:
                    break
                if self.busy.get(folder, threading.Lock()).locked():
                    continue
                shutil.rmtree(folder, ignore_errors=True)
                total -= sizes[folder]
            if shutil.disk_usage(self.scratch).free < self.keep_free:
                raise ValueError("less than 20 GB left on the disk: no more pictures are unpacked")

    def overview(self, recording: Path) -> dict:
        """{start, end, cameras, strip: {topic: [time]}, lines: [{topic, field, t, v}]}, in one pass over the file."""
        topics = self.srf.info(recording)["topics"]
        cameras = [t for t, kind in topics.items() if kind == IMAGE]

        def make(folder: Path) -> dict:
            lines: dict[tuple[str, str], tuple[list, list]] = {}
            strip: dict[str, list] = {t: [] for t in cameras}
            first = last = None
            for row, data in self.srf.read(recording, [t for t, kind in topics.items() if kind in (*NUMBERS, IMAGE)], every=1.0):
                topic, time, message = row["topic"], row["time"], row["data"]
                first = time if first is None else min(first, time)
                last = time if last is None else max(last, time)
                if row["type"] == IMAGE:
                    small = to_image(row, data)
                    small.thumbnail((STRIP_WIDTH, STRIP_WIDTH))
                    small.save(folder / f"{cameras.index(topic)}_{len(strip[topic])}.jpg", quality=70)
                    strip[topic].append(time)
                elif row["type"] == NUMBERS[0]:
                    for name, value in zip(message["name"], message["position"]):
                        t, v = lines.setdefault((topic, name), ([], []))
                        t.append(time), v.append(value)
                else:
                    for name, value in (("linear.x", message["linear"]["x"]), ("angular.z", message["angular"]["z"])):
                        t, v = lines.setdefault((topic, name), ([], []))
                        t.append(time), v.append(value)
            if first is None:
                raise ValueError("no images, joint states or velocities in this recording")
            step = lambda t: -(-len(t) // POINTS) or 1  # noqa: E731
            return {"start": first, "end": last, "cameras": cameras, "strip": strip,
                    "lines": [{"topic": topic, "field": field, "t": t[::step(t)], "v": v[::step(t)]} for (topic, field), (t, v) in lines.items()]}

        return self._once(self.folder(recording) / "overview", "done.json", make)

    def small(self, recording: Path, camera: int, index: int) -> bytes:
        path = self.folder(recording) / "overview" / f"{camera}_{index}.jpg"
        if not path.exists():  # thrown away meanwhile
            self.overview(recording)
        return path.read_bytes()

    def block(self, recording: Path, number: int) -> dict:
        """{topic: [time]} of the full pictures in [number, number + 1) * BLOCK seconds."""
        overview = self.overview(recording)
        cameras, start = overview["cameras"], number * BLOCK
        if not (0 <= number and start <= overview["end"]):  # before 0, --start and --end of srf mean "all of it"
            raise ValueError(f"no block {number} in this recording")

        def make(folder: Path) -> dict:
            times: dict[str, list] = {t: [] for t in cameras}
            for row, data in self.srf.read(recording, cameras, start, start + BLOCK - 1e-6) if cameras else ():
                topic = row["topic"]
                path = folder / f"{cameras.index(topic)}_{len(times[topic])}.jpg"
                if row["data"]["encoding"] == "jpeg":
                    path.write_bytes(data)
                else:
                    to_image(row, data).save(path, quality=85)
                times[topic].append(row["time"])
            return times

        return self._once(self.folder(recording) / f"block{number}", "done.json", make)

    def picture(self, recording: Path, number: int, camera: int, index: int) -> bytes:
        self.block(recording, number)
        return (self.folder(recording) / f"block{number}" / f"{camera}_{index}.jpg").read_bytes()
