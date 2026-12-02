import { expect, test } from "bun:test";
import { inflateSync } from "node:zlib";
import { TIFF_2_BY_3_RGB } from "./helpers/tiff-fixture";

const clientUrl = new URL(
  "../site/apps/core/tiff-preview-client.js",
  import.meta.url,
);
const workerUrl = new URL(
  "../site/apps/core/tiff-preview-worker.js",
  import.meta.url,
);

class ControlledWorker {
  readonly requests: string[] = [];
  terminated = false;
  onmessage?: (message: { data: string | null }) => void;
  onerror?: () => void;
  onmessageerror?: () => void;

  postMessage(source: string) {
    this.requests.push(source);
  }

  terminate() {
    this.terminated = true;
  }

  answer(data: string | null) {
    this.onmessage?.({ data });
  }
}

const {
  createTiffPreviewDecoder,
}: {
  createTiffPreviewDecoder(
    createWorker: () => ControlledWorker,
  ): (source: string) => Promise<string>;
} = await import(clientUrl.href);

test("TIFF requests start lazily, share promises, and send one source at a time", async () => {
  const workers: ControlledWorker[] = [];
  const decode = createTiffPreviewDecoder(() => {
    const worker = new ControlledWorker();
    workers.push(worker);
    return worker;
  });
  expect(workers).toHaveLength(0);

  const first = decode("a");
  expect(decode("a")).toBe(first);
  const second = decode("b");
  expect(decode("b")).toBe(second);
  const third = decode("c");
  expect(workers).toHaveLength(1);
  const [worker] = workers;
  expect(worker.requests).toEqual(["a"]);

  worker.answer("png-a");
  await expect(first).resolves.toBe("png-a");
  expect(worker.requests).toEqual(["a", "b"]);
  worker.answer(null);
  await expect(second).rejects.toThrow("Invalid or unsupported TIFF preview");
  expect(worker.requests).toEqual(["a", "b", "c"]);
  worker.answer("png-c");
  await expect(third).resolves.toBe("png-c");

  const repeated = decode("b");
  expect(repeated).not.toBe(second);
  expect(worker.requests).toEqual(["a", "b", "c", "b"]);
  worker.answer("png-b");
  await expect(repeated).resolves.toBe("png-b");
  worker.answer("no pending request");
  expect(worker.requests).toEqual(["a", "b", "c", "b"]);
  expect(workers).toHaveLength(1);
  expect(worker.terminated).toBeFalse();
});

for (const event of ["onerror", "onmessageerror"] as const) {
  test(`${event} fails active and queued TIFF requests and the next request recovers`, async () => {
    const broken = new ControlledWorker();
    const healthy = new ControlledWorker();
    const decode = createTiffPreviewDecoder(() =>
      broken.terminated ? healthy : broken,
    );
    const first = decode("active");
    const second = decode("queued");
    broken[event]?.();
    await expect(first).rejects.toThrow("TIFF preview worker unavailable");
    await expect(second).rejects.toThrow("TIFF preview worker unavailable");
    expect(broken.terminated).toBeTrue();
    expect(broken.requests).toEqual(["active"]);

    const retry = decode("active");
    broken.answer("stale png");
    broken[event]?.();
    expect(healthy.requests).toEqual(["active"]);
    healthy.answer("fresh png");
    await expect(retry).resolves.toBe("fresh png");
  });
}

test("a failure to construct or send to a TIFF worker does not cache the failure", async () => {
  const broken = new ControlledWorker();
  broken.postMessage = () => {
    throw new Error("Could not post");
  };
  const healthy = new ControlledWorker();
  let starts = 0;
  const decode = createTiffPreviewDecoder(() => {
    if (++starts === 1) throw new Error("Worker not allowed");
    return broken.terminated ? healthy : broken;
  });
  await expect(decode("a")).rejects.toThrow("TIFF preview worker unavailable");
  await expect(decode("a")).rejects.toThrow("TIFF preview worker unavailable");
  expect(broken.terminated).toBeTrue();
  const retry = decode("a");
  expect(healthy.requests).toEqual(["a"]);
  healthy.answer("png-a");
  await expect(retry).resolves.toBe("png-a");
});

test("the module worker decodes a real TIFF and can continue after malformed input", async () => {
  const worker = new Worker(workerUrl, { type: "module" });
  try {
    const decode = (source: string) =>
      new Promise<string | null>((resolve, reject) => {
        worker.onmessage = (event) => resolve(event.data);
        worker.onerror = (event) => reject(new Error(event.message));
        worker.postMessage(source);
      });
    const source = `data:image/tiff;base64,${TIFF_2_BY_3_RGB}`;
    await expect(decode("data:image/tiff;base64,AAAA")).resolves.toBeNull();
    const png = await decode(source);
    expect(png).toStartWith("data:image/png;base64,");
    const bytes = Buffer.from(png?.split(",")[1] ?? "", "base64");
    expect([bytes.readInt32BE(16), bytes.readInt32BE(20)]).toEqual([2, 3]);
    const compressed = bytes.subarray(41, 41 + bytes.readUInt32BE(33));
    const row = [0, 200, 30, 40, 255, 200, 30, 40, 255];
    expect([...inflateSync(compressed)]).toEqual([...row, ...row, ...row]);
  } finally {
    worker.terminate();
  }
});
