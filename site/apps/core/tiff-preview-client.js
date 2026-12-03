import { createPreviewDecoder } from "./preview-worker-client.js";

const createPreviewWorker = () =>
  new Worker(new URL("./tiff-preview-worker.js", import.meta.url), {
    type: "module",
  });

export function createTiffPreviewDecoder(createWorker = createPreviewWorker) {
  return createPreviewDecoder(createWorker, "TIFF");
}
