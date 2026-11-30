// @ts-nocheck -- Modeless dialogs, such as Run, among the windows, like XP.
import { afterEach, expect, test } from "bun:test";
import {
  cleanupShells,
  clickStartAction,
  flushShell,
  loadShell,
  login,
} from "./helpers/shell-harness";

afterEach(cleanupShells);

const settle = async () => {
  for (let index = 0; index < 4; index += 1) await flushShell();
};
const key = (s, target, name, init = {}) => {
  const event = new s.window.KeyboardEvent("keydown", {
    key: name,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
};
const openRun = async (s) => {
  clickStartAction(s, "run");
  await settle();
  return s.document.querySelector(".run-dialog");
};
const openProperties = async (s) => {
  s.document.querySelector("#taskbar").dispatchEvent(
    new s.window.MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    }),
  );
  s.document.querySelector('[data-taskbar-action="properties"]').click();
  await settle();
  return s.document.querySelector(".taskbar-properties-dialog");
};
const openNotepad = async (s) => {
  clickStartAction(s, "run");
  await settle();
  const run = s.document.querySelector(".run-dialog");
  run.querySelector(".run-dialog .shell-dialog-input").value = "notepad";
  run.querySelector('[data-action="run"]').click();
  await settle();
  return s.document.querySelector('.xp-window[data-game="__notepad"]');
};
const layer = (element) => Number(element.style.zIndex);
const overlayOf = (dialog) => dialog.parentElement;

test("each of two modeless dialogs gets only its own keys", async () => {
  const s = await login(await loadShell());
  const run = await openRun(s);
  const properties = await openProperties(s);
  expect(s.document.querySelectorAll(".xp-dialog").length).toBe(2);
  // Escape in Run closes Run, although Properties opened after it.
  key(s, run.querySelector(".run-dialog .shell-dialog-input"), "Escape");
  expect(run.isConnected).toBeFalse();
  expect(properties.isConnected).toBeTrue();
  key(s, properties.querySelector("button"), "Escape");
  expect(properties.isConnected).toBeFalse();
});

test("Run and Properties open once, and opening them again brings them up", async () => {
  const s = await login(await loadShell());
  const run = await openRun(s);
  run.querySelector(".run-dialog .shell-dialog-input").value = "typed";
  const properties = await openProperties(s);
  expect(properties.classList.contains("active")).toBeTrue();
  expect(await openRun(s)).toBe(run);
  expect(s.document.querySelectorAll(".run-dialog").length).toBe(1);
  expect(run.querySelector(".run-dialog .shell-dialog-input").value).toBe(
    "typed",
  );
  expect(run.classList.contains("active")).toBeTrue();
  expect(properties.classList.contains("active")).toBeFalse();
  expect(layer(overlayOf(run))).toBeGreaterThan(layer(overlayOf(properties)));
  await openProperties(s);
  expect(s.document.querySelectorAll(".taskbar-properties-dialog").length).toBe(
    1,
  );
  expect(layer(overlayOf(properties))).toBeGreaterThan(layer(overlayOf(run)));
  expect(properties.classList.contains("active")).toBeTrue();
  expect(run.classList.contains("active")).toBeFalse();
});

