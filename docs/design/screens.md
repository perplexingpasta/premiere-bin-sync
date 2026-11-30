# Bin Sync panel: the approved screens (simple redesign)

The owner approved these screens as a clickable mockup on 2026-11-30 ("looks perfect, go ahead").
This file records every screen's text, buttons and layout, so the build can be checked against it
without the mockup. The plan that builds it is [`docs/archive/simple-redesign-PLAN.md`](../archive/simple-redesign-PLAN.md)
(phase 7 builds the panel). The words follow [`CONTEXT.md`](../../CONTEXT.md). **This file wins** over
the draft wording in the plan's section 3.

The live, clickable mockup is private to the owner: https://claude.ai/artifact/JEbxC2zvXb2dyDvDFjcBaQ.

To **see** a screen without it, open its file in [`screens/`](screens/) in any browser
(`Main.html`, `Settings.html`, …). These are plain HTML copies of the mockup, each drawn as it first
looks. The screen list on the left links them together; buttons inside the panel do nothing there.
The screens of the previous redesign (Not set up, Needs you, Big import, Folder settings) are gone;
they are in git history.

All names, counts and times below are **example data** in the owner's folder layout. The real panel
shows real values in the same places. Text in **bold** is exact wording; text in "quotes" is exact too.

## Shared layout and style

- **Size:** 380 × 600 in the mockup. Everything wraps or shortens with "…", so it works at 280 px wide
  (the mockup has a 280 px switch; long bin names are cut with "…" and show in full on hover).
- **Dark only**, Premiere's grey. Colours: background `#232323`; header and footer bands `#262626`;
  raised `#2b2b2b`; status box a soft top-to-bottom shade `#2f2f2f` → `#2a2a2a` with border `#3d3d3d`
  (top edge `#474747`, a slight lit edge); the bin tree's box `#202020`; field `#1e1e1e`; lines
  `#353535` / `#4a4a4a`; text `#e3e3e3`; dim text `#a6a6a6`; primary button `#1f6fc5`; green `#4fbf7f`;
  amber `#e2a03f`; red `#ef6a5f`; working blue `#3d8bf0`; link `#8cc0ff`; focus ring `#5aa6ff` (2 px,
  1 px offset, on `:focus-visible`); folder icons `#c9a65a`.
- **Type:** Segoe UI 12 px, line height 1.45. The status title is 16 px, semibold. Section headings
  ("Bins", "Colours for new items") are 12 px, semibold, dim, in sentence case. Small notes are 11 px.
  File paths use Consolas 11 px.
- **Buttons:** 28 px tall, 4 px corners. Three kinds: primary (blue), normal (grey with a border),
  quiet (no border, link colour). Small buttons inside lists are 24 px, 11 px text. Icon buttons are
  28 × 28 with an `aria-label`.
- **Corners:** boxes (status, question, problems line, bin tree, lists) have 6 px corners.
- **Header (main screens):** "Bin Sync" (13 px, bold) over the project file name (11 px, dim, cut
  with "…"). On the right, a gear button (`aria-label="Settings"`). There is **no ⋯ menu** in the
  header any more.
- **Header (Settings, Activity, Problems):** a Back arrow button (`aria-label="Back"`) and the
  screen's title.
- **Status box** (`aria-live="polite"`): a 12 px dot with a soft halo and the title on one line; one
  dim line of detail under it, lined up with the title.
- **Status dot colours:** green = all synced; blue, pulsing = files coming in; amber = waiting for
  your OK, paused, or not copying anything; grey = not started (unsaved); red = a check failed. The
  pulse is a ring that grows and fades every 1.4 s. It does not move when the system asks for
  reduced motion.
- **Footer (main screens):** **Pause** (or **Resume**), **+ Add folder**, then on the far right the
  link **Activity ›**.
- **Colour key:** under the bin tree, one dim line: "New items:" then a swatch and name for Video,
  Audio, Image and Graphic, in the current type colours. Clicking it opens Settings
  (`aria-label="Colours for new items, change in Settings"`).
