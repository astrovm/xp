// @ts-nocheck -- Real Explorer windows driven through Happy DOM events.
import { afterEach, expect, test } from "bun:test";
import { coverageBuildPlugins } from "./helpers/coverage";
import {
  cleanupShells,
  flushShell,
  clickStartAction,
  loadShell,
  login,
  SHOW_EXTENSIONS,
} from "./helpers/shell-harness";
import { TIFF_2_BY_3_RGB } from "./helpers/tiff-fixture";

afterEach(cleanupShells);

const ART = "data:image/png;base64,iVBORw0KGgo=";
const SAMPLES = [
  "/assets/xp/sample-pictures/blue-hills.jpg",
  "/assets/xp/sample-pictures/sunset.jpg",
  "/assets/xp/sample-pictures/water-lilies.jpg",
  "/assets/xp/sample-pictures/winter.jpg",
];

async function openShell(options) {
  const s = await login(await loadShell(options));
  const fs = s.window.VirtualFS;
  // VirtualFS opens every folder in the same Explorer window.
  const explorer = () =>
    s.document.querySelector('.xp-window[data-game="__my-documents"]');
  const open = async (folderId) => {
    fs.open(folderId);
    await flushShell();
  };
  const items = (win) => win.querySelector(".explorer-items");
  const item = (win, id) =>
    win.querySelector(`.explorer-item[data-node-id="${id}"]`);
  const pick = async (win, command) => {
    win.querySelector(`[data-explorer-command="${command}"]`).click();
    await flushShell();
  };
  const viewMenu = async (win, view) => {
    win.querySelector('[data-explorer-menu="view"]').click();
    await pick(win, view);
  };
  return { s, fs, explorer, open, items, item, pick, viewMenu };
}

test("Sample Pictures opens in Filmstrip, other picture folders in Thumbnails, and other folders in Tiles", async () => {
  const h = await openShell();
  const { fs } = h;
  const album = fs.createFolder(fs.MY_PICTURES, "Album");
  await h.open(fs.MY_PICTURES);
  const pictures = h.explorer();
  expect(h.items(pictures).dataset.view).toBe("thumbnails");
  h.item(pictures, fs.SAMPLE_PICTURES).dispatchEvent(
    new h.s.window.MouseEvent("dblclick"),
  );
  await flushShell();
  expect(h.items(pictures).dataset.view).toBe("filmstrip");
  await h.open(album.id);
  expect(h.items(h.explorer()).dataset.view).toBe("thumbnails");
  await h.open(fs.MY_DOCUMENTS);
  expect(h.items(h.explorer()).dataset.view).toBe("tiles");
});

test("Explorer keeps the view of each folder, also after a reload", async () => {
  const h = await openShell();
  const { fs } = h;
  const first = fs.createFolder(fs.MY_DOCUMENTS, "First");
  const second = fs.createFolder(fs.MY_DOCUMENTS, "Second");
  await h.open(first.id);
  const win = h.explorer();
  await h.viewMenu(win, "details");
  expect(h.items(win).dataset.view).toBe("details");
  // Another folder keeps its own view.
  win.querySelector('[data-explorer-action="up"]').click();
  await flushShell();
  h.item(win, second.id).dispatchEvent(new h.s.window.MouseEvent("dblclick"));
  await flushShell();
  expect(h.items(win).dataset.view).toBe("tiles");
  await h.viewMenu(win, "list");
  // Back in the first folder, its view comes back.
  win.querySelector('[data-explorer-action="back"]').click();
  await flushShell();
  win.querySelector('[data-explorer-action="back"]').click();
  await flushShell();
  expect(h.items(win).dataset.view).toBe("details");
  // The Views menu marks the folder's view.
  win.querySelector('[data-explorer-menu="view"]').click();
  expect(
    win.querySelector('[data-explorer-command="details"]').textContent,
  ).toContain("•");
  expect(
    win.querySelector('[data-explorer-command="list"]').textContent,
  ).not.toContain("•");
  // A picture folder can leave Thumbnails too.
  await h.open(fs.MY_PICTURES);
  const pictures = h.explorer();
  await h.viewMenu(pictures, "icons");
  expect(h.items(pictures).dataset.view).toBe("icons");

  const saved = h.s.window.localStorage.getItem("explorerFolderViews");
  expect(JSON.parse(saved)).toEqual([
    [first.id, "details"],
    [second.id, "list"],
    [fs.MY_PICTURES, "icons"],
  ]);
  const reloaded = await openShell({
    initialStorage: { explorerFolderViews: saved },
  });
  // Test files live only in memory, so the check uses a well-known folder.
  await reloaded.open(reloaded.fs.MY_PICTURES);
  expect(reloaded.items(reloaded.explorer()).dataset.view).toBe("icons");
});

test("Explorer remembers the newest 400 folder views and ignores bad saved views", async () => {
  const old = Array.from({ length: 400 }, (_, index) => [
    `old-${index}`,
    "list",
  ]);
  const h = await openShell({
    initialStorage: { explorerFolderViews: JSON.stringify(old) },
  });
  await h.open(h.fs.MY_DOCUMENTS);
  await h.viewMenu(h.explorer(), "icons");
  const saved = JSON.parse(
    h.s.window.localStorage.getItem("explorerFolderViews"),
  );
  expect(saved).toHaveLength(400);
  expect(saved[0]).toEqual(["old-1", "list"]);
  expect(saved.at(-1)).toEqual([h.fs.MY_DOCUMENTS, "icons"]);

  for (const bad of [
    "not json",
    JSON.stringify({ [h.fs.MY_DOCUMENTS]: "list" }),
    JSON.stringify([[h.fs.MY_DOCUMENTS, "filmstrip"]]),
    JSON.stringify([[h.fs.MY_DOCUMENTS, "list", "invalid order"]]),
    JSON.stringify([[7, "list"]]),
    JSON.stringify(["list"]),
  ]) {
    const other = await openShell({
      initialStorage: { explorerFolderViews: bad },
    });
    await other.open(other.fs.MY_DOCUMENTS);
    expect(other.items(other.explorer()).dataset.view).toBe("tiles");
  }
});

test("the Views toolbar button opens the views, like XP", async () => {
  const h = await openShell();
  await h.open(h.fs.MY_DOCUMENTS);
  const win = h.explorer();
  const button = win.querySelector('[data-explorer-action="view"]');
  button.click();
  const menu = win.querySelector(".explorer-menu");
  expect(menu.hidden).toBeFalse();
  expect(menu.dataset.explorerMenuName).toBe("views");
  expect(
    [...menu.querySelectorAll("[data-explorer-command]")].map(
      (entry) => entry.dataset.explorerCommand,
    ),
  ).toEqual(["thumbnails", "tiles", "icons", "list", "details"]);
  expect(menu.querySelector(".checked").dataset.explorerCommand).toBe("tiles");
  // Opening the menu leaves the view as it was.
  expect(h.items(win).dataset.view).toBe("tiles");
  await h.pick(win, "list");
  expect(h.items(win).dataset.view).toBe("list");
  expect(menu.hidden).toBeTrue();
});

