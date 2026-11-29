import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  contentAddress,
  fileHash,
  findReferences,
  hashedFileName,
  type ContentAddressOptions,
} from "../tools/content-address";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((path) => rm(path, { force: true, recursive: true })),
  );
});

async function site(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "astro-xp-content-address-"));
  temporaryDirectories.push(root);
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  return root;
}

async function listing(root: string, directory = ""): Promise<string[]> {
  const paths: string[] = [];
  for (const entry of await readdir(join(root, directory), {
    withFileTypes: true,
  })) {
    const path = directory ? `${directory}/${entry.name}` : entry.name;
    if (entry.isDirectory()) paths.push(...(await listing(root, path)));
    else paths.push(path);
  }
  return paths.sort();
}

const address = (root: string, options: Partial<ContentAddressOptions> = {}) =>
  contentAddress(root, { fixed: [], packages: [], origins: [], ...options });

const read = (root: string, path: string) => readFile(join(root, path), "utf8");

describe("file names", () => {
  test("put the hash before the extension", () => {
    expect(fileHash("a")).toMatch(/^[a-f0-9]{8}$/);
    expect(hashedFileName("js/main.js", "12345678")).toBe(
      "js/main.12345678.js",
    );
    expect(hashedFileName("js/app.min.js", "12345678")).toBe(
      "js/app.min.12345678.js",
    );
    expect(hashedFileName("LICENSE", "12345678")).toBe("LICENSE.12345678");
    expect(hashedFileName("conf/.env", "12345678")).toBe("conf/.env.12345678");
  });
});

describe("findReferences", () => {
  const files = new Set([
    "index.html",
    "js/main.js",
    "js/apps/notes.js",
    "apps/notes.js",
    "css/fonts/a.woff2",
    "assets/bliss.jpg",
    "vendor/pipes/abc/index.html",
    "vendor/pipes/",
    "vendor/pipes/abc/",
  ]);
  const exists = (path: string) => files.has(path);
  const targets = (source: string, file: string, origins: string[] = []) =>
    findReferences(source, file, exists, origins).map(
      ({ target, form, dotSlash }) => [target, form, dotSlash],
    );

  test("resolves HTML and CSS paths against their own folder first", () => {
    expect(targets('<a href="notes.js">', "js/apps/x.html")).toEqual([
      ["js/apps/notes.js", "relative", false],
    ]);
    expect(targets('<a href="apps/notes.js">', "js/x.html")).toEqual([
      ["js/apps/notes.js", "relative", false],
    ]);
    expect(targets('url("fonts/a.woff2")', "css/main.css")).toEqual([
      ["css/fonts/a.woff2", "relative", false],
    ]);
    expect(targets('<img src="assets/bliss.jpg">', "css/x.html")).toEqual([
      ["assets/bliss.jpg", "root", false],
    ]);
  });

  test("resolves script paths against the site root first", () => {
    expect(targets('import("apps/notes.js")', "js/main.js")).toEqual([
      ["apps/notes.js", "root", false],
    ]);
    expect(targets('load("apps/notes.js")', "js/x/main.js")).toEqual([
      ["apps/notes.js", "root", false],
    ]);
    expect(targets('load("notes.js")', "js/apps/main.js")).toEqual([
      ["js/apps/notes.js", "relative", false],
    ]);
  });

  test("keeps ./ and ../ relative and / absolute", () => {
    expect(
      targets(
        'import "./notes.js"; import "../main.js"; fetch("/assets/bliss.jpg")',
        "js/apps/x.js",
      ),
    ).toEqual([
      ["js/apps/notes.js", "relative", true],
      ["js/main.js", "relative", false],
      ["assets/bliss.jpg", "absolute", false],
    ]);
  });

  test("reads absolute URLs on the site's own origin only", () => {
    expect(
      targets(
        '<meta content="https://xp.example/assets/bliss.jpg"> https://other.example/assets/bliss.jpg"',
        "index.html",
        ["https://xp.example"],
      ),
    ).toEqual([["assets/bliss.jpg", "absolute", false]]);
  });

  test("finds folders and skips missing paths and paths above the root", () => {
    expect(
      targets(
        '"vendor/pipes/abc/" "vendor/missing/" "../../../index.html" "missing.js" "js/main.js?v=1#x"',
        "js/main.js",
      ),
    ).toEqual([
      ["vendor/pipes/abc/", "root", false],
      ["js/main.js", "root", false],
    ]);
  });
});

