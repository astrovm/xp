// @ts-nocheck -- Happy DOM supplies browser events and elements.
import { afterEach, expect, test } from "bun:test";
import {
  cleanupShells,
  loadShell,
  login,
  clickStartAction,
  flushShell,
  SHOW_EXTENSIONS,
} from "./helpers/shell-harness";
afterEach(cleanupShells);
async function setup(options) {
  const s = await login(await loadShell(options)),
    fs = s.window.VirtualFS;
  const folder = fs.createFolder(fs.MY_DOCUMENTS, "Fixture"),
    child = fs.createFolder(folder.id, "Nested"),
    file = fs.createFile(folder.id, "note.txt", { content: "original" });
  fs.open(folder.id);
  await flushShell();
  const win = s.document.querySelector(
    '.xp-window[data-game="__my-documents"]',
  );
  const item = (id) =>
    win.querySelector(`.explorer-item[data-node-id="${id}"]`);
  const context = (id) => {
    item(id).dispatchEvent(
      new s.window.MouseEvent("contextmenu", { bubbles: true }),
    );
    return win.querySelector(".explorer-context-menu");
  };
  const command = async (id, action) => {
    const c = context(id);
    c.querySelector(`[data-command="${action}"]`).click();
    await flushShell();
  };
  const key = (el, key) =>
    el.dispatchEvent(
      new s.window.KeyboardEvent("keydown", { key, bubbles: true }),
    );
  const confirm = async () => {
    const buttons = [
      ...s.document.querySelectorAll(".xp-dialog .dlg-buttons button"),
    ];
    buttons.find((b) => b.textContent === "Yes").click();
    await flushShell();
    await flushShell();
  };
  return {
    s,
    fs,
    folder,
    child,
    file,
    win,
    item,
    context,
    command,
    key,
    confirm,
  };
}
test("Explorer delete asks once and restore/permanent delete affect the selected file", async () => {
  const h = await setup();
  await h.command(h.file.id, "delete");
  await h.confirm();
  expect(h.s.document.querySelector(".xp-dialog-overlay") === null).toBeTrue();
  expect(h.fs.getNode(h.file.id).parent).toBe(h.fs.RECYCLE_BIN);
  h.fs.open(h.fs.RECYCLE_BIN);
  await flushShell();
  await h.command(h.file.id, "restore");
  expect(h.fs.getNode(h.file.id).parent).toBe(h.folder.id);
  h.fs.open(h.folder.id);
  await flushShell();
  await h.command(h.file.id, "delete");
  await h.confirm();
  h.fs.open(h.fs.RECYCLE_BIN);
  await flushShell();
  await h.command(h.file.id, "permanent");
  await h.confirm();
  expect(h.fs.getNode(h.file.id)).toBeNull();
});
test("Explorer context menus support copy, cut, rename, properties and keyboard navigation", async () => {
  const h = await setup({ initialStorage: SHOW_EXTENSIONS });
  await h.command(h.file.id, "copy");
  expect(h.s.window.FileOperations.getClipboard()).toMatchObject({
    mode: "copy",
    ids: [h.file.id],
  });
  await h.command(h.file.id, "cut");
  expect(h.s.window.FileOperations.getClipboard().mode).toBe("cut");
  const finishRename = (value) => {
    const input = h.s.document.querySelector(".explorer-rename");
    input.value = value;
    input.dispatchEvent(
      new h.s.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  };
  await h.command(h.file.id, "rename");
  finishRename("renamed.txt");
  await flushShell();
  expect(h.fs.getNode(h.file.id).name).toBe("renamed.txt");
  h.key(h.item(h.file.id), "F2");
  finishRename("keyboard.txt");
  await flushShell();
  expect(h.fs.getNode(h.file.id).name).toBe("keyboard.txt");
  await h.command(h.file.id, "properties");
  expect(h.s.document.querySelector(".xp-dialog").textContent).toContain(
    "keyboard.txt Properties",
  );
  h.key(h.s.document.activeElement, "Enter");
  let menu = h.context(h.file.id);
  for (const key of ["End", "ArrowUp", "ArrowDown", "Home"]) h.key(menu, key);
  expect(h.s.document.activeElement.textContent).toBe("Open");
  h.key(menu, "Escape");
  expect(menu.isConnected).toBeFalse();
  menu = h.context(h.file.id);
  h.s.document.body.dispatchEvent(
    new h.s.window.PointerEvent("pointerdown", { bubbles: true }),
  );
  expect(menu.isConnected).toBeFalse();
  h.key(h.item(h.child.id), "Enter");
  expect(h.win.querySelectorAll(".explorer-item")).toHaveLength(0);
  expect(h.win.querySelector(".explorer-status").textContent).toBe("0 objects");
  h.win.querySelector('[data-explorer-action="back"]').click();
  expect(h.item(h.file.id)).not.toBeNull();
  h.win.querySelector('[data-explorer-action="forward"]').click();
  expect(h.item(h.file.id)).toBeNull();
  h.win.querySelector('[data-explorer-action="up"]').click();
  expect(h.item(h.file.id)).not.toBeNull();
});
test("Explorer downloads the selected file with its name and stored text", async () => {
  const h = await setup();
  const downloads = [];
  const { window } = h.s;
  window.URL.createObjectURL = (blob) => {
    downloads.push({ blob });
    return "blob:note";
  };
  window.URL.revokeObjectURL = (url) => {
    downloads[0].revoked = url;
  };
  window.HTMLAnchorElement.prototype.click = function () {
    downloads[0].name = this.download;
    downloads[0].url = this.getAttribute("href");
  };
  await h.command(h.file.id, "download");
  expect(downloads[0].name).toBe("note.txt");
  expect(downloads[0].url).toBe("blob:note");
  expect(await downloads[0].blob.text()).toBe("original");
  expect(
    h.context(h.child.id).querySelector('[data-command="download"]'),
  ).toBeNull();
  expect(downloads[0].revoked).toBeUndefined();
  await h.s.advanceTime(1000);
  expect(downloads[0].revoked).toBe("blob:note");
});
test("download exports legacy binary and text files, samples and new edits", async () => {
  const h = await setup();
  const { window } = h.s;
  const operations = window.FileOperations;
  const exports = [];
  const blobs = [];
  const revoked = [];
  window.URL.createObjectURL = (blob) => {
    blobs.push(blob);
    return `blob:${blobs.length}`;
  };
  window.URL.revokeObjectURL = (url) => revoked.push(url);
  window.HTMLAnchorElement.prototype.click = function () {
    expect(this.isConnected).toBeTrue();
    exports.push(this);
  };
  const legacyFile = (name, content, size) => {
    const node = h.fs.createFile(h.folder.id, name, { content, size });
    delete node.contentEncoding;
    return node;
  };
  const image = "data:image/bmp;base64,Qk0=";
  const binary = "data:application/octet-stream;base64,AP+A";
  const shortText = "æ\r\n";
  const legacyUpload = legacyFile("original.bin", binary, 3);
  const legacyPaint = legacyFile("renamed-paint.txt", image, image.length);
  const legacyImageLiteral = legacyFile("literal.html", image, image.length);
  const legacyBinaryLiteral = legacyFile("literal.bin", binary, binary.length);
  const legacyText = legacyFile("unicode.txt", shortText, shortText.length);
  const savedText = await operations.writeFile(h.folder.id, "url.bmp", image);
  const savedBinary = await operations.writeFile(
    h.folder.id,
    "new.bmp",
    image,
    {
      contentEncoding: "data-url",
    },
  );
  expect(savedBinary.size).toBe(2);
  const unicode = await operations.writeFile(
    h.folder.id,
    "unicode-new.txt",
    shortText,
  );
  expect(unicode.size).toBe(4);
  const withContents = [
    [legacyUpload, [0, 255, 128]],
    [legacyPaint, [66, 77], "image"],
    [legacyImageLiteral, image, "text"],
    [legacyBinaryLiteral, binary],
    [legacyText, shortText],
    [savedText, image],
    [savedBinary, [66, 77]],
  ];
  const answerFormat = (choice) =>
    h.s.document.querySelector(`.xp-dialog [data-action="${choice}"]`).click();
  for (const [node, expected, choice] of withContents) {
    expect(operations.canDownload(node.id)).toBeTrue();
    if (choice) {
      await h.command(node.id, "download");
      expect(h.s.document.querySelector(".xp-dialog").textContent).toContain(
        `"${node.name}" is an older file. Download it as an image or as text?`,
      );
      answerFormat(choice);
      await flushShell();
    } else {
      await operations.downloadFile(node.id);
    }
    expect(exports.at(-1).download).toBe(node.name);
    expect(exports.at(-1).isConnected).toBeFalse();
    const blob = blobs.at(-1);
    if (typeof expected === "string") expect(await blob.text()).toBe(expected);
    else
      expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual(expected);
  }
  await h.command(legacyPaint.id, "download");
  answerFormat("cancel");
  await flushShell();
  expect(exports).toHaveLength(withContents.length);

  await h.command(legacyPaint.id, "download");
  await h.fs.rename(legacyPaint.id, "renamed-during-download.txt");
  answerFormat("image");
  await flushShell();
  expect(h.s.document.querySelector(".xp-dialog").textContent).toContain(
    "The file changed. Try downloading it again.",
  );
  answerFormat("ok");
  expect(exports).toHaveLength(withContents.length);

  await h.command(legacyImageLiteral.id, "download");
  // The file can gain encoding metadata without its name or text changing.
  await h.fs.setContent(legacyImageLiteral.id, image);
  answerFormat("image");
  await flushShell();
  expect(h.s.document.querySelector(".xp-dialog").textContent).toContain(
    "The file changed. Try downloading it again.",
  );
  answerFormat("ok");
  expect(exports).toHaveLength(withContents.length);

  await operations.writeFile(h.folder.id, savedBinary.name, binary);
  await operations.downloadFile(savedBinary.id);
  expect(await blobs.at(-1).text()).toBe(binary);
  const sample = h.fs.getNode("sample-blue-hills");
  await operations.downloadFile(sample.id);
  expect(exports.at(-1).download).toBe(sample.name);
  expect(exports.at(-1).getAttribute("href")).toBe(
    h.fs.getPictureUrl(sample.id),
  );
  await h.s.advanceTime(1000);
  expect(revoked).toEqual(blobs.map((_, index) => `blob:${index + 1}`));
  const shortcut = h.fs.createFile(h.folder.id, "Shortcut.game", {
    app: "game",
  });
  const invalid = await operations.writeFile(h.folder.id, "Bad.png", "broken", {
    contentEncoding: "data-url",
  });
  await expect(operations.downloadFile(invalid.id)).rejects.toThrow(
    "The saved file data is not valid.",
  );
  expect(h.fs.parseFileDataUrl("data:image/png;base64,A")).toBeNull();
  await h.fs.remove(legacyUpload.id);
  for (const id of [h.child.id, shortcut.id, legacyUpload.id, "missing"]) {
    expect(operations.canDownload(id)).toBeFalse();
    await expect(operations.downloadFile(id)).rejects.toThrow(
      "This file is no longer available to download.",
    );
  }
});
test("Explorer drag and drop moves internal files and imports external file contents", async () => {
  const h = await setup(),
    w = h.s.window;
  const transfer = new w.DataTransfer();
  const drag = (type) => {
    const e = new w.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(e, "dataTransfer", { value: transfer });
    return e;
  };
  h.item(h.file.id).click();
  h.item(h.file.id).dispatchEvent(drag("dragstart"));
  expect(JSON.parse(transfer.getData("application/x-astro-vfs-ids"))).toEqual([
    h.file.id,
  ]);
  const target = h.item(h.child.id);
  target.dispatchEvent(drag("dragover"));
  expect(target.classList.contains("drop-target")).toBeTrue();
  target.dispatchEvent(drag("dragleave"));
  expect(target.classList.contains("drop-target")).toBeFalse();
  // A folder never shows as a drop target for itself.
  h.item(h.child.id).click();
  target.dispatchEvent(drag("dragstart"));
  const overSelf = drag("dragover");
  target.dispatchEvent(overSelf);
  expect(overSelf.defaultPrevented).toBeFalse();
  expect(target.classList.contains("drop-target")).toBeFalse();
  // A dragend that reaches the document ends the drag.
  h.s.document.dispatchEvent(drag("dragend"));
  target.dispatchEvent(drag("dragover"));
  expect(target.classList.contains("drop-target")).toBeTrue();
  target.dispatchEvent(drag("dragleave"));
  // A file deleted after the drag started stays in the Recycle Bin.
  const late = h.fs.createFile(h.fs.getNode(h.file.id).parent, "late.txt");
  await flushShell();
  h.item(late.id).click();
  h.item(late.id).dispatchEvent(drag("dragstart"));
  expect(transfer.getData("application/x-astro-vfs-from-bin")).toBe("[]");
  await h.fs.remove(late.id);
  target.dispatchEvent(drag("drop"));
  await flushShell();
  await flushShell();
  expect(h.fs.isInRecycleBin(late.id)).toBeTrue();
  // A drag from an older tab has no Recycle Bin list. Items in the bin
  // at the drop count as picked there.
  const older = new w.DataTransfer();
  older.setData("application/x-astro-vfs-ids", JSON.stringify([late.id]));
  const olderDrop = new w.Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(olderDrop, "dataTransfer", { value: older });
  target.dispatchEvent(olderDrop);
  await flushShell();
  await flushShell();
  expect(h.fs.getNode(late.id).parent).toBe(h.child.id);
  // A drop ends the drag too.
  target.dispatchEvent(drag("dragstart"));
  transfer.setData("application/x-astro-vfs-ids", JSON.stringify([h.child.id]));
  target.dispatchEvent(drag("drop"));
  target.dispatchEvent(drag("dragover"));
  expect(target.classList.contains("drop-target")).toBeTrue();
  target.dispatchEvent(drag("dragleave"));
  // A folder dropped on itself stays where it is, with no message.
  transfer.setData("application/x-astro-vfs-ids", JSON.stringify([h.child.id]));
  target.dispatchEvent(drag("drop"));
  await flushShell();
  expect(h.s.document.querySelectorAll(".xp-dialog")).toHaveLength(0);
  transfer.setData("application/x-astro-vfs-ids", JSON.stringify([h.file.id]));
  // A drag moves the file and never touches the clipboard, like XP.
  w.FileOperations.copy([h.child.id]);
  target.dispatchEvent(drag("drop"));
  await flushShell();
  await flushShell();
  expect(h.fs.getNode(h.file.id).parent).toBe(h.child.id);
  expect(w.FileOperations.getClipboard()).toEqual({
    mode: "copy",
    ids: [h.child.id],
  });
  const external = {
    types: ["Files"],
    files: [new w.File(["imported"], "external.txt", { type: "text/plain" })],
    items: [],
    getData: () => "",
  };
  const drop = new w.Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(drop, "dataTransfer", { value: external });
  h.item(h.child.id).dispatchEvent(drop);
  for (let i = 0; i < 30 && !h.fs.findChild(h.child.id, "external.txt"); i++)
    await flushShell();
  expect(h.fs.findChild(h.child.id, "external.txt").content).toBe("imported");
});
// Like XP, a drop on the empty part of a folder window goes into the
// folder that the window shows. A folder item in the list takes its own
// drop. My Computer and the Recycle Bin take none.
test("a drop on the empty part of an Explorer window goes into its folder", async () => {
  const h = await setup(),
    w = h.s.window;
  const list = h.win.querySelector(".explorer-items");
  const dropOn = (element, type, transfer) => {
    const event = new w.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: transfer });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const items = (ids) => {
    const transfer = new w.DataTransfer();
    transfer.setData("application/x-astro-vfs-ids", JSON.stringify(ids));
    return transfer;
  };
  const settle = async () => {
    for (let i = 0; i < 6; i++) await flushShell();
  };
  const away = h.fs.createFile(h.fs.MY_DOCUMENTS, "away.txt");
  expect(dropOn(list, "dragover", items([away.id]))).toBeTrue();
  dropOn(list, "drop", items([away.id]));
  await settle();
  expect(h.fs.getNode(away.id).parent).toBe(h.folder.id);
  // A file item in the list is part of the empty list.
  const second = h.fs.createFile(h.fs.MY_DOCUMENTS, "second.txt");
  await settle();
  dropOn(h.item(h.file.id), "drop", items([second.id]));
  await settle();
  expect(h.fs.getNode(second.id).parent).toBe(h.folder.id);
  // A folder item takes the drop alone.
  dropOn(h.item(h.child.id), "drop", items([second.id]));
  await settle();
  expect(h.fs.getNode(second.id).parent).toBe(h.child.id);
  expect(h.s.document.querySelectorAll(".xp-dialog")).toHaveLength(0);
  // A folder dragged onto itself goes nowhere, also not into the list.
  h.item(h.child.id).dispatchEvent(
    Object.defineProperty(
      new w.Event("dragstart", { bubbles: true, cancelable: true }),
      "dataTransfer",
      { value: new w.DataTransfer() },
    ),
  );
  expect(
    dropOn(h.item(h.child.id), "dragover", items([h.child.id])),
  ).toBeFalse();
  h.s.document.dispatchEvent(new w.Event("dragend"));
  // A file from the computer goes into the folder too.
  const external = {
    types: ["Files"],
    files: [new w.File(["text"], "outside.txt", { type: "text/plain" })],
    items: [],
    getData: () => "",
  };
  expect(dropOn(list, "dragover", external)).toBeTrue();
  dropOn(list, "drop", external);
  for (let i = 0; i < 30 && !h.fs.findChild(h.folder.id, "outside.txt"); i++)
    await flushShell();
  expect(h.fs.findChild(h.folder.id, "outside.txt").content).toBe("text");
  // The list follows the window to another folder.
  h.key(h.item(h.child.id), "Enter");
  await settle();
  const third = h.fs.createFile(h.fs.MY_DOCUMENTS, "third.txt");
  dropOn(list, "drop", items([third.id]));
  await settle();
  expect(h.fs.getNode(third.id).parent).toBe(h.child.id);
  // A desktop icon dropped on the list moves into the folder too.
  const icon = h.fs.createFile(h.fs.DESKTOP, "icon.txt");
  await settle();
  h.s.document.elementsFromPoint = () => [list];
  const iconElement = h.s.document.querySelector(
    `.desktop-icon[data-desktop-id="${icon.id}"]`,
  );
  [
    ["pointerdown", 10],
    ["pointermove", 190],
    ["pointerup", 190],
  ].forEach(([type, at]) =>
    iconElement.dispatchEvent(
      new w.PointerEvent(type, {
        button: 0,
        pointerId: 1,
        clientX: at,
        clientY: at,
        bubbles: true,
      }),
    ),
  );
  await settle();
  expect(h.fs.getNode(icon.id).parent).toBe(h.child.id);
  // The window stops taking drops when it shows My Computer or the
  // Recycle Bin.
  for (const folderId of [h.fs.MY_COMPUTER, h.fs.RECYCLE_BIN]) {
    h.fs.open(folderId);
    await settle();
    expect(h.win.querySelector(".explorer-items")).toBe(list);
    expect(dropOn(list, "dragover", items([third.id]))).toBeFalse();
    dropOn(list, "drop", items([third.id]));
    await settle();
    expect(h.fs.getNode(third.id).parent).toBe(h.child.id);
  }
});