test("the Views menu closes on other toolbar buttons, toggles, and gives focus back on Escape", async () => {
  const h = await openShell();
  const { fs } = h;
  const child = fs.createFolder(fs.MY_DOCUMENTS, "Child");
  await h.open(child.id);
  const win = h.explorer();
  const button = win.querySelector('[data-explorer-action="view"]');
  const menu = win.querySelector(".explorer-menu");
  expect(button.getAttribute("aria-haspopup")).toBe("menu");
  button.click();
  expect(button.getAttribute("aria-expanded")).toBe("true");
  // Another toolbar button closes the menu before it acts.
  win.querySelector('[data-explorer-action="up"]').click();
  await flushShell();
  expect(menu.hidden).toBeTrue();
  expect(button.getAttribute("aria-expanded")).toBe("false");
  // A second click on Views closes its menu.
  button.click();
  expect(menu.hidden).toBeFalse();
  button.click();
  expect(menu.hidden).toBeTrue();
  // Escape closes a menu that the keyboard opened and focuses the Views
  // button.
  const escape = () =>
    menu.dispatchEvent(
      new h.s.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  button.focus();
  button.click();
  menu.querySelector("[data-explorer-command]").focus();
  escape();
  expect(menu.hidden).toBeTrue();
  expect(h.s.document.activeElement === button).toBeTrue();
  // A mouse press leaves the keys on the list, so Escape gives them back
  // there.
  h.items(win).focus();
  button.click();
  menu.querySelector("[data-explorer-command]").focus();
  escape();
  expect(menu.hidden).toBeTrue();
  expect(h.s.document.activeElement === h.items(win)).toBeTrue();
  // A click outside the window closes it too.
  button.click();
  h.s.document.body.dispatchEvent(
    new h.s.window.MouseEvent("pointerdown", { bubbles: true }),
  );
  expect(menu.hidden).toBeTrue();
  expect(button.getAttribute("aria-expanded")).toBe("false");
});

test("a new view shows in every Explorer window on that folder", async () => {
  const h = await openShell();
  const { fs } = h;
  await h.open(fs.MY_DOCUMENTS);
  const documents = h.explorer();
  h.s.document
    .querySelector('[data-desktop-id="__my-computer"]')
    .dispatchEvent(new h.s.window.MouseEvent("dblclick", { bubbles: true }));
  await flushShell();
  const computer = h.s.document.querySelector(
    '.xp-window[data-game="__my-computer"]',
  );
  h.item(computer, fs.MY_DOCUMENTS).dispatchEvent(
    new h.s.window.MouseEvent("dblclick"),
  );
  await flushShell();
  expect(h.items(computer).dataset.view).toBe("tiles");
  await h.viewMenu(documents, "details");
  expect(h.items(computer).dataset.view).toBe("details");
});

test("Thumbnails view shows pictures, and folders show up to 4 of their pictures", async () => {
  const h = await openShell();
  const { fs } = h;
  const art = fs.createFile(fs.MY_PICTURES, "art.png", {
    content: ART,
    contentEncoding: "data-url",
  });
  const broken = fs.createFile(fs.MY_PICTURES, "broken.png", {
    content: "data:image/png;base64,AAAA",
    contentEncoding: "data-url",
  });
  const notes = fs.createFile(fs.MY_PICTURES, "notes.txt", {
    content: "hello",
  });
  const empty = fs.createFolder(fs.MY_PICTURES, "Empty");
  const words = fs.createFolder(fs.MY_PICTURES, "Words");
  fs.createFile(words.id, "a.txt", { content: "text" });
  fs.createFolder(words.id, "Inner");
  const mixed = fs.createFolder(fs.MY_PICTURES, "Mixed");
  // Pictures sort by name, and only the first 4 show.
  for (const name of ["e.png", "c.png", "a.png", "d.png", "b.png"])
    fs.createFile(mixed.id, name, {
      content: `${ART}#${name}`,
      contentEncoding: "data-url",
    });
  fs.createFile(mixed.id, "0.txt", { content: "text" });

  await h.open(fs.MY_PICTURES);
  const win = h.explorer();
  const picture = (id) =>
    h.item(win, id).querySelector("img.thumbnail-picture");
  const previews = (id) =>
    [...h.item(win, id).querySelectorAll(".folder-thumbnail-pictures img")].map(
      (image) => image.getAttribute("src"),
    );

  expect(picture(art.id).getAttribute("src")).toBe(ART);
  expect(picture(notes.id)).toBeNull();
  expect(previews(fs.SAMPLE_PICTURES)).toEqual(SAMPLES);
  expect(previews(mixed.id)).toEqual(
    ["a.png", "b.png", "c.png", "d.png"].map((name) => `${ART}#${name}`),
  );
  // A folder without pictures keeps its folder icon.
  for (const folder of [empty, words]) {
    expect(
      h.item(win, folder.id).querySelector(".folder-thumbnail"),
    ).toBeNull();
    expect(
      h.item(win, folder.id).querySelector(".explorer-item-icon img"),
    ).not.toBeNull();
  }
  // A picture the browser cannot draw shows its icon instead.
  picture(broken.id).dispatchEvent(new h.s.window.Event("error"));
  expect(picture(broken.id)).toBeNull();
  expect(
    h.item(win, broken.id).querySelector(".explorer-item-icon img"),
  ).not.toBeNull();
  // A preview the browser cannot draw leaves the others.
  h.item(win, mixed.id)
    .querySelector(".folder-thumbnail-pictures img")
    .dispatchEvent(new h.s.window.Event("error"));
  expect(previews(mixed.id)).toEqual(
    ["b.png", "c.png", "d.png"].map((name) => `${ART}#${name}`),
  );

  // A folder whose previews all fail shows its folder icon.
  const lone = fs.createFolder(fs.MY_PICTURES, "Lone");
  fs.createFile(lone.id, "only.png", {
    content: ART,
    contentEncoding: "data-url",
  });
  h.item(win, lone.id)
    .querySelector(".folder-thumbnail-pictures img")
    .dispatchEvent(new h.s.window.Event("error"));
  expect(h.item(win, lone.id).querySelector(".folder-thumbnail")).toBeNull();
  expect(
    h.item(win, lone.id).querySelector(".explorer-item-icon img"),
  ).not.toBeNull();

  // Other views show icons.
  await h.viewMenu(win, "tiles");
  expect(win.querySelector(".thumbnail-picture, .folder-thumbnail")).toBeNull();
});

test("Details view lists the name, type and size of each item in its own column", async () => {
  const h = await openShell();
  const { fs } = h;
  const file = fs.createFile(fs.MY_DOCUMENTS, "big.txt", {
    content: "x".repeat(28521),
  });
  await h.open(fs.MY_DOCUMENTS);
  const win = h.explorer();
  await h.viewMenu(win, "details");
  const header = (target) =>
    [...target.querySelector(".explorer-details-header").children].map(
      (cell) => cell.textContent,
    );
  expect(header(win)).toEqual(["Name", "Size", "Type", "Date Modified"]);
  const row = h.item(win, file.id);
  expect([...row.children].map((cell) => cell.className)).toEqual([
    "explorer-item-icon",
    "explorer-item-label",
    "explorer-detail-size",
    "explorer-detail-type",
    "explorer-detail-modified",
  ]);
  // Like XP, the name hides the extension of a known type.
  expect(row.querySelector(".explorer-item-label b").textContent).toBe("big");
  expect(row.querySelector(".explorer-detail-size").textContent).toBe("28 KB");
  expect(row.querySelector(".explorer-detail-type").textContent).toBe(
    "Text Document",
  );
  expect(row.querySelector(".explorer-detail-modified").textContent).toBe(
    h.s.window.XPDialogs.formatDetailsDate(fs.getNode(file.id).modified),
  );
  // Folders leave the size empty.
  const folder = fs.createFolder(fs.MY_DOCUMENTS, "Box");
  expect(
    h.item(win, folder.id).querySelector(".explorer-detail-size").textContent,
  ).toBe("");
  // My Computer has no drive sizes, so it shows only the name and type.
  await h.open(fs.MY_COMPUTER);
  await h.viewMenu(win, "details");
  expect(header(win)).toEqual(["Name", "Type"]);
  expect(
    [...h.item(win, fs.DRIVE_C).children].map((cell) => cell.textContent),
  ).toEqual(["", "Local Disk (C:)", "Local Disk"]);
});

test("drives, My Computer and the Recycle Bin keep their icons in Thumbnails", async () => {
  const h = await openShell();
  const { fs } = h;
  fs.createFile(fs.DRIVE_C, "root.png", {
    content: ART,
    contentEncoding: "data-url",
  });
  fs.remove(
    fs.createFile(fs.MY_DOCUMENTS, "gone.png", {
      content: ART,
      contentEncoding: "data-url",
    }).id,
  );
  await h.open(fs.MY_COMPUTER);
  const win = h.explorer();
  await h.viewMenu(win, "thumbnails");
  expect(win.querySelector(".folder-thumbnail")).toBeNull();
  // My Documents keeps My Computer's plain folder icon when its preview fails.
  fs.createFile(fs.MY_DOCUMENTS, "photo.png", {
    content: ART,
    contentEncoding: "data-url",
  });
  await flushShell();
  h.item(win, fs.MY_DOCUMENTS)
    .querySelector(".folder-thumbnail-pictures img")
    .dispatchEvent(new h.s.window.Event("error"));
  expect(
    h
      .item(win, fs.MY_DOCUMENTS)
      .querySelector(".explorer-item-icon img")
      .getAttribute("src"),
  ).toContain("NewFolder.png");
  expect(
    h.item(win, fs.DRIVE_C).querySelector(".explorer-item-icon img"),
  ).not.toBeNull();
  // The Recycle Bin and My Computer show where a folder lists them, such as
  // the Desktop in the file dialogs.
  for (const id of [fs.RECYCLE_BIN, fs.MY_COMPUTER]) {
    const icon = h.s.document.createElement("span");
    icon.textContent = "icon";
    h.s.window.XPDialogs.fillThumbnail(icon, fs.getNode(id), () => null);
    expect(icon.textContent).toBe("icon");
  }
});

// The harness draws nothing, so a picture loads with the given size, or
// fails. Each call affects the next image that waits for its "load" event
// (the rotation's image). Previews and thumbnails wait for nothing.
function stubNextPicture(
  h,
  { width = 8, height = 6, fail = false, held = false } = {},
) {
  // A held picture loads only when the test calls the returned function.
  let release = () => {};
  const loaded = held
    ? new Promise((resolve) => (release = resolve))
    : Promise.resolve();
  if (!h.pictureStubs) {
    h.pictureStubs = [];
    const document = h.s.document;
    const { get: getSrc, set: setSrc } = Object.getOwnPropertyDescriptor(
      h.s.window.HTMLImageElement.prototype,
      "src",
    );
    const createElement = document.createElement;
    document.createElement = function (name, ...args) {
      const element = createElement.call(this, name, ...args);
      if (name !== "img") return element;
      let waits = false;
      // A stubbed image keeps its URL but never loads it, so happy-dom
      // fires no event of its own.
      let stubbedSrc = null;
      const addEventListener = element.addEventListener;
      element.addEventListener = function (type, ...rest) {
        if (type === "load") waits = true;
        return addEventListener.call(this, type, ...rest);
      };
      Object.defineProperty(element, "src", {
        get: () => stubbedSrc ?? getSrc.call(element),
        set(value) {
          if (!waits || !h.pictureStubs.length) {
            setSrc.call(element, value);
            return;
          }
          stubbedSrc = value;
          const stub = h.pictureStubs.shift();
          Object.defineProperties(element, {
            naturalWidth: { value: stub.width },
            naturalHeight: { value: stub.height },
          });
          stub.loaded.then(() =>
            element.dispatchEvent(
              new h.s.window.Event(stub.fail ? "error" : "load"),
            ),
          );
        },
      });
      return element;
    };
  }
  h.pictureStubs.push({ width, height, fail, loaded });
  return release;
}

function recordCanvas(h) {
  const drawn = [];
  const proto = h.s.window.HTMLCanvasElement.prototype;
  const getContext = proto.getContext;
  proto.getContext = function (...args) {
    const context = getContext.apply(this, args);
    context.setTransform = (...matrix) =>
      drawn.push({ width: this.width, height: this.height, matrix });
    return context;
  };
  return drawn;
}

async function openFilmstrip(h, files) {
  const { fs } = h;
  const folder = fs.createFolder(fs.MY_PICTURES, "Strip");
  const nodes = files.map(([name, content]) =>
    fs.createFile(folder.id, name, {
      content,
      contentEncoding: content?.startsWith("data:image/") ? "data-url" : "text",
    }),
  );
  await h.open(folder.id);
  const win = h.explorer();
  await h.viewMenu(win, "filmstrip");
  const preview = () =>
    win.querySelector(".explorer-filmstrip-preview img")?.getAttribute("src");
  const button = (action) =>
    win.querySelector(`[data-filmstrip-action="${action}"]`);
  const selected = () =>
    [...win.querySelectorAll(".explorer-item.selected")].map(
      (item) => item.dataset.nodeId,
    );
  const key = (key, options = {}, target = h.items(win)) =>
    target.dispatchEvent(
      new h.s.window.KeyboardEvent("keydown", {
        key,
        bubbles: true,
        ...options,
      }),
    );
  return { folder, nodes, win, preview, button, selected, key };
}

test("the Views menu offers Filmstrip only in picture folders", async () => {
  const h = await openShell();
  const { fs } = h;
  await h.open(fs.MY_PICTURES);
  const win = h.explorer();
  const entries = () =>
    [...win.querySelectorAll(".explorer-menu [data-explorer-command]")].map(
      (entry) => entry.textContent.replace("•", ""),
    );
  win.querySelector('[data-explorer-action="view"]').click();
  expect(entries()).toEqual([
    "Filmstrip",
    "Thumbnails",
    "Tiles",
    "Icons",
    "List",
    "Details",
  ]);
  // A second click closes the menu.
  win.querySelector('[data-explorer-action="view"]').click();
  await h.open(fs.MY_DOCUMENTS);
  win.querySelector('[data-explorer-action="view"]').click();
  expect(entries()).not.toContain("Filmstrip");
  // A saved Filmstrip view applies only where XP offers it.
  const other = await openShell({
    initialStorage: {
      explorerFolderViews: JSON.stringify([
        [fs.MY_DOCUMENTS, "filmstrip"],
        [fs.MY_PICTURES, "filmstrip"],
      ]),
    },
  });
  await other.open(other.fs.MY_DOCUMENTS);
  expect(other.items(other.explorer()).dataset.view).toBe("tiles");
  await other.open(other.fs.MY_PICTURES);
  expect(other.items(other.explorer()).dataset.view).toBe("filmstrip");
});

// Wine's set_main_item: an item that gets the focus becomes the mark when
// the list has none, so Shift starts the range there. Another folder
// starts with no mark, like Wine's LISTVIEW_DeleteAllItems.
test("with no mark, Shift starts at the focused item, and another folder has no mark, like XP", async () => {
  const h = await openShell();
  const { fs, s } = h;
  const folder = fs.createFolder(fs.MY_DOCUMENTS, "Marks");
  const [, b, , d] = ["a.txt", "b.txt", "c.txt", "d.txt"].map((name) =>
    fs.createFile(folder.id, name),
  );
  // Details goes by order, so the test needs no layout.
  await h.open(folder.id);
  await h.viewMenu(h.explorer(), "details");
  h.explorer().querySelector(".close-btn").click();
  await flushShell();
  clickStartAction(s, "run");
  const run = s.document.querySelector(".run-dialog");
  run.querySelector(".shell-dialog-input").value =
    `explorer /select,${fs.getPath(b.id)}`;
  run.querySelector('[data-action="run"]').click();
  await flushShell();
  const win = h.explorer();
  const selected = () =>
    [...win.querySelectorAll(".explorer-item.selected")].map(
      (item) => item.querySelector(".explorer-item-label b").textContent,
    );
  const shiftKey = async (key) => {
    s.document.activeElement.dispatchEvent(
      new s.window.KeyboardEvent("keydown", {
        key,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await flushShell();
  };
  expect(selected()).toEqual(["b"]);
  // Run gives the keys to the window that it started, on the selected
  // item, like XP. The item is the mark.
  expect(s.document.activeElement === h.item(win, b.id)).toBeTrue();
  await shiftKey("ArrowDown");
  expect(selected()).toEqual(["b", "c"]);
  // Another folder starts with no mark, also after Back: a Shift click
  // then selects only the item that it clicks, like XP.
  h.item(win, b.id).dispatchEvent(
    new s.window.MouseEvent("click", { bubbles: true }),
  );
  await flushShell();
  win.querySelector('[data-explorer-action="up"]').click();
  await flushShell();
  win.querySelector('[data-explorer-action="back"]').click();
  await flushShell();
  h.item(win, d.id).dispatchEvent(
    new s.window.MouseEvent("click", { bubbles: true, shiftKey: true }),
  );
  await flushShell();
  expect(selected()).toEqual(["d"]);
});

test("Filmstrip shows the first picture, and Previous and Next wrap like XP", async () => {
  const h = await openShell();
  const art = (name) => `${ART}#${name}`;
  const f = await openFilmstrip(h, [
    ["a.png", art("a")],
    ["b.png", art("b")],
    ["c.png", art("c")],
  ]);
  const [a, b, c] = f.nodes;
  expect(f.win.querySelector(".explorer-main").dataset.view).toBe("filmstrip");
  expect(f.button("previous").title).toBe("Previous Image (Left Arrow)");
  // XP's own button pictures.
  expect(
    ["previous", "next", "rotate-clockwise", "rotate-counterclockwise"].map(
      (action) => f.button(action).querySelector("img").getAttribute("src"),
    ),
  ).toEqual([
    "assets/xp/explorer/filmstrip-previous.png",
    "assets/xp/explorer/filmstrip-next.png",
    "assets/xp/explorer/filmstrip-rotate-clockwise.png",
    "assets/xp/explorer/filmstrip-rotate-counterclockwise.png",
  ]);
  expect(f.preview()).toBe(art("a"));
  expect(f.selected()).toEqual([]);
  // Thumbnails fill the strip.
  expect(
    h.item(f.win, b.id).querySelector("img.thumbnail-picture").src,
  ).toContain("#b");
  f.button("previous").click();
  expect(f.selected()).toEqual([c.id]);
  expect(f.preview()).toBe(art("c"));
  f.button("next").click();
  expect(f.selected()).toEqual([a.id]);
  // The arrow keys step too; other keys and Alt or Ctrl arrows do not.
  f.key("ArrowRight");
  expect(f.selected()).toEqual([b.id]);
  f.key("ArrowLeft");
  f.key("ArrowLeft");
  expect(f.selected()).toEqual([c.id]);
  for (const [key, options] of [
    ["ArrowLeft", { altKey: true }],
    ["ArrowLeft", { ctrlKey: true }],
    ["k", {}],
  ])
    f.key(key, options);
  expect(f.selected()).toEqual([c.id]);
  // Like XP's list view in the strip, Home goes to the first picture.
  f.key("Home");
  await flushShell();
  expect(f.selected()).toEqual([a.id]);
  expect(f.preview()).toBe(art("a"));
  f.key("ArrowLeft");
  expect(f.selected()).toEqual([c.id]);
  // A click picks the picture.
  h.item(f.win, b.id).click();
  expect(f.preview()).toBe(art("b"));
  // A click on the preview area keeps the selection.
  f.win
    .querySelector(".explorer-filmstrip-preview")
    .dispatchEvent(
      new h.s.window.PointerEvent("pointerdown", { bubbles: true }),
    );
  expect(f.selected()).toEqual([b.id]);
  // A new render, such as a new file, keeps the selection and the preview.
  h.fs.createFile(f.folder.id, "d.png", {
    content: art("d"),
    contentEncoding: "data-url",
  });
  await flushShell();
  expect(f.selected()).toEqual([b.id]);
  expect(f.preview()).toBe(art("b"));
  // Keys in the rename box do not step.
  f.key("F2", {}, h.item(f.win, b.id));
  const rename = f.win.querySelector(".explorer-rename");
  f.key("ArrowRight", {}, rename);
  expect(f.selected()).toEqual([b.id]);
  f.key("Escape", {}, rename);
  // Another view drops the Filmstrip, and the arrows stop stepping there.
  await h.viewMenu(f.win, "thumbnails");
  expect(f.win.querySelector(".explorer-filmstrip")).toBeNull();
  expect(f.win.querySelector(".explorer-main").dataset.view).toBe("thumbnails");
  f.key("ArrowRight");
  expect(f.selected()).toEqual([b.id]);
  // A new folder clears the selection.
  await h.open(h.fs.MY_PICTURES);
  expect(f.selected()).toEqual([]);
});

test("Filmstrip rotates pictures and saves them in their own type", async () => {
  const h = await openShell();
  const drawn = recordCanvas(h);
  const f = await openFilmstrip(h, [
    ["a.png", ART],
    ["b.jpg", "data:image/jpeg;base64,AAAA"],
    ["c.bmp", "data:image/bmp;base64,AAAA"],
    ["d.gif", "data:image/gif;base64,AAAA"],
    ["e.txt", "text"],
  ]);
  const [png, jpg, bmp, gif, text] = f.nodes;
  const settle = async () => {
    for (let i = 0; i < 5; i += 1) await flushShell();
  };
  expect(f.button("rotate-clockwise").title).toBe("Rotate Clockwise");
  stubNextPicture(h, { width: 8, height: 6 });
  f.button("rotate-clockwise").click();
  await settle();
  expect(drawn.at(-1)).toEqual({
    width: 6,
    height: 8,
    matrix: [0, 1, -1, 0, 6, 0],
  });
  expect(h.fs.getContent(png.id)).toBe("data:image/png;base64,");

  h.item(f.win, jpg.id).click();
  stubNextPicture(h, { width: 8, height: 6 });
  // A Russian layout types "д" on the L key.
  f.key("д", { ctrlKey: true, code: "KeyL" });
  await settle();
  expect(drawn.at(-1)).toEqual({
    width: 6,
    height: 8,
    matrix: [0, -1, 1, 0, 0, 8],
  });
  expect(h.fs.getContent(jpg.id)).toBe("data:image/jpeg;base64,");

  h.item(f.win, bmp.id).click();
  stubNextPicture(h, { width: 2, height: 1 });
  f.key("K", { ctrlKey: true });
  await settle();
  expect(h.fs.getContent(bmp.id)).toStartWith("data:image/bmp;base64,");

  // XP cannot rotate a GIF without losing it, and other files have no
  // picture.
  for (const node of [gif, text]) {
    h.item(f.win, node.id).click();
    expect(f.button("rotate-clockwise").disabled).toBeTrue();
    expect(f.button("rotate-counterclockwise").disabled).toBeTrue();
    f.key("k", { ctrlKey: true });
    await settle();
  }
  expect(h.fs.getContent(gif.id)).toBe("data:image/gif;base64,AAAA");
  expect(f.preview()).toBeUndefined();
  expect(f.win.querySelector(".explorer-filmstrip-preview").textContent).toBe(
    "No preview available.",
  );

  // A picture the browser cannot read shows an error, and a later rotation
  // still runs.
  h.item(f.win, png.id).click();
  stubNextPicture(h, { fail: true });
  f.button("rotate-counterclockwise").click();
  await settle();
  const dialog = h.s.document.querySelector(".xp-dialog");
  expect(dialog.textContent).toContain("Windows cannot read this picture.");
  dialog.querySelector(".dlg-buttons button").click();
  await settle();
  const before = drawn.length;
  stubNextPicture(h);
  f.button("rotate-clockwise").click();
  await settle();
  expect(drawn).toHaveLength(before + 1);
  // An error without a message gets XP's general one.
  const setContent = h.fs.setContent;
  h.fs.setContent = () => {
    throw new Error("");
  };
  stubNextPicture(h);
  f.button("rotate-clockwise").click();
  await settle();
  h.fs.setContent = setContent;
  const failed = h.s.document.querySelector(".xp-dialog");
  expect(failed.textContent).toContain("Windows cannot rotate this picture.");
  failed.querySelector(".dlg-buttons button").click();
});

test("Filmstrip rotations of one window run one after another", async () => {
  const h = await openShell();
  recordCanvas(h);
  const f = await openFilmstrip(h, [["a.png", ART]]);
  const [png] = f.nodes;
  const writes = [];
  const setContent = h.fs.setContent;
  h.fs.setContent = (id, content, options) => {
    writes.push(options.expectedContent);
    return setContent(id, `${content}${writes.length}`, options);
  };
  stubNextPicture(h);
  f.button("rotate-clockwise").click();
  f.button("rotate-clockwise").click();
  // The second rotation loads the picture only after the first one saved.
  await flushShell();
  stubNextPicture(h);
  for (let i = 0; i < 6; i += 1) await flushShell();
  expect(writes).toEqual([ART, "data:image/png;base64,1"]);
  expect(h.fs.getContent(png.id)).toBe("data:image/png;base64,2");
});

test("a queued rotation acts on the picture shown when the user asked for it", async () => {
  const h = await openShell();
  recordCanvas(h);
  const f = await openFilmstrip(h, [
    ["a.png", ART],
    ["b.png", ART],
    ["c.png", ART],
  ]);
  const [a, b, c] = f.nodes;
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) await flushShell();
  };
  // The user rotates a, moves to b and rotates it before a is saved.
  stubNextPicture(h);
  f.button("rotate-clockwise").click();
  h.item(f.win, b.id).click();
  h.item(f.win, b.id).focus();
  f.button("rotate-clockwise").click();
  await flushShell();
  stubNextPicture(h);
  await settle();
  expect(h.fs.getContent(a.id)).toBe("data:image/png;base64,");
  expect(h.fs.getContent(b.id)).toBe("data:image/png;base64,");
  expect(h.fs.getContent(c.id)).toBe(ART);
  // The save draws the items again, and b keeps the selection and the focus.
  expect(f.selected()).toEqual([b.id]);
  expect(h.s.document.activeElement === h.item(f.win, b.id)).toBeTrue();
  // A picture deleted before its turn is not rotated, shows no error, and
  // does not stop later rotations.
  const writes = [];
  const setContent = h.fs.setContent;
  h.fs.setContent = (id, ...rest) => {
    writes.push(id);
    return setContent(id, ...rest);
  };
  const release = stubNextPicture(h, { held: true });
  f.button("rotate-clockwise").click();
  await flushShell();
  h.item(f.win, c.id).click();
  h.item(f.win, c.id).focus();
  f.button("rotate-clockwise").click();
  h.fs.delete(c.id);
  h.fs.delete(c.id);
  await flushShell();
  expect(h.fs.getNode(c.id)).toBeFalsy();
  // The deleted item had the focus, so the list keeps it.
  expect(h.s.document.activeElement === h.items(f.win)).toBeTrue();
  release();
  await settle();
  expect(writes).toEqual([b.id]);
  expect(h.s.document.querySelector(".xp-dialog")).toBeNull();
  h.item(f.win, a.id).click();
  stubNextPicture(h);
  f.button("rotate-clockwise").click();
  await settle();
  expect(writes).toEqual([b.id, a.id]);
});

test("Filmstrip shows the picture of every new selection", async () => {
  const h = await openShell();
  const art = (name) => `${ART}#${name}`;
  const f = await openFilmstrip(h, [
    ["a.png", art("a")],
    ["b.png", art("b")],
    ["c.png", art("c")],
  ]);
  const [a, b, c] = f.nodes;
  const editMenu = async (command) => {
    f.win.querySelector('[data-explorer-menu="edit"]').click();
    await h.pick(f.win, command);
  };
  // Typing a name picks the item.
  h.item(f.win, a.id).focus();
  f.key("c", {}, h.item(f.win, a.id));
  expect(f.selected()).toEqual([c.id]);
  expect(f.preview()).toBe(art("c"));
  // Ctrl+A shows the first item.
  f.key("a", { ctrlKey: true }, h.item(f.win, c.id));
  expect(f.selected()).toEqual([a.id, b.id, c.id]);
  expect(f.preview()).toBe(art("a"));
  h.item(f.win, b.id).click();
  await editMenu("select-all");
  expect(f.selected()).toEqual([a.id, b.id, c.id]);
  expect(f.preview()).toBe(art("a"));
  h.item(f.win, b.id).click();
  expect(f.preview()).toBe(art("b"));
  await editMenu("invert-selection");
  expect(f.selected()).toEqual([a.id, c.id]);
  expect(f.preview()).toBe(art("a"));
});

test("an empty Filmstrip and a broken picture leave the preview empty", async () => {
  const h = await openShell();
  const f = await openFilmstrip(h, []);
  for (const action of [
    "previous",
    "next",
    "rotate-clockwise",
    "rotate-counterclockwise",
  ])
    expect(f.button(action).disabled).toBeTrue();
  expect(f.preview()).toBeUndefined();
  f.key("ArrowRight");
  // Ctrl+K has no picture to rotate.
  f.key("k", { ctrlKey: true });
  await flushShell();
  expect(h.s.document.querySelector(".xp-dialog")).toBeNull();
  // Disabled buttons do nothing.
  f.button("next").dispatchEvent(
    new h.s.window.MouseEvent("click", { bubbles: true }),
  );
  expect(f.selected()).toEqual([]);

  const broken = h.fs.createFile(f.folder.id, "broken.png", {
    content: "data:image/png;base64,AAAA",
    contentEncoding: "data-url",
  });
  await flushShell();
  expect(f.button("next").disabled).toBeFalse();
  f.win
    .querySelector(".explorer-filmstrip-preview img")
    .dispatchEvent(new h.s.window.Event("error"));
  expect(f.preview()).toBeUndefined();
  expect(f.win.querySelector(".explorer-filmstrip-preview").textContent).toBe(
    "No preview available.",
  );
  expect(h.item(f.win, broken.id)).not.toBeNull();
  // A late error of a picture that is no longer shown changes nothing.
  const good = h.fs.createFile(f.folder.id, "good.png", {
    content: ART,
    contentEncoding: "data-url",
  });
  await flushShell();
  h.item(f.win, broken.id).click();
  h.item(f.win, good.id).click();
  const stale = f.win.querySelector(".explorer-filmstrip-preview img");
  h.item(f.win, broken.id).click();
  h.item(f.win, good.id).click();
  stale.dispatchEvent(new h.s.window.Event("error"));
  expect(f.preview()).toBe(ART);
  // A folder shows no preview.
  const inner = h.fs.createFolder(f.folder.id, "Inner");
  await flushShell();
  h.item(f.win, inner.id).click();
  expect(f.win.querySelector(".explorer-filmstrip-preview").textContent).toBe(
    "",
  );
});

test("files show XP's icon for their type", async () => {
  const h = await openShell();
  const { fs } = h;
  const names = {
    "a.bmp": "BitmapImage.png",
    "b.gif": "ImageDocument.png",
    "c.png": "ImageDocument.png",
    "d.JPG": "JpegImage.png",
    "e.jpeg": "JpegImage.png",
    "f.txt": "TextDocument.png",
    "g.zip": "GenericFile.png",
    README: "GenericFile.png",
  };
  const ids = Object.keys(names).map(
    (name) => fs.createFile(fs.MY_DOCUMENTS, name, { content: "" }).id,
  );
  await h.open(fs.MY_DOCUMENTS);
  const win = h.explorer();
  expect(
    ids.map((id) =>
      h
        .item(win, id)
        .querySelector(".explorer-item-icon img")
        .getAttribute("src"),
    ),
  ).toEqual(Object.values(names).map((icon) => `assets/xp/icons/${icon}`));
});

test("Explorer gives the focus back to the list after menus, renames and new renders", async () => {
  const h = await openShell({ initialStorage: SHOW_EXTENSIONS });
  const { fs, s } = h;
  const folder = fs.createFolder(fs.MY_DOCUMENTS, "Focus");
  const [a, b, c] = ["a.txt", "b.txt", "c.txt"].map((name) =>
    fs.createFile(folder.id, name, { content: name }),
  );
  await h.open(folder.id);
  const win = h.explorer();
  const item = (node) => h.item(win, node.id);
  const selected = () =>
    [...win.querySelectorAll(".explorer-item.selected")].map(
      (entry) => entry.dataset.nodeId,
    );
  const key = (target, key, options = {}) =>
    target.dispatchEvent(
      new s.window.KeyboardEvent("keydown", { key, bubbles: true, ...options }),
    );
  // A short name for an element, so a failed check prints no DOM tree.
  const label = (element) =>
    element?.dataset?.nodeId ||
    element?.dataset?.command ||
    element?.dataset?.explorerMenu ||
    element?.className ||
    element?.tagName;
  const focused = () => label(s.document.activeElement);
  // A right-click presses the item first, which focuses it.
  const contextMenu = (node) => {
    item(node).focus();
    item(node).dispatchEvent(
      new s.window.MouseEvent("contextmenu", { bubbles: true }),
    );
    return win.querySelector(".explorer-context-menu");
  };

  // Shift+F10 on a list with no selection opens the menu at the list.
  h.items(win).focus();
  key(h.items(win), "F10", { shiftKey: true });
  expect(win.querySelector(".explorer-context-menu")).not.toBeNull();
  key(s.document.activeElement, "Escape");
  // Shift+F10 on a list with no selection opens the folder's own menu,
  // like XP, with the focus on its first item, View. Escape closes it.
  h.items(win).focus();
  key(h.items(win), "F10", { shiftKey: true });
  expect(focused()).toBe("context-submenu-button");
  key(s.document.activeElement, "Escape");
  expect(win.querySelector(".explorer-context-menu")).toBeNull();
  expect(focused()).toBe(label(h.items(win)));
  // A press inside the menu keeps it open, and a later press outside it
  // still closes it.
  key(h.items(win), "F10", { shiftKey: true });
  const press = (target) =>
    target.dispatchEvent(
      new s.window.PointerEvent("pointerdown", { bubbles: true }),
    );
  press(win.querySelector(".explorer-context-menu"));
  expect(win.querySelector(".explorer-context-menu")).not.toBeNull();
  press(win.querySelector(".explorer-main"));
  expect(win.querySelector(".explorer-context-menu")).toBeNull();
  // A right-click on a selected item keeps the whole selection, like XP.
  item(a).click();
  item(b).dispatchEvent(
    new s.window.MouseEvent("click", { ctrlKey: true, bubbles: true }),
  );
  contextMenu(b);
  expect(selected()).toEqual([a.id, b.id]);
  expect(focused()).toBe("cut");
  // Escape gives the focus back to the item that had it.
  key(s.document.activeElement, "Escape");
  expect(win.querySelector(".explorer-context-menu")).toBeNull();
  expect(focused()).toBe(label(item(b)));
  // Shift+F10 opens the menu also when the list itself has the focus.
  h.items(win).focus();
  key(h.items(win), "F10", { shiftKey: true });
  expect(win.querySelector(".explorer-context-menu")).not.toBeNull();
  key(s.document.activeElement, "Escape");
  expect(focused()).toBe(label(h.items(win)));
  // A right-click on another item selects only it.
  const menu = contextMenu(c);
  expect(selected()).toEqual([c.id]);
  menu.querySelector('[data-command="copy"]').click();
  await flushShell();
  expect(focused()).toBe(label(item(c)));
  // Rename keeps its box focused.
  contextMenu(c).querySelector('[data-command="rename"]').click();
  await flushShell();
  let input = win.querySelector(".explorer-rename");
  expect(focused()).toBe(label(input));

  // A box with no change shows a name that another window changed.
  fs.rename(c.id, "other.txt");
  await flushShell();
  input = win.querySelector(".explorer-rename");
  expect(input.value).toBe("other.txt");
  expect(fs.getNode(c.id).name).toBe("other.txt");
  // A new render keeps the box, the typed text and its selection.
  input.value = "renamed.txt";
  input.setSelectionRange(0, 7);
  fs.createFile(folder.id, "d.txt", { content: "d" });
  await flushShell();
  expect(input.isConnected).toBe(false);
  // Chrome fires blur on the box that the render removed. That is no commit.
  input.dispatchEvent(new s.window.FocusEvent("blur"));
  await flushShell();
  input = win.querySelector(".explorer-rename");
  expect(focused()).toBe(label(input));
  expect(input.closest(".explorer-item").dataset.nodeId).toBe(c.id);
  expect(input.value).toBe("renamed.txt");
  expect([input.selectionStart, input.selectionEnd]).toEqual([0, 7]);
  // The removed box did not commit.
  expect(fs.getNode(c.id).name).toBe("other.txt");
  const renames = [];
  const rename = fs.rename;
  fs.rename = (...args) => {
    renames.push(args[1]);
    return rename(...args);
  };
  key(input, "Enter");
  // Chrome's blur while Enter removes the box is no second commit.
  input.dispatchEvent(new s.window.FocusEvent("blur"));
  await flushShell();
  fs.rename = rename;
  expect(renames).toEqual(["renamed.txt"]);
  expect(fs.getNode(c.id).name).toBe("renamed.txt");
  expect(focused()).toBe(label(item(c)));

  // Escape undoes the rename, also with Chrome's blur when the box goes.
  key(item(c), "F2");
  input = win.querySelector(".explorer-rename");
  input.value = "escaped.txt";
  key(input, "Escape");
  input.dispatchEvent(new s.window.FocusEvent("blur"));
  await flushShell();
  expect(fs.getNode(c.id).name).toBe("renamed.txt");
  expect(focused()).toBe(label(item(c)));
  // Alt and a letter in a context menu do not open a menu bar menu.
  contextMenu(c);
  key(s.document.activeElement, "e", { altKey: true });
  expect(
    win
      .querySelector('[data-explorer-menu="edit"]')
      .getAttribute("aria-expanded"),
  ).not.toBe("true");
  key(s.document.activeElement, "Escape");

  // A switch to another app commits, and the item gets the focus back.
  key(item(c), "F2");
  input = win.querySelector(".explorer-rename");
  input.value = "switched.txt";
  input.dispatchEvent(new s.window.FocusEvent("blur"));
  await flushShell();
  expect(fs.getNode(c.id).name).toBe("switched.txt");
  expect(focused()).toBe(label(item(c)));

  // A click elsewhere commits the rename and keeps the focus there.
  key(item(c), "F2");
  input = win.querySelector(".explorer-rename");
  input.value = "again.txt";
  const address = win.querySelector(".explorer-address input");
  address.focus();
  await flushShell();
  expect(fs.getNode(c.id).name).toBe("again.txt");
  // Properties from the menu gives the focus back to the item when it
  // closes.
  contextMenu(c).querySelector('[data-command="properties"]').click();
  await flushShell();
  const properties = s.document.querySelector(".xp-dialog");
  expect(properties.contains(s.document.activeElement)).toBeTrue();
  properties.querySelector(".dlg-buttons button").click();
  await flushShell();
  expect(focused()).toBe(label(item(c)));
  address.focus();
  expect(focused()).toBe(label(address));

  // A menu bar command gives the focus back to the list.
  const edit = win.querySelector('[data-explorer-menu="edit"]');
  item(c).focus();
  edit.click();
  const selectAll = win.querySelector('[data-explorer-command="select-all"]');
  selectAll.focus();
  selectAll.click();
  await flushShell();
  expect(selected()).toHaveLength(4);
  expect(focused()).toBe(label(item(c)));
  // Also when the click left the focus on nothing: the control that had
  // it last gets it.
  item(b).click();
  s.document.activeElement.blur();
  win.querySelector('[data-explorer-menu="view"]').click();
  win.querySelector('[data-explorer-command="list"]').click();
  await flushShell();
  expect(focused()).toBe(label(item(c)));
  // Alt and a menu's letter open that menu also from the list.
  item(b).focus();
  key(item(b), "e", { altKey: true });
  expect(edit.getAttribute("aria-expanded")).toBe("true");
  key(s.document.activeElement, "Escape");
  key(edit, "Escape");
  expect(focused()).toBe(label(item(b)));
  // A command leaves the focus where it is when it is outside the menus.
  edit.click();
  address.focus();
  win.querySelector('[data-explorer-command="invert-selection"]').click();
  await flushShell();
  expect(focused()).toBe(label(address));
  // The first Escape keeps the menu heading, and the second leaves the bar.
  edit.click();
  edit.focus();
  key(edit, "Escape");
  expect(focused()).toBe(label(edit));
  // The address bar had the focus before the menu.
  key(edit, "Escape");
  expect(focused()).toBe(label(address));
  item(a).focus();
  // A window that opens takes the focus, and the Explorer window gets its
  // item back when it is active again.
  win.querySelector('[data-explorer-menu="view"]').click();
  win.querySelector('[data-explorer-command="explorer-bar"]').click();
  win.querySelector('[data-explorer-subcommand="search-current"]').click();
  await flushShell();
  const search = s.document.querySelector('.xp-window[data-game="__search"]');
  expect(search.contains(s.document.activeElement)).toBeTrue();
  win
    .querySelector(".title-bar")
    .dispatchEvent(new s.window.PointerEvent("pointerdown", { bubbles: true }));
  expect(focused()).toBe(label(item(a)));
  // Open on a folder shows it in the same window.
  const sub = fs.createFolder(folder.id, "Sub");
  await flushShell();
  contextMenu(sub).querySelector('[data-command="open"]').click();
  await flushShell();
  expect(win.querySelector(".explorer-address input").value).toContain("Sub");
  await h.open(folder.id);
  // Escape in the address bar leaves the focus there.
  address.focus();
  key(address, "Escape");
  expect(focused()).toBe(label(address));

  // The empty space of an empty folder keeps the focus after a delete.
  const empty = fs.createFolder(fs.MY_DOCUMENTS, "Empty");
  const last = fs.createFile(empty.id, "last.txt", { content: "x" });
  await h.open(empty.id);
  const lastItem = h.item(h.explorer(), last.id);
  lastItem.focus();
  fs.delete(last.id);
  await flushShell();
  expect(focused()).toBe(label(h.items(h.explorer())));
});

test("a render that leaves the folder drops an open rename without renaming", async () => {
  const h = await openShell();
  const { fs, s } = h;
  const folder = fs.createFolder(fs.MY_DOCUMENTS, "Gone");
  const file = fs.createFile(folder.id, "keep.txt", { content: "" });
  await h.open(folder.id);
  const win = h.explorer();
  const item = h.item(win, file.id);
  item.focus();
  item.dispatchEvent(
    new s.window.KeyboardEvent("keydown", { key: "F2", bubbles: true }),
  );
  const input = win.querySelector(".explorer-rename");
  input.value = "typed.txt";
  // Another window deletes the folder, so Explorer shows My Computer.
  fs.delete(folder.id);
  await flushShell();
  // Chrome fires blur on the box that the render removed.
  input.dispatchEvent(new s.window.FocusEvent("blur"));
  await flushShell();
  expect(fs.getNode(file.id).name).toBe("keep.txt");
  expect(win.querySelector(".explorer-rename")).toBeNull();
});

// Issue #276. Like XP's list view, the arrow keys move the selection in
// every Explorer view. The icon views go by place, List and Details go by
// order up and down, and Details does not move with Left and Right. Home
// and End go to the first and last item. Shift adds an item, and Ctrl
// moves only the focus.
test("the arrow keys move the selection in every Explorer view, like XP", async () => {
  const h = await openShell();
  const { fs, s } = h;
  const folder = fs.createFolder(fs.MY_DOCUMENTS, "Keys");
  for (const name of ["a.txt", "b.txt", "c.txt", "d.txt"])
    fs.createFile(folder.id, name);
  await h.open(folder.id);
  const win = h.explorer();
  const label = (item) =>
    item.querySelector(".explorer-item-label b").textContent;
  const selected = () =>
    [...win.querySelectorAll(".explorer-item.selected")].map(label);
  const focused = () => label(s.document.activeElement);
  const key = async (name, options = {}) => {
    s.document.activeElement.dispatchEvent(
      new s.window.KeyboardEvent("keydown", {
        key: name,
        bubbles: true,
        cancelable: true,
        ...options,
      }),
    );
    await flushShell();
  };
  const click = async (name, options = {}) => {
    [...win.querySelectorAll(".explorer-item")]
      .find((item) => label(item) === name)
      .dispatchEvent(
        new s.window.MouseEvent("click", { bubbles: true, ...options }),
      );
    await flushShell();
  };
  // Happy DOM has no layout. `column` and `row` place each item by its
  // index: the icon views fill rows of two, List fills columns of two,
  // and Details has one item in each row.
  const place = (column, row) =>
    [...win.querySelectorAll(".explorer-item")].forEach((item, index) => {
      const left = column(index) * 100;
      const top = row(index) * 50;
      item.getBoundingClientRect = () => ({
        left,
        top,
        width: 90,
        height: 40,
        right: left + 90,
        bottom: top + 40,
      });
    });
  for (const view of ["tiles", "icons", "thumbnails"]) {
    await h.viewMenu(win, view);
    // a b
    // c d
    place(
      (index) => index % 2,
      (index) => Math.floor(index / 2),
    );
    // The list has the focus and no item: the first arrow goes to the
    // first item.
    h.items(win).focus();
    await key("ArrowDown");
    expect([focused(), selected()]).toEqual(["a", ["a"]]);
    await key("ArrowRight");
    expect(selected()).toEqual(["b"]);
    await key("ArrowDown");
    expect(selected()).toEqual(["d"]);
    await key("ArrowLeft");
    expect(selected()).toEqual(["c"]);
    await key("ArrowUp");
    expect(selected()).toEqual(["a"]);
    // Nothing is to the left of the first item.
    await key("ArrowLeft");
    expect([focused(), selected()]).toEqual(["a", ["a"]]);
    // Shift selects the rectangle from the mark (a) to the item, and the
    // range replaces the old selection.
    await key("ArrowRight", { shiftKey: true });
    expect(selected()).toEqual(["a", "b"]);
    await key("ArrowDown", { shiftKey: true });
    expect(selected()).toEqual(["a", "b", "c", "d"]);
    // From d back to c: the rectangle around a and c skips b.
    await key("ArrowLeft", { shiftKey: true });
    expect(selected()).toEqual(["a", "c"]);
    // Ctrl moves only the focus, and Ctrl+Shift selects like Shift.
    await key("ArrowRight", { ctrlKey: true });
    expect([focused(), selected()]).toEqual(["d", ["a", "c"]]);
    await key("ArrowUp", { ctrlKey: true, shiftKey: true });
    expect([focused(), selected()]).toEqual(["b", ["a", "b"]]);
    await key("Home", { shiftKey: true });
    expect(selected()).toEqual(["a"]);
    // End moves the mark to d, so Shift+Home selects all four.
    await key("End");
    expect(selected()).toEqual(["d"]);
    await key("Home", { shiftKey: true });
    expect(selected()).toEqual(["a", "b", "c", "d"]);
    await key("Home");
    expect(selected()).toEqual(["a"]);
  }
  // A Shift-click uses the same mark and the same rectangle. A Ctrl-click
  // toggles the item and moves the mark.
  await click("c");
  await click("b", { shiftKey: true });
  expect(selected()).toEqual(["a", "b", "c", "d"]);
  await click("d", { shiftKey: true });
  expect(selected()).toEqual(["c", "d"]);
  await click("a", { ctrlKey: true });
  expect(selected()).toEqual(["a", "c", "d"]);
  await click("c", { ctrlKey: true });
  expect(selected()).toEqual(["a", "d"]);
  // The Ctrl-click made c the mark, also when it cleared c.
  await click("d", { shiftKey: true });
  expect(selected()).toEqual(["c", "d"]);
  // Ctrl+Shift-click adds the range by order from the mark, c, and keeps
  // the rest of the selection.
  await click("a", { ctrlKey: true, shiftKey: true });
  expect(selected()).toEqual(["a", "b", "c", "d"]);
  // It keeps the mark too: Wine's LISTVIEW_LButtonDown since commit
  // aad0b865. So Shift+click on d selects the rectangle from c.
  await click("d", { shiftKey: true });
  expect(selected()).toEqual(["c", "d"]);
  // Space acts on the focused item, like Wine's LISTVIEW_KeySelection.
  // Ctrl+Space that clears d keeps the mark, c.
  const itemOf = (name) =>
    [...win.querySelectorAll(".explorer-item")].find(
      (item) => label(item) === name,
    );
  itemOf("d").focus();
  await key(" ", { ctrlKey: true });
  expect(selected()).toEqual(["c"]);
  await key(" ", { shiftKey: true });
  expect(selected()).toEqual(["c", "d"]);
  // Ctrl+Space that selects b makes b the mark.
  itemOf("b").focus();
  await key(" ", { ctrlKey: true });
  expect(selected()).toEqual(["b", "c", "d"]);
  itemOf("d").focus();
  await key(" ", { shiftKey: true });
  expect(selected()).toEqual(["b", "d"]);
  // Space selects only the focused item and makes it the mark.
  itemOf("a").focus();
  await key(" ");
  expect(selected()).toEqual(["a"]);
  await click("d", { shiftKey: true });
  expect(selected()).toEqual(["a", "b", "c", "d"]);

  await h.viewMenu(win, "list");
  // a c
  // b d
  place(
    (index) => Math.floor(index / 2),
    (index) => index % 2,
  );
  h.item(win, fs.resolvePath(`${fs.getPath(folder.id)}\\b.txt`)).focus();
  // Up and Down go by order, also into the next column.
  await key("ArrowDown");
  expect(selected()).toEqual(["c"]);
  await key("ArrowDown");
  await key("ArrowDown");
  // Down at the last item stays there.
  expect(selected()).toEqual(["d"]);
  await key("ArrowUp");
  expect(selected()).toEqual(["c"]);
  // Left and Right go to the next column.
  await key("ArrowLeft");
  expect(selected()).toEqual(["a"]);
  await key("ArrowRight");
  expect(selected()).toEqual(["c"]);
  await key("ArrowDown");
  await key("ArrowLeft");
  expect(selected()).toEqual(["b"]);
  await key("ArrowRight");
  expect(selected()).toEqual(["d"]);
  // Nothing is to the right of the last column.
  await key("ArrowRight");
  expect([focused(), selected()]).toEqual(["d", ["d"]]);
  // Shift selects by order from the mark (d).
  await key("ArrowUp", { shiftKey: true });
  await key("ArrowUp", { shiftKey: true });
  expect(selected()).toEqual(["b", "c", "d"]);
  await key("ArrowDown", { shiftKey: true });
  expect(selected()).toEqual(["c", "d"]);
  // From c, Left goes to a: the range by order takes b too.
  await key("ArrowLeft", { shiftKey: true });
  expect(selected()).toEqual(["a", "b", "c", "d"]);
  // In a rectangle, b and d would be the only items.
  await click("d");
  await click("b", { shiftKey: true });
  expect(selected()).toEqual(["b", "c", "d"]);

  await h.viewMenu(win, "details");
  place(
    () => 0,
    (index) => index,
  );
  h.item(win, fs.resolvePath(`${fs.getPath(folder.id)}\\b.txt`)).focus();
  await key("ArrowDown");
  expect(selected()).toEqual(["c"]);
  await key("ArrowDown");
  await key("ArrowDown");
  expect(selected()).toEqual(["d"]);
  await key("ArrowUp");
  expect(selected()).toEqual(["c"]);
  // Left and Right only scroll.
  await key("ArrowLeft");
  expect([focused(), selected()]).toEqual(["c", ["c"]]);
  await key("ArrowUp", { shiftKey: true });
  await key("ArrowUp", { shiftKey: true });
  expect(selected()).toEqual(["a", "b", "c"]);
  await key("ArrowDown", { shiftKey: true });
  expect(selected()).toEqual(["b", "c"]);
  await key("End", { shiftKey: true });
  expect(selected()).toEqual(["c", "d"]);
});

test("Explorer reports picture dimensions in Tiles and Details without replacing ordinary picture icons", async () => {
  const h = await openShell();
  const { fs, s } = h;
  const album = fs.createFolder(fs.MY_DOCUMENTS, "Scans");
  const picture = fs.createFile(album.id, "photo.png", {
    content: ART,
    contentEncoding: "data-url",
  });
  const create = s.document.createElement.bind(s.document);
  const loads = [];
  s.document.createElement = (name, ...options) => {
    const element = create(name, ...options);
    if (name === "img") {
      Object.defineProperties(element, {
        naturalWidth: { value: 180 },
        naturalHeight: { value: 110 },
      });
      loads.push(element);
    }
    return element;
  };
  const finishImage = () => {
    const image = loads.find((element) => element.getAttribute("src") === ART);
    expect(image).toBeDefined();
    image.dispatchEvent(new s.window.Event("load"));
    loads.splice(loads.indexOf(image), 1);
  };
  await h.open(album.id);
  const win = h.explorer();
  const item = h.item(win, picture.id);
  expect(item.querySelector(".explorer-item-icon img").src).toEndWith(
    "/ImageDocument.png",
  );
  finishImage();
  expect(item.querySelector(".explorer-item-label").textContent).toContain(
    "180 x 110",
  );
  item.click();
  finishImage();
  const details = win.querySelector(".explorer-details-section");
  expect(details.textContent).toContain("Dimensions: 180 x 110");
  await h.viewMenu(win, "icons");
  expect(
    h.item(win, picture.id).querySelector(".thumbnail-picture"),
  ).toBeNull();
});

test("Explorer uses the embedded icon of an ICO file and keeps other documents on type icons", async () => {
  const h = await openShell();
  const folder = h.fs.createFolder(h.fs.MY_DOCUMENTS, "Icons");
  const payload = "AAABAA==";
  const icon = h.fs.createFile(folder.id, "custom.ico", {
    content: "data:application/octet-stream;base64," + payload,
    contentEncoding: "data-url",
  });
  const doc = h.fs.createFile(folder.id, "words.txt", {
    content: "data:image/x-icon;base64," + payload,
    contentEncoding: "text",
  });
  await h.open(folder.id);
  const win = h.explorer();
  const fileIcon = (id) =>
    h.item(win, id).querySelector(".explorer-item-icon img");
  expect(fileIcon(icon.id).src).toBe("data:image/x-icon;base64," + payload);
  expect(fileIcon(doc.id).src).toEndWith("/TextDocument.png");
  fileIcon(icon.id).dispatchEvent(new h.s.window.Event("error"));
  expect(fileIcon(icon.id).src).toEndWith("/GenericFile.png");
});

test("a folder.jpg uses the whole thumbnail cover and falls back if it cannot load", async () => {
  const h = await openShell();
  const folder = h.fs.createFolder(h.fs.MY_PICTURES, "Album");
  const other = ART + "A";
  const cover = ART + "B";
  h.fs.createFile(folder.id, "a.png", {
    content: other,
    contentEncoding: "data-url",
  });
  h.fs.createFile(folder.id, "Folder.JPG", {
    content: cover,
    contentEncoding: "data-url",
  });
  await h.open(h.fs.MY_PICTURES);
  const item = h.item(h.explorer(), folder.id);
  const thumbnail = item.querySelector(".folder-thumbnail");
  expect(thumbnail.classList.contains("folder-thumbnail-cover")).toBeTrue();
  const images = () => [...thumbnail.querySelectorAll("img")];
  expect(images().map((image) => image.getAttribute("src"))).toEqual([cover]);
  images()[0].dispatchEvent(new h.s.window.Event("error"));
  expect(thumbnail.classList.contains("folder-thumbnail-cover")).toBeFalse();
  expect(images().map((image) => image.getAttribute("src"))).toEqual([
    other,
    cover,
  ]);
});

test("Explorer renders TIFF pixels and keeps previous image format support", async () => {
  const workerUrl = new URL(
    "../site/apps/core/tiff-preview-worker.js",
    import.meta.url,
  );
  const bundle = await Bun.build({
    entrypoints: [workerUrl.pathname],
    format: "iife",
    plugins: coverageBuildPlugins,
    target: "browser",
  });
  const installWorker = new Function("self", await bundle.outputs[0].text());
  const workers = [];
  const h = await openShell({
    beforeScripts(window) {
      // Happy DOM cannot load a worker. Run the real entry with a fake scope
      // and deliver the messages asynchronously in both directions.
      window.Worker = class {
        constructor(url, options) {
          workers.push([url.href, options]);
          this.scope = {
            postMessage: (data) =>
              queueMicrotask(() => this.onmessage({ data })),
          };
          installWorker(this.scope);
        }
        postMessage(source) {
          queueMicrotask(() => this.scope.onmessage({ data: source }));
        }
      };
    },
  });
  expect(workers).toHaveLength(0);
  const folder = h.fs.createFolder(h.fs.MY_PICTURES, "Album");
  const photo = h.fs.createFile(folder.id, "scan.tif", {
    content: "data:application/octet-stream;base64," + TIFF_2_BY_3_RGB,
    contentEncoding: "data-url",
  });
  const damaged = h.fs.createFile(folder.id, "bad.tiff", {
    content: "data:image/x-tiff;base64,AAAA",
    contentEncoding: "data-url",
  });
  const webpUrl = "data:image/webp;base64,UklGRg==";
  const webp = h.fs.createFile(folder.id, "image.webp", {
    content: webpUrl,
    contentEncoding: "data-url",
  });
  await h.open(folder.id);
  expect(workers).toEqual([[workerUrl.href, { type: "module" }]]);
  const win = h.explorer();
  const image = (file) =>
    h.item(win, file.id).querySelector(".thumbnail-picture");
  const png = image(photo).src;
  expect(png).toStartWith("data:image/png;base64,");
  const pngBytes = Buffer.from(png.split(",")[1], "base64");
  expect([pngBytes.readInt32BE(16), pngBytes.readInt32BE(20)]).toEqual([2, 3]);
  expect(image(damaged)).toBeNull();
  expect(image(webp).src).toBe(webpUrl);

  const selection = new h.s.window.MouseEvent("contextmenu", { bubbles: true });
  h.item(win, photo.id).dispatchEvent(selection);
  const menu = win.querySelector(".explorer-context-menu");
  expect(menu.querySelector(".context-default").textContent).toBe("Preview");
  expect(menu.querySelector('[data-command="edit"]')).toBeNull();
  menu.querySelector('[data-command="preview"]').click();
  await flushShell();
  const viewer = h.s.document.querySelector(".picture-viewer-viewport img");
  expect(viewer.src).toBe(png);

  await h.viewMenu(win, "filmstrip");
  const click = (file) =>
    h
      .item(win, file.id)
      .dispatchEvent(new h.s.window.MouseEvent("click", { bubbles: true }));
  const preview = () => win.querySelector(".explorer-filmstrip-preview img");
  click(photo);
  await flushShell();
  expect(preview().src).toBe(png);
  const before = preview();
  click(photo);
  expect(preview()).toBe(before);
  click(webp);
  expect(preview().src).toBe(webpUrl);
});

test("Explorer shows the TIFF file icon when workers are unavailable", async () => {
  const h = await openShell({
    beforeScripts(window) {
      window.Worker = undefined;
    },
  });
  const folder = h.fs.createFolder(h.fs.MY_PICTURES, "Album");
  const photo = h.fs.createFile(folder.id, "scan.tif", {
    content: `data:image/tiff;base64,${TIFF_2_BY_3_RGB}`,
    contentEncoding: "data-url",
  });
  const png = h.fs.createFile(folder.id, "picture.png", {
    content: ART,
    contentEncoding: "data-url",
  });
  await h.open(folder.id);
  const win = h.explorer();
  const icon = h.item(win, photo.id).querySelector(".explorer-item-icon img");
  expect(icon.classList.contains("thumbnail-picture")).toBeFalse();
  expect(icon.src).toEndWith("/GenericFile.png");
  expect(h.item(win, png.id).querySelector(".thumbnail-picture").src).toBe(ART);
});

test("Explorer keeps the AVI file icon when no decoder can handle its source", async () => {
  const h = await openShell();
  const folder = h.fs.createFolder(h.fs.MY_PICTURES, "Videos");
  const source = "data:video/x-msvideo;base64,UklGRgQAAABBVkkg";
  const movie = h.fs.createFile(folder.id, "movie.avi", {
    content: source,
    contentEncoding: "data-url",
  });
  h.s.window.XPDialogs.setAviPreviewDecoder(undefined);
  await h.open(folder.id);
  const icon = (file) =>
    h.item(h.explorer(), file.id).querySelector(".explorer-item-icon img");
  expect(icon(movie).src).toEndWith("/GenericFile.png");
  expect(icon(movie).classList.contains("thumbnail-picture")).toBeFalse();

  const invalid = h.fs.createFolder(h.fs.MY_PICTURES, "Invalid videos");
  const text = h.fs.createFile(invalid.id, "text.avi", { content: source });
  const external = h.fs.createFile(invalid.id, "external.avi", {
    content: "file:///movie.avi",
    contentEncoding: "data-url",
  });
  const requests = [];
  h.s.window.XPDialogs.setAviPreviewDecoder(async (input) => {
    requests.push(input);
    return ART;
  });
  await h.open(invalid.id);
  expect(requests).toEqual([]);
  for (const file of [text, external]) {
    expect(icon(file).src).toEndWith("/GenericFile.png");
    expect(icon(file).classList.contains("thumbnail-picture")).toBeFalse();
  }
});

test("Explorer thumbnails decode the XP MP42 fixture without changing the download", async () => {
  const fixture = Buffer.from(
    await Bun.file(
      new URL("./fixtures/mp42-red.avi", import.meta.url),
    ).arrayBuffer(),
  );
  const workerUrl = new URL(
    "../site/apps/core/avi-preview-worker.js",
    import.meta.url,
  );
  const workers = [];
  const messages = [];
  const h = await openShell({
    beforeScripts(window) {
      window.Worker = class {
        constructor(url, options) {
          const worker = new Worker(url, options);
          workers.push({ worker, url });
          this.worker = worker;
        }
        postMessage(source) {
          messages.push(
            new Promise((resolve, reject) => {
              this.worker.onmessage = (event) => {
                this.onmessage(event);
                resolve();
              };
              this.worker.onerror = (event) => reject(new Error(event.message));
              this.worker.postMessage(source);
            }),
          );
        }
        terminate() {
          this.worker.terminate();
        }
      };
    },
  });
  try {
    const folder = h.fs.createFolder(h.fs.MY_PICTURES, "Videos");
    const original =
      "data:video/x-msvideo;base64," + fixture.toString("base64");
    const movie = h.fs.createFile(folder.id, "movie.avi", {
      content: original,
      contentEncoding: "data-url",
    });
    const unsupportedBytes = Buffer.from(
      await Bun.file(
        new URL("./fixtures/unsupported-mp4v.avi", import.meta.url),
      ).arrayBuffer(),
    );
    const unsupported = h.fs.createFile(folder.id, "unsupported.avi", {
      content:
        "data:application/octet-stream;base64," +
        unsupportedBytes.toString("base64"),
      contentEncoding: "data-url",
    });
    const damaged = h.fs.createFile(folder.id, "damaged.avi", {
      content: original.slice(0, -400),
      contentEncoding: "data-url",
    });
    await h.open(folder.id);
    expect(workers.map(({ url }) => url.href)).toEqual([workerUrl.href]);
    for (const message of messages) await message;
    await flushShell();
    expect(messages).toHaveLength(3);
    const win = h.explorer();
    const item = h.item(win, movie.id);
    expect(item.querySelector(".thumbnail-picture").src).toStartWith(
      "data:image/png;base64,",
    );
    for (const file of [unsupported, damaged]) {
      const icon = h
        .item(win, file.id)
        .querySelector(".explorer-item-icon img");
      expect(icon.classList.contains("thumbnail-picture")).toBeFalse();
      expect(icon.src).not.toStartWith("data:");
    }
    expect(h.fs.getNode(movie.id).content).toBe(original);
    const { window } = h.s;
    const downloads = [];
    window.URL.createObjectURL = (blob) => {
      downloads.push(blob);
      return "blob:movie";
    };
    window.URL.revokeObjectURL = () => {};
    window.HTMLAnchorElement.prototype.click = () => {};
    item.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true }));
    win.querySelector('[data-command="download"]').click();
    await flushShell();
    expect(downloads).toHaveLength(1);
    expect(Buffer.from(await downloads[0].arrayBuffer())).toEqual(fixture);

    const preview = item.querySelector(".thumbnail-picture");
    preview.dispatchEvent(new window.Event("error"));
    expect(item.querySelector(".thumbnail-picture")).toBeNull();
    expect(item.querySelector(".explorer-item-icon img").src).toEndWith(
      "/GenericFile.png",
    );
    expect(h.fs.getNode(movie.id).content).toBe(original);
  } finally {
    for (const { worker } of workers) worker.terminate();
  }
});

