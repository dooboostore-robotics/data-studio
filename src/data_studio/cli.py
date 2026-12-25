"""``data-studio`` command line.

    data-studio label  --root <sessions> --classes <file> [...]   # web labeler
    data-studio edit   --root <recordings>                         # web editor: cut recordings into episodes
    data-studio export --session <dir> [...] --out <dataset>       # labels → train/val/test
    data-studio export --format lerobot --root <recordings> --camera <topic> --lerobot-python <python>

Every ``label`` option can also come from an environment variable (shown in ``--help``).
"""
from __future__ import annotations

import argparse
import os
import sys
import tempfile
from pathlib import Path

from data_studio import __version__


def _env(name: str, default: str = "") -> str:
    return os.environ.get(name, default)


def label_parser(sub) -> argparse.ArgumentParser:
    p = sub.add_parser("label", help="run the web labeler", description="Run the web labeler.")
    p.add_argument("--host", default=_env("DATA_STUDIO_HOST", "127.0.0.1"),
                   help="bind address (DATA_STUDIO_HOST, default 127.0.0.1; 0.0.0.0 opens it to the network)")
    p.add_argument("--port", type=int, default=int(_env("DATA_STUDIO_PORT", "7860")), help="port (DATA_STUDIO_PORT, default 7860)")
    p.add_argument("--root", default=_env("DATA_STUDIO_ROOT", "sessions"),
                   help="folder of sessions to label (DATA_STUDIO_ROOT, default ./sessions)")
    p.add_argument("--classes", default=_env("DATA_STUDIO_CLASSES"),
                   help="class file: JSON list, JSON {classes, aliases} or one name per line (DATA_STUDIO_CLASSES, required)")
    p.add_argument("--datasets", default=_env("DATA_STUDIO_DATASETS", "datasets"),
                   help="where exported datasets go (DATA_STUDIO_DATASETS, default ./datasets)")
    p.add_argument("--import-from", default=_env("DATA_STUDIO_IMPORT_FROM"),
                   help="read-only folder of original sessions; 'Import' copies one into --root (DATA_STUDIO_IMPORT_FROM)")
    p.add_argument("--detect-url", default=_env("DATA_STUDIO_DETECT_URL"),
                   help="HTTP detection server for the 'http' drafter, e.g. http://127.0.0.1:8768 (DATA_STUDIO_DETECT_URL)")
    p.add_argument("--yolo-model", default=_env("DATA_STUDIO_YOLO_MODEL", "yolo11n.pt"),
                   help="default YOLO model: name or .pt/.onnx path (DATA_STUDIO_YOLO_MODEL, default yolo11n.pt)")
    p.add_argument("--prompt", default=_env("DATA_STUDIO_PROMPT"),
                   help="Grounding DINO prompt (DATA_STUDIO_PROMPT, default: built from the class names)")
    p.add_argument("--include", default=_env("DATA_STUDIO_INCLUDE"),
                   help="keep only drafts matching these comma-separated words (DATA_STUDIO_INCLUDE)")
    p.add_argument("--exclude", default=_env("DATA_STUDIO_EXCLUDE"),
                   help="drop drafts matching these comma-separated words (DATA_STUDIO_EXCLUDE)")
    p.add_argument("--static-box", action="append", default=None, metavar="LABEL:x0,y0,x1,y1[@MATCH]",
                   help="a box that is always at the same place (normalized coords) on images whose key contains MATCH; "
                        "repeatable (DATA_STUDIO_STATIC_BOXES, separated by ';')")
    p.add_argument("--train-command", default=_env("DATA_STUDIO_TRAIN_COMMAND"),
                   help="command shown after an export; {data} = dataset folder, {name} = its name (DATA_STUDIO_TRAIN_COMMAND)")
    p.add_argument("--sam2-checkpoint", default=_env("SAM2_CHECKPOINT", "models/sam2/sam2.1_hiera_tiny.pt"),
                   help="SAM2 checkpoint (SAM2_CHECKPOINT, default models/sam2/sam2.1_hiera_tiny.pt)")
    p.add_argument("--sam2-config", default=_env("SAM2_CONFIG", "configs/sam2.1/sam2.1_hiera_t.yaml"),
                   help="SAM2 config (SAM2_CONFIG)")
    p.add_argument("--sam-checkpoint", default=_env("SAM_CHECKPOINT", "models/sam/sam_vit_b_01ec64.pth"),
                   help="SAM1 checkpoint (SAM_CHECKPOINT, default models/sam/sam_vit_b_01ec64.pth)")
    p.add_argument("--sam-model-type", default=_env("SAM_MODEL_TYPE", "vit_b"), help="SAM1 model type (SAM_MODEL_TYPE)")
    return p


