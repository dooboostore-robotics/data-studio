English · [한국어](README_KO.md)

# data-studio

**It draws the boxes. You check them.** A small web app on your own computer that turns robot pictures into training data. [See it on the site](https://dooboostore-robotics.github.io/data-studio).

![Labeling page: a list of pictures, buttons, and a picture with two labeled boxes](docs/images/front/hero.jpg)

*The labeling page with the example session of this repo.*

| A model goes first | You decide | A split that is fair |
|---|---|---|
| Grounding DINO, YOLO or your own detector drafts the boxes. | Fix what is wrong, press Enter, next picture. Only reviewed pictures are exported. | Pictures of the same step look alike, so they never land in both training and test. |

## Try it: from labels to a dataset

The repo has a session with three pictures: one reviewed, one drafted, one without labels. Export it; this needs only Python:

```bash
PYTHONPATH=src python3 -m data_studio export \
  --session examples/minimal-session --out v1 --all
```

```text
[export] v1: train 2 · val 0 · test 0 images
[export]   cup/mug: 2
[export]   obstacle/gripper: 2
```

`--all` also takes the draft. For the page in the picture see [Quick start](#quick-start).

## Recordings into episodes

`data-studio serve --recordings` opens srf recordings (`*.mcap`) like a video editor: cut them into episodes, mark success and failure, undo, and export a LeRobot dataset for imitation learning. The recording itself is never written. The page also fits a phone screen. How: [the editor](docs/editor.md).

![The editor: camera pictures, joint values, and a time line with one piece](docs/images/editor.png)

## What is inside

Build and curate robot learning data — detection labels with model drafts, and imitation-learning episodes cut from recordings.

A model drafts the boxes, a person corrects them and marks the image reviewed, and the reviewed images are exported
as a train / val / test dataset. It runs as a small local web app (Python standard library server, one HTML page).

## Flow

```mermaid
flowchart LR
    S["session folder<br/>images"] --> D["drafter<br/>draws boxes"]
    D --> P["person<br/>corrects, reviews"]
    P --> L["labels.jsonl"]
    L --> X["export<br/>split by step"]
    X --> T["train · val · test"]
    T -. "train, serve" .-> D
```

Parts, threads, the HTTP API and the states of an image: [architecture](docs/architecture.md).

- **Any robot, any camera.** Input is a [session folder](docs/session-format.md): images in step / camera folders, or
  just a folder of photos. Any robot can feed data-studio by writing that format; the collectors in
  [srf-examples `recycling-ws/data-maker`](https://github.com/dooboostore-robotics/srf-examples/tree/main/examples/recycling-ws/data-maker)
  are reference collectors.
- **Your classes.** The class list comes from a file you pass (`--classes`); nothing is built in.
- **Pluggable drafters.** Grounding DINO (text prompt), YOLO (ultralytics, COCO or your own weights), any detection
  server over HTTP (`--detect-url`, e.g. the detector you are training), and SAM2 / SAM to refine a box into a mask.

## Quick start

```bash
git clone https://github.com/dooboostore-robotics/data-studio.git && cd data-studio && ./run.sh --sessions examples --classes examples/classes.json
# → http://127.0.0.1:7860/
```

`run.sh` creates `.venv` on the first run (with [uv](https://github.com/astral-sh/uv) if present, else
`python -m venv`), installs data-studio with the YOLO and Grounding DINO drafters — torch is picked for your machine:
CUDA when `nvidia-smi` works on Linux, else CPU (`TORCH=cuda|cpu` to force) — and starts the labeler. Later runs start
right away. Stop it with Ctrl+C or `./stop.sh` (`--port N`).

| `run.sh` environment | Default | Meaning |
|---|---|---|
| `DATA_STUDIO_EXTRAS` | `yolo,groundingdino` | What to install: `yolo`, `groundingdino`, `sam`, `sam2`. Empty (`DATA_STUDIO_EXTRAS=`) = no models — small and quick, enough with `--detect-url`. Changing it reinstalls. |
| `DATA_STUDIO_VENV` | `.venv` | Where the environment lives |
| `PYTHON` | `python3` | Interpreter for the environment (≥ 3.10) |
| `TORCH` · `TORCH_INDEX_URL` | `auto` · `…/whl/cu128` | torch build and CUDA wheel index |
| `DATA_STUDIO_REUSE_SITE` | — | A `site-packages` folder of another environment to reuse torch etc. from (saves disk) |

### With pip

```bash
pip install "data-studio[yolo,groundingdino] @ git+https://github.com/dooboostore-robotics/data-studio.git"
data-studio serve --sessions ./sessions --classes ./classes.json --recordings ./recordings
data-studio export --session ./sessions/run_1 ./sessions/run_2 --out ./datasets/v1
python -m data_studio --help
```

Extras: `yolo` (ultralytics), `groundingdino` (transformers + torch), `sam` (segment-anything), `sam2` (its
dependencies — SAM2 itself is installed from GitHub by `run.sh`; with pip:
`pip install --no-build-isolation --no-deps git+https://github.com/facebookresearch/sam2.git`), `all`. Without extras
the labeler still runs: hand labeling, copying the previous image's boxes, the HTTP drafter and export.

## Classes

`--classes` takes one of:

```text
cup/mug            # text: one class per line
bottle/plastic
```

```json
["cup/mug", "bottle/plastic"]
```

```json
{"classes": ["cup/mug", "cup/paper", "bottle/plastic"],
 "aliases": {"paper cup": "cup/paper", "cup": "cup/mug", "bottle": "bottle/plastic"}}
```

A `category/name` form is common: `category` is stored next to the class in the labels. Drafters produce their own
words (a Grounding DINO phrase, a COCO name); a word becomes a class when it is a class name, contains an alias
(checked in file order), has the same words as a class (or its part after `/`), or names a category (its first class).
Anything else is dropped rather than guessed. See [`examples/classes.json`](examples/classes.json).

## Options

`data-studio serve --help` lists them all; each also reads an environment variable.

| Option | Environment | Default | Meaning |
|---|---|---|---|
| `--sessions` | `DATA_STUDIO_SESSIONS` | off | Folder of sessions to label (the UI can also open a folder below it) |
| `--recordings` | `DATA_STUDIO_RECORDINGS` | off | Folder with recordings to cut ([the editor](docs/editor.md)). At least one of `--sessions` and `--recordings` |
| `--classes` | `DATA_STUDIO_CLASSES` | with `--sessions` | Class file (above) |
| `--datasets` | `DATA_STUDIO_DATASETS` | `./datasets` | Where exports go: `<datasets>/<name>/{train,val,test}/labels.jsonl` |
| `--host` · `--port` | `DATA_STUDIO_HOST` · `DATA_STUDIO_PORT` | `127.0.0.1` · `7860` | Address (`0.0.0.0` opens it to the network — other devices type a PIN) |
| `--import-from` | `DATA_STUDIO_IMPORT_FROM` | off | Read-only folder of original sessions; **Import** copies one into `--sessions` |
| `--detect-url` | `DATA_STUDIO_DETECT_URL` | off | Detection server for the HTTP drafter, e.g. `http://127.0.0.1:8768` |
| `--yolo-model` | `DATA_STUDIO_YOLO_MODEL` | `yolo11n.pt` | YOLO weights: name or `.pt` / `.onnx` path. The page may choose only files in the same folder |
| `--prompt` | `DATA_STUDIO_PROMPT` | from the class names | Grounding DINO prompt |
| `--include` · `--exclude` | `DATA_STUDIO_INCLUDE` · `DATA_STUDIO_EXCLUDE` | — | Keep only / drop drafts matching these comma-separated words (also editable in the UI) |
| `--static-box LABEL:x0,y0,x1,y1[@MATCH]` | `DATA_STUDIO_STATIC_BOXES` (`;`-separated) | — | Something always at the same place, e.g. a gripper under a wrist camera (below). Repeatable. |
| `--train-command` | `DATA_STUDIO_TRAIN_COMMAND` | — | Shown after an export, ready to copy; `{data}` = the dataset folder, `{name}` = its name |
| `--sam2-checkpoint` · `--sam2-config` | `SAM2_CHECKPOINT` · `SAM2_CONFIG` | `models/sam2/sam2.1_hiera_tiny.pt` · `configs/sam2.1/sam2.1_hiera_t.yaml` | SAM2 ([tiny checkpoint](https://dl.fbaipublicfiles.com/segment_anything_2/092824/sam2.1_hiera_tiny.pt)) |
| `--sam-checkpoint` · `--sam-model-type` | `SAM_CHECKPOINT` · `SAM_MODEL_TYPE` | `models/sam/sam_vit_b_01ec64.pth` · `vit_b` | SAM1 fallback ([vit_b checkpoint](https://dl.fbaipublicfiles.com/segment_anything/sam_vit_b_01ec64.pth)) |

Relative paths are relative to the current directory. Models are loaded on first use; the device order is CUDA → MPS
→ CPU. `GET /api/health` shows each drafter's state.

## Drafters

| Drafter | Use | Notes |
|---|---|---|
| **Grounding DINO** | Boxes from a text prompt — no training needed | `IDEA-Research/grounding-dino-tiny`, downloaded on first use |
| **YOLO** | Boxes from ultralytics weights | A model trained on your classes is used as is; COCO names go through aliases |
| **Detection server (HTTP)** | Boxes from any model behind an HTTP endpoint | [Protocol](docs/http-drafter.md). Typical loop: label a little, train, serve, let it draft the rest. |
| **SAM2 / SAM** | Refines a selected box into a mask (`Refine with SAM`, `R`) | Tighter box, outline (`polygon`) and orientation. When configured, every drafted box also gets an outline. |

Cleanup after drafting (server side): include / exclude lists (substring match on class, category and the drafter's
own word); a big box that encloses a smaller one is dropped (checkbox); near-duplicates keep the best score.
Filtered-out boxes are shown as grey dashed lines — right-click one to use it anyway or add it to the include list.

**Static boxes.** `--static-box obstacle/gripper:0.28,0.46,1,1@/rs_color/` describes something that is always in the
same place on images whose key contains `/rs_color/` (normalized coordinates). When drafting such an image, drafted
boxes that sit mostly inside that region and reach its bottom edge are dropped (models love to see objects in a
gripper), and one fixed box with that class is added (the **Add static boxes** checkbox). The label must be a class.

## Workflow

1. Pick the session, camera, step and view (all / unlabeled / unreviewed / reviewed).
2. Set *new image* to **Copy previous (else auto)**.
3. First image: **Auto label (A)** → fix boxes and classes → **Enter** (saved as reviewed, on to the next unreviewed image).
4. Next image: the previous boxes are already copied. Drag the ones that moved, or nudge with `Shift+arrow` → **Enter**.
5. **Review all** marks the unreviewed images of the current view as reviewed with their boxes as they are.
6. For many images, **Auto all unlabeled/unreviewed (Shift+A)** — skips reviewed and hand-edited images.

Drafts, copies and edits are saved immediately without changing the review state; `S`, **Save**, `Enter` and
**✓ Review & next** save as reviewed. List dots: green = reviewed, orange = draft, grey = no labels.

Keys: `Enter` review · next unreviewed · `Shift+Enter` review · next · `←/p` `→/n` previous · next · `a` auto ·
`Shift+A` auto all · `c` copy previous · `s` save · `r` SAM · `Delete` delete box · `Tab` next box · `1`–`9`, `0` class ·
`Ctrl+Z` undo · `L` lying / upright · `[` `]` long axis ∓5° · `Shift+L` clear angle · wheel zoom ·
middle button / Space+drag pan · `f` original size · `Esc` deselect · right-click a box = class menu.

**Orientation.** Lying objects carry `lying` and `axis_deg` (pink line): set from the SAM mask shape, or by hand (`L`,
`[` `]`, drag the line end). **Set directions** fills the default facing from the long axis.
**Faces.** Labels with a camera and 3D object poses (from a simulator) show each object's faces in color.

**Import and restore.** With `--import-from`, **Import** copies an original session into `--sessions` (never overwriting)
and remembers where it came from; **Restore original** / **Restore all** put the original labels back. Originals are
never opened for editing — re-running a collector that overwrites them cannot destroy reviewed labels.

## Export

**Export dataset** at the top: pick sessions, a name (default: the next free `vN`) → `<datasets>/<name>/{train,val,test}/labels.jsonl`,
boxes per class, and the `--train-command` filled in. Only reviewed images by default (a checkbox includes drafts).
An existing name is never overwritten. From a terminal:

```bash
data-studio export --session sessions/run_1 sessions/run_2 --out datasets/v1     # --all: include drafts
```

- Split **by step** (the first folder of the image key): steps are counted in name order per session, `index % 10 == 8` → val,
  `== 9` → test, the rest train. Images within a step are nearly identical, so a per-image split would leak train into val/test.
- Each line is the label row with `image` as an absolute path ([fields](docs/session-format.md#labelsjsonl)).
  Labels whose image is gone are dropped.

## Layout

```text
src/data_studio/
├── cli.py            data-studio serve | export
├── classes.py        class files, matching drafter words to classes
├── labeling/         detection labeling: what the page asks (api), sessions, label geometry, export
├── studio/           the editor: what the page asks (api), reading recordings, cuts, LeRobot export
├── server.py         the web server of both pages, the PIN for other devices
├── page.py           hands out the built pages
└── drafters/         grounding_dino · yolo · http · sam
artifacts/web/        the pages: src and assets (TypeScript, only needed to change them), dist (built)
artifacts/lang/       their texts, one YAML file per language
docs/                 architecture, the editor, session format, HTTP drafter protocol
examples/             classes.json, a minimal session
tests/                unittest, no extra dependencies
```

## Roadmap

- Detection labels straight from a recording; depth pictures and 3D views in the editor.
- Other supervised-learning datasets built from the same sessions.

## Development

```bash
python -m pip install -e .
python -m unittest discover -s tests
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE)
