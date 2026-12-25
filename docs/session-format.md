English · [한국어](session-format_KO.md)

# Session format

A **session** is one folder of images from one collection run. It is the only contract between a collector (the
program that drives the robot and saves images) and data-studio: any robot can feed data-studio by writing this
format. The collectors in [srf-examples `recycling-ws/data-maker`](https://github.com/dooboostore-robotics/srf-examples/tree/main/examples/recycling-ws/data-maker)
are reference collectors — `maker` (a Qt app that moves the real robot and saves its wrist camera) and
`engine-simulator-detector` (images with free ground truth from the simulator) both write exactly this.

A minimal example lives in [`examples/minimal-session/`](../examples/minimal-session).

## Layout

```text
<session>/
├── session.json            optional  what was collected: steps, settings (read for step titles and order)
├── frames.jsonl            optional  one line per capture: robot state at that moment (kept, not read)
├── result.json             optional  how the run ended (kept, not read)
├── labels.jsonl            written   boxes per image — written by data-studio, may be pre-filled by the collector
├── <step>/                 one folder per step of the run, e.g. 01_forward
│   ├── <camera>/0001.jpg   images of one camera, e.g. rs_color, pi_color, cam_color
│   ├── <cam>_depth/…       auxiliary images (any folder whose name contains "depth"): kept, not labeled
│   └── <cam>_depth_vis/…   if <camera> is <cam>_color, a same-named .jpg here is shown next to the image
└── <step>/…
```

What data-studio needs is only the images:

- Images are `.jpg`, `.jpeg` or `.png`.
- They may sit at `<step>/<camera>/<file>` (the collector layout), `<step>/<file>` or directly in the session folder.
  A plain folder of photos is a valid session.
- Within a folder, images are sorted by number when the file name is a number (`2.jpg` before `10.jpg`), else by name.
- An image is identified by its **key**: its path relative to the session, with `/` (e.g. `01_forward/rs_color/0001.jpg`).
- A folder counts as a session when it has `session.json`, `frames.jsonl` or images (directly, or one or two levels
  down). `--sessions` lists the top-most session folders up to three levels below it.

**Steps matter for export.** Images within one step are nearly identical (the robot barely moved), so the export
splits by step, not by image: steps are counted in name order, `index % 10 == 8` → val, `== 9` → test, the rest
train. Name steps so they sort in capture order (`01_…`, `02_…`). A collector that wants a fixed split can choose
step names accordingly — `engine-simulator-detector` spreads train over `01_sim` … `08_sim` and puts val in `09_sim`
and test in `10_sim`. Images placed directly in the session folder are split per image.

## `session.json` (optional)

Any JSON object. data-studio reads only `steps`; everything else is kept for people and other tools.

| Field | Required | Meaning |
|---|---|---|
| `steps` | no | `[{"dir": "01_forward", "title": "Forward", "count": 5}, …]` — step folder, display title, planned image count. Sets the step order in the labeler; steps not listed are added in name order. |
| `app`, `created_at`, `robot`, `topics`, `settings`, … | no | Free-form: which collector, when, robot address, topics, run settings. |

## `frames.jsonl` (optional)

One JSON object per capture, written as the run goes. data-studio does not read it; it records the robot state behind
each image, for later use (e.g. training with poses, or imitation learning). The reference collectors write:

| Field | Meaning |
|---|---|
| `index` | Capture number in the session, from 1 |
| `phase` · `phase_title` · `phase_index` · `phase_step` · `phase_count` | Step folder, its title, step number (from 0), image number in the step (from 1), images planned in the step |
| `time` | Local time of the capture, ISO 8601 |
| `<camera>` | Image key per camera, e.g. `"rs_color": "01_forward/rs_color/0001.jpg"` (`""` when that camera had no frame); depth keys likewise (`rs_depth`, `rs_depth_vis`, …) |
| `size` | `{"<camera>": [width, height]}` |
| `odom` | `{"x", "y", "yaw"}` — base pose from odometry (m, rad) |
| `joints` | `{"<joint name>": position}` — arm joint positions (rad) |
| others | Collector-specific: `stamp`, `depth_stats`, `path_m`, `target`, `scene`, `source`, … |

## `labels.jsonl`

One JSON object per labeled image, sorted by key. data-studio writes it (atomically; the previous version stays as
`labels.jsonl.bak`, a file that cannot be parsed is moved to `labels.jsonl.broken`). A collector that knows the
truth (a simulator) may write it itself with `"source": "auto"`, and the labeler then shows those images as drafts.

```json
{"image": "01_forward/rs_color/0001.jpg", "width": 640, "height": 360, "source": "labeler",
 "objects": [{"category": "cup", "variant": "cup/mug", "bbox": [120, 210, 178, 290],
              "visible": true, "visible_ratio": 1.0, "score": 0.42, "lying": true, "axis_deg": 30.0,
              "polygon": [[121, 212], [176, 214], [170, 288]]}]}
```

Per row:

| Field | Required | Meaning |
|---|---|---|
| `image` | yes | Image key |
| `width` · `height` | yes | Image size in pixels |
| `objects` | yes | Boxes, below |
| `source` | yes | `labeler` = reviewed by a person · `auto` = a draft (model, copy or collector) nobody reviewed yet. Export takes only `labeler` rows unless asked for all. |
| `edited` | no | `true` once a person changed the boxes by hand ("draft all" then leaves the image alone) |
| `camera` | no | `{"fx", "fy", "cx", "cy", "world_from_optical": {"t": [x,y,z], "r": [9 numbers, row-major]}}` — with object poses, the labeler draws each object's faces |
| others | no | Collector-specific (`markers`, `robot`, `scene`, `depth`, …): kept when a person saves the image |

Per object:

| Field | Required | Meaning |
|---|---|---|
| `variant` | yes | Class name, one of `--classes` |
| `category` | yes | The part of `variant` before the first `/` (the whole name when there is no `/`) |
| `bbox` | yes | `[x0, y0, x1, y1]` in original pixels |
| `visible` · `visible_ratio` | no | Visible at all · visible fraction (default `true` · `1.0`) |
| `score` | no | Drafter confidence |
| `polygon` | no | Visible outline `[[x, y], …]` in original pixels |
| `lying` · `axis_deg` | no | Lying down (its orientation means something) · long axis on screen in degrees from +x toward +y (down), `(-90, 90]`; `null` when upright or unknown |
| `direction` | no | Where the long axis points on screen: `U` `D` `L` `R` |
| `world` · `yaw` · `roll` · `camera_xyz` | no | 3D pose from a simulator (m, rad; `camera_xyz` = center in camera optical coordinates). Kept when a person saves the box. |
| `face_vec` · `face_hidden` · `face_front_deg` · `face_top_deg` · `axis_len_px` | no | Face frame set by hand in the labeler |

## `imported_from.txt`

Written by the labeler's **Import** (`--import-from`): the path of the original session the copy came from, used by
**Restore original**. Originals under `--import-from` are never opened for editing.
