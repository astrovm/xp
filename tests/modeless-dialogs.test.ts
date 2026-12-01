// @ts-nocheck -- Modeless dialogs, such as Run, among the windows, like XP.
import { afterEach, expect, test } from "bun:test";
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
// A shell with the scientific Calculator, which has the Statistics Box.
const loadScientificShell = async () =>
  login(
    await loadShell({
      initialStorage: {
        calculatorSettings: JSON.stringify({ view: "scientific" }),
      },
    }),
  );
// Opens Calculator and its Statistics Box (Ctrl+S). It returns the window
// and the overlay of the dialog.
const openStatistics = async (s) => {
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
  return { calculator, statistics };
};

test("a program's modeless dialog comes up with its window", async () => {
  const s = await loadScientificShell();
  const { calculator, statistics } = await openStatistics(s);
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
  return [...s.document.querySelectorAll(".folder-options-dialog")].at(-1);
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

// The taskbar has room for a button for each window.
const taskButton = (s, gameId) => {
  Object.defineProperty(
    s.document.getElementById("task-buttons"),
    "clientWidth",
    { configurable: true, value: 800 },
  );
  s.window.dispatchEvent(new s.window.Event("resize"));
  return s.document.querySelector(`.task-button[data-game="${gameId}"]`);
};
const openTaskManager = async (s) => {
  s.document
    .getElementById("taskbar")
    .dispatchEvent(
      new s.window.MouseEvent("contextmenu", { bubbles: true, clientY: 700 }),
    );
  await click(s.document.querySelector('[data-taskbar-action="task-manager"]'));
  return s.document.querySelector('.xp-window[data-game="__task-manager"]');
};
const showDesktop = async (s) => {
  s.document
    .getElementById("taskbar")
    .dispatchEvent(
      new s.window.MouseEvent("contextmenu", { bubbles: true, clientY: 700 }),
    );
  await click(s.document.querySelector('[data-taskbar-action="show-desktop"]'));
};
const openControlPanelIcon = async (s, panel, action) => {
  const icon = panel.querySelector(`[data-control-panel-action="${action}"]`);
  icon.focus();
  icon.dispatchEvent(new s.window.MouseEvent("dblclick", { bubbles: true }));
  await settle();
};
const openClassicControlPanel = async (s) => {
  clickStartAction(s, "controlPanel");
  await settle();
  const panel = s.document.querySelector(
    '.xp-window[data-game="__control-panel"]',
  );
  panel.querySelector('[data-control-panel-action="classic"]').click();
  await settle();
  return panel;
};

// Like ReactOS (CShellBrowser::DoFolderOptions), Tools in an Explorer
// window opens a Folder Options of that window, modal to it: the window is
// disabled, and a press on it or on its taskbar button brings up its sheet.
// Another window opens its own sheet, and stays on top. The sheet hides
// while its window is minimized, and closes with it.
test("Folder Options from Tools belongs to its window and disables only it, like XP", async () => {
  const s = await login(await loadShell());
  const notepad = await openNotepad(s);
  const editor = notepad.querySelector("textarea");
  const folder = await openMyDocuments(s);
  const folderOptions = await openFolderOptions(s);
  expect(folderOptions.contains(s.document.activeElement)).toBeTrue();
  expect(folder.classList.contains("active")).toBeFalse();
  expect(folder.getAttribute("aria-disabled")).toBe("true");
  // A press on the disabled window, on an item or on its close button,
  // brings up its Folder Options.
  await press(s, notepad.querySelector(".title-bar"));
  expect(s.document.activeElement === editor).toBeTrue();
  const item = folder.querySelector(".explorer-item");
  await press(s, item);
  expect(item.classList.contains("selected")).toBeFalse();
  expect(folderOptions.contains(s.document.activeElement)).toBeTrue();
  expect(layer(overlayOf(folderOptions))).toBeGreaterThan(layer(notepad));
  expect(layer(folder)).toBeGreaterThan(layer(notepad));
  await press(s, folder.querySelector(".close-btn"));
  expect(folder.isConnected).toBeTrue();
  expect(folderOptions.contains(s.document.activeElement)).toBeTrue();
  // Tab stays in the sheet: from its last control it goes to its first.
  folderOptions.querySelectorAll("button, input").forEach((control) =>
    Object.defineProperty(control, "offsetParent", {
      get: () => folderOptions,
    }),
  );
  const cancel = folderOptions.querySelector('[data-action="cancel"]');
  cancel.focus();
  key(s, cancel, "Tab");
  expect(folderOptions.contains(s.document.activeElement)).toBeTrue();
  expect(s.document.activeElement === cancel).toBeFalse();
  // Its taskbar button does the same.
  await press(s, notepad.querySelector(".title-bar"));
  await click(taskButton(s, "__my-documents"));
  expect(folderOptions.contains(s.document.activeElement)).toBeTrue();
  expect(folder.style.display === "none").toBeFalse();
  // My Pictures opens its own Folder Options, and stays above My Documents.
  clickStartAction(s, "pictures");
  await settle();
  const pictures = s.document.querySelector(
    '.xp-window[data-game="__my-pictures"]',
  );
  const picturesOptions = await openFolderOptions(s, pictures);
  expect(picturesOptions === folderOptions).toBeFalse();
  expect(s.document.querySelectorAll(".folder-options-dialog").length).toBe(2);
  expect(picturesOptions.contains(s.document.activeElement)).toBeTrue();
  expect(layer(pictures)).toBeGreaterThan(layer(folder));
  await press(s, picturesOptions.querySelector('[data-action="cancel"]'));
  expect(pictures.getAttribute("aria-disabled")).toBeNull();
  expect(pictures.contains(s.document.activeElement)).toBeTrue();
  expect(pictures.classList.contains("active")).toBeTrue();
  // My Pictures is usable again: a press selects an item.
  const picture = pictures.querySelector(".explorer-item");
  await press(s, picture);
  expect(picture.classList.contains("selected")).toBeTrue();
  // Task Manager's End Task closes My Documents and its Folder Options.
  const taskManager = await openTaskManager(s);
  [...taskManager.querySelectorAll(".tm-tasks .tm-row")]
    .find((row) => row.firstElementChild.textContent === "My Documents")
    .click();
  await click(taskManager.querySelector('[data-tm-command="end-task"]'));
  expect(folder.isConnected).toBeFalse();
  expect(folderOptions.isConnected).toBeFalse();
  expect(taskManager.contains(s.document.activeElement)).toBeTrue();
  // A new My Documents opens a new Folder Options.
  const again = await openFolderOptions(s, await openMyDocuments(s));
  expect(again === folderOptions).toBeFalse();
  expect(again.isConnected).toBeTrue();
});

// Like XP, a dialog that is active when it hides with its minimized
// window gives the keys away (Wine's show_window with SW_HIDE). Show the
// Desktop leaves no window, so the desktop gets them, and Escape does not
// reach the hidden dialog.
test("an active dialog that hides with its window gives the keys away, like XP", async () => {
  const s = await loadScientificShell();
  // Calculator opens before Notepad, so Show the Desktop hides the
  // Statistics Box after every window is minimized.
  const { calculator, statistics } = await openStatistics(s);
  const notepad = await openNotepad(s);
  const box = statistics.querySelector(".xp-dialog");
  await press(s, box.querySelector(".title-bar"));
  expect(box.classList.contains("active")).toBeTrue();
  await showDesktop(s);
  const icons = s.document.getElementById("desktop-icons");
  expect(statistics.hidden).toBeTrue();
  expect(s.document.activeElement === icons).toBeTrue();
  expect(notepad.classList.contains("active")).toBeFalse();
  expect(box.classList.contains("active")).toBeFalse();
  key(s, icons, "Escape");
  await settle();
  expect(box.isConnected).toBeTrue();
  await showDesktop(s);
  expect(statistics.hidden).toBeFalse();
  expect(calculator.style.display === "none").toBeFalse();
  // The taskbar button of Folder Options' window minimizes it too, and
  // the active sheet gives the keys away.
  const folder = await openMyDocuments(s);
  const folderOptions = await openFolderOptions(s, folder);
  await press(s, taskButton(s, "__my-documents"));
  expect(overlayOf(folderOptions).hidden).toBeTrue();
  expect(folderOptions.contains(s.document.activeElement)).toBeFalse();
  expect(folderOptions.classList.contains("active")).toBeFalse();
});

// Like XP, Folder Options from the Control Panel icon is a sheet with no
// owner (Options_RunDLL). It gives the keys to the next window below it,
// not to Control Panel. It stays when Control Panel is minimized or
// closes, and opening it again brings up the same sheet.
test("Folder Options from the Control Panel icon has no owner window, like XP", async () => {
  const s = await login(await loadShell());
  const panel = await openClassicControlPanel(s);
  const notepad = await openNotepad(s);
  const editor = notepad.querySelector("textarea");
  await press(s, panel.querySelector(".title-bar"));
  await openControlPanelIcon(s, panel, "folder-options");
  let folderOptions = s.document.querySelector(".folder-options-dialog");
  expect(folderOptions.contains(s.document.activeElement)).toBeTrue();
  await press(s, notepad.querySelector(".title-bar"));
  await press(s, folderOptions.querySelector('[data-action="ok"]'));
  expect(s.document.activeElement === editor).toBeTrue();
  await press(s, panel.querySelector(".title-bar"));
  await openControlPanelIcon(s, panel, "folder-options");
  folderOptions = s.document.querySelector(".folder-options-dialog");
  await press(s, panel.querySelector(".title-bar"));
  expect(panel.contains(s.document.activeElement)).toBeTrue();
  await openControlPanelIcon(s, panel, "folder-options");
  expect(s.document.querySelectorAll(".folder-options-dialog").length).toBe(1);
  expect(folderOptions.contains(s.document.activeElement)).toBeTrue();
  await press(s, panel.querySelector(".minimize-btn"));
  expect(overlayOf(folderOptions).hidden).toBeFalse();
  clickStartAction(s, "controlPanel");
  await settle();
  await press(s, panel.querySelector(".close-btn"));
  expect(panel.isConnected).toBeFalse();
  expect(folderOptions.isConnected).toBeTrue();
});

// Like XP (can_activate_window), a dialog never gives the keys to a
// minimized window: Taskbar and Start Menu Properties from a Control Panel
// that is minimized gives them to the next window, Notepad.
test("a dialog gives no keys to a minimized window, like XP", async () => {
  const s = await login(await loadShell());
  const notepad = await openNotepad(s);
  const editor = notepad.querySelector("textarea");
  const panel = await openClassicControlPanel(s);
  await openControlPanelIcon(s, panel, "taskbar-properties");
  const properties = s.document.querySelector(".taskbar-properties-dialog");
  expect(properties.contains(s.document.activeElement)).toBeTrue();
  await press(s, panel.querySelector(".minimize-btn"));
  expect(panel.style.display).toBe("none");
  await press(s, properties.querySelector(".title-bar"));
  await press(s, properties.querySelector('[data-action="cancel"]'));
  expect(s.document.activeElement === editor).toBeTrue();
  expect(notepad.classList.contains("active")).toBeTrue();
});

// Like XP, a window that closes gives the keys to the next window or
// modeless dialog below it: here Run, not Notepad below Run.
test("a window that closes gives the keys to Run below it, like XP", async () => {
  const s = await login(await loadShell());
  const notepad = await openNotepad(s);
  const run = await openRun(s);
  const folder = await openMyDocuments(s);
  await press(s, folder.querySelector(".close-btn"));
  expect(folder.isConnected).toBeFalse();
  expect(run.contains(s.document.activeElement)).toBeTrue();
  expect(run.classList.contains("active")).toBeTrue();
  expect(notepad.classList.contains("active")).toBeFalse();
  expect(layer(overlayOf(run))).toBeGreaterThan(layer(notepad));
});

// Like XP, only one window is active: a window whose modal dialog has the
// keys, such as Notepad with About Notepad or Task Manager with Create New
// Task, draws inactive, and active again when the dialog closes.
test("a modal dialog draws its owner window inactive, like XP", async () => {
  const s = await login(await loadShell());
  const notepad = await openNotepad(s);
  const editor = notepad.querySelector("textarea");
  await click(notepad.querySelector('[data-command="about"]'));
  const about = lastDialog(s);
  expect(about.contains(s.document.activeElement)).toBeTrue();
  expect(about.classList.contains("active")).toBeTrue();
  expect(notepad.classList.contains("active")).toBeFalse();
  expect(taskButton(s, "__notepad").classList.contains("active")).toBeTrue();
  await press(s, about.querySelector('[data-action="ok"]'));
  expect(s.document.activeElement === editor).toBeTrue();
  expect(notepad.classList.contains("active")).toBeTrue();
  const taskManager = await openTaskManager(s);
  await click(taskManager.querySelector('[data-tm-command="new-task"]'));
  const newTask = s.document.querySelector(".run-dialog");
  expect(newTask.classList.contains("active")).toBeTrue();
  expect(taskManager.classList.contains("active")).toBeFalse();
  await press(s, newTask.querySelector('[data-action="cancel"]'));
  expect(taskManager.contains(s.document.activeElement)).toBeTrue();
  expect(taskManager.classList.contains("active")).toBeTrue();
});

// Two modal dialogs never share a place: a modal dialog opens one layer
// above the open ones, also after a lower one closed, so the one below
// gets the keys when it closes. Items at the same place keep their order.
// A dialog that New Task opens is in the topmost band of Task Manager,
// like Wine.
test("modal dialogs keep their own places in the z-order, like XP", async () => {
  const s = await login(await loadShell());
  const notepad = await openNotepad(s);
  const taskManager = await openTaskManager(s);
  const modal = (title) => {
    const dialog = s.window.XPDialogs.createDialog({ title, modal: true });
    const button = s.document.createElement("button");
    dialog.body.append(button);
    button.focus();
    return dialog;
  };
  const first = modal("First");
  const second = modal("Second");
  first.close();
  s.document.activeElement.blur();
  const third = modal("Third");
  expect(layer(overlayOf(third.el))).toBeGreaterThan(
    layer(overlayOf(second.el)),
  );
  third.close();
  await settle();
  expect(second.el.contains(s.document.activeElement)).toBeTrue();
  second.close();
  await settle();
  // Items at the same place keep their order in the walk.
  const tried = [];
  const item = (name) => ({
    place: [2, 0],
    giveKeys: () => tried.push(name) > 0,
  });
  s.window.XPShell.giveKeysBelow([Infinity, 0], [item("a"), item("b")]);
  expect(tried).toEqual(["a"]);
  // The error box of New Task is in the band of Task Manager.
  await press(s, taskManager.querySelector(".title-bar"));
  await click(taskManager.querySelector('[data-tm-command="new-task"]'));
  const input = s.document.querySelector(".run-dialog .shell-dialog-input");
  input.value = "nosuchprogram";
  key(s, input, "Enter");
  await settle();
  const error = lastDialog(s);
  expect(error.contains(s.document.activeElement)).toBeTrue();
  const errorItem = s.window.XPDialogs.dialogItems().find(
    (entry) => entry.el === error,
  );
  expect(errorItem.place[0]).toBe(1);
  expect(notepad.isConnected).toBeTrue();
});

// Like XP, Alt+Space opens the system menu of the dialog that has the
// keys, with Move and Close, never the menu of its owner window. Escape
// closes the menu, and the keys go back. Move moves the dialog with the
// arrow keys and the pointer, Enter or a press keeps the place, and Escape
// puts it back. Close closes the dialog.
test("Alt+Space opens the system menu of the dialog, like XP", async () => {
  const s = await loadScientificShell();
  // The page throws no error.
  const errors = [];
  s.window.addEventListener("error", (event) => errors.push(event.message));
  const windowMenu = s.document.getElementById("window-system-menu");
  const notepad = await openNotepad(s);
  const folder = await openMyDocuments(s);
  const folderOptions = await openFolderOptions(s);
  const overlay = overlayOf(folderOptions);
  // The screen is 600 by 400 px, and the dialog is 200 by 150 px.
  let screen = [600, 400];
  Object.defineProperty(overlay, "clientWidth", { get: () => screen[0] });
  Object.defineProperty(overlay, "clientHeight", { get: () => screen[1] });
  Object.defineProperty(folderOptions, "offsetWidth", { value: 200 });
  Object.defineProperty(folderOptions, "offsetHeight", { value: 150 });
  // A browser places the dialog where its style says.
  folderOptions.getBoundingClientRect = () =>
    new s.window.DOMRect(
      parseFloat(folderOptions.style.left) || 0,
      parseFloat(folderOptions.style.top) || 0,
    );
  const keys = s.document.activeElement;
  const typed = async (name, init = {}) => {
    key(s, s.document.activeElement, name, init);
    await settle();
  };
  const altSpace = () => typed(" ", { altKey: true, code: "Space" });
  const menu = () => folderOptions.querySelector(".dlg-system-menu");
  const focused = () => s.document.activeElement.dataset.command;
  const place = () => [folderOptions.style.left, folderOptions.style.top];
  await altSpace();
  expect(windowMenu.hidden).toBeTrue();
  expect(
    [...menu().querySelectorAll('[role="menuitem"]')].map(
      (item) => item.dataset.command,
    ),
  ).toEqual(["move", "close"]);
  expect(focused()).toBe("move");
  await typed("ArrowDown");
  expect(focused()).toBe("close");
  menu()
    .querySelector('[data-command="move"]')
    .dispatchEvent(new s.window.PointerEvent("pointerenter"));
  expect(focused()).toBe("move");
  await typed("Escape");
  expect(menu() === null).toBeTrue();
  expect(folderOptions.isConnected).toBeTrue();
  expect(s.document.activeElement === keys).toBeTrue();
  // Option+Space on a Mac types a no-break space, and a screen keyboard
  // sends no key code. Both open the menu too.
  for (const init of [
    { key: "\u00a0", code: "Space" },
    { key: " ", code: "" },
  ]) {
    await typed(init.key, { altKey: true, code: init.code });
    expect(menu() === null).toBeFalse();
    await typed("Escape");
  }
  // Move, then Escape, puts the dialog back. The arrow keys move it by
  // 8 px, inside the screen, and other keys do nothing.
  await altSpace();
  await typed("Enter");
  expect(menu() === null).toBeTrue();
  for (const name of ["ArrowRight", "ArrowRight", "ArrowDown", "ArrowDown"])
    await typed(name);
  expect(place()).toEqual(["16px", "16px"]);
  await typed("ArrowLeft");
  await typed("ArrowUp");
  expect(place()).toEqual(["8px", "8px"]);
  for (const name of ["ArrowLeft", "ArrowLeft", "ArrowUp", "ArrowUp"])
    await typed(name);
  expect(place()).toEqual(["0px", "0px"]);
  await typed("ArrowRight");
  await typed("ArrowDown");
  expect(place()).toEqual(["8px", "8px"]);
  const other = key(s, s.document.activeElement, "x");
  expect(other.defaultPrevented).toBeTrue();
  await typed("Escape");
  expect(folderOptions.isConnected).toBeTrue();
  expect(folderOptions.style.left).toBe("");
  // M chooses Move. Enter keeps the place, and the arrow keys then move
  // nothing.
  await altSpace();
  await typed("m");
  expect(menu() === null).toBeTrue();
  await typed("ArrowRight");
  await typed("Enter");
  await typed("ArrowRight");
  expect(folderOptions.style.left).toBe("8px");
  // The pointer moves it too, inside the screen. A press keeps the place,
  // and it does nothing else: Notepad does not come up.
  await altSpace();
  await typed("m");
  const pointer = (type, x, y, target = s.document) => {
    const event = new s.window.PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
    });
    target.dispatchEvent(event);
    return event;
  };
  pointer("pointermove", 10, 10);
  pointer("pointermove", 30, 20);
  expect(place()).toEqual(["28px", "10px"]);
  pointer("pointermove", 2000, 2000);
  expect(place()).toEqual(["400px", "250px"]);
  const ending = pointer(
    "pointerdown",
    0,
    0,
    notepad.querySelector(".title-bar"),
  );
  await settle();
  expect(ending.defaultPrevented).toBeTrue();
  expect(notepad.classList.contains("active")).toBeFalse();
  expect(folderOptions.contains(s.document.activeElement)).toBeTrue();
  pointer("pointermove", 90, 90);
  expect(place()).toEqual(["400px", "250px"]);
  // On a screen smaller than the dialog, it stays at the top left.
  screen = [100, 100];
  await altSpace();
  await typed("m");
  await typed("ArrowRight");
  expect(place()).toEqual(["0px", "0px"]);
  await typed("Enter");
  screen = [600, 400];
  // A click on Move closes the menu too.
  await altSpace();
  await click(menu().querySelector('[data-command="move"]'));
  expect(menu() === null).toBeTrue();
  await typed("Escape");
  // A press on another window closes the menu, and the keys stay there.
  await altSpace();
  await press(s, notepad.querySelector(".title-bar"));
  expect(menu() === null).toBeTrue();
  expect(notepad.contains(s.document.activeElement)).toBeTrue();
  expect(layer(notepad) > layer(overlay)).toBeTrue();
  // Close closes the dialog, and its window gets the keys.
  await press(s, folderOptions.querySelector(".title-bar"));
  await altSpace();
  await click(menu().querySelector('[data-command="close"]'));
  expect(folderOptions.isConnected).toBeFalse();
  expect(folder.contains(s.document.activeElement)).toBeTrue();
  // A modal dialog keeps the keys: Escape closes only its menu, and C
  // chooses Close.
  await click(notepad.querySelector('[data-command="about"]'));
  const about = lastDialog(s);
  await altSpace();
  expect(!!about.querySelector(".dlg-system-menu")).toBeTrue();
  await typed("Escape");
  expect(about.isConnected).toBeTrue();
  await altSpace();
  await typed("c");
  expect(about.isConnected).toBeFalse();
  // Calculator's Statistics Box opens its own menu, not Calculator's.
  const { statistics } = await openStatistics(s);
  statistics.querySelector(".calculator-statistics").focus();
  await settle();
  await altSpace();
  expect(windowMenu.hidden).toBeTrue();
  expect(!!statistics.querySelector(".dlg-system-menu")).toBeTrue();
  expect(errors).toEqual([]);
});

