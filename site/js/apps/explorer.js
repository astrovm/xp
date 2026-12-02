"use strict";

// ============================================
// Virtual Filesystem integration
// ============================================

const fs = window.VirtualFS;
const fileOps = window.FileOperations;

const refreshInstalledGames = async (installedGames) => {
  const nextIds = new Set(Object.keys(installedGames));
  const removedFileIds = [];
  installedGameIds.forEach((gameId) => {
    if (nextIds.has(gameId)) return;
    closeGameWindow(gameId);
    if (fs.canWrite)
      removedFileIds.push(...fs.findByApp(gameId).map((node) => node.id));
    delete gamesList[gameId];
    const favorites = getFavorites().filter((id) => id !== gameId);
    setFavorites(favorites);
  });
  if (removedFileIds.length)
    await fs.transaction(() => removedFileIds.forEach((id) => fs.destroy(id)));
  Object.entries(installedGames).forEach(([gameId, game]) => {
    gamesList[gameId] = game;
  });
  installedGameIds.clear();
  nextIds.forEach((gameId) => installedGameIds.add(gameId));

  if (!shellInitialized) return;
  await syncGameFiles();
  buildDesktopIcons();
  if (!document.getElementById("start-menu").hidden) buildPinnedPrograms();
  const internetWindow = openWindows.get("__internet-games");
  if (internetWindow) renderInstalledInternetGames(internetWindow);
  const linkedGameId = getHashGameId();
  if (linkedGameId && !openWindows.has(linkedGameId))
    openLinkedGame(linkedGameId);
};

const initializeGameLibrary = async () => {
  try {
    gameLibrary = window.AstroGameLibrary.createManager();
    gameLibrary.subscribe((games) => {
      void refreshInstalledGames(games).catch((error) => console.error(error));
    });
    await refreshInstalledGames(await gameLibrary.initialize());
    gameLibraryReady = true;
  } catch (error) {
    console.error("Internet Games initialization failed:", error);
    gameLibraryError = error;
  }
};

// Shared names understood by Run, Search, and the shell. Keep these routes in
// one place so adding a simulated application does not create another parser.
const SHELL_COMMANDS = [
  {
    id: "documents",
    title: "My Documents",
    aliases: ["documents", "my documents"],
    run: () => openSystemWindow("__my-documents"),
  },
  {
    id: "pictures",
    title: "My Pictures",
    aliases: ["pictures", "my pictures"],
    run: () => openSystemWindow("__my-pictures"),
  },
  {
    id: "music",
    title: "My Music",
    aliases: ["music", "my music"],
    run: () => openSystemWindow("__my-music"),
  },
  {
    id: "computer",
    title: "My Computer",
    aliases: ["computer", "my computer"],
    run: () => openSystemWindow("__my-computer"),
  },
  {
    id: "control-panel",
    title: "Control Panel",
    aliases: ["control panel"],
    run: () => openControlPanel(),
  },

  {
    id: "notepad",
    title: "Notepad",
    aliases: ["notepad"],
    run: () => openNotepad(),
  },
  {
    id: "search",
    title: "Search",
    aliases: ["search"],
    run: () => openSystemWindow("__search"),
  },
  {
    id: "internet-games",
    title: "Internet Games",
    aliases: ["internet games", "game store", "games online"],
    run: () => openSystemWindow("__internet-games"),
  },
  { id: "run", title: "Run", aliases: ["run"], run: () => openRunDialog() },
];

const normalizeShellCommand = (value) => value.trim().toLowerCase();
const resolveShellCommand = (value) => {
  // Run never asks for an empty command.
  const command = normalizeShellCommand(value);
  const shell = SHELL_COMMANDS.find((entry) => entry.aliases.includes(command));
  if (shell) return { kind: "application", title: shell.title, run: shell.run };
  const gameId = Object.keys(gamesList).find(
    (id) =>
      id.toLowerCase() === command ||
      formatGameTitle(id).toLowerCase() === command,
  );
  if (gameId)
    return {
      kind: "game",
      title: formatGameTitle(gameId),
      run: () => openGameWindow(gameId),
    };
  // Like XP, one pair of quotes around a path, as Browse and a drop give
  // it, is not part of the path.
  const node = findRunNode(
    String(value)
      .trim()
      .replace(/^"(.*)"$/, "$1"),
  );
  if (node)
    return {
      kind: node.type === "folder" ? "folder" : "file",
      title: node.name,
      run: () => fs.open(node.id),
    };
  // Else the first word, or a quoted name, is a program, and the rest is
  // what it opens, like `notepad "C:\a b.txt"`.
  const { program, args } = splitShellCommand(value);
  const programId = RUN_PROGRAMS[program.toLowerCase()];
  if (!programId) return null;
  return {
    kind: "application",
    title: program,
    run: () => runProgram(programId, args),
  };
};

// A program starts in a folder: XP's Run starts it in the user's profile
// folder, and the Command Prompt in its current folder. A path with no
// drive, such as "a.txt", is in that folder. A path that starts with "\"
// is on the drive of that folder.
const runFullPath = (path, base = fs.getPath(fs.USER_PROFILE)) =>
  /^[a-z]:/i.test(path)
    ? path
    : path.startsWith("\\")
      ? `${base.slice(0, 2)}${path}`
      : `${base.replace(/\\$/, "")}\\${path}`;

// Like XP, Run cannot find an item by its place in the Recycle Bin. A path
// that is not in the start folder can also start at My Computer, such as
// "Local Disk (C:)\WINDOWS".
const findRunNode = (path, base) => {
  const nodeId =
    fs.resolvePath(runFullPath(path, base)) || fs.resolvePath(path);
  return nodeId && !isDeletedNode(nodeId) ? fs.getNode(nodeId) : null;
};

// The program names that XP's Run knows, with or without .exe.
const RUN_PROGRAMS = Object.fromEntries(
  [
    ["calc", "__calculator"],
    ["cmd", "__command-prompt"],
    ["explorer", "explorer"],
    ["freecell", "__freecell"],
    ["mshearts", "__hearts"],
    ["mspaint", "__paint"],
    ["notepad", "__notepad"],
    ["pbrush", "__paint"],
    ["pinball", "__pinball"],
    ["sndvol32", "__volume-control"],
    ["sol", "__solitaire"],
    ["spider", "__spider-solitaire"],
    ["taskmgr", "__task-manager"],
    ["winmine", "__minesweeper"],
  ].flatMap(([name, id]) => [
    [name, id],
    [`${name}.exe`, id],
  ]),
);

// A command's program, quoted or up to the first space, and the rest.
const splitShellCommand = (value) => {
  const [, quoted, plain, args] = /^(?:"([^"]*)"?|(\S+))\s*(.*)$/.exec(
    String(value).trim(),
  );
  return { program: quoted ?? plain, args };
};

// The path in a program's arguments: the first quoted text, or else all of
// them, like XP's Notepad.
const runArgumentPath = (args) => /^"([^"]*)"?/.exec(args)?.[1] ?? args;

// Opens a program with the item that its arguments name, like XP. base is
// the path of the folder that the program starts in. A missing item gets
// the program's own message. opened gets the window when a new one opens.
const runProgram = (programId, args, base, opened) => {
  if (programId === "explorer") return runExplorer(args, base);
  if (programId === "__command-prompt") return runCommandPrompt(args, opened);
  const path = runArgumentPath(args);
  const application = window.XPApplicationRegistry.get(programId);
  if (application.kind === "system")
    return openSystemWindow(programId, { opened });
  if (path && programId === "__notepad") return runNotepad(path, base, opened);
  // XP's Hearts takes no arguments. It shows an empty error and does not
  // start.
  if (path && programId === "__hearts")
    return XPDialogs.alert("", "The Microsoft Hearts Network", "error");
  // Calculator and the other games do not use their arguments, like XP.
  if (!path || programId !== "__paint")
    return openXPProgram(programId, { opened });
  const node = findRunNode(path, base);
  if (node?.type === "file")
    return openXPProgram(programId, { file: node, opened });
  return XPDialogs.alert(
    `${path} was not found.`,
    application.title,
    "warning",
  );
};

// XP's Explorer takes its switches and its path split by commas:
// - /e shows the Folders bar.
// - /root,<folder> opens that folder.
// - /select,<item> opens the folder of the item, with the item selected.
// - /n opens a new window. Here Explorer has one window, so it does
//   nothing.
// Like XP, a comma in quotes is part of the path, the quotes are not, and
// a path can have spaces with no quotes. With no path, Explorer opens My
// Documents with the Folders bar. A path of a file opens the file.
const runExplorer = (args, base) => {
  const parts = (args.match(/(?:"[^"]*"?|[^,"])+/g) ?? [])
    .map((part) => part.replaceAll('"', "").trim())
    .filter(Boolean);
  let folders = !parts.length;
  let select = false;
  let path = "";
  for (const part of parts) {
    const flag = part.toLowerCase();
    if (flag === "/e") folders = true;
    else if (flag === "/select") select = true;
    else if (flag !== "/n" && flag !== "/root") path = part;
  }
  const node = path ? findRunNode(path, base) : fs.getNode(fs.MY_DOCUMENTS);
  if (!node)
    return XPDialogs.alert(
      `The path '${path}' does not exist or is not a directory.`,
      "Windows Explorer",
      "warning",
    );
  if (select)
    return openSystemWindow("__my-documents", {
      folderId: node.parent,
      folders,
      selectId: node.id,
    });
  if (node.type !== "folder") return fs.open(node.id);
  return openSystemWindow("__my-documents", { folderId: node.id, folders });
};

// XP's cmd opens a new window each time. The window reads its arguments,
// such as "/c dir" or "/k dir", like cmd.exe.
const runCommandPrompt = (args, opened) =>
  openXPProgram("__command-prompt", { arguments: args, opened });

// XP's Notepad opens the file. A name with no extension that no file has
// gets ".txt", like XP: "notepad foo" opens or asks for "foo.txt".
const runNotepad = (path, base, opened) => {
  const node = findRunNode(path, base);
  if (node?.type === "file")
    return openXPProgram("__notepad", { file: node, opened });
  const named = path.split("\\").at(-1).includes(".") ? path : `${path}.txt`;
  const file = findRunNode(named, base);
  if (file?.type === "file")
    return openXPProgram("__notepad", { file, opened });
  return createNotepadFile(named, base, opened);
};

// Runs a program that XP has by its name, such as "notepad" or
// "winmine.exe", from the folder with the path base. The Command Prompt
// uses it. It is false for a name that is not a program, else a promise
// that ends when the program has opened its window, if it opens one.
// opened gets that window. A message, such as Hearts' error, is no
// window. Like XP, explorer.exe gives its folder to the Explorer that
// runs and ends at once, so it has no window.
const runNamedProgram = (name, args, base, opened) => {
  const programId = RUN_PROGRAMS[name.toLowerCase()];
  if (!programId) return false;
  return Promise.resolve(
    runProgram(programId, args, base, programId === "explorer" ? null : opened),
  );
};

// XP's Notepad offers to create a file that Run names but that does not
// exist. No opens an empty Notepad, and Cancel opens nothing. It gives the
// Notepad window, or null: like XP, Notepad asks in its own process, so
// START /WAIT and /MAX act on the window that opens after the question.
const createNotepadFile = async (path, base, opened) => {
  const answer = await XPDialogs.message({
    title: "Notepad",
    text: `Cannot find the ${path} file.\n\nDo you want to create a new file?`,
    icon: "warning",
    buttons: XPDialogs.BUTTON_SETS.yesNoCancel,
  });
  if (answer === "cancel") return null;
  if (answer === "no") return openXPProgram("__notepad", { opened });
  const fullPath = runFullPath(path, base);
  const separator = fullPath.lastIndexOf("\\");
  const parent = findRunNode(fullPath.slice(0, separator));
  try {
    if (parent?.type !== "folder")
      throw new Error("The system cannot find the path specified.");
    // With stored documents, a change ends after the browser stores it.
    const file = await fileOps.createFile(
      parent.id,
      fullPath.slice(separator + 1),
    );
    return openXPProgram("__notepad", { file, opened });
  } catch (error) {
    await XPDialogs.alert(error.message, "Notepad", "error");
    return null;
  }
};

