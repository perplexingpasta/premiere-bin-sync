# Runbook: running the mirror

What a session looks like, what the panel's words mean, and what to do when something looks wrong.
How to install it and what each setting does is in [README.md](README.md); the design and the
verification record are in the archived plan,
[docs/archive/bin-sync-PLAN.md](docs/archive/bin-sync-PLAN.md) (section 14), and the redesign plan,
[docs/archive/ui-redesign-PLAN.md](docs/archive/ui-redesign-PLAN.md).

## Before

1. **Restart Premiere if the panel was updated.** The panel's code is loaded once, when Premiere
   starts, so a change needs a restart. The install itself never needs repeating.
2. **Open a saved project**, then `Window > Extensions > Bin Sync`. The panel says **Starting…**
   while it checks that it and Premiere understand each other, and does nothing at all until they do.
3. **Give it a watch folder** if the project has none (README, "Using it").

## The status line

The top of the panel says, in one line, what the mirror is doing. The dim line under it gives the
detail.

| Line | Dot | What it means |
|---|---|---|
| **Starting…** | grey | Waiting for Premiere, or for the first check to finish. |
| **Save your project to start** | grey | The project has never been saved. Press Ctrl + S; the panel updates by itself. |
| **Not set up** | amber | The project has no watch folders yet. |
| **Adding 12 files…** | blue | Bringing files in. A check with nothing to do leaves the line as it was. |
| **Up to date** | green | Nothing to do. Detail: `214 files from 3 folders · last change 2 min ago`. |
| **Up to date**, with a note | amber | A folder is offline: "Renders is offline. It will carry on when the drive is back. Nothing is removed meanwhile." |
| **1 thing needs you** / **4 things need you** | amber | Questions are waiting under **Needs you**. The number counts cards, not files. |
| **Paused** | amber | Someone pressed Pause. Nothing new is added until Resume, even after closing Premiere. |
| **Something went wrong while checking** | red | The reason is in the detail and in a card. It tries again on the next check. |
| **Not mirroring** | amber | It cannot mirror this project; the detail says why. |

## A normal run

1. **It starts on its own.** No Start button, no Preview to approve, and no question however many
   files a folder holds.
2. **Bins first, then imports.** A batch is at most 20 changes, so the first batch or two can hold
   zero imports.
3. **A batch blocks Premiere for 1 to 3 seconds** (20 imports measured 1.9 to 3.1 s). If a batch runs
   long, the next one shrinks (20 → 10 → 5) and grows back when the machine keeps up. That is the
   mirror pacing itself, not a fault.
4. **A file you drop in appears within a few seconds.** Activity says `Added 1 file to Footage`, and
   `Window > Events` gets `Bin Sync: 1 imported into Footage`.
5. **A full check runs every minute anyway**, in case a change was missed. **Scan now** in the ⋯
   menu runs one at once.
6. **The project is saved after two quiet minutes:** `Project saved (quiet for 120s after the last
   change)` in the log file. Not on every batch, on purpose.
7. **Pause saves the project first** if the mirror changed it, then stops. The pause is remembered
   for this project on this PC.

**Preview changes** (⋯ menu) says what the next check would do and changes nothing:
`Preview: would add 14 files and make 2 bins. Nothing was changed.` in Activity, with the full
numbers in the log file.

**Activity** (footer, or ⋯ menu) lists what the mirror did, in plain sentences, newest first. It
keeps the last 200 lines for this session. The log file (**Open log file**) keeps everything, and
**Copy details for a bug report** copies the versions and the last 50 lines of today's log.

## What it decides by itself

None of these asks anything. Each leaves a line in **Activity**:

| You did | What the mirror does | Activity |
|---|---|---|
| Renamed a file on disk (same size and time) | Re-points its item, so clips in sequences stay linked | `Followed your rename: A001.mov → A001_v2.mov` |
| Moved a file to another subfolder | Re-points its item the same way | |
| Added frames to an image sequence already in | Updates the clip | |
| Deleted a folder whose bin the mirror made | Deletes that bin once it is empty (a bin still holding anything stays) | `Deleted the empty bin Day3 (its folder is gone)` |
| Deleted files on disk (each one missing for 5 checks **and** 60 s) | Removes their items | `Removed 3 items whose files were deleted` |
| Deleted a file whose item is used in a sequence | Keeps the item (Premiere refuses), says so once, never tries again | `Kept A001.mov: it's used in a sequence` |
| Removed an item the mirror brought in | Leaves it out for good, even after reopening. Drag it back into any bin and it is taken on again | `Left out A001.mov: you removed it in Premiere` |
| Replaced a file in place (same name, new contents) | Re-reads it in the same item, so timeline uses survive | |
| Renamed a bin the mirror made, in Premiere | Follows it: new files go into it | |

