// Paint draws its scroll bars with elements, so that a finger can use them.
// A browser's own scroll bars are too thin to touch, or hidden, on a phone.
// The look and the sizes come from css/shell/scrollbars.css, so they match
// the scroll bars that Chrome draws for the other windows.

// A thumb has a 5px edge at each end.
const MINIMUM_THUMB_LENGTH = 10;
const ARROW_STEP = 16;
// A held arrow or shaft repeats like a held key.
const REPEAT_DELAY = 250;
const REPEAT_INTERVAL = 50;
const MAIN_BUTTON = 1;

const createScrollbar = (shell, viewport, axis, signal) => {
  const vertical = axis === "vertical";
  const bar = document.createElement("div");
  bar.className = `paint-scrollbar ${axis}`;
  const backward = document.createElement("button");
  backward.type = "button";
  backward.tabIndex = -1;
  backward.className = `paint-scroll-arrow paint-scroll-${vertical ? "up" : "left"}`;
  const track = document.createElement("div");
  track.className = "paint-scroll-track";
  const thumb = document.createElement("div");
  thumb.className = "paint-scroll-thumb";
  track.appendChild(thumb);
  const forward = document.createElement("button");
  forward.type = "button";
  forward.tabIndex = -1;
  forward.className = `paint-scroll-arrow paint-scroll-${vertical ? "down" : "right"}`;
  bar.append(backward, track, forward);
  shell.appendChild(bar);

  const scrollKey = vertical ? "scrollTop" : "scrollLeft";
  const scrollSizeKey = vertical ? "scrollHeight" : "scrollWidth";
  const clientSizeKey = vertical ? "clientHeight" : "clientWidth";
  const coordinateKey = vertical ? "clientY" : "clientX";
  const sizeKey = vertical ? "height" : "width";
  const positionKey = vertical ? "top" : "left";
  const metrics = () => {
    const trackLength = track.getBoundingClientRect()[sizeKey];
    const maximum = Math.max(
      0,
      viewport[scrollSizeKey] - viewport[clientSizeKey],
    );
    // Whole pixels keep the thumb's edges sharp.
    const thumbLength = maximum
      ? Math.max(
          MINIMUM_THUMB_LENGTH,
          Math.round(
            (trackLength * viewport[clientSizeKey]) / viewport[scrollSizeKey],
          ),
        )
      : trackLength;
    return {
      maximum,
      thumbLength,
      // A shaft that is too short for a thumb has none, as in XP.
      fits: thumbLength <= trackLength,
      travel: Math.max(0, trackLength - thumbLength),
    };
  };
  const update = () => {
    const { maximum, thumbLength, travel, fits } = metrics();
    bar.hidden = maximum === 0;
    shell.classList.toggle(`has-${axis}-scrollbar`, maximum > 0);
    thumb.hidden = maximum === 0 || !fits;
    const position = maximum
      ? Math.floor((travel * viewport[scrollKey]) / maximum)
      : 0;
    thumb.style[sizeKey] = `${thumbLength}px`;
    thumb.style[positionKey] = `${position}px`;
  };
  const moveBy = (amount) => {
    viewport[scrollKey] += amount;
    update();
  };

  // One pointer at a time uses this scroll bar: while a finger holds a part,
  // the press of a second finger on the screen does nothing. The press ends
  // when its pointer goes up or is cancelled, when its main button goes up
  // while another button stays down (the browser then sends a move, not an
  // up), or when the window loses the focus. Returns false when the press
  // is refused.
  let pressedPointer = null;
  let endPress = () => {};
  const beginPress = (event, { onMove, onEnd }) => {
    // A second finger is not a primary pointer. A primary pointer, such as a
    // new touch with no other finger down, means that the release of the
    // held press was lost, and it takes the scroll bar.
    if (
      pressedPointer !== null &&
      pressedPointer !== event.pointerId &&
      !event.isPrimary
    )
      return false;
    endPress();
    pressedPointer = event.pointerId;
    const mine = (other) => other.pointerId === event.pointerId;
    const moved = (moveEvent) => {
      if (!mine(moveEvent)) return;
      if (moveEvent.buttons & MAIN_BUTTON) onMove?.(moveEvent);
      else end();
    };
    const released = (upEvent) => {
      if (mine(upEvent)) end();
    };
    const end = () => {
      window.removeEventListener("pointermove", moved);
      window.removeEventListener("pointerup", released);
      window.removeEventListener("pointercancel", released);
      window.removeEventListener("blur", end);
      endPress = () => {};
      pressedPointer = null;
      onEnd();
    };
    window.addEventListener("pointermove", moved);
    window.addEventListener("pointerup", released);
    window.addEventListener("pointercancel", released);
    window.addEventListener("blur", end);
    endPress = end;
    return true;
  };
  // The step returns false when there is nothing more to do.
  const repeatWhileHeld = (event, step) => {
    let timer;
    const pressed = beginPress(event, {
      onEnd() {
        clearTimeout(timer);
        clearInterval(timer);
      },
    });
    if (!pressed) return;
    if (step() === false) return endPress();
    timer = setTimeout(() => {
      timer = setInterval(() => {
        if (step() === false) endPress();
      }, REPEAT_INTERVAL);
    }, REPEAT_DELAY);
  };
  for (const [arrow, amount] of [
    [backward, -ARROW_STEP],
    [forward, ARROW_STEP],
  ])
    arrow.addEventListener(
      "pointerdown",
      (event) => {
        if (event.button) return;
        event.preventDefault();
        repeatWhileHeld(event, () => moveBy(amount));
      },
      { signal },
    );
  track.addEventListener(
    "pointerdown",
    (event) => {
      if (event.target === thumb || event.button) return;
      event.preventDefault();
      const pointer = event[coordinateKey];
      const thumbBox = () => thumb.getBoundingClientRect();
      // The shaft pages toward the pointer, in the direction of the press
      // only, and stops when the thumb reaches or passes the pointer.
      const direction =
        thumb.hidden || pointer >= thumbBox()[positionKey] ? 1 : -1;
      repeatWhileHeld(event, () => {
        if (!thumb.hidden) {
          const { [positionKey]: start, [sizeKey]: length } = thumbBox();
          if (direction < 0 ? pointer >= start : pointer < start + length)
            return false;
        }
        const before = viewport[scrollKey];
        moveBy(direction * viewport[clientSizeKey]);
        return viewport[scrollKey] !== before;
      });
    },
    { signal },
  );
  thumb.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button) return;
      event.preventDefault();
      const startCoordinate = event[coordinateKey];
      const startScroll = viewport[scrollKey];
      const { maximum, travel } = metrics();
      // A thumb as long as its shaft cannot move.
      if (!travel) return;
      const pressed = beginPress(event, {
        onMove(moveEvent) {
          viewport[scrollKey] =
            startScroll +
            ((moveEvent[coordinateKey] - startCoordinate) * maximum) / travel;
        },
        onEnd() {
          thumb.classList.remove("pressed");
        },
      });
      // After the press began, because that ends a press whose release was
      // lost, and the end of a drag removes the class.
      if (pressed) thumb.classList.add("pressed");
    },
    { signal },
  );
  viewport.addEventListener("scroll", update, { signal });
  signal.addEventListener("abort", () => endPress());
  return update;
};

export const installPaintScrollbars = (shell, viewport, canvas) => {
  const controller = new AbortController();
  const updates = [
    createScrollbar(shell, viewport, "vertical", controller.signal),
    createScrollbar(shell, viewport, "horizontal", controller.signal),
  ];
  const corner = document.createElement("div");
  corner.className = "paint-scroll-corner";
  shell.appendChild(corner);
  const update = () => {
    if (!controller.signal.aborted) updates.forEach((callback) => callback());
  };
  const observer = new ResizeObserver(update);
  observer.observe(viewport);
  observer.observe(canvas);
  requestAnimationFrame(() => {
    update();
    requestAnimationFrame(update);
  });
  return () => {
    observer.disconnect();
    controller.abort();
  };
};