test("search companion finds files from its form", async () => {
  const h = await setup(),
    s = h.s;
  clickStartAction(s, "search");
  const search = s.document.querySelector('.xp-window[data-game="__search"]');
  expect(search).not.toBeNull();
  const kinds = [...search.querySelectorAll("[data-search-kind]")];
  expect(kinds.length).toBeGreaterThan(0);
  kinds[0].click();
  const query = search.querySelector("#search-filename");
  query.value = "note";
  // The Enter that ends an input method composition does not search.
  query.dispatchEvent(
    new s.window.KeyboardEvent("keydown", {
      key: "Enter",
      isComposing: true,
      bubbles: true,
    }),
  );
  await flushShell();
  expect(search.textContent.includes("note.txt")).toBeFalse();
  h.key(query, "Enter");
  await flushShell();
  expect(search.textContent).toContain("note.txt");
});
test("Explorer menu commands switch views, select items and paste copies", async () => {
  const h = await setup();
  const menuCommand = async (command) => {
    h.win.querySelector(`[data-explorer-command="${command}"]`).click();
    await flushShell();
  };
  const menu = async (name, command) => {
    h.win.querySelector(`[data-explorer-menu="${name}"]`).click();
    await menuCommand(command);
  };
  for (const view of ["thumbnails", "tiles", "icons", "list", "details"]) {
    await menu("view", view);
    expect(h.win.querySelector(".explorer-items").dataset.view).toBe(view);
  }
  expect(h.win.querySelector(".explorer-details-header") !== null).toBeTrue();
  await menu("edit", "select-all");
  expect(h.win.querySelectorAll(".explorer-item.selected").length).toBe(2);
  await menu("edit", "invert-selection");
  expect(h.win.querySelectorAll(".explorer-item.selected").length).toBe(0);
  h.item(h.file.id).click();
  await menu("edit", "copy");
  h.item(h.child.id).dispatchEvent(new h.s.window.MouseEvent("dblclick"));
  await menu("edit", "paste");
  await flushShell();
  expect(h.fs.findChild(h.child.id, "note.txt").content).toBe("original");
  h.win.querySelector('[data-explorer-action="folders"]').click();
  expect(
    h.win
      .querySelector('[data-explorer-action="folders"]')
      .getAttribute("aria-pressed"),
  ).toBe("true");
  const root = h.win.querySelector(
    `.explorer-tree-item[data-node-id="${h.fs.MY_COMPUTER}"]`,
  );
  root.click();
  expect(h.win.querySelectorAll(".my-computer-item").length).toBeGreaterThan(0);
  root.dispatchEvent(new h.s.window.MouseEvent("dblclick"));
  const address = h.win.querySelector(".explorer-address input");
  address.value = h.fs.getPath(h.folder.id);
  h.win.querySelector('[data-explorer-action="go"]').click();
  expect(h.item(h.file.id) !== null).toBeTrue();
  address.value = "missing path";
  address.dispatchEvent(new h.s.window.Event("change"));
  expect(address.value).toBe(h.fs.getPath(h.folder.id));
  h.win.querySelector('[data-explorer-action="view"]').click();
  await menuCommand("tiles");
  expect(h.win.querySelector(".explorer-items").dataset.view).toBe("tiles");
  await menu("view", "refresh");
  await menu("help", "about-windows");
  expect(h.s.document.querySelector(".xp-dialog") !== null).toBeTrue();
  h.key(h.s.document.activeElement, "Enter");
});
test("Explorer menus navigate headings and submenus from the keyboard", async () => {
  const h = await setup(),
    chrome = h.win.querySelector(".explorer-chrome");
  const key = (value, el = h.s.document.activeElement, extra = {}) =>
    el.dispatchEvent(
      new h.s.window.KeyboardEvent("keydown", {
        key: value,
        bubbles: true,
        cancelable: true,
        ...extra,
      }),
    );
  const heading = h.win.querySelector('[data-explorer-menu="file"]');
  heading.focus();
  for (const value of ["ArrowRight", "ArrowLeft", "Home", "End", "ArrowDown"]) {
    heading.focus();
    key(value);
    expect(h.win.querySelector(".explorer-menu").hidden).toBeFalse();
  }
  key("Escape", chrome);
  expect(h.win.querySelector(".explorer-menu").hidden).toBeTrue();
  key("v", chrome, { altKey: true });
  expect(
    h.win
      .querySelector('[data-explorer-menu="view"]')
      .getAttribute("aria-expanded"),
  ).toBe("true");
  for (const value of ["End", "Home", "ArrowDown", "ArrowUp"]) key(value);
  const parent = h.win.querySelector('[data-explorer-command="go-to"]');
  parent.focus();
  key("ArrowRight");
  expect(h.win.querySelector(".explorer-submenu").hidden).toBeFalse();
  for (const value of ["End", "Home", "ArrowDown", "ArrowUp"]) key(value);
  key("ArrowLeft");
  expect(h.win.querySelector(".explorer-submenu").hidden).toBeTrue();
  parent.dispatchEvent(
    new h.s.window.PointerEvent("pointerover", { bubbles: true }),
  );
  expect(h.win.querySelector(".explorer-submenu").hidden).toBeFalse();
  h.win.querySelector('[data-explorer-subcommand="my-computer"]').click();
  expect(h.win.querySelectorAll(".my-computer-item").length).toBeGreaterThan(0);
  h.win.querySelector('[data-explorer-menu="view"]').click();
  const folders = h.win.querySelector('[data-explorer-command="explorer-bar"]');
  folders.focus();
  key("ArrowRight");
  h.win.querySelector('[data-explorer-subcommand="folders-bar"]').click();
  expect(
    h.win
      .querySelector(".explorer-content")
      .classList.contains("folders-visible"),
  ).toBeTrue();
  h.win.querySelector('[data-explorer-menu="view"]').click();
  const refresh = h.win.querySelector('[data-explorer-command="refresh"]');
  refresh.focus();
  key("Enter");
  expect(h.win.querySelector(".explorer-menu").hidden).toBeTrue();
});
test("Control Panel navigates categories, classic view and settings destinations", async () => {
  const s = await login(await loadShell());
  clickStartAction(s, "controlPanel");
  const content = () => s.document.querySelector(".control-panel-content");
  const action = (id) =>
    content().querySelector(`[data-control-panel-action="${id}"]`).click();
  content().querySelector(".explorer-section-toggle").click();
  expect(
    content()
      .querySelector(".explorer-section-toggle")
      .getAttribute("aria-expanded"),
  ).toBe("false");
  content().querySelector(".explorer-section-toggle").click();
  expect(
    content()
      .querySelector(".explorer-section-toggle")
      .getAttribute("aria-expanded"),
  ).toBe("true");
  action("classic");
  expect(content().classList.contains("classic-view")).toBeTrue();
  action("classic");
  expect(content().classList.contains("classic-view")).toBeFalse();
  action("folders");
  expect(content().classList.contains("folders-visible")).toBeTrue();
  content().querySelector('[data-control-panel-category="appearance"]').click();
  expect(content().textContent).toContain("Appearance and Themes");
  for (const id of [
    "theme",
    "desktop",
    "screen-saver",
    "resolution",
    "display",
  ]) {
    action(id);
    expect(
      !!s.document.querySelector(
        '.xp-window[data-game="__display-properties"]',
      ),
    ).toBeTrue();
    s.document
      .querySelector('.xp-window[data-game="__display-properties"] .close-btn')
      .click();
  }
  action("taskbar-properties");
  expect(!!s.document.querySelector(".taskbar-properties-dialog")).toBeTrue();
  s.document
    .querySelector('.taskbar-properties-dialog [data-action="cancel"]')
    .click();
  action("back");
  await flushShell();
  content().querySelector('[data-control-panel-category="datetime"]').click();
  action("date-time");
  expect(!!s.document.querySelector(".datetime-dialog")).toBeTrue();
  s.document.querySelector('.datetime-dialog [data-action="cancel"]').click();
  action("back");
  await flushShell();
  action("search");
  expect(
    !!s.document.querySelector('.xp-window[data-game="__search"]'),
  ).toBeTrue();
});

