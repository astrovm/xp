import { describe, expect, test } from "bun:test";
import { deflateSync, inflateSync } from "node:zlib";

const decoderUrl = new URL(
  "../site/apps/core/tiff-preview.js",
  import.meta.url,
);
const {
  decodeTiffPreview,
}: {
  decodeTiffPreview(source: string): Promise<string>;
} = await import(decoderUrl.href);

// Write a classic TIFF IFD. SHORT vectors of more than two samples and
// multi-strip LONG vectors go out of line, just as in a file from a camera.
function tiff({
  width = 2,
  height = 1,
  littleEndian = true,
  photometric = 2,
  samples = 3,
  rowsPerStrip = height,
  compression = 1,
  orientation = 1,
  predictor = 1,
  extraSample,
  sampleFormat,
  strips = [Uint8Array.of(255, 0, 5, 0, 240, 7)],
}: {
  width?: number;
  height?: number;
  littleEndian?: boolean;
  photometric?: number;
  samples?: number;
  rowsPerStrip?: number;
  compression?: number;
  orientation?: number;
  predictor?: number;
  extraSample?: number;
  sampleFormat?: number;
  strips?: Uint8Array[];
} = {}) {
  const offsets: number[] = [];
  const fields = [
    [256, 4, [width]],
    [257, 4, [height]],
    [258, 3, Array<number>(samples).fill(8)],
    [259, 3, [compression]],
    [262, 3, [photometric]],
    [273, 4, offsets],
    [274, 3, [orientation]],
    [277, 3, [samples]],
    [278, 4, [rowsPerStrip]],
    [279, 4, strips.map((strip) => strip.length)],
    [296, 3, [2]], // Resolution unit, not part of the raster.
    [317, 3, [predictor]],
  ] as const;
  const entries = [
    ...fields,
    ...(extraSample === undefined ? [] : [[338, 3, [extraSample]] as const]),
    ...(sampleFormat === undefined
      ? []
      : [[339, 3, Array<number>(samples).fill(sampleFormat)] as const]),
  ];
  const ifdEnd = 8 + 2 + entries.length * 12 + 4;
  let stripOffset =
    ifdEnd +
    (samples > 2 ? samples * 2 : 0) +
    (strips.length > 1 ? strips.length * 8 : 0);
  for (const strip of strips) {
    offsets.push(stripOffset);
    stripOffset += strip.length;
  }

  const result = new Uint8Array(stripOffset);
  const view = new DataView(result.buffer);
  const short = (offset: number, value: number) =>
    view.setUint16(offset, value, littleEndian);
  const long = (offset: number, value: number) =>
    view.setUint32(offset, value, littleEndian);
  result.fill(littleEndian ? 0x49 : 0x4d, 0, 2);
  short(2, 42);
  long(4, 8);
  short(8, entries.length);
  let externalOffset = ifdEnd;
  for (const [index, [tag, type, values]] of entries.entries()) {
    const entry = 10 + index * 12;
    const size = type === 3 ? 2 : 4;
    const write = type === 3 ? short : long;
    short(entry, tag);
    short(entry + 2, type);
    long(entry + 4, values.length);
    const bytes = size * values.length;
    let offset = entry + 8;
    if (bytes > 4) {
      long(offset, externalOffset);
      offset = externalOffset;
      externalOffset += bytes;
    }
    for (const [index, value] of values.entries())
      write(offset + index * size, value);
  }
  for (const [index, strip] of strips.entries())
    result.set(strip, offsets[index]);
  return result;
}

const dataUrl = (bytes: Uint8Array, mediaType = "image/tiff") =>
  `data:${mediaType};base64,${Buffer.from(bytes).toString("base64")}`;

// Decode the module's browser output independently with zlib. Each row uses
// PNG filter 0 and straight RGBA pixels, with no canvas simulation.
async function decoded(bytes: Uint8Array, mediaType?: string) {
  const result: string = await decodeTiffPreview(dataUrl(bytes, mediaType));
  expect(result).toStartWith("data:image/png;base64,");
  const png = Buffer.from(
    result.slice("data:image/png;base64,".length),
    "base64",
  );
  expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  expect(png.toString("ascii", 12, 16)).toBe("IHDR");
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  expect(png[24]).toBe(8);
  expect(png[25]).toBe(6);
  const idat = [];
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset);
    if (png.toString("ascii", offset + 4, offset + 8) === "IDAT") {
      idat.push(png.subarray(offset + 8, offset + 8 + length));
    }
    offset += length + 12;
  }
  const raster = inflateSync(Buffer.concat(idat));
  expect(raster.length).toBe(height * (1 + width * 4));
  const pixels = [];
  for (let row = 0; row < height; row += 1) {
    const start = row * (1 + width * 4);
    expect(raster[start]).toBe(0);
    pixels.push(...raster.subarray(start + 1, start + 1 + width * 4));
  }
  return { width, height, pixels };
}

