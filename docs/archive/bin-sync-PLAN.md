# Bin Sync v2 — any folder, many folders, any PC

The plan of record for turning **Bin Sync** (a Premiere Pro CEP panel that mirrors a folder on disk
into project bins) from a single hard-coded folder (`brands/cupidsgram/ads/`) into a
Watchtower-style tool: any number of watch folders per project, each with its own settings,
installable on a second Windows PC with no dependency on this one.

**Status: complete, 2026-11-28.** Every step is done and verified in Premiere 26.5.1, and the final
acceptance (section 12) passed on this PC. One check is left: the install on a friend's PC (section
12 item 5, and step 2's last box). This plan is archived; the living docs are `README.md`,
`SESSION.md` and `CONTEXT.md` in the tool folder.

Every decision below was settled in a design interview on 2026-11-26. **Do not re-open a locked
decision while implementing**: if one turns out to be impossible, stop and report it.

---

## Progress (update this at the end of every step)

| Step | Status | Commit | Notes |
|---|---|---|---|
| 1. Bug fixes | **done**, verified in Premiere 2026-11-26 | `9a9d6d0` | Adoption also checked for real: Forget memory → Preview `360 already in the project` → one scan → `0`. |
| 2. Self-contained + copy install | **done** except the friend's PC | `7af5bf1` | Copy install verified in Premiere (self-test 9/9 from the copy). The `-Dev` junction is installed, and Premiere opened the panel through it on 2026-11-26. Open: friend's PC with `dist\bin-sync-0.2.0.zip` (blocks nothing). |
| 3. Sidecar, memory, migration | **done**, verified in Premiere 2026-11-26 | `929ddea` | 143 tests pass (115 + 28 new; 63 were seen failing first). The panel mirrors exactly one enabled folder with `target: root`, `subfolders: nest` and a `looseFilesBin` (the migrated v1 layout) and says why for anything else. Sidecar created on first open, Preview = dry run exactly. Start on B2A4_26 was skipped by the user's choice (see the step 3 results: 10 moved files would import twice). `_binsync-test` deleted. |
| 4. Multi-folder engine | **done**, verified in Premiere 2026-11-26 | `39fc936` | 176 tests pass (143 + 33 new; 46 were seen failing first against the step-3 code). `mapping.js` holds the placement table; the loop scans and plans every enabled folder, walks the project once, merges the plans (bins first, each once) and shares one budget with a cursor; an unreadable folder is skipped, logged once, shown as `offline: <folder>` on the project line, and resumes by itself. Fixture dry run matched (3 bins, 4 imports); B2A4_26's dry run is unchanged (104 / 6 / 256). In Premiere: bins `SFX`, `SFX/Hits`, `Shoot` and 4 items; `Footage` renamed away → logged offline once, a new file in `SFX` still imported; renamed back → logged back, same node ids, no second import. |
| 5. Spikes | **done**, run in Premiere 2026-11-27 | `e2c949b` | 180 tests pass (176 + 4 new, all seen failing first). Dev-only **Run spikes** / **Clean up spikes** buttons (`js/spike2.js`, `jsx/spike2.jsx`). S1-S8 pass; S9 takes its fallback (labels go in their own batch after the import, which is what step 7's `setLabel` actions already do). No locked decision changes. Results, with exact values, in section 14.2. S2's on-screen column is checked in step 7. |
| 6. Folders UI, auto-start, unwatch | **done**, verified in Premiere 2026-11-27 | `639e8df` | 201 tests pass (180 + 21 new, all seen failing first). In Premiere (`C:\Temp\binsync-bench`, real clips): `footage` added by + Add, `stills` by drag-drop, Watch this project's folder refused as overlapping; label and subfolder edits each landed in the sidecar (the other settings share that write path and are covered by tests only); Start → 8 items in `footage`, `footage/gifts`, `stills`, `stills/couple`. Reopen → "starting by itself", no Preview prompt; a new `bench2` with the sidecar copied → Preview of 8 files, nothing imported. Stop watching `footage` → Remove took 3 clips and `gifts`, kept `dancing.mp4` (on a timeline) with Remove anyway, and kept `footage` because it held a hand-made bin and a sequence; Remove anyway then removed the clip, **and Premiere took it out of the sequence too**. Fixed after the run: adding a folder before Start now runs the Preview again (it had covered only the first folder), and both Remove anyway buttons now say "(also takes it out of sequences)". New: `engine/unwatch.js`, `watchconfig.updateFolder` / `removeFolder` / `corruptAside`, the **Watch folders** card (rows, inline editor, + Add, drag-drop, Watch this project's folder), the supervisor (2 s poll), D15 and the unwatch question under **Needs you**. Choice made here: **Scan now** also counts as your go-ahead for the open project in this session (it applies work, like Start), but only Start records `lastStartedAt`. Carry forward to step 9: changing a folder's target leaves a `removeBin` question for the old mirror bins (the host refuses it while they hold items). |
| 7. Labels, Import Date, notifications, image sequences | **done**, verified in Premiere 2026-11-27 | `b38edb2` | 231 tests pass (201 + 30 new, all seen failing first). In Premiere (`C:\Temp\binsync-bench`, 5 real jpgs, `label: 4`, `imageSequences: true`): 5 items and the `stills` bin at label 4 (read back from Export index), each with an Import Date shown in the Project panel, and one `Bin Sync: 5 imported into stills` line in Window > Events. 60 PNG frames written 1 per 0.5 s → nothing imported while they arrived, then 13 s after the last frame **one** clip `frame_001.png` (60 frames) in `stills/render`. Frames 61-90 added → one question in Needs you; yes → the same clip re-read at 90 frames (memory `importedFrames: 90`, answer forgotten). Label changed to 7 → all 6 items and both bins at 7 in one cycle (8 actions), no question. How it was built, where it differs from the task list: labels are set by `setLabel` on the cycle **after** the import (S9's fallback), never inside the import; only bins the mirror created are labelled; the Import Date field is added inside the import verb, once per project per session, so there is no separate `ensureImportDateField` verb; a sequence is keyed by `folder/prefix#ext` and only stills (png, jpg, jpeg, tif, tiff, psd) form one; Stop watching → Remove does not remove sequences; a sequence whose clip was deleted in the project is left alone. Fixed after the run: a sequence import now counts in the project's `imports` counter. |
| 8. Watcher + safety scan | **done**, verified in Premiere 2026-11-27 | `73fbeef` | 251 tests pass (231 + 20 new, all seen failing first except the re-point test, written after its fix). Each cycle is counted by what started it (`stats.cyclesBy`, shown as `checks N: …` on the numbers line), a change-started cycle logs `Change in <folder> - looking now.`, and the Events line is copied into the log, so the Premiere checks can be read from the log. New: `engine/watcher.js` (recursive `fs.watch`, filtered before a 750 ms debounce, reports at least every 5× debounce during a non-stop write, closes itself and reports once on `error` or an unasked `close`). The loop arms one watcher per readable folder while running (closed on Stop, offline, unbound; re-armed on a new path), runs a cycle at once on a change, or exactly one follow-up if a cycle is running. Where it differs from the task list: the "look again soon" re-check is decided by the cycle itself, not scheduled by the watcher: after `settleMs` while anything is unsettled, budget work is left over, or a sequence waits for quiet; after `watchFallbackPollMs` (5 s) while a watcher is broken (re-armed after one safety interval); otherwise `safetyScanMs` (60 s). The dropdown is now "safety scan 30s / 60s / 5 min". `scanIntervalMs` is gone from `config.js`. |
| 9. Re-file, bin renames and deletions | **done**, verified in Premiere 2026-11-28 | `e549a45` | 273 tests pass (251 + 22 new; 20 seen failing first: 12 planner, 2 mapping, 3 memory, and the 4 panel tests against the step 8 panel files. The ambiguous-rename planner test passed from the start, because it asks for what the code already did. The host-driver end-to-end test was written after the code. The 22nd came out of the Premiere checks: the pause line showed the code `bin-deleted`; it now reads "its bin was deleted in the project".) Premiere checks on the bench: rename `binsync-bench` → `bench renamed` followed (log `Following your rename`), a new file landed in it, no second bin made; nest → flatten asked "Re-file 1 item", No kept the old clip in `shots`, a new `shots/` clip landed in `bench renamed`, and the old `shots` bin was not offered for deletion; deleting `bench renamed` paused the folder within one check, nothing came back, and Recreate brought all 5 clips back under `bench renamed` (the rename is kept). How it was built, where it differs from the task list: the re-file answer is an ordinary question under **Needs you** (`approvals.refile`, fingerprint = the revision), not `pending.refile`; after a yes the moves run over as many cycles as the budget needs, and the revision is settled when nothing is left to move (or at once on a no). A rename is followed in `mapping.followRename` (aliases keyed by the name the mapping produces, plus `binsCreated` and every record renamed). A deleted bin plans nothing for that folder; the panel pauses it in the sidecar (`pausedReason: "bin-deleted"`), keeps what went with it in the new memory field `deletedBins`, and the **row** (not Needs you) offers Recreate / Stop watching. A vanished bin with no recorded items in it is neither: it is rebuilt when a file needs it, as before. Also fixed (step 6 carry-forward): a mirror bin still holding the mirror's own items whose files are on disk is no longer proposed for deletion. Still open: a file that opens like a valid file but is broken further in still makes `importFiles` show a modal "File Import Failure" dialog **despite `suppressUI`**, and the cycle blocks until someone clicks OK (14.3; junk under a media name no longer reaches Premiere, 14.5). |
| Final acceptance (section 12) | **done** except the friend's PC, 2026-11-28 | `5df42e7`, `46fa49a`, `81fee5a`, `8ac9960`, `ff12331` | 286 tests pass. B2A4_26's Preview turned up 10 files moved on disk whose old items were offline; they would have imported twice, so the mirror now asks "Moved: point the item at the new place?" (`5df42e7`), and all 10 re-pointed in Premiere. A project in `C:\Temp` with two folders outside `ads/`, a deleted file (Remove and Keep it), and an offline folder all behaved. Three fixes came out of the run (`8ac9960`): the cycle line counts re-pointed and removed items, a question's buttons switch off after one click, and a bin holding a kept item is not offered for deletion. Results under each item in section 12. |

**State of this PC at the end (2026-11-28):**
- Branch `bin-sync-v2` in the workspace repo, one commit per step (see the table), not pushed or
  merged. `.obsidian/workspace.json` and `TODO.md` are the user's unrelated changes: never stage them.
- Installed panel = **junction** (`install.ps1 -Dev`) to `TOOL\extension`, so edits are live after a
  Premiere restart. `dist\bin-sync-0.2.0.zip` was rebuilt from `8ac9960` for the friend's PC.
- Memory lives in `%LOCALAPPDATA%\PremiereBinSync\projects\<key>.json`, the panel log in
  `PremiereBinSync\logs\panel-YYYY-MM-DD.log`; the v1 `state.json` is retired to
  `state.v1-retired.json`.
- B2A4_26 is mirrored and starts by itself when opened (360 files tracked). A backup taken before
  the acceptance run is in `PremiereBinSync\backups\B2A4_26-before-acceptance-2026-11-28.prproj`.
- The bench project `C:\Temp\binsync-bench` is kept for checks; the acceptance project
  `C:\Temp\binsync-accept` was deleted by the user. Test media must be **real** media: a
  filler-byte file with a media extension triggers Premiere's modal import-failure dialog.
- The step 5 spike buttons (**Run spikes** / **Clean up spikes**) stay in the developer row: dev
  only, throwaway projects only.
- Tests: `node --test test/*.test.js` from `TOOL\` → **286 pass**. If the suite ever hangs, run it
  with `--test-timeout=15000`: a failing panel test can leave a promise pending and keep node alive.
  A panel test that presses Start must press Stop before it ends, or the mirror keeps node alive.
- Lessons: the panel reads its memory only when it opens, so editing a memory file with the panel
  open proves nothing (use the developer **Forget the mirror's memory** button). Use the Edit tool,
  not shell `sed`/heredocs, for strings containing backslashes.

---

## 0. Read this first (for the implementing agent)

### Where the code is

| What | Path |
|---|---|
| Tool repo folder | `C:\Users\rexon\Creative Strategy\creative-strategy-workspace\tools\premiere-bin-sync` (below: `TOOL\`) |
| Git repository root | `C:\Users\rexon\Creative Strategy\creative-strategy-workspace` |
| Installed panel | `%APPDATA%\Adobe\CEP\extensions\com.rishabh.binsync`: a **copy** (`install.cmd`) or, for development, a **junction** to `TOOL\extension` (`install.ps1 -Dev`) |
| Mirror memory | `%LOCALAPPDATA%\PremiereBinSync\projects\<key>.json`, one per project (since step 3; the v1 `state.json` is retired) |
| Facts and rules from v1 | Section 14 of this plan (verified facts, API findings, incidents, host contract, sync rules): read it before starting. Terms: `TOOL\CONTEXT.md`. Decisions: `TOOL\docs\adr\`. |
| Runbook | `TOOL\SESSION.md` |
| Tests | `node --test test/*.test.js`, run from `TOOL\` (112 at the start of v2, 115 after step 2) |
| Engine | `TOOL\extension\engine\` since step 2 (was `TOOL\engine\`) |
| This plan | `TOOL\docs\archive\bin-sync-PLAN.md` (archived when complete) |

### What the current code does (one paragraph)

`engine/scanner.js` reads the folder (size + mtime + a 16-byte content sniff per media file).
`engine/planner.js` is a pure function: snapshot + previous snapshot + project index + state go in,
and ordered actions come out (`ensureBin`, `import`, `refresh`, `changePath`, `remove`,
`removeBin`), plus conflicts, flagged items and mismatched files. `engine/loop.js` runs one cycle
at a time on a timer with a work budget, holds destructive actions for approval, and saves the
project after it has been quiet. `extension/js/host.js` turns actions into tab-separated wire lines
and sends them to `extension/jsx/binsync.jsx` (ES3 ExtendScript) through `evalScript`.
`extension/js/panel-host.js` wires it all to the panel UI (`ui.js`, `index.html`).

### Hard rules while implementing

1. **No implementation outside the step you are on.** Steps are ordered so each one can be verified
   alone. Finish a step's verification before starting the next.
2. **Test first.** For every behaviour change, write the failing test, watch it fail, then make it
   pass. The full suite must stay green at the end of every step.
3. **ExtendScript is ES3 and ASCII-only.** No `let`/`const`, arrow functions, template literals,
   `JSON`, `Object.keys` or `Array.prototype.forEach` in `.jsx`. Non-ASCII characters in a `.jsx`
   file surface as a bare `EvalScript error.` with no line number.
4. **Never trust a Premiere scripting API that has not been tested on this machine.** `importFiles`
   ignored its target bin in the 01-10-2026 spike (and honoured it in step 5's runs, so it cannot be
   relied on either way), and `findItemsMatchingMediaPath` returns unrelated items (see section 14.2). Every new API in this plan went through a spike (step 5) before engine code
   depends on it.
5. **The live project `B2A4_26.prproj` is not a test bench.** Run every Premiere check in the
   throwaway project ("Test bench" below) first. Run Preview before Start on any project the
   mirror has not seen.
6. **Only items whose media path is under a watch folder are ever touched.** Pathless items
   (captions, subtitle presets, sequences) stay invisible. This rule exists because a pathless
   subtitle preset was deleted during the v3 spike and could not be recovered.
7. **Git:** work on a branch `bin-sync-v2` in the workspace repo, one commit per step. Do not stage
   the unrelated changes already in the working tree (`.obsidian/workspace.json`, `TODO.md`). Do
   not push unless asked.
8. **Premiere checks:** a step's "In Premiere" checks need Premiere running. If you can drive
   Premiere yourself (computer-use), do so. Otherwise, write the exact steps for the user and read
   the evidence afterwards from the panel log file (step 3 adds it; before that, ask the user to
   paste the panel log). A Premiere check only counts as passed when its expected log lines or
   file contents have actually been seen.

### Test bench (used by every "In Premiere" check)

| Name | Setup |
|---|---|
| **Throwaway project, inside `ads/`** (steps 1–3) | `brands\cupidsgram\ads\_binsync-test\binsync-test.prproj`: a new empty project saved there. Delete its `_binsync-test` folder afterwards. The mirror will also pick up all of `ads/` in this project, which is expected: it is a copy of the live situation with nothing to lose. |
| **Throwaway project, anywhere** (step 4 on) | `C:\Temp\binsync-bench\bench.prproj`, plus the fixture folder `C:\Temp\binsync-fixture\` described in step 4. |
| **Spike project** (step 5) | Ran in the step 4 fixture project `C:\Temp\binsync-fixture\fixture.prproj` (throwaway, mirror stopped by the panel reload); every probe stays inside `__binsync_spike`. |

Steps are numbered 1–9. They live in sections 3–11.

---

## 1. Locked decisions

| # | Decision | Choice |
|---|---|---|
| D1 | Audience | You and one friend, **each on their own Windows PC with separate projects and media**. Nothing is shared between machines. No signing, licensing or macOS. |
| D2 | Folder model | **Several watch folders per project**, added by the user. |
| D3 | Overlap | Watch folders **may not overlap** (none may sit inside another). To treat a subfolder differently, add it as its own watch folder and exclude it from the parent with an ignore rule. |
| D4 | Settings scope | **Per watch folder only.** No per-subfolder overrides or inheritance tree. |
| D5 | Per-folder settings | Subfolders `nest` / `flatten` / `ignore`; target bin; colour label; image sequences on/off; own allowed file types and ignored-folder patterns, on top of global defaults. |
| D6 | Target bin | Default: a **wrapper bin** named after the folder at the project root. Options: **project root**, or **any existing bin**. |
| D7 | Config home | **Sidecar file next to the project**: `<ProjectName>.binsync.json` beside `<ProjectName>.prproj`. A project must be saved before it can have watch folders. |
| D8 | Path style | **Auto**: relative to the project's folder when the watch folder is inside it, absolute otherwise. |
| D9 | Mirror memory | **One memory file per project**: `%LOCALAPPDATA%\PremiereBinSync\projects\<key>.json`. Switching projects never erases anything. |
| D10 | Safety model | **Unchanged**: imports and refreshes run on their own. Renames, removals and bin deletions wait under **Needs you**. |
| D11 | Unwatch | Removing a watch folder **asks** whether to also remove the items and mirror-created bins it brought in (the in-use guard still applies). |
| D12 | Settings change after import | A **colour change applies at once**. A change that would **move** items (subfolder mode, target) becomes a **"Re-file N items?"** question. Answering no means only new files follow the new setting. |
| D13 | Bin edits in Premiere | **Follow renames** of mirror bins. If a mirror bin is **deleted**, that watch folder **pauses** and asks "Recreate / Stop watching". It never rebuilds silently. |
| D14 | Image sequences | Imported only after the run has been **quiet for ~10 s**. If frames are added later, a **question** offers to re-import the longer range. |
| D15 | Start | **Auto-start** for projects the mirror has run on before. For a project it has never run on, it runs **Preview automatically** and waits for Start. |
| D16 | First run in a project | **Add button + drag-drop**, plus a **"Watch this project's folder"** shortcut. |
| D17 | Extras | **Import Date** metadata column and **Premiere Events-panel notifications**. Keyboard shortcuts / Stream Deck are **out of scope**. Jumper is out of scope. |
| D18 | Change detection | **`fs.watch` (recursive)** for reacting within about a second, plus a **full safety rescan every 60 s**. |
| D19 | Install | **Self-contained extension folder** (engine inside it) and an `install.cmd` that **copies** it. A `-Dev` switch keeps today's junction for development on your PC. |
| D20 | Migration | A project saved inside `ads/` with no sidecar gets one **automatically**: watch `ads/`, target **project root**, today's settings. After that the hard-coded `ads/` path is deleted from the code. |
| D21 | Bugs first | The two bugs from the review (section 3) are fixed **before** any redesign work. |

### Out of scope (do not build)

Keyboard shortcuts, Stream Deck, a localhost HTTP endpoint, Jumper, macOS, `.zxp` signing,
licensing, After Effects, Premiere Productions or Team Projects, two-way sync (project → disk),
transcoding, timeline editing, per-subfolder overrides.

---

## 2. Target design

### 2.1 Files and formats

#### Sidecar: `<ProjectName>.binsync.json` (next to the `.prproj`)

The user's intent for this project. It changes only when settings are edited, never every cycle.

```json
{
  "binsync": 1,
  "autoStart": true,
  "folders": [
    {
      "id": "f-7c2e91",
      "path": "media/SFX",
      "pathMode": "relative",
      "enabled": true,
      "target": { "kind": "wrapper", "binName": "SFX" },
      "subfolders": "nest",
      "looseFilesBin": null,
      "label": 3,
      "imageSequences": true,
      "allowedExtensions": null,
      "ignoreFolders": ["/_AME/", "untitled folder"],
      "revision": 1
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `id` | Stable random id, created when the folder is added. **Memory is keyed by this, not by the path**, so re-pointing a moved folder keeps its records. |
| `path` + `pathMode` | `relative` (to the `.prproj`'s folder, forward slashes) or `absolute`. Set automatically when the folder is added (D8) and recomputed when it is re-pointed. |
| `enabled` | `false` = paused by the user or by a deleted bin (D13). |
| `target.kind` | `wrapper` (top-level bin `binName`), `root` (subfolders become top-level bins), or `bin` (`target.binPath`, an existing bin path such as `Footage/Day 1`). |
| `subfolders` | `nest` (today's behaviour), `flatten` (every file goes into the target bin), `ignore` (only files directly in the folder). |
| `looseFilesBin` | Only for `target.kind = "root"`: the bin for files sitting directly in the watch folder. Migration sets this to `"ads"` (today's `rootBinName`). `null` with `root` means loose files go to the project root. |
| `label` | `null` or a Premiere colour-label index `0–15`. Applied to the target bin(s) and to every item imported into them. |
| `imageSequences` | Detect numbered stills and import them as one clip (D14). |
| `allowedExtensions` | `null` = use the global defaults. Otherwise a full replacement list such as `[".wav", ".mp3"]`. |
| `ignoreFolders` | Added to the global ignore list. Plain strings match folder names case-insensitively. `/.../` strings are case-insensitive regexes. |
| `revision` | Goes up by one on every settings change that affects placement. The re-file question (D12) is asked once per revision. |

Validation rules, enforced in `engine/watchconfig.js` and tested:
- Unknown `binsync` version → read-only. The panel says "made by a newer Bin Sync" and touches nothing.
- Two folders whose resolved paths overlap (equal, or one inside the other: the `isUnder` rule with
  the separator guard) → the **later** one is rejected when added. A sidecar that already contains
  an overlap pauses both folders with a message.
- Two folders whose targets resolve to the same bin → rejected when added.
- A broken JSON file is never overwritten. It is renamed `.corrupt-<ts>.json` and the panel reports
  it, the same as `state.js` does today.
- Writes are atomic (temp file + rename).

#### Global settings: `%LOCALAPPDATA%\PremiereBinSync\settings.json`

The machine's defaults: `mediaExtensions`, `ignoredExtensions`, `ignoredSuffixes`,
`ignoredFolderPrefixes` (`adobe `), `safetyScanMs` (60000), `watchDebounceMs` (750),
`sequenceQuietMs` (10000), `sequenceMinFrames` (3), `settleMs`, `batchSize`, `loop` budget,
`removalGrace`. Missing file → built-in defaults from `config.js`. **No folder path ever lives in
code or in this file.**

#### Memory: `%LOCALAPPDATA%\PremiereBinSync\projects\<key>.json`

`<key>` = the first 16 hex characters of SHA-1 of the normalized project path
(`paths.normalizeForCompare`). The file stores `projectPath` in clear text for humans and checks it
on load: a mismatch (hash collision) is treated as a different project.

```json
{
  "version": 2,
  "projectPath": "c:/.../b2a4_26.prproj",
  "lastStartedAt": 0,
  "folders": {
    "f-7c2e91": {
      "files": {}, "binsCreated": [], "binAliases": {}, "failures": {}, "retryRequested": {},
      "absent": {}, "approvals": {}, "sequences": {}, "appliedRevision": 1
    }
  },
  "pending": { "unwatch": {}, "refile": {} },
  "counters": {}
}
```

The per-folder blocks keep today's `state.js` meanings (`files`, `binsCreated`, `failures`,
`retryRequested`, `absent`, `approvals`). New:
- `binAliases`: `{ "<bin path the mirror created>": "<bin path it is called now>" }` (D13 renames).
- `sequences`: `{ "<rel of first frame>": { frames, lastFrameRel, quietSince, importedFrames } }` (D14).
- `appliedRevision`: the sidecar revision whose placement the existing items follow (D12).
- `pending.unwatch[folderId]` / `pending.refile[folderId]`: questions waiting for an answer.

The old `state.json` is **not migrated**: it currently holds no files (its `projectKey` points at a
Downloads project). On first v2 start it is renamed `state.v1-retired.json`, and every project
re-adopts its items in place.

### 2.2 Engine shape

The current engine handles one root. v2 keeps the planner's per-folder logic and runs it **once per
watch folder**. This is safe *because* folders cannot overlap (D3): no file belongs to two folders.

```
sidecar ─► watchconfig.resolve(projectDir)  ─► [ resolved folder ]*
                                                   │ (abs path, rules, mapping)
watcher/scanner ─► snapshot per folder ────────────┤
Premiere index (one walk per cycle) ───────────────┤
memory.folders[id] ────────────────────────────────┤
                                                   ▼
                       planner.plan(folder, …) per folder  ─► merge ─► loop ─► host
```

New and changed modules (all under `extension/engine/` after step 2):

| Module | Status | Responsibility |
|---|---|---|
| `config.js` | changed | Built-in global defaults only. `DEFAULT_WATCHED_ROOT` removed (step 4). Loads and merges `settings.json`. |
| `watchconfig.js` | **new** | Sidecar read/validate/write, path resolution (D8), overlap and target checks, per-folder rule merging (global + folder). |
| `mapping.js` | **new** | `binPathFor(folder, rel)`: target × subfolder mode × `looseFilesBin` → bin path. Applies `binAliases`. Pure function, heavily tested. Replaces `paths.binPathForRel` as the planner's source of truth. |
| `scanner.js` | changed | Takes a resolved folder (root + rules), not the global config. Honours `subfolders: ignore` and the regex ignore rules. |
| `sequences.js` | **new** | Groups numbered stills into runs and decides quiet / growing / ready (D14). Pure, given a snapshot plus the previous sequence memory. |
| `watcher.js` | **new** | `fs.watch(root, {recursive:true})` per folder → debounced "folder dirty" events. Any watcher error marks the folder for a full rescan. Always backed by the 60 s safety scan. |
| `planner.js` | changed | Per folder; uses `mapping.binPathFor`; emits `move` (re-file), `setLabel`, `importSequence`, and the bin-rename/deleted checks. |
| `state.js` → `memory.js` | changed | Per-project file (D9), per-folder blocks, unchanged atomic-write and corruption handling. `ensureProject` is deleted: there is nothing left to wipe. |
| `loop.js` | changed | Iterates the folders in one cycle under one shared work budget. Triggered by the watcher **or** the safety timer, never more than one cycle at a time (existing rule). |
| `protocol.js` | changed | New verbs (2.3). |

### 2.3 Host contract additions (`binsync.jsx`), all spike-gated (step 5)

| Verb | Fields | Result payload | Notes |
|---|---|---|---|
| `import` | + `label`, + `importDate` flag | nodeId | After moveBin: set the label and write Import Date if requested. |
| `importSequence` | firstFramePath, bin fields, label | nodeId | `importFiles([first], true, bin, true)` (4th argument = numbered stills), then the same lookup by media path + moveBin. |
| `setLabel` | mediaPath **or** bin fields, index | nodeId / binPath | Uses `setColorLabel`. |
| `move` | (exists, unused today) | nodeId | Used by re-file (D12) and unwatch-cleanup. |
| `notify` | message | `ok` | `app.setSDKEventMessage(message, "info")`. |
| `ensureImportDateField` | none | `ok` | Adds the "Import Date" field to the project metadata schema once per session. |

`index()` gains one field per item: its colour label (so the planner can see a label that is
missing or out of date).

### 2.4 Panel (UI) shape

```
┌ Bin Sync ─────────────────────────── [watching] ┐
│ project: MyEdit · 3 watch folders                │
│ [Start] [Stop] [Scan now] [Preview]              │
├ Watch folders ───────────────────── [+ Add] ─────┤
│ ● SFX        media/SFX   → bin SFX   nest  ■green│
│ ● Footage    D:/Shoot    → root      flatten     │
│ ⏸ Music      (bin deleted — Recreate | Stop)     │
│   drop folders here · [Watch this project's folder]
├ Needs you (2) ─────────────────────────────────── ┤
├ Runs by itself ───────────────────────────────── ┤
├ Log ──────────────────────────────────────────── ┤
```

- **Folder row:** status dot (watching / paused / offline / error), name, path, target summary,
  subfolder mode, label swatch. Clicking the row opens an inline editor for all D5 fields and a
  **Remove** button (→ D11 question). Edits are written to the sidecar immediately.
- **Add:** `window.cep.fs.showOpenDialogEx(false, true, ...)` folder picker. **Drag-drop:** an
  HTML5 `drop` on the panel, reading `dataTransfer.files[i].path` (spike S7). Each added folder is
  validated (D3, D6) before it is saved.
- **Unsaved project:** the folder section shows "Save the project first: watch folders are saved
  next to the .prproj". Add is disabled.
- **Supervisor:** a light poll (`ping` every 2 s) runs even while the mirror is stopped. It detects
  a project change, loads that project's sidecar and memory, applies D15 (auto-start or Preview),
  and redraws. This replaces the binding rule: **the mirror runs for whichever project is open, if
  that project has enabled watch folders.**
- All text that comes from disk is still inserted with `textContent` (current `ui.js` rule).

---

## 3. Step 1 — Fix the two known bugs (on the current design)

**Goal:** the existing single-folder mirror is correct before anything is redesigned.

### Bug A: adopted files are never recorded
`extension/js/panel-host.js` `remember()` (line ~187) calls `state.applyPlanResult` with
`observations: []`, throwing away the planner's adoptions. Adopted items are therefore re-adopted
every cycle and never tracked, so they get no refresh, rename or removal handling. Mismatched files
are also dropped, so stale failure records for them never clear. `test/host-driver.test.js:323`
copies the same mistake, which is why no test caught it.

Fix:
- Pass `plan.observations` and `plan.mismatched` through.
- Save state when `applied.observations > 0`, even if no action ran.
- **Do not** mark the project dirty for observations (adoption does not change the project). Only
  `applied.actions` sets `dirtySince`.

### Bug B: opening a project outside `ads/` wipes the memory
`checkBinding()` calls `state.ensureProject` **before** testing `inside`, so opening any project
anywhere resets `files`, `binsCreated` and `approvals`. Proven on this PC: `state.json` has
`projectKey` = a Downloads project and 0 files, after 649 imports.
Fix: call `ensureProject` only when `inside` is true. (Step 3 deletes `ensureProject` entirely;
this is the minimal fix for the meantime.)

### Tests to write first (they must fail before the fix)
1. `test/panel-contract.test.js`: run the real panel files against the fake Premiere with a
   fixture project that already contains one item under the watched root. After one cycle,
   `state.json` on disk has that file in `files` with the item's bin.
2. Same fixture: after a second cycle, the plan reports `adopts: 0` (the file is now tracked, not
   re-adopted).
3. Same fixture: change the file's size on disk → the next plan contains a `refresh` for it. This
   proves adopted files are now managed.
4. `test/host-driver.test.js`: fix line 323 to pass the real observations, and assert the
   adoption is recorded.
5. `test/panel-contract.test.js`: bind to project A (inside the root, 1 tracked file), then
   `ping` reports project B **outside** the root → state still holds A's file, and a
   `state.json` read from disk still holds it.

### Verification
- [x] `node --test test/*.test.js`: all pass (112 + the new ones), and the new tests were seen
      failing before the fix (paste both runs into the step's commit message body, counts only).
- [x] In Premiere (throwaway project inside `ads/`): press Preview and note its
      `imports` and `already in the project` numbers. Start, wait until the plan is empty, Stop.
      Check that the `files` count in `%LOCALAPPDATA%\PremiereBinSync\state.json` equals imports +
      already in the project, and that a second Preview now reports `0 already in the project`
      (they are tracked now, not re-adopted).
- [x] In Premiere: open any project outside `ads/` for 10 s, then reopen the throwaway project. The
      `files` count in `state.json` is unchanged, and the panel log does **not** say "A different
      project is open".

---

## 4. Step 2 — Self-contained extension and copy-install

**Goal:** the panel runs on a PC that has never seen your repo.

Tasks:
1. Move `TOOL\engine\` → `TOOL\extension\engine\` (`git mv`, so history is kept).
2. `panel-host.js`: delete `resolveToolDir` and the junction reasoning, and load modules from
   `path.join(extDir, "engine", ...)`. `host.js` requires `../engine/protocol` (path updated).
3. Update every test `require` path, `test/helpers/fake-premiere.js` `JSX_PATH`, and
   `README.md`'s layout section. **Rewrite** `test/tool-path.test.js` to prove the new rule: with
   the extension folder copied (not junctioned) into a temp dir, the engine resolves from inside it.
4. `install.ps1`:
   - Default mode **copies** `extension\` to `%APPDATA%\Adobe\CEP\extensions\com.rishabh.binsync`
     with `robocopy /MIR`. It excludes nothing that the panel needs and includes nothing outside
     `extension\`.
   - If the target is an existing junction, remove it with `cmd /c rmdir` (never
     `Remove-Item -Recurse` on a junction). If the target is an existing **real** folder, replace it
     only when it contains `CSXS\manifest.xml` with bundle id `com.rishabh.binsync`, otherwise
     refuse.
   - `-Dev` switch: today's junction behaviour, for your own PC.
   - Keep `PlayerDebugMode=1` for CSXS.9–15, and `-Uninstall` / `-ClearDebugFlags`.
   - Fix the stale last line ("Run the buttons in order: 0, 1, 2, 5, 3, 4").
   - Verify step: manifest readable, `engine\protocol.js` readable, `jsx\binsync.jsx` readable, and
     the debug flag reads back.
5. `install.cmd` stays a one-line wrapper. Add `make-package.ps1`, which zips `extension\` +
   `install.cmd` + `install.ps1` + a short `INSTALL.txt` into `dist\bin-sync-<version>.zip` for
   your friend. Add `dist/` to `.gitignore`.
6. Bump `ExtensionBundleVersion` / `Extension Version` in `manifest.xml` to `0.2.0`.

### Verification
- [x] `node --test test/*.test.js` passes, run from `TOOL\`.
- [x] `grep -rn "resolveToolDir\|\.\./\.\./engine" extension test` returns nothing (the only hits are `tool-path.test.js` asserting their absence).
- [x] Simulated foreign PC: run `install.ps1` with `$env:APPDATA` pointed at a temp folder (add an
      `-Target` parameter for this, used only by tests) → the target is a **real folder** (check
      `(Get-Item ...).LinkType` is empty), it contains `engine\protocol.js`, and running
      `node -e "require('<target>/engine/planner.js')"` succeeds.
- [x] `make-package.ps1` produces a zip. Expand it into a temp folder and confirm it contains no
      `test\`, no `.git`, no `state.json` and no path containing `rexon`
      (`Select-String -Path <expanded>\* -Pattern rexon -Recurse` → no hits, once step 4 has removed
      the hard-coded root; until then the only allowed hit is `config.js`).
- [x] In Premiere on this PC: `install.ps1` (copy mode), restart Premiere, open the panel. The log
      shows `Bridge ready` and `Escape self-test: 9 vectors agree`, with no `engine folder is not
      reachable`.
- [x] Then `install.ps1 -Dev` restores the junction and the panel still starts. 2026-11-28 11:00:
      the AppData entry is a junction to `extension\`, "Escape self-test: 9 vectors agree".
- [ ] Friend's PC (user-run, when available): unzip, `install.cmd`, restart Premiere, the panel
      opens and the self-test passes. Record the result in the step's commit or in `SESSION.md`.

---

## 5. Step 3 — Per-project memory, sidecar, and the `ads/` migration

**Goal:** settings live in the sidecar, memory lives per project, and the existing `ads/`
projects behave exactly as before while already running on the new storage. The planner still
handles one folder in this step.

Tasks:
1. `watchconfig.js`: read / validate / atomic-write / resolve, exactly as specified in 2.1. The
   sidecar path is the `.prproj` path with `.prproj` replaced by `.binsync.json`.
2. `memory.js` (rename of `state.js`, history kept): per-project file and per-folder blocks (2.1).
   On first load, retire `state.json` to `state.v1-retired.json`. Delete `ensureProject`.
3. Migration (D20), in `watchconfig.js`:
   `migrateIfNeeded(projectPath, legacyRoot)` creates the sidecar **only** when there is none,
   the project path is under `legacyRoot` (`brands/cupidsgram/ads`), and the project is saved.
   Contents: one folder, `path` = `ads/` (relative or absolute per D8: the `.prproj` lives *inside*
   `ads/`, so the folder is an ancestor of the project. Store it **absolute**, because a relative
   `../..` path to an ancestor is fragile), `target: root`, `looseFilesBin: "ads"`,
   `subfolders: nest`, `label: null`, `imageSequences: false` (today's behaviour, no surprises),
   `allowedExtensions: null`. Log one line: `Created MyEdit.binsync.json from the old ads/ setup`.
   `legacyRoot` is passed in by `panel-host.js` from a single constant `LEGACY_ADS_ROOT`, which is
   the **only** place that path may remain after step 4.
4. `panel-host.js`: replace `config.watchedRoot` with "the single enabled folder of the open
   project's sidecar". The binding rule becomes "the open project has a sidecar with one enabled
   folder". (Multi-folder comes in step 4.)
5. Add the panel log file: every `log()` line is also appended to
   `%LOCALAPPDATA%\PremiereBinSync\logs\panel-YYYY-MM-DD.log` (a plain-text line with a timestamp).
   This is the evidence channel for every Premiere check from here on.
6. Add **Export index** to the developer row: writes the current project index to
   `%LOCALAPPDATA%\PremiereBinSync\index-<key>.tsv` (the wire format `host.index()` already
   parses). Extend `dryrun.js` with `--project <prproj>` (reads the sidecar and memory) and
   `--index <tsv>` (uses the real project index instead of an empty one). This gives an offline,
   exact Preview of a real project.

### Tests to write first
- `watchconfig.test.js`: round-trip; unknown version → read-only; corrupt file → moved aside, never
  overwritten; relative/absolute resolution from a project dir; overlap rejection (equal, child,
  parent, and the `C:/ads` vs `C:/ads-old` separator case); duplicate target rejection.
- `memory.test.js` (from `state.test.js`): two projects keep separate files; loading project A,
  then B, then A again returns A's files intact; a key collision with a different `projectPath`
  starts empty; `state.json` is renamed exactly once.
- Migration: inside `ads/` without sidecar → sidecar created with the exact contents above; with
  a sidecar → untouched; outside `ads/` → nothing; unsaved project → nothing.
- `panel-contract.test.js`: the fixture project with a sidecar mirrors as before; a project with no
  sidecar does nothing, and the log says why.

### Verification
Results of 26-11-2026 (evidence: `logs\panel-2026-11-26.log`). The sidecar was created with the
task-3 contents, and Preview and the dry run against the exported index agreed exactly: 360 files,
104 imports, 6 bins to create, 256 adopted, 0 moves, 0 removals. Of the 104 imports, 94 are
genuinely new (the new `B3A1C2` project folder and new `pixar refs` files, which is why the 6 bins
are needed). The other 10 are files moved on disk from `references/pixar refs/` into
`references/pixar refs/extra/`. The project still holds their old, now offline, items, and with no
memory for this project nothing links the old path to the new one, so Start would import them a
second time. That is a known gap, not a step-3 regression: v1 had no memory for B2A4_26 either.
Recognising a moved file from an offline item (same name and size) belongs to the rename work, not
to this step. Start was not pressed. The three project switches logged no memory reset; no memory
file has been written yet, because nothing has been applied.

- [x] All tests pass.
- [x] Offline exactness: in Premiere, open `B2A4_26.prproj` **with the mirror stopped**, use
      Export index, then run
      `node extension/engine/dryrun.js --project "<B2A4_26.prproj>" --index "<tsv>"`. Expected:
      `imports` = the number of media files in `ads/` that are genuinely not in the project (0 if
      nothing new was added since 01-10-2026), `bins to create: 0`, everything else adopted, and no
      `move` actions.
- [x] (Start skipped, user's choice) In Premiere, `B2A4_26.prproj`: the panel creates `B2A4_26.binsync.json` next to it (check
      the file contents against task 3). Preview matches the dry run's numbers exactly. Start runs
      without importing duplicates.
- [x] (no reset logged; no memory file yet to count) In Premiere: switch to an unrelated project and back three times. The memory file for
      B2A4_26 keeps its file count each time (read `projects\<key>.json`), and the log never shows
      a memory reset.

---

## 6. Step 4 — Multi-folder engine

**Goal:** any number of non-overlapping watch folders per project, each mapped by its own settings.
The hard-coded path disappears.

Tasks:
1. `mapping.js` `binPathFor(folder, rel)`. The rules, which are the contract and must each be a
   test:

   | target | subfolders | `a.wav` (loose) | `Hits/b.wav` | `Hits/Big/c.wav` |
   |---|---|---|---|---|
   | wrapper `SFX` | nest | `SFX` | `SFX/Hits` | `SFX/Hits/Big` |
   | wrapper `SFX` | flatten | `SFX` | `SFX` | `SFX` |
   | wrapper `SFX` | ignore | `SFX` | (not scanned) | (not scanned) |
   | root, `looseFilesBin: "ads"` | nest | `ads` | `Hits` | `Hits/Big` |
   | root, `looseFilesBin: null` | nest | *(project root)* | `Hits` | `Hits/Big` |
   | bin `Footage/Day 1` | nest | `Footage/Day 1` | `Footage/Day 1/Hits` | `Footage/Day 1/Hits/Big` |
   | bin `Footage/Day 1` | flatten | `Footage/Day 1` | `Footage/Day 1` | `Footage/Day 1` |

   *(project root)* means an empty bin path. Check that `protocol.binFields("")` → `[]`, and make
   the `import` handler place an item at the root when it has no bin fields (fake-premiere test).
   Then `binAliases` (D13) is applied last, by longest matching prefix.
2. `scanner.js`: per folder, with merged rules. `subfolders: ignore` reads only the top level.
   `ignoreFolders` entries are matched against **every** path segment: a plain string matches a
   whole folder name case-insensitively, and `/regex/` is a case-insensitive regex tested against
   the folder name. An invalid regex is rejected at validation time, never at scan time.
3. `planner.js`: takes `(folder, snapshot, previous, projectIndex, folderMemory, globalConfig,
   now)`. `mediaPathFor` resolves against the folder's absolute root. `expectedBin` comes from
   `mapping`. The removal-blocking rule ("root unreadable or looks empty") is **per folder**: one
   offline drive blocks only its own folder's removals.
4. The loop runs every enabled folder per cycle, merges the actions (all `ensureBin` first, sorted
   by depth across folders), and shares one work budget. Folder order is stable (sidecar order),
   so one big folder cannot starve the others forever: the budget resumes where it stopped (track
   a per-cycle cursor).
5. An offline folder (root unreadable) shows `offline` on its row and is skipped. The others carry
   on. When it is readable again it resumes by itself.
6. Delete `DEFAULT_WATCHED_ROOT` and `rootBinName` from `config.js`. `LEGACY_ADS_ROOT` in
   `panel-host.js` (migration only) is the last place that path remains.
7. `dryrun.js --project` handles several folders and prints per-folder sections.

### Tests to write first
- `mapping.test.js`: every row of the table above, plus aliases, plus names containing `/`-like
  characters (bin names arrive as fields, so they stay safe).
- `scanner.test.js`: subfolder `ignore`; string and regex ignore rules; `untitled folder`; an
  invalid regex is rejected by `watchconfig`.
- `planner.test.js`: two folders, the same relative file name in each → two imports into two bins;
  folder A offline → A's removals blocked, B's still proposed after its grace period; `flatten`
  with duplicate file names from different subfolders → both imported (Premiere allows duplicate
  item names), each identified by media path.
- `loop.test.js`: budget sharing; a 500-file folder A and a 1-file folder B → B's file is imported
  within the first two cycles.
- `host-driver.test.js`: an end-to-end mirror of a two-folder fixture through the real `.jsx` in
  fake Premiere, including a root target with `looseFilesBin: null`.

### Verification
- [x] All tests pass.
- [x] `Get-ChildItem extension -Recurse -File | Select-String -Pattern "cupidsgram"` → exactly one
      hit (`LEGACY_ADS_ROOT`). `tool-path.test.js` asserts the same.
- [x] Dry run on a hand-made fixture on disk, `C:\Temp\binsync-fixture\` (create it: `SFX\Hits\a.wav`,
      `SFX\b.wav`, `Footage\Day1\c.mp4`, `Footage\Day1\Sub\d.mp4`), with a sidecar for two folders
      (`SFX` wrapper/nest, `Footage` bin `Shoot`/flatten). Expected bins: `SFX`, `SFX/Hits`,
      `Shoot`, with 4 imports, matching the mapping table.
- [x] In Premiere (throwaway project): the same fixture, Start → the Project panel shows exactly
      those bins and items. Rename the `Footage` folder on disk (so it goes offline) → the log
      shows the `Footage` folder offline and `SFX` keeps working (drop a file into `SFX` → it
      appears). Rename it back → `Footage` resumes with no duplicates.

---

## 7. Step 5 — Spikes for the untested Premiere APIs

**Goal:** turn every unverified API in this plan into a fact or a documented fallback, **before**
engine code depends on it. Build a dev-only `jsx/spike2.jsx` and dev-only buttons, in the style of
the original `spike.jsx`: guarded, touching only a `__binsync_spike` bin in a throwaway project.

| # | Question | How to test | Pass condition | Fallback if it fails |
|---|---|---|---|---|
| S1 | Does `item.setColorLabel(i)` / `getColorLabel()` work on clips **and bins**? | Set labels 0–15 on a spike clip and a spike bin, read them back, and look in the Project panel. | Read-back equals the value set, and the panel colour changes. | Labels on items only. If items fail too, drop the label feature and tell the user. |
| S2 | Import Date: `app.project.addPropertyToProjectMetadataSchema(...)` + `item.setProjectMetadata(xmp, [field])` | Add the field, write an ISO date on one item, show it via Metadata Display. | The column appears and sorts correctly. A second session does not create a duplicate field. | Write the date into the item's Description or Log Note column instead. Ask the user before choosing. |
| S3 | `app.setSDKEventMessage(msg, "info")` | Send one message. | It appears in Window > Events. | Panel-only notifications. |
| S4 | Numbered stills: `importFiles([firstFrame], true, bin, true)` | A 30-frame folder `frame_001.png…`. | One clip item appears, 30 frames long, and `getMediaPath()` returns the first frame's path (record exactly what it returns). | If `getMediaPath` returns something else, record it, and key sequence identity on that value. |
| S5 | Growing sequence: after frames 31–60 are added, can the existing item be extended? Try `changeMediaPath(firstFrame, true)`, then `refreshMedia()`. | Check the item's duration before and after, and that a timeline clip using it stays linked. | Duration grows and the timeline link survives. | The D14 question imports a **new** item (`frame_[001-060]`) beside the old one and says so in the question text. It never deletes the old one. |
| S6 | `fs.watch(dir, {recursive:true})` inside CEP's Node | Watch a temp folder, then create, rename and delete files in nested folders. Also test a network or USB path if available. | Events for nested changes arrive within 1 s. | Polling only, with `safetyScanMs` lowered to 5 s for that folder. |
| S7 | Drag-drop folder path in CEF | Drop a folder from Explorer onto the panel and read `e.dataTransfer.files[0].path`. | The absolute folder path is returned. | No drag-drop: the Add button only, and the panel text is updated. |
| S8 | Folder picker | `window.cep.fs.showOpenDialogEx(false, true, "Choose a folder", projectDir)` | Returns the chosen folder path. | `showOpenDialog`, or a text box to paste a path. |
| S9 | Label on import with `suppressUI` | Import 20 files and label them in one batch. | No dialog, and the batch time is within 1.5× of an unlabelled batch. | Label in a separate, smaller batch after the import. |

### Verification
- [x] Each of S1–S9 has a row in the spike findings (now section 14.2), with the Premiere version,
      the date, the exact return values, and **pass** or **fallback chosen**.
- [x] The throwaway project's `__binsync_spike` bin is removed afterwards, and no other item in the
      project changed (compare an Export index from before and after: identical except for the spike
      bin). Done by **Clean up spikes**, which compares a fingerprint of everything outside the spike
      bin from before the run: identical after both runs.
- [x] If any fallback changes a locked decision's user-visible behaviour (S1, S2 or S5), **stop**
      and report it to the user before step 6.

---

## 8. Step 6 — Panel: folders UI, auto-start, unwatch

**Goal:** everything in 2.4 works, using only APIs that passed (or fallbacks from) step 5.

Tasks:
1. The folder list, inline editor and validation messages (D3, D6). Writes go to the sidecar.
2. Add (S8) and drag-drop (S7). "Watch this project's folder" adds the `.prproj`'s folder as a
   wrapper bin named after the folder, `nest`. It is refused with a clear message if it would
   overlap an existing watch folder.
3. Supervisor poll + D15: the memory file has `lastStartedAt > 0` and `autoStart: true` → start by
   itself. Otherwise run Preview automatically and show "First time for this project: check the
   Preview, then Start". Pressing Start sets `lastStartedAt`.
4. Unwatch (D11). Remove → the folder disappears from the sidecar at once (no more scanning), and
   `pending.unwatch[id]` holds a question: **Keep everything** (forget records) / **Remove N items
   and M bins**. Remove queues `remove` actions (the in-use guard applies, and refused items are
   listed with "Remove anyway") and then `removeBin` for **mirror-created** bins only, deepest
   first, and only if empty.
5. Unsaved project → folder section disabled, with the reason.
6. Keep every existing card (Needs you, Runs by itself, Not imported, Gave up, Needs a look).

### Tests to write first (`panel-contract.test.js`, real panel files + DOM stub + fake Premiere)
- Adding an overlapping folder → rejected, sidecar unchanged.
- Adding a folder inside the project dir → saved as relative. Adding one outside → absolute.
- Seen project with autoStart → the loop is running after the supervisor's first tick. Unseen
  project → a Preview has run and the loop is not running.
- Unwatch → Keep: the sidecar loses the folder, the memory block is deleted, and the project index
  is unchanged. Unwatch → Remove: the items are gone, an in-use item is refused and listed, and a
  hand-made bin inside the target is untouched.
- Every string from disk is rendered with `textContent` (a folder named `<img onerror=x>` shows as
  text).

### Verification
- [x] All tests pass.
- [x] In Premiere (throwaway project): add folders by button and by drag-drop, edit each setting,
      and confirm the sidecar file reflects each edit (read it after each).
- [x] Close and reopen the project → the mirror auto-starts (log: `Mirror started`) with no
      Preview prompt. Open a brand-new saved project with a sidecar copied in → Preview runs and
      the mirror does **not** start until Start is pressed.
- [x] Unwatch → Remove on a folder with one clip on a timeline → that clip is refused and offered
      "Remove anyway". The others are removed. Hand-made bins survive.

---

## 9. Step 7 — Labels, Import Date, notifications, image sequences

**Goal:** the Watchtower-style extras (D5, D14, D17), on the APIs proven in step 5.

Tasks:
1. **Labels:** on import (label the item) and on bin creation (label the bin). A colour change in
   the sidecar → the planner emits `setLabel` for every tracked item of that folder whose indexed
   label differs, and runs it **automatically** (D12, harmless). `autoApply.setLabel = true`.
2. **Import Date:** the `import` verb adds the field to the project once per session and writes the
   date (local time, ISO `YYYY-MM-DD HH:MM`). It is never written on adoption or refresh.
3. **Notifications:** at most one `notify` per cycle that applied something:
   `Bin Sync: 12 imported into SFX, 3 into Shoot`. None on quiet cycles. Failures are summarized
   too (`2 failed — see the panel`).
4. **Image sequences** (`sequences.js`), on folders with `imageSequences: true`:
   - A run is ≥ `sequenceMinFrames` (3) files in the same folder sharing prefix + extension, with
     the frame number = the trailing digits (≥ 3 digits, e.g. `cleanup_000`; `sframe_00` is not a
     sequence).
   - Gaps in numbering are allowed; Premiere decides what it reads. Record the frame count.
   - A run is **ready** when no frame has been added, removed or changed for `sequenceQuietMs`.
     Until then its frames are invisible to the normal import path (no still is imported one by
     one).
   - Ready and unknown → `importSequence` of the first frame. Memory records `importedFrames`.
   - Ready, imported, and `frames > importedFrames` → a **question**: "frame_[001-240] grew from 120
     to 240 frames: re-import the longer range?" The yes-path is whatever S5 proved.
   - Frames removed after import → no action (removal of sequences is out of scope); logged once.

### Tests to write first
- `sequences.test.js`: detection (3+ digits, prefix and extension grouping, two interleaved runs
  in one folder, mixed padding), the quiet timer, growth, and stills that look numbered but are
  below the minimum (`shot_001.png` alone stays a still).
- `planner.test.js`: a colour change → `setLabel` actions, auto-applied; a sequence still growing →
  no actions for its frames; growth after import → a held question.
- `host-driver.test.js`: fake Premiere gains `setColorLabel`, the numbered-stills import
  (behaviour copied exactly from the S4/S5 findings), metadata and `setSDKEventMessage`; the
  end-to-end run asserts all four.

### Verification
- [x] All tests pass.
- [x] In Premiere (throwaway project, fixture folder with `label: 4` and `imageSequences: true`):
      - drop 5 stills → 5 green items in a green bin, each with an Import Date value
      - Window > Events shows one `Bin Sync: 5 imported…` line
      - copy a 60-frame sequence in slowly (e.g. 1 frame per 0.5 s with a small script) → nothing
        is imported until about 10 s after the last frame, then **one** clip of 60 frames
      - add 30 more frames → a question appears in Needs you, and answering yes gives the
        S5-defined result
      - change the folder's label to blue → every item of that folder turns blue within one cycle,
        with no question.

---

## 10. Step 8 — Watcher + safety scan

**Goal:** changes are noticed within about 1 s, with no full rescan every 3 s (D18).

Tasks:
1. `watcher.js`: one recursive `fs.watch` per enabled, online folder. Events are debounced
   (`watchDebounceMs`) into "folder X is dirty". Ignored-folder paths are filtered *before*
   debouncing, so Premiere's `Adobe Premiere Pro Auto-Save` writes never trigger cycles.
2. The loop triggers on a dirty folder **or** the `safetyScanMs` timer (60 s), with one cycle at a
   time (existing rule). A dirty event during a cycle schedules exactly one follow-up cycle.
3. Settle logic is unchanged: a file seen once by a watcher-triggered scan is "not yet settled",
   and the follow-up scan after `settleMs` settles it, so the watcher also schedules a re-check
   `settleMs` later.
4. Any watcher `error` or `close` → log once, fall back to polling at the S6 fallback rate for that
   folder, and try to re-arm the watcher on the next safety scan.
5. Remove the 2/3/5/10 s interval dropdown from the panel, or relabel it "safety scan" with 30 s /
   60 s / 5 min options.

### Tests to write first
- `watcher.test.js` (real temp dirs): nested create → one dirty event after debounce; 50 rapid
  writes → one event; writes inside `Adobe Premiere Pro Auto-Save` → none; watcher error → falls
  back to polling.
- `loop.test.js` (fake timers): a dirty event mid-cycle → exactly one follow-up; no events → cycles
  only every `safetyScanMs`.

### Verification
- [x] All tests pass.
- [x] In Premiere: drop a file into a watch folder → it appears in the project within ~`settleMs`
      + 2 s. The log timestamps (file drop → `import … ok`) show it. 2026-11-27, `bench.prproj`
      watching its own folder: `12:40:14 Change in C:/Temp/binsync-bench - looking now.` →
      `12:40:15 Bin Sync: 1 imported into binsync-bench`.
- [x] Leave Premiere idle for 5 minutes while editing the timeline → the log shows about 5 safety
      cycles and **no** cycles triggered by Auto-Save. First run failed: one `Change in` per Auto-Save,
      caused by Premiere's `<Project><GUID>` save temp files (now ignored, see 14.5). Rerun 2026-11-27
      12:54-12:57 with Auto-Save at 1 min: Auto-Saves at 12:55:31 and 12:57:31 and a Ctrl+S at
      12:57:14 → numbers line `checks 4: 1 start · 3 safety`, no `Change in` line.

---

## 11. Step 9 — Re-file question and following bin renames and deletions

**Goal:** D12 and D13.

Tasks:
1. **Re-file (D12):** when a folder's `revision` > memory `appliedRevision`, compute the tracked
   items of that folder that are **still in the bin the mirror recorded** (items the user moved are
   left alone: they are already "moved-in-project") and whose `binPathFor` under the new settings
   differs. If N > 0 → `pending.refile[id]` = a question "Re-file N items to match the new
   settings?" Yes → `move` actions (plus `ensureBin`), and then `appliedRevision = revision`.
   No → `appliedRevision = revision` with no moves, and records keep their old bins. New files follow
   the new mapping either way.
2. **Bin rename (D13):** a mirror-created bin path is missing from the index, **and** every tracked
   item that the memory places in it is now found (by media path) in one single other bin with the
   same parent → record `binAliases[old] = new`, update the tracked items' `binPath`, and log
   `Following your rename: SFX → Sound FX`. No question. If the evidence is ambiguous (items split
   across bins, or no tracked items) it is **not** treated as a rename.
3. **Bin deleted (D13):** a mirror-created bin path is missing and its tracked items are gone from
   the project → the folder is paused (`enabled: false` in the sidecar, with
   `pausedReason: "bin-deleted"`), its row shows **Recreate** / **Stop watching**. Recreate =
   clear the records of the vanished items and re-enable (it re-imports). Stop watching = the
   unwatch flow with "Keep everything". This replaces the generic `removed-in-project` conflict
   flood for that case.
4. The existing `moved-in-project` conflict for single items stays as it is.

### Tests to write first (`planner.test.js` / `host-driver.test.js`)
- Revision bump nest → flatten: N items still in their recorded bins → a question with the right
  N. Items the user moved by hand are excluded. Yes → moves; No → none, and new files go to the
  flattened bin.
- Rename `SFX` → `Sound FX` in fake Premiere → an alias is recorded; the next new file imports into
  `Sound FX`, and no `ensureBin SFX` is emitted.
- An ambiguous rename (items split across two bins) → no alias, conflicts reported instead.
- Delete `SFX` in fake Premiere (its items go with it) → the folder is paused, there are no
  imports, and the question is shown. Recreate → imports resume.

### Verification
- [x] All tests pass (273, 2026-11-28).
- [x] In Premiere (throwaway): rename a mirror bin, then drop a new file → it lands in the renamed
      bin, and the log shows `Following your rename`.
- [x] Delete a mirror bin → the folder row shows paused with Recreate / Stop watching, and nothing
      is reimported until answered.
- [x] Switch a folder from nest to flatten → the question shows the right count. Answer No → old
      items stay, and a newly dropped file lands in the flattened bin.

---

## 12. Final acceptance (all steps done)

Run in this order and record the results in section 14.8 (tick only
what was actually watched):

1. [x] `node --test test/*.test.js` → all pass. Record the count. 286 pass, 2026-11-28.
2. [x] Fresh copy-install on this PC (`install.cmd`, not `-Dev`), restart Premiere, and the panel's
       self-test passes. 2026-11-28 07:52: loaded from the AppData copy (a real folder, not a
       link), "Escape self-test: 9 vectors agree".
3. [x] **B2A4_26 regression:** Preview shows no duplicate imports, `bins to create: 0` (unless new
       folders exist in `ads/`), and the mirror behaves exactly as before v2. 2026-11-28 08:28:
       Preview 360 on disk = 94 imports + 256 already there + 10 waiting (the files moved into
       `pixar refs/extra`, asked as Moved instead of imported twice), 6 bins (all for folders made
       since the first run), 0 removals - identical to the dry run. Start 08:31: 94 imported in
       five batches in 21 s, saved after quiet at 08:34. The 10 Moved questions answered Yes
       08:34-08:35: memory shows each re-pointed to its `extra/` path with its original item id
       and still in `references/pixar refs`; 360 tracked. First re-point run inside Premiere.
4. [x] **New project, any folder:** a project saved in `D:\` or `C:\Temp\` with two watch folders
       elsewhere on disk mirrors correctly, proving nothing depends on `ads/`. 2026-11-28 08:39:
       `C:\Temp\binsync-accept\project\accept.prproj` watching `C:\Temp\binsync-accept\footage` and
       `Documents\binsync-accept-music`: Preview 3 files, 3 imports, 3 bins; Start put 1 into
       `footage/day1`, 1 into `footage`, 1 into `binsync-accept-music` within a second.
5. [ ] **Friend's PC:** the zip from `make-package.ps1` → install → one watch folder mirrors one
       dropped file. The user reports the result.
6. [x] **Safety still holds:** delete a mirrored file on disk → nothing happens until 5 scans and
       60 s, then a question appears. Answer No → the item stays and is not asked about again.
       2026-11-28, `accept.prproj`: `watch.mp4` deleted 08:40:09, question 08:45:10; answered
       Remove (a double-click, logged twice) and the item went - the Yes path. `cry.mp4`, the
       folder's last file, deleted 08:49:40: no question for 30 min, the log saying the folder
       looks empty so no removals (the offline guard). With `keeper.mp4` added 09:19:45 the
       question came at once; Keep it 09:20:29 → stored as deny, still tracked, not asked again
       by 09:23. Also asked to delete the `footage/day1` bin although it still holds the kept item.
7. [x] **Offline drive:** unplug or rename a watch folder's drive or folder → no removals are
       proposed, and the row shows offline. 2026-11-28, `accept.prproj`: `binsync-accept-music`
       renamed away 09:23:48 → log "offline ... skipped; the others carry on", the row read
       "offline: the folder cannot be read", Needs you 0 after 15 min, and its memory never began
       counting `watch-b.mp4` as missing. (The same guard also held in item 6 for a folder whose
       last file was deleted.)
8. [x] `README.md` and `SESSION.md` are rewritten for v2 (how to add folders, what each setting
       does, the sidecar, the memory files, install on another PC), pointing to this plan as the plan of record.

---

## 13. Risks

| Risk | Mitigation |
|---|---|
| A spike fails (S1, S2 or S5) and changes the promised behaviour | Step 5 stops and reports before any dependent work. The fallbacks are pre-agreed above. |
| Several folders plus the watcher make a heavier cycle, and the Premiere UI blocks longer | One shared work budget (existing self-tuning chunk size). The index walk happens once per cycle, not once per folder. |
| The sidecar is deleted or edited by hand into nonsense | Validation and the corrupt-file handling. The memory survives independently, so re-adding the same folder (new id) re-adopts everything in place. Nothing is lost. |
| Save As puts the project in a new folder without its sidecar | Accepted and documented (D7): the new project starts with no watch folders. `SESSION.md` tells the user to copy the `.binsync.json` along, renamed to match. |
| The friend's Premiere is a different version | `manifest.xml` host range `[22,99.9]`. The self-test gates every button. Step 2's friend-PC check is the evidence. |
| CEP is eventually removed by Adobe | Out of scope. The engine stays pure Node, so a future UXP port replaces only `jsx/` + `host.js` + `panel.js`. |
| A regex in `ignoreFolders` is catastrophic (ReDoS) | The editor accepts patterns of at most 200 characters. The scan tests names (short strings), not paths. |
| A modal dialog freezes ExtendScript | `suppressUI` on every import, the in-use guard before every removal, unknown file types never handed to Premiere, and a media name over bytes that match no known type never handed over either (14.5). Not enough on its own: a file that opens correctly but is broken further in still raises the "File Import Failure" dialog (see 14.3). |
| Premiere writes preview files (`.cfa`, `.pek`) beside imported audio, inside the watch folder | Both are always ignored, so the mirror never imports its own side effects. |
| A mirror bin deleted in Premiere is rebuilt on the next scan | Step 9 (D13): the folder pauses and its row asks Recreate / Stop watching. A vanished bin that held none of the mirror's items is still rebuilt when a file needs it. |
| A Premiere update removes the panel | The extension lives in AppData and survives updates; re-run `install.cmd` if it ever disappears. Don't auto-update Premiere mid-project. |
| The panel is closed, or Premiere is | No sync until it is reopened: the mirror can only run inside Premiere (14.1). By design, not a fault. |

---

## 14. Proven facts, rules and the live record

What v1 learned the hard way, kept true for v2. Words in **bold** are defined in `CONTEXT.md`; the
four decisions that shape everything are recorded in `docs/adr/`. A v2 step must never break a rule
in this section without stopping and reporting it.

### 14.1 Platform (checked on this machine)

- Premiere **26.5.1** ("Adobe Premiere Pro 2026"). CEP host, ExtendScript and UXP are all present.
- Premiere has **no headless scripting host**: nothing outside the app can import into a project
  (no socket, no CLI, no watched-folder feature). The mirror therefore runs inside a docked CEP
  panel ([ADR 0001](../adr/0001-cep-panel-not-uxp.md)).
- Install route: `%APPDATA%\Adobe\CEP\extensions\<bundleId>` plus
  `HKCU\Software\Adobe\CSXS.<n>\PlayerDebugMode = "1"` (a string). Manifest values copied from
  Adobe's own panel in 26.5 (`com.adobe.LABOR.LearningPanel`): `Host PPRO [22,99.9]`,
  `RequiredRuntime CSXS 11.0`.
- ExtendScript surface used: `createBin`, `renameBin`, `moveBin`, `deleteBin`, `getMediaPath`,
  `refreshMedia`, `isSequence`, `nodeId`, `changeMediaPath` / `canChangeMediaPath`, plus the step 5
  APIs below. Some documented behaviour does not hold (14.2).
- **There is no item-level delete**, only `deleteBin()`. A single item is removed by moving it into
  the scratch bin `__binsync_trash` and deleting that bin.
- A project folder is not a plain media folder: `ads/` also holds Premiere's own
  `Adobe Premiere Pro Auto-Save/`, `Video Previews/`, `Audio Previews/` and `.prproj` files.
  Ignoring that junk is mandatory (14.5).

### 14.2 What Premiere's API really does

From the 01-10-2026 spike, against the live B2A4_26 project. Working: panel load, Node access,
`createBin`, `moveBin`, `deleteBin`, `getMediaPath`, the sequence walk (192 referenced clips across 4
sequences). Broken or unreliable, and each one is an engine rule
([ADR 0002](../adr/0002-identity-by-media-path.md)):

- **`importFiles()` cannot be trusted with its `targetBin`.** On 01-10-2026 it returned `true` while
  the bin stayed empty, twice; in step 5 (2026-11-27) it honoured the bin for all 41 imports. Rule:
  **import, then `moveBin`, and verify by media path.** It costs nothing when the bin is honoured.
- **`findItemsMatchingMediaPath()` is not a path lookup.** For one clip's path it returned 114
  unrelated items, then 0 moments later. Rule: **the project index is built by walking the project**
  and reading `getMediaPath()` on every item. The call is never used (a test asserts it).
- **Return values are booleans.** The docs say `moveBin` / `deleteBin` / `renameBin` return `0` on
  success; this build returns `true`. Rule: truthy means success, never test `=== 0`.

Step 5 spikes (2026-11-27, throwaway `fixture.prproj`, run with the developer row's **Run spikes** /
**Clean up spikes**; both runs cleaned up and the project outside `__binsync_spike` fingerprinted
identical before and after):

| # | Result | Exact values |
|---|---|---|
| S1 labels | **pass** | `setColorLabel(0..15)` then `getColorLabel()` agreed 16/16 on a clip **and** 16/16 on a bin. |
| S2 Import Date | **pass for the API**; the on-screen column is checked in step 7 | `addPropertyToProjectMetadataSchema("BinSyncImportDate","Import Date",2)` → `true` the first time, `undefined` on every later call (no error). `setProjectMetadata(xmp,[field])` → `true`; read back the same ISO string (`2026-11-27T00:46:32`). |
| S3 Events | **pass** | `app.setSDKEventMessage(msg,"info")` → `true`; the user saw the line in Window > Events. |
| S4 numbered stills | **pass** | `importFiles([frame_001.png], true, bin, true)` → `true`, **one** item named `frame_001.png`, `getMediaPath()` = the first frame's full path, in/out `0-1` s (30 frames). |
| S5 growing sequence | **pass** | After frames 31-60 were written: `canChangeMediaPath()` `true`, `changeMediaPath(firstFrame,true)` `true`, `refreshMedia()` `true`; out point `1` → `2` s, item not offline, and a timeline clip made from it still points at the same nodeId (its own length stays 1 s). |
| S6 `fs.watch` recursive | **pass** (local disk; network/USB not tried) | Nested create, rename, new folder, deeper create and delete each produced an event within 0-5 ms. Every event arrives as `rename`; the name is relative with backslashes (`a\b\new.txt`). |
| S7 drag-drop | **pass** | `e.dataTransfer.files[0].path` = the absolute folder path (backslashes), `isDirectory()` true. |
| S8 folder picker | **pass** | `window.cep.fs.showOpenDialogEx(false,true,title,dir)` → `{err:0, data:["C:/.../spike2"]}` (forward slashes); Cancel → `data: []`. |
| S9 label on import | **fallback chosen: label in a separate batch after the import** | 20 files: 474 ms unlabelled vs 951 ms labelled (2.01×, over the 1.5× limit); 20/20 labels read back; no dialog. |

### 14.3 Incidents

- **01-10-2026: a spike deleted a real project item.** The bogus lookup (14.2) returned 114
  unrelated items, the probe took the first, and its guarded delete removed a **pathless** subtitle
  preset, which lives only inside the `.prproj` and cannot be recovered. Origin of hard rule 6 and
  [ADR 0003](../adr/0003-only-items-under-a-watch-folder.md).
- **01-10-2026: two files whose names lied.** `statics/hoodie.jpg` held WebP bytes and
  `statics/wallet.png` JPEG bytes. Premiere picks its importer from the extension, so both imported
  nothing while `importFiles` returned success; the only clue was "imported but no project item
  points at that path". Origin of `sniff.js` (14.5). Both were renamed and imported on the next scan.
- **2026-11-26: an undecodable file blocks the cycle.** Filler-byte fixture files with media
  extensions made `importFiles` show a modal "File Import Failure" dialog **despite `suppressUI`**;
  the cycle waited until someone clicked OK, then counted the failures and retried, as designed.
  Since 2026-11-28 `sniff.js` refuses a media name over bytes that match no known type (14.5), which
  covers this case; a file that opens correctly but is broken further in still raises the dialog.

### 14.4 Host contract (`extension/jsx/binsync.jsx`)

- `import <mediaPath> <bin fields...>`: import the file, then find the item by media path in a
  fresh index and `moveBin` it into the bin. Return the nodeId, or `fail` when no item points at that
  path: reporting success for an item that never landed would make the memory lie.
- **Bin paths travel as one field per component**, never as a joined string. The first design
  joined them with `/` and escaped a literal slash as `\/`, which a split on `/` split anyway, so a
  bin named `odd/name` became `odd` > `name`. One field per component removes the separator and the
  whole class of bug. An empty bin path (no fields) means the project root.
- **Result payloads are escaped**, multi-line ones included, so a two-line answer cannot pass for
  two result lines.
- **Never re-walk the project per file.** Import up to `batchSize` files, then one index walk, then
  resolve nodeIds and correct placement for the whole batch. Only the finished action list crosses
  into ExtendScript, in chunks: a 280-file `importFiles` blocks Premiere's UI for minutes.
- The memory is saved after every applied batch, so a crash cannot discard confirmed progress.
- `remove` refuses when the item appears in any sequence; its optional trailing `force` field only
  ever comes from a deliberate **Remove anyway**. `removeBin` refuses when the bin is not empty or
  was not created by the mirror.
- At panel start a fixed escape-vector set from `protocol.js` goes through the host and back, and
  the panel refuses to run on a mismatch. That escape pair is the only coupling between the two
  languages that can corrupt silently.
- `save` saves the open project and refuses when it has never been saved: `project.save()` on a
  project with no path raises a Save As dialog. Every save is wrapped and its failure logged.
- Every entry point returns a **wire line** (`ok` / `refuse` / `fail` + tab + verb + tab + payload).
  The first `save` returned a handler object that stringified to `[object Object]`; a test now
  asserts the shape of every entry point.
- Host code is tried in a throwaway project first, never in B2A4_26.

### 14.5 Sync rules

**Always ignored:** any folder whose name starts with `Adobe `, `*.prproj`, `*.cfa`, `*.pek`,
`*.prin`, partial and temp files (`*.crdownload`, `*.part`, `*.tmp`, `*.!ut`), dotfiles. The
watcher also drops Premiere's save temp files: every save and Auto-Save of `<Project>.prproj`
first writes and renames `<Project><GUID>` (no extension) beside it (seen 2026-11-27, 26.5.1; the
first quiet-project check had a cycle per Auto-Save because of them).
**Media allowlist** (global default, a folder may replace it): mp4 mov m4v mkv webm avi wav mp3 m4a
aac aif png jpg jpeg gif webp tif psd ai. Not svg: Premiere cannot import it.

| On disk | In the project |
|---|---|
| new file | imported with `suppressUI`, then moved into the bin its folder's settings give (`mapping.js`) |
| same path, new content | `refreshMedia()`: timeline references survive |
| contents contradict the name | **not imported.** Listed with the rename that fixes it. |
| renamed file | matched within one scan by size + exact mtime; re-pointed with `changeMediaPath()` so timeline references survive. Ambiguous matches fall back to import + guarded remove. Asks first. |
| moved file, old item never tracked | a project item under the folder that the memory has no record of and whose file is gone from disk (offline) is matched to a new file with the same name (case ignored). Only a unique match on both sides counts, and the disk is checked only for a name that has a candidate. Same re-point question, worded "Moved"; the item stays in its bin. No falls back to a plain import. Found on B2A4_26 (2026-11-28): 10 files moved into `pixar refs/extra/` would have been imported a second time. |
| deleted file | removed (guarded), never before it has been missing for 5+ scans **and** 60+ s. Asks first. |

- **The name must not lie** (`sniff.js`): the first 16 bytes of every media file (cached per path +
  size + mtime) are compared with what the extension promises. Only confident signatures count and
  contradictions are reported: `mov`/`mp4`/`m4a` share a container, an `.ai` is a PDF underneath.
  A media name over bytes that match **no** known type (junk, an empty file, an error page saved as
  `.mp4`) is reported as broken and never imported, because Premiere stops on a modal error box for
  it (14.3); the signatures cover the known valid openings (QuickTime `wide`/`free`/`skip`/…, RF64
  and BW64 wavs, BigTIFF). A file that could not be read at all gets no opinion. On 2026-11-28 the
  real `ads/` folder had 0 files this refuses, and in Premiere a junk `broken download.mp4` on the
  bench was listed under Not imported with no dialog.
- **Settle:** a file must show the same size + mtime in two scans in a row before it is touched, so
  half-written downloads stay invisible.
- **Removal grace:** a tracked file is proposed for removal only after `removalGrace.scans` (5)
  missing cycles **and** `removalGrace.ms` (60 s). The clock lives in the memory, so restarting the
  panel neither restarts nor shortcuts it.
- **Offline folder:** a watch folder that cannot be read, or reads as empty while the memory holds
  files, has every removal and bin deletion suppressed and is shown offline. One offline folder
  never blocks another.
- **Adoption:** an item already in the project at a watched media path is recorded where it is and
  never re-filed or asked about. Duplicates made by hand are left alone forever; a media path
  already in the project is never imported twice.
- **Answers are remembered** against the path **and** the file's identity (size + mtime): a denial
  is not asked again, but a different file at the same path gets a fresh question.
- **Failures:** an import that fails `maxAttempts` (3) times is listed under **Gave up** and retried
  only on demand.
- **Only items whose media path is under a watch folder are ever touched**
  ([ADR 0003](../adr/0003-only-items-under-a-watch-folder.md)).

### 14.6 The deletion guard

Before removing anything the mirror collects the nodeIds referenced by every sequence:
- **unused** → moved into `__binsync_trash`, then that bin is deleted
- **in use** → not removed; listed with **Remove anyway**
- bins the mirror created are removed once empty. Pre-existing bins are never deleted, only emptied
  of mirrored items that no longer exist on disk, so anything filed there by hand survives.
- a separate `removals.log` was planned in v1 and never built; removals are only ever applied after a
  yes under **Needs you**, and the panel log file records the session

### 14.7 The loop's rules

| Rule | Why |
|---|---|
| One cycle at a time | A slow import batch must not be lapped by the next tick: both would decide to import the same file. |
| Budget: 20 actions or ~2 s per cycle, self-tuning, shared by all folders | 20 imports blocked Premiere's UI for up to 3.1 s. A chunk that overruns halves itself (floor 5); a fast one doubles back to the cap. A cursor resumes where the budget stopped, so no folder starves. |
| Additive work runs alone, destructive work asks | `ensureBin`, `import`, `refresh` run by themselves; `remove`, `changePath` and `removeBin` wait under **Needs you** ([ADR 0004](../adr/0004-destructive-changes-ask.md)). |
| The project is re-checked every cycle | Switch projects and the mirror drops its plan and loads the new project's sidecar and memory. A project with no enabled watch folders is left alone, and an unsaved project can have none. |
| Memory written at once, project saved when quiet | The memory is one small atomic write. `project.save()` waits until the mirror has been quiet for 2 minutes, so a run of imports gives one save. |
| Stop flushes a pending save | It saves only a change this mirror made, to the project it made it in, re-checking the project first. Tested, not yet watched in Premiere. |
| An in-use refusal becomes a stronger question | An approved removal that Premiere refuses because the item is on a timeline returns as **Remove anyway**, with its cost, instead of being retried. |
| Preview before the first real run | A read-only dry run of the full action list is the cheapest proof before hundreds of items land in a live project. |

### 14.8 The v1 live record (01-10-2026, dated)

The first real run: `B2A4_26.prproj` previewed at 268 files · 170 imports · 25 bins · 98 already in
the project · 0 conflicts, then ran in 2m22s (195 actions, batches tuning themselves from 20 to 10
to 5, the save 2m05s after the last change). **268 = 170 imported + 98 adopted, exactly.** `b-rolls`
already held 76 hand-placed items and gained only the 6 missing; `projects/B2A4C1…/clips` was left
alone (16 adopted). Timings: scan 45-103 ms, index 41-98 ms, plan 5-10 ms, 20 imports 1.9-3.1 s of
blocked UI.

Watched in Premiere on the real folder:

| Check | State |
|---|---|
| drop file → appears | **done** (170 files, 01-10-2026) |
| new folder → new bin | **done** (25 bins, nesting kept) |
| hand-placed files → adopted, not duplicated | **done** (98 adopted) |
| wrong project open → leaves it alone | **done** |
| `.zip` / `.prproj` / Adobe folder / partial download → ignored | **done** |
| restart Premiere → zero duplicates | **done** |
| rename → follows | **not yet** (the one attempt was re-pointed by Premiere itself first; see `SESSION.md`) |
| delete unused → gone | **not yet** |
| delete used → flagged, not gone | **not yet** |
| replaced contents → re-linked in place | **not yet** |
| Stop inside the quiet window → saved on the spot | **tests only** |
| rename a mirrored clip in the panel → conflict, not a fight | **not yet** |

The "not yet" rows are all questions under **Needs you** when they happen, so each is its own live
test and nothing is lost whichever way it is answered. The final acceptance (section 12) adds its
results to this table.
