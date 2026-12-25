#!/usr/bin/env bash
# Stops a running data-studio (Ctrl+C does the same in its terminal).
#
#   ./stop.sh               # the one on port 7860
#   ./stop.sh --port 7861
set -euo pipefail
port=7860
while [ $# -gt 0 ]; do
  case "$1" in
    --port) port="${2:?--port N}"; shift 2 ;;
    -h|--help) sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

pids=""
if command -v lsof >/dev/null 2>&1; then
  pids="$(lsof -nP -t -iTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)"
elif command -v ss >/dev/null 2>&1; then
  pids="$(ss -ltnpH "sport = :$port" 2>/dev/null | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort -u || true)"
fi
mine=""
for pid in $pids; do
  ps -o args= -p "$pid" 2>/dev/null | grep -q -E 'data[-_]studio' && mine="$mine $pid"
done
if [ -z "$mine" ]; then
  echo "[data-studio] nothing running on port $port"
  exit 0
fi

echo "[data-studio] stopping:$mine"
for pid in $mine; do kill -INT "$pid" 2>/dev/null || true; done
for _ in $(seq 1 30); do
  alive=0
  for pid in $mine; do kill -0 "$pid" 2>/dev/null && alive=1; done
  [ "$alive" = 0 ] && { echo "[data-studio] stopped"; exit 0; }
  sleep 0.2
done
echo "[data-studio] still running after 6 s → kill"
for pid in $mine; do kill -KILL "$pid" 2>/dev/null || true; done
echo "[data-studio] stopped (killed)"
