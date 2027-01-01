#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if command -v blood >/dev/null 2>&1; then
  echo "Starting Blood backend..."
  exec blood run src/main.blood
fi

echo "blood CLI not found; serving static UI on http://127.0.0.1:8080"
if command -v node >/dev/null 2>&1; then
  exec node server.js
elif command -v bun >/dev/null 2>&1; then
  exec bun server.js
elif command -v python3 >/dev/null 2>&1; then
  exec python3 -m http.server 8080 -d web
else
  echo "Install Node.js (recommended) or the Blood toolchain." >&2
  exit 1
fi
