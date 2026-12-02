import { applicationMetadata } from "./metadata.js";
import { defineApplication } from "../core/application.js";
import { wireMenuBar } from "../core/menu-bar.js";

const mountNotepad = (context, instance) => {
  const { file, window: win } = instance;
  const { dialogs: XPDialogs, fileOps, fs, setAccessKeyText } = context;
  const el = win.el;
  const content = document.createElement("div");
  content.className = "notepad-content";

  const menuBar = document.createElement("div");
  menuBar.className = "notepad-menu-bar";
  menuBar.setAttribute("role", "menubar");
  const editor = document.createElement("textarea");
  // The text gets the keys when the window becomes active.
  editor.dataset.defaultFocus = "";
  editor.className = "notepad-editor";
  editor.setAttribute("aria-label", "Notepad document");
  editor.spellcheck = false;
  editor.wrap = "off";
  const status = document.createElement("div");
  status.className = "notepad-status";
  status.hidden = true;
  content.append(menuBar, editor, status);
  win.nodeId = null;
  win.dirty = false;
  let savedContent = "";
  // The name of a document dropped from the computer. It has no file here
  // until Save As writes one.
  let looseName = null;

  // Like XP's GetFileTitle, the title hides a known extension when Folder
  // Options hide it.
  const updateTitle = () => {
    const node = win.nodeId && fs.getNode(win.nodeId);
    const documentName = node
      ? XPDialogs.displayName(node)
      : looseName
        ? XPDialogs.displayFileName(looseName)
        : "Untitled";
    const title = `${documentName} - Notepad`;
    context.setTitle(title);
  };

  const updateStatus = () => {
    const beforeCaret = editor.value.slice(0, editor.selectionStart);
    const lines = beforeCaret.split("\n");
    status.textContent = `Ln ${lines.length}, Col ${lines.at(-1).length + 1}`;
  };

  const loadDocument = (node, loose = null) => {
    win.nodeId = node?.id || null;
    looseName = loose?.name ?? null;
    editor.value = node ? fs.getContent(node.id) || "" : (loose?.text ?? "");
    // A new value puts the caret at the end. XP opens a file at its start.
    editor.setSelectionRange(0, 0);
    editor.scrollTop = 0;
    editor.scrollLeft = 0;
    savedContent = editor.value;
    win.dirty = false;
    updateTitle();
    updateStatus();
    // Like XP, a file that opens, such as by a drop on a window that is
    // behind another one, does not bring the window to the top.
    context.giveKeys(editor);
  };

  const saveAs = async () => {
    const current = win.nodeId && fs.getNode(win.nodeId);
    const result = await XPDialogs.saveFile({
      title: "Save As",
      startFolder: current?.parent || fs.MY_DOCUMENTS,
      // The Recycle Bin can rename a deleted file. Save As suggests the
      // name the user gave it.
      defaultName:
        current?.originalName || current?.name || looseName || "Untitled.txt",
      filter: [".txt"],
      defaultExtension: ".txt",
    });
    if (!result) return false;
    const { name } = result;
    const contentToSave = editor.value;
    try {
      // The file is found again when Notepad writes, after the Replace
      // question.
      const target = await fileOps.writeFile(
        result.parentId,
        name,
        contentToSave,
      );
      win.nodeId = target.id;
      savedContent = contentToSave;
      win.dirty = editor.value !== savedContent;
      updateTitle();
      return !win.dirty;
    } catch (error) {
      XPDialogs.alert(
        error.message || "The file could not be saved.",
        "Notepad",
        "error",
      );
      return false;
    }
  };

  const save = async () => {
    const node = win.nodeId && fs.getNode(win.nodeId);
    // A deleted file is in the Recycle Bin: Save asks where to save it.
    if (!node || fs.isInRecycleBin(node.id)) return saveAs();
    const contentToSave = editor.value;
    try {
      await fs.setContent(node.id, contentToSave, {
        expectedContent: savedContent,
        keepOriginalTextIfUnchanged: true,
      });
      savedContent = contentToSave;
      win.dirty = editor.value !== savedContent;
      updateTitle();
      return !win.dirty;
    } catch (error) {
      await XPDialogs.alert(
        error.message || "The file could not be saved.",
        "Notepad",
        "error",
      );
      return false;
    }
  };

  const confirmSaveChanges = async () => {
    if (!win.dirty) return true;
    const node = win.nodeId && fs.getNode(win.nodeId);
    // The question names the file by its full path, with its extension,
    // like ReactOS notepad dialog.c, where AlertFileNotSaved gets
    // Globals.szFileName.
    const answer = await XPDialogs.message({
      title: "Notepad",
      text: `The text in the ${node ? fs.getPath(node.id) : looseName || "Untitled"} file has changed.\n\nDo you want to save the changes?`,
      icon: "warning",
      buttons: XPDialogs.BUTTON_SETS.yesNoCancel,
      defaultButton: "yes",
    });
    if (answer === "cancel") return false;
    if (answer === "no") return true;
    return save();
  };

  const insertText = (text) => {
    editor.setRangeText(
      text,
      editor.selectionStart,
      editor.selectionEnd,
      "end",
    );
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  };

  const commands = {
    new: async () => {
      if (await confirmSaveChanges()) loadDocument(null);
    },
    open: async () => {
      if (!(await confirmSaveChanges())) return;
      const chosen = await XPDialogs.openFile({
        title: "Open",
        startFolder: fs.MY_DOCUMENTS,
        filter: [".txt"],
      });
      if (chosen) loadDocument(chosen);
    },
    save,
    "save-as": saveAs,
    exit: () => context.close(),
    undo: () => {
      editor.focus();
      document.execCommand("undo");
    },
    cut: async () => {
      const selected = editor.value.slice(
        editor.selectionStart,
        editor.selectionEnd,
      );
      if (selected) {
        await navigator.clipboard?.writeText(selected);
        insertText("");
      }
    },
    copy: () =>
      navigator.clipboard?.writeText(
        editor.value.slice(editor.selectionStart, editor.selectionEnd),
      ),
    paste: async () => {
      const text = await navigator.clipboard?.readText();
      if (typeof text === "string") insertText(text);
    },
    delete: () => insertText(""),
    "select-all": () => {
      editor.focus();
      editor.select();
      updateStatus();
    },
    "time-date": () => insertText(new Date().toLocaleString()),
    "word-wrap": (item) => {
      const enabled = editor.wrap === "off";
      editor.wrap = enabled ? "soft" : "off";
      editor.classList.toggle("word-wrap", enabled);
      item.classList.toggle("checked", enabled);
      item.setAttribute("aria-checked", String(enabled));
    },
    "status-bar": (item) => {
      status.hidden = !status.hidden;
      item.classList.toggle("checked", !status.hidden);
      item.setAttribute("aria-checked", String(!status.hidden));
    },
    about: () =>
      XPDialogs.alert("Microsoft Windows XP\nNotepad", "About Notepad", "info"),
  };

  const menuDefinitions = [
    [
      "&File",
      [
        ["&New", "new", "Ctrl+N"],
        ["&Open...", "open", "Ctrl+O"],
        ["&Save", "save", "Ctrl+S"],
        ["Save &As...", "save-as", ""],
        ["-", "", ""],
        ["E&xit", "exit", ""],
      ],
    ],
    [
      "&Edit",
      [
        ["&Undo", "undo", "Ctrl+Z"],
        ["-", "", ""],
        ["Cu&t", "cut", "Ctrl+X"],
        ["&Copy", "copy", "Ctrl+C"],
        ["&Paste", "paste", "Ctrl+V"],
        ["De&lete", "delete", "Del"],
        ["-", "", ""],
        ["Select &All", "select-all", "Ctrl+A"],
        ["Time/&Date", "time-date", "F5"],
      ],
    ],
    ["F&ormat", [["&Word Wrap", "word-wrap", "", false]]],
    ["&View", [["&Status Bar", "status-bar", "", false]]],
    ["&Help", [["&About Notepad", "about", ""]]],
  ];

  const menus = wireMenuBar({
    windowElement: el,
    bar: menuBar,
    showMenu: (button) => {
      const menu = button.nextElementSibling;
      menu.hidden = false;
      return menu;
    },
  });

  menuDefinitions.forEach(([label, items]) => {
    const group = document.createElement("div");
    group.className = "notepad-menu-group";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "notepad-menu-button";
    button.setAttribute("role", "menuitem");
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    setAccessKeyText(button, label);
    const menu = document.createElement("div");
    menu.className = "notepad-menu";
    menu.setAttribute("role", "menu");
    menu.hidden = true;
    items.forEach(([itemLabel, command, shortcut, checked]) => {
      if (itemLabel === "-") {
        const separator = document.createElement("div");
        separator.className = "notepad-menu-separator";
        menu.appendChild(separator);
        return;
      }
      const item = document.createElement("button");
      item.type = "button";
      item.className = "notepad-menu-item";
      item.dataset.command = command;
      const checkable = typeof checked === "boolean";
      item.setAttribute("role", checkable ? "menuitemcheckbox" : "menuitem");
      if (checkable) {
        item.classList.toggle("checked", checked);
        item.setAttribute("aria-checked", String(checked));
      }
      const check = document.createElement("span");
      check.className = "notepad-menu-check";
      check.textContent = "✓";
      const text = document.createElement("span");
      setAccessKeyText(text, itemLabel);
      const key = document.createElement("span");
      key.className = "notepad-menu-shortcut";
      key.textContent = shortcut;
      item.append(check, text, key);
      item.addEventListener("click", () => {
        menus.close();
        commands[command]?.(item);
      });
      menu.appendChild(item);
    });
    group.append(button, menu);
    menuBar.appendChild(group);
  });

  editor.addEventListener("input", () => {
    win.dirty = true;
    updateStatus();
  });
  ["click", "keyup", "select"].forEach((eventName) =>
    editor.addEventListener(eventName, updateStatus),
  );
  el.addEventListener("keydown", (event) => {
    if (event.ctrlKey && XPDialogs.shortcutKeyOf(event) === "s") {
      event.preventDefault();
      save();
    } else if (event.ctrlKey && XPDialogs.shortcutKeyOf(event) === "o") {
      event.preventDefault();
      commands.open();
    } else if (event.ctrlKey && XPDialogs.shortcutKeyOf(event) === "n") {
      event.preventDefault();
      commands.new();
    } else if (event.key === "F5") {
      event.preventDefault();
      commands["time-date"]();
    }
  });

  // Opens a file, like XP: Notepad asks first when its text has changed.
  // The file can go away or move while the question is open. Notepad then
  // looks for it at its old path, and does not find it.
  const openAfterQuestion = async (node) => {
    const path = context.pathOf(node.id);
    if (!(await confirmSaveChanges())) return false;
    if (context.pathOf(node.id) !== path) {
      await XPDialogs.alert(
        `Cannot find the ${path} file.\n\nCheck the file name and try again.`,
        "Notepad",
        "warning",
      );
      return false;
    }
    loadDocument(node);
    return true;
  };
  // Like XP, a file dropped on Notepad opens in it. A folder does not open.
  const openDroppedItems = (ids) => {
    const node = ids.map((id) => fs.getNode(id)).find(Boolean);
    if (node?.type === "file") void openAfterQuestion(node);
  };
  const openComputerFile = async (dropped) => {
    if (!(await confirmSaveChanges())) return;
    try {
      loadDocument(null, { name: dropped.name, text: await dropped.text() });
    } catch (error) {
      await XPDialogs.alert(
        error.message || `Cannot open the ${dropped.name} file.`,
        "Notepad",
        "error",
      );
    }
  };
  const { ITEM_DRAG_TYPE } = XPDialogs;
  const takesDrop = (event) =>
    XPDialogs.takesItemDrag(event, ["Files", ITEM_DRAG_TYPE]);
  el.dataset.dropAction = "items";
  // A drag of items keeps the effect that its window allows, so the drop
  // comes.
  ["dragenter", "dragover"].forEach((type) =>
    el.addEventListener(type, (event) => {
      if (!takesDrop(event)) return;
      event.preventDefault();
      if (!event.dataTransfer.types.includes(ITEM_DRAG_TYPE))
        event.dataTransfer.dropEffect = "copy";
    }),
  );
  el.addEventListener("drop", (event) => {
    if (!takesDrop(event)) return;
    event.preventDefault();
    // An item from a window can also carry a file, such as a picture that
    // the browser drags. The item comes first.
    if (event.dataTransfer.types.includes(ITEM_DRAG_TYPE))
      openDroppedItems(XPDialogs.droppedItemIds(event));
    else openComputerFile(event.dataTransfer.files[0]);
  });
  // Desktop icons move with the pointer, not with a browser drag.
  el.addEventListener("itemsdrop", (event) =>
    openDroppedItems(event.detail.ids),
  );

  loadDocument(file);
  return {
    element: content,
    beforeClose: confirmSaveChanges,
    openFile: openAfterQuestion,
    unmount() {},
  };
};

export const notepadApplication = defineApplication({
  ...applicationMetadata,
  mount: mountNotepad,
});
