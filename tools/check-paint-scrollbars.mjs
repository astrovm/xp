// Compare Paint's scroll bars with the shell's Luna scroll bars, pixel by pixel.
// Paint draws its scroll bars with elements, so that they work with touch. They
// must look the same as the scroll bars that Chrome draws for other windows.
//
// Run scripts/check-paint-scrollbars.sh, or run this file with a dev server
// and a disposable Chrome CDP endpoint. Chrome must report a mouse (see the
// script), because a headless Chrome has none and then no part becomes hot:
//   bun tools/check-paint-scrollbars.mjs http://127.0.0.1:8000 http://127.0.0.1:9222 [screenshot-directory]
// The check prints the number of different pixels for each case and fails if
// one case has a different pixel.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import sharp from "sharp";

const site = process.argv[2] || "http://127.0.0.1:8000";
const endpoint = process.argv[3] || "http://127.0.0.1:9222";
const screenshotDirectory = process.argv[4];
const BAR = 17;
// A phone in portrait, where the picture is larger than Paint's window.
const VIEWPORT = { width: 411, height: 800 };
// Paint's default window needs only the horizontal scroll bar there, and a
// shorter window needs the two scroll bars and the corner between them.
const WINDOW_HEIGHTS = [null, 380];

const target = await fetch(`${endpoint}/json/new?about:blank`, {
  method: "PUT",
}).then((response) => response.json());
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener(
    "error",
    () => reject(new Error("Chrome WebSocket connection failed")),
    { once: true },
  );
});
let nextId = 0;
const pending = new Map();
socket.addEventListener("message", (event) => {
  const message = JSON.parse(String(event.data));
  const request = pending.get(message.id);
  if (!request) return;
  pending.delete(message.id);
  clearTimeout(request.timer);
  if (message.error) request.reject(new Error(JSON.stringify(message.error)));
  else request.resolve(message.result);
});
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`${method} timed out`));
    }, 15000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expression) => {
  const response = await send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (response.exceptionDetails)
    throw new Error(JSON.stringify(response.exceptionDetails));
  return response.result.value;
};
const waitFor = async (expression) => {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (await evaluate(expression)) return;
    await delay(100);
  }
  throw new Error(`Page did not reach: ${expression}`);
};
const capture = async (clip, scale = 1) => {
  const { data } = await send("Page.captureScreenshot", {
    format: "png",
    clip: { ...clip, scale },
  });
  return Buffer.from(data, "base64");
};
const pixels = async (png) =>
  sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
// Chrome paints a scroll bar's parts and an element with different code, and
// the two can round one color of a stretched image by one step. No one can
// see that, so only a larger difference counts.
const VISIBLE_DIFFERENCE = 2;
const differentPixels = async (first, second) => {
  const [a, b] = await Promise.all([pixels(first), pixels(second)]);
  if (a.info.width !== b.info.width || a.info.height !== b.info.height)
    throw new Error("The compared areas have different sizes.");
  let count = 0;
  for (let offset = 0; offset < a.data.length; offset += 4)
    if (
      [0, 1, 2].some(
        (channel) =>
          Math.abs(a.data[offset + channel] - b.data[offset + channel]) >
          VISIBLE_DIFFERENCE,
      )
    )
      count++;
  return count;
};
// The images of a scheme or of a state load when the page first needs them.
// Wait until the page paints the same picture three times.
const captureSettled = async (clip) => {
  let previous;
  let repeats = 0;
  for (let attempt = 0; attempt < 50; attempt++) {
    await delay(100);
    const current = await capture(clip);
    repeats = previous?.equals(current) ? repeats + 1 : 0;
    if (repeats === 2) return current;
    previous = current;
  }
  throw new Error("The page did not stop changing.");
};

