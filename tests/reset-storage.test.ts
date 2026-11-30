// @ts-nocheck -- Reset driven through the real Astro XP Settings window.
import { afterEach, expect, spyOn, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  cleanupShells,
  flushShell,
  loadShell,
  login,
} from "./helpers/shell-harness";

afterEach(cleanupShells);

const SITE = join(import.meta.dir, "..", "site");

// The keys that Reset keeps, each with its reason. Every other key that
// code in site/ writes to localStorage is a user setting or user state, and
// Reset ("Delete your files and settings. Games stay.") deletes it.
const KEPT_ON_RESET = {
  virtualFileSystem:
    "The files themselves: Reset puts a new file system in its place.",
  startupSeen:
    "Not a setting: it marks that this browser saw the full startup once.",
  astroXpOfflineGameRecords:
    "Lists the games of the offline copy, which Reset keeps.",
  astroXpDownloadVersion: "Describes the offline copy, which Reset keeps.",
  astroXpDownloadBytes: "Describes the offline copy, which Reset keeps.",
  astroXpLastUpdateCheck: "A time stamp of the offline copy's update check.",
  astroXpOfflineEnabled:
    "Turns the offline copy on; a change would remove the games that stay.",
  astroXpSavePlayedGamesOffline:
    "Keeps played games offline; a change would remove the games that stay.",
  astroXpAutomaticUpdatesEnabled: "Updates the offline copy, which stays.",
  astroXpAutomaticUpdateDelay: "Updates the offline copy, which stays.",
  "vcsky.haveOriginalGame": "A game's own page keeps it. Games stay.",
  "vcsky.revc.ini": "A game's own settings file. Games stay.",
  "vcsky.key": "A game's own cloud save key. Games stay.",
  "js.cloud.sdk.v8.key": "A game's own cloud save key. Games stay.",
  "cheat-toggle-pos": "A game's own page keeps it. Games stay.",
  "cheat-fly-pos": "A game's own page keeps it. Games stay.",
  "astro-xp.scummvm.${game.id}.iso.v1":
    "Describes a game file that the browser keeps. Games stay.",
  "insidethefirewall.settings": "A game's own settings. Games stay.",
  "insidethefirewall.best": "A game's own best time. Games stay.",
  "astro-xp.revcdos.download-complete.v1":
    "Describes a game download that the browser keeps. Games stay.",
  "astro-xp.revcdos.download-source.v1":
    "Describes a game download that the browser keeps. Games stay.",
};

// The helpers that take the key as a parameter. Their callers are
// scanned instead.
const KEY_PARAMETERS = [
  "site/apps/freecell/index.js key",
  "site/js/main.js key",
];

// The scripts in site/: each .js file, and the inline scripts of each .html
// file. Vendor code is not ours and writes no storage.
const siteScripts = (dir = SITE) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory())
      return name === "vendor" ? [] : siteScripts(path);
    const source = () => readFileSync(path, "utf8");
    const file = path.slice(SITE.length - "site".length);
    if (name.endsWith(".js")) return [{ name: file, source: source() }];
    if (!name.endsWith(".html")) return [];
    return [
      ...source().matchAll(
        /<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g,
      ),
    ].map(([, inline], index) => ({
      name: `${file} script ${index + 1}`,
      source: inline,
    }));
  });