describe("contentAddress", () => {
  test("renames files and rewrites what points at them", async () => {
    const root = await site({
      "index.html": '<script src="js/main.js"></script><img src="./logo.png">',
      "js/main.js": 'import "./util.js"; const img = "assets/bliss.jpg";',
      "js/util.js": "export const util = 1;",
      "assets/bliss.jpg": "bliss",
      "logo.png": "logo",
      "notes.txt": "js/main.js",
    });

    const result = await address(root, { fixed: ["index.html"] });

    const util = `js/util.${fileHash("export const util = 1;")}.js`;
    const bliss = `assets/bliss.${fileHash("bliss")}.jpg`;
    const main = result.files.get("js/main.js")!;
    expect(result.files.get("js/util.js")).toBe(util);
    expect(result.files.get("assets/bliss.jpg")).toBe(bliss);
    expect(result.files.get("index.html")).toBe("index.html");
    expect(result.files.get("notes.txt")).toBe(
      `notes.${fileHash("js/main.js")}.txt`,
    );
    const mainSource = `import "./util.${fileHash("export const util = 1;")}.js"; const img = "${bliss}";`;
    expect(main).toBe(`js/main.${fileHash(mainSource)}.js`);
    expect(await read(root, main)).toBe(mainSource);
    expect(await read(root, "index.html")).toBe(
      `<script src="${main}"></script><img src="./logo.${fileHash("logo")}.png">`,
    );
    expect(result.packages.size).toBe(0);
  });

  test("writes a ./ path that leaves its folder as ../", async () => {
    const root = await site({
      "index.html": '<script src="js/apps/main.js"></script>',
      "js/apps/main.js": 'import "./../util.js";',
      "js/util.js": "export const util = 1;",
    });

    const result = await address(root, { fixed: ["index.html"] });

    const main = result.files.get("js/apps/main.js")!;
    expect(await read(root, main)).toBe(
      `import "../util.${fileHash("export const util = 1;")}.js";`,
    );
  });

  test("renames only the files whose content or dependencies changed", async () => {
    const files = {
      "index.html":
        '<script src="js/main.js"></script><script src="js/other.js"></script>',
      "js/main.js": 'const css = "css/a.css";',
      "js/other.js": "other",
      "css/a.css": "a {}",
    };
    const before = await site(files);
    const after = await site({ ...files, "css/a.css": "a { color: red }" });
    const first = await address(before, { fixed: ["index.html"] });
    const second = await address(after, { fixed: ["index.html"] });
    expect(second.files.get("js/other.js")).toBe(
      first.files.get("js/other.js"),
    );
    expect(second.files.get("css/a.css")).not.toBe(
      first.files.get("css/a.css"),
    );
    expect(second.files.get("js/main.js")).not.toBe(
      first.files.get("js/main.js"),
    );
  });

  test("gives files that refer to each other one hash", async () => {
    const root = await site({
      "js/a.js": 'load("js/b.js")',
      "js/b.js": 'load("js/a.js")',
      "js/c.js": 'load("js/a.js")',
    });
    const result = await address(root);
    const a = result.files.get("js/a.js")!;
    const b = result.files.get("js/b.js")!;
    const hash = a.split(".")[1];
    expect(b).toBe(`js/b.${hash}.js`);
    expect(await read(root, a)).toBe(`load("${b}")`);
    expect(await read(root, b)).toBe(`load("${a}")`);
    expect(await read(root, result.files.get("js/c.js")!)).toBe(`load("${a}")`);
  });

  test("renames packages as a whole", async () => {
    const root = await site({
      "index.html":
        '<iframe src="vendor/pipes/abc/index.html"></iframe><script>const root = "vendor/pipes/abc/";</script>',
      "vendor/pipes/abc/index.html": '<script src="pipes.js"></script>',
      "vendor/pipes/abc/pipes.js": "pipes",
      "js/main.js": 'const game = "swf/game/main.swf"; const box = "vendor/";',
      "swf/game/main.swf": "swf",
      "swf/game/index.html": '<script src="../../js/main.js"></script>',
      "vendor/other.js": "other",
    });
    const result = await address(root, {
      fixed: ["index.html"],
      packages: [
        { path: "swf/game", mapped: true },
        { path: "vendor/pipes/abc" },
      ],
    });
    const pipes = result.packages.get("vendor/pipes/abc")!;
    const game = result.packages.get("swf/game")!;
    expect(pipes).toMatch(/^vendor\/pipes\/abc\.[a-f0-9]{16}$/);
    expect(game).toMatch(/^swf\/game\.[a-f0-9]{16}$/);
    expect(result.files.get("vendor/pipes/abc/pipes.js")).toBe(
      `${pipes}/pipes.js`,
    );
    // Inside a package, files keep their names and references.
    expect(await read(root, `${pipes}/index.html`)).toBe(
      '<script src="pipes.js"></script>',
    );
    expect(await read(root, "index.html")).toBe(
      `<iframe src="${pipes}/index.html"></iframe><script>const root = "${pipes}/";</script>`,
    );
    // Mapped packages are found through ASTRO_GAME_ROOTS instead.
    const main = result.files.get("js/main.js")!;
    expect(await read(root, main)).toBe(
      'const game = "swf/game/main.swf"; const box = "vendor/";',
    );
    expect(await read(root, `${game}/index.html`)).toBe(
      `<script src="../../${main}"></script>`,
    );
    expect(await listing(root)).toContain(`${game}/main.swf`);
  });

  test("gives a package and a file in a cycle one hash", async () => {
    const root = await site({
      "js/loader.js": 'const url = "vendor/tool/index.js";',
      "vendor/tool/index.js": 'const back = "/js/loader.js";',
    });
    const result = await address(root, {
      packages: [{ path: "vendor/tool" }],
    });
    const loader = result.files.get("js/loader.js")!;
    const tool = result.packages.get("vendor/tool")!;
    expect(tool.slice(-16, -8)).toBe(loader.split(".")[1]);
    expect(await read(root, `${tool}/index.js`)).toBe(
      `const back = "/${loader}";`,
    );
  });

  test("keeps fixed, already hashed and unscanned files as they are", async () => {
    const root = await site({
      "index.html": '<script src="js/core.ruffle.abc.js"></script>',
      "js/core.ruffle.abc.js": 'load("js/chunk.wasm")',
      "js/chunk.wasm": "wasm",
      "assets/SOURCES.json": '{"file":"js/chunk.wasm"}',
      "site.json": '{"url":"https://xp.example/js/chunk.wasm"}',
    });
    const result = await address(root, {
      fixed: ["index.html"],
      namedByContent: (path) => path.startsWith("js/core.ruffle."),
      unscanned: (path) => path.endsWith("SOURCES.json"),
      origins: ["https://xp.example"],
    });
    const wasm = result.files.get("js/chunk.wasm")!;
    expect(result.files.get("js/core.ruffle.abc.js")).toBe(
      "js/core.ruffle.abc.js",
    );
    expect(await read(root, "js/core.ruffle.abc.js")).toBe(`load("${wasm}")`);
    expect(await read(root, "index.html")).toBe(
      '<script src="js/core.ruffle.abc.js"></script>',
    );
    expect(await read(root, result.files.get("assets/SOURCES.json")!)).toBe(
      '{"file":"js/chunk.wasm"}',
    );
    expect(await read(root, result.files.get("site.json")!)).toBe(
      `{"url":"https://xp.example/${wasm}"}`,
    );
  });

  test("names files without an extension and skips links", async () => {
    const root = await site({ LICENSE: "license", "index.html": "LICENSE" });
    await symlink(join(root, "LICENSE"), join(root, "link"));
    const result = await address(root, { fixed: ["index.html"] });
    expect(result.files.get("LICENSE")).toBe(`LICENSE.${fileHash("license")}`);
    expect(result.files.has("link")).toBeFalse();
  });

  test("rejects missing packages and fixed files", async () => {
    const root = await site({ "index.html": "" });
    await expect(
      address(root, { packages: [{ path: "vendor/missing" }] }),
    ).rejects.toThrow("Content package is missing: vendor/missing");
    await expect(
      address(root, { fixed: ["index.html", "capture.html"] }),
    ).rejects.toThrow("Fixed files are missing: capture.html");
  });
});

