#!/usr/bin/env bash
# One-touch start: creates .venv on the first run, installs data-studio, starts the web server.
#
#   ./run.sh --sessions <folder> --classes <file> --recordings <folder> [data-studio serve options]
#   ./run.sh export --session <dir> --out <dataset>        # any other data-studio command
#
# Environment:
#   DATA_STUDIO_EXTRAS=yolo,groundingdino   what to install (default). Add sam / sam2; empty = no models
#                                           (enough for --detect-url). Changing it reinstalls on the next run.
#   DATA_STUDIO_VENV=.venv                  where the environment lives
#   PYTHON=python3                          interpreter for the environment (>= 3.10)
#   TORCH=auto|cuda|cpu                     torch build: auto = CUDA when nvidia-smi works on Linux
#   TORCH_INDEX_URL=...                     CUDA wheel index (default https://download.pytorch.org/whl/cu128)
#   DATA_STUDIO_REUSE_SITE=<site-packages>  reuse torch etc. from another environment instead of installing it
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
venv="${DATA_STUDIO_VENV:-$here/.venv}"
extras="${DATA_STUDIO_EXTRAS-yolo,groundingdino}"
python="${PYTHON:-python3}"
py="$venv/bin/python"
stamp="$venv/.data-studio-installed"
want="extras=$extras reuse=${DATA_STUDIO_REUSE_SITE:-} $(cksum < "$here/pyproject.toml")"

log() { echo "[data-studio] $*"; }

install() {
  if [ ! -x "$py" ]; then
    command -v "$python" >/dev/null 2>&1 || { echo "[data-studio] $python not found — set PYTHON=python3.12 (>= 3.10)" >&2; exit 1; }
    "$python" -c 'import sys; sys.exit(sys.version_info < (3, 10))' || { echo "[data-studio] $python is older than 3.10" >&2; exit 1; }
    log "creating $venv"
    if command -v uv >/dev/null 2>&1; then uv venv --quiet --python "$python" "$venv"; else "$python" -m venv "$venv"; fi
  fi
  if command -v uv >/dev/null 2>&1; then pip=(uv pip install --quiet --python "$py"); else "$py" -m pip install --quiet --upgrade pip; pip=("$py" -m pip install --quiet); fi

  if [ -n "${DATA_STUDIO_REUSE_SITE:-}" ]; then
    site="$("$py" -c 'import sysconfig; print(sysconfig.get_paths()["purelib"])')"
    echo "$DATA_STUDIO_REUSE_SITE" > "$site/_data_studio_reuse.pth"
    log "reusing packages from $DATA_STUDIO_REUSE_SITE"
  elif [ -n "$extras" ] && ! "$py" -c 'import torch' >/dev/null 2>&1; then
    mode="${TORCH:-auto}"
    if [ "$mode" = auto ]; then
      mode=cpu
      if [ "$(uname -s)" = Linux ] && command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi >/dev/null 2>&1; then mode=cuda; fi
    fi
    log "installing torch ($mode) — this is the big download"
    if [ "$mode" = cuda ]; then
      "${pip[@]}" torch torchvision --index-url "${TORCH_INDEX_URL:-https://download.pytorch.org/whl/cu128}"
    elif [ "$(uname -s)" = Linux ]; then
      "${pip[@]}" torch torchvision --index-url https://download.pytorch.org/whl/cpu
    else
      "${pip[@]}" torch torchvision
    fi
  fi

  log "installing data-studio${extras:+[$extras]}"
  "${pip[@]}" -e "$here${extras:+[$extras]}"
  case ",$extras," in
    *,sam2,*)
      if ! "$py" -c 'import sam2' >/dev/null 2>&1; then
        log "installing SAM2 from github.com/facebookresearch/sam2"
        "${pip[@]}" setuptools wheel   # --no-build-isolation builds with what is in the venv
        "${pip[@]}" --no-build-isolation --no-deps "git+https://github.com/facebookresearch/sam2.git"   # uses the torch already installed
      fi ;;
  esac
  echo "$want" > "$stamp"
}

if [ ! -f "$stamp" ] || [ "$(cat "$stamp")" != "$want" ]; then
  install
fi

case "${1:-}" in
  serve|export|--help|-h|--version) exec "$venv/bin/data-studio" "$@" ;;
  *) exec "$venv/bin/data-studio" serve "$@" ;;
esac