// The string constants of a script. A name that a script sets to two
// different strings, such as a short name in minified code, is not a
// constant: a write that uses it is a key parameter.
const stringConstants = (source) => {
  const constants = new Map();
  for (const [, name, , value] of source.matchAll(
    /\b(?:const|let|var)\s+([\w$]+)\s*=\s*(["'`])([^"'`]*)\2/g,
  ))
    constants.set(
      name,
      constants.has(name) && constants.get(name) !== value ? undefined : value,
    );
  return constants;
};

// Each key that code in site/ writes to localStorage. A key is a string,
// or a constant of the same script, or a constant of a shared shell script.
// Any .setItem( call counts, also through another name of the storage or
// with ?., such as `store?.setItem(KEY, value)`. A sessionStorage key is
// gone when the tab closes, so Reset has no part in it.
const keyArguments = (source) =>
  [
    ...source.matchAll(
      /(?:(?<!sessionStorage\??)\??\.\s*setItem|\bwriteJsonStorage|\bwriteJson|\bsetStartupFlag)\s*\(\s*([^,]+?)\s*,/g,
    ),
  ].map(([, argument]) => argument);

const writtenStorageKeys = () => {
  const files = siteScripts();
  const shared = new Map(
    files
      .filter(({ name }) => name.startsWith("site/js/"))
      .flatMap(({ source }) => [...stringConstants(source)]),
  );
  const keys = new Set();
  const parameters = new Set();
  for (const { name, source } of files) {
    const local = stringConstants(source);
    for (const argument of keyArguments(source)) {
      const literal = argument.match(/^(["'`])([^"'`]*)\1$/)?.[2];
      const constant = argument.split(".").at(-1);
      const key =
        literal ??
        (local.has(constant) ? local.get(constant) : shared.get(constant));
      if (key === undefined) parameters.add(`${name} ${argument}`);
      else keys.add(key);
    }
  }
  return { keys: [...keys], parameters: [...parameters].sort() };
};

const resetFromSettings = async (s) => {
  const reload = spyOn(s.window.location, "reload").mockImplementation(
    () => {},
  );
  try {
    s.document
      .querySelector('[data-desktop-id="__astro-settings"]')
      .dispatchEvent(new s.window.MouseEvent("dblclick"));
    await flushShell();
    s.document
      .querySelector(
        '.xp-window[data-game="__astro-settings"] [data-project-action="reset"]',
      )
      .click();
    await flushShell();
    [...s.document.querySelectorAll(".xp-dialog")]
      .at(-1)
      .querySelector('[data-action="yes"]')
      .click();
    await flushShell();
    expect(reload).toHaveBeenCalled();
  } finally {
    reload.mockRestore();
  }
};

const storedEntries = (s) =>
  Object.fromEntries(
    Array.from({ length: s.window.localStorage.length }, (_, index) => {
      const key = s.window.localStorage.key(index);
      return [key, s.window.localStorage.getItem(key)];
    }),
  );

test("the storage scan sees each way that a script writes a key", () => {
  expect(
    keyArguments(`
      const zzStore = globalThis.localStorage;
      zzStore?.setItem("zzOptKey", "1");
      this.storage?.setItem($r, JSON.stringify(best));
      localStorage . setItem(KEY, value);
      writeJsonStorage(OTHER_KEY, {});
      sessionStorage.setItem("zzTabKey", "1");
      environment.sessionStorage?.setItem("zzTabKey", "1");
    `),
  ).toEqual(['"zzOptKey"', "$r", "KEY", "OTHER_KEY"]);
  expect(
    stringConstants('var Ur="a",e="b";var $r="c";var e="d";').get("$r"),
  ).toBe("c");
  expect(stringConstants('var e="b";var e="d";').get("e")).toBeUndefined();
});

test("Reset deletes every key that site/ writes, except the ones kept for a reason", async () => {
  const { keys, parameters } = writtenStorageKeys();
  // A new helper that takes the key as a parameter must be added here, so
  // that its callers are checked.
  expect(parameters).toEqual(KEY_PARAMETERS);
  // The kept list names only keys that site/ writes, each with a reason.
  for (const [key, reason] of Object.entries(KEPT_ON_RESET)) {
    expect(keys).toContain(key);
    expect(reason.length).toBeGreaterThan(10);
  }
  const deleted = keys.filter((key) => !Object.hasOwn(KEPT_ON_RESET, key));
  expect(deleted).toContain("startMenuOptions");
  expect(deleted).toContain("explorerFolderViews");

  const s = await login(await loadShell());
  for (const key of deleted) s.window.localStorage.setItem(key, "{}");
  await resetFromSettings(s);
  // No copy that the page keeps in memory writes a key back.
  expect(
    deleted.filter((key) => s.window.localStorage.getItem(key) !== null),
  ).toEqual([]);
});

test("Reset puts the Start menu options and the folder views back to the defaults", async () => {
  const s = await login(
    await loadShell({
      initialStorage: {
        startMenuOptions: JSON.stringify({ items: { documents: "menu" } }),
      },
    }),
  );
  const fs = s.window.VirtualFS;
  const explorer = () =>
    s.document.querySelector('.xp-window[data-game="__my-documents"]');
  const viewOf = () => explorer().querySelector(".explorer-items").dataset.view;
  fs.open(fs.MY_DOCUMENTS);
  await flushShell();
  const defaultView = viewOf();
  explorer().querySelector('[data-explorer-menu="view"]').click();
  explorer().querySelector('[data-explorer-command="details"]').click();
  await flushShell();
  expect(viewOf()).toBe("details");
  expect(defaultView).not.toBe("details");
  s.document.getElementById("start-button").click();
  s.document.querySelector('[data-start-action="documents"]').click();
  expect(s.document.querySelectorAll(".start-program-flyout").length).toBe(1);

  await resetFromSettings(s);

  expect(s.window.localStorage.getItem("startMenuOptions")).toBeNull();
  expect(s.window.localStorage.getItem("explorerFolderViews")).toBeNull();
  // The page after the reload starts from what Reset left.
  const next = await login(
    await loadShell({ initialStorage: storedEntries(s) }),
  );
  const nextFs = next.window.VirtualFS;
  next.document.getElementById("start-button").click();
  next.document.querySelector('[data-start-action="documents"]').click();
  await flushShell();
  // My Documents opens as a window again, not as a menu.
  expect(next.document.querySelectorAll(".start-program-flyout").length).toBe(
    0,
  );
  const win = next.document.querySelector(
    '.xp-window[data-game="__my-documents"]',
  );
  expect(win === null).toBeFalse();
  expect(nextFs.MY_DOCUMENTS).toBe(fs.MY_DOCUMENTS);
  expect(win.querySelector(".explorer-items").dataset.view).toBe(defaultView);
});