// XP's Paint opens an empty file as a new white picture with that file's
// name, and Save writes the picture to it (ReactOS mspaint dib.cpp,
// DoLoadImageFile).
test("Paint opens a new Bitmap Image with its name and saves to it, like XP", async () => {
  const h = await setup();
  const { s, fs, win, folder } = h;
  const list = win.querySelector(".explorer-items");
  list.dispatchEvent(
    new s.window.PointerEvent("pointerdown", { bubbles: true, button: 2 }),
  );
  list.dispatchEvent(
    new s.window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
  );
  win
    .querySelector('.explorer-context-menu [data-action="new-bitmap"]')
    .click();
  await flushShell();
  const rename = win.querySelector(".explorer-rename");
  rename.value = "pic";
  h.key(rename, "Enter");
  await flushShell();
  const pic = fs.findChild(folder.id, "pic.bmp");
  expect(pic.size).toBe(0);
  h.key(h.item(pic.id), "Enter");
  for (let i = 0; i < 4; i += 1) await flushShell();
  const paint = s.document.querySelector('.xp-window[data-game="__paint"]');
  expect(s.document.querySelectorAll(".xp-dialog").length).toBe(0);
  expect(paint.querySelector(".title-text").textContent).toBe("pic - Paint");
  const canvas = paint.querySelector(".paint-canvas");
  expect([canvas.width, canvas.height]).toEqual([2064, 1536]);
  expect([canvas.style.width, canvas.style.height]).toEqual(["516px", "384px"]);
  // A change, then Save, writes the picture to pic.bmp, with no Save As.
  paint.querySelector('[data-paint-command="clear-image"]').click();
  await flushShell();
  paint.querySelector('[data-paint-command="save"]').click();
  for (let i = 0; i < 4; i += 1) await flushShell();
  expect(s.document.querySelectorAll(".xp-dialog").length).toBe(0);
  const [type, encoded] = fs.getNode(pic.id).content.split(",");
  expect(type).toBe("data:image/bmp;base64");
  const header = Buffer.from(encoded.slice(0, 72), "base64");
  expect([header.readInt32LE(18), header.readInt32LE(22)]).toEqual([
    2064, 1536,
  ]);
  expect(fs.getNode(pic.id).size).toBeGreaterThan(0);
  expect(paint.querySelector(".title-text").textContent).toBe("pic - Paint");
  // The save drew the folder again behind Paint. When Paint closes, the
  // folder gives the keys back to pic, like XP.
  paint.querySelector(".close-btn").click();
  for (let i = 0; i < 4; i += 1) await flushShell();
  expect(win.classList.contains("active")).toBeTrue();
  expect(s.document.activeElement === h.item(pic.id)).toBeTrue();
});