// XP's Yes and No message box has a gray Close in its system menu, like
// its close button. C and the arrow keys skip it, and the question stays.
test("a Yes and No question has a gray Close in its system menu, like XP", async () => {
  const s = await login(await loadShell({ initialStorage: SHOW_EXTENSIONS }));
  // The page throws no error.
  const errors = [];
  s.window.addEventListener("error", (event) => errors.push(event.message));
  const fs = s.window.VirtualFS;
  const note = fs.createFile(fs.MY_DOCUMENTS, "notes.txt", { content: "" });
  const folder = await openMyDocuments(s);
  folder
    .querySelector(`.explorer-item[data-node-id="${note.id}"]`)
    .dispatchEvent(new s.window.MouseEvent("contextmenu", { bubbles: true }));
  await click(
    folder.querySelector('.explorer-context-menu [data-command="rename"]'),
  );
  const input = folder.querySelector(".explorer-rename");
  input.value = "notes.doc";
  key(s, input, "Enter");
  await settle();
  const question = lastDialog(s);
  expect(question.textContent).toContain("Are you sure you want to change it?");
  const typed = async (name, init = {}) => {
    key(s, s.document.activeElement, name, init);
    await settle();
  };
  await typed(" ", { altKey: true, code: "Space" });
  const menu = question.querySelector(".dlg-system-menu");
  expect(menu.querySelector('[data-command="close"]').disabled).toBeTrue();
  await typed("ArrowDown");
  expect(s.document.activeElement.dataset.command).toBe("move");
  await typed("c");
  expect(question.isConnected).toBeTrue();
  expect(menu.isConnected).toBeTrue();
  await typed("Escape");
  expect(menu.isConnected).toBeFalse();
  await click(question.querySelector('[data-action="no"]'));
  expect(fs.getNode(note.id).name).toBe("notes.txt");
  expect(errors).toEqual([]);
});

