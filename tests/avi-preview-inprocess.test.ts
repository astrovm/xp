import { expect, spyOn, test } from "bun:test";
import { inflateSync } from "node:zlib";
import { coverageBuildPlugins } from "./helpers/coverage";

const decoderUrl = new URL("../site/apps/core/avi-preview.js", import.meta.url);
const workerUrl = new URL(
  "../site/apps/core/avi-preview-worker.js",
  import.meta.url,
);
const wasmUrl = new URL(
  "../site/vendor/ffmpeg/avi-preview.wasm",
  import.meta.url,
);
type Decoder = {
  decodeAviPreview(source: unknown): Promise<string | null>;
};
// Each bundled import has its own compiled-module cache. Keep the original
// URL for resolving the WASM asset and instrument the original source paths.
const bundle = await Bun.build({
  entrypoints: [decoderUrl.pathname],
  format: "esm",
  target: "bun",
  define: { "import.meta.url": JSON.stringify(decoderUrl.href) },
  plugins: coverageBuildPlugins,
});
const decoderCode = await bundle.outputs[0].text();
const loadDecoder = (scope: string): Promise<Decoder> => {
  const code = Buffer.from(`${decoderCode}\n// ${scope}`).toString("base64");
  return import(`data:text/javascript;base64,${code}`);
};
const { decodeAviPreview } = await loadDecoder("direct-test");
const fixture = async (name: string) =>
  Buffer.from(
    await Bun.file(
      new URL(`./fixtures/${name}`, import.meta.url),
    ).arrayBuffer(),
  );
const source = (bytes: Buffer) =>
  `data:video/x-msvideo;base64,${bytes.toString("base64")}`;

const serveDecoder = (respond: () => Response) => {
  const { preconnect } = globalThis.fetch;
  return spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      async (url: URL | RequestInfo) => {
        expect(String(url)).toBe(wasmUrl.href);
        return respond();
      },
      { preconnect },
    ),
  );
};

test("AVI input limits and RIFF checks reject invalid data before loading the decoder", async () => {
  const red = await fixture("mp42-red.avi");
  const shortRiff = Buffer.from(red);
  shortRiff.writeUInt32LE(3, 4);
  const truncatedRiff = red.subarray(0, red.length - 1);
  const notRiff = Buffer.from(red);
  notRiff.write("RIFX", 0);
  const notAvi = Buffer.from(red);
  notAvi.write("WAVE", 8);

  const maxBytes = 16 * 1024 * 1024;
  // 16 MiB + 1 has the same base64 length as 16 MiB. The encoded-size
  // limit alone therefore cannot reject it.
  const large = Buffer.alloc(maxBytes + 1);
  large.write("RIFF");
  large.writeUInt32LE(large.length - 8, 4);
  large.write("AVI ", 8);
  const fetchDecoder = spyOn(globalThis, "fetch");
  const instantiate = spyOn(WebAssembly, "instantiate");
  try {
    for (const input of [
      undefined,
      "file:///movie.avi",
      source(red.subarray(0, 11)),
      source(notRiff),
      source(notAvi),
      source(shortRiff),
      source(truncatedRiff),
      source(large),
      // An invalid character makes an early encoded-size check observable.
      `data:video/x-msvideo;base64,${"A".repeat(Math.ceil(maxBytes / 3) * 4)}?`,
    ]) {
      await expect(decodeAviPreview(input)).resolves.toBeNull();
    }
    expect(fetchDecoder).not.toHaveBeenCalled();
    expect(instantiate).not.toHaveBeenCalled();
  } finally {
    instantiate.mockRestore();
    fetchDecoder.mockRestore();
  }
});

test("the AVI worker retries a failed fetch, then uses the cached WASM to decode real pixels", async () => {
  // A real Bun worker does not inherit Istanbul's preload. Import its actual
  // entry in this process and supply only the worker message boundary.
  const red = source(await fixture("mp42-red.avi"));
  const unsupported = source(await fixture("unsupported-mp4v.avi"));
  const posted: (string | null)[] = [];
  const scope: {
    onmessage?: (event: { data: string }) => Promise<void>;
    postMessage: (data: string | null) => void;
  } = { postMessage: (data) => posted.push(data) };
  const originalSelf = globalThis.self;
  let attempts = 0;
  const fetchDecoder = serveDecoder(() =>
    ++attempts === 1
      ? new Response(null, { status: 503 })
      : new Response(Bun.file(wasmUrl)),
  );
  try {
    Object.assign(globalThis, { self: scope });
    await import(workerUrl.href);
    const onmessage = scope.onmessage;
    if (!onmessage) throw new Error("AVI worker did not install its handler");
    const request = async (data: string) => {
      const count = posted.length;
      await onmessage({ data });
      expect(posted).toHaveLength(count + 1);
      return posted[count];
    };

    expect(await request(red)).toBeNull();
    expect(fetchDecoder).toHaveBeenCalledTimes(1);
    expect(await request("data:video/avi;base64,???=")).toBeNull();
    const png = await request(red);
    expect(png).toStartWith("data:image/png;base64,");
    const bytes = Buffer.from(png?.split(",")[1] ?? "", "base64");
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([128, 78]);
    const raster = inflateSync(bytes.subarray(41, 41 + bytes.readUInt32BE(33)));
    const center = 39 * (1 + 128 * 4) + 1 + 64 * 4;
    expect([...raster.subarray(center, center + 4)]).toEqual([255, 0, 0, 255]);
    expect(await request(unsupported)).toBeNull();
    expect(await request(red)).toBe(png);
    expect(fetchDecoder.mock.calls.map(([url]) => String(url))).toEqual([
      wasmUrl.href,
      wasmUrl.href,
    ]);
  } finally {
    globalThis.self = originalSelf;
    fetchDecoder.mockRestore();
  }
});

