import { Unzlib, zlibSync } from "fflate";

// TIFF 6.0, first IFD only. Keep all allocations derived from an untrusted
// file below preview limits, including the output of each compressed strip.
const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_PIXELS = 8 * 1024 * 1024;
const MAX_SIDE = 8192;
const MAX_FIELDS = 1024;
const TAG = {
  width: 256,
  height: 257,
  bits: 258,
  compression: 259,
  photometric: 262,
  fillOrder: 266,
  offsets: 273,
  orientation: 274,
  samples: 277,
  rowsPerStrip: 278,
  byteCounts: 279,
  planar: 284,
  predictor: 317,
  extraSamples: 338,
  sampleFormat: 339,
};
const rasterTags = new Set(Object.values(TAG));

function requireTiff(condition) {
  if (!condition) throw new Error("Invalid or unsupported TIFF preview");
}

function readDataUrl(source) {
  // FileReader.readAsDataURL emits base64. The file's bytes, not its media
  // type, identify TIFF because local files may lack a registered MIME type.
  requireTiff(typeof source === "string");
  const comma = source.slice(0, 256).indexOf(",");
  requireTiff(
    comma >= 0 &&
      /^data:[^,]*;base64$/i.test(source.slice(0, comma)) &&
      source.length - comma - 1 <= Math.ceil(MAX_FILE_BYTES / 3) * 4,
  );
  const binary = atob(source.slice(comma + 1));
  requireTiff(binary.length >= 8 && binary.length <= MAX_FILE_BYTES);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function readDirectory(bytes) {
  const view = new DataView(bytes.buffer);
  const order = view.getUint16(0);
  requireTiff(order === 0x4949 || order === 0x4d4d);
  const little = order === 0x4949;
  const short = (at) => view.getUint16(at, little);
  const long = (at) => view.getUint32(at, little);
  const contains = (at, length) => at >= 8 && length <= bytes.length - at;
  requireTiff(short(2) === 42);
  const ifd = long(4);
  requireTiff(contains(ifd, 2));
  const count = short(ifd);
  const ifdEnd = ifd + 2 + count * 12 + 4;
  requireTiff(count <= MAX_FIELDS && ifdEnd <= bytes.length);
  const fields = new Map();
  for (let index = 0; index < count; index += 1) {
    const entry = ifd + 2 + index * 12;
    const tag = short(entry);
    if (!rasterTags.has(tag)) continue;
    requireTiff(!fields.has(tag));
    fields.set(tag, entry);
  }
  const get = (tag, count) => {
    const entry = fields.get(tag);
    if (entry === undefined) return;
    const type = short(entry + 2);
    requireTiff((type === 3 || type === 4) && long(entry + 4) === count);
    const size = type === 3 ? 2 : 4;
    const length = count * size;
    const at = length <= 4 ? entry + 8 : long(entry + 8);
    requireTiff(contains(at, length));
    const read = type === 3 ? short : long;
    return Array.from({ length: count }, (_, index) => read(at + index * size));
  };
  const scalar = (tag, fallback) => get(tag, 1)?.[0] ?? fallback;
  const width = scalar(TAG.width, 0);
  const height = scalar(TAG.height, 0);
  requireTiff(
    width > 0 &&
      height > 0 &&
      width <= MAX_SIDE &&
      height <= MAX_SIDE &&
      width * height <= MAX_PIXELS,
  );

  const photometric = scalar(TAG.photometric, -1);
  requireTiff(photometric === 0 || photometric === 1 || photometric === 2);
  const colors = photometric === 2 ? 3 : 1;
  const samples = scalar(TAG.samples, 1);
  requireTiff(samples === colors || samples === colors + 1);
  const extra = get(TAG.extraSamples, samples - colors);
  const alpha = extra?.[0] ?? 0; // 0 = unspecified, 1 = associated, 2 = straight
  requireTiff(alpha <= 2);
  requireTiff(get(TAG.bits, samples)?.every((depth) => depth === 8));
  requireTiff(
    get(TAG.sampleFormat, samples)?.every((format) => format === 1) ?? true,
  );
  requireTiff(scalar(TAG.planar, 1) === 1 && scalar(TAG.fillOrder, 1) === 1);

  const compression = scalar(TAG.compression, 1);
  requireTiff([1, 5, 8, 32946, 32773].includes(compression));
  const predictor = scalar(TAG.predictor, 1);
  requireTiff(
    predictor === 1 || (predictor === 2 && [5, 8, 32946].includes(compression)),
  );
  const orientation = scalar(TAG.orientation, 1);
  requireTiff(orientation >= 1 && orientation <= 8);

  const rowsPerStrip = scalar(TAG.rowsPerStrip, 0xffffffff);
  requireTiff(rowsPerStrip > 0);
  const stripCount = Math.ceil(height / rowsPerStrip);
  const offsets = get(TAG.offsets, stripCount);
  const lengths = get(TAG.byteCounts, stripCount);
  requireTiff(offsets && lengths);
  // A strip must fit in the file and cannot overlap the IFD or another
  // strip. This also bounds total compressed work even with hostile counts.
  const ranges = offsets.map((start, index) => {
    const length = lengths[index];
    const end = start + length;
    requireTiff(
      length > 0 && contains(start, length) && (end <= ifd || start >= ifdEnd),
    );
    return { start, end };
  });
  const ordered = ranges.toSorted((a, b) => a.start - b.start);
  requireTiff(
    ordered.every(
      (range, index) => index === 0 || range.start >= ordered[index - 1].end,
    ),
  );

  return {
    width,
    height,
    photometric,
    colors,
    samples,
    alpha,
    compression,
    predictor,
    orientation,
    rowsPerStrip,
    ranges,
  };
}

function unpackBits(input, output) {
  let written = 0;
  for (let position = 0; position < input.length;) {
    const control = input[position++];
    if (control === 128) continue;
    const count = control < 128 ? control + 1 : 257 - control;
    const read = control < 128 ? count : 1;
    requireTiff(
      position + read <= input.length && written + count <= output.length,
    );
    if (control < 128)
      output.set(input.subarray(position, position + read), written);
    else output.fill(input[position], written, written + count);
    position += read;
    written += count;
  }
  requireTiff(written === output.length);
}

function unpackLzw(input, output) {
  const CLEAR = 256;
  const END = 257;
  const FIRST = 258;
  const LIMIT = 4096;
  const prefix = new Uint16Array(LIMIT);
  const suffix = new Uint8Array(LIMIT);
  const reversed = new Uint8Array(LIMIT);
  let position = 0;
  let available = 0;
  let bits = 0;
  let width = 9;
  const readCode = () => {
    while (available < width) {
      requireTiff(position < input.length);
      bits = (bits << 8) | input[position++];
      available += 8;
    }
    available -= width;
    return (bits >>> available) & ((1 << width) - 1);
  };
  requireTiff(readCode() === CLEAR);
  let previous = -1;
  let next = FIRST;
  let first = 0;
  let written = 0;
  for (;;) {
    const code = readCode();
    if (code === END) break;
    if (code === CLEAR) {
      width = 9;
      next = FIRST;
      previous = -1;
      continue;
    }
    requireTiff(code < next || (code === next && previous >= 0));
    let entry = code;
    let length = 0;
    if (code === next) {
      reversed[length++] = first;
      entry = previous;
    }
    // All prefixes point to earlier entries, so this chain cannot cycle.
    while (entry >= FIRST) {
      reversed[length++] = suffix[entry];
      entry = prefix[entry];
    }
    first = entry;
    reversed[length++] = first;
    requireTiff(written + length <= output.length);
    while (length > 0) output[written++] = reversed[--length];
    if (previous >= 0 && next < LIMIT) {
      prefix[next] = previous;
      suffix[next++] = first;
      // TIFF uses an early code-width change, unlike GIF's LZW.
      if (width < 12 && next === (1 << width) - 1) width += 1;
    }
    previous = code;
  }
  requireTiff(written === output.length);
}

function inflateStrip(input, output) {
  // Limit the input per inflater push so a malformed stream cannot emit
  // its entire expansion before we can check the expected strip size.
  let written = 0;
  requireTiff(input.length >= 6);
  const stream = new Unzlib((chunk) => {
    requireTiff(written + chunk.length <= output.length);
    output.set(chunk, written);
    written += chunk.length;
  });
  const dataEnd = input.length - 4;
  for (let position = 0; position < dataEnd; position += 4096) {
    const end = Math.min(position + 4096, dataEnd);
    const final = end === dataEnd;
    stream.push(input.subarray(position, final ? input.length : end), final);
  }
  requireTiff(written === output.length);

  // fflate parses the zlib trailer but does not validate the Adler-32 sum.
  let a = 1;
  let b = 0;
  for (const byte of output) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  requireTiff(b * 65536 + a === view.getUint32(dataEnd));
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit += 1) {
    value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  }
  return value;
});

