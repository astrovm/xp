import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DEV_BUILD_STATE,
  DEV_RELOAD_PATH,
  computeSourceFingerprint,
  createDevelopmentLiveReload,
  createPreviewVersion,
  createRequestHandler,
  ensureDevelopmentBuild,
  watchDevelopmentBuild,
  parseServerArguments,
  runDevelopmentServerCommand,
} from "../tools/dev-server";
import { bunCommand } from "./helpers/coverage";
import { nextChunk, within } from "./helpers/waiting";

const temporaryDirectories: string[] = [];
const projectRoot = join(import.meta.dir, "..");

// Runs Git without user hooks or signing, so a fixture commit always works.
function git(project: string, ...arguments_: string[]) {
  const result = Bun.spawnSync(
    [
      "git",
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      ...arguments_,
    ],
    { cwd: project, stderr: "pipe", stdout: "pipe" },
  );
  if (!result.success) throw new Error(result.stderr.toString());
}

type BuildResult = { rebuilt: boolean };

// A fake rebuild that counts its calls and plays `steps` in order. A build
// after the last step never ends. So a watcher that rebuilds in a loop stops
// there, and the count shows the extra build. An endless loop of builds that
// end at once would keep the timers of the test from running.
function fakeBuilds(...steps: (() => Promise<BuildResult>)[]) {
  const builds = {
    count: 0,
    rebuild(): Promise<BuildResult> {
      const step = steps[builds.count++];
      return step ? step() : new Promise<never>(() => {});
    },
  };
  return builds;
}

async function makeTemporaryDirectory(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "astro-xp-dev-server-test-"));
  temporaryDirectories.push(path);
  return path;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((path) => rm(path, { force: true, recursive: true })),
  );
});