const RUN_HISTORY_KEY = "runHistory";
const getRunHistory = () =>
  readJsonStorage(
    RUN_HISTORY_KEY,
    [],
    (history) =>
      Array.isArray(history) &&
      history.every((entry) => typeof entry === "string"),
  ).slice(0, 10);
// Run only remembers commands that resolved, so the text is never empty.
const rememberRunCommand = (value) => {
  const text = value.trim();
  const history = getRunHistory().filter(
    (entry) => entry.toLowerCase() !== text.toLowerCase(),
  );
  writeJsonStorage(RUN_HISTORY_KEY, [text, ...history].slice(0, 10));
};

const searchVirtualNodes = ({ query, locationId, type }) => {
  const wanted = normalizeShellCommand(query);
  const matches = (name) => !wanted || name.toLowerCase().includes(wanted);
  const results = [];
  const representedGameIds = new Set();
  // Search starts from a protected folder and walks VirtualFS's tree, which
  // has no cycles or dangling children.
  const pending = [locationId];
  while (pending.length) {
    const id = pending.pop();
    const node = fs.getNode(id);
    if (
      id !== locationId &&
      matches(node.name) &&
      (type === "all" ||
        (type === "files" && node.type === "file") ||
        (type === "folders" && node.type === "folder") ||
        (type === "games" && !!node.app))
    ) {
      results.push({ kind: node.app ? "game-file" : node.type, node });
      if (node.app) representedGameIds.add(node.app);
    }
    if (node.type === "folder")
      fs.getChildren(id).forEach((child) => pending.push(child.id));
  }
  if (type === "all" || type === "games") {
    Object.keys(gamesList)
      .filter(
        (id) => !representedGameIds.has(id) && matches(formatGameTitle(id)),
      )
      .forEach((gameId) => {
        results.push({ kind: "game", gameId, title: formatGameTitle(gameId) });
      });
  }
  if (type === "all" || type === "applications") {
    SHELL_COMMANDS.filter((entry) => matches(entry.title)).forEach((entry) => {
      results.push({ kind: "application", command: entry, title: entry.title });
    });
  }
  return results.sort((a, b) =>
    (a.title || a.node.name).localeCompare(b.title || b.node.name),
  );
};

const wireSearchCompanion = (win) => {
  const content = win.el.querySelector(".search-companion-content");
  const startPanel = content.querySelector(".search-start-panel");
  const formPanel = content.querySelector(".search-form-panel");
  const query = content.querySelector("#search-filename");
  const location = content.querySelector("#search-location");
  const type = content.querySelector("#search-type");
  const status = content.querySelector(".search-results-status");
  const list = content.querySelector(".search-results-list");
  const showForm = (kind) => {
    startPanel.hidden = true;
    formPanel.hidden = false;
    type.value = ["media", "documents"].includes(kind) ? "files" : "all";
    query.focus();
  };
  content.querySelectorAll("[data-search-kind]").forEach((button) => {
    button.addEventListener("click", () => showForm(button.dataset.searchKind));
  });
  content
    .querySelector('[data-search-action="back"]')
    .addEventListener("click", () => {
      formPanel.hidden = true;
      startPanel.hidden = false;
    });
  [
    [fs.MY_COMPUTER, "My Computer"],
    [fs.DESKTOP, "Desktop"],
    [fs.MY_DOCUMENTS, "My Documents"],
    [fs.MY_PICTURES, "My Pictures"],
    [fs.MY_MUSIC, "My Music"],
  ]
    .filter(([id]) => fs.getNode(id))
    .forEach(([id, label]) => {
      const option = new Option(label, id);
      location.appendChild(option);
    });
  const openResult = (result) => {
    if (result.gameId) return openGameWindow(result.gameId);
    if (result.command) return result.command.run();
    return fs.open(result.node.id);
  };
  const render = () => {
    const results = searchVirtualNodes({
      query: query.value,
      locationId: location.value,
      type: type.value,
    });
    list.replaceChildren();
    status.textContent = results.length
      ? `${results.length} result${results.length === 1 ? "" : "s"} found.`
      : "No results found.";
    results.forEach((result) => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "explorer-item";
      item.setAttribute("role", "option");
      const label = document.createElement("span");
      label.className = "explorer-item-label";
      const name = document.createElement("b");
      name.textContent = result.title || XPDialogs.displayName(result.node);
      const description = document.createElement("small");
      description.textContent = result.command
        ? "Application"
        : result.gameId
          ? "Game"
          : `${explorerItemDescription(result.node)} — ${fs.getPath(result.node.id)}`;
      label.append(name, description);
      item.append(
        result.gameId
          ? createGameIconElement(result.gameId, "explorer-item-icon")
          : result.command
            ? createGameIconElement("__search", "explorer-item-icon")
            : createExplorerIcon(result.node),
        label,
      );
      item.addEventListener("dblclick", () => openResult(result));
      // Enter opens the result. Alt+Enter shows the Properties of a file or
      // folder, like XP, and does nothing for a program.
      item.addEventListener("keydown", (event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        if (!event.altKey) openResult(result);
        else if (result.node) XPDialogs.properties(result.node.id);
      });
      item.addEventListener("click", () => {
        list
          .querySelectorAll(".selected")
          .forEach((entry) => entry.classList.remove("selected"));
        item.classList.add("selected");
      });
      list.appendChild(item);
    });
  };
  content
    .querySelector('[data-search-action="search"]')
    .addEventListener("click", render);
  query.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !XPDialogs.isComposingKey(event)) {
      event.preventDefault();
      render();
    }
  });
  [location, type].forEach((control) =>
    control.addEventListener("change", render),
  );
};

const findBundledGameByTitle = (title) => {
  const wanted = String(title || "")
    .trim()
    .toLowerCase();
  if (!wanted) return null;
  return (
    Object.keys(window.FLASH_GAMES).find(
      (gameId) => formatGameTitle(gameId).toLowerCase() === wanted,
    ) || null
  );
};

const createInternetGameCard = (game, win, { installed = false } = {}) => {
  const card = document.createElement("article");
  card.className = "internet-game-card";
  card.dataset.uuid = game.uuid;

  const artwork = document.createElement("div");
  artwork.className = "internet-game-artwork";
  const image = document.createElement("img");
  image.src = game.icon || game.logoUrl || "";
  image.alt = "";
  image.loading = "lazy";
  image.addEventListener("error", () => {
    image.hidden = true;
    artwork.classList.add("missing");
  });
  artwork.appendChild(image);

  const body = document.createElement("div");
  body.className = "internet-game-card-body";
  const title = document.createElement("h2");
  title.textContent = game.title || "Untitled game";
  const developer = document.createElement("p");
  developer.className = "internet-game-developer";
  developer.textContent = game.developer || "Unknown developer";
  const tags = document.createElement("p");
  tags.className = "internet-game-tags";
  tags.textContent = Array.isArray(game.tags)
    ? game.tags.slice(0, 4).join(" · ")
    : "Flash";
  body.append(title, developer, tags);

  const actions = document.createElement("div");
  actions.className = "internet-game-actions";
  const action = document.createElement("button");
  action.type = "button";
  action.className = "xp-btn";

  if (installed) {
    action.textContent = "Play";
    action.dataset.cardAction = "play";
    action.addEventListener("click", () =>
      openGameWindow(`flashpoint:${game.uuid}`),
    );
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "xp-btn";
    remove.textContent = "Uninstall";
    remove.dataset.cardAction = "uninstall";
    remove.addEventListener("click", async () => {
      const confirmed = await XPDialogs.confirm(
        `Remove ${game.title || "this game"} from this computer?`,
        "Uninstall Game",
        "warning",
      );
      if (!confirmed) return;
      action.disabled = true;
      remove.disabled = true;
      try {
        await gameLibrary.uninstall(game.uuid);
      } catch (error) {
        XPDialogs.alert(
          error.message || "The game could not be uninstalled.",
          "Internet Games",
          "error",
        );
        action.disabled = false;
        remove.disabled = false;
      }
    });
    actions.append(action, remove);
  } else {
    const gameId = `flashpoint:${game.uuid}`;
    const includedGameId = findBundledGameByTitle(game.title);
    let availableGameId = gamesList[gameId] ? gameId : includedGameId;
    action.textContent = availableGameId
      ? "Play"
      : game.potentiallyCompatible === false
        ? "Not compatible"
        : "Install";
    if (includedGameId && !gamesList[gameId]) {
      action.title = "Already included.";
    }
    action.disabled = game.potentiallyCompatible === false;
    action.addEventListener("click", async () => {
      if (availableGameId) {
        openGameWindow(availableGameId);
        return;
      }
      const status = win.el.querySelector(".internet-games-status");
      action.disabled = true;
      action.textContent = "Checking...";
      try {
        const details = await gameLibrary.details(game.uuid);
        if (!details.compatible) {
          throw new Error(
            details.incompatibleReason || "This game doesn't work here.",
          );
        }
        action.textContent = "Downloading...";
        await gameLibrary.install(details, {
          onProgress: ({ loaded, total }) => {
            if (total) {
              const percent = Math.min(100, Math.round((loaded / total) * 100));
              action.textContent = `Downloading ${percent}%`;
            } else {
              action.textContent = `Downloading ${XPDialogs.formatBytes(loaded)}`;
            }
          },
        });
        availableGameId = gameId;
        action.textContent = "Play";
        action.disabled = false;
        status.textContent = `${details.title} is installed.`;
      } catch (error) {
        action.textContent = "Install";
        action.disabled = false;
        status.textContent =
          error.message || "The game could not be installed.";
      }
    });
    actions.appendChild(action);
  }

  card.append(artwork, body, actions);
  return card;
};

const renderInstalledInternetGames = (win) => {
  const container = win.el.querySelector(".internet-games-installed");
  const status = win.el.querySelector(".internet-games-installed-status");
  // A button with the keys keeps them, else the Installed tab takes them.
  const giveKeysBack = holdKeys(
    container,
    (keys) =>
      `[data-uuid="${CSS.escape(keys.closest("[data-uuid]").dataset.uuid)}"] [data-card-action="${keys.dataset.cardAction}"]`,
  );
  container.replaceChildren();
  const records = gameLibrary
    ? [...installedGameIds]
        .map((id) => gameLibrary.getRecord(id))
        .filter(Boolean)
        .sort((a, b) => (a.title || "").localeCompare(b.title || ""))
    : [];
  status.textContent = records.length
    ? `${records.length} ${records.length === 1 ? "game" : "games"}`
    : "No games installed.";
  records.forEach((record) =>
    container.appendChild(
      createInternetGameCard(record, win, { installed: true }),
    ),
  );
  giveKeysBack(win.el.querySelector('[data-internet-tab="installed"]'));
};

const wireInternetGames = (win) => {
  const content = win.el.querySelector(".internet-games-content");
  const tabs = [...content.querySelectorAll("[data-internet-tab]")];
  const panels = [...content.querySelectorAll("[data-internet-panel]")];
  const query = content.querySelector("#internet-games-query");
  const form = content.querySelector(".internet-games-search");
  const status = content.querySelector(".internet-games-status");
  const results = content.querySelector(".internet-games-results");

  const selectTab = (name) => {
    tabs.forEach((tab) => {
      const active = tab.dataset.internetTab === name;
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    panels.forEach((panel) => {
      panel.hidden = panel.dataset.internetPanel !== name;
    });
    if (name === "installed") renderInstalledInternetGames(win);
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => selectTab(tab.dataset.internetTab));
    tab.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      const offset = event.key === "ArrowRight" ? 1 : -1;
      const next = tabs[(index + offset + tabs.length) % tabs.length];
      selectTab(next.dataset.internetTab);
      next.focus();
    });
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const term = query.value.trim();
    if (!term) {
      status.textContent = "Type a game name.";
      query.focus();
      return;
    }
    if (!gameLibrary || gameLibraryError) {
      status.textContent =
        gameLibraryError?.message ||
        "Internet Games isn't available right now.";
      return;
    }
    const submit = form.querySelector("button");
    submit.disabled = true;
    status.textContent = "Searching...";
    results.replaceChildren();
    try {
      const games = await gameLibrary.search(term);
      status.textContent = games.length
        ? `${games.length} ${games.length === 1 ? "game" : "games"}`
        : "No games found.";
      games.forEach((game) =>
        results.appendChild(createInternetGameCard(game, win)),
      );
    } catch (error) {
      status.textContent = error.message || "Search didn't work. Try again.";
    } finally {
      submit.disabled = false;
    }
  });

  renderInstalledInternetGames(win);
  query.focus();
};

