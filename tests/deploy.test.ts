import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  stat,
  unlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { tmpdir } from "node:os";

import {
  BuildPaths,
  PRECACHE_FILE_SUFFIXES,
  addressContent,
  build,
  compressFonts,
  createPrecacheManifest,
  describeGamePackages,
  generateServiceWorker,
  getDeploymentVersion,
  isContentAddressed,
  parseBuildArguments,
  prepareDoomPackage,
  prepareEntryPoints,
  replaceOutput,
  runBuildCommand,
  runGit,
  DEFAULT_OUTPUT_DIR,
  DEFAULT_UPDATE_STABILITY_DELAY_MS,
  installFflate,
  installJsDos,
  installRuffle,
  installWebtorrent,
  validatePrecacheIntegrity,
  validateOutput,
  versionOfflineGameManifest,
  writeHeaders,
  writeOfflineGameManifest,
  writeVersionMetadata,
} from "../tools/deploy";
import { bunCommand } from "./helpers/coverage";

const temporaryDirectories: string[] = [];

async function makeTemporaryDirectory(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "astro-xp-deploy-test-"));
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

async function writeFiles(
  root: string,
  files: Record<string, string | Uint8Array>,
): Promise<void> {
  for (const [relativePath, content] of Object.entries(files)) {
    const path = join(root, relativePath);
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, content);
  }
}

async function makeSource(root: string): Promise<void> {
  await writeFiles(root, {
    "index.html": [
      "<head>",
      '<meta name="astro-version" content="development" />',
      '<meta property="og:image" content="https://xp.4st.li/assets/xp/bliss.jpg" />',
      '<script src="js/startup-recovery.js"></script>',
      '<script defer src="vendor/fflate/index.js"></script>',
      '<script defer src="js/games.js"></script>',
      '<script defer src="js/flash-url-router.js"></script>',
      '<script defer src="js/storage-policy.js"></script>',
      '<script defer src="js/dialogs.js"></script>',
      '<script defer src="js/shell-cache.js"></script>',
      '<script defer src="js/offline.js"></script>',
      '<script type="module" src="apps/index.js"></script>',
      '<script defer src="js/shell/desktop.js"></script>',
      '<script defer src="js/main.js"></script>',
      '<meta name="astro-ruffle-src" content="js/ruffle.js" />',
      '<link rel="preload" href="css/fonts/test.ttf" as="font" crossorigin>',
      '<link rel="stylesheet" href="css/main.css">',
      '<link rel="stylesheet" href="css/shell/desktop.css">',
      '<link rel="icon" href="favicon.ico">',
      '<img src="assets/xp/bliss.jpg">',
      "</head>",
    ].join("\n"),
    "capture.html": [
      '<script src="js/ruffle.js"></script>',
      '<script src="js/games.js"></script>',
      '<script src="js/flash-url-router.js"></script>',
    ].join("\n"),
    "js/games.js":
      'const icon = "assets/icons/game.png"; const swf = "swf/bike-mania/main.swf";',
    "js/flash-url-router.js": "flash url router",
    "js/storage-policy.js": "storage policy",
    "js/dialogs.js": "dialogs",
    "js/shell-cache.js": "shell cache",
    "js/offline.js": "offline",
    "js/offline-worker.js": "offline worker",
    "js/shell-worker.js": "shell worker",
    "js/startup-recovery.js": "startup recovery",
    "apps/index.js": 'import "./catalog.js";',
    "apps/catalog.js": 'const icon = "assets/xp/icons/paint.png";',
    "js/shell/desktop.js": "desktop shell",
    "js/main.js": [
      'const APP_VERSION = "old";',
      'const sound = "assets/xp/sounds/startup.wav";',
      'const pipes = "vendor/pipes/abc/index.html";',
    ].join("\n"),
    "css/main.css": [
      '@font-face { src: url("fonts/test.ttf"); }',
      'body { background: url("../assets/xp/bliss.jpg"); }',
    ].join("\n"),
    "css/shell/desktop.css": ".desktop { display: block; }",
    "css/fonts/test.ttf": "font",
    "assets/icons/game.png": "icon",
    "assets/icons/SOURCES.json": '{"file":"assets/icons/game.png"}',
    "assets/xp/bliss.jpg": "wallpaper",
    "assets/xp/Chess.bmp": "bitmap",
    "assets/xp/about.png": "about",
    "assets/xp/icons/paint.png": "paint",
    "assets/xp/sounds/startup.wav": "sound",
    "favicon.ico": "favicon",
    "vendor/fflate/index.js": "fflate",
    "vendor/js-dos/js-dos.js": "js-dos",
    "vendor/js-dos/emulators/wdosbox.wasm": "wasm",
    "vendor/pipes/abc/index.html": '<script src="pipes.js"></script>',
    "vendor/pipes/abc/pipes.js": "pipes",
    "vendor/webtorrent/webtorrent.min.js": "webtorrent",
    "swf/bike-mania/main.swf": "swf",
    "iframe/doom/index.html":
      'doom ../../dos/doom/doom.jsdos <script src="../../vendor/js-dos/js-dos.js"></script>',
    "iframe/inside-the-firewall/index.html": "firewall",
    "iframe/pink-panther-hokus-pokus/index.html":
      '<script src="../../js/storage-policy.js"></script>',
    "iframe/pink-panther-passport-to-peril/index.html":
      '<script src="../../js/storage-policy.js"></script>',
    "iframe/revcdos/index.html":
      '<script src="../../js/storage-policy.js"></script>',
    "iframe/scummvm/index.html": '<script src="launcher.js"></script>',
    "iframe/scummvm/launcher.js": [
      'const route = "/iframe/scummvm/local-games/peril";',
      'const root = "../../vendor/scummvm/2026.3.0/";',
    ].join("\n"),
    "vendor/scummvm/2026.3.0/data/index.json": JSON.stringify({
      peril: { baseUrl: "/iframe/scummvm/local-games/peril" },
    }),
    "vendor/scummvm/2026.3.0/scummvm.wasm": "scummvm",
    "dos/doom/doom.jsdos": "jsdos",
  });
}

const RUFFLE_WASM = "ruffle_web_bg.QDRSAAAZ.wasm";
const RUFFLE_MVP_WASM = "ruffle_web-wasm_mvp_bg.UMWKJ7EM.wasm";
const ruffleRuntime = {
  "ruffle.js": `load("./${RUFFLE_WASM}", "./${RUFFLE_MVP_WASM}")`,
  [RUFFLE_WASM]: "wasm",
  [RUFFLE_MVP_WASM]: "mvp wasm",
};

async function addGeneratedRuntime(root: string): Promise<void> {
  await writeFiles(join(root, "js"), ruffleRuntime);
}

const VERSION = "26.07.28-abcdef1";

// The build steps between installing packages and writing the worker.
async function prepareSite(root: string, version = VERSION) {
  const paths = new BuildPaths(root);
  await prepareEntryPoints(paths, version);
  await prepareDoomPackage(paths);
  const addressed = await addressContent(paths);
  await writeOfflineGameManifest(paths, version, addressed);
  const manifestName = await versionOfflineGameManifest(paths);
  await writeVersionMetadata(paths, version, {
    offlineManifestPath: join(root, manifestName),
  });
  return { addressed, manifestName, paths };
}

async function fileSnapshot(root: string): Promise<Map<string, Uint8Array>> {
  const snapshot = new Map<string, Uint8Array>();
  async function visit(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile())
        snapshot.set(relative(root, path), await readFile(path));
    }
  }
  await visit(root);
  return snapshot;
}

describe("npm runtime installation", () => {
  test("copies Ruffle runtime files from a package directory", async () => {
    const root = await makeTemporaryDirectory();
    const source = join(root, "package");
    const jsDir = join(root, "js");
    await writeFiles(source, {
      "ruffle.js": `load("./${RUFFLE_WASM}")`,
      "ruffle.js.map": "map",
      [RUFFLE_WASM]: "wasm",
      "nested/ignored.js": "ignored",
      "README.md": "docs",
    });
    await installRuffle(jsDir, source);

    expect(await Bun.file(join(jsDir, "ruffle.js")).exists()).toBeTrue();
    expect(await Bun.file(join(jsDir, RUFFLE_WASM)).exists()).toBeTrue();
    expect(await Bun.file(join(jsDir, "ignored.js")).exists()).toBeFalse();
    expect(await Bun.file(join(jsDir, "README.md")).exists()).toBeFalse();
  });

  test("rejects incomplete Ruffle packages", async () => {
    const root = await makeTemporaryDirectory();
    const source = join(root, "package");
    await writeFiles(source, {
      "ruffle.js": `load("./unhashed.wasm")`,
      "unhashed.wasm": "wasm",
    });
    await expect(installRuffle(join(root, "js"), source)).rejects.toThrow(
      "missing required runtime",
    );
    const oneMissing = join(root, "one-missing");
    await writeFiles(oneMissing, {
      "ruffle.js": ruffleRuntime["ruffle.js"],
      [RUFFLE_WASM]: "wasm",
    });
    await expect(installRuffle(join(root, "js"), oneMissing)).rejects.toThrow(
      "missing required runtime",
    );
    const noReference = join(root, "no-reference");
    await writeFiles(noReference, {
      "ruffle.js": "ruffle",
      [RUFFLE_WASM]: "wasm",
    });
    await expect(installRuffle(join(root, "js"), noReference)).rejects.toThrow(
      "missing required runtime",
    );
    const noLoader = join(root, "no-loader");
    await writeFiles(noLoader, { [RUFFLE_WASM]: "wasm" });
    await expect(installRuffle(join(root, "js"), noLoader)).rejects.toThrow(
      "missing required runtime",
    );
  });

  test("copies js-dos and WebTorrent browser assets", async () => {
    const root = await makeTemporaryDirectory();
    const jsDosSource = join(root, "js-dos");
    const webtorrentSource = join(root, "webtorrent");
    const output = join(root, "out");
    await writeFiles(jsDosSource, {
      "dist/js-dos.js": "player",
      "dist/js-dos.css": "css",
      "dist/emulators/emulators.js": "emulators",
      "dist/emulators/wdosbox.js": "box",
      "dist/emulators/wdosbox.wasm": "box-wasm",
      "dist/emulators/wlibzip.js": "zip",
      "dist/emulators/wlibzip.wasm": "zip-wasm",
    });
    await writeFiles(webtorrentSource, {
      "dist/webtorrent.min.js": "torrent",
    });

    await installJsDos(output, jsDosSource);
    await installWebtorrent(output, webtorrentSource);

    const paths = new BuildPaths(output);
    expect(await readFile(join(paths.jsDosRoot, "js-dos.js"), "utf8")).toBe(
      "player",
    );
    expect(
      await readFile(
        join(paths.jsDosRoot, "emulators", "wdosbox.wasm"),
        "utf8",
      ),
    ).toBe("box-wasm");
    expect(await readFile(paths.webtorrentJs, "utf8")).toBe("torrent");
  });
});

