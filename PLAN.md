# Premiere Bin Sync — plan

**Status:** approved 01-10-2026 · building step 1 of 6 (the spike)
**Watched folder:** `brands/cupidsgram/ads` (gitignored — ~280 media files, 2.6 GB)

## The problem

Media lands in `ads/` and every single file has to be dragged into a Premiere bin by hand.

## The constraint that shapes everything

Premiere has **no headless scripting host**. Nothing outside the app can import into a project —
there is no socket, no CLI, no watched-folder feature. The sync must run *inside* Premiere, which
means an extension panel that stays loaded.

```
ads/  ──scan every 3s──►  Node engine (inside the panel)  ──►  ExtendScript  ──►  project bins
       ▲ a docked panel = sync alive · panel closed or Premiere closed = no sync until reopened
```

## Decisions (locked)

| Decision | Choice |
|---|---|
| Platform | **CEP** panel (Node.js + ExtendScript), not UXP — see Risks |
| Watched folder | `brands/cupidsgram/ads` (path in config) |
| Sync scope | disk subfolders → **top-level bins**, all nesting preserved beneath them |
| Library scope | the whole `ads/` library mirrors into whichever project is open (shared folders + every project's `clips`/`exports`) |
| Deletions | enabled, but **never** for items used in a sequence |
| Placement conflicts | per-item, non-blocking: item queues up, you pick Keep here / Re-file |
| Saving | auto-save ~2 min after the last mirror-applied change, and one save on Stop if that never came |
| First run | build the full mirror (~280 files, 2.6 GB) |
| Project binding | only when the active project's **file path is inside `ads/`** |
| Source location | `tools/premiere-bin-sync/`, junctioned into AppData |
| Non-goals | no timeline editing, no transcoding, no two-way sync, no touching files on disk |

## Why top-level bins and not flat at root

Flat at project root was the round-2 answer, given before the tree had been counted. The count
killed it: `clips/` lives in **four** different `ads/projects/*/` folders and `exports/` in
**three**, so flattening merges four unrelated clip folders into one bin named `clips`, and
`references/ai people/sarah lexis - ugc girl in bedroom/` would drop a person-named bin at the
project root with its parent gone. Corrected: **top-level bins are the subfolders of `ads/`, and
everything beneath them keeps the disk's nesting.** Nothing flattens.

## Engine guardrails (from the spike review)

- Scanning and diffing stay in Node; only the finished action list crosses into ExtendScript, in
  chunks of ~20. A 280-file `importFiles` in a single call blocks Premiere's UI for minutes, and any
  dialog inside that window hangs the scripting host outright.
- `app.project.save()` is wrapped in try/catch and failures are logged (locked file, project never
  saved yet).
- **Before the first real run: a dry-run preview.** The planner prints its full action list and the
  resolved bin path for a sample of files — one screen, nothing applied. Cheapest way to prove the
  structure is right before 280 items land in a live project.

## Verified facts (checked on this machine, 01-10-2026)

- Premiere **26.5.1** ("Adobe Premiere Pro 2026"). CEP host, ExtendScript and UXP are all present.
- CEP install route: `%APPDATA%\Adobe\CEP\extensions\<bundleId>` plus
  `HKCU\Software\Adobe\CSXS.<n>\PlayerDebugMode = "1"` (string). A community CEP bridge reports
  itself *live-verified on Premiere 26.0.2* and calls CEP "the only working bridge".
- Manifest values are copied from Adobe's own panel shipped in 26.5 (`com.adobe.LABOR.LearningPanel`):
  `Host PPRO [22,99.9]`, `RequiredRuntime CSXS 11.0`.
- UXP would also work (`require("premierepro")` → `Project.importFiles(filePaths, suppressUI,
  targetBin, asNumberedStills)`; unsigned dev-load via the `dvauxphost.DebugUXPDir` Debug Database
  key) — kept as the fallback, not the build.
- ExtendScript surface (ppro-scripting.docsforadobe.dev): `createBin`, `renameBin`, `moveBin`,
  `deleteBin`, `getMediaPath`, `refreshMedia`, `isSequence`, `nodeId`, and `changeMediaPath` /
  `canChangeMediaPath`. Some documented behaviour does not hold in this build - see Spike findings.
- `%LOCALAPPDATA%\Temp\cep_cache\PPRO_26.5.1_tv.misterhorse.premierecomposer.browser` exists: a
  third-party CEP panel has already loaded inside 26.5.1 on this machine, so the "CEP is dead in
  2026" risk is largely retired.
- **No item-level delete exists** in the documented API — only `deleteBin()`. Single items are
  removed by moving them into a scratch bin, then deleting that bin. The spike verifies this.
- `ads/` is not a plain media folder: alongside `b-rolls` (82 files), `references` (86),
  `projects` (64), `statics` (24), `cupid` (20), `assets` (8), `end cards` (2) it holds Premiere's
  own `Adobe Premiere Pro Auto-Save/` (16), `Video Previews/` (9), `Audio Previews/` (6) and four
  `.prproj` files. Ignoring that junk is mandatory, not cosmetic.

## Spike findings (Premiere 26.5.1, against the live B2A4_26 project)

Working: CEP panel load, Node access, `createBin`, `moveBin`, `deleteBin`, `getMediaPath`, the
sequence walk (192 referenced clips across 4 sequences) and the project-binding check.

Broken or unusable, and each one changes the engine:

- **`importFiles()` ignores its `targetBin` argument.** It returned `true` while the bin stayed
  empty - twice. The media landed elsewhere. Engine rule: **import, then `moveBin`**, and verify by
  media path. Never trust `targetBin`.
- **`findItemsMatchingMediaPath()` is not a path lookup.** Called with one clip's path it returned
  **114 unrelated items**, then 0 for the same path moments later. It moved a real project item
  during the spike. Engine rule: **build the path index by walking the project** and reading
  `getMediaPath()` on every item.
- **Return values are booleans, not `0`.** The docs claim `moveBin`/`deleteBin`/`renameBin` "return
  0 if successful"; this build returns `true`. Engine rule: truthy means success, never test `=== 0`.
- **Incident, 01-10-2026: the v3 spike deleted one project item by mistake.** The bogus lookup returned
  114 unrelated items, the probe took `list[0]` and the guarded step 4 deleted it - a *pathless
  subtitle preset*, which lives only inside the `.prproj` and cannot be recovered from disk. This is
  the origin of the hard rule below: **the mirror only ever manages items whose `getMediaPath()` sits
  under the watched root. Pathless items - captions, subtitle presets, sequences - are invisible to it
  and can never be moved or deleted by it.**

### v2 step 5 spikes (Premiere 26.5.1, throwaway `fixture.prproj`, 2026-11-27)

Run with the developer row's **Run spikes** / **Clean up spikes** (`js/spike2.js` + `jsx/spike2.jsx`).
Both runs were cleaned up; the project outside `__binsync_spike` fingerprinted identical before and
after (8 entries, same hash).

| # | Result | Exact values |
|---|---|---|
| S1 labels | **pass** | `setColorLabel(0..15)` then `getColorLabel()` agreed 16/16 on a clip **and** 16/16 on a bin. |
| S2 Import Date | **pass for the API**; the on-screen column is checked when the feature is built (step 7) | `addPropertyToProjectMetadataSchema("BinSyncImportDate","Import Date",2)` → `true` the first time, `undefined` on every later call (no error). `setProjectMetadata(xmp,[field])` → `true`; read back the same ISO string (`2026-11-27T00:46:32`). |
| S3 Events | **pass** | `app.setSDKEventMessage(msg,"info")` → `true`; the user saw the line in Window > Events. |
| S4 numbered stills | **pass** | `importFiles([frame_001.png], true, bin, true)` → `true`, **one** item named `frame_001.png`, `getMediaPath()` = the first frame's full path, in/out `0-1` s (30 frames). |
| S5 growing sequence | **pass** | After frames 31-60 were written: `canChangeMediaPath()` `true`, `changeMediaPath(firstFrame,true)` `true`, `refreshMedia()` `true`; out point `1` → `2` s, item not offline, and the timeline clip in a sequence made from it still points at the same nodeId (its own length stays 1 s). |
| S6 `fs.watch` recursive | **pass** (local disk; network/USB not tried) | Nested create, rename, new folder, deeper create and delete each produced an event within 0-5 ms. Every event arrives as `rename`; the name is relative with backslashes (`a\b\new.txt`). |
| S7 drag-drop | **pass** | `e.dataTransfer.files[0].path` = the absolute folder path (backslashes), `isDirectory()` true. |
| S8 folder picker | **pass** | `window.cep.fs.showOpenDialogEx(false,true,title,dir)` → `{err:0, data:["C:/.../spike2"]}` (forward slashes); Cancel → `data: []`. |
| S9 label on import | **fallback chosen: label in a separate batch after the import** | 20 files: 474 ms unlabelled vs 951 ms labelled (2.01×, over the 1.5× limit); 20/20 labels read back; no dialog. |

Also seen: in both runs `importFiles` put every item **into its target bin** (41 imports, 0 landed
in the root), unlike the 01-10-2026 spike. The engine rule above (import, then `moveBin`, verify by
media path) stays: it costs nothing when the bin is honoured and is still right when it is not.

## Host contract (implemented in extension/jsx/binsync.jsx)

- `import <mediaPath> <bin fields...>` means: import the file, then **find the item by media path in the
  fresh index and `moveBin` it into the bin** - `importFiles` ignores its target bin. Return the
  nodeId it produced, or `fail` when no item can be found for that path. Reporting success for an
  item that never landed would make the state file remember something that does not exist.
- **Bin paths travel as one field per component**, never as a joined string. The first design joined
  them with "/" and escaped a literal slash inside a name as "\/" - which a split on "/" then split
  anyway, so a bin named `odd/name` silently became `odd` > `name`. One field per component removes
  the separator, and with it the whole class of bug.
- **Result payloads are escaped**, including multi-line ones, so a two-line answer cannot be mistaken
  for two result lines.
- **Never re-walk the project index per file.** Batch: import up to `batchSize` files, then one index
  walk, then resolve nodeIds and correct the placement for the whole batch.
- Save `state.json` after every applied batch, not only at the end, so a crash cannot discard
  confirmed progress.
- `remove` refuses when the item appears in any sequence. `removeBin` refuses when the bin is not
  empty or was not created by the mirror.
- At panel start, push a fixed escape-vector set from `protocol.js` through the host and back, and
  refuse to run on mismatch. That escape pair is the only coupling between the two languages that
  can corrupt silently - and a silent path failure is exactly what killed the panel's first version.
- Host code is tested in a **scratch project**, never the live `B2A4_26` one.
- `save` saves the open project, and refuses when it has never been saved itself - `project.save()`
  on a project with no path raises a Save As dialog nobody asked for. The panel calls it only after
  the mirror has been quiet for two minutes.
- `remove` takes an optional trailing `force` field. That field only ever comes from a deliberate
  "Remove anyway" in the panel, after Premiere itself refused the removal because the item is used in
  a sequence.
- Every entry point returns a **wire line** (`ok` / `refuse` / `fail` + tab + verb + tab + payload).
  The first version of `save` returned one of the internal handler result objects instead, which
  stringified to `[object Object]` - a test now asserts the shape of every entry point.

## Sync rules

**Ignored always:** any folder whose name starts with `Adobe `, `*.prproj`, `*.cfa`, `*.pek`,
`*.prin`, partial/temp files (`*.crdownload`, `*.part`, `*.tmp`, `*.!ut`), dotfiles.
**Media allowlist:** mp4 mov m4v mkv webm avi wav mp3 m4a aac aif png jpg jpeg gif webp tif psd ai
(editable in config). Not listed: svg, because Premiere cannot import it at all - and `.webp` is
listed precisely because a WebP file named `.jpg` is what broke the first live run.

| On disk | In the project |
|---|---|
| `ads/b-rolls/x.mp4` | bin `b-rolls` → item `x.mp4` |
| new file | imported with `suppressUI = true`, then moved into its bin with `moveBin()` - `importFiles` ignores its target bin in this build |
| same path, new content | `refreshMedia()` — timeline references survive |
| contents contradict the name | **not imported at all.** Premiere picks its importer from the extension, so a JPEG named `.png` can only fail. It is listed with the rename that fixes it. |
| renamed file | matched across a single scan by (size, exact mtime) - a move inside a volume keeps both. Re-pointed with `changeMediaPath()`, so timeline references survive. Ambiguous matches fall back to import + guarded remove. |
| deleted file | item removed (guarded), and never before it has been missing for 5+ scans *and* 60+ seconds |
| file loose in `ads/` | bin named `ads` |

- **The mirror's memory belongs to one project.** Every file record answers "what did the mirror
  place in *the project*", so it is stored with the project's path (`state.projectKey`) and starts
  fresh when a different project is opened (`state.ensureProject`). Without that, opening a second
  project would report all 268 files as "on disk but no project item points at it" - and refuse to
  import them, because the mirror would believe it had already done so somewhere else. Forgetting is
  safe by design: whatever the new project holds is adopted in place, and nothing on disk is deleted
  because the mirror forgot.
- **The name must not lie about the contents.** `engine/sniff.js` reads the first 16 bytes of every
  media file (cached per path + size + mtime, so a steady tree costs nothing) and compares the
  signature against what the extension promises. Only confident signatures count, and only
  *contradictions* are reported - `mov`/`mp4`/`m4a` are one container, an Illustrator file is a PDF
  underneath, an SVG may or may not carry an XML declaration, and an unknown header is never an
  accusation. This was paid for on the first live run: `statics/hoodie.jpg` holds WebP data and
  `statics/wallet.png` holds JPEG data, so both imported nothing at all and the only clue was
  "imported but no project item points at that path".
- **Settle rule:** a file must show identical size + mtime in two consecutive scans before it is
  touched, so half-written downloads are invisible.
- **Removal grace:** a recorded file is not proposed for removal until it has been missing for at
  least `removalGrace.scans` consecutive cycles AND `removalGrace.ms` of wall-clock time. The clock
  lives in the state file, so restarting the panel cannot restart - or short-circuit - it.
- **Root sanity:** if the watched folder cannot be read, or reads as empty while the mirror holds
  recorded files, every removal and bin deletion is suppressed for that cycle and the panel says why.
  An unmounted drive is the one mistake that would otherwise remove media from a healthy project.
- **Adoption is silent and is not persisted.** An item already in the project is recorded as "left
  where it is" and never re-filed or asked about. Nothing is written for it - so the count reappears
  every cycle (the panel labels it "already there, left alone"). Persisting it with an origin flag
  would only add bookkeeping; the behaviour is already the safe one.
- **Questions are remembered.** An approve / deny / "remove anyway" is stored against the path *and*
  the file's identity (size + mtime). Denying a removal stops it being asked; the same decision does
  not carry over to a different file that appears at the same path.
- **Dedupe:** the mirror builds its own path index by walking the project and reading
  `getMediaPath()` on every item (see Spike findings - the documented lookup cannot be trusted).
  A media path already in the project is never imported twice - the mirror adopts the existing
  item. Duplicates you made by hand are left alone forever.
- Only items whose media path is under `ads/` are ever managed. The rest of the project is untouched.
- A file that fails to import twice is flagged and retried only on demand (no retry loop).

## The deletion guard

Before deleting anything the mirror collects the nodeIds referenced by every sequence:

- **unused** → moved into a scratch bin, then `deleteBin()`
- **in use** → not deleted; flagged in the panel with **[Remove anyway]**
- bins the mirror *created* are removed once empty. **Adopted, pre-existing bins are never
  deleted** — only emptied of mirrored items that no longer exist on disk, so anything you filed
  there by hand cannot be destroyed.
- every removal is appended to `removals.log` with path + timestamp

## Panel

Status pill (stopped / watching / working / paused / error) · project + whether it is inside the
watched folder · last cycle timing (scan / index / plan / apply), items applied, saves, files on
disk, still settling · **Start mirror / Stop / Scan now / Preview only** and the scan interval ·
**Needs you**: every held action with what it is, why it is being asked, and a yes / no (plus
"Remove anyway" once Premiere has refused an in-use removal) · **Runs by itself**: what the next
cycle will do, first ten actions · **Gave up**: work that failed too often, with a retry button ·
**Needs a look**: conflicts, explained in one sentence each · activity log · a collapsed developer
row (self-test, project index, in-use count, forget the mirror's memory).

"Preview only" is read-only and works even when the binding rule would refuse: it is how the first
real run is checked before anything is applied.

## Build order

1. **Spike - done 01-10-2026.** The panel loads on 26.5.1, the bridge and Node work, `createBin`,
   `moveBin`, `deleteBin`, the in-use walk and the binding check all confirmed against the live
   project. Two documented APIs failed and changed the design (see Spike findings). CEP is the right
   platform - no UXP fallback needed.
2. **Host layer - built 01-10-2026, verified in Premiere the same evening.**
   `extension/jsx/binsync.jsx` (index, apply, import-then-move by media path, `changeMediaPath` /
   `refreshMedia`, the in-use guard, guarded remove and removeBin, batching, escape self-test) plus
   `extension/js/host.js`, the Node-side driver. Driven by **the real .jsx against a mock Premiere**
   that reproduces the target-bin quirk, end to end. The live session proved the parts a mock cannot:
   9/9 escape vectors agree in the real ExtendScript, 20-action batches of bin creation and import
   applied with 0 skips / 0 refusals / 0 failures, state remembered, and **placement confirmed** -
   every later dry run re-read the live project and reported 0 conflicts, which is only possible if
   each item really landed in the bin the plan named. Timings from that session: scan 45-103 ms,
   index 41-98 ms, plan 5-10 ms; 20 imports cost 1.9-3.1 s of blocked UI (that number sets the
   loop's budget). Still never exercised in a real project: rename, refresh, and the removal
   mechanism (park in `__binsync_trash` + `deleteBin`) - which is why nothing destructive runs
   unattended.
3. **Engine - done 01-10-2026.** `config`, `paths`, `protocol`, `scanner`, `planner`, `state` and a
   dry-run CLI. Built before step 2 on purpose: none of it needs Premiere. Verified against the real
   tree: 268 media files, 29 bins (7 top-level matching the folder names, 22 nested, deepest 5
   levels), 8 junk files and 7 Premiere folders skipped, 0 conflicts.
4. **Loop and panel - built 01-10-2026, and the loop verified in Premiere the same night.**
   `engine/loop.js` (the timer, with every dependency injected so it is tested with a fake clock)
   and the panel itself: Start/Stop, interval, Scan now, a read-only Preview, the approvals list,
   flagged items, conflicts and the log. `extension/js/ui.js` draws it, `extension/js/panel-host.js`
   is the app, `test/panel-contract.test.js` loads those three real files against the mock Premiere
   and a DOM stub.
   **Verified live:** 115 actions drained in 19 cycles with zero dialogs, the batch size tuning
   itself from 20 down to 10 to 5 as batches overran the 2 s budget, 113 of 115 files imported and
   placed, 0 conflicts, the mirror's memory written with a `projectKey`, and the stop path clean. The
   last 2 were the mislabeled files below - the host refused to report success for an item that never
   appeared, which is exactly what stops the state file from lying.
5. **The live project, 01-10-2026 - the run this was built for.** `B2A4_26.prproj` previewed at
   268 files on disk · 195 automatic · 170 imports · 25 bins to create · 98 already in the project ·
   0 waiting · 0 conflicts, then ran in 2m22s: 195 actions, batches tuning themselves again, the save
   firing 2m05s after the last change. **268 = 170 imported + 98 adopted, exactly.** The two rows that
   matter: `b-rolls` already held 76 items placed by hand and the mirror added only the 6 missing from
   it, and `projects/B2A4C1…/clips` was left completely alone (0 added, 16 adopted). Nothing was moved,
   nothing was renamed, nothing was deleted, and the run needed no questions.
6. Verification pass + README.

**Incident: two mislabeled files, found by the first live run.** `statics/hoodie.jpg` contains WebP
bytes and `statics/wallet.png` contains JPEG bytes. Premiere's importer is chosen by extension, so
both imports produced nothing while `importFiles` still returned success. `engine/sniff.js` now
refuses to hand such a file to Premiere at all and reports the rename instead. Both were renamed on
01-10-2026 and imported on the next scan, which is how the check earned its keep: the plan went from
268 imports to 266 until they were fixed.

**Not a prerequisite for the first run: a sandbox self-test of the removal path.** The mirror's own
scratch bin (`__binsync_trash`) sits *inside* the project, so a removal that fails leaves the item
parked and visible rather than gone - and the plan re-proposes it. So the first removal you approve
is itself the live test, which is why removals, renames and bin deletions ask instead of acting. A
sandbox would only be worth building to make removals stop asking.

## The loop's rules (step 4)

| Rule | Why |
|------|-----|
| One cycle at a time | A slow import batch must not be lapped by the next tick: both would read the same state and both decide to import the same file. |
| Budget: 20 actions or ~2 s per tick, self-tuning | 20 imports blocked Premiere's UI for up to 3.1 s. A chunk that overruns the budget halves itself (floor 5); a fast one doubles back up to the cap. |
| Additive work only, unattended | `ensureBin`, `import`, `refresh` run by themselves. `remove`, `changePath` (rename) and `removeBin` are queued as questions. |
| Answers are remembered per path AND per file identity | A denial must not be re-asked every three seconds - but a different file at the same path deserves a fresh question. |
| Removal grace: >=5 scans AND >=60 s of absence | An unmounted drive looks exactly like "every file was deleted". Two scans three seconds apart was never evidence. |
| Root sanity | If the watched folder is unreadable, or reads as empty while the mirror holds recorded files, every removal AND bin deletion is suppressed and said out loud. |
| Binding rule re-checked every cycle | Switch projects and the mirror goes quiet and drops its plan; an unsaved project has no path, so it can never be "inside" the watched folder. |
| State written immediately, project saved when idle | The state file is one small atomic write and it is the mirror's memory; `project.save()` waits until the mirror has been quiet for 2 minutes, so a run of imports produces one save instead of one per batch. |
| Stop flushes a pending save | Stopping is the last chance to save work the mirror did: the idle timer never fires again. It saves only a change this mirror made, and only to the project it made it in - re-reading the binding first, because a project switch between the change and the Stop would otherwise save a project the mirror never touched. If a change lands while that save is running, the flag is only cleared if it is still the same change, or the later change would be marked saved without being saved. **Tested, not yet watched in Premiere.** |
| In-use refusal becomes a stronger question | An approved removal that Premiere refuses because the item sits on a timeline comes back as "Remove anyway", with what that costs, rather than being retried three times and given up on. |

## Verification checklist

Tick only what has actually been watched happening in Premiere on the real folder.

| Check | State |
|---|---|
| drop file → appears | **done** - 170 files into `B2A4_26` on 01-10-2026 |
| new folder → new bin | **done** - 25 bins created in that run, nesting preserved |
| files you placed by hand → adopted, not duplicated | **done** - 98 adopted; `b-rolls` kept all 76 of its hand-placed items and gained only the 6 that were missing |
| wrong project open → refuses | **done** - binding rule re-checked every cycle, the panel says `paused` |
| `.zip` / `.prproj` / Adobe folder / partial download → ignored | **done** - 9 files and 7 folders skipped, updated live as files appeared |
| restart Premiere → zero duplicates | **done** - several restarts across both runs, always identifies by media path |
| opening a second project → memory starts fresh, no phantom conflicts | **done** - the switch from the throwaway project to `B2A4_26` adopted 98 items instead of reporting them |
| rename → follows | **not yet** - the one attempt was re-pointed by Premiere itself first (see SESSION.md) |
| delete unused → gone | **not yet** |
| delete used → flagged, not gone | **not yet** |
| replaced contents → re-linked in place | **not yet** |
| Stop inside the quiet window → saved on the spot | **tests only, not yet watched in Premiere** |
| rename a mirrored clip in the panel → conflict queue, not a fight | **not yet** |

The last five are all questions under **Needs you** when they happen, never unattended work - each
one is its own live test, and nothing is lost whichever way each is answered.

## Risks

- **CEP on a future Premiere.** CEP is proven working on 26.5.1 (panel, bridge, Node, imports), but
  Adobe has said CEP will be removed eventually. If an update kills it, the engine, planner and
  panel UI port to UXP unchanged - only the thin host layer is replaced.
- **Modal dialogs freeze ExtendScript.** Mitigated by `suppressUI`, the in-use guard, and never
  touching ignored/unknown file types.
- **Preview files.** Importing audio makes Premiere write `.cfa` / `.pek` next to the media inside
  `ads/`. Both are ignored, so there is no feedback loop.
- **Known consequence:** deleting a mirrored bin in Premiere makes the mirror rebuild it next scan.
- **Cracked build / updates.** The extension lives in AppData and survives Premiere updates; re-run
  `install.ps1` if it ever disappears. Don't auto-update Premiere mid-project.
- Scan interval 3s, configurable. Closing the panel ends the sync until reopened.

## Workspace bookkeeping

`tools/premiere-bin-sync/` is a new tool folder; the `tools/` row in CLAUDE.md gets one line added
**once the spike passes**, so the map never describes something that doesn't work.
