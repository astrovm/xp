export const MAX_CANVAS_SIDE = 4096;
const MAX_CANVAS_PIXELS = 4096 * 2160;

export const isPictureSize = (width, height) =>
  Number.isInteger(width) &&
  Number.isInteger(height) &&
  width >= 1 &&
  height >= 1;

export const canAllocatePicture = (width, height) =>
  isPictureSize(width, height) &&
  width <= MAX_CANVAS_SIDE &&
  height <= MAX_CANVAS_SIDE &&
  width * height <= MAX_CANVAS_PIXELS;

export const PICTURE_SIZE_ERROR = `The picture must have 1 to ${MAX_CANVAS_SIDE} pixels per side and no more than ${MAX_CANVAS_PIXELS.toLocaleString("en-US")} pixels in total.`;