- **Developer tools:** when switched on in Settings, a dashed box **Developer tools** (closed by
  default) sits at the bottom of the main screen, holding small buttons: Self-test, Project index,
  In-use count, Export index, Forget the memory, Run spikes, Clean up spikes.

### The colour labels

Premiere's 16 colour labels, by index, with the swatch colour the mockup draws (close to Premiere's,
not exact):

| # | Name | Swatch | # | Name | Swatch |
|---|---|---|---|---|---|
| 0 | Violet | `#a68fd9` | 8 | Purple | `#9457c9` |
| 1 | Iris | `#7584e6` | 9 | Blue | `#3a63dd` |
| 2 | Caribbean | `#27b3a2` | 10 | Teal | `#1f8b8b` |
| 3 | Lavender | `#df86e0` | 11 | Magenta | `#d03c8d` |
| 4 | Cerulean | `#33a6e3` | 12 | Tan | `#c6a26f` |
| 5 | Forest | `#4f9e4f` | 13 | Green | `#4cbc57` |
| 6 | Rose | `#e57a98` | 14 | Brown | `#8e5f3e` |
| 7 | Mango | `#f0963a` | 15 | Yellow | `#e4cc3d` |

Swatches are 10 × 10 px squares with 2 px corners and a thin dark inner edge.

### The bin tree

- A box headed **Bins**, with a quiet small **Open home folder** button on the right of the heading.
- One row per folder, 26 px tall, indented 14 px per level. A row is a button: a chevron (when the
  folder has subfolders), a folder icon, the name, then the file count on the right. A click opens or
  closes the row (the chevron turns). A row with no subfolders does nothing when clicked.
- Every row ends with a ⋯ button (`aria-label="More for <name>"`, `aria-haspopup="menu"`). It opens a
  small menu right under the row: **Open in Explorer**, **Stop syncing** (or **Turn back on** when
  the folder is skipped), and **Remove folder** (extra folders only). Clicking ⋯ again closes it.
- The tree is `role="tree"`; each folder is a `treeitem` with `aria-expanded` when it has subfolders.
- **Home row:** the home folder's name, a small pill **home**, its total count. Its row has a faint
  blue-grey band (`#262a30`). Its subfolders are bins at the top of the project, so they show one level
  in, in disk order: "0 - Export 2", "1 - Project Files 0", "2 - Footages 34" (▸ "1 UGC Ad Content 34"
  ▸ "BROLL 8", "BROLL 2 6", "BROLL 3 8"), "3 - Assets 26" ("Audio 5", "Image 7" ▸ "Safezones 3",
  "Video 14"), "4 - Other 0". Empty folders show with 0.
- **Extra folder row:** its name, a small pill **added**, its count ("2. Editing Resources 48", ▸
  "Music 18", "SFX 22", "Overlays 8").
- Counts are totals: a folder's count includes its subfolders.
- **Skipped row:** the name and icon at 45 % strength, no chevron, and in place of the count, in
  italics: "not syncing".
- **Offline row:** the count is replaced, in amber, by "offline · 48 files kept".
- **Waiting row** (risky home folder): in amber, "waiting for your OK".
- **While adding:** the rows on the way to the folder filling up show a blue, bold "+12" after their
  count.

## 1. Main (all synced)

The everyday view.

- Header: "Bin Sync" / "My First Ad.prproj", gear.
- Status: green dot, **All synced**. Detail: "110 files · last change 2 min ago".
- The bin tree: the home row open, "2 - Footages" and "3 - Assets" open, "1 UGC Ad Content" closed;
  then "2. Editing Resources" closed.
- The colour key: "New items: Video (Iris), Audio (Caribbean), Image (Rose), Graphic (Yellow)".
- Footer: **Pause**, **+ Add folder**, **Activity ›**.

File: [`screens/Main.html`](screens/Main.html).

## 2. Main while adding

- Status: blue pulsing dot, **Adding 12 files…**. Detail: "Into 2 - Footages › 1 UGC Ad Content ›
  BROLL 3" (the folder the files are going to).
