#!/usr/bin/env bash
set -euo pipefail

# Check Flash mouse input in a real browser. See scripts/browser-check.sh.
#   scripts/check-flash-input.sh [site-url]
exec "$(dirname "$0")/browser-check.sh" tools/check-flash-input.mjs \
  --enable-unsafe-swiftshader --disable-background-timer-throttling -- "$@"
