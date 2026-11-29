# Bin Sync panel: the approved screens

The user approved this redesign as a clickable mockup on 2026-11-28. This file records each screen's
text, buttons and layout, so the build can be checked against it without the mockup tool. The plan
that builds it is [`docs/archive/ui-redesign-PLAN.md`](../archive/ui-redesign-PLAN.md). The words follow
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

**The other kinds of card.** These are not drawn in the mockup. Their wording is written here so
the build does not have to invent it (added 2026-11-28, after the plan review). The same pattern
applies: a bold "what happened" line, a dim "what the answer does" line, then the buttons. The first
button is primary.

| Card | Text | Buttons |
|---|---|---|
| A file renamed on disk | **A001.mov was renamed to A001_v2.mov in Footage**. "Following the rename keeps every clip in your sequences linked. Otherwise it's added as a new clip and the old one goes offline." | **Follow the rename**, **Add as a new clip** |
| A file moved on disk (found by its name) | **A001.mov moved from Day1 to Day2 in Footage**. Same dim line, with "move" in place of "rename". | **Follow the move**, **Add as a new clip** |
| A folder deleted on disk, its bin still in the project | **The folder Day3 was deleted from Footage**. "Its bin "Footage ▸ Day3" is still in your project. Delete the bin too?" | **Delete the bin**, **Keep it** |
| An image sequence that grew | **render_####.png grew from 120 to 240 frames**. "The clip in your project still has 120 frames. Updating it keeps the same clip. Clips already in a sequence keep their length." | **Update the clip**, **Leave it** |
| A removal Premiere refused | **Premiere kept A001.mov because it's used in a sequence**. "Removing it anyway also takes its clips out of every sequence that uses it." | **Remove anyway**, **Keep it** |
| A mirror bin deleted in the project | **The bin "Footage" was deleted in your project**. "Bin Sync stopped adding to it. Recreate the bin to bring its files back, or stop watching Footage." | **Recreate the bin**, **Stop watching…** |
| Stop watching | **You stopped watching Footage**. "Its 168 items and 14 bins are still in your project. Keep them, or remove them. Clips used in a sequence are kept and asked about again." | **Keep everything**, **Remove 168 items and 14 bins** |
| … after Premiere kept some | An extra dim line: "Kept because they're used in a sequence: A001.mov, A002.mov." | One **Remove anyway: A001.mov** per kept file |
| A mismatched file whose real type is unknown | **clip.mov isn't a file Premiere can open**. "Its contents don't match its name, and Bin Sync can't tell what it really is." | **Show in Explorer**, **Ignore** |
| An error while checking | **Something went wrong while checking**. "<the reason, in Premiere's or the system's words>. Bin Sync tries again on the next check." | **Try again**, **Copy details** |

**Grouping.** Two or more cards of the same kind from the same watch folder become one card. Its
title counts them, and its buttons act on all of them. **Review each…** opens the single cards,
with their own buttons, in the review list.

| Kind | Group title | Group buttons |
|---|---|---|
| Deleted files | **12 files were deleted from Footage** | **Remove all 12**, **Keep all**, **Review each…** |
| Renamed or moved files | **5 files were renamed or moved in Footage** | **Follow all 5**, **Add all as new clips**, **Review each…** |
| Deleted folders | **3 folders were deleted from Footage** | **Delete all 3 bins**, **Keep them**, **Review each…** |
| Grown image sequences | **2 image sequences grew in Renders** | **Update both** (3 or more: **Update all 3**), **Leave them**, **Review each…** |
| Mismatched files | **4 files in Footage have the wrong extension** | **Rename all 4 for me** (only when every one has a known fix), **Review each…** |
| Removed in project | **You removed 6 files of Footage from the project** | **Import them again**, **Leave them out**, **Review each…** |
| Gave up | **Couldn't import 3 files from Footage** | **Try again**, **Copy details**, **Review each…** |

Never grouped: a big import, a deleted mirror bin, stop watching and an error. There is only ever
one of each per folder.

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

**What gets an Activity line.** Activity is not a copy of the log. A line is added only when one of
these happens, and the same line also goes to the log file:

| Event | Example line | Dot |
|---|---|---|
| Files imported in a check (one line per bin) | Added 3 files to Footage ▸ Day2 | green |
| Bins created | Made 2 new bins in Footage | green |
| Changed files re-read | Refreshed 2 clips whose files changed | green |
| A rename or move followed, a bin renamed to match | Followed your rename: SFX → Sound FX | green |
| Removals done after a yes | Removed 12 items from the project (you said yes) | green |
| An item moved to another bin in Premiere | You moved A003_C002.mov to bin "Selects". It stays there. | grey |
| A watch folder added or stopped | Started watching Footage (168 files) / Stopped watching Footage | green / grey |
| Pause, Resume (mirror or one folder) | Paused / Resumed / Paused Renders only | grey |
| A folder offline, and back | Renders went offline. Nothing was removed. / Renders is back | amber / green |
| A file renamed by "Rename it for me" | Renamed logo.png to logo.jpg | green |
| Gave up on a file | Couldn't import drone_04.mov after 3 tries | red |
| An error while checking | Couldn't check the project: <reason> | red |
| Preview changes | Preview: would add 14 files and make 2 bins. Nothing was changed. | grey |
| A settings file value ignored | Ignored "colour" in settings.json: not a setting Bin Sync knows | amber |

Everything else goes to the log file only: timings, the project index, start-up, the host layer,
self-tests, developer buttons and memory notes.