describe("findReferences edge cases", () => {
  const find = (
    source: string,
    file: string,
    paths: string[],
    origins: string[] = [],
  ) =>
    findReferences(source, file, (path) => paths.includes(path), origins).map(
      ({ target, form, dotSlash }) => [target, form, dotSlash],
    );

  test("reads paths after whitespace and with doubled slashes", () => {
    expect(find("load js/main.js;", "js/x.js", ["js/main.js"])).toEqual([
      ["js/main.js", "root", false],
    ]);
    expect(find('"..//main.js"', "js/apps/x.js", ["js/main.js"])).toEqual([
      ["js/main.js", "relative", false],
    ]);
  });

  test("resolves ./ against the file even where the root has the path", () => {
    expect(
      find('"./apps/notes.js"', "js/main.js", [
        "apps/notes.js",
        "js/apps/notes.js",
      ]),
    ).toEqual([["js/apps/notes.js", "relative", true]]);
  });

  test("resolves bare paths in CSS against its own folder first", () => {
    expect(
      find('url("img/a.png")', "css/main.css", ["img/a.png", "css/img/a.png"]),
    ).toEqual([["css/img/a.png", "relative", false]]);
  });

  test("never points above the root, whatever exists", () => {
    const anything = () => true;
    expect(
      findReferences('"../index.html" "/../x.js"', "index.html", anything, []),
    ).toEqual([]);
    expect(findReferences('"../../a.js"', "js/x.js", anything, [])).toEqual([]);
  });

  test("lists references in source order", () => {
    expect(
      find(
        '"js/main.js" "https://xp.example/assets/bliss.jpg" "apps/notes.js"',
        "js/x.js",
        ["js/main.js", "assets/bliss.jpg", "apps/notes.js"],
        ["https://xp.example"],
      ),
    ).toEqual([
      ["js/main.js", "root", false],
      ["assets/bliss.jpg", "absolute", false],
      ["apps/notes.js", "root", false],
    ]);
  });
});