- The tree opens down to that folder; the home row, "2 - Footages", "1 UGC Ad Content" and
  "BROLL 3" show "+12" in blue after their counts.
- Everything else as Main.

File: [`screens/Adding.html`](screens/Adding.html).

## 3. Main with problems (and an offline folder)

- Status: green dot, **All synced**. Detail: "62 files · last change just now".
- Under the detail, in amber: "2. Editing Resources is offline. Nothing is removed meanwhile."
- Under the status box, the **problems line**: a full-width amber button on a dark amber box
  (`#2d271e`, border `#57472c`): **2 files couldn't be added** and a › arrow. It opens the problems
  list. It shows only when there are problems. When a check failed, it is red instead.
- In the tree, "2. Editing Resources" shows "offline · 48 files kept".

File: [`screens/Problem.html`](screens/Problem.html).

## 4. Problems list

Opened from the problems line.

- Header: Back, **Problems**.
- A list box, one problem per row: the sentence, a dim time, then small buttons.
  - "drone_04.mov: Premiere couldn't open it" · "2 min ago" · **Try again**, **Show in Explorer**,
    quiet **Hide**.
  - "logo.png is really a JPEG, but logo.jpg already exists" · "5 min ago" · **Show in Explorer**,
    quiet **Hide**.
- Other problem sentences (shown in the mockup under "Other examples of a problem:", which is not
  panel text):
  - "clip.mov isn't a file Premiere can open" · **Show in Explorer**, quiet **Hide**.
  - "Couldn't check the project: <reason>" (example "the project file is locked") · **Try again**,
    **Copy details**.
- **Hide** takes the problem off the list. It comes back only if it happens again for a new reason.
  When the list is empty, the problems line goes away.

File: [`screens/ProblemsList.html`](screens/ProblemsList.html).

## 5. Mass removal question

- Status: amber dot, **Waiting for your OK**. Detail: "Nothing is removed until you answer."
- The question box under the status (`aria-label="Question"`): raised `#303030`, an amber border
  `#5a4a2e` and a 3 px amber strip on its left inside edge.
  - Title: **14 files were deleted from disk**
  - Text: "Remove their items from the project? Items used in a sequence are always kept."
  - Buttons: **Remove 14 items** (primary), **Keep them**, quiet **Show files**.
  - **Show files** opens a list of the files' paths under the buttons (Consolas, in a dark field),
    shortened after three: "… and 11 more". The button then reads **Hide files**.
- The tree and colour key below, as Main.

File: [`screens/MassRemoval.html`](screens/MassRemoval.html).

## 6. Risky home folder question

Shown when a newly opened project's home folder is risky (here, a project saved on the Desktop).

- Header project line: "Untitled Ad.prproj".
- Status: amber dot, **Waiting for your OK**. Detail: "Nothing is copied until you answer."
- Question box:
  - Title: **Copy everything in Desktop into this project?**
  - Text: "This project is saved in Desktop, which holds 1,240 files."
  - Buttons: **Copy it** (primary), **Don't copy**.
- The tree: one row, "Desktop" with the **home** pill and, in amber, "waiting for your OK". No
  colour key.
- **Copy it** starts copying (Main while adding). **Don't copy** leads to Not copying anything.

File: [`screens/RiskyHome.html`](screens/RiskyHome.html).

## 7. Paused

- Status box with a warm background (`#2e2920`, border `#4a3f2c`): amber dot, **Paused**. Detail:
  "Nothing new is added until you press Resume, even after closing Premiere."
- The tree and colour key as Main.
- Footer: **Resume** in place of Pause.

File: [`screens/Paused.html`](screens/Paused.html).

## 8. Save your project to start

Shown when the open project has never been saved.

- Header project line: "Untitled".
- Status: grey dot, **Save your project to start**. Detail: "Bin Sync copies the folder your project
  is saved in, so save it once (Ctrl + S)."
- A dashed box: "Your bins show up here once the project is saved." / "This panel updates by itself."
- Footer: no Pause; **+ Add folder** disabled; **Activity ›**.

