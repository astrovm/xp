"use strict";

// ============================================
// Desktop Icons
// ============================================

const DESKTOP_ICON_METRICS = Object.freeze({
  regular: { width: 75, height: 75, gap: 0, margin: 0 },
  compact: { width: 60, height: 58, gap: 4, margin: 4 },
});
let desktopDragged = false;
// Icons dropped on a folder or the Recycle Bin stay hidden until the move
// ends, also when the Desktop redraws after each moved item. A moving icon
// is never part of the selection, so no other drag or command takes it.
const movingDesktopIds = new Set();
const markDesktopIconMoving = (icon, moving) => {
  icon.classList.toggle("desktop-moving", moving);
  icon.style.visibility = moving ? "hidden" : "";
};
const SELECTED_DESKTOP_ICONS = ".desktop-icon.selected:not(.desktop-moving)";

const getDesktopIconMetrics = (container) =>
  container.clientWidth <= 480
    ? DESKTOP_ICON_METRICS.compact
    : DESKTOP_ICON_METRICS.regular;

const getDesktopIconPositions = () => {
  const positions = readJsonStorage(
    "desktopIconPositions",
    {},
    (positions) => positions && typeof positions === "object",
  );
  let migrated = false;
  fs.getChildren(fs.DESKTOP).forEach((node) => {
    if (!node.app || !gamesList[node.app] || !positions[node.app]) return;
    if (!positions[node.id]) positions[node.id] = positions[node.app];
    delete positions[node.app];
    migrated = true;
  });
  if (migrated) writeJsonStorage("desktopIconPositions", positions);
  return positions;
};

const saveDesktopIconPosition = (icon) => {
  const positions = getDesktopIconPositions();
  positions[icon.dataset.desktopId] = {
    left: icon.offsetLeft,
    top: icon.offsetTop,
  };
  writeJsonStorage("desktopIconPositions", positions);
};

const selectDesktopIcon = (desktopId, additive = false) => {
  if (!additive)
    document.getElementById("desktop-icons").dataset.selectionMark = desktopId;
  document.querySelectorAll(".desktop-icon").forEach((el) => {
    const shouldSelect = el.dataset.desktopId === desktopId;
    el.classList.toggle(
      "selected",
      additive
        ? el.classList.contains("selected") || shouldSelect
        : shouldSelect,
    );
  });
};

// The nearest item in the arrow's direction, by place on the screen, like
// XP's list view in its icon views: the desktop and Explorer's Icons,
// Tiles, Thumbnails and Filmstrip.
const findItemInDirection = (currentIcon, icons, key) => {
  const currentRect = currentIcon.getBoundingClientRect();
  const currentX = currentRect.left + currentRect.width / 2;
  const currentY = currentRect.top + currentRect.height / 2;
  const horizontal = key === "ArrowLeft" || key === "ArrowRight";
  const sign = key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;

  return icons
    .filter((icon) => icon !== currentIcon)
    .map((icon) => {
      const rect = icon.getBoundingClientRect();
      const dx = rect.left + rect.width / 2 - currentX;
      const dy = rect.top + rect.height / 2 - currentY;
      const primary = (horizontal ? dx : dy) * sign;
      const perpendicular = Math.abs(horizontal ? dy : dx);
      return { icon, primary, score: primary + perpendicular * 2 };
    })
    .filter(({ primary }) => primary > 1)
    .sort((a, b) => a.score - b.score || a.primary - b.primary)[0]?.icon;
};

// XP's list view keeps a selection mark: the item last selected without
// Shift, by a click, a Ctrl+click, an arrow key, Home, End, Space or a
// typed letter. Shift then selects the range from the mark to the item
// and drops the rest of the selection. Ctrl+Shift with a key does the
// same, and Ctrl alone moves only the focus. In List and Details the range
// goes by order. In the icon views it is the items whose top-left corner
// is inside the rectangle around the mark and the item. Wine comctl32
// listview.c: LISTVIEW_SetSelection and LISTVIEW_LButtonDown set
// nSelectionMark, LISTVIEW_KeySelection tests Shift before Ctrl, and
// LISTVIEW_SetGroupSelection selects the range. The mark is kept on the
// list element by item id, so it outlives a redraw of the items.
const selectionMarkId = (item) => item.dataset.nodeId ?? item.dataset.desktopId;

const selectOnlyListItem = (surface, items, item) => {
  items.forEach((entry) => entry.classList.toggle("selected", entry === item));
  surface.dataset.selectionMark = selectionMarkId(item);
};

// Whether the list has a mark among its items.
const hasSelectionMark = (surface, items) =>
  items.some(
    (entry) => selectionMarkId(entry) === surface.dataset.selectionMark,
  );

// An item that gets the focus becomes the mark when the list has none, so
// a range starts at the focused item. This covers each way that the
// shell selects and focuses an item by itself: `explorer /select`,
// Filmstrip's Previous and Next, a new item and a rename. Wine
// set_main_item sets nSelectionMark when an item gets LVIS_FOCUSED and
// the list has no mark, and Wine's test_callback_mask checks this on
// Windows. A selection with no focus, such as Ctrl+A, keeps the mark.
const markFocusedListItem = (surface, items, item) => {
  if (!hasSelectionMark(surface, items))
    surface.dataset.selectionMark = selectionMarkId(item);
};

const wireListFocusMark = (surface, selector) =>
  surface.addEventListener("focusin", (event) => {
    const item = event.target.closest(selector);
    if (item)
      markFocusedListItem(
        surface,
        [...surface.querySelectorAll(selector)],
        item,
      );
  });

// The items from the mark to `item`, both included. With no mark, `item`
// becomes the mark, like Wine's LISTVIEW_SetGroupSelection.
const selectionRange = (surface, items, item, byOrder) => {
  const mark =
    items.find(
      (entry) => selectionMarkId(entry) === surface.dataset.selectionMark,
    ) || item;
  surface.dataset.selectionMark = selectionMarkId(mark);
  if (byOrder) {
    const [from, to] = [items.indexOf(mark), items.indexOf(item)].sort(
      (a, b) => a - b,
    );
    return items.slice(from, to + 1);
  }
  const a = mark.getBoundingClientRect();
  const b = item.getBoundingClientRect();
  const left = Math.min(a.left, b.left);
  const top = Math.min(a.top, b.top);
  const right = Math.max(a.right, b.right);
  const bottom = Math.max(a.bottom, b.bottom);
  return items.filter((entry) => {
    if (entry === mark || entry === item) return true;
    const rect = entry.getBoundingClientRect();
    return (
      rect.left >= left &&
      rect.left < right &&
      rect.top >= top &&
      rect.top < bottom
    );
  });
};

