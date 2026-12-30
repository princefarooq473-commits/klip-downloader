#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if ! python3 -c "import yt_dlp" >/dev/null 2>&1; then
  echo "Installing yt-dlp..."
  python3 -m pip install -r requirements.txt
fi

exec python3 server.py
