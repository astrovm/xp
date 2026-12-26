---
name: verify-xp
description: Verify Astro XP Start menu navigation, document saves, Calculator, offline downloads or Paint scroll bars with local fixtures and a disposable browser.
---

# Verify Astro XP

Run the relevant sections from a clean Git checkout in a disposable container.
Use the Bun version in `package.json`. Install the locked dependencies first,
then run with only loopback networking. Keep personal browser profiles,
cloud credentials and user files outside the container. The fixtures in
`tests/` supply catalog responses, storage and downloads.

```sh
git rev-parse HEAD
git status --short
bun --version
bun install --frozen-lockfile
```

## Open Explorer from Start

```sh
bun test --timeout 30000 ./tests/start-menu-navigation.test.ts
```

Find the `All Programs hover` result. The shell clock advances to 219 ms
with no flyout, then to 220 ms with one. Opening Windows Explorer from
Accessories must show My Documents and close the menus. A flyout left behind
or a missing window fails the journey.

## Save, reopen and recover a document

```sh
bun test --timeout 30000 ./tests/notepad-browser.test.ts ./tests/filesystem.test.ts ./tests/filesystem-persistence.test.ts
```

In `Notepad Save As`, saving `copy` creates `copy.txt` in My Documents.
Saving again and reopening must show `updated`. Canceling New keeps the
unsaved draft. Check the Recycle Bin case restores a deleted folder to My
Documents. In `rejects stale writes`, only one concurrent write succeeds at
first. After the other tab retries, reopening must show both files.

## Switch Calculator modes

```sh
bun test --timeout 30000 ./tests/calculator-engine.test.ts ./tests/calculator.test.ts
```

Check `Standard works left to right`. Entering `2+3*4=` gives `20.` in
Standard and `14.` in Scientific. The repeated-equals case must show `8.`
for `2+3==`. The `buttons calculate` test checks Standard through the window.
For display changes open Calculator on the local desktop using the server
below and compare the same mode at 1:1 with `docs/reference/calculator/`.

## Install a game and reopen it offline

```sh
bun test --timeout 30000 ./tests/game-library.test.ts ./tests/offline-worker.test.ts ./tests/shell-worker.test.ts
```

Check `serves installed game files from the cache` for the fixture bytes
`[4, 5]`. The full-cache case reports `Storage is full` and leaves neither
cached files nor metadata. The worker must prefer downloaded files and send
`ASTRO_FILE_MISSING` to open pages on a missing listed file. The workers use
in-memory responses.

For browser update changes, run `bun run preview`. Open the local URL in a
fresh profile. Choose **Astro XP Settings → Updates → Check Now** and check
for `Up to date.` on an unchanged build. Use separate profiles for preview
and development. The dev server clears service workers and Astro XP caches.

## Scroll in Paint

```sh
bun test --timeout 30000 ./tests/paint-scrollbars.test.ts
work=$(mktemp -d)
bun run build --output "$work/site"
bun run dev -- --no-sync --directory "$work/site"
```

Check `arrows scroll by sixteen pixels` and the canceled-touch case. Build
first because `--no-sync` serves the named directory without rebuilding.
The fresh output path keeps any earlier `dist/` intact.
When the server prints `Server running on http://127.0.0.1:8000`, run the
following in another shell in the same container with Chrome or Chromium
installed. Set `CHROME_BIN` if needed.

```sh
pictures=$(mktemp -d)
scripts/check-paint-scrollbars.sh http://127.0.0.1:8000 "$pictures"
```

Require `Paint's scroll bars match the Luna scroll bars.` and exit 0.
Inspect the Paint and reference PNGs for any pixel mismatch. A passing
Happy DOM test alone leaves the rendered result unverified.

## Evidence and cleanup

Record the revision, Bun version, commands, named results, pass, fail and
skip counts, and any missing observations. Zero matches, a required skip
or a build error leaves that check open. The browser script removes its
temporary profile. Stop the local server with Ctrl+C before switching
between dev and preview or finishing. Keep failure pictures outside the
checkout and check `git status --short` again. These checks cover the local
desktop and fixtures. They do not verify production migration or a real phone.