describe("build metadata", () => {
  test("serves TrueType fonts as WOFF2 and rewrites their references", async () => {
    const root = await makeTemporaryDirectory();
    const trueType = new Uint8Array([0, 1, 0, 0, 7, 7]);
    await mkdir(join(root, "css", "fonts"), { recursive: true });
    await writeFile(join(root, "css", "fonts", "tahoma.ttf"), trueType);
    await writeFile(join(root, "css", "fonts", "note.ttf"), "not a font");
    await writeFile(
      join(root, "css", "fonts.css"),
      '@font-face { src: url("fonts/tahoma.ttf") format("truetype"); }',
    );
    await writeFile(
      join(root, "index.html"),
      '<link rel="preload" href="css/fonts/tahoma.ttf" as="font" type="font/ttf" crossorigin />',
    );

    const converted = await compressFonts(new BuildPaths(root), async (input) =>
      input.slice(4),
    );

    expect(converted).toEqual(["tahoma.ttf"]);
    expect(await readFile(join(root, "css", "fonts", "tahoma.woff2"))).toEqual(
      Buffer.from([7, 7]),
    );
    expect(
      await Bun.file(join(root, "css", "fonts", "tahoma.ttf")).exists(),
    ).toBeFalse();
    expect(
      await Bun.file(join(root, "css", "fonts", "note.ttf")).exists(),
    ).toBeTrue();
    expect(await readFile(join(root, "css", "fonts.css"), "utf8")).toBe(
      '@font-face { src: url("fonts/tahoma.woff2") format("woff2"); }',
    );
    expect(await readFile(join(root, "index.html"), "utf8")).toBe(
      '<link rel="preload" href="css/fonts/tahoma.woff2" as="font" type="font/woff2" crossorigin />',
    );
  });

  test("uses the commit date and short revision", () => {
    const outputs = ["2026-07-28", "abcdef123456"];
    const git = () => outputs.shift() ?? "";
    expect(getDeploymentVersion("main", "/tmp", git)).toBe("26.07.28-abcdef1");
  });

  test("rejects invalid git output", () => {
    for (const [date, revision, message] of [
      ["not-a-date", "abcdef1", "invalid commit date: not-a-date"],
      ["x2026-07-28", "abcdef1", "invalid commit date: x2026-07-28"],
      ["2026-07-28x", "abcdef1", "invalid commit date: 2026-07-28x"],
      ["2026-07-28", "xabcdef1", "invalid revision: xabcdef1"],
      ["2026-07-28", "abcdef1x", "invalid revision: abcdef1x"],
    ]) {
      const outputs = [date, revision];
      const git = () => outputs.shift() ?? "";
      expect(() => getDeploymentVersion("HEAD", "/tmp", git)).toThrow(message);
    }
  });

  test("names files by content and writes matching manifests", async () => {
    const root = await makeTemporaryDirectory();
    await makeSource(root);
    await addGeneratedRuntime(root);
    const { addressed, manifestName, paths } = await prepareSite(root);
    const final = (path: string) => addressed.files.get(path)!;

    const html = await readFile(paths.html, "utf8");
    const main = await readFile(join(root, final("js/main.js")), "utf8");
    expect(main).toContain(`const APP_VERSION = "${VERSION}";`);
    expect(html).toContain(
      `<meta name="astro-version" content="${VERSION}" />`,
    );
    expect(html).toContain("startup recovery");
    expect(html).not.toContain("startup-recovery.js");
    expect(addressed.files.has("js/startup-recovery.js")).toBeFalse();
    for (const path of [
      "js/main.js",
      "js/games.js",
      "js/dialogs.js",
      "js/shell-cache.js",
      "js/offline.js",
      "js/shell/desktop.js",
      "apps/index.js",
      "css/main.css",
      "css/shell/desktop.css",
      "vendor/fflate/index.js",
      "favicon.ico",
      "assets/xp/bliss.jpg",
    ]) {
      expect(final(path)).toMatch(/\.[a-f0-9]{8}\.[a-z]+$/);
      expect(html).toContain(`"${final(path)}"`);
      expect(await Bun.file(join(root, path)).exists()).toBeFalse();
    }
    expect(html).toContain(
      `content="https://xp.4st.li/${final("assets/xp/bliss.jpg")}"`,
    );
    // Ruffle's WebAssembly files already carry a hash and keep their names.
    expect(final(`js/${RUFFLE_WASM}`)).toBe(`js/${RUFFLE_WASM}`);
    expect(final(`js/${RUFFLE_MVP_WASM}`)).toBe(`js/${RUFFLE_MVP_WASM}`);
    expect(html).toContain(`content="${final("js/ruffle.js")}"`);
    expect(html).toContain(
      `window.ASTRO_OFFLINE_MANIFEST_URL="${manifestName}"`,
    );
    expect(manifestName).toMatch(/^offline-games\.[a-f0-9]{8}\.json$/);
    const capture = await readFile(paths.captureHtml, "utf8");
    expect(capture).toContain(`"${final("js/ruffle.js")}"`);
    expect(capture).toContain(`"${final("js/games.js")}"`);
    expect(capture).toContain("window.ASTRO_GAME_ROOTS=");

    expect(main).toContain(`"${final("assets/xp/sounds/startup.wav")}"`);
    expect(main).toMatch(/"vendor\/pipes\/abc\.[a-f0-9]{16}\/index\.html"/);
    expect(await readFile(join(root, final("css/main.css")), "utf8")).toBe(
      [
        `@font-face { src: url("${final("css/fonts/test.ttf").slice(4)}"); }`,
        `body { background: url("../${final("assets/xp/bliss.jpg")}"); }`,
      ].join("\n"),
    );
    expect(
      await readFile(join(root, final("apps/catalog.js")), "utf8"),
    ).toContain(`"${final("assets/xp/icons/paint.png")}"`);
    // Provenance files are shipped as they are.
    expect(
      await readFile(join(root, final("assets/icons/SOURCES.json")), "utf8"),
    ).toBe('{"file":"assets/icons/game.png"}');
    const games = await readFile(join(root, final("js/games.js")), "utf8");
    expect(games).toContain(`"${final("assets/icons/game.png")}"`);
    // Games are found through ASTRO_GAME_ROOTS, not literal paths.
    expect(games).toContain('"swf/bike-mania/main.swf"');

    const manifest = JSON.parse(
      await readFile(join(root, manifestName), "utf8"),
    );
    expect(manifest.games["bike-mania"].files[0].integrity).toMatch(
      /^sha384-[A-Za-z0-9+/]+={0,2}$/,
    );
    for (const gameId of [
      "pink-panther-hokus-pokus",
      "pink-panther-passport-to-peril",
      "revcdos",
    ]) {
      expect(
        await readFile(
          join(root, manifest.games[gameId].root, "index.html"),
          "utf8",
        ),
      ).toContain(`"../../${final("js/storage-policy.js")}"`);
    }
    expect(manifest.games["pink-panther-hokus-pokus"].runtime).toBe("scummvm");
    expect(manifest.games["pink-panther-passport-to-peril"].runtime).toBe(
      "scummvm",
    );
    expect(addressed.packages.has("iframe/scummvm")).toBe(false);
    expect(manifest.games.scummvm).toBeUndefined();
    expect(manifest.runtime.revision).toMatch(/^[a-f0-9]{16}$/);
    expect(manifest.runtimes.scummvm.revision).toMatch(/^[a-f0-9]{16}$/);
    expect(
      manifest.runtimes.scummvm.files.map(({ url }: { url: string }) => url),
    ).toEqual(
      [
        "iframe/scummvm/index.html",
        "iframe/scummvm/launcher.js",
        "vendor/scummvm/2026.3.0/data/index.json",
        "vendor/scummvm/2026.3.0/scummvm.wasm",
      ]
        .map(final)
        .sort(),
    );
    expect(
      await readFile(join(root, final("iframe/scummvm/launcher.js")), "utf8"),
    ).toContain(
      `"../../${addressed.packages.get("vendor/scummvm/2026.3.0")}/"`,
    );
    expect(
      manifest.runtime.files.map(({ url }: { url: string }) => url),
    ).toEqual([`js/${RUFFLE_MVP_WASM}`, `js/${RUFFLE_WASM}`]);
    expect(PRECACHE_FILE_SUFFIXES.has(".ttf")).toBeTrue();
    expect(PRECACHE_FILE_SUFFIXES.has(".bmp")).toBeTrue();
    expect(PRECACHE_FILE_SUFFIXES.has(".data")).toBeTrue();

    const metadata = JSON.parse(await readFile(paths.versionJson, "utf8"));
    expect(metadata.offlineBytes).toBeGreaterThan(0);
    expect(metadata.bundledGameBytes).toBeGreaterThan(0);
    expect(Number.isFinite(Date.parse(metadata.releasedAt))).toBeTrue();
    expect(metadata.stabilityDelayMs).toBe(6 * 60 * 60 * 1000);
    expect(manifest.version).toBe(VERSION);
    expect(manifest.games["bike-mania"].type).toBe("swf");
    expect(manifest.games["bike-mania"].root).toBe(
      `${addressed.packages.get("swf/bike-mania")}/`,
    );
    expect(manifest.games.doom.type).toBe("iframe");
    expect(
      manifest.games.doom.files.map(({ url }: { url: string }) => url),
    ).toEqual([
      `${manifest.games.doom.root}dos/doom/doom.jsdos`,
      `${manifest.games.doom.root}index.html`,
    ]);
    expect(
      await readFile(
        join(root, manifest.games.doom.root, "index.html"),
        "utf8",
      ),
    ).toBe(
      `doom dos/doom/doom.jsdos <script src="../../${addressed.packages.get("vendor/js-dos")}/js-dos.js"></script>`,
    );
    expect(await readdir(root)).not.toContain("dos");
    const configuredRoots = JSON.parse(
      html.match(/window\.ASTRO_GAME_ROOTS=Object\.freeze\((\{[^<]+\})\)/)![1],
    );
    expect(configuredRoots).toEqual(
      Object.fromEntries(
        Object.entries(manifest.games).map(([id, game]: [string, any]) => [
          id,
          game.root,
        ]),
      ),
    );
    expect(metadata.bundledGameBytes).toBe(
      manifest.runtime.bytes +
        Object.values(manifest.runtimes).reduce(
          (total: number, runtime: any) => total + runtime.bytes,
          0,
        ) +
        Object.values(manifest.games).reduce(
          (total: number, game: any) => total + game.bytes,
          0,
        ),
    );
    expect({
      revision: metadata.revision,
      version: metadata.version,
    }).toEqual({ revision: "abcdef1", version: VERSION });
  });

  test("keeps game revisions when only the release changes", async () => {
    const first = await makeTemporaryDirectory();
    const second = await makeTemporaryDirectory();
    for (const root of [first, second]) {
      await makeSource(root);
      await addGeneratedRuntime(root);
    }
    await writeFile(join(second, "js", "dialogs.js"), "dialogs v2");
    const one = await prepareSite(first);
    const two = await prepareSite(second, "26.07.29-1234567");
    expect(two.addressed.packages.get("swf/bike-mania")).toBe(
      one.addressed.packages.get("swf/bike-mania"),
    );
    expect(two.addressed.files.get("assets/xp/bliss.jpg")).toBe(
      one.addressed.files.get("assets/xp/bliss.jpg"),
    );
    expect(two.addressed.files.get("js/dialogs.js")).not.toBe(
      one.addressed.files.get("js/dialogs.js"),
    );
  });

  test("fails when the entry points can't be prepared", async () => {
    const root = await makeTemporaryDirectory();
    await makeSource(root);
    await editFile(join(root, "index.html"), (html) =>
      html.replace('<meta name="astro-version" content="development" />', ""),
    );
    await expect(
      prepareEntryPoints(new BuildPaths(root), VERSION),
    ).rejects.toThrow("Could not update the deployment version");
  });
});