File: [`screens/Unsaved.html`](screens/Unsaved.html).

## 9. Not copying anything

Shown when the home folder is off (Don't copy, or Stop syncing on the home row) and there are no
extra folders.

- Status: amber dot, **Not copying anything**. Detail: "Turn the home folder back on, or add a
  folder."
- The tree: only the home row, greyed, "not syncing". Its ⋯ menu offers **Open in Explorer** and
  **Turn back on**. No colour key.
- Footer: no Pause; **+ Add folder**; **Activity ›**.

File: [`screens/NothingToCopy.html`](screens/NothingToCopy.html).

## 10. A skipped folder and its menu

The bin "0 - Export" was deleted in Premiere, so the folder is skipped.

- Status: green dot, **All synced**. Detail: "108 files · last change 5 min ago".
- In the tree, "0 - Export" is greyed with "not syncing". Its ⋯ menu is open: **Open in Explorer**,
  **Turn back on**.
- On any other row, the menu says **Stop syncing** in place of Turn back on; on "2. Editing
  Resources" it also has **Remove folder**.
- **Stop syncing** on a subfolder makes it skipped (greyed, as here). **Stop syncing** on the home
  row turns the home folder off (Not copying anything, when there are no extra folders).

File: [`screens/Skipped.html`](screens/Skipped.html).

## 11. Settings

Opened with the gear.

- Header: Back, **Settings**.
- Heading **Colours for new items**, then five rows: the name on the left, on the right a 136 px
  select with the swatch of its current colour before the colour's name. Each select lists the 16
  colour labels by name. Defaults:
  - Video: Iris
  - Audio: Caribbean
  - Image: Rose
  - Graphic: Yellow
  - Image sequence: Iris
- Under them, dim: "Used in every project on this PC. A colour you pick by hand in Premiere is never
  changed back."
- A line, then a switch row: **Treat numbered images as one clip** (off by default). Under it, dim:
  "Off: safezone_1.png, safezone_2.png and safezone_3.png come in as three images."
- A line, then a switch row at the very bottom: **Show developer tools** (off by default).
- Switches are `role="switch"` buttons with `aria-checked`; the track is grey when off, blue when on.
- Every select has a `<label>`. Changing a colour shows its new swatch at once.

File: [`screens/Settings.html`](screens/Settings.html).

## 12. Activity

Opened from **Activity ›**.

- Header: Back, **Activity**.
- A list box, newest first. Each line: a dim time on the left (54 px column), the sentence on the
  right. Example lines:
  - "just now" · "Renamed logo.png to logo.jpg"
  - "2 min ago" · "Followed your rename: A001.mov → A001_v2.mov"
  - "8 min ago" · "Removed 3 items whose files were deleted"
  - "8 min ago" · "Kept A001.mov: it's used in a sequence"
  - "20 min ago" · "Stopped syncing 0 - Export (you deleted its bin)"
  - "1 h ago" · "Recoloured 40 video items to Blue"
  - "1 h ago" · "Deleted the empty bin Day3 (its folder is gone)"
  - "1 h ago" · "Added 12 files to BROLL 3"
- Under the list, three buttons: **Check now**, **Open log file**, **Copy details for a bug report**.

File: [`screens/Activity.html`](screens/Activity.html).

## Status lines not drawn as their own screen

These follow the same layout (plan section 3); the mockup has no screen for them.

- Starting: grey dot, **Starting…**.
- A check failed: red dot, **Something went wrong while checking**; the reason is a problem
  ("Couldn't check the project: <reason>"), and the problems line is red.

## What the mockup added to the plan's draft (approved with it)

- The colour key under the bin tree, opening Settings.
- "+12" on the rows leading to the folder that is filling up, and the folder's path in the Adding
  status detail.
- The **home** and **added** pills on the top rows.
- The waiting details: "Nothing is removed until you answer." and "Nothing is copied until you
  answer."
- The help lines in Settings under the colours and under the numbered images switch.
- The Unsaved screen's dashed box text.