// Like XP, a window that its Folder Options disables cannot take the keys
// (can_activate_window). When it shows again after a minimize, with the
// window animations on, the sheet gets them, and the keys do nothing in
// the window.
test("a disabled window that shows again gives the keys to its sheet, like XP", async () => {
  const s = await login(await loadShell({ windowAnimations: true }));
  const folder = await openMyDocuments(s);
  const folderOptions = await openFolderOptions(s);
  const selected = () =>
    [...folder.querySelectorAll(".explorer-item.selected")].length;
  const before = selected();
  await press(s, taskButton(s, "__my-documents"));
  await s.advanceTime(1000);
  await settle();
  expect(folder.style.display).toBe("none");
  await press(s, taskButton(s, "__my-documents"));
  await s.advanceTime(1000);
  await settle();
  expect(folder.style.display === "none").toBeFalse();
  expect(folderOptions.contains(s.document.activeElement)).toBeTrue();
  expect(folder.classList.contains("active")).toBeFalse();
  key(s, s.document.activeElement, "End");
  await settle();
  expect(selected()).toBe(before);
});

// Like XP (activate_other_window skips a disabled window), a dialog that
// closes gives no keys to a control of a disabled window. The walk reaches
// its sheet above it.
test("a closing dialog gives no keys to a disabled window, like XP", async () => {
  const s = await login(await loadShell());
  const folder = await openMyDocuments(s);
  await press(s, folder.querySelector(".explorer-item"));
  const properties = await openProperties(s);
  await press(s, folder.querySelector(".title-bar"));
  const folderOptions = await openFolderOptions(s);
  await press(s, properties.querySelector(".title-bar"));
  await press(s, properties.querySelector('[data-action="cancel"]'));
  expect(folderOptions.contains(s.document.activeElement)).toBeTrue();
  expect(folderOptions.classList.contains("active")).toBeTrue();
  expect(folder.classList.contains("active")).toBeFalse();
});

