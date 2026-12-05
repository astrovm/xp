// Check that the frame of every program window is closed.
// A window's frame is a title bar and three edges, drawn as separate parts.
// When one part has the wrong size, the desktop shows between the parts, or
// the window's face shows outside an edge. This check opens each program on
// a phone-size and a desktop-size screen, in each color scheme, restored and
// maximized, and looks at the pixels of each window:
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
// The two backdrops differ by 255 in each color. A pixel that the frame
// covers only in part changes less, and a pixel that it covers does not
// change.
const HOLE_DIFFERENCE = 16;
// The Luna caption bitmaps are transparent outside their round top corners,
// within 5 pixels of a corner. One more pixel allows for the rounding of a
// scaled bitmap.
const LUNA_CORNER = 6;
// The frame is the caption and the edges. The bands are a little larger, so
// that they also hold the lines where the frame meets the window's content.
const CAPTION_BAND = 32;
const EDGE_BAND = 6;
const FACE = [236, 233, 216];
// The sides are checked below the caption and above the bottom edge.
const CAPTION_HEIGHT = 30;
const BOTTOM_HEIGHT = 4;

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

// The faults of one window in the pictures of the screen: first and again
// have the same backdrop, and second has the other one.
const windowFaults = (box, scale, luna, first, second, again) => {
  const { width, height } = first.info;
  // Only the device pixels that the window covers completely. At a scale
  // that is not a whole number, the browser also smooths the window's
  // outline into the next pixel, so that pixel is not checked.
  const smoothed = Number.isInteger(scale) ? 0 : 1;
  const left = Math.max(0, Math.ceil(box.left * scale) + smoothed);
  const top = Math.max(0, Math.ceil(box.top * scale) + smoothed);
  const right = Math.min(width, Math.floor(box.right * scale) - smoothed);
  const bottom = Math.min(height, Math.floor(box.bottom * scale) - smoothed);
  const corner = luna && !box.maximized ? Math.ceil(LUNA_CORNER * scale) : 0;
  const captionBand = Math.ceil(CAPTION_BAND * scale);
  const edgeBand = Math.ceil(EDGE_BAND * scale);
  // The number of holes and the box around them.
  let holes = 0;
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -1, -1];
  for (let y = top; y < bottom; y++)
    for (let x = left; x < right; x++) {
      // Only the frame: a program can draw what it likes inside.
      if (
        y - top >= captionBand &&
        bottom - y > edgeBand &&
        x - left >= edgeBand &&
        right - x > edgeBand
      )
        continue;
      const offset = (y * width + x) * 4;
      const differs = (other) =>
        [0, 1, 2].some(
          (channel) =>
            Math.abs(
              first.data[offset + channel] - other.data[offset + channel],
            ) > HOLE_DIFFERENCE,
        );
      const changed = differs(second) && !differs(again);
      if (!changed) continue;
      const inCorner =
        y - top < corner && (x - left < corner || right - x <= corner);
      if (inCorner) continue;
      holes++;
      minX = Math.min(minX, x - left);
      minY = Math.min(minY, y - top);
      maxX = Math.max(maxX, x - left);
      maxY = Math.max(maxY, y - top);
    }
  const faults = [];
  if (holes)
    faults.push(
      `the desktop shows through ${holes} device pixels, from ` +
        `(${minX}, ${minY}) to (${maxX}, ${maxY}) in the window`,
    );
  if (!luna) return faults;
  const isFace = (x, y) => {
    const offset = (y * width + x) * 4;
    return FACE.every(
      (value, channel) => first.data[offset + channel] === value,
    );
  };
  const sidesTop = top + Math.ceil(CAPTION_HEIGHT * scale);
  const sidesBottom = bottom - Math.ceil(BOTTOM_HEIGHT * scale);
  const edges = [
    // An edge outside the screen has no pixels to check.
    [
      "left",
      box.left >= 0,
      (step) => [left, sidesTop + step],
      sidesBottom - sidesTop,
    ],
    [
      "right",
      box.right * scale <= width,
      (step) => [right - 1, sidesTop + step],
      sidesBottom - sidesTop,
    ],
    [
      "bottom",
      box.bottom * scale <= height,
      (step) => [left + step, bottom - 1],
      right - left,
    ],
  ];
  for (const [name, visible, at, length] of edges) {
    if (!visible) continue;
    let count = 0;
    for (let step = 0; step < length; step++) if (isFace(...at(step))) count++;
    if (count)
      faults.push(
        `the window's face shows outside the ${name} edge in ${count} device pixels`,
      );
  }
  return faults;
};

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
      "#desktop-icons { visibility: hidden !important; }";
    document.head.append(style);
  })()`);
  const setBackdrop = (color) =>
    evaluate(
      `document.documentElement.style.setProperty("--frame-check-backdrop", "${color}")`,
    );
  // The faults of each window now. The first backdrop is in two pictures:
  // a pixel that differs between them is part of an animation, such as
  // 3D Pinball's table, and not a hole.
  const look = async (screen, scheme) => {
    const pictures = [];
    for (const color of [BACKDROPS[0], BACKDROPS[1], BACKDROPS[0]]) {
      await setBackdrop(color);
      pictures.push(await capture());
    }
    const [first, second, again] = await Promise.all(pictures.map(pixels));
    const windows = (await windowBoxes()).map((box) => ({
      box,
      faults: windowFaults(
        box,
        screen.deviceScaleFactor,
        scheme !== "classic",
        first,
        second,
        again,
      ),
    }));
    return { windows, picture: pictures[0] };
  };
  // A picture viewer opens only with a file.
  const programs = await evaluate(
    `window.XPApplicationRegistry.entries()
      .filter(([, application]) => application.kind !== "viewer")
      .map(([id, application]) => [id, application.kind])`,
  );
  for (const [id, kind] of programs) {
    const open = `void (${kind === "system" ? "openSystemWindow" : "openXPProgram"}(${JSON.stringify(id)}))?.catch?.(() => {})`;
    // The shell opens programs only after it restores the session, so ask
    // until the window is there.
    for (let attempt = 0; attempt < 60; attempt++) {
      if ((await windowBoxes()).length) break;
      await evaluate(open);
      await delay(500);
    }
    for (const state of ["restored", "maximized"]) {
      if (state === "maximized") {
        const maximized = await evaluate(`(() => {
          const button = document.querySelector(".xp-window.active > .title-bar .maximize-btn:not(:disabled)");
          if (!button || button.closest(".xp-window").classList.contains("maximized")) return false;
          button.click();
          return true;
        })()`);
        if (!maximized) continue;
      }
      for (const scheme of SCHEMES) {
        await evaluate(
          `document.documentElement.dataset.xpAppearance = ${JSON.stringify(scheme)}`,
        );
        // The images of a scheme load when the page first needs them, and
        // a window can open a moment after the shell says that it is
        // there. So a window with a fault, or no window, gets more looks
        // before it counts.
        let found;
        for (let attempt = 0; attempt < 6; attempt++) {
          found = await look(screen, scheme);
          if (
            found.windows.length &&
            !found.windows.some(({ faults }) => faults.length)
          )
            break;
          await delay(300);
        }
        if (!found.windows.length) throw new Error(`${id} has no window.`);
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