test("Enter gives the keys to the Arrange Icons By choices", async () => {
  const { s, win, key } = await setup();
  const list = win.querySelector(".explorer-items");
  list.dispatchEvent(
    new s.window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
  );
  const menu = win.querySelector(".explorer-context-menu");
  const first = menu.querySelector('[data-action="arrange-name"]');
  const parent = first
    .closest(".context-parent")
    .querySelector(".context-submenu-button");
  parent.focus();
  key(parent, "Enter");
  expect(s.document.activeElement.dataset.action).toBe("arrange-name");
  key(first, "ArrowDown");
  expect(s.document.activeElement.dataset.action).toBe("arrange-size");
  key(s.document.activeElement, "ArrowLeft");
  expect(s.document.activeElement === parent).toBeTrue();
  expect(parent.getAttribute("aria-expanded")).toBe("false");
  const auto = menu.querySelector('[data-action="auto-arrange"]');
  expect(auto.disabled).toBeTrue();
  expect(auto.getAttribute("role")).toBe("menuitemcheckbox");
  expect(auto.getAttribute("aria-checked")).toBe("true");
  expect(auto.querySelector(".context-check").textContent).toBe("✓");
});

test("Explorer groups text and picture commands like XP and keeps the real default", async () => {
  const h = await setup();
  const { s, fs, folder, file, key } = h;
  const shape = (menu) =>
    [...menu.children].map((child) => {
      if (child.matches(".context-separator")) return "-";
      const row = child.matches(".context-parent")
        ? child.querySelector("button")
        : child;
      return row.textContent + (row.disabled ? " (gray)" : "");
    });
  const common = [
    "-",
    "Send To",
    "-",
    "Cut",
    "Copy",
    "-",
    "Create Shortcut (gray)",
    "Delete",
    "Rename",
    "-",
    "Properties",
  ];
  const text = h.context(file.id);
  expect(shape(text)).toEqual([
    "Open",
    "Print (gray)",
    "Edit",
    "Open With",
    ...common,
  ]);
  expect(text.querySelector(".context-default").textContent).toBe("Open");
  expect(
    text.querySelectorAll(":scope > button > .context-check"),
  ).toHaveLength(9);
  const sendTo = [...text.querySelectorAll(".context-submenu-button")].find(
    (button) => button.textContent === "Send To",
  );
  sendTo.focus();
  key(sendTo, "ArrowRight");
  expect(s.document.activeElement.dataset.command).toBe("download");
  key(s.document.activeElement, "Escape");
  expect(s.document.activeElement === sendTo).toBeTrue();
  key(sendTo, "Escape");
  expect(s.document.activeElement === h.item(file.id)).toBeTrue();

  const pic = fs.createFile(folder.id, "photo.png", {
    content: "data:image/png;base64,AAAA",
    contentEncoding: "data-url",
  });
  await flushShell();
  const picture = h.context(pic.id);
  expect(shape(picture)).toEqual([
    "Preview",
    "Edit",
    "Print (gray)",
    "-",
    "Open With",
    ...common,
  ]);
  expect(picture.querySelector(".context-default").textContent).toBe("Preview");
  expect(s.document.activeElement.dataset.command).toBe("preview");
  key(s.document.activeElement, "Escape");
  const edit = h.context(file.id).querySelector('[data-command="edit"]');
  edit.focus();
  key(edit, "Enter");
  await flushShell();
  expect(
    s.document.querySelector('.xp-window[data-game="__notepad"] .title-text')
      .textContent,
  ).toBe("note - Notepad");

  const stale = fs.createFile(folder.id, "stale.txt", { content: "text" });
  await flushShell();
  const staleEdit = h.context(stale.id).querySelector('[data-command="edit"]');
  await fs.rename(stale.id, "stale.bin");
  staleEdit.click();
  await flushShell();
  expect(
    s.document.querySelector('.xp-window[data-game="__notepad"] .title-text')
      .textContent,
  ).toBe("note - Notepad");

  const empty = fs.createFile(folder.id, "empty.bmp");
  await flushShell();
  const bitmap = h.context(empty.id);
  expect(bitmap.querySelector('[data-command="preview"]').disabled).toBeTrue();
  const paintEdit = bitmap.querySelector(".context-default");
  expect(paintEdit.textContent).toBe("Edit");
  paintEdit.click();
  for (let i = 0; i < 4; i += 1) await flushShell();
  expect(
    s.document.querySelector('.xp-window[data-game="__paint"] .title-text')
      .textContent,
  ).toBe("empty - Paint");
});