// A disabled window takes no input, so a folder that opens from outside,
// from Run or from Explorer's command line, does not change it. Its sheet
// comes up. XP opens a new window there (ReactOS's desktopipc.cpp), but
// this shell has one Explorer window.
test("a folder opened from outside does not change a disabled window", async () => {
  const s = await login(await loadShell());
  const fs = s.window.VirtualFS;
  const pictures = fs.getPath(fs.MY_PICTURES);
  const folder = await openMyDocuments(s);
  const title = () => folder.querySelector(".title-text").textContent;
  const folderOptions = await openFolderOptions(s);
  for (const command of [pictures, `explorer "${pictures}"`]) {
    await runFromStart(s, command);
    expect(title()).toBe("My Documents");
    expect(folderOptions.contains(s.document.activeElement)).toBeTrue();
  }
  await press(s, folderOptions.querySelector('[data-action="cancel"]'));
  await runFromStart(s, pictures);
  expect(title()).toBe("My Pictures");
});

// Like XP, a press on a disabled window leaves it inactive: its sheet is
// the active window and keeps the keys. The window does not minimize.
test("a press on a disabled window leaves it inactive, like XP", async () => {
  const s = await login(await loadShell());
  const folder = await openMyDocuments(s);
  const folderOptions = await openFolderOptions(s);
  for (const part of [".explorer-items", ".title-bar", ".minimize-btn"]) {
    await press(s, folder.querySelector(part));
    expect(folder.classList.contains("active")).toBeFalse();
    expect(folderOptions.classList.contains("active")).toBeTrue();
    expect(folderOptions.contains(s.document.activeElement)).toBeTrue();
    expect(folder.style.display === "none").toBeFalse();
  }
});