describe("service worker and artifact validation", () => {
  const workerScripts = {
    "js/shell-cache.11111111.js": "shell cache",
    "js/offline-worker.12345678.js": "offline worker",
    "js/shell-worker.87654321.js": "shell worker",
  };

  test("precaches bitmap artwork and Pinball data with revisions", async () => {
    const root = await makeTemporaryDirectory();
    await writeFiles(root, {
      "index.html": "final index",
      "capture.html": "capture",
      ...workerScripts,
      "assets/xp/Chess.12345678.bmp": "bitmap",
      "apps/pinball/runtime.0123456789abcdef/SpaceCadetPinball.data":
        "pinball data",
    });

    const log = spyOn(console, "log").mockImplementation(() => {});
    try {
      await generateServiceWorker(root, VERSION);
      expect(log.mock.calls).toEqual([
        ["Generating service worker..."],
        ["  - Service worker precaches 5 files"],
      ]);
    } finally {
      log.mockRestore();
    }

    const worker = await readFile(join(root, "sw.js"), "utf8");
    expect(() => new Function("self", "importScripts", worker)).not.toThrow();
    const manifest = JSON.parse(
      worker.match(/^self\.__ASTRO_XP_PRECACHE__=(.*);$/m)![1],
    );
    expect(manifest).toEqual([
      precached(
        "pinball data",
        "apps/pinball/runtime.0123456789abcdef/SpaceCadetPinball.data",
      ),
      precached("bitmap", "assets/xp/Chess.12345678.bmp"),
      { fixed: true, ...precached("capture", "capture.html") },
      { fixed: true, ...precached("final index", "index.html") },
      precached("shell cache", "js/shell-cache.11111111.js"),
    ]);
    expect(worker).toContain(
      'importScripts("js/shell-cache.11111111.js","js/offline-worker.12345678.js","js/shell-worker.87654321.js");',
    );
    expect(worker).toContain(`self.__ASTRO_XP_VERSION__="${VERSION}";`);
    expect(await readFile(join(root, `sw.${VERSION}.js`), "utf8")).toBe(
      `${worker}\nself.__ASTRO_XP_IMMUTABLE_WORKER__=true;\n`,
    );
    await validatePrecacheIntegrity(root);
    await writeFile(join(root, "index.html"), "changed after generation");
    await expect(validatePrecacheIntegrity(root)).rejects.toThrow(
      "invalid integrity: index.html",
    );
  });

  test("leaves out ignored, hidden, unknown and oversized files", async () => {
    const root = await makeTemporaryDirectory();
    await writeFiles(root, {
      "index.html": "index",
      "version.json": "{}",
      "sw.js": "worker",
      [`sw.${VERSION}.js`]: "worker",
      "assets/xp/SOURCES.json": "{}",
      "swf/game/main.swf": "swf",
      "iframe/game/index.html": "iframe",
      "dos/doom/doom.jsdos": "dos",
      "vendor/scummvm/scummvm.js": "scummvm",
      [`js/${RUFFLE_WASM}`]: "ruffle",
      "js/offline-worker.12345678.js": "offline worker",
      "js/shell-worker.87654321.js": "shell worker",
      "js/main.js": "main",
      ".hidden/file.js": "hidden",
      "notes.txt": "text",
      "apps/pinball/runtime/large.wasm": "x",
    });
    await writeFile(
      join(root, "apps/pinball/runtime/large.wasm"),
      new Uint8Array(25_000_001),
    );

    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(
        (await createPrecacheManifest(root, "prefix/")).map(({ url }) => url),
      ).toEqual(["prefix/index.html", "prefix/js/main.js"]);
      expect(warn).toHaveBeenCalledWith(
        "  - Skipping precache for oversized apps/pinball/runtime/large.wasm",
      );
    } finally {
      warn.mockRestore();
    }
    await writeFile(
      join(root, "apps/pinball/runtime/limit.data"),
      new Uint8Array(25_000_000),
    );
    expect(
      (await createPrecacheManifest(root, "prefix/")).map(({ url }) => url),
    ).toContain("prefix/apps/pinball/runtime/limit.data");
  });

  test("accepts a complete artifact and rejects a missing game file", async () => {
    const { root, manifestName } = await makeValidArtifact();
    const manifest = JSON.parse(
      await readFile(join(root, manifestName), "utf8"),
    );
    await unlink(join(root, manifest.games["bike-mania"].root, "main.swf"));
    await expect(validateOutput(root)).rejects.toThrow(
      `references a missing file for bike-mania: ${manifest.games["bike-mania"].root}main.swf`,
    );
  });
});

describe("cache rules", () => {
  test("keeps everything but the entry points forever", async () => {
    const root = await makeTemporaryDirectory();
    await writeFiles(root, {
      "index.html": "",
      "capture.html": "",
      "version.json": "",
      "sw.js": "",
      [`sw.${VERSION}.js`]: "",
      "favicon.12345678.ico": "",
      "js/main.12345678.js": "",
      "swf/game.0123456789abcdef/main.swf": "",
      // Only an exact release worker name keeps a short cache.
      "asw.v1.js": "",
      "sw.v1.js.map": "",
      _headers: "old rules",
    });
    await writeHeaders(root);
    expect(await readFile(join(root, "_headers"), "utf8")).toBe(
      [
        "/asw.v1.js",
        "/favicon.12345678.ico",
        "/js/*",
        "/sw.v1.js.map",
        "/swf/*",
      ]
        .map(
          (path) =>
            `${path}\n  Cache-Control: public, max-age=31536000, immutable\n`,
        )
        .join(""),
    );
  });

  test("knows which names carry their content hash", () => {
    for (const path of [
      "index.html",
      "capture.html",
      "js/main.12345678.js",
      "LICENSE.12345678",
      `js/${RUFFLE_WASM}`,
      `js/${RUFFLE_MVP_WASM}`,
      "swf/game.0123456789abcdef/main.swf",
      "vendor/pipes/abc.0123456789abcdef/sub/index.html",
    ]) {
      expect(isContentAddressed(path)).toBeTrue();
    }
    for (const path of [
      "js/main.js",
      "js/main.1234567.js",
      "swf/game/main.swf",
      "swf/game.0123456789abcdef0/main.swf",
      "game.0123456789abcdef",
      "js/core.ruffle.abc.js",
      `js/${RUFFLE_WASM}.map`,
      `${RUFFLE_WASM}`,
      "js/ruffle_web_bg.qdrsaaaz.wasm",
      "js/ruffle_web_bg.QDRSAAA.wasm",
      "js/other_bg.QDRSAAAZ.wasm",
      `vendor/js/${RUFFLE_WASM}`,
    ]) {
      expect(isContentAddressed(path)).toBeFalse();
    }
  });
});

describe("Doom package", () => {
  test("moves the game data into the game and keeps other DOS data", async () => {
    const root = await makeTemporaryDirectory();
    await writeFiles(root, {
      "iframe/doom/index.html": "../../dos/doom/doom.jsdos",
      "dos/doom/doom.jsdos": "doom",
      "dos/other/other.jsdos": "other",
    });
    await prepareDoomPackage(new BuildPaths(root));
    expect(await readFile(join(root, "iframe/doom/index.html"), "utf8")).toBe(
      "dos/doom/doom.jsdos",
    );
    expect(
      await readFile(join(root, "iframe/doom/dos/doom/doom.jsdos"), "utf8"),
    ).toBe("doom");
    expect(await readdir(join(root, "dos"))).toEqual(["other"]);
  });

  test("needs exactly one data reference and skips missing games", async () => {
    const root = await makeTemporaryDirectory();
    await prepareDoomPackage(new BuildPaths(root));
    await writeFiles(root, {
      "iframe/doom/index.html": "no data",
      "dos/doom/doom.jsdos": "doom",
    });
    await expect(prepareDoomPackage(new BuildPaths(root))).rejects.toThrow(
      "Could not package the Doom game data",
    );
  });
});

