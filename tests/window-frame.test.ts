// A window's frame is a caption and three edges, drawn as separate parts by
// css/shell/windows.css. The parts fit only when the title bar has the
// frame's own size. scripts/check-window-frames.sh looks at the pixels in a
// real browser. These tests keep the rules that the pixels depend on.
import { expect, test } from "bun:test";
import { Glob } from "bun";
import { readFileSync } from "node:fs";
import sharp from "sharp";

const site = new URL("../site/", import.meta.url);
const styleSheets = [...new Glob("{css,apps}/**/*.css").scanSync(site.pathname)]
  .sort()
  .map((path) => ({
    path,
    // Without the comments, which can contain braces.
    text: readFileSync(new URL(path, site), "utf8").replace(
      /\/\*[\s\S]*?\*\//g,
      "",
    ),
  }));

// Each rule of a style sheet, as its selectors and its declarations.
const rules = (text: string) =>
  [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    selectors: match[1]!.split(",").map((selector) => selector.trim()),
    declarations: Object.fromEntries(
      match[2]!
        .split(";")
        .map((declaration) => declaration.split(":"))
        .filter((parts) => parts.length > 1)
        .map(([property, ...value]) => [
          property!.trim(),
          value.join(":").trim().replace(/\s+/g, " "),
        ]),
    ),
  }));

test("only the frame's own rules set the size of a title bar", () => {
  // Paint had its own rule with no side margins and a 29px height, and
  // Minesweeper one with a 28px height. Their title bars then did not reach
  // the frame's edges, and the desktop showed between the parts.
  // Each property that sets a size or a margin, in its physical and its
  // logical form.
  const isSize = (property: string) =>
    /^((min|max)-)?(height|width|block-size|inline-size)$|^margin(-|$)/.test(
      property,
    );
  // A selector for the title bar itself, also in a state such as :hover or
  // with one more class. Not for a part of it, such as ::before.
  const isTitleBar = (selector: string) =>
    /\.title-bar(\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+(\([^)]*\))?)*$/.test(
      selector,
    );
  expect(
    [
      ".title-bar",
      ".xp-window > .title-bar",
      ".title-bar:hover",
      ".title-bar.dragging",
      ".title-bar[data-state]",
      ".title-bar:not(.small)",
      ".title-bar::before",
      ".title-bar .title-text",
      ".dialog-title-bar-row",
    ].filter(isTitleBar),
  ).toEqual([
    ".title-bar",
    ".xp-window > .title-bar",
    ".title-bar:hover",
    ".title-bar.dragging",
    ".title-bar[data-state]",
    ".title-bar:not(.small)",
  ]);
  expect(
    ["height", "max-height", "margin-inline", "block-size", "top"].filter(
      isSize,
    ),
  ).toEqual(["height", "max-height", "margin-inline", "block-size"]);
  const found = styleSheets.flatMap(({ path, text }) =>
    rules(text)
      .filter(({ selectors }) => selectors.some(isTitleBar))
      .map(({ selectors, declarations }) => ({
        path,
        selectors: selectors.join(", "),
        sizes: Object.fromEntries(
          Object.entries(declarations).filter(([property]) => isSize(property)),
        ),
      }))
      .filter(({ sizes: set }) => Object.keys(set).length),
  );
  expect(found).toEqual([
    {
      // The About dialog's client area is 1px wider on the right, and its
      // caption covers the first rows of the side edges.
      path: "css/apps/programs.css",
      selectors: ".about-windows-dialog > .title-bar",
      sizes: { height: "31px", "margin-right": "-2px" },
    },
    {
      // Windows Classic draws the title bar inside the frame.
      path: "css/shell/themes.css",
      selectors:
        'html[data-xp-appearance="classic"] .title-bar, html[data-xp-appearance="classic"] .xp-window.maximized .title-bar',
      sizes: { height: "18px", "min-height": "18px", margin: "0" },
    },
    {
      // A dialog's frame: 3px edges that start below a 29px caption.
      path: "css/shell/windows.css",
      selectors: ".xp-dialog > .title-bar, .dialog-frame > .title-bar",
      sizes: { height: "29px", margin: "0 -3px" },
    },
    {
      // A window's frame: 4px edges that start below a 30px caption.
      path: "css/shell/windows.css",
      selectors: ".title-bar",
      sizes: { height: "30px", margin: "0 -4px" },
    },
  ]);
});

