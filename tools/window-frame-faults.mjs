// The faults of one window's frame in pictures of the screen.
// tools/check-window-frames.mjs takes the pictures in a real browser, and
// tests/window-frame-faults.test.ts gives this file pictures with known
// faults.

// The two backdrops differ by 255 in each color. A pixel that the frame
// covers does not change.
export const HOLE_DIFFERENCE = 16;
// At a display scale that is not a whole number, the browser smooths the
// window's outline. A pixel of the outermost line can take a part of the
// desktop's color: 12% where two slices of the caption meet, in Chrome. A
// hole there changes the pixel much more.
export const SMOOTHED_HOLE_DIFFERENCE = 64;
// The Luna caption bitmaps are transparent outside their round top corners,
// within 5 pixels of a corner. One more pixel allows for the rounding of a
// scaled bitmap.
export const LUNA_CORNER = 6;
// The frame is the caption and the edges. The bands are a little larger, so
// that they also hold the lines where the frame meets the window's content.
export const CAPTION_BAND = 32;
export const EDGE_BAND = 6;
// The sides are checked below the caption and above the bottom edge.
export const CAPTION_HEIGHT = 30;
export const BOTTOM_HEIGHT = 4;
// At a display scale that is not a whole number, the browser smooths the
// window's outline, so an outermost pixel of the window's face is only near
// to the face's color.
export const FACE_DIFFERENCE = 24;
// At such a scale the browser also draws the outline up to a little more
// than one device pixel away from the box that the page reports. The check
// looks for the outline this far out of the box and this far into it.
export const OUTLINE_SEARCH = 3;

