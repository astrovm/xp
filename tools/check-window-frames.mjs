// Check that the frame of every program window is closed.
// A window's frame is a title bar and three edges, drawn as separate parts.
// When one part has the wrong size, the desktop shows between the parts, or
// the window's face shows outside an edge. This check opens each program
// and the About Windows dialog on a phone-size and a desktop-size screen, in
// each color scheme. It maximizes each program as Task Manager does, also
// one with no Maximize button. It does not open a picture viewer, which
// needs a file, or the dialogs that a program shows later. It looks at the
// pixels of each window:
// - It paints the desktop in two colors. A pixel that changes is a hole. Only
//   the round top corners of a Luna window can have holes.
// - The outermost pixels of a Luna window's sides and bottom must not have the
//   color of the window's face.
//
// Run scripts/check-window-frames.sh, or run this file with a dev server and
// a disposable Chrome CDP endpoint:
//   bun tools/check-window-frames.mjs http://127.0.0.1:8000 http://127.0.0.1:9222 [screenshot-directory]
// The check prints each window that has a fault and fails if there is one.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import sharp from "sharp";

import { openChromePage } from "./chrome-page.mjs";
import { windowFaults } from "./window-frame-faults.mjs";

const site = process.argv[2] || "http://127.0.0.1:8000";
const endpoint = process.argv[3] || "http://127.0.0.1:9222";
const screenshotDirectory = process.argv[4];
// The phone has a display scale that is not a whole number. There the browser
// rounds each part of a frame to device pixels, and parts can come apart.
const SCREENS = [
  { name: "phone", width: 411, height: 764, deviceScaleFactor: 2.625 },
  { name: "desktop", width: 1280, height: 900, deviceScaleFactor: 1 },
  // A desktop screen at Windows' common 125% scale.
  {
    name: "desktop at 125%",
    width: 1024,
    height: 720,
    deviceScaleFactor: 1.25,
  },
];
const SCHEMES = ["blue", "olive", "silver", "classic"];
const BACKDROPS = ["#ff00ff", "#00ff00"];
// The check gives the face of each Luna window this color, which no frame
// has. Silver's frame is near to the color of Silver's face, so the face's
// own color does not tell them apart.
const FACE = [255, 128, 0];

const { send, evaluate, waitFor, capture, close } =
  await openChromePage(endpoint);
const pixels = async (png) =>
  sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

const windowBoxes = () =>
  evaluate(`[...document.querySelectorAll(".xp-window")]
    .filter((el) => getComputedStyle(el).display !== "none")
    .map((el) => {
      const { left, top, right, bottom } = el.getBoundingClientRect();
      return {
        title: el.querySelector(".title-text")?.textContent ?? "",
        maximized: el.classList.contains("maximized"),
        left, top, right, bottom,
      };
    })`);
