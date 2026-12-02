const createPreviewWorker = () =>
  new Worker(new URL("./tiff-preview-worker.js", import.meta.url), {
    type: "module",
  });

export function createTiffPreviewDecoder(createWorker = createPreviewWorker) {
  // Insertion order is the queue. Only its first source crosses into the
  // worker, so multiple large TIFFs are not cloned or decoded at once.
  const pending = new Map();
  let worker;

  const failWorker = () => {
    worker?.terminate();
    worker = undefined;
    const error = new Error("TIFF preview worker unavailable");
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };

  const startWorker = () => {
    const instance = createWorker();
    const onFailure = () => {
      if (worker === instance) failWorker();
    };
    instance.onerror = onFailure;
    instance.onmessageerror = onFailure;
    instance.onmessage = ({ data }) => {
      if (worker !== instance) return;
      const first = pending.entries().next().value;
      if (!first) return;
      const [source, { resolve, reject }] = first;
      pending.delete(source);
      if (data === null)
        reject(new Error("Invalid or unsupported TIFF preview"));
      else resolve(data);
      sendNext();
    };
    return instance;
  };

  const sendNext = () => {
    if (!pending.size) return;
    try {
      worker ??= startWorker();
      worker.postMessage(pending.keys().next().value);
    } catch {
      failWorker();
    }
  };

  return (source) => {
    const existing = pending.get(source);
    if (existing) return existing.promise;
    let resolve, reject;
    const promise = new Promise((onSuccess, onFailure) => {
      resolve = onSuccess;
      reject = onFailure;
    });
    pending.set(source, { promise, resolve, reject });
    if (pending.size === 1) sendNext();
    return promise;
  };
}