describe("atomic build", () => {
  test("keeps temporary build directories out of git status", async () => {
    const result = Bun.spawnSync(
      ["git", "check-ignore", ".dist-build-example/output/index.html"],
      {
        cwd: join(import.meta.dir, ".."),
        stderr: "pipe",
        stdout: "pipe",
      },
    );

    expect(result.success).toBe(true);
    expect(result.stdout.toString()).toContain(".dist-build-example");
  });

  test("does not mutate source and replaces old output", async () => {
    const project = await makeTemporaryDirectory();
    const source = join(project, "site");
    const output = join(project, "dist");
    await makeSource(source);
    const fileTime = new Date("2001-02-03T04:05:06.000Z");
    await utimes(join(source, "assets/xp/bliss.jpg"), fileTime, fileTime);
    const originalFiles = await fileSnapshot(source);
    await build({
      sourceDir: source,
      outputDir: output,
      version: "26.07.28-abcdef0",
      installRuffle: async (jsDir) => writeFiles(jsDir, ruffleRuntime),
    });
    await writeFile(join(output, "stale.12345678.txt"), "stale");

    await build({
      sourceDir: source,
      outputDir: output,
      version: "26.07.28-abcdef1",
      releasedAt: "2026-07-28T12:00:00.000Z",
      stabilityDelayMs: 2 * 60 * 60 * 1000,
      installRuffle: async (jsDir) => writeFiles(jsDir, ruffleRuntime),
    });

    const currentFiles = await fileSnapshot(source);
    expect([...currentFiles.keys()]).toEqual([...originalFiles.keys()]);
    for (const [path, bytes] of originalFiles) {
      expect(currentFiles.get(path)).toEqual(bytes);
    }
    expect(
      await Bun.file(join(output, "stale.12345678.txt")).exists(),
    ).toBeFalse();
    expect(await Bun.file(join(output, "sw.js")).exists()).toBeTrue();
    expect((await readdir(project)).sort()).toEqual(["dist", "site"]);
    expect(
      await Bun.file(join(output, "sw.26.07.28-abcdef1.js")).exists(),
    ).toBeTrue();
    expect(await readdir(output)).not.toContain("releases");
    expect(
      await Bun.file(join(output, "offline-games.json")).exists(),
    ).toBeFalse();
    const rootHtml = await readFile(join(output, "index.html"), "utf8");
    expect(rootHtml).not.toContain("<base");
    // Files keep the times from the source tree.
    const wallpaper = (await readdir(join(output, "assets/xp"))).find((name) =>
      name.startsWith("bliss."),
    )!;
    expect(
      (await stat(join(output, "assets/xp", wallpaper))).mtime.getTime(),
    ).toBe(fileTime.getTime());
    const metadata = JSON.parse(
      await readFile(join(output, "version.json"), "utf8"),
    );
    expect(metadata.offlineBytes).toBeGreaterThan(0);
    expect(metadata.bundledGameBytes).toBeGreaterThan(0);
    expect(metadata.revision).toBe("abcdef1");
    expect(metadata.version).toBe("26.07.28-abcdef1");
    expect(metadata.releasedAt).toBe("2026-07-28T12:00:00.000Z");
    expect(metadata.stabilityDelayMs).toBe(2 * 60 * 60 * 1000);
    const headers = await readFile(join(output, "_headers"), "utf8");
    for (const path of ["/js/*", "/swf/*", "/vendor/*"]) {
      expect(headers).toContain(
        `${path}\n  Cache-Control: public, max-age=31536000, immutable\n`,
      );
    }
    expect(headers).not.toMatch(/^\/(index\.html|sw\.|version\.json)/m);

    await writeFiles(output, { "assets/xp/extra.png": "extra" });
    await expect(validateOutput(output)).rejects.toThrow(
      "files not named by their content: assets/xp/extra.png",
    );
  });

  test("hashes and precaches the TIFF worker bundle and rejects a broken decoder", async () => {
    const project = await makeTemporaryDirectory();
    const sourceDir = join(project, "site");
    const outputDir = join(project, "dist");
    await makeSource(sourceDir);
    const decoder = "apps/core/tiff-preview.js";
    const client = "apps/core/tiff-preview-client.js";
    const worker = "apps/core/tiff-preview-worker.js";
    await writeFiles(sourceDir, {
      "apps/index.js":
        'export { createTiffPreviewDecoder } from "./core/tiff-preview-client.js";',
      [client]: await Bun.file(
        new URL(`../site/${client}`, import.meta.url),
      ).text(),
      "apps/core/preview-worker-client.js": await Bun.file(
        new URL("../site/apps/core/preview-worker-client.js", import.meta.url),
      ).text(),
      [worker]: await Bun.file(
        new URL(`../site/${worker}`, import.meta.url),
      ).text(),
      [decoder]:
        'export const decodeTiffPreview = async () => "Bundled TIFF preview";',
    });
    const options = {
      sourceDir,
      outputDir,
      version: "26.07.28-abcdef0",
      installRuffle: async (jsDir: string) => writeFiles(jsDir, ruffleRuntime),
    };
    await build(options);
    const files = await fileSnapshot(outputDir);
    const entry = [...files.keys()].find((path) =>
      /^apps\/index\.[\w]+\.js$/.test(path),
    )!;
    const builtClient = [...files.keys()].find((path) =>
      /^apps\/core\/tiff-preview-client\.[\w]+\.js$/.test(path),
    )!;
    const builtWorker = [...files.keys()].find((path) =>
      /^apps\/core\/tiff-preview-worker\.[\w]+\.js$/.test(path),
    )!;
    expect(files.get(entry)?.toString()).toContain(
      `./core/${basename(builtClient)}`,
    );
    expect(files.get(builtClient)?.toString()).toContain(
      `new URL("./${basename(builtWorker)}", import.meta.url)`,
    );
    expect(files.get(builtWorker)?.toString()).toContain(
      "Bundled TIFF preview",
    );
    expect(
      [...files.keys()].some((path) =>
        /^apps\/core\/tiff-preview\./.test(path),
      ),
    ).toBeFalse();
    const serviceWorker = files.get("sw.26.07.28-abcdef0.js")?.toString();
    expect(serviceWorker).toContain(builtClient);
    expect(serviceWorker).toContain(builtWorker);
    await validatePrecacheIntegrity(outputDir);

    await writeFile(join(sourceDir, decoder), 'import "./no-such-codec.js";');
    await expect(build(options)).rejects.toThrow(
      "Could not bundle TIFF preview worker",
    );
    expect(await Bun.file(join(outputDir, builtWorker)).exists()).toBeTrue();
  });

  test("the hashed offline AVI worker loads its hashed Wasm and decodes MP42", async () => {
    const project = await makeTemporaryDirectory();
    const sourceDir = join(project, "site");
    const outputDir = join(project, "dist");
    await makeSource(sourceDir);
    await symlink(
      join(import.meta.dir, "../node_modules"),
      join(project, "node_modules"),
      "dir",
    );
    const paths = [
      "apps/core/avi-preview-client.js",
      "apps/core/preview-worker-client.js",
      "apps/core/avi-preview-worker.js",
      "apps/core/avi-preview.js",
      "apps/core/preview-png.js",
      "js/shell/start-menu.js",
      "vendor/ffmpeg/avi-preview.wasm",
      "vendor/ffmpeg/source.html",
      "vendor/ffmpeg/avi-preview.c",
      "vendor/ffmpeg/build-avi-preview.sh",
    ];
    const sourceArchive = "vendor/ffmpeg/ffmpeg-9.1.tar.xz";
    await writeFiles(sourceDir, {
      "apps/index.js":
        'export { createAviPreviewDecoder } from "./core/avi-preview-client.js";',
      [sourceArchive]: "FFmpeg source archive",
      ...Object.fromEntries(
        await Promise.all(
          paths.map(async (path) => [
            path,
            new Uint8Array(
              await Bun.file(
                new URL(`../site/${path}`, import.meta.url),
              ).arrayBuffer(),
            ),
          ]),
        ),
      ),
    });
    await build({
      sourceDir,
      outputDir,
      version: "26.07.28-abcdef0",
      installRuffle: async (jsDir: string) => writeFiles(jsDir, ruffleRuntime),
    });
    const files = await fileSnapshot(outputDir);
    const find = (pattern: RegExp) => {
      const path = [...files.keys()].find((name) => pattern.test(name));
      if (!path) throw new Error(`Missing release file matching ${pattern}`);
      return path;
    };
    const clientPath = find(/^apps\/core\/avi-preview-client\.\w+\.js$/);
    const workerPath = find(/^apps\/core\/avi-preview-worker\.\w+\.js$/);
    const wasmPath = find(/^vendor\/ffmpeg\.[a-f0-9]{16}\/avi-preview\.wasm$/);
    expect(files.get(clientPath)?.toString()).toContain(
      `"./${basename(workerPath)}"`,
    );
    expect(files.get(workerPath)?.toString()).toContain(`"../../${wasmPath}"`);
    const packagePath = dirname(wasmPath);
    const archivePath = `${packagePath}/ffmpeg-9.1.tar.xz`;
    const noticesPath = `${packagePath}/source.html`;
    const notices = files.get(noticesPath)?.toString();
    const menuPath = find(/^js\/shell\/start-menu\.\w+\.js$/);
    expect(files.get(menuPath)?.toString()).toContain(`href="/${noticesPath}"`);
    for (const name of [
      "ffmpeg-9.1.tar.xz",
      "avi-preview.c",
      "build-avi-preview.sh",
    ]) {
      expect(files.has(`${packagePath}/${name}`)).toBeTrue();
      expect(notices).toContain(`href="./${name}" download="${name}"`);
    }
    const manifest = files.get("sw.26.07.28-abcdef0.js")?.toString();
    for (const path of [clientPath, workerPath, wasmPath]) {
      expect(manifest).toContain(path);
    }
    expect(manifest).not.toContain(archivePath);
    await validatePrecacheIntegrity(outputDir);

    const encoded = Buffer.from(
      await Bun.file(
        new URL("./fixtures/mp42-red.avi", import.meta.url),
      ).arrayBuffer(),
    ).toString("base64");
    // A file URL models a release with zero network access. The real worker
    // must resolve and load its adjacent hashed assets to answer.
    const worker = new Worker(join(outputDir, workerPath), { type: "module" });
    try {
      const png = await new Promise<string | null>((resolve, reject) => {
        worker.onmessage = ({ data }) => resolve(data);
        worker.onerror = ({ message }) => reject(new Error(message));
        worker.postMessage(`data:video/x-msvideo;base64,${encoded}`);
      });
      expect(png).toStartWith("data:image/png;base64,");
    } finally {
      worker.terminate();
    }
  });

  test("preserves previous output after a failed build", async () => {
    const project = await makeTemporaryDirectory();
    const source = join(project, "site");
    const output = join(project, "dist");
    await makeSource(source);
    await build({
      sourceDir: source,
      outputDir: output,
      version: "26.07.28-abcdef0",
      installRuffle: async (jsDir) => writeFiles(jsDir, ruffleRuntime),
    });
    await writeFile(join(output, "previous.12345678.txt"), "keep");

    await expect(
      build({
        sourceDir: source,
        outputDir: output,
        version: "26.07.28-abcdef1",
        installRuffle: async () => {
          throw new Error("network failed");
        },
      }),
    ).rejects.toThrow("network failed");
    expect(await readFile(join(output, "previous.12345678.txt"), "utf8")).toBe(
      "keep",
    );
    expect((await readdir(project)).sort()).toEqual(["dist", "site"]);
  });

  test("rejects output inside the source tree", async () => {
    const project = await makeTemporaryDirectory();
    const source = join(project, "site");
    await makeSource(source);
    await expect(
      build({
        sourceDir: source,
        outputDir: join(source, "dist"),
        version: "26.07.28-abcdef1",
      }),
    ).rejects.toThrow("outside");
  });
});

describe("build inputs and release metadata validation", () => {
  test("CLI defaults and explicit paths, revision and delay are parsed consistently", () => {
    expect(DEFAULT_OUTPUT_DIR).toBe(join(import.meta.dir, "..", "dist"));
    expect(parseBuildArguments([])).toEqual({
      outputDir: DEFAULT_OUTPUT_DIR,
      revision: "HEAD",
      sourceDir: join(import.meta.dir, "..", "site"),
      stabilityDelayMs: DEFAULT_UPDATE_STABILITY_DELAY_MS,
    });
    expect(
      parseBuildArguments([
        "--output",
        "/tmp/synthetic-build",
        "--revision",
        "deadbee",
        "--update-delay-hours",
        "1.5",
      ]),
    ).toMatchObject({
      outputDir: "/tmp/synthetic-build",
      revision: "deadbee",
      stabilityDelayMs: 5400000,
    });
    expect(
      parseBuildArguments([
        "--output",
        "relative-dist",
        "--update-delay-hours",
        "0",
      ]).outputDir,
    ).toEndWith("/relative-dist");
  });
  for (const [args, message] of [
    [["--output"], "--output requires a value"],
    [["--revision"], "--revision requires a value"],
    [["--update-delay-hours"], "--update-delay-hours requires a value"],
    [["--unknown"], "Unknown argument: --unknown"],
    [["--unknown", "1"], "Unknown argument: --unknown"],
    [
      ["--update-delay-hours", "-1"],
      "--update-delay-hours must be zero or greater",
    ],
    [
      ["--update-delay-hours", "NaN"],
      "--update-delay-hours must be zero or greater",
    ],
    [
      ["--update-delay-hours", "Infinity"],
      "--update-delay-hours must be zero or greater",
    ],
  ] as const) {
    test(`CLI rejects invalid arguments ${args.join(" ")}`, () => {
      expect(() => parseBuildArguments([...args])).toThrow(message);
    });
  }
  test("Git helper reports a real repository revision and rejects invalid repositories", async () => {
    expect(runGit(["rev-parse", "--short=7", "HEAD"])).toMatch(
      /^[a-f0-9]{7,}$/,
    );
    const empty = await makeTemporaryDirectory();
    expect(() => runGit(["rev-parse", "HEAD"], empty)).toThrow(
      "Could not resolve deployment revision with git rev-parse HEAD",
    );
  });
  for (const options of [
    { releasedAt: "invalid" },
    { stabilityDelayMs: -1 },
    { stabilityDelayMs: 0.5 },
    { stabilityDelayMs: Infinity },
  ]) {
    test(`version metadata rejects ${JSON.stringify(options)}`, async () => {
      const root = await makeTemporaryDirectory();
      await writeFiles(root, {
        "offline-games.json": JSON.stringify({
          runtime: { bytes: 7 },
          games: { fake: { bytes: 5 } },
        }),
      });
      await expect(
        writeVersionMetadata(new BuildPaths(root), "26.07.28-abcdef1", options),
      ).rejects.toThrow(
        "releasedAt" in options
          ? "Release time must be a valid date"
          : "Update stability delay must be a non-negative integer",
      );
      expect(await Bun.file(join(root, "version.json")).exists()).toBeFalse();
    });
  }

  test("version metadata takes the revision from the last dash", async () => {
    const root = await makeTemporaryDirectory();
    await writeFiles(root, {
      "offline-games.json": JSON.stringify({
        runtime: { bytes: 7 },
        games: { fake: { bytes: 5 } },
      }),
    });
    await writeVersionMetadata(new BuildPaths(root), "26.07.28-rc-abcdef1");
    expect(
      JSON.parse(await readFile(join(root, "version.json"), "utf8")).revision,
    ).toBe("abcdef1");
  });
});

