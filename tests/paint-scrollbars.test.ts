// @ts-nocheck -- Paint's scrollbars need only a DOM with stubbed layout.
import { afterEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { installPaintScrollbars } from "../site/apps/paint/scrollbars.js";

const globals = [
  "window",
  "document",
  "ResizeObserver",
  "requestAnimationFrame",
  "setTimeout",
  "clearTimeout",
  "setInterval",
  "clearInterval",
];
const previous = Object.fromEntries(
  globals.map((key) => [key, globalThis[key]]),
);
let page;
afterEach(async () => {
  for (const key of globals) {
    if (previous[key] === undefined) delete globalThis[key];
    else globalThis[key] = previous[key];
  }
  await page?.happyDOM.close();
});

const rect = (element, value) => {
  element.getBoundingClientRect = () => ({ ...value });
};

function setup({ scroll = 400, client = 100 } = {}) {
  page = new Window();
  const frames = [];
  const observers = [];
  // A clock that the test moves, for a held arrow or shaft.
  let now = 0;
  let nextTimer = 0;
  const timers = new Map();
  const schedule = (callback, delay, every) => {
    timers.set(++nextTimer, { callback, at: now + delay, every });
    return nextTimer;
  };
  const wait = (milliseconds) => {
    const end = now + milliseconds;
    for (;;) {
      const due = [...timers.entries()]
        .filter(([, timer]) => timer.at <= end)
        .sort(([, first], [, second]) => first.at - second.at)[0];
      if (!due) break;
      const [id, timer] = due;
      now = timer.at;
      if (timer.every) timer.at += timer.every;
      else timers.delete(id);
      timer.callback();
    }
    now = end;
  };
  Object.assign(globalThis, {
    window: page,
    document: page.document,
    requestAnimationFrame: (callback) => frames.push(callback),
    setTimeout: (callback, delay) => schedule(callback, delay),
    setInterval: (callback, delay) => schedule(callback, delay, delay),
    clearTimeout: (id) => timers.delete(id),
    clearInterval: (id) => timers.delete(id),
    ResizeObserver: class {
      constructor(callback) {
        this.callback = callback;
        this.targets = [];
        observers.push(this);
      }
      observe(target) {
        this.targets.push(target);
      }
      disconnect() {
        this.disconnected = true;
      }
    },
  });
  const shell = page.document.createElement("div");
  const viewport = page.document.createElement("div");
  const canvas = page.document.createElement("canvas");
  let scrollTop = 0;
  let scrollLeft = 0;
  Object.defineProperties(viewport, {
    scrollHeight: { value: scroll },
    scrollWidth: { value: client },
    clientHeight: { value: client },
    clientWidth: { value: client },
    scrollTop: {
      get: () => scrollTop,
      set: (value) => {
        scrollTop = Math.min(scroll - client, Math.max(0, value));
      },
    },
    scrollLeft: {
      get: () => scrollLeft,
      set: (value) => (scrollLeft = value),
    },
  });
  shell.append(viewport);
  page.document.body.append(shell);
  const dispose = installPaintScrollbars(shell, viewport, canvas);
  const bar = shell.querySelector(".paint-scrollbar.vertical");
  const track = bar.querySelector(".paint-scroll-track");
  const thumb = bar.querySelector(".paint-scroll-thumb");
  rect(track, { top: 16, left: 0, height: 200, width: 16 });
  for (const other of shell.querySelectorAll(
    ".paint-scrollbar.horizontal .paint-scroll-track",
  ))
    rect(other, { top: 0, left: 16, height: 16, width: 200 });
  const render = () => {
    while (frames.length) frames.shift()();
  };
  render();
  return {
    shell,
    viewport,
    canvas,
    bar,
    track,
    thumb,
    observers,
    dispose,
    render,
    up: bar.querySelector(".paint-scroll-up"),
    down: bar.querySelector(".paint-scroll-down"),
    wait,
    timers,
    pointer: (target, type, clientY, button = 0) => {
      const event = new page.PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        clientY,
        button,
      });
      target.dispatchEvent(event);
      return event;
    },
  };
}

