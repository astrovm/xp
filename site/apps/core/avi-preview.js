import { pngDataUrl } from "./preview-png.js";

const MAX_FILE_BYTES = 16 * 1024 * 1024;
const decoderUrl = new URL(
  "../../vendor/ffmpeg/avi-preview.wasm",
  import.meta.url,
);

function readAvi(source) {
  const header =
    typeof source === "string" && /^data:[^,]{0,256};base64,/i.exec(source);
  if (!header) return null;
  const payload = source.slice(header[0].length);
  if (payload.length > Math.ceil(MAX_FILE_BYTES / 3) * 4) return null;
  const raw = atob(payload);
  if (
    raw.length < 12 ||
    raw.length > MAX_FILE_BYTES ||
    raw.slice(0, 4) !== "RIFF" ||
    raw.slice(8, 12) !== "AVI "
  )
    return null;
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  const riffLength = new DataView(bytes.buffer).getUint32(4, true);
  // The thumbnail decoder reads a single RIFF AVI form, never trailing bytes.
  return riffLength + 8 === bytes.length ? bytes : null;
}

let compiled;
const loadDecoder = () =>
  (compiled ??= (async () => {
    const response = await fetch(decoderUrl);
    if (!response.ok) throw new Error("AVI decoder unavailable");
    return WebAssembly.compile(await response.arrayBuffer());
  })().catch((error) => {
    compiled = undefined;
    throw error;
  }));

export async function decodeAviPreview(source) {
  const bytes = readAvi(source);
  if (!bytes) return null;
  const module = await loadDecoder();

  // The standalone decoder can only read the in-memory AVI. It has no
  // filesystem descriptors, environment, or network access.
  let instance;
  const memoryView = () => new DataView(instance.exports.memory.buffer);
  const badDescriptor = () => 8; // WASI EBADF.
  instance = await WebAssembly.instantiate(module, {
    wasi_snapshot_preview1: {
      environ_get: () => 0,
      environ_sizes_get(count, size) {
        const view = memoryView();
        view.setUint32(count, 0, true);
        view.setUint32(size, 0, true);
        return 0;
      },
      clock_time_get(clock, _precision, pointer) {
        const ms = clock === 0 ? Date.now() : performance.now();
        memoryView().setBigUint64(pointer, BigInt(Math.floor(ms * 1e6)), true);
        return 0;
      },
      fd_close: badDescriptor,
      fd_fdstat_get: badDescriptor,
      fd_fdstat_set_flags: badDescriptor,
      fd_prestat_get: badDescriptor,
      fd_prestat_dir_name: badDescriptor,
      fd_read: badDescriptor,
      fd_seek: badDescriptor,
      fd_write: badDescriptor,
      path_open: badDescriptor,
      poll_oneoff: () => 58, // WASI ENOTSUP.
      proc_exit: () => {
        throw new Error("AVI decoder stopped");
      },
    },
  });
  const wasm = instance.exports;
  wasm._initialize();
  const pointer = wasm.preview_alloc(bytes.length);
  if (!pointer) return null;
  new Uint8Array(wasm.memory.buffer, pointer, bytes.length).set(bytes);
  const frame = wasm.preview_decode(pointer, bytes.length);
  if (!frame) return null;
  const width = wasm.preview_get_width();
  const height = wasm.preview_get_height();
  const raster = new Uint8Array(
    wasm.memory.buffer,
    frame,
    (1 + width * 4) * height,
  );
  return pngDataUrl(raster, width, height);
}
