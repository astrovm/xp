import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { extractSwf } from "../tools/extract-swf";
import { bunCommand } from "./helpers/coverage";

const TOOL = join(import.meta.dir, "..", "tools", "extract-swf.ts");
const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((path) => rm(path, { force: true, recursive: true })),
  );
});

async function fixture(platform: "mac" | "windows", swf: Buffer) {
  const directory = await mkdtemp(join(tmpdir(), "astro-xp-extract-"));
  temporaryDirectories.push(directory);
  const input = join(directory, platform === "mac" ? "game.app" : "game.exe");
  const trailer = Buffer.alloc(8);
  if (platform === "mac") {
    trailer.writeUInt32BE(swf.length, 0);
    trailer.writeUInt32BE(0xfa123456, 4);
  } else {
    trailer.writeUInt32LE(0xfa123456, 0);
    trailer.writeUInt32LE(swf.length, 4);
  }
  await writeFile(
    input,
    Buffer.concat([
      Buffer.from(platform === "mac" ? "Joy!projector" : "MZprojector"),
      swf,
      trailer,
    ]),
  );
  return input;
}

describe("SWF projector extraction", () => {
  for (const platform of ["mac", "windows"] as const) {
    test(`extracts a ${platform} projector`, async () => {
      const swf = Buffer.from("FWS embedded game");
      const input = await fixture(platform, swf);
      await extractSwf(input);
      expect(await readFile(input.replace(/\.[^.]+$/, ".swf"))).toEqual(swf);
    });
  }

  test("rejects an impossible embedded size", async () => {
    const input = await fixture("windows", Buffer.from("FWS"));
    const content = await readFile(input);
    content.writeUInt32LE(content.length, content.length - 4);
    await writeFile(input, content);
    await expect(extractSwf(input)).rejects.toThrow(
      "invalid embedded file size",
    );
  });
});

test("keeps the CLI entry point working", async () => {
  const input = await fixture("windows", Buffer.from("FWS"));
  expect(Bun.spawnSync(bunCommand(TOOL, input)).exitCode).toBe(0);
});
test("rejects missing, short, non-projector and malformed inputs", async () => {
  await expect(extractSwf()).rejects.toThrow("Usage:");
  const input = await fixture("windows", Buffer.from("FWS"));
  for (const contents of [
    Buffer.from("MZ"),
    Buffer.alloc(12),
    Buffer.from("MZinvalid trailer"),
  ]) {
    await writeFile(input, contents);
    await expect(extractSwf(input)).rejects.toThrow(
      "Probably not a Flash application",
    );
  }
});

describe("SWF projector checks", () => {
  test("names the bad size of an 8-byte projector trailer", async () => {
    const input = await fixture("mac", Buffer.alloc(0));
    const trailer = Buffer.alloc(4);
    trailer.writeUInt32BE(0xfa123456, 0);
    await writeFile(input, Buffer.concat([Buffer.from("Joy!"), trailer]));
    await expect(extractSwf(input)).rejects.toThrow(
      "invalid embedded file size",
    );
  });

  test("rejects a file that is neither a Mac nor a Windows projector", async () => {
    const input = await fixture("windows", Buffer.from("FWS"));
    const content = await readFile(input);
    content.write("XX", 0);
    await writeFile(input, content);
    await expect(extractSwf(input)).rejects.toThrow(
      "Probably not a Flash application",
    );
  });

  test("accepts an embedded size that fills the file before the trailer", async () => {
    const input = await fixture("windows", Buffer.from("FWS"));
    const content = await readFile(input);
    content.writeUInt32LE(content.length - 8, content.length - 4);
    await writeFile(input, content);
    await extractSwf(input);
    expect(await readFile(input.replace(/\.[^.]+$/, ".swf"))).toEqual(
      content.subarray(0, -8),
    );
  });
});