// An arrow key, Home, End or Space that moved to `item`, or Space on the
// focused `item`, with its modifiers. The caller moves the focus. Ctrl
// with an arrow key moves only the focus. Ctrl+Space toggles the item,
// and an item that it selects becomes the mark. Wine:
// LISTVIEW_KeySelection.
const selectListItemByKey = (surface, items, item, event, byOrder) => {
  if (event.shiftKey) {
    const range = selectionRange(surface, items, item, byOrder);
    items.forEach((entry) =>
      entry.classList.toggle("selected", range.includes(entry)),
    );
  } else if (!event.ctrlKey && !event.metaKey)
    selectOnlyListItem(surface, items, item);
  else if (event.key === " " && item.classList.toggle("selected"))
    surface.dataset.selectionMark = selectionMarkId(item);
};

// A click on `item`, with its modifiers. Ctrl toggles the item and makes
// it the mark. Ctrl+Shift adds the range by order to the selection and
// keeps the mark: Wine's LISTVIEW_LButtonDown since commit aad0b865
// ("Fix lbutton item selection with Shift+Ctrl"), which says that visual
// testing on Windows shows no move of the mark.
const selectListItemByClick = (surface, items, item, event, byOrder) => {
  const ctrl = event.ctrlKey || event.metaKey;
  if (ctrl && event.shiftKey)
    selectionRange(surface, items, item, true).forEach((entry) =>
      entry.classList.add("selected"),
    );
  else if (ctrl) {
    item.classList.toggle("selected");
    surface.dataset.selectionMark = selectionMarkId(item);
  } else selectListItemByKey(surface, items, item, event, byOrder);
};

const clearDesktopSelection = () => {
  document.querySelectorAll(".desktop-icon.selected").forEach((icon) => {
    icon.classList.remove("selected");
  });
};

const getSelectedDesktopIds = () =>
  [...document.querySelectorAll(SELECTED_DESKTOP_ICONS)].map(
    (icon) => icon.dataset.desktopId,
  );

const getSelectedFilesystemIds = () =>
  getSelectedDesktopIds().filter((id) => !!fs.getNode(id));

const getDesktopSelectionEligibility = () => {
  const selectedIds = getSelectedDesktopIds();
  const filesystemIds = selectedIds.filter((id) => !!fs.getNode(id));
  const allFilesystem =
    filesystemIds.length > 0 && filesystemIds.length === selectedIds.length;
  const movable =
    allFilesystem && filesystemIds.every((id) => !fs.isProtected(id));
  return { selectedIds, filesystemIds, allFilesystem, movable };
};

// The item whose Properties a desktop icon shows, like XP: the folder or
// file itself, and the shell folder of My Computer, My Documents and the
// Recycle Bin. Icons for programs, such as Internet Games, show none.
const DESKTOP_PROPERTIES_ITEMS = {
  "__my-computer": () => fs.MY_COMPUTER,
  "__my-documents": () => fs.MY_DOCUMENTS,
  "__recycle-bin": () => fs.RECYCLE_BIN,
};
const desktopPropertiesItem = (id) =>
  DESKTOP_PROPERTIES_ITEMS[id]?.() || (fs.getNode(id) ? id : null);
// The Properties of the one selected icon, like XP. No icon or many icons
// show none.
const showDesktopProperties = () => {
  const [id, ...more] = getSelectedDesktopIds();
  const itemId = id && !more.length && desktopPropertiesItem(id);
  if (itemId) openShellProperties(itemId);
};

const layoutDesktopIcons = (force = false) => {
  const container = document.getElementById("desktop-icons");
  const positions = force ? {} : getDesktopIconPositions();
  const metrics = getDesktopIconMetrics(container);
  const { width, height, gap, margin } = metrics;
  const usableWidth = Math.max(container.clientWidth - margin * 2, width);
  const usableHeight = Math.max(container.clientHeight - margin * 2, height);
  const columns = Math.max(1, Math.floor((usableWidth + gap) / (width + gap)));
  const rows = Math.max(1, Math.floor((usableHeight + gap) / (height + gap)));
  const icons = Array.from(container.querySelectorAll(".desktop-icon"));
  const overflowsViewport = icons.length > columns * rows;
  const requiredRows = overflowsViewport
    ? Math.ceil(icons.length / columns)
    : rows;
  const maxTop = Math.max(
    container.clientHeight - height,
    margin + (requiredRows - 1) * (height + gap),
  );
  const placed = [];
  const overlapsPlaced = (left, top) =>
    placed.some(
      (rect) =>
        left < rect.left + width &&
        left + width > rect.left &&
        top < rect.top + height &&
        top + height > rect.top,
    );
  const firstFreeGridSlot = () => {
    for (let row = 0; row < requiredRows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const left = margin + column * (width + gap);
        const top = margin + row * (height + gap);
        if (!overlapsPlaced(left, top)) return { left, top };
      }
    }
    return { left: margin, top: margin + requiredRows * (height + gap) };
  };
  container.classList.toggle("desktop-icons-overflow", overflowsViewport);
  container.style.setProperty(
    "--desktop-icon-overflow-height",
    `${margin + requiredRows * (height + gap)}px`,
  );
  // Read once: reading it after each icon's style write forces a layout per
  // icon.
  const containerWidth = container.clientWidth;

  icons.forEach((icon, index) => {
    const saved = positions[icon.dataset.desktopId];
    const column = overflowsViewport
      ? index % columns
      : Math.floor(index / rows);
    const row = overflowsViewport ? Math.floor(index / columns) : index % rows;
    let fallbackLeft = margin + column * (width + gap);
    let fallbackTop = margin + row * (height + gap);
    const savedLeft = saved?.left;
    const savedTop = saved?.top;
    const savedIsValid =
      Number.isFinite(savedLeft) &&
      Number.isFinite(savedTop) &&
      savedLeft >= 0 &&
      savedLeft <= containerWidth - width &&
      savedTop >= 0 &&
      savedTop <= maxTop &&
      !overlapsPlaced(savedLeft, savedTop);
    let left = savedIsValid ? savedLeft : fallbackLeft;
    let top = savedIsValid ? savedTop : fallbackTop;
    left = Math.max(0, Math.min(left, containerWidth - width));
    top = Math.max(0, Math.min(top, maxTop));
    if (overlapsPlaced(left, top)) ({ left, top } = firstFreeGridSlot());
    placed.push({ left, top });
    icon.style.left = `${left}px`;
    icon.style.top = `${top}px`;
  });

  if (force) {
    localStorage.removeItem("desktopIconPositions");
  }
};