test("each caption bitmap has the rows that its box stretches", async () => {
  const windows = rules(
    styleSheets.find(({ path }) => path === "css/shell/windows.css")!.text,
  );
  // All the declarations of a selector, from each rule that names it.
  const declarations = (selector: string) =>
    Object.assign(
      {},
      ...windows
        .filter(({ selectors }) => selectors.includes(selector))
        .map((rule) => rule.declarations),
    ) as Record<string, string>;
  const px = (value: string) => Number(/^(-?\d+)px$/.exec(value)![1]);
  // The caption's sizing margins: 9 rows at the top and 17 at the bottom
  // keep their size, and the rows between them stretch.
  const [, top, bottom] = /^var\(--win-caption\) (\d+) \d+ (\d+) \d+ fill/
    .exec(declarations(".title-bar::before")["border-image"]!)!
    .map(Number);
  const fixedRows = top! + bottom!;
  const restoredBox = px(declarations(".title-bar").height!);
  const maximizedBox =
    restoredBox -
    px(declarations(".xp-window.maximized .title-bar::before").top!);
  // A window with a dialog's frame has a 29px title bar. Task Manager can
  // maximize one, and then its caption box must have the fixed rows also.
  for (const frame of [".xp-dialog", ".dialog-frame"])
    expect(
      px(declarations(`${frame} > .title-bar`).height!) -
        px(
          declarations(`.xp-window${frame}.maximized > .title-bar::before`)
            .top!,
        ),
    ).toBe(fixedRows);
  // The backing of each caption has the box of the caption.
  for (const caption of [
    ".xp-window.maximized .title-bar",
    ".xp-window.xp-dialog.maximized > .title-bar",
    ".xp-window.dialog-frame.maximized > .title-bar",
  ])
    expect(declarations(`${caption}::after`).top).toBe(
      declarations(`${caption}::before`).top!,
    );
  const height = async (name: string) =>
    (
      await sharp(
        new URL(`assets/xp/windows/${name}.png`, site).pathname,
      ).metadata()
    ).height;
  for (const scheme of ["blue", "olive", "silver"])
    for (const state of [0, 1]) {
      // A restored caption stretches its middle rows, so it must have some.
      expect(restoredBox).toBeGreaterThan(fixedRows);
      expect(await height(`${scheme}-caption-${state}`)).toBeGreaterThan(
        fixedRows,
      );
      // Silver's maximized caption has no middle rows. A box that stretches
      // them shows the desktop through the title bar, so the box must have
      // none also.
      expect(
        await height(`${scheme}-caption-maximized-${state}`),
      ).toBeGreaterThanOrEqual(fixedRows);
      expect(maximizedBox).toBe(fixedRows);
    }
});

test("no caption button bitmap keeps a pixel of the theme's key color", async () => {
  // The theme draws the Window class with transparency: a magenta pixel is a
  // hole. Olive Green's and Silver's button bitmaps are 24-bit and mark their
  // corners that way. Without the key, each button had magenta corners.
  for (const scheme of ["blue", "olive", "silver"])
    for (const button of ["caption-button", "close-button"]) {
      const { data } = await sharp(
        new URL(`assets/xp/windows/${scheme}-${button}.png`, site).pathname,
      )
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      let keyPixels = 0;
      for (let offset = 0; offset < data.length; offset += 4)
        if (
          data[offset] === 255 &&
          data[offset + 1] === 0 &&
          data[offset + 2] === 255 &&
          data[offset + 3] === 255
        )
          keyPixels++;
      expect([scheme, button, keyPixels]).toEqual([scheme, button, 0]);
    }
});

test("Windows Classic draws no part of the Luna frame", () => {
  // The Luna caption, its backing and the bottom edge are generated parts.
  // Windows Classic draws its frame with borders, so it hides each one.
  const hidden = styleSheets
    .flatMap(({ text }) => rules(text))
    .filter(({ declarations }) => declarations.display === "none")
    .flatMap(({ selectors }) => selectors);
  for (const part of [
    ".xp-window::after",
    ".title-bar::before",
    ".title-bar::after",
  ])
    expect(hidden).toContain(`html[data-xp-appearance="classic"] ${part}`);
});

test("Windows Classic has its caption buttons inside its title bar", () => {
  // Luna's buttons start 5px below the title bar's padding. With that
  // margin, the buttons of an 18px Windows Classic title bar reached 3px
  // into the menu bar, which cut them off.
  const classic = (part: string) =>
    Object.assign(
      {},
      ...styleSheets
        .flatMap(({ text }) => rules(text))
        .filter(({ selectors }) =>
          selectors.includes(`html[data-xp-appearance="classic"] ${part}`),
        )
        .map((rule) => rule.declarations),
    ) as Record<string, string>;
  const px = (value: string) => Number(/^(\d+)px/.exec(value)![1]);
  const bar = px(classic(".title-bar").height!);
  const top =
    px(classic(".title-bar").padding!) +
    px(classic(".title-buttons")["margin-top"]!);
  const button = px(classic(".tb-btn").height!);
  // Like XP: 2px above the buttons and 2px below.
  expect([bar, top, bar - top - button]).toEqual([18, 2, 2]);
});
