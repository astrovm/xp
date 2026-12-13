// Waits with a time limit. A test that waits for something that broken code
// never does must fail in about a second and name what did not come. Without
// a limit it waits for the test timeout, and mutation testing reports a
// timeout where a test could have caught the change.

/** Waits for `promise`. Fails, naming `what`, when it takes longer than `waitMs`. */
export async function within<T>(
  promise: Promise<T>,
  what: string,
  waitMs = 1_000,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Waited ${waitMs} ms for ${what}`)),
      waitMs,
    );
  });
  try {
    return await Promise.race([promise, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Reads one chunk of a stream as text. Returns "silence" when no chunk arrives
 * within `waitMs`, and "closed" when the stream ended. A read that got silence
 * stays pending and takes the next chunk, so read no more from that reader
 * after silence.
 */
export async function nextChunk(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  waitMs = 1_000,
): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silence = new Promise<string>((resolve) => {
    timer = setTimeout(() => resolve("silence"), waitMs);
  });
  try {
    return await Promise.race([
      reader
        .read()
        .then(({ done, value }) =>
          done ? "closed" : new TextDecoder().decode(value),
        ),
      silence,
    ]);
  } finally {
    clearTimeout(timer);
  }
}
