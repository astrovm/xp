import { decodeTiffPreview } from "./tiff-preview.js";

self.onmessage = async ({ data }) => {
  const png = await decodeTiffPreview(data).catch(() => null);
  self.postMessage(png);
};
