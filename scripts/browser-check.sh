#!/usr/bin/env bash
set -euo pipefail

# Start a disposable, muted, headless Chrome, run one browser check against
# it, and remove the browser's profile. The scripts/check-*.sh wrappers call
# this. Run it from the repository root, in a test container. The site must
# already be built and served.
#   scripts/browser-check.sh <tool> [chrome-flag...] -- [site-url] [tool-argument...]
if [[ ! -f /run/.containerenv && ! -f /.dockerenv ]]; then
  echo 'Run this check in a container, with Bun and Chrome installed.' >&2
  exit 1
fi
if ! command -v bun >/dev/null; then
  echo 'Bun is missing from the test container.' >&2
  exit 1
fi
check_tool="$1"
shift
check_flags=()
while (($#)) && [[ "$1" != -- ]]; do
  check_flags+=("$1")
  shift
done
(($#)) && shift
check_site="${1:-http://127.0.0.1:8000}"
(($#)) && shift
check_browser="${CHROME_BIN:-}"
if [[ -z "$check_browser" ]]; then
  for candidate in google-chrome chromium chromium-browser /opt/google/chrome/chrome; do
    if command -v "$candidate" >/dev/null; then
      check_browser="$(command -v "$candidate")"
      break
    fi
  done
fi
if [[ -z "$check_browser" || ! -x "$check_browser" ]]; then
  echo 'Chrome is missing. Install it in the container or set CHROME_BIN.' >&2
  exit 1
fi
check_profile="$(mktemp -d "${TMPDIR:-/tmp}/xp-browser-check.XXXXXX")"
check_browser_pid=''
cleanup() {
  if [[ -n "$check_browser_pid" ]]; then
    kill "$check_browser_pid" 2>/dev/null || true
    wait "$check_browser_pid" 2>/dev/null || true
  fi
  rm -rf "$check_profile"
}
trap cleanup EXIT
nice -n 10 "$check_browser" --headless=new --no-sandbox --disable-dev-shm-usage \
  --mute-audio "${check_flags[@]}" \
  --user-data-dir="$check_profile" --remote-debugging-port=0 \
  about:blank >"$check_profile/browser.log" 2>&1 &
check_browser_pid=$!
for ((attempt=0; attempt<100; attempt++)); do
  if [[ -s "$check_profile/DevToolsActivePort" ]]; then
    read -r check_port <"$check_profile/DevToolsActivePort"
    nice -n 10 bun "$check_tool" "$check_site" "http://127.0.0.1:$check_port" "$@"
    exit
  fi
  if ! kill -0 "$check_browser_pid" 2>/dev/null; then
    cat "$check_profile/browser.log" >&2
    exit 1
  fi
  sleep 0.1
done
echo 'Chrome did not start its debugger within 10 seconds.' >&2
exit 1
