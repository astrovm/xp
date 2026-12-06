#!/usr/bin/env bash
set -euo pipefail

# Compare Paint's scroll bars with the shell's Luna scroll bars in a real
# browser. See scripts/browser-check.sh.
#   scripts/check-paint-scrollbars.sh [site-url] [screenshot-directory]
# A headless Chrome reports no mouse, and then no scroll bar part becomes hot.
# The Blink settings give it a mouse: hover type "hover" and pointer type "fine".
exec "$(dirname "$0")/browser-check.sh" tools/check-paint-scrollbars.mjs \
  --blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4 \
  -- "$@"
