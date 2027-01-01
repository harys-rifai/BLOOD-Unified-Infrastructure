#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

git init
git remote add origin https://github.com/harys-rifai/BLOOD-Unified-Infrastructure.git 2>/dev/null || true
git add .
git commit -m "Initial commit: BLOOD Unified Monitoring V2 scaffold" || true
git branch -M main
git push -u origin main