// Like ReactOS (CanBeMinimized in traywnd.cpp needs IsWindowEnabled),
// Show the Desktop and Minimize All leave a disabled window; here its sheet
// also stays visible because the shell cannot show a minimized dialog.
// The other windows minimize, and come back with Show the Desktop. The
// desktop gets the keys, and a press on the sheet gives them back.
test("Show the Desktop and Minimize All leave a disabled window, like ReactOS", async () => {
  const s = await login(await loadShell());
  const notepad = await openNotepad(s);
  const folder = await openMyDocuments(s);
  const folderOptions = await openFolderOptions(s);
  const shown = (element) => element.style.display !== "none";
  const sheetHasKeys = () => folderOptions.contains(s.document.activeElement);
  await showDesktop(s);
  expect(shown(notepad)).toBeFalse();
  expect(shown(folder)).toBeTrue();
  expect(overlayOf(folderOptions).hidden).toBeFalse();
  expect(sheetHasKeys()).toBeFalse();
  await showDesktop(s);
  expect(shown(notepad)).toBeTrue();
  await press(s, folderOptions.querySelector(".title-bar"));
  expect(sheetHasKeys()).toBeTrue();
  s.window.history.replaceState(null, "", "#");
  s.window.dispatchEvent(new s.window.HashChangeEvent("hashchange"));
  await settle();
  expect(shown(notepad)).toBeFalse();
  expect(shown(folder)).toBeTrue();
  expect(overlayOf(folderOptions).hidden).toBeFalse();
  expect(sheetHasKeys()).toBeFalse();
  await press(s, folderOptions.querySelector(".title-bar"));
  expect(sheetHasKeys()).toBeTrue();
});