describe("development build synchronization", () => {
  test("derives preview versions from the build fingerprint", () => {
    expect(
      createPreviewVersion(
        "abcdef0123456789",
        new Date("2026-08-02T12:00:00.000Z"),
      ),
    ).toBe("26.08.02-abcdef0");
  });

  test("fingerprints build inputs but ignores unrelated files", async () => {
    const project = await makeTemporaryDirectory();
    await mkdir(join(project, "site"), { recursive: true });
    await mkdir(join(project, "tools"), { recursive: true });
    await writeFile(join(project, "site", "index.html"), "one");
    await writeFile(join(project, "tools", "deploy.ts"), "build");
    await writeFile(join(project, "precache-config.ts"), "config");
    await writeFile(join(project, "package.json"), "{}");
    await writeFile(join(project, "bun.lock"), "lock");
    await writeFile(join(project, ".gitignore"), "site/ignored.js\n");
    git(project, "init", "-q");
    git(project, "add", ".");
    git(project, "commit", "-q", "-m", "test: fixture");

    const initial = await computeSourceFingerprint(project);
    await writeFile(join(project, "README.md"), "ignored");
    expect(await computeSourceFingerprint(project)).toBe(initial);
    // Only Git knows this file is ignored, so the fallback would see it.
    await writeFile(join(project, "site", "ignored.js"), "ignored");
    expect(await computeSourceFingerprint(project)).toBe(initial);
    await writeFile(join(project, "site", "new.js"), "untracked");
    const untracked = await computeSourceFingerprint(project);
    expect(untracked).not.toBe(initial);
    await writeFile(join(project, "site", "new.js"), "changed");
    expect(await computeSourceFingerprint(project)).not.toBe(untracked);
    await rm(join(project, "site", "new.js"));
    await writeFile(join(project, "site", "other.js"), "untracked");
    expect(await computeSourceFingerprint(project)).not.toBe(untracked);
    await rm(join(project, "site", "other.js"));
    expect(await computeSourceFingerprint(project)).toBe(initial);

    await writeFile(join(project, "site", "index.html"), "two");
    const changed = await computeSourceFingerprint(project);
    expect(changed).not.toBe(initial);
    git(project, "add", "site/index.html");
    const staged = await computeSourceFingerprint(project);
    expect(staged).not.toBe(changed);
    git(project, "commit", "-q", "-m", "test: change");
    const committed = await computeSourceFingerprint(project);
    expect([initial, changed, staged]).not.toContain(committed);
  });

  test("uses the filesystem when the repository has no commit", async () => {
    const project = await makeTemporaryDirectory();
    await mkdir(join(project, "site"));
    await writeFile(join(project, "site", "index.html"), "one");
    git(project, "init", "-q");
    git(project, "add", ".");
    // Without HEAD only the diff fails, and that alone must select the fallback.
    const withoutHead = await computeSourceFingerprint(project);
    await rm(join(project, ".git"), { force: true, recursive: true });
    expect(withoutHead).toBe(await computeSourceFingerprint(project));
  });

  test("does not keep the process alive for live reload heartbeats", () => {
    const setTimer = spyOn(globalThis, "setInterval");
    try {
      const liveReload = createDevelopmentLiveReload();
      const timer = setTimer.mock.results[0]?.value as ReturnType<
        typeof setInterval
      >;
      expect(timer.hasRef()).toBeFalse();
      liveReload.close();
    } finally {
      setTimer.mockRestore();
    }
  });

  test("can close live reload twice", () => {
    const liveReload = createDevelopmentLiveReload();
    liveReload.response();
    liveReload.close();
    expect(() => liveReload.close()).not.toThrow();
  });

  test("uses the project directory by default", async () => {
    expect(await computeSourceFingerprint()).toBe(
      await computeSourceFingerprint(projectRoot),
    );
  });

  test("skips an unchanged build and rebuilds when the fingerprint changes", async () => {
    const root = await makeTemporaryDirectory();
    const output = join(root, "dist");
    let sourceFingerprint = "first";
    let builds = 0;
    const builder = async ({ outputDir }: { outputDir?: string }) => {
      builds += 1;
      // The real build refuses to replace output with unknown files.
      expect(
        await Bun.file(join(outputDir as string, DEV_BUILD_STATE)).exists(),
      ).toBe(false);
      await mkdir(join(outputDir as string, "js"), { recursive: true });
      await writeFile(join(outputDir as string, "index.html"), "built");
    };
    const options = {
      outputDir: output,
      fingerprint: async () => sourceFingerprint,
      builder,
    };
    const log = spyOn(console, "log").mockImplementation(() => {});
    const messages = () => log.mock.calls.map(([message]) => String(message));

    try {
      const startedAt = performance.now();
      expect(await ensureDevelopmentBuild(options)).toEqual({ rebuilt: true });
      const elapsed = (performance.now() - startedAt) / 1000;
      expect(messages()[0]).toBe("Development build is missing; building...");
      const seconds = Number(
        messages()[1].match(
          /^Development build synchronized in (\d+\.\d\d)s\.$/,
        )?.[1],
      );
      expect(seconds).toBeGreaterThanOrEqual(0);
      expect(seconds).toBeLessThanOrEqual(elapsed + 0.01);
      log.mockClear();
      expect(await ensureDevelopmentBuild(options)).toEqual({ rebuilt: false });
      expect(messages()).toEqual(["Development build is already in sync."]);
      log.mockClear();
      expect(await ensureDevelopmentBuild({ ...options, force: true })).toEqual(
        { rebuilt: true },
      );
      expect(messages()[0]).toBe("Development build is stale; rebuilding...");
      sourceFingerprint = "second";
      expect(await ensureDevelopmentBuild(options)).toEqual({ rebuilt: true });
      // A recorded state without the page is not a build.
      await rm(join(output, "index.html"));
      log.mockClear();
      expect(await ensureDevelopmentBuild(options)).toEqual({ rebuilt: true });
      expect(messages()[0]).toBe("Development build is missing; building...");
    } finally {
      log.mockRestore();
    }
    expect(builds).toBe(4);
    const state = JSON.parse(
      await readFile(join(output, DEV_BUILD_STATE), "utf8"),
    );
    expect(state.schema).toBe(2);
    expect(state.fingerprint).toBe("second");
  });

  test("passes a fingerprint-based version to preview builds", async () => {
    const root = await makeTemporaryDirectory();
    const versions: string[] = [];

    await ensureDevelopmentBuild({
      outputDir: join(root, "dist"),
      fingerprint: async () => "1234567890abcdef",
      version: (fingerprint) => `preview-${fingerprint.slice(0, 7)}`,
      builder: async ({ outputDir, version }) => {
        versions.push(version as string);
        await mkdir(outputDir as string, { recursive: true });
        await writeFile(join(outputDir as string, "index.html"), "built");
      },
    });

    expect(versions).toEqual(["preview-1234567"]);
  });
});