// The faults of the window in the box, as sentences.
// - box: the window's left, top, right and bottom in CSS pixels, and
//   maximized.
// - area: the left, top, right and bottom of the part of the screen that
//   shows windows, in CSS pixels. The taskbar covers the rest.
// - others: the boxes of the other windows on the screen. A pixel in one of
//   them can be that window's, so it is not checked.
// - scale: device pixels for each CSS pixel.
// - luna: true for a Luna frame, false for a Windows Classic one.
// - face: the red, green and blue of the window's face. The check gives the
//   face a color that no frame has, because Silver's frame is near to the
//   color of Silver's face.
// - first, second, again: raw RGBA pictures of the screen, as { data, info }.
//   first and again have the same backdrop, and second has the other one. A
//   pixel that differs between first and again is part of an animation, and
//   not a hole.
export const windowFaults = ({
  box,
  area,
  others = [],
  scale,
  luna,
  face,
  first,
  second,
  again,
}) => {
  const { width, height } = first.info;
  const whole = Number.isInteger(scale);
  const differs = (x, y, other, most = HOLE_DIFFERENCE) => {
    const offset = (y * width + x) * 4;
    return [0, 1, 2].some(
      (channel) =>
        Math.abs(first.data[offset + channel] - other.data[offset + channel]) >
        most,
    );
  };
  // At a scale that is not a whole number, the browser draws a box up to
  // this many device pixels away from where the page reports it.
  const reach = whole ? 0 : OUTLINE_SEARCH;
  const covered = others.map((other) => ({
    left: Math.floor(other.left * scale) - reach,
    top: Math.floor(other.top * scale) - reach,
    right: Math.ceil(other.right * scale) + reach,
    bottom: Math.ceil(other.bottom * scale) + reach,
  }));
  const inOther = (x, y) =>
    covered.some(
      (other) =>
        x >= other.left &&
        x < other.right &&
        y >= other.top &&
        y < other.bottom,
    );
  // The device pixels that can show the window. At a scale that is not a
  // whole number, the last pixel of the area can show a part of the taskbar.
  const margin = whole ? 0 : 1;
  const clip = {
    left: Math.max(0, Math.ceil((area?.left ?? 0) * scale)),
    top: Math.max(0, Math.ceil((area?.top ?? 0) * scale)),
    right: Math.min(
      width,
      area ? Math.floor(area.right * scale) - margin : width,
    ),
    bottom: Math.min(
      height,
      area ? Math.floor(area.bottom * scale) - margin : height,
    ),
  };
  const boxLeft = box.left * scale;
  const boxTop = box.top * scale;
  const boxRight = box.right * scale;
  const boxBottom = box.bottom * scale;
  // A line of device pixels is solid when most of its pixels do not change
  // with the backdrop. Only the middle half of a side is looked at, which
  // has no round corner. The answer is null when each pixel of the line is
  // in the box of another window.
  const solid = (vertical, line) => {
    const [from, to] = vertical
      ? [
          Math.max(clip.top, Math.round(boxTop + (boxBottom - boxTop) / 4)),
          Math.min(
            clip.bottom,
            Math.round(boxBottom - (boxBottom - boxTop) / 4),
          ),
        ]
      : [
          Math.max(clip.left, Math.round(boxLeft + (boxRight - boxLeft) / 4)),
          Math.min(clip.right, Math.round(boxRight - (boxRight - boxLeft) / 4)),
        ];
    let same = 0;
    let looked = 0;
    for (let step = from; step < to; step++) {
      const [x, y] = vertical ? [line, step] : [step, line];
      if (inOther(x, y)) continue;
      looked++;
      if (!differs(x, y, second)) same++;
    }
    return looked ? same * 2 > looked : null;
  };
  const faults = [];
  // The area in device pixels. A side of the window that is outside it does
  // not show, such as each side of a maximized window.
  const shown = {
    left: (area?.left ?? 0) * scale,
    top: (area?.top ?? 0) * scale,
    right: area ? area.right * scale : width,
    bottom: area ? area.bottom * scale : height,
  };
  // The first or the last device pixel of the window on one side, and
  // whether the window's own outline is there.
  // - expected: the side of the box.
  // - inward: 1 for the left and the top side, -1 for the other two.
  // - limit: the side of the area.
  // - count: the number of lines of device pixels in the picture.
  const side = (name, expected, vertical, inward, limit, count) => {
    if (inward > 0 ? expected < limit - 0.5 : expected > limit + 0.5)
      return {
        at:
          inward > 0
            ? vertical
              ? clip.left
              : clip.top
            : (vertical ? clip.right : clip.bottom) - 1,
        own: false,
      };
    // At a whole scale the box is exact.
    if (whole)
      return {
        at: inward > 0 ? Math.round(expected) : Math.round(expected) - 1,
        own: true,
      };
    // The line of the box, when the outline cannot be found.
    const cautious = {
      at: inward > 0 ? Math.ceil(expected) + 1 : Math.floor(expected) - 2,
      own: true,
    };
    const start =
      inward > 0
        ? Math.floor(expected) - OUTLINE_SEARCH
        : Math.ceil(expected) - 1 + OUTLINE_SEARCH;
    // Another window or the taskbar is next to this side, so the outline
    // does not show against the desktop.
    if (start >= 0 && start < count && solid(vertical, start)) return cautious;
    let hidden = true;
    for (let step = 1; step <= OUTLINE_SEARCH * 2; step++) {
      const line = start + step * inward;
      if (line < 0 || line >= count) continue;
      const answer = solid(vertical, line);
      if (answer) return { at: line, own: true, found: true };
      if (answer === false) hidden = false;
    }
    // The window is on another window, such as a dialog on its program.
    if (hidden) return cautious;
    faults.push(
      `the ${name} side of the window is not within ${OUTLINE_SEARCH} device pixels of its box`,
    );
    return cautious;
  };
  const leftSide = side("left", boxLeft, true, 1, shown.left, width);
  const topSide = side("top", boxTop, false, 1, shown.top, height);
  const rightSide = side("right", boxRight, true, -1, shown.right, width);
  const bottomSide = side("bottom", boxBottom, false, -1, shown.bottom, height);
  const left = leftSide.at;
  const top = topSide.at;
  const right = rightSide.at + 1;
  const bottom = bottomSide.at + 1;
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
      const onOutline =
        (leftSide.found && x === left) ||
        (topSide.found && y === top) ||
        (rightSide.found && x === right - 1) ||
        (bottomSide.found && y === bottom - 1);
      if (
        !differs(
          x,
          y,
          second,
          onOutline ? SMOOTHED_HOLE_DIFFERENCE : HOLE_DIFFERENCE,
        ) ||
        differs(x, y, again)
      )
        continue;
      const inCorner =
        y - top < corner && (x - left < corner || right - x <= corner);
      if (inCorner || inOther(x, y)) continue;
      // At a scale that is not a whole number, the browser covers the
      // outermost pixel of each corner only in part, from two sides.
      if (
        !whole &&
        (x === left || x === right - 1) &&
        (y === top || y === bottom - 1)
      )
        continue;
      holes++;
      minX = Math.min(minX, x - left);
      minY = Math.min(minY, y - top);
      maxX = Math.max(maxX, x - left);
      maxY = Math.max(maxY, y - top);
    }
  if (holes)
    faults.push(
      `the desktop shows through ${holes} device pixels, from ` +
        `(${minX}, ${minY}) to (${maxX}, ${maxY}) in the window`,
    );
  if (!luna) return faults;
  // The outermost pixels of a Luna window's sides and bottom are the edge
  // bitmaps', and never the face.
  const isFace = (x, y) => {
    if (inOther(x, y)) return false;
    const offset = (y * width + x) * 4;
    return face.every(
      (value, channel) =>
        Math.abs(first.data[offset + channel] - value) <=
        (whole ? 0 : FACE_DIFFERENCE),
    );
  };
  const sidesTop = top + Math.ceil(CAPTION_HEIGHT * scale);
  const sidesBottom = bottom - Math.ceil(BOTTOM_HEIGHT * scale);
  const edges = [
    [
      "left",
      leftSide,
      (step) => [left, sidesTop + step],
      sidesBottom - sidesTop,
    ],
    [
      "right",
      rightSide,
      (step) => [right - 1, sidesTop + step],
      sidesBottom - sidesTop,
    ],
    ["bottom", bottomSide, (step) => [left + step, bottom - 1], right - left],
  ];
  for (const [name, { own }, at, length] of edges) {
    // A side outside the area has no pixels to check.
    if (!own) continue;
    let count = 0;
    for (let step = 0; step < length; step++) if (isFace(...at(step))) count++;
    if (count)
      faults.push(
        `the window's face shows outside the ${name} edge in ${count} device pixels`,
      );
  }
  return faults;
};