test("the AVI WASI imports use current linear memory and deny host access", async () => {
  const instantiated = spyOn(WebAssembly, "instantiate");
  try {
    await expect(
      decodeAviPreview(source(await fixture("mp42-red.avi"))),
    ).resolves.toStartWith("data:image/png;base64,");
    expect(instantiated).toHaveBeenCalledTimes(1);
    const wasi = instantiated.mock.calls[0][1]?.wasi_snapshot_preview1;
    const call = (name: string, ...args: (number | bigint)[]) => {
      const fn = wasi?.[name];
      if (typeof fn !== "function")
        throw new Error(`Missing WASI import ${name}`);
      return fn(...args);
    };
    const result = instantiated.mock.results[0];
    if (result.type !== "return")
      throw new Error("Decoder did not instantiate");
    const memory = (await result.value).exports.memory;
    if (!(memory instanceof WebAssembly.Memory))
      throw new Error("Missing WASM memory");

    // Use fresh space after a growth to detect stale views, incorrect write
    // widths and clocks expressed in the wrong units.
    const start = memory.grow(1) * 65536;
    const view = new DataView(memory.buffer, start);
    const sentinel = 0x9b;
    new Uint8Array(memory.buffer, start, 30).fill(sentinel);
    expect(call("environ_get", start, start + 4)).toBe(0);
    expect(view.getBigUint64(0)).toBe(0x9b9b9b9b9b9b9b9bn);
    expect(call("environ_sizes_get", start + 1, start + 6)).toBe(0);
    expect(view.getUint32(1, true)).toBe(0);
    expect(view.getUint32(6, true)).toBe(0);
    expect([view.getUint8(0), view.getUint8(5), view.getUint8(10)]).toEqual([
      sentinel,
      sentinel,
      sentinel,
    ]);
    for (const [id, now] of [
      [0, () => Date.now()],
      [1, () => performance.now()],
    ] as const) {
      const before = BigInt(Math.floor(now() * 1e6));
      expect(call("clock_time_get", id, 0n, start + 11)).toBe(0);
      const after = BigInt(Math.floor(now() * 1e6));
      const timestamp = view.getBigUint64(11, true);
      expect(timestamp).toBeGreaterThanOrEqual(before);
      expect(timestamp).toBeLessThanOrEqual(after);
    }
    expect(view.getUint8(19)).toBe(sentinel);

    for (const name of [
      "fd_close",
      "fd_fdstat_get",
      "fd_fdstat_set_flags",
      "fd_prestat_get",
      "fd_prestat_dir_name",
      "fd_read",
      "fd_seek",
      "fd_write",
      "path_open",
    ]) {
      expect(call(name, 0)).toBe(8); // EBADF, even for standard input.
    }
    expect(call("poll_oneoff", 0, 0, 0, 0)).toBe(58); // ENOTSUP.
    expect(() => call("proc_exit", 1)).toThrow("AVI decoder stopped");
  } finally {
    instantiated.mockRestore();
  }
});

test("a null native allocation stops AVI decoding before any bytes are copied", async () => {
  const red = await fixture("mp42-red.avi");
  const limitedWasm = new URL(
    "./fixtures/avi-allocation-failure.wasm",
    import.meta.url,
  );
  const { decodeAviPreview: decode } = await loadDecoder("limited-memory-test");
  const fetchDecoder = serveDecoder(() => new Response(Bun.file(limitedWasm)));
  const instantiated = spyOn(WebAssembly, "instantiate");
  try {
    // The module cannot grow past one page. It traps if decoding starts.
    await expect(decode(source(red))).resolves.toBeNull();
    expect(fetchDecoder).toHaveBeenCalledTimes(1);
    expect(instantiated).toHaveBeenCalledTimes(1);
    const result = instantiated.mock.results[0];
    if (result.type !== "return")
      throw new Error("Decoder did not instantiate");
    const { allocation_size: size, memory } = (await result.value).exports;
    if (
      !(size instanceof WebAssembly.Global) ||
      !(memory instanceof WebAssembly.Memory)
    )
      throw new Error("Missing test WASM exports");
    expect(size.value).toBe(red.length);
    expect(new DataView(memory.buffer).getUint32(0, true)).toBe(0x12345678);
  } finally {
    instantiated.mockRestore();
    fetchDecoder.mockRestore();
  }
});