// Like XP, only the top window under the pointer gets the drop. A window
// that takes no items refuses it, also when a folder is behind it: the
// icons go back. The dragged icons themselves do not count.
const findDesktopDropTarget = (clientX, clientY, draggedIds) => {
  const elements = document
    .elementsFromPoint(clientX, clientY)
    .filter((element) => !element.closest?.(".desktop-icon.selected"));
  const topWindow = elements[0]?.closest?.(".xp-window");
  const refused = topWindow ? { action: "refuse" } : null;
  for (const element of elements) {
    if (topWindow && !topWindow.contains(element)) return refused;
    if (element.closest?.('.xp-window[aria-disabled="true"]'))
      return { action: "refuse" };
    const target = element.closest?.(
      "[data-drop-action], [data-drop-destination-id]",
    );
    if (!target) continue;
    if (target.dataset.dropAction === "recycle") {
      return { action: "recycle", element: target };
    }
    // A window that does its own work with the items, such as the Run
    // dialog or Notepad. It gets an itemsdrop event and shows no drop
    // highlight.
    if (target.dataset.dropAction === "items")
      return { action: "items", box: target };
    const destinationId = target.dataset.dropDestinationId;
    if (
      destinationId === fs.DESKTOP ||
      draggedIds.has(destinationId) ||
      fs.getNode(destinationId)?.type !== "folder"
    ) {
      continue;
    }
    return { action: "move", element: target, destinationId };
  }
  return refused;
};

const wireDesktopIconDrag = (icon) => {
  // The icon moves with the pointer. A browser drag of its picture would
  // cancel the pointer and leave the icon where it was.
  icon.addEventListener("dragstart", (event) => event.preventDefault());
  icon.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;

    const additive = event.ctrlKey || event.metaKey || event.shiftKey;
    const wasSelected = icon.classList.contains("selected");
    icon.dataset.pointerSelected = String(wasSelected);
    if (!wasSelected) {
      selectDesktopIcon(icon.dataset.desktopId, additive);
    }

    const startX = event.clientX;
    const startY = event.clientY;
    const selected = [...document.querySelectorAll(SELECTED_DESKTOP_ICONS)].map(
      (item) => ({
        item,
        left: item.offsetLeft,
        top: item.offsetTop,
      }),
    );
    const container = document.getElementById("desktop-icons");
    const eligibility = getDesktopSelectionEligibility();
    const draggedIds = new Set(eligibility.filesystemIds);
    let dropTarget = null;
    desktopDragged = false;

    const onMove = (moveEvent) => {
      const deltaX = moveEvent.clientX - startX;
      const deltaY = moveEvent.clientY - startY;
      if (!desktopDragged && Math.hypot(deltaX, deltaY) < 4) return;

      desktopDragged = true;
      const groupLeft = Math.min(...selected.map(({ left }) => left));
      const groupTop = Math.min(...selected.map(({ top }) => top));
      const groupRight = Math.max(
        ...selected.map(({ item, left }) => left + item.offsetWidth),
      );
      const groupBottom = Math.max(
        ...selected.map(({ item, top }) => top + item.offsetHeight),
      );
      const clampedX = Math.max(
        -groupLeft,
        Math.min(deltaX, container.clientWidth - groupRight),
      );
      const clampedY = Math.max(
        -groupTop,
        Math.min(deltaY, container.clientHeight - groupBottom),
      );
      selected.forEach(({ item, left: startLeft, top: startTop }) => {
        const left = startLeft + clampedX;
        const top = startTop + clampedY;
        item.style.left = `${left}px`;
        item.style.top = `${top}px`;
      });

      dropTarget?.element?.classList.remove("drop-target");
      dropTarget = eligibility.movable
        ? findDesktopDropTarget(
            moveEvent.clientX,
            moveEvent.clientY,
            draggedIds,
          )
        : null;
      dropTarget?.element?.classList.add("drop-target");
    };

    const onUp = async (upEvent) => {
      icon.removeEventListener("pointermove", onMove);
      icon.removeEventListener("pointerup", onUp);
      icon.removeEventListener("pointercancel", onUp);
      dropTarget?.element?.classList.remove("drop-target");
      dropTarget =
        eligibility.movable && upEvent.type === "pointerup"
          ? findDesktopDropTarget(upEvent.clientX, upEvent.clientY, draggedIds)
          : null;
      const returnIcons = () =>
        selected.forEach(({ item, left, top }) => {
          item.style.left = `${left}px`;
          item.style.top = `${top}px`;
        });
      if (upEvent.type === "pointercancel") {
        returnIcons();
        return;
      }
      if (
        desktopDragged &&
        document
          .elementsFromPoint(upEvent.clientX, upEvent.clientY)
          .some((element) => element.closest?.(".quick-launch-toolbar"))
      ) {
        saveTaskbarSettings({
          quickLaunchItems: [
            ...new Set([
              ...getTaskbarSettings().quickLaunchItems,
              ...selected.map(({ item }) => item.dataset.desktopId),
            ]),
          ],
        });
        returnIcons();
        return;
      }
      if (desktopDragged) {
        if (dropTarget?.action === "refuse") returnIcons();
        else if (dropTarget?.action === "items") {
          // The items stay where they are. The window gets their ids,
          // the pressed icon first, so a window that takes one item, such
          // as the Command Prompt, gets that one.
          returnIcons();
          const ids = eligibility.filesystemIds;
          dropTarget.box.dispatchEvent(
            new CustomEvent("itemsdrop", {
              detail: {
                ids: [...new Set([icon.dataset.desktopId, ...ids])].filter(
                  (id) => ids.includes(id),
                ),
              },
            }),
          );
        } else if (dropTarget) {
          // The icons hide while the items move. Items that move away leave
          // the Desktop when it redraws. After a failure or Cancel, the
          // icons come back at their places.
          selected.forEach(({ item }) => {
            movingDesktopIds.add(item.dataset.desktopId);
            markDesktopIconMoving(item, true);
          });
          let failure = null;
          // Desktop items are never in the Recycle Bin when a drag starts.
          // Items deleted during the drag stay where they are.
          const ids = eligibility.filesystemIds.filter(
            (id) => !!fs.getNode(id) && !fs.isInRecycleBin(id),
          );
          if (ids.length && dropTarget.action === "recycle") {
            try {
              await fileOps.removeToBin(ids);
            } catch (error) {
              failure = error;
            }
          } else if (ids.length) {
            // A drag moves the items without the clipboard, like XP. A
            // failure shows its own alert.
            await pasteIntoFolder(dropTarget.destinationId, {
              mode: "cut",
              ids,
              fromBin: [],
            });
          }
          returnIcons();
          selected.forEach(({ item }) =>
            movingDesktopIds.delete(item.dataset.desktopId),
          );
          // Icons of another drop that still runs stay hidden.
          container.querySelectorAll(".desktop-icon").forEach((item) => {
            if (!movingDesktopIds.has(item.dataset.desktopId))
              markDesktopIconMoving(item, false);
          });
          // A failed delete shows an alert, like the Delete key.
          if (failure) await alertFileOperationError(failure);
        } else if (getDesktopLayoutSettings().autoArrange) {
          layoutDesktopIcons(true);
        } else {
          const { alignToGrid } = getDesktopLayoutSettings();
          selected.forEach(({ item }) => {
            if (alignToGrid) {
              const metrics = getDesktopIconMetrics(container);
              item.style.left = `${metrics.margin + Math.round((item.offsetLeft - metrics.margin) / (metrics.width + metrics.gap)) * (metrics.width + metrics.gap)}px`;
              item.style.top = `${metrics.margin + Math.round((item.offsetTop - metrics.margin) / (metrics.height + metrics.gap)) * (metrics.height + metrics.gap)}px`;
            }
            item.style.left = `${Math.max(0, Math.min(item.offsetLeft, container.clientWidth - item.offsetWidth))}px`;
            item.style.top = `${Math.max(0, Math.min(item.offsetTop, container.clientHeight - item.offsetHeight))}px`;
            saveDesktopIconPosition(item);
          });
        }
      }
    };

    try {
      icon.setPointerCapture(event.pointerId);
    } catch (error) {
      /* pointer capture unsupported */
    }

    icon.addEventListener("pointermove", onMove);
    icon.addEventListener("pointerup", onUp);
    icon.addEventListener("pointercancel", onUp);
  });
};

