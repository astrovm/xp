// scripts/check-window-frames.sh looks for faults in the pixels of each
// window's frame. These tests give its fault finder pictures with known
// faults, so that a check that passes means that it looked.
import { expect, test } from "bun:test";

import { windowFaults } from "../tools/window-frame-faults.mjs";

type Color = [number, number, number];
type Box = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  maximized: boolean;
};
type Area = { left: number; top: number; right: number; bottom: number };
// Gives a device pixel of the window another color. It gets the pixel's
// place in the window as the screen shows it, the backdrop and the window's
// size, and gives a color or nothing.
type Paint = (
  x: number,
  y: number,
  backdrop: Color,
  size: { width: number; height: number },
) => Color | undefined;
const MAGENTA: Color = [255, 0, 255];
const GREEN: Color = [0, 255, 0];
const EDGE: Color = [0, 19, 140];
const CLIENT: Color = [255, 255, 255];
const BLUE_FACE: Color = [236, 233, 216];
const SILVER_FACE: Color = [224, 223, 227];
const WIDTH = 240;
const HEIGHT = 200;
const BOX: Box = { left: 8, top: 8, right: 108, bottom: 108, maximized: false };

const mix = (color: Color, backdrop: Color, part: number) =>
  color.map((value, channel) =>
    Math.round(value * (1 - part) + backdrop[channel]! * part),
  ) as Color;

type Scene = {
  box?: Box;
  scale?: number;
  luna?: boolean;
  face?: Color;
  paint?: Paint;
  // Where the screen shows the window, as the left, top, right and bottom
  // device pixels. Without it, the window is where its box is.
  drawn?: [number, number, number, number];
  // The part of the screen that shows windows. The taskbar has the rest.
  area?: Area;
  // The boxes of the other windows on the screen.
  others?: Area[];
  taskbar?: Color;
  // A pixel of the window that changes between two pictures with the same
  // backdrop.
  animated?: [number, number];
};

// A screen with one window. The window is the color of a frame edge with a
// white client area.
const screen = (
  { box = BOX, scale = 1, paint, drawn, area, taskbar = EDGE }: Scene,
  backdrop: Color,
) => {
  const info = { width: WIDTH, height: HEIGHT };
  const data = new Uint8Array(WIDTH * HEIGHT * 4);
  const [left, top, right, bottom] = drawn ?? [
    Math.round(box.left * scale),
    Math.round(box.top * scale),
    Math.round(box.right * scale),
    Math.round(box.bottom * scale),
  ];
  const areaBottom = area ? Math.round(area.bottom * scale) : HEIGHT;
  const size = { width: right - left, height: bottom - top };
  for (let y = 0; y < HEIGHT; y++)
    for (let x = 0; x < WIDTH; x++) {
      const inside = x >= left && x < right && y >= top && y < bottom;
      const inClient =
        x >= left + 20 && x < right - 20 && y >= top + 40 && y < bottom - 20;
      const color =
        y >= areaBottom
          ? taskbar
          : (inside && paint?.(x - left, y - top, backdrop, size)) ||
            (inClient ? CLIENT : inside ? EDGE : backdrop);
      data.set([...color, 255], (y * WIDTH + x) * 4);
    }
  return { data, info };
};

const faults = (scene: Scene = {}) => {
  const { box = BOX, scale = 1, luna = true, face = BLUE_FACE } = scene;
  const first = screen(scene, MAGENTA);
  const again = screen(scene, MAGENTA);
  if (scene.animated) {
    const [x, y] = scene.animated;
    again.data.set(
      GREEN,
      ((Math.round(box.top * scale) + y) * WIDTH +
        Math.round(box.left * scale) +
        x) *
        4,
    );
  }
  return windowFaults({
    box,
    area: scene.area,
    others: scene.others,
    scale,
    luna,
    face,
    first,
    second: screen(scene, GREEN),
    again,
  });
};
// A hole shows the backdrop.
const holeAt =
  (holeX: number, holeY: number): Paint =>
  (x, y, backdrop) =>
    x === holeX && y === holeY ? backdrop : undefined;
const oneHole = (x: number, y: number) => [
  `the desktop shows through 1 device pixels, from (${x}, ${y}) to (${x}, ${y}) in the window`,
];
// A part of the desktop mixed into the outermost pixels of the window.
const outline =
  (part: number): Paint =>
  (x, y, backdrop, { width, height }) =>
    x === 0 || y === 0 || x === width - 1 || y === height - 1
      ? mix(EDGE, backdrop, part)
      : undefined;

test("a closed frame has no fault at each display scale", () => {
  for (const scale of [1, 1.25, 1.5]) expect(faults({ scale })).toEqual([]);
});

test("a hole in each part of the frame is a fault", () => {
  // The outermost columns and rows, the caption, and the line where an edge
  // meets the content.
  for (const [x, y] of [
    [0, 50],
    [99, 50],
    [50, 99],
    [50, 0],
    [50, 15],
    [5, 60],
    [94, 60],
    [50, 94],
  ] as const)
    expect([x, y, faults({ paint: holeAt(x, y) })]).toEqual([
      x,
      y,
      oneHole(x, y),
    ]);
});

