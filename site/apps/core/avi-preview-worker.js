import { decodeAviPreview } from "./avi-preview.js";

self.onmessage = async ({ data }) => {
  const png = await decodeAviPreview(data).catch(() => null);
  self.postMessage(png);
};