test("Paint still accepts an embedded icon selected in All Files", async () => {
  const h = await setup();
  const { s, fs, folder } = h;
  const mine = fs.createFile(folder.id, "icon.ico", {
    content: "data:image/x-icon;base64,AAABAA==",
    contentEncoding: "data-url",
  });
  const seed = fs.createFile(folder.id, "empty.bmp");
  const create = s.document.createElement.bind(s.document);
  const opened = [];
  s.document.createElement = (name, ...options) => {
    const element = create(name, ...options);
    if (name === "img") {
      Object.defineProperty(element, "src", {
        set(url) {
          if (url !== mine.content) return;
          opened.push(url);
          Object.defineProperties(element, {
            naturalWidth: { value: 32 },
            naturalHeight: { value: 32 },
          });
          queueMicrotask(() =>
            element.dispatchEvent(new s.window.Event("load")),
          );
        },
      });
    }
    return element;
  };
  fs.open(seed.id);
  await flushShell();
  const mounted =
    s.window.__openWindowsForTest.get("__paint").mountedApplication;
  expect(await mounted.openFile(mine)).toBeTrue();
  expect(opened).toEqual([mine.content]);
  const paint = s.document.querySelector('.xp-window[data-game="__paint"]');
  expect(paint.querySelector(".title-text").textContent).toBe("icon - Paint");
});