// An error box with the text and title of the error, such as XP's "Error
// Deleting File or Folder". An error without them shows the defaults.
const alertError = (error, text, title) =>
  XPDialogs.alert(error.message || text, error.title || title, "error");

// XP's wording and titles, with the Recycle Bin icon.
// Delete questions report a failed delete themselves, so no caller leaves
// it unhandled.
const alertFileOperationError = (error) =>
  alertError(error, "The file operation failed.", "File operation");

const confirmRecycleDelete = (ids) => {
  const node = fs.getNode(ids[0]);
  const [text, title] =
    ids.length > 1
      ? [
          `Are you sure you want to send these ${ids.length} items to the Recycle Bin?`,
          "Confirm Multiple File Delete",
        ]
      : node.type === "folder"
        ? [
            `Are you sure you want to remove the folder '${XPDialogs.displayName(node)}' and move all its contents to the Recycle Bin?`,
            "Confirm Folder Delete",
          ]
        : [
            `Are you sure you want to send '${XPDialogs.displayName(node)}' to the Recycle Bin?`,
            "Confirm File Delete",
          ];
  // XP's delete questions close with No on Esc or the close button.
  return XPDialogs.confirm(
    text,
    title,
    "recycle",
    XPDialogs.BUTTON_SETS.yesNoClosable,
  )
    .then(async (yes) => yes && (await fileOps.removeToBin(ids)))
    .catch(alertFileOperationError);
};

// Deletes items from the Recycle Bin for good. An item restored meanwhile,
// for example in another tab, is not deleted: the operation fails instead.
const confirmRecycleBinDelete = async (ids) => {
  const yes = await XPDialogs.confirm(
    "Are you sure you want to permanently delete the selected items?",
    "Confirm File Delete",
    "warning",
    XPDialogs.BUTTON_SETS.yesNoClosable,
  );
  if (!yes) return;
  try {
    await fileOps.permanentlyDelete(ids);
  } catch (error) {
    await alertFileOperationError(error);
  }
};

// Empty Recycle Bin is only enabled while the bin has items.
const confirmEmptyRecycleBin = () => {
  const count = fs.getChildren(fs.RECYCLE_BIN).length;
  const single = count === 1;
  return XPDialogs.confirm(
    single
      ? "Are you sure you want to delete this item?"
      : `Are you sure you want to delete these ${count} items?`,
    single ? "Confirm File Delete" : "Confirm Multiple File Delete",
    "warning",
    XPDialogs.BUTTON_SETS.yesNoClosable,
  ).then(async (yes) => {
    try {
      if (!yes) return false;
      await fileOps.emptyRecycleBin();
      return true;
    } catch (error) {
      await alertFileOperationError(error);
    }
  });
};

// XP's question for a name in use. Each move, copy, import or restore asks
// with its own function, so Yes to All answers the rest of its questions.
// The answers are the ones that pasteWithConflicts takes: "replace", "skip"
// or "cancel".
// Like XP, the size, then "modified: Today, November 14, 2026, 1:31:59 AM".
// A day before today shows its weekday.
const describeReplacedFile = (node) => {
  const modified = new Date(node.modified);
  const day =
    modified.toDateString() === new Date().toDateString()
      ? "Today"
      : modified.toLocaleDateString("en-US", { weekday: "long" });
  return `${XPDialogs.formatBytes(node.size).replace(/ \(.*\)$/, "")}\nmodified: ${day}, ${modified.toLocaleDateString(
    "en-US",
    { year: "numeric", month: "long", day: "numeric" },
  )}, ${modified.toLocaleTimeString("en-US")}`;
};
// many is true when the operation has more than one item. Like XP, a file
// question for one item has only Yes and No. A folder question, and the
// questions about the items in that folder, have Yes, Yes to All, No and
// Cancel.
const createReplaceQuestion = (many) => {
  let replaceAll = false;
  return async ({ source, existing }) => {
    if (replaceAll) return "replace";
    const folder = existing.type === "folder";
    if (folder) many = true;
    const answer = await XPDialogs.message({
      title: folder ? "Confirm Folder Replace" : "Confirm File Replace",
      text: folder
        ? `This folder already contains a folder named '${existing.name}'.\n\nIf the files in the existing folder have the same name as files in the folder you are moving or copying, they will be replaced.  Do you still want to move or copy the folder?`
        : `This folder already contains a file named '${existing.name}'.\n\nWould you like to replace the existing file\n\n${describeReplacedFile(existing)}\n\nwith this one?\n\n${describeReplacedFile(source)}`,
      icon: "warning",
      buttons: many
        ? XPDialogs.BUTTON_SETS.yesAllNoCancel
        : XPDialogs.BUTTON_SETS.yesNoClosable,
    });
    replaceAll = answer === "all";
    return { yes: "replace", all: "replace", no: "skip" }[answer] || "cancel";
  };
};
// Restore asks before it replaces an item, like XP, and reports a failed
// restore itself.
const restoreFromRecycleBin = async (ids) => {
  try {
    return await fileOps.restore(ids, createReplaceQuestion(ids.length > 1));
  } catch (error) {
    await alertError(error, "The file operation failed.", "Restore files");
    return null;
  }
};
// Every caller checks canPaste or fills the clipboard first. Pastes cannot
// overlap: the conflict and progress dialogs are modal.
// Pastes the clipboard, or moves or copies `items` ({ mode, ids }) without
// the clipboard, as a drag does.
const pasteIntoFolder = async (destinationId, items = null) => {
  const source = items || fileOps.getClipboard();
  let cancelled = false;
  const progress =
    source.ids.length > 1
      ? XPDialogs.progress({
          title: source.mode === "cut" ? "Moving..." : "Copying...",
          text: "Preparing file operation...",
          cancellable: true,
          onCancel: () => {
            cancelled = true;
          },
        })
      : null;
  try {
    const result = await fileOps.pasteWithConflicts(
      destinationId,
      createReplaceQuestion(source.ids.length > 1),
      {
        items,
        isCancelled: () => cancelled,
        onProgress: ({ completed, total, mode }) =>
          progress?.update(
            completed / total,
            `${mode === "cut" ? "Moving" : "Copying"} ${completed} of ${total}...`,
          ),
      },
    );
    progress?.close?.(result.cancelled ? "cancelled" : "complete");
    return result;
  } catch (error) {
    progress?.close?.("error");
    console.error(error);
    alertError(
      error,
      "The file operation could not be completed.",
      "File Operation Error",
    );
    return null;
  }
};
// Browser DataTransfer exposes file bytes, but directory traversal is only
// available through the non-standard webkitGetAsEntry API. Unsupported
// browsers import the flat FileList and cannot preserve directory structure.
const readAllDirectoryEntries = (reader) =>
  new Promise((resolve, reject) => {
    const entries = [];
    const read = () =>
      reader.readEntries((batch) => {
        if (!batch.length) resolve(entries);
        else {
          entries.push(...batch);
          read();
        }
      }, reject);
    read();
  });
// A dropped file or folder as an item for fileOps.importWithConflicts.
// Only the folder tree is read here; the files are read after the
// questions.
const importItemFromEntry = async (entry) => {
  if (entry.isDirectory) {
    const children = [];
    for (const child of await readAllDirectoryEntries(entry.createReader())) {
      const item = await importItemFromEntry(child);
      if (item) children.push(item);
    }
    return { type: "folder", name: entry.name, children };
  }
  if (!entry.isFile) return null;
  const file = await new Promise((resolve, reject) =>
    entry.file(resolve, reject),
  );
  return fileOps.importItemsFromFiles([file])[0];
};
// Imports files from the user's computer into a folder, like a copy: every
// question comes first, so Cancel imports nothing. Errors go to the caller.
const importIntoFolder = async (destinationId, readItems) => {
  let cancelled = false;
  const progress = XPDialogs.progress({
    title: "Copying...",
    text: "Preparing to copy...",
    cancellable: true,
    onCancel: () => {
      cancelled = true;
    },
  });
  try {
    const items = await readItems();
    return await fileOps.importWithConflicts(
      destinationId,
      items,
      createReplaceQuestion(items.length > 1),
      {
        isCancelled: () => cancelled,
        onProgress: ({ completed, total }) =>
          progress.update(
            completed / total,
            `Copying ${completed} of ${total}...`,
          ),
      },
    );
  } finally {
    progress.close();
  }
};
const downloadToComputer = (id) =>
  fileOps.downloadFile(id, (name) =>
    XPDialogs.message({
      title: "Download File",
      text: `"${name}" is an older file. Download it as an image or as text?`,
      icon: "question",
      buttons: [
        { id: "image", label: "&Image" },
        { id: "text", label: "&Text" },
        { id: "cancel", label: "Cancel", isCancel: true, isDefault: true },
      ],
    }),
  );
// Only writable folders are wired as drop targets (see wireFolderDropTarget).
const importDroppedFiles = (destinationId, dataTransfer) =>
  importIntoFolder(destinationId, async () => {
    const entries = [...(dataTransfer.items || [])]
      .map((item) => item.webkitGetAsEntry?.())
      .filter(Boolean);
    if (!entries.length)
      return fileOps.importItemsFromFiles(dataTransfer.files || []);
    const items = [];
    for (const entry of entries) {
      const item = await importItemFromEntry(entry);
      if (item) items.push(item);
    }
    return items;
  });
// The items an Explorer drag carries. A folder never shows as a drop target
// for itself or for a folder inside it. A drop, a dragend that reaches the
// document, or the next dragstart ends the list.
let explorerDragIds = [];
document.addEventListener("dragend", () => {
  explorerDragIds = [];
});
// The element takes drops into the folder that its data-drop-destination-id
// names. A list can change it when it shows another folder. A drop on an
// item inside it that is a target of its own goes only to that item.
const wireFolderDropTarget = (element, folderId) => {
  element.dataset.dropDestinationId = folderId;
  const ownDrop = (event) =>
    event.target.closest("[data-drop-destination-id]") === element;
  element.addEventListener("dragover", (event) => {
    if (!ownDrop(event)) return;
    const destinationId = element.dataset.dropDestinationId;
    const internal = event.dataTransfer?.types?.includes(
      XPDialogs.ITEM_DRAG_TYPE,
    );
    if (
      internal &&
      explorerDragIds.some(
        (id) => id === destinationId || fs.isDescendantOf(id, destinationId),
      )
    )
      return;
    if (
      internal ||
      fileOps.canPaste(destinationId) ||
      // A drag shows no files until the drop, only that it has them.
      event.dataTransfer?.types?.includes("Files")
    ) {
      event.preventDefault();
      element.classList.add("drop-target");
    }
  });
  element.addEventListener("dragleave", () =>
    element.classList.remove("drop-target"),
  );
  element.addEventListener("drop", async (event) => {
    if (!ownDrop(event)) return;
    const destinationId = element.dataset.dropDestinationId;
    event.preventDefault();
    element.classList.remove("drop-target");
    explorerDragIds = [];
    try {
      const payload = event.dataTransfer?.getData(XPDialogs.ITEM_DRAG_TYPE);
      const ids = payload ? JSON.parse(payload) : [];
      if (!Array.isArray(ids)) throw new Error("Invalid dropped item list");
      // A drag moves the items without the clipboard, like XP. A folder
      // dropped on itself stays where it is.
      if (ids.includes(destinationId)) return;
      // Only items that were in the Recycle Bin at drag start may leave it.
      // A drag from an older tab has no such list, so the items in the bin
      // at the drop count.
      const binPayload = event.dataTransfer.getData(
        "application/x-astro-vfs-from-bin",
      );
      const fromBin = binPayload ? JSON.parse(binPayload) : null;
      if (ids.length)
        await pasteIntoFolder(destinationId, {
          mode: "cut",
          ids,
          fromBin: Array.isArray(fromBin) ? fromBin : undefined,
        });
      else await importDroppedFiles(destinationId, event.dataTransfer);
    } catch (error) {
      alertError(
        error,
        "The dropped files could not be imported.",
        "File Operation Error",
      );
    }
  });
};

