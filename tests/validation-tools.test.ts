import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { runIconValidation, validateIcons } from "../tools/validate-icons";
import {
  runJavaScriptValidation,
  validateJavaScript,
} from "../tools/validate-javascript";
import { bunCommand } from "./helpers/coverage";
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((p) => rm(p, { recursive: true, force: true })),
  );
});
async function root() {
  const p = await mkdtemp(join(tmpdir(), "flash-validation-"));
  roots.push(p);
  return p;
}
test("icon validation verifies PNG payloads, source metadata, hashes and contained paths", async () => {
  const dir = await root();
  await mkdir(join(dir, "js"));
  await mkdir(join(dir, "assets/icons"), { recursive: true });
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  await writeFile(join(dir, "assets/icons/good.png"), png);
  await writeFile(join(dir, "assets/icons/bad.png"), "not png");
  const source = {
    file: "good.png",
    sha256: createHash("sha256").update(png).digest("hex"),
    source: "https://example.com/icon",
    retrieved: "2026-09-26",
  };
  await writeFile(
    join(dir, "js/games.js"),
    'window.FLASH_GAMES = { good: {icon:"assets/icons/good.png"}, fallback:{} };',
  );
  await writeFile(
    join(dir, "assets/icons/SOURCES.json"),
    JSON.stringify({ good: source }),
  );
  expect(validateIcons(dir)).toEqual({
    errors: [],
    missing: ["fallback"],
    validated: 1,
  });
  expect(validateIcons(dir, true).errors).toEqual(["missing icons: fallback"]);
  await writeFile(
    join(dir, "js/games.js"),
    'window.FLASH_GAMES = { escape: {icon:"../outside.png"}, missing:{icon:"absent.png"}, bad:{icon:"assets/icons/bad.png"}, metadata:{icon:"assets/icons/good.png"} };',
  );
  await writeFile(
    join(dir, "assets/icons/SOURCES.json"),
    JSON.stringify({
      metadata: { file: "wrong", sha256: "wrong" },
      orphan: source,
    }),
  );
  const errors = validateIcons(dir).errors.join("\n");
  for (const message of [
    "escapes site/",
    "missing absent.png",
    "not a valid PNG",
    "missing SOURCES.json",
    "source file does not match",
    "SHA-256 does not match",
    "source URL and retrieval date",
    "no matching game",
  ])
    expect(errors).toContain(message);
});
test("JavaScript validation scans nested sources and rejects syntax errors", async () => {
  const dir = await root();
  await mkdir(join(dir, "nested"));
  await writeFile(join(dir, "ok.js"), "const answer = 42;");
  await writeFile(join(dir, "nested/module.js"), "export const value = 1;");
  expect(await validateJavaScript(dir)).toBe(2);
  await writeFile(join(dir, "nested/bad.js"), "const = ;");
  await expect(validateJavaScript(dir)).rejects.toThrow();
});
test("icon validation treats a catalog without games as empty", async () => {
  const dir = await root();
  await mkdir(join(dir, "js"));
  await mkdir(join(dir, "assets/icons"), { recursive: true });
  await writeFile(join(dir, "js/games.js"), "window.OTHER = {};");
  await writeFile(join(dir, "assets/icons/SOURCES.json"), "{}");
  expect(validateIcons(dir)).toEqual({ errors: [], missing: [], validated: 0 });
});
test("validation command lines check the real site", () => {
  for (const [tool, output] of [
    ["validate-icons.ts", "sourced icons"],
    ["validate-javascript.ts", "browser JavaScript files"],
  ]) {
    const result = Bun.spawnSync(
      bunCommand(join(import.meta.dir, "..", "tools", tool)),
      { stderr: "pipe", stdout: "pipe" },
    );
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toContain(output);
  }
  expect(validateIcons().errors).toEqual([]);
});
test("the icon validation command fails with each error it finds", async () => {
  const dir = await root();
  await mkdir(join(dir, "js"));
  await mkdir(join(dir, "assets/icons"), { recursive: true });
  await writeFile(
    join(dir, "js/games.js"),
    'window.FLASH_GAMES = { broken: {icon:"assets/icons/absent.png"} };',
  );
  await writeFile(join(dir, "assets/icons/SOURCES.json"), "{}");
  const result = Bun.spawnSync(
    bunCommand(
      join(import.meta.dir, "..", "tools", "validate-icons.ts"),
      `--site=${dir}`,
    ),
    { stderr: "pipe", stdout: "pipe" },
  );
  expect(result.exitCode).toBe(1);
  expect(result.stderr.toString()).toContain(
    "ERROR: broken: missing assets/icons/absent.png",
  );
});