test("Explorer context menus anchor to the pointer and cascade inside the desktop", async () => {
  const { s, win, key } = await setup();
  const { document, DOMRect, HTMLElement, MouseEvent } = s.window;
  win.getBoundingClientRect = () => new DOMRect(100, 100, 360, 400);
  document.getElementById("desktop").getBoundingClientRect = () =>
    new DOMRect(0, 0, 1024, 738);
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.matches(".explorer-context-menu")) {
      return new DOMRect(
        100 + Number.parseFloat(this.style.left),
        100 + Number.parseFloat(this.style.top),
        160,
        187,
      );
    }
    if (this.matches(".explorer-context-menu .context-parent")) {
      const root = this.parentElement.getBoundingClientRect();
      return new DOMRect(root.left + 3, root.top + 3, 154, 17);
    }
    if (this.matches(".explorer-context-menu .context-submenu")) {
      return new DOMRect(0, 0, 97, 91);
    }
    return originalRect.call(this);
  };
  try {
    const open = (clientX, clientY) => {
      win
        .querySelector(".explorer-items")
        .dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, clientX, clientY }),
        );
      return win.querySelector(".explorer-context-menu");
    };
    // The menu extends past both the right and bottom of the Explorer frame.
    let menu = open(430, 480);
    expect(menu.style.left).toBe("330px");
    expect(menu.style.top).toBe("380px");
    key(menu.querySelector(".context-submenu-button"), "ArrowRight");
    let views = menu.querySelector('[data-explorer-context="view"]');
    expect(views.style.left).toBe("152px");
    expect(views.style.top).toBe("-3px");

    // Near a desktop edge the menu flips at the pointer. Its first child
    // then opens to the left because there is not enough space on the right.
    menu = open(1000, 720);
    expect(win.querySelectorAll(".explorer-context-menu")).toHaveLength(1);
    expect(menu.style.left).toBe("740px");
    expect(menu.style.top).toBe("433px");
    key(menu.querySelector(".context-submenu-button"), "ArrowRight");
    views = menu.querySelector('[data-explorer-context="view"]');
    expect(views.style.left).toBe("-95px");

    // The pointer and measured rectangles are in screen pixels even when the
    // desktop is scaled. Submenu offsets must still be in layout pixels.
    const desktop = document.getElementById("desktop");
    Object.defineProperty(desktop, "offsetWidth", {
      value: 512,
      configurable: true,
    });
    try {
      menu = open(430, 480);
      expect(menu.style.left).toBe("165px");
      expect(menu.style.top).toBe("190px");
      key(menu.querySelector(".context-submenu-button"), "ArrowRight");
      views = menu.querySelector('[data-explorer-context="view"]');
      expect(views.style.left).toBe("73.5px");
      expect(views.style.top).toBe("-3px");
    } finally {
      delete desktop.offsetWidth;
    }
  } finally {
    HTMLElement.prototype.getBoundingClientRect = originalRect;
  }
});