const sri = (content: string | Uint8Array) =>
  `sha384-${createHash("sha384").update(content).digest("base64")}`;
const shortHash = (content: string | Uint8Array) =>
  createHash("sha384").update(content).digest("hex").slice(0, 8);
const precached = (content: string | Uint8Array, url: string) => ({
  integrity: sri(content),
  revision: shortHash(content),
  url,
});
const precacheWorker = (entries: object[]) =>
  `self.__ASTRO_XP_PRECACHE__=${JSON.stringify(entries)};\n`;

async function makeValidArtifact() {
  const root = await makeTemporaryDirectory();
  await makeSource(root);
  await addGeneratedRuntime(root);
  const { manifestName, paths } = await prepareSite(root);
  await writeHeaders(root);
  await generateServiceWorker(root, VERSION);
  await validateOutput(root);
  return { root, manifestName, paths };
}

type Artifact = Awaited<ReturnType<typeof makeValidArtifact>>;

const editFile = async (path: string, change: (content: string) => string) =>
  writeFile(path, change(await readFile(path, "utf8")));

// Rewrites the offline manifest under its new content hash.
async function rewriteManifest(
  { root, manifestName, paths }: Artifact,
  change: (manifest: any) => void,
) {
  const manifest = JSON.parse(await readFile(join(root, manifestName), "utf8"));
  change(manifest);
  const content = JSON.stringify(manifest);
  const nextName = `offline-games.${shortHash(content)}.json`;
  await unlink(join(root, manifestName));
  await writeFile(join(root, nextName), content);
  await editFile(paths.html, (html) => html.replace(manifestName, nextName));
}

const jsFile = async (root: string, pattern: RegExp) =>
  join(
    root,
    "js",
    (await readdir(join(root, "js"))).find((name) => pattern.test(name))!,
  );

describe("build output validation failures", () => {
  const cases: [string, (artifact: Artifact) => Promise<unknown>, string][] = [
    [
      "a missing version file",
      ({ paths }) => unlink(paths.versionJson),
      "missing required file: version.json",
    ],
    [
      "a file not named by its content",
      ({ root }) => writeFiles(root, { "assets/xp/extra.png": "extra" }),
      "files not named by their content: assets/xp/extra.png",
    ],
    [
      "a reference to a missing file",
      ({ paths }) =>
        editFile(
          paths.html,
          (html) => `${html}\n<img src="assets/xp/missing.12345678.png?x=1">`,
        ),
      "references a missing file: assets/xp/missing.12345678.png",
    ],
    [
      "a reference to an unrenamed script",
      ({ paths }) =>
        editFile(paths.html, (html) =>
          html.replace(/js\/dialogs\.[a-f0-9]{8}\.js/, "js/dialogs.js"),
        ),
      "references a missing file: js/dialogs.js",
    ],
    [
      "an unversioned offline manifest reference",
      ({ paths }) =>
        editFile(paths.html, (html) =>
          html.replace("ASTRO_OFFLINE_MANIFEST_URL", "ASTRO_MANIFEST"),
        ),
      "no versioned offline game manifest",
    ],
    [
      "a missing shell cache",
      async ({ root }) => unlink(await jsFile(root, /^shell-cache\./)),
      "no uniquely hashed shell cache",
    ],
    [
      "a missing offline worker",
      async ({ root }) => unlink(await jsFile(root, /^offline-worker\./)),
      "no uniquely hashed offline worker",
    ],
    [
      "a missing shell worker",
      async ({ root }) => unlink(await jsFile(root, /^shell-worker\./)),
      "no uniquely hashed shell worker",
    ],
    [
      "a missing Ruffle WebAssembly module",
      ({ root }) => unlink(join(root, "js", RUFFLE_MVP_WASM)),
      "no Ruffle WebAssembly",
    ],
    [
      "a missing Ruffle loader",
      ({ paths }) =>
        editFile(paths.html, (html) =>
          html.replace(/<meta name="astro-ruffle-src"[^>]*>/, ""),
        ),
      "no versioned Ruffle loader",
    ],
    [
      "missing Ruffle WebAssembly modules",
      async ({ root }) => {
        for (const name of await readdir(join(root, "js")))
          if (name.endsWith(".wasm")) await unlink(join(root, "js", name));
      },
      "no Ruffle WebAssembly",
    ],
    [
      "unreadable version metadata",
      ({ paths }) => writeFile(paths.versionJson, "{"),
      "invalid version metadata",
    ],
    [
      "unexpected version metadata fields",
      ({ paths }) =>
        editFile(paths.versionJson, (json) =>
          JSON.stringify({ ...JSON.parse(json), extra: true }),
        ),
      "invalid version metadata",
    ],
    [
      "an empty offline download",
      ({ paths }) =>
        editFile(paths.versionJson, (json) =>
          JSON.stringify({ ...JSON.parse(json), offlineBytes: 0 }),
        ),
      "invalid offline download size",
    ],
    [
      "inconsistent version metadata",
      ({ paths }) =>
        editFile(paths.versionJson, (json) =>
          JSON.stringify({ ...JSON.parse(json), revision: "fedcba9" }),
        ),
      "inconsistent version metadata",
    ],
    [
      "an unreadable offline manifest",
      async (artifact) => {
        const nextName = `offline-games.${shortHash("{")}.json`;
        await unlink(join(artifact.root, artifact.manifestName));
        await writeFile(join(artifact.root, nextName), "{");
        await editFile(artifact.paths.html, (html) =>
          html.replace(artifact.manifestName, nextName),
        );
      },
      "invalid offline game manifest",
    ],
    [
      "an offline manifest for another version",
      (artifact) =>
        rewriteManifest(artifact, (manifest) => {
          manifest.version = "26.07.27-0000000";
        }),
      "invalid offline game manifest",
    ],
    [
      "an offline manifest without games",
      (artifact) =>
        rewriteManifest(artifact, (manifest) => {
          delete manifest.games;
        }),
      "invalid offline game manifest",
    ],
    [
      "unreadable game roots",
      ({ paths }) =>
        editFile(paths.html, (html) =>
          html.replace(
            "ASTRO_GAME_ROOTS=Object.freeze({",
            "ASTRO_GAME_ROOTS=Object.freeze({,",
          ),
        ),
      "no matching versioned game roots",
    ],
    [
      "missing game roots",
      ({ paths }) =>
        editFile(paths.html, (html) =>
          html.replace("ASTRO_GAME_ROOTS", "ASTRO_ROOTS"),
        ),
      "no matching versioned game roots",
    ],
    [
      "a game package without files",
      (artifact) =>
        rewriteManifest(artifact, (manifest) => {
          manifest.games.doom.files = [];
        }),
      "invalid game package for doom",
    ],
    [
      "a game root that doesn't match its revision",
      (artifact) =>
        rewriteManifest(artifact, (manifest) => {
          manifest.games.doom.revision = "0000000000000000";
        }),
      "invalid game package for doom",
    ],
    [
      "a game file outside its root",
      (artifact) =>
        rewriteManifest(artifact, (manifest) => {
          manifest.games.doom.files[0].url = "js/other.js";
        }),
      "invalid game package for doom",
    ],
    [
      "a game file with the wrong integrity",
      (artifact) =>
        rewriteManifest(artifact, (manifest) => {
          manifest.games.doom.files[0].integrity = sri("other");
        }),
      "invalid offline file integrity for doom",
    ],
    [
      "a runtime file with the wrong integrity",
      (artifact) =>
        rewriteManifest(artifact, (manifest) => {
          manifest.runtime.files[0].integrity = sri("other");
        }),
      "invalid offline file integrity for runtime",
    ],
    [
      "a missing shared runtime file",
      (artifact) =>
        rewriteManifest(artifact, (manifest) => {
          manifest.runtimes.scummvm.files[0].url = "vendor/missing.wasm";
        }),
      "references a missing file for scummvm: vendor/missing.wasm",
    ],
    [
      "a runtime without files",
      (artifact) =>
        rewriteManifest(artifact, (manifest) => {
          delete manifest.runtimes;
          manifest.runtime.files = [];
        }),
      "invalid offline game manifest",
    ],
    [
      "a runtime without a file list",
      (artifact) =>
        rewriteManifest(artifact, (manifest) => {
          delete manifest.runtime.files;
        }),
      "invalid offline game manifest",
    ],
    [
      "a manifest without a runtime",
      (artifact) =>
        rewriteManifest(artifact, (manifest) => {
          delete manifest.runtime;
        }),
      "invalid offline game manifest",
    ],
    [
      "an empty bundled game download",
      ({ paths }) =>
        editFile(paths.versionJson, (json) =>
          JSON.stringify({ ...JSON.parse(json), bundledGameBytes: 0 }),
        ),
      "invalid offline download size",
    ],
    [
      "a release time that is not a string",
      ({ paths }) =>
        editFile(paths.versionJson, (json) =>
          JSON.stringify({ ...JSON.parse(json), releasedAt: 0 }),
        ),
      "invalid offline download size",
    ],
    [
      "a negative stability delay",
      ({ paths }) =>
        editFile(paths.versionJson, (json) =>
          JSON.stringify({ ...JSON.parse(json), stabilityDelayMs: -1 }),
        ),
      "invalid offline download size",
    ],
    [
      "a root file named like a release worker",
      ({ root }) => writeFiles(root, { "asw.v1.js": "worker" }),
      "files not named by their content: asw.v1.js",
    ],
    [
      "a release worker with another extension",
      ({ root }) => writeFiles(root, { "sw.v1.js.txt": "worker" }),
      "files not named by their content: sw.v1.js.txt",
    ],
  ];
  test("accepts catalogs without shared runtimes", async () => {
    const artifact = await makeValidArtifact();
    await rewriteManifest(artifact, (manifest) => {
      delete manifest.runtimes;
    });
    await validateOutput(artifact.root);
  });

  for (const [label, mutate, message] of cases)
    test(`rejects ${label}`, async () => {
      const artifact = await makeValidArtifact();
      await mutate(artifact);
      await expect(validateOutput(artifact.root)).rejects.toThrow(message);
    });
});

// A minimal output whose worker lists the given entries.
async function makeWorkerOutput(worker?: string) {
  const root = await makeTemporaryDirectory();
  await writeFiles(root, {
    "index.html": "index",
    "version.json": "{}",
    ...(worker === undefined ? {} : { "sw.js": worker }),
  });
  return root;
}