async function iconSite(games: string, sources: object) {
  const dir = await root();
  await mkdir(join(dir, "js"));
  await mkdir(join(dir, "assets/icons"), { recursive: true });
  await writeFile(join(dir, "js/games.js"), games);
  await writeFile(
    join(dir, "assets/icons/SOURCES.json"),
    JSON.stringify(sources),
  );
  return dir;
}

test("icon validation names every missing icon and needs both source fields", async () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const dir = await iconSite(
    'window.FLASH_GAMES = { one: {}, two: {}, dated: {icon:"assets/icons/dated.png"} };',
    {
      dated: {
        file: "dated.png",
        sha256: createHash("sha256").update(png).digest("hex"),
        source: "https://example.com/icon",
      },
    },
  );
  await writeFile(join(dir, "assets/icons/dated.png"), png);
  expect(validateIcons(dir, true).errors).toEqual([
    "dated: source URL and retrieval date are required",
    "missing icons: one, two",
  ]);
});

test("icon validation reports the catalog file in a script error", async () => {
  const dir = await iconSite("throw new Error('broken catalog');", {});
  expect(() => validateIcons(dir)).toThrow(
    expect.objectContaining({
      stack: expect.stringContaining(join(dir, "js", "games.js")),
    }),
  );
});

test("the icon validation command reads its flags and prints a result", async () => {
  const dir = await iconSite("window.FLASH_GAMES = { fallback: {} };", {});
  const log = spyOn(console, "log").mockImplementation(() => {});
  const error = spyOn(console, "error").mockImplementation(() => {});
  try {
    expect(runIconValidation([`--site=${dir}`])).toBe(0);
    expect(log.mock.calls).toEqual([
      ["Validated 0 sourced icons; 1 games still use fallbacks."],
    ]);
    expect(runIconValidation(["--require-all", `--site=${dir}`])).toBe(1);
    expect(error.mock.calls).toEqual([["ERROR: missing icons: fallback"]]);
    expect(log).toHaveBeenCalledTimes(1);
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
});

test("JavaScript validation reads plain JavaScript files only, in name order", async () => {
  const dir = await root();
  await mkdir(join(dir, "folder.js"));
  await writeFile(join(dir, "ok.js"), "const answer = 42;");
  expect(await validateJavaScript(dir)).toBe(1);

  // JSX parses with Bun's default loader but is not browser JavaScript.
  await writeFile(join(dir, "ok.js"), "const element = <div />;");
  await expect(validateJavaScript(dir)).rejects.toThrow();

  await writeFile(join(dir, "ok.js"), "const answer = 42;");
  // Many broken files make a directory order that is not name order likely.
  for (let index = 0; index < 20; index += 1)
    await writeFile(
      join(dir, `${String(index).padStart(2, "0")}.js`),
      "const = ;",
    );
  const error = spyOn(console, "error").mockImplementation(() => {});
  try {
    await expect(validateJavaScript(dir)).rejects.toThrow();
    expect(error.mock.calls).toEqual([["Invalid JavaScript in site/00.js"]]);
  } finally {
    error.mockRestore();
  }
});

test("the JavaScript validation command checks site/ by default", async () => {
  const site = join(import.meta.dir, "..", "site");
  const log = spyOn(console, "log").mockImplementation(() => {});
  try {
    await runJavaScriptValidation();
    expect(log.mock.calls).toEqual([
      [`Validated ${await validateJavaScript(site)} browser JavaScript files.`],
    ]);
  } finally {
    log.mockRestore();
  }
});

test("the icon validation command checks site/ without flags", () => {
  const log = spyOn(console, "log").mockImplementation(() => {});
  try {
    expect(runIconValidation([])).toBe(0);
    expect(log.mock.calls[0][0]).toStartWith("Validated ");
  } finally {
    log.mockRestore();
  }
});
