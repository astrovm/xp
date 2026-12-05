#!/usr/bin/env bash
set -euo pipefail

# Compare Paint's scroll bars with the shell's Luna scroll bars in a real
# browser. Run in a test container. The site must already be built and served.
#   scripts/check-paint-scrollbars.sh [site-url] [screenshot-directory]
if [[ ! -f /run/.containerenv && ! -f /.dockerenv ]]; then
  echo 'Run this check in a container, with Bun and Chrome installed.' >&2
  exit 1
fi
if ! command -v bun >/dev/null; then
  echo 'Bun is missing from the test container.' >&2
  exit 1
fi
paint_browser="${CHROME_BIN:-}"
if [[ -z "$paint_browser" ]]; then
  for candidate in google-chrome chromium chromium-browser /opt/google/chrome/chrome; do
    if command -v "$candidate" >/dev/null; then
      paint_browser="$(command -v "$candidate")"
      break
    fi
  done
fi
if [[ -z "$paint_browser" || ! -x "$paint_browser" ]]; then
  echo 'Chrome is missing. Install it in the container or set CHROME_BIN.' >&2
  exit 1
fi
paint_profile="$(mktemp -d "${TMPDIR:-/tmp}/xp-paint-scrollbars.XXXXXX")"
paint_browser_pid=''
cleanup() {
  if [[ -n "$paint_browser_pid" ]]; then
    kill "$paint_browser_pid" 2>/dev/null || true
    wait "$paint_browser_pid" 2>/dev/null || true
  fi
  rm -rf "$paint_profile"
}
trap cleanup EXIT
# A headless Chrome reports no mouse, and then no scroll bar part becomes hot.
# The Blink settings give it a mouse: hover type "hover" and pointer type "fine".
nice -n 10 "$paint_browser" --headless=new --no-sandbox --disable-dev-shm-usage \
  --mute-audio \
  --blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4 \
  --user-data-dir="$paint_profile" --remote-debugging-port=0 \
  about:blank >"$paint_profile/browser.log" 2>&1 &
paint_browser_pid=$!
for ((attempt=0; attempt<100; attempt++)); do
  if [[ -s "$paint_profile/DevToolsActivePort" ]]; then
    read -r paint_port <"$paint_profile/DevToolsActivePort"
    nice -n 10 bun tools/check-paint-scrollbars.mjs "${1:-http://127.0.0.1:8000}" "http://127.0.0.1:$paint_port" ${2:+"$2"}
    exit
  fi
  if ! kill -0 "$paint_browser_pid" 2>/dev/null; then
    cat "$paint_profile/browser.log" >&2
    exit 1
  fi
  sleep 0.1
done
echo 'Chrome did not start its debugger within 10 seconds.' >&2
exit 1
