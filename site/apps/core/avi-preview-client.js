import { createPreviewDecoder } from "./preview-worker-client.js";

const createPreviewWorker = () =>
  new Worker(new URL("./avi-preview-worker.js", import.meta.url), {
    type: "module",
  });

// Do not clone oversized data URLs into the worker. The worker checks the
// decoded byte limit too, before any file content reaches the codec.
const MAX_SOURCE_LENGTH = (16 * 1024 * 1024 * 4) / 3 + 260;

export function createAviPreviewDecoder(createWorker = createPreviewWorker) {
  const decode = createPreviewDecoder(createWorker, "AVI", 3000);
  return (source) =>
    source.length <= MAX_SOURCE_LENGTH
      ? decode(source)
      : Promise.reject(new Error("AVI preview is too large"));
}
