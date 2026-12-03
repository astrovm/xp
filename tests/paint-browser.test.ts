// @ts-nocheck -- Exercise Paint's real menus and dialogs with browser/storage boundaries.
import { afterEach, expect, test } from "bun:test";
import { cleanupShells, loadShell, flushShell } from "./helpers/shell-harness";
import { pressAltGr } from "./helpers/keys";
import { checkMenuBar } from "./helpers/menu-bar";
afterEach(cleanupShells);
async function setup([imageWidth, imageHeight] = [8, 6]) {
  const s = await loadShell(),
    titles = [],
    messages = [],
    writes = [],
    wallpapers = [],
    saveOptions = [];
  const getContext = s.window.HTMLCanvasElement.prototype.getContext;
  s.window.HTMLCanvasElement.prototype.getContext = function (...args) {
    const context = getContext.apply(this, args);
    for (const method of [
      "save",
      "restore",
      "translate",
      "rotate",
      "scale",
      "transform",
    ])
      context[method] = () => {};
    return context;
  };
  const createElement = s.document.createElement.bind(s.document);
  s.document.createElement = (name, ...args) => {
    const element = createElement(name, ...args);
    if (name === "img")
      Object.defineProperty(element, "src", {
        set(value) {
          Object.defineProperties(element, {
            naturalWidth: { value: imageWidth },
            naturalHeight: { value: imageHeight },
          });
          queueMicrotask(() =>
            element.dispatchEvent(
              new s.window.Event(value === "invalid" ? "error" : "load"),
            ),
          );
        },
      });
    return element;
  };
  // The paths of the pictures that a test moved.
  const paths = new Map();
  // Paint's window, as the shell gives it.
  const windowElement = s.document.createElement("div");
  windowElement.className = "xp-window";
  windowElement.tabIndex = -1;
  s.document.body.append(windowElement);
  const context = {
    windowElement,
    // The shell's access key text: the letter after & is underlined.
    setAccessKeyText: (element, label) => {
      const marker = label.indexOf("&");
      const key = s.document.createElement("span");
      key.className = "menu-accesskey";
      key.textContent = label[marker + 1];
      element.replaceChildren(
        label.slice(0, marker),
        key,
        label.slice(marker + 2),
      );
    },
    dialogs: s.window.XPDialogs,
    myPictures: "pictures",
    pictureUrl: (file) => file.content || null,
    // A test moves a picture by changing its path here.
    pathOf: (id) => paths.get(id) ?? `C:\\Pictures\\${id}`,
    // "anim" and "deleted" stand for pictures in the Recycle Bin.
    folderOf: (id) =>
      id === "other"
        ? "other-folder"
        : ["anim", "deleted"].includes(id)
          ? null
          : "pictures",
    setTitle: (title) => titles.push(title),
    showMessage: (...args) => messages.push(args),
    close: () => messages.push(["close"]),
    setWallpaper: (value) => wallpapers.push(value),
    saveFile: async (options) => {
      saveOptions.push(options);
      return { parentId: "pictures", name: "drawing.bmp" };
    },
    openFile: async () => ({
      id: "opened",
      name: "image.png",
      content: "image-data",
    }),
    writeFile: async (...args) => {
      writes.push(args);
      return { id: "saved", name: args[1] };
    },
    setFileContent: async (...args) => {
      writes.push(args);
      return { id: args[0], name: "drawing.bmp" };
    },
  };
  const mounted = s.window.XPApplicationRegistry.get("__paint").loaded.mount(
    context,
    {},
  );
  const root = mounted.element;
  windowElement.append(root);
  const command = async (name) => {
    root.querySelector(`[data-paint-command="${name}"]`).click();
    await flushShell();
  };
  const answer = async (id) => {
    s.document.querySelector(`.xp-dialog [data-action="${id}"]`).click();
    await flushShell();
  };
  const key = async (key, ctrlKey = false, code = undefined) => {
    const event = new s.window.KeyboardEvent("keydown", {
      key,
      code,
      ctrlKey,
      bubbles: true,
      cancelable: true,
    });
    root.dispatchEvent(event);
    await flushShell();
    return event.defaultPrevented;
  };
  return {
    s,
    windowElement,
    root,
    mounted,
    context,
    paths,
    titles,
    messages,
    writes,
    wallpapers,
    saveOptions,
    command,
    answer,
    key,
    canvas: root.querySelector("canvas"),
  };
}
test("Paint draws and saves a high-density new picture without enlarging its workspace", async () => {
  const h = await setup();
  expect([h.canvas.width, h.canvas.height]).toEqual([2064, 1536]);
  expect([h.canvas.style.width, h.canvas.style.height]).toEqual([
    "516px",
    "384px",
  ]);
  await h.command("attributes");
  expect(h.s.document.querySelector('[name="width"]').value).toBe("2064");
  expect(h.s.document.querySelector('[name="height"]').value).toBe("1536");
  await h.answer("cancel");
  await h.command("save");
  const bmp = Buffer.from(h.writes[0][2].split(",")[1], "base64");
  expect([bmp.readInt32LE(18), bmp.readInt32LE(22)]).toEqual([2064, 1536]);
  await h.command("open");
  expect([h.canvas.width, h.canvas.height]).toEqual([8, 6]);
  expect([h.canvas.style.width, h.canvas.style.height]).toEqual(["8px", "6px"]);
  await h.command("save");
  expect(h.writes.at(-1)[2].paintDensity).toBeUndefined();
});
test("Paint reopens a high-density save at its previous display scale", async () => {
  const h = await setup([2064, 1536]);
  await h.command("save");
  const { paintDensity } = h.writes[0][3];
  expect(paintDensity).toBe(4);
  h.context.openFile = async () => ({
    id: "hires",
    name: "hires.bmp",
    content: h.writes[0][2],
    paintDensity,
  });
  await h.command("open");
  expect([h.canvas.width, h.canvas.height]).toEqual([2064, 1536]);
  expect([h.canvas.style.width, h.canvas.style.height]).toEqual([
    "516px",
    "384px",
  ]);
});
test("Paint still opens existing pictures larger than its high-density edit limit", async () => {
  const h = await setup([4096, 4096]);
  await h.command("open");
  expect([h.canvas.width, h.canvas.height]).toEqual([4096, 4096]);
  expect([h.canvas.style.width, h.canvas.style.height]).toEqual([
    "4096px",
    "4096px",
  ]);
});
test("Paint rejects oversized high-density resize and stretch without changing the picture", async () => {
  const h = await setup();
  await h.command("attributes");
  h.s.document.querySelector('[name="width"]').value = "4096";
  h.s.document.querySelector('[name="height"]').value = "4096";
  await h.answer("ok");
  expect(h.s.document.querySelector(".xp-dialog").textContent).toContain(
    "no more than 8,847,360 pixels",
  );
  await h.answer("ok");
  await h.command("stretch");
  h.s.document.querySelector('[name="horizontal"]').value = "10000";
  await h.answer("ok");
  expect(h.s.document.querySelector(".xp-dialog").textContent).toContain(
    "no more than 8,847,360 pixels",
  );
  await h.answer("ok");
  expect([h.canvas.width, h.canvas.height]).toEqual([2064, 1536]);
  expect(await h.mounted.beforeClose()).toBeTrue();
});
test("Paint saves new and existing pictures, protects unsaved edits and reports failed writes", async () => {
  const h = await setup();
  expect(await h.mounted.beforeClose()).toBeTrue();
  expect(
    h.root.querySelector('[data-paint-command="wallpaper-tiled"]').disabled,
  ).toBeTrue();
  await h.command("clear-image");
  const canceled = h.mounted.beforeClose();
  await h.answer("cancel");
  expect(await canceled).toBeFalse();
  const discarded = h.mounted.beforeClose();
  await h.answer("no");
  expect(await discarded).toBeTrue();
  const saved = h.mounted.beforeClose();
  await h.answer("yes");
  expect(await saved).toBeTrue();
  expect(h.writes[0].slice(0, 2)).toEqual(["pictures", "drawing.bmp"]);
  // Save As lists the types Paint writes, with no All Files, and the
  // dialog adds .bmp to other names.
  expect(h.saveOptions[0]).toMatchObject({
    defaultName: "untitled",
    filter: [".bmp", ".dib", ".jpg", ".jpeg", ".png"],
    defaultExtension: ".bmp",
    allFiles: false,
  });
  expect(h.writes[0][2]).toStartWith("data:image/bmp;base64,Qk");
  expect(h.titles.at(-1)).toBe("drawing - Paint");
  // Save As finds the file when it writes, and the Replace answer is the
  // only check, like Notepad's.
  expect(h.writes[0][3]).toEqual({
    contentEncoding: "data-url",
    paintDensity: 4,
  });
  await h.command("save");
  expect(h.writes[1][0]).toBe("saved");
  expect(h.writes[1][2]).toEqual({
    expectedContent: h.writes[0][2],
    contentEncoding: "data-url",
    paintDensity: 4,
  });
  await h.command("wallpaper-tiled");
  await h.command("wallpaper-centered");
  expect(h.wallpapers).toEqual([
    "data:image/png;base64,",
    "data:image/png;base64,",
  ]);
  h.context.saveFile = async () => null;
  await h.command("save-as");
  expect(h.writes.length).toBe(2);
  h.context.saveFile = async () => ({
    parentId: "pictures",
    name: "other.png",
    existingId: "other",
  });
  await h.command("save-as");
  expect(h.writes[2][0]).toBe("pictures");
  expect(h.writes[2][1]).toBe("other.png");
  // Save As onto the open picture writes it as it is now. Only Save checks
  // that another window did not change it.
  expect(h.writes[2][3]).toEqual({
    contentEncoding: "data-url",
    paintDensity: 4,
  });
  h.context.setFileContent = async () => {
    throw new Error("Document changed elsewhere");
  };
  await h.command("save");
  expect(h.s.document.querySelector(".xp-dialog").textContent).toContain(
    "Document changed elsewhere",
  );
  await h.answer("ok");
  h.context.setFileContent = async () => {
    throw {};
  };
  await h.command("save");
  expect(h.s.document.querySelector(".xp-dialog").textContent).toContain(
    "The picture could not be saved.",
  );
  await h.answer("ok");
  h.mounted.unmount();
});
test("Paint does not close after new edits arrive while a save is pending", async () => {
  const h = await setup();
  let finish;
  h.context.writeFile = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  await h.command("clear-image");
  const closing = h.mounted.beforeClose();
  await h.answer("yes");
  await h.command("invert");
  finish({ id: "saved", name: "drawing.bmp" });
  expect(await closing).toBeFalse();
  const again = h.mounted.beforeClose();
  await h.answer("cancel");
  expect(await again).toBeFalse();
});
test("Paint opens valid images, rejects damaged files and respects canceled replacement", async () => {
  const h = await setup();
  await h.command("open");
  expect([h.canvas.width, h.canvas.height]).toEqual([8, 6]);
  expect(h.titles.at(-1)).toBe("image - Paint");
  await h.command("clear-image");
  const rejected = h.mounted.openFile({
    id: "another",
    name: "other.png",
    content: "data",
  });
  await h.answer("cancel");
  expect(await rejected).toBeFalse();
  await h.command("new");
  await h.answer("cancel");
  expect(h.titles.at(-1)).toBe("image - Paint");
  await h.command("open");
  await h.answer("cancel");
  expect(h.titles.at(-1)).toBe("image - Paint");
  await h.command("new");
  await h.answer("no");
  expect(h.titles.at(-1)).toBe("untitled - Paint");
  expect([h.canvas.width, h.canvas.height]).toEqual([2064, 1536]);
  h.context.openFile = async () => null;
  await h.command("open");
  await h.mounted.openFile({ content: "invalid" });
  expect(h.messages.at(-1)[1]).toContain("Paint cannot read this file");
  // A file without picture data never reaches the image loader.
  h.messages.length = 0;
  await h.mounted.openFile({ id: "empty", name: "empty.png", content: "" });
  expect(h.messages.at(-1)[1]).toContain("Paint cannot read this file");
  await h.mounted.openFile({ id: "other", name: "other.bmp", content: "data" });
  expect(h.titles.at(-1)).toBe("other - Paint");
  // Save As keeps the open picture's type when Paint can write it.
  const saves = [];
  h.context.saveFile = async (options) => {
    saves.push(options);
    return null;
  };
  await h.command("save-as");
  expect(saves.at(-1)).toMatchObject({
    defaultName: "other.bmp",
    startFolder: "other-folder",
  });
  // Browsers cannot write GIF, so Save asks for a new name and type.
  await h.mounted.openFile({ id: "anim", name: "anim.gif", content: "data" });
  await h.command("save");
  // A picture whose folder is gone saves to My Pictures.
  expect(saves.at(-1)).toMatchObject({
    defaultName: "anim",
    startFolder: "pictures",
  });
  // Save asks where to save a deleted picture. It never writes into the
  // Recycle Bin.
  const writes = h.writes.length;
  await h.mounted.openFile({
    id: "deleted",
    name: "trip.png",
    content: "data",
  });
  await h.command("save");
  expect(saves.at(-1)).toMatchObject({
    defaultName: "trip.png",
    startFolder: "pictures",
  });
  expect(h.writes).toHaveLength(writes);
});
test("Paint tools, palette, menu checks and keyboard controls stay synchronized", async () => {
  const h = await setup();
  for (const [tool, count] of [
    ["eraser", 4],
    ["airbrush", 3],
    ["brush", 4],
    ["pencil", 0],
  ]) {
    h.root.querySelector(`.paint-tool[data-tool="${tool}"]`).click();
    const options = h.root.querySelectorAll(".paint-tool-option");
    expect(options.length).toBe(count);
    if (count) {
      options[count - 1].click();
      expect(options[count - 1].classList.contains("selected")).toBeTrue();
    }
    expect(h.root.querySelector(".paint-tool.selected").dataset.tool).toBe(
      tool,
    );
  }
  const swatch = h.root.querySelector('.paint-swatch[title="#ff0000"]');
  swatch.click();
  swatch.dispatchEvent(
    new h.s.window.MouseEvent("contextmenu", { cancelable: true }),
  );
  const current = h.root.querySelector(".paint-current-colors");
  expect(current.style.getPropertyValue("--paint-primary")).toBe("#ff0000");
  expect(current.style.getPropertyValue("--paint-secondary")).toBe("#ff0000");
  h.root.querySelector('.paint-tool[data-tool="picker"]').click();
  h.canvas.dispatchEvent(
    new h.s.window.PointerEvent("pointerdown", {
      button: 0,
      clientX: 1,
      clientY: 1,
    }),
  );
  expect(current.style.getPropertyValue("--paint-primary")).toBe("#000000");
  expect(current.style.getPropertyValue("--paint-secondary")).toBe("#ff0000");
  h.canvas.dispatchEvent(
    new h.s.window.PointerEvent("pointermove", { clientX: 2, clientY: 3 }),
  );
  expect(h.root.querySelector("[data-paint-position]").textContent).toContain(
    "px",
  );
  for (const panel of ["toolbox", "colorbox", "status"]) {
    await h.command(panel);
    expect(
      h.root.querySelector(`[data-paint-panel="${panel}"]`).hidden,
    ).toBeTrue();
    await h.command(panel);
    expect(
      h.root.querySelector(`[data-paint-command="${panel}"] .paint-menu-check`)
        .textContent,
    ).toBe("✓");
  }
  await h.command("opaque");
  expect(
    h.root.querySelector('[data-paint-command="opaque"] .paint-menu-check')
      .textContent,
  ).toBe("");
  await h.command("opaque");
  expect(await h.key("t", true)).toBeTrue();
  expect(
    h.root.querySelector('[data-paint-panel="toolbox"]').hidden,
  ).toBeTrue();
  // Like Windows, a Russian layout gives the letter of the key's place:
  // its L key types "д".
  await h.key("д", true, "KeyL");
  expect(
    h.root.querySelector('[data-paint-panel="colorbox"]').hidden,
  ).toBeTrue();
  // AltGr types characters, such as "ł" on the L key of a Polish
  // keyboard. Like XP, it runs no Ctrl shortcut, also from the text tool's
  // box.
  const box = h.s.document.createElement("textarea");
  h.root.append(box);
  for (const [key, code] of [
    ["ł", "KeyL"],
    ["ś", "KeyS"],
    ["ą", "KeyA"],
  ])
    for (const event of pressAltGr(h.s.window, box, key, code))
      expect(event.defaultPrevented).toBeFalse();
  box.remove();
  await flushShell();
  expect(
    h.root.querySelector('[data-paint-panel="colorbox"]').hidden,
  ).toBeTrue();
  expect(h.s.document.querySelector(".xp-dialog")).toBeNull();
  await h.key("f", true);
  expect(h.root.classList.contains("paint-bitmap-view")).toBeTrue();
  await h.command("view-bitmap");
  expect(h.root.classList.contains("paint-bitmap-view")).toBeFalse();
  expect(await h.key("q", true)).toBeFalse();
  expect(await h.key("q")).toBeFalse();
  await h.command("select-all");
  expect(h.s.document.activeElement === h.canvas).toBeTrue();
  for (const command of ["copy", "cut", "paste", "clear", "undo", "redo"])
    await h.command(command);
  expect(await h.key("F4")).toBeTrue();
  expect(await h.key("Delete")).toBeTrue();
  const menu = h.root.querySelector(".paint-menu-group > button");
  menu.click();
  expect(h.root.querySelector(".paint-menu").hidden).toBeFalse();
  menu.dispatchEvent(
    new h.s.window.PointerEvent("pointerdown", { bubbles: true }),
  );
  expect(h.root.querySelector(".paint-menu").hidden).toBeFalse();
  menu.click();
  expect(h.root.querySelector(".paint-menu").hidden).toBeTrue();
  menu.click();
  h.s.document.body.dispatchEvent(
    new h.s.window.PointerEvent("pointerdown", { bubbles: true }),
  );
  expect(h.root.querySelector(".paint-menu").hidden).toBeTrue();
  await h.command("help");
  expect(h.messages.at(-1)[0]).toBe("Paint Help");
  await h.command("about");
  expect(h.s.document.querySelector(".xp-dialog").textContent).toContain(
    "About Paint",
  );
  await h.answer("ok");
  await h.command("exit");
  expect(h.messages.at(-1)).toEqual(["close"]);
});
test("Paint accepts and cancels attributes, transformations and custom color dialogs", async () => {
  const h = await setup();
  await h.command("attributes");
  h.s.document.querySelector('[name="width"]').value = "20";
  h.s.document.querySelector('[name="height"]').value = "10";
  await h.answer("ok");
  expect([h.canvas.width, h.canvas.height]).toEqual([20, 10]);
  await h.command("flip");
  h.s.document.querySelector('[value="rotate"]').click();
  await h.answer("ok");
  expect([h.canvas.width, h.canvas.height]).toEqual([10, 20]);
  await h.command("stretch");
  const numbers = h.s.document.querySelectorAll(
    '.paint-transform-dialog input[type="number"]',
  );
  numbers[0].value = "200";
  numbers[1].value = "50";
  numbers[2].value = "10";
  await h.answer("ok");
  expect([h.canvas.width, h.canvas.height]).toEqual([20, 10]);
  await h.command("edit-colors");
  const swatches = h.s.document.querySelectorAll(
    ".paint-edit-color-grid button",
  );
  swatches[0].click();
  expect(swatches[0].classList.contains("selected")).toBeTrue();
  await h.answer("ok");
  expect(
    h.root
      .querySelector(".paint-current-colors")
      .style.getPropertyValue("--paint-primary"),
  ).toBe("#ff8080");
  for (const command of ["flip", "stretch", "attributes", "edit-colors"]) {
    await h.command(command);
    await h.answer("cancel");
    expect([h.canvas.width, h.canvas.height]).toEqual([20, 10]);
    await h.command(command);
    h.s.document.querySelector(".xp-dialog .close-btn").click();
    await flushShell();
    expect(h.s.document.querySelectorAll(".xp-dialog").length).toBe(0);
  }
});