test("a hole in the first device pixel of a scaled window is a fault", () => {
  // At 125% a window 8px from the left starts on device pixel 10 exactly. A
  // check that skips the outermost pixels would not see these holes.
  for (const [x, y] of [
    [0, 60],
    [1, 60],
    [124, 60],
    [60, 124],
    [60, 0],
  ] as const)
    expect([x, y, faults({ scale: 1.25, paint: holeAt(x, y) })]).toEqual([
      x,
      y,
      oneHole(x, y),
    ]);
});

test("a scaled window is checked where the screen shows it", () => {
  // The browser can draw the window a little more than one device pixel
  // away from the box that the page reports: here 1 pixel right and down.
  const drawn: Scene["drawn"] = [11, 11, 136, 136];
  expect(faults({ scale: 1.25, drawn })).toEqual([]);
  // The holes are counted from the outline that shows.
  expect(faults({ scale: 1.25, drawn, paint: holeAt(0, 60) })).toEqual(
    oneHole(0, 60),
  );
  expect(faults({ scale: 1.25, drawn, paint: holeAt(124, 60) })).toEqual(
    oneHole(124, 60),
  );
  expect(faults({ scale: 1.25, drawn, paint: holeAt(60, 124) })).toEqual(
    oneHole(60, 124),
  );
  // And 2 pixels left and up.
  expect(
    faults({
      scale: 1.25,
      drawn: [8, 8, 133, 133],
      paint: holeAt(0, 60),
    }),
  ).toEqual(oneHole(0, 60));
  // At a whole scale the box is exact, so the same window has a fault.
  expect(faults({ drawn: [9, 9, 109, 109] })).not.toEqual([]);
});

test("a window that is not near its box is a fault", () => {
  const found = faults({ scale: 1.25, drawn: [15, 10, 135, 135] });
  expect(found).toContain(
    "the left side of the window is not within 3 device pixels of its box",
  );
});

test("the smoothed outline of a scaled window is not a fault", () => {
  // Chrome mixes about 6% of the desktop into the outermost pixels.
  expect(faults({ scale: 1.25, paint: outline(0.06) })).toEqual([]);
  // A line that is mostly the desktop is not a line of the window: the
  // browser covers a device pixel in part when the box ends inside it.
  expect(faults({ scale: 1.25, paint: outline(0.7) })).toEqual([]);
  // One pixel of the outermost line with 12% of the desktop, as where two
  // slices of the caption meet.
  const seam =
    (part: number): Paint =>
    (x, y, backdrop) =>
      x === 60 && y === 0 ? mix(EDGE, backdrop, part) : undefined;
  expect(faults({ scale: 1.25, paint: seam(0.12) })).toEqual([]);
  // More than a quarter is a hole.
  expect(faults({ scale: 1.25, paint: seam(0.3) })).toEqual(oneHole(60, 0));
  // The same pixel one line in is a hole with less.
  expect(
    faults({
      scale: 1.25,
      paint: (x, y, backdrop) =>
        x === 60 && y === 1 ? mix(EDGE, backdrop, 0.12) : undefined,
    }),
  ).toEqual(oneHole(60, 1));
  // At a whole scale nothing is smoothed.
  expect(faults({ scale: 1, paint: outline(0.1) })).toHaveLength(1);
  expect(faults({ scale: 1, paint: seam(0.12) })).toEqual(oneHole(60, 0));
});

test("only a restored Luna window can show the desktop in its top corners", () => {
  const corner = holeAt(2, 2);
  expect(faults({ paint: corner })).toEqual([]);
  expect(faults({ paint: holeAt(97, 2) })).toEqual([]);
  expect(faults({ paint: corner, luna: false })).toHaveLength(1);
  expect(
    faults({ paint: corner, box: { ...BOX, maximized: true } }),
  ).toHaveLength(1);
  // The bottom corners are square.
  expect(faults({ paint: holeAt(2, 97) })).toHaveLength(1);
});

test("a program can show the desktop inside its client area", () => {
  expect(faults({ paint: holeAt(50, 60) })).toEqual([]);
});

test("a pixel that changes by itself is not a hole", () => {
  expect(faults({ paint: holeAt(50, 15), animated: [50, 15] })).toEqual([]);
});

test("the face outside an edge is a fault in the color of each scheme", () => {
  const faceOutside =
    (face: Color): Paint =>
    (x, y) =>
      x === 0 && y >= 40 && y < 50 ? face : undefined;
  expect(faults({ paint: faceOutside(BLUE_FACE) })).toEqual([
    "the window's face shows outside the left edge in 10 device pixels",
  ]);
  // Silver's face is not Blue's.
  expect(
    faults({ paint: faceOutside(SILVER_FACE), face: SILVER_FACE }),
  ).toEqual([
    "the window's face shows outside the left edge in 10 device pixels",
  ]);
  expect(faults({ paint: faceOutside(SILVER_FACE) })).toEqual([]);
  // A Windows Classic frame has the face's color in its outline.
  expect(faults({ paint: faceOutside(BLUE_FACE), luna: false })).toEqual([]);
  expect(
    faults({
      paint: (x, y) => (y === 99 && x >= 40 && x < 45 ? BLUE_FACE : undefined),
    }),
  ).toEqual([
    "the window's face shows outside the bottom edge in 5 device pixels",
  ]);
  expect(
    faults({
      paint: (x, y) => (x === 99 && y >= 40 && y < 43 ? BLUE_FACE : undefined),
    }),
  ).toEqual([
    "the window's face shows outside the right edge in 3 device pixels",
  ]);
});

