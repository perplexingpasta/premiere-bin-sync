# Bin Sync

A Premiere Pro panel that mirrors folders on disk into project bins, so media dropped in a folder
appears in the project without being imported by hand. The finished v2 plan, with its
verification record, is archived in `docs/archive/bin-sync-PLAN.md`; the decisions behind its shape
are in `docs/adr/`.

## Language

### Folders and settings

**Watch folder**:
A folder on disk that the mirror copies into one project, with its own settings.
_Avoid_: watched root, root, source folder

**Sidecar**:
The file `<Project>.binsync.json` beside a project, naming that project's watch folders and their settings.
_Avoid_: config, settings file

**Settings file**:
The optional `settings.json` in `%LOCALAPPDATA%\PremiereBinSync`, for one PC: timings, media types, and whether the developer tools show. Never a folder path, and never a reason to remove or move anything.
_Avoid_: config, preferences

**Target**:
Where a watch folder's media goes in the project: a wrapper bin, the project root, or an existing bin.
_Avoid_: destination

**Wrapper bin**:
A bin at the project root, named after the watch folder, that holds everything from it. The default target.

**Loose files bin**:
For a watch folder targeting the project root: the bin for files sitting directly in the folder, not in a subfolder.
_Avoid_: root bin

**Subfolder mode**:
How a watch folder's subfolders become bins: `nest` (one bin each, nesting kept), `flatten` (all into the target), or `ignore` (not read).

**Legacy ads folder**:
The one folder v1 watched (`brands/<brand>/ads`). The engine can still give a project saved inside it a sidecar (the migration), but the shipped panel has no legacy folder set, so it never does.

### What the mirror knows

**Memory**:
What the mirror remembers about one project: which files it placed, where, and the answers it was given.
_Avoid_: state, state.json

**Project index**:
Every item in the open project with its media path and bin, read fresh by walking the whole project.

**Tracked item**:
A project item the mirror's memory accounts for, whether it imported it or adopted it.

**Adoption**:
Recording an item that was already in the project at a watched media path, exactly where it is, instead of importing it again.
_Avoid_: dedupe, match

**Mirror bin**:
A bin the mirror created itself. The only kind of bin it may ever delete.
_Avoid_: managed bin

**Pathless item**:
A project item with no media file behind it, such as a sequence, a caption or a subtitle preset. Invisible to the mirror.

### Files on disk

**Settled file**:
A file whose size and modification time were the same in two scans in a row, and so is safe to touch.

**Mismatched file**:
A file whose contents contradict its extension (a JPEG named `.png`). Never imported; asked under Needs you, with Rename it for me when its real type is known.
_Avoid_: corrupt file

**Offline folder**:
A watch folder that cannot be read, or reads as empty while the memory holds files. Skipped, and never a reason to remove anything.
_Avoid_: missing folder, unmounted

**Removal grace**:
How long a tracked file must be missing from disk (scans and time) before its removal is even proposed.

### What the panel asks and shows

**Cycle**:
One pass of the mirror: scan the folders, read the project index, plan, and apply what may run unattended.

**Preview**:
A read-only cycle that shows what the mirror would do and changes nothing.
_Avoid_: dry run (that is the command-line version of the same thing)

**Runs by itself**:
Additive work the mirror does unattended: creating bins, importing, refreshing changed media.

**Needs you**:
The one list of everything waiting on a person: destructive or surprising work held as a question until someone answers yes (removals, renames, bin deletions), plus mismatched files, gave-up work, Needs a look items and errors. Every entry offers at least one answer. Questions of the same kind from the same watch folder are asked together.
_Avoid_: approvals, pending, inbox

**Remove anyway**:
The stronger question asked after Premiere refused a removal because the item is used in a sequence. Saying yes removes the item and Premiere takes its clips out of every sequence that used it.

**Gave up**:
Work that failed too often and is retried only when asked.
_Avoid_: flagged, failed

**Needs a look**:
A conflict between the project and the disk that the mirror will not resolve on its own, explained in one sentence and asked under Needs you. Today the only one is a file still on disk whose item was removed in Premiere. An item moved to another bin in Premiere is not one: it stays where it was put, and is only noted in the activity.
_Avoid_: conflict list

**Re-file**:
Moving tracked items to the bins a changed setting now gives them. Always asked, never automatic, and asked at the moment the setting is changed.

**Big import**:
A newly added watch folder holding more than 200 files. Its first import waits for a yes; smaller folders start on their own.

**Paused**:
The mirror, or one watch folder, stopped because someone pressed Pause. Remembered for that project on that machine until someone presses Resume. Never used for any other reason the mirror or a folder is not running: a folder whose mirror bin was deleted in Premiere is not Paused, it is asked about under Needs you.

**Not set up**:
An open project with no watch folders, or not yet saved, so there is nothing to mirror.
_Avoid_: paused, idle

**Activity**:
The plain-sentence record of what the mirror did, newest first. The full log file behind it is for bug reports.
_Avoid_: log (that is the file)

**Unwatch**:
Removing a watch folder from a project, with a question about whether its items and mirror bins go too.

### Working on the tool

**Throwaway project**:
A Premiere project made only for testing, which nothing is lost by changing. The live project B2A4_26 is never one.
_Avoid_: test project, sandbox

**Spike**:
A guarded probe that tries a Premiere API inside a throwaway project before any real code depends on it.
