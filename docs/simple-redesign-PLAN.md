# Bin Sync: the simple redesign, plan

This plan makes Bin Sync something the owner **wants** to use. Today it works, but it asks about
everything (16 kinds of question), hides its settings in nested screens, and needs setting up for
every project. After this redesign, opening a saved project is all the setup there is. The panel
decides safe things by itself, asks only in two rare cases, and shows the project as a bin tree you
can read at a glance. The bar is: **easy for someone with ADHD to use**. That means one glance to
know it's fine, almost nothing to decide, and nothing hidden behind nested menus.

The work is done **test first**, in phases. Each phase ends with checks the agent runs on its own
work before moving on. Only one step needs the owner: approving the mockup in phase 1. Only one
step needs Premiere: the acceptance run in phase 9.

**Status:** not started. Designed in an interview with the owner on 2026-11-29/30 (the grilling
session that produced this file). Every decision below comes from that interview unless it is
listed under "Choices Claude made".

**Do not re-open a locked decision while implementing.** If one turns out to be impossible, stop and
tell the owner in plain words.

---

## Progress (update this at the end of every phase)

| Phase | Status | Tests (pass / new / seen failing first) | Commit | Notes |
|---|---|---|---|---|
| 0. Baseline, branch and harness | done | 407 / 5 / 4 (the 5th, "without a default label table…", guards old behaviour and passed from the start) | `4ca2b6b` | **Baseline:** 402 pass, 0 fail. **Branch:** work is on **`simple-redesign`** (the owner made it and committed the interview docs as `d039fd3`). Not pushed. **New:** `test/harness.test.js`. `boot({ projectIn: "1 - Project Files" })`; `boot({ defaultLabels })` and `fake.create({ defaultLabels: { video, audio, image, graphic, sequence } })` (kind by D18 extension; numbered stills use the `sequence` key, matching phase 5's `colours.js`; no table → colour 0 as before); `boot({ settings: {…} })` writes `<stateDir>/settings.json` before the panel opens. **Used in a sequence:** nothing added: the mock's `addSequenceWith` plus the real `binsync.jsx` already refuse with "item is used in a sequence" (`host-driver.test.js` covers it). **Note:** the panel's test seam always sets `dev`, so `settings.dev` has no effect in tests until phase 5 changes that. **`boot()` calls with no sidecar** (phase 2 changes these; "default" = project at `<root>/test.prproj`, which is also the legacy ads root): `panel-activity.test.js` lines 19, 29, 39, 287 (default); `panel-contract.test.js` 73, 107, 130, 172, 191, 213, 238, 267, 321, 396, 424, 478 (default), 515, 577 (own projectPath); `panel-status.test.js` 25 `bootLone` (own projectPath), 58 (unsaved project); `panel-bigimport.test.js` 28 `bootWithShoot` (own projectPath, 3 tests). `reopen()` reuses its first boot's options. |
| 1. Clickable mockup, approved | done | 407 / 0 / 0 (no code; docs only) | `ed1af8e` | **Approved:** the owner said "looks perfect, go ahead" on 2026-11-30, with no changes. **Mockup:** https://claude.ai/artifact/JEbxC2zvXb2dyDvDFjcBaQ (private to the owner; a plain page, not the Design canvas type, so every screen is clickable in one panel and the plain copies come from the same source). **Written:** `docs/design/screens.md` rewritten (15 `## ` sections: shared layout, colour label swatches, the bin tree, 12 screens, status lines with no screen, and what the mockup added). `docs/design/screens/*.html`: 12 plain copies (Main, Adding, Problem, ProblemsList, MassRemoval, RiskyHome, Paused, Unsaved, NothingToCopy, Skipped, Settings, Activity), made by loading the mockup in headless Chrome per screen (`--dump-dom`) with scripts removed and the screen list turned into links. Old BigImport, FolderSettings, NeedsYou, NotSetUp removed (in git history). **Decisions:** none in section 1 changed. **Added by the mockup and approved with it** (listed at the end of screens.md): the colour key under the tree (opens Settings), "+12" on rows leading to the folder filling up and its path in the Adding status, the **home** / **added** pills, "Nothing is removed / copied until you answer." under Waiting for your OK, the Settings help lines, the Unsaved dashed box. The header ⋯ menu is gone (as planned); the gear opens Settings; Back is `aria-label="Back"` on all three sub-screens. **Verify:** every Avoid term grepped in screens.md: hits are only the old screen names in one history line, "logo", and "log file". Each screen copy screenshotted in headless Chrome (no scripts left) and checked by eye against the mockup. Suite 407/0; `git diff --stat -- extension` empty. |
| 2. Home folder | done | 423 / 16 / 12 (suite run twice, both 423/0) | `c38901e` | **Built:** `engine/home.js` (`homeFolderFor`, `riskyReason`, `RISKY_COUNT`). `watchconfig`: optional `home` key validated (`enabled`, `skipped`, `riskyAccepted`); `hasHome(doc)`, `foldersFor(doc, projectPath, config)` puts the home folder first (id `home`, root target, nest, `binForEveryFolder: true`, never written to the sidecar). `scanner`: `dirs` list (every folder walked), `countMedia(root, { limit })`. `config.classify`: `._*` and `.DS_Store` are "ignored" (D16). `planner`: with `binForEveryFolder`, a bin per folder in `snapshot.dirs` (made, and kept from orphan deletion). `panel-host`: `readSidecar` + `checkHomeRisk` + `pickFolders(projectPath, read)`; risky question via a `riskyHome` card in `needsyou.js` (Copy it / Don't copy → `answerRiskyHome`); a sidecar created from nothing gets `home: { enabled: true }`; folder rows carry `isHome`. `ui.js`: "Not copying anything" status. `dryrun.js` uses `foldersFor` (no risky check there). **New tests:** `home.test.js` (2), `watchconfig` (3), `scanner` (junk, dirs, countMedia), `planner` (2), `panel-home.test.js` (5: layout, loose file, no "Project Files", risky Copy it + reopen, Don't copy), `loop` (1). **Not seen failing first:** planner "without binForEveryFolder" (guards old behaviour), panel loose-file and no-"Project Files" (covered by test 5's wiring), countMedia (written with its code). **Rewritten (test 10):** `panel-status` "Not set up…" → "a saved project with no sidecar is not Not set up: it mirrors its home folder"; `panel-contract` "opening a project with no watch folders…" → "opening another project leaves the first project's memory alone…"; `panel-contract` "adding a folder starts the mirror" now waits for Up to date instead of Not set up and checks the sidecar keeps `home: { enabled: true }`; `dryrun` "no sidecar outside ads/ says so" → "previews its home folder, a bin for every folder". The "Choose a folder…" part of the old Not set up test goes with phase 6/7 (Add folder, drop zone removed). `panel-bigimport` needed no change. **Files outside the verify list (needed):** `config.js` (junk rule), `needsyou.js` (risky card; replaced in phase 3/4), `ui.js` + `index.html` (`ui.js?v=15`, `panel-host.js?v=16`), `dryrun.js`, `loop.js` (**bug fix:** a `tick()` during a running cycle was dropped, so a folder added while the home folder was mid-check waited a full minute; now it sets `followUp`; new loop test), `test/helpers/panel.js` (`homeDir`/`specialFolders` seam; `stop()` now always calls `context.resetProject("")`, because a panel stopped before its first check would otherwise start mirroring its home folder later and keep node alive). **Choices made (owner can veto):** a sidecar with no folders and no `home` counts as home on; a corrupt sidecar moved aside means no home folder either; the risky count stops at 501, and the question then says "which holds more than 500 files"; the count is made once per home folder per session. **Interim look until phase 7:** while the risky question is open the status reads "1 thing needs you" (approved: "Waiting for your OK") and the home row shows the "waiting for your OK" pause reason as an error-style row. The old big import question (>200 files) still applies to a home folder until R4 is done. `home.skipped` is validated but unused until phase 6. **Verify:** dry run on a temp copy of the owner's layout under `C:\Temp` (deleted after) printed `0 - Export`, `1 - Project Files`, `2 - Footages`, `3 - Assets`, `4 - Other`, then the nested bins, empty ones included, `._0 - Export` skipped, 4 imports. No new mention of real folders in `test/` or `extension/`. All changed files CRLF. |
| 3. The mirror decides by itself | done | 418 / 14 / 14 (suite run 3 times, all 418/0; the count drops because old card tests were removed, see below) | `babb2ba` | **Built:** `config.autoApply`: `changePath`, `remove`, `removeBin`, `extendSequence` true. `planner`: no `needsApproval` on renames, moves, removals, bin deletions or grown sequences; their old approval look-ups removed (rename/move "deny", `seq:`, `bin:`, `BIN_FINGERPRINT`); a removal keeps only `deny` = kept (suppressed) and `approved: true` = a yes to the mass question; no `force`/`inUseRefused`; `bigImport` removed (also `config.bigImportFiles`, the settings key, `dryrun` line, panel row "Waiting for your OK · N files", ui.js "Change settings first"); a tracked file whose item is back in the project while `leftOut` is set is adopted (observation). New **`engine/questions.js`** `massRemoval(plan)`: more than 10 unapproved `remove` across the merged plan → all held plus one question; **bin removals are held too while it is open** (so "Nothing is removed until you answer" is true; they are not counted). `loop.runFolders` applies it after `mergePlans` and puts it on `plan.massRemoval`. `memory.applyPlanResult`: a removal refused with "used in a sequence" → `approvals[rel] = deny` (kept), no failure, `applied.kept`; `conflicts` removed-in-project → `leftOut[rel]` once (`applied.leftOut`); an observation clears `leftOut`. `needsyou`: no held action makes a card any more; new `massRemoval` card ("14 files were deleted from disk", **Remove 14 items** / **Keep them**; Show files waits for phase 7); removed the removal, Remove anyway, rename, move, deleted folder, grown sequence, big import and removed-in-project cards and groups. `panel-host`: Activity "Removed N items whose files were deleted", "Kept A001.mov: it's used in a sequence", "Left out A001.mov: you removed it in Premiere" (**wording chosen by the owner on 2026-11-30**; not in screens.md), "Deleted the empty bin Day3 (its folder is gone)"; `importAgain`, `leaveOut` and the `force` answer removed (nothing offers them). `index.html`: `ui.js?v=16`, `panel-host.js?v=17`. **New tests:** `planner` 1, `questions.test.js` 4, `panel-decides.test.js` 9 (tests 4, 5, 7×2, 8, 9, 11, 12, 13). Test 10 is the rewritten `panel-contract` sequence test (seen failing first). Tests 2, 3 are the existing grace/offline tests, unchanged and green. **Rewritten (rule 3):** planner "a removal waits for the grace window" (dropped the needsApproval line), "a denied removal…" → "a kept file is never removed; a yes… marks it approved", "a decision about one file…" → "a Keep about one file…", "a rename is a question…" → "followed with no question", "a moved file… re-point question" → "re-pointed with no question", "sequences: growth… question" → "re-read with no question", the 4 bigImport tests → one "imports more than 200 files with no question"; host-driver "file deleted… removed" (no needsApproval), "media used in a sequence is refused, then flagged" → "refused once, then kept", "the loop holds a removal for approval" → "applies a removal by itself", "step 7: grown sequence… when you say yes" → "with no question"; loop "additive work runs; a question waits" → "safe work runs by itself, bin deletions included"; memory "only host-confirmed actions" (in-use refusal = kept, not failed); answers-memory "Leave it out is remembered…" → "marked left out once… adoption clears it"; settings (bigImportFiles → maxAttempts; autoApply unchanged by a settings file); dryrun "big import is shown as a question" → "shown as imports, with no question"; panel-contract "moved on disk… asked as Moved" → "re-pointed with no question"; panel-needsyou rewritten with the mass question and the wrong-extension group (Remove 11 items answers once; Review each…; list stays open; "N things need you"); panel-activity "no internal word", panel-look "every clickable thing", panel-status "buttons are the same" now use a mismatched file or the automatic removal instead of a removal card; needsyou.test.js: removal/rename/move/bin/sequence/big import singles and groups → one "make no entry (ADR 0007)" test, a mass-removal entry test, removed-in-project → "not an entry (D12)", every-kind list updated. **Removed, with what covers them:** `panel-bigimport.test.js` (3 tests) → panel-decides "a big folder… with no question" (gone: ADR 0007, R4; its "asks right away" case is the phase 2 loop `followUp` test); panel-needsyou "Keep all" → panel-decides "Keep them… reopening asks nothing"; panel-answers "Import it again", "Leave it out" and panel-activity "removals done after a yes" → panel-decides tests 12 and 4; planner "saying no to the name match" → gone (no question to say no to). **Verify:** grep 2 finds only the re-file question (comment beside it: goes in phase 8). Grep 3 finds only the unwatch flow ("Remove anyway: …", `force:` in `unwatch.js`, `answerUnwatch`; phase 6 removes it), `protocol.js`/`binsync.jsx` (the Premiere side, untouched, rule 7) and an unrelated `rmSync({ force: true })` in `spike2.js`. `git diff -U0 planner.js` shows no change to `removalGrace`, `removalsBlocked` or `updateAbsence`. `jsx` and `fixname.js` unchanged. Changed files keep their line endings (new files CRLF). **Note for the next agent:** when a test fails before it stops the panel, the mirror keeps node alive and the whole suite hangs; run with `timeout` while working. `stats.sequenceQuestions` now counts automatic re-reads (name left as is). **Docs, after the commit (2026-11-30, owner asked):** ADR 0007 now says an item kept because it is used in a sequence gets one Activity line (not "silently"), and that while the mass-removal question is open nothing is removed, bins included, and Keep them is remembered per file. `README.md`: big import and `bigImportFiles` gone, Import it again / Leave it out gone, new "What it does when you change things on disk" section, `questions.js` and `home.js` added to the layout. `SESSION.md`: new "What it decides by itself" table with the exact Activity lines; the questions table lists only the ones left; Remove anyway and Waiting for your OK rows gone; "not yet watched in Premiere" names what now runs by itself (phase 9 watches it). The rest of README and SESSION still describes the old panel; phase 9 rewrites it. `CONTEXT.md` needed no change. |
| 4. Mismatched files fixed by themselves; problems | done | 419 / 13 / 13 (suite run 3 times, all 419/0; 418 + 13 new − 12 removed, see below) | `e383b8d` | **Built:** new **`engine/problems.js`**: `canRename(entry)` (known kind, not unreadable, suggested extension in `MEDIA_EXTENSIONS`) and `build({ flagged, mismatched, errors, hidden })` → `{ key, kind, text, actions, folderId?, rel?, entry }`. A key is kind + folder + path + reason (fingerprint and text for a mismatched file, `lastError` for a gave-up file), joined with `\|`, so a hidden problem comes back only for a new reason. `panel-host`: `renameMismatched()` runs in `remember()` (live cycles only, never the preview): each mismatched file with a fix goes through `fixname.renameToMatch()`, Activity "Renamed logo.png to logo.jpg", then `loop.tick()` (the loop's `followUp`) imports it. A refusal is kept in `renameRefused` (this session) and logged once per reason; **it is tried again every check**, so freeing the name lets it rename by itself. `currentProblems()` builds the problems; the view carries `problems`. **Drawing until phase 7 (the choice asked for):** problems are mapped onto the old Needs you cards (`problemCard()`: title = the sentence, buttons Try again / Show in Explorer / Copy details / Hide, `kind` kept so error and gave-up keep the red card), appended after the questions. So the status still says "N things need you" and counts problems too, until phase 7 draws the problems line. Answer routes: `retry` (a check error → `scanNow`, else the old `retry`), `explorer`, `copy`, `hide` (new: `memory.hidden[key] = true`). Removed: `renameForMe`, `ignore`, the `scan`/`showInExplorer`/`copyDetails` decisions. `memory.js`: top-level `hidden: {}` (repaired on load); the folder block's `ignored` field removed (nothing reads it now). `needsyou.js` is now **questions only** (risky home, unwatch, deleted bin, mass removal): the gave-up, mismatched and error cards, the grouping (`GROUPS`, Review each… data) and `answeredBefore` are gone. `ui.js` unchanged (its Review each… drawing is now unused; phase 7/8 replaces it). `index.html`: `panel-host.js?v=18`. **New tests:** `panel-problems.test.js` 5 (plan tests 1, 2, 3, 4, 6), `problems.test.js` 8 (plan test 5). All seen failing first; the Hide test was made to fail by taking the `hidden` lines out of `memory.js` by hand for one run (not with git). **Order:** test 5's unit tests were written after panel tests 2–4 were seen failing and before their code. Test 7: `fixname.test.js` unchanged and green. **Rewritten (test 8):** panel-answers "Rename it for me renames…", "…when the new name is taken…", "Ignore removes the entry…" → removed, covered by panel-problems tests 1, 2 and "Hide takes the problem away…"; panel-answers "Show in Explorer…" now uses the `clip.mov isn't a file Premiere can open` problem; panel-answers "Copy details copies the file path…" → "Copy details on a failed check copies the panel version and the error" (screens.md section 4 puts Copy details only on a failed check). panel-activity "Activity: a file renamed by Rename it for me" → "…a mismatched file renamed by itself". panel-contract "a file that looks broken…" drops the old detail line; "a file whose name lies is reported with the fix…" → "…is renamed by itself and imported…". panel-needsyou "Review each… lists the files…" and "an open Review each… list stays open…" → removed (no kind of card groups any more; problems are one row each, screens.md section 4); its status-count test uses the name-taken problem (13 files). panel-status "buttons are the same" and panel-look "every clickable thing" use a problem instead of the logo card (panel-look no longer opens a Review each… list). answers-memory "Ignore… is remembered…" → "Hide is remembered in the memory, and the same file changed on disk is shown again". needsyou.test.js: "a gave-up file…", the 3 "a mismatched file…", "two or more cards… are grouped", "a loop error…", "a group whose renames were refused…" → removed, covered by problems.test.js; "every entry of every kind" now expects binDeleted, massRemoval, riskyHome, unwatch. **Choices made (owner can veto; screens.md doesn't cover them):** a refusal other than "name taken" reads "logo.png is really a JPEG, but it couldn't be renamed: <reason>"; a known type that isn't media Bin Sync adds (a PDF named .png) reads "menu.png isn't a file Premiere can open"; short kind words ("a JPEG", "an MP4 or MOV", "a Photoshop file"…, in `problems.js`); a gave-up refresh / re-file / removal reads "<name>: Premiere couldn't refresh / move / remove it" (import: "…couldn't open it"); the failed-check problem has no Hide (as on the screens). The Activity line "Couldn't import drone.mov after 3 tries" is unchanged. **Verify:** `git diff extension/engine/fixname.js` empty. `grep "Rename it for me" extension/` finds only `fixname.js`'s header comment (left alone so its diff stays empty; phase 8 or 9 can reword it). Writes (`renameSync\|writeFileSync\|unlinkSync\|rmSync`): `fixname.js` (the rename), `memory.js` (memory file, legacy retire, corrupt/other-project aside, forget), `watchconfig.js` (sidecar write, corrupt aside), `panel-host.js:1422` (the developer index dump, older), `spike2.js` (the developer spike, older). None new. Changed files are CRLF (Git Bash `sed -i` turns CRLF into LF: convert back after using it). |
| 5. Type colours, Settings store, image sequences switch | done | 429 / 10 / 9 (suite run twice, both 429/0; 419 + 2 `colours.test.js` + 8 `panel-colours.test.js`) | `f9738e5` | **Built:** new **`engine/colours.js`** (`kindOf`, `DEFAULT_TYPE_COLOURS`, `NAMES` = the 16 label names). `config.defaults()` has `typeColours` and `imageSequences: false`. **Settings store:** `config.readSettings` reads only `typeColours` (each kind 0–15, else its default), `imageSequences`, `dev`; every other key (timings, `mediaExtensions`) is ignored silently; a file that can't be read → defaults + one amber Activity line **"Couldn't read your settings, so the defaults are used."** (wording chosen by me, owner can veto). New `config.writeSettings(stateDir, values)` (temp file + rename; writes only those 3 keys). `SETTING_KINDS`/`usable` gone. **Planner 2c rewritten:** a tracked file or sequence clip with no `colouredWith` gets `setLabel` to its kind's type colour; one with `colouredWith` is never repainted, **except** when `state.appliedTypeColours[kind]` differs from Settings and the item still wears the old colour (`recolour: true`). The plan returns `appliedTypeColours` (= Settings) only when no recolour was planned, so a recolour spread over several budgets settles by itself, like `appliedRevision`. Bin colouring removed. A folder's own `label` and `imageSequences` are ignored; the planner reads `config.imageSequences`. **Adopted items (D22):** memory records `cameIn: "imported"` (import) or `"adopted"` (observation). An adopted, uncoloured item is coloured only if it wears Premiere's colour for its kind: the learned list `memory.premiereColours[kind]` (top level of the project memory, repaired on load), else the colour most of this folder's undecided adopted items of that kind wear (a tie = none). Otherwise the plan lists it in `leftColours` and memory sets `colouredWith: null` (decided, left alone). The first cycle after a mirror import sees Premiere's own colour: the plan returns it in `learnedColours`, panel-host adds it and logs **"Premiere gives new video items colour 3"** (log only, not Activity; phase 9 reads it). **Memory:** `colouredWith` and `cameIn` survive record rewrites (`remember`), sequences keep `colouredWith`; folder block `appliedTypeColours`; `applied.recoloured` {kind: {count, label}} and `applied.coloursSettled` (saves memory). **Panel:** `onTypeColour(kind, label)` and `onImageSequences(on)` handed to `createUi` (ui.js ignores them until phase 7 draws Settings): they write the store, update `config` and every folder's config, then check at once. Activity **"Recoloured 2 video items to Blue"** ("image sequence" for sequences; one line per check, so a recolour bigger than one budget (20) gives several lines). Seam values that are `undefined` no longer override the store. `index.html`: `panel-host.js?v=19` (ui.js unchanged). **Harness:** `boot()` returns `handlers()` (what panel-host gave `createUi`); `dev` is passed only when a test gives it, so the store's `dev` now counts in tests. **Order changed:** test 10 (the store) was done right after test 4 was seen failing, because test 4 needed the new reader. **Not seen failing first:** test 8 (bins): the bin code had already gone with the rewritten planner test, which was seen failing; the rewritten panel-activity settings test (written after the reader). Test 3 was made to fail by removing the `colouredWith` check for one run, test 6 by making the planner ignore `appliedTypeColours` for one run (both restored from a copy, not git). **Rewritten:** planner "labels: a tracked item whose colour differs from the folder's…" → "…gets its type colour once…; one the mirror already coloured is never repainted"; "labels: no label set, or a colour the index could not read…" → "a colour the index could not read means no setLabel"; "labels: the bins the mirror made get the folder's colour…" → "bins are never coloured…"; "labels: an imported sequence's clip is labelled…" → "…gets the image sequence colour, once"; "sequences off…" now also shows a hand-made sidecar's `imageSequences` is ignored; the other sequence tests turn the switch on with `config: { imageSequences: true }` (new `run({ config })` option). host-driver "second tick: nothing to do…" → "only the type colours…; the third has nothing to do"; "two folders… end to end", "step 7: a grown sequence…" and "step 9 end to end" get one extra tick for the colours; "step 7 end to end… turns the folder's colour" → "…each item gets its type colour" (png Rose 6, sequence Iris 1, bins 0), sequences on through config. panel-contract "an image sequence lands… folder's colour…" → "…image sequence colour…", sequences on through `settings: { imageSequences: true }`. panel-status "the last change grows older" waits for the colours first (colouring is a change). panel-activity "Activity: a settings file value ignored" → "settings that can't be read are one amber line; old keys are ignored with no line". settings.test.js rewritten (its header lists what each old test became). memory.test.js needed no change. **For phase 9 (flagged):** the README's settings.json table and its "Colour label" folder setting are out of date (timings and media types are gone; colours are per kind, in Settings). `dryrun.js` doesn't read the store (sequences off, default colours); fine for a developer tool. The folder settings screen in ui.js still edits `label` and `imageSequences`, which now do nothing (phase 7/8 removes it). `watchconfig` still validates them. **Verify:** `grep "binLabels\|target: \"bin\"" planner.js` finds nothing. `safetyScanMs`/`watchDebounceMs` appear in config.js only in `defaults()`. `git diff` of `extension/jsx`, `ui.js`, `fixname.js` empty. New writes: only `config.writeSettings` (the store). All changed files CRLF. |
| 6. Skipped folders and extra folders | done | 428 / 13 / 8 (suite run 4 times, all 428/0; 429 + 13 new − 14 removed, see below) | `0f8347f` | **Built:** sidecar: `skipped` (list of folder paths from the folder's root) on `home` and on each `folders[i]`; `resolve`/`homeFolder` put it in `rules.skipped`; the scanner's new `skippedPaths` option skips those folders (case-insensitive, whole path), and `panel-host` `scanFolder` and `dryrun.js` pass it. A folder's **root** skipped = `enabled: false` (an extra folder) or `home.enabled: false` (the home row); nothing new was added for it. **Deleted bin (D13):** the planner still plans nothing for that folder in the check that sees it, and each `deletedBins` entry now carries `folderRel` (new `folderOfBin`: the shallowest folder that maps to that bin, alias-aware; none = `""`, the root). **An empty mirror bin deleted** (a bin for an empty folder, D5) now counts too, while its folder is still on disk; before, it was just made again every check (new planner test). `panel-host` `skipDeletedBins` writes the skip (`writeSkip`: creates a sidecar with `home: { enabled: true }` when there is none), forgets what was tracked there (new `memory.forgetUnder(block, rel, binPath)`: files, absent, failures, retries, approvals, left out, sequences, and the bins made at or under it) and says **"Stopped syncing 0 - Export (you deleted its bin)"** (the folder's own name for a root). **Stop syncing / Turn back on:** `setSkipped(id, rel, on)`, handed to ui.js as `onStopSyncing(id, rel)` / `onTurnBackOn(id, rel)` (no `rel` = the folder itself); log line only, no Activity line. **Folder rows** in the view carry `state: "syncing" \| "skipped"` and `skipped: [rel]` for phase 7's tree (`status` kept for today's ui.js). **+ Add folder:** a folder inside the home folder is refused with **"That folder is already part of the home folder"**; one holding it, **"That folder already holds the home folder"** (only when the project has a home folder, on or off). `watchconfig.addFolder` refusals are plain: **"That folder is already inside SFX"**, **"That folder already holds SFX"**, **"That folder would fill the same bin as SFX"**. **Remove folder:** sidecar entry out, memory block dropped, nothing asked, log line "Removed the folder X from this project. Its items stay." (no Activity line). **Removed:** `unwatch.js` (+ its test), the unwatch and deleted-bin cards in `needsyou.js` (it now builds only risky home and mass removal), `answerUnwatch`, `recreateFolder`, `stopAfterDelete`, `pauseForDeletedBins`, `pauseFolder`/`resumeFolder` (Pause one folder only, R3) and their handlers, `watchconfig.pauseFolder`/`PAUSE_WORDS`/`pausedReason` handling, the `btnPauseFolder` button and its ui.js code, ui.js `binDeleted` drawing. The settings view's "Stop watching…" button now reads **Remove folder** (phase 7 removes the screen). `memory.js`: folder blocks lose `pausedAt` and `deletedBins`, and `pending.unwatch` goes; an old file that has them loads and they are dropped. `index.html`: `ui.js?v=17`, `panel-host.js?v=20`. **Harness:** `boot()` returns `lastView()` (the last view panel-host handed to ui.js). **New tests:** `panel-skipped.test.js` 10 (plan tests 1–10), planner 1 (empty bin), needsyou 1 ("a risky home folder is one entry", replacing the removed cards' coverage of build()), and test 11 is the rewritten memory test. **Seen failing first:** 1, 3, 4, 7, 9, 11, the planner `folderRel` asserts, the empty-bin planner test, and the two plain-wording watchconfig asserts. **Not seen failing first:** 2 and 5 (their code came with tests 1 and 3; each made to fail for one run by breaking `folderOfBin` / the root switch-off, restored from a copy), 6 and 8 (Add and drop already worked: guards), 10 (code came with 1 and 4; the planner's root `folderRel` assert covers it). **Rewritten (test 12):** needsyou "a folder whose bin was deleted…", "an unwatch question…", "…Remove anyway for each" → removed, covered by panel-skipped 1 and 9; "every entry of every kind" now expects massRemoval, riskyHome. memory "a block from before step 9 gains deletedBins" + "…before folder pausedAt existed…" → one "an old memory file with a folder's pausedAt and deletedBins still loads, without them". watchconfig "a folder paused because its bin was deleted says so…" → "skipped folders come from home.skipped and a folder's own skipped; an old bin-deleted pause is just switched off"; the overlap and same-bin tests check the plain sentences. panel-contract "a folder inside the project's folder is saved relative…" now uses a hand-made setup (a home folder refuses it); "'Watch this project's folder' adds it…" → "…is refused as part of the home folder, and when it would overlap"; "unwatch -> Keep everything" → "Remove folder in a hand-made setup… nothing is asked"; "unwatch -> Remove…Remove anyway" → removed (R5); "a folder whose bin was deleted is asked under Needs you with Recreate…" → "a hand-made folder whose bin was deleted is skipped with no question; Turn back on brings the files back"; "after a deleted bin, Stop watching…" → "a hand-made folder's nested bin deleted skips only that subfolder". panel-folders "Pause this folder only…" and "a paused folder stays paused…" → removed (R3; Stop syncing replaces it: panel-skipped 4 and 5); "a sidecar from an older version with enabled: false…" → "…shows that folder as skipped, and Turn back on sets enabled back to true"; the overlap test checks the plain sentences. panel-activity "a watch folder added and stopped" → "a folder added; Remove folder is said in the log only"; "Pause and Resume, of the mirror and of one folder" → "Pause and Resume". unwatch.test.js (6 tests) → deleted (R5; panel-skipped 9). **Not done here (on purpose):** the folder settings save/re-file tests in `panel-folders` are unchanged: the settings screen goes in phase 7 and the re-file in phase 8 (rule 1). **Choices made (owner can veto):** the wordings "That folder already holds SFX", "That folder already holds the home folder" and "That folder would fill the same bin as SFX" (the plan gives only "…already inside Footage" and "…part of the home folder"); Stop syncing, Turn back on and Remove folder get a log line, not an Activity line (screens.md section 12 has none for them; the old "Stopped watching Footage" used words CONTEXT.md avoids); an empty mirror bin deleted counts as deleted (so an empty bin you *rename* in Premiere is treated as deleted: its folder is skipped and the renamed bin stays); a stale `pausedReason` in an old sidecar is left in the file (read as nothing). The watcher still wakes up for changes in a skipped folder (costs one scan, finds nothing). **Verify:** `git grep -E "pausedReason\|bin-deleted\|unwatch" extension/` finds only `memory.js`'s line that drops `pending.unwatch` from old files. `unwatch.js` and `unwatch.test.js` deleted. `extension/jsx` unchanged. Changed files CRLF (`panel-folders.test.js` was LF in the working copy; converted). |
| 7. The new panel | done | 429 / 17 / 17 (suite run 3 times, all 429/0; 428 + 17 new − 16 removed) | `be1b4c9` | **Built:** `index.html` rewritten from screens.md (header with project name and gear; status box; problems line `#btnProblems`; question box `#question`; dashed `#unsavedBox`; `#binsCard` with the Bins heading, **Open home folder**, `#tree` (`role="tree"`), `#binsNote` and the colour key `#btnColourKey`; developer tools inside the main view; footer Pause / + Add folder / Activity ›; views `#problemsView`, `#settingsView` (5 selects `colVideo`…`colSequence` with swatches, switches `btnSequences` / `btnDevTools`, `role="switch"`), `#activityView` with **Check now** (id `btnScan`, kept so `whenReady` still works), Open log file, Copy details). Gone: `#folderSettings`, the header ⋯ menu, Preview, Needs you, the Not set up drop zone, Choose a folder… / Watch this project's folder, the drop hint, the folder list. `ui.js` rewritten: `statusFor` (new wording), problems line + list, the question (Show files / Hide files: three, then "… and N more"), the **bin tree** (each row made once, keyed by folder; a count change rewrites only that text; closed rows stay built but hidden; open rows, the open menu and the buttons survive a check), the row ⋯ menu (Open in Explorer, Stop syncing / Turn back on, Remove folder on top rows that aren't home; Escape, a click outside or a choice closes it), Settings, Activity (time column, then the sentence; warn/bad lines coloured). `panel-host.js`: the view now carries `tree` (`buildTree`: folder rows + their last scan's `dirs` (`knownDirs`, kept in `remember()`) + skipped paths; counts from memory `files` and imported `sequences`, totalled up; `adding` from the loop's pending imports while `status.adding > 0`), `addingInto`, `homePath`, `problems` (with `since`: first seen this session), `question` (`needsyou.build()[0]` + `files`), `settings`. New handlers: `onProblem`, `onOpenFolder`, `onOpenHome`, `onDevTools` (saves `dev` in the store). Removed from panel-host: `problemCard`, `exampleFor`/`exampleRel`, `watchProjectFolder`, and the handlers `onPreview`, `onWatchProjectFolder`, `exampleFor`, `onPreviewRefile`, `onSaveFolder`. **Left for phase 8 (no longer reachable from the UI):** `previewOnly` (still called by `editSidecar`), `previewRefile`, `saveFolder`, `folderLabel`. `index.html`: `ui.js?v=18`, `panel-host.js?v=21`. **Bug found and fixed:** each button of a question had its own "answered" flag, so Keep them still answered after Remove (panel-needsyou caught it); now one flag per box. **Harness:** the DOM stub has `removeAttribute`; new helpers `byClass`, `treeRows`, `rowNamed`, `questionText`, `problemsLine`; `activityOf` returns `{ kind, text, when }` (kind = the sentence's class: "", good, warn, bad). **New tests:** `panel-main.test.js` 12 (plan tests 1–11; test 7 split into mass removal and risky), `a11y.test.js` 4 (roles and names of the tree, question, switches and colour key; the reduced-motion rule; removed words (test 13); every CSS colour named in screens.md, swatches too) and the icon-name test updated (test 12). All panel-main tests seen failing first; the 5 static tests were seen failing by running them against HEAD's `index.html`/`ui.js` (restored from a backup copy, not git). **Rewritten (test 14):** panel-status (all 9: "Up to date" → **All synced**; detail "N files · last change …"; unsaved → section 8 wording and the dashed box, no drop zone; offline → green dot, amber note "Music is offline. Nothing is removed meanwhile." and the row "offline · 1 file kept"; error → empty detail and a red problems line; buttons-same uses the problems list). panel-pause: the Paused detail from section 7, the warm box, no "Paused since…" (screens.md has none); "the ⋯ menu offers Scan now, Preview…" → "a row's ⋯ menu… Escape, a click outside, or a choice closes it". panel-needsyou: "Remove 11 items answers once" now on the question box; "N things need you…" → "a question says Waiting for your OK; once answered, a problem left over is only the problems line". panel-look: all 3 rewritten (walks Problems, a row menu, Settings, Activity; each sub-view has Back + title; the Bins heading with Open home folder). panel-folders 16 → 4: "each folder row shows…" + "a row says where its files go…" → "a hand-made setup: each folder is a top row marked added…"; "a re-file is never asked under Needs you" → "…never asked any more"; the enabled:false and overlap tests read the tree / `#binsNote`; **removed with the settings screen (R2):** clicking a row opens settings, the example, saves at once, the hold, Apply and move, New files only, Cancel, More options, the bin path box, unsaved changes survive a check, a refused change in the settings view (the re-file engine stays covered by planner tests until phase 8). panel-contract: `needsYou()` = question + problems list; detail wording; "an adopted item is tracked…" reads `status.plan.stats.adopts` (no Preview); "adding a folder starts the mirror" uses + Add folder; Remove folder and the markup-name test use the tree; the ids check also reads ui.js's `$("id")`; **removed:** "'Watch this project's folder' is refused…" (button gone; the refusals are panel-skipped test 7 and the panel-folders overlap test). panel-activity: colours by class; Remove folder from the row menu; **removed:** "Preview changes adds one Activity line…" (R1; `dryrun.js` keeps the preview) and "the ⋯ menu's Activity opens…" (the footer link covers it). panel-decides, -home, -skipped, -problems, -answers: `#needsYou` → `#question` / `#problemsList` only. **Choices made (owner can veto; screens.md doesn't cover them):** problems line text "N file(s) couldn't be added", "Couldn't check the project" when a check failed, both joined with " · "; a gave-up refresh/move counts as "couldn't be added"; the Problems screen goes back to Main by itself when its list empties; a problem's time is when this session first saw it; an overlapping hand-made folder's row reads "not syncing: it overlaps Old"; + Add folder refusals show in red under the tree (`#binsNote`); "Into the top of the project" when the files go to no bin; the Adding detail names the bin most of the pending files go to; rows open at first: the home row and its direct subfolders, plus every row on the way to a folder filling up (they stay open after); Open home folder is hidden in a hand-made setup; the gear is the ⚙ character and the row menu ⋯ text (no SVG: `createElement("svg")` doesn't make SVG); "Not mirroring" (a hand-made sidecar that can't be used) kept from before. **Verify:** suite 429/0 (3 runs). `grep innerHTML ui.js`: the header comment only. Headless Chrome (`--headless=new` has a minimum window width, so each preview page set its `body` to 380 / 280 px inside a 520 px window): Main, Adding, Problem, Problems list, Mass removal (files open), Risky, Paused, Unsaved, Nothing to copy, Skipped with its menu open, Settings, Activity, at 380 and 280. Compared by eye with `docs/design/screens/*.html`: same layout, text and order. **Fixed after the first shots:** at 280 px the "+12" ran under the ⋯ (the count and +N are now `flex: none`; only the name shortens). **Differences left on purpose:** Activity times past an hour read "today 14:34" (the 2026-11-28 rule) where the mockup says "1 h ago"; at 280 px the risky row's name shortens to "De…" beside "waiting for your OK" (full name on hover); folder and chevron icons are CSS shapes, not the mockup's SVGs. Nothing cut off or overlapping at 280 px. Colours: an a11y test checks every CSS hex (alpha suffixes allowed) against screens.md; no `rgba()`. Preview pages and shots are in the scratchpad only. `extension/engine` and `extension/jsx` unchanged. All changed files CRLF. |
| 8. Strip what is no longer used | done | 414 / 4 / 2 (suite run 3 times, all 414/0; 429 + 4 new − 19 removed, see below) | `57b3ebb` | **Removed (in the plan's order):** (1) Preview: `previewOnly`, the `previewPlan` state and its resets, the `readOnly` flag of the plan view, the "run Preview again" step in `editSidecar`. (2) Re-filing: `refile`/`move` in `config.autoApply`; the planner's section 2d, `stats.moves`/`refileQuestions` and the returned `appliedRevision`; memory's `pending` (whole key), folder `appliedRevision`, `applied.revisionSettled` and the `move` result; panel-host `previewRefile`, `saveFolder`, `folderLabel`, the `appliedRevision` hand-over and the "re-filing" save reason; the "re-filing keeps failing" wording in `problems.js` and panel-host's gave-up verbs; `dryrun.js` `move`/`refile` lines. (3) `watchconfig.updateFolder`, `EDITABLE`, `PLACEMENT`. The sidecar's old fields are still read and validated (`target`, `subfolders`, `looseFilesBin`, `allowedExtensions`, `ignoreFolders`, `label`, `imageSequences`, `revision`); `addFolder` still writes `revision: 1` (left as is: harmless, and the file stays readable by older Bin Sync builds). (4) Legacy ads: `migrationDoc`, `migrationApplies`, `migrateIfNeeded`, panel-host `legacyRoot` and the seam's `legacyAdsRoot`, `dryrun.js --legacy-root`. (5) `needsyou.js` and `needsyou.test.js`: its `build()` (the mass-removal and risky home folder questions, same words) moved into **`questions.js`** (`questions.build`); panel-host uses `modules.questions`. (6) Old answer kinds: memory no longer clears `bin:`/`seq:` answers after work, panel-host's `approvalKey` is gone (answers key by `rel`), and **an old file's `refile`, `bigImport`, `bin:…` and `seq:…` answers are dropped when it loads** (`repairFolder`); a removal's Keep stays. (7) `jsx/spike.jsx` and the spike tools untouched. Also: panel-host and fixname header comments no longer name removed features; `index.html` `panel-host.js?v=22`. **Harness:** `boot()` keeps its `legacyRoot` option (default: the temp tree) but now writes the old migration's hand-made sidecar itself (root target, nest, loose files in "ads", random id) before the panel opens, when the project is inside it and has no sidecar or moved-aside copy. So every older test keeps the setup it was written against. **New tests:** memory "an old memory file loads, without the parts of removed features, and keeps a removal's Keep" (a whole old file written as text: `pending.refile`/`unwatch`, `appliedRevision`, `pausedAt`, `deletedBins`, five answer kinds; seen failing first on the answers); questions.test.js 3 (mass removal, risky home, only those two kinds; moved from needsyou.test.js, seen failing first: `build` missing). **Not seen failing first:** the old hand-made sidecar read from a temp file (added to watchconfig "an old hand-made sidecar keeps its folders exactly…"; a guard). **Rewritten:** planner "re-file: no settles the revision…" → "a hand-made sidecar's placement changed by hand moves nothing, and a new file follows the new setting"; "a mirror bin that still holds items…" drops its revision; `refileSetup` → `nestedSetup`. memory "an old memory file with a folder's pausedAt and deletedBins…" → the new old-file test above; "a removal forgets both the absence and the answer" drops its `bin:` answer; "a confirmed extendSequence records the longer range and forgets the answer" → "…records the longer range". host-driver "step 9 end to end: nest -> flatten, yes moves…; a renamed bin is followed" → "step 9 end to end: a renamed bin is followed" (d.wav now lands in Sound FX/Hits: nesting kept). panel-contract "opening another project mirrors the folder into it too…": the second project has no sidecar now and mirrors its home folder (memory block `home`). panel-folders "a re-file is never asked any more" edits the sidecar by hand instead of `updateFolder`. dryrun: test 1 → "no sidecar previews the home folder against the index, and writes nothing"; test 2 writes the hand-made sidecar with `folders.entry`; `--legacy-root` dropped from all calls. tool-path: "no legacyRoot, legacyAdsRoot or migrateIfNeeded in panel-host" instead of `var legacyRoot = null;`. answers-memory uses `questions.build`. **Removed, with what covers them:** planner "re-file: a placement change asks once…", "…yes moves them…", "…an answer about an older revision…", "…nothing to move settles…" (R2); memory "a settled re-file records the revision…" (R2); watchconfig "updateFolder changes one folder…" and "updateFolder refuses a bad value…" (R2; bad values: "a sidecar with invalid fields is reported…" and the ignoreFolders pattern tests; a shared target: "two folders aimed at the same bin…"); watchconfig 3 "migration: …" and panel-contract "a project inside ads/ gets its sidecar on first sight…" (ADR 0009: panel-home.test.js); needsyou.test.js 7 → questions.test.js 3 (the "make no entry", removed-in-project, moved-in-project and re-file cases are inputs of "only the mass removal and the risky home folder are questions…"). **Verify:** grep finds only `memory.js:131` (drops old answer kinds on load) and `memory.js:209` (drops an old file's `pending`): both deliberate reads of old files. `memory.js` `retireLegacy` (v1 `state.json`) is also an old-file read, not hit by the grep. Lines, `extension/js/*.js` + `extension/engine/*.js`: **7,435 before → 7,077 after** (−358); with `jsx/*.jsx` and `index.html`: 8,942 → 8,584. Old state: the memory test above and the watchconfig file read. `ui.js`, `jsx/`, `protocol.js` unchanged. All changed files CRLF (`fixname.js` was LF in the working copy; converted). **Left on purpose (owner can veto):** `protocol.js` and `binsync.jsx` still know the `move` verb (Premiere side, rule 7; nothing sends it); panel-host's `consented`/`startDecision` start gate (still how a project starts by itself, not a removed feature); the README still lists `needsyou.js` (phase 9 rewrites it). |
| 9. Docs, package and the one Premiere run | done | 415 / 1 / 1 (the Events fix below; suite 415/0) | | **Docs:** `README.md` rewritten (one-paragraph intro; Using it: open a saved project, the home folder rule with an example layout, the main screen, extra folders, Stop syncing, Settings, what it decides by itself, the two questions, problems; What it never does (ADR 0008 exception; in-use and offline guards); Older projects; the files it keeps (the Settings store replaces the settings.json table); Layout with the current module list; the dry run without `--legacy-root`). New `docs/images/main.png` (380 × 560): the real `index.html` + `ui.js` drawing the view `boot()` produced for an example `My First Ad` layout (14 files, All synced), shot in headless Chrome and cropped. `SESSION.md` rewritten: status table (screens.md wording, from `ui.js` `statusFor`), the bin tree rows, a normal run, what it decides by itself (with the exact Activity lines), the two questions, problems, If something looks wrong, what is proven, rollback. `CONTEXT.md`: **Skipped folder** now covers Stop syncing and Don't copy, **Settings** names the image sequences switch, **Bin tree** names the home/added pills, new **Colour key** and **Developer tools**, **Problem** names the problems line and Hide. **Package:** manifest 0.4.0 (bundle and extension); `dist\bin-sync-0.4.0.zip` holds `extension/` (`CSXS`, `engine`, `icons`, `js`, `jsx`, `index.html`), `install.cmd`, `install.ps1`, `INSTALL.txt`; `install.ps1` (copy) ran and verified. **Bench:** `C:\Temp\binsync-simple\Ad\` made by a scratchpad script (ffmpeg, Pillow, a hand-written flat PSD; nothing copied from real folders): `0 - Export/Ad v1.mp4`, `2 - Footages/A001.mov`, `2 - Footages/BROLL/broll 1.mp4`, empty `2 - Footages/Day3`, `3 - Assets/Audio/music.wav` + `whoosh.wav`, `3 - Assets/Image/logo.png` + `badge.png` (a JPEG), `3 - Assets/Graphics/title.psd`, empty `1 - Project Files` and `4 - Other`, junk `._0 - Export` and `0 - Export/._Ad v1.mp4`. `dryrun.js` on it: 10 bins, 7 imports, 2 files skipped, 1 mismatched (badge.png → badge.jpg). **No `.prproj` can be made without Premiere,** so the owner creates `Ad.prproj` in `1 - Project Files` at the start of the run. **Premiere run (2026-11-30, 16:32–16:38, Premiere 26.5.1, log `panel-2026-11-30.log`; the owner made `Ad.prproj`, did the steps in one go and said "looks good" for P2 and P8):** **P1 pass:** `Escape self-test: 9 vectors agree`; watch folder `C:/Temp/binsync-simple/Ad`; plan 17 actions, 8 files on disk (both `._` junk files skipped); `Made 10 new bins in Ad`; one file each into `0 - Export`, `2 - Footages`, `2 - Footages ▸ BROLL`, `3 - Assets ▸ Graphics`, `3 - Assets ▸ Image`, two into `3 - Assets ▸ Audio`; empty `1 - Project Files`, `Day3`, `4 - Other` got bins. **P2 pass:** learned lines `Premiere gives new video items colour 1`, `…video items colour 0`, `…audio items colour 2`, `…graphic items colour 3`, `…image items colour 3` (two video lines: the learned list keeps each colour seen; one video item came in with 1, another with 0). Owner: the colours look right. **P3 pass:** `Renamed badge.png to badge.jpg`, then the next plan imported it (`Added 1 file to 3 - Assets ▸ Image`); `badge.jpg` is on disk. **P4 pass:** `whoosh.wav` deleted about 16:34:30; `Removed 1 item whose file was deleted` at 16:35:40, no question. **P5 pass:** `remove 2 - Footages/A001.mov -> refuse: item is used in a sequence` and `Kept A001.mov: it's used in a sequence` at 16:36:40, once; no retry in the later checks. **P6 pass:** `Deleted the empty bin Day3 (its folder is gone)` at 16:34:38, no error. **P7 pass:** `Stopped syncing 4 - Other (you deleted its bin)` at 16:35:38; the later plans hold only the removals, no bin made again (3 more checks to 16:38:41); the skip is in the new `Ad.binsync.json`. The greyed row was seen by the owner only as part of "looks good". **P8 pass:** owner: "looks good". Quiet save at 16:38:40. **Finding (for the owner):** the in-use refusal makes the `Window > Events` line say `Bin Sync: 1 failed - see the panel` (`loop.js` `notifyMessage` counts every `refuse` as failed), but the panel shows no problem for it: it is a Keep, not a failure. **Fixed (owner chose "leave it out"):** new loop test "a removal Premiere refuses because a sequence uses the item is kept, not a failure: the Events line leaves it out" (seen failing first: `…; 1 failed - see the panel`); `notifyMessage` now skips a `remove` refused with "used in a sequence"; any other refusal still counts as failed. Package rebuilt and reinstalled with it (not watched in Premiere again: the refusal itself was P5). **Noted, not changed:** some log-file lines still use old wording (`Ready. The mirror runs for the open project's watch folders, which live in <Project>.binsync.json…`, `Hold on: you deleted 4 - Other…`, `0 waiting for you`); log only, not panel text. |

The baseline on 2026-11-30 is **402 pass, 0 fail** (`node --test --test-timeout=15000 test/*.test.js`).

---

## 0. Read this first

### Documents, and why each one matters

| Read | Why |
|---|---|
| [`CONTEXT.md`](../CONTEXT.md) | **The words.** Rewritten for this redesign on 2026-11-30. New or changed terms: **Home folder**, **Risky home folder**, **Extra folder**, **Skipped folder**, **Settings**, **Type colour**, **Hand-made setup**, **Left out**, **Junk file**, **Mass removal**, **Bin tree**, **Question**, **Problem**, **Remove folder**. Gone: Needs you, Needs a look, Re-file, Big import, Remove anyway, Gave up, Preview, Unwatch, Settings file, Legacy ads folder. Test names, labels and panel text use these terms and never the ones marked _Avoid_. |
| [`docs/adr/0007-safe-changes-run-by-themselves.md`](adr/0007-safe-changes-run-by-themselves.md) | **Why the mirror stops asking.** It replaces 0004 and 0005. It also says what must still be proven in Premiere (bin deletion, unattended removal). Phases 3 and 9. |
| [`docs/adr/0008-mismatched-files-renamed-without-a-click.md`](adr/0008-mismatched-files-renamed-without-a-click.md) | Replaces 0006. The rename's limits stay: one file, known type only, never over an existing file. Phase 4. |
| [`docs/adr/0009-home-folder-with-no-setup.md`](adr/0009-home-folder-with-no-setup.md) | The home folder rule, why it's shaped that way, and why risky places ask. Phase 2. |
| [`docs/adr/0001`](adr/0001-cep-panel-not-uxp.md), [`0002`](adr/0002-identity-by-media-path.md), [`0003`](adr/0003-only-items-under-a-watch-folder.md) | Still in force: stay CEP; items are known by their media path; the mirror touches only items under a watch folder. Nothing here widens 0003. |
| [`docs/adr/0004`](adr/0004-destructive-changes-ask.md), [`0005`](adr/0005-start-on-add-ask-on-big-import.md), [`0006`](adr/0006-panel-may-rename-a-mismatched-file.md) | **Superseded.** Read them only to understand old tests you are rewriting. |
| [`docs/archive/bin-sync-PLAN.md`](archive/bin-sync-PLAN.md), sections 0 and 14 | The verified Premiere facts and past incidents (filler-byte files cause a modal dialog; `importFiles` ignores its target bin; batch timings). **Read section 14 before the Premiere run.** |
| [`docs/archive/ui-redesign-PLAN.md`](archive/ui-redesign-PLAN.md) | The previous redesign (2026-11-28/29). Its progress notes record harness details that still matter: the DOM stub, `boot()`, `findButton`, CRLF files, script version query strings, and how the headless Chrome screenshot was made. |
| [`docs/design/screens.md`](design/screens.md) | The **approved** screens (rewritten in phase 1). Expected panel text comes from here. |
| [`README.md`](../README.md), [`SESSION.md`](../SESSION.md) | User docs, mostly for the **old** panel. The parts phase 3 changed (no big import question; renames, moves, grown sequences, empty bins, left-out items and deleted files handled by themselves; the mass-removal question) were brought up to date on 2026-11-30. Phase 9 rewrites the rest. Do not trust the rest for new behaviour. |

### Where the code is

| What | Path |
|---|---|
| Panel markup and CSS | `extension/index.html` |
| Drawing (no logic, no `innerHTML`) | `extension/js/ui.js` (`createUi(handlers)` returns `{ render(view) }`) |
| Wiring: project, folders, loop, answers, Activity | `extension/js/panel-host.js` (about 1,500 lines) |
| CEP bridge, log file | `extension/js/panel.js` |
| Engine, pure Node | `extension/engine/`: `config.js` (rules, defaults), `watchconfig.js` (the sidecar), `mapping.js` (which bin a file goes in), `scanner.js` + `sniff.js` (reading folders, checking contents), `planner.js` (one folder's actions), `loop.js` (cycles, budget, quiet save), `memory.js`, `questions.js` (the two questions), `problems.js`, `home.js`, `colours.js`, `fixname.js`, `sequences.js`, `watcher.js`, `dryrun.js` (`needsyou.js` and `unwatch.js` are gone: phases 6 and 8) |
| Premiere side (ES3, ASCII only) | `extension/jsx/binsync.jsx` |
| Test harness | `test/helpers/panel.js` (`boot`, `reopen`, `findButton`, `textOf`, `isShown`, `statusOf`, `waitForStatus`, `activityTexts`, `logFileText`, `bootRunning`, `bootFootage`, `bootWithSfx`), `test/helpers/fake-premiere.js`, `test/helpers/fixture.js`, `test/helpers/folders.js` |

**Keep the split:** `panel-host.js` decides, `ui.js` draws. The engine decides what to do and
`binsync.jsx` does it.

### Hard rules while implementing

1. **One phase at a time.** Finish a phase's checks before starting the next. No code for a later
   phase.
2. **Red before green, one slice at a time.** Write one failing test, run it, **watch it fail for
   the expected reason**, then write only enough code to pass. Then the next test. The test lists
   give the order. If a test teaches you something and you reorder, say so in Notes.
3. **A test the new design contradicts is rewritten first, then the code.** Never delete a test
   without writing in Notes which new test covers its behaviour, or which ADR says the behaviour is
   gone. Example: "removal waits for a yes" becomes "an unused item whose file was deleted is
   removed with no question (ADR 0007)".
4. **Expected values come from the spec, never from the code.** Wording comes from the approved
   screens (phase 1). Behaviour comes from this plan and `CONTEXT.md`. Write expected text as
   literals.
5. **Test only at the seams** in section 2. No tests of private functions.
6. **Keep the contract rules.** No `innerHTML` in `ui.js`. Every id a script asks for exists in
   `index.html`. No button is left unwired. Script order stays `panel.js`, `ui.js`, `panel-host.js`,
   `spike2.js`. Bump a script's `?v=` query in `index.html` when you change that script (CEP caches
   it).
7. **ExtendScript (`extension/jsx/`) is ES3 and ASCII only.** This plan should not need it, except
   possibly for reading a removal refusal (it already reports "used in a sequence"). If you must
   touch it, stop and say why first. `test/jsx-parity.test.js` must stay green.
8. **Never touch the owner's real projects or folders.** No test, script or check may read or write
   `B2A4_26`, anything under `C:\Users\rexon\Creative Strategy\`, or `C:\Rishabh\ecom uni\`. Those
   paths are named in this plan only as **examples of the layout**. Tests use temp folders. The
   Premiere run uses a throwaway copy under `C:\Temp`.
9. **Git: ask first, always.** Run `git rev-parse --show-toplevel` and check it prints
   `C:/Users/rexon/premiere-bin-sync`. Never create a branch, commit, push or open a pull request
   without the owner's explicit yes. At the end of each phase, show one short list (repo, branch,
   action) and wait. Suggested: one branch `simple-redesign`, one commit per phase.
10. **Manual checks only when truly needed** (the owner's standing rule). Do not hand the owner
    rounds of Premiere checks. Everything that can be checked by tests, the log file, or a headless
    Chrome screenshot is checked that way. The plan has exactly one owner review (phase 1) and one
    Premiere run (phase 9).
11. **Talk to the owner simply.** Plain words, short sentences, no jargon.
12. **If neither the plan nor `CONTEXT.md` nor the approved screens cover a case, stop and ask.**
    Do not invent behaviour or wording and carry on.
13. **Files are CRLF** (`core.autocrlf=true`). Keep them that way.

### Working across chats

The plan won't fit in one conversation. Plan on **one phase per chat**.

- **Starting:** read this file top to bottom, then the Progress table. The first phase not "done"
  is yours. If it says "in progress", read its Notes, run the suite, and carry on from the first
  unwritten test in its list.
- **Ending a chat or phase:** update the Progress table: status, test counts, commit, and in Notes
  anything the next agent must know (tests rewritten and what each replaced, surprises, open
  questions). **The table is the only handover.**
- **Mid-phase:** leave the suite green, or write exactly which test is red and why.

### Running the tests

```
node --test --test-timeout=15000 test/*.test.js
```

From the repo root. A panel test that starts the mirror must pause or stop it before it ends, or
node stays alive.

---

## 1. Decisions (locked; from the interview, with the reason for each)

### The core idea

| # | Decision | Why |
|---|---|---|
| D1 | **Simplicity is the goal.** Easy enough for someone with ADHD: one glance to know it's fine, almost nothing to decide, nothing nested. Features the owner won't use are removed. | Owner: "this extension is simply unusable… I feel like we over-engineered this extension." |
| D2 | **It works out of the box.** A saved project mirrors its **home folder** at once, with no setup and no question (except a risky home folder, D6). | Owner: "the extension should work out of the box and not ask the user for each little thing." |

### The home folder (ADR 0009)

| # | Decision | Why |
|---|---|---|
| D3 | **Home folder rule:** if the folder holding the `.prproj` has "Project Files" in its name (case-insensitive), the home folder is the folder above it. Otherwise it is the folder holding the `.prproj`. | The owner's layout is `<Ad>\0 - Export`, `1 - Project Files\<ad>.prproj`, `2 - Footages`, `3 - Assets`, `4 - Other` (example on disk: `C:\Rishabh\ecom uni\Dog Friendly Co - BATCH#55 - My First Ad - Video\`). "Always one level up" could grab a folder full of unrelated work. |
| D4 | **Bins at the top of the project, named exactly as on disk**, numbers kept ("0 - Export", "2 - Footages"). Nesting kept. | Owner chose "keep as-is": Premiere sorts bins by name, so the numbers keep the order. |
| D5 | **Every subfolder gets a bin, empty ones included** ("4 - Other" exists even when empty). | Owner chose "yes, always": the layout always matches the folders, and new files have a place to land. |
| D6 | **A risky home folder asks once.** A home folder is risky if it is a drive root, the Desktop, Documents, Downloads, or the user folder itself, or if it holds more than 500 media files. One question: copy it, or don't. | Owner chose "ask once if risky". Without it, a project saved on the Desktop would pull in the whole Desktop. |
| D7 | **Old projects keep their setup.** A project whose sidecar already lists folders (a **hand-made setup**, like B2A4_26) works exactly as before and never gets a home folder. | Owner chose "keep their setup". |
| D8 | **Extra folders:** one "+ Add folder" button. Each extra folder becomes one **wrapper bin** named after it, subfolders nested inside. No settings per folder. | Owner chose "yes, one Add button" (example: a shared "2. Editing Resources" folder). |

### What it decides by itself (ADR 0007, ADR 0008)

| # | Decision | Why |
|---|---|---|
| D9 | **Almost never ask.** It follows renames and moves on disk, updates grown image sequences, deletes empty mirror bins whose folders are gone, and fixes wrong extensions (D14). | Owner chose "almost never ask". |
| D10 | **A file deleted on disk:** its item is removed quietly **if no sequence uses it**. If Premiere refuses because the item is used, it is kept (it shows offline), with no question and no retry. The removal grace (5 scans **and** 60 s) and the offline-folder rule stay. | Owner chose "remove if unused". The grace and offline rules are what stop an unplugged drive from emptying a project. |
| D11 | **Mass removal asks.** More than 10 removals due at once (across the whole project, in one cycle) become one question: remove them, or keep them. "Keep" is remembered and not asked again for those files. | Owner chose "more than 10". A lot vanishing at once is usually an accident. |
| D12 | **An item removed in Premiere stays out** (**left out**), with no question. If the owner drags the file back in by hand, it is **adopted** and tracked again. | Owner chose "no, drag it in by hand". |
| D13 | **A mirror bin deleted in Premiere:** that folder becomes a **skipped folder** for this project. No question. It shows greyed out in the bin tree with "Turn back on". | Owner chose "respect it" and "greyed out in the tree". |
| D14 | **A mismatched file is renamed on disk by itself** to the type its contents show, then imported. If the type is unknown, or the new name is taken, it becomes a **problem**. | Part of "almost never ask" (owner accepted "fixes wrong file extensions"). ADR 0008. |
| D15 | **Problems never ask.** A file that can't be added, or a failed check, appears in one small **problems** list ("2 files couldn't be added ›"), with Try again and Show in Explorer. | Owner chose "one small problems list". |
| D16 | **Junk files are skipped silently:** Mac leftovers (`._*`, `.DS_Store`), as well as Premiere's own files and half-written downloads (already skipped). | Found on disk: the owner's folders hold `._0 - Export` and similar files. Today these would be flagged as broken files. |

### Colours

| # | Decision | Why |
|---|---|---|
| D17 | **Type colours set by Bin Sync, not Premiere's.** Defaults ("Familiar"): Video **Iris** (1), Audio **Caribbean** (2), Image **Rose** (6), Graphic **Yellow** (15), Image sequence **Iris** (1). Changeable in Settings. The same on every project on this PC. | Owner chose "Bin Sync's own" and the "Familiar" set. The numbers are Premiere's label indexes (see `index.html`'s old colour list: 0 Violet … 15 Yellow). |
| D18 | **Media kinds by extension:** Video `.mp4 .mov .m4v .mkv .webm .avi .mxf .wmv`; Audio `.wav .mp3 .m4a .aac .aif .aiff .flac`; Image `.png .jpg .jpeg .gif .webp .tif .tiff`; Graphic `.psd .ai`; Image sequence = a clip made from numbered stills. | The current `MEDIA_EXTENSIONS` list in `config.js`, split into kinds. |
| D19 | **Bins are not coloured.** | Owner chose "leave bins alone". |
| D20 | **A colour is set once, when the item comes in.** A colour picked by hand in Premiere is never changed back. | Owner chose "leave it alone". Today the planner repaints every cycle (`planner.js` section 2c). |
| D21 | **Changing a type colour in Settings recolours items still wearing the old type colour**, and leaves hand-picked colours alone. This happens in the open project at once, and in any other project the next time it opens. | Owner chose "recolour, skip hand-picked". |
| D22 | **Adopted items are coloured once too**, unless they already wear a colour other than the one Premiere gives that kind of media. | Owner chose "yes, colour them once". How "the one Premiere gives" is known: see phase 5. |

### Screens

| # | Decision | Why |
|---|---|---|
| D23 | **Main screen = status + bin tree.** Status line on top; the problems line under it (only when there are problems); a question card (only when there is one); then the **bin tree** with live file counts; Pause and "+ Add folder" at the bottom; "Activity ›" link. | Owner picked "Status + bin tree" from three options. |
| D24 | **Tree rows:** a click opens and closes the row. A ⋯ menu on each row: **Open in Explorer**, **Stop syncing** (or **Turn back on**), and **Remove folder** (extra folders only). | Owner chose "expand + small menu". |
| D25 | **Settings (⚙):** the type colours, an image sequences switch (D27), and a "Show developer tools" switch at the very bottom. | Owner chose "a Settings screen" and "switch at bottom of Settings". |
| D26 | **Activity stays.** **Developer tools stay** (hidden unless switched on). | Owner kept both. |
| D27 | **Image sequences are off by default**, with one switch in Settings for every project. | Owner chose "off by default". Numbered stills like `safezone_1.png … _3.png` would otherwise merge into one clip. |
| D28 | **"Open home folder"** button: opens the home folder in Explorer. | Owner picked it from the extras. |
| D29 | **The status dot pulses blue while files are coming in.** (Premiere doesn't let a panel animate its tab icon, so the dot is inside the panel.) It does not pulse when the user has asked the system for reduced motion. | Owner picked "working pulse" from the extras. |
| D30 | **Mockup first.** A clickable mockup is approved by the owner before any panel code changes. | Owner chose "yes, mockup first". |

### Removed

| # | Removed | Why |
|---|---|---|
| R1 | **Preview changes** (the ⋯ menu item and the panel's preview code). | Owner picked it to lose. |
| R2 | **Per-folder settings** (the folder settings screen: Put its files in, Subfolders, colour, file types, skip folders, the image sequences checkbox, the re-file hold). | Owner picked it to lose. Hand-made setups keep the settings their sidecar already has; nothing can edit them any more. |
| R3 | **Pause one folder only.** One Pause for everything stays. | Owner picked it to lose. |
| R4 | **The big import question.** Only the risky home folder question (D6) remains. | Owner picked it to lose. |
| R5 | **Removing items when a folder is removed.** "Remove folder" just stops; items and bins stay. | Owner picked it to lose. |
| R6 | **The hand-edited `settings.json`** (timings, media types). Timings are fixed. The Settings screen saves its own choices (phase 5). | Owner chose "a Settings screen" over "screen + JSON". |
| R7 | **Every old question kind** except mass removal and risky home folder. | ADR 0007. |

### Choices Claude made (the owner saw these in the summary on 2026-11-30 and did not object)

- **`0 - Export` is copied in**, as the owner asked. A file still being exported is skipped until it
  has settled (the existing settle rule).
- **Old projects' per-folder colours are replaced** by the type colours.
- **Type colours and the image sequences switch are per PC.** Extra folders, skipped folders and the
  risky-folder answer are per project (in the sidecar, so they travel with the project).
- **The quiet save stays:** the project is saved after 2 minutes with no changes.

### Choices made while writing this plan (say if wrong; the owner can veto at the mockup)

- **Files sitting directly in the home folder** (not in a subfolder) go to the top of the project,
  with no bin. (The owner's layout has none, apart from junk files.)
- **The ⋯ menu in the header goes.** Activity opens from the footer link. **Open log file**, **Copy
  details for a bug report** and **Check now** (today's "Scan now") sit at the bottom of the
  Activity screen.
- **A problem has a quiet "Hide"** so it doesn't sit there forever. A hidden problem comes back only
  if it happens again for a new reason.
- **The risky-folder "Don't copy"** turns the home folder off for this project. The home row stays in
  the tree, greyed out, with "Turn back on" in its ⋯ menu (the same as a skipped folder).
- **"Stop syncing" on the home row** turns the home folder off for this project, the same as "Don't
  copy".
- **The legacy `ads/` migration is removed** (the shipped panel never runs it, and the home folder
  replaces it).
- **The `dryrun.js` command line stays** as a developer tool, updated so it understands home
  folders. It is not in the panel.

---

## 2. Test seams

Tests go only at these edges.

| Seam | What a test does | Why here |
|---|---|---|
| **S1. The booted panel**: the real panel scripts, loaded the way Premiere loads them, with the mock Premiere, a temp folder tree and a temp memory folder (`boot()` in `test/helpers/panel.js`). | It reads what the owner would read (status, problems line, question card, tree rows, Settings, Activity) and presses what the owner would press (`findButton` by label). It checks the result in the mock project, on disk, in the sidecar and in the memory file. | This is the product as the owner meets it. Most behaviour tests live here. |
| **S2. Engine modules through their exports**: `planner.plan()`, `watchconfig`, `memory`, `config`, `mapping`, `scanner`, plus the new small modules this plan adds (`engine/home.js`, `engine/colours.js`, `engine/questions.js`). | It calls the function with plain inputs and checks the plain output, or the files it wrote in a temp folder. | Rules with many cases: the home folder rule, risky detection, kinds and colours, the mass-removal count. One panel test each then proves the wiring. |
| **S3. Static checks of the shipped files**: `index.html`, `manifest.xml`, `ui.js` as text. | Every field has a label, the status has `aria-live`, icon buttons have names, no `innerHTML`, removed words are gone. | Exact and cheap. |

**Mocked only at the system edge:** Premiere (the existing mock) and the Windows calls (Explorer,
clipboard, opening the log) through `boot({ fakes: { child_process } })`. Nothing inside the engine
is mocked.

**The mock Premiere must learn two things** (phase 0): what colour a freshly imported item gets,
given a per-kind table the test can set (Premiere's own Label Defaults), and refusing to remove an
item marked "used in a sequence" (it may already do this: check `fake-premiere.js` first).

**What the seams can't prove:** how the panel looks (headless Chrome screenshots cover that), and
real Premiere behaviour (phase 9).

---

## 3. Design reference

- **Screens:** after phase 1, the approved screens are in `docs/design/screens.md` (rewritten) and
  `docs/design/screens/*.html`. **They win** over the drafts in this file.
- **Keep the existing look's base:** dark only (Premiere's grey), Segoe UI 12 px, 28 px buttons,
  focus ring on `:focus-visible`, the colour variables in `index.html`. "Flat" was the owner's
  complaint, so the mockup adds depth: clearer hierarchy, a larger status, real swatches of the
  Premiere label colours in the tree and Settings, and spacing that groups things. Phase 1 settles
  the look.
- **Draft wording** (the mockup confirms or changes it):

| Where | Draft text |
|---|---|
| Status, starting | **Starting…** |
| Status, unsaved | **Save your project to start** · "Bin Sync copies the folder your project is saved in, so save it once (Ctrl + S)." |
| Status, synced | **All synced** · "62 files · last change 2 min ago" (green dot) |
| Status, adding | **Adding 12 files…** (blue dot, pulsing) |
| Status, paused | **Paused** · "Nothing new is added until you press Resume, even after closing Premiere." |
| Status, a question waiting | **Waiting for your OK** (amber) |
| Status, nothing to copy | **Not copying anything** · "Turn the home folder back on, or add a folder." (amber; home off and no extra folders) |
| Status, error | **Something went wrong while checking** (red); the reason is a problem |
| Offline note | "Renders is offline. Nothing is removed meanwhile." |
| Problems line | **2 files couldn't be added ›** (amber; red if a check failed) |
| Question: mass removal | **14 files were deleted from disk** · "Remove their items from the project? Items used in a sequence are always kept." · **Remove 14 items** · **Keep them** · quiet **Show files** |
| Question: risky home folder | **Copy everything in Desktop into this project?** · "This project is saved in Desktop, which holds 1,240 files." · **Copy it** · **Don't copy** |
| Problem rows | "drone_04.mov: Premiere couldn't open it" (**Try again**, **Show in Explorer**, quiet **Hide**) · "clip.mov isn't a file Premiere can open" (**Show in Explorer**, **Hide**) · "logo.png is really a JPEG, but logo.jpg already exists" (**Show in Explorer**, **Hide**) · "Couldn't check the project: <reason>" (**Try again**, **Copy details**) |
| Tree, home row | "Dog Friendly Co - BATCH#55 … (home) 62" |
| Tree, skipped row | dimmed, "not syncing" |
| Tree, offline row | "offline · 5 files kept" |
| Tree row menu | **Open in Explorer** · **Stop syncing** / **Turn back on** · **Remove folder** (extras only) |
| Settings | Section "Colours for new items": Video, Audio, Image, Graphic, Image sequence, each a select with a swatch. "Used in every project on this PC." Switch: "Treat numbered images as one clip". At the bottom: "Show developer tools". |
| Activity lines (new) | "Renamed logo.png to logo.jpg" · "Followed your rename: A001.mov → A001_v2.mov" · "Removed 3 items whose files were deleted" · "Kept A001.mov: it's used in a sequence" · "Stopped syncing 0 - Export (you deleted its bin)" · "Recoloured 40 video items to Blue" · "Deleted the empty bin Day3 (its folder is gone)" |

---

## Phase 0. Baseline, branch and harness

**Goal:** a green baseline, a branch (with the owner's yes), and a harness the later phases need.
No product code changes.

**Read:** `test/helpers/panel.js`, `test/helpers/fake-premiere.js`, the archived redesign plan's
phase 0 notes.

**Do:**

1. Run the suite. Expect **402 pass, 0 fail**. Write the count in Progress.
2. Show the owner the git plan (repo `C:/Users/rexon/premiere-bin-sync`, new branch
   `simple-redesign` from `main`, no commit yet) and wait for a yes. Also ask whether to commit the
   docs from the interview (`CONTEXT.md`, ADRs 0004–0009, this plan) as the first commit.
3. Add `boot({ home: … })` support: today `boot()` puts the project at `<root>/test.prproj`. With
   no sidecar, after phase 2 that project mirrors `<root>`. Give `boot` a way to place the project
   in `<root>/1 - Project Files/` (`projectIn: "1 - Project Files"`). Existing helpers
   (`bootRunning`, `bootFootage`, `bootWithSfx`) write hand-made sidecars, so they keep their
   behaviour. Check that every other `boot()` caller with no sidecar is listed in Notes. Those are
   the tests phase 2 will change.
4. Teach the mock Premiere (only if it doesn't already): (a) a per-kind default label table
   (`fake.create({ defaultLabels: { video: 3, audio: 2, image: 3, graphic: 3 } })`), applied to
   imported items; (b) items flagged as used in a sequence, whose removal is refused with the same
   "used in a sequence" error text the real `binsync.jsx` returns.
5. Add a `settingsFile` seam: `boot({ settings: {…} })` writes the Settings store (phase 5's file)
   into the temp state folder before the panel opens.

**Verify (the agent runs these):**

- [x] Suite: **402 pass, 0 fail**, with the same test names as before (`node --test … | grep -c "^ok"` ≥ 402, no test renamed or removed).
- [x] `git diff --stat -- extension` prints nothing. _(Checked again 2026-11-30: `git diff --stat d039fd3 4ca2b6b -- extension` is empty.)_
- [x] `git rev-parse --abbrev-ref HEAD` prints `simple-redesign` (only if the owner said yes).

---

## Phase 1. Clickable mockup, approved

**Goal:** the owner clicks through the new screens and approves them. This is the **only owner
review** in the plan. It needs a browser, not Premiere.

**Read:** section 1 (all of D23–D30), section 3, the old `docs/design/screens.md` (for its format
and what the previous mockup covered), and the `artifact-design` skill.

**Do:**

1. Build the mockup as a private artifact with the Artifact tool (call `quickstart` first). Use
   **example data from the owner's layout**: home folder "Dog Friendly Co - BATCH#55 - My First Ad
   - Video" with `0 - Export`, `1 - Project Files`, `2 - Footages` (`1 UGC Ad Content` ▸ `BROLL`,
   `BROLL 2`, `BROLL 3`), `3 - Assets` (`Audio`, `Image` ▸ `Safezones`, `Video`), `4 - Other`, plus an
   extra folder "2. Editing Resources".
2. Screens, all clickable: **Main** (synced), **Main while adding** (pulse), **Main with a problem**
   and the **problems list**, **Main with a mass removal question**, **Risky home folder**,
   **Paused**, **Save your project to start**, **Not copying anything**, **a skipped folder** in the
   tree and its ⋯ menu, **Settings** (colour selects with swatches, the sequences switch, the dev
   switch), **Activity**. The panel is about 380 × 600 and must also work at 280 px wide.
3. Make it **not flat**: clear hierarchy, a larger status, real label swatches, grouped spacing. Stay
   dark, in Premiere's style.
4. Send the owner the link and ask in plain words what to change. Iterate until they say yes.
   Use AskUserQuestion for any choice they need to make.
5. Rewrite `docs/design/screens.md` from the approved mockup: every screen's text, buttons and
   layout, the colours, sizes and states, and the link to the live mockup. Save a plain HTML copy of
   each screen in `docs/design/screens/` (replace the old files; the old ones are in git history).
6. If the owner changed any decision in section 1, update the section, the glossary and (if needed)
   an ADR, and record the change in Notes with the date and the owner's words.

**Verify:**

- [x] The owner said yes to the mockup (quote their words in Notes, with the date).
- [x] `docs/design/screens.md` covers every screen in step 2. `grep -c "^## " docs/design/screens.md` ≥ 10. _(15.)_
- [x] Every word on the screens that is a domain term is in `CONTEXT.md`, and no _Avoid_ word
      appears: for each _Avoid_ term in `CONTEXT.md`, `grep -i` it in `docs/design/screens.md` and
      check that each hit is a deliberate exception (for example "log file").
- [x] Each `docs/design/screens/*.html` opens in headless Chrome without errors (`chrome --headless
      --screenshot`), and the screenshots match the mockup by eye.

---

## Phase 2. Home folder

**Goal:** a saved project with no sidecar mirrors its home folder: bins at the top, exact names,
empty folders included, junk skipped. A risky home folder asks once.

**Read:** ADR 0009, D3–D7 and D16, `engine/watchconfig.js` (`read`, `resolve`, `emptyDoc`),
`engine/mapping.js` (`binPathFor`, `targetBins`), `engine/scanner.js`, and the planner's bin
creation.

**Design to build:**

- New module **`engine/home.js`**: `homeFolderFor(projectPath)` returns the folder path (D3), and
  `riskyReason(folderPath, { mediaCount, homeDir, specialFolders })` returns `""` or a reason
  ("drive", "Desktop", "Documents", "Downloads", "user folder", "more than 500 files"). Pure, no
  disk access except what the caller passes in.
- **Sidecar** (`watchconfig.js`): add an optional `home` key, `{ "enabled": true|false, "skipped":
  ["…"] }`. Rules: **no sidecar → home on**. A sidecar with `home` → the home folder follows it. A
  sidecar **without** `home` but with folders → hand-made setup, no home folder (D7). A sidecar is
  written only when there is something to store (an extra folder, a skipped folder, a risky answer).
  The version stays 1 and old sidecars stay valid.
- **The home folder is a watch folder** with the fixed id `home`, target the project root, subfolders
  `nest`, no wrapper bin, and loose files at the top of the project.
- **Empty bins:** for the home folder (and extra folders, phase 6), every subfolder on disk that isn't
  junk, skipped or Premiere's own gets a bin, even with no media in it. This needs the scanner to
  report directories as well as files, so check what `scanner.scan()` returns first.
- **Junk files** (D16): the scanner skips names starting with `._`, and `.DS_Store`, before sniffing.
  This applies to every watch folder.
- **Risky home folder:** when the home folder is risky and the sidecar has no answer, nothing of the
  home folder is planned. A question is shown instead (draft wording in section 3). **Copy it** →
  `home.enabled = true`, plus a stored `home.riskyAccepted = "<reason>"` so it isn't asked again.
  **Don't copy** → `home.enabled = false`.
- **Count for risky:** media files in the home folder (the scanner's count after junk and Premiere's
  own folders are skipped). Stop counting at 501.
- The project file's own folder (`1 - Project Files`) holds Premiere's `Adobe Premiere Pro …` folders,
  which are already skipped (`ignoredFolderPrefixes`). Its bin is still made (D5).

**Tests, in order** (S2 first, then S1):

1. `home.js`: `C:\A\1 - Project Files\x.prproj` → `C:\A`; `C:\A\x.prproj` → `C:\A`; `C:\A\project files\x.prproj` (lower case) → `C:\A`; `C:\A\Project Files Old\x.prproj` → `C:\A` (contains); `C:\x.prproj` → `C:\` (then risky: drive).
2. `riskyReason`: drive root, Desktop, Documents, Downloads, the user folder itself → each reason; a folder **inside** the user folder (like a temp project) → `""`; 501 media files → "more than 500 files"; 500 → `""`.
3. `watchconfig`: no sidecar → a home folder; a sidecar with `home: { enabled: false }` → none; an old sidecar with folders and no `home` → no home folder, folders as before (use B2A4_26's sidecar shape as the fixture, copied into the test, not read from disk).
4. Scanner: `._clip.mov` and `.DS_Store` are not reported, and are not mismatched.
5. Panel (S1): project at `<root>/1 - Project Files/Edit.prproj`, files `0 - Export/a.mp4`, `2 - Footages/BROLL/b.mov`, empty `4 - Other/`. Boot it, and the mock project gets bins `0 - Export`, `1 - Project Files`, `2 - Footages`, `2 - Footages/BROLL`, `4 - Other` at the top, with `a.mp4` in `0 - Export` and `b.mov` in `2 - Footages/BROLL`. No question was shown, and no sidecar was written.
6. Panel: a loose file `<root>/notes.mp3` lands at the top of the project.
7. Panel: the project at `<root>/Edit.prproj` (no "Project Files") mirrors `<root>`'s subfolders.
8. Panel: a risky home folder (make `riskyReason` fire through the count: 501 small real-media fixture files, or a seam for the special-folder list) shows the question, and nothing is imported. **Copy it** imports, and writes the sidecar. Reopen: no question. A second test: **Don't copy** → nothing imported, sidecar `home.enabled: false`, status "Not copying anything".
9. Panel: a hand-made sidecar (`bootFootage`) still behaves exactly as before. Its existing tests stay green.
10. Rewrite every old test that expected **Not set up** for a saved project with no sidecar. It now expects the home folder. List each one in Notes.

**Verify:**

- [x] Suite green. New tests seen failing first (list them). _(The few not seen failing first are listed in Notes, with why.)_
- [x] `git diff --stat` touches only `extension/engine/{home,watchconfig,scanner,mapping,planner}.js`, `extension/js/panel-host.js` (wiring) and `test/`. _(Not strictly: also `config.js`, `needsyou.js`, `ui.js`, `index.html`, `dryrun.js`, `loop.js` and `test/helpers/panel.js`, each needed; Notes says why.)_
- [x] `node extension/engine/dryrun.js --project "<a temp copy of the owner's layout>"` prints the bins in D4/D5 order. Build the temp copy from a fixture under `C:\Temp`, never from the real folder.
- [x] `grep -rn "Creative Strategy\|ecom uni\|B2A4" test/ extension/` finds nothing new (no test points at real folders). _(Checked again 2026-11-30: phase 2's diff adds no such line; the hits are older test names.)_

---

## Phase 3. The mirror decides by itself

**Goal:** renames, moves, grown sequences, empty bins, removed-in-project and unused deleted files are
all handled with no question. More than 10 removals at once ask once.

**Read:** ADR 0007, D9–D12, `engine/config.js` (`autoApply`, `removalGrace`), `engine/planner.js`
sections 3 and 4 (removal, `removeBin`, `bigImport`), `engine/memory.js` (`approvals`, `leftOut`,
`failures`), `engine/needsyou.js`, and in `panel-host.js` `answer`, `answerCard`, `leaveOut`,
`importAgain`.

**Design to build:**

- `config.autoApply`: `changePath`, `remove`, `removeBin` and `extendSequence` become `true`.
  `refile` and `move` go in phase 8 with re-filing.
- **Removal:** the planner still waits for the removal grace and still blocks removals for an
  offline folder (`removalsBlocked`). A removal is planned as approved, with no question.
- **In use:** when the host refuses a removal with "used in a sequence", memory records the file as
  **kept** (the same record a "Keep" answer makes), so it is never retried and never asked. One
  Activity line: "Kept A001.mov: it's used in a sequence". There is no "Remove anyway" any more.
- **Mass removal:** new module **`engine/questions.js`**. After all folders are planned in a cycle,
  if the approved removals add up to **more than 10**, hold all of them and make one question (draft
  wording in section 3). **Remove N items** → apply them. **Keep them** → record each as kept. Count
  only `remove` actions, not `removeBin`.
- **Removed in project:** the planner/memory marks it **left out** at once, with no card. If an item
  at that media path appears in the project again, adoption clears **left out**.
- **Empty mirror bins** whose folder is gone are deleted unattended. The host already refuses a
  non-empty bin, and only bins in `binsCreated` are ever candidates (unchanged).
- **The big import** goes: remove `bigImport` from the planner and the panel. The risky home folder
  (phase 2) is the only first-time question.
- `needsyou.js` stops making cards for anything that no longer asks. Its remaining jobs (gave up,
  mismatched, errors) become **problems** in phase 4. Don't delete it yet; phase 4 replaces it.

**Tests, in order:**

1. Planner: an unused tracked file missing beyond the grace → a `remove` action with no `needsApproval`.
2. Planner: missing but within the grace → no action (keep the existing grace tests green).
3. Planner: an offline folder (empty snapshot) → no removals (keep the existing test green).
4. Panel: 3 files deleted on disk → after the grace their items are gone from the mock project, no question, and Activity says "Removed 3 items whose files were deleted".
5. Panel: a deleted file whose item is "used in a sequence" → the item stays, Activity says "Kept …: it's used in a sequence", and over 3 more cycles no further removal is attempted (check the mock's removal call count).
6. `questions.js`: 11 removals across two folders → one mass-removal question holding all 11. 10 → no question.
7. Panel: 11 deleted → the question shows and nothing is removed. **Remove 11 items** → all gone. A second test: **Keep them** → all stay, and reopening asks nothing.
8. Panel: a file renamed on disk (same size and time) → the item is re-pointed with no question, and Activity says "Followed your rename: …".
9. Panel: a file moved to another subfolder → re-pointed with no question.
10. Panel: an image sequence that grew (with sequences on) → updated with no question.
11. Panel: a folder deleted on disk whose mirror bin is now empty → the bin is deleted, and Activity says "Deleted the empty bin …".
12. Panel: an item removed in Premiere → no question, it is never re-imported (3 cycles), and Activity notes it once. Then put the item back in the mock project at the same path → it is adopted, and the memory no longer marks it left out.
13. Panel: a big folder (more than 200 files) added → it imports with no question. Rewrite the old `panel-bigimport.test.js` tests: delete them, citing ADR 0007 and this test.
14. Rewrite or remove every old test for the cards that no longer exist (deleted-files groups, rename/move, deleted folder, grown sequence, removed in project, remove anyway, big import). For each one, write in Notes which new test covers it, or "gone: ADR 0007".

**Verify:**

- [x] Suite green. New tests seen failing first.
- [x] `grep -n "needsApproval: true\|needsApproval: askAgain\|needsApproval: !" extension/engine/planner.js` finds nothing, except where a test-proven reason is written beside it. _(Only the re-file question, with a comment: it goes in phase 8.)_
- [x] `grep -rn "bigImport\|Remove anyway\|force:" extension/` finds nothing (or only comments that explain why it's gone). _(Not strictly: `bigImport` is gone, but "Remove anyway" and `force:` remain in the Stop watching flow (`unwatch.js`, `needsyou.js`, `panel-host.js`), which phase 6 removes, and on the Premiere side (`protocol.js`, `binsync.jsx`, rule 7). `spike2.js` has an unrelated `rmSync({ force: true })`.)_
- [x] The removal grace and offline guard are unchanged: `git diff extension/engine/planner.js` shows no change to `removalGrace`, `removalsBlocked` or `updateAbsence`. _(Checked again 2026-11-30 against `c38901e..babb2ba`.)_

---

## Phase 4. Mismatched files fixed by themselves; problems

**Goal:** a mismatched file with a known fix is renamed on disk and imported with no click. Anything
that can't be added becomes a **problem** in one small list.

**Read:** ADR 0008, D14–D15, `engine/fixname.js`, `engine/sniff.js`, `engine/needsyou.js`
(`gaveUp`, `mismatched`), and in `panel-host.js` `renameForMe`, `retry`, `ignore`, `copyDetails`,
`showInExplorer`.

**Design to build:**

- After a cycle, each mismatched file with a known real type is renamed with
  `fixname.renameToMatch()` (unchanged limits: one file, never over an existing name, only inside its
  watch folder). The next cycle imports it under the new name. Activity: "Renamed logo.png to
  logo.jpg".
- A rename refused (name taken), an unknown type, a file that looks broken, an import given up after
  `maxAttempts`, and a failed check → a **problem**.
- Replace `needsyou.js` with **`engine/problems.js`**: `build({ flagged, mismatched, errors, hidden })`
  → a list of `{ key, text, actions: ["retry" | "explorer" | "copy" | "hide"] }`. Use the draft
  wording from section 3, or the approved screens if they differ.
- **Hide** stores the problem's key in memory, and it stays hidden until its reason changes.
- The panel keeps the problems in its view object. Phase 7 draws them. Until then, keep the old
  Needs you drawing working with problems mapped onto it, or draw them minimally. Say in Notes which
  you chose.

**Tests, in order:**

1. Panel: `logo.png` with JPEG contents → renamed on disk to `logo.jpg` with no click, then imported, and Activity says "Renamed logo.png to logo.jpg".
2. Panel: `logo.png` (JPEG contents) when `logo.jpg` already exists → not renamed, both files untouched, and one problem: "logo.png is really a JPEG, but logo.jpg already exists".
3. Panel: an unknown mismatch (`clip.mov` with junk contents) → a problem, with Show in Explorer and Hide.
4. Panel: an import that fails 3 times → a problem; **Try again** retries it once (the mock succeeds the second time) and the problem goes.
5. `problems.js` unit tests: every kind's text and actions, and that hidden keys are dropped.
6. Panel: **Hide** → the problem is gone, and still gone after reopening.
7. `fixname.test.js` stays green unchanged (the limits haven't moved).
8. Rewrite the old Rename it for me tests (`panel-answers.test.js`) and the mismatched card tests. Note each in Notes.

**Verify:**

- [x] Suite green. New tests seen failing first.
- [x] `git diff extension/engine/fixname.js` is empty (the rename's rules haven't changed).
- [x] `grep -rn "Rename it for me" extension/` finds nothing. _(Not strictly: one hit, `fixname.js`'s header comment, kept so the check above stays true.)_
- [x] No other write into a watch folder was added: `grep -rn "renameSync\|writeFileSync\|unlinkSync\|rmSync" extension/engine extension/js` shows only the existing places (fixname, memory, sidecar, logs, settings store). List them in Notes.

---

## Phase 5. Type colours, Settings store, image sequences switch

**Goal:** items get their type colour once, when they come in. Hand-picked colours are left alone.
Changing a colour in Settings recolours what still wears the old one. Image sequences have one global
switch. The hand-edited `settings.json` goes.

**Read:** D17–D22 and D27, `planner.js` section 2c (labels), `config.js` (`readSettings`,
`MEDIA_EXTENSIONS`), `sequences.js`, and the archived plan section 14 (colour labels in Premiere).

**Design to build:**

- New module **`engine/colours.js`**: `kindOf(rel)` → `video | audio | image | graphic` (D18), and
  `sequence` for a sequence clip. `DEFAULT_TYPE_COLOURS = { video: 1, audio: 2, image: 6, graphic:
  15, sequence: 1 }`.
- **The Settings store:** `%LOCALAPPDATA%\PremiereBinSync\settings.json`, now written **only by the
  panel**: `{ "typeColours": { … }, "imageSequences": false, "dev": false }`. Unknown or old keys
  (timings, `mediaExtensions`) are ignored silently. A broken file → the defaults, plus one amber
  Activity line. Remove the timing and media type reading from `config.readSettings`. Timings come
  only from `config.defaults()` (and the test seam).
- **Set once:** memory records, per tracked file, `colouredWith: <label>` when the mirror sets its
  colour. The planner emits `setLabel` only for a tracked item with no `colouredWith`. It never
  repaints an item that already has one. This replaces the repaint-every-cycle code.
- **Adopted items (D22):** colour once, unless the item already wears a colour that isn't
  "Premiere's colour for that kind". Premiere's colour for a kind is **learned**: when the mirror
  imports an item, the next project index shows the colour Premiere gave it before the mirror sets
  its own. Record it in memory (`premiereColours[kind] = [labels seen]`). Until a kind is learned,
  use the most common colour among this project's adopted items of that kind. Log the learned values
  ("Premiere gives new video items colour 3"), so phase 9 can confirm them from the log.
- **Recolour (D21):** memory keeps `appliedTypeColours` per project. When Settings changes a kind's
  colour, or a project opens whose `appliedTypeColours` differ from Settings, every tracked item of
  that kind whose current label equals the **old** type colour gets the new one. Items wearing
  anything else are left alone. Then update `appliedTypeColours`. Activity: "Recoloured 40 video
  items to Blue".
- **Bins are never coloured** (D19): remove the bin-label code.
- **Hand-made setups:** a folder's own `label` is ignored from now on (the type colours apply).
- **Image sequences:** the Settings switch decides for every folder. A folder's own `imageSequences`
  in a hand-made sidecar is ignored.

**Tests, in order:**

1. `colours.js`: every extension in D18 → its kind; an unknown extension → `null`.
2. Panel: a new `a.mp4` → coloured Iris (1); `b.wav` → Caribbean (2); `c.png` → Rose (6); `d.psd` → Yellow (15).
3. Panel: the owner changes `a.mp4`'s colour in the mock to 9 → over 3 cycles it stays 9.
4. Panel: Settings store says video = 9 → a new `.mov` gets 9.
5. Panel: change video Iris → Blue in Settings (through the store and the panel's change handler) → items still at 1 become 9, an item hand-coloured 5 stays 5, and Activity says "Recoloured …".
6. Panel: reopen another project whose `appliedTypeColours.video` is 1 while Settings says 9 → its Iris video items become 9.
7. Panel: adoption with the mock's default labels `{ video: 3 }`: adopted video items at 3 become 1; one at 11 (hand-picked) stays 11. Then a fresh import teaches the default: the log has "Premiere gives new video items colour 3".
8. Panel: bins made by the mirror get no `setLabel` (check the mock's calls).
9. Panel: sequences off by default: `f_001.png … f_005.png` → 5 separate images. Turn the switch on → one sequence clip (on a fresh project, to avoid re-filing).
10. Settings store: a broken file → defaults, plus an amber Activity line. Old keys (`safetyScanMs`) → ignored with no Activity line. Rewrite `test/settings.test.js` (note what each old test became).

**Verify:**

- [x] Suite green. New tests seen failing first. _(Except test 8; see Notes.)_
- [x] `grep -n "binLabels\|target: \"bin\"" extension/engine/planner.js` finds no bin-colour code left.
- [x] `grep -rn "safetyScanMs\|watchDebounceMs" extension/engine/config.js` shows them only in `defaults()`, not in the settings reader.
- [x] The README's settings.json table is flagged for phase 9 in Notes.

---

## Phase 6. Skipped folders and extra folders

**Goal:** deleting one of the mirror's bins in Premiere skips that folder for this project. "Stop
syncing" and "Turn back on" work. "+ Add folder" adds an extra folder. "Remove folder" removes it and
keeps its items.

**Read:** D8, D12–D13, D24, R3, R5, `planner.js` section 0 (`vanishedBins`), `watchconfig.js`
(`addFolder`, `removeFolder`, `pauseFolder`), `unwatch.js`, and in `panel-host.js`
`pauseForDeletedBins`, `recreateFolder`, `stopAfterDelete`, `addFolderPath`, `removeFolder`,
`pauseFolder`, `resumeFolder`, `armDrop`.

**Design to build:**

- **Skipped folder:** each watch folder has a `skipped` list of folder paths relative to its root
  (for the home folder, `home.skipped`; for others, `folders[i].skipped`). The scanner skips them.
  Their bins are never made or removed. Their tracked files are forgotten from memory, so that
  turning back on imports them again (with adoption, so nothing is duplicated if items are still
  there).
- **A mirror bin deleted in Premiere:** today the whole folder pauses (`pausedReason:
  "bin-deleted"`). Now the deleted bin's folder path is added to `skipped`, and everything else
  carries on. For an extra folder's wrapper bin, the folder's root is skipped (the row greys out).
  Activity: "Stopped syncing 0 - Export (you deleted its bin)".
- **Stop syncing** (row menu) → add to `skipped`; items and bins stay in the project. **Turn back
  on** → remove from `skipped`; the next cycle recreates the bin and adopts or imports the files.
- **Home row:** Stop syncing / Turn back on toggles `home.enabled`.
- **+ Add folder:** the folder picker, or a folder dropped on the panel. `addFolder` with the fixed
  settings (wrapper bin named after the folder, nest). The overlap and same-bin rules stay. The error
  text must be plain ("That folder is already inside Footage"). A folder inside the home folder is
  refused with "That folder is already part of the home folder".
- **Remove folder** (extras only): removes the sidecar entry and drops its memory block. Items and
  bins stay. There is no question and no removal. Remove `unwatch.js` and its card.
- **Pause one folder only** goes: remove `memory.folders[id].pausedAt` and its UI. Old memory files
  that have it are read without error.

**Tests, in order:**

1. Planner/panel: delete the mock bin `0 - Export` (and its items) → the sidecar `home.skipped` has `0 - Export`, nothing is recreated over 3 cycles, `2 - Footages` keeps syncing, and Activity says the line.
2. Panel: delete a nested bin `2 - Footages/BROLL` → only that path is skipped.
3. Panel: **Turn back on** for `0 - Export` → the bin and its files come back, with no duplicates (mock item count).
4. Panel: **Stop syncing** on `3 - Assets` → its items stay, a new file in `3 - Assets` is not imported, and the row is greyed.
5. Panel: home row **Stop syncing** → `home.enabled: false`, nothing new comes in, status "Not copying anything" (if there are no extras).
6. Panel: **+ Add folder** picks `<elsewhere>/Editing Resources` → a wrapper bin "Editing Resources" with nested subfolder bins, and the sidecar now exists with `home: { enabled: true }` and the folder entry.
7. Panel: add a folder inside the home folder → refused with the plain text, nothing written.
8. Panel: drop a folder on the panel → the same as Add (keep the drop wiring tested).
9. Panel: **Remove folder** on the extra → the sidecar entry is gone, items and bins stay in the mock, and there is no question.
10. Panel: deleting an extra folder's wrapper bin → that folder's root is skipped, and its row is greyed.
11. Memory: an old memory file with `pausedAt` on a folder still loads (`memory.test.js`).
12. Rewrite the old tests for Recreate / Stop watching after a deleted bin, the unwatch card, Pause this folder only, and the folder settings save/re-file (`panel-folders.test.js`, `unwatch.test.js`). Note each one.

**Verify:**

- [x] Suite green. New tests seen failing first. _(Except 2, 5, 6, 8, 10; see Notes.)_
- [x] `grep -rn "pausedReason\|bin-deleted\|unwatch" extension/` finds nothing (or only reading old files).
- [x] `extension/engine/unwatch.js` and `test/unwatch.test.js` are deleted, and Notes says what replaced them.

---

## Phase 7. The new panel

**Goal:** the panel looks and works like the approved mockup: status, problems, question, bin tree,
Pause, + Add folder, Open home folder, the pulse, Settings, Activity. The old Needs you, folder list,
folder settings and ⋯ menu are gone.

**Read:** the approved `docs/design/screens.md` (phase 1), D23–D29, `index.html`, `ui.js`, the view
object `panel-host.js` builds (`renderNow`, `currentPlanView`, `foldersForUi`), and
`test/a11y.test.js` and `test/panel-look.test.js`.

**Design to build:**

- **View object** (decided in `panel-host.js`, drawn by `ui.js`): `{ status, offlineNote, problems,
  question, tree, paused, settings, activity }`. `tree` = a list of watch folder nodes, each `{ id,
  name, isHome, isExtra, state: "syncing" | "skipped" | "offline", count, children: [ … ] }`. Counts
  are tracked items per bin, totalled up the tree.
- **The tree keeps its open and closed rows, focus and open menus across redraws** (the previous
  redesign's rule: redraw a part only when what it shows changed).
- **Rows** are buttons (`aria-expanded`) with a separate ⋯ button (`aria-haspopup="menu"`, named
  "More for 2 - Footages").
- **Pulse:** the status dot gets a CSS animation class while the status is "adding", disabled under
  `@media (prefers-reduced-motion: reduce)`.
- **Open home folder:** a header button with an accessible name, using the existing
  `openExternal("explorer", path)`.
- **Settings view:** a select per kind, with the swatch drawn beside it, the sequences switch, and
  the dev switch at the bottom. Each change is saved to the Settings store at once and triggers
  phase 5's recolour.
- **Activity view:** unchanged list, plus at the bottom **Check now**, **Open log file**, **Copy
  details for a bug report**.
- **Remove** from `index.html`, `ui.js` and `panel-host.js`: `#folderSettings` and its fields, the ⋯
  header menu, Preview, the Needs you cards and Review each lists, the Not set up drop zone (keep a
  folder drop anywhere on the panel for + Add), and the per-folder pause.
- **Keyboard and screen readers:** Tab reaches everything, Enter and Space work, focus is visible,
  every field has a `<label>`, and the status has `aria-live="polite"`. No custom shortcuts.

**Tests, in order:**

1. S1: a synced home folder → the status says "All synced" (or the approved text) and the tree shows the home row with the subfolder rows and counts as literals.
2. S1: clicking a row toggles it, and `aria-expanded` flips.
3. S1: while files are being added, the status dot has the pulse class; after, it doesn't.
4. S1: the ⋯ menu on a row offers exactly the approved items; Remove folder only on extra rows.
5. S1: a skipped row is drawn dimmed with "not syncing" and offers Turn back on.
6. S1: the problems line shows the count and opens the list; the list's buttons work (reuse phase 4's behaviour; only the drawing is new here).
7. S1: the mass-removal and risky-folder questions draw with the approved text and buttons.
8. S1: Settings: change Video to Blue → the store is written, and the recolour happens (one wiring test; phase 5 covers the rules).
9. S1: Open home folder calls the fake `child_process` with the home folder path.
10. S1: Activity has Check now, Open log file, Copy details for a bug report, and each works (fakes).
11. S1: an open row stays open, and a focused button keeps focus, across a cycle that changes a count.
12. S3: `a11y.test.js` updated for the new markup: labels, `aria-live`, names on icon buttons, the reduced-motion rule present.
13. S3: removed words are gone from `index.html` and `ui.js`: "Needs you", "Preview", "Put its files in", "Subfolders", "Pause this folder only", "Stop watching", "Review each".
14. Rewrite `panel-status`, `panel-needsyou`, `panel-folders`, `panel-pause`, `panel-look`, `panel-contract` tests for the new markup. Note each.

**Verify:**

- [x] Suite green. New tests seen failing first.
- [x] `grep -n "innerHTML" extension/js/ui.js` → only in a comment.
- [x] **Headless Chrome screenshots** of the real `index.html` + `ui.js` fed with example views (a preview page kept in the scratchpad, as in the previous redesign's phase 7) for: Main synced, adding, problem, mass removal, risky, paused, unsaved, not copying anything, skipped row with menu open, Settings, Activity, at **380 px and 280 px**. Compare by eye with `docs/design/screens/*.html`. Write the differences in Notes, and fix any that aren't deliberate.
- [x] Nothing is cut off or overlapping at 280 px.
- [x] Every CSS colour in `index.html` is one named in `screens.md` (grep the hex values and compare). _(Now a test in `a11y.test.js`.)_

---

## Phase 8. Strip what is no longer used

**Goal:** the code is as small as the product. Dead paths from removed features are gone, and the
tests still cover everything that remains.

**Read:** R1–R7, the glossary's removed terms (section 0), and every engine module's exports.

**Do** (each removal: delete, run the suite, fix only what the removal broke):

1. Preview: `previewOnly` in `panel-host.js`. Keep `dryrun.js` as a command-line developer tool, updated in phase 2 to understand home folders.
2. Re-filing: `refile` / `move` in `config.autoApply`, `pending.refile` in memory, `previewRefile`, `saveFolder`, and the planner's re-file section. Old memory files with `pending.refile` must still load.
3. Per-folder editing: `watchconfig.updateFolder`, `EDITABLE`, `PLACEMENT`. Keep reading the old fields for hand-made setups (`target`, `subfolders`, `looseFilesBin`, `allowedExtensions`, `ignoreFolders`).
4. Legacy ads migration: `migrationDoc`, `migrationApplies`, `migrateIfNeeded`, `legacyAdsRoot` in the config and test harness, and `--legacy-root` in `dryrun.js`.
5. `needsyou.js` (replaced by `problems.js` and `questions.js`) and its tests.
6. `approvals` kinds that no longer exist (bigImport, refile, seq extend, bin). Keep `remove` decisions (mass removal "Keep" and the in-use "kept" both use them).
7. Leave `jsx/spike.jsx` (a record, not loaded) and the developer spike tools (kept, D26).

**Verify:**

- [ ] Suite green.
- [ ] `grep -rni "refile\|re-file\|bigImport\|legacyAds\|migrat\|needsyou\|previewOnly" extension/` finds nothing except deliberate reads of old files (list each in Notes).
- [ ] `wc -l extension/js/*.js extension/engine/*.js` is written in Notes, before and after. The total should drop noticeably from 9,058 lines (the 2026-11-29 total, which counts the `.jsx` and `index.html` files too; compare like with like).
- [ ] Old state still loads: copy a memory file and a hand-made sidecar shape (written as fixtures in the test, never read from the real `%LOCALAPPDATA%`) through `memory.load` and `watchconfig.read` with no errors.

---

## Phase 9. Docs, package and the one Premiere run

**Goal:** the docs describe the new panel, the package installs, and the few things only Premiere can
prove are proven, in **one** session.

**Docs:**

1. `README.md`: what it does in one paragraph, install (unchanged), "Using it" (open a saved project:
   that's it; the home folder rule with the owner's layout as the example; extra folders; Settings;
   what it decides by itself; the two questions; problems), "What it never does" (updated: it now
   removes unused items whose files were deleted, after the grace; one write into watch folders, ADR
   0008), the files it keeps (the Settings store replaces the settings.json table), Layout (updated
   module list), and a new screenshot (`docs/images/main.png`, from headless Chrome).
2. `SESSION.md`: rewritten for the new status lines, the two questions, problems, the tree, and
   "If something looks wrong".
3. `CONTEXT.md`: check every term the panel shows is defined. Add any term the mockup introduced.
4. Bump the version in `extension/CSXS/manifest.xml` to **0.4.0**, then run `make-package.ps1`
   (builds `dist\bin-sync-0.4.0.zip`) and `install.ps1` (copy). The panel is installed, ready for the
   run.

**The Premiere run** (the only manual step; keep it to **one** session of about 15 minutes):

The agent prepares everything first: a throwaway project folder under `C:\Temp\binsync-simple\`
copying the owner's **layout** (folder names only, with a few **real** media files of each kind
copied from a temp source: at least one `.mp4`, `.mov`, `.wav`, `.png`, `.psd`, plus one JPEG renamed
`.png`, and one `._` junk file), and a project file saved at `C:\Temp\binsync-simple\Ad\1 - Project
Files\Ad.prproj`. The owner only opens Premiere, opens that project and the panel, and does the
listed actions. **The agent then reads the log file and confirms each check itself.** It never marks
a check passed without seeing the result in the log or the owner's report.

| # | Check (why it needs Premiere) | Owner does | Agent confirms from the log / owner |
|---|---|---|---|
| P1 | The home folder with real Premiere bins | Opens the project and the panel | Bins at the top with exact names, empty ones included, junk skipped (log: bins made, files imported) |
| P2 | Type colours and Premiere's learned colours (D22) | Nothing | The log has "Premiere gives new video items colour N" for each kind; the owner says the colours look right |
| P3 | A mismatched file renamed by itself (ADR 0008) | Nothing | The log has the rename, then the import of the new name |
| P4 | **Unattended removal** of an unused item (ADR 0007) | Deletes one unused `.wav` in Explorer, waits about a minute | The log has the removal; the item is gone |
| P5 | **The in-use guard** still holds | Puts the `.mov` in a sequence, deletes its file, waits about a minute | The log has the refusal and "Kept …"; the clip is still in the sequence (offline) |
| P6 | **Unattended empty bin deletion** (never proven in Premiere before) | Deletes an empty subfolder in Explorer | The log has the bin deletion and no error |
| P7 | A deleted bin becomes a skipped folder | Deletes the `4 - Other` bin in Premiere | The log has the skip; the tree shows it greyed; no recreate after a minute |
| P8 | The look | Glances at the panel at its docked size | The owner says it reads at a glance (or what's off) |

Not run in Premiere (covered by tests, harmless or questions): renames and moves on disk, grown
sequences, mass removal, the risky folder, extra folders, recolouring.

**Verify:**

- [ ] Suite green.
- [ ] `dist\bin-sync-0.4.0.zip` exists and holds `CSXS/manifest.xml`, `index.html`, `js/`, `jsx/`, `engine/` and `icons/` (list it with PowerShell's `Expand-Archive` to a temp folder, or `tar -tf`).
- [ ] P1–P8 are written in Notes with what the log showed, and the owner's words for P2 and P8.
- [ ] Anything that failed is fixed with a test first, or written up for the owner with a plain-words choice.
- [ ] Ask the owner whether to archive this plan to `docs/archive/` (as was done with the last one).

---

## Out of scope

- A UXP port (ADR 0001).
- macOS support.
- A light theme (dark only, matching Premiere).
- Click-to-select an item in Premiere from the panel, and "New ad from template". The owner did not
  pick them.
- Any change to what counts as media beyond adding junk-file skipping.
- Colouring bins.

## Risks, and what catches each

| Risk | What catches it |
|---|---|
| Unattended removal empties a project when a drive is unplugged | The removal grace (5 scans + 60 s) and the offline-folder rule, unchanged (phase 3 verify), plus the mass-removal question (D11), plus Premiere's in-use refusal (P5). |
| Unattended bin deletion has never run in Premiere | Only `binsCreated` bins, the host refuses non-empty ones, and P6 proves it. |
| The home folder rule grabs too much | The risky-folder question (D6), and tests for the drive, Desktop, Documents, Downloads, user folder and count cases. |
| The owner's Premiere uses a different label preset (Premiere 24.4 added new presets), so the colour names in Settings don't match what they see | Settings shows swatches and names by index. P2 asks the owner whether the colours look right. If names differ, show the swatch only and ask. |
| A hand-made project (B2A4_26) changes behaviour | D7 tests with that sidecar shape (phase 2, test 3), and phase 3–6 changes that touch hand-made folders are tested with `bootFootage`. The real project is never touched by tests (rule 8). |
| Harness drift: the old tests encode the old design | Rule 3: every rewritten or deleted test is listed in Notes with what replaced it. |
