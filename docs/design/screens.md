# Bin Sync panel: the approved screens

The user approved this redesign as a clickable mockup on 2026-11-28. This file records each screen's
text, buttons and layout, so the build can be checked against it without the mockup tool. The plan
that builds it is [`docs/ui-redesign-PLAN.md`](../ui-redesign-PLAN.md). The words follow
[`CONTEXT.md`](../../CONTEXT.md).

To **see** a screen, open its file in [`screens/`](screens/) in any browser (`Main.html`,
`NeedsYou.html`, …). These are plain HTML copies of the mockup, each drawn as it first looks. Links
between screens work. Buttons that change the screen do not, so the parts that only appear after a
click (the ⋯ menu, the re-file hold, More options, the review list) are in the markup with `hidden`
and a `data-shown-when` attribute. This file is the reference. The HTML files are for looking.

The live, clickable mockup is private to the owner: https://claude.ai/artifact/AM6P8yMz5B6MZgBqG8PVaj.

All names, counts and times below are **example data**. The real panel shows real values in the
same places.

## Shared layout and style

- Panel size in the mockup: 380 × 600. Everything wraps, so it works from about 280 px wide.
- **Header:** "Bin Sync" on the left. On the right: Pause (or Resume), then the ⋯ button
  (`aria-label="More"`, `aria-haspopup="menu"`). In the settings and Activity views, the header
  instead shows a Back arrow (`aria-label="Back to folders"`) and the view's title.
- **Status section** (`aria-live="polite"`): a 9 px coloured dot and a 14 px bold line, then one dim
  line of detail.
- **Section labels** ("Needs you", "Folders"): 11 px, bold, uppercase, letter-spaced, dim.
- **Footer:** "Project: <file name>" on the left, "Activity ›" link on the right.
- **Colours:** background `#232323`, raised card `#2b2b2b` with border `#3d3d3d`, field `#1e1e1e`,
  borders `#353535` / `#4a4a4a`, text `#e3e3e3`, dim text `#a6a6a6`, primary button `#1f6fc5`,
  green `#4fbf7f`, amber `#e2a03f`, red `#ef6a5f`, link `#8cc0ff`, focus ring `#5aa6ff` (2 px,
  1 px offset, on `:focus-visible`).
- **Type:** Segoe UI 12 px, line height 1.45. Paths and example paths use Consolas 11 px.
- **Buttons:** 28 px tall, 4 px corners. There are three kinds: primary (blue), normal (grey) and
  quiet (no border). Small buttons inside lists are 24 px.
- **Status dot colours:** green = up to date, blue = working, amber = needs you / offline /
  paused, red = error. A folder that is waiting for an OK has a hollow amber ring.

## 1. Not set up

Shown when an open, saved project has no watch folders.

- Status: amber dot, **Not set up**. Detail: "This project isn't watching any folders yet."
- A big dashed drop zone with a folder icon:
  - **Drop a folder here**
  - "Anything you put in that folder shows up in your project by itself, in bins that match its
    subfolders."
  - Buttons: **Choose a folder…** (primary), **Watch this project's folder**.
- Three reassurance lines below:
  - "New and changed files are added automatically."
  - "Removing or renaming anything in your project always asks you first."
  - "It works while this panel is open in Premiere."
- There is no Pause button, because there is nothing to pause.

## 2. Save your project to start

Shown when the open project has never been saved.

- Status: **Save your project to start**. Detail: "Bin Sync keeps its settings in a small file next
  to your project, so the project needs to be saved once."
- Hint: "Press Ctrl + S in Premiere. This panel updates by itself."
- Drop zone shown switched off: "Drop a folder here", "Available once the project is saved.", and a
  disabled **Choose a folder…**.
- Footer: "Project: Untitled".

## 3. Main (watching)

The everyday view.

- Header: **Pause**, ⋯.
- ⋯ menu (`role="menu"`): **Scan now**, **Preview changes**, **Activity**, **Open log file**.
- Status: green dot, **Up to date**. Detail: "214 files from 3 folders · last change 2 min ago".
- While files are being added: blue dot, **Adding 12 files…**. A check with nothing to do leaves
  the status as it is, so there is no flashing "Checking…".
- Open lists, focus and anything typed but not saved stay put when the panel updates after a
  check.
- When a folder is offline, an amber note sits under the status: "Renders is offline. It will carry
  on when the drive is back. Nothing is removed meanwhile."
- **Folders** label, with an **+ Add** button on the right.
- One row per folder. A row is one clickable control that opens that folder's settings:
  - dot, folder name (bold), and one dim line: `Into bin "Footage" · 168 files`
  - an offline folder: `Offline · 5 files kept as they are`
  - a chevron on the right
- Under the list: "Drop a folder anywhere on this panel to watch it".

## 4. Big import

Shown when a newly added folder has more than 200 files to import.

- Status: amber dot, **1 thing needs you**. Detail: "Everything else is up to date · 214 files".
- **Needs you** card:
  - **Import 1,840 files from Shoot_Day2?**
  - "They'll go into a new bin "Shoot_Day2", with its 14 subfolders kept as bins inside it."
  - Three example placements, in a dark box:
    `Shoot_Day2 ▸ CamA ▸ A014_C003.mov`, `Shoot_Day2 ▸ CamB ▸ B002_C011.mov`,
    `Shoot_Day2 ▸ Audio ▸ ZOOM0007.wav`
  - Buttons: **Import** (primary), **Change settings first**.
