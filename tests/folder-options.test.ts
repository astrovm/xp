// @ts-nocheck -- Happy DOM supplies browser events and elements.
import { afterEach, expect, spyOn, test } from "bun:test";
import {
  cleanupShells,
  clickStartAction,
  flushShell,
  loadShell,
  login,
  SHOW_EXTENSIONS,
} from "./helpers/shell-harness";

afterEach(cleanupShells);

const settle = async () => {
  for (let i = 0; i < 5; i += 1) await flushShell();
};

async function openFolder(options) {
  const s = await login(await loadShell(options));
  const fs = s.window.VirtualFS;
  const folder = fs.createFolder(fs.MY_DOCUMENTS, "Names");
  const note = fs.createFile(folder.id, "note.txt", { content: "hi" });
  const odd = fs.createFile(folder.id, "data.xyz", { content: "" });
  const picture = fs.createFile(folder.id, "Sunset.JPG", { content: "" });
  const dotted = fs.createFolder(folder.id, "v1.txt");
  const game = fs.createFile(folder.id, "Bike.game", { app: "bike-mania" });
  const desktopNote = fs.createFile(fs.DESKTOP, "todo.txt", { content: "" });
  fs.open(folder.id);
  await settle();
  const win = s.document.querySelector(
    '.xp-window[data-game="__my-documents"]',
  );
  const item = (id) =>
    win.querySelector(`.explorer-item[data-node-id="${id}"]`);
  const label = (id) => item(id).querySelector("b").textContent;
  const desktopLabel = (id) =>
    s.document.querySelector(
      `.desktop-icon[data-desktop-id="${id}"] .icon-label`,
    ).textContent;
  const key = (target, name) =>
    target.dispatchEvent(
      new s.window.KeyboardEvent("keydown", {
        key: name,
        bubbles: true,
        cancelable: true,
      }),
    );
  const dialog = () => s.document.querySelector(".folder-options-dialog");
  return {
    s,
    fs,
    folder,
    note,
    odd,
    picture,
    dotted,
    game,
    desktopNote,
    win,
    item,
    label,
    desktopLabel,
    key,
    dialog,
  };
}

test("Explorer and the desktop hide the extensions of known file types by default, like XP", async () => {
  const h = await openFolder();
  // A type with a program hides its extension, in any case. A type
  // without one, a folder and a name that is all extension show all of it.
  expect(h.label(h.note.id)).toBe("note");
  expect(h.label(h.picture.id)).toBe("Sunset");
  expect(h.label(h.odd.id)).toBe("data.xyz");
  expect(h.label(h.dotted.id)).toBe("v1.txt");
  // A ".game" file is a shortcut, so it never shows its extension.
  expect(h.label(h.game.id)).toBe("Bike");
  expect(h.desktopLabel(h.desktopNote.id)).toBe("todo");
  const hidden = h.fs.createFile(h.folder.id, ".txt", { content: "" });
  await settle();
  expect(h.label(hidden.id)).toBe(".txt");
  // Like XP, the tooltip never shows a hidden extension.
  expect(h.item(h.note.id).title).toBe("note");
  expect(h.item(h.odd.id).title).toBe("data.xyz");
  expect(h.s.window.XPDialogs.displayName(h.note)).toBe("note");
});

test("a rename box hides the known extension and the new name keeps it, like XP", async () => {
  const h = await openFolder();
  const { s, fs } = h;
  const rename = async (id, text) => {
    h.item(id).click();
    h.key(h.item(id), "F2");
    const input = h.win.querySelector(".explorer-rename");
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(input.value.length);
    const shown = input.value;
    input.value = text;
    h.key(input, "Enter");
    await settle();
    return shown;
  };
  expect(await rename(h.note.id, "memo")).toBe("note");
  expect(fs.getNode(h.note.id).name).toBe("memo.txt");
  // A typed extension is part of the name, so no question shows.
  expect(await rename(h.note.id, "memo.doc")).toBe("memo");
  expect(s.document.querySelector(".xp-dialog")).toBeNull();
  expect(fs.getNode(h.note.id).name).toBe("memo.doc.txt");
  // A type without a program shows its extension in the box.
  expect(await rename(h.odd.id, "data.bin")).toBe("data.xyz");
  expect(fs.getNode(h.odd.id).name).toBe("data.bin");
  // An empty name keeps the old one.
  expect(await rename(h.picture.id, "  ")).toBe("Sunset");
  expect(fs.getNode(h.picture.id).name).toBe("Sunset.JPG");

  // The desktop's box does the same.
  const icon = s.document.querySelector(
    `.desktop-icon[data-desktop-id="${h.desktopNote.id}"]`,
  );
  icon.dispatchEvent(
    new s.window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
  );
  s.document
    .querySelector('#desktop-context-menu [data-action="rename"]')
    .click();
  await settle();
  const box = s.document.querySelector(".desktop-rename");
  expect(box.value).toBe("todo");
  box.value = "done";
  h.key(box, "Enter");
  await settle();
  expect(fs.getNode(h.desktopNote.id).name).toBe("done.txt");
  expect(h.desktopLabel(h.desktopNote.id)).toBe("done");
});

