#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if command -v blood >/dev/null 2>&1; then
  echo "Starting BLOOD backend..."
  exec blood run src/main.blood
fi

echo "blood CLI not found. Install Blood from https://github.com/anomalyco/blood and run again." >&2
echo "The web/ files are static fallbacks; this launcher does not serve them without the Blood backend." >&2
exit 1