A folder that is offline never loses anything, whatever the checks find.

## Needs you: what it still asks, and what each answer does

All of these wait under **Needs you**, one card each. Questions of the same kind from the same
folder are one card, with **Review each…** to answer them one by one.

| What happened | The card | Answers |
|---|---|---|
| More than 10 files deleted at once, across the whole project (usually an unplugged drive or a renamed folder) | **14 files were deleted from disk** | **Remove 14 items** · **Keep them** (not asked again, even after reopening). Nothing is removed, bins included, until you answer |
| Deleted a bin the mirror made, with its items | **The bin "Footage" was deleted in your project** | **Recreate the bin** · **Stop watching…** |
| Pressed **Stop watching…** on a folder | **You stopped watching Footage** | **Keep everything** · **Remove 168 items and 14 bins** |
| A file's name lies about its contents (a JPEG named `.png`) | **logo.png is really a JPEG picture** | **Rename it for me** (renames that one file; refused if the new name is taken) · **Show in Explorer** · **Ignore** |
| A file that looks broken, or whose real type is unknown | **clip.mov isn't a file Premiere can open** | **Show in Explorer** · **Ignore** |
| An import failed 3 times | **Couldn't import drone_04.mov** (red) | **Try again** · **Copy details** · **Show in Explorer** |
| A check failed | **Something went wrong while checking** (red) | **Try again** · **Copy details** |

Changing where a folder's items go is not a card: it is asked in the folder's settings, the moment
you change it (**This moves 42 items already in your project**: **Apply and move**, **New files
only**, **Cancel**).

## If something looks wrong

| What you see | What it is |
|---|---|
| First batch: no imports, only bins | correct. Bins come before imports. |
| Batch sizes shrinking from 20 to 5 (log file) | correct. The mirror slows down when a batch blocks Premiere for more than about 2 s. |
| A folder's row says **Offline · 5 files kept as they are** | the drive is unplugged or the folder moved. Nothing of that folder is removed while it is offline; the other folders carry on, and it comes back by itself. |
| A folder's row says **Not watched: it overlaps Footage** | two watch folders sit inside each other. Stop watching one of them. |
| Nothing new comes in, and the line says **Paused** | someone pressed Pause, maybe in an earlier session. Press **Resume**. |
| `refuse: item is used in a sequence` in the log file | the deletion guard. The item stays, Activity says `Kept A001.mov: it's used in a sequence`, and it is not tried again. |
| Premiere stops responding during a batch | a Premiere dialog is open (most likely **File Import Failure**: a file that starts like a real file but is broken further in). Click OK, then press Pause and note which file it named. |
| **Starting…** never goes away | open the log file. `Escape self-test FAILED` means the panel and Premiere disagree about how text is passed, so it refuses every command on purpose. |
| `Ignored "…" in settings.json` in Activity | a value in the settings file is the wrong kind or unknown. The built-in value is used instead (README, "settings.json"). |

## Proven in Premiere, and not yet

Watched in Premiere 26.5.1 before the redesign (dates and exact results in the archived plan's
progress table and section 14.8): imports into the right bins, adoption of items you already had,
ignored files, restart with no duplicates, several folders at once, an offline folder, **Stop
watching** with Remove (including the in-use guard and Remove anyway), colour labels, Import Date,
Events lines, image sequences, reacting to changes on disk, the quiet save, following a renamed bin,
pausing on a deleted bin and Recreate, broken files held back instead of imported, a file moved on
disk re-pointed in place, and a file deleted on disk (the question came 5 minutes after the delete,
Remove took the item out, Keep kept it with no repeat).

Watched in Premiere for the redesign (the redesign plan's progress table): starting on its own, the
big import question, Pause remembered after closing Premiere, 3 deleted files removed with one
answer, Rename it for me (and its refusal when
the name is taken), Leave it out staying out after reopening, the folder settings and the "This
moves N items" hold.

**Not yet watched in Premiere:** a file renamed on disk, a file replaced in place, a deleted
folder's bin being deleted, and removals running with nobody answering (since the simple redesign,
phase 3, these all happen by themselves). Each is covered by tests, and the simple redesign's last
phase watches them in Premiere once
([docs/simple-redesign-PLAN.md](docs/simple-redesign-PLAN.md), phase 9).

## Rollback

**Forget the mirror's memory** (developer tools, shown with `"dev": true` in settings.json) makes the
mirror treat the open project as new: the next check adopts whatever is already there and imports
only what is missing. It deletes nothing.

To stop it for good: **Pause**, or **Stop watching…** on each folder, or uninstall (README).