test("Paint's menus follow XP's menu bar rules", async () => {
  const h = await setup();
  await checkMenuBar({
    s: h.s,
    win: h.windowElement,
    control: h.canvas,
    accessKey: "f",
    settle: flushShell,
  });
  // XP's gray items stay gray, so they never run another command.
  for (const command of ["paste-from", "text-toolbar", "zoom"])
    expect(
      h.root.querySelector(`[data-paint-command="${command}"]`).disabled,
    ).toBeTrue();
});

test("Paint does not open a picture that moved while it asked to save, like XP", async () => {
  const h = await setup();
  await h.command("clear-image");
  const opening = h.mounted.openFile({
    id: "moving",
    name: "moving.png",
    content: "data",
  });
  await flushShell();
  h.paths.set("moving", "C:\\Elsewhere\\moving.png");
  await h.answer("no");
  const message = h.s.document.querySelectorAll(".xp-dialog");
  expect(message[message.length - 1].textContent).toContain(
    "C:\\Pictures\\moving was not found.",
  );
  expect(
    message[message.length - 1].querySelector(".title-text").textContent,
  ).toBe("Paint");
  await h.answer("ok");
  expect(await opening).toBeFalse();
  expect(h.titles.at(-1)).toBe("untitled - Paint");
});

// XP's Paint is an MFC program: CDocument::SaveModified names the file with
// AfxGetFileTitle, which calls GetFileTitle. So the question hides a known
// extension, like the title bar.
test("Paint's save question names the picture as its title bar does, like XP", async () => {
  const h = await setup();
  await h.mounted.openFile({ id: "art", name: "art.png", content: "data" });
  await flushShell();
  expect(h.titles.at(-1)).toBe("art - Paint");
  await h.command("clear-image");
  await h.command("new");
  const question = [...h.s.document.querySelectorAll(".xp-dialog")].at(-1);
  expect(question.querySelector(".dlg-text").textContent).toBe(
    "Save changes to art?",
  );
  await h.answer("cancel");
  expect(h.titles.at(-1)).toBe("art - Paint");
});