const wireDesktopSelectionRectangle = () => {
  const container = document.getElementById("desktop-icons");
  const rectangle = document.getElementById("desktop-selection");
  wireListFocusMark(container, ".desktop-icon");

  container.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || event.target !== container) return;

    container.tabIndex = 0;
    container.querySelectorAll(".desktop-icon").forEach((icon) => {
      icon.tabIndex = -1;
    });
    container.focus({ preventScroll: true });
    closeDesktopContextMenu();
    const additive = event.ctrlKey || event.metaKey;
    const initialSelection = new Set(
      Array.from(document.querySelectorAll(SELECTED_DESKTOP_ICONS)).map(
        (icon) => icon.dataset.desktopId,
      ),
    );
    if (!additive) {
      clearDesktopSelection();
    }

    const bounds = container.getBoundingClientRect();
    const startX = event.clientX - bounds.left;
    const startY = event.clientY - bounds.top;
    rectangle.hidden = false;
    rectangle.style.left = `${startX}px`;
    rectangle.style.top = `${startY}px`;
    rectangle.style.width = "0";
    rectangle.style.height = "0";

    const onMove = (moveEvent) => {
      const currentX = Math.max(
        0,
        Math.min(moveEvent.clientX - bounds.left, bounds.width),
      );
      const currentY = Math.max(
        0,
        Math.min(moveEvent.clientY - bounds.top, bounds.height),
      );
      const left = Math.min(startX, currentX);
      const top = Math.min(startY, currentY);
      const width = Math.abs(currentX - startX);
      const height = Math.abs(currentY - startY);

      Object.assign(rectangle.style, {
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        height: `${height}px`,
      });

      // Measure every icon before toggling any class, so the loop does not
      // force a style and layout pass per icon on each pointer move.
      const { scrollLeft, scrollTop } = container;
      const hits = [...document.querySelectorAll(".desktop-icon")].map(
        (icon) => [
          icon,
          icon.offsetLeft - scrollLeft < left + width &&
            icon.offsetLeft - scrollLeft + icon.offsetWidth > left &&
            icon.offsetTop - scrollTop < top + height &&
            icon.offsetTop - scrollTop + icon.offsetHeight > top,
        ],
      );
      for (const [icon, intersects] of hits) {
        icon.classList.toggle(
          "selected",
          intersects ||
            (additive && initialSelection.has(icon.dataset.desktopId)),
        );
      }
    };

    const onUp = () => {
      container.removeEventListener("pointermove", onMove);
      container.removeEventListener("pointerup", onUp);
      container.removeEventListener("pointercancel", onUp);
      rectangle.hidden = true;
    };

    try {
      container.setPointerCapture(event.pointerId);
    } catch (error) {
      /* pointer capture unsupported */
    }

    container.addEventListener("pointermove", onMove);
    container.addEventListener("pointerup", onUp);
    container.addEventListener("pointercancel", onUp);
    event.preventDefault();
  });
};