test("the delete question and Notepad's title use the shown name, like XP", async () => {
  const h = await openFolder();
  h.item(h.note.id).click();
  h.key(h.item(h.note.id), "Delete");
  await settle();
  expect(
    [...h.s.document.querySelectorAll(".xp-dialog")].at(-1).textContent,
  ).toContain("Are you sure you want to send 'note' to the Recycle Bin?");
  h.s.document.querySelector('.xp-dialog [data-action="no"]').click();
  await settle();
  h.fs.launch(h.note.id);
  await settle();
  const notepad = h.s.document
    .querySelector(".notepad-window")
    .closest(".xp-window");
  expect(notepad.querySelector(".title-text").textContent).toBe(
    "note - Notepad",
  );
});

test("Tools → Folder Options → View turns the setting off and on, like XP", async () => {
  const h = await openFolder();
  const { s } = h;
  h.win.querySelector('[data-explorer-menu="tools"]').click();
  const entries = [
    ...h.win.querySelectorAll(".explorer-menu [data-explorer-command]"),
  ];
  expect(entries.map((entry) => entry.textContent)).toEqual([
    "Folder Options...",
  ]);
  entries[0].click();
  await settle();
  const dialog = h.dialog();
  expect(dialog.querySelector(".title-text").textContent).toBe(
    "Folder Options",
  );
  expect(
    [...dialog.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent),
  ).toEqual(["View"]);
  const box = dialog.querySelector('[data-folder-option="hide-extensions"]');
  expect(box.closest("label").textContent).toBe(
    "Hide extensions for known file types",
  );
  expect(box.checked).toBeTrue();
  expect(s.document.activeElement).toBe(box);
  const apply = dialog.querySelector('[data-action="apply"]');
  expect(apply.disabled).toBeTrue();

  // Apply shows the extensions at once in Explorer and on the desktop.
  box.click();
  expect(apply.disabled).toBeFalse();
  expect(h.label(h.note.id)).toBe("note");
  // A click on a button gives it the keys in Chrome.
  apply.focus();
  apply.click();
  await settle();
  expect(apply.disabled).toBeTrue();
  expect(h.label(h.note.id)).toBe("note.txt");
  expect(h.label(h.game.id)).toBe("Bike");
  expect(h.desktopLabel(h.desktopNote.id)).toBe("todo.txt");
  expect(s.window.localStorage.getItem("hideKnownExtensions")).toBe("false");

  // Chrome blurs the Apply button that disables itself, with no new owner
  // for the keys. Happy DOM blurs no disabled button, so the test does it.
  // The dialog keeps the keys, on its default button, and stays active.
  apply.disabled = false;
  apply.blur();
  apply.disabled = true;
  apply.dispatchEvent(
    new s.window.FocusEvent("focusout", { bubbles: true, relatedTarget: null }),
  );
  await settle();
  expect(
    s.document.activeElement === dialog.querySelector('[data-action="ok"]'),
  ).toBeTrue();
  expect(dialog.classList.contains("active")).toBeTrue();

  // Opening it again brings the same dialog to the top.
  h.win.querySelector('[data-explorer-menu="tools"]').click();
  h.win.querySelector('[data-explorer-command="folder-options"]').click();
  await settle();
  expect(s.document.querySelectorAll(".folder-options-dialog")).toHaveLength(1);

  // Restore Defaults checks the box, and only OK or Apply saves it.
  dialog.querySelector(".folder-options-restore").click();
  expect(box.checked).toBeTrue();
  expect(apply.disabled).toBeFalse();
  expect(h.label(h.note.id)).toBe("note.txt");
  dialog.querySelector('[data-action="ok"]').click();
  await settle();
  expect(h.dialog()).toBeNull();
  expect(h.label(h.note.id)).toBe("note");
  expect(s.window.localStorage.getItem("hideKnownExtensions")).toBe("true");

  // Cancel keeps the setting.
  h.win.querySelector('[data-explorer-menu="tools"]').click();
  h.win.querySelector('[data-explorer-command="folder-options"]').click();
  await settle();
  h.dialog().querySelector('[data-folder-option="hide-extensions"]').click();
  h.dialog().querySelector('[data-action="cancel"]').click();
  await settle();
  expect(h.label(h.note.id)).toBe("note");
  // OK with no change saves nothing.
  h.win.querySelector('[data-explorer-menu="tools"]').click();
  h.win.querySelector('[data-explorer-command="folder-options"]').click();
  await settle();
  s.window.localStorage.removeItem("hideKnownExtensions");
  h.dialog().querySelector('[data-action="ok"]').click();
  await settle();
  expect(s.window.localStorage.getItem("hideKnownExtensions")).toBeNull();
});