def run_label(args) -> None:
    from data_studio.classes import default_prompt, load_classes
    from data_studio.drafters.sam import SamRefiner
    from data_studio.labeling.labels import StaticBox
    from data_studio.labeling.server import Config, Drafters, serve

    if not args.classes:
        sys.exit("data-studio: --classes <file> is required (JSON list, JSON {classes, aliases} or one name per line)")
    try:
        classes, aliases = load_classes(args.classes)
        specs = args.static_box if args.static_box is not None else [s for s in _env("DATA_STUDIO_STATIC_BOXES").split(";") if s.strip()]
        statics = [StaticBox.parse(spec.strip()) for spec in specs]
    except (OSError, ValueError) as error:
        sys.exit(f"data-studio: {error}")
    unknown = [s.label for s in statics if s.label not in classes]
    if unknown:
        sys.exit(f"data-studio: static box labels are not classes: {', '.join(unknown)}")
    here = Path.cwd()
    absolute = lambda text: (here / Path(text).expanduser()).resolve()  # noqa: E731
    root = absolute(args.root)
    if not root.is_dir():
        sys.exit(f"data-studio: no such folder: {root} (--root)")
    config = Config(root=root, classes=classes, aliases=aliases, datasets=absolute(args.datasets),
                    import_from=absolute(args.import_from) if args.import_from else None,
                    prompt=args.prompt or default_prompt(classes), include=args.include, exclude=args.exclude,
                    static_boxes=statics, train_command=args.train_command)
    sam = SamRefiner(str(absolute(args.sam2_checkpoint)), args.sam2_config, str(absolute(args.sam_checkpoint)), args.sam_model_type)
    serve(args.host, args.port, config, Drafters(args.yolo_model, args.detect_url, sam))


def edit_parser(sub) -> argparse.ArgumentParser:
    p = sub.add_parser("edit", help="run the web editor for recordings", description="Cut recordings (srf bags) into episodes. The recordings are never written.")
    p.add_argument("--host", default="127.0.0.1", help="bind address (default 127.0.0.1; 0.0.0.0 opens it to the network, with a 6-digit PIN that travels unencrypted)")
    p.add_argument("--port", type=int, default=7861, help="port (default 7861)")
    p.add_argument("--root", required=True, help="folder with recordings (*.mcap, also in folders below)")
    p.add_argument("--scratch", default=str(Path(tempfile.gettempdir()) / f"data-studio-{os.getuid()}"),
                   help="throw-away pictures, 2 GB at most (default: the temporary folder)")
    bag_arguments(p)
    return p


def bag_arguments(p) -> None:
    p.add_argument("--srf", default="srf", help="the srf program (default: srf on the PATH)")
    p.add_argument("--datasets", default="datasets", help="where exported datasets go (default ./datasets)")
    p.add_argument("--lerobot-python", default="", help="Python that has lerobot installed, for exports")


def run_edit(args) -> None:
    from data_studio.studio.bag import Srf
    from data_studio.studio.export import Exporter
    from data_studio.studio.pictures import Pictures
    from data_studio.studio.server import Config, serve

    root = Path(args.root).expanduser().resolve()
    if not root.is_dir():
        sys.exit(f"data-studio: no such folder: {root} (--root)")
    exporter = Exporter(Path(args.datasets).expanduser().resolve(), args.srf, args.lerobot_python)
    serve(args.host, args.port, Config(root, Pictures(Path(args.scratch).expanduser().resolve(), Srf(args.srf)), exporter))


def export_lerobot(argv) -> None:
    from data_studio.studio.export import OPTIONS, Exporter
    from data_studio.studio.project import recordings, resolve

    p = argparse.ArgumentParser(prog="data-studio export --format lerobot", description="Episodes a person marked as success → LeRobot datasets.")
    p.add_argument("--root", required=True, help="folder with recordings")
    p.add_argument("--recording", action="append", help="one recording below --root; repeatable (default: all)")
    p.add_argument("--camera", action="append", dest="cameras", required=True, metavar="TOPIC", help="image topic; repeatable")
    for name in ("name", "state", "command", "velocity", "task"):
        p.add_argument(f"--{name}", default=OPTIONS[name], help=f"default: {OPTIONS[name] or 'none'}")
    for name in ("width", "height", "fps"):
        p.add_argument(f"--{name}", type=int, default=OPTIONS[name], help=f"default: {OPTIONS[name]}")
    p.add_argument("--failures", action="store_true", help="also episodes marked as failure")
    p.add_argument("--unseen", action="store_true", help="also episodes nobody has looked at")
    bag_arguments(p)
    args = p.parse_args(argv)
    root = Path(args.root).expanduser().resolve()
    exporter = Exporter(Path(args.datasets).expanduser().resolve(), args.srf, args.lerobot_python)
    try:
        plan = exporter.plan(root, [resolve(root, name) for name in args.recording or recordings(root)], {name: getattr(args, name) for name in OPTIONS})
        exporter.run(plan, lambda line: print(f"[data-studio] {line}", flush=True))
    except ValueError as error:
        sys.exit(f"data-studio: {error}")
    print(f"[data-studio] {plan['out']}")


def main(argv=None) -> None:
    parser = argparse.ArgumentParser(prog="data-studio", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--version", action="version", version=f"data-studio {__version__}")
    sub = parser.add_subparsers(dest="command", required=True)
    label_parser(sub)
    edit_parser(sub)
    sub.add_parser("export", help="export session labels as train/val/test", add_help=False)
    args, rest = parser.parse_known_args(argv)
    if args.command == "export":
        formats = argparse.ArgumentParser(add_help=False, allow_abbrev=False)
        formats.add_argument("--format", choices=("detection", "lerobot"), default="detection")
        kind, rest = formats.parse_known_args(rest)
        if kind.format == "lerobot":
            export_lerobot(rest)
        else:
            from data_studio.labeling.export import main as export_main
            export_main(rest)
    else:
        parser.parse_args(argv)
        (run_edit if args.command == "edit" else run_label)(args)


if __name__ == "__main__":
    main()