// Like XP, a disabled window gets no mouse input: the wheel and the
// pointer do nothing there, and a drop finds no target (WindowFromPoint
// skips a disabled window), so a file from the computer is not added.
test("a disabled window gets no wheel, pointer moves or drops, like XP", async () => {
  const s = await login(await loadShell());
  const fs = s.window.VirtualFS;
  const folder = await openMyDocuments(s);
  await openFolderOptions(s);
  const list = folder.querySelector(".explorer-items");
  const reached = [];
  const types = [
    "pointerover",
    "pointerenter",
    "pointermove",
    "mouseover",
    "mouseenter",
    "mousemove",
    "wheel",
    "dragenter",
    "dragover",
    "drop",
  ];
  types.forEach((type) =>
    list.addEventListener(type, () => reached.push(type)),
  );
  const transfer = {
    types: ["Files"],
    files: [new s.window.File(["x"], "dropped.txt", { type: "text/plain" })],
    items: [],
    getData: () => "",
    dropEffect: "copy",
  };
  const events = types.map((type) => {
    const event = new s.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: transfer });
    list.dispatchEvent(event);
    return event;
  });
  await settle();
  expect(reached).toEqual([]);
  expect(events.every((event) => event.defaultPrevented)).toBeTrue();
  expect(transfer.dropEffect).toBe("none");
  expect(fs.findChild(fs.MY_DOCUMENTS, "dropped.txt")).toBeFalsy();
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

