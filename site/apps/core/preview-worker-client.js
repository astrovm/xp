export function createPreviewDecoder(createWorker, format, timeoutMs = 0) {
  // Insertion order is the queue. Only its first source crosses into the
  // worker, so multiple large files are not cloned or decoded at once.
  const pending = new Map();
  let worker;
  let watchdog;

  const stopWorker = () => {
    clearTimeout(watchdog);
    worker?.terminate();
    worker = undefined;
  };

  const failWorker = () => {
    stopWorker();
    const error = new Error(`${format} preview worker unavailable`);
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
      clearTimeout(watchdog);
      const [source, { resolve, reject }] = first;
      pending.delete(source);
      if (data === null)
        reject(new Error(`Invalid or unsupported ${format} preview`));
      else resolve(data);
      sendNext();
    };
    return instance;
  };

  const sendNext = () => {
    if (!pending.size) return;
    try {
      worker ??= startWorker();
      const [source, { reject }] = pending.entries().next().value;
      if (timeoutMs) {
        watchdog = setTimeout(() => {
          stopWorker();
          pending.delete(source);
          reject(new Error(`${format} preview timed out`));
          sendNext();
        }, timeoutMs);
      }
      worker.postMessage(source);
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
