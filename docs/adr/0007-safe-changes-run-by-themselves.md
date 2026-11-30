---
status: accepted
supersedes: ADR-0004, ADR-0005
---

# The mirror decides safe changes itself and asks only twice

ADR 0004 held every destructive change as a question, and ADR 0005 added a question for big imports.
In daily use that made the panel feel like it asked about every little thing (16 kinds of question),
and the owner stopped wanting to open it. So the mirror now decides by itself: it follows renames and
moves on disk, updates grown image sequences, deletes empty mirror bins whose folders are gone,
leaves out items someone removed in Premiere, and removes items whose files were deleted on disk,
but only when no sequence uses them (Premiere's in-use refusal is taken as "keep", with no question:
Activity says so once, and the removal is never tried again). Only
two things still ask: a **mass removal** (more than 10 items at once, which is usually an unplugged
drive or a renamed folder) and a **risky home folder** (ADR 0009). The removal grace (5 scans and
60 s) and the offline-folder rule stay, so an unmounted drive still never removes anything.

## Considered options

- **Never ask at all**, keeping anything risky instead of removing it: rejected, because deleted files
  would pile up as offline items in every project.
- **Keep asking, but in fewer, grouped cards** (the 2026-11-28 redesign): built, and still felt like
  too much.

## Consequences

Removal and bin deletion now run without a person watching, so both must be proven in Premiere on a
throwaway project before release (bin deletion never was). Premiere's refusal to remove an item used
in a sequence is the safety net that keeps an edit intact; if a Premiere version stops refusing, this
decision must be revisited.

While a mass-removal question is open, nothing is removed at all, bin deletions included. **Keep
them** is remembered for each file, so the same files are never asked about again, even after
reopening the project.