describe("precache validation failures", () => {
  test("accepts a worker that lists the index", async () => {
    await validatePrecacheIntegrity(
      await makeWorkerOutput(
        precacheWorker([precached("index", "index.html")]),
      ),
    );
    // A site path with one leading slash names a file in the output.
    await validatePrecacheIntegrity(
      await makeWorkerOutput(
        precacheWorker([
          precached("index", "index.html"),
          precached("{}", "/version.json"),
        ]),
      ),
    );
  });

  const cases: [string, string | undefined, string][] = [
    ["a missing worker", undefined, "missing required file: sw.js"],
    [
      "a worker without integrity-protected entries",
      "self.skipWaiting();",
      "no integrity-protected precache entries",
    ],
    [
      "an entry outside the output",
      precacheWorker([precached("x", "../outside.js")]),
      "escapes the build output: ../outside.js",
    ],
    [
      "an entry for a missing file",
      precacheWorker([precached("x", "missing.js")]),
      "references a missing file: missing.js",
    ],
    [
      "an entry with a stale revision",
      precacheWorker([
        { ...precached("{}", "version.json"), revision: "00000000" },
      ]),
      "invalid revision: version.json",
    ],
    [
      "a worker that does not precache the index",
      precacheWorker([precached("{}", "version.json")]),
      "must precache index.html exactly once",
    ],
    [
      "a protocol-relative entry",
      precacheWorker([
        precached("index", "index.html"),
        precached("index", "//index.html"),
      ]),
      "escapes the build output: //index.html",
    ],
    [
      "an entry for the output folder",
      precacheWorker([precached("index", "index.html"), precached("", ".")]),
      "escapes the build output: .",
    ],
    [
      "a manifest line with code after it",
      `${precacheWorker([precached("index", "index.html")]).trimEnd()}//x\n`,
      "no integrity-protected precache entries",
    ],
    [
      "a manifest in a comment",
      `//${precacheWorker([precached("index", "index.html")])}`,
      "no integrity-protected precache entries",
    ],
  ];
  for (const [label, worker, message] of cases)
    test(`rejects ${label}`, async () => {
      await expect(
        validatePrecacheIntegrity(await makeWorkerOutput(worker)),
      ).rejects.toThrow(message);
    });
});