let failed = false;
const check = async (windowHeight) => {
  const size = windowHeight ? `${windowHeight}px window` : "default window";
  await send("Emulation.setDeviceMetricsOverride", {
    ...VIEWPORT,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send("Page.navigate", { url: site });
  await waitFor(
    "document.readyState === 'complete' && typeof openXPProgram === 'function' && Boolean(window.XPApplicationRegistry?.get('__paint'))",
  );
  // The shell opens programs only after it restores the session, so ask
  // until Paint's window is there.
  for (let attempt = 0; attempt < 60; attempt++) {
    if (await evaluate("Boolean(document.querySelector('.paint-scrollbar'))"))
      break;
    await evaluate("void openXPProgram('__paint')?.catch?.(() => {})");
    await delay(500);
  }
  if (windowHeight)
    await evaluate(
      `document.querySelector(".xp-native-paint-window").style.height = "${windowHeight}px"`,
    );
  await waitFor(
    `document.querySelectorAll(".paint-scrollbar:not([hidden])").length === ${windowHeight ? 2 : 1}`,
  );
  // Make room below the desktop for the reference.
  await send("Emulation.setDeviceMetricsOverride", {
    width: VIEWPORT.width,
    height: VIEWPORT.height * 2,
    deviceScaleFactor: 1,
    mobile: false,
  });
  // The reference has the same areas as Paint's workspace, with the scroll
  // bars that Chrome draws from css/shell/scrollbars.css.
  await evaluate(`(() => {
    const shell = document.querySelector(".paint-workspace-shell");
    const workspace = shell.querySelector(".paint-workspace");
    const box = shell.getBoundingClientRect();
    const reference = document.createElement("div");
    reference.id = "paint-scrollbar-reference";
    reference.style.cssText =
      "position:fixed;z-index:100000;left:0;overflow:scroll;background:#808080;" +
      "top:${VIEWPORT.height + 100}px;width:" + box.width + "px;height:" + box.height + "px";
    const content = document.createElement("div");
    content.style.cssText =
      "width:" + workspace.scrollWidth + "px;height:" + workspace.scrollHeight + "px";
    reference.append(content);
    document.body.append(reference);
  })()`);
  const cases = [
    ["start", 0, 0],
    ["middle", 0.37, 0.61],
    ["end", 1, 1],
  ];
  for (const scheme of ["blue", "olive", "silver", "classic"]) {
    await evaluate(
      `document.documentElement.dataset.xpAppearance = ${JSON.stringify(scheme)}`,
    );
    await captureSettled({
      x: 0,
      y: 0,
      width: VIEWPORT.width,
      height: VIEWPORT.height * 2,
    });
    for (const [name, left, top] of cases) {
      const boxes = await evaluate(`(async () => {
        const shell = document.querySelector(".paint-workspace-shell");
        const workspace = shell.querySelector(".paint-workspace");
        const reference = document.querySelector("#paint-scrollbar-reference");
        const box = (element) => {
          const { x, y, width, height } = element.getBoundingClientRect();
          return { x, y, width, height };
        };
        // A scheme can change the size of the window's frame, and then
        // Paint can need only one scroll bar.
        const shown = (axis) =>
          !shell.querySelector(".paint-scrollbar." + axis).hidden;
        reference.style.width = box(shell).width + "px";
        reference.style.height = box(shell).height + "px";
        reference.style.overflowX = shown("horizontal") ? "scroll" : "hidden";
        reference.style.overflowY = shown("vertical") ? "scroll" : "hidden";
        for (const element of [workspace, reference]) {
          element.scrollLeft = Math.round((element.scrollWidth - element.clientWidth) * ${left});
          element.scrollTop = Math.round((element.scrollHeight - element.clientHeight) * ${top});
        }
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return {
          bars: { vertical: shown("vertical"), horizontal: shown("horizontal") },
          paint: box(shell),
          reference: box(reference),
          scroll: [workspace.scrollLeft, workspace.scrollTop, reference.scrollLeft, reference.scrollTop],
        };
      })()`);
      const { vertical, horizontal } = boxes.bars;
      const areas = (box) => ({
        ...(vertical && {
          vertical: {
            x: box.x + box.width - BAR,
            y: box.y,
            width: BAR,
            height: box.height - (horizontal ? BAR : 0),
          },
        }),
        ...(horizontal && {
          horizontal: {
            x: box.x,
            y: box.y + box.height - BAR,
            width: box.width - (vertical ? BAR : 0),
            height: BAR,
          },
        }),
        // Without two scroll bars, this area shows the workspace.
        corner: {
          x: box.x + box.width - BAR,
          y: box.y + box.height - BAR,
          width: BAR,
          height: BAR,
        },
      });
      const paintAreas = areas(boxes.paint);
      const referenceAreas = areas(boxes.reference);
      const counts = [];
      for (const area of Object.keys(paintAreas)) {
        const [paint, reference] = [
          await capture(paintAreas[area]),
          await capture(referenceAreas[area]),
        ];
        const count = await differentPixels(paint, reference);
        if (count) failed = true;
        counts.push(`${area} ${count}`);
        if (screenshotDirectory && count) {
          await mkdir(screenshotDirectory, { recursive: true });
          const prefix = join(
            screenshotDirectory,
            `${size.replaceAll(" ", "-")}-${scheme}-${name}-${area}`,
          );
          await writeFile(`${prefix}-paint.png`, paint);
          await writeFile(`${prefix}-reference.png`, reference);
        }
      }
      console.log(
        `${size} ${scheme} ${name} (scroll ${boxes.scroll.join(", ")}): different pixels: ${counts.join(", ")}`,
      );
      // A mouse makes a part hot, and a pressed part changes too. Put the
      // mouse on the same part of Paint and of the reference in turn. An
      // arrow is pressed only at its end of the range, where it scrolls
      // nothing, because Chrome's arrow scrolls a different distance.
      for (const axis of Object.keys(paintAreas).slice(0, -1)) {
        const parts = await evaluate(`(() => {
          const shell = document.querySelector(".paint-workspace-shell").getBoundingClientRect();
          const bar = document.querySelector(".paint-scrollbar.${axis}");
          return [...bar.querySelectorAll(".paint-scroll-arrow, .paint-scroll-thumb")].map((part) => {
            const { x, y, width, height } = part.getBoundingClientRect();
            return {
              name: part.className.split(" ").pop().replace("paint-scroll-", ""),
              x: x + width / 2 - shell.x,
              y: y + height / 2 - shell.y,
            };
          });
        })()`);
        const counts = [];
        const statesOf = (part) => {
          if (name === "middle")
            return part.name === "thumb" ? ["hot", "pressed"] : ["hot"];
          const atEnd = part === (name === "start" ? parts[0] : parts.at(-1));
          return atEnd && part.name !== "thumb" ? ["pressed"] : [];
        };
        for (const part of parts)
          for (const state of statesOf(part)) {
            const shots = [];
            for (const [box, area] of [
              [boxes.paint, paintAreas[axis]],
              [boxes.reference, referenceAreas[axis]],
            ]) {
              const point = { x: box.x + part.x, y: box.y + part.y };
              await send("Input.dispatchMouseEvent", {
                type: "mouseMoved",
                ...point,
              });
              if (state === "pressed")
                await send("Input.dispatchMouseEvent", {
                  type: "mousePressed",
                  button: "left",
                  clickCount: 1,
                  ...point,
                });
              shots.push(await captureSettled(area));
              if (state === "pressed")
                await send("Input.dispatchMouseEvent", {
                  type: "mouseReleased",
                  button: "left",
                  clickCount: 1,
                  ...point,
                });
            }
            const normal = await differentPixels(
              shots[0],
              await capture(paintAreas[axis]),
            );
            const count = await differentPixels(shots[0], shots[1]);
            // The part must change, and change like the reference. Windows
            // Classic has no other look for a part under the mouse.
            if (count || (scheme !== "classic" && !normal)) failed = true;
            counts.push(`${part.name} ${state} ${count}`);
            if (screenshotDirectory && count) {
              await mkdir(screenshotDirectory, { recursive: true });
              const prefix = join(
                screenshotDirectory,
                `${size.replaceAll(" ", "-")}-${scheme}-${axis}-${part.name}-${state}`,
              );
              await writeFile(`${prefix}-paint.png`, shots[0]);
              await writeFile(`${prefix}-reference.png`, shots[1]);
            }
          }
        await send("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x: 1,
          y: 1,
        });
        console.log(
          `${size} ${scheme} ${axis} with the mouse: different pixels: ${counts.join(", ")}`,
        );
      }
    }
  }
  // The view of the whole bitmap has no scroll bars and no corner.
  if (windowHeight) {
    const bitmapView = await evaluate(`(() => {
      const shell = document.querySelector(".paint-workspace-shell");
      const root = shell.closest(".paint-body").parentElement;
      root.classList.add("paint-bitmap-view");
      const box = (element) => JSON.stringify(element.getBoundingClientRect());
      const result = {
        parts: [...shell.querySelectorAll(".paint-scrollbar, .paint-scroll-corner")]
          .filter((part) => getComputedStyle(part).display !== "none").length,
        covers: box(shell.querySelector(".paint-workspace")) === box(shell),
      };
      root.classList.remove("paint-bitmap-view");
      return result;
    })()`);
    if (bitmapView.parts || !bitmapView.covers) failed = true;
    console.log(
      `${size} bitmap view: ${bitmapView.parts} scroll bar parts shown, workspace covers its area: ${bitmapView.covers}`,
    );
  }
  if (screenshotDirectory) {
    await mkdir(screenshotDirectory, { recursive: true });
    await evaluate(
      "document.documentElement.dataset.xpAppearance = 'blue'; document.querySelector('#paint-scrollbar-reference').remove()",
    );
    const window = await evaluate(`(() => {
      const { x, y, width, height } = document
        .querySelector(".xp-native-paint-window")
        .getBoundingClientRect();
      return { x, y, width, height };
    })()`);
    await writeFile(
      join(screenshotDirectory, `${size.replaceAll(" ", "-")}.png`),
      await capture(window, 2),
    );
  }
};
try {
  await send("Page.enable");
  for (const windowHeight of WINDOW_HEIGHTS) await check(windowHeight);
} finally {
  await fetch(`${endpoint}/json/close/${target.id}`).catch(() => {});
  socket.close();
}
if (failed) {
  console.error("Paint's scroll bars differ from the Luna scroll bars.");
  process.exit(1);
}
console.log("Paint's scroll bars match the Luna scroll bars.");
