import { createPaintHistory } from "./history.js";
import { canAllocatePicture, isPictureSize } from "./canvas-size.js";

const copyImage = (context) =>
  context.getImageData(0, 0, context.canvas.width, context.canvas.height);

const floodFill = (before, x, y, color) => {
  const { width, height, data } = before;
  const start = y * width + x;
  const target = new Uint32Array(data.buffer, data.byteOffset, data.length / 4)[
    start
  ];
  const rgba = Uint8Array.from([
    ...color.match(/[a-f\d]{2}/gi).map((part) => parseInt(part, 16)),
    255,
  ]);
  const replacement = new Uint32Array(rgba.buffer)[0];
  if (target === replacement) return null;

  // Mark pixels on enqueue so even an entirely blank picture needs at
  // most one integer per pixel, without a heap of coordinate arrays.
  const filled = new Uint8ClampedArray(data);
  const pixels = new Uint32Array(filled.buffer);
  const queue = new Uint32Array(pixels.length);
  let tail = 0;
  const enqueue = (index) => {
    if (pixels[index] !== target) return;
    pixels[index] = replacement;
    queue[tail++] = index;
  };
  enqueue(start);
  for (let head = 0; head < tail; head++) {
    const index = queue[head];
    const column = index % width;
    if (column > 0) enqueue(index - 1);
    if (column < width - 1) enqueue(index + 1);
    if (index >= width) enqueue(index - width);
    if (index < pixels.length - width) enqueue(index + width);
  }
  return new ImageData(filled, width, height);
};

const drawRoundedRect = (context, x, y, width, height, density) => {
  const radius = Math.min(
    8 * density,
    Math.abs(width) / 2,
    Math.abs(height) / 2,
  );
  context.roundRect(x, y, width, height, radius);
};