describe("Paint scrollbars", () => {
  test("hide when the picture fits and stop observing once disposed", () => {
    const h = setup({ scroll: 100 });
    const horizontal = h.shell.querySelector(".paint-scrollbar.horizontal");
    expect(h.bar.hidden).toBeTrue();
    expect(horizontal.hidden).toBeTrue();
    expect(h.thumb.hidden).toBeTrue();
    expect(h.thumb.style.height).toBe("200px");
    expect(h.shell.classList.contains("has-vertical-scrollbar")).toBeFalse();
    expect(h.shell.classList.contains("has-horizontal-scrollbar")).toBeFalse();
    expect(h.observers[0].targets).toEqual([h.viewport, h.canvas]);
    h.dispose();
    expect(h.observers[0].disconnected).toBeTrue();
  });

  test("size the thumb to the visible share and track the scroll position", () => {
    const h = setup();
    expect(h.bar.hidden).toBeFalse();
    expect(h.thumb.hidden).toBeFalse();
    expect(h.shell.classList.contains("has-vertical-scrollbar")).toBeTrue();
    expect(h.shell.classList.contains("has-horizontal-scrollbar")).toBeFalse();
    expect(h.thumb.style.height).toBe("50px");
    expect(h.thumb.style.top).toBe("0px");
    h.viewport.scrollTop = 300;
    h.viewport.dispatchEvent(new page.Event("scroll"));
    expect(h.thumb.style.top).toBe("150px");
  });

  test("the thumb's length and position are whole pixels", () => {
    // 200 * 100 / 333 is 60.06, and the thumb then travels 140 pixels.
    const h = setup({ scroll: 333 });
    expect(h.thumb.style.height).toBe("60px");
    h.viewport.scrollTop = 100;
    h.viewport.dispatchEvent(new page.Event("scroll"));
    // 140 * 100 / 233 is 60.09.
    expect(h.thumb.style.top).toBe("60px");
    h.viewport.scrollTop = 233;
    h.viewport.dispatchEvent(new page.Event("scroll"));
    expect(h.thumb.style.top).toBe("140px");
  });

  test("the arrows stay enabled at the ends, like XP", () => {
    const h = setup();
    expect(h.up.disabled).toBeFalse();
    h.viewport.scrollTop = 300;
    h.viewport.dispatchEvent(new page.Event("scroll"));
    expect(h.down.disabled).toBeFalse();
  });

  test("keep a minimum thumb length for very tall pictures", () => {
    // The thumb's image has a 5 pixel edge at each end.
    const h = setup({ scroll: 100_000 });
    expect(h.thumb.style.height).toBe("10px");
  });

  test("the thumb is never longer than a short shaft", () => {
    const h = setup({ scroll: 100_000 });
    rect(h.track, { top: 16, left: 0, height: 6, width: 16 });
    h.viewport.dispatchEvent(new page.Event("scroll"));
    expect(h.thumb.style.height).toBe("6px");
  });

  test("arrows scroll by sixteen pixels", () => {
    const h = setup();
    expect(h.pointer(h.down, "pointerdown").defaultPrevented).toBeTrue();
    h.pointer(page, "pointerup");
    h.pointer(h.down, "pointerdown");
    h.pointer(page, "pointerup");
    expect(h.viewport.scrollTop).toBe(32);
    h.pointer(h.up, "pointerdown");
    h.pointer(page, "pointerup");
    expect(h.viewport.scrollTop).toBe(16);
    expect(h.thumb.style.top).toBe("8px");
    expect(h.timers.size).toBe(0);
  });

  test("a held arrow repeats after a delay until release", () => {
    const h = setup();
    h.pointer(h.down, "pointerdown");
    expect(h.viewport.scrollTop).toBe(16);
    h.wait(249);
    expect(h.viewport.scrollTop).toBe(16);
    h.wait(1);
    expect(h.viewport.scrollTop).toBe(16);
    h.wait(50);
    expect(h.viewport.scrollTop).toBe(32);
    h.wait(100);
    expect(h.viewport.scrollTop).toBe(64);
    h.pointer(page, "pointerup");
    h.wait(1000);
    expect(h.viewport.scrollTop).toBe(64);
    expect(h.timers.size).toBe(0);
  });

  test("a held arrow stops when the browser cancels the touch", () => {
    const h = setup();
    h.pointer(h.down, "pointerdown");
    h.wait(300);
    expect(h.viewport.scrollTop).toBe(32);
    h.pointer(page, "pointercancel");
    h.wait(1000);
    expect(h.viewport.scrollTop).toBe(32);
  });

  test("a release before the delay stops the repeat", () => {
    const h = setup();
    h.pointer(h.down, "pointerdown");
    h.wait(100);
    h.pointer(page, "pointerup");
    h.wait(1000);
    expect(h.viewport.scrollTop).toBe(16);
  });

  test("a second press replaces a held arrow", () => {
    const h = setup();
    h.viewport.scrollTop = 150;
    h.pointer(h.down, "pointerdown");
    h.pointer(h.up, "pointerdown");
    expect(h.viewport.scrollTop).toBe(150);
    h.wait(300);
    // Only the up arrow repeats.
    expect(h.viewport.scrollTop).toBe(134);
    h.pointer(page, "pointerup");
  });

  test("only the main button uses the arrows, the shaft and the thumb", () => {
    const h = setup();
    expect(h.pointer(h.down, "pointerdown", 0, 2).defaultPrevented).toBeFalse();
    expect(
      h.pointer(h.track, "pointerdown", 200, 2).defaultPrevented,
    ).toBeFalse();
    expect(
      h.pointer(h.thumb, "pointerdown", 20, 2).defaultPrevented,
    ).toBeFalse();
    h.pointer(page, "pointermove", 80);
    h.wait(1000);
    expect(h.viewport.scrollTop).toBe(0);
    expect(h.thumb.classList.contains("pressed")).toBeFalse();
  });

  test("clicking the track pages toward the pointer", () => {
    const h = setup();
    h.viewport.scrollTop = 150;
    rect(h.thumb, { top: 16 + 75, left: 0, height: 50, width: 16 });
    expect(h.pointer(h.track, "pointerdown", 200).defaultPrevented).toBeTrue();
    h.pointer(page, "pointerup");
    expect(h.viewport.scrollTop).toBe(250);
    h.pointer(h.track, "pointerdown", 20);
    h.pointer(page, "pointerup");
    expect(h.viewport.scrollTop).toBe(150);
  });

  test("a held shaft pages until the thumb reaches the pointer", () => {
    const h = setup({ scroll: 1000 });
    // The thumb is 20 pixels long and each page moves it 20 pixels.
    const place = () =>
      rect(h.thumb, {
        top: 16 + parseFloat(h.thumb.style.top),
        left: 0,
        height: 20,
        width: 16,
      });
    place();
    h.pointer(h.track, "pointerdown", 16 + 50);
    expect(h.viewport.scrollTop).toBe(100);
    place();
    h.wait(300);
    expect(h.viewport.scrollTop).toBe(200);
    place();
    // The thumb covers 40 to 60 of the shaft, where the pointer is.
    h.wait(1000);
    expect(h.viewport.scrollTop).toBe(200);
    expect(h.timers.size).toBe(0);
    h.pointer(page, "pointerup");
  });

  test("the pixel after the thumb's end belongs to the shaft", () => {
    const h = setup();
    rect(h.thumb, { top: 16, left: 0, height: 50, width: 16 });
    h.pointer(h.track, "pointerdown", 65);
    h.pointer(page, "pointerup");
    expect(h.viewport.scrollTop).toBe(0);
    h.pointer(h.track, "pointerdown", 66);
    h.pointer(page, "pointerup");
    expect(h.viewport.scrollTop).toBe(100);
  });

  test("dragging the thumb scrolls proportionally until release", () => {
    const h = setup();
    expect(h.pointer(h.thumb, "pointerdown", 20).defaultPrevented).toBeTrue();
    expect(h.viewport.scrollTop).toBe(0);
    expect(h.thumb.classList.contains("pressed")).toBeTrue();
    expect(h.timers.size).toBe(0);
    h.pointer(page, "pointermove", 50);
    expect(h.viewport.scrollTop).toBe(60);
    h.pointer(page, "pointerup", 50);
    expect(h.thumb.classList.contains("pressed")).toBeFalse();
    h.pointer(page, "pointermove", 120);
    expect(h.viewport.scrollTop).toBe(60);
  });

  test("a cancelled touch ends the thumb's drag", () => {
    const h = setup();
    h.pointer(h.thumb, "pointerdown", 20);
    h.pointer(page, "pointermove", 50);
    h.pointer(page, "pointercancel", 50);
    expect(h.thumb.classList.contains("pressed")).toBeFalse();
    h.pointer(page, "pointermove", 120);
    expect(h.viewport.scrollTop).toBe(60);
  });

  test("a second press on the thumb starts a new drag", () => {
    const h = setup();
    h.pointer(h.thumb, "pointerdown", 20);
    h.pointer(page, "pointermove", 50);
    h.pointer(h.thumb, "pointerdown", 50);
    h.pointer(page, "pointermove", 60);
    // Only the second drag moves the picture: 10 pixels of 150 are 20 of 300.
    expect(h.viewport.scrollTop).toBe(80);
    h.pointer(page, "pointerup", 60);
    h.pointer(page, "pointermove", 120);
    expect(h.viewport.scrollTop).toBe(80);
  });

  test("disposing stops a held arrow and a drag", () => {
    const h = setup();
    h.pointer(h.thumb, "pointerdown", 20);
    h.pointer(h.down, "pointerdown");
    expect(h.viewport.scrollTop).toBe(16);
    h.dispose();
    expect(h.thumb.classList.contains("pressed")).toBeFalse();
    h.wait(1000);
    h.pointer(page, "pointermove", 120);
    expect(h.viewport.scrollTop).toBe(16);
    expect(h.timers.size).toBe(0);
  });
});
