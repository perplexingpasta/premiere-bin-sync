# Premiere Bin Sync

A CEP panel that mirrors a folder on disk into Premiere project bins — so media you drop into
`brands/cupidsgram/ads/` appears in the project without being imported by hand.

**Status: built, and running the real folder into the real project.** 231 tests pass
(`node --test test/*.test.js`). The first full run mirrored `B2A4_26.prproj` on 01-10-2026 - 195
actions in 2m22s, **268 files on disk = 170 imported + 98 already there**, a bin holding 76 items
placed by hand left untouched, 25 bins created, 0 conflicts, and the project saved after quiet.
**Not yet exercised in a real project: renames, refreshes, removals** - which is why those three only
ever run as questions in the panel, never unattended. [SESSION.md](SESSION.md) is the runbook:
Preview first for any project the mirror has not seen.

Two files in `ads/statics/` were renamed on that first run (`hoodie.jpg` held WebP bytes,
`wallet.png` held JPEG bytes); the mirror now detects that class of file and reports the rename
instead of letting Premiere fail on it silently.

Read [bin-sync-PLAN.md](bin-sync-PLAN.md) for the plan, the locked decisions, the verified facts and
the incident log (section 14). [CONTEXT.md](CONTEXT.md) defines the words, and `docs/adr/` records
the decisions behind the tool's shape.

## Install

```
install.cmd
```

(equivalent: `powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1`)

What it writes, so nothing is a surprise:

- `%APPDATA%\Adobe\CEP\extensions\com.rishabh.binsync` — a **copy** of `extension\` (which
  holds the panel and the engine, so it works on a PC without this repo). For development,
  `install.ps1 -Dev` makes a **junction** to `extension\` instead, so edits here are live in Premiere.
  `make-package.ps1` builds `distin-sync-<version>.zip` to install on another PC.
- `HKCU\Software\Adobe\CSXS.9 … CSXS.15` → `PlayerDebugMode = "1"` (string) — Adobe's flag that
  lets unsigned CEP extensions load. Required for any self-built panel. Applied to the whole range
  because it is unclear which version key 26.5 reads.

Then **restart Premiere** (CEP only scans extensions at launch). The panel appears as
`Window > Extensions > Bin Sync`.

## The spike (step 1) is done

The probe panel that proved the platform on this machine - four things, all of them now facts rather
than hopes - is kept at `extension/jsx/spike.jsx` and is **no longer loaded by the host**. The four
things it proved, and the two documented APIs it disproved, are recorded in bin-sync-PLAN.md,
section 14.2. Nothing in the shipped panel depends on pressing a button in the right order any more.

## Uninstall

```
powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1 -Uninstall
```

Add `-ClearDebugFlags` to also remove the `PlayerDebugMode` values. The spike's test clip sits at
`%LOCALAPPDATA%\PremiereBinSync\spike\test-clip.mp4`, the mirror's memory (one file per project) in
`%LOCALAPPDATA%\PremiereBinSync\projects\`, and the panel's daily log files in
`%LOCALAPPDATA%\PremiereBinSync\logs\` - all of it can simply be deleted. Each project's watch
folders live beside it, in `<Project>.binsync.json`.

## Using it

1. `Window > Extensions > Bin Sync` (the panel keeps working in Premiere builds this was never
   tested against, but it refuses to do anything until its own self-tests pass).
2. Open a project. The mirror runs for it if its `<Project>.binsync.json` (beside the `.prproj`)
   names watch folders; the panel then shows what it is watching, and otherwise stays paused and
   says why. A project can have any number of watch folders, as long as none sits inside another,
   and each has its own target: a wrapper bin, the project root, or an existing bin, with subfolders
   nested, flattened or ignored. A folder that cannot be read (an unplugged drive) is skipped and
   shown as offline, the others carry on, and it resumes by itself. A project saved inside
   `brands/cupidsgram/ads/` gets that file automatically the first time the panel sees it, set up
   exactly as before (all of `ads/`, subfolders as top-level bins, loose files in a bin called `ads`).
   Folders are added in the panel's **Watch folders** card: **+ Add** (a folder picker), dragging a
   folder from Explorer onto the panel, or **Watch this project's folder**. Click a folder's row to
   change its settings (each change is saved to the file at once) or to **Stop watching** it, which
   then asks under **Needs you** whether to keep or remove what it brought in. The project has to be
   saved first, because the file lives next to it.
3. A project the mirror has run on before starts by itself when it is opened. A project it has never
   run on gets a **Preview** (read-only) automatically and waits: check it, then press **Start mirror**.
4. Files you drop into the folder appear in the project within a few seconds. New subfolders become
   nested bins. Each item gets an **Import Date** (add the column through the Project panel's
   Metadata Display), and a folder with a colour label gives that colour to its items and the bins
   the mirror made; changing the colour recolours them all on the next cycle. Every cycle that
   brings something in leaves one line in **Window > Events** (`Bin Sync: 5 imported into stills`).
   With **Image sequences** on, numbered stills (`frame_001.png` ...) become **one** clip once no
   frame has changed for 10 s; if the render later grows, the panel asks before re-reading it.
5. Anything destructive - a file deleted on disk, a rename, a bin whose folder is gone - arrives in
   **Needs you** with a yes/no, and a sentence explaining what it means.

The full walkthrough, including what the numbers mean and what to do when something looks wrong, is
in [SESSION.md](SESSION.md).

## Layout

```
extension/             the panel itself, engine included (this is what gets copied into AppData)
  CSXS/manifest.xml    bundle id, host range, CEF flags + ScriptPath for the ExtendScript
  index.html           panel UI
  js/host.js           Node-side driver: index/apply/save/selfTest, chunking, result parsing
  js/panel.js          CEP glue: the ExtendScript bridge (two routes), the log
  js/ui.js             everything on screen: status, the folder list and its editor, approvals,
                       preview, flagged items, conflicts
  js/panel-host.js     the app: engine + host layer + timer loop + approvals, the folder edits, the
                       supervisor (auto-start or Preview when a project is opened), unwatch
  jsx/binsync.jsx      the real Premiere side: index, apply, import-then-move, guards, batching
  jsx/spike.jsx        the step-1 probe panel, kept as the record of the platform spike (not loaded)
  jsx/spike2.jsx       the v2 step-5 probes (labels, Import Date, Events, stills sequences, batch
  js/spike2.js         labelling) and their panel side (fs.watch, folder picker, drag-drop): the
                       developer row's Run spikes / Clean up spikes. Throwaway projects only
  engine/              pure Node, no Premiere: config, paths, protocol, scanner, planner, sniff
                       (contents vs file name), loop (every folder, one shared budget), mapping
                       (which bin a file goes in), memory (one file per project), watchconfig
                       (the sidecar next to the project, its edits, and the ads/ migration),
                       unwatch (keep or remove what a folder brought in once it is not watched)
    dryrun.js          preview the action list for a real project or folder - writes nothing
