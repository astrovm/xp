import { expect, test } from "bun:test";
import { inflateSync } from "node:zlib";

const workerUrl = new URL(
  "../site/apps/core/avi-preview-worker.js",
  import.meta.url,
);
const clientUrl = new URL(
  "../site/apps/core/preview-worker-client.js",
  import.meta.url,
);
const aviClientUrl = new URL(
  "../site/apps/core/avi-preview-client.js",
  import.meta.url,
);
const readFixture = async (name: string) =>
  Buffer.from(
    await Bun.file(
      new URL(`./fixtures/${name}`, import.meta.url),
    ).arrayBuffer(),
  );
const fileSource = (bytes: Buffer, mime = "video/x-msvideo") =>
  `data:${mime};base64,${bytes.toString("base64")}`;

async function useWorker<T>(
  testWorker: (
    decode: (source: unknown) => Promise<string | null>,
  ) => Promise<T>,
) {
  const worker = new Worker(workerUrl, { type: "module" });
  try {
    return await testWorker(
      (source) =>
        new Promise((resolve, reject) => {
          worker.onmessage = ({ data }) => resolve(data);
          worker.onerror = ({ message }) => reject(new Error(message));
          worker.postMessage(source);
        }),
    );
  } finally {
    worker.terminate();
  }
}

function readPng(url: string | null) {
  expect(url).toStartWith("data:image/png;base64,");
  const png = Buffer.from(url?.split(",")[1] ?? "", "base64");
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const raster = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
  const rgb = (x: number, y: number) => {
    const offset = y * (1 + 4 * width) + 1 + 4 * x;
    return Array.from(raster.subarray(offset, offset + 4));
  };
  return { width, height, rgb };
}

test("the worker reads the real MP42 frame, including distinct regions of color", async () => {
  const red = await readFixture("mp42-red.avi");
  const quadrants = await readFixture("mp42-quadrants.avi");
  await useWorker(async (decode) => {
    const first = readPng(await decode(fileSource(red)));
    expect([first.width, first.height]).toEqual([128, 78]);
    for (const [x, y] of [
      [0, 0],
      [64, 39],
      [127, 77],
    ]) {
      expect(first.rgb(x, y)).toEqual([255, 0, 0, 255]);
    }
    const second = readPng(
      await decode(fileSource(quadrants, "application/octet-stream")),
    );
    expect([second.width, second.height]).toEqual([128, 105]);
    for (const [x, y, r, g, b] of [
      [32, 26, 255, 0, 0],
      [96, 26, 0, 255, 0],
      [32, 78, 0, 0, 255],
      [96, 78, 255, 255, 0],
    ]) {
      const expected = [r, g, b, 255];
      expect(
        second
          .rgb(x, y)
          .every((channel, i) => Math.abs(channel - expected[i]) <= 3),
      ).toBeTrue();
    }
  });
});

test("unsupported AVI, corrupted packets, and misframed inputs keep the worker usable", async () => {
  const valid = await readFixture("mp42-red.avi");
  const unsupported = await readFixture("unsupported-mp4v.avi");
  const badPacket = Buffer.from(valid);
  const movi = badPacket.indexOf("movi");
  expect(badPacket.subarray(movi + 4, movi + 8).toString()).toBe("00dc");
  badPacket.fill(255, movi + 12, movi + 12 + badPacket.readUInt32LE(movi + 8));
  await useWorker(async (decode) => {
    await expect(decode(fileSource(unsupported))).resolves.toBeNull();
    await expect(decode(fileSource(badPacket))).resolves.toBeNull();
    await expect(decode("data:video/avi;base64,???=")).resolves.toBeNull();
    await expect(decode("file:///movie.avi")).resolves.toBeNull();
    await expect(decode(undefined)).resolves.toBeNull();
    // All truncations before the complete first RIFF form must be rejected.
    for (let size = 0; size < valid.length; size += 257) {
      await expect(
        decode(fileSource(valid.subarray(0, size))),
      ).resolves.toBeNull();
    }
    const corruptHeader = Buffer.from(valid);
    corruptHeader.writeUInt32LE(0xffffffff, 4);
    await expect(decode(fileSource(corruptHeader))).resolves.toBeNull();
    // Declaring a RIFF form that ends before movi must not expose the
    // otherwise intact frame that follows outside the declared form.
    corruptHeader.writeUInt32LE(1016, 4);
    await expect(decode(fileSource(corruptHeader))).resolves.toBeNull();
    const { width, height } = readPng(await decode(fileSource(valid)));
    expect([width, height]).toEqual([128, 78]);
  });
});

class ControlledWorker {
  requests: string[] = [];
  onmessage?: (event: { data: string | null }) => void;
  terminated = false;
  postMessage(source: string) {
    this.requests.push(source);
  }
  terminate() {
    this.terminated = true;
  }
}

test("oversized AVI input never starts a worker", async () => {
  const {
    createAviPreviewDecoder,
  }: {
    createAviPreviewDecoder(
      createWorker: () => ControlledWorker,
    ): (source: string) => Promise<string>;
  } = await import(aviClientUrl.href);
  let starts = 0;
  const decode = createAviPreviewDecoder(() => {
    starts++;
    return new ControlledWorker();
  });
  const oversized =
    "data:video/x-msvideo;base64," + "A".repeat(24 * 1024 * 1024);
  await expect(decode(oversized)).rejects.toThrow("AVI preview is too large");
  expect(starts).toBe(0);
});

test("a stuck AVI request is terminated without losing the next thumbnail", async () => {
  const {
    createPreviewDecoder,
  }: {
    createPreviewDecoder(
      createWorker: () => ControlledWorker,
      format: string,
      timeoutMs: number,
    ): (source: string) => Promise<string>;
  } = await import(clientUrl.href);
  const first = new ControlledWorker();
  const second = new ControlledWorker();
  const decode = createPreviewDecoder(
    () => (first.terminated ? second : first),
    "AVI",
    30,
  );
  const stalled = decode("stalled");
  const queued = decode("queued");
  expect(first.requests).toEqual(["stalled"]);
  await expect(stalled).rejects.toThrow("AVI preview timed out");
  expect(first.terminated).toBeTrue();
  expect(second.requests).toEqual(["queued"]);
  first.onmessage?.({ data: "stale" });
  second.onmessage?.({ data: "decoded" });
  await expect(queued).resolves.toBe("decoded");
});
