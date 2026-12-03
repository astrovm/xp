import { zlibSync } from "fflate";

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit += 1) {
    value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  }
  return value;
});

export function pngDataUrl(raster, width, height) {
  // Encode straight RGBA directly. A canvas may premultiply and round
  // translucent channels, and it is not needed to prepare a PNG.
  const data = zlibSync(raster, { level: 1 });
  const header = new Uint8Array(13);
  const dimensions = new DataView(header.buffer);
  dimensions.setUint32(0, width);
  dimensions.setUint32(4, height);
  header.set([8, 6], 8); // 8 bits per sample, RGBA, no interlacing.

  const png = new Uint8Array(8 + 12 * 3 + header.length + data.length);
  png.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(png.buffer);
  let offset = 8;
  const chunk = (type, content) => {
    view.setUint32(offset, content.length);
    for (let i = 0; i < 4; i += 1) png[offset + 4 + i] = type.charCodeAt(i);
    png.set(content, offset + 8);
    const end = offset + 8 + content.length;
    let crc = 0xffffffff;
    for (let i = offset + 4; i < end; i += 1) {
      crc = (crc >>> 8) ^ crcTable[(crc ^ png[i]) & 0xff];
    }
    view.setUint32(end, crc ^ 0xffffffff);
    offset = end + 4;
  };
  chunk("IHDR", header);
  chunk("IDAT", data);
  chunk("IEND", new Uint8Array());

  let url = "data:image/png;base64,";
  const block = 24 * 1024; // A multiple of three, so only the final block pads.
  for (let i = 0; i < png.length; i += block) {
    url += btoa(String.fromCharCode(...png.subarray(i, i + block)));
  }
  return url;
}