const systemFolderShortcuts = {
  "__my-documents": () => fs.MY_DOCUMENTS,
  "__my-computer": () => fs.MY_COMPUTER,
  "__my-pictures": () => fs.MY_PICTURES,
  "__my-music": () => fs.MY_MUSIC,
  "__recycle-bin": () => fs.RECYCLE_BIN,
};

// XP shows the All Users documents folder as "Shared Documents", and lists
// the user's documents in My Computer as "<user name>'s Documents".
const explorerDisplayName = (node) =>
  node.id === fs.SHARED_DOCUMENTS
    ? "Shared Documents"
    : XPDialogs.displayName(node);

// An item in the Recycle Bin, not the bin itself. Like XP, Explorer never
// browses into a deleted folder.
const isDeletedNode = (id) => id !== fs.RECYCLE_BIN && fs.isInRecycleBin(id);

// XP remembers the view of each folder. A folder that has none opens in
// Filmstrip for Sample Pictures, in Thumbnails elsewhere in My Pictures,
// and in Tiles everywhere else. Only picture folders offer Filmstrip. The
// newest views come last, and the oldest go first when the list is full.
const EXPLORER_VIEWS = [
  "filmstrip",
  "thumbnails",
  "tiles",
  "icons",
  "list",
  "details",
];
const EXPLORER_VIEW_LABELS = {
  filmstrip: "Filmstrip",
  thumbnails: "Thumbnails",
  tiles: "Tiles",
  icons: "Icons",
  list: "List",
  details: "Details",
};
const EXPLORER_ARRANGEMENTS = {
  name: "Name",
  size: "Size",
  type: "Type",
  modified: "Modified",
};
const EXPLORER_VIEWS_KEY = "explorerFolderViews";
const MAX_EXPLORER_VIEWS = 400;
const readExplorerViews = () =>
  readJsonStorage(
    EXPLORER_VIEWS_KEY,
    [],
    (value) =>
      Array.isArray(value) &&
      value.every(
        (entry) =>
          Array.isArray(entry) &&
          typeof entry[0] === "string" &&
          EXPLORER_VIEWS.includes(entry[1]) &&
          (entry[2] === undefined ||
            Object.hasOwn(EXPLORER_ARRANGEMENTS, entry[2])),
      ),
  );
const explorerViewsFor = (folderId) =>
  XPDialogs.isPictureFolder(folderId)
    ? EXPLORER_VIEWS
    : EXPLORER_VIEWS.filter((view) => view !== "filmstrip");
const savedExplorerLayout = (folderId) =>
  readExplorerViews().find(([id]) => id === folderId);
const explorerViewFor = (folderId) => {
  const saved = savedExplorerLayout(folderId)?.[1];
  if (explorerViewsFor(folderId).includes(saved)) return saved;
  if (folderId === fs.SAMPLE_PICTURES) return "filmstrip";
  return XPDialogs.isPictureFolder(folderId) ? "thumbnails" : "tiles";
};
const explorerArrangementFor = (folderId) => savedExplorerLayout(folderId)?.[2];
const explorerArrangementsFor = (folderId) =>
  folderId === fs.MY_COMPUTER
    ? ["name", "type"]
    : Object.keys(EXPLORER_ARRANGEMENTS);
// Every Explorer window on the folder switches to the new layout.
const setExplorerLayout = (folderId, view, arrangement) => {
  const views = readExplorerViews().filter(([id]) => id !== folderId);
  views.push(arrangement ? [folderId, view, arrangement] : [folderId, view]);
  writeJsonStorage(EXPLORER_VIEWS_KEY, views.slice(-MAX_EXPLORER_VIEWS));
  openWindows.forEach((other) => {
    if (other.type === "system" && other.currentFolderId === folderId)
      renderExplorerItems(other);
  });
};

const setExplorerView = (folderId, view) =>
  setExplorerLayout(folderId, view, explorerArrangementFor(folderId));

// Filmstrip shows one picture large over a strip of thumbnails, like XP.
// It shows the selected item, or the first item when none is selected.
// Rotation keeps the picture's type, so only types the browser can write
// back rotate.
const ROTATABLE_PICTURE_TYPES = [".bmp", ".dib", ".jpg", ".jpeg", ".png"];
const explorerFilmstripItems = (win) => [
  ...win.el.querySelectorAll(".explorer-items .explorer-item"),
];
const explorerFilmstripNode = (win) => {
  const items = explorerFilmstripItems(win);
  const item =
    items.find((entry) => entry.classList.contains("selected")) || items[0];
  return item ? fs.getNode(item.dataset.nodeId) : null;
};
const canRotatePicture = (node) =>
  !!fs.getPictureUrl(node.id) &&
  ROTATABLE_PICTURE_TYPES.includes(node.ext.toLowerCase());

const renderExplorerFilmstrip = (win) => {
  const strip = win.el.querySelector(".explorer-filmstrip");
  if (!strip) return;
  const node = explorerFilmstripNode(win);
  const url = node && XPDialogs.picturePreviewSource(node);
  const preview = strip.querySelector(".explorer-filmstrip-preview");
  const shown = preview.querySelector("img");
  // XP says so for a file without a picture, or one it cannot draw.
  const showNoPreview = () => {
    const text = document.createElement("span");
    text.className = "explorer-filmstrip-empty";
    text.textContent = "No preview available.";
    preview.replaceChildren(text);
  };
  if (!node || node.type === "folder") preview.replaceChildren();
  else if (!url) showNoPreview();
  else if (XPDialogs.picturePreviewInput(shown) !== url) {
    const image = document.createElement("img");
    image.alt = XPDialogs.displayName(node);
    // A late error of a picture that is no longer shown changes nothing.
    XPDialogs.loadPicturePreview(image, url, () => {
      if (preview.contains(image)) showNoPreview();
    });
    preview.replaceChildren(image);
  }
  const hasItems = !!node;
  strip
    .querySelectorAll(
      '[data-filmstrip-action="previous"], [data-filmstrip-action="next"]',
    )
    .forEach((button) => (button.disabled = !hasItems));
  strip
    .querySelectorAll('[data-filmstrip-action^="rotate"]')
    .forEach((button) => (button.disabled = !node || !canRotatePicture(node)));
};

const createExplorerFilmstrip = () => {
  const strip = document.createElement("div");
  strip.className = "explorer-filmstrip";
  const preview = document.createElement("div");
  preview.className = "explorer-filmstrip-preview";
  const controls = document.createElement("div");
  controls.className = "explorer-filmstrip-controls";
  const button = (action, title, icon) => {
    const entry = document.createElement("button");
    entry.type = "button";
    entry.dataset.filmstripAction = action;
    entry.title = title;
    entry.setAttribute("aria-label", title);
    const image = document.createElement("img");
    image.src = icon;
    image.alt = "";
    entry.appendChild(image);
    return entry;
  };
  const separator = document.createElement("span");
  separator.className = "explorer-filmstrip-separator";
  // Full asset paths, so the build can rename them.
  controls.append(
    button(
      "previous",
      "Previous Image (Left Arrow)",
      "assets/xp/explorer/filmstrip-previous.png",
    ),
    button(
      "next",
      "Next Image (Right Arrow)",
      "assets/xp/explorer/filmstrip-next.png",
    ),
    separator,
    button(
      "rotate-clockwise",
      "Rotate Clockwise",
      "assets/xp/explorer/filmstrip-rotate-clockwise.png",
    ),
    button(
      "rotate-counterclockwise",
      "Rotate Counterclockwise",
      "assets/xp/explorer/filmstrip-rotate-counterclockwise.png",
    ),
  );
  strip.append(preview, controls);
  return strip;
};

// Previous and Next wrap around, like XP. With no selection, the first
// item is the current one.
const stepExplorerFilmstrip = (win, step) => {
  const items = explorerFilmstripItems(win);
  if (!items.length) return;
  const current = Math.max(
    0,
    items.findIndex((item) => item.classList.contains("selected")),
  );
  const next = items[(current + step + items.length) % items.length];
  items.forEach((item) => item.classList.toggle("selected", item === next));
  next.focus({ preventScroll: true });
  next.scrollIntoView({ block: "nearest", inline: "nearest" });
  renderExplorerSelection(win);
};

const navigateExplorer = (win, folderId, { history = true } = {}) => {
  const folder = fs.getNode(folderId);
  if (!folder || folder.type !== "folder" || isDeletedNode(folderId))
    return false;
  if (history) {
    const entries = win.history.slice(0, win.historyIndex + 1);
    if (entries.at(-1) !== folderId) entries.push(folderId);
    win.history = entries;
    win.historyIndex = entries.length - 1;
  }
  win.currentFolderId = folderId;
  renderExplorerItems(win);
  return true;
};

// Back and Forward skip folders that were deleted since, and the folder
// that is already open. The index is -1 when no such folder is left, and
// the button is then disabled.
const explorerHistoryTarget = (win, step) => {
  for (
    let index = win.historyIndex + step;
    index >= 0 && index < win.history.length;
    index += step
  ) {
    const id = win.history[index];
    if (
      id !== win.currentFolderId &&
      fs.getNode(id)?.type === "folder" &&
      !isDeletedNode(id)
    )
      return index;
  }
  return -1;
};
const stepExplorerHistory = (win, step) => {
  const index = explorerHistoryTarget(win, step);
  if (index === -1) return;
  win.historyIndex = index;
  navigateExplorer(win, win.history[index], { history: false });
};
const explorerBack = (win) => stepExplorerHistory(win, -1);
const explorerForward = (win) => stepExplorerHistory(win, 1);

const selectedExplorerNodes = (win) =>
  [...win.el.querySelectorAll(".explorer-item.selected")]
    .map((item) => item.dataset.nodeId)
    .filter((id) => !!fs.getNode(id));

// The item that an arrow key, Home or End moves to in an Explorer view,
// like XP's list view: Home and End go to the first and last item. Up and
// Down go by order in List and Details, and Left and Right go to the next
// column in List. Details scrolls with Left and Right. The icon views go
// by place. With no focused item, the first arrow goes to the first item.
const explorerKeyTarget = (items, current, key, view) => {
  if (!items.length) return null;
  if (key === "Home") return items[0];
  if (key === "End") return items.at(-1);
  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(key))
    return null;
  if (!current) return items[0];
  const vertical = key === "ArrowUp" || key === "ArrowDown";
  if (vertical && (view === "list" || view === "details"))
    return items[items.indexOf(current) + (key === "ArrowDown" ? 1 : -1)];
  if (view === "details") return null;
  return findItemInDirection(current, items, key);
};

// List and Details select a Shift range by order, and the icon views by
// place, like Wine's LISTVIEW_SetGroupSelection.
const explorerSelectsByOrder = (surface) =>
  surface.dataset.view === "list" || surface.dataset.view === "details";

// Gives the focus back to the list, like XP after a menu closes: to
// `previous` if it is still an item of the list, else to the first selected
// item, else to the list.
const focusExplorerList = (win, previous) => {
  const items = win.el.querySelector(".explorer-items");
  const target =
    previous?.isConnected && items.contains(previous)
      ? previous
      : items.querySelector(".explorer-item.selected") || items;
  target.focus({ preventScroll: true });
};

