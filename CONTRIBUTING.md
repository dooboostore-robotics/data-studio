# Contributing to data-studio

Thank you for helping out! data-studio builds and curates robot learning data — today a detection labeler with model
drafts. It is published by the [dooboostore-robotics](https://github.com/dooboostore-robotics) organization and is
used as a git submodule by [srf-examples](https://github.com/dooboostore-robotics/srf-examples), but it does not depend
on srf or on any robot: its input is the [session format](docs/session-format.md).

Please read and follow our [Code of Conduct](CODE_OF_CONDUCT.md).

## Getting the code and running the tests

Requirements: Python ≥ 3.10. The tests need nothing beyond the package's own dependency (Pillow) — no GPU, no model
downloads.

```bash
git clone https://github.com/dooboostore-robotics/data-studio.git
cd data-studio
python -m venv .venv && .venv/bin/python -m pip install -e .
.venv/bin/python -m unittest discover -s tests
```

To try the UI: `./run.sh --sessions examples --classes examples/classes.json` (add `DATA_STUDIO_EXTRAS=` in front to skip
the model libraries).

## Where things live

- `src/data_studio/labeling/` — the labeler: HTTP API (`api.py`), session folders (`sessions.py`), label
  geometry and cleanup (`labels.py`), dataset export (`export.py`).
- `src/data_studio/drafters/` — one module per drafter. A drafter imports its heavy library on first use and has
  `detect(...) -> (objects, device)` and `health()`.
- `src/data_studio/studio/` — the editor for recordings: HTTP API (`api.py`), PIN (`login.py`), reading srf bags
  (`bag.py`, `pictures.py`), cuts (`project.py`), LeRobot export (`export.py`, `to_lerobot.py`).
- `artifacts/web/` — both pages, TypeScript: `src/pages/` (`HomePage`, `LabelerPage`, `EditorPage`), `src/components/`, `src/utils/`; `assets/` is copied as it is.
  `artifacts/lang/` — their texts, one YAML file per language. After a change run `artifacts/web/build.sh` and commit `artifacts/web/dist/` with it.
  See [the page](docs/editor.md#the-page). `src/data_studio/server.py` is the one web server, `page.py` finds the built pages.

New kinds of data get their own subpackage next to `labeling/`.

## Coding style

- Prefer the Python standard library. Model libraries stay optional extras; the core must run without them.
  Do not add a new required dependency without discussing it in an issue first.
- [`.editorconfig`](.editorconfig) sets UTF-8, LF line endings and indentation (4 spaces for Python, 2 for HTML / JS).
- Write comments, documentation, UI text, commit messages and PR descriptions in English.
- Nothing robot- or app-specific in the code: class lists, paths and quirks come from options.

## Commits and pull requests

- Keep pull requests small and focused: one change per PR. Open an issue first for larger changes.
- Add or update tests for every logic change; make sure all tests pass. For UI changes, say which browser you tried.
- Update [`README.md`](README.md), the docs and [`CHANGELOG.md`](CHANGELOG.md) (under `[Unreleased]`) in the same PR
  when behavior, options or file formats change. A change to the session or label format must keep existing files readable.
- Write commit subjects in the imperative mood, about 72 characters at most. A `type(scope):` prefix such as
  `feat(labeler):` or `fix(export):` is welcome.
- Fill in the pull request template.

## Reporting bugs and requesting features

Use [GitHub issues](https://github.com/dooboostore-robotics/data-studio/issues/new/choose). For a bug, include the steps to
reproduce, what you expected and what happened, your OS, Python version and browser, the commit, and the server output.

Please do **not** report security vulnerabilities in public issues — see [SECURITY.md](SECURITY.md).

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE) of this repository.
