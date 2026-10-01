# Runbook — the first real run

Two sessions in one file: a five-minute **Preview** you can do right now (read-only, nothing is
applied), and the **first real run** that mirrors `ads/` into the live project. Until the real run
has happened, the panel is *built and mock-tested*, not proven in Premiere — the parts already
proven there are in PLAN.md ("Host layer", step 2).

## Before

1. **Restart Premiere** if it was already open when the panel was last updated — CEF caches the
   panel's HTML, and the panel now loads three scripts instead of one.
2. Open the project you want mirrored. It must be **saved inside `ads/`** for the mirror to run at
   all: that is the binding rule, and it is what stops the mirror touching a project that has
   nothing to do with this folder. `B2A4_26.prproj` lives at
   `ads/projects/B2A4C1 - personalized DIY angle emily ai ugc/`, so it qualifies.
3. `Window > Extensions > Bin Sync`.

The panel tells you which state it is in, top right: **stopped · watching · working · paused ·
error**.

## Session 1 — Preview only (read-only)

Press **Preview only**. It reads the folder and the project, plans everything, and applies none of
it. It looks like this (the numbers vary with what the project already holds):

```
Preview (nothing applied): 268 files on disk · 199 automatic · 0 waiting for you ·
170 imports · 0 refreshes · 0 removals · 29 bins to create ·
98 already in the project and left alone
```

Read four numbers:

| Number | What it means |
|---|---|
| `files on disk` | must match what you expect in `ads/` (268 today). If it is 0, the watched folder is not readable and the panel says so. |
| `bins to create` | the folder structure that does not exist in this project yet. |
| `imports` | **the real cost of the first run**: this many new items appear in the project. |
| `already in the project and left alone` | items you imported by hand. The mirror adopts them where they are — it never re-files, never duplicates, never asks. |

Two lines are informational, not problems: `N waiting for you` (removals, renames and empty-bin
deletions never run unattended) and anything in **Needs a look** (a conflict explained in a
sentence).

## Session 2 — the first real run

Press **Start mirror**. Then watch, in this order:

1. **Bins are created first.** The plan is ordered that way, and one batch is at most 20 actions, so
   the first batch or two can legitimately contain **zero imports**. The log says so explicitly.
2. **Then imports land**, ~20 per cycle. Each batch blocks Premiere's UI for roughly 1–3 seconds
   (measured: 20 imports = 1.9–3.1 s), which is why the batch is capped and why the cap shrinks
   itself if a batch overruns.
3. **A file dropped into `ads/` appears within a few seconds** once the backlog is done. Drop one in
   and watch it land — that is the whole point of the tool.
4. After two minutes with no changes, the log shows `Project saved (quiet for 120s after the last
   change)`. Premiere is not saved on every batch, on purpose.

Press **Stop** to stop watching. The mirror also goes quiet on its own the moment you switch to a
project outside `ads/` — it re-checks the binding rule every cycle and says so once.

## What the first run will not do

- **Nothing you already have is moved, renamed or deleted.** Removals and renames are questions in
  **Needs you**, with a yes and a no.
- **Bins you made yourself are never deleted**, only emptied of mirrored items that no longer exist
  on disk.
- **Nothing outside `ads/` is touched.** The mirror only manages items whose media path is under the
  watched folder; captions, subtitle presets and sequences have no media path and are invisible to it.
- **No `.prproj`, `.cfa`, `.pek`, `Adobe …` folder, `.zip`, `.md` or partial download is imported.**

## If something looks wrong

| What you see | What it is |
|---|---|
| First batch: `0 imports`, `bins to create 29` | correct. Bins precede imports in the ordered plan. |
| Batch sizes that shrink from 20 to 5 | correct. The budget halves itself when a batch overruns ~2 s of blocked UI, and grows back when the machine keeps up. |
| **Not imported - the name does not match the contents** | the file's bytes contradict its extension, and Premiere picks its importer from the extension, so it can never import. The card names the file and the rename that fixes it. Two known cases: `statics/hoodie.jpg` (WebP inside) and `statics/wallet.png` (JPEG inside). |
| `paused - the open project is outside the watched folder` | the guard. Save the project inside `ads/`, or switch back to one that is. |
| `hold on: the watched folder looks empty while N mirrored files are missing` | the drive is not mounted, or the folder moved. Every removal and bin deletion is suppressed until it is back. |
| `refuse: item is used in a sequence` in the log | the deletion guard. The item stays; the panel then offers **Remove anyway** for that one file. |
| Premiere stops responding during a batch | a dialog appeared despite `suppressUI`. Wait 30 s, dismiss it by hand, press Stop, and paste the wording - that failure class is the one thing the design forbids. |
| `Escape self-test FAILED` | every button stays disabled on purpose: the two languages disagree about encoding, so no command can be trusted. |
| `A different project is open, so the mirror's file records start fresh here` | correct. The mirror's memory belongs to one project; opening another starts the file bookkeeping again, and whatever that project already holds is adopted in place. Without it, every file would be reported as "on disk but not in the project" - and never imported. |

**Rollback is free.** Developer row → **Forget the mirror's memory** makes the mirror treat the
project as a stranger: on the next cycle it adopts whatever is already there and re-imports only
what is missing. Nothing is deleted either way. To remove the panel entirely:
`powershell -File install.ps1 -Uninstall`.