test("Explorer previews a picture in the native viewer without editing it", async () => {
  const h = await openShell();
  const folder = h.fs.createFolder(h.fs.MY_DOCUMENTS, "Album");
  const first = h.fs.createFile(folder.id, "first.png", {
    content: ART,
    contentEncoding: "data-url",
  });
  await h.open(folder.id);
  h.item(h.explorer(), first.id).dispatchEvent(
    new h.s.window.MouseEvent("dblclick"),
  );
  await flushShell();
  const viewer = h.s.document.querySelector(
    '.xp-window[data-game="__picture-viewer"]',
  );
  const title = () => viewer.querySelector(".title-text").textContent;
  const viewport = viewer.querySelector(".picture-viewer-viewport");
  expect(title()).toBe("first - Windows Picture and Fax Viewer");
  const initial = viewport.querySelector("img");
  expect(initial.src).toBe(ART);
  const next = viewer.querySelector('[aria-label="Next Picture"]');
  const previous = viewer.querySelector('[aria-label="Previous Picture"]');
  expect(next.disabled).toBeTrue();
  expect(previous.disabled).toBeTrue();
  const second = h.fs.createFile(folder.id, "second.png", {
    content: ART + "A",
    contentEncoding: "data-url",
  });
  await flushShell();
  expect(next.disabled).toBeFalse();
  expect(previous.disabled).toBeFalse();
  viewer.querySelector('[aria-label="Actual Size"]').click();
  expect(viewport.classList.contains("picture-viewer-actual-size")).toBeTrue();
  viewer.querySelector('[aria-label="Best Fit"]').click();
  expect(viewport.classList.contains("picture-viewer-actual-size")).toBeFalse();
  viewport.dispatchEvent(
    new h.s.window.KeyboardEvent("keydown", {
      key: "ArrowRight",
      bubbles: true,
    }),
  );
  expect(title()).toBe("second - Windows Picture and Fax Viewer");
  initial.dispatchEvent(new h.s.window.Event("error"));
  expect(viewport.querySelector("img").src).toBe(ART + "A");
  viewport.dispatchEvent(
    new h.s.window.KeyboardEvent("keydown", {
      key: "ArrowLeft",
      bubbles: true,
    }),
  );
  expect(title()).toBe("first - Windows Picture and Fax Viewer");
  previous.click();
  expect(title()).toBe("second - Windows Picture and Fax Viewer");
  next.click();
  expect(title()).toBe("first - Windows Picture and Fax Viewer");
  viewer.querySelector('[aria-label="Previous Picture"]').click();
  expect(title()).toBe("second - Windows Picture and Fax Viewer");
  viewport.dispatchEvent(
    new h.s.window.KeyboardEvent("keydown", { key: "Tab", bubbles: true }),
  );
  expect(title()).toBe("second - Windows Picture and Fax Viewer");
  viewport.querySelector("img").dispatchEvent(new h.s.window.Event("error"));
  expect(viewport.textContent).toBe("No preview available.");
  await h.fs.remove(second.id);
  expect(next.disabled).toBeFalse();
  next.click();
  expect(title()).toBe("first - Windows Picture and Fax Viewer");
  expect(next.disabled).toBeTrue();
  viewport.dispatchEvent(
    new h.s.window.KeyboardEvent("keydown", {
      key: "ArrowRight",
      bubbles: true,
    }),
  );
  expect(title()).toBe("first - Windows Picture and Fax Viewer");
  await h.fs.remove(first.id);
  const notAPicture = h.fs.createFile(folder.id, "replaced.txt", {
    content: "text",
  });
  const mounted =
    h.s.window.__openWindowsForTest.get("__picture-viewer").mountedApplication;
  mounted.openFile(notAPicture);
  expect(viewport.textContent).toBe("No preview available.");
  const last = h.fs.createFile(folder.id, "last.png", {
    content: ART,
    contentEncoding: "data-url",
  });
  previous.click();
  expect(title()).toBe("last - Windows Picture and Fax Viewer");
  await h.fs.remove(last.id);
  mounted.openFile(notAPicture);
  viewport.dispatchEvent(
    new h.s.window.KeyboardEvent("keydown", {
      key: "ArrowRight",
      bubbles: true,
    }),
  );
  expect(viewport.textContent).toBe("No preview available.");
});
