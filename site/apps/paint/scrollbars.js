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

const createScrollbar = (shell, viewport, axis) => {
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
      ? Math.min(
          trackLength,
          Math.max(
            MINIMUM_THUMB_LENGTH,
            Math.round(
              (trackLength * viewport[clientSizeKey]) / viewport[scrollSizeKey],
            ),
          ),
        )
      : trackLength;
    return {
      maximum,
      thumbLength,
      travel: Math.max(0, trackLength - thumbLength),
    };
  };
  const update = () => {
    const { maximum, thumbLength, travel } = metrics();
    bar.hidden = maximum === 0;
    shell.classList.toggle(`has-${axis}-scrollbar`, maximum > 0);
    thumb.hidden = maximum === 0;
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

  // One press at a time scrolls, and it repeats while the pointer stays down.
  let stopRepeat = () => {};
  const repeatWhileHeld = (step) => {
    stopRepeat();
    let timer = setTimeout(() => {
      timer = setInterval(step, REPEAT_INTERVAL);
    }, REPEAT_DELAY);
    const stop = () => {
      clearTimeout(timer);
      clearInterval(timer);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      stopRepeat = () => {};
    };
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    stopRepeat = stop;
    step();
  };
  for (const [arrow, amount] of [
    [backward, -ARROW_STEP],
    [forward, ARROW_STEP],
  ])
    arrow.addEventListener("pointerdown", (event) => {
      if (event.button) return;
      event.preventDefault();
      repeatWhileHeld(() => moveBy(amount));
    });
  track.addEventListener("pointerdown", (event) => {
    if (event.target === thumb || event.button) return;
    event.preventDefault();
    const pointer = event[coordinateKey];
    // The shaft pages toward the pointer and stops when the thumb is there.
    repeatWhileHeld(() => {
      const { [positionKey]: start, [sizeKey]: length } =
        thumb.getBoundingClientRect();
      if (pointer < start) moveBy(-viewport[clientSizeKey]);
      else if (pointer >= start + length) moveBy(viewport[clientSizeKey]);
      else stopRepeat();
    });
  });
  let stopDrag = () => {};
  thumb.addEventListener("pointerdown", (event) => {
    if (event.button) return;
    event.preventDefault();
    stopDrag();
    const startCoordinate = event[coordinateKey];
    const startScroll = viewport[scrollKey];
    const { maximum, travel } = metrics();
    thumb.classList.add("pressed");
    const onMove = (moveEvent) => {
      viewport[scrollKey] =
        startScroll +
        ((moveEvent[coordinateKey] - startCoordinate) * maximum) /
          Math.max(1, travel);
    };
    const stop = () => {
      thumb.classList.remove("pressed");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      stopDrag = () => {};
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    stopDrag = stop;
  });
  viewport.addEventListener("scroll", update);
  return {
    update,
    dispose() {
      stopRepeat();
      stopDrag();
    },
  };
};

export const installPaintScrollbars = (shell, viewport, canvas) => {
  const bars = [
    createScrollbar(shell, viewport, "vertical"),
    createScrollbar(shell, viewport, "horizontal"),
  ];
  const corner = document.createElement("div");
  corner.className = "paint-scroll-corner";
  shell.appendChild(corner);
  const update = () => bars.forEach((bar) => bar.update());
  const observer = new ResizeObserver(update);
  observer.observe(viewport);
  observer.observe(canvas);
  requestAnimationFrame(() => {
    update();
    requestAnimationFrame(update);
  });
  return () => {
    observer.disconnect();
    bars.forEach((bar) => bar.dispose());
  };
};