describe("Bun request handler", () => {
  test("serves static files without caching and blocks traversal", async () => {
    const root = await makeTemporaryDirectory();
    await writeFile(join(root, "index.html"), "<h1>Astro XP</h1>");
    const handler = createRequestHandler(root);

    const response = await handler(new Request("http://localhost/"));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Astro XP");
    expect(response.headers.get("cache-control")).toContain("no-store");

    const traversal = await handler(
      new Request("http://localhost/%2e%2e%2fsecret"),
    );
    expect(traversal.status).toBe(404);
  });

  test("routes the local catalog API through the shared handler", async () => {
    const root = await makeTemporaryDirectory();
    await writeFile(join(root, "index.html"), "site");
    const uuid = "a2fb012a-b14c-6921-b688-403571e42bb0";
    const html = `
			<div class="fp-search-result">
				<a href="/view?id=${uuid}"></a>
				<a class="fp-search-result-title" href="/view?id=${uuid}">Bike Mania</a>
				<div class="fp-search-result-info">Flash game - Racing</div>
			</div>`;
    const handler = createRequestHandler(root, async () => new Response(html));
    const response = await handler(
      new Request("http://localhost/api/games?q=bike"),
    );
    expect(response.status).toBe(200);
    expect((await response.json()).games[0].title).toBe("Bike Mania");
  });

  test("routes RTC credentials through the local origin", async () => {
    const root = await makeTemporaryDirectory();
    const handler = createRequestHandler(
      root,
      async () =>
        new Response(
          JSON.stringify([
            {
              iceservers: [
                { urls: ["stun:rtc.example:3478"] },
                {
                  urls: ["turn:rtc.example:3478"],
                  username: "temporary-user",
                  credential: "temporary-password",
                },
              ],
            },
          ]),
        ),
    );
    const response = await handler(new Request("http://localhost/api/rtc"));

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      iceServers: [
        { urls: ["stun:rtc.example:3478"] },
        {
          urls: ["turn:rtc.example:3478"],
          username: "temporary-user",
          credential: "temporary-password",
        },
      ],
    });
  });

  test("injects the development client and serves reload events", async () => {
    const root = await makeTemporaryDirectory();
    await writeFile(join(root, "index.html"), "<body>site</body>");
    const liveReload = createDevelopmentLiveReload();
    const handler = createRequestHandler(root, fetch, liveReload);

    try {
      const page = await handler(new Request("http://localhost/"));
      // Only the reload path is an event stream, which never ends.
      expect(page.headers.get("content-type")).toStartWith("text/html");
      const pageHtml = await within(page.text(), "the page");
      expect(pageHtml).toContain("window.ASTRO_DEV = true");
      expect(pageHtml).toContain(`new EventSource("${DEV_RELOAD_PATH}")`);

      const response = await handler(
        new Request(`http://localhost${DEV_RELOAD_PATH}`),
      );
      expect(response.headers.get("content-type")).toBe("text/event-stream");
      const reader = response.body!.getReader();
      expect(await nextChunk(reader)).toContain("connected");
      liveReload.reload();
      expect(await nextChunk(reader)).toContain("event: reload");
      await reader.cancel();
    } finally {
      liveReload.close();
    }
  });

  test("replaces the production service worker in development", async () => {
    const root = await makeTemporaryDirectory();
    await writeFile(join(root, "index.html"), "<body>site</body>");
    const liveReload = createDevelopmentLiveReload();
    const handler = createRequestHandler(root, fetch, liveReload);

    try {
      const response = await handler(new Request("http://localhost/sw.js"));
      const worker = await within(response.text(), "the worker");
      expect(worker).toContain('name.startsWith("astro-xp")');
      expect(worker).toContain("self.registration.unregister()");
      expect(response.headers.get("cache-control")).toContain("no-store");
    } finally {
      liveReload.close();
    }
  });

  test("serves production HTML and service worker unchanged for preview", async () => {
    const root = await makeTemporaryDirectory();
    await writeFile(join(root, "index.html"), "<body>site</body>");
    await writeFile(join(root, "sw.js"), "self.productionWorker = true;");
    const handler = createRequestHandler(root);

    const page = await handler(new Request("http://localhost/"));
    expect(await page.text()).toBe("<body>site</body>");

    const worker = await handler(new Request("http://localhost/sw.js"));
    expect(await worker.text()).toBe("self.productionWorker = true;");

    // Only a development server has reload events.
    const events = await handler(
      new Request(`http://localhost${DEV_RELOAD_PATH}`),
    );
    expect(events.status).toBe(404);
  });
});

