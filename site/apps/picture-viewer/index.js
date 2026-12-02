import { defineApplication } from "../core/application.js";

const title = "Windows Picture and Fax Viewer";
const previousIcon = "assets/xp/explorer/filmstrip-previous.png";
const nextIcon = "assets/xp/explorer/filmstrip-next.png";

export const pictureViewerApplication = defineApplication({
  id: "__picture-viewer",
  title,
  icon: "JpegImage.png",
  kind: "viewer",
  window: { width: 1080, height: 628, className: "xp-picture-viewer-window" },
  mount(shell, instance) {
    const { fs, dialogs } = shell;
    const root = document.createElement("div");
    root.className = "xp-picture-viewer";
    const viewport = document.createElement("div");
    viewport.className = "picture-viewer-viewport";
    viewport.tabIndex = 0;
    viewport.dataset.defaultFocus = "";
    viewport.setAttribute("aria-label", "Picture");
    const toolbar = document.createElement("div");
    toolbar.className = "picture-viewer-toolbar";
    toolbar.setAttribute("role", "group");
    toolbar.setAttribute("aria-label", "Picture controls");
    let current;
    let folderId;
    let actualSize = false;

    const pictures = () =>
      fs
        .getChildren(folderId)
        .filter((file) => dialogs.picturePreviewSource(file));

    const updateNavigation = () => {
      previous.disabled = next.disabled = !pictures().some(
        ({ id }) => id !== current.id,
      );
    };
    const noPreview = () => {
      viewport.textContent = "No preview available.";
    };
    const show = (file) => {
      current = file;
      folderId = file.parent;
      const name = dialogs.displayName(file);
      shell.setTitle(`${name} - ${title}`);
      const source = dialogs.picturePreviewSource(file);
      if (!source) noPreview();
      else {
        const image = document.createElement("img");
        image.alt = name;
        viewport.replaceChildren(image);
        dialogs.loadPicturePreview(image, source, () => {
          if (image.parentElement === viewport) noPreview();
        });
      }
      updateNavigation();
    };
    const step = (direction) => {
      const files = pictures().sort((a, b) => a.name.localeCompare(b.name));
      const index = files.findIndex(({ id }) => id === current.id);
      const nextFile =
        index === -1
          ? direction < 0
            ? files.at(-1)
            : files[0]
          : files[(index + direction + files.length) % files.length];
      if (nextFile && nextFile.id !== current.id) show(nextFile);
    };

    const button = (label, action, icon) => {
      const element = document.createElement("button");
      element.type = "button";
      element.title = label;
      element.setAttribute("aria-label", label);
      element.addEventListener("click", action);
      if (icon) {
        const image = document.createElement("img");
        image.alt = "";
        image.src = icon;
        element.appendChild(image);
      }
      toolbar.appendChild(element);
      return element;
    };
    const previous = button("Previous Picture", () => step(-1), previousIcon);
    const next = button("Next Picture", () => step(1), nextIcon);
    const separator = document.createElement("span");
    separator.className = "picture-viewer-separator";
    separator.setAttribute("aria-hidden", "true");
    toolbar.appendChild(separator);
    const setActualSize = (value) => {
      actualSize = value;
      viewport.classList.toggle("picture-viewer-actual-size", actualSize);
      fit.setAttribute("aria-pressed", String(!actualSize));
      actual.setAttribute("aria-pressed", String(actualSize));
    };
    const fit = button("Best Fit", () => setActualSize(false));
    fit.className = "picture-viewer-fit";
    const actual = button("Actual Size", () => setActualSize(true));
    actual.className = "picture-viewer-size";
    setActualSize(false);
    root.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      step(event.key === "ArrowLeft" ? -1 : 1);
    });
    root.append(viewport, toolbar);
    show(instance.file);
    return {
      element: root,
      openFile: show,
      unmount: fs.subscribe(updateNavigation),
    };
  },
});