// Inline rename, like XP: the label becomes an edit box; Enter or leaving
// it commits, and Escape cancels.
const startExplorerRename = (win, nodeId) => {
  // Like XP, items in the Recycle Bin keep their names until restored.
  if (fs.isInRecycleBin(nodeId)) return;
  const item = win.el.querySelector(
    `.explorer-item[data-node-id="${CSS.escape(nodeId)}"]`,
  );
  // F2 reaches both the item and the shell. A second start keeps the open
  // edit box.
  const open = item.querySelector(".explorer-rename");
  if (open) return open;
  const label = item.querySelector("b");
  const node = fs.getNode(nodeId);
  const input = document.createElement("input");
  input.className = "explorer-rename";
  input.value = XPDialogs.renameBoxText(node);
  input.dataset.originalName = input.value;
  label.replaceWith(input);
  XPDialogs.guardFileName(input);
  input.focus();
  // Like XP, the box selects the whole name, the extension too when it
  // shows. The desktop and the file dialogs do the same.
  input.select();
  // Each rename ends once. Chrome fires blur while the box leaves the page,
  // so that blur finds the rename ended.
  let finished = false;
  // A new render drops the box without a commit and opens a new one.
  input.dropRename = () => (finished = true);
  // Enter and Escape give the focus back to the item. A click elsewhere
  // keeps the focus where the user put it.
  const shown = () =>
    win.el.querySelector(
      `.explorer-item[data-node-id="${CSS.escape(nodeId)}"]`,
    );
  const finish = async (commit, refocus) => {
    if (finished) return;
    finished = true;
    const name = commit ? XPDialogs.renamedName(node, input.value) : null;
    const changed = name !== null && name !== node.name;
    // Like XP, the box keeps the new name while the question shows. No
    // opens the box again with the old name, all selected.
    if (changed && !(await XPDialogs.confirmExtensionChange(node, name))) {
      input.replaceWith(label);
      if (win.closing || !shown()) return;
      startExplorerRename(win, nodeId).select();
      return;
    }
    input.replaceWith(label);
    if (refocus) item.focus();
    if (!changed) return;
    try {
      await fileOps.rename(nodeId, name);
    } catch (error) {
      // A window that is closing drops the rename and shows nothing.
      if (win.closing) return;
      // Like XP, the error shows, and the box opens again with the name.
      await XPDialogs.alertRenameError(error, node);
      // A window that closed, or an item that went away, gets no box.
      if (win.closing || !shown()) return;
      const again = startExplorerRename(win, nodeId);
      // Like XP, the box opens again with the old name, all selected.
      again.select();
    }
  };
  // The box keeps its own keys from Explorer. The shell's window keys still
  // reach the shell, and Alt with a letter still opens the window's menu,
  // like XP. The menu takes the keys, so the rename commits.
  input.addEventListener("keydown", (event) => {
    if (isShellWindowKey(event) || isMenuAccessKey(event)) return;
    event.stopPropagation();
    // The keys of an input method stay in the box.
    if (XPDialogs.isComposingKey(event)) return;
    if (event.key !== "Enter" && event.key !== "Escape") return;
    // The key ends here, so it cannot also press a button in an error box.
    event.preventDefault();
    finish(event.key === "Enter", true);
  });
  // A blur that keeps the box focused is a switch to another app or tab:
  // the item keeps the focus for when the user comes back.
  input.addEventListener("blur", () =>
    finish(true, document.activeElement === input),
  );
  return input;
};

const renderExplorerTaskPane = (win) => {
  const section = win.el.querySelector(
    ".explorer-sidebar > section:first-child",
  );
  const title = section?.querySelector(".explorer-section-label");
  const body = section?.querySelector(".explorer-section-body");
  if (!title || !body) return;

  const isComputer = win.currentFolderId === fs.MY_COMPUTER;
  const isBin = win.currentFolderId === fs.RECYCLE_BIN;
  title.textContent = isComputer
    ? "System Tasks"
    : isBin
      ? "Recycle Bin Tasks"
      : "File and Folder Tasks";
  // A task with the keys keeps them, else the list takes them.
  const list = win.el.querySelector(".explorer-items");
  const giveKeysBack = holdKeys(
    body,
    (keys) => `[data-task="${CSS.escape(keys.dataset.task)}"]`,
  );
  body.replaceChildren();

  const addTask = (label, icon, action) => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.task = label;
    const image = document.createElement("img");
    image.src = XP_ICON_PATHS[icon];
    image.alt = "";
    const text = document.createElement("span");
    text.textContent = label;
    button.append(image, text);
    button.addEventListener("click", action);
    body.appendChild(button);
  };

  if (isComputer) {
    addTask(
      "View system information",
      "ExplorerProperties.png",
      openProjectSettings,
    );
    addTask(
      "Add or remove programs",
      "AddRemovePrograms.png",
      openControlPanel,
    );
    addTask("Change a setting", "ControlPanel.png", openControlPanel);
    return giveKeysBack(list);
  }

  const selected = selectedExplorerNodes(win);
  // XP offers these only while the bin has items.
  if (isBin) {
    const binItems = fs.getChildren(fs.RECYCLE_BIN).map((node) => node.id);
    if (binItems.length)
      addTask(
        "Empty the Recycle Bin",
        "RecyclerFull.png",
        confirmEmptyRecycleBin,
      );
    if (selected.length)
      addTask(
        selected.length === 1
          ? "Restore this item"
          : "Restore the selected items",
        "RecyclerEmpty.png",
        () => restoreFromRecycleBin(selected),
      );
    else if (binItems.length)
      addTask("Restore all items", "RecyclerEmpty.png", () =>
        restoreFromRecycleBin(binItems),
      );
    section.hidden = !body.children.length;
    return giveKeysBack(list);
  }

  // XP's selection tasks; only the ones the simulation can carry out.
  const editable = selected.filter((id) => !fs.getNode(id).protected);
  if (selected.length === 1 && editable.length === 1) {
    const kind = fs.getNode(selected[0]).type === "folder" ? "folder" : "file";
    addTask(`Rename this ${kind}`, "Rename.png", () =>
      startExplorerRename(win, selected[0]),
    );
    addTask(`Delete this ${kind}`, "Delete.png", () =>
      confirmRecycleDelete(selected),
    );
  } else if (editable.length > 1) {
    addTask("Delete the selected items", "Delete.png", () =>
      confirmRecycleDelete(editable),
    );
  } else if (
    !fs.getNode(win.currentFolderId).protected ||
    [
      fs.MY_DOCUMENTS,
      fs.MY_PICTURES,
      fs.MY_MUSIC,
      fs.SHARED_DOCUMENTS,
      fs.DESKTOP,
      fs.DRIVE_C,
      fs.DRIVE_D,
      fs.DRIVE_F,
    ].includes(win.currentFolderId)
  ) {
    addTask("Make a new folder", "NewFolder.png", async () => {
      try {
        await fileOps.createFolder(win.currentFolderId, "New Folder");
      } catch (error) {
        await alertFileOperationError(error);
      }
    });
  }
  section.hidden = !body.children.length;
  giveKeysBack(list);
};

// XP's "Other Places" list depends on the folder being shown. My Network
// Places is omitted because the simulation has no network folder.
const renderExplorerOtherPlaces = (win) => {
  const body = win.el.querySelector(
    ".explorer-places-section .explorer-section-body",
  );
  if (!body) return;
  const current = win.currentFolderId;
  const folder = fs.getNode(current);
  const place = (id) => [id, fs.getNode(id)];
  let places;
  if (current === fs.MY_COMPUTER)
    places = [
      place(fs.MY_DOCUMENTS),
      place(fs.SHARED_DOCUMENTS),
      ["control-panel"],
    ];
  else if (current === fs.MY_DOCUMENTS)
    places = [
      place(fs.DESKTOP),
      place(fs.SHARED_DOCUMENTS),
      place(fs.MY_COMPUTER),
    ];
  else if (current === fs.RECYCLE_BIN)
    places = [place(fs.DESKTOP), place(fs.MY_DOCUMENTS), place(fs.MY_COMPUTER)];
  else if (current === fs.DESKTOP)
    places = [
      place(fs.MY_COMPUTER),
      place(fs.MY_DOCUMENTS),
      place(fs.SHARED_DOCUMENTS),
    ];
  else if ([fs.MY_PICTURES, fs.MY_MUSIC].includes(current))
    places = [place(fs.MY_DOCUMENTS), place(fs.MY_COMPUTER)];
  else if (folder.parent === fs.MY_COMPUTER)
    places = [
      place(fs.MY_COMPUTER),
      place(fs.MY_DOCUMENTS),
      place(fs.SHARED_DOCUMENTS),
    ];
  else
    places = [
      place(folder.parent),
      ...[fs.MY_DOCUMENTS, fs.SHARED_DOCUMENTS, fs.MY_COMPUTER]
        .filter((id) => id !== folder.parent && id !== current)
        .map(place),
    ];
  // A place with the keys keeps them, else the list takes them.
  const giveKeysBack = holdKeys(
    body,
    (keys) => `[data-place="${CSS.escape(keys.dataset.place)}"]`,
  );
  body.replaceChildren();
  places.forEach(([id, node]) => {
    const button = document.createElement("button");
    button.type = "button";
    const image = document.createElement("img");
    const text = document.createElement("span");
    if (id === "control-panel") {
      button.dataset.place = "control-panel";
      image.src = XP_ICON_PATHS["ControlPanel.png"];
      text.textContent = "Control Panel";
      button.addEventListener("click", openControlPanel);
    } else {
      button.dataset.place =
        {
          [fs.MY_COMPUTER]: "computer",
          [fs.MY_DOCUMENTS]: "documents",
          [fs.SHARED_DOCUMENTS]: "shared-documents",
          [fs.DESKTOP]: "desktop",
        }[id] || "parent";
      image.src =
        id === fs.MY_COMPUTER
          ? XP_ICON_PATHS["MyComputer.png"]
          : id === fs.MY_DOCUMENTS
            ? XP_ICON_PATHS["MyDocuments.png"]
            : id === fs.DESKTOP
              ? "assets/xp/icons/Desktop.png"
              : XP_ICON_PATHS["NewFolder.png"];
      text.textContent = explorerDisplayName(node);
      button.addEventListener("click", () => navigateExplorer(win, id));
    }
    image.alt = "";
    button.append(image, text);
    body.appendChild(button);
  });
  giveKeysBack(win.el.querySelector(".explorer-items"));
};

// XP's Details section names the selection, or the open folder when nothing
// is selected.
const renderExplorerDetails = (win) => {
  const body = win.el.querySelector(
    ".explorer-details-section .explorer-section-body",
  );
  if (!body) return;
  const selected = selectedExplorerNodes(win);
  const name = document.createElement("strong");
  const type = document.createElement("span");
  body.replaceChildren(name, type);
  if (selected.length > 1) {
    name.textContent = `${selected.length} items selected.`;
    type.remove();
    return;
  }
  const node = fs.getNode(selected[0] || win.currentFolderId);
  name.textContent =
    node.id === fs.MY_COMPUTER ? "My Computer" : explorerDisplayName(node);
  type.textContent =
    node.id === fs.MY_COMPUTER ||
    (node.protected && node.type === "folder" && !node.id.startsWith("drive"))
      ? "System Folder"
      : explorerItemDescription(node);
  if (node.type === "file") {
    const modified = document.createElement("span");
    modified.textContent = `Date Modified: ${new Date(node.modified).toLocaleString()}`;
    const size = document.createElement("span");
    size.textContent = `Size: ${XPDialogs.formatBytes(fs.getSize(node.id))}`;
    body.append(modified, size);
    XPDialogs.measurePicture(node, (dimensions) => {
      const detail = document.createElement("span");
      detail.textContent = `Dimensions: ${dimensions}`;
      modified.before(detail, size);
    });
  }
};

// Shows the Folders bar of an Explorer window, and selects an item in its
// folder, as Run's "explorer /e" and "explorer /select" ask.
const showExplorerOptions = (win, { folders = false, selectId = null }) => {
  if (folders) {
    win.el.querySelector(".explorer-content").classList.add("folders-visible");
    win.el
      .querySelector('[data-explorer-action="folders"]')
      .setAttribute("aria-pressed", "true");
  }
  const item =
    selectId &&
    win.el.querySelector(
      `.explorer-item[data-node-id="${CSS.escape(selectId)}"]`,
    );
  if (!item) return;
  win.el
    .querySelectorAll(".explorer-item")
    .forEach((other) => other.classList.toggle("selected", other === item));
  item.focus({ preventScroll: true });
  renderExplorerSelection(win);
};

const renderExplorerSelection = (win) => {
  renderExplorerTaskPane(win);
  renderExplorerOtherPlaces(win);
  renderExplorerDetails(win);
  renderExplorerFilmstrip(win);
};

