// @ts-nocheck -- Real Explorer windows driven through Happy DOM events.
import { afterEach, expect, test } from "bun:test";
import {
  cleanupShells,
  flushShell,
  loadShell,
  login,
  SHOW_EXTENSIONS,
} from "./helpers/shell-harness";

afterEach(cleanupShells);

const settle = async () => {
  await flushShell();
  await flushShell();
};
const dialogText = (s) =>
  [...s.document.querySelectorAll(".xp-dialog")].at(-1)?.textContent || "";
const answer = async (s, id) => {
  [...s.document.querySelectorAll(".xp-dialog")]
    .at(-1)
    .querySelector(`[data-action="${id}"]`)
    .click();
  await settle();
};

async function openDocuments(options) {
  const s = await login(await loadShell(options)),
    fs = s.window.VirtualFS;
  const folder = fs.createFolder(fs.MY_DOCUMENTS, "Browse");
  const nested = fs.createFolder(folder.id, "Nested");
  const note = fs.createFile(folder.id, "note.txt", { content: "note" });
  fs.open(folder.id);
  await flushShell();
  const win = s.document.querySelector(
    '.xp-window[data-game="__my-documents"]',
  );
  const item = (id) =>
    win.querySelector(`.explorer-item[data-node-id="${id}"]`);
  const menu = (name) =>
    win.querySelector(`[data-explorer-menu="${name}"]`).click();
  const command = async (name) => {
    win.querySelector(`[data-explorer-command="${name}"]`).click();
    await settle();
  };
  const subcommand = async (name) => {
    win.querySelector(`[data-explorer-subcommand="${name}"]`).click();
    await settle();
  };
  const action = async (name) => {
    win.querySelector(`[data-explorer-action="${name}"]`).click();
    await settle();
  };
  const address = () => win.querySelector(".explorer-address input");
  return {
    s,
    fs,
    folder,
    nested,
    note,
    win,
    item,
    menu,
    command,
    subcommand,
    action,
    address,
  };
}

