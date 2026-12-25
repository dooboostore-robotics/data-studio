#!/usr/bin/env bash
# web/src → src/data_studio/web/studio/studio.js. Only for changing the page: running data-studio needs neither Node nor this.
#   ./build.sh [pnpm install options, e.g. --offline]
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -f ../../dooboostore-develop/packages/@dooboostore/simple-web-component/src/index.ts ]; then
  echo "[data-studio] the page is built with SWC from the packages repository, next to data-studio. Get it with (in $(cd .. && pwd)):" >&2
  echo "  git clone https://github.com/dooboostore-develop/packages.git ../dooboostore-develop/packages" >&2
  exit 1
fi
pnpm install --frozen-lockfile "$@"
node build.mjs
node_modules/.bin/tsc --noEmit | grep '^src' && exit 1   # shortcut: SWC's own sources do not pass strict, only ours are looked at; drop the grep when they do
node --test test/*.test.mjs
