#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if command -v blood >/dev/null 2>&1; then
  echo "Running Blood backend..."
  blood run src/main.blood
else
  echo "blood CLI not found. Serving static web UI on http://127.0.0.1:8010"
  if command -v python3 >/dev/null 2>&1; then
    python3 -m http.server 8010 -d web
  elif command -v python >/dev/null 2>&1; then
    python -m http.server 8010 -d web
  else
    echo "No python available. Please install Blood toolchain or a static server." >&2
    exit 1
  fi
fi
