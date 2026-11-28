# Runbook: running the mirror

What a session looks like, what the numbers mean, and what to do when something looks wrong. How to
install it and what each setting does is in [README.md](README.md); the design and the verification
record are in the archived plan, [docs/archive/bin-sync-PLAN.md](docs/archive/bin-sync-PLAN.md)
(section 14).

## Before

1. **Restart Premiere if the panel was updated.** The panel's code is loaded once, when Premiere
   starts, so a change needs a restart. The install itself never needs repeating.
2. **Open a saved project**, then `Window > Extensions > Bin Sync`. The panel runs its self-tests
   first, and does nothing at all until they pass.
3. **Give it a watch folder** if the project has none (README, "Using it").

The pill top right says what it is doing: **stopped · watching · working · paused · error**.

## Preview first, for a project the mirror has not seen

A project the mirror has never run on gets a **Preview** automatically: it reads every watch folder
and the project, plans everything, and applies none of it. **Preview only** runs it again by hand.
The line looks like this (the real v1 numbers for `B2A4_26.prproj`, 01-10-2026, its first run):

```
Preview (nothing applied): 268 files on disk · 195 automatic · 0 waiting for you ·
170 imports · 0 refreshes · 0 removals · 25 bins to create ·
98 already in the project and left alone
```

Read four numbers:

| Number | What it means |
|---|---|
| `files on disk` | what the watch folders hold. If it is 0, a folder cannot be read, and its row says so. |
| `bins to create` | the bins this project does not have yet. Bins you already made by hand are reused. |
| `imports` | **the real cost of the first run**: this many new items appear in the project. |
| `already in the project and left alone` | items you imported yourself. The mirror records them where they are; it never moves, duplicates or asks about them. |

`imports + already there` should equal `files on disk`. When it does, nothing on disk is unaccounted
for. If it looks right, press **Start mirror**. From then on this project starts by itself when opened.

## A normal run

1. **Bins first, then imports.** A batch is at most 20 actions, so the first batch or two can hold
   zero imports.
2. **A batch blocks Premiere for 1 to 3 seconds** (20 imports measured 1.9 to 3.1 s). If a batch runs
   long, the next one shrinks (20 → 10 → 5) and grows back when the machine keeps up. That is the
   mirror pacing itself, not a fault.
3. **A file you drop in appears within a few seconds.** The log shows `Change in <folder> - looking
   now.` and then `Bin Sync: 1 imported into <bin>`, and the same line goes to `Window > Events`.
4. **A full check runs every 60 s anyway** (the `safety scan` dropdown), in case a change was missed.
   The numbers line counts what started each check: `checks 4: 1 start · 3 safety`.
5. **The project is saved after two quiet minutes:** `Project saved (quiet for 120s after the last
   change)`. Not on every batch, on purpose.
6. **Stop saves at once** if the mirror made changes it has not saved yet. *Tested, not yet watched
   in Premiere.*

Switching to a project with no watch folders, or an unsaved one, makes the mirror go quiet and say
why once.

## What it asks, and what each answer does

All of these wait under **Needs you**. Nothing is lost whichever way you answer.

| You did | It asks | Yes | No |
|---|---|---|---|
| Deleted a file on disk (it waits until the file has been missing for 5 checks **and** 60 s) | remove it from the project? | removed, unless it is on a timeline: then **Remove anyway** (also takes it out of sequences) | the item stays, and it is not asked again |
| Renamed a file on disk (same size and timestamp) | point the item at the new file? | re-pointed, timeline uses kept | the new file comes in as a new item |
| Moved a file on disk whose item is now offline (same name, old file gone) | point the item at the new place? | re-pointed and back online, timeline uses kept; it stays in its bin | the new file comes in as a new item |
| Deleted a folder whose bin the mirror made | delete the bin? | deleted, if empty | the bin stays |
| Changed a folder's **Put it in** or **Subfolders** | re-file N items? | items move to the new place | items stay; new files still follow the new setting |
| Added frames to an image sequence already in | re-read the longer range? | the same clip, re-read | left as it is |
| Clicked **Stop watching this folder** | keep or remove what it brought in? | removes unused items and its empty bins | the project stays as it is |

Two things happen without a question, because nothing is lost:

- **A file replaced in place** (same name, new contents) is re-read in the same item, so timeline uses
  survive.
- **A bin the mirror made, renamed by you in Premiere**, is followed: new files go into it.

And one pauses instead of asking: **a bin the mirror made, deleted by you with its items**, pauses
that folder. Its row offers **Recreate** (the files come back in) or **Stop watching**.

## If something looks wrong

| What you see | What it is |
|---|---|
| First batch: `0 imports`, many bins to create | correct. Bins come before imports. |
| Batch sizes shrinking from 20 to 5 | correct. The mirror slows down when a batch blocks Premiere for more than about 2 s. |
| **Not imported**: the file contains X data, but its name says Y | the name lies (a WebP called `.jpg`). Premiere picks its importer from the name, so it can only fail. Rename it as the card says; it comes in on the next check. |
| **Not imported**: this file looks broken or unfinished | its contents do not start like any file of that type (junk, an empty file, an error page saved as `.mp4`). Replace it with a good copy. |
| **Gave up** | an import failed 3 times. It is retried only when you ask. |
| A folder's row says **offline** | the drive is unplugged or the folder moved. Nothing of that folder is removed while it is offline; the other folders carry on, and it resumes by itself. |
| A folder's row says its bin was deleted | you deleted the mirror's bin in Premiere. **Recreate** or **Stop watching**. |
| `refuse: item is used in a sequence` in the log | the deletion guard. The item stays; the panel then offers **Remove anyway**. |
| Premiere stops responding during a batch | a Premiere dialog is open (most likely **File Import Failure**: a file that starts like a real file but is broken further in). Click OK, then press Stop and note which file it named. |
| `Escape self-test FAILED` | every button stays disabled on purpose: the panel and Premiere disagree about how text is passed, so no command can be trusted. |

## Proven in Premiere, and not yet

Watched in Premiere 26.5.1 (dates and exact results in the plan's progress table and section 14.8):
imports into the right bins, adoption of items you already had, ignored files, restart with no
duplicates, several folders at once, an offline folder, the folder list and its editor, auto-start
and Preview, **Stop watching** with Remove (including the in-use guard and Remove anyway), colour
labels, Import Date, Events lines, image sequences, reacting to changes on disk, the quiet save,
following a renamed bin, pausing on a deleted bin and Recreate, the re-file question, broken
files listed instead of imported, and a file moved on disk re-pointed in place.

A file deleted on disk has also been watched: the question came 5 minutes after the delete, Remove
took the item out, and Keep it kept it with no repeat.

**Not yet watched in Premiere:** a file renamed on disk, a file replaced in place, a deleted
folder's bin, and Stop saving at once. All of them are questions or harmless, and each is covered
by tests.

## Rollback

**Forget the mirror's memory** (developer row) makes the mirror treat the open project as new: the
next cycle adopts whatever is already there and imports only what is missing. It deletes nothing.

To stop it for good: untick **Watching** on each folder, or uninstall (README).
