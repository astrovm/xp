# Explorer and the virtual filesystem

This pass compares My Computer, My Documents, and the Recycle Bin with the
original XP SP3 VM at 1024×768, with each app window moved to the VM window's
position and size. It builds on the shared window and dialog pass.

## Reference

| View         | VM                             | App                             |
| ------------ | ------------------------------ | ------------------------------- |
| My Computer  | `xp-my-computer-1024x768.png`  | `app-my-computer-1024x768.jpg`  |
| My Documents | `xp-my-documents-1024x768.png` | `app-my-documents-1024x768.jpg` |
| Recycle Bin  | `xp-recycle-bin-1024x768.png`  | `app-recycle-bin-1024x768.jpg`  |

## Matched

- The menu, toolbar, and address bands use XP's heights, etched separators,
  and lighter rebar colors; their rows match the VM pixel for pixel.
- Toolbar buttons use shell32's 24px Back, Forward, Up, Search, Folders, and
  Views icons, and the address box uses the Luna drop-down button.
- The task pane uses XP's gradient, 12px margins, 25px section headers,
  20px task rows with 16px icons, and Luna's collapse and expand buttons.
- Tiles use regular-weight names, 48px icons, XP's column width and group
  spacing, no hover box, and the selection drawn on the name. Group headings
  use a 1px fading underline. The group rows match the VM.
- My Computer lists only real places: Shared Documents, astro's Documents,
  Local Disk (C:), Local Disk (D:), and Removable Disk (F:), in XP's groups.
  Before this pass it showed My Music as "Shared Documents", My Pictures as
  "Administrator's Documents", and the drives as a floppy and a CD.
- Shared Documents is a real folder at C:\Documents and Settings\All Users\
  Documents and is shown under XP's name.
- The address bar names My Documents, Shared Documents, and the Desktop, and
  shows paths elsewhere. Folders have no heading, and system folders show
  only their names.
- Other Places changes with the folder, and Details names the selection or
  the open folder, with the date and size for files.
- File and Folder Tasks offer Make a new folder, Rename this file or folder,
  Delete this file or folder, and Delete the selected items, depending on the
  selection.
- Rename is inline on the item's label, like XP, instead of a browser prompt.
- Delete confirmations use XP's wording, titles, and Recycle Bin icon.
- The Recycle Bin shows Empty the Recycle Bin and Restore all items, this
  item, or the selected items only when they apply. Empty folders are blank.
- Clicking empty space clears the selection.
- Like a new XP, names hide the extensions of known file types, such as
  ".txt" and ".jpg", in every view and its tooltips, on the desktop, in the
  Start menu's folder menus, in the Open and Save As lists, in the title and
  name box of Properties, in Notepad's and Paint's title bars, and in
  Paint's "Save changes to" question. Native XP also shows the name without
  the extension in the **File name** box when you select a file. **Save As**
  uses the full path in a replace question. A rename box keeps the hidden
  extension, and a period typed at the end of the name stays before that
  extension. A bare device name such as `con` keeps the old name without a
  warning. `con.txt` shows the name-in-use error. **Tools** → **Folder
  Options** → **View** turns extension hiding off, and **Reset** turns it on
  again.
- **Tools** → **Folder Options** opens a sheet of that window, modal to
  it: the window is disabled while the sheet is open, and other windows
  stay usable. Each window gets its own sheet. The sheet hides while its
  window is minimized and closes with it. The Control Panel icon opens one
  sheet with no owner window, and it has no taskbar button, like the
  hidden stub window of `Options_RunDLL`. The separate Tools sheets and the
  disabled owner were verified on XP Professional SP3, build 2600.
- A disabled window gets no keys, presses, wheel, pointer moves or drops,
  and its title bar stays inactive. The keys go to its sheet, also when
  the window shows again, and a closing dialog never gives them to it
  (Wine `can_activate_window`). Opening its folder from elsewhere, such
  as **Run**, only shows the window. On XP SP3, **Show the Desktop** hides
  the owner and its sheet, while **Minimize All** (Win+M) leaves both
  visible. The desktop gets the keys in either case. Dismissing **Run**
  from **Start** also returns the keys to the desktop.
- The arrow keys, Home and End move the selection in every view. Shift
  with a key or a click selects the range from the selection mark, the
  item last selected without Shift: by order in List and Details, and by
  the rectangle around the two items in the icon views and on the desktop
  (Wine comctl32 `listview.c`, `LISTVIEW_SetGroupSelection`). Ctrl moves
  only the focus, and Ctrl with a click selects or clears one item.
  Ctrl+Shift with a click adds the range from the mark by order, in every
  view and on the desktop, and keeps the mark (Wine
  `LISTVIEW_AddGroupSelection`). Space selects only the focused item and
  clears the rest of the selection, Shift+Space selects the range to it,
  and Ctrl+Space selects or clears it. In a list with no mark, such as a folder that just opened, the
  item that gets the focus becomes the mark (Wine `set_main_item`).
- A right-click on the empty part of the list, or Shift+F10 with nothing
  selected, opens the folder's menu: **View**, **Arrange Icons By**,
  **Refresh**, **Paste**, **Paste Shortcut**, **New** and **Properties**.
  **Arrange Icons By** remembers the order for that folder independently of
  its view.

## Astro XP adaptations

- My Network Places and Favorites are omitted because the simulation has no
  network or favorites. Tools has only Folder Options, and Folder Options
  has only its View tab with "Hide extensions for known file types".
- **Arrange Icons By** sorts by name, size, type or date modified. It has
  no manual placement or grouping actions. **Customize This Folder** is
  omitted, and **Paste Shortcut** stays gray.
- The folder's menu has no Undo, because Explorer here cannot undo a
  move, a copy, a rename or a delete.
- The **New** submenu of the folder and of the desktop has no Shortcut,
  because the simulation makes no shortcut files. It lists only Bitmap
  Image and Text Document, the two file types that the simulation can
  make, and adds Upload from Computer.
- Tasks with no simulation behind them are omitted: Publish this folder to
  the Web, Share this folder, slide shows, printing, and online ordering.
  They were shown disabled before.

## Remaining differences

- Text rasterization differs from XP by about 1px.
- The Details section starts expanded; XP remembers whether each section was
  collapsed.