test("the smoothed face outside the edge of a scaled window is a fault", () => {
  expect(
    faults({
      scale: 1.25,
      paint: (x, y, backdrop) =>
        x === 0 && y >= 50 && y < 60
          ? mix(BLUE_FACE, backdrop, 0.06)
          : undefined,
    }),
  ).toEqual([
    "the window's face shows outside the left edge in 10 device pixels",
  ]);
});

test("a maximized window is checked only inside the area that shows it", () => {
  // The window is 4px larger than the area on each side, and a taskbar in
  // the color of the face is below the area.
  const area = { left: 0, top: 0, right: 240, bottom: 170 };
  const box = { left: -4, top: -4, right: 244, bottom: 174, maximized: true };
  for (const scale of [1, 1.25]) {
    const scaled = {
      scale,
      taskbar: BLUE_FACE,
      area: {
        left: 0,
        top: 0,
        right: area.right / scale,
        bottom: area.bottom / scale,
      },
      box: {
        left: box.left / scale,
        top: box.top / scale,
        right: box.right / scale,
        bottom: box.bottom / scale,
        maximized: true,
      },
    };
    expect([scale, faults(scaled)]).toEqual([scale, []]);
    // Its caption is in the area. The window starts 4 device pixels above
    // the screen, so the hole is 6 pixels below the top of the screen.
    expect([scale, faults({ ...scaled, paint: holeAt(50, 10) })]).toEqual([
      scale,
      oneHole(46, 6),
    ]);
  }
});

test("a window that ends at the taskbar is checked above it", () => {
  // The outline does not show against the taskbar, so the check trusts the
  // box and leaves out the last device pixel.
  const area = { left: 0, top: 0, right: 192, bottom: 120 };
  const box = { left: 8, top: 8, right: 108, bottom: 120, maximized: false };
  expect(faults({ scale: 1.25, area, box })).toEqual([]);
  expect(
    faults({
      scale: 1.25,
      area,
      box,
      paint: (x, y, _backdrop, { height }) =>
        y >= height - 3 && x >= 40 && x < 45 ? BLUE_FACE : undefined,
    }),
  ).toEqual([
    "the window's face shows outside the bottom edge in 5 device pixels",
  ]);
  expect(faults({ scale: 1.25, area, box, paint: holeAt(60, 135) })).toEqual(
    oneHole(60, 135),
  );
});

test("a pixel in the box of another window is not checked", () => {
  // A dialog over the window's right edge shows its own face there.
  const dialog: Paint = (x, y) =>
    x >= 80 && y >= 40 && y < 70 ? BLUE_FACE : undefined;
  expect(faults({ paint: dialog })).toEqual([
    "the window's face shows outside the right edge in 30 device pixels",
  ]);
  const others = [{ left: 88, top: 48, right: 140, bottom: 78 }];
  expect(faults({ paint: dialog, others })).toEqual([]);
  // The rest of the edge is checked.
  expect(
    faults({
      others,
      paint: (x, y) => (x === 99 && y >= 80 && y < 85 ? BLUE_FACE : undefined),
    }),
  ).toEqual([
    "the window's face shows outside the right edge in 5 device pixels",
  ]);
  expect(faults({ others, paint: holeAt(99, 50) })).toEqual([]);
  expect(faults({ others, paint: holeAt(99, 85) })).toEqual(oneHole(99, 85));
});

test("the corner pixels of a scaled window are not checked", () => {
  // The browser covers them in part from two sides.
  for (const [x, y] of [
    [0, 0],
    [124, 0],
    [0, 124],
    [124, 124],
  ] as const) {
    const scene = { luna: false, paint: holeAt(x, y) };
    expect([x, y, faults({ ...scene, scale: 1.25 })]).toEqual([x, y, []]);
  }
  // At a whole scale each one is checked.
  expect(faults({ luna: false, paint: holeAt(0, 99) })).toEqual(oneHole(0, 99));
  // The pixel next to a corner is checked.
  expect(faults({ luna: false, scale: 1.25, paint: holeAt(1, 124) })).toEqual(
    oneHole(1, 124),
  );
});

test("a dialog on its program is checked where its box is", () => {
  // The outline of the dialog does not show against the desktop.
  const others = [{ left: 0, top: 0, right: 192, bottom: 160 }];
  expect(faults({ scale: 1.25, others })).toEqual([]);
  expect(faults({ scale: 1, others })).toEqual([]);
});