export const createCanvasEngine = ({ canvas, frame, onChange, onPosition }) => {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  let history = createPaintHistory(3, Infinity);
  let tool = "pencil";
  let primary = "#000000";
  let secondary = "#ffffff";
  let drawing = false;
  let start = null;
  let previous = null;
  let preview = null;
  let previewArea = null;
  let polygon = [];
  let selection = null;
  let clipboard = null;
  let movingSelection = false;
  let paintSelection = null;
  // Density belongs to the picture. Zoom is a view setting and never
  // changes, samples, or resizes the saved bitmap.
  let density = 1;
  let zoom = 1;
  const settings = {
    lineWidth: 1,
    eraserSize: 10,
    sprayRadius: 7,
    opaque: true,
  };

  const point = (event) => {
    const rect = canvas.getBoundingClientRect();
    const pixel = (value, length, size) =>
      length > 0
        ? Math.min(size, Math.max(0, Math.round((value / length) * size)))
        : 0;
    return {
      x: pixel(event.clientX - rect.left, rect.width, canvas.width),
      y: pixel(event.clientY - rect.top, rect.height, canvas.height),
    };
  };
  const capture = () => {
    const before = copyImage(context);
    history.capture(before);
    return before;
  };
  const changed = () => onChange?.();
  const updateView = () => {
    const scale = zoom / density;
    canvas.style.width = `${canvas.width * scale}px`;
    canvas.style.height = `${canvas.height * scale}px`;
    canvas.classList.toggle("zoomed", zoom > 1);
    canvas.classList.toggle("paint-canvas-downsampled", scale < 1);
    if (selection) showSelection(selection);
  };
  const resizeBitmap = (width, height) => {
    // Shrink the height first when growing the width, so the dimensions
    // never briefly describe a larger bitmap than either valid picture.
    if (height < canvas.height) {
      canvas.height = height;
      canvas.width = width;
    } else {
      canvas.width = width;
      canvas.height = height;
    }
    clearGesture();
  };
  const clearGesture = () => {
    drawing = false;
    movingSelection = false;
    paintSelection = null;
    polygon = [];
    preview = null;
    previewArea = null;
    selection = null;
    clearSelectionOverlay();
    updateView();
  };
  const restore = (image) => {
    if (!image) return false;
    if (canvas.width !== image.width || canvas.height !== image.height) {
      resizeBitmap(image.width, image.height);
    } else clearGesture();
    context.putImageData(image, 0, 0);
    changed();
    return true;
  };
  const clearSelectionOverlay = () =>
    frame.querySelector(".paint-selection")?.remove();
  const showSelection = ({ x, y, width, height }) => {
    let overlay = frame.querySelector(".paint-selection");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.className = "paint-selection";
      frame.appendChild(overlay);
    }
    const scale = zoom / density;
    Object.assign(overlay.style, {
      left: `${x * scale}px`,
      top: `${y * scale}px`,
      width: `${width * scale}px`,
      height: `${height * scale}px`,
    });
  };
  const selectionPainter = (pixels) => {
    if (settings.opaque) return (x, y) => context.putImageData(pixels, x, y);
    const transparent = new ImageData(
      new Uint8ClampedArray(pixels.data),
      pixels.width,
      pixels.height,
    );
    const background = secondary
      .match(/[a-f\d]{2}/gi)
      .map((part) => parseInt(part, 16));
    for (let index = 0; index < transparent.data.length; index += 4) {
      if (
        transparent.data[index] === background[0] &&
        transparent.data[index + 1] === background[1] &&
        transparent.data[index + 2] === background[2]
      ) {
        transparent.data[index + 3] = 0;
      }
    }
    const buffer = document.createElement("canvas");
    buffer.width = transparent.width;
    buffer.height = transparent.height;
    buffer.getContext("2d").putImageData(transparent, 0, 0);
    return (x, y) => context.drawImage(buffer, x, y);
  };
  const commitText = (textarea, { x, y }) => {
    const value = textarea.value;
    if (value) {
      capture();
      context.fillStyle = primary;
      context.font = `${13 * density}px Arial`;
      context.textBaseline = "top";
      value
        .split("\n")
        .forEach((line, index) =>
          context.fillText(line, x, y + index * 16 * density),
        );
      changed();
    }
    textarea.remove();
  };
  const beginText = ({ x, y }) => {
    frame.querySelector(".paint-text-editor")?.blur();
    const textarea = document.createElement("textarea");
    textarea.className = "paint-text-editor";
    textarea.setAttribute("aria-label", "Text to insert");
    Object.assign(textarea.style, {
      left: `${(x * zoom) / density}px`,
      top: `${(y * zoom) / density}px`,
      transform: `scale(${zoom})`,
      transformOrigin: "top left",
    });
    textarea.addEventListener("blur", () => commitText(textarea, { x, y }), {
      once: true,
    });
    textarea.addEventListener("keydown", (event) => {
      // The keys of an input method stay in the text.
      if (globalThis.XPDialogs.isComposingKey(event)) return;
      // Ctrl+Esc and Alt+Esc belong to the shell and keep the text.
      // Esc drops the text, and the picture takes the keys back.
      if (event.key === "Escape" && !event.ctrlKey && !event.altKey) {
        textarea.remove();
        canvas.focus({ preventScroll: true });
      }
      if (event.ctrlKey && event.key === "Enter") textarea.blur();
    });
    frame.appendChild(textarea);
    textarea.focus();
  };
  const restorePreviewArea = () => {
    if (!previewArea) return;
    const { x, y, width, height } = previewArea;
    context.putImageData(preview, 0, 0, x, y, width, height);
  };
  const drawShape = (next) => {
    restorePreviewArea();
    context.beginPath();
    const width = next.x - start.x;
    const height = next.y - start.y;
    if (tool === "line") {
      context.moveTo(start.x, start.y);
      context.lineTo(next.x, next.y);
    } else if (tool === "curve") {
      context.moveTo(start.x, start.y);
      context.quadraticCurveTo(start.x, next.y, next.x, next.y);
    } else if (tool === "ellipse") {
      context.ellipse(
        (start.x + next.x) / 2,
        (start.y + next.y) / 2,
        Math.abs(width) / 2,
        Math.abs(height) / 2,
        0,
        0,
        Math.PI * 2,
      );
    } else if (tool === "rounded")
      drawRoundedRect(context, start.x, start.y, width, height, density);
    else context.rect(start.x, start.y, width, height);
    context.stroke();
    const margin = Math.ceil(context.lineWidth / 2) + 2;
    previewArea = {
      x: Math.min(start.x, next.x) - margin,
      y: Math.min(start.y, next.y) - margin,
      width: Math.abs(width) + 2 * margin + 1,
      height: Math.abs(height) + 2 * margin + 1,
    };
  };
  const startStroke = (color) => {
    context.strokeStyle = color;
    context.fillStyle = color;
    context.lineWidth =
      density * (tool === "eraser" ? settings.eraserSize : settings.lineWidth);
    context.lineCap = "round";
    context.lineJoin = "round";
  };
  const drawPencil = (from, to) => {
    // Trace the line in bitmap pixels with a hard, one-display-pixel
    // stamp. The diagonal can move by one backing pixel, not just by 4.
    let { x, y } = from;
    const dx = Math.abs(to.x - x);
    const dy = -Math.abs(to.y - y);
    const stepX = x < to.x ? 1 : -1;
    const stepY = y < to.y ? 1 : -1;
    const offset = Math.floor((density - 1) / 2);
    let error = dx + dy;
    for (;;) {
      context.fillRect(x - offset, y - offset, density, density);
      if (x === to.x && y === to.y) break;
      const twice = 2 * error;
      if (twice >= dy) {
        error += dy;
        x += stepX;
      }
      if (twice <= dx) {
        error += dx;
        y += stepY;
      }
    }
  };
  const spray = (next) => {
    for (let index = 0; index < 12; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const distance = Math.random() * settings.sprayRadius * density;
      context.fillRect(
        Math.round(next.x + Math.cos(angle) * distance),
        Math.round(next.y + Math.sin(angle) * distance),
        density,
        density,
      );
    }
  };
  const isSelectionTool = () => ["select", "rect-select"].includes(tool);
  const selectionBetween = (next) => ({
    x: Math.min(start.x, next.x, canvas.width - 1),
    y: Math.min(start.y, next.y, canvas.height - 1),
    width: Math.max(1, Math.abs(next.x - start.x)),
    height: Math.max(1, Math.abs(next.y - start.y)),
  });
  const clipSelection = ({ x, y, width, height }) => {
    const left = Math.max(0, x);
    const top = Math.max(0, y);
    const w = Math.min(canvas.width, x + width) - left;
    const h = Math.min(canvas.height, y + height) - top;
    return w > 0 && h > 0 ? { x: left, y: top, width: w, height: h } : null;
  };
  const moveSelection = (next) => {
    const x = selection.x + next.x - start.x;
    const y = selection.y + next.y - start.y;
    const area = { ...selection, x, y };
    const visibleArea = clipSelection(area);
    if (!paintSelection) {
      if (x === selection.x && y === selection.y) return area;
      capture();
      paintSelection = selectionPainter(
        context.getImageData(
          selection.x,
          selection.y,
          selection.width,
          selection.height,
        ),
      );
      context.fillStyle = secondary;
      context.fillRect(
        selection.x,
        selection.y,
        selection.width,
        selection.height,
      );
      preview = copyImage(context);
    }
    restorePreviewArea();
    paintSelection(x, y);
    previewArea = visibleArea;
    if (visibleArea) showSelection(visibleArea);
    else clearSelectionOverlay();
    return visibleArea;
  };
  const onPointerDown = (event) => {
    if (event.button > 2 || drawing) return;
    start = point(event);
    if (!isSelectionTool()) {
      start.x = Math.min(start.x, canvas.width - 1);
      start.y = Math.min(start.y, canvas.height - 1);
    }
    previous = start;
    const color = event.button === 2 ? secondary : primary;
    if (
      isSelectionTool() &&
      selection &&
      start.x >= selection.x &&
      start.x < selection.x + selection.width &&
      start.y >= selection.y &&
      start.y < selection.y + selection.height
    ) {
      movingSelection = true;
      drawing = true;
      canvas.setPointerCapture?.(event.pointerId);
      return;
    }
    if (tool === "picker") {
      const pixel = context.getImageData(start.x, start.y, 1, 1).data;
      const picked = `#${[pixel[0], pixel[1], pixel[2]].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
      if (event.button === 2) secondary = picked;
      else primary = picked;
      onChange?.({ colors: [primary, secondary], dirty: false });
      return;
    }
    if (tool === "fill") {
      const before = copyImage(context);
      const image = floodFill(before, start.x, start.y, color);
      if (image) {
        history.capture(before);
        context.putImageData(image, 0, 0);
        changed();
      }
      return;
    }
    if (tool === "magnifier") {
      zoom = zoom === 1 ? 2 : 1;
      updateView();
      return;
    }
    if (tool === "text") {
      // The press must not give the keys back to the picture, or the new
      // text box loses them at once and closes.
      event.preventDefault();
      beginText(start);
      return;
    }
    if (tool === "polygon") {
      if (!polygon.length) {
        capture();
        startStroke(color);
        polygon = [start];
      } else {
        context.beginPath();
        context.moveTo(polygon.at(-1).x, polygon.at(-1).y);
        context.lineTo(start.x, start.y);
        context.stroke();
        polygon.push(start);
        changed();
      }
      return;
    }
    if (!isSelectionTool()) {
      const before = capture();
      startStroke(tool === "eraser" ? secondary : color);
      if (tool === "pencil") drawPencil(start, start);
      else if (tool === "airbrush") spray(start);
      else if (["brush", "eraser"].includes(tool)) {
        context.beginPath();
        context.arc(start.x, start.y, context.lineWidth / 2, 0, 2 * Math.PI);
        context.fill();
      } else preview = before;
    }
    drawing = true;
    canvas.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event) => {
    const next = point(event);
    onPosition?.({
      x: Math.round(next.x / density),
      y: Math.round(next.y / density),
    });
    if (!drawing) return;
    paintTo(next);
  };
  const paintTo = (next) => {
    if (movingSelection) moveSelection(next);
    else if (tool === "pencil") drawPencil(previous, next);
    else if (["brush", "eraser"].includes(tool)) {
      context.beginPath();
      context.moveTo(previous.x, previous.y);
      context.lineTo(next.x, next.y);
      context.stroke();
    } else if (tool === "airbrush") spray(next);
    else if (isSelectionTool()) showSelection(selectionBetween(next));
    else drawShape(next);
    previous = next;
  };
  const onPointerUp = (event) => {
    if (!drawing) return;
    drawing = false;
    const end = event.type === "pointercancel" ? previous : point(event);
    if (movingSelection) {
      selection = moveSelection(end);
      movingSelection = false;
      if (paintSelection) changed();
      paintSelection = null;
    } else if (isSelectionTool()) {
      selection = selectionBetween(end);
      showSelection(selection);
    } else {
      if (end.x !== previous.x || end.y !== previous.y) paintTo(end);
      changed();
    }
    preview = null;
    previewArea = null;
  };
  const onDoubleClick = () => {
    if (tool !== "polygon" || polygon.length < 2) return;
    context.beginPath();
    context.moveTo(polygon.at(-1).x, polygon.at(-1).y);
    context.lineTo(polygon[0].x, polygon[0].y);
    context.stroke();
    polygon = [];
    changed();
  };
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener("dblclick", onDoubleClick);
  const resetView = (nextDensity, width, height) => {
    frame.querySelector(".paint-text-editor")?.remove();
    zoom = 1;
    density = nextDensity;
    history = createPaintHistory(3, nextDensity === 1 ? Infinity : undefined);
    resizeBitmap(width, height);
  };

  return {
    setTool(value) {
      tool = value;
      polygon = [];
      if (!isSelectionTool() && tool !== "magnifier") {
        selection = null;
        clearSelectionOverlay();
      }
    },
    setColors(first, second) {
      primary = first;
      secondary = second;
    },
    setOption(name, value) {
      settings[name] = Number(value);
    },
    get colors() {
      return [primary, secondary];
    },
    get image() {
      return copyImage(context);
    },
    get density() {
      return density;
    },
    replace(image, { density = 1 } = {}) {
      if (!isPictureSize(image.width, image.height)) return false;
      resetView(density, image.width, image.height);
      context.putImageData(image, 0, 0);
      return true;
    },
    reset(width, height, { color = "#ffffff", density = 1 } = {}) {
      if (!canAllocatePicture(width, height)) return false;
      resetView(density, width, height);
      context.fillStyle = color;
      context.fillRect(0, 0, width, height);
      return true;
    },
    fill(color = "#ffffff") {
      capture();
      context.fillStyle = color;
      context.fillRect(0, 0, canvas.width, canvas.height);
      changed();
    },
    undo() {
      return history.canUndo && restore(history.undo(copyImage(context)));
    },
    redo() {
      return history.canRedo && restore(history.redo(copyImage(context)));
    },
    invert() {
      capture();
      const image = copyImage(context);
      for (let index = 0; index < image.data.length; index += 4) {
        image.data[index] = 255 - image.data[index];
        image.data[index + 1] = 255 - image.data[index + 1];
        image.data[index + 2] = 255 - image.data[index + 2];
      }
      context.putImageData(image, 0, 0);
      changed();
    },
    resize(width, height) {
      if (!isPictureSize(width, height)) return false;
      if (density > 1 && !canAllocatePicture(width, height)) return false;
      if (canvas.width === width && canvas.height === height) return true;
      const before = capture();
      resizeBitmap(width, height);
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      context.putImageData(before, 0, 0);
      changed();
      return true;
    },
    transform({
      operation,
      angle,
      horizontalStretch,
      verticalStretch,
      horizontalSkew,
      verticalSkew,
    }) {
      let width = canvas.width;
      let height = canvas.height;
      if (
        horizontalStretch != null &&
        (!Number.isFinite(horizontalStretch) ||
          !Number.isFinite(verticalStretch) ||
          horizontalStretch <= 0 ||
          verticalStretch <= 0)
      )
        return false;
      if (operation === "rotate" && angle !== 180)
        [width, height] = [height, width];
      if (horizontalStretch != null) {
        width = Math.max(1, Math.round((width * horizontalStretch) / 100));
        height = Math.max(1, Math.round((height * verticalStretch) / 100));
      }
      if (!isPictureSize(width, height)) return false;
      if (density > 1 && !canAllocatePicture(width, height)) return false;
      capture();
      const source = document.createElement("canvas");
      source.width = canvas.width;
      source.height = canvas.height;
      source.getContext("2d").drawImage(canvas, 0, 0);
      resizeBitmap(width, height);
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      context.save();
      if (operation === "horizontal") {
        context.translate(width, 0);
        context.scale(-1, 1);
      } else if (operation === "vertical") {
        context.translate(0, height);
        context.scale(1, -1);
      } else if (operation === "rotate") {
        context.translate(width / 2, height / 2);
        context.rotate((angle * Math.PI) / 180);
        context.translate(-source.width / 2, -source.height / 2);
      } else if (horizontalSkew || verticalSkew) {
        context.transform(
          1,
          Math.tan((verticalSkew * Math.PI) / 180),
          Math.tan((horizontalSkew * Math.PI) / 180),
          1,
          0,
          0,
        );
      }
      if (operation === "rotate") context.drawImage(source, 0, 0);
      else context.drawImage(source, 0, 0, width, height);
      context.restore();
      changed();
      return true;
    },
    copy(cut = false) {
      const area = selection || {
        x: 0,
        y: 0,
        width: canvas.width,
        height: canvas.height,
      };
      clipboard = context.getImageData(area.x, area.y, area.width, area.height);
      if (cut) {
        capture();
        context.fillStyle = secondary;
        context.fillRect(area.x, area.y, area.width, area.height);
        changed();
      }
    },
    paste() {
      if (!clipboard) return false;
      capture();
      // A clipboard pixel is a bitmap pixel across documents. Larger
      // clipboard content is clipped rather than scaled to the new view.
      selectionPainter(clipboard)(0, 0);
      selection = {
        x: 0,
        y: 0,
        width: Math.min(clipboard.width, canvas.width),
        height: Math.min(clipboard.height, canvas.height),
      };
      showSelection(selection);
      changed();
      return true;
    },
    selectAll() {
      selection = { x: 0, y: 0, width: canvas.width, height: canvas.height };
      showSelection(selection);
    },
    clearSelection() {
      if (!selection) return false;
      capture();
      context.fillStyle = secondary;
      context.fillRect(
        selection.x,
        selection.y,
        selection.width,
        selection.height,
      );
      selection = null;
      clearSelectionOverlay();
      changed();
      return true;
    },
    destroy() {
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("dblclick", onDoubleClick);
    },
  };
};
