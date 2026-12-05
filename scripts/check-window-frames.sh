#!/usr/bin/env bash
set -euo pipefail

# Check in a real browser that every program window's frame is closed: that
# no part of the desktop shows between a title bar and the frame's edges.
# See scripts/browser-check.sh.
#   scripts/check-window-frames.sh [site-url] [screenshot-directory]
exec "$(dirname "$0")/browser-check.sh" tools/check-window-frames.mjs -- "$@"
