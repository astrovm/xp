# Astro XP

**Classic games and Windows XP apps, right in your browser.**

A Windows XP-style desktop that runs in your browser. Play classic games and use selected original Windows XP applications without installing anything.

## 🚀 Use

- Open [xp.4st.li](https://xp.4st.li/). There's nothing to install.
- Used flash.4st.li before? Open it once. Your files, saves, settings and games move to xp.4st.li.
  - Safari asks for one click on **Move my files**.
  - Still have an old tab open? Close it and open flash.4st.li again.
- Want a game offline? Open an included game once, or download it in **Settings → Games**.

## Features

- **XP shell.** Explorer, Paint, Notepad, Pinball, themes, and settings.
- **Original XP apps.** Such as Calculator and the card games.
- **Real windows.** Drag game windows around, switch tasks, go fullscreen, and set the volume.
- **Find games fast.** Favorites, recently played, categories, search, and deep links.
- **Offline play.** With optional downloads for individual games.
- **Internet Games.** A catalog backed by Flashpoint Archive.

## Offline and updates

- **The shell is cached automatically.** The XP desktop works offline without doing anything.
- **Included games cache themselves.** Opening one starts a background download so it works offline next time.
- **Manage downloads.** **Settings → Games** downloads or removes games one at a time or all together.
- **Runtimes load on demand.** The shared Ruffle and ScummVM runtimes download only when a game needs them.
- **Updates don't interrupt you.** They install in the background and leave the current page alone.
- **Switching versions.** Reopen the site to get the new version, or press **Update Now** to reload right away.
- **Updates download only what changed.** Every file is named after its content, so unchanged files are never downloaded again.
- **Open tabs catch up.** If a new version removed a file an open tab still needs, a dialog offers to reload.
- **Internet Games are stored separately.** They live in IndexedDB and Cache Storage.
- **GameZIP titles install completely.** Legacy titles cache extra files as the game requests them.

Installing Internet Games needs a browser with IndexedDB, OPFS, and streaming responses.

## Your files

- **Download files to your computer.** Right-click a file and select **Download to Computer** on the desktop, or **Send To → Download to Computer** in Explorer.
- **Each document is saved on its own.** Documents are separate IndexedDB records.
- **Old files come along.** Older localStorage files migrate automatically in a single transaction, and the old snapshot is kept as a recovery backup.
- **Saves are real saves.** A save finishes only after the database commits it.
- **Multiple tabs are safe.** Any tab can write, but if another tab changed the same file first, the save is rejected so the editor keeps its draft.

<details>
<summary><b>Getting started (development)</b></summary>

Install the Bun version pinned in `package.json`. CI reads the same pin.

```bash
bun install --frozen-lockfile
bun run dev
```

Then open <http://127.0.0.1:8000>.

The development server:

- builds the site into `dist/`
- watches the build inputs and rebuilds on change
- reloads open tabs after each successful build
- serves the local `/api/games` proxy that Internet Games uses
- starts immediately when `dist/` is already current

| Flag        | What it does                     |
| ----------- | -------------------------------- |
| `--rebuild` | Forces a fresh build             |
| `--no-sync` | Serves the existing output as is |

```bash
bun run dev -- --rebuild
```

### Testing offline updates

```bash
bun run preview
```

Preview serves the real production service worker and gives every rebuild a new local version. It does not reload the page for you. Use **Astro XP Settings** → **Updates** → **Check Now** to walk through the update flow.

### XP reference VM

```bash
bun run xp:vm --instance <name>
```

This starts an isolated Windows XP VM to compare against. Changes are discarded when it stops, so several sessions can share one base disk. Pass `--write-base` only when a change must be saved to that disk.

By default the VM uses the Cirrus adapter of the original reference captures, up to 1280×1024. Pass `--vga std` for 1920×1080 at 32-bit color. That mode uses the free [VBEMP](http://bearwindows.zcm.com.au/vbemp.htm) display driver (`vbempk.zip`, VBE20/XP/PNP), installed in the base disk. It is the only software in the VM that isn't from the XP SP3 ISO.

The VM has an AC97 sound card, with Intel's driver from the XP ISO installed in the base disk, so the tray **Volume** icon and **Volume Control** work. It plays into a silent backend; `--audio-output <file.wav>` records it instead, and `--sound none` removes it.

The VM has no network adapter. Pass `--nic user,model=rtl8139,restrict=on` for one with no Internet access, for pages such as Task Manager's **Networking**.

Type commands into the VM's terminal, or send them from another shell. Each `send` waits for its command to finish:

```bash
bun tools/xp-vm.ts send until 960 1062 225ad9 240000  # wait for the 1920x1080 taskbar
bun tools/xp-vm.ts send chord ctrl shift esc
bun tools/xp-vm.ts send wait                          # until the screen settles
bun tools/xp-vm.ts send click 120 76                  # in screen pixels
bun tools/xp-vm.ts send screenshot /tmp/xp.png
```

`send` finds the running VM on its own; pass `--instance <name>` when several are running. Run `help` for every command.

The [fidelity roadmap](docs/XP-FIDELITY-ROADMAP.md) lists known taskbar gaps, finished reference passes, and the remaining areas in priority order.

</details>

<details>
<summary><b>Checks</b></summary>

Run these before pushing:

| Command                 | What it runs                           |
| ----------------------- | -------------------------------------- |
| `bun run quality`       | Prettier and ESLint                    |
| `bun run test`          | typecheck, asset validation, and tests |
| `bun run check`         | typecheck and asset validation         |
| `bun run test:coverage` | tests with first-party coverage        |

Typechecking uses the native TypeScript 7 compiler from `@typescript/native`. TypeScript 6 stays installed because TypeScript ESLint still needs it.

Tests run in 4 parallel worker processes. More workers barely speed them up and slow down the rest of the computer. Each test file groups its tests under a `describe` that names the subject, and each test name is a lowercase, present-tense behavior that reads as a sentence after it, for example `Flash URL router` › `rejects ambiguous and unsafe routes`. Shell tests move XP timers forward with `shell.advanceTime(ms)` from `tests/helpers/shell-harness.ts` instead of waiting in real time.

To check Flash mouse input in a real browser, run `scripts/check-flash-input.sh http://127.0.0.1:8000` inside a test container with Bun and Chrome. Start the development server first. The script starts a disposable, muted browser, checks six display ratios with a generated SWF, and removes the browser profile when it exits. It checks ActionScript mouse coordinates, trusted clicks, and pointer capture. It does not install Chrome or start the site server. Set `CHROME_BIN` if Chrome is outside the usual paths.

To check Paint's scroll bars in a real browser, run `scripts/check-paint-scrollbars.sh http://127.0.0.1:8000` inside a test container with Bun and Chrome. Start the development server first. Paint draws its scroll bars with elements, so that a finger can use them. The script compares them, pixel by pixel, with the scroll bars that Chrome draws for the other windows, in each color scheme, with one and with two scroll bars, and with the mouse on each part. Give a directory as the second argument to save the pictures that differ.

To check the window frames in a real browser, run `scripts/check-window-frames.sh http://127.0.0.1:8000` inside a test container with Bun and Chrome. Start the development server first. A frame is a title bar and three edges, drawn as separate parts. The script opens each program and the About Windows dialog on a phone screen at a scale of 2.625, on a desktop screen, and on a desktop screen at 125%, in each color scheme. It checks each program restored and maximized. It maximizes a program as Task Manager does, so it also maximizes a program that has no Maximize button. It fails if the desktop shows through a frame, or if a window's face shows outside an edge. Give a directory as the second argument to save a picture of each fault. The run takes about 5 minutes.

The check has these limits:

- It does not open a picture viewer, which needs a file, or the dialogs that a program shows after it starts. A dialog that a program shows when it starts, such as Spider Solitaire's, is checked only where it is outside the program's window.
- It gives the face of each Luna window an orange color, which no frame has, because Silver's frame is near to the color of Silver's face. The pictures of faults show that color.
- At a scale that is not a whole number, Chrome draws a window up to about one device pixel away from the box that the page reports. The check then finds the window's outline in the picture. It does not check the outermost pixel of each corner there, and it does not check a pixel inside the box of another window.
- It runs in headless Chrome. No real phone was measured.

`tools/window-frame-faults.mjs` finds the faults in the pictures. `tests/window-frame-faults.test.ts` gives it pictures with known faults.

The three browser checks start Chrome through `scripts/browser-check.sh` and talk to it through `tools/chrome-page.mjs`.

`bun run test:coverage` instruments first-party code with Istanbul, including the classic scripts the shell harness loads into Happy DOM. It writes an HTML report to `coverage/index.html` and fails unless lines, statements, functions, and branches are all at 100%. Instrumentation slows the suite, so this run allows each test 30 seconds. It runs the tests in 4 shards, one after another, because each test process keeps every Happy DOM window it opened until it exits. One run of all tests in the same processes needs about 20 GB. CI enforces the same threshold on every pull request.

Mutation testing checks that the tests notice when the code changes. Stryker changes a line a little, one change at a time, and runs the tests that reach it:

```bash
bun run scripts/mutants.ts diff origin/main   # the lines this branch changed
bun run scripts/mutants.ts part 3 64          # the 4th of 64 equal parts of all source lines
```

It only changes the TypeScript the coverage gate counts, listed in `coverage-scope.json` (`catalog/`, `rtc/`, `worker/` and the tools that have tests), and runs the tests that load that code. The browser scripts in `site/` are not mutated: the tests run them inside Happy DOM windows, where Stryker cannot switch a change on. It never blocks a merge. On a pull request, one comment lists the changes no test noticed. Every Saturday a quarter of the 64 parts runs, and what lived goes in the open "Missed mutants" issue. A real gap gets its own pull request; a change that keeps the same behavior can be ignored.

</details>

<details>
<summary><b>Project layout</b></summary>

| Path                                | Contents                                                   |
| ----------------------------------- | ---------------------------------------------------------- |
| `site/apps/`                        | First-party applications, manifests, and lifecycle modules |
| `site/js/shell/`                    | Desktop, windows, taskbar, Start menu, and shell services  |
| `site/js/apps/`                     | Temporary shell adapters used by application modules       |
| `site/css/shell/`, `site/css/apps/` | Shell and application styles                               |
| `site/assets/xp/`                   | Assets extracted from the configured Windows XP media      |
| `native/pinball/`                   | MIT Space Cadet source for the Pinball WebAssembly build   |
| `worker/`                           | Cloudflare Worker for the Internet Games catalog           |
| `tools/`                            | Build, validation, and asset maintenance scripts           |
| `tests/`                            | Bun and TypeScript tests                                   |
| `dist/`                             | Generated production build, ignored by Git                 |

</details>

<details>
<summary><b>Games and applications</b></summary>

Catalog games live in `site/js/games.js`.

| Game kind                                    | `type`     |
| -------------------------------------------- | ---------- |
| Ruffle                                       | `"swf"`    |
| Embedded HTML5, js-dos, ScummVM, and reVCDOS | `"iframe"` |

XP applications are web-native rebuilds, one folder each in `site/apps/` and registered in `site/apps/index.js`. Windows XP Pinball runs its MIT Space Cadet WebAssembly build from `site/apps/pinball/`.

</details>

<details>
<summary><b>How Internet Games installs work</b></summary>

Installing a game streams the download into a temporary file in the browser's private filesystem (OPFS), validates the ZIP index, and extracts one file at a time into Cache Storage. Reads are bounded, and sizes and CRCs are checked. If the install is cancelled or fails, partial cache entries and the temporary archive are removed. This needs a browser with IndexedDB, OPFS, and streaming responses.

</details>

<details>
<summary><b>Deployment</b></summary>

Pull requests run formatting, lint, tests, the coverage check, and a production build. The protected `main` branch requires passing PR checks. Pushes to `main` build the site, deploy it with the catalog Worker to Cloudflare (Workers static assets), and smoke-test production.

CI needs these GitHub Actions secrets:

| Secret                  | Value                                                                                                 |
| ----------------------- | ----------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID                                                                                 |
| `CLOUDFLARE_API_TOKEN`  | Token with **Workers Scripts: Edit** on the account and **Workers Routes: Edit** on the `4st.li` zone |

To deploy the site and Workers by hand, start from a clean checkout of a pushed commit. The version comes from that commit, so uncommitted changes would ship under a version that doesn't match them.

Every file except `index.html`, `capture.html`, `sw.js`, `sw.<version>.js` and `version.json` is named after its content, and `_headers` lets browsers cache it for a year. The build fails if any other file keeps a plain name.

```bash
bun run build
bun run deploy
```

</details>

<details>
<summary><b>Contributing</b></summary>

Before opening a pull request:

- Check game compatibility, controls, frame rate, and category.
- Make sure `bun run quality`, `bun run test`, and `bun run test:coverage` all pass.

</details>