let failed = false;
let checked = 0;
const checkScreen = async (screen) => {
  await send("Emulation.setDeviceMetricsOverride", {
    ...screen,
    mobile: false,
  });
  await send("Page.navigate", { url: site });
  await waitFor(
    "document.readyState === 'complete' && typeof openXPProgram === 'function' && Boolean(window.XPApplicationRegistry?.get('__paint'))",
  );
  // A flat desktop with no icons, so that only a hole in a window changes
  // when the backdrop changes.
  await evaluate(`(() => {
    const style = document.createElement("style");
    style.textContent =
      "#desktop { background: var(--frame-check-backdrop) !important; }" +
      "#desktop-icons { visibility: hidden !important; }" +
      "html { --xp-beige: rgb(${FACE.join(" ")}) !important; }";
    document.head.append(style);
  })()`);
  const setBackdrop = (color) =>
    evaluate(
      `document.documentElement.style.setProperty("--frame-check-backdrop", "${color}")`,
    );
  // The faults of each window now. The first backdrop is in two pictures:
  // a pixel that differs between them is part of an animation, such as
  // 3D Pinball's table, and not a hole.
  const look = async (scheme) => {
    const pictures = [];
    for (const color of [BACKDROPS[0], BACKDROPS[1], BACKDROPS[0]]) {
      await setBackdrop(color);
      pictures.push(await capture());
    }
    const [first, second, again] = await Promise.all(pictures.map(pixels));
    // The taskbar covers the screen below the desktop.
    const area = await evaluate(`(() => {
      const { left, top, right, bottom } = document.getElementById("desktop").getBoundingClientRect();
      return { left, top, right, bottom };
    })()`);
    const boxes = await windowBoxes();
    const shownFace = await evaluate(
      `getComputedStyle(document.body).getPropertyValue("--xp-beige").trim()`,
    );
    if (shownFace !== `rgb(${FACE.join(" ")})`)
      throw new Error(`The face has the color ${shownFace} in ${scheme}.`);
    const windows = boxes.map((box) => ({
      box,
      faults: windowFaults({
        box,
        area,
        others: boxes.filter((other) => other !== box),
        scale: screen.deviceScaleFactor,
        luna: scheme !== "classic",
        face: FACE,
        first,
        second,
        again,
      }),
    }));
    return { windows, picture: pictures[0] };
  };
  // True, false, or null when the window is not there.
  const isMaximized = (selector) =>
    evaluate(`(() => {
      const el = [...document.querySelectorAll(${JSON.stringify(selector)})]
        .find((el) => getComputedStyle(el).display !== "none");
      return el ? el.classList.contains("maximized") : null;
    })()`);
  // Each window to check: how to open it, the selector of its element, and
  // the id that maximizes it. A picture viewer opens only with a file, so it
  // is not here.
  const programs = await evaluate(
    `window.XPApplicationRegistry.entries()
      .filter(([, application]) => application.kind !== "viewer")
      .map(([id, application]) => [id, application.kind])`,
  );
  const cases = [
    ...programs.map(([id, kind]) => ({
      name: id,
      open: `void (${kind === "system" ? "openSystemWindow" : "openXPProgram"}(${JSON.stringify(id)}))?.catch?.(() => {})`,
      selector: `.xp-window[data-game=${JSON.stringify(id)}]`,
      windowId: id,
    })),
    // The one dialog with a title bar of its own size.
    {
      name: "About Windows",
      open: "void openAboutWindows()",
      selector: ".xp-window.about-windows-dialog",
    },
  ];
  for (const { name: id, open, selector, windowId } of cases) {
    // The shell opens programs only after it restores the session, so ask
    // until the window is there. Only the program's own window counts: when
    // a program does not load, the shell shows a dialog in its place.
    for (let attempt = 0; attempt < 60; attempt++) {
      if ((await isMaximized(selector)) !== null) break;
      if (!(await windowBoxes()).length) await evaluate(open);
      await delay(500);
    }
    if ((await isMaximized(selector)) === null)
      throw new Error(
        `${id} did not open its window. The windows are: ${JSON.stringify(
          (await windowBoxes()).map(({ title }) => title),
        )}`,
      );
    // Task Manager can maximize each program's window, also one with no
    // Maximize button, so each one is checked in the two states.
    for (const state of windowId ? ["restored", "maximized"] : ["restored"]) {
      // Spider Solitaire opens maximized.
      if ((await isMaximized(selector)) !== (state === "maximized"))
        await evaluate(`toggleMaximize(${JSON.stringify(windowId)})`);
      if ((await isMaximized(selector)) !== (state === "maximized"))
        throw new Error(`${id} is not ${state}.`);
      for (const scheme of SCHEMES) {
        // The images of a scheme load when the page first needs them, so a
        // window with a fault gets more looks before the fault counts. The
        // shell can also apply its saved settings again, which brings its
        // own scheme back, so each look sets the scheme and checks it.
        const appearance = "document.documentElement.dataset.xpAppearance";
        const wanted = JSON.stringify(scheme);
        let found;
        let shown = false;
        for (let attempt = 0; attempt < 6; attempt++) {
          await evaluate(`${appearance} = ${wanted}`);
          found = await look(scheme);
          shown = await evaluate(`${appearance} === ${wanted}`);
          if (
            shown &&
            found.windows.length &&
            !found.windows.some(({ faults }) => faults.length)
          )
            break;
          await delay(300);
        }
        if (!shown)
          throw new Error(`The page did not keep the ${scheme} scheme.`);
        if ((await isMaximized(selector)) !== (state === "maximized"))
          throw new Error(`${id} did not stay ${state}.`);
        for (const { box, faults } of found.windows) {
          checked++;
          if (!faults.length) continue;
          failed = true;
          const name = `${screen.name}, ${scheme}, ${state}, ${box.title || id}`;
          console.log(`${name}: ${faults.join("; ")}`);
          if (screenshotDirectory)
            await writeFile(
              join(
                screenshotDirectory,
                `${name.replaceAll(/[^\w]+/g, "-")}.png`,
              ),
              found.picture,
            );
        }
      }
    }
    await evaluate(`document.documentElement.dataset.xpAppearance = "blue"`);
    // Close the dialogs first, then the window.
    for (let attempt = 0; attempt < 20; attempt++) {
      const left = await evaluate(`(() => {
        const buttons = [...document.querySelectorAll(".xp-window > .title-bar .close-btn")]
          .filter((button) => getComputedStyle(button.closest(".xp-window")).display !== "none");
        buttons.at(-1)?.click();
        return buttons.length;
      })()`);
      if (!left) break;
      await delay(200);
    }
    if ((await windowBoxes()).length)
      throw new Error(`The windows of ${id} did not close.`);
  }
};
try {
  await send("Page.enable");
  if (screenshotDirectory)
    await mkdir(screenshotDirectory, { recursive: true });
  for (const screen of SCREENS) await checkScreen(screen);
} finally {
  await close();
}
if (failed) {
  console.error("A window frame has a fault.");
  process.exit(1);
}
console.log(`The frames of ${checked} windows are closed.`);