test("the saved setting lasts, and Control Panel opens Folder Options too", async () => {
  const h = await openFolder({ initialStorage: SHOW_EXTENSIONS });
  expect(h.label(h.note.id)).toBe("note.txt");
  expect(h.desktopLabel(h.desktopNote.id)).toBe("todo.txt");
  clickStartAction(h.s, "controlPanel");
  await settle();
  const panel = h.s.document.querySelector(
    '.xp-window[data-game="__control-panel"]',
  );
  panel.querySelector('[data-control-panel-action="classic"]').click();
  panel
    .querySelector('[data-control-panel-action="folder-options"]')
    .dispatchEvent(new h.s.window.MouseEvent("dblclick", { bubbles: true }));
  await settle();
  const box = h
    .dialog()
    .querySelector('[data-folder-option="hide-extensions"]');
  expect(box.checked).toBeFalse();
});

test("with blocked storage, names hide like a new XP and Apply works until a reload", async () => {
  const s = await loadShell();
  const realStorage = s.window.localStorage;
  const blocked = (key) => {
    if (key === "hideKnownExtensions") throw new Error("blocked");
  };
  Object.defineProperty(s.window, "localStorage", {
    configurable: true,
    value: {
      getItem: (key) => (blocked(key), realStorage.getItem(key)),
      removeItem: (key) => realStorage.removeItem(key),
      setItem: (key, value) => (blocked(key), realStorage.setItem(key, value)),
    },
  });
  try {
    await login(s);
    const fs = s.window.VirtualFS;
    const note = fs.createFile(fs.DESKTOP, "todo.txt", { content: "" });
    await settle();
    const label = () =>
      s.document.querySelector(
        `.desktop-icon[data-desktop-id="${note.id}"] .icon-label`,
      ).textContent;
    expect(label()).toBe("todo");
    s.window.XPDialogs.setHideKnownExtensions(false);
    await settle();
    expect(label()).toBe("todo.txt");
    expect(s.window.XPDialogs.hidesKnownExtensions()).toBeFalse();
  } finally {
    Object.defineProperty(s.window, "localStorage", {
      configurable: true,
      value: realStorage,
    });
  }
});

test("Reset deletes the setting, and names hide again like a new XP", async () => {
  const h = await openFolder({ initialStorage: SHOW_EXTENSIONS });
  const { s } = h;
  expect(h.desktopLabel(h.desktopNote.id)).toBe("todo.txt");
  const reload = spyOn(s.window.location, "reload").mockImplementation(
    () => {},
  );
  try {
    s.document
      .querySelector('[data-desktop-id="__astro-settings"]')
      .dispatchEvent(new s.window.MouseEvent("dblclick"));
    await settle();
    s.document
      .querySelector(
        '.xp-window[data-game="__astro-settings"] [data-project-action="reset"]',
      )
      .click();
    await settle();
    const question = [...s.document.querySelectorAll(".xp-dialog")].at(-1);
    expect(question.querySelector(".dlg-text").textContent).toStartWith(
      "Delete your files and settings?",
    );
    question.querySelector('[data-action="yes"]').click();
    await settle();
    expect(reload).toHaveBeenCalled();
  } finally {
    reload.mockRestore();
  }
  expect(s.window.localStorage.getItem("hideKnownExtensions")).toBeNull();
  // The copy that the page kept is gone too.
  expect(s.window.XPDialogs.hidesKnownExtensions()).toBeTrue();
  const todo = s.window.VirtualFS.createFile(
    s.window.VirtualFS.DESKTOP,
    "todo.txt",
    {
      content: "",
    },
  );
  await settle();
  expect(h.desktopLabel(todo.id)).toBe("todo");
});

// The title and the name box of Properties show the shown name. ReactOS
// item_prop.cpp asks for the title with SHGDN_INFOLDER; Windows shows the
// name box without a hidden extension too. Not checked in the XP VM.
test("Properties names the file without a hidden extension, in the title and the name box", async () => {
  for (const [initialStorage, shown] of [
    [{}, "report"],
    [SHOW_EXTENSIONS, "report.txt"],
  ]) {
    const s = await login(await loadShell({ initialStorage }));
    const fs = s.window.VirtualFS;
    const file = fs.createFile(fs.MY_DOCUMENTS, "report.txt", {
      content: "",
    });
    const closed = s.window.XPDialogs.properties(file.id);
    await flushShell();
    const dialog = [...s.document.querySelectorAll(".xp-dialog")].at(-1);
    expect(dialog.querySelector(".title-text").textContent).toBe(
      `${shown} Properties`,
    );
    expect(dialog.querySelector(".dlg-props-name").textContent).toBe(shown);
    expect(dialog.textContent).toContain("Text Document");
    dialog.querySelector('[data-action="ok"]').click();
    await closed;
  }
});
