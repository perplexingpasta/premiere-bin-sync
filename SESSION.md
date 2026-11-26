# Runbook — running the mirror

What a session looks like, what the numbers mean, and what to do when something looks off. The
design and the verification record live in bin-sync-PLAN.md (section 14); this is the operational page.

## Before

1. **Restart Premiere if the panel was updated.** CEF caches the panel's files, and the engine is
   loaded once at panel boot, so a code change needs a restart to take effect. The install itself
   never needs repeating.
2. **Open the project you want mirrored.** It must be **saved inside `ads/`** — that is the binding
   rule, and it is what stops the mirror touching a project that has nothing to do with this folder.
   `B2A4_26.prproj` lives at `ads/projects/B2A4C1 - personalized DIY angle emily ai ugc/`, so it
   qualifies.
3. `Window > Extensions > Bin Sync`.

The pill top-right says which state it is in: **stopped · watching · working · paused · error**.

## Preview first, for any project the mirror has not seen

**Preview only** reads the folder and the project, plans everything, and applies none of it. This is
the real output for `B2A4_26.prproj` on 01-10-2026, its first ever run:

```
Preview (nothing applied): 268 files on disk · 195 automatic · 0 waiting for you ·
170 imports · 0 refreshes · 0 removals · 25 bins to create ·
98 already in the project and left alone
```

Read four numbers:

| Number | What it means |
|---|---|
| `files on disk` | must match what you expect in `ads/` (268 today). If it is 0, the watched folder is not readable and the panel says so. |
| `bins to create` | the part of the folder structure this project does not have yet. It is 25 here rather than 29 because four bins already existed by hand. |
| `imports` | **the real cost of the first run**: this many new items appear in the project. |
| `already in the project and left alone` | items you imported yourself. The mirror adopts them exactly where they are — it never re-files, never duplicates, never asks. |

`imports + already there` should equal `files on disk`. When it does, nothing on disk is
unaccounted for.

Two more things are informational, not problems: `N waiting for you` (removals, renames and
empty-bin deletions never run unattended) and anything under **Needs a look** (a conflict, explained
in a sentence).

## A normal run, start to finish

Press **Start mirror**. The reference run — the whole of `ads/` into `B2A4_26.prproj` — took 2m22s
for 195 actions, in this shape:

1. **Bins are created first.** The plan is ordered that way, and a batch is at most 20 actions, so
   the first batch or two can legitimately contain **zero imports**.
2. **Then imports land.** A batch blocks Premiere's UI for 1–3 s (measured: 20 imports = 1.9–3.1 s),
   which is why the batch is capped — and why the cap shrinks itself, 20 → 10 → 5, the moment a batch
   overruns the budget. That is the loop tuning itself to this machine, not a fault.
3. **A file dropped into `ads/` appears in the project within a few seconds** once the backlog is
   done. New folders become bins on their own.
4. **After two minutes with no changes** the log shows `Project saved (quiet for 120s after the last
   change)`. Premiere is not saved on every batch, on purpose.
5. **Stop saves on the spot** if the mirror has changes it never got to save:
   `Saved the project on Stop - it had changes the mirror made.` If the project it changed is no
   longer the open one, it says so instead of saving a project the mirror never touched.
   *Tested, not yet watched in Premiere* - and it cannot run at all in a panel that was already open
   when the panel's code last changed, because the engine is loaded once at panel boot.

The mirror also goes quiet by itself the moment you switch to a project outside `ads/`, and says so
once.

## What it will not do

- **Nothing you already have is moved, renamed or deleted.** Removals and renames are questions under
  **Needs you**, each with a yes and a no.
- **Bins you made yourself are never deleted**, only emptied of mirrored items that no longer exist.
- **Nothing outside `ads/` is touched.** Only items whose media path is under the watched folder are
  managed; captions, presets and sequences have no media path and are invisible to it.
- **No `.prproj`, `.cfa`, `.pek`, `Adobe …` folder, `.zip`, `.md` or partial download is imported.**
- **A file whose contents contradict its name is never imported.** Premiere picks its importer from
  the extension, so a JPEG named `.png` can only fail. The panel names the file and the rename that
  fixes it instead of retrying it forever.

## If something looks wrong

| What you see | What it is |
|---|---|
| First batch: `0 imports`, `bins to create 25` | correct. Bins precede imports in the ordered plan. |
| Batch sizes shrinking from 20 to 5 | correct. The budget halves when a batch overruns ~2 s of blocked UI, and grows back when the machine keeps up. |
| **Not imported — the name does not match the contents** | the bytes contradict the extension. The card names the file and the rename that fixes it. Two cases found on the first live run (`statics/hoodie.jpg` held WebP, `statics/wallet.png` held JPEG) were renamed to `.webp` / `.jpg` on 01-10-2026 and import normally now. |
| `paused — the open project is outside the watched folder` | the guard. Save the project inside `ads/`, or switch back to one that is. |
| `hold on: the watched folder looks empty while N mirrored files are missing` | the drive is not mounted, or the folder moved. Every removal and bin deletion is suppressed until it is back. |
| `refuse: item is used in a sequence` in the log | the deletion guard. The item stays; the panel then offers **Remove anyway** for that one file. |
| `A different project is open, so the mirror's file records start fresh here` | correct. The mirror's memory belongs to one project; a different one starts the file bookkeeping again and adopts whatever that project already holds. Without it, everything would be reported as "on disk but not in the project" — and never imported. |
| Premiere stops responding during a batch | a dialog appeared despite `suppressUI`. Wait 30 s, dismiss it by hand, press Stop, and paste the wording — that failure class is the one thing the design forbids. |
| `Escape self-test FAILED` | every button stays disabled on purpose: the two languages disagree about encoding, so no command can be trusted. |

## Renaming and deleting on disk — what happens, and what is still untested

| You do | The mirror asks | It is |
|---|---|---|
| Rename a file (same size and timestamp) | re-point the project item (keeping every timeline link) or import a fresh second item | **never done yet in a real project** - the one attempted was re-pointed by Premiere first, so the mirror had nothing to do |
| Delete a file, then wait for 5 scans **and** 60 s | remove it from the project, or keep it | **never done yet in a real project** |
| Delete a folder whose bin the mirror created | delete the bin, or keep it | **never done yet in a real project** |
| Replace a file's contents in place | nothing - it re-links silently | **never done yet in a real project** |
| Stop the mirror inside the two-minute quiet window | nothing - it saves the project itself | **tested only**, five cases (not dirty, switched project, failed save, changed mid-save, normal). Verify it once on a real Stop: the log should say `Saved the project on Stop` |

All of the first four are questions, never automatic, and all of them are recoverable: a failed
removal leaves the item visible and the plan proposes it again, and a re-point that Premiere refuses
leaves the item exactly as it was. The cheapest deliberate test is to delete one throwaway file from
`ads/`, wait a minute, and answer the question.

## Rollback

**Forget the mirror's memory** (developer row) makes the mirror treat the open project as a stranger:
next cycle it adopts whatever is already there and imports only what is missing. It deletes nothing.

Uninstall: `powershell -File install.ps1 -Uninstall` (the installed panel, and with `-ClearDebugFlags` the
registry values too).