install.ps1 / .cmd     install (copy, or -Dev junction) + verify (and -Uninstall)
make-package.ps1       build dist/bin-sync-<version>.zip for another PC
test/                  unit + integration tests, no Premiere and no dependencies
  helpers/fake-premiere.js   a mock Premiere, so the real .jsx can be executed in Node
  panel-contract.test.js     the three real panel files, run against that mock and a DOM stub
bin-sync-PLAN.md       the plan of record: steps, decisions, proven facts, rules, incidents
CONTEXT.md             the glossary
docs/adr/              the decisions behind the tool's shape, one short file each
SESSION.md             the runbook: preview, then the first real run
```

## Tests and the dry run

```
node --test test/*.test.js    # 231 tests: paths, protocol, scanner, sniff, planner, the bin
                              #             mapping, memory, the sidecar and migration, unwatch, image sequences, the dry run,
                              #             the loop's budget/trust/save/stop rules across several
                              #             folders, escape parity with the real .jsx, the whole loop
                              #             through a mock Premiere, and the three real panel files
                              #             against that mock + a DOM stub
node extension/engine/dryrun.js --project "D:\Edits\MyEdit.prproj"      # exact Preview of a project
node extension/engine/dryrun.js --project "..." --index "...\index-<key>.tsv"   # against its real index
node extension/engine/dryrun.js --root "D:\some\folder" --limit 30 --json
```

`--index` takes the file the panel's **Export index** button (developer row) writes to
`%LOCALAPPDATA%\PremiereBinSync\index-<key>.tsv`. With `--project` the dry run reads that project's
sidecar and its memory, all read-only, and prints one section per watch folder plus the totals. For
a project in `ads/` that has no sidecar yet, add `--legacy-root "<path to ads>"` to preview the one
the migration would create.

Zero dependencies, no Premiere involved. The tests read the real shipped files and extract the
functions they exercise, so they cannot drift from the code that runs. `helpers/fake-premiere.js` is
a mock Premiere that reproduces the quirk that shaped the design (`importFiles` ignores its target
bin), which lets the real `binsync.jsx` be driven end to end in Node.

`dryrun.js` is the safety valve: it turns a real folder into the exact list of things the mirror
would do - every bin it would create, every file it would import and where - without touching
Premiere, writing state, or moving a byte. Run it against a big folder before trusting the panel
with it.
