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

function setup({ scroll = 400, client = 100, drawn = true } = {}) {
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
  if (drawn) render();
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
    // A press or a move has the main button down, unless the test says not.
    pointer: (target, type, clientY, options = {}) => {
      const event = new page.PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        clientY,
        pointerId: 1,
        button: 0,
        buttons: type === "pointerdown" || type === "pointermove" ? 1 : 0,
        ...options,
      });
      target.dispatchEvent(event);
      return event;
    },
    // Put the thumb's box where its styles say, below the 16 pixel arrow.
    place: () =>
      rect(thumb, {
        top: 16 + parseFloat(thumb.style.top),
        left: 0,
        height: parseFloat(thumb.style.height),
        width: 16,
      }),
    scrollTo: (value) => {
      viewport.scrollTop = value;
      viewport.dispatchEvent(new page.Event("scroll"));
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

  test("a shaft that is too short for the thumb has none", () => {
    const h = setup({ scroll: 100_000 });
    rect(h.track, { top: 16, left: 0, height: 9, width: 16 });
    h.scrollTo(0);
    expect(h.bar.hidden).toBeFalse();
    expect(h.thumb.hidden).toBeTrue();
    rect(h.track, { top: 16, left: 0, height: 10, width: 16 });
    h.scrollTo(0);
    expect(h.thumb.hidden).toBeFalse();
    expect(h.thumb.style.height).toBe("10px");
  });

  test("a thumb as long as its shaft does not start a drag", () => {
    const h = setup({ scroll: 100_000 });
    rect(h.track, { top: 16, left: 0, height: 10, width: 16 });
    h.scrollTo(0);
    h.pointer(h.thumb, "pointerdown", 20);
    expect(h.thumb.classList.contains("pressed")).toBeFalse();
    h.pointer(page, "pointermove", 21);
    expect(h.viewport.scrollTop).toBe(0);
  });

  test("a shaft without a thumb pages forward to the end and stops", () => {
    const h = setup({ scroll: 350 });
    rect(h.track, { top: 16, left: 0, height: 9, width: 16 });
    h.scrollTo(0);
    h.pointer(h.track, "pointerdown", 20);
    expect(h.viewport.scrollTop).toBe(100);
    h.wait(300);
    expect(h.viewport.scrollTop).toBe(200);
    h.wait(50);
    expect(h.viewport.scrollTop).toBe(250);
    // The next page moves nothing, so the repeat ends.
    h.wait(50);
    expect(h.timers.size).toBe(0);
    h.pointer(page, "pointerup");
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

  test("a press after a lost release replaces a held arrow", () => {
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
    const right = { button: 2, buttons: 2 };
    for (const [part, at] of [
      [h.down, 0],
      [h.track, 200],
      [h.thumb, 20],
    ])
      expect(
        h.pointer(part, "pointerdown", at, right).defaultPrevented,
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
    h.place();
    h.pointer(h.track, "pointerdown", 16 + 50);
    expect(h.viewport.scrollTop).toBe(100);
    h.place();
    h.wait(300);
    expect(h.viewport.scrollTop).toBe(200);
    h.place();
    // The thumb covers 40 to 60 of the shaft, where the pointer is.
    h.wait(1000);
    expect(h.viewport.scrollTop).toBe(200);
    expect(h.timers.size).toBe(0);
    h.pointer(page, "pointerup");
  });

  test("a held shaft pages backward until the thumb reaches the pointer", () => {
    const h = setup({ scroll: 1000 });
    h.scrollTo(900);
    h.place();
    // The thumb covers 180 to 200 of the shaft.
    h.pointer(h.track, "pointerdown", 16 + 150);
    expect(h.viewport.scrollTop).toBe(800);
    h.place();
    h.wait(300);
    // The thumb covers 140 to 160, where the pointer is.
    expect(h.viewport.scrollTop).toBe(700);
    h.place();
    h.wait(1000);
    expect(h.viewport.scrollTop).toBe(700);
    expect(h.timers.size).toBe(0);
  });

  test("a held shaft never pages forward when the thumb jumps back over the pointer", () => {
    // The 129 pixel thumb starts at 130. One page back moves it to 0, past a
    // pointer at 129.
    const h = setup({ scroll: 591, client: 294 });
    rect(h.track, { top: 16, left: 0, height: 260, width: 16 });
    h.scrollTo(296);
    expect(h.thumb.style.top).toBe("130px");
    h.place();
    h.pointer(h.track, "pointerdown", 16 + 129);
    expect(h.viewport.scrollTop).toBe(2);
    h.place();
    h.wait(1000);
    expect(h.viewport.scrollTop).toBe(2);
    expect(h.timers.size).toBe(0);
  });

  test("a held shaft never pages back when the thumb jumps over the pointer", () => {
    // A 129 pixel thumb on a 260 pixel shaft. One page moves it from 0 to 130,
    // past a pointer at 129.
    const h = setup({ scroll: 591, client: 294 });
    rect(h.track, { top: 16, left: 0, height: 260, width: 16 });
    h.scrollTo(1);
    expect(h.thumb.style.height).toBe("129px");
    h.place();
    h.pointer(h.track, "pointerdown", 16 + 129);
    expect(h.viewport.scrollTop).toBe(295);
    h.place();
    h.wait(1000);
    expect(h.viewport.scrollTop).toBe(295);
    expect(h.timers.size).toBe(0);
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

  test("a press after a lost release starts a new drag", () => {
    const h = setup();
    h.pointer(h.thumb, "pointerdown", 20);
    h.pointer(page, "pointermove", 50);
    h.pointer(h.thumb, "pointerdown", 50);
    expect(h.thumb.classList.contains("pressed")).toBeTrue();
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

  test("after disposal the parts do nothing", () => {
    const h = setup();
    h.dispose();
    h.pointer(h.down, "pointerdown");
    h.pointer(h.track, "pointerdown", 200);
    h.pointer(h.thumb, "pointerdown", 20);
    h.pointer(page, "pointermove", 80);
    h.wait(1000);
    expect(h.viewport.scrollTop).toBe(0);
    expect(h.thumb.classList.contains("pressed")).toBeFalse();
    expect(h.timers.size).toBe(0);
    h.viewport.scrollTop = 300;
    h.viewport.dispatchEvent(new page.Event("scroll"));
    expect(h.thumb.style.top).toBe("0px");
  });

  test("a frame that waits when Paint closes does not update the bars", () => {
    const h = setup({ drawn: false });
    expect(h.thumb.style.height).toBe("");
    h.dispose();
    h.render();
    expect(h.thumb.style.height).toBe("");
    expect(h.shell.classList.contains("has-vertical-scrollbar")).toBeFalse();
  });

  test("a late size change after Paint closes does not update the bars", () => {
    const h = setup();
    h.thumb.style.top = "33px";
    h.dispose();
    for (const observer of h.observers) observer.callback();
    expect(h.thumb.style.top).toBe("33px");
  });

  test("the first frames draw the bars", () => {
    const h = setup({ drawn: false });
    expect(h.thumb.style.height).toBe("");
    h.render();
    expect(h.thumb.style.height).toBe("50px");
  });

  test("a second finger's press on a held bar does nothing", () => {
    const h = setup();
    h.pointer(h.down, "pointerdown", 0, { pointerId: 7 });
    const second = { pointerId: 8 };
    expect(
      h.pointer(h.up, "pointerdown", 0, second).defaultPrevented,
    ).toBeTrue();
    h.pointer(h.thumb, "pointerdown", 20, second);
    h.pointer(h.track, "pointerdown", 200, second);
    expect(h.viewport.scrollTop).toBe(16);
    expect(h.thumb.classList.contains("pressed")).toBeFalse();
    h.pointer(page, "pointermove", 80, second);
    h.pointer(page, "pointerup", 80, second);
    h.wait(300);
    // The first finger's arrow still repeats.
    expect(h.viewport.scrollTop).toBe(32);
    h.pointer(page, "pointerup", 0, { pointerId: 7 });
    // The bar is free again.
    h.pointer(h.up, "pointerdown", 0, second);
    expect(h.viewport.scrollTop).toBe(16);
    h.pointer(page, "pointerup", 0, second);
  });

  test("a new touch takes a scroll bar whose release was lost", () => {
    const h = setup();
    h.scrollTo(150);
    // The browser sends no up and no cancel for this touch.
    h.pointer(h.down, "pointerdown", 0, { pointerId: 7, isPrimary: true });
    expect(h.viewport.scrollTop).toBe(166);
    // A new touch has a new id, and it is the only finger on the screen.
    h.pointer(h.up, "pointerdown", 0, { pointerId: 9, isPrimary: true });
    expect(h.viewport.scrollTop).toBe(150);
    h.wait(300);
    // Only the up arrow repeats.
    expect(h.viewport.scrollTop).toBe(134);
    h.pointer(page, "pointerup", 0, { pointerId: 9 });
    h.wait(1000);
    expect(h.viewport.scrollTop).toBe(134);
    expect(h.timers.size).toBe(0);
  });

  test("a second finger's press on a dragged thumb does not take the drag", () => {
    const h = setup();
    h.pointer(h.thumb, "pointerdown", 20, { pointerId: 7 });
    h.pointer(h.thumb, "pointerdown", 50, { pointerId: 8 });
    h.pointer(page, "pointermove", 50, { pointerId: 7 });
    expect(h.viewport.scrollTop).toBe(60);
    expect(h.thumb.classList.contains("pressed")).toBeTrue();
  });

  test("a second finger does not move or end a drag", () => {
    const h = setup();
    h.pointer(h.thumb, "pointerdown", 20, { pointerId: 7 });
    h.pointer(page, "pointermove", 120, { pointerId: 8 });
    expect(h.viewport.scrollTop).toBe(0);
    h.pointer(page, "pointerup", 120, { pointerId: 8 });
    h.pointer(page, "pointercancel", 120, { pointerId: 8 });
    expect(h.thumb.classList.contains("pressed")).toBeTrue();
    h.pointer(page, "pointermove", 50, { pointerId: 7 });
    expect(h.viewport.scrollTop).toBe(60);
    h.pointer(page, "pointerup", 50, { pointerId: 7 });
    expect(h.thumb.classList.contains("pressed")).toBeFalse();
  });

  test("a second finger does not end a held arrow", () => {
    const h = setup();
    h.pointer(h.down, "pointerdown", 0, { pointerId: 7 });
    h.pointer(page, "pointerup", 0, { pointerId: 8 });
    h.wait(300);
    expect(h.viewport.scrollTop).toBe(32);
    h.pointer(page, "pointerup", 0, { pointerId: 7 });
    h.wait(1000);
    expect(h.viewport.scrollTop).toBe(32);
  });

  test("the two scroll bars work at the same time", () => {
    const h = setup();
    const right = h.shell.querySelector(".paint-scroll-right");
    h.pointer(h.thumb, "pointerdown", 20, { pointerId: 7 });
    h.pointer(right, "pointerdown", 0, { pointerId: 8 });
    expect(h.viewport.scrollLeft).toBe(16);
    expect(h.thumb.classList.contains("pressed")).toBeTrue();
    h.pointer(page, "pointermove", 50, { pointerId: 7 });
    expect(h.viewport.scrollTop).toBe(60);
    h.pointer(page, "pointerup", 50, { pointerId: 7 });
    h.wait(300);
    // The other finger still holds the right arrow, which repeats once.
    expect(h.viewport.scrollLeft).toBe(32);
    h.pointer(page, "pointerup", 0, { pointerId: 8 });
  });

  test("the main button's release ends a press while another button stays down", () => {
    // The browser then sends a move without the main button, and no up.
    const h = setup();
    h.pointer(h.down, "pointerdown");
    h.pointer(page, "pointermove", 0, { buttons: 3 });
    h.wait(300);
    expect(h.viewport.scrollTop).toBe(32);
    h.pointer(page, "pointermove", 0, { buttons: 2 });
    h.wait(1000);
    expect(h.viewport.scrollTop).toBe(32);
    h.pointer(h.thumb, "pointerdown", 20);
    h.pointer(page, "pointermove", 30, { buttons: 2 });
    expect(h.thumb.classList.contains("pressed")).toBeFalse();
    expect(h.viewport.scrollTop).toBe(32);
  });

  test("a press ends when the window loses the focus", () => {
    const h = setup();
    h.pointer(h.down, "pointerdown");
    page.dispatchEvent(new page.Event("blur"));
    h.wait(1000);
    expect(h.viewport.scrollTop).toBe(16);
    h.pointer(h.thumb, "pointerdown", 20);
    page.dispatchEvent(new page.Event("blur"));
    expect(h.thumb.classList.contains("pressed")).toBeFalse();
    h.pointer(page, "pointermove", 80);
    expect(h.viewport.scrollTop).toBe(16);
  });
});
