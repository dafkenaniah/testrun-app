#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1 || ! command -v python3 >/dev/null 2>&1; then
    echo "Building from source requires Node.js and Python 3."
    echo "Download a ready-to-run Mac ZIP from GitHub Releases if you do not want build tools."
    read -r -p "Press Return to close..."
    exit 1
fi
npm ci
npm run build-mac
open dist
