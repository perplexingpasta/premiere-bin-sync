# Bin Sync panel redesign: plan

This plan turns the Bin Sync panel from a tool built for its developer into one any Premiere editor
understands at a glance. The engine underneath stays as it is. The work is done **test first**, in
phases. Each phase ends with checks the implementing agent runs on its own work before it moves on.

**Status:** done and archived (2026-11-29). Phases 0 to 8 done; phase 8's Premiere run stopped after P7 at the user's request. The design was settled in a design interview on 2026-11-28 and approved as a
clickable mockup the same day.

**Do not re-open a locked decision while implementing.** If one turns out to be impossible, stop and
report it to the user.

---

## Progress (update this at the end of every phase)

| Phase | Status | Tests (pass / new / seen failing first) | Commit | Notes |
|---|---|---|---|---|
| 0. Baseline and test harness | done (not committed yet) | 286 / 0 / 0 | | Helpers now in `test/helpers/panel.js` (also exports `EXTENSION`, `FILES`, `statusOf`). **(a)** The 5 pill *assertions* (not waits) now call `statusOf(app)`, which `waitForStatus` also uses. Phase 1 changes `statusOf` only. **(b)** The DOM stub does **not** read `index.html`: every `byId` node is a `div` with no text, so `findButton` cannot find a markup button (Pause, ⋯, menu items) by its label. Phase 1 must fix that, either by making the stub read tag and text from `index.html`, or by having `ui.js` set the label. **(c)** Stub nodes now have `parentNode` (for `isShown`), `disabled: false`, and `setAttribute`/`getAttribute`. **(d)** The `fakes` option was tried by hand (a counting `fs` reached the panel). Nothing uses it yet. **(e)** Working files are CRLF (`core.autocrlf=true`). Keep them that way. |
| 1. Status line and Not set up | done | 294 / 9 (8 in `test/panel-status.test.js`, 1 in `loop.test.js`) / 9 | see git log | **Harness:** the DOM stub now builds its nodes from `index.html` (tags, attributes, `hidden`, `disabled`, parents, text as child nodes). Setting `textContent` replaces the children, as in a browser. So `findButton` finds markup buttons by label (fixes phase 0 note b). **Rewritten:** "an unsaved project disables the folder section…" became test 2. The "offline: <folder>" project-line check is now test 6. The contract tests' "watching" waits became `"Up to date"`, and their "stopped" checks became `"Stopped"`. The "2 watch folders" and "applied N" checks became status-detail checks. **Not in the spec, chosen for now (user to confirm):** "Starting…" (before Premiere answers, and before the first check ends). "Stopped" / "Press Start to mirror this project." (until phase 2 removes Start). "Not mirroring" + the old reason, when running with nothing it may mirror (until phase 3). **Offline:** the line stays "Up to date", the dot turns amber, and the screens.md §3 note is shown, one per offline folder. **Not built:** "· last change N min ago" in the Up to date detail (what to say under a minute is not specced). **`adding`:** the loop's final status of a check also carries the imports left over, so "Adding N files…" does not blink off between chunks. **⋯ button:** not added yet, to avoid a button with no action. It comes with its menu in phase 2. **Redraw rule:** lists skip redrawing when unchanged, so an answered question's buttons stay off until the list changes. "Activity ›" (`btnFooterActivity`) shows/hides the log card. |
| 2. Runs on its own, Pause remembered, big import asks | done | 310 / 19 (3 of them rewrites) / 19 | P2–P4 passed in C:\Temp\p2check (log read) | **Premiere check (2026-11-28):** P3 first failed: with the mirror already running, a folder added second waited for the next full check (once a minute), so the question did not show. Fixed: adding a folder checks right away (test "a big folder added while the mirror is running asks right away…" in `panel-bigimport.test.js`; `boot({ safetyScanMs })` lets a test use the real, slow full check). Then P2, P3 (asked, nothing before Import, the rest carried on after Pause and reopen without asking again) and P4 (Paused after reopen; extra.mp4 came in on Resume) passed. Every Pause also logged "The mirror's changes to the project it changed are not saved": the save on stop saw the project as already paused. **User answer (2026-11-28): Pause saves the project first.** Done: `loop.stop()` now returns its save, and the pause is written down after it (test "Pause saves the project first when the mirror changed it" in `panel-pause.test.js`). **User answers (2026-11-28):** phase 1's stand-in wording and offline choice are kept. "· last change …": under a minute "just now", then "5 min ago", same day "today 10:42", older "27 Nov 10:42" (built here, first thing; test "the last change grows older…" in `panel-status.test.js`). "Paused since" uses the clock form only ("today 10:42" / "27 Nov 10:42"). The sidecar's `autoStart: false` is **ignored**: Pause is the only way to keep a project from running. Big-import second line for other settings: bin + flatten "They'll all go into a new bin "X"."; existing bin "They'll go into the bin "Selects", with its N subfolders kept as bins inside it."; top of project "They'll go at the top of the project, with its N subfolders kept as bins."; no subfolders: no ", with…" part; 1 subfolder "its 1 subfolder kept as a bin"; subfolders skipped: "Its subfolders are skipped." after the bin part. Top of project + flatten (not asked) follows the same pattern: "They'll all go at the top of the project." **Rewritten:** "a project the mirror has never run on gets a Preview and waits for Start…" → test 3; "adding a folder before Start runs the Preview again…" → test 4; "switching to a never-seen project while running stops the mirror and previews instead" → test 8. "an adopted item is tracked afterwards" no longer previews before the first check (the mirror adopts on its own first check; the adoption itself is still checked by "an item already in the project is adopted…"). Two contract tests that stopped the mirror and then pressed Scan now now leave it running (Pause stops Scan now too). Every Stop press in tests became Pause; the plain-copy test now ends "Paused". **Choices made (not in the spec, say if wrong):** while paused nothing changes, not even from Scan now or an answer to a question (the loop sees the project as not bound). "Starting…" replaces "Stopped" before the first check; a project with folders but nothing it may mirror shows "Not mirroring" + reason even before the loop runs. A big import counts clips (an image sequence is 1), and its 3 examples are the first file of the first 3 bins. "Never imported into" = no file recorded for that folder; while the question waits, files already in the project count as adopted but are written down only after Import, or the next check would import the rest unasked. Pause is hidden when unsaved or not set up (screens.md section 1). The ⋯ menu's Activity shows/hides the log card until phase 6; Open log file opens today's `panel-YYYY-MM-DD.log` with `explorer.exe` through `openExternal` (the system edge, faked in tests). **Harness:** `boot({ clock: { now } })` gives the panel scripts a fake clock; set it after any real file time, or new files never settle. `boot()` now sets `safetyScanMs: 3000` (the interval picker it used to read is gone) and its `stop()` presses Pause, so no test leaves the mirror running. `whenReady(app)` waits for Scan now to switch on; `bootRunning` moved to `test/helpers/panel.js`. **Gotcha:** `sed -i` in Git Bash turns CRLF files into LF; use node scripts with "\r\n" or the Edit tool. **Not done:** the folder row "Waiting for your OK · N files" and the status "1 thing needs you" (phases 5 and 3). `loop.setSafetyScanMs` is no longer called by the panel (kept, it has its own test). `lastStartedAt` is no longer written but is kept in files. |
| 3. One Needs you list, asked in groups | done | 336 / 27 (22 in `test/needsyou.test.js`, 5 in `test/panel-needsyou.test.js`) / 21 | | **User answers (2026-11-28), wording not in screens.md:** one deleted file: "A001.mov was deleted from Footage" / "It's still in your project. Remove it from the project too?" [Remove it] [Keep it]. Re-file card (until phase 5 moves it to settings): "This moves 42 items already in your project" / "You changed where Footage puts its files. Clips in your sequences are not affected, only which bin they sit in." [Apply and move] [New files only]. File types: "a JPEG picture" etc., the list is `KINDS` in `needsyou.js` (PostScript added by me: "a PostScript file"). **An error wins the status line** over Needs you (red, with its reason); it is also a card. **Phase 4 buttons** (Show in Explorer, Ignore, Copy details, Import it again, Leave it out) are drawn **switched off** (`off: true` in the answer); phase 4 wires them and drops `off`. **Seen failing first:** every needsyou test except "removals from two folders" (passed with test 2's code), "a moved-in-project item is not" and "never grouped" (guards). Panel tests 12–15 passed at once (the code came with test 11's step); each was made to fail by breaking the code on purpose, then restored. **Rewritten** (all in `panel-contract.test.js` unless said): "the panel shows a question, and the button in the list gets the removal done" → test 11 "Remove all removes every item in the group in one go" (`panel-needsyou.test.js`, double-click check kept); "a mirror bin you delete in Premiere pauses its folder with Recreate / Stop watching…" → test 16 "a folder whose bin was deleted is asked under Needs you…"; "switching nest to flatten asks 'Re-file 1 item?'…" → "…asks 'This moves 1 item already in your project'; New files only keeps it…" (no longer names the files: the approved card has no examples). These now read `byId.needsYou` and the new wording: the broken-file and wallet.png mismatch tests, the moved-file test, both unwatch tests ("Remove anyway: a.wav" + the "Kept because…" line replace the old "(also takes it out of sequences)" button text), the image-sequence test ("Update the clip"), "after a deleted bin, Stop watching…" ("Stop watching…"), the offline/two-folder test, the rename-followed test, "opening another project…", `panel-status.test.js` (redraw test: "Remove it") and `panel-bigimport.test.js`. **Built:** `engine/needsyou.js` (`build({ plan, unwatch, folders, memory, lastError })`, `plan` is the panel's plan view: `held`, `flagged`, `mismatched`, `conflicts`). Each answer has a `decision`; `panel-host.js` `answerCard` sends it down the old paths (`answer(actions, decision)` now takes a list and ticks once; `retry(entries)` likewise; unwatch, recreate, stop watching unchanged). `whereTheyGo` moved from `ui.js` to `needsyou.js`. Removed: the `approvals`, Runs by itself (`preview`), `mismatchCard`, `flaggedCard`, `conflictsCard` sections, `REQUIRES`, the row's Recreate / Stop watching buttons and the `onApproval`/`onRetry`/`onUnwatch`/`onRecreate`/`onStopAfterDelete` handlers (now `onAnswer`). **Choices made (not in the spec, say if wrong):** a refused removal ("Premiere kept …") is never grouped (no group wording). Open Review each… shows 3 lines, then "and N more" (as the mockup). Group cards other than deleted files have no dim line (the Grouping table gives none). An empty list goes back to "Up to date" with the usual detail, not the mockup's "Nothing needs you.". Needs you comes before "Not mirroring" in the status, so a project whose only folder lost its bin says "1 thing needs you"; "Not set up" still wins (an unwatch card shows under it). Needs you detail: "Everything else is up to date · N files" (N = files the mirror holds). Error and gave-up cards get a red border (`need bad`). The deleted-bin row shows "!" and "Its bin was deleted" until phase 5's dots. With the Preview card gone, Preview changes only writes its log line (Activity in phase 6); plan warnings were already logged ("Hold on: …"). An unknown held action type would get no card: none exists today (checked `config.autoApply` and the planner). **Files:** new files are LF (Write tool); edited files kept CRLF (used a node replace script, not `sed -i`). |
| 4. Answers that fix things | done | 353 / 17 (5 in `test/fixname.test.js`, 2 in `test/answers-memory.test.js`, 8 in `test/panel-answers.test.js`, 2 in `test/needsyou.test.js`) / 17 | | **User answers (2026-11-28), not in screens.md:** a refused rename keeps the card and adds a dim line "Couldn't rename it: logo.jpg already exists in Footage. Nothing was changed." (or "…: the file is gone."); its buttons work again for a retry. Copy details puts plain lines on the clipboard: "Bin Sync <manifest version>, Premiere <version>" / "File: <full path>" / "Error: <error>. Tried N times." (no File line on the error card), and logs "Copied the details". "You moved a.mov to bin "Selects". It stays there." is logged once per session per move (not remembered). A group whose renames were partly refused gets "Couldn't rename N of them. Review each… says why."; each file's line in the review list has its own reason. **Added beyond the test list (spec has it):** "Rename all N for me" on the wrong-extension group, only when every file has a known fix (screens.md section 5, Grouping); tested in `needsyou.test.js` only, it uses the same `renameForMe` path as test 6. **Seen failing first:** all 14 listed tests, except the S2 "no Rename it for me for a PDF" guard (checked by breaking the code). Test 9's reopen half was checked by wiping `ignored` on reopen: it fails. **Rewritten:** `needsyou.test.js` "a mismatched file is an entry with Show in Explorer and Ignore" → "…with Rename it for me, Show in Explorer and Ignore"; the grouping test now expects "Rename all 4 for me"; the gave-up test's check that Copy details / Show in Explorer are switched off is gone (nothing is off any more). **Built:** `engine/fixname.js` (`renameToMatch`: refuses outside the watch folder, a non-media extension (`config.MEDIA_EXTENSIONS`), a missing file, and a taken name, checked immediately before `renameSync`). Memory blocks gain `ignored` and `leftOut` (`{ rel: "size:mtime" }`, repaired into old files by `repairFolder`). The planner adds `fingerprint` to mismatched entries and removed-in-project conflicts. `needsyou.build` takes `renameRefused` and skips entries whose fingerprint matches `ignored` / `leftOut`. `panel-host.js`: `renameForMe`, `ignore`, `importAgain` (forgets the tracked record), `leaveOut`, `showInExplorer`, `copyDetails`, `openExternal(kind, file)` (`/select,"…"` with `windowsVerbatimArguments`), `copyText` (clip.exe, UTF-16 with BOM). An answer handler that returns `false` leaves the card answerable (ui.js puts its buttons back as they were). The `off` answer flag is gone. **Tests:** `test/helpers/panel.js` gained `bootFootage` (moved from `panel-needsyou.test.js`) and `reopen(app)` (same disk, memory and mock project, new panel; the old one is paused and the pause taken out of the memory). **Verify:** the write grep shows only `fixname.js`'s one `renameSync` as new. No `innerHTML`. Script versions: ui.js v=11, panel-host.js v=13. **Found by the Premiere check (first try, 2026-11-28):** no Needs you button worked in Premiere (phase 3's too): `ui.js` `buttonsOf` compared `tagName` with "button" and called `children.forEach`, which a real page does not have, so every click threw. The DOM stub in `test/helpers/panel.js` hid it. It now reports upper-case tag names and an HTMLCollection-like `children` (no forEach / map); test code walks children with `panel.kidsOf(node)`. With the stub fixed, 19 tests failed with the same error; then `buttonsOf` was fixed. **P6 and P7 passed** (second try, bench.prproj, user ran the steps; log panel-2026-11-28.log): 22:15:29 "Renamed logo.png to logo.jpg", 22:15:30 "1 imported"; 22:15:36 "Did not rename logo.png: logo.jpg already exists in binsync-bench", and both files are still on disk at the same size; 22:16:46 "Leaving shots/wrist watch 2.mp4 out of the project", panel reopened at 22:16:57 and the user reported the card stayed gone. |
| 5. Folder list and folder settings | done | 369 / 20 (18 in `test/panel-folders.test.js`, 1 in `memory.test.js`, 1 rewrite in `needsyou.test.js`) / 18 | | **Could ship here.** **User answers (2026-11-28), not in screens.md:** row lines: top of project "Into the top of the project · 12 files"; existing bin "Into bin "Selects ▸ Day1" · 12 files"; this folder paused "Paused · 12 files"; overlapping "Not watched: it overlaps Footage". The example file is the first media file (A to Z) inside a subfolder, else the first at the top; an empty folder hides the box. "Loose files bin" is no longer on screen (a saved value is kept and still works). Back while a re-file is held = Cancel. **Choices made (say if wrong):** colour names are Premiere's 16 defaults in index order (Violet … Yellow; the mockup shows only 4). The settings header state words: Watching / Paused / Offline / Not watched / Its bin was deleted / Waiting for your OK. Log lines "Paused SFX only" / "Resumed SFX" (screens.md section 8). A placement change with nothing to move saves with a quiet "deny" answer for the new revision, so a late check cannot ask it. A change the sidecar refuses (e.g. another folder fills that bin) is shown in the settings view ("Not saved: …", `fsNote`) and the saved values come back; it is not held first. A re-file made outside the panel (sidecar edited by hand) is no longer asked anywhere: nothing moves and new files follow the new settings (the planner's question stays open in the memory, harmless). Pause this folder only is hidden for a folder whose bin was deleted (Recreate is under Needs you). **Added beyond the test list:** the row wording test, the folder row "Waiting for your OK · N files" (phase 2 left it here; checked in `panel-bigimport.test.js`), and "a change the watch-folder file refuses says why in the settings view". **Seen failing first:** tests 1–10, 13, 16, 17 (through the rewritten unwatch tests), the refusal test, and the needsyou rewrite. Passed at once, then made to fail by breaking the code: row wording, 7, 8, 11 (needed an extra "no refusal" check to catch it), 12, 14, 15, the waiting row. **Rewritten / moved:** "the folder list shows each watch folder, and a row opens an editor…" → tests 1 and 10 (deleted from panel-contract); "switching nest to flatten asks 'This moves 1 item…'; New files only…" → tests 6 and 7 (deleted); "adding an overlapping folder is refused…" moved to panel-folders as test 18; the unwatch tests' `stopWatching` helper now presses Stop watching… in the settings view (test 17); panel-status "…and an open folder editor stays open with what was typed" lost its editor half to test 12; bigimport "Change settings first" now checks the settings view; needsyou "a re-file is one entry" → "a re-file is never an entry", and the re-file case left the "never grouped" and "every kind" tests. **Built:** `index.html` wraps the main view in `#mainView` and adds `#folderSettings` (static markup, every field with `<label for>`); the inline editor and its CSS are gone. `ui.js`: folder rows are one `<button class="folderRow">` each (dot, name, line, chevron); the settings view keeps a draft (target, subfolders) that redraws never touch; saves go through `onSaveFolder(id, changes, refileDecision)`. `panel-host.js`: `previewRefile` (the planner on a copy of the sidecar with the change, nothing saved), `saveFolder` (writes the re-file answer for the new revision right after the sidecar write), `exampleFor`, `pauseFolder` / `resumeFolder`; `editFolder` and the re-file answer code are gone; a folder with `memory.folders[id].pausedAt` is left out of the mirror (`pausedHere`). `memory.js`: `pausedAt` per folder block (repaired into old files). `needsyou.js`: no re-file card. Script versions: ui.js v=12, panel-host.js v=14. **Verify:** suite 369/0; `innerHTML` only in a comment; no new writes into watch folders; 7 fields, 7 labels. **Premiere check (2026-11-29, bench.prproj, user ran the steps, log panel-2026-11-29.log): passed.** Row and settings view opened; nest held "This moves N items", Cancel put it back; Apply and move at 20:30:28 ("Saved binsync-bench: target, subfolders", 2 automatic) and back at 20:31:25; label Violet then None (20:31:46, 20:31:54); "Paused binsync-bench only" 20:32:01, "Resumed binsync-bench" 20:32:02; Back returned to the list. After the move back, 1 action waits for an answer (most likely the empty shots bin, which always asks before it is deleted). **Harness:** the test stub decodes `&larr;`. **Gotcha:** bash heredocs eat backslashes in test strings (twice this phase); write those with the Edit tool. |
| 6. Activity, settings file and hidden developer tools | done | 393 / 25 (4 in `test/settings.test.js`, 21 in `test/panel-activity.test.js`) + 2 rewrites / 17 | 5bd07c7 | **User answers (2026-11-29), not in screens.md:** settings.json accepts timings, media types and `dev` only: `safetyScanMs`, `watchDebounceMs`, `watchFallbackPollMs`, `bigImportFiles`, `settleMs`, `batchSize`, `maxAttempts`, `sequenceMinFrames`, `sequenceQuietMs` (numbers above 0), `mediaExtensions` (a list like `[".mov"]`), `dev` (true/false). Never `autoApply` or `stateDir` (a settings file cannot make the mirror remove without asking). A wrong kind: 'Ignored "safetyScanMs" in settings.json: it must be a number'; a broken file: 'Ignored settings.json: it is not valid JSON. Using the built-in settings.' (amber). Copy details for a bug report = the versions line, then the last 50 lines of **today's log file** (not Activity). Files at the top of the project: "Added 3 files to the top of the project". **Choices made (say if wrong):** wrong-kind wording for the other kinds: "it must be a list of file types like \".mov\"" and "it must be true or false"; a number of 0 or less gets "it must be a number". Nested values (`loop`, `removalGrace`) are "not a setting Bin Sync knows". Singulars: "Added 1 file", "Made 1 new bin", "Refreshed 1 clip whose file changed", "Removed 1 item…", "Started watching Music (1 file)". Gave up: the verb follows the work ("Couldn't import / refresh / move / remove X after 3 tries"), said once per file per session. Moved item, gave up, an error and offline are said once (an error again only after a good check; offline again only after it came back). Resumed is grey (the spec's table puts Pause and Resume together under grey). Preview: always "would add N files and make M bins", even with 0; its other counts stay in the log file. "Started watching X (N files)" counts media files with the folder's own rules at the moment it is added. A file rename on disk that was followed after a yes also says "Followed your rename: a.mov → b.mov". Stop watching… → Remove also adds "Removed N items from the project (you said yes)". Activity lines live for the session only (not on disk) and are not per project. The Activity times use the status line's rule (just now / 5 min ago / today 10:42 / 27 Nov 10:42). **Seen failing first:** settings test 1, dev hidden, Activity newest first, all 11 per-event tests (refresh, bin rename, removals, moved, folder added/stopped, Pause/Resume, offline/back, Rename it for me, gave up, error, settings ignored), Preview, Open log file, Copy details for a bug report, and the unwatch removal line. Passed at once, then made to fail by breaking the code: settings tests 2–4, the 200-line test, the internal-word test. Passed at once and kept as guards: "with dev on, Self-test…" (behaviour unchanged), "the ⋯ menu's Activity opens…" (wired with test 4), "timings… never reach Activity". **Rewritten:** "every log line also lands in the day's panel log file, including the ones before startup" → "Activity keeps the last 200 lines; the log file keeps every line" (panel-activity; keeps the startup-line and timestamp checks). "Export index writes…" → "with dev on, Export index writes…". The unwatch Remove test also checks its Activity line. Every test that read the old on-screen log (`byId.log.text()`) now reads the log file (`panel.logFileText(app)`); the log's own wording is unchanged, so they pass as they were. **Built:** `config.readSettings(stateDir)` → `{ values, notes }`, and a `dev: false` default; `panel-host.js` reads it at startup, the test seam's values win, each note becomes an amber Activity line. `activity(text, kind)` keeps the last 200 lines in memory and logs the same line; `reportCheck`, `reportGaveUp`, `reportStatus`, `reportStarted`, `copyReport`. Lines whose text was identical to an old log line (Paused, Resumed, Paused X only, Resumed X, Renamed…, You moved…) now go through `activity()` only, so the log file has them once, as before. `index.html`: `#activityView` (Back, `#activityList`, Open log file `btnActivityOpenLog`, Copy details for a bug report `btnCopyReport`); `#devTools` is `hidden` unless dev; the old `#logCard`, `#log` and `btnClear` are gone. `panel.js` no longer draws log lines on screen (the file write is unchanged; a broken log file is reported in the CEP debugger console). `ui.js`: `renderActivity`, the footer and the ⋯ menu open Activity. Script versions: panel.js v=8, ui.js v=13, panel-host.js v=15. **Harness:** `boot({ dev: true })`; `panel.logFileText(app)`, `panel.activityOf(app)` / `activityTexts(app)` (opens Activity to read it, then goes Back). **Verify:** suite 393/0; `innerHTML` only in a comment; the 7 developer buttons are hidden with dev off and the contract test still finds them wired; log file diff (same run on the phase 5 code, from `git archive HEAD`, and on this code, times cut): only temp paths and the new Activity lines differ. **Premiere check:** none in the plan for this phase. |
| 7. Look, keyboard and screen readers | done | 400 / 7 (4 in `test/a11y.test.js`, 3 in `test/panel-look.test.js`) / 4 | 91ca3ac | **Tests 4 and 6 were not written again:** they already existed from earlier phases. Test 4 is "the ⋯ menu offers Scan now…" in `panel-pause.test.js` (aria-expanded flips, Escape closes it); test 6 is "Review each… lists the files…" in `panel-needsyou.test.js` (aria-expanded false, then true on Hide list). **Seen failing first:** test 3 (the Activity view's Back was named "Back"; screens.md says "Back to folders" for both Back arrows, now fixed), test 7 (no icon), and two added beyond the list: "each view has its own footer: the project line shows only under the main view" (screens.md sections 3, 6, 8: the project footer showed under the settings and Activity views too; it now sits inside `#mainView`) and "the folder list is headed Folders, with + Add" (screens.md section 3; it said "Watch folders"). Passed at once, then made to fail by breaking the code: test 1 (a label taken off), test 2 (aria-live taken off), test 5 (a folder row made a div). **Built:** `index.html` styles rewritten from screens.md "Shared layout and style" (CSS variables; 28 px buttons, 24 px small ones in review lists; card buttons are 28 px as in the mockup; focus ring on `:focus-visible`, drawn inside full-width rows and menu items so the panel edge does not cut it). Each view has a header and footer; the settings and Activity bodies are `.viewBody` / `#activityList`. Pause and Resume get a pause bars / play triangle drawn in CSS (no text, so nothing extra is read aloud). Paused: the status gets a warm background and an amber pause sign (`ui.js` sets `#status.paused`, the only `ui.js` change). Error and gave-up cards get a red dot before the title. The Not set up drop zone shows the panel icon. The manifest names `./icons/icon-normal.png`, `icon-rollover.png`, `icon-dark-normal.png` (23 × 23), each with an `@2x` copy (46 × 46): a folder outline with two arrows, drawn by a one-off script (not kept). Script versions: ui.js v=14. **Choices made (say if wrong):** the plan allows only section 3's colours, but the mockup uses about a dozen more. Kept: section 3's list plus `#3d3d3d` (card border) and `#2a2620` (paused background), both named in screens.md. Mapped: buttons `#2f2f2f` → `#2b2b2b`, hover `#3a3a3a` → `#353535`, primary text white → `#e3e3e3`, quiet text and labels → `#e3e3e3`, grey dot `#6a6a6a` → dim at 55 % opacity, red card border `#5a3330` → red, the offline note `#33291a` / `#f0c27a` → `#2a2620` / amber, Stop watching `#f08a80` → red, Activity line borders `#2e2e2e` → `#353535`. The offline folder row keeps a filled amber dot (screens.md: amber = offline); the mockup draws a ring there, but a ring means "waiting for your OK". Paused rows keep their chevron (the mockup has none; they still open settings). The Needs you screen's footer link "Folders" is not built: Needs you is part of the main view, so it would point to itself. Icon colours (not in the page, so not in the grep): normal `#4a4a4a`, rollover `#232323`, dark normal `#a6a6a6`. **Not checked here:** whether CEP picks the `@2x` icon on a high-DPI screen (phase 8, in Premiere). **Verify:** suite 400/0; `innerHTML` only in a comment; the colour grep finds only the 15 colours above (plus `&#8943;`, the ⋯ character). **Visual check (Chrome, headless):** the real `index.html` loads without Premiere and shows "Starting…". A preview page (the real `index.html` + `ui.js` with example views, kept in the scratchpad only) was drawn at 380 px for Main, the ⋯ menu, Needs you, Review each…, Big import, Paused, Not set up, Unsaved, Folder settings with the re-file hold and More options, and Activity, and at 280 px for Needs you, Main, the hold, Activity and Unsaved. Compared by eye with `docs/design/screens/*.html`: same layout, text and spacing; the differences are the colour mappings above. At 280 px, button rows wrap and nothing is cut off. |
| 8. Docs and the Premiere acceptance run | done; Premiere run stopped by the user after P7 | 402 / 2 (in `loop.test.js`) / 1 | dc70d2e (docs); the fix and the archive move after it | **Docs:** `README.md` "Using it" (no Start, no Preview first; screenshot `docs/images/main.png`, drawn in headless Chrome from the real `index.html` + `ui.js` with example folders, 380 × 440), "Each folder's settings" (the new labels, the "This moves N items" hold), "What it does when you change things in Premiere", "What it never does" (the ADR 0006 exception), "The files it keeps" with a settings.json key table (the keys phase 6 accepts), and the Layout list. `SESSION.md` rewritten: the status line table, a normal run, every Needs you card with its answers, "If something looks wrong", what is proven in Premiere. `CONTEXT.md`: new term **Settings file** (screens say "settings file" for `settings.json`; the sidecar already avoided that word); **Mismatched file** now points to Rename it for me. Every other term the panel shows was already defined. **Version** 0.3.0 in the manifest; `make-package.ps1` built `dist\bin-sync-0.3.0.zip` (icons included); installed with `install.ps1` (copy). **Premiere checks:** see the evidence under the phase 8 table: P1–P6 passed, P7 half, P8–P12 not run (the user asked to stop the manual checks; P7's reopen and P8 were seen in phases 4 and 5). **Found:** after Import on a big import, the first batch runs at once but the rest wait for the next full check (up to a minute) instead of carrying on after `settleMs`. **User answer (2026-11-29): fix it.** Cause: an answer (Import, Scan now, any card) runs its own cycle with `loop.tick()`, which never re-armed the timer, so the loop kept waiting for the safety scan it had armed before. Now a manual cycle re-arms the timer like a timed one (`loop.js` `once()`); a change seen during a manual cycle also runs its follow-up at once now. Tests "a manual cycle that leaves work over carries on after settleMs…" (seen failing: 60000 instead of 3000) and "a manual cycle while the mirror is stopped arms no timer". Zip rebuilt and panel reinstalled. Not watched in Premiere (the test reproduces the log's timing). **Archived** to `docs/archive/` at the user's request. |

---

## 0. Read this first

### Documents, and why each one matters

| Read | Why |
|---|---|
| [`CONTEXT.md`](../CONTEXT.md) | The project's words. Test names, button labels and panel text use these terms and avoid the ones marked _Avoid_. These terms are new or changed for this redesign: **Needs you**, **Needs a look**, **Re-file**, **Big import**, **Paused**, **Not set up**, **Activity**. |
| [`docs/adr/0001-cep-panel-not-uxp.md`](adr/0001-cep-panel-not-uxp.md) | Why this stays a CEP panel. A UXP port is out of scope. |
| [`docs/adr/0002-identity-by-media-path.md`](adr/0002-identity-by-media-path.md) | Items are known by their media path. "Import it again" and "Leave it out" key on this. |
| [`docs/adr/0003-only-items-under-a-watch-folder.md`](adr/0003-only-items-under-a-watch-folder.md) | The mirror only touches items under a watch folder. Nothing in this redesign widens that. |
| [`docs/adr/0004-destructive-changes-ask.md`](adr/0004-destructive-changes-ask.md) | Removals, renames, bin deletions and re-files still ask. This redesign only changes **how** they are asked (grouped, in one list), never **whether**. |
| [`docs/adr/0005-start-on-add-ask-on-big-import.md`](adr/0005-start-on-add-ask-on-big-import.md) | Why the first-time "Preview, then Start" step goes, and why big imports still ask. Phase 2 builds this. |
| [`docs/adr/0006-panel-may-rename-a-mismatched-file.md`](adr/0006-panel-may-rename-a-mismatched-file.md) | The panel's first and only write into a watch folder. Phase 4 builds this, with its limits. |
| [`docs/design/screens.md`](design/screens.md), and the live mockup (private to the owner: https://claude.ai/artifact/AM6P8yMz5B6MZgBqG8PVaj) | **The visual spec.** One section per screen: 1 Not set up, 2 Save your project to start, 3 Main, 4 Big import, 5 Needs you, 6 Folder settings, 7 Paused, 8 Activity. Copy wording, layout and colours from here. Where the file and the live mockup differ, the file wins. To see a screen, open [`docs/design/screens/<Name>.html`](design/screens/) in a browser: a plain copy of each screen as it first looks, with the click-only parts kept in the markup as `hidden`. |
| [`docs/archive/bin-sync-PLAN.md`](archive/bin-sync-PLAN.md), section 0 and section 14 | How the v2 build was run, the verified Premiere facts and the past incidents. Read section 14 before any Premiere check. |
| [`README.md`](../README.md), [`SESSION.md`](../SESSION.md) | User docs. Both describe the **old** panel (pill, Start, Preview first). Phase 8 rewrites them. Do not trust them for how the new panel behaves. |
| `C:\Users\rexon\.claude\plans\since-this-extension-is-cozy-zebra-of-0b38745b-cbc5-45fd-aac1-3dd485b797fc.md` | The approved design plan this file expands, with the 16 decisions in the user's own order. |

### Where the code is

| What | Path |
|---|---|
| Panel markup and CSS | `extension/index.html` |
| Drawing the panel (no logic, no `innerHTML`) | `extension/js/ui.js` (`createUi(handlers)` returns `{ render(view) }`) |
| Wiring: project, folders, loop, answers | `extension/js/panel-host.js` |
| CEP bridge and log file | `extension/js/panel.js` |
| Engine (pure Node, unit-tested) | `extension/engine/` (`planner.js`, `loop.js`, `memory.js`, `watchconfig.js`, `config.js`, …) |
| Panel tests (real panel files, mock Premiere, DOM stub) | `test/panel-contract.test.js` |
| Mock Premiere and temp folders | `test/helpers/fake-premiere.js`, `test/helpers/fixture.js` |
| Manifest | `extension/CSXS/manifest.xml` (`<Icons/>` is empty today) |

What the panel does today, in one paragraph: `panel-host.js` finds the open project, reads its
sidecar, and builds one `view` object (status, binding, plan, folders, unwatch questions). It hands
that object to `ui.render(view)`, which draws 8 cards: the pill, the project line, the numbers, Needs
you (`approvals`), Preview, Mismatched, Gave up (`flagged`) and Needs a look (`conflicts`). The
buttons call back into `panel-host.js` through the `handlers` given to `createUi`. The redesign keeps
this split: **`panel-host.js` decides, `ui.js` draws.**

### Hard rules while implementing

1. **One phase at a time.** Finish a phase's checks before starting the next. No code for a later
   phase.
2. **Red before green, one slice at a time.** Write one failing test, run it and **watch it fail
   for the expected reason**, then write only enough code to pass it. Then the next test. Do not
   write a phase's tests in bulk first. The test lists below give the order. Change the order if a
   test teaches you something, and say so in the Notes column.
3. **Existing tests that the new design contradicts are rewritten first, then the code.** Example:
   the test "a project the mirror has never run on gets a Preview and waits for Start" becomes "a
   project with watch folders starts by itself when opened". Rewrite it, watch it fail against the
   old code, then change the code. Never delete a test without writing down which new test covers
   its behaviour, or why that behaviour is gone (cite the ADR).
4. **Expected values come from the spec, not the code.** The expected text comes from `screens.md` or
   this plan, written as a literal. Never build it the same way `ui.js` does.
5. **Test only at the agreed seams** (section 2). No tests of private functions.
6. **Keep the rules the contract test enforces.** No `innerHTML` in `ui.js` (text from disk is
   shown as text). Every id a script asks for exists in `index.html`. No button id is left unwired.
   The script order is fixed: `panel.js`, `ui.js`, `panel-host.js`, `spike2.js`.
7. **ExtendScript (`extension/jsx/`) is ES3 and ASCII only.** This redesign should not need to touch
   it. If it does, stop and say why first.
8. **Premiere checks happen in a throwaway project only**: `C:\Temp\binsync-bench\bench.prproj` or a
   new one under `C:\Temp`. **Never `B2A4_26`.** Use **real** media: a file of filler bytes with a
   media extension makes Premiere show a modal error box that blocks the panel (archived plan,
   14.3).
9. **Git: ask first, always.** Before any git action, run `git rev-parse --show-toplevel` and check
   it is `C:/Users/rexon/premiere-bin-sync`. Never create a branch, commit, push or open a pull
   request without the user's explicit yes. At the end of each phase, show the user one short list
   (repo, branch, action) and wait. Suggested: one branch for the redesign, one commit per phase.
10. **Talk to the user simply.** Plain words, short sentences, no jargon (the user's standing rule).
11. **If the spec does not say, ask.** Wording comes from `screens.md`. Behaviour comes from this
    plan and `CONTEXT.md`. If neither covers a case, stop and ask the user. Do not invent wording
    or behaviour and carry on.

### Working across chats

The whole plan does not fit in one conversation. Plan on **one phase per chat**.

- **Starting a chat:** read this file top to bottom, then the Progress table. The first phase not
  marked "done" is the one to work on. If it says "in progress", read its Notes, run the suite, and
  carry on from the first test in that phase's list that is not written yet.
- **Ending a chat, or a phase:** update the Progress table: status, test counts, the commit if
  there is one, and in Notes anything the next agent must know. That means tests reordered or
  rewritten (and which old test each one replaced), surprises, and open questions for the user. The
  table is the only handover. Nothing else carries over between chats.
- **Mid-phase handover:** leave the suite green, or write down exactly which test is red and why.
  Never hand over with uncommitted, unexplained changes. Ask the user to commit first, or list the
  changed files in Notes.
- **Premiere checks:** if the agent cannot drive Premiere, it writes the steps for the user, waits
  for them to run, then reads the log file to confirm. It never marks a Premiere check passed
  without having seen the result.

### Running the tests

```
node --test --test-timeout=15000 test/*.test.js
```

Run it from the repo root. The baseline on 2026-11-28 is **286 pass, 0 fail**. The timeout matters:
a failing panel test can leave a promise pending and keep node running. A panel test that starts the
mirror must pause it before it ends, or the mirror keeps node alive.

---

## 1. Locked decisions (from the interview, with the reason for each)

| # | Decision | Why |
|---|---|---|
| L1 | Audience: **public Premiere editors**. | It is going open source. Nobody reading the panel knows how it was built. |
| L2 | **Stay CEP.** New UI only, no UXP port (ADR 0001). | UXP in Premiere is new and its UI kit is pinned to an old Spectrum release. A port is its own project. |
| L3 | **Status first.** One plain sentence on top, then Needs you (only when not empty), then Folders, then "Activity ›". | Editors check sync tools at a glance, the way they check Dropbox: "is it fine?" first, details on demand. |
| L4 | **On by default.** One Pause/Resume button in the header. A "⋯" menu holds Scan now, Preview changes, Activity and Open log file. The interval picker goes: checks run every 60 s, and the settings file can still change that. | Start/Stop plus an interval picker made users manage the tool. The watcher already reacts within a second (v2 step 8), so the interval is only a safety net. |
| L5 | **A big import asks** (more than 200 files in a newly added folder): "Import 1,840 files from Shoot_Day2?" with [Import] and [Change settings first]. | ADR 0005. A wrong target on a big folder leaves many bins to clean up by hand. A small folder is cheap to fix. |
| L6 | **Pause is remembered** per project, on this machine. Status says "Paused" with a Resume button. | A user who paused expects it to stay paused after Premiere restarts. |
| L7 | **Deletions still ask, in groups.** Questions of the same kind from the same folder are asked together: "12 files were deleted from Footage", with [Remove all 12] [Keep all] [Review each…]. | ADR 0004 stays. Twelve separate questions for one deleted folder of footage is noise. |
| L8 | **One Needs you list.** Mismatched files, gave-up work, Needs a look items and errors all go in it. Each item has a sentence and at least one button. | The old panel had 4 lists, and 2 of them had no buttons: the user saw a problem with nothing to do about it. |
| L9 | **Mismatched file: [Rename it for me]** (renames that one file; refuses if the new name exists), [Show in Explorer], [Ignore]. | ADR 0006. The fix is always the same rename, and finding the file by hand was the hard part. |
| L10 | **Removed in project** (file still on disk): [Import it again] [Leave it out], and the answer is remembered. **Moved in project**: no question, only an Activity line. | A moved item is the user's choice and already respected. A removed one is ambiguous, so the panel asks once. |
| L11 | **Smart defaults.** A dropped folder just works: wrapper bin, subfolders as bins. A folder's settings view shows two settings in plain words ("Put its files in", "Subfolders") with a live example. Colour label, file types, skip folders and image sequences sit under "More options". | Most people never change anything. The 9-field editor scared the rest. |
| L12 | **Re-file is asked in settings**, at the moment of the change: "This moves 42 items already in your project" with [Apply and move] [New files only] [Cancel]. It is no longer a later Needs you question. | The question belongs where the cause is. A question that shows up later, away from the change, reads as a bug. |
| L13 | **Wording.** "Paused" only means someone pressed Pause. No folders: "Not set up", with a big drop zone and [Watch this project's folder]. An unsaved project: "Save your project to start". | The old pill said "paused" for an unsaved project, which clashes with a real Pause button. |
| L14 | **Errors** turn the status amber or red with the reason ("Renders is offline. Nothing was removed."). A real error is also a Needs you item. There is no bare red "error" pill. | The pill said "error" with no reason and no next step. |
| L15 | **Developer tools are hidden** behind a `dev` setting. The log becomes **Activity**: newest first, plain sentences, the last 200 lines, plus "Open log file" and "Copy details for a bug report". | Self-test, index export and the spike buttons are for whoever is working on the tool, not for editors. |
| L16 | **Dark only**, matched to Premiere's default dark grey. | CEP's theme events are unreliable in Premiere (reported in 2025 and 2026). A theme that fails to follow is worse than a fixed one. |
| L17 | **Solid basics for keyboard and screen readers.** Tab reaches everything, Enter and Space work, focus is visible, every field has a real `<label>`, and status changes are announced (`aria-live`). No custom shortcuts. | A public tool should be usable without a mouse. Custom shortcuts clash with Premiere's own. |

Defaults taken without asking (the user saw these with the mockup and did not object):

- Questions are grouped by **kind + watch folder**.
- Activity keeps the **last 200 lines**. The log file keeps everything.
- The panel gets an **icon** in the manifest.
- Buttons are **28 px** tall, like Premiere's own panels.
- Folder settings gets **"Pause this folder only"**. It is saved on this machine, in the memory
  (see R2), not in the sidecar's shared `enabled` setting.

### Settled after the plan was written (user, 2026-11-28: "go with your recommendations")

| # | Point | Decision |
|---|---|---|
| Q1 | Which test seams to use. The TDD rules say to agree on these before writing any test. | **The three seams in section 2.** |
| Q2 | "Pause this folder only" uses the word **Paused** for one folder, but `CONTEXT.md` said Paused is the whole mirror. | **The glossary is widened** (already done in `CONTEXT.md`): Paused is the mirror, or one watch folder, stopped because someone pressed Pause. A folder stopped because its bin was deleted is **not** Paused. Its row says "Its bin was deleted", and it is a Needs you item with Recreate / Stop watching. |
| Q3 | README says `%LOCALAPPDATA%\PremiereBinSync\settings.json` holds machine-wide defaults, but **no code reads that file today**. `config.defaults()` only takes overrides from the test seam (`window.__binsyncConfig`, `panel-host.js:953`). L4 (scan timing) and L15 (the `dev` switch) both rely on this file. | **Phase 6 adds a small reader.** It reads the file if it is there, checks each value, ignores the ones it does not know and says so in Activity. A missing file means plain defaults. |
| R1 | A senior review of this plan (user, 2026-11-28: "yes"). | Six changes, written into the phases below: **(1)** the panel redraws a part only when what it shows changed, so focus, open lists and unsaved settings survive a check (phases 1, 3, 5). Today every check clears and rebuilds every list. **(2)** No flashing "Checking…": the status changes only when there is real work (phase 1). The status area is read aloud, so a flicker would be announced every time. **(3)** Short Premiere checks at the end of phases 2 and 4, not only in phase 8. **(4)** The review list shows no "used in N sequences" note: the panel only learns that after Premiere refuses a removal, and finding out earlier means scanning every sequence. **(5)** "N things need you" counts cards, not files. **(6)** A "could ship here" mark after phase 5. Also cut: no new list of every bin for "A bin that's already there…" (keep the old editor's text box), Premiere's version comes from CEP's host info (no new ExtendScript), and the old pill waits in the tests move to one helper in phase 0 instead of one failing test each. |
| R2 | A check that a fresh agent could build this without guessing (user, 2026-11-28: "go"). | **(1)** `screens.md` section 5 now has the wording for every kind of card and every group, so no card text is invented. **(2)** `screens.md` section 8 now lists which events get an Activity line. Everything else goes to the log file only. **(3)** `loop.js` may report how many files it is adding (phase 1), so the status can say "Adding 12 files…". Today it only says "busy". **(4)** `boot()` hands the panel the real `require`, so phase 0 adds a way to swap in fakes for Explorer and the clipboard. **(5)** The new module is `engine/needsyou.js`, not `inbox.js`, because `CONTEXT.md` lists "inbox" as a word to avoid. **(6)** **"Pause this folder only" is saved on this machine**, in the memory (`memory.folders[id].pausedAt`), like the main Pause. The sidecar's `enabled` is shared with anyone who opens the project, so it is kept only for "its bin was deleted" (`pausedReason: "bin-deleted"`). This matches `CONTEXT.md`: Paused is "remembered for that project on that machine". |
| — | The mockup's HTML files are not Markdown and do not open on their own. | **[`docs/design/screens.md`](design/screens.md) is the reference**: every screen's text, buttons and layout, plus a link to the live mockup. **[`docs/design/screens/`](design/screens/) holds plain HTML copies** that open in any browser, for looking. |

---

## 2. Test seams (confirmed by the user: Q1)

A seam is the public edge a test works through. Tests go only here.

| Seam | What a test does | Why here |
|---|---|---|
| **S1. The booted panel**: the real `index.html` scripts, loaded the way Premiere loads them, with the mock Premiere, a temp folder on disk and a temp memory folder. The harness `boot()` is in `test/panel-contract.test.js`. | It reads what the user would read (the status text, Needs you entries, folder rows, Activity) and presses what the user would press (`onclick` on a button found **by its label**). It checks the result in the mock project, on disk, in the sidecar and in the memory file. | This is the product as a user meets it. It catches wiring mistakes that unit tests miss, and every one of those happened at least once during v2. Most tests in this plan live here. |
| **S2. Engine modules through their exports**: `planner.plan()`, `memory.load/save`, `watchconfig`, `config.defaults()`, and two new small modules: `engine/needsyou.js` and `engine/fixname.js`. | It calls the function with plain inputs and checks the plain output, or the files it wrote in a temp folder. | Grouping rules have many cases, and the rename has dangerous edge cases. Testing every case through the DOM stub would be slow and fragile. These cases get unit tests, plus **one** panel test each to prove the wiring. |
| **S3. Static checks of the shipped files**: `index.html`, `manifest.xml`, and `ui.js` as text. | It reads the files and checks rules: every field has a label, the status area has `aria-live`, icon buttons have names, the manifest's icon files exist, there is no `innerHTML`. | Accessibility rules are properties of the markup. A static check is exact and cheap. |

**Mocked only at the system edge:** Premiere (the existing mock), and three Windows calls the panel
makes: opening Explorer, opening the log file, and the clipboard. These go through one
`openExternal` / `copyText` helper in `panel-host.js` that uses `require("child_process")`. Today
`boot()` hands the panel Node's real `require`, so it cannot fake these yet. Phase 0 adds a
`boot({ fakes: { child_process: … } })` option that wraps `require` and returns the fake for that one
name. Nothing inside the engine is mocked.

**What these seams cannot prove:** how the panel looks, real focus order, and real CEP behaviour
(clipboard, Explorer, drag and drop). Those are checked by eye in Premiere in phase 8.

---

## 3. Design reference

- **Screens:** [`docs/design/screens.md`](design/screens.md). Section 3 (Main) is the everyday
  view. Section 5 (Needs you) has every kind of question and its buttons. Section 6 (Folder
  settings) has the settings view and the re-file hold.
- **Colours and sizes** (copy into `index.html` as CSS variables):
  background `#232323`, raised `#2b2b2b`, field `#1e1e1e`, borders `#353535` / `#4a4a4a`, text
  `#e3e3e3`, dim text `#a6a6a6`, primary `#1f6fc5`, green `#4fbf7f`, amber `#e2a03f`, red `#ef6a5f`,
  focus ring `#5aa6ff`, link `#8cc0ff`. Font: Segoe UI 12 px. Buttons 28 px tall (24 px for small
  ones inside a list). Section labels: 11 px, uppercase, letter-spaced, dim.
- **Status dot:** green = up to date, blue = working, amber = needs you / offline / paused, red =
  an error.
- **Views:** Main, Folder settings, Activity. Only one shows at a time. Back (←) returns to Main.
  Views are shown and hidden, never rebuilt from HTML strings.

---

## Phase 0. Baseline and test harness

**Goal:** a green baseline and a test harness that later phases can use. No product code changes.

**Why first:** the new tests need to find buttons by label and read attributes, and the stub cannot
do either yet. Changing the harness while product code also changes would hide what broke what.

**Read:** `test/panel-contract.test.js` (`makeDom`, `makeCep`, `boot`, `waitFor`).

**Do:**

1. Run the suite. Write the count in the Progress table (expect 286).
2. Move `makeDom`, `makeCep`, `boot`, `waitFor`, `readState`, `readMemory` and `bootWithSfx` from
   `test/panel-contract.test.js` into `test/helpers/panel.js`, so new test files can use them.
   `panel-contract.test.js` requires them from there.
3. Add to the DOM stub only what later phases need: `setAttribute` / `getAttribute`, a `disabled`
   field, and `querySelector`-free helpers in `test/helpers/panel.js`:
   `findButton(node, label)` (depth-first, matches a button's text that starts with `label`),
   `textOf(node)`, `isShown(node)` (no `hidden` on it or any parent).
4. Add `waitForStatus(env, predicate)` to `test/helpers/panel.js`, and switch every
   `pill.textContent === "watching"` wait in the suite to it. For now it reads the pill, so the
   suite stays green. Phase 1 changes only this helper to read the status sentence. This is a test
   tidy-up with no behaviour change, so it gets no failing test of its own.
5. Add a `fakes` option to `boot()`: `boot({ fakes: { child_process: fakeChildProcess } })`. The
   panel gets a `require` that returns the fake for a named module and the real one for everything
   else (section 2). Nothing uses it until phase 4.
6. The seams (Q1) are already confirmed: no step here.

**Verify (agent runs these):**

- [ ] `node --test --test-timeout=15000 test/*.test.js` shows **286 pass, 0 fail**, the same tests
      as before. No test was added, removed or renamed.
- [ ] `grep -n 'pill.textContent' test/*.test.js` prints nothing. Only `waitForStatus` reads it.
- [ ] `git diff --stat` shows changes only under `test/` (plus this plan file).
- [ ] No product file changed: `git diff --stat -- extension` prints nothing.

---

## Phase 1. Status line and Not set up

**Goal:** the top of the panel says, in one sentence, what is going on. A project with no folders
gets a guide instead of an empty list.

**Why now:** every later phase changes what the status says ("Paused", "3 things need you"). The
sentence needs to exist first. It also replaces the pill, whose "paused" clashes with phase 2's
Pause button (L13).

**Read:** `screens.md` sections 1, 2 and 3. `ui.js` `renderPill`, `renderProject`,
`renderNumbers`. CONTEXT terms **Not set up**, **Offline folder**.

**Red → green, in this order (S1 unless noted):**

1. `a project with no watch folders says "Not set up" and offers "Choose a folder…" and "Watch this project's folder"`
2. `an unsaved project says "Save your project to start" and its drop zone is switched off`
   (rewrites "an unsaved project disables the folder section and says why").
3. `a running mirror with nothing to do says "Up to date" with its file and folder counts`
   (expected detail, from `screens.md` section 3: `214 files from 3 folders`. Use the fixture's real numbers.)
4. `while files are being added the status says "Adding N files…"`
5. `a check with nothing to do never changes the status line` (no flashing "Checking…"). Reason:
   the panel checks within a second of any file change, and the status area is read aloud, so a
   flicker would be announced every time (R1).
6. `an offline folder turns the status amber, names the folder, and says nothing was removed`
   (rewrites the "offline: <folder>" part of "a sidecar with two folders mirrors both…").
7. `a loop error turns the status red with the reason`
8. `after a check with no changes, the panel's buttons are the same ones as before, and an open
   folder editor stays open with what was typed` (R1). Today every check clears and rebuilds every
   list, so a keyboard user loses their place and typing is cut off.
9. Switch `waitForStatus` (phase 0) from the pill to the status sentence. The whole suite is the
   test.

**Build:**

- `index.html`: new header (title, a placeholder for Pause, the ⋯ button), a status section
  (`status`, `statusLine`, `statusDetail`, with `aria-live="polite"`), and a not-set-up section
  (`notSetUp`, drop zone, `btnChooseFolder`, `btnWatchProjectFolder`). Remove `pill`, `project` and
  `numbers`. The timing numbers move to Activity in phase 6. Until then they are dropped from the
  screen, not logged elsewhere.
- `ui.js`: one `renderStatus(view)` that picks exactly one state: not set up, unsaved, paused (in
  phase 2), working, needs you (in phase 3), error, offline, up to date. **The order of those checks
  is the spec**: an error beats offline, and offline beats up to date. "Working" means the check
  has files to add or change, never only that a check is running.
- `loop.js` (the one engine change in this phase, R2): just before it applies a chunk, publish the
  status once more with `adding: N`, where N is the number of import actions still to run in this
  check. It is 0 or missing otherwise. Today the loop publishes only when a check ends, with
  `busy`, which is not enough to say "Adding 12 files…". Add one S2 test in
  `test/loop.test.js`: `the loop reports how many files it is
  about to add`.
- `ui.js`: redraw a section only when what it would draw has changed. Keep it simple: build a
  short text signature of the section's content, and skip the redraw if it matches the last one.
  Later phases rely on this for open lists and unsaved settings.
- Footer: project file name and "Activity ›" (the button is wired in phase 6; until then it opens
  the log card that still exists).

**Verify:**

- [ ] Full suite green. New count = 286 + new tests. Each new test was seen failing first (write it
      down in Progress).
- [ ] The contract test passes: no missing ids, no unwired `btn` ids.
- [ ] `grep -n "innerHTML" extension/js/ui.js` prints nothing.
- [ ] `grep -n '"pill"\|"numbers"' extension/js test` prints nothing.
- [ ] Read the diff. Every changed line serves this phase.
- [ ] Ask the user about a commit (rule 9).

---

## Phase 2. Runs on its own, Pause is remembered, big import asks

**Goal:** no Start button. Adding a folder starts the mirror, opening a project starts it, and
Pause stops it until Resume, across restarts. A folder of more than 200 new files asks first.

**Why:** ADR 0005, L4, L5, L6. The first-time Preview gate read as "nothing happened" and guarded
nothing that ADR 0004 does not guard already.

**Read:** ADR 0005. `panel-host.js` `checkBinding`, `loopBinding`, `actOnStartDecision`,
`consentNow` (the `lastStartedAt` path), `startup`. `memory.js` `emptyMemory` and its repair code.
`planner.js`, the import branch (around line 467). `screens.md` sections 3 (⋯ menu), 4 and 7.

**Red → green, in this order:**

1. S2 `memory`: `pause is saved in the project's memory and read back`
   (new field `pausedAt`: a timestamp, or 0 for not paused).
2. S2 `memory`: `a memory file written before pausedAt existed loads as not paused`.
3. S1: `a project with watch folders starts by itself when opened, even if the mirror never ran on it`
   (rewrites "a project the mirror has never run on gets a Preview and waits for Start…").
4. S1: `adding a folder starts the mirror: its files arrive without pressing anything`
   (rewrites "adding a folder before Start runs the Preview again…").
5. S1: `Pause stops the mirror and the status says Paused, with the time it was paused`.
6. S1: `a paused project stays paused when the panel opens again`. Boot twice on the same state dir.
7. S1: `Resume starts it again, and files added while paused come in`.
8. S1: `switching to another project follows that project's own pause` (rewrites "switching to a
   never-seen project while running stops the mirror and previews instead").
9. S2 `planner`: `a folder the mirror has never imported into, with more than 200 files to import, holds them as one bigImport question`.
   The held action has `type: "bigImport"`, the folder id, the count and 3 example bin paths.
   No import or ensureBin actions are planned for that folder.
10. S2 `planner`: `exactly 200 files import without asking` (the edge).
11. S2 `planner`: `files already in the project are adopted, not counted toward a big import`.
12. S2 `planner`: `once bigImport is approved, the folder imports as usual` (the approval is
    remembered with the existing answer mechanism, keyed by the folder id).
13. S1: `a new folder of 201 files says "Import 201 files from <folder>?" and imports nothing until Import is pressed`.
14. S1: `"Change settings first" opens that folder's settings and still imports nothing`
    (until phase 5 the settings view is the old editor; the test only checks that the view
    opened and nothing was imported).
15. S1: `the ⋯ menu offers Scan now, Preview changes, Activity and Open log file, and Scan now runs a cycle`.

**Build:**

- `memory.js`: `pausedAt` in `emptyMemory` and in the repair code. Keep `lastStartedAt`: old files
  have it. It no longer gates anything, but do not drop it from files.
- `config.js`: `bigImportFiles: 200`.
- `planner.js`: the `bigImport` hold (tests 9–12). This is the **only** planner change in the whole
  plan. Reason: the hold must happen before bins are planned. Otherwise a big folder would still
  create 14 empty bins before anyone answers.
- `ui.js`: a `bigImport` entry in `REQUIRES` (wording from `screens.md` section 4), header Pause/Resume,
  the ⋯ menu (a `<button aria-haspopup="menu" aria-expanded>` and a list of buttons; Escape and a
  click outside close it).
- `panel-host.js`: remove the first-time gate (`actOnStartDecision`'s Preview branch, the "First
  time for this project" line). Add `onPause` / `onResume`, which save `pausedAt` through the same
  memory write `consentNow` uses. Start the loop whenever the project is bound and not paused.
- `index.html`: remove `btnStart`, `btnStop`, `interval`. Add `btnPause` and the menu buttons
  (`btnScan`, `btnPreview`, `btnActivity`, `btnOpenLog`).
- Safety scan interval: `config.safetyScanMs` only (the settings file arrives in phase 6).

**Verify:**

- [ ] Full suite green. Every rewritten test is listed in Notes with the test it replaced.
- [ ] `grep -n 'btnStart\|btnStop\|"interval"\|First time for this project' extension test` prints nothing.
- [ ] A memory file from before this phase still loads: test 2 is green.
- [ ] `node extension/engine/dryrun.js` on the test fixture still runs. The dry run uses the
      planner, so check that the `bigImport` hold shows up there in words, not as a raw type.
- [ ] **Quick Premiere check** (about 10 minutes, throwaway project, real media, rule 8). Do P2,
      P3 and P4 from phase 8. The mock is not Premiere, and this phase changes when the mirror
      runs, so it gets checked for real now and not only at the end (R1). If the agent cannot
      drive Premiere, it writes the steps for the user and reads the log afterwards.
- [ ] Contract test, `innerHTML` grep, diff read. Ask about a commit.

---

## Phase 3. One Needs you list, asked in groups

**Goal:** every question and every problem sits in one list. Each entry has a sentence and at least
one button, and questions of the same kind from the same folder are asked together.

**Why:** L7, L8. The old Gave up and Needs a look lists showed problems with nothing to press.

**Read:** CONTEXT **Needs you**, **Gave up**, **Remove anyway**. ADR 0004. `screens.md` section 5.
`ui.js` `REQUIRES`, `renderApprovals`, `renderFlagged`, `renderMismatched`, `renderConflicts`,
`renderUnwatch`. `panel-host.js` `answer`, `retry`, `approvalKey`, `answerUnwatch`,
`recreateFolder`, `stopAfterDelete`.

**New module `extension/engine/needsyou.js`** (pure, no DOM). It has one export,
`build({ plan, unwatch, folders, memory, lastError }) → entries`. Each entry is
`{ key, kind, folderId, title, detail, items: [...], answers: [{ label, decision }] }`. The words
live here, not in `ui.js`, so they can be tested without the DOM. `ui.js` only draws entries.

**Red → green, in this order:**

1. S2 `needsyou`: `one removal is one entry that names the file`.
2. S2 `needsyou`: `12 removals from Footage are one entry: "12 files were deleted from Footage"`
   with the answers Remove all 12 / Keep all / Review each…
3. S2 `needsyou`: `removals from two folders are two entries`.
4. S2 `needsyou`: `a removal Premiere refused becomes "Premiere kept A001.mov because it's used in a sequence" with Remove anyway and Keep it`.
5. S2 `needsyou`: `a gave-up file is an entry with Try again and Copy details`.
6. S2 `needsyou`: `a mismatched file is an entry with Show in Explorer and Ignore`
   (Rename it for me arrives in phase 4).
7. S2 `needsyou`: `a removed-in-project file is an entry`. `a moved-in-project item is not`.
8. S2 `needsyou`: `an unwatch question, a renamed file, a bin gone from disk, a grown image sequence, a big import and a folder whose bin was deleted are each one entry`.
   **All card and group wording comes from `screens.md` section 5** ("The other kinds of card" and
   "Grouping"). Copy it as literals into the tests. If a case comes up that section 5 does not
   cover, stop and ask the user for the wording. Do not invent it.
9. S2 `needsyou`: `a loop error is an entry with Try again and Copy details`.
10. S2 `needsyou`: `every entry of every kind has at least one answer` (a table of one example per kind).
11. S1: `Remove all removes every item in the group in one go` (rewrites "the panel shows a
    question, and the button in the list gets the removal done"). Keep its double-click check:
    one click answers once, and every button in that entry turns off.
12. S1: `Keep all keeps them, and they are not asked again on the next cycle`.
13. S1: `Review each… lists the files; answering one leaves the others asked`. The lines carry no
    "used in N sequences" note (R1): the panel only knows a clip is in a sequence after Premiere
    refuses to remove it, and that case already gets "Remove anyway".
14. S1: `an open Review each… list stays open across a check` (R1, using phase 1's redraw rule).
15. S1: `while anything needs you, the status says "N things need you"`, then
    `"1 thing needs you"` (singular), then "Up to date" once it is empty. **N counts cards, not
    files**: 12 deleted files in one card plus 1 mismatched file is "2 things need you" (R1).
16. S1: `a folder whose bin was deleted is asked under Needs you with Recreate and Stop watching`
    (rewrites "a mirror bin you delete in Premiere pauses its folder with Recreate / Stop
    watching…"; its row says "Its bin was deleted", not "Paused" (Q2).

**Build:**

- `ui.js`: one `renderNeedsYou(entries)`. Remove the `approvals`, `flagged`, `mismatch` and
  `conflicts` cards and their render functions. Remove the Preview card from the main view
  (Preview changes in the ⋯ menu shows its result in Activity; see phase 6).
- `panel-host.js`: build the view's `needsYou` with `needsyou.build`. A group answer calls the
  existing `answer(action, decision)` once per action in the group. **No new answer path.** The
  removal machinery is proven in Premiere, so it is not rebuilt.
- `index.html`: one `needsYou` section (hidden when empty), with a section label.

**Verify:**

- [ ] Full suite green. Every rewritten test is listed with the one it replaced.
- [ ] `grep -n 'flaggedCard\|mismatchCard\|conflictsCard\|"approvals"' extension test` prints nothing.
- [ ] Test 10 covers every `kind` that `needsyou.build` can return. Check by reading `needsyou.js`.
- [ ] ADR 0004 still holds: no test or code path removes, re-points or deletes without an answer.
      Check by reading `git diff` for `approved: true` and `decision` defaults.
- [ ] Contract test, `innerHTML` grep, diff read. Ask about a commit.

---

## Phase 4. Answers that fix things

**Goal:** the buttons do the fix: Rename it for me, Import it again, Leave it out, Ignore, Show in
Explorer, Copy details.

**Why:** L9, L10, ADR 0006. A problem the user can only read about is still a problem.

**Read:** ADR 0006, ADR 0002. CONTEXT **Mismatched file**, **Needs a look**. `engine/sniff.js`
(where `suggestExtension` comes from). `memory.js` (how per-folder blocks and answers are stored).

**New module `extension/engine/fixname.js`**, one export: `renameToMatch(absPath, newExtension, folderRoot)`.
It returns `{ ok: true, newPath }` or `{ ok: false, reason }`.

**Red → green, in this order:**

1. S2 `fixname`: `renames logo.png to logo.jpg` (a real temp file).
2. S2 `fixname`: `refuses when logo.jpg already exists, and both files are left as they were`.
3. S2 `fixname`: `refuses a path outside the watch folder`.
4. S2 `fixname`: `refuses when the file is gone`, with a reason the panel can show.
5. S2 `fixname`: `refuses an extension that is not a known media type`.
6. S1: `Rename it for me renames the file, and it is imported on the next check`.
7. S1: `Rename it for me when the new name is taken says so in the entry and changes nothing`.
8. S2 `memory`: `Ignore for a mismatched file is remembered against its path and size + time, and a changed file is asked again`.
   This is the same rule ADR 0004 uses for answers.
9. S1: `Ignore removes the entry, and reopening the panel does not bring it back`.
10. S1: `Import it again brings back an item removed in Premiere`. It forgets the tracked record
    for that path, so the next cycle sees an untracked file and imports it. That uses the existing
    import path, with no planner change.
11. S2 `memory` + S1: `Leave it out is remembered; the entry does not come back after reopening`.
12. S1: `an item moved to another bin in Premiere adds one Activity line and no entry`.
13. S1 (edge mocked): `Show in Explorer opens Explorer with the file selected`
    (`explorer.exe /select,"<path>"`).
14. S1 (edge mocked): `Copy details copies the file path, the error and the panel version`.

**Build:**

- `memory.js`: per folder, `ignored` and `leftOut`, each `{ rel: fingerprint }`, plus repair code
  for old files.
- `needsyou.js`: skip entries whose rel and fingerprint match `ignored` / `leftOut`. Add Rename it for
  me to mismatched entries (only when `suggestExtension` is known) and Import it again / Leave it
  out to removed-in-project entries.
- `panel-host.js`: the handlers, and one `openExternal(kind, path)` and one `copyText(text)` at the
  system edge (section 2).

**Verify:**

- [ ] Full suite green.
- [ ] `grep -rn "renameSync\|unlinkSync\|writeFileSync" extension/engine extension/js` shows only
      `fixname.js`'s one rename plus the writes that existed before (sidecar, memory, log). Compare
      with `git stash` or `git show HEAD:<file>`. ADR 0006 says nothing else in a watch folder is
      ever written.
- [ ] `fixname.js` never overwrites: test 2 is green, and the code checks that the new name does not
      exist immediately before it renames.
- [ ] **Quick Premiere check** (throwaway project, real media, rule 8). Do P6 and P7 from phase 8.
      This is the panel's first write into a user's folder (ADR 0006), so it gets checked on a real
      disk now (R1).
- [ ] Contract test, `innerHTML` grep, diff read. Ask about a commit.

---

## Phase 5. Folder list and folder settings

**Goal:** the folder list shows each folder as one readable row. Clicking a row opens a settings
view with two plain settings and a live example. A change that would move items is held right
there.

**Why:** L11, L12. The old inline 9-field editor saved on every keystroke, and its re-file question
showed up later in another list.

**Read:** `screens.md` sections 3 (rows) and 6. CONTEXT **Target**, **Wrapper bin**, **Subfolder
mode**, **Re-file**, **Unwatch**. `ui.js` `editorFor`, `renderFolders`. `panel-host.js`
`editFolder`, `editSidecar`, `removeFolder`. `watchconfig.updateFolder`. In `planner.js`, how the
`refile` question is made from the revision. CONTEXT **Paused** (widened by Q2).

**Red → green, in this order (all S1):**

1. `each folder row shows its name, where its files go and how many files, with a dot for its state`
   (expected text from `screens.md`: `Into bin "Footage" · 168 files`).
2. `clicking a row opens its settings; Back returns to the folder list`.
3. `the example under the settings uses a real file from that folder and changes as the settings change`
   (nest → `Footage ▸ Day1 ▸ A001.mov`, flatten → `Footage ▸ A001.mov`, ignore → skipped).
4. `changing a setting of a folder with no items in the project saves at once and asks nothing`.
5. `changing Subfolders on a folder with items holds the change: "This moves N items already in your project", and the sidecar is unchanged`
   (N comes from the planner's `refile` count for the changed settings, run as a preview).
6. `Apply and move saves the setting and moves the items` (rewrites "switching nest to flatten
   asks 'Re-file 1 item?'…": the yes half).
7. `New files only saves the setting and leaves the items where they are` (the no half).
8. `Cancel puts the old values back and saves nothing`.
9. `a re-file is never asked under Needs you any more`.
10. `More options holds colour label, file types, skip folders and image sequences, and each one saves`
    (rewrites "the folder list shows each watch folder, and a row opens an editor that writes to the sidecar").
11. `"A bin that's already there…" shows a text box for the bin's path, as the old editor does`.
    No new list of every bin: big projects have hundreds (R1).
12. `unsaved changes in the settings view survive a check` (R1, using phase 1's redraw rule).
13. `Pause this folder only stops just that folder; its row says Paused and the others keep going`
    (Q2: Paused here means someone pressed this folder's Pause). Check that the sidecar is
    **unchanged** and the memory file holds `folders[id].pausedAt` (R2: a folder pause is saved on
    this machine only).
14. `a paused folder stays paused when the panel opens again, and Resume this folder brings in
    what arrived meanwhile`.
15. S2 `memory`: `a memory file written before folder pausedAt existed loads every folder as not paused`.
16. `a sidecar from an older version with enabled: false and no reason shows that folder as Paused,
    and Resume sets enabled back to true`. The old panel's Pause wrote to the sidecar, so old
    projects can have this.
17. `Stop watching… asks the unwatch question` (the existing unwatch tests keep passing, started
    from the new button).
18. `a folder that overlaps another is refused with a sentence, and the sidecar is left as it was`
    (existing test, new place).

**Build:**

- `ui.js`: `renderFolderRows`, `renderFolderSettings(entry, held)`. The settings view keeps the
  candidate settings in the view and does **not** save on every change. Saves happen through one
  `onSaveFolder(id, changes, refileDecision)`.
- `panel-host.js`: `previewRefile(id, changes)` runs `planFolder` with the changed settings and
  reads the refile count. Apply and move / New files only save through `editSidecar`, then answer
  that revision's refile approve / deny with the existing answer mechanism.
- `memory.js`: `pausedAt` per folder in `memory.folders[id]` (0 = not paused), plus repair code
  for old files.
- `panel-host.js`: a folder paused in the memory is left out of the folders handed to the loop,
  the same way a sidecar `enabled: false` folder is today. "Pause this folder only" never writes
  `enabled: false` to the sidecar. Only a deleted mirror bin does that, with
  `pausedReason: "bin-deleted"`, as today.
- `index.html`: a `folderSettings` view section. Remove the inline editor markup.

**Verify:**

- [ ] Full suite green, including every existing step 6 and step 9 folder test (rewritten where
      listed).
- [ ] Every `<select>` and `<input>` in the settings view has a `<label for>` (checked statically in
      phase 7; check it by eye now).
- [ ] Contract test, `innerHTML` grep, diff read. Ask about a commit.

---

## Phase 6. Activity, settings file and hidden developer tools

**Goal:** the log becomes Activity, newest first, in plain sentences. The developer buttons are
gone unless a `dev` setting turns them on.

**Why:** L15. The raw log and the developer row were the most confusing parts of the old panel for
anyone who did not build it.

**Read:** `screens.md` section 8. `panel.js` (log file writing). `panel-host.js` `log`, the dev buttons
in `startup`. `config.js`. README "The files it keeps". Q3 (add the reader).

**Red → green, in this order:**

1. S2 `config`: `settings.json values override the defaults`,
   `an unknown or bad value is ignored and reported`, `a missing file means plain defaults`.
2. S1: `the developer buttons are hidden unless dev is on`.
3. S1: `with dev on, the developer buttons work as before` (the existing self-test and export
   index tests, booted with `dev: true`).
4. S1: `Activity lists what happened, newest first`. Which events get a line, and their wording,
   come from `screens.md` section 8, "What gets an Activity line". Add one test per event row as
   the code for it is wired, plus `timings, the project index and start-up lines never reach
   Activity`.
5. S1: `Activity keeps the last 200 lines; the log file keeps every line`
   (rewrites "every log line also lands in the day's panel log file…").
6. S1: `no Activity line shows an internal word`. The words come from an independent list:
   `ensureBin`, `changePath`, `removeBin`, `refile`, `extendSequence`, `bigImport`, `nodeId`,
   `undefined`, `[object`. Run it against every event row in `screens.md` section 8. The log file's
   own wording does not change, so the existing log-wording tests stay as they are.
7. S1: `Preview changes adds one Activity line saying what the mirror would do, and changes nothing`.
8. S1 (edge mocked): `Open log file opens today's log`.
9. S1 (edge mocked): `Copy details for a bug report copies the panel version, Premiere's version and the last 50 lines`.
   Premiere's version comes from CEP's host info (`getHostEnvironment().appVersion`), not a new
   ExtendScript call (rule 7).

**Build:**

- `ui.js`: `renderActivity(lines)`, a view section with Back, a list of lines and the two buttons.
  The log helper keeps writing every line to the log file exactly as today.
- `panel-host.js`: a separate `activity(text, kind)` helper, called only at the events in
  `screens.md` section 8. It keeps the last 200 lines in memory for the view (not on disk) and also
  writes the line to the log file. Activity is **not** a filter over `log()`: the old log lines
  stay as they are, and the plain sentences are written fresh.
- `index.html`: an `activity` view. The developer `<details>` gets `hidden` unless `dev` is on.
  The old `log` card and `btnClear` go away.
- `config.js`: a `readSettings(stateDir)` that `panel-host.js` passes into `config.defaults()`
  at startup. The test seam's values still win over the file, so tests never read a real
  settings file.

**Verify:**

- [ ] Full suite green.
- [ ] With `dev` off, none of `btnSelfTest`, `btnIndexHost`, `btnInUseHost`, `btnForget`,
      `btnExportIndex`, `btnSpikes`, `btnSpikeClean` is shown (test 2), and the contract test
      still finds them wired.
- [ ] The log file format is unchanged: diff a log written by the phase 5 code against one from
      this phase for the same test run. Only the line wording that test 6 changed may differ.
- [ ] Contract test, `innerHTML` grep, diff read. Ask about a commit.

---

## Phase 7. Look, keyboard and screen readers

**Goal:** the panel looks like `screens.md` and works without a mouse.

**Why:** L16, L17. Phases 1–6 built the parts. This phase makes them one consistent, reachable
whole. It comes after the content is settled so the CSS is written once.

**Read:** `screens.md`, all sections. Section 3 above.

**Red → green, in this order:**

1. S3: `every select and text field in index.html, and every one ui.js makes, has a label tied to it`.
2. S3: `the status area announces changes` (`aria-live="polite"` on `status`).
3. S3: `icon-only buttons (⋯, Back) have an aria-label`.
4. S1: `the ⋯ menu says whether it is open (aria-expanded flips) and Escape closes it`.
5. S1: `every clickable thing ui.js makes is a <button> or a link` (walk the rendered tree: any
   node with `onclick` has tag `button` or `a`). The folder rows become buttons.
6. S1: `Review each… says whether its list is open (aria-expanded)`.
7. S3: `the manifest names a panel icon, and the icon files exist`
   (`extension/icons/`: normal, rollover and dark-normal PNGs, 23×23 and 46×46).

**Build:** CSS variables and styles from section 3. Focus ring on `:focus-visible`. Remove the old
fixed colours. The panel icon is a simple folder-with-arrows glyph, drawn as a PNG.

**Verify:**

- [ ] Full suite green.
- [ ] A visual check: open `extension/index.html` in a browser. It loads without Premiere and shows
      the not-ready state. Check that colours, spacing and fonts match `screens.md` section 3. If
      the agent can take screenshots, put one next to the live mockup and list the differences.
- [ ] No colour value outside section 3's list: `grep -on "#[0-9a-fA-F]\{3,6\}" extension/index.html`.
- [ ] Contract test, `innerHTML` grep, diff read. Ask about a commit.

---

## Phase 8. Docs and the Premiere acceptance run

**Goal:** the docs describe the new panel, and the panel is proven in Premiere.

**Why:** the mock is a model of Premiere, not Premiere (`test/host-driver.test.js` header). CEP
details like the clipboard, Explorer, drag and drop and focus only show up for real.

**Docs:**

- `README.md`: "Using it" (no Start, no Preview first), "Each folder's settings", "What it never
  does" (add the one exception from ADR 0006), "The files it keeps" (the settings file is now real, Q3: list the keys it accepts), and a screenshot of
  the main view.
- `SESSION.md`: replace the pill states and "Preview first" with the status sentences and Needs you.
- `CONTEXT.md`: check that every term the panel now shows is defined. Q2's wording is already in.
- Version bump in `extension/CSXS/manifest.xml`, then `make-package.ps1` for a new zip in `dist/`.

**Premiere checks** (throwaway project only, real media, rule 8). If the agent can drive Premiere
itself, it does. Otherwise it writes these steps for the user and reads the evidence from the log
file afterwards. A check passes only when its log line or project state has actually been seen.

| # | Do | Expect |
|---|---|---|
| P1 | Open a new, saved, empty project. Open the panel. | "Not set up", the drop zone, both buttons. |
| P2 | Drop a folder of ~10 real clips. | It starts on its own. "Up to date · 10 files from 1 folder". |
| P3 | Add a folder of 201+ real files (copies of one real JPEG are fine). | "Import 201 files from …?". Nothing is imported until Import. |
| P4 | Pause. Close Premiere. Reopen the project. | "Paused", and nothing new is added. Resume brings in a file added meanwhile. |
| P5 | Delete 3 clips on disk. Wait for the grace window. | One entry: "3 files were deleted from …". Remove all 3 removes them. |
| P6 | Put a JPEG named `.png` in a folder. | Entry "… is really a JPEG". Rename it for me → renamed on disk and imported. Repeat with the `.jpg` name taken → refused, both files intact. |
| P7 | Delete a mirrored clip in Premiere. | "You removed … from the project". Leave it out → gone, and still gone after reopening. |
| P8 | Change Subfolders on a filled folder. | "This moves N items…". Cancel leaves everything as it was. Apply and move moves them. |
| P9 | Unplug or rename a watched folder. | Amber status naming it, "Nothing was removed". It comes back by itself. |
| P10 | Show in Explorer, Copy details, Open log file. | Explorer opens on the file. The clipboard holds the details. The log opens. |
| P11 | Tab through the whole panel. | Every control is reached in reading order, with a visible focus ring. Enter and Space work. |
| P12 | Panel docked narrow (~280 px) and wide (~600 px). | Nothing is cut off, and buttons wrap. |

**Evidence (2026-11-29, throwaway project `C:\Temp\binsync-p8\p8.prproj`, real media: 10 copies of
the bench clips, 201 copies of the bench `logo.jpg`; panel 0.3.0 installed as a copy; the user ran
the steps, log `panel-2026-11-29.log`).** The user then asked to stop the manual checks, so P7's
reopen, P8 to P12 were not run in this phase.

| # | Result | What was seen |
|---|---|---|
| P1 | passed | User's screenshot: "Not set up", "This project isn't watching any folders yet.", the drop zone with the icon, Choose a folder… and Watch this project's folder. The docked tab shows the name only (no icon), as CEP does for a tabbed panel. |
| P2 | passed | 21:34:01 "Started watching clips (10 files)", 21:34:02 "Made 1 new bin in clips", "Added 10 files to clips". |
| P3 | passed | 21:49:37 "Started watching stills (201 files)", plan "0 automatic, 1 waiting for you"; nothing imported until 21:56:07 "Approved: bigImport"; all 201 in by 21:57:38. **Seen:** after the first batch (21:56:08) the next came only at 21:57:02, at the next full check, then every 3 s. Not a P3 failure; see the phase 8 row. |
| P4 | passed | 22:06:02 "Paused"; reopened 22:07:09 with nothing added; 22:07:16 "Resumed", 22:07:17 "Added 1 file to clips" (extra.mp4). |
| P5 | passed | 23:08:35 "Approved" for clip_01 to 03 together, "Removed 3 items from the project (you said yes)". |
| P6 | passed | 23:09:20 "Renamed badge.png to badge.jpg", 23:09:22 "Added 1 file to clips"; 23:09:28 "Did not rename badge.png: badge.jpg already exists in clips"; both files are on disk; 23:09:54 "Ignoring badge.png until it changes". |
| P7 | half | 23:11:04 "Leaving clip_04.mp4 out of the project". The reopen was not in the log. Phase 4's run (bench.prproj, 2026-11-28) saw it stay out after reopening. |
| P8 | not run here | No "Saved clips" line; the sidecar is still at revision 1. Phase 5's run (bench.prproj, 2026-11-29) saw the hold, Cancel and Apply and move. |
| P9 | not run | No "went offline" line. Covered by tests; an offline folder was watched in Premiere before the redesign (archived plan, 14.8). |
| P10 | not run | Covered by tests with the system calls faked; Show in Explorer was not watched in Premiere. |
| P11 | not run | Covered by the phase 7 tests and the Chrome check, not in Premiere. |
| P12 | not run | Checked in Chrome at 280 and 380 px (phase 7), not docked in Premiere. |

**Verify:**

- [ ] Full suite green. The final count is in the Progress table.
- [ ] P1–P12 all passed, with evidence written under the table (log lines or what was seen).
- [ ] README, SESSION and CONTEXT match what P1–P12 showed.
- [ ] Ask the user about the final commit, the zip and whether to move this plan to
      `docs/archive/`.

---

## Out of scope

UXP port, macOS, light theme, custom keyboard shortcuts, and any engine change beyond these:
the `adding: N` count in the loop's status (phase 1), the `bigImport` hold (phase 2), `pausedAt`
for the project and per folder plus `ignored` / `leftOut` in memory, `fixname.js`, `needsyou.js`,
and the settings file reader (phase 6). Anything else: stop and ask (rule 11).
