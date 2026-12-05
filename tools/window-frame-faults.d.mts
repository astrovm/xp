// Types of window-frame-faults.mjs, for the tests.

// A raw RGBA picture of the screen.
export type Picture = {
  data: Uint8Array;
  info: { width: number; height: number };
};

export const HOLE_DIFFERENCE: number;
export const SMOOTHED_HOLE_DIFFERENCE: number;
export const LUNA_CORNER: number;
export const CAPTION_BAND: number;
export const EDGE_BAND: number;
export const CAPTION_HEIGHT: number;
export const BOTTOM_HEIGHT: number;
export const FACE_DIFFERENCE: number;
export const OUTLINE_SEARCH: number;

export function windowFaults(check: {
  box: {
    left: number;
    top: number;
    right: number;
    bottom: number;
    maximized: boolean;
  };
  area?: { left: number; top: number; right: number; bottom: number };
  others?: { left: number; top: number; right: number; bottom: number }[];
  scale: number;
  luna: boolean;
  face: [number, number, number];
  first: Picture;
  second: Picture;
  again: Picture;
}): string[];