- The folder's row: hollow amber ring, "Waiting for your OK · 1,840 files".

## 5. Needs you

Every kind of question in one list. In the mockup, answering a card removes it. When the list is
empty, the status goes back to green **Up to date** with the detail "Nothing needs you."

- Status: amber dot, **4 things need you** (singular: "1 thing needs you"). Detail: "Everything else
  is up to date · 214 files". The number counts **cards, not files**: the card for 12 deleted files
  counts as 1.
- **Needs you** label, then cards. Each card has a bold "what happened" line, a dim "what the answer
  does" line, and its buttons.

| Card | Text | Buttons |
|---|---|---|
| Deleted files, grouped | **12 files were deleted from Footage**. "They're still in your project. Remove them from the project too?" | **Remove all 12** (primary), **Keep all**, **Review each…** (quiet; becomes **Hide list**, `aria-expanded`) |
| … its review list | One line per file: path, small **Remove** and **Keep**. Then "and 9 more". No note about sequences: the panel only knows a clip is in a sequence after Premiere refuses to remove it, and then the card offers "Remove anyway". | |
| Mismatched file | **logo.png is really a JPEG picture**. "Premiere can't open it under this name. Renaming it to logo.jpg fixes it, then it's added by itself." | **Rename it for me** (primary), **Show in Explorer**, **Ignore** (quiet) |
| Removed in project | **You removed interview_02.mp4 from the project**. "The file is still in Footage. Bin Sync won't add it back unless you say so." | **Import it again**, **Leave it out** |
| Gave up / error (red border, red dot) | **Couldn't import drone_04.mov**. "Premiere said "The file format is not supported." Tried 3 times, now waiting for you." | **Try again**, **Copy details**, **Show in Explorer** (quiet) |

- Footer on this screen: "Folders" (back to Main) and "Activity ›".

## 6. Folder settings

Opened by clicking a folder row.

- Header: Back arrow, folder name (**Footage**), and its state on the right (green dot,
  "Watching").
- Path line, monospace and dim: `D:\Projects\Ad26\Footage · 168 files`.
- **Put its files in** (`<label for>` + select):
  - A bin named "Footage" (default)
  - The top of the project
  - A bin that's already there… (shows a text box for the bin's path, as the old editor does)
- **Subfolders** (select):
  - Become bins inside it (default)
  - All go into the same bin
  - Are skipped
- **For example** box: the file `Footage\Day1\A001.mov` and where it lands. This updates as the
  settings change:
  - wrapper + nest: `→ Footage ▸ Day1 ▸ A001.mov`
  - wrapper + flatten: `→ Footage ▸ A001.mov`
  - top of project + nest: `→ Day1 ▸ A001.mov`
  - existing bin "Selects" + nest: `→ Selects ▸ Day1 ▸ A001.mov`
  - skipped: `→ (skipped, Day1 is a subfolder)`
- **Re-file hold**: appears as soon as a setting differs from the saved one, and the folder has items
  in the project. It has a blue border and `role="alert"`:
  - **This moves 42 items already in your project**
  - "Clips in your sequences are not affected, only which bin they sit in."
  - Buttons: **Apply and move** (primary), **New files only**, **Cancel** (quiet; puts the old
    values back)
- **More options** (quiet toggle with a chevron, `aria-expanded`). Opens:
  - **Colour label for new items**: None, Violet, Iris, Caribbean, Mango, …
  - **Only these file types**: text field, placeholder "All media files (leave empty)", hint "For
    example: mov, mp4, wav"
  - **Skip folders named**: text field, placeholder "e.g. Proxies, _old"
  - Checkbox: "Treat numbered images as one clip (image sequences)"
- Footer: **Pause this folder only** (left), **Stop watching…** (quiet, red text, right).

## 7. Paused

Shown after someone presses Pause.

- Header: **Resume** (primary, play icon) replaces Pause.
- Status on a warm dark background (`#2a2620`), amber pause icon, **Paused**. Detail: "Nothing new is
  added while paused. It stays paused for this project until you press Resume, even after closing
  Premiere."
- "Paused since today 10:42".
- Folder rows with grey dots and plain file counts (`Into bin "Footage" · 168 files`). The panel
  does not count files waiting while paused, because it does not scan then.

## 8. Activity

Opened from the footer link or the ⋯ menu.

- Header: Back arrow, **Activity**.
- A list, newest first. Each line has a coloured dot, one plain sentence and a dim time under it:

| Dot | Sentence | When |
|---|---|---|
| green | Added 3 files to Footage ▸ Day2 | 2 min ago |
| amber | Renders went offline. Nothing was removed. | 9 min ago |
| grey | You moved A003_C002.mov to bin "Selects". It stays there. | 14 min ago |
| green | Removed 12 items from the project (you said yes) | 20 min ago |
| red | Couldn't import drone_04.mov after 3 tries | 31 min ago |
| green | Followed your rename: SFX → Sound FX | today 10:05 |
| green | Refreshed 2 clips whose files changed | today 09:58 |
| green | Started watching Footage (168 files) | today 09:40 |

- Footer: **Open log file**, **Copy details for a bug report**.
- Keeps the last 200 lines. The log file keeps everything.