describe("development source watching", () => {
  test("debounces source changes and reloads after rebuilding", async () => {
    const project = await makeTemporaryDirectory();
    await mkdir(join(project, "site"), { recursive: true });
    const source = join(project, "site", "index.html");
    await writeFile(source, "one");
    const builds = fakeBuilds(async () => ({ rebuilt: true }));
    let resolveReload!: () => void;
    const reloaded = new Promise<void>((resolve) => {
      resolveReload = resolve;
    });
    const watcher = await watchDevelopmentBuild({
      debounceMs: 10,
      onReload: resolveReload,
      projectDir: project,
      rebuild: builds.rebuild,
    });

    try {
      await Bun.sleep(25);
      // Sources that did not change start no build.
      expect(builds.count).toBe(0);
      // A rename changes the file in one step. A plain write empties the file
      // first, and a source check at that moment sees one more change.
      const next = join(project, "next.html");
      await writeFile(next, "two");
      await rename(next, source);
      await within(reloaded, "the reload after the rebuild", 2_000);
      // One change gives one build, and later source checks start no other.
      await Bun.sleep(30);
      expect(builds.count).toBe(1);
    } finally {
      watcher.close();
    }
  });
});

test("server CLI parses build controls and validates ports and unknown arguments", () => {
  expect(parseServerArguments([])).toMatchObject({
    directory: join(projectRoot, "dist"),
    force: false,
    hostname: "127.0.0.1",
    port: 8000,
    production: false,
    sync: true,
  });
  expect(
    parseServerArguments([
      "--rebuild",
      "--no-sync",
      "--production",
      "--hostname",
      "localhost",
      "--port",
      "0",
      "--directory",
      "/tmp/preview",
    ]),
  ).toEqual({
    force: true,
    hostname: "localhost",
    port: 0,
    production: true,
    sync: false,
    directory: "/tmp/preview",
  });
  expect(parseServerArguments(["--port", "65535"]).port).toBe(65535);
  for (const port of ["-1", "65536", "1.5", "bad"])
    expect(() => parseServerArguments(["--port", port])).toThrow(
      "must be an integer",
    );
  for (const flag of ["--port", "--hostname", "--directory"])
    expect(() => parseServerArguments([flag])).toThrow("requires a value");
  expect(() => parseServerArguments(["--unknown"])).toThrow("Unknown argument");
});