const renderExplorerTree = (win) => {
  const tree = win.el.querySelector(".explorer-tree");
  if (!tree) return;
  // A folder with the keys keeps them, else the open folder takes them.
  const giveKeysBack = holdKeys(
    tree,
    (keys) => `[data-node-id="${CSS.escape(keys.dataset.nodeId)}"]`,
  );
  tree.replaceChildren();
  const expanded =
    win.expandedFolders ||
    new Set([
      fs.MY_COMPUTER,
      fs.DRIVE_C,
      fs.DOCUMENTS_AND_SETTINGS,
      fs.USER_PROFILE,
    ]);
  win.expandedFolders = expanded;
  // Only protected roots and their folder children are added.
  const addNode = (id, depth = 0) => {
    const node = fs.getNode(id);
    const row = document.createElement("button");
    row.type = "button";
    row.className = "explorer-tree-item";
    row.dataset.nodeId = id;
    row.style.paddingLeft = `${6 + depth * 14}px`;
    // The tree lists no deleted folders under the Recycle Bin.
    const hasFolders =
      id !== fs.RECYCLE_BIN &&
      fs.getChildren(id).some((child) => child.type === "folder");
    row.textContent = `${hasFolders ? (expanded.has(id) ? "− " : "+ ") : "  "}${node.name}`;
    row.classList.toggle("active", id === win.currentFolderId);
    row.addEventListener("click", () => {
      if (hasFolders) expanded.add(id);
      navigateExplorer(win, id);
    });
    // Alt+Enter shows the Properties of the folder, like XP. It does not
    // open the folder.
    row.addEventListener("keydown", (event) => {
      if (!event.altKey || event.key !== "Enter") return;
      event.preventDefault();
      XPDialogs.properties(id);
    });
    row.addEventListener("dblclick", () => {
      if (!hasFolders) return;
      if (expanded.has(id)) expanded.delete(id);
      else expanded.add(id);
      renderExplorerTree(win);
    });
    tree.appendChild(row);
    if (hasFolders && expanded.has(id))
      fs.getChildren(id)
        .filter((child) => child.type === "folder")
        .forEach((child) => addNode(child.id, depth + 1));
  };
  addNode(fs.MY_COMPUTER);
  addNode(fs.RECYCLE_BIN);
  giveKeysBack(tree.querySelector(".explorer-tree-item.active") || tree);
};

// XP anchors the menu at the pointer, even when it crosses the window
// frame. The desktop's work area, not the Explorer window, clips menus.
const explorerMenuSpace = () => {
  const desktop = document.getElementById("desktop");
  const bounds = desktop.getBoundingClientRect();
  const layoutWidth = desktop.offsetWidth;
  const scale =
    bounds.width > 0 && layoutWidth > 0 ? bounds.width / layoutWidth : 1;
  return { bounds, scale };
};

const placeExplorerSubmenu = (parent, child) => {
  const { bounds, scale } = explorerMenuSpace();
  const root = parent.closest('[role="menu"]').getBoundingClientRect();
  const row = parent.getBoundingClientRect();
  const { width, height } = child.getBoundingClientRect();
  // The child overlaps the parent edge, with its first row level with the
  // parent row. Flip at the right edge and slide up at the bottom edge.
  const right = root.right - 5 * scale;
  const left =
    right + width <= bounds.right ? right : root.left + 5 * scale - width;
  const top = Math.max(
    bounds.top,
    Math.min(row.top - 3 * scale, bounds.bottom - height),
  );
  child.style.left = `${(Math.max(bounds.left, left) - row.left) / scale}px`;
  child.style.top = `${(top - row.top) / scale}px`;
};

const addExplorerContextSubmenu = (menu, label, kind, build) =>
  addContextSubmenu(
    menu,
    label,
    (submenu) => {
      submenu.dataset.explorerContext = kind;
      build(submenu);
    },
    placeExplorerSubmenu,
  );

const explorerMenuIcon = (button, icon) => {
  const image = document.createElement("img");
  image.src = XP_ICON_PATHS[icon];
  image.alt = "";
  button.querySelector(".context-check").appendChild(image);
};

// XP's menu for the empty part of a folder. Unavailable shell features
// keep their place, but do not take focus or run a different command.
const renderExplorerBackgroundMenu = (menu, folderId) => {
  const writable = ![fs.RECYCLE_BIN, fs.MY_COMPUTER].includes(folderId);
  const view = explorerViewFor(folderId);
  addExplorerContextSubmenu(menu, "View", "view", (submenu) =>
    explorerViewsFor(folderId).forEach((entry) =>
      addContextMenuItem(submenu, EXPLORER_VIEW_LABELS[entry], entry, {
        radio: true,
        checked: entry === view,
      }),
    ),
  );
  addContextSeparator(menu);
  const arrangement = explorerArrangementFor(folderId) || "name";
  addExplorerContextSubmenu(menu, "Arrange Icons By", "arrange", (submenu) => {
    explorerArrangementsFor(folderId).forEach((field) =>
      addContextMenuItem(
        submenu,
        EXPLORER_ARRANGEMENTS[field],
        "arrange-" + field,
        {
          radio: true,
          checked: field === arrangement,
        },
      ),
    );
    if (!writable) return;
    addContextSeparator(submenu);
    addContextMenuItem(submenu, "Show in Groups", "show-groups", {
      disabled: true,
    });
    addContextMenuItem(submenu, "Auto Arrange", "auto-arrange", {
      disabled: true,
      checked: true,
    });
    addContextMenuItem(submenu, "Align to Grid", "align-grid", {
      disabled: true,
    });
  });
  addContextMenuItem(menu, "Refresh", "refresh");
  addContextSeparator(menu);
  if (writable) {
    addContextMenuItem(menu, "Customize This Folder...", "customize-folder", {
      disabled: true,
    });
    addContextSeparator(menu);
  }
  if (folderId !== fs.RECYCLE_BIN) {
    addContextMenuItem(menu, "Paste", "paste", {
      disabled: !writable || !fileOps.canPaste(folderId),
    });
    addContextMenuItem(menu, "Paste Shortcut", "paste-shortcut", {
      disabled: true,
    });
    addContextSeparator(menu);
  }
  if (writable) {
    addNewItemSubmenu(menu, {
      place: placeExplorerSubmenu,
      decorate(submenu) {
        submenu.dataset.explorerContext = "new";
        for (const [action, icon] of Object.entries({
          "new-folder": "NewFolder.png",
          "new-bitmap": "BitmapImage.png",
          "new-text": "TextDocument.png",
        })) {
          explorerMenuIcon(
            submenu.querySelector(`[data-action="${action}"]`),
            icon,
          );
        }
        const shortcut = addContextMenuItem(
          submenu,
          "Shortcut",
          "new-shortcut",
          { disabled: true },
        );
        explorerMenuIcon(shortcut, "Shortcut.png");
        submenu.firstElementChild.after(shortcut);
      },
    });
    addContextSeparator(menu);
  }
  addContextMenuItem(menu, "Properties", "folder-properties");
};

const addExplorerItemCommand = (menu, label, command, options) => {
  const button = addContextMenuItem(menu, label, command, options);
  button.dataset.command = command;
  delete button.dataset.action;
};

const explorerItemEditor = (node) => {
  if (node?.type !== "file") return null;
  if (node.ext === ".txt") return { id: "__notepad", label: "Notepad" };
  if (
    window.XPApplicationRegistry.get("__paint")?.fileTypes?.includes(node.ext)
  )
    return { id: "__paint", label: "Paint" };
  return null;
};

const renderExplorerItemMenu = (menu, selected, recycle) => {
  const add = (label, command, options) =>
    addExplorerItemCommand(menu, label, command, options);
  const single = selected.length === 1;
  const protectedSelection = selected.some((id) => fs.isProtected(id));
  if (recycle) {
    add("Restore", "restore", { disabled: !selected.length });
    add("Delete Permanently", "permanent", { disabled: !selected.length });
    addContextSeparator(menu);
    add("Properties", "properties", { disabled: !single });
    return;
  }

  const node = single ? fs.getNode(selected[0]) : null;
  const editor = explorerItemEditor(node);
  const canPreview = Boolean(node && XPDialogs.picturePreviewSource(node));
  const picture = canPreview || editor?.id === "__paint";
  if (picture) {
    add("Preview", "preview", {
      defaultItem: canPreview,
      disabled: !canPreview,
    });
    if (editor) add("Edit", "edit", { defaultItem: !canPreview });
    add("Print", "print", { disabled: true });
    if (editor) addContextSeparator(menu);
  } else {
    add("Open", "open", { disabled: !single, defaultItem: single });
    if (editor) {
      add("Print", "print", { disabled: true });
      add("Edit", "edit");
    }
  }
  if (editor) {
    addExplorerContextSubmenu(menu, "Open With", "open-with", (submenu) => {
      addExplorerItemCommand(submenu, editor.label, "edit");
    });
  }
  addContextSeparator(menu);
  if (single && fileOps.canDownload(selected[0])) {
    addExplorerContextSubmenu(menu, "Send To", "send-to", (submenu) => {
      addExplorerItemCommand(submenu, "Download to Computer", "download");
    });
    addContextSeparator(menu);
  }
  add("Cut", "cut", { disabled: !selected.length || protectedSelection });
  add("Copy", "copy", { disabled: !selected.length });
  addContextSeparator(menu);
  if (single) add("Create Shortcut", "create-shortcut", { disabled: true });
  add("Delete", "delete", { disabled: !selected.length || protectedSelection });
  add("Rename", "rename", { disabled: !single || protectedSelection });
  addContextSeparator(menu);
  add("Properties", "properties", { disabled: !single });
};

// Runs a command of the folder's menu.
const runExplorerBackgroundCommand = async (win, command) => {
  const folderId = win.currentFolderId;
  if (EXPLORER_VIEWS.includes(command)) setExplorerView(folderId, command);
  const arrangement = explorerArrangementsFor(folderId).find(
    (field) => command === "arrange-" + field,
  );
  if (arrangement) {
    setExplorerLayout(folderId, explorerViewFor(folderId), arrangement);
    return;
  }
  if (command === "refresh") renderExplorerItems(win);
  if (command === "paste") return pasteIntoFolder(folderId);
  if (command === "upload") uploadIntoFolder(folderId, () => {});
  if (command === "folder-properties") openShellProperties(folderId);
  const node = await createNewItem(folderId, command);
  if (!node) return;
  // Like XP, the new item is the only selected one and its name is ready
  // to change.
  renderExplorerItems(win);
  win.el
    .querySelectorAll(".explorer-item")
    .forEach((item) =>
      item.classList.toggle("selected", item.dataset.nodeId === node.id),
    );
  renderExplorerSelection(win);
  startExplorerRename(win, node.id);
};

