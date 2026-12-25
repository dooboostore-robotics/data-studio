"""Run by export.py with the Python that has LeRobot: plan (JSON on standard input) → LeRobot v3.0 datasets.

They are written next to the final folder and moved there when all of them are complete."""
import json
import shutil
import sys
from pathlib import Path

import numpy as np

from data_studio.studio.bag import IMAGE, Srf, to_image
from data_studio.studio.export import ARM, BEFORE, GRIPPER, SPLITS, Track, align, camera_name, features


def read_episode(srf: Srf, row: dict, opts: dict):
    cameras = {topic: Track() for topic in opts["cameras"]}
    joints, commands, velocities = Track(), Track(), Track()
    wanted = (*ARM, GRIPPER)
    for message, data in srf.read(Path(row["path"]), [opts["state"], opts["command"], opts["velocity"], *cameras],
                                  max(0.0, row["start"] - BEFORE), row["end"]):
        topic, time, body = message["topic"], message["time"], message["data"]
        if message["type"] == IMAGE:
            if body["encoding"] == "16UC1":
                raise SystemExit(f"{topic} is a depth camera: depth cannot be exported yet")
            picture = to_image(message, data).convert("RGB").resize((opts["width"], opts["height"]))
            cameras[topic].add(time, np.asarray(picture))  # shortcut: one episode of pictures in memory, stream them when episodes pass a few minutes
        elif topic == opts["velocity"]:
            velocities.add(time, [body["linear"]["x"], body["angular"]["z"]])
        else:
            at = dict(zip(body["name"], body["position"]))
            if all(name in at for name in wanted):
                (joints if topic == opts["state"] else commands).add(time, [at[name] for name in wanted])
    return joints, commands, velocities, cameras


def main():
    plan = json.load(sys.stdin)
    from lerobot.datasets.lerobot_dataset import LeRobotDataset

    opts, out, srf = plan["options"], Path(plan["out"]), Srf(plan["srf"])
    part = out.with_name(f".{out.name}.part")
    part.mkdir(parents=True)  # fails when another export writes here
    try:
        datasets, notes = {}, []
        for n, row in enumerate(plan["episodes"], 1):
            joints, commands, velocities, cameras = read_episode(srf, row, opts)
            ticks, odd = align(row["start"], row["end"], opts["fps"], joints, commands, velocities, cameras)
            note = {k: row[k] for k in ("recording", "start", "end", "result", "task", "split")}
            if not ticks:
                notes.append({**note, "frames": 0, "odd": [*odd, "left out: no tick has every value"]})
                continue
            split = row["split"]
            if split not in datasets:
                datasets[split] = LeRobotDataset.create(repo_id=f"local/{out.name}_{split}", fps=opts["fps"], features=features(opts),
                                                        root=part / split, robot_type="turtlebot3_waffle_pi_omx", use_videos=True)
            for tick in ticks:
                datasets[split].add_frame({
                    **{f"observation.images.{camera_name(t)}": cameras[t].v[i] for t, i in tick["images"].items()},
                    "observation.state": np.asarray(tick["state"], np.float32), "action": np.asarray(tick["action"], np.float32),
                    "task": row["task"]})
            datasets[split].save_episode()
            notes.append({**note, "index": datasets[split].num_episodes - 1, "frames": len(ticks), "odd": odd})
            print(f"[export] {n}/{len(plan['episodes'])}", flush=True)
        for dataset in datasets.values():
            dataset.finalize()
        if not datasets:
            raise SystemExit("no episode has every topic: " + "; ".join(notes[0]["odd"]))
        (part / "source.json").write_text(json.dumps({"options": opts, "episodes": notes}, ensure_ascii=False, indent=2) + "\n")
        part.rename(out)
    except BaseException:
        shutil.rmtree(part, ignore_errors=True)  # our own half-written folder
        raise
    print("[export] " + ", ".join(f"{s}: {datasets[s].num_episodes} episodes, {datasets[s].num_frames} frames" for s in SPLITS if s in datasets), flush=True)


if __name__ == "__main__":
    main()
