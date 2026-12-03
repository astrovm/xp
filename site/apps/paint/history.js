export const createPaintHistory = (limit = 3, byteLimit = 48 * 1024 * 1024) => {
  const undo = [];
  const redo = [];
  // Default pictures retain all three XP undo levels. Large pictures may
  // use fewer levels rather than retaining several very large bitmaps.
  const bytesOf = (stack) =>
    stack.reduce((total, image) => total + image.data.byteLength, 0);
  const trim = (older, newer) => {
    while (bytesOf(undo) + bytesOf(redo) > byteLimit)
      (older.length ? older : newer).shift();
  };
  return {
    get canUndo() {
      return undo.length > 0;
    },
    get canRedo() {
      return redo.length > 0;
    },
    capture(image) {
      undo.push(image);
      if (undo.length > limit) undo.shift();
      redo.length = 0;
      trim(undo, redo);
    },
    undo(current) {
      const previous = undo.pop();
      if (!previous) return null;
      redo.push(current);
      trim(undo, redo);
      return previous;
    },
    redo(current) {
      const next = redo.pop();
      if (!next) return null;
      undo.push(current);
      trim(redo, undo);
      return next;
    },
    clear() {
      undo.length = 0;
      redo.length = 0;
    },
  };
};