// Like XP, Calculator is active again when its Statistics Box gives the
// keys back, with RET or when the box closes.
test("a window is active again when its dialog gives the keys back", async () => {
  const s = await loadScientificShell();
  const { calculator, statistics } = await openStatistics(s);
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
  const s = await loadScientificShell();
  const { calculator, statistics } = await openStatistics(s);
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
  const s = await loadScientificShell();
  const { calculator, statistics } = await openStatistics(s);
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

// Like XP, dragging a desktop icon over a disabled window shows no drop
// highlight and leaves the file on the desktop.
test("dragging a desktop icon onto a disabled window is refused, like XP", async () => {
  const s = await login(await loadShell());
  const fs = s.window.VirtualFS;
  const folder = await openMyDocuments(s);
  await openFolderOptions(s);
  const icon = fs.createFile(fs.DESKTOP, "dragged.txt");
  await settle();
  const list = folder.querySelector(".explorer-items");
  s.document.elementsFromPoint = () => [list];
  const el = s.document.querySelector(
    `.desktop-icon[data-desktop-id="${icon.id}"]`,
  );
  let highlighted = false;
  for (const [type, at] of [
    ["pointerdown", 10],
    ["pointermove", 190],
    ["pointerup", 190],
  ]) {
    el.dispatchEvent(
      new s.window.PointerEvent(type, {
        button: 0,
        pointerId: 1,
        clientX: at,
        clientY: at,
        bubbles: true,
      }),
    );
    if (type === "pointermove")
      highlighted = list.classList.contains("drop-target");
  }
  await settle();
  expect(highlighted).toBeFalse();
  expect(fs.getNode(icon.id).parent).toBe(fs.DESKTOP);
});

// Like XP (Wine defwnd.c), the click that ends a Move on a dialog or
// window only ends the move and never clicks the control under it.
test("the click that ends Move does not click the control under the pointer, like XP", async () => {
  const s = await login(await loadShell());
  const userClick = (el) => {
    for (const type of [
      "pointerdown",
      "mousedown",
      "pointerup",
      "mouseup",
      "click",
    ]) {
      const Ctor = type.startsWith("pointer")
        ? s.window.PointerEvent
        : s.window.MouseEvent;
      el.dispatchEvent(
        new Ctor(type, {
          bubbles: true,
          cancelable: true,
          button: 0,
          pointerId: 1,
          clientX: 50,
          clientY: 50,
        }),
      );
    }
  };
  const notepad = await openNotepad(s);
  await openMyDocuments(s);
  const folderOptions = await openFolderOptions(s);

  // Dialog Move ended by clicking its own Cancel button.
  key(s, s.document.activeElement, " ", { altKey: true, code: "Space" });
  await settle();
  key(s, s.document.activeElement, "m");
  await settle();
  const cancel = [...folderOptions.querySelectorAll("button")].find((b) =>
    /cancel/i.test(b.textContent),
  );
  userClick(cancel);
  expect(folderOptions.isConnected).toBeTrue();
  // Immediately after, a normal click closes the sheet.
  userClick(cancel);
  await settle();
  expect(folderOptions.isConnected).toBeFalse();

  // Dialog Move ended by clicking Notepad's close button.
  const folderOptions2 = await openFolderOptions(s);
  key(s, s.document.activeElement, " ", { altKey: true, code: "Space" });
  await settle();
  key(s, s.document.activeElement, "m");
  await settle();
  const close = notepad.querySelector(".close-btn");
  userClick(close);
  await settle();
  expect(notepad.isConnected).toBeTrue();
  expect(folderOptions2.isConnected).toBeTrue();
  await click(
    [...folderOptions2.querySelectorAll("button")].find((b) =>
      /cancel/i.test(b.textContent),
    ),
  );

  // Dialog Move ended by pointerdown + pointerup without click cleans up.
  const folderOptions3 = await openFolderOptions(s);
  key(s, s.document.activeElement, " ", { altKey: true, code: "Space" });
  await settle();
  key(s, s.document.activeElement, "m");
  await settle();
  const cancel3 = [...folderOptions3.querySelectorAll("button")].find((b) =>
    /cancel/i.test(b.textContent),
  );
  cancel3.dispatchEvent(
    new s.window.PointerEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      button: 0,
      pointerId: 1,
    }),
  );
  cancel3.dispatchEvent(
    new s.window.PointerEvent("pointerup", {
      bubbles: true,
      cancelable: true,
      button: 0,
      pointerId: 1,
    }),
  );
  await settle();
  userClick(cancel3);
  await settle();
  expect(folderOptions3.isConnected).toBeFalse();

  // Window Move ended by clicking Notepad's close button.
  const editor = notepad.querySelector("textarea");
  editor.focus();
  await settle();
  key(s, editor, " ", { altKey: true, code: "Space" });
  await settle();
  s.document.querySelector('#window-system-menu [data-command="move"]').click();
  await settle();
  userClick(close);
  expect(notepad.isConnected).toBeTrue();
  // Next click closes Notepad normally.
  userClick(close);
  await settle();
  expect(notepad.isConnected).toBeFalse();
});

// On a Mac, Option+Space types a no-break space ("\u00a0") in a text box
// instead of opening a system menu, while outside a text box it still opens
// the system menu.
test("Option+Space types in a text box on a Mac instead of opening the system menu", async () => {
  const s = await login(await loadShell());
  Object.defineProperty(s.window.navigator, "platform", {
    configurable: true,
    value: "MacIntel",
  });
  const run = await openRun(s);
  const input = run.querySelector(".shell-dialog-input");
  input.focus();
  const inRun = key(s, input, "\u00a0", { altKey: true, code: "Space" });
  await settle();
  expect(inRun.defaultPrevented).toBeFalse();
  expect(run.querySelector(".dlg-system-menu")).toBeNull();

  // Outside a text box on a Mac, Option+Space opens the dialog system menu.
  const cancel = run.querySelector('[data-action="cancel"]');
  cancel.focus();
  const onBtn = key(s, cancel, "\u00a0", { altKey: true, code: "Space" });
  await settle();
  expect(onBtn.defaultPrevented).toBeTrue();
  expect(run.querySelector(".dlg-system-menu")).not.toBeNull();
  key(s, s.document.activeElement, "Escape");
  await settle();
  await click(cancel);

  // In Notepad's text area on a Mac, Option+Space also types.
  const notepad = await openNotepad(s);
  const editor = notepad.querySelector("textarea");
  editor.focus();
  const inNotepad = key(s, editor, "\u00a0", { altKey: true, code: "Space" });
  await settle();
  expect(inNotepad.defaultPrevented).toBeFalse();
  expect(s.document.getElementById("window-system-menu").hidden).toBeTrue();
});