const buildDesktopIcons = () => {
  const wasBuilt = iconsBuilt;
  iconsBuilt = true;

  const container = document.getElementById("desktop-icons");
  container.hidden = getDesktopLayoutSettings().showIcons === false;
  // The rebuild removes an open rename box, so its blur must not rename.
  const renameBox = container.querySelector(".desktop-rename");
  const reopen = renameBox?.dropRename() ? renameBox : null;
  // The icon with the keys gets them back after the rebuild, like XP. An
  // icon that is gone leaves the keys on the desktop.
  const giveKeysBack = holdKeys(
    container,
    (keys) =>
      `.desktop-icon[data-desktop-id="${CSS.escape(keys.closest(".desktop-icon").dataset.desktopId)}"]`,
  );
  container.replaceChildren();
  container.tabIndex = 0;
  // System places stay available even though regular desktop files are
  // rendered directly from VirtualFS.DESKTOP.
  const desktopItems = [
    "__my-computer",
    "__my-documents",
    "__internet-games",
    "__astro-settings",
  ].filter(
    (id) =>
      systemShortcuts[id]?.desktop !== false &&
      getDesktopSystemIcons()[id] !== false,
  );
  const recycleBinItems = ["__recycle-bin"].filter(
    (id) => systemShortcuts[id]?.desktop !== false,
  );
  const desktopSort = getDesktopLayoutSettings().sort;
  const desktopNodeSortName = (node) => XPDialogs.displayName(node);
  // localeCompare with options builds a new collator on every call.
  const desktopNameCollator = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: "base",
  });
  const compareDesktopNodeNames = (a, b) =>
    desktopNameCollator.compare(desktopNodeSortName(a), desktopNodeSortName(b));
  const desktopNodeType = (node) => node.ext || node.type;
  const compareDesktopNodes = (a, b) => {
    if (desktopSort === "size")
      return a.size - b.size || compareDesktopNodeNames(a, b);
    if (desktopSort === "type")
      return (
        desktopNodeType(a).localeCompare(desktopNodeType(b)) ||
        compareDesktopNodeNames(a, b)
      );
    if (desktopSort === "modified")
      return b.modified - a.modified || compareDesktopNodeNames(a, b);
    return compareDesktopNodeNames(a, b);
  };
  const entries = [
    ...desktopItems.map((id) => ({ id, system: true })),
    ...recycleBinItems.map((id) => ({ id, system: true })),
    ...fs
      .getChildren(fs.DESKTOP)
      .slice()
      .sort(compareDesktopNodes)
      .map((node) => ({ id: node.id, node })),
  ];

  entries.forEach(({ id, system, node }) => {
    const icon = document.createElement("button");
    icon.type = "button";
    icon.className = "desktop-icon";
    icon.tabIndex = -1;
    icon.addEventListener("focus", () => {
      container.tabIndex = -1;
      container.querySelectorAll(".desktop-icon").forEach((item) => {
        item.tabIndex = item === icon ? 0 : -1;
      });
    });
    icon.dataset.desktopId = id;
    if (movingDesktopIds.has(id)) markDesktopIconMoving(icon, true);
    if (system) icon.dataset.systemId = id;
    if (node?.type === "folder") icon.dataset.dropDestinationId = node.id;
    if (id === "__recycle-bin") icon.dataset.dropAction = "recycle";

    const glyph = system
      ? createGameIconElement(id, "icon-glyph")
      : node.app && gamesList[node.app]
        ? createGameIconElement(node.app, "icon-glyph")
        : createExplorerIcon(node);
    glyph.classList.add("icon-glyph");
    const image = glyph.querySelector("img");
    if (image)
      glyph.style.setProperty(
        "--desktop-icon-mask",
        `url(${JSON.stringify(image.src)})`,
      );

    const label = document.createElement("span");
    label.className = "icon-label";
    label.textContent = system
      ? getDesktopSystemNames()[id] || formatGameTitle(id)
      : XPDialogs.displayName(node);

    icon.append(glyph, label);
    icon.addEventListener("click", (event) => {
      if (!desktopDragged) {
        const additive = event.ctrlKey || event.metaKey;
        // The desktop is XP's list view in its icon view.
        if (event.shiftKey)
          selectListItemByClick(
            container,
            [...container.querySelectorAll(".desktop-icon")],
            icon,
            event,
            false,
          );
        else if (additive) {
          const wasSelected = icon.dataset.pointerSelected;
          icon.classList.toggle(
            "selected",
            wasSelected === undefined
              ? !icon.classList.contains("selected")
              : wasSelected !== "true",
          );
          container.dataset.selectionMark = id;
        } else selectDesktopIcon(id);
        delete icon.dataset.pointerSelected;
      }
    });
    icon.addEventListener("dblclick", () => {
      if (!desktopDragged) {
        openDesktopItem(id);
      }
    });
    icon.addEventListener("keydown", (event) => {
      // Alt+Enter shows Properties, from the shell's keys.
      if (event.key === "Enter" && !event.altKey) {
        event.preventDefault();
        openDesktopItem(id);
      }
    });
    wireDesktopIconDrag(icon);
    container.appendChild(icon);
  });

  giveKeysBack(container);
  if (reopen) reopenDesktopRename(reopen);
  renderTaskbarToolbars();
  if (!wasBuilt) wireDesktopSelectionRectangle();
  if (!wasBuilt) wireFolderDropTarget(container, fs.DESKTOP);
  requestAnimationFrame(() =>
    layoutDesktopIcons(getDesktopLayoutSettings().autoArrange),
  );
};

const closeDesktopContextMenu = () => {
  const menu = document.getElementById("desktop-context-menu");
  giveKeysBackFrom(menu);
  menu.hidden = true;
};

const getDesktopLayoutSettings = () =>
  readJsonStorage("desktopLayoutSettings", {
    sort: "name",
    autoArrange: false,
    alignToGrid: true,
    showIcons: true,
  });

const saveDesktopLayoutSettings = (settings) =>
  writeJsonStorage("desktopLayoutSettings", settings);

const refreshDesktop = () => {
  const icons = document.getElementById("desktop-icons");
  icons.classList.remove("desktop-refresh");
  requestAnimationFrame(() => icons.classList.add("desktop-refresh"));
  buildDesktopIcons();
};

// The rebuilt icon of a rename takes the keys.
const focusDesktopIcon = (id) =>
  document
    .querySelector(`.desktop-icon[data-desktop-id="${CSS.escape(id)}"]`)
    .focus({ preventScroll: true });