describe("build helpers", () => {
  test("rejects unsafe release versions", async () => {
    const root = await makeTemporaryDirectory();
    await writeFiles(root, {
      "index.html": "index",
      "js/shell-cache.11111111.js": "shell cache",
      "js/offline-worker.12345678.js": "offline worker",
      "js/shell-worker.87654321.js": "shell worker",
    });
    await expect(generateServiceWorker(root, "../escape")).rejects.toThrow(
      "Invalid release version: ../escape",
    );
  });

  test("installs Ruffle from the dependency by default and reports a missing package", async () => {
    const root = await makeTemporaryDirectory();
    await installRuffle(join(root, "js"));
    expect(await readdir(join(root, "js"))).toContain("ruffle.js");
    await expect(
      installRuffle(join(root, "other"), join(root, "missing")),
    ).rejects.toThrow("is not installed");
  });

  test("reports browser packages that are not installed", async () => {
    const root = await makeTemporaryDirectory();
    const missing = join(root, "missing");
    for (const [install, name] of [
      [installFflate, "fflate"],
      [installJsDos, "js-dos"],
      [installWebtorrent, "webtorrent"],
    ] as const)
      await expect(install(join(root, "out"), missing)).rejects.toThrow(
        `${name} is not installed; run \`bun install --frozen-lockfile\``,
      );
  });

  test("derives the deployment version from the current commit", () => {
    expect(getDeploymentVersion()).toMatch(/^\d{2}\.\d{2}\.\d{2}-[a-f0-9]{7}$/);
    const git = (arguments_: string[]) =>
      arguments_[0] === "show" ? "2026-07-28" : "not-a-sha";
    expect(() => getDeploymentVersion("HEAD", ".", git)).toThrow(
      "invalid revision: not-a-sha",
    );
  });

  test("leaves sources without TrueType fonts unchanged", async () => {
    const root = await makeTemporaryDirectory();
    expect(await compressFonts(new BuildPaths(root))).toEqual([]);
    await writeFiles(root, {
      "css/fonts/readme.txt": "fonts",
      "css/fonts/fake.ttf": "not a font",
    });
    await symlink(
      join(root, "css/fonts/readme.txt"),
      join(root, "css/fonts/link.txt"),
    );
    expect(await compressFonts(new BuildPaths(root))).toEqual([]);
    expect(await readdir(join(root, "css/fonts"))).toContain("fake.ttf");
  });

  test("names a minimal site without optional packages", async () => {
    const root = await makeTemporaryDirectory();
    await makeSource(root);
    await addGeneratedRuntime(root);
    for (const path of [
      "apps",
      "capture.html",
      "swf",
      "dos",
      "iframe/pink-panther-hokus-pokus",
      "iframe/pink-panther-passport-to-peril",
      "iframe/revcdos",
      "iframe/scummvm",
      "vendor/pipes",
      "vendor/scummvm",
    ])
      await rm(join(root, path), { recursive: true });
    await editFile(join(root, "index.html"), (html) =>
      html.replace('<script type="module" src="apps/index.js"></script>', ""),
    );
    await writeFiles(root, { "iframe/notes.txt": "not a game" });
    const { manifestName, paths } = await prepareSite(root);
    await writeHeaders(root);
    await generateServiceWorker(root, VERSION);
    await validateOutput(root);
    const manifest = JSON.parse(
      await readFile(join(root, manifestName), "utf8"),
    );
    expect(Object.keys(manifest.games).sort()).toEqual([
      "doom",
      "inside-the-firewall",
    ]);
    expect(manifest.runtimes).toEqual({});
    expect(
      await readFile(
        join(root, manifest.games.doom.root, "index.html"),
        "utf8",
      ),
    ).toStartWith("doom ../../dos/doom/doom.jsdos");
    expect(await Bun.file(paths.captureHtml).exists()).toBeFalse();
  });

  test("totals bundled bytes for catalogs without shared runtimes", async () => {
    const root = await makeTemporaryDirectory();
    const paths = new BuildPaths(root);
    await writeFiles(root, {
      "offline-games.json": JSON.stringify({
        games: { doom: { bytes: 5 } },
        runtime: { bytes: 7 },
      }),
    });
    await writeVersionMetadata(paths, "26.07.28-abcdef1");
    expect(
      JSON.parse(await readFile(paths.versionJson, "utf8")).bundledGameBytes,
    ).toBe(12);
  });

  test("requires exactly one of each worker script", async () => {
    const root = await makeTemporaryDirectory();
    await writeFiles(root, { "js/main.js": "main" });
    await expect(generateServiceWorker(root, VERSION)).rejects.toThrow(
      "exactly one hashed shell cache",
    );
    await writeFiles(root, { "js/shell-cache.11111111.js": "cache" });
    await expect(generateServiceWorker(root, VERSION)).rejects.toThrow(
      "exactly one hashed offline worker",
    );
    await writeFiles(root, { "js/offline-worker.12345678.js": "worker" });
    await expect(generateServiceWorker(root, VERSION)).rejects.toThrow(
      "exactly one hashed shell worker",
    );
  });

  test("restores the previous output when replacing it fails", async () => {
    const root = await makeTemporaryDirectory();
    const output = join(root, "dist");
    const artifact = await makeValidArtifact();
    await cp(artifact.root, output, { recursive: true });
    const previousHtml = await readFile(join(output, "index.html"), "utf8");
    await mkdir(join(root, "build"));
    await expect(
      replaceOutput(join(root, "build", "missing"), output),
    ).rejects.toThrow();
    expect(await readFile(join(output, "index.html"), "utf8")).toBe(
      previousHtml,
    );
    await rm(output, { recursive: true });
    // With no previous output, the error is the one from the staged folder.
    await expect(
      replaceOutput(join(root, "build", "missing"), output),
    ).rejects.toThrow(join(root, "build", "missing"));
  });

  test("builds the version from the requested Git revision", async () => {
    const project = await makeTemporaryDirectory();
    const source = join(project, "site");
    await makeSource(source);
    const log = spyOn(console, "log").mockImplementation(() => {});
    await build({
      sourceDir: source,
      outputDir: join(project, "dist"),
      installRuffle: async (jsDir) => writeFiles(jsDir, ruffleRuntime),
      generate: async (directory, version) => {
        // The staging folder sits next to the output, under a hidden name.
        expect(dirname(dirname(directory))).toBe(project);
        expect(basename(dirname(directory))).toStartWith(".dist-build-");
        await writeFiles(directory, {
          "sw.js": precacheWorker([
            precached(
              await readFile(join(directory, "index.html")),
              "index.html",
            ),
          ]),
        });
        await cp(join(directory, "sw.js"), join(directory, `sw.${version}.js`));
        await editFile(
          join(directory, `sw.${version}.js`),
          (worker) => `${worker}\nself.__ASTRO_XP_IMMUTABLE_WORKER__=true;\n`,
        );
      },
    });
    const metadata = JSON.parse(
      await readFile(join(project, "dist", "version.json"), "utf8"),
    );
    expect(metadata.version).toBe(getDeploymentVersion("HEAD"));
    expect(log).toHaveBeenCalledWith(
      `Build completed successfully: ${join(project, "dist")}`,
    );
    log.mockRestore();
  });

  test("reports the build error when the temporary folder is already gone", async () => {
    const project = await makeTemporaryDirectory();
    const source = join(project, "site");
    await makeSource(source);
    // The cleanup of the missing folder must not replace the build error.
    await expect(
      build({
        sourceDir: source,
        outputDir: join(project, "dist"),
        installRuffle: async (jsDir) => writeFiles(jsDir, ruffleRuntime),
        generate: async (directory) => {
          await rm(dirname(directory), { recursive: true });
          throw new Error("generate failed");
        },
      }),
    ).rejects.toThrow("generate failed");
  });

  test("reports command-line build failures", () => {
    const result = Bun.spawnSync(
      bunCommand(join(import.meta.dir, "..", "tools", "deploy.ts"), "--bogus"),
      { stderr: "pipe", stdout: "pipe" },
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain("Unknown argument: --bogus");
  });
});

describe("output safety", () => {
  for (const destination of [
    "source",
    "ancestor",
    "inside",
    "deep inside",
    "deep ancestor",
    "source alias",
    "ancestor alias",
  ]) {
    test(`rejects output ${destination} without losing the source or repository`, async () => {
      const project = await makeTemporaryDirectory();
      const source =
        destination === "deep ancestor"
          ? join(project, "nested", "site")
          : join(project, "site");
      await makeSource(source);
      await writeFiles(project, { ".git/HEAD": "ref: refs/heads/fake\n" });
      const output =
        destination === "source"
          ? source
          : destination === "inside"
            ? join(source, "dist")
            : destination === "deep inside"
              ? join(source, "nested", "dist")
              : project;
      const alias = join(project, "alias");
      if (destination.endsWith("alias"))
        await symlink(destination === "source alias" ? source : project, alias);
      await expect(
        build({
          sourceDir: source,
          outputDir: destination.endsWith("alias") ? alias : output,
          version: "26.07.28-abcdef1",
          installRuffle: async (jsDir) => writeFiles(jsDir, ruffleRuntime),
        }),
      ).rejects.toThrow("outside");
      expect(await readFile(join(project, ".git/HEAD"), "utf8")).toBe(
        "ref: refs/heads/fake\n",
      );
      expect(await Bun.file(join(source, "index.html")).exists()).toBe(true);
    });
  }
  test("reports a real filesystem error instead of treating it as a missing output", async () => {
    const project = await makeTemporaryDirectory();
    const source = join(project, "site");
    await makeSource(source);
    await writeFiles(project, { "plain-file": "not a folder" });
    await expect(
      build({
        sourceDir: source,
        outputDir: join(project, "plain-file", "dist"),
        version: "26.07.28-abcdef1",
        installRuffle: async (jsDir) => writeFiles(jsDir, ruffleRuntime),
      }),
    ).rejects.toMatchObject({ code: "ENOTDIR" });
    expect(await readFile(join(project, "plain-file"), "utf8")).toBe(
      "not a folder",
    );
  });
  test("refuses to replace an unrelated folder even when it contains version.json", async () => {
    const root = await makeTemporaryDirectory();
    const output = join(root, "personal");
    const staging = join(root, "build", "output");
    await writeFiles(output, { "version.json": "{}", "keep.txt": "keep" });
    await writeFiles(staging, { "new.txt": "new" });
    await expect(replaceOutput(staging, output)).rejects.toThrow(
      "previous Astro XP build",
    );
    expect(await readFile(join(output, "keep.txt"), "utf8")).toBe("keep");
    expect(await readFile(join(staging, "new.txt"), "utf8")).toBe("new");
  });
});

describe("output replacement", () => {
  test("refuses an empty folder and a plain file, naming the reason", async () => {
    const root = await makeTemporaryDirectory();
    const staging = join(root, "build", "output");
    await writeFiles(staging, { "new.txt": "new" });
    await mkdir(join(root, "empty"));
    await expect(replaceOutput(staging, join(root, "empty"))).rejects.toThrow(
      "previous Astro XP build",
    );
    await writeFiles(root, { "plain-file": "not a folder" });
    await expect(
      replaceOutput(staging, join(root, "plain-file")),
    ).rejects.toMatchObject({ cause: { message: "not a directory" } });
    expect(await readFile(join(root, "plain-file"), "utf8")).toBe(
      "not a folder",
    );
    expect(await readFile(join(staging, "new.txt"), "utf8")).toBe("new");
  });
  test("reports a failure to inspect the output instead of treating it as missing", async () => {
    const root = await makeTemporaryDirectory();
    const staging = join(root, "build", "output");
    await writeFiles(staging, { "new.txt": "new" });
    await writeFiles(root, { "plain-file": "not a folder" });
    await expect(
      replaceOutput(staging, join(root, "plain-file", "dist")),
    ).rejects.toMatchObject({
      message: expect.stringContaining("previous Astro XP build"),
      cause: { code: "ENOTDIR" },
    });
    expect(await readFile(join(staging, "new.txt"), "utf8")).toBe("new");
  });
  test("accepts a folder named like a parent link next to the source", async () => {
    const project = await makeTemporaryDirectory();
    const source = join(project, "site");
    await makeSource(source);
    await build({
      sourceDir: source,
      outputDir: join(project, "..dist"),
      version: "26.07.28-abcdef1",
      installRuffle: async (jsDir) => writeFiles(jsDir, ruffleRuntime),
    });
    expect(await Bun.file(join(project, "..dist", "index.html")).exists()).toBe(
      true,
    );
  });
});

test("output replacement refuses directory symlinks and preserves their target", async () => {
  const root = await makeTemporaryDirectory();
  const output = join(root, "output");
  const target = join(root, "personal");
  const staging = join(root, "build", "output");
  await writeFiles(target, { "keep.txt": "keep" });
  await writeFiles(staging, { "new.txt": "new" });
  await symlink(target, output);
  await expect(replaceOutput(staging, output)).rejects.toThrow(
    "previous Astro XP build",
  );
  expect(await readFile(join(target, "keep.txt"), "utf8")).toBe("keep");
});

test("offline download size is exactly what the generated worker precaches", async () => {
  const project = await makeTemporaryDirectory();
  const source = join(project, "site");
  const output = join(project, "dist");
  await makeSource(source);
  await build({
    sourceDir: source,
    outputDir: output,
    version: VERSION,
    installRuffle: async (jsDir) => writeFiles(jsDir, ruffleRuntime),
  });
  const worker = await readFile(join(output, "sw.js"), "utf8");
  const entries: { url: string }[] = JSON.parse(
    worker.match(/^self\.__ASTRO_XP_PRECACHE__=(.*);$/m)![1],
  );
  const expected = (
    await Promise.all(
      entries.map(async ({ url }) => (await stat(join(output, url))).size),
    )
  ).reduce((a, b) => a + b, 0);
  expect(
    JSON.parse(await readFile(join(output, "version.json"), "utf8"))
      .offlineBytes,
  ).toBe(expected);
});

test("offline size excludes optional, provenance, workers, hidden, unsupported and oversized files", async () => {
  const root = await makeTemporaryDirectory();
  const manifest = JSON.stringify({
    runtime: { bytes: 7 },
    games: { fake: { bytes: 5 } },
  });
  await writeFiles(root, {
    "index.html": "shell",
    "js/main.js": "entry",
    "offline-games.json": manifest,
    "version.json": "old",
    "sw.js": "old",
    "sw.old.js": "old",
    "notes.txt": "notes",
    "swf/fake/main.swf": "swf",
    "iframe/fake/index.html": "game",
    "dos/fake/main.jsdos": "dos",
    "vendor/scummvm/fake.js": "runtime",
    "js/fake.wasm": "wasm",
    "js/offline-worker.12345678.js": "offline worker",
    "js/shell-worker.12345678.js": "shell worker",
    "assets/fake/SOURCES-one.json": "provenance",
    ".hidden/main.js": "hidden",
    "UPPER.JS": "uppercase",
    "apps/fake/oversized.data": new Uint8Array(25_000_001),
  });
  await writeVersionMetadata(new BuildPaths(root), VERSION);
  expect(
    JSON.parse(await readFile(join(root, "version.json"), "utf8")).offlineBytes,
  ).toBe(10 + Buffer.byteLength(manifest));
});

test("shared runtime revisions are stable and change with file bytes or chunk names", async () => {
  const revisions: string[] = [];
  for (const variant of ["original", "same", "bytes", "name"]) {
    const root = await makeTemporaryDirectory();
    await makeSource(root);
    await addGeneratedRuntime(root);
    if (variant === "bytes")
      await writeFile(join(root, "js", RUFFLE_WASM), "changed wasm");
    if (variant === "name") {
      const renamed = "ruffle_web_bg.ABCDEFGH.wasm";
      await unlink(join(root, "js", RUFFLE_WASM));
      await writeFiles(join(root, "js"), {
        [renamed]: ruffleRuntime[RUFFLE_WASM],
        "ruffle.js": `load("./${renamed}", "./${RUFFLE_MVP_WASM}")`,
      });
    }
    const { manifestName } = await prepareSite(root);
    const manifest = JSON.parse(
      await readFile(join(root, manifestName), "utf8"),
    );
    expect(manifest.runtime.revision).toMatch(/^[a-f0-9]{16}$/);
    expect(manifest.runtimes.scummvm.revision).toMatch(/^[a-f0-9]{16}$/);
    revisions.push(manifest.runtime.revision);
  }
  expect(revisions[1]).toBe(revisions[0]);
  expect(revisions[2]).not.toBe(revisions[0]);
  expect(revisions[3]).not.toBe(revisions[0]);
});

test("zero stability delay is accepted with valid metadata input", async () => {
  const root = await makeTemporaryDirectory();
  await writeFiles(root, {
    "index.html": "shell",
    "offline-games.json": JSON.stringify({
      runtime: { bytes: 7 },
      games: { fake: { bytes: 5 } },
    }),
  });
  await writeVersionMetadata(new BuildPaths(root), VERSION, {
    stabilityDelayMs: 0,
  });
  expect(
    JSON.parse(await readFile(join(root, "version.json"), "utf8"))
      .stabilityDelayMs,
  ).toBe(0);
});

test("even a symlink to a valid previous build is not replaced", async () => {
  const { root: target } = await makeValidArtifact();
  const project = await makeTemporaryDirectory();
  const output = join(project, "output");
  const staging = join(project, "build", "output");
  await symlink(target, output);
  await writeFiles(staging, { "new.txt": "new" });
  await expect(replaceOutput(staging, output)).rejects.toThrow(
    "previous Astro XP build",
  );
  expect((await stat(output)).isDirectory()).toBe(true);
  expect(await Bun.file(join(target, "index.html")).exists()).toBe(true);
});

describe("build step details", () => {
  const fileTime = new Date("2001-02-03T04:05:06.000Z");
  const keepsTime = async (path: string) =>
    expect((await stat(path)).mtime.getTime()).toBe(fileTime.getTime());

  test("installs browser packages at their fixed paths with source times", async () => {
    const root = await makeTemporaryDirectory();
    await writeFiles(root, {
      "fflate/umd/index.js": "fflate",
      "js-dos/dist/js-dos.js": "player",
      "js-dos/dist/js-dos.css": "css",
      "js-dos/dist/emulators/emulators.js": "emulators",
      "js-dos/dist/emulators/wdosbox.js": "box",
      "js-dos/dist/emulators/wdosbox.wasm": "box-wasm",
      "js-dos/dist/emulators/wlibzip.js": "zip",
      "js-dos/dist/emulators/wlibzip.wasm": "zip-wasm",
      "webtorrent/dist/webtorrent.min.js": "torrent",
      ...Object.fromEntries(
        Object.entries(ruffleRuntime).map(([name, value]) => [
          `ruffle/${name}`,
          value,
        ]),
      ),
    });
    for (const path of [
      "fflate/umd/index.js",
      "js-dos/dist/js-dos.js",
      "webtorrent/dist/webtorrent.min.js",
      "ruffle/ruffle.js",
    ])
      await utimes(join(root, path), fileTime, fileTime);
    const output = join(root, "out");
    const log = spyOn(console, "log").mockImplementation(() => {});
    try {
      await installFflate(output, join(root, "fflate"));
      await installJsDos(output, join(root, "js-dos"));
      await installWebtorrent(output, join(root, "webtorrent"));
      await installRuffle(join(output, "js"), join(root, "ruffle"));
      expect(log.mock.calls).toEqual([
        ["  - Installed js-dos"],
        ["  - Installed WebTorrent"],
        ["  - Installed 3 Ruffle runtime files"],
      ]);
    } finally {
      log.mockRestore();
    }
    expect(await readFile(join(output, "vendor/fflate/index.js"), "utf8")).toBe(
      "fflate",
    );
    await keepsTime(join(output, "vendor/fflate/index.js"));
    await keepsTime(join(output, "vendor/js-dos/js-dos.js"));
    await keepsTime(join(output, "vendor/webtorrent/webtorrent.min.js"));
    await keepsTime(join(output, "js/ruffle.js"));
  });

  test("converts every TrueType font and rewrites each reference", async () => {
    const root = await makeTemporaryDirectory();
    const reference = (name: string) =>
      `url("fonts/${name}.ttf") format("truetype")`;
    const notes = `copy ${reference("tag")}`;
    await writeFiles(root, {
      "css/fonts/sub/nested.ttf": new Uint8Array([0, 1, 0, 0, 1]),
      // Apple fonts start with the tag "true".
      "css/fonts/tag.ttf": new Uint8Array([116, 114, 117, 101, 2]),
      "css/fonts/other.otf": new Uint8Array([0, 1, 0, 0, 3]),
      "css/fonts.css": `${reference("tag")} ${reference("tag")} ${reference("sub/nested")}`,
      "css/notes.txt": notes,
      "index.html": [
        '<link href="css/fonts/sub/nested.ttf" type="font/ttf">',
        '<link href="css/fonts/sub/nested.ttf" type="font/ttf">',
      ].join("\n"),
    });
    // Bytes that are not UTF-8 show if a step rewrites the fonts as text.
    const woff2 = new Uint8Array([0xff, 0xfe, 0x00]);
    const converted = await compressFonts(
      new BuildPaths(root),
      async () => woff2,
    );

    expect(converted.toSorted()).toEqual(["sub/nested.ttf", "tag.ttf"]);
    for (const name of ["sub/nested", "tag"])
      expect(
        new Uint8Array(await readFile(join(root, `css/fonts/${name}.woff2`))),
      ).toEqual(woff2);
    expect(await readdir(join(root, "css/fonts"))).toContain("other.otf");
    expect(await readFile(join(root, "css/fonts.css"), "utf8")).toBe(
      [
        'url("fonts/tag.woff2") format("woff2")',
        'url("fonts/tag.woff2") format("woff2")',
        'url("fonts/sub/nested.woff2") format("woff2")',
      ].join(" "),
    );
    expect(await readFile(join(root, "css/notes.txt"), "utf8")).toBe(notes);
    expect(await readFile(join(root, "index.html"), "utf8")).toBe(
      [
        '<link href="css/fonts/sub/nested.woff2" type="font/woff2">',
        '<link href="css/fonts/sub/nested.woff2" type="font/woff2">',
      ].join("\n"),
    );
  });

  test("inlines startup recovery and names each failed entry point step", async () => {
    const root = await makeTemporaryDirectory();
    await makeSource(root);
    const paths = new BuildPaths(root);
    const log = spyOn(console, "log").mockImplementation(() => {});
    try {
      await prepareEntryPoints(paths, VERSION);
      expect(log.mock.calls).toEqual([
        [`  - Set deployment version to ${VERSION}`],
      ]);
    } finally {
      log.mockRestore();
    }
    expect(await readFile(paths.html, "utf8")).toContain(
      "<script>\nstartup recovery\n</script>",
    );

    for (const [file, from, message] of [
      [
        "js/main.js",
        'const APP_VERSION = "old";',
        "Could not update APP_VERSION in output js/main.js",
      ],
      [
        "index.html",
        '<script src="js/startup-recovery.js"></script>',
        "Could not inline startup recovery in output index.html",
      ],
    ]) {
      const broken = await makeTemporaryDirectory();
      await makeSource(broken);
      await editFile(join(broken, file), (content) =>
        content.replace(from, ""),
      );
      await expect(
        prepareEntryPoints(new BuildPaths(broken), VERSION),
      ).rejects.toThrow(message);
    }
  });

  test("leaves provenance files unscanned and reports the named files", async () => {
    const root = await makeTemporaryDirectory();
    const text = '"js/main.js"';
    await writeFiles(root, {
      "index.html": "<p>site</p>",
      "js/main.js": "main",
      "SOURCES.json": text,
      "assets/SOURCES-icons.json": text,
      // Only a name that ends in .json is a provenance file.
      "assets/SOURCES.json.js": text,
    });
    const log = spyOn(console, "log").mockImplementation(() => {});
    let addressed: Awaited<ReturnType<typeof addressContent>>;
    try {
      addressed = await addressContent(new BuildPaths(root));
      expect(log.mock.calls).toEqual([
        [`  - Named ${addressed.files.size} files by their content`],
      ]);
    } finally {
      log.mockRestore();
    }
    const content = (path: string) =>
      readFile(join(root, addressed.files.get(path)!), "utf8");
    const main = addressed.files.get("js/main.js")!;
    expect(main).toMatch(/^js\/main\.[a-f0-9]{8}\.js$/);
    expect(await content("SOURCES.json")).toBe(text);
    expect(await content("assets/SOURCES-icons.json")).toBe(text);
    expect(await content("assets/SOURCES.json.js")).toBe(`"${main}"`);
  });

  test("hashes shared runtime files by their path and bytes", async () => {
    const root = await makeTemporaryDirectory();
    await makeSource(root);
    await addGeneratedRuntime(root);
    const { manifestName } = await prepareSite(root);
    const manifest = JSON.parse(
      await readFile(join(root, manifestName), "utf8"),
    );
    const runtime = manifest.runtimes.scummvm;
    const digest = createHash("sha256");
    for (const { url } of runtime.files.toSorted(
      (a: { url: string }, b: { url: string }) => (a.url < b.url ? -1 : 1),
    )) {
      digest.update(url);
      digest.update(await readFile(join(root, url)));
    }
    expect(
      runtime.files.some(({ url }: { url: string }) => url.includes("/data/")),
    ).toBeTrue();
    expect(runtime.revision).toBe(digest.digest("hex").slice(0, 16));
  });

  test("leaves out a shared runtime when one of its folders is missing", async () => {
    const root = await makeTemporaryDirectory();
    await makeSource(root);
    await addGeneratedRuntime(root);
    await rm(join(root, "iframe/scummvm"), { recursive: true });
    const { manifestName } = await prepareSite(root);
    const manifest = JSON.parse(
      await readFile(join(root, manifestName), "utf8"),
    );
    expect(manifest.runtimes).toEqual({});
  });

  test("adds the Doom data next to other files in the game", async () => {
    const root = await makeTemporaryDirectory();
    await writeFiles(root, {
      "iframe/doom/index.html": "../../dos/doom/doom.jsdos",
      "iframe/doom/dos/readme.txt": "readme",
      "dos/doom/doom.jsdos": "doom",
    });
    await prepareDoomPackage(new BuildPaths(root));
    expect(await readdir(join(root, "iframe/doom/dos"))).toEqual(
      expect.arrayContaining(["doom", "readme.txt"]),
    );
  });

  test("describes only top-level game packages, in path order", async () => {
    const root = await makeTemporaryDirectory();
    await writeFiles(root, {
      "swf/b.1111111111111111/main.swf": "b",
      "iframe/a.2222222222222222/index.html": "a",
    });
    const games = await describeGamePackages(new BuildPaths(root), {
      files: new Map(),
      packages: new Map([
        ["swf/b", "swf/b.1111111111111111"],
        ["iframe/a", "iframe/a.2222222222222222"],
        // Neither is a game: one is nested and one is a vendor package.
        ["iframe/a/nested", "iframe/a/nested.3333333333333333"],
        ["vendor/x", "vendor/x.4444444444444444"],
      ]),
    });
    expect(Object.keys(games)).toEqual(["a", "b"]);
    expect(games.a).toMatchObject({
      revision: "2222222222222222",
      root: "iframe/a.2222222222222222/",
      type: "iframe",
    });
  });

  test("names the page that has no versioned game script", async () => {
    const root = await makeTemporaryDirectory();
    await makeSource(root);
    await addGeneratedRuntime(root);
    await editFile(join(root, "capture.html"), (html) =>
      html.replace('<script src="js/games.js"></script>', ""),
    );
    await expect(prepareSite(root)).rejects.toThrow(
      "Could not inject versioned game roots into capture.html",
    );
  });

  test("finds the offline script with or without defer", async () => {
    const root = await makeTemporaryDirectory();
    await makeSource(root);
    await addGeneratedRuntime(root);
    await editFile(join(root, "index.html"), (html) =>
      html.replace(
        '<script defer src="js/offline.js">',
        '<script src="js/offline.js">',
      ),
    );
    const { paths } = await prepareSite(root);
    expect(await readFile(paths.html, "utf8")).toMatch(
      /ASTRO_OFFLINE_MANIFEST_URL="offline-games\.[a-f0-9]{8}\.json";<\/script>\n {4}<script src="js\/offline\./,
    );

    const broken = await makeTemporaryDirectory();
    await makeSource(broken);
    await addGeneratedRuntime(broken);
    await editFile(join(broken, "index.html"), (html) =>
      html.replace('<script defer src="js/offline.js"></script>', ""),
    );
    await expect(prepareSite(broken)).rejects.toThrow(
      "Could not inject the versioned offline game manifest",
    );
  });

  test("skips links when it lists files to precache", async () => {
    const root = await makeTemporaryDirectory();
    await writeFiles(root, { "index.html": "index" });
    await symlink(join(root, "index.html"), join(root, "link.js"));
    expect(
      (await createPrecacheManifest(root, "")).map(({ url }) => url),
    ).toEqual(["index.html"]);
  });
});

describe("build output validation details", () => {
  test("accepts version keys in any order, a zero delay and outside links", async () => {
    const artifact = await makeValidArtifact();
    await editFile(artifact.paths.versionJson, (json) =>
      JSON.stringify(
        Object.fromEntries(
          Object.entries({
            ...JSON.parse(json),
            stabilityDelayMs: 0,
          }).reverse(),
        ),
      ),
    );
    await editFile(
      artifact.paths.html,
      (html) =>
        `${html}\n<a href="https://example.com/a">a</a><a href="s3:bucket">b</a><a href="#top">c</a><a href="//cdn.example/x">d</a>`,
    );
    const log = spyOn(console, "log").mockImplementation(() => {});
    try {
      await validateOutput(artifact.root);
      expect(log.mock.calls).toEqual([["Build output validated successfully"]]);
    } finally {
      log.mockRestore();
    }
  });

  test("names at most five files that are not named by their content", async () => {
    const artifact = await makeValidArtifact();
    for (let index = 1; index <= 6; index += 1)
      await writeFiles(artifact.root, {
        [`assets/xp/extra${index}.png`]: "extra",
      });
    const error = await validateOutput(artifact.root).catch(
      (caught: Error) => caught,
    );
    const names = String((error as Error).message)
      .replace("Build output has files not named by their content: ", "")
      .split(", ");
    expect(names).toHaveLength(5);
    for (const name of names)
      expect(name).toMatch(/^assets\/xp\/extra\d\.png$/);
  });
});

describe("build command", () => {
  test("builds with the parsed arguments", async () => {
    const calls: unknown[] = [];
    expect(
      await runBuildCommand(["--revision", "abc1234"], async (options) => {
        calls.push(options);
      }),
    ).toBe(0);
    expect(calls).toEqual([parseBuildArguments(["--revision", "abc1234"])]);
  });

  test("prints the error and fails for bad arguments or a failed build", async () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await runBuildCommand(["--bogus"])).toBe(1);
      expect(
        await runBuildCommand([], async () => {
          throw new Error("disk full");
        }),
      ).toBe(1);
      expect(error.mock.calls).toEqual([
        ["Unknown argument: --bogus"],
        ["disk full"],
      ]);
    } finally {
      error.mockRestore();
    }
  });
});
