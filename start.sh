#!/usr/bin/env bash
# One-command start. Falls back to the bundled Node build when `node` is not on
# PATH (rootless image), installs dependencies if missing, then serves the app.
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  export PATH="/workspace/.local/node-v22.18.0-linux-x64/bin:$PATH"
fi

if [ ! -f .env ]; then
  echo "Missing .env — copy .env.example to .env and add your CoinGecko key." >&2
  exit 1
fi

[ -d node_modules ] || npm install --no-audit --no-fund
exec npm start
