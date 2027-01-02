# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). No version has been released yet.

## [Unreleased]

Version 0.0.1. The labeler moved here from the recycling robot app in
[srf-examples](https://github.com/dooboostore-robotics/srf-examples) (`recycling-ws/data-maker/labeler`), with its
history, and became a stand-alone tool.

### Changed

- The texts are in `configs/lang/` (were in `artifacts/lang/`).
- One server, one address: `data-studio serve --sessions … --classes … --recordings …` replaces `label` and `edit` (`--root` is now
  `--sessions` or `--recordings`, `DATA_STUDIO_ROOT` is `DATA_STUDIO_SESSIONS`). `/` is a front door with a button for each page. The PIN for
  other devices now guards the labeler too.
- The editor shows the first picture at the start of a recording, before it has arrived, instead of black.
- The pages have the same shape as the viewer of [srf-viz](https://github.com/dooboostore-robotics/srf-viz): `artifacts/web/{src,assets,dist}` and
  `artifacts/lang/*.yaml`. The labeler is TypeScript with Simple Web Component now, speaks Korean too, and is served with the
  content security policy of the editor. It looks and works as before.
- Both pages have a language list at the top; it switches at once, without opening the page again, and the browser keeps the choice.
- Labeler: switching the faces off takes them off the picture at once, not at the next change.

### Added

- The editor (`/editor`): cut recordings (srf bags) into episodes in the browser, mark success and failure, undo; cuts are kept
  next to the recording, which is never written. PIN for other devices, content security policy. [docs/editor.md](docs/editor.md)
- `data-studio export --format lerobot`: the marked episodes as a LeRobot v3.0 dataset with commands as actions.
- `data-studio` package (`pip install`, `data-studio serve | export`, `python -m data_studio`) and a one-touch `run.sh`
  that creates `.venv` (uv or venv), installs torch for the machine (CUDA / CPU / macOS) and starts the labeler; `stop.sh`.
- `--classes <file>`: JSON list, JSON `{classes, aliases}` or one class per line. Drafter words are matched to classes
  by name, alias, words or category; unmatched drafts are dropped.
- HTTP drafter (`--detect-url`): drafts from any detection server (`GET /health`, `POST /detect/<model>` with multipart
  `info` + `image`, boxes in 0..1000) — [docs/http-drafter.md](docs/http-drafter.md).
- Sessions can be any folder of images (flat, `<step>/`, or `<step>/<camera>/`); cameras are discovered, not fixed.
  The session format is documented in [docs/session-format.md](docs/session-format.md), with an example under `examples/`.
- `--static-box LABEL:x0,y0,x1,y1[@MATCH]` for things always in the same place (e.g. a gripper under a wrist camera).
- `--sessions`, `--datasets`, `--import-from`, `--train-command`, `--prompt`, `--include`, `--exclude`, SAM checkpoints:
  options and environment variables with defaults relative to the current directory.
- Unit tests (standard library `unittest`) and CI on Python 3.10 and 3.12.

### Changed

- The UI is in English.
- The class list, the Grounding DINO / YOLO word tables, the include / exclude defaults, the gripper box and the
  artifact paths of the recycling app are no longer built in; the app passes them as options.

### Removed

- The "our detector" drafter that imported the app's `tools/detector.py` — the HTTP drafter replaces it.
- The choco / matcha paper-carton color check (specific to the recycling app's classes).
