"""Episodes a person marked → LeRobot datasets ``<datasets>/<name>/{train,val,test}``.

The numbers are put on one clock here; to_lerobot.py writes them with the Python that has LeRobot installed.

- Observation at a tick = the last value that had arrived. Action at a tick = the last command before the next tick.
- Joint targets hold until the next command. A velocity stops counting after 0.5 s, as in the wheel controller.
- Only the topics written down here go in. One with a ``truth`` part in its name is refused."""
from __future__ import annotations

import bisect
import json
import os
import re
import shutil
import subprocess
import threading
from pathlib import Path

from data_studio.labeling.export import SPLITS, split_of
from data_studio.studio import project

NAME = re.compile(r"[A-Za-z0-9._-]{1,40}")
VELOCITY_TIMEOUT = 0.5  # seconds: cmd_vel_timeout of the wheel controller
KEEP_FREE = 20 * 1000**3  # bytes left on the disk
STALE = 0.5  # seconds: an observation older than this is reported
BEFORE = 2.0  # seconds read before an episode, to know the values at its start
ARM = ("joint1", "joint2", "joint3", "joint4")
GRIPPER = "gripper_left_joint"
OPTIONS = {"state": "joint_states", "command": "arm_joint_command", "velocity": "cmd_vel", "cameras": None,
           "width": 320, "height": 240, "fps": 10, "failures": False, "unseen": False, "task": "", "name": ""}


def options(asked: dict) -> dict:
    unknown = set(asked) - set(OPTIONS)
    if unknown:
        raise ValueError(f"unknown option: {', '.join(sorted(unknown))}")
    chosen = {**OPTIONS, **asked}
    if not chosen["cameras"]:
        raise ValueError("choose at least one camera")
    for topic in (chosen["state"], chosen["command"], chosen["velocity"], *chosen["cameras"]):
        if "truth" in str(topic).split("/"):
            raise ValueError(f"{topic} is ground truth: a policy cannot see it")
    for name, low, high in (("fps", 1, 60), ("width", 16, 1920), ("height", 16, 1920)):
        chosen[name] = int(chosen[name])
        if not low <= chosen[name] <= high:
            raise ValueError(f"{name} is {low} to {high}")
    if chosen["width"] % 2 or chosen["height"] % 2:
        raise ValueError("width and height are even numbers (video)")
    return chosen


def camera_name(topic: str) -> str:
    """LeRobot does not allow / or . in a feature name."""
    return re.sub(r"[^A-Za-z0-9_]+", "_", topic).strip("_")


def chosen_episodes(root: Path, recordings, opts: dict) -> list[dict]:
    """In name order over all recordings, so every tenth goes to test however few pieces one recording has."""
    rows = []
    for path in sorted(recordings):
        for row in project.read(path)[0]:
            if not (row["reviewed"] or opts["unseen"]) or not (row["result"] == "success" or (opts["failures"] and row["result"] == "failure")):
                continue
            task = row["task"] or opts["task"]
            if not task:
                raise ValueError(f"{path.relative_to(root)}: an episode has no task text")
            rows.append({**row, "task": task, "recording": path.relative_to(root).as_posix(), "path": str(path), "split": split_of(len(rows))})
    return rows


class Track:
    """Values of one topic in order of arrival."""

    def __init__(self):
        self.t: list[float] = []
        self.v: list = []

    def add(self, time: float, value) -> None:
        if self.t and time < self.t[-1]:  # recorded by several threads: put it where it belongs
            at = bisect.bisect_right(self.t, time)
            self.t.insert(at, time), self.v.insert(at, value)
        else:
            self.t.append(time), self.v.append(value)

    def last(self, time: float, before: bool = False):
        """(time, value) at or before a time (before=True: strictly before), or None."""
        at = (bisect.bisect_left if before else bisect.bisect_right)(self.t, time) - 1
        return (self.t[at], self.v[at]) if at >= 0 else None