test("Arrange Icons By sorts the folder without losing its view", async () => {
  const { s, fs, win, folder } = await setup();
  const small = fs.createFile(folder.id, "Z small.bmp", { content: "x" });
  await s.advanceTime(100);
  const large = fs.createFile(folder.id, "A large.txt", { content: "large" });
  await flushShell();
  const findSort = (field) => {
    const list = win.querySelector(".explorer-items");
    list.dispatchEvent(
      new s.window.PointerEvent("pointerdown", { bubbles: true, button: 2 }),
    );
    list.dispatchEvent(
      new s.window.MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
      }),
    );
    return win.querySelector(`[data-action="arrange-${field}"]`);
  };
  const itemOrder = () =>
    [...win.querySelectorAll(".explorer-item")]
      .map((entry) => entry.dataset.nodeId)
      .filter((id) => [large.id, small.id].includes(id));
  const view = win.querySelector(".explorer-items").dataset.view;
  expect(itemOrder()).toEqual([large.id, small.id]);
  const sortSize = findSort("size");
  expect(sortSize?.textContent.trim()).toBe("Size");
  sortSize.click();
  await flushShell();
  expect(itemOrder()).toEqual([small.id, large.id]);
  expect(win.querySelector(".explorer-items").dataset.view).toBe(view);
  expect(findSort("size").getAttribute("aria-checked")).toBe("true");
  findSort("name").click();
  expect(itemOrder()).toEqual([large.id, small.id]);
  findSort("type").click();
  expect(itemOrder()).toEqual([small.id, large.id]);
  findSort("name").click();
  findSort("modified").click();
  expect(itemOrder()).toEqual([small.id, large.id]);
  fs.open(fs.MY_DOCUMENTS);
  await flushShell();
  fs.open(folder.id);
  await flushShell();
  expect(itemOrder()).toEqual([small.id, large.id]);
  expect(win.querySelector(".explorer-items").dataset.view).toBe(view);
  expect(findSort("modified").getAttribute("aria-checked")).toBe("true");
});