// With `background`, the menu is the folder's own menu, for a press on the
// empty part of the list. Otherwise it acts on the selected items.
const openExplorerContextMenu = (
  win,
  clientX,
  clientY,
  { background = false } = {},
) => {
  win.closeExplorerContextMenu?.();
  const selected = selectedExplorerNodes(win);
  const recycle = win.currentFolderId === fs.RECYCLE_BIN;
  // The item or list that had the focus gets it back when the menu closes.
  const previousFocus = document.activeElement;
  const menu = document.createElement("div");
  menu.className = "xp-context-menu explorer-context-menu";
  menu.dataset.explorerContext = background ? "folder" : "item";
  menu.setAttribute("role", "menu");
  // The list gets the focus back, unless a command moved it elsewhere,
  // such as a rename box or a dialog.
  // A press outside the menu closes it. A press inside it, such as on a
  // disabled command, keeps it open, and the next press is checked again.
  const onOutsidePointerDown = (event) => {
    if (!menu.contains(event.target)) close();
  };
  const close = () => {
    document.removeEventListener("pointerdown", onOutsidePointerDown);
    delete win.closeExplorerContextMenu;
    const hadFocus = menu.contains(document.activeElement);
    menu.remove();
    if (hadFocus) focusExplorerList(win, previousFocus);
  };
  win.closeExplorerContextMenu = close;
  if (background) renderExplorerBackgroundMenu(menu, win.currentFolderId);
  else renderExplorerItemMenu(menu, selected, recycle);
  win.el.appendChild(menu);
  menu.style.left = "0px";
  menu.style.top = "0px";
  const { bounds, scale } = explorerMenuSpace();
  const rect = menu.getBoundingClientRect();
  const left =
    clientX + rect.width <= bounds.right ? clientX : clientX - rect.width;
  const top =
    clientY + rect.height <= bounds.bottom ? clientY : clientY - rect.height;
  menu.style.left = `${(Math.max(bounds.left, left) - rect.left) / scale}px`;
  menu.style.top = `${(Math.max(bounds.top, top) - rect.top) / scale}px`;
  // Focus the first real row, never a command in a closed submenu.
  menu
    .querySelector(
      ":scope > button:not(:disabled), :scope > .context-parent > button:not(:disabled)",
    )
    ?.focus({ preventScroll: true });
  menu.addEventListener("click", async (event) => {
    try {
      const button = event.target.closest("button");
      const command = button?.dataset.command || button?.dataset.action;
      if (!command || button.disabled) return;
      // The menu closes first, so a dialog that the command opens gives the
      // focus back to the list when it closes.
      close();
      if (background) {
        await runExplorerBackgroundCommand(win, command);
        return;
      }
      if (command === "open" || command === "preview")
        openExplorerNode(win, fs.getNode(selected[0]));
      if (command === "edit") {
        const node = fs.getNode(selected[0]);
        const editor = explorerItemEditor(node);
        if (editor) await openXPProgram(editor.id, { file: node });
      }
      if (command === "download") await downloadToComputer(selected[0]);
      if (command === "cut") fileOps.cut(selected);
      if (command === "copy") fileOps.copy(selected);
      if (command === "restore") await restoreFromRecycleBin(selected);
      if (command === "properties") XPDialogs.properties(selected[0]);
      if (command === "rename") startExplorerRename(win, selected[0]);
      if (command === "delete") await confirmRecycleDelete(selected);
      if (command === "permanent") await confirmRecycleBinDelete(selected);
    } catch (error) {
      await alertFileOperationError(error);
    }
  });
  menu.addEventListener("keydown", (event) => {
    // The keys move only among the items of the menu or submenu that has
    // the focus.
    const scope = event.target.closest('[role="menu"]');
    const buttons = [...scope.querySelectorAll("button:not(:disabled)")].filter(
      (button) => button.closest('[role="menu"]') === scope,
    );
    const index = buttons.indexOf(document.activeElement);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      document.activeElement?.click();
      return;
    }
    if (["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      const target =
        event.key === "Home"
          ? buttons[0]
          : event.key === "End"
            ? buttons.at(-1)
            : buttons[
                (index +
                  (event.key === "ArrowDown" ? 1 : -1) +
                  buttons.length) %
                  buttons.length
              ];
      target?.focus({ preventScroll: true });
    }
  });
  document.addEventListener("pointerdown", onOutsidePointerDown);
};

const createExplorerIcon = (node) => {
  const icon = document.createElement("span");
  icon.className = "explorer-item-icon";
  const addImage = (fileName) => {
    const image = document.createElement("img");
    image.src = XP_ICON_PATHS[fileName];
    image.alt = "";
    icon.appendChild(image);
    return icon;
  };

  if (node.id === fs.DRIVE_C || node.id === fs.DRIVE_D)
    return addImage("LocalDisk.png");
  if (node.id === fs.DRIVE_F) return addImage("RemovableMedia.png");
  if (node.id === fs.MY_MUSIC) return addImage("MyMusic.png");
  if (node.id === fs.MY_PICTURES) return addImage("MyPictures.png");
  if (node.app && systemShortcuts[node.app]) {
    const shortcut = createGameIconElement(node.app, "explorer-item-icon");
    shortcut.classList.remove("system-icon");
    return shortcut;
  }
  if (node.type === "folder") {
    return addImage("NewFolder.png");
  }

  const game = node.app ? gamesList[node.app] : null;
  if (game) {
    if (game.icon) {
      const image = document.createElement("img");
      image.src = game.icon;
      image.alt = "";
      icon.appendChild(image);
    } else {
      icon.classList.add("explorer-item-emoji");
      icon.textContent = getGameIcon(node.app);
    }
    return icon;
  }

  addImage(fileIconName(node.name));
  const source = XPDialogs.embeddedFileIconSource(node);
  if (source) {
    const image = icon.firstElementChild;
    const fallback = image.src;
    image.classList.add("explorer-embedded-icon");
    XPDialogs.loadPicturePreview(image, source, () => {
      image.classList.remove("explorer-embedded-icon");
      image.src = fallback;
    });
  }
  return icon;
};

XPDialogs.setNodeIconFactory(createExplorerIcon);

const explorerItemDescription = (node) =>
  node.app && gamesList[node.app] ? "Game" : XPDialogs.describeNodeType(node);

const openExplorerPicture = (file) =>
  openXPProgram("__picture-viewer", { file });

const openExplorerNode = (win, node) => {
  // XP opens Properties for an item in the Recycle Bin.
  if (isDeletedNode(node.id)) {
    XPDialogs.properties(node.id);
    return;
  }
  if (node.type === "folder") {
    navigateExplorer(win, node.id);
    return;
  }
  try {
    if (XPDialogs.picturePreviewSource(node)) openExplorerPicture(node);
    else fs.open(node.id);
  } catch (error) {
    alertFileOperationError(error);
  }
};

// Explorer windows always show an existing folder; a deleted one is replaced
// by My Computer before this renders.
const renderExplorerItems = (win, contentRoot = win.el) => {
  const main = contentRoot.querySelector(".explorer-main");
  const folder = fs.getNode(win.currentFolderId);

  win.title =
    folder.id === fs.MY_COMPUTER ? "My Computer" : explorerDisplayName(folder);
  win.el.querySelector(".title-text").textContent = win.title;
  renderTaskButtons();
  const titleIcon = win.el.querySelector(".title-icon");
  titleIcon.replaceChildren();
  const image = document.createElement("img");
  image.src =
    folder.id === fs.RECYCLE_BIN
      ? getRecycleBinIconPath()
      : folder.id === fs.MY_COMPUTER
        ? "assets/xp/icons/MyComputer.png"
        : folder.id === fs.MY_MUSIC
          ? "assets/xp/icons/MyMusic.png"
          : folder.id === fs.MY_PICTURES
            ? "assets/xp/icons/MyPictures.png"
            : "assets/xp/icons/MyDocuments.png";
  image.alt = "";
  titleIcon.appendChild(image);
  renderExplorerTree(win);

  const explorerContent = main.closest(".explorer-content");
  const chrome = explorerContent.querySelector(".explorer-chrome");
  // XP names its shell folders in the address bar and shows paths elsewhere.
  chrome.querySelector("input").value = [
    fs.MY_DOCUMENTS,
    fs.SHARED_DOCUMENTS,
    fs.DESKTOP,
  ].includes(folder.id)
    ? explorerDisplayName(folder)
    : fs.getPath(folder.id);
  chrome.querySelector(".explorer-address-field img").src =
    folder.id === fs.RECYCLE_BIN
      ? getRecycleBinIconPath()
      : folder.id === fs.MY_COMPUTER
        ? XP_ICON_PATHS["MyComputer.png"]
        : folder.id === fs.MY_MUSIC
          ? XP_ICON_PATHS["MyMusic.png"]
          : folder.id === fs.MY_PICTURES
            ? XP_ICON_PATHS["MyPictures.png"]
            : XP_ICON_PATHS["MyDocuments.png"];
  chrome.querySelector('[data-explorer-action="back"]').disabled =
    explorerHistoryTarget(win, -1) === -1;
  chrome.querySelector('[data-explorer-action="forward"]').disabled =
    explorerHistoryTarget(win, 1) === -1;
  chrome.querySelector('[data-explorer-action="up"]').disabled =
    !folder.parent &&
    ![fs.MY_COMPUTER, fs.RECYCLE_BIN].includes(win.currentFolderId);

  // XP's tile view shows no folder heading.
  main.querySelector("h2").hidden = true;

  const items = main.querySelector(".explorer-items");
  // Like XP, the empty part of the list takes a drop into the folder that
  // it shows. My Computer and the Recycle Bin take none.
  const takesDrop = !(
    folder.id === fs.MY_COMPUTER || fs.isInRecycleBin(folder.id)
  );
  if (!items.dataset.dropWired) {
    items.dataset.dropWired = "true";
    wireFolderDropTarget(items, folder.id);
    wireListFocusMark(items, ".explorer-item");
  }
  if (takesDrop) items.dataset.dropDestinationId = folder.id;
  else delete items.dataset.dropDestinationId;
  const view = explorerViewFor(folder.id);
  // A new render of the same folder keeps the selection, like XP.
  const kept = new Set(
    win.renderedFolderId === folder.id ? selectedExplorerNodes(win) : [],
  );
  // The focused item keeps the focus too, so the keys still act on it.
  const focusedItem = document.activeElement?.closest?.(".explorer-item");
  const itemHadFocus = items.contains(focusedItem);
  const focusedId =
    win.renderedFolderId === folder.id && itemHadFocus
      ? focusedItem.dataset.nodeId
      : null;
  // A window that is not active keeps the item that it gives the keys to
  // when it becomes active again, like XP. The render keeps it by id.
  const rememberedItem = win.el.lastFocusedElement?.closest(".explorer-item");
  const rememberedId =
    win.renderedFolderId === folder.id && items.contains(rememberedItem)
      ? rememberedItem.dataset.nodeId
      : null;
  // The render removes any open rename box, so its blur must not rename the
  // file, also when the folder changes. In the same folder, the box opens
  // again with the text typed so far.
  const renameBox = items.querySelector(".explorer-rename");
  renameBox?.dropRename();
  const rename =
    focusedId && renameBox === document.activeElement ? renameBox : null;
  // If the focused item is gone, the list keeps the focus, like XP.
  const keepFocus = () => {
    if (!itemHadFocus) return;
    const kept =
      focusedId &&
      items.querySelector(
        `.explorer-item[data-node-id="${CSS.escape(focusedId)}"]`,
      );
    // A box with no change yet shows the current name, which another
    // window can have changed.
    if (rename && kept) {
      const input = startExplorerRename(win, focusedId);
      if (rename.value !== rename.dataset.originalName) {
        input.value = rename.value;
        input.setSelectionRange(rename.selectionStart, rename.selectionEnd);
      }
    } else if (!kept) focusExplorerList(win);
  };
  // Another folder starts with no mark, like Wine's
  // LISTVIEW_DeleteAllItems.
  if (win.renderedFolderId !== folder.id) delete items.dataset.selectionMark;
  win.renderedFolderId = folder.id;
  items.dataset.view = view;
  items.innerHTML = "";
  main.dataset.view = view;
  const strip = main.querySelector(".explorer-filmstrip");
  if (view !== "filmstrip") strip?.remove();
  else if (!strip) main.insertBefore(createExplorerFilmstrip(), items);

  const myComputerGroup = (node) =>
    [fs.SHARED_DOCUMENTS, fs.MY_DOCUMENTS].includes(node.id)
      ? "Files Stored on This Computer"
      : node.id === fs.DRIVE_F
        ? "Devices with Removable Storage"
        : "Hard Disk Drives";
  const myComputerGroupOrder = [
    "Files Stored on This Computer",
    "Hard Disk Drives",
    "Devices with Removable Storage",
  ];
  const myComputerOrder = [
    fs.SHARED_DOCUMENTS,
    fs.MY_DOCUMENTS,
    fs.DRIVE_C,
    fs.DRIVE_D,
    fs.DRIVE_F,
  ];
  const arrangement = explorerArrangementFor(folder.id);
  const compareItems = (a, b) => {
    let order = 0;
    if (arrangement === "size") order = a.size - b.size;
    if (arrangement === "modified") order = a.modified - b.modified;
    if (arrangement === "type") {
      order = explorerItemDescription(a).localeCompare(
        explorerItemDescription(b),
      );
    }
    return order || a.name.localeCompare(b.name);
  };
  const children = [
    ...(folder.id === fs.MY_COMPUTER
      ? [fs.getNode(fs.SHARED_DOCUMENTS), fs.getNode(fs.MY_DOCUMENTS)]
      : []),
    ...fs.getChildren(folder.id),
  ]
    .filter(Boolean)
    .sort((a, b) =>
      folder.id === fs.MY_COMPUTER
        ? myComputerGroupOrder.indexOf(myComputerGroup(a)) -
            myComputerGroupOrder.indexOf(myComputerGroup(b)) ||
          (arrangement
            ? compareItems(a, b)
            : myComputerOrder.indexOf(a.id) - myComputerOrder.indexOf(b.id))
        : (a.type === "folder" ? 0 : 1) - (b.type === "folder" ? 0 : 1) ||
          compareItems(a, b),
    );

  if (!children.length) {
    // XP leaves an empty folder's view blank.
    explorerContent.querySelector(".explorer-status").textContent = "0 objects";
    keepFocus();
    renderExplorerSelection(win);
    return;
  }

  if (view === "details") {
    const header = document.createElement("div");
    header.className = "explorer-details-header";
    // XP's columns. My Computer shows no sizes or dates, because the
    // simulation has no drive capacity.
    (folder.id === fs.MY_COMPUTER
      ? ["Name", "Type"]
      : ["Name", "Size", "Type", "Date Modified"]
    ).forEach((title) => {
      const cell = document.createElement("span");
      cell.textContent = title;
      header.appendChild(cell);
    });
    items.appendChild(header);
  }

  let currentGroup = "";
  children.forEach((node) => {
    if (folder.id === fs.MY_COMPUTER) {
      const group = myComputerGroup(node);
      if (group !== currentGroup) {
        const groupHeading = document.createElement("h3");
        groupHeading.className = "explorer-group-heading";
        groupHeading.textContent = group;
        items.appendChild(groupHeading);
        currentGroup = group;
      }
    }
    const item = document.createElement("button");
    item.type = "button";
    item.className = "explorer-item";
    item.dataset.nodeId = node.id;
    item.draggable = !node.protected;

    const label = document.createElement("span");
    label.className = "explorer-item-label";
    const name = document.createElement("b");
    name.textContent =
      folder.id === fs.MY_COMPUTER && node.id === fs.MY_DOCUMENTS
        ? `${fs.getNode(fs.USER_PROFILE).name}'s Documents`
        : explorerDisplayName(node);
    const description = document.createElement("small");
    description.textContent = explorerItemDescription(node);
    label.appendChild(name);
    // Like XP, the tooltip never shows a hidden extension.
    item.title = name.textContent;
    // System folders show only their name, like XP.
    if (folder.id !== fs.MY_COMPUTER && !node.protected)
      label.appendChild(description);
    if (view === "tiles") {
      XPDialogs.measurePicture(node, (dimensions) => {
        const detail = document.createElement("small");
        detail.textContent = dimensions;
        description.before(detail);
      });
    }

    const itemIcon = createExplorerIcon(node);
    if (view === "thumbnails" || view === "filmstrip")
      XPDialogs.fillThumbnail(itemIcon, node, createExplorerIcon);
    if (kept.has(node.id)) item.classList.add("selected");
    item.append(itemIcon, label);
    if (folder.id === fs.MY_COMPUTER) item.classList.add("my-computer-item");
    if (view === "details") {
      item.classList.add("explorer-details-row");
      const type = document.createElement("span");
      type.className = "explorer-detail-type";
      type.textContent = explorerItemDescription(node);
      if (folder.id === fs.MY_COMPUTER) item.append(type);
      else {
        const size = document.createElement("span");
        size.className = "explorer-detail-size";
        size.textContent =
          node.type === "folder"
            ? ""
            : XPDialogs.formatKilobytes(fs.getSize(node.id));
        const modified = document.createElement("span");
        modified.className = "explorer-detail-modified";
        modified.textContent = XPDialogs.formatDetailsDate(node.modified);
        item.append(size, type, modified);
      }
    }
    item.addEventListener("click", (event) => {
      selectListItemByClick(
        items,
        [...items.querySelectorAll(".explorer-item")],
        item,
        event,
        explorerSelectsByOrder(items),
      );
      renderExplorerSelection(win);
    });
    item.addEventListener("dragstart", (event) => {
      // The dragged item comes first, so a window that takes one item,
      // such as the Command Prompt, gets that one.
      const ids = selectedExplorerNodes(win);
      explorerDragIds = ids.includes(node.id)
        ? [node.id, ...ids.filter((id) => id !== node.id)]
        : [node.id];
      event.dataTransfer.setData(
        XPDialogs.ITEM_DRAG_TYPE,
        JSON.stringify(explorerDragIds),
      );
      event.dataTransfer.setData(
        "application/x-astro-vfs-from-bin",
        JSON.stringify(explorerDragIds.filter((id) => fs.isInRecycleBin(id))),
      );
      event.dataTransfer.effectAllowed = "move";
    });
    item.addEventListener("dblclick", () => openExplorerNode(win, node));
    item.addEventListener("keydown", (e) => {
      // Alt+Enter shows Properties, from the shell's keys.
      if (e.key === "Enter" && !e.altKey) {
        e.preventDefault();
        openExplorerNode(win, node);
      }
      if (e.key === "F2" && !node.protected) {
        e.preventDefault();
        startExplorerRename(win, node.id);
      }
    });
    item.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      // A right-click on a selected item keeps the whole selection, like XP.
      if (!item.classList.contains("selected")) item.click();
      item.focus({ preventScroll: true });
      openExplorerContextMenu(win, event.clientX, event.clientY);
    });
    // A deleted folder takes no drops: nothing new goes in the Recycle Bin.
    if (node.type === "folder" && !fs.isInRecycleBin(node.id))
      wireFolderDropTarget(item, node.id);
    items.appendChild(item);
    if (node.id === focusedId) item.focus({ preventScroll: true });
    if (node.id === rememberedId) win.el.lastFocusedElement = item;
  });
  explorerContent.querySelector(".explorer-status").textContent =
    `${children.length} ${children.length === 1 ? "object" : "objects"}`;
  keepFocus();
  renderExplorerSelection(win);
};