def align(start: float, end: float, fps: int, joints: Track, commands: Track, velocities: Track, cameras: dict[str, Track]) -> tuple[list[dict], list[str]]:
    """Ticks of one episode: [{state, action, images: {topic: index in its track}}], and what was odd about it."""
    ticks, odd = [], set()
    count = int((end - start) * fps + 1e-6)
    for k in range(count):
        now, then = start + k / fps, start + (k + 1) / fps
        seen = joints.last(now)
        pictures = {topic: track.last(now) for topic, track in cameras.items()}
        if seen is None or None in pictures.values():
            odd.add("starts before every topic has a value: its first ticks are left out")
            continue
        if now - seen[0] > STALE or any(now - p[0] > STALE for p in pictures.values()):
            odd.add(f"an observation is older than {STALE} s")
        target = commands.last(then, before=True)
        if target is None:
            odd.add("no arm command yet: the measured position is used as the target")
        velocity = velocities.last(then, before=True)
        fresh = velocity is not None and then - velocity[0] <= VELOCITY_TIMEOUT
        ticks.append({"state": seen[1], "action": [*(target or seen)[1], *(velocity[1] if fresh else (0.0, 0.0))],
                      "images": {topic: bisect.bisect_right(cameras[topic].t, now) - 1 for topic in cameras}})
    return ticks, sorted(odd)


def features(opts: dict) -> dict:
    joints = [f"joint_position.{name}" for name in ARM] + ["gripper_position"]
    action = [f"joint_command.{name}" for name in ARM] + ["gripper_command", "cmd_vel.linear.x", "cmd_vel.angular.z"]
    return {**{f"observation.images.{camera_name(t)}": {"dtype": "video", "shape": (opts["height"], opts["width"], 3),
                                                       "names": ["height", "width", "channels"]} for t in opts["cameras"]},
            "observation.state": {"dtype": "float32", "shape": (len(joints),), "names": joints},
            "action": {"dtype": "float32", "shape": (len(action),), "names": action}}


class Exporter:
    def __init__(self, datasets: Path, srf: str, python: str):
        self.datasets, self.srf, self.python = datasets, srf, python
        self.lock = threading.Lock()
        self.state: dict = {"running": False}

    def next_name(self) -> str:
        taken = {p.name for p in self.datasets.iterdir()} if self.datasets.is_dir() else set()
        return next(f"v{n}" for n in range(1, 10**6) if f"v{n}" not in taken)

    def status(self) -> dict:
        with self.lock:
            return {**self.state, "next": self.next_name(), "ready": bool(self.python), "datasets": str(self.datasets)}

    def plan(self, root: Path, recordings, asked: dict) -> dict:
        opts = options(asked)
        name = str(opts.pop("name") or "").strip() or self.next_name()
        if not NAME.fullmatch(name) or name.startswith("."):
            raise ValueError("a name is 1 to 40 of A-Z a-z 0-9 . _ -")
        out = self.datasets / name
        if out.exists():
            raise ValueError(f"{name} exists already")
        self.datasets.mkdir(parents=True, exist_ok=True)
        if shutil.disk_usage(self.datasets).free < KEEP_FREE:
            raise ValueError("less than 20 GB left on the disk: nothing is exported")
        episodes = chosen_episodes(root, recordings, opts)
        if not episodes:
            raise ValueError("no episode was seen by a person and marked as success")
        return {"out": str(out), "srf": self.srf, "options": opts, "episodes": episodes}

    def run(self, plan: dict, say=lambda line: None) -> None:
        if not self.python:
            raise ValueError("start with --lerobot-python <python that has lerobot>")
        source = Path(__file__).resolve().parents[2]
        process = subprocess.Popen([self.python, "-B", str(Path(__file__).with_name("to_lerobot.py"))], text=True,
                                   stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                   env={**os.environ, "PYTHONPATH": str(source), "HF_HUB_OFFLINE": "1", "PYTHONUNBUFFERED": "1"})
        process.stdin.write(json.dumps(plan))
        process.stdin.close()
        tail = ""
        for line in process.stdout:
            tail = line.strip() or tail
            if line.startswith("[export] "):
                say(line[9:].strip())
        if process.wait() != 0:
            raise ValueError(tail[-300:] or "export failed")

    def start(self, root: Path, recordings, asked: dict) -> dict:
        plan = self.plan(root, recordings, asked)
        with self.lock:
            if self.state["running"]:
                raise ValueError("an export is running")
            self.state = {"running": True, "out": plan["out"], "line": ""}

        def work():
            def say(line):
                self.state = {**self.state, "line": line}
            try:
                self.run(plan, say)
                self.state = {**self.state, "running": False, "done": True}
            except Exception as error:
                self.state = {**self.state, "running": False, "error": str(error)}

        threading.Thread(target=work, daemon=True).start()
        counts = {split: sum(e["split"] == split for e in plan["episodes"]) for split in SPLITS}
        return {"out": plan["out"], "episodes": counts}