describe("TIFF preview raster", () => {
  test.each([true, false])(
    "keeps RGB dimensions and pixels, littleEndian=%s",
    async (littleEndian) => {
      expect(
        await decoded(tiff({ littleEndian }), "application/octet-stream"),
      ).toEqual({
        width: 2,
        height: 1,
        pixels: [255, 0, 5, 255, 0, 240, 7, 255],
      });
    },
  );

  test("converts associated alpha and preserves straight alpha", async () => {
    const strips = [Uint8Array.of(64, 32, 0, 128, 0, 0, 0, 0)];
    expect(
      (await decoded(tiff({ samples: 4, extraSample: 1, strips }))).pixels,
    ).toEqual([128, 64, 0, 128, 0, 0, 0, 0]);
    const straight = [Uint8Array.of(64, 32, 0, 128, 1, 2, 3, 0)];
    expect(
      (await decoded(tiff({ samples: 4, extraSample: 2, strips: straight })))
        .pixels,
    ).toEqual([...straight[0]]);
  });

  test("keeps grayscale polarity and orients a rectangular multi-strip raster", async () => {
    const strips = [Uint8Array.of(0, 1, 2), Uint8Array.of(3, 4, 5)];
    const output = await decoded(
      tiff({
        width: 3,
        height: 2,
        samples: 1,
        photometric: 0,
        rowsPerStrip: 1,
        orientation: 6,
        littleEndian: false,
        strips,
      }),
    );
    expect(output).toEqual({
      width: 2,
      height: 3,
      pixels: [252, 255, 251, 254, 250, 253].flatMap((gray) => [
        gray,
        gray,
        gray,
        255,
      ]),
    });
  });

  test("decodes PackBits literal and repeat packets and ignores no-ops", async () => {
    const strips = [Uint8Array.of(128, 1, 10, 20, 253, 30, 128)];
    expect(
      (await decoded(tiff({ compression: 32773, strips }))).pixels,
    ).toEqual([10, 20, 30, 255, 30, 30, 30, 255]);
  });

  test("undoes the Deflate horizontal predictor separately on each row", async () => {
    const strips = [
      deflateSync(Uint8Array.of(255, 40, 7, 2, 240, 2, 1, 2, 3, 3, 3, 3)),
    ];
    expect(
      (await decoded(tiff({ height: 2, compression: 8, predictor: 2, strips })))
        .pixels,
    ).toEqual([255, 40, 7, 255, 1, 24, 9, 255, 1, 2, 3, 255, 4, 5, 6, 255]);
  });

  test("decodes TIFF LZW with clear, end, and a dictionary self-reference", async () => {
    // MSB-first 9-bit codes 256, 23, 258, 259, 257 expand to six copies of 23.
    const strips = [Uint8Array.of(128, 5, 224, 80, 56, 8)];
    expect((await decoded(tiff({ compression: 5, strips }))).pixels).toEqual([
      23, 23, 23, 255, 23, 23, 23, 255,
    ]);
  });

  test("changes LZW code width early and resets it after a clear", async () => {
    const pixels = Uint8Array.from({ length: 258 }, (_, index) => index & 255);
    const codes = [
      [256, 9],
      ...Array.from(pixels.subarray(0, 254), (pixel) => [pixel, 9]),
      [pixels[254], 10],
      [pixels[255], 10],
      [256, 10],
      [pixels[256], 9],
      [pixels[257], 9],
      [257, 9],
    ];
    const bits = codes
      .map(([value, width]) => value.toString(2).padStart(width, "0"))
      .join("");
    const strip = Uint8Array.from(bits.match(/.{1,8}/g) ?? [], (byte) =>
      Number.parseInt(byte.padEnd(8, "0"), 2),
    );
    expect(
      (
        await decoded(
          tiff({
            width: 258,
            samples: 1,
            photometric: 1,
            compression: 5,
            strips: [strip],
          }),
        )
      ).pixels,
    ).toEqual(
      Array.from(pixels).flatMap((pixel) => [pixel, pixel, pixel, 255]),
    );
  });

  test("decodes a Deflate strip larger than one input chunk", async () => {
    const gray = Uint8Array.from({ length: 5000 }, (_, index) => index & 255);
    const strip = deflateSync(gray, { level: 0 });
    expect(strip.length).toBeGreaterThan(4096);
    expect(
      (
        await decoded(
          tiff({
            width: 5000,
            photometric: 1,
            samples: 1,
            sampleFormat: 1,
            compression: 32946,
            strips: [strip],
          }),
        )
      ).pixels,
    ).toEqual(Array.from(gray).flatMap((pixel) => [pixel, pixel, pixel, 255]));
  });

  test.each([
    [2, 3, 2, [2, 1, 0, 5, 4, 3]],
    [7, 2, 3, [5, 2, 4, 1, 3, 0]],
  ])(
    "draws mirrored orientation %i",
    async (orientation, width, height, gray) => {
      expect(
        await decoded(
          tiff({
            width: 3,
            height: 2,
            rowsPerStrip: 1,
            photometric: 1,
            samples: 1,
            orientation,
            strips: [Uint8Array.of(0, 1, 2), Uint8Array.of(3, 4, 5)],
          }),
        ),
      ).toEqual({
        width,
        height,
        pixels: gray.flatMap((pixel) => [pixel, pixel, pixel, 255]),
      });
    },
  );

  test("round-trips RGB across generated dimensions and strip boundaries", async () => {
    let state = 0xc048fbc;
    const next = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state >>> 24;
    };
    for (let i = 0; i < 24; i += 1) {
      const width = 1 + (next() % 20);
      const height = 1 + (next() % 16);
      const rowsPerStrip = 1 + (next() % height);
      const rgb = Uint8Array.from({ length: width * height * 3 }, next);
      const stripSize = width * rowsPerStrip * 3;
      const strips = Array.from(
        { length: Math.ceil(rgb.length / stripSize) },
        (_, index) => rgb.subarray(index * stripSize, (index + 1) * stripSize),
      );
      expect(
        await decoded(
          tiff({
            width,
            height,
            rowsPerStrip,
            strips,
            littleEndian: i % 2 === 0,
          }),
        ),
      ).toEqual({
        width,
        height,
        pixels: Array.from({ length: width * height }, (_, index) => [
          ...rgb.subarray(index * 3, index * 3 + 3),
          255,
        ]).flat(),
      });
    }
  });

  test("rejects malformed input, unsupported formats, and oversized output", async () => {
    const badOffset = tiff();
    new DataView(badOffset.buffer).setUint32(10 + 5 * 12 + 8, 0xffffffff, true);
    const badCount = tiff();
    new DataView(badCount.buffer).setUint32(10 + 2 * 12 + 4, 0xffffffff, true);
    const badChecksum = deflateSync(Uint8Array.of(1, 2, 3, 4, 5, 6));
    badChecksum[badChecksum.length - 1] ^= 1;
    for (const bytes of [
      tiff().subarray(0, 8),
      tiff().subarray(0, -1),
      tiff({ width: 9000 }),
      tiff({ width: 8192, height: 8192 }),
      tiff({ photometric: 5 }),
      tiff({ compression: 7 }),
      tiff({ sampleFormat: 2 }),
      tiff({ compression: 5, strips: [Uint8Array.of(128, 5, 224, 80, 56)] }),
      tiff({ compression: 32773, strips: [Uint8Array.of(250, 23)] }),
      tiff({ compression: 8, strips: [deflateSync(new Uint8Array(100_000))] }),
      tiff({ compression: 8, strips: [badChecksum] }),
      badOffset,
      badCount,
    ]) {
      await expect(decodeTiffPreview(dataUrl(bytes))).rejects.toThrow();
    }
    for (const input of [
      "https://example.org/a.tif",
      "data:;base64,%",
      "data:image/tiff,II",
    ]) {
      await expect(decodeTiffPreview(input)).rejects.toThrow();
    }
  });

  test("rejects every proper prefix of a valid TIFF", async () => {
    const fixture = tiff();
    for (let length = 0; length < fixture.length; length += 1) {
      await expect(
        decodeTiffPreview(dataUrl(fixture.subarray(0, length))),
      ).rejects.toThrow();
    }
  });
});