// Games participate in the filesystem as ".game" files on the Desktop,
// opened through the registered file association.
const gameFileName = (gameId) =>
  `${formatGameTitle(gameId)
    // eslint-disable-next-line no-control-regex -- Windows rejects ASCII control characters.
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "")
    .replace(/\s+/g, " ")
    .trim()}.game`;

const syncGameFiles = () => {
  if (!fs.canWrite) return;
  return fs.transaction(
    () => {
      for (const gameId of Object.keys(gamesList)) {
        if (!fs.findByApp(gameId).length)
          fs.createFile(fs.DESKTOP, gameFileName(gameId), { app: gameId });
      }
    },
    { retry: 3 },
  );
};

window.addEventListener("message", (event) => {
  if (event.origin !== location.origin) return;
  const message = event.data;
  if (message?.event === "astro.game-data-retention") {
    const win = openWindows.get(message.gameId);
    if (win && event.source === win.player?.contentWindow) {
      win.removeGameDataOnClose =
        message.keep === false
          ? {
              storageId: message.storageId || message.gameId,
              fileName: message.fileName,
            }
          : false;
    }
    return;
  }
  if (message?.event !== "astro.offline-game-ready") {
    return;
  }
  const offlineGameIds = new Set([
    "revcdos",
    "pink-panther-passport-to-peril",
    "pink-panther-hokus-pokus",
  ]);
  if (!offlineGameIds.has(message.gameId)) return;
  const win = openWindows.get(message.gameId);
  if (!win || event.source !== win.player?.contentWindow) return;
  offlineManager.downloadGame(message.gameId).catch((error) => {
    console.error("Could not add the game to Offline Games:", error);
  });
});

// A ".game" file is the simulation's shortcut, to a game or to a system
// window such as My Computer or the Recycle Bin. Like an XP shortcut, it
// reports the window that it opens: START /WAIT waits for it, and /MAX
// maximizes it.
// A ".game" file with no target or an unknown one opens nothing.
fs.registerFileType(".game", (file, { opened } = {}) =>
  gamesList[file.app]
    ? openGameWindow(file.app, opened)
    : Object.hasOwn(systemShortcuts, file.app)
      ? openSystemWindow(file.app, { opened })
      : undefined,
);

const restoreDefaultDesktop = async () => {
  await fs.transaction(() => {
    Object.keys(gamesList).forEach((gameId) =>
      fs.findByApp(gameId).forEach((node) => fs.destroy(node.id)),
    );
  });
  localStorage.removeItem("desktopIconPositions");
  localStorage.removeItem("desktopLayoutSettings");
  await syncGameFiles();
};

const resetAstroXp = async () => {
  userStorageKeys().forEach((key) => localStorage.removeItem(key));
  XPDialogs.forgetFolderOptions();
  await fs.reset();
  await syncGameFiles();
};

// A new Explorer window opens on the folder itself, so Back starts off,
// like XP. The first one waits for its code to load.
// Explorer never browses into a folder in the Recycle Bin.
fs.registerFolderHandler((folder) =>
  openSystemWindow(
    "__my-documents",
    isDeletedNode(folder.id) ? {} : { folderId: folder.id },
  ),
);

// XP's Folder Options, from Tools in Explorer and from Control Panel. It
// shows only the View tab, and in it only the setting that the simulation
// has: "Hide extensions for known file types". Like ReactOS, Tools in a
// window opens a sheet of that window (CShellBrowser::DoFolderOptions in
// browseui/shellbrowser.cpp): the window is disabled while it is open, the
// sheet hides while the window is minimized, and it closes with the window.
// The Control Panel icon opens one sheet of its own, with no owner
// (Options_RunDLL in shell32/dialogs/folder_options.cpp). Opening a sheet
// again brings it to the top.
const folderOptionsDialogs = new Map();
const openFolderOptions = (owner = null) => {
  const open = folderOptionsDialogs.get(owner);
  if (open) {
    open.activate();
    return;
  }
  const dialog = XPDialogs.createDialog({
    title: "Folder Options",
    modal: false,
    help: true,
    owner,
    disablesOwner: !!owner,
    standalone: !owner,
  });
  folderOptionsDialogs.set(owner, dialog);
  dialog.onResult(() => folderOptionsDialogs.delete(owner));
  dialog.el.classList.add("folder-options-dialog");
  dialog.body.innerHTML = `
    <div class="taskbar-properties-tabs" role="tablist">
      <button type="button" role="tab" aria-selected="true">View</button>
    </div>
    <div class="taskbar-properties-panel folder-options-view" role="tabpanel">
      <span class="folder-options-label">Advanced settings:</span>
      <div class="folder-options-advanced" role="group" aria-label="Advanced settings">
        <div class="folder-options-branch"><img src="${XP_ICON_PATHS["NewFolder.png"]}" alt="">Files and Folders</div>
        <label class="folder-options-setting"><input type="checkbox" data-folder-option="hide-extensions">Hide extensions for known file types</label>
      </div>
      <button type="button" class="xp-btn folder-options-restore">Restore Defaults</button>
    </div>
    <div class="dlg-buttons taskbar-properties-buttons"></div>`;
  const hide = dialog.body.querySelector(
    '[data-folder-option="hide-extensions"]',
  );
  hide.checked = XPDialogs.hidesKnownExtensions();
  const apply = XPDialogs.createDialogButton(
    { id: "apply", label: "Apply" },
    () => {
      XPDialogs.setHideKnownExtensions(hide.checked);
      apply.disabled = true;
    },
  );
  apply.disabled = true;
  const ok = XPDialogs.createDialogButton(
    { id: "ok", label: "OK", isDefault: true },
    () => {
      if (!apply.disabled) apply.click();
      dialog.close("ok");
    },
  );
  const cancel = XPDialogs.createDialogButton(
    { id: "cancel", label: "Cancel", isCancel: true },
    () => dialog.close("cancel"),
  );
  dialog.defaultButton = ok;
  dialog.body
    .querySelector(".taskbar-properties-buttons")
    .append(ok, cancel, apply);
  hide.addEventListener("change", () => (apply.disabled = false));
  // Restore Defaults sets the boxes as in a new XP. Apply or OK saves them.
  dialog.body
    .querySelector(".folder-options-restore")
    .addEventListener("click", () => {
      hide.checked = true;
      apply.disabled = false;
    });
  hide.focus();
};

// Keep open explorer windows and desktop shortcuts in sync with filesystem
// changes, and with Folder Options, which change how names show.
const setupExplorerFilesystemSync = () => {
  const refresh = () => {
    openWindows.forEach((win) => {
      if (win.type !== "system" || !win.currentFolderId) return;
      if (
        !fs.getNode(win.currentFolderId) ||
        isDeletedNode(win.currentFolderId)
      )
        win.currentFolderId = fs.MY_COMPUTER;
      renderExplorerItems(win);
    });
    if (iconsBuilt) buildDesktopIcons();
    renderTaskButtons();
  };
  document.addEventListener(XPDialogs.FOLDER_OPTIONS_EVENT, refresh);
  fs.subscribe(refresh);
};