test("Run and Create New Task give their Open boxes different ids", async () => {
  const s = await login(await loadShell());
  const run = await openRun(s);
  s.document.dispatchEvent(
    new s.window.KeyboardEvent("keydown", {
      key: "Escape",
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
  await settle();
  const manager = s.document.querySelector(
    '.xp-window[data-game="__task-manager"]',
  );
  manager.querySelector(".tm-new-task").click();
  await settle();
  const boxes = [
    ...s.document.querySelectorAll(".run-dialog .shell-dialog-input"),
  ];
  expect(boxes.length).toBe(2);
  expect(new Set(boxes.map((box) => box.id)).size).toBe(2);
  const lists = boxes.map((box) => box.getAttribute("list"));
  expect(new Set(lists).size).toBe(2);
  boxes.forEach((box, index) =>
    expect(s.document.getElementById(lists[index]).tagName).toBe("DATALIST"),
  );
  expect(run.isConnected).toBeTrue();
  // Create New Task runs its command and closes. Run stays open.
  boxes[1].value = "notepad";
  boxes[1].closest(".run-dialog").querySelector('[data-action="run"]').click();
  await settle();
  expect(s.document.querySelectorAll(".run-dialog").length).toBe(1);
  expect(
    !!s.document.querySelector('.xp-window[data-game="__notepad"]'),
  ).toBeTrue();
  expect(run.isConnected).toBeTrue();
});

// Like XP's owned windows, a modeless dialog of a program, such as the
// Statistics Box of Calculator, comes up with its window.
test("a program's modeless dialog comes up with its window", async () => {
  const s = await login(
    await loadShell({
      initialStorage: {
        calculatorSettings: JSON.stringify({ view: "scientific" }),
      },
    }),
  );
  s.window.history.replaceState(null, "", "#calculator");
  s.window.dispatchEvent(new s.window.HashChangeEvent("hashchange"));
  await settle();
  const calculator = s.document.querySelector(
    '.xp-window[data-game="__calculator"]',
  );
  calculator.dispatchEvent(
    new s.window.KeyboardEvent("keydown", {
      key: "s",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
  await settle();
  const statistics = s.document.querySelector(
    '.xp-dialog-modeless[data-owner="__calculator"]',
  );
  expect(!!statistics).toBeTrue();
  const notepad = await openNotepad(s);
  expect(layer(notepad)).toBeGreaterThan(layer(statistics));
  calculator.dispatchEvent(
    new s.window.PointerEvent("pointerdown", { bubbles: true }),
  );
  await settle();
  expect(layer(calculator)).toBeGreaterThan(layer(notepad));
  expect(layer(statistics)).toBeGreaterThan(layer(calculator));
  // The dialog that takes the keys brings its window up too. The window
  // keeps its taskbar button but draws inactive.
  notepad.dispatchEvent(
    new s.window.PointerEvent("pointerdown", { bubbles: true }),
  );
  notepad.querySelector("textarea").focus();
  await settle();
  expect(layer(notepad)).toBeGreaterThan(layer(calculator));
  statistics.querySelector(".calculator-statistics").focus();
  await settle();
  expect(layer(calculator)).toBeGreaterThan(layer(notepad));
  expect(layer(statistics)).toBeGreaterThan(layer(calculator));
  expect(calculator.classList.contains("active")).toBeFalse();
  expect(notepad.classList.contains("active")).toBeFalse();
});

test("Run goes behind a window that is used after it, and draws inactive", async () => {
  const s = await login(await loadShell());
  const notepad = await openNotepad(s);
  const runAgain = await openRun(s);
  expect(overlayOf(runAgain).parentElement.id).toBe("desktop");
  // A window that opens or is pressed after Run goes above it.
  notepad.dispatchEvent(
    new s.window.PointerEvent("pointerdown", { bubbles: true }),
  );
  notepad.querySelector("textarea").focus();
  await settle();
  expect(layer(notepad)).toBeGreaterThan(layer(overlayOf(runAgain)));
  expect(runAgain.classList.contains("active")).toBeFalse();
  expect(notepad.classList.contains("active")).toBeTrue();
  // Run that takes the keys goes on top, and the window draws inactive.
  runAgain.querySelector(".run-dialog .shell-dialog-input").focus();
  expect(layer(overlayOf(runAgain))).toBeGreaterThan(layer(notepad));
  expect(runAgain.classList.contains("active")).toBeTrue();
  expect(notepad.classList.contains("active")).toBeFalse();
  // A modal dialog of the window that closes leaves Run inactive.
  notepad.querySelector("textarea").focus();
  expect(runAgain.classList.contains("active")).toBeFalse();
  const message = s.window.XPDialogs.alert("Hello", "Notepad", "info");
  await settle();
  [...s.document.querySelectorAll(".xp-dialog")]
    .at(-1)
    .querySelector('[data-action="ok"]')
    .click();
  await message;
  await settle();
  expect(runAgain.classList.contains("active")).toBeFalse();
});

// The steps of Start, Run, as a user types them. Enter runs the command.
const runFromStart = async (s, command) => {
  const input = (await openRun(s)).querySelector(".shell-dialog-input");
  input.value = command;
  key(s, input, "Enter");
  await settle();
};
const lastDialog = (s) => [...s.document.querySelectorAll(".xp-dialog")].at(-1);
const click = async (element) => {
  element.click();
  await settle();
};

test("the window or the question that Run starts takes the keys, like XP", async () => {
  const s = await login(await loadShell());
  const fs = s.window.VirtualFS;
  const has = (element) => element.contains(s.document.activeElement);
  const windowOf = (id) =>
    s.document.querySelector(`.xp-window[data-game="${id}"]`);
  const startButton = s.document.getElementById("start-button");
  // Cancel starts nothing. The Start button gets the keys back.
  await click((await openRun(s)).querySelector('[data-action="cancel"]'));
  expect(s.document.activeElement === startButton).toBeTrue();
  // A command that fails shows an error box. After it, Run has the keys,
  // and after Run, the Start button.
  await runFromStart(s, "nosuch");
  await click(lastDialog(s).querySelector('[data-action="ok"]'));
  expect(has(s.document.querySelector(".run-dialog"))).toBeTrue();
  await click(s.document.querySelector('.run-dialog [data-action="cancel"]'));
  expect(s.document.activeElement === startButton).toBeTrue();
  // The window that Run starts is the foreground window, with the keys.
  await runFromStart(s, `explorer ${fs.getPath(fs.MY_DOCUMENTS)}`);
  const explorer = [
    ...s.document.querySelectorAll(".xp-window[data-game]"),
  ].find(
    (win) => win.querySelector(".title-text").textContent === "My Documents",
  );
  expect(has(explorer)).toBeTrue();
  // Also when a window was active: that window goes behind and keeps its
  // control for later.
  await runFromStart(s, "notepad");
  const editor = windowOf("__notepad").querySelector("textarea");
  expect(s.document.activeElement === editor).toBeTrue();
  // A press on a title bar brings that window back with its control.
  const press = async (win) => {
    win
      .querySelector(".title-bar")
      .dispatchEvent(
        new s.window.PointerEvent("pointerdown", { bubbles: true }),
      );
    await settle();
  };
  await press(explorer);
  expect(has(explorer)).toBeTrue();
  await press(windowOf("__notepad"));
  expect(s.document.activeElement === editor).toBeTrue();
  // A new Run, from the command `run`, keeps the keys.
  await runFromStart(s, "run");
  expect(s.document.querySelectorAll(".run-dialog").length).toBe(1);
  expect(has(s.document.querySelector(".run-dialog"))).toBeTrue();
  await click(s.document.querySelector('.run-dialog [data-action="cancel"]'));
  // A question of the program that Run started keeps the keys.
  await runFromStart(s, "notepad missing.txt");
  expect(lastDialog(s).textContent).toContain("missing.txt");
  expect(has(lastDialog(s))).toBeTrue();
  await click(lastDialog(s).querySelector('[data-action="no"]'));

  // Task Manager's New Task is a dialog of its window. Cancel gives the
  // keys back to Task Manager, and the program that it starts takes them.
  s.document
    .getElementById("taskbar")
    .dispatchEvent(
      new s.window.MouseEvent("contextmenu", { bubbles: true, clientY: 700 }),
    );
  await click(s.document.querySelector('[data-taskbar-action="task-manager"]'));
  const taskManager = windowOf("__task-manager");
  const newTask = async () => {
    await click(taskManager.querySelector('[data-tm-command="new-task"]'));
    return s.document.querySelector(".run-dialog");
  };
  await click((await newTask()).querySelector('[data-action="cancel"]'));
  expect(has(taskManager)).toBeTrue();
  // The warning, the new Run or the window that New Task starts takes the
  // keys, not Task Manager behind it. When they close, the next window
  // below them gets the keys: Notepad, not the topmost Task Manager.
  const startTask = async (command) => {
    const input = (await newTask()).querySelector(".shell-dialog-input");
    input.value = command;
    key(s, input, "Enter");
    await settle();
  };
  await startTask("explorer C:\\nosuch");
  expect(lastDialog(s).textContent).toContain("does not exist");
  expect(has(lastDialog(s))).toBeTrue();
  await click(lastDialog(s).querySelector('[data-action="ok"]'));
  expect(s.document.activeElement === editor).toBeTrue();
  await startTask("run");
  const runFromTask = s.document.querySelector(".run-dialog");
  expect(runFromTask.querySelector(".title-text").textContent).toBe("Run");
  expect(has(runFromTask)).toBeTrue();
  await click(runFromTask.querySelector('[data-action="cancel"]'));
  expect(s.document.activeElement === editor).toBeTrue();
  await startTask("notepad");
  expect(windowOf("__notepad").classList.contains("active")).toBeTrue();
  expect(s.document.activeElement === editor).toBeTrue();
  const input = (await newTask()).querySelector(".shell-dialog-input");
  input.value = "calc";
  key(s, input, "Enter");
  await settle();
  expect(has(windowOf("__calculator"))).toBeTrue();

  // A Run from the address bar of Control Panel belongs to that window.
  // The new Run that it starts takes the keys.
  clickStartAction(s, "controlPanel");
  await settle();
  const address = windowOf("__control-panel").querySelector(
    ".explorer-address input",
  );
  address.focus();
  address.value = "run";
  address.form.requestSubmit();
  await settle();
  const runFromAddress = s.document.querySelector(".run-dialog");
  expect(has(runFromAddress)).toBeTrue();
  const runInput = runFromAddress.querySelector(".shell-dialog-input");
  runInput.value = "run";
  key(s, runInput, "Enter");
  await settle();
  const nextRun = s.document.querySelector(".run-dialog");
  expect(nextRun === runFromAddress).toBeFalse();
  expect(has(nextRun)).toBeTrue();
});

// A press, as a mouse gives it: pointerdown, then the click.
const press = async (s, element) => {
  element.dispatchEvent(
    new s.window.PointerEvent("pointerdown", { bubbles: true }),
  );
  element.click();
  await settle();
};
const openFolderOptions = async (
  s,
  folder = s.document.querySelector('.xp-window[data-game="__my-documents"]'),
) => {
  folder.querySelector('[data-explorer-menu="tools"]').click();
  await click(folder.querySelector('[data-explorer-command="folder-options"]'));
  return s.document.querySelector(".folder-options-dialog");
};
const openMyDocuments = async (s) => {
  const fs = s.window.VirtualFS;
  fs.open(fs.MY_DOCUMENTS);
  await settle();
  return s.document.querySelector('.xp-window[data-game="__my-documents"]');
};

// Like XP, a press on a dialog makes it the active one, also when the
// press is on OK. The active dialog that closes gives the keys to its
// owner, also after an other window was used.
test("a pressed owned dialog gives the keys to its owner when it closes, like XP", async () => {
  const s = await login(await loadShell());
  const active = (win) => win.classList.contains("active");
  const notepad = await openNotepad(s);
  const editor = notepad.querySelector("textarea");
  const folder = await openMyDocuments(s);
  expect(folder.contains(s.document.activeElement)).toBeTrue();
  const folderOptions = await openFolderOptions(s);
  const notepadTitle = notepad.querySelector(".title-bar");
  notepadTitle.dispatchEvent(
    new s.window.PointerEvent("pointerdown", { bubbles: true }),
  );
  await settle();
  expect(s.document.activeElement === editor).toBeTrue();
  expect(active(folderOptions)).toBeFalse();
  // A press on the title bar activates the dialog.
  folderOptions
    .querySelector(".title-bar")
    .dispatchEvent(new s.window.PointerEvent("pointerdown", { bubbles: true }));
  await settle();
  expect(folderOptions.contains(s.document.activeElement)).toBeTrue();
  expect(active(folderOptions)).toBeTrue();
  notepadTitle.dispatchEvent(
    new s.window.PointerEvent("pointerdown", { bubbles: true }),
  );
  await settle();
  expect(s.document.activeElement === editor).toBeTrue();
  // A press on OK activates it too, so its owner gets the keys.
  await press(s, folderOptions.querySelector('[data-action="ok"]'));
  expect(folderOptions.isConnected).toBeFalse();
  expect(folder.contains(s.document.activeElement)).toBeTrue();
  expect(active(folder)).toBeTrue();
  expect(active(notepad)).toBeFalse();
});

// Like XP, an owned dialog gives the keys to its owner, also when a
// dialog with no owner, such as Run, opened after it and is still open.
test("an owned dialog gives the keys to its owner although Run or Properties opened after it, like XP", async () => {
  const s = await login(await loadShell());
  const folder = await openMyDocuments(s);
  const cases = [
    [openRun, "ok"],
    [openRun, "cancel"],
    [openProperties, "ok"],
    [openProperties, "cancel"],
  ];
  for (const [open, action] of cases) {
    folder
      .querySelector(".title-bar")
      .dispatchEvent(
        new s.window.PointerEvent("pointerdown", { bubbles: true }),
      );
    await settle();
    const folderOptions = await openFolderOptions(s);
    const later = await open(s);
    expect(later.contains(s.document.activeElement)).toBeTrue();
    await press(s, folderOptions.querySelector(`[data-action="${action}"]`));
    expect(folderOptions.isConnected).toBeFalse();
    expect(folder.contains(s.document.activeElement)).toBeTrue();
    expect(folder.classList.contains("active")).toBeTrue();
    expect(later.isConnected).toBeTrue();
    expect(later.classList.contains("active")).toBeFalse();
  }
});

// Like XP, a dialog that closes while it is not the active one leaves the
// keys where they are: here on the desktop, and then in Notepad. A program
// closes such a dialog, like a copy that ends.
test("a dialog that closes while it is not active leaves the keys where they are, like XP", async () => {
  const s = await login(await loadShell());
  const notepad = await openNotepad(s);
  const editor = notepad.querySelector("textarea");
  const folder = await openMyDocuments(s);
  const icons = s.document.getElementById("desktop-icons");
  const open = () =>
    s.window.XPDialogs.createDialog({ title: "Copying", modal: false });
  let dialog = open();
  await settle();
  expect(dialog.el.classList.contains("active")).toBeTrue();
  icons.focus();
  await settle();
  dialog.close();
  await settle();
  expect(s.document.activeElement === icons).toBeTrue();
  expect(folder.classList.contains("active")).toBeFalse();
  await press(s, folder.querySelector(".title-bar"));
  dialog = open();
  await settle();
  notepad
    .querySelector(".title-bar")
    .dispatchEvent(new s.window.PointerEvent("pointerdown", { bubbles: true }));
  await settle();
  dialog.close();
  await settle();
  expect(s.document.activeElement === editor).toBeTrue();
  expect(notepad.classList.contains("active")).toBeTrue();
});

// Like XP, Folder Options belongs to the window that opened it: it hides
// while that window is minimized, and closes with it. XP opens one Folder
// Options, so a second Explorer window brings the open one to the top.
test("Folder Options hides with its window and closes with it, like XP", async () => {
  const s = await login(await loadShell());
  const notepad = await openNotepad(s);
  const editor = notepad.querySelector("textarea");
  const folder = await openMyDocuments(s);
  const folderOptions = await openFolderOptions(s);
  clickStartAction(s, "pictures");
  await settle();
  const pictures = s.document.querySelector(
    '.xp-window[data-game="__my-pictures"]',
  );
  expect((await openFolderOptions(s, pictures)) === folderOptions).toBeTrue();
  expect(s.document.querySelectorAll(".folder-options-dialog").length).toBe(1);
  expect(folderOptions.contains(s.document.activeElement)).toBeTrue();
  await press(s, folder.querySelector(".title-bar"));
  folder.querySelector(".minimize-btn").click();
  await settle();
  expect(overlayOf(folderOptions).hidden).toBeTrue();
  await openMyDocuments(s);
  expect(overlayOf(folderOptions).hidden).toBeFalse();
  // A press on the close button makes the window active, and it closes
  // Folder Options with it. The next window below gets the keys.
  await press(s, pictures.querySelector(".close-btn"));
  await press(s, notepad.querySelector(".title-bar"));
  await press(s, folder.querySelector(".close-btn"));
  expect(folder.isConnected).toBeFalse();
  expect(folderOptions.isConnected).toBeFalse();
  expect(s.document.activeElement === editor).toBeTrue();
  // Folder Options opens again, from a new window.
  const again = await openFolderOptions(s, await openMyDocuments(s));
  expect(again.isConnected).toBeTrue();
  expect(again === folderOptions).toBeFalse();
});

// Like XP, the keys of a dialog or a window that goes away go to the next
// window below it. A topmost window, such as Task Manager with Always On
// Top, is above all the others, so it gets them only when no window below
// can take them. A dialog that Task Manager owns gives them back to it.
test("the keys go to the window below, not to a topmost Task Manager, like XP", async () => {
  const s = await login(await loadShell());
  const notepad = await openNotepad(s);
  const editor = notepad.querySelector("textarea");
  const folder = await openMyDocuments(s);
  s.document
    .getElementById("taskbar")
    .dispatchEvent(
      new s.window.MouseEvent("contextmenu", { bubbles: true, clientY: 700 }),
    );
  await click(s.document.querySelector('[data-taskbar-action="task-manager"]'));
  const taskManager = s.document.querySelector(
    '.xp-window[data-game="__task-manager"]',
  );
  expect(taskManager.style.zIndex).toBe("6800");
  const has = (element) => element.contains(s.document.activeElement);
  expect(has(taskManager)).toBeTrue();
  // A window that closes: My Documents, then Notepad below it.
  await press(s, folder.querySelector(".title-bar"));
  await press(s, folder.querySelector(".close-btn"));
  expect(s.document.activeElement === editor).toBeTrue();
  // Run from Start, then Cancel.
  await press(s, taskManager.querySelector(".title-bar"));
  await press(s, (await openRun(s)).querySelector('[data-action="cancel"]'));
  expect(s.document.activeElement === editor).toBeTrue();
  const startTask = async (command) => {
    await press(s, taskManager.querySelector(".title-bar"));
    await click(taskManager.querySelector('[data-tm-command="new-task"]'));
    const input = s.document.querySelector(".run-dialog .shell-dialog-input");
    input.value = command;
    key(s, input, "Enter");
    await settle();
  };
  // New Task, then the warning of `explorer C:\nosuch`, then OK.
  await startTask("explorer C:\\nosuch");
  expect(has(lastDialog(s))).toBeTrue();
  await press(s, lastDialog(s).querySelector('[data-action="ok"]'));
  expect(s.document.activeElement === editor).toBeTrue();
  // New Task, then the Run of `run`, then Escape.
  await startTask("run");
  const run = s.document.querySelector(".run-dialog");
  expect(has(run)).toBeTrue();
  key(s, run.querySelector(".shell-dialog-input"), "Escape");
  await settle();
  expect(s.document.activeElement === editor).toBeTrue();
  // New Task gives the keys back to Task Manager, its owner.
  await press(s, taskManager.querySelector(".title-bar"));
  await click(taskManager.querySelector('[data-tm-command="new-task"]'));
  await press(
    s,
    s.document.querySelector('.run-dialog [data-action="cancel"]'),
  );
  expect(has(taskManager)).toBeTrue();
  // With no other window, the topmost Task Manager gets them.
  await press(s, notepad.querySelector(".close-btn"));
  await press(s, (await openRun(s)).querySelector('[data-action="cancel"]'));
  expect(has(taskManager)).toBeTrue();
});

// Like XP, a dialog whose control that had the keys is gone gives them to
// its owner window, not to the window used last.
test("a dialog whose control is gone gives the keys to its owner window, like XP", async () => {
  const s = await login(await loadShell());
  const fs = s.window.VirtualFS;
  const notepad = await openNotepad(s);
  const file = fs.createFile(fs.MY_DOCUMENTS, "note.txt", { content: "x" });
  const folder = await openMyDocuments(s);
  const item = [...folder.querySelectorAll(".explorer-item")].find((element) =>
    element.textContent.includes("note"),
  );
  item.focus();
  await settle();
  const dialog = s.window.XPDialogs.createDialog({
    title: "Copying",
    modal: false,
  });
  await settle();
  // The program removes the file, and its item with it.
  fs.remove(file.id);
  await settle();
  expect(item.isConnected).toBeFalse();
  await press(s, notepad.querySelector(".title-bar"));
  await press(s, dialog.el.querySelector(".title-bar"));
  expect(dialog.el.classList.contains("active")).toBeTrue();
  dialog.close();
  await settle();
  expect(folder.classList.contains("active")).toBeTrue();
  expect(folder.contains(s.document.activeElement)).toBeTrue();
  expect(notepad.classList.contains("active")).toBeFalse();
});

// XP gives the keys of a dialog with no owner, such as Run, to the next
// window in z-order: here the window or modeless dialog used last.
test("a dialog with no owner gives the keys to the window or dialog used last, like XP", async () => {
  const s = await login(await loadShell());
  const fs = s.window.VirtualFS;
  const has = (element) => element.contains(s.document.activeElement);
  const active = (win) => win.classList.contains("active");
  const notepad = await openNotepad(s);
  const editor = notepad.querySelector("textarea");
  expect(s.document.activeElement === editor).toBeTrue();
  // Run on the active window: the program that it starts is that window.
  await runFromStart(s, "notepad");
  expect(s.document.activeElement === editor).toBeTrue();
  expect(active(notepad)).toBeTrue();
  // Cancel and Escape give the keys back to the window used last.
  await click((await openRun(s)).querySelector('[data-action="cancel"]'));
  expect(s.document.activeElement === editor).toBeTrue();
  key(s, (await openRun(s)).querySelector(".shell-dialog-input"), "Escape");
  await settle();
  expect(s.document.activeElement === editor).toBeTrue();
  // Also after a command that fails and its error box.
  await runFromStart(s, "nosuch");
  await click(lastDialog(s).querySelector('[data-action="ok"]'));
  const run = s.document.querySelector(".run-dialog");
  expect(has(run)).toBeTrue();
  expect(active(notepad)).toBeFalse();
  await click(run.querySelector('[data-action="cancel"]'));
  expect(s.document.activeElement === editor).toBeTrue();
  expect(active(notepad)).toBeTrue();
  // A folder window that is active, and Run with its path.
  fs.open(fs.MY_DOCUMENTS);
  await settle();
  const folder = s.document.querySelector(
    '.xp-window[data-game="__my-documents"]',
  );
  await runFromStart(s, fs.getPath(fs.MY_DOCUMENTS));
  expect(has(folder)).toBeTrue();
  expect(active(folder)).toBeTrue();
  // Task Manager that is active, and Run with `taskmgr`.
  await runFromStart(s, "taskmgr");
  const taskManager = s.document.querySelector(
    '.xp-window[data-game="__task-manager"]',
  );
  await runFromStart(s, "taskmgr");
  expect(has(taskManager)).toBeTrue();
  expect(active(taskManager)).toBeTrue();
  await click(taskManager.querySelector(".close-btn"));
  // Run, then Properties, then Notepad, then Run again: Cancel in Run
  // gives the keys to Notepad, not to Properties.
  const runAgain = await openRun(s);
  const properties = await openProperties(s);
  notepad.dispatchEvent(
    new s.window.PointerEvent("pointerdown", { bubbles: true }),
  );
  editor.focus();
  await settle();
  runAgain.querySelector(".shell-dialog-input").focus();
  await click(runAgain.querySelector('[data-action="cancel"]'));
  expect(s.document.activeElement === editor).toBeTrue();
  expect(active(notepad)).toBeTrue();
  // With no window and no other dialog, the Start button gets the keys
  // back, and a Run that a closed Run opened gives them to the desktop.
  key(s, properties.querySelector("button"), "Escape");
  await settle();
  for (const win of s.document.querySelectorAll(".xp-window[data-game]"))
    await click(win.querySelector(".close-btn"));
  await click((await openRun(s)).querySelector('[data-action="cancel"]'));
  expect(s.document.activeElement.id).toBe("start-button");
  await runFromStart(s, "run");
  await click(s.document.querySelector('.run-dialog [data-action="cancel"]'));
  expect(s.document.activeElement.id).toBe("desktop-icons");
});

test("Log Off closes Run", async () => {
  const s = await login(await loadShell());
  const run = await openRun(s);
  s.document.getElementById("start-button").click();
  s.document.getElementById("log-off-button").click();
  s.document.getElementById("logoff-confirm").click();
  await settle();
  expect(s.document.getElementById("welcome-screen").hidden).toBeFalse();
  expect(run.isConnected).toBeFalse();
  expect(s.document.querySelector(".xp-dialog")).toBeNull();
});

// Spider's test file has its case, because Spider needs its font files.
test("an open Run leaves the card games their keys, but a modal dialog does not", async () => {
  for (const [hash, gameKey] of [
    ["freecell", "F2"],
    ["hearts", "F9"],
    ["solitaire", "F2"],
  ]) {
    const s = await login(await loadShell());
    s.window.history.replaceState(null, "", `#${hash}`);
    s.window.dispatchEvent(new s.window.HashChangeEvent("hashchange"));
    await settle();
    const game = s.document.querySelector(`.xp-window[data-game="__${hash}"]`);
    // Hearts asks for a name first.
    const name = s.document.querySelector(".xp-dialog input.xp-input");
    if (name) name.value = "Tester";
    s.document.querySelector('.xp-dialog [data-action="ok"]')?.click();
    await settle();
    expect(s.window.XPDialogs.isModalOpen()).toBeFalse();
    const run = await openRun(s);
    expect(run.isConnected).toBeTrue();
    expect([hash, key(s, game, gameKey).defaultPrevented]).toEqual([
      hash,
      true,
    ]);
    await settle();
    [...s.document.querySelectorAll(".xp-dialog:not(.run-dialog)")].forEach(
      (dialog) => dialog.querySelector(".close-btn")?.click(),
    );
    await settle();
    void s.window.XPDialogs.alert("Modal", "Test", "info");
    await settle();
    expect(key(s, game, gameKey).defaultPrevented).toBeFalse();
    cleanupShells();
  }
});

const openStatistics = async () => {
  const s = await login(
    await loadShell({
      initialStorage: {
        calculatorSettings: JSON.stringify({ view: "scientific" }),
      },
    }),
  );
  s.window.history.replaceState(null, "", "#calculator");
  s.window.dispatchEvent(new s.window.HashChangeEvent("hashchange"));
  await settle();
  const calculator = s.document.querySelector(
    '.xp-window[data-game="__calculator"]',
  );
  key(s, calculator, "s", { ctrlKey: true });
  await settle();
  const statistics = s.document.querySelector(
    '.xp-dialog-modeless[data-owner="__calculator"]',
  );
  return { s, calculator, statistics };
};

// Like XP, Calculator is active again when its Statistics Box gives the
// keys back, with RET or when the box closes.
test("a window is active again when its dialog gives the keys back", async () => {
  const { s, calculator, statistics } = await openStatistics();
  const list = () => statistics.querySelector(".calculator-statistics");
  list().focus();
  await settle();
  expect(calculator.classList.contains("active")).toBeFalse();
  statistics.querySelector('[data-action="ret"]').click();
  await settle();
  expect(calculator.contains(s.document.activeElement)).toBeTrue();
  expect(calculator.classList.contains("active")).toBeTrue();
  expect(s.document.title).toBe("Calculator");
  list().focus();
  await settle();
  expect(calculator.classList.contains("active")).toBeFalse();
  statistics.querySelector(".title-bar .close-btn").click();
  await settle();
  expect(statistics.isConnected).toBeFalse();
  expect(calculator.classList.contains("active")).toBeTrue();
});

// Like XP, the Statistics Box hides while Calculator is minimized, and
// shows again when Calculator is restored.
test("a window's dialog hides while the window is minimized", async () => {
  const { s, calculator, statistics } = await openStatistics();
  statistics.querySelector(".calculator-statistics").focus();
  await settle();
  calculator.querySelector(".minimize-btn").click();
  await settle();
  expect(statistics.hidden).toBeTrue();
  // Happy DOM gives the taskbar no width, so Calculator's task button is
  // in the overflow menu.
  s.document.querySelector('#task-buttons [data-group="overflow"]').click();
  s.document.querySelector(".taskbar-overflow-item").click();
  await settle();
  expect(statistics.hidden).toBeFalse();
  expect(calculator.classList.contains("active")).toBeTrue();
  // Show Desktop hides it too, and brings it back.
  const showDesktop = async () => {
    s.document.getElementById("taskbar").dispatchEvent(
      new s.window.MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: 400,
        clientY: 750,
      }),
    );
    s.document
      .querySelector(
        '#taskbar-context-menu [data-taskbar-action="show-desktop"]',
      )
      .click();
    await settle();
  };
  await showDesktop();
  expect(statistics.hidden).toBeTrue();
  await showDesktop();
  expect(statistics.hidden).toBeFalse();
});

// Each press of a modeless dialog takes a new layer. The layers are
// numbered again before they reach the topmost windows (6800), so a
// window never goes above a topmost window or a shell dialog.
test("the window layers stay below the topmost windows", async () => {
  const s = await login(await loadShell());
  const notepad = await openNotepad(s);
  const run = await openRun(s);
  const box = run.querySelector(".shell-dialog-input");
  // The shell's own layer calls bring the layers close to the limit. Then
  // 300 presses, each with the real activation, cross it.
  while (s.window.nextWindowLayer() < 6700);
  for (let index = 0; index < 300; index += 1)
    run.dispatchEvent(
      new s.window.PointerEvent("pointerdown", { bubbles: true }),
    );
  expect(layer(overlayOf(run))).toBeLessThan(6800);
  expect(layer(overlayOf(run))).toBeGreaterThan(layer(notepad));
  notepad.dispatchEvent(
    new s.window.PointerEvent("pointerdown", { bubbles: true }),
  );
  await settle();
  expect(layer(notepad)).toBeGreaterThan(layer(overlayOf(run)));
  expect(layer(notepad)).toBeLessThan(6800);
  box.focus();
  expect(layer(overlayOf(run))).toBeGreaterThan(layer(notepad));
  expect(layer(overlayOf(run))).toBeLessThan(6800);
});

// Like XP, a dialog that hides with its minimized window is not the next
// item in z-order.
test("a closing dialog does not give the keys to a hidden dialog", async () => {
  const { s, calculator, statistics } = await openStatistics();
  statistics.querySelector(".calculator-statistics").focus();
  await settle();
  calculator.querySelector(".minimize-btn").click();
  await settle();
  expect(statistics.hidden).toBeTrue();
  await click((await openRun(s)).querySelector('[data-action="cancel"]'));
  expect(s.document.activeElement.id).toBe("start-button");
});

// Like XP, the dialog used last is the next item in z-order, also when an
// other dialog opened after it.
test("a closing dialog gives the keys to the dialog used last, not to the newest one", async () => {
  const s = await login(await loadShell());
  const fs = s.window.VirtualFS;
  fs.open(fs.MY_DOCUMENTS);
  await settle();
  const folder = s.document.querySelector(
    '.xp-window[data-game="__my-documents"]',
  );
  const properties = await openProperties(s);
  folder.querySelector('[data-explorer-menu="tools"]').click();
  await click(folder.querySelector('[data-explorer-command="folder-options"]'));
  const folderOptions = s.document.querySelector(".folder-options-dialog");
  properties.querySelector("button").focus();
  await settle();
  await click((await openRun(s)).querySelector('[data-action="cancel"]'));
  expect(properties.contains(s.document.activeElement)).toBeTrue();
  expect(folderOptions.contains(s.document.activeElement)).toBeFalse();
});
