// A page in a disposable Chrome, driven through the Chrome DevTools Protocol.
// The browser checks (tools/check-*.mjs) share this connection code.
import { setTimeout as delay } from "node:timers/promises";

const REQUEST_TIMEOUT = 15000;

// Opens a new blank page in the Chrome at the endpoint, such as
// http://127.0.0.1:9222. Call close() when the check ends.
export const openChromePage = async (endpoint) => {
  const target = await fetch(`${endpoint}/json/new?about:blank`, {
    method: "PUT",
  }).then((response) => response.json());
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const close = async () => {
    socket.close();
    await fetch(`${endpoint}/json/close/${target.id}`).catch(() => {});
  };
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Chrome WebSocket connection timed out")),
        REQUEST_TIMEOUT,
      );
      socket.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      socket.addEventListener(
        "error",
        () => {
          clearTimeout(timer);
          reject(new Error("Chrome WebSocket connection failed"));
        },
        { once: true },
      );
    });
  } catch (error) {
    await close();
    throw error;
  }
  let nextId = 0;
  const pending = new Map();
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    clearTimeout(request.timer);
    if (message.error) request.reject(new Error(JSON.stringify(message.error)));
    else request.resolve(message.result);
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, REQUEST_TIMEOUT);
      pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const response = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (response.exceptionDetails)
      throw new Error(JSON.stringify(response.exceptionDetails));
    return response.result.value;
  };
  const waitFor = async (expression) => {
    for (let attempt = 0; attempt < 150; attempt++) {
      if (await evaluate(expression)) return;
      await delay(100);
    }
    throw new Error(`Page did not reach: ${expression}`);
  };
  // A PNG of the clip, an area in CSS pixels, or of the viewport.
  const capture = async (clip, scale = 1) => {
    const { data } = await send("Page.captureScreenshot", {
      format: "png",
      ...(clip && { clip: { ...clip, scale } }),
    });
    return Buffer.from(data, "base64");
  };
  // The images of a scheme or of a state load when the page first needs them.
  // Wait until the page paints the same picture three times.
  const captureSettled = async (clip) => {
    let previous;
    let repeats = 0;
    for (let attempt = 0; attempt < 50; attempt++) {
      await delay(100);
      const current = await capture(clip);
      repeats = previous?.equals(current) ? repeats + 1 : 0;
      if (repeats === 2) return current;
      previous = current;
    }
    throw new Error("The page did not stop changing.");
  };
  return { send, evaluate, waitFor, capture, captureSettled, close };
};
