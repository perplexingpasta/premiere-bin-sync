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

1. **Open a saved project** and the panel. The project must be saved, because its watch folders
   are kept in a file next to it.
2. **Add a watch folder** in the **Watch folders** card: **+ Add** (a folder picker), drag a folder
   from Explorer onto the panel, or **Watch this project's folder**. A project can have any number,
   as long as none sits inside another and no two go into the same bin.
3. **Check the Preview, then press Start mirror.** A project the mirror has never run on gets a
   read-only Preview and waits for you. A project it has run on before starts by itself when opened.
4. **Drop files in.** They appear within a few seconds: the panel reacts to changes in the folder, and
   also does a full check every 60 s in case it missed one (`safety scan` dropdown: 30 s / 60 s / 5 min).
   Each cycle that brings something in leaves one line in `Window > Events`
   (`Bin Sync: 5 imported into stills`), and every item gets an **Import Date** (add the column through
   the Project panel's Metadata Display).
5. **Answer what it asks** under **Needs you**. Each question has a yes, a no, and one sentence on
   what it means.

### Each folder's settings

Click a folder's row to open its settings. Every change is saved at once.

| Setting | What it does |
|---|---|
| **Put it in** | *a bin named after the folder* (you can rename it), *the project root* (each subfolder becomes a top-level bin), or *an existing bin* (a path such as `Footage/Day 1`). |
| **Loose files bin** | Only with *the project root*: the bin for files sitting directly in the folder. Empty = the project root itself. |
| **Subfolders** | *nest* (one bin per subfolder), *flatten* (everything into one bin), *ignore* (only files directly in the folder). |
| **Colour label** | Gives that colour to the folder's items and to the bins the mirror made. Changing it recolours them all on the next cycle. |
| **Image sequences** | Numbered stills (`frame_001.png` ...) come in as **one** clip once no frame has changed for 10 s. If the render later grows, the panel asks before re-reading it. |
| **File types** | Empty = the usual media types. Otherwise only these, for example `.wav, .mp3`. |
| **Skip folders** | Folder names to skip, comma-separated; `/pattern/` for a pattern. |
| **Watching** | Untick to pause this folder; nothing it brought in is touched. |
| **Stop watching this folder** | Removes it from the list, then asks under **Needs you**: keep what it brought in, or remove it. |

Changing **Put it in** or **Subfolders** sends new files to the new place at once. If items already
in the project would move, you get one question: **Re-file N items?** Yes moves them; no leaves them.

### What it does when you change things in Premiere

- **Rename a bin the mirror made:** it follows the new name. No question.
- **Delete a bin the mirror made, with its items:** that folder pauses, and its row offers
  **Recreate** (bring the files back) or **Stop watching** (leave the project as it is).
- **Move an item into another bin yourself:** it stays where you put it, and a re-file skips it.

### What it never does

- Remove, move or re-point anything without asking: a file deleted on disk, a file renamed or moved on disk, an
  empty bin whose folder is gone, a re-file. All of these are questions.
- Delete a bin you made yourself.
- Touch anything that is not under a watch folder. Captions, presets and sequences have no file on
  disk, so the mirror cannot even see them.
- Import project files, Premiere's cache files, `Adobe ...` folders, zips, documents or a file still
  being written.
- Hand Premiere a file it cannot read: one whose contents contradict its name (a WebP called `.jpg`),
  or one that looks broken (junk, an empty file, an error page saved as `.mp4`). Those are listed
  under **Not imported**, with what to do.

## The files it keeps

| File | What it is |
|---|---|
| `<Project>.binsync.json`, next to the `.prproj` | The project's watch folders and their settings. Copy it with the project and the setup comes along. Paths inside the project's folder are stored relative to it. |
| `%LOCALAPPDATA%\PremiereBinSync\projects\<key>.json` | The mirror's memory for one project: which file became which item, which bins it made, what you answered. **Forget the mirror's memory** (developer row) clears it; the next cycle then adopts what is already in the project and imports only what is missing. |
| `%LOCALAPPDATA%\PremiereBinSync\settings.json` | Optional machine-wide defaults (media types, timings). Missing = built-in defaults. No folder path ever lives here. |
| `%LOCALAPPDATA%\PremiereBinSync\logs\panel-YYYY-MM-DD.log` | The panel's log, one file per day. |

## Layout

```
extension/             the panel, engine included (this is what gets copied into AppData)
  CSXS/manifest.xml    bundle id, host range, CEF flags + ScriptPath for the ExtendScript
  index.html           panel UI
  js/panel.js          CEP glue: the ExtendScript bridge, the log
  js/host.js           Node-side driver: index/apply/save/selfTest, chunking, result parsing
  js/ui.js             everything on screen: status, the folder list and its editor, Needs you,
                       preview, not imported, flagged items, conflicts
  js/panel-host.js     the app: engine + host layer + loop + answers, folder edits, the supervisor
                       (auto-start or Preview when a project is opened), unwatch, pause / Recreate
  jsx/binsync.jsx      the Premiere side: index, apply, import-then-move, guards, batching
  jsx/spike.jsx        the v1 platform probe, kept as a record (not loaded)
  jsx/spike2.jsx       the v2 step-5 probes and their panel side (developer row: Run spikes /
  js/spike2.js         Clean up spikes). Throwaway projects only
  engine/              pure Node, no Premiere:
    config.js          built-in defaults, merged with settings.json
    paths.js           path rules (case, separators, "is under")
    protocol.js        the wire format between Node and ExtendScript
    scanner.js         reads a folder; sniff.js checks contents against the file name
    planner.js         one folder's plan: imports, refreshes, re-points, removals, questions
    mapping.js         which bin a file goes in; following bin renames
    loop.js            every folder per cycle, one shared work budget, save when quiet
    watcher.js         reacts to changes on disk
    memory.js          one memory file per project
    watchconfig.js     the .binsync.json file, its edits, and the ads/ migration
    unwatch.js         keep or remove what a folder brought in once it is not watched
    dryrun.js          preview the plan for a real project or folder - writes nothing
install.ps1 / .cmd     install (copy, or -Dev junction), verify, -Uninstall
make-package.ps1       build dist/bin-sync-<version>.zip for another PC
test/                  tests, no Premiere and no dependencies
  helpers/fake-premiere.js   a mock Premiere, so the real .jsx runs in Node
  panel-contract.test.js     the three real panel files, run against that mock and a DOM stub
CONTEXT.md             the glossary
docs/adr/              the decisions behind the tool's shape, one short file each
docs/archive/          the finished v2 plan and its verification record
SESSION.md             the runbook
```

## Tests and the dry run

```
node --test test/*.test.js
node extension/engine/dryrun.js --project "D:\Edits\MyEdit.prproj"                 # the exact Preview
node extension/engine/dryrun.js --project "..." --index "...\index-<key>.tsv"      # against its real contents
node extension/engine/dryrun.js --root "D:\some\folder" --limit 30 --json
```

No dependencies and no Premiere. The tests run the real shipped files, so they cannot drift from the
code: `helpers/fake-premiere.js` reproduces the quirks that shaped the design (`importFiles` ignores
its target bin), which lets the real `binsync.jsx` run end to end in Node.

The dry run turns a real project into the exact list of what the mirror would do (every bin, every
import and where it goes) without touching Premiere or writing anything. With `--project` it reads
that project's `.binsync.json` and memory and prints one section per folder. `--index` takes the
file the panel's **Export index** button (developer row) writes to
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