const beginDesktopRename = (id) => {
  const icon = document.querySelector(
    `.desktop-icon[data-desktop-id="${CSS.escape(id)}"]`,
  );
  // Callers only rename unprotected files that have a desktop icon.
  const node = fs.getNode(id);
  const label = icon.querySelector(".icon-label");
  const input = document.createElement("input");
  input.className = "desktop-rename";
  input.value = XPDialogs.renameBoxText(node);
  input.dataset.desktopId = id;
  input.dataset.originalName = input.value;
  label.replaceWith(input);
  XPDialogs.guardFileName(input);
  input.focus();
  input.select();
  let finished = false;
  // A rebuild of the icons drops the box without a rename. It returns true
  // if the box was still open.
  input.dropRename = () => {
    const open = !finished;
    finished = true;
    document.removeEventListener("pointerdown", onOutsidePointerDown, true);
    return open;
  };
  // Enter and Escape leave the keys on the icon, like XP. A rename that
  // ends because the keys left keeps them where they went.
  async function finish(save, keepKeys = false) {
    if (finished) return;
    finished = true;
    document.removeEventListener("pointerdown", onOutsidePointerDown, true);
    const name = save ? XPDialogs.renamedName(node, input.value) : null;
    const changed = name !== null && name !== node.name;
    // Like XP, the box keeps the new name while the question shows. No
    // opens the box again with the old name, all selected.
    if (changed && !(await XPDialogs.confirmExtensionChange(node, name))) {
      refreshDesktop();
      if (
        document.querySelector(
          `.desktop-icon[data-desktop-id="${CSS.escape(id)}"]`,
        )
      )
        beginDesktopRename(id).select();
      return;
    }
    if (changed) {
      try {
        await fileOps.rename(id, name);
      } catch (error) {
        // Like XP, a name Windows refuses shows an error, and the box opens
        // again with that name.
        refreshDesktop();
        await XPDialogs.alertRenameError(error, node);
        // An icon that went away while the error showed takes no box.
        if (
          !document.querySelector(
            `.desktop-icon[data-desktop-id="${CSS.escape(id)}"]`,
          )
        )
          return;
        const again = beginDesktopRename(id);
        // Like XP, the box opens again with the old name, all selected.
        again.select();
        return;
      }
    }
    refreshDesktop();
    if (keepKeys) focusDesktopIcon(id);
  }
  function onOutsidePointerDown(event) {
    if (!input.contains(event.target)) finish(true);
  }
  input.addEventListener("keydown", (event) => {
    // The keys of an input method stay in the box.
    if (XPDialogs.isComposingKey(event)) {
      event.stopPropagation();
      return;
    }
    if (event.key === "Enter" || event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      finish(event.key === "Enter", true);
    }
  });
  input.addEventListener("blur", () => finish(true), { once: true });
  document.addEventListener("pointerdown", onOutsidePointerDown, true);
  return input;
};

const beginSystemDesktopRename = (id) => {
  const icon = document.querySelector(
    `.desktop-icon[data-desktop-id="${CSS.escape(id)}"]`,
  );
  const label = icon.querySelector(".icon-label");
  const input = document.createElement("input");
  input.className = "desktop-rename";
  input.value = label.textContent;
  input.dataset.desktopId = id;
  input.dataset.originalName = label.textContent;
  input.dataset.system = "";
  label.replaceWith(input);
  input.focus();
  input.select();
  let finished = false;
  input.dropRename = () => {
    const open = !finished;
    finished = true;
    return open;
  };
  const finish = (save, keepKeys = false) => {
    if (finished) return;
    finished = true;
    const name = input.value.trim();
    if (save && name) {
      saveDesktopSystemNames({ ...getDesktopSystemNames(), [id]: name });
    }
    refreshDesktop();
    if (keepKeys) focusDesktopIcon(id);
  };
  input.addEventListener("keydown", (event) => {
    // The keys of an input method stay in the box.
    if (XPDialogs.isComposingKey(event)) {
      event.stopPropagation();
      return;
    }
    if (event.key !== "Enter" && event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    finish(event.key === "Enter", true);
  });
  input.addEventListener("blur", () => finish(true), { once: true });
  return input;
};

// A rebuild of the icons keeps an open rename box, with the text typed so
// far, like Explorer. A box with no change yet shows the current name.
const reopenDesktopRename = (old) => {
  const id = old.dataset.desktopId;
  const icon = document.querySelector(
    `.desktop-icon[data-desktop-id="${CSS.escape(id)}"]`,
  );
  if (!icon) return;
  const begin =
    "system" in old.dataset ? beginSystemDesktopRename : beginDesktopRename;
  const input = begin(id);
  if (old.value !== old.dataset.originalName) {
    input.value = old.value;
    input.setSelectionRange(old.selectionStart, old.selectionEnd);
  }
};

// The desktop and Explorer build their context menus from these items.
// A radio item, such as a view in the View submenu, shows a bullet when it
// is the checked one, like XP.
const addContextMenuItem = (
  menu,
  label,
  action,
  {
    disabled = false,
    checked = false,
    defaultItem = false,
    radio = false,
  } = {},
) => {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.action = action;
  button.disabled = disabled;
  button.classList.toggle("context-default", defaultItem);
  button.setAttribute(
    "role",
    radio ? "menuitemradio" : checked ? "menuitemcheckbox" : "menuitem",
  );
  if (checked || radio) button.setAttribute("aria-checked", String(checked));
  const gutter = document.createElement("span");
  gutter.className = "context-check";
  gutter.setAttribute("aria-hidden", "true");
  gutter.textContent = checked ? (radio ? "•" : "✓") : "";
  const text = document.createElement("span");
  text.className = "context-label";
  text.textContent = label;
  button.append(gutter, text);
  menu.appendChild(button);
  return button;
};

const addContextSubmenu = (menu, label, buildItems, place) => {
  const parent = document.createElement("div");
  parent.className = "context-parent";
  const button = document.createElement("button");
  button.type = "button";
  button.role = "menuitem";
  button.className = "context-submenu-button";
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-expanded", "false");
  const gutter = document.createElement("span");
  gutter.className = "context-check";
  gutter.setAttribute("aria-hidden", "true");
  const text = document.createElement("span");
  text.className = "context-label";
  text.textContent = label;
  button.append(gutter, text);
  const arrow = document.createElement("span");
  arrow.className = "context-arrow";
  button.appendChild(arrow);
  const child = document.createElement("div");
  child.className = "xp-context-menu context-submenu";
  child.setAttribute("role", "menu");
  buildItems(child);
  const open = () => {
    parent.classList.add("open");
    button.setAttribute("aria-expanded", "true");
    if (place) {
      place(parent, child);
      return;
    }
    child.style.left = "100%";
    child.style.top = "-2px";
    const rect = child.getBoundingClientRect();
    if (rect.right > getViewportWidth())
      child.style.left = `${-child.offsetWidth + 2}px`;
    const bottom = document
      .getElementById("desktop")
      .getBoundingClientRect().bottom;
    if (rect.bottom > bottom)
      child.style.top = `${-2 - (rect.bottom - bottom)}px`;
  };
  const close = () => {
    giveKeysBackFrom(child);
    parent.classList.remove("open");
    button.setAttribute("aria-expanded", "false");
  };
  button.addEventListener("click", open);
  parent.addEventListener("pointerenter", open);
  parent.addEventListener("pointerleave", close);
  button.addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight" || event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      open();
      child.querySelector("button:not(:disabled)")?.focus();
    }
  });
  child.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft" || event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      button.focus();
    }
  });
  parent.append(button, child);
  menu.appendChild(parent);
};