// When a removed control triggers the active-window fallback while a disabled
// window's sheet is active, focus must stay in the sheet instead of falling
// back to the desktop.
test("the active-window fallback keeps keys on a disabled window's sheet", async () => {
  const s = await login(await loadShell());
  await openMyDocuments(s);
  const folderOptions = await openFolderOptions(s);
  // Simulate Chrome moving focus to body when a focused control is removed
  // from the DOM while the disabled window is focusedGameId.
  const transient = s.document.createElement("button");
  s.document.body.append(transient);
  transient.focus();
  transient.blur();
  transient.remove();
  await settle();
  expect(folderOptions.contains(s.document.activeElement)).toBeTrue();
});

// Ending window Move by clicking a disabled window must not raise its sheet
// or stick pointerHeld, and cancelled/blurred or right-click Move endings must
// clean up without firing a context menu or swallowing the next real click.
test("Move/Size teardown handles disabled windows, pointercancel, blur, and right-click", async () => {
  const s = await login(await loadShell());
  const dispatchPointer = (el, type, extra = {}) => {
    const Ctor = type.startsWith("pointer")
      ? s.window.PointerEvent
      : s.window.MouseEvent;
    return el.dispatchEvent(
      new Ctor(type, {
        bubbles: true,
        cancelable: true,
        button: 0,
        pointerId: 1,
        clientX: 50,
        clientY: 50,
        ...extra,
      }),
    );
  };
  const userClick = (el) => {
    for (const type of [
      "pointerdown",
      "mousedown",
      "pointerup",
      "mouseup",
      "click",
    ])
      dispatchPointer(el, type);
  };

  // 1. Clicking a disabled window while Notepad is in Move mode keeps Notepad
  // active and above the disabled window's sheet.
  const folder = await openMyDocuments(s);
  const folderOptions = await openFolderOptions(s);
  const notepad = await openNotepad(s);
  const editor = notepad.querySelector("textarea");
  editor.focus();
  await settle();
  const notepadZBefore = Number(notepad.style.zIndex);
  key(s, editor, " ", { altKey: true, code: "Space" });
  await settle();
  s.document.querySelector('#window-system-menu [data-command="move"]').click();
  await settle();
  userClick(folder);
  await settle();
  expect(notepad.classList.contains("active")).toBeTrue();
  expect(Number(folderOptions.style.zIndex)).toBeLessThan(notepadZBefore + 1);
  expect(folderOptions.classList.contains("active")).toBeFalse();

  // 2. Right-click ending Move mode on the desktop must not open the desktop
  // context menu or fire auxclick.
  key(s, editor, " ", { altKey: true, code: "Space" });
  await settle();
  s.document.querySelector('#window-system-menu [data-command="move"]').click();
  await settle();
  const desktop = s.document.getElementById("desktop-icons");
  let auxClicked = false;
  const onAux = () => {
    auxClicked = true;
  };
  desktop.addEventListener("auxclick", onAux);
  dispatchPointer(desktop, "pointerdown", { button: 2 });
  dispatchPointer(desktop, "mousedown", { button: 2 });
  dispatchPointer(desktop, "pointerup", { button: 2 });
  dispatchPointer(desktop, "mouseup", { button: 2 });
  dispatchPointer(desktop, "auxclick", { button: 2 });
  dispatchPointer(desktop, "contextmenu", { button: 2 });
  desktop.removeEventListener("auxclick", onAux);
  await settle();
  expect(auxClicked).toBeFalse();
  expect(s.document.getElementById("desktop-context-menu").hidden).toBeTrue();

  // 3. pointercancel during Move-ending press must clean up swallowPressRelease
  // so the very next real click on Cancel closes Folder Options.
  const cancel = [...folderOptions.querySelectorAll("button")].find((b) =>
    /cancel/i.test(b.textContent),
  );
  cancel.focus();
  await settle();
  key(s, cancel, " ", { altKey: true, code: "Space" });
  await settle();
  key(s, s.document.activeElement, "m");
  await settle();
  dispatchPointer(cancel, "pointerdown");
  dispatchPointer(cancel, "pointercancel");
  await settle();
  userClick(cancel);
  await settle();
  expect(folderOptions.isConnected).toBeFalse();

  // 4. Window blur during Move-ending press must also clean up.
  const folderOptions2 = await openFolderOptions(s);
  const cancel2 = [...folderOptions2.querySelectorAll("button")].find((b) =>
    /cancel/i.test(b.textContent),
  );
  key(s, s.document.activeElement, " ", { altKey: true, code: "Space" });
  await settle();
  key(s, s.document.activeElement, "m");
  await settle();
  dispatchPointer(cancel2, "pointerdown");
  s.window.dispatchEvent(new s.window.Event("blur"));
  await settle();
  userClick(cancel2);
  await settle();
  expect(folderOptions2.isConnected).toBeFalse();
});