test("a right-click on the empty list opens the folder's menu, like XP", async () => {
  const h = await setup();
  const { s, fs, win, folder, file } = h;
  const list = () => win.querySelector(".explorer-items");
  const menu = () => win.querySelector(".explorer-context-menu");
  // The press before a right-click clears the selection, like XP.
  const backgroundMenu = (target = list()) => {
    target.dispatchEvent(
      new s.window.PointerEvent("pointerdown", { bubbles: true, button: 2 }),
    );
    const event = new s.window.MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(event);
    expect(event.defaultPrevented).toBeTrue();
    return menu();
  };
  // The menu as text: "-" is a separator, "▸" a submenu, "(gray)" a
  // disabled item.
  const shape = (entries) =>
    [...entries.children].map((child) => {
      if (child.matches(".context-separator")) return "-";
      if (child.matches(".context-parent"))
        return `${child.querySelector(".context-label").textContent} ▸`;
      const label = child.querySelector(".context-label").textContent;
      return child.disabled ? `${label} (gray)` : label;
    });
  const choose = async (action) => {
    menu().querySelector(`[data-action="${action}"]`).click();
    await flushShell();
  };
  const selected = () =>
    [...win.querySelectorAll(".explorer-item.selected")].map(
      (entry) => entry.dataset.nodeId,
    );
  const children = () => fs.getChildren(folder.id).map((node) => node.name);

  h.item(file.id).click();
  expect(selected()).toEqual([file.id]);
  // The order and separators of XP's folder menu, with an empty clipboard.
  expect(shape(backgroundMenu())).toEqual([
    "View ▸",
    "-",
    "Arrange Icons By ▸",
    "Refresh",
    "-",
    "Customize This Folder... (gray)",
    "-",
    "Paste (gray)",
    "Paste Shortcut (gray)",
    "-",
    "New ▸",
    "-",
    "Properties",
  ]);
  expect(selected()).toEqual([]);
  // The keys move among the menu's own items, not into a submenu.
  expect(s.document.activeElement.textContent).toBe("View");
  h.key(s.document.activeElement, "ArrowDown");
  expect(s.document.activeElement.textContent).toBe("Arrange Icons By");
  h.key(s.document.activeElement, "ArrowDown");
  expect(s.document.activeElement.dataset.action).toBe("refresh");
  // The gray Paste items take no focus.
  h.key(s.document.activeElement, "ArrowDown");
  expect(s.document.activeElement.textContent).toBe("New");
  h.key(s.document.activeElement, "ArrowDown");
  expect(s.document.activeElement.dataset.action).toBe("folder-properties");
  h.key(s.document.activeElement, "ArrowDown");
  expect(s.document.activeElement.textContent).toBe("View");
  // A gray item does nothing, and the menu stays open.
  menu().querySelector('[data-action="paste"] .context-label').click();
  await flushShell();
  expect(menu()).not.toBeNull();
  // View lists the views of the folder, and a bullet marks the open one.
  const views = menu().querySelector(".context-submenu");
  expect(shape(views)).toEqual([
    "Thumbnails",
    "Tiles",
    "Icons",
    "List",
    "Details",
  ]);
  const tiles = views.querySelector('[data-action="tiles"]');
  expect(tiles.getAttribute("role")).toBe("menuitemradio");
  expect(tiles.getAttribute("aria-checked")).toBe("true");
  expect(tiles.querySelector(".context-check").textContent).toBe("•");
  expect(
    views.querySelector('[data-action="details"]').getAttribute("aria-checked"),
  ).toBe("false");
  await choose("details");
  expect(menu()).toBeNull();
  expect(list().dataset.view).toBe("details");
  expect(
    backgroundMenu()
      .querySelector('[data-action="details"]')
      .querySelector(".context-check").textContent,
  ).toBe("•");
  // Refresh draws the list again.
  const before = h.item(file.id);
  await choose("refresh");
  expect(h.item(file.id)).not.toBe(before);
  // Paste works when the clipboard holds a file.
  s.window.FileOperations.copy([file.id]);
  expect(shape(backgroundMenu())).toContain("Paste");
  await choose("paste");
  await flushShell();
  expect(children().length).toBe(3);
  // New makes the item, selects only it and opens its name for a change.
  expect(
    shape(backgroundMenu().querySelectorAll(".context-submenu")[2]),
  ).toEqual([
    "Folder",
    "Shortcut (gray)",
    "-",
    "Bitmap Image",
    "Text Document",
    "-",
    "Upload from Computer...",
  ]);
  await choose("new-folder");
  const made = fs.findChild(folder.id, "New Folder");
  expect(made.type).toBe("folder");
  expect(selected()).toEqual([made.id]);
  const rename = win.querySelector(".explorer-rename");
  expect(s.document.activeElement).toBe(rename);
  rename.value = "Projects";
  h.key(rename, "Enter");
  await flushShell();
  expect(fs.getNode(made.id).name).toBe("Projects");
  backgroundMenu();
  await choose("new-text");
  expect(fs.findChild(folder.id, "New Text Document.txt").type).toBe("file");
  h.key(win.querySelector(".explorer-rename"), "Escape");
  await flushShell();
  backgroundMenu();
  await choose("new-bitmap");
  expect(fs.findChild(folder.id, "New Bitmap Image.bmp").ext).toBe(".bmp");
  h.key(win.querySelector(".explorer-rename"), "Escape");
  await flushShell();
  // Upload from Computer copies the picked files into the folder.
  let picker;
  const createElement = s.document.createElement.bind(s.document);
  s.document.createElement = (tag, ...args) => {
    const element = createElement(tag, ...args);
    if (tag === "input") {
      picker = element;
      element.click = () => {};
    }
    return element;
  };
  backgroundMenu();
  await choose("upload");
  s.document.createElement = createElement;
  Object.defineProperty(picker, "files", {
    value: [new s.window.File(["up"], "upload.txt", { type: "text/plain" })],
  });
  picker.dispatchEvent(new s.window.Event("change"));
  for (let i = 0; i < 5; i += 1) await flushShell();
  expect(fs.findChild(folder.id, "upload.txt").type).toBe("file");
  // Properties shows the folder's own properties.
  backgroundMenu();
  await choose("folder-properties");
  expect(
    [...s.document.querySelectorAll(".xp-dialog")].at(-1).textContent,
  ).toContain("Fixture");
  [...s.document.querySelectorAll(".xp-dialog .dlg-buttons button")]
    .find((button) => button.textContent === "Cancel")
    ?.click();
  await flushShell();
  // A right-click on an item still opens the item's menu.
  expect(
    h.context(file.id).querySelector('[data-command="open"]'),
  ).not.toBeNull();
  h.key(s.document.activeElement, "Escape");
  // My Computer shows gray Paste commands. Neither read-only view has New.
  for (const id of [fs.MY_COMPUTER, fs.RECYCLE_BIN]) {
    fs.open(id);
    await flushShell();
    expect(shape(backgroundMenu())).toEqual([
      "View ▸",
      "-",
      "Arrange Icons By ▸",
      "Refresh",
      "-",
      ...(id === fs.MY_COMPUTER
        ? ["Paste (gray)", "Paste Shortcut (gray)", "-"]
        : []),
      "Properties",
    ]);
    if (id === fs.MY_COMPUTER) {
      await choose("arrange-type");
      const arrange = backgroundMenu().querySelector(
        '[data-action="arrange-type"]',
      );
      expect(arrange.getAttribute("aria-checked")).toBe("true");
      expect(
        [...list().querySelectorAll(".explorer-group-heading")].map(
          (el) => el.textContent,
        ),
      ).toEqual([
        "Files Stored on This Computer",
        "Hard Disk Drives",
        "Devices with Removable Storage",
      ]);
    }
    h.key(s.document.activeElement, "Escape");
  }
  // Shift+F10 with nothing selected opens the same menu.
  list().focus();
  h.key(list(), "F10");
  list().dispatchEvent(
    new s.window.KeyboardEvent("keydown", {
      key: "F10",
      shiftKey: true,
      bubbles: true,
    }),
  );
  expect(shape(menu()).at(-1)).toBe("Properties");
  expect(menu().querySelector("[data-command]")).toBeNull();
});