const addContextSeparator = (menu) => {
  const separator = document.createElement("span");
  separator.className = "context-separator";
  separator.setAttribute("aria-hidden", "true");
  menu.appendChild(separator);
};

// XP's New submenu puts Folder first and the file types after a separator,
// by name. Upload from Computer is this site's own way to add files.
const addNewItemSubmenu = (menu, { place, decorate } = {}) =>
  addContextSubmenu(
    menu,
    "New",
    (submenu) => {
      addContextMenuItem(submenu, "Folder", "new-folder");
      addContextSeparator(submenu);
      addContextMenuItem(submenu, "Bitmap Image", "new-bitmap");
      addContextMenuItem(submenu, "Text Document", "new-text");
      addContextSeparator(submenu);
      addContextMenuItem(submenu, "Upload from Computer...", "upload");
      decorate?.(submenu);
    },
    place,
  );

// Makes the item that a New command names in the folder. It returns null
// for any other command.
const createNewItem = (folderId, action) => {
  if (action === "new-folder")
    return fileOps.createFolder(folderId, "New Folder");
  if (action === "new-bitmap")
    return fileOps.createFile(folderId, "New Bitmap Image.bmp");
  if (action === "new-text")
    return fileOps.createFile(folderId, "New Text Document.txt");
  return null;
};

// Asks for files on the user's computer and copies them into the folder.
// `done` runs after the copy, also when it fails.
const uploadIntoFolder = (folderId, done) => {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.addEventListener(
    "change",
    async () => {
      // Like a drop: a name in use is a question, never a new name.
      try {
        await importIntoFolder(folderId, () =>
          fileOps.importItemsFromFiles(input.files),
        );
      } catch (error) {
        await alertError(error, "The file operation failed.", "File operation");
      } finally {
        done();
      }
    },
    { once: true },
  );
  input.click();
};

const renderDesktopContextMenu = (menu, itemId) => {
  const {
    filesystemIds: selectedFsIds,
    allFilesystem,
    movable,
  } = getDesktopSelectionEligibility();
  const settings = getDesktopLayoutSettings();
  menu.replaceChildren();
  menu.dataset.itemId = itemId || "";

  if (itemId === "__recycle-bin") {
    addContextMenuItem(menu, "Open", "open", { defaultItem: true });
    addContextMenuItem(menu, "Explore", "explore");
    addContextMenuItem(menu, "Empty Recycle Bin", "empty-recycle-bin", {
      disabled: !fs.getChildren(fs.RECYCLE_BIN).length,
    });
    addContextSeparator(menu);
    addContextMenuItem(menu, "Create Shortcut", "create-recycle-shortcut");
    addContextSeparator(menu);
    addContextMenuItem(menu, "Properties", "recycle-properties");
  } else if (itemId === "__my-computer") {
    addContextMenuItem(menu, "Open", "open", { defaultItem: true });
    addContextMenuItem(menu, "Explore", "explore-my-computer");
    addContextMenuItem(menu, "Search...", "search-my-computer");

    addContextSeparator(menu);
    addContextMenuItem(menu, "Create Shortcut", "create-computer-shortcut");
    addContextMenuItem(menu, "Delete", "hide-my-computer");
    addContextMenuItem(menu, "Rename", "rename-my-computer");
    addContextSeparator(menu);
    addContextMenuItem(menu, "Properties", "computer-properties");
  } else if (itemId) {
    addContextMenuItem(menu, "Open", "open");
    if (
      allFilesystem &&
      selectedFsIds.length === 1 &&
      fileOps.canDownload(itemId)
    )
      addContextMenuItem(menu, "Download to Computer", "download");
    addContextSeparator(menu);
    addContextMenuItem(menu, "Cut", "cut", { disabled: !movable });
    addContextMenuItem(menu, "Copy", "copy", { disabled: !allFilesystem });
    addContextMenuItem(menu, "Delete", "delete", { disabled: !movable });
    addContextMenuItem(menu, "Rename", "rename", {
      disabled: !movable || selectedFsIds.length !== 1,
    });
    addContextSeparator(menu);
    const selectedIds = getSelectedDesktopIds();
    addContextMenuItem(menu, "Properties", "item-properties", {
      disabled:
        selectedIds.length !== 1 || !desktopPropertiesItem(selectedIds[0]),
    });
  } else {
    addContextSubmenu(menu, "Arrange Icons By", (submenu) => {
      addContextMenuItem(submenu, "Name", "sort-name", {
        checked: settings.sort === "name",
      });
      addContextMenuItem(submenu, "Size", "sort-size", {
        checked: settings.sort === "size",
      });
      addContextMenuItem(submenu, "Type", "sort-type", {
        checked: settings.sort === "type",
      });
      addContextMenuItem(submenu, "Modified", "sort-modified", {
        checked: settings.sort === "modified",
      });
      addContextSeparator(submenu);
      addContextMenuItem(submenu, "Auto Arrange", "auto-arrange", {
        checked: settings.autoArrange,
      });
      addContextMenuItem(submenu, "Align to Grid", "align-grid", {
        checked: settings.alignToGrid,
      });
      addContextSeparator(submenu);
      addContextMenuItem(submenu, "Show Desktop Icons", "show-icons", {
        checked: settings.showIcons !== false,
      });
    });
    addContextMenuItem(menu, "Refresh", "refresh");
    addContextSeparator(menu);
    addContextMenuItem(menu, "Paste", "paste", {
      disabled: !fileOps.canPaste(fs.DESKTOP),
    });
    addContextMenuItem(menu, "Paste Shortcut", "paste-shortcut", {
      disabled: true,
    });
    addContextSeparator(menu);
    addNewItemSubmenu(menu);
    addContextSeparator(menu);
    addContextMenuItem(menu, "Properties", "properties");
  }
};