describe("contentAddress edge cases", () => {
  test("lists files in name order", async () => {
    const names = ["j.txt", "i.txt", "h.txt", "g.txt", "f.txt", "e.txt"];
    const root = await site(
      Object.fromEntries(names.map((name) => [`d/${name}`, name])),
    );
    const result = await address(root);
    expect([...result.files.keys()]).toEqual(
      names.map((name) => `d/${name}`).sort(),
    );
  });

  test("names every missing fixed file", async () => {
    const root = await site({ "index.html": "" });
    await expect(
      address(root, { fixed: ["a.html", "b.html"] }),
    ).rejects.toThrow("Fixed files are missing: a.html, b.html");
  });

  test("scans .mjs files and skips dotfiles with no extension", async () => {
    const root = await site({
      "js/util.js": "util",
      "js/mod.mjs": 'import "./util.js";',
      "conf/.js": 'load("js/util.js")',
    });
    const result = await address(root);
    const util = result.files.get("js/util.js")!;
    expect(await read(root, result.files.get("js/mod.mjs")!)).toBe(
      `import "./${util.slice(3)}";`,
    );
    expect(await read(root, result.files.get("conf/.js")!)).toBe(
      'load("js/util.js")',
    );
  });

  test("never rewrites paths into a mapped package", async () => {
    const root = await site({
      "a/game/main.swf": "swf",
      "b.js": 'const game = "a/game/main.swf";',
    });
    const result = await address(root, {
      packages: [{ path: "a/game", mapped: true }],
    });
    expect(await read(root, result.files.get("b.js")!)).toBe(
      'const game = "a/game/main.swf";',
    );
  });

  test("a package in a cycle keeps its own paths and binary files", async () => {
    const root = await site({
      "js/loader.js": 'const url = "vendor/tool/index.js";',
      "vendor/tool/index.js":
        'const back = "/js/loader.js"; const data = "data.bin";',
      "vendor/tool/data.bin": "data",
    });
    const result = await address(root, {
      packages: [{ path: "vendor/tool" }],
    });
    const loader = result.files.get("js/loader.js")!;
    const tool = result.packages.get("vendor/tool")!;
    expect(await read(root, `${tool}/index.js`)).toBe(
      `const back = "/${loader}"; const data = "data.bin";`,
    );
    expect(await read(root, `${tool}/data.bin`)).toBe("data");
  });

  test("hashes a cycle from its members' own text in name order", async () => {
    const a = 'load("js/../js/b.js")';
    const b = 'load("js/a.js")';
    const root = await site({ "js/a.js": a, "js/b.js": b });
    const hash = createHash("sha256")
      .update("js/a.js")
      .update(a)
      .update("js/b.js")
      .update(b)
      .digest("hex")
      .slice(0, 8);
    const result = await address(root);
    expect(result.files.get("js/a.js")).toBe(`js/a.${hash}.js`);
    expect(await read(root, `js/a.${hash}.js`)).toBe(`load("js/b.${hash}.js")`);
  });

  test("keeps the exact bytes of unchanged text files", async () => {
    const raw = Buffer.from([0x6c, 0x6f, 0x61, 0x64, 0xff, 0xfe]);
    const root = await site({});
    await mkdir(join(root, "js"));
    await writeFile(join(root, "js/raw.js"), raw);
    const result = await address(root);
    const renamed = result.files.get("js/raw.js")!;
    expect(renamed).toBe(`js/raw.${fileHash(raw)}.js`);
    expect(await readFile(join(root, renamed))).toEqual(raw);
  });
});