describe("development server edge cases", () => {
  test("fingerprints build inputs from the filesystem outside Git", async () => {
    const project = await makeTemporaryDirectory();
    await mkdir(join(project, "site", "js"), { recursive: true });
    await writeFile(join(project, "site", "index.html"), "one");
    await writeFile(join(project, "site", "js", "main.js"), "main");
    await writeFile(join(project, "site", "js-x.txt"), "x");
    await writeFile(join(project, "package.json"), "{}");
    await symlink(
      join(project, "site", "index.html"),
      join(project, "site", "link.html"),
    );
    const initial = await computeSourceFingerprint(project);
    // Each file adds its path and contents in sorted path order. Links are
    // left out, and a missing input adds a marker.
    const expected = createHash("sha256");
    for (const part of [
      "site/index.html",
      "one",
      "site/js-x.txt",
      "x",
      "site/js/main.js",
      "main",
      "missing:tools/deploy.ts",
      "missing:precache-config.ts",
      "package.json",
      "{}",
      "missing:bun.lock",
    ])
      expected.update(part);
    expect(initial).toBe(expected.digest("hex"));
    await writeFile(join(project, "site", "js", "main.js"), "changed");
    expect(await computeSourceFingerprint(project)).not.toBe(initial);

    // A link to itself fails with ELOOP, also for root, which chmod 0 does not stop.
    await rm(join(project, "package.json"));
    await symlink("package.json", join(project, "package.json"));
    await expect(computeSourceFingerprint(project)).rejects.toThrow();
  });

  test("rebuilds when the recorded build state is not valid", async () => {
    const output = await makeTemporaryDirectory();
    await writeFile(join(output, "index.html"), "built");
    const generatedAt = new Date().toISOString();
    let builds = 0;
    const log = spyOn(console, "log").mockImplementation(() => {});
    try {
      for (const state of [
        JSON.stringify({ schema: 1, fingerprint: "same", generatedAt }),
        JSON.stringify({ schema: 2, fingerprint: "same" }),
        "null",
        "{",
      ]) {
        await writeFile(join(output, DEV_BUILD_STATE), state);
        const result = await ensureDevelopmentBuild({
          outputDir: output,
          fingerprint: async () => "same",
          builder: async () => {
            builds += 1;
          },
        });
        expect(result).toEqual({ rebuilt: true });
      }
    } finally {
      log.mockRestore();
    }
    expect(builds).toBe(4);
  });

  test("fingerprints the project sources by default", async () => {
    const project = await makeTemporaryDirectory();
    await mkdir(join(project, "site"));
    await writeFile(join(project, "site", "index.html"), "page");
    const output = join(project, "dist");
    const sourceDirectories: (string | undefined)[] = [];
    const log = spyOn(console, "log").mockImplementation(() => {});
    try {
      await ensureDevelopmentBuild({
        outputDir: output,
        projectDir: project,
        builder: async ({ outputDir, sourceDir }) => {
          sourceDirectories.push(sourceDir);
          await mkdir(outputDir as string, { recursive: true });
        },
      });
    } finally {
      log.mockRestore();
    }
    expect(sourceDirectories).toEqual([join(project, "site")]);
    const state = JSON.parse(
      await readFile(join(output, DEV_BUILD_STATE), "utf8"),
    );
    expect(state.fingerprint).toBe(await computeSourceFingerprint(project));
  });

  test("uses today's date for preview versions by default", () => {
    const today = new Date().toISOString().slice(2, 10).replaceAll("-", ".");
    expect(createPreviewVersion("abcdef0123")).toBe(`${today}-abcdef0`);
  });

  test("rejects unsupported methods, malformed paths, and missing files", async () => {
    const root = await makeTemporaryDirectory();
    await mkdir(join(root, "empty"));
    await writeFile(join(root, "index.html"), "<h1>site</h1>");
    const handler = createRequestHandler(root);
    const request = (path: string, method = "GET") =>
      handler(new Request(`http://localhost${path}`, { method }));
    expect((await request("/", "POST")).status).toBe(405);
    expect((await request("/%E0%A4%A")).status).toBe(400);
    expect((await request("/missing.js")).status).toBe(404);
    expect((await request("/empty/")).status).toBe(404);
    const head = await request("/", "HEAD");
    expect(head.status).toBe(200);
    expect(head.headers.get("content-length")).toBe("13");
    expect(await head.text()).toBe("");
  });

  test("uses default watch settings until closed", async () => {
    const watcher = await watchDevelopmentBuild({
      fingerprint: async () => "unchanged",
      onReload: () => {},
      rebuild: async () => ({ rebuilt: false }),
    });
    watcher.close();
  });

  test("does not overlap fingerprint checks while a source check is pending", async () => {
    let checks = 0;
    const builds = fakeBuilds(async () => ({ rebuilt: true }));
    let checkStarted!: () => void;
    let finishCheck!: () => void;
    let reload!: () => void;
    const started = new Promise<void>((resolve) => {
      checkStarted = resolve;
    });
    const pendingCheck = new Promise<void>((resolve) => {
      finishCheck = resolve;
    });
    const reloaded = new Promise<void>((resolve) => {
      reload = resolve;
    });
    const watcher = await watchDevelopmentBuild({
      debounceMs: 5,
      fingerprint: async () => {
        checks += 1;
        if (checks === 1) return "initial";
        if (checks === 2) {
          checkStarted();
          await pendingCheck;
        }
        return "changed";
      },
      onReload: reload,
      rebuild: builds.rebuild,
    });
    try {
      await within(started, "the second source check");
      // Several timer ticks occur while the first source check is held open.
      await Bun.sleep(30);
      expect(checks).toBe(2);
      expect(builds.count).toBe(0);
      finishCheck();
      await within(reloaded, "the reload after the rebuild");
      expect(builds.count).toBe(1);
    } finally {
      watcher.close();
      finishCheck();
    }
  });

  test("queues changes during a rebuild and reports failures", async () => {
    const errors: unknown[][] = [];
    const originalError = console.error;
    console.error = (...arguments_: unknown[]) => errors.push(arguments_);
    let version = 0;
    let finishFirstBuild!: () => void;
    const builds = fakeBuilds(
      () =>
        new Promise((resolve) => {
          finishFirstBuild = () => resolve({ rebuilt: false });
        }),
      async () => {
        throw new Error("build failed");
      },
      async () => {
        throw "plain failure";
      },
    );
    let reloads = 0;
    const watcher = await watchDevelopmentBuild({
      debounceMs: 5,
      fingerprint: async () => {
        if (version === 99) throw new Error("git unavailable");
        if (version === 98) throw "fingerprint unavailable";
        return String(version);
      },
      onReload: () => {
        reloads += 1;
      },
      rebuild: builds.rebuild,
    });
    try {
      const waitFor = async (condition: () => boolean) => {
        for (let attempt = 0; attempt < 200 && !condition(); attempt += 1)
          await Bun.sleep(5);
        expect(condition()).toBeTrue();
      };
      // Waits for build `count` to start. A higher count is a build that
      // nothing asked for.
      const waitForBuild = async (count: number) => {
        await waitFor(() => builds.count >= count);
        expect(builds.count).toBe(count);
      };
      version = 1;
      await waitForBuild(1);
      version = 2;
      await Bun.sleep(30);
      // The change waits for the running build.
      expect(builds.count).toBe(1);
      finishFirstBuild();
      await waitForBuild(2);
      // The queued change builds one time only.
      await Bun.sleep(30);
      expect(builds.count).toBe(2);
      version = 3;
      await waitForBuild(3);
      version = 99;
      await waitFor(() =>
        errors.some(([, message]) => message === "git unavailable"),
      );
      version = 98;
      await waitFor(() =>
        errors.some(([, message]) => message === "fingerprint unavailable"),
      );
    } finally {
      watcher.close();
      console.error = originalError;
    }
    expect(errors).toEqual(
      expect.arrayContaining([
        ["Development rebuild failed:", "build failed"],
        ["Development rebuild failed:", "plain failure"],
        ["Could not check development sources:", "git unavailable"],
        ["Could not check development sources:", "fingerprint unavailable"],
      ]),
    );
    // No build finished with changes, so no page reloads.
    expect(reloads).toBe(0);
    // A failed source check and a failed build start no other build.
    expect(builds.count).toBe(3);
  });

  test("stops checking sources when closed", async () => {
    let checks = 0;
    const builds = fakeBuilds();
    const watcher = await watchDevelopmentBuild({
      debounceMs: 5,
      fingerprint: async () => {
        checks += 1;
        return "unchanged";
      },
      onReload: () => {},
      rebuild: builds.rebuild,
    });
    await Bun.sleep(30);
    watcher.close();
    const checksWhenClosed = checks;
    expect(checksWhenClosed).toBeGreaterThan(1);
    await Bun.sleep(30);
    expect(checks).toBe(checksWhenClosed);
    // No check found a change, so nothing was built.
    expect(builds.count).toBe(0);
  });

  const serverScript = join(import.meta.dir, "..", "tools", "dev-server.ts");

  // Starts the dev server CLI, waits for it to listen, and returns its URL.
  async function startServer(...arguments_: string[]) {
    const server = Bun.spawn(bunCommand(serverScript, ...arguments_), {
      stderr: "pipe",
      stdout: "pipe",
    });
    const reader = server.stdout.getReader();
    const decoder = new TextDecoder();
    let output = "";
    while (!output.includes("Server running on")) {
      const { done, value } = await reader.read();
      if (done) throw new Error(`Server exited early:\n${output}`);
      output += decoder.decode(value);
    }
    const url = output.match(/Server running on (\S+)/)![1];
    return {
      url,
      async stop() {
        reader.releaseLock();
        server.kill("SIGTERM");
        await server.exited;
      },
    };
  }

  // Gets a page of a started server. A page that never ends fails here, not
  // at the test timeout.
  const pageText = (url: string) =>
    within(
      fetch(url).then((response) => response.text()),
      "the page",
      10_000,
    );

  test("refuses to serve an unbuilt directory without synchronization", async () => {
    const directory = await makeTemporaryDirectory();
    const result = Bun.spawnSync(
      bunCommand(serverScript, "--no-sync", "--directory", directory),
      { stderr: "pipe", stdout: "pipe" },
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain("is not built");
  });

  test("serves an existing preview build from the command line", async () => {
    const directory = await makeTemporaryDirectory();
    await writeFile(join(directory, "index.html"), "<body>preview</body>");
    const server = await startServer(
      "--no-sync",
      "--production",
      "--port",
      "0",
      "--directory",
      directory,
    );
    try {
      expect(await pageText(server.url)).toBe("<body>preview</body>");
    } finally {
      await server.stop();
    }
  });

  test("watches an in-sync development build from the command line", async () => {
    const directory = await makeTemporaryDirectory();
    await writeFile(join(directory, "index.html"), "<body>dev</body>");
    await writeFile(
      join(directory, DEV_BUILD_STATE),
      JSON.stringify({
        schema: 2,
        fingerprint: await computeSourceFingerprint(),
        generatedAt: new Date().toISOString(),
      }),
    );
    const server = await startServer("--port", "0", "--directory", directory);
    try {
      expect(await pageText(server.url)).toContain("window.ASTRO_DEV = true");
    } finally {
      await server.stop();
    }
    // The server fingerprints the real source tree and rebuilds into the
    // temporary directory if a parallel test changed it in the meantime.
  }, 60_000);
});

describe("development server responses", () => {
  test("sends no-cache headers and exact error bodies", async () => {
    const parent = await makeTemporaryDirectory();
    const root = join(parent, "site");
    await mkdir(root);
    await mkdir(join(parent, "siteX"));
    await writeFile(join(root, "index.html"), "<h1>site</h1>");
    await writeFile(join(parent, "secret.txt"), "secret");
    await writeFile(join(parent, "siteX", "file.txt"), "sibling");
    const handler = createRequestHandler(root);
    const request = (path: string, method = "GET") =>
      handler(new Request(`http://localhost${path}`, { method }));

    const page = await request("/");
    expect(page.headers.get("cache-control")).toBe(
      "no-store, no-cache, must-revalidate, max-age=0",
    );
    expect(page.headers.get("expires")).toBe("0");
    expect(page.headers.get("pragma")).toBe("no-cache");

    const post = await request("/", "POST");
    expect(post.status).toBe(405);
    expect(post.headers.get("allow")).toBe("GET, HEAD");
    expect(post.headers.get("pragma")).toBe("no-cache");
    expect(await post.text()).toBe("Method not allowed.");
    expect(await (await request("/%E0%A4%A")).text()).toBe("Bad request.");
    for (const path of [
      "/missing.js",
      // These paths leave the root, one to a sibling with the same prefix.
      "/%2e%2e%2fsecret.txt",
      "/%2e%2e%2fsiteX%2ffile.txt",
    ]) {
      const response = await request(path);
      expect(response.status).toBe(404);
      expect(await response.text()).toBe("Not found.");
    }
  });

  test("injects the development client only into HTML before </body>", async () => {
    const root = await makeTemporaryDirectory();
    await writeFile(join(root, "index.html"), "<body>site</body>");
    const script = "document.write('</body>');";
    await writeFile(join(root, "main.js"), script);
    const liveReload = createDevelopmentLiveReload();
    const handler = createRequestHandler(root, fetch, liveReload);
    try {
      const page = await within(
        (await handler(new Request("http://localhost/"))).text(),
        "the page",
      );
      expect(page.startsWith("<body>site<script>")).toBeTrue();
      expect(page.endsWith("</script>\n  </body>")).toBeTrue();
      const javascript = await handler(new Request("http://localhost/main.js"));
      expect(await within(javascript.text(), "the script")).toBe(script);
      expect(javascript.headers.get("content-length")).toBe(
        String(script.length),
      );
    } finally {
      liveReload.close();
    }
  });

  test("serves the development worker and event stream headers", async () => {
    const root = await makeTemporaryDirectory();
    const liveReload = createDevelopmentLiveReload();
    const handler = createRequestHandler(root, fetch, liveReload);
    try {
      const worker = await handler(new Request("http://localhost/sw.js"));
      expect(worker.headers.get("content-type")).toBe(
        "text/javascript; charset=utf-8",
      );
      expect(worker.headers.get("service-worker-allowed")).toBe("/");
      expect(worker.headers.get("pragma")).toBe("no-cache");
      const events = await handler(
        new Request(`http://localhost${DEV_RELOAD_PATH}`),
      );
      expect(events.headers.get("connection")).toBe("keep-alive");
      expect(events.headers.get("expires")).toBe("0");
      await events.body?.cancel();
    } finally {
      liveReload.close();
    }
  });

  test("routes game paths below the catalog API to the catalog", async () => {
    const root = await makeTemporaryDirectory();
    const requested: string[] = [];
    const handler = createRequestHandler(root, async (input) => {
      requested.push(String(input));
      return new Response("image", {
        headers: { "Content-Type": "image/png" },
      });
    });
    const uuid = "a2fb012a-b14c-6921-b688-403571e42bb0";
    const response = await handler(
      new Request(`http://localhost/api/games/${uuid}/logo`),
    );
    expect(requested).toHaveLength(1);
    expect(await response.text()).toBe("image");
  });

  test("sends no heartbeat after live reload is closed", async () => {
    const liveReload = createDevelopmentLiveReload({ heartbeatMs: 5 });
    liveReload.close();
    const reader = liveReload.response().body!.getReader();
    expect(await nextChunk(reader)).toContain("connected");
    expect(await nextChunk(reader, 40)).toBe("silence");
    await reader.cancel();
  });
});

describe("development server command", () => {
  test("starts the server with the parsed arguments", async () => {
    const started: unknown[] = [];
    expect(
      await runDevelopmentServerCommand(["--port", "0"], async (arguments_) => {
        started.push(arguments_);
      }),
    ).toBe(0);
    expect(started).toEqual([parseServerArguments(["--port", "0"])]);
  });

  test("prints the error and fails for bad arguments or a failed start", async () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await runDevelopmentServerCommand(["--unknown"])).toBe(1);
      expect(
        await runDevelopmentServerCommand([], async () => {
          throw new Error("port in use");
        }),
      ).toBe(1);
      expect(error.mock.calls).toEqual([
        ["Unknown argument: --unknown"],
        ["port in use"],
      ]);
    } finally {
      error.mockRestore();
    }
  });
});