const openDesktopContextMenu = (clientX, clientY, itemId) => {
  const desktop = document.getElementById("desktop");
  const menu = document.getElementById("desktop-context-menu");
  const bounds = desktop.getBoundingClientRect();

  closeStartMenu();
  renderDesktopContextMenu(menu, itemId);
  menu.hidden = false;
  menu.style.left = "0";
  menu.style.top = "0";

  const left = Math.max(
    0,
    Math.min(clientX - bounds.left, bounds.width - menu.offsetWidth - 2),
  );
  const top = Math.max(
    0,
    Math.min(clientY - bounds.top, bounds.height - menu.offsetHeight - 2),
  );
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  menu.querySelector("button:not(:disabled)")?.focus();
};

const setupDesktopContextMenu = () => {
  const desktop = document.getElementById("desktop");
  const menu = document.getElementById("desktop-context-menu");

  desktop.addEventListener("contextmenu", (event) => {
    if (event.target.closest(".xp-window, #start-menu")) return;
    event.preventDefault();
    const icon = event.target.closest(".desktop-icon");
    if (!icon) {
      clearDesktopSelection();
    } else if (!icon.classList.contains("selected")) {
      selectDesktopIcon(icon.dataset.desktopId);
    }
    openDesktopContextMenu(
      event.clientX,
      event.clientY,
      icon?.dataset.desktopId || null,
    );
  });

  menu.addEventListener("click", async (event) => {
    try {
      const action = event.target.closest("[data-action]")?.dataset.action;
      if (!action) return;

      const itemId = menu.dataset.itemId || null;
      const selectedFsIds = getSelectedFilesystemIds();
      if (action.startsWith("sort-")) {
        saveDesktopLayoutSettings({
          ...getDesktopLayoutSettings(),
          sort: action.slice(5),
        });
        buildDesktopIcons();
        layoutDesktopIcons(true);
      } else if (action === "auto-arrange") {
        const settings = getDesktopLayoutSettings();
        saveDesktopLayoutSettings({
          ...settings,
          autoArrange: !settings.autoArrange,
        });
        if (!settings.autoArrange) layoutDesktopIcons(true);
      } else if (action === "align-grid") {
        const settings = getDesktopLayoutSettings();
        saveDesktopLayoutSettings({
          ...settings,
          alignToGrid: !settings.alignToGrid,
        });
      } else if (action === "show-icons") {
        const settings = getDesktopLayoutSettings();
        const showIcons = settings.showIcons === false;
        saveDesktopLayoutSettings({ ...settings, showIcons });
        document.getElementById("desktop-icons").hidden = !showIcons;
      } else if (action === "refresh") {
        refreshDesktop();
      } else if (action.startsWith("new-")) {
        const node = await createNewItem(fs.DESKTOP, action);
        refreshDesktop();
        selectDesktopIcon(node.id);
        beginDesktopRename(node.id);
      } else if (action === "upload") {
        uploadIntoFolder(fs.DESKTOP, refreshDesktop);
      } else if (action === "paste") {
        pasteIntoFolder(fs.DESKTOP);
      } else if (action === "open") {
        openDesktopItem(itemId);
      } else if (action === "download") {
        // Close the menu before a legacy file can ask for its format.
        closeDesktopContextMenu();
        await downloadToComputer(itemId);
        return;
      } else if (action === "explore-my-computer") {
        openDesktopItem("__my-computer");
      } else if (action === "search-my-computer") {
        openSearchDialog();
      } else if (action === "create-computer-shortcut") {
        const shortcut = await fileOps.createFile(
          fs.DESKTOP,
          "Shortcut to My Computer.game",
          { app: "__my-computer" },
        );
        refreshDesktop();
        selectDesktopIcon(shortcut.id);
      } else if (action === "hide-my-computer") {
        saveDesktopSystemIcons({
          ...getDesktopSystemIcons(),
          "__my-computer": false,
        });
        refreshDesktop();
      } else if (action === "rename-my-computer") {
        beginSystemDesktopRename("__my-computer");
      } else if (action === "computer-properties") {
        openShellProperties(fs.MY_COMPUTER);
      } else if (action === "explore") {
        openDesktopItem(itemId);
      } else if (action === "empty-recycle-bin") {
        confirmEmptyRecycleBin();
      } else if (action === "create-recycle-shortcut") {
        const shortcut = await fileOps.createFile(
          fs.DESKTOP,
          "Shortcut to Recycle Bin.game",
          { app: "__recycle-bin" },
        );
        selectDesktopIcon(shortcut.id);
      } else if (action === "recycle-properties") {
        openShellProperties(fs.RECYCLE_BIN);
      } else if (action === "cut") {
        fileOps.cut(selectedFsIds);
      } else if (action === "copy") {
        fileOps.copy(selectedFsIds);
      } else if (action === "delete") {
        confirmRecycleDelete(selectedFsIds);
      } else if (action === "rename") {
        beginDesktopRename(selectedFsIds[0]);
      } else if (action === "item-properties") {
        showDesktopProperties();
      } else {
        // Menus disable Rename and Properties unless exactly one file is
        // selected, and Paste Shortcut is never enabled, so only the
        // desktop's own Properties reaches here.
        openSystemWindow("__display-properties");
      }
      closeDesktopContextMenu();
    } catch (error) {
      await alertError(error, "The file operation failed.", "File operation");
    }
  });
  menu.addEventListener("keydown", (event) => {
    const scope = event.target.closest('[role="menu"]');
    const items = [...scope.querySelectorAll("button:not(:disabled)")].filter(
      (item) => item.closest('[role="menu"]') === scope,
    );
    const current = items.indexOf(document.activeElement);
    if (event.key === "Escape") {
      event.preventDefault();
      closeDesktopContextMenu();
      (
        document.querySelector(SELECTED_DESKTOP_ICONS) ||
        document.getElementById("desktop-icons")
      ).focus();
      return;
    }
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const target =
        event.key === "Home"
          ? items[0]
          : event.key === "End"
            ? items.at(-1)
            : items[
                (current +
                  (event.key === "ArrowDown" ? 1 : -1) +
                  items.length) %
                  items.length
              ];
      target?.focus();
    }
  });
};