function pngDataUrl(raster, width, height) {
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

/** Decode the first supported TIFF raster to a PNG data URL without resizing. */
export async function decodeTiffPreview(source) {
  const bytes = readDataUrl(source);
  const {
    width,
    height,
    photometric,
    colors,
    samples,
    alpha,
    compression,
    predictor,
    orientation,
    rowsPerStrip,
    ranges,
  } = readDirectory(bytes);
  const transpose = orientation >= 5;
  const outputWidth = transpose ? height : width;
  const outputHeight = transpose ? width : height;
  const flipColumn = [2, 3, 6, 7].includes(orientation);
  const flipRow = [3, 4, 7, 8].includes(orientation);
  const outputStride = 1 + outputWidth * 4; // PNG filter byte at each row's start.
  const raster = new Uint8Array(outputHeight * outputStride);
  const step = transpose
    ? flipRow
      ? -outputStride
      : outputStride
    : flipColumn
      ? -4
      : 4;
  const inputStride = width * samples;

  for (const [index, { start, end }] of ranges.entries()) {
    const top = index * rowsPerStrip;
    const rows = Math.min(rowsPerStrip, height - top);
    const input = bytes.subarray(start, end);
    const length = rows * inputStride;
    let strip = input;
    if (compression === 1) requireTiff(input.length === length);
    else {
      strip = new Uint8Array(length);
      if (compression === 5) unpackLzw(input, strip);
      else if (compression === 32773) unpackBits(input, strip);
      else inflateStrip(input, strip);
    }

    for (let row = 0; row < rows; row += 1) {
      const rowStart = row * inputStride;
      if (predictor === 2) {
        for (let n = rowStart + samples; n < rowStart + inputStride; n += 1) {
          strip[n] += strip[n - samples];
        }
      }
      let x = transpose ? top + row : 0;
      let y = transpose ? 0 : top + row;
      if (flipColumn) x = outputWidth - 1 - x;
      if (flipRow) y = outputHeight - 1 - y;
      let target = y * outputStride + 1 + x * 4;
      let pixel = rowStart;
      for (let column = 0; column < width; column += 1) {
        const opacity = alpha ? strip[pixel + colors] : 255;
        for (let channel = 0; channel < 3; channel += 1) {
          let color = strip[pixel + (colors === 1 ? 0 : channel)];
          if (alpha === 1 && opacity === 0) color = 0;
          else {
            if (alpha === 1)
              color = Math.min(255, Math.round((color * 255) / opacity));
            if (photometric === 0) color = 255 - color;
          }
          raster[target + channel] = color;
        }
        raster[target + 3] = opacity;
        target += step;
        pixel += samples;
      }
    }
  }
  return pngDataUrl(raster, outputWidth, outputHeight);
}
