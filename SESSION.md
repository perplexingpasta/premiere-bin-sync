# Runbook: running the mirror

What a session looks like, what the panel's words mean, and what to do when something looks wrong.
How to install it, the home folder rule and Settings are in [README.md](README.md). The design and
its verification records are in [docs/simple-redesign-PLAN.md](docs/simple-redesign-PLAN.md) and the
archived plans in [docs/archive/](docs/archive/) (the incident log is section 14 of
`bin-sync-PLAN.md`).

## Before

1. **Restart Premiere if the panel was updated.** The panel's code is loaded once, when Premiere
   starts, so a change needs a restart. The install itself never needs repeating.
2. **Open a saved project**, then `Window > Extensions > Bin Sync`. The panel says **Starting…**
   while it checks that it and Premiere understand each other, and does nothing at all until they do.
3. **Nothing to set up.** The project's home folder (README, "The home folder") starts copying by
   itself.

## The status

The box at the top says, in one line, what the mirror is doing. The dim line under it gives the
detail.

| Line | Dot | What it means |
|---|---|---|
| **Starting…** | grey | Waiting for Premiere, or for the first check to finish. |
| **Save your project to start** | grey | The project has never been saved. Press Ctrl + S; the panel updates by itself. |
| **Adding 12 files…** | blue, pulsing | Bringing files in. Detail: the bin most of them go to, for example `Into 2 - Footages › BROLL`. The tree's rows on the way show `+12`. |
| **All synced** | green | Nothing to do. Detail: `110 files · last change 2 min ago`. |
| **All synced**, with a note | green | A folder is offline: "Music is offline. Nothing is removed meanwhile." Its row says `offline · 18 files kept`. |
| **Waiting for your OK** | amber | One of the two questions is open, in the box under the status. Detail: "Nothing is removed until you answer." or "Nothing is copied until you answer." |
| **Paused** | amber | Someone pressed Pause. Nothing new is added until Resume, even after closing Premiere. |
| **Not copying anything** | amber | The home folder is turned off and there are no extra folders. Turn it back on from its ⋯ menu, or add a folder. |
| **Something went wrong while checking** | red | The reason is a problem (`Couldn't check the project: <reason>`), and the problems line is red. It tries again on the next check. |
| **Not mirroring** | amber | It cannot mirror this project; the detail says why (for example an older hand-made setup it can't read). |

**The problems line** sits under the status only when something couldn't be done: **2 files
couldn't be added ›** (amber), or **Couldn't check the project** (red). It opens the problems list.

## The bin tree

Every folder the project copies, as the bins it becomes, with live file counts (a folder's count
includes its subfolders).

| Row | What it means |
|---|---|
| Name with **home** | The home folder. Its subfolders are bins at the top of the project. |
| Name with **added** | An extra folder (**+ Add folder**). It comes in as one bin named after it. |
| Greyed, "not syncing" | A skipped folder: you pressed **Stop syncing**, deleted its bin in Premiere, or answered **Don't copy**. **Turn back on** in its ⋯ menu copies it again. |
| "offline · 18 files kept" (amber) | The drive is unplugged or the folder moved. Nothing of it is removed meanwhile; it comes back by itself. |
| "waiting for your OK" (amber) | A risky home folder, waiting for the question's answer. |
| "+12" (blue) | Files on their way into this folder's bin. |

Each row's **⋯** menu: **Open in Explorer**, **Stop syncing** or **Turn back on**, and **Remove
folder** on extra folders (it stops copying; the items and bins stay).

## A normal run

1. **It starts on its own.** No Start button and no question, however many files the folder holds
   (unless the home folder is risky).
2. **Bins first, then imports.** A batch is at most 20 changes, so the first batch or two can hold
   zero imports. Every folder gets a bin, empty ones included.
3. **A batch blocks Premiere for 1 to 3 seconds** (20 imports measured 1.9 to 3.1 s). If a batch runs
   long, the next one shrinks (20 → 10 → 5) and grows back when the machine keeps up. That is the
   mirror pacing itself, not a fault.
4. **Each new item gets its type colour** (Settings), once. A colour you pick by hand is kept.
5. **A file you drop in appears within a few seconds.** Activity says
   `Added 1 file to 2 - Footages`, and `Window > Events` gets `Bin Sync: 1 imported into 2 - Footages`.
6. **A full check runs every minute anyway**, in case a change was missed. **Check now** (in
   Activity) runs one at once.
7. **The project is saved after two quiet minutes:** `Project saved (quiet for 120s after the last
   change)` in the log file. Not on every batch, on purpose.
8. **Pause saves the project first** if the mirror changed it, then stops. The pause is remembered
   for this project on this PC.

**Activity** (footer link) lists what the mirror did, in plain sentences, newest first. It keeps the
last 200 lines for this session. The log file (**Open log file**) keeps everything, and **Copy
details for a bug report** copies the versions and the last 50 lines of today's log.

## What it decides by itself

None of these asks anything. Each leaves a line in **Activity**:

| You did | What the mirror does | Activity |
|---|---|---|
| Renamed a file on disk (same size and time) | Re-points its item, so clips in sequences stay linked | `Followed your rename: A001.mov → A001_v2.mov` |
| Moved a file to another subfolder | Re-points its item the same way | |
| Added frames to an image sequence already in | Updates the clip | |
| Replaced a file in place (same name, new contents) | Re-reads it in the same item, so timeline uses survive | `Refreshed 1 clip whose file changed` |
| Deleted a folder whose bin the mirror made | Deletes that bin once it is empty (a bin still holding anything stays) | `Deleted the empty bin Day3 (its folder is gone)` |
| Deleted files on disk (each one missing for 5 checks **and** 60 s) | Removes their items | `Removed 3 items whose files were deleted` |
| Deleted a file whose item is used in a sequence | Keeps the item (Premiere refuses), says so once, never tries again | `Kept A001.mov: it's used in a sequence` |
| Removed an item the mirror brought in, in Premiere | Leaves it out for good, even after reopening. Drag it back into any bin and it is taken on again | `Left out A001.mov: you removed it in Premiere` |
| Deleted a bin the mirror made, in Premiere | Skips that folder for this project (greyed in the tree) | `Stopped syncing 0 - Export (you deleted its bin)` |
| Renamed a bin the mirror made, in Premiere | Follows it: new files go into it | |
| Saved a file whose name lies about its type (a JPEG named `.png`) | Renames it on disk to match its contents, then imports it | `Renamed logo.png to logo.jpg` |
| Changed a colour in Settings | Recolours items still wearing the old colour; hand-picked colours stay | `Recoloured 40 video items to Blue` |

A folder that is offline never loses anything, whatever the checks find.

## The two questions

Only these are ever asked. Each shows in a box under the status, and the status says **Waiting for
your OK**.

| What happened | The question | Answers |
|---|---|---|
| More than 10 files deleted at once, across the whole project (usually an unplugged drive or a renamed folder) | **14 files were deleted from disk** | **Remove 14 items** · **Keep them** (not asked again for those files, even after reopening) · **Show files** lists them. Nothing is removed, bins included, until you answer |
| A new project's home folder is a drive, the Desktop, Documents, Downloads or the user folder, or holds more than 500 files | **Copy everything in Desktop into this project?** | **Copy it** · **Don't copy** (the home folder is turned off; **Turn back on** in its ⋯ menu). The answer is kept with the project |

## Problems

Problems never wait for an answer. Each is one row in the problems list, with a time and buttons:

| Problem | What it is | Buttons |
|---|---|---|
| `drone_04.mov: Premiere couldn't open it` | Premiere refused the import 3 times | **Try again** · **Show in Explorer** · **Hide** |
| `clip.mov isn't a file Premiere can open` | Broken, empty, or a type Bin Sync doesn't add (a PDF named `.png`) | **Show in Explorer** · **Hide** |
| `logo.png is really a JPEG, but logo.jpg already exists` | A mismatched file whose new name is taken. It is tried again on every check, so freeing the name fixes it | **Show in Explorer** · **Hide** |
| `Couldn't check the project: <reason>` | A whole check failed | **Try again** · **Copy details** |

**Hide** takes a problem off the list. It comes back only if it happens again for a new reason.

## If something looks wrong

| What you see | What it is |
|---|---|
| First batch: no imports, only bins | correct. Bins come before imports. |
| Batch sizes shrinking from 20 to 5 (log file) | correct. The mirror slows down when a batch blocks Premiere for more than about 2 s. |
| A row says **offline · 5 files kept** | the drive is unplugged or the folder moved. Nothing of that folder is removed while it is offline; the others carry on, and it comes back by itself. |
| A row is greyed, "not syncing", and you didn't press Stop syncing | its bin was deleted in Premiere (Activity says so). **Turn back on** in its ⋯ menu brings the files back. |
| A row says **not syncing: it overlaps Old** | an older hand-made setup has two folders inside each other. Remove one of them. |
| Nothing new comes in, and the status says **Paused** | someone pressed Pause, maybe in an earlier session. Press **Resume**. |
| **Not copying anything** | the home folder is off. **Turn back on** in its ⋯ menu, or **+ Add folder**. |
| An item you deleted on disk is still in the project, offline | it is used in a sequence, so Premiere keeps it. Activity says `Kept A001.mov: it's used in a sequence`, and `refuse: item is used in a sequence` is in the log file. |
| A file you removed in Premiere doesn't come back | correct: it is left out. Drag it back in by hand and it is tracked again. |
| Your hand-picked colour wasn't changed by a Settings change | correct. Only items still wearing the old type colour are recoloured. |
| Premiere stops responding during a batch | a Premiere dialog is open (most likely **File Import Failure**: a file that starts like a real file but is broken further in). Click OK, then press Pause and note which file it named. |
| **Starting…** never goes away | open the log file. `Escape self-test FAILED` means the panel and Premiere disagree about how text is passed, so it refuses every command on purpose. |
| `Couldn't read your settings, so the defaults are used.` in Activity | the Settings store file is damaged. Change any setting to write it again. |

## Proven in Premiere, and not yet

Watched in Premiere 26.5.1 before the simple redesign (dates and exact results in the archived
plans' progress tables and `bin-sync-PLAN.md` section 14.8): imports into the right bins, adoption of
items you already had, ignored files, restart with no duplicates, several folders at once, an offline
folder, the in-use guard, colour labels, Import Date, Events lines, image sequences, reacting to
changes on disk, the quiet save, following a renamed bin, broken files held back instead of
imported, a file moved on disk re-pointed in place, Pause remembered after closing Premiere, and a
file deleted on disk removed after an answer.

The simple redesign's own Premiere run (the home folder, type colours, the rename without a click,
removals and empty bin deletions with nobody answering, and a deleted bin becoming a skipped folder)
is recorded in [docs/simple-redesign-PLAN.md](docs/simple-redesign-PLAN.md), phase 9.

## Rollback

**Forget the memory** (developer tools: Settings, **Show developer tools**) makes the mirror treat
the open project as new: the next check adopts whatever is already there and imports only what is
missing. It deletes nothing.

To stop it for good: **Pause**, or **Stop syncing** on the home row and **Remove folder** on each
extra folder, or uninstall (README).
