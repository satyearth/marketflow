#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 22.18 or newer is required to run MarketFlow."
  echo "Install Node.js 22 LTS from https://nodejs.org/ (or 'brew install node@22' on macOS)."
  exit 1
fi

if [ ! -d "node_modules/react" ]; then
  echo "First-time setup: installing dependencies and building MarketFlow..."
  node scripts/install.mjs --if-needed
fi

exec node scripts/launch.mjs "$@"
