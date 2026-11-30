# Premiere Bin Sync

[![tests](https://github.com/perplexingpasta/premiere-bin-sync/actions/workflows/tests.yml/badge.svg)](https://github.com/perplexingpasta/premiere-bin-sync/actions/workflows/tests.yml)
[![release](https://img.shields.io/github/v/release/perplexingpasta/premiere-bin-sync)](https://github.com/perplexingpasta/premiere-bin-sync/releases/latest)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![platform: Windows](https://img.shields.io/badge/platform-Windows-lightgrey)
![Premiere Pro 2022+](https://img.shields.io/badge/Premiere%20Pro-2022%2B-9999FF)

**Keep Premiere Pro bins in sync with folders on disk.** Drop a file into a watched folder and it
appears in the right bin within a few seconds, without importing it by hand. Anything that would
remove or move what you already have is a question in the panel, never automatic.

Premiere Bin Sync is a free, open-source panel (a CEP extension) for Adobe Premiere Pro.

## Why

Editors who get media from a shared drive, a render farm, a downloader or a teammate spend a lot of
time importing files and sorting them into bins by hand. Bin Sync does that part for you:

- **Any number of watch folders per project**, each with its own settings.
- **Subfolders become bins** (nested, flattened, or ignored, your choice).
- **Image sequences** come in as one clip, once the render has finished.
- **Colour labels** per folder, and an **Import Date** on every item.
- **Safe by design:** it never deletes, moves or re-links anything without asking you first.
- **Bad files are caught** before Premiere sees them (a WebP named `.jpg`, an empty file, an error
  page saved as `.mp4`).
- **The setup travels with the project** in a small `<Project>.binsync.json` file next to it.

## Requirements

- **Windows** 10 or 11 (the installer is a PowerShell script; macOS is not supported yet).
- **Adobe Premiere Pro 2022 (22.0) or later.** Built and tested on Premiere Pro 26.5.1.
- [Node.js](https://nodejs.org/) 22 or later, **only** if you want to run the tests. The panel
  itself needs nothing extra.

## Install

### From a release (recommended)

1. Close Premiere Pro.
2. Download `bin-sync-<version>.zip` from the
   [latest release](https://github.com/perplexingpasta/premiere-bin-sync/releases/latest).
3. Unzip it anywhere and double-click `install.cmd`.
4. Start Premiere Pro and open `Window > Extensions > Bin Sync`.

### From source

```
git clone https://github.com/perplexingpasta/premiere-bin-sync.git
cd premiere-bin-sync
install.cmd
```

(the same as `powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1`)

What it writes, so nothing is a surprise:

- `%APPDATA%\Adobe\CEP\extensions\com.rishabh.binsync`: a **copy** of `extension\`, which holds the
  panel and the engine, so it works on a PC without this repo. For development, `install.ps1 -Dev`
  makes a **junction** (a link) to `extension\` instead, so edits here are live after a Premiere restart.
- `HKCU\Software\Adobe\CSXS.9` to `CSXS.15`: `PlayerDebugMode = "1"`, Adobe's switch that lets a
  self-built (unsigned) panel load. Set across the range because it is unclear which one 26.5 reads.

Then **restart Premiere** (it only looks for panels at launch). The panel is under
`Window > Extensions > Bin Sync`.

### On another PC

```
powershell -NoProfile -ExecutionPolicy Bypass -File make-package.ps1
```

builds `dist\bin-sync-<version>.zip`. Copy it over, unzip it, run `install.cmd` from inside, restart
Premiere. Nothing on the other PC depends on this repo or on this PC's folders.

### Uninstall

```
powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1 -Uninstall
```

Add `-ClearDebugFlags` to remove the `PlayerDebugMode` values too. The mirror's own files (below) can
simply be deleted.

## Using it

![The Bin Sync panel: Up to date, with three watch folders](docs/images/main.png)

1. **Open a saved project** and the panel. The project must be saved once, because its watch
   folders are kept in a file next to it. Until then the panel says **Save your project to start**.
2. **Give it a folder.** A project with none says **Not set up**. Drop a folder from Explorer
   anywhere on the panel, or press **Choose a folder…** or **Watch this project's folder**. Later,
   **+ Add** next to **Folders** adds more. A project can have any number, as long as none sits
   inside another and no two go into the same bin.
3. **That's it.** The mirror starts on its own, however many files a folder holds.
4. **Drop files in.** They appear within a few seconds, and the top of the panel says what it is
   doing: **Adding 12 files…**, then **Up to date** with how many files it holds and when the last
   change was. It also does a full check every minute in case it missed a change. Each check that
   brings something in leaves one line in `Window > Events` (`Bin Sync: 5 imported into stills`),
   and every item gets an **Import Date** (add the column through the Project panel's Metadata
   Display).
5. **It rarely asks anything.** Renames, moves and deletions on disk are followed by themselves
   (see below). When it does ask, the card is under **Needs you**, with a button for each answer:
   for example, more than 10 files deleted at once (**14 files were deleted from disk**: **Remove
   14 items**, **Keep them**).

**Pause** (top right) stops the mirror for this project until you press **Resume**, even after
closing Premiere. The **⋯** menu has **Scan now**, **Preview changes** (what the next check would do,
changing nothing), **Activity** (what the mirror did, in plain sentences) and **Open log file**.

### Each folder's settings

Click a folder's row to open its settings. Every change is saved at once. The **For example** box
shows where one of the folder's own files lands with the settings as they are.

| Setting | What it does |
|---|---|
| **Put its files in** | *A bin named after the folder* (the default), *the top of the project* (each subfolder becomes a bin at the top), or *a bin that's already there* (a path such as `Footage/Day 1`). |
| **Subfolders** | *Become bins inside it* (one bin per subfolder), *all go into the same bin*, or *are skipped* (only files directly in the folder). |
| **Colour label for new items** | The colour for the items and bins the folder brings in. *(under More options)* |
| **Only these file types** | Empty = all media files. Otherwise only these, for example `mov, mp4, wav`. *(under More options)* |
| **Skip folders named** | Folder names to skip, for example `Proxies, _old`. *(under More options)* |
| **Treat numbered images as one clip** | Numbered stills (`frame_001.png` …) come in as **one** clip once no frame has changed for 10 s. If the render later grows, the clip is updated by itself. *(under More options)* |
| **Pause this folder only** | Stops this folder; the others carry on. Nothing it brought in is touched. |
| **Stop watching…** | Takes the folder off the list, then asks under **Needs you**: keep what it brought in, or remove it. |

If you change **Put its files in** or **Subfolders** on a folder that already has items in the
project, the change waits and says **This moves 42 items already in your project**. **Apply and
move** moves them; **New files only** leaves them and sends new files to the new place; **Cancel**
puts the old values back.

### What it does when you change things in Premiere

- **Rename a bin the mirror made:** it follows the new name. No question.
- **Move an item into another bin yourself:** it stays where you put it, and moving files later
  skips it.
- **Remove an item the mirror brought in:** it is left out, with no question. It is never imported
  again, even after reopening, and Activity says so once. Drag it back into any bin and the mirror
  takes it on again.
- **Delete a bin the mirror made, with its items:** that folder stops adding, and it asks:
  **Recreate the bin** (the files come back) or **Stop watching…** (the project stays as it is).

### What it does when you change things on disk

All of these happen with no question, and each leaves a line in **Activity**:

- **Rename or move a file:** its item follows the new name or place, so clips in sequences stay
  linked.
- **Add frames to an image sequence:** the clip is updated.
- **Delete a folder:** its empty bin is deleted (a bin that still holds anything stays).
- **Delete a file:** its item is removed once the file has been missing for 5 checks **and** 60 s.
  An item used in a sequence is always kept (Premiere refuses, and the mirror never tries again).
  More than 10 at once is usually an unplugged drive or a renamed folder, so it asks first, once.
  A folder that is offline never loses anything.

### What it never does

- Move items already in your project to a new place without asking, when you change where a
  folder's items go.
- Write into your watch folders, with **one exception**: **Rename it for me**, on a file whose name
  lies about its contents (a JPEG named `.png`). It renames that one file, only when you click, only
  to the type its contents show, and refuses if a file with the new name is already there
  ([ADR 0006](docs/adr/0006-panel-may-rename-a-mismatched-file.md)).
- Delete a bin you made yourself.
- Touch anything that is not under a watch folder. Captions, presets and sequences have no file on
  disk, so the mirror cannot even see them.
- Import project files, Premiere's cache files, `Adobe ...` folders, zips, documents or a file still
  being written.
- Hand Premiere a file it cannot read: one whose contents contradict its name (a WebP called `.jpg`),
  or one that looks broken (junk, an empty file, an error page saved as `.mp4`). Those wait under
  **Needs you** instead, with what to do.

## The files it keeps

| File | What it is |
|---|---|
| `<Project>.binsync.json`, next to the `.prproj` | The project's watch folders and their settings. Copy it with the project and the setup comes along. Paths inside the project's folder are stored relative to it. |
| `%LOCALAPPDATA%\PremiereBinSync\projects\<key>.json` | The mirror's memory for one project: which file became which item, which bins it made, what you answered, and whether you paused it. **Forget the mirror's memory** (developer tools) clears it; the next check then adopts what is already in the project and imports only what is missing. |
| `%LOCALAPPDATA%\PremiereBinSync\settings.json` | Optional, for this PC only. Missing = built-in settings. No folder path ever lives here. |
| `%LOCALAPPDATA%\PremiereBinSync\logs\panel-YYYY-MM-DD.log` | The panel's full log, one file per day (**Open log file** in the ⋯ menu). |

### settings.json

A plain JSON object. Every key is optional; leave out what you don't want to change.

| Key | Built in | What it is |
|---|---|---|
| `safetyScanMs` | `60000` | How often the full check runs, in ms. |
| `watchDebounceMs` | `750` | How long a folder has to be quiet after a change before it is looked at, in ms. |
| `watchFallbackPollMs` | `5000` | How often a folder that cannot be watched is read instead, in ms. |
| `settleMs` | `3000` | How soon it looks again while a file is still being written, in ms. |
| `batchSize` | `20` | The most changes sent to Premiere at once. |
| `maxAttempts` | `3` | How many times an import is tried before it waits for you. |
| `sequenceMinFrames` | `3` | The fewest numbered images that count as an image sequence. |
| `sequenceQuietMs` | `10000` | How long an image sequence must stay unchanged before it comes in, in ms. |
| `mediaExtensions` | the usual media types | The file types it imports, as a list: `[".mov", ".wav"]`. |
| `dev` | `false` | `true` shows the developer tools at the bottom of the panel. Throwaway projects only. |

Numbers must be above 0. Anything else (a wrong kind of value, a key it does not know) is ignored
and named in **Activity**. A file that is not valid JSON is ignored as a whole. Nothing in this file
can turn off the removal guards (the 5-check wait, the offline rule, the in-use refusal).

## Layout

```
extension/             the panel, engine included (this is what gets copied into AppData)
  CSXS/manifest.xml    bundle id, host range, CEF flags + ScriptPath for the ExtendScript
  index.html           the panel's screens and their look
  icons/               the panel icon
  js/panel.js          CEP glue: the ExtendScript bridge, the log
  js/host.js           Node-side driver: index/apply/save/selfTest, chunking, result parsing
  js/ui.js             draws the panel: status, folder list, folder settings, Needs you,
                       Activity (it draws, panel-host.js decides)
  js/panel-host.js     the app: engine + host layer + loop, the answers under Needs you, folder
                       settings, Pause and Resume, Activity, the settings file
  jsx/binsync.jsx      the Premiere side: index, apply, import-then-move, guards, batching
  jsx/spike.jsx        the v1 platform probe, kept as a record (not loaded)
  jsx/spike2.jsx       the v2 step-5 probes and their panel side (developer tools: Run spikes /
  js/spike2.js         Clean up spikes). Throwaway projects only
  engine/              pure Node, no Premiere:
    config.js          built-in defaults, and the settings.json reader
    paths.js           path rules (case, separators, "is under")
    protocol.js        the wire format between Node and ExtendScript
    scanner.js         reads a folder; sniff.js checks contents against the file name
    planner.js         one folder's plan: imports, refreshes, re-points, removals
    questions.js       more than 10 removals at once become one question
    mapping.js         which bin a file goes in; following bin renames
    loop.js            every folder per cycle, one shared work budget, save when quiet
    watcher.js         reacts to changes on disk
    memory.js          one memory file per project
    watchconfig.js     the .binsync.json file, its edits, and the ads/ migration
    home.js            the home folder: the project's own folder, and when it is risky
    unwatch.js         keep or remove what a folder brought in once it is not watched
    needsyou.js        turns what is waiting into the Needs you cards, grouped per folder
    fixname.js         Rename it for me: the one write into a watch folder (ADR 0006)
    sequences.js       finds image sequences
    dryrun.js          preview the plan for a real project or folder - writes nothing
install.ps1 / .cmd     install (copy, or -Dev junction), verify, -Uninstall
make-package.ps1       build dist/bin-sync-<version>.zip for another PC
test/                  tests, no Premiere and no dependencies
  helpers/fake-premiere.js   a mock Premiere, so the real .jsx runs in Node
  helpers/panel.js           boots the three real panel files against that mock and a DOM stub
  panel-*.test.js            the panel, screen by screen
CONTEXT.md             the glossary
docs/adr/              the decisions behind the tool's shape, one short file each
docs/design/           the approved screens (screens.md, and a plain HTML copy of each)
docs/archive/          the finished v2 plan and its verification record
SESSION.md             the runbook
```

## Tests and the dry run

```
node --test test/*.test.js
node extension/engine/dryrun.js --project "D:\Edits\MyEdit.prproj"                 # like Preview changes
node extension/engine/dryrun.js --project "..." --index "...\index-<key>.tsv"      # against its real contents
node extension/engine/dryrun.js --root "D:\some\folder" --limit 30 --json
```

No dependencies and no Premiere. The tests run the real shipped files, so they cannot drift from the
code: `helpers/fake-premiere.js` reproduces the quirks that shaped the design (`importFiles` ignores
its target bin), which lets the real `binsync.jsx` run end to end in Node.

The dry run turns a real project into the exact list of what the mirror would do (every bin, every
import and where it goes) without touching Premiere or writing anything. With `--project` it reads
that project's `.binsync.json` and memory and prints one section per folder. `--index` takes the
file the panel's **Export index** button (developer tools) writes to
`%LOCALAPPDATA%\PremiereBinSync\index-<key>.tsv`. For a project in `ads/` with no `.binsync.json`
yet, add `--legacy-root "<path to ads>"` to preview the one the migration would create.

## More documentation

- [SESSION.md](SESSION.md): the runbook. What a session looks like, what the numbers mean, and what
  to do when something looks wrong.
- [CONTEXT.md](CONTEXT.md): the words this project uses, defined.
- [docs/adr/](docs/adr/): the decisions behind the tool's shape, one short file each.
- [docs/archive/bin-sync-PLAN.md](docs/archive/bin-sync-PLAN.md): the finished v2 plan, with the
  step-by-step verification record and the incident log (section 14).

## Contributing

Bug reports and pull requests are welcome. Please
[open an issue](https://github.com/perplexingpasta/premiere-bin-sync/issues) first for anything
large, so we can agree on the approach. Before sending a change, run `node --test test/*.test.js`;
the same tests run on every pull request.

## License

[MIT](LICENSE). Premiere Pro is a trademark of Adobe. This project is not made or endorsed by Adobe.