// Inline rename: the label becomes an edit box; Enter commits, Escape cancels.
const finishRename = (s, value) => {
  const input = s.document.querySelector(".explorer-rename");
  if (value === null) {
    input.dispatchEvent(
      new s.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    return;
  }
  input.value = value;
  input.dispatchEvent(
    new s.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
  );
};

test("Explorer menus run file, edit, view and go-to commands", async () => {
  const h = await openDocuments({ initialStorage: SHOW_EXTENSIONS }),
    { s, fs } = h;
  h.item(h.note.id).click();
  h.menu("file");
  await h.command("properties-current");
  expect(dialogText(s)).toContain("note.txt Properties");
  await answer(s, "ok");
  h.menu("file");
  h.win
    .querySelector('[data-explorer-command="folder-menu"]')
    .dispatchEvent(new s.window.Event("pointerover", { bubbles: true }));
  expect(
    h.win.querySelector(".explorer-submenu, [data-explorer-submenu-name]"),
  ).toBeDefined();
  await h.command("folder-menu");
  await h.subcommand("properties-current");
  expect(dialogText(s)).toContain("Browse Properties");
  await answer(s, "ok");

  h.item(h.note.id).click();
  h.menu("edit");
  h.win
    .querySelector('[data-explorer-command="cut"]')
    .dispatchEvent(new s.window.Event("pointerover", { bubbles: true }));
  await h.command("cut");
  expect(s.window.FileOperations.getClipboard().mode).toBe("cut");
  h.menu("file");
  await h.command("rename");
  finishRename(s, null);
  await settle();
  expect(fs.getNode(h.note.id).name).toBe("note.txt");
  h.menu("file");
  await h.command("rename");
  finishRename(s, "memo.txt");
  await settle();
  expect(fs.getNode(h.note.id).name).toBe("memo.txt");
  h.item(h.note.id).click();
  h.menu("file");
  await h.command("delete");
  await answer(s, "no");

  h.menu("view");
  await h.command("explorer-bar");
  await h.subcommand("folders-bar");
  expect(
    h.win
      .querySelector('[data-explorer-action="folders"]')
      .getAttribute("aria-pressed"),
  ).toBe("true");
  h.menu("view");
  await h.command("explorer-bar");
  await h.subcommand("search-current");
  expect(
    !!s.document.querySelector('.xp-window[data-game="__search"]'),
  ).toBeTrue();
  h.menu("view");
  await h.command("go-to");
  await h.subcommand("up-one-level");
  expect(h.address().value).toBe("My Documents");
  h.menu("view");
  await h.command("go-to");
  await h.subcommand("my-computer");
  expect(h.address().value).toBe("My Computer");
  h.menu("file");
  await h.command("delete-current");
  expect(dialogText(s)).toContain("Cannot delete My Computer.");
  await answer(s, "ok");
  h.menu("file");
  await h.command("rename-current");
  expect(dialogText(s)).toContain("Cannot rename My Computer.");
  await answer(s, "ok");
  h.menu("file");
  await h.command("close");
  expect(h.win.isConnected).toBeFalse();
});

test("Explorer toolbar, address bar, tree, and task panes navigate folders", async () => {
  const h = await openDocuments(),
    { s, fs } = h;
  await h.action("search");
  await h.action("view");
  h.win.querySelector('[data-explorer-command="thumbnails"]').click();
  await flushShell();
  expect(h.win.querySelector(".explorer-items").dataset.view).toBe(
    "thumbnails",
  );
  h.address().value = "C:\\missing";
  await h.action("go");
  expect(h.address().value).toBe(fs.getPath(h.folder.id));
  h.address().value = fs.getPath(h.note.id);
  h.address().dispatchEvent(new s.window.Event("change"));
  expect(h.address().value).toBe(fs.getPath(h.folder.id));
  h.address().value = "My Computer";
  h.address().dispatchEvent(new s.window.Event("change"));
  expect(h.address().value).toBe("My Computer");
  await h.action("up");
  expect(h.address().value).toBe("Desktop");

  const toggles = [...h.win.querySelectorAll(".explorer-section-toggle")];
  toggles[0].click();
  expect(toggles[0].getAttribute("aria-expanded")).toBe("false");
  toggles[0].click();
  expect(toggles[0].getAttribute("aria-expanded")).toBe("true");
  h.win.querySelector('.explorer-sidebar [data-place="computer"]').click();
  expect(h.address().value).toBe("My Computer");
  h.win.querySelector('.explorer-sidebar [data-place="documents"]').click();
  expect(h.address().value).toBe("My Documents");

  const tree = () => [...h.win.querySelectorAll(".explorer-tree-item")];
  const row = (id) => tree().find((entry) => entry.dataset.nodeId === id);
  row(fs.MY_DOCUMENTS).dispatchEvent(new s.window.MouseEvent("dblclick"));
  row(fs.MY_DOCUMENTS).dispatchEvent(new s.window.MouseEvent("dblclick"));
  row(fs.MY_DOCUMENTS).click();
  row(h.folder.id).click();
  row(h.folder.id).click();
  expect(h.address().value).toBe(fs.getPath(h.folder.id));
  row(h.nested.id).click();
  expect(h.address().value).toBe(fs.getPath(h.nested.id));

  const tasks = h.win.querySelector(".explorer-sidebar .explorer-section-body");
  [...tasks.querySelectorAll("button")]
    .find((button) => button.textContent.includes("Make a new folder"))
    .click();
  await settle();
  expect(fs.findChild(h.nested.id, "New Folder")).toBeTruthy();
  // A folder Windows cannot create shows an error.
  const createFolder = s.window.FileOperations.createFolder;
  s.window.FileOperations.createFolder = () => {
    throw new Error("Storage is full.");
  };
  try {
    [...tasks.querySelectorAll("button")]
      .find((button) => button.textContent.includes("Make a new folder"))
      .click();
    await settle();
    const error = [...s.document.querySelectorAll(".xp-dialog")].at(-1);
    expect(error.textContent).toContain("Storage is full.");
    error.querySelector('[data-action="ok"]').click();
    await settle();
  } finally {
    s.window.FileOperations.createFolder = createFolder;
  }
  h.win
    .querySelector(".explorer-main")
    .dispatchEvent(new s.window.PointerEvent("pointerdown", { bubbles: true }));
  expect(s.document.activeElement).toBe(h.win.querySelector(".explorer-items"));
});

test("Recycle Bin tasks restore and delete selected items", async () => {
  const s = await login(await loadShell()),
    fs = s.window.VirtualFS;
  const files = ["a.txt", "b.txt", "c.txt"].map((name) =>
    fs.createFile(fs.DESKTOP, name),
  );
  files.forEach((file) => fs.remove(file.id));
  await settle();
  s.document
    .querySelector('[data-desktop-id="__recycle-bin"]')
    .dispatchEvent(new s.window.MouseEvent("dblclick", { bubbles: true }));
  await settle();
  const win = s.document.querySelector('.xp-window[data-game="__recycle-bin"]');
  const task = (label) =>
    [
      ...win.querySelectorAll(".explorer-sidebar > section:first-child button"),
    ].find((button) => button.textContent === label);
  const item = (id) =>
    win.querySelector(`.explorer-item[data-node-id="${id}"]`);
  expect(task("Empty the Recycle Bin")).toBeTruthy();
  expect(task("Restore this item")).toBeUndefined();
  item(files[0].id).click();
  task("Restore this item").click();
  await settle();
  expect(fs.getNode(files[0].id).parent).toBe(fs.DESKTOP);
  item(files[1].id).click();
  item(files[2].id).dispatchEvent(
    new s.window.MouseEvent("click", { ctrlKey: true, bubbles: true }),
  );
  expect(task("Restore the selected items")).toBeTruthy();

  const restore = s.window.FileOperations.restore;
  s.window.FileOperations.restore = async () => {
    throw new Error("");
  };
  try {
    task("Restore the selected items").click();
    await settle();
    expect(dialogText(s)).toContain("The file operation failed.");
    await answer(s, "ok");
    s.window.FileOperations.restore = async () => {
      throw new Error("The Desktop is full.");
    };
    win
      .querySelector(".explorer-main")
      .dispatchEvent(
        new s.window.PointerEvent("pointerdown", { bubbles: true }),
      );
    expect(win.querySelectorAll(".explorer-item.selected")).toHaveLength(0);
    task("Restore all items").click();
    await settle();
    expect(dialogText(s)).toContain("Restore files");
    expect(dialogText(s)).toContain("The Desktop is full.");
    await answer(s, "ok");
    expect(fs.getNode(files[2].id).parent).toBe(fs.RECYCLE_BIN);
  } finally {
    s.window.FileOperations.restore = restore;
  }
  task("Restore all items").click();
  await settle();
  expect(fs.getChildren(fs.RECYCLE_BIN)).toHaveLength(0);
  expect(
    win.querySelector(".explorer-sidebar > section:first-child").hidden,
  ).toBeTrue();
});

// Like XP, a restore over an item with the same name asks first. One file
// gets Confirm File Replace with Yes and No, and No leaves it in the bin.
// A folder gets Confirm Folder Replace with Yes, Yes to All, No and Cancel.
test("Restore asks Confirm File Replace and Confirm Folder Replace", async () => {
  const s = await login(await loadShell()),
    fs = s.window.VirtualFS;
  const file = fs.createFile(fs.DESKTOP, "r.txt", { content: "deleted" });
  const folder = fs.createFolder(fs.DESKTOP, "rf");
  fs.remove(file.id);
  fs.remove(folder.id);
  const newer = fs.createFile(fs.DESKTOP, "r.txt", { content: "newer" });
  const newerFolder = fs.createFolder(fs.DESKTOP, "rf");
  await settle();
  s.document
    .querySelector('[data-desktop-id="__recycle-bin"]')
    .dispatchEvent(new s.window.MouseEvent("dblclick", { bubbles: true }));
  await settle();
  const win = s.document.querySelector('.xp-window[data-game="__recycle-bin"]');
  const task = (label) =>
    [
      ...win.querySelectorAll(".explorer-sidebar > section:first-child button"),
    ].find((button) => button.textContent === label);
  const question = () => [...s.document.querySelectorAll(".xp-dialog")].at(-1);
  const buttons = () =>
    [...question().querySelectorAll("button[data-action]")].map(
      (button) => button.textContent,
    );
  win.querySelector(`.explorer-item[data-node-id="${file.id}"]`).click();
  task("Restore this item").click();
  await settle();
  expect(question().querySelector(".title-text").textContent).toBe(
    "Confirm File Replace",
  );
  expect(buttons()).toEqual(["Yes", "No"]);
  await answer(s, "no");
  expect(fs.getNode(file.id).parent).toBe(fs.RECYCLE_BIN);
  expect(fs.getNode(newer.id).content).toBe("newer");
  task("Restore this item").click();
  await settle();
  await answer(s, "yes");
  expect(fs.getNode(newer.id)).toBeNull();
  expect(fs.findChild(fs.DESKTOP, "r.txt").content).toBe("deleted");
  win.querySelector(`.explorer-item[data-node-id="${folder.id}"]`).click();
  task("Restore this item").click();
  await settle();
  expect(question().querySelector(".title-text").textContent).toBe(
    "Confirm Folder Replace",
  );
  expect(dialogText(s)).toContain(
    "they will be replaced.  Do you still want to move or copy the folder?",
  );
  expect(buttons()).toEqual(["Yes", "Yes to All", "No", "Cancel"]);
  await answer(s, "cancel");
  expect(fs.getNode(folder.id).parent).toBe(fs.RECYCLE_BIN);
  expect(fs.getNode(newerFolder.id).parent).toBe(fs.DESKTOP);
});

test("Explorer context menus handle declined and failing commands and keyboard use", async () => {
  const h = await openDocuments(),
    { s, fs } = h;
  const context = (id) => {
    h.item(id).dispatchEvent(
      new s.window.MouseEvent("contextmenu", { bubbles: true }),
    );
    return h.win.querySelector(".explorer-context-menu");
  };
  let menu = context(h.note.id);
  const press = (key) =>
    menu.dispatchEvent(
      new s.window.KeyboardEvent("keydown", { key, bubbles: true }),
    );
  press("a");
  press("Enter");
  await settle();
  expect(menu.isConnected).toBeFalse();

  menu = context(h.note.id);
  menu.querySelector('[data-command="rename"]').click();
  await settle();
  finishRename(s, null);
  expect(fs.getNode(h.note.id).name).toBe("note.txt");
  menu = context(h.note.id);
  menu.dispatchEvent(
    new s.window.PointerEvent("pointerdown", { bubbles: true }),
  );
  expect(menu.isConnected).toBeTrue();
  menu.querySelector('[data-command="open"]').click();
  await settle();

  fs.remove(h.note.id);
  fs.open(fs.RECYCLE_BIN);
  await settle();
  const bin = h.win;
  const binItem = bin.querySelector(
    `.explorer-item[data-node-id="${h.note.id}"]`,
  );
  binItem.dispatchEvent(
    new s.window.MouseEvent("contextmenu", { bubbles: true }),
  );
  bin
    .querySelector('.explorer-context-menu [data-command="permanent"]')
    .click();
  await answer(s, "no");
  expect(fs.getNode(h.note.id)).toBeTruthy();
  const restore = s.window.FileOperations.restore;
  s.window.FileOperations.restore = async () => {
    throw new Error("");
  };
  try {
    binItem.dispatchEvent(
      new s.window.MouseEvent("contextmenu", { bubbles: true }),
    );
    bin
      .querySelector('.explorer-context-menu [data-command="restore"]')
      .click();
    await settle();
    expect(dialogText(s)).toContain("The file operation failed.");
  } finally {
    s.window.FileOperations.restore = restore;
  }
});

test("Explorer shows game icons, descriptions, and survives failing file handlers", async () => {
  const installed = {
    "flashpoint:iconless": {
      title: "Iconless",
      type: "swf",
      installed: true,
      url: "https://xp.example/iconless.swf",
    },
  };
  const h = await openDocuments({
    gameLibraryManager: {
      subscribe: () => () => {},
      initialize: async () => installed,
      getRecord: () => null,
    },
  });
  const { s, fs } = h;
  const withIcon = fs.createFile(h.folder.id, "Bike.game", {
    app: "bike-mania",
  });
  const iconless = fs.createFile(h.folder.id, "Iconless.game", {
    app: "flashpoint:iconless",
  });
  const plain = fs.createFile(h.folder.id, "README");
  fs.registerFileType(".boom", () => {
    throw new Error("handler failed");
  });
  const boom = fs.createFile(h.folder.id, "fail.boom");
  await settle();
  expect(h.item(withIcon.id).querySelector("img")).toBeTruthy();
  expect(
    h.item(iconless.id).querySelector(".explorer-item-emoji"),
  ).toBeTruthy();
  expect(h.item(withIcon.id).textContent).toContain("Game");
  expect(h.item(plain.id).querySelector("small").textContent).toBe("File");
  // A file that fails to open shows an error, like the context menu.
  h.item(boom.id).dispatchEvent(new s.window.MouseEvent("dblclick"));
  await settle();
  expect(dialogText(s)).toContain("handler failed");
});

test("Explorer returns to My Computer when its folder is deleted and opens Recycle Bin shortcuts", async () => {
  const h = await openDocuments(),
    { s, fs } = h;
  await fs.destroy(h.folder.id);
  await settle();
  expect(h.address().value).toBe("My Computer");
  const shortcut = fs.createFile(fs.DESKTOP, "Shortcut to Recycle Bin.game", {
    app: "__recycle-bin",
  });
  fs.open(shortcut.id);
  await settle();
  expect(
    !!s.document.querySelector('.xp-window[data-game="__recycle-bin"]'),
  ).toBeTrue();
  const unknown = fs.createFile(fs.DESKTOP, "Unknown.game", {
    app: "missing-game",
  });
  fs.open(unknown.id);
});

test("Explorer rename shortcuts keep names on cancel and report failures", async () => {
  const h = await openDocuments(),
    { s, fs } = h;
  const item = h.item(h.note.id);
  item.dispatchEvent(
    new s.window.KeyboardEvent("keydown", { key: "F2", bubbles: true }),
  );
  await settle();
  finishRename(s, null);
  expect(fs.getNode(h.note.id).name).toBe("note.txt");
  const rename = s.window.FileOperations.rename;
  s.window.FileOperations.rename = async () => {
    throw new Error("");
  };
  try {
    h.item(h.note.id).dispatchEvent(
      new s.window.KeyboardEvent("keydown", { key: "F2", bubbles: true }),
    );
    finishRename(s, "other.txt");
    await settle();
  } finally {
    s.window.FileOperations.rename = rename;
  }
  expect(dialogText(s)).toContain("The file operation failed.");
});

test("Search lists games without desktop shortcuts and opens them", async () => {
  const s = await login(await loadShell()),
    fs = s.window.VirtualFS;
  fs.findByApp("bike-mania").forEach((node) => fs.destroy(node.id));
  s.document.getElementById("start-button").click();
  s.document.querySelector('[data-start-action="search"]').click();
  const win = s.document.querySelector('.xp-window[data-game="__search"]');
  win.querySelector("[data-search-kind]").click();
  win.querySelector("#search-filename").value = "Bike Mania";
  win.querySelector("#search-type").value = "games";
  win.querySelector("#search-type").dispatchEvent(new s.window.Event("change"));
  const result = [...win.querySelector(".search-results-list").children].find(
    (item) => item.textContent === "Bike ManiaGame",
  );
  expect(result).toBeTruthy();
  s.window.RufflePlayer = {
    newest: () => ({
      createPlayer: () => {
        const player = s.document.createElement("ruffle-player");
        player.load = () => {};
        return player;
      },
    }),
  };
  result.dispatchEvent(new s.window.MouseEvent("dblclick"));
  await settle();
  expect(
    !!s.document.querySelector('.xp-window[data-game="bike-mania"]'),
  ).toBeTrue();
});

test("Explorer shows current folder properties and goes up from My Computer to the Desktop", async () => {
  const h = await openDocuments(),
    { s, fs } = h;
  h.menu("file");
  await h.command("properties-current");
  expect(dialogText(s)).toContain("Browse Properties");
  await answer(s, "ok");

  h.win.querySelector('.explorer-sidebar [data-place="computer"]').click();
  h.menu("view");
  await h.command("go-to");
  await h.subcommand("up-one-level");
  expect(h.address().value).toBe("Desktop");
  await h.action("up");
  expect(h.address().value).toBe(fs.getPath(fs.USER_PROFILE));
});

test("Explorer reports failing menu commands with their message or a default", async () => {
  const h = await openDocuments(),
    { s } = h;
  const copy = s.window.FileOperations.copy;
  try {
    for (const [message, expected] of [
      ["Clipboard is locked.", "Clipboard is locked."],
      ["", "The file operation failed."],
    ]) {
      s.window.FileOperations.copy = () => {
        throw new Error(message);
      };
      h.item(h.note.id).click();
      h.menu("edit");
      await h.command("copy");
      expect(dialogText(s)).toContain(expected);
      await answer(s, "ok");
      // The same command from the item's shortcut menu.
      h.item(h.note.id).dispatchEvent(
        new s.window.MouseEvent("contextmenu", { bubbles: true }),
      );
      h.win
        .querySelector('.explorer-context-menu [data-command="copy"]')
        .click();
      await settle();
      expect(dialogText(s)).toContain(expected);
      await answer(s, "ok");
    }
  } finally {
    s.window.FileOperations.copy = copy;
  }
});

test("Explorer menus keep submenus open over separators and ignore unknown access keys", async () => {
  const h = await openDocuments(),
    { s } = h;
  h.menu("view");
  h.win
    .querySelector('[data-explorer-command="go-to"]')
    .dispatchEvent(new s.window.Event("pointerover", { bubbles: true }));
  const submenu = h.win.querySelector("[data-explorer-submenu-name]");
  expect(submenu.hidden).toBeFalse();
  const menu = h.win.querySelector("[data-explorer-menu-name]");
  menu
    .querySelector(":scope > :not(button)")
    .dispatchEvent(new s.window.Event("pointerover", { bubbles: true }));
  expect(submenu.hidden).toBeFalse();
  menu
    .querySelector(
      '[data-explorer-command="refresh"], .game-menu-item:not(.has-submenu)',
    )
    .dispatchEvent(new s.window.Event("pointerover", { bubbles: true }));
  expect(submenu.hidden).toBeTrue();

  menu.hidden = true;
  h.win.querySelector(".explorer-address input").dispatchEvent(
    new s.window.KeyboardEvent("keydown", {
      key: "q",
      altKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
  expect(menu.hidden).toBeTrue();
});

test("pressing an Explorer item keeps focus off the item list", async () => {
  const h = await openDocuments(),
    { s } = h;
  const items = h.win.querySelector(".explorer-items");
  const item = h.item(h.note.id);
  item.focus();
  item.dispatchEvent(
    new s.window.PointerEvent("pointerdown", { bubbles: true }),
  );
  expect(s.document.activeElement).not.toBe(items);
});

test("Explorer Back and Forward skip history entries that were deleted", async () => {
  const h = await openDocuments(),
    { fs } = h;
  const other = fs.createFolder(fs.MY_DOCUMENTS, "Other");
  h.item(h.nested.id).dispatchEvent(new h.s.window.MouseEvent("dblclick"));
  await h.action("back");
  expect(h.address().value).toBe(fs.getPath(h.folder.id));
  // With no later folder left, Forward is disabled.
  const forward = h.win.querySelector('[data-explorer-action="forward"]');
  expect(forward.disabled).toBeFalse();
  fs.destroy(h.nested.id);
  await settle();
  expect(forward.disabled).toBeTrue();
  // A click that still gets through does nothing.
  forward.disabled = false;
  await h.action("forward");
  expect(h.address().value).toBe(fs.getPath(h.folder.id));

  // Like XP, the first folder opens with Back off, so the history gets
  // My Documents from the address bar.
  for (const id of [fs.MY_DOCUMENTS, h.folder.id, other.id]) {
    h.address().value = fs.getPath(id);
    await h.action("go");
  }
  // A folder in the Recycle Bin counts as deleted too. One Back click
  // skips it.
  fs.remove(h.folder.id);
  await settle();
  expect(h.address().value).toBe(fs.getPath(other.id));
  await h.action("back");
  expect(h.address().value).toBe("My Documents");
  expect(
    h.win.querySelector('[data-explorer-action="back"]').disabled,
  ).toBeTrue();
  // Forward skips the deleted folder the same way, and keeps the history.
  await h.action("forward");
  expect(h.address().value).toBe(fs.getPath(other.id));
  // Back also skips the folder that is already open.
  fs.restore(h.folder.id);
  await settle();
  for (const id of [h.folder.id, other.id]) {
    h.address().value = fs.getPath(id);
    await h.action("go");
  }
  fs.remove(h.folder.id);
  await settle();
  await h.action("back");
  expect(h.address().value).toBe("My Documents");
  // The address bar does not open a folder in the Recycle Bin.
  h.address().value = `Recycle Bin\\${fs.getNode(h.folder.id).name}`;
  await h.action("go");
  expect(h.address().value).toBe(fs.getPath(fs.MY_DOCUMENTS));
});

// In the XP VM, the Address bar takes a name in the open folder and ".."
// for the folder above it, step by step: "nope\.." fails. "." fails, and
// XP then takes it as a web address. A full path counts "." and ".." by
// its text, so "C:\nope\..\WINDOWS" works.
test("the Address bar takes names and .. from the open folder, like XP", async () => {
  const h = await openDocuments();
  const { s, fs } = h;
  const go = async (text, how = "go") => {
    h.address().value = text;
    if (how === "go") await h.action("go");
    else {
      h.address().dispatchEvent(new s.window.Event("change"));
      await settle();
    }
    return h.address().value;
  };
  const browse = fs.getPath(h.folder.id);
  const nested = fs.getPath(h.nested.id);
  for (const how of ["go", "change"]) {
    expect(await go(browse, how)).toBe(browse);
    expect(await go("Nested", how)).toBe(nested);
    expect(await go("..", how)).toBe(browse);
    expect(await go("Nested\\..\\Nested\\", how)).toBe(nested);
    expect(await go("..\\.", how)).toBe(nested);
    expect(await go(".", how)).toBe(nested);
    expect(await go("nope\\..", how)).toBe(nested);
    expect(await go("..\\note.txt", how)).toBe(nested);
    expect(await go(`${browse}\\nope\\..\\.`, how)).toBe(browse);
    expect(await go("  ", how)).toBe(browse);
  }
});

// In the XP VM, "\WINDOWS" in the Address bar of C:\Documents and
// Settings opens C:\WINDOWS: a "\" at the start is the top of the drive of
// the open folder. "/WINDOWS" and "\\WINDOWS" are no folder: XP takes them
// as a web or network address.
test("the Address bar starts a path with \\ at the top of the drive, like XP", async () => {
  const h = await openDocuments();
  const { s, fs } = h;
  const go = async (text, how) => {
    h.address().value = text;
    if (how === "go") await h.action("go");
    else {
      h.address().dispatchEvent(new s.window.Event("change"));
      await settle();
    }
    return h.address().value;
  };
  const top = fs.createFolder(fs.DRIVE_C, "Top");
  const onD = fs.createFolder(fs.DRIVE_D, "Data");
  fs.createFolder(onD.id, "Top");
  const profile = fs.getPath(fs.USER_PROFILE);
  const settings = fs.getPath(fs.getNode(fs.USER_PROFILE).parent);
  // A folder with the same name in the open folder is not the one.
  fs.createFolder(fs.getNode(fs.USER_PROFILE).parent, "Top");
  for (const how of ["go", "change"]) {
    expect(await go(settings, how)).toBe(settings);
    expect(await go("\\Top", how)).toBe(fs.getPath(top.id));
    expect(await go(settings, how)).toBe(settings);
    expect(await go(profile.slice(2), how)).toBe(profile);
    expect(await go("\\", how)).toBe("C:\\");
    expect(await go(fs.getPath(onD.id), how)).toBe("D:\\Data");
    expect(await go("\\Data\\Top", how)).toBe("D:\\Data\\Top");
    expect(await go("/Data", how)).toBe("D:\\Data\\Top");
    expect(await go("\\\\Data", how)).toBe("D:\\Data\\Top");
    // My Computer is on no drive. It has the drive of Windows.
    expect(await go("My Computer", how)).toBe("My Computer");
    expect(await go("\\Top", how)).toBe(fs.getPath(top.id));
  }
});

test("Explorer items support Ctrl multi-select and drag only what is selected", async () => {
  const h = await openDocuments(),
    { s } = h;
  h.item(h.note.id).click();
  h.item(h.nested.id).dispatchEvent(
    new s.window.MouseEvent("click", { bubbles: true, ctrlKey: true }),
  );
  const selected = () =>
    [...h.win.querySelectorAll(".explorer-item.selected")].map(
      (item) => item.dataset.nodeId,
    );
  expect(selected().sort()).toEqual([h.note.id, h.nested.id].sort());
  const drag = (item) => {
    const data = new Map();
    const event = new s.window.Event("dragstart", { bubbles: true });
    Object.defineProperty(event, "dataTransfer", {
      value: { setData: (type, value) => data.set(type, value) },
    });
    item.dispatchEvent(event);
    return JSON.parse(data.get("application/x-astro-vfs-ids"));
  };
  expect(drag(h.item(h.note.id)).sort()).toEqual(
    [h.note.id, h.nested.id].sort(),
  );
  h.item(h.note.id).click();
  expect(drag(h.item(h.nested.id))).toEqual([h.nested.id]);
});

test("Explorer lists folders before files and closes menus when clicking elsewhere", async () => {
  const h = await openDocuments(),
    { s, fs } = h;
  fs.createFile(h.folder.id, "a-first.txt");
  fs.createFolder(h.folder.id, "Zeta");
  await settle();
  expect(
    [...h.win.querySelectorAll(".explorer-item")].map(
      (item) => item.dataset.nodeId && fs.getNode(item.dataset.nodeId).name,
    ),
  ).toEqual(["Nested", "Zeta", "a-first.txt", "note.txt"]);

  h.item(h.note.id).dispatchEvent(
    new s.window.MouseEvent("contextmenu", { bubbles: true }),
  );
  const context = h.win.querySelector(".explorer-context-menu");
  context.click();
  await settle();
  expect(context.isConnected).toBeTrue();

  h.menu("file");
  const button = h.win.querySelector('[data-explorer-menu="file"]');
  expect(button.getAttribute("aria-expanded")).toBe("true");
  s.document
    .getElementById("desktop")
    .dispatchEvent(new s.window.PointerEvent("pointerdown", { bubbles: true }));
  expect(button.getAttribute("aria-expanded")).toBe("false");
  expect(h.win.querySelector(".explorer-menu").hidden).toBeTrue();
});
