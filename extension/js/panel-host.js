/*
 * panel-host.js - the app: engine + host layer + timer + approvals, wired to the panel.
 *
 * What it decides:
 *   - the binding rule: the mirror runs for whichever project is open, if that project's sidecar
 *     (<Project>.binsync.json beside the .prproj) has a watch folder it can mirror. Re-checked on
 *     every cycle by the loop, not once at startup.
 *   - whose memory is in use: the open project's own file (memory.js). Opening another project
 *     loads that project's memory; nothing is ever wiped because a different project was opened.
 *   - the one-time migration: off in the shipped panel (no legacy folder is set). The engine keeps
 *     it, and the test seam below can still point it at a folder.
 *   - which of the loop's actions run by themselves and which become a question (config.autoApply)
 *   - what a question means when the answer is "yes" / "no" / "remove it anyway"
 *
 * Every enabled watch folder of the open project is mirrored, each with its own settings and its own
 * block of the project's memory (keyed by the folder's id). A folder that cannot be read is skipped
 * by the loop and the others carry on.
 *
 * Two properties worth knowing while reading:
 *   - the escape self-test gates everything. If the two languages disagree about how a path is
 *     encoded, every command after that is suspect, so the buttons stay disabled instead.
 *   - the mirror's memory is a file on disk, and it is written on every changing cycle. Losing it
 *     costs nothing (everything is adopted in place again), so it is not precious - but a stale
 *     record is worse than none, so it is never kept only in memory.
 */
(function () {
    "use strict";

    var bridge = window.__binsync;
    if (!bridge) { return; }

    var cep = window.__adobe_cep__;
    var log = bridge.log;
    var nodeRequire = require;
    var path = nodeRequire("path");
    var fs = nodeRequire("fs");

    var extDir = null;
    try {
        extDir = String(bridge.toFsPath(cep.getSystemPath("extension")) || "").replace(/[\\\/]+$/, "");
    } catch (e) { extDir = null; }
    if (!extDir) {
        log("Cannot resolve the extension folder - the panel cannot start.", "bad");
        return;
    }

    /* The engine ships inside the extension folder, so a plain copy of that one folder (what
       install.ps1 makes) is complete. Nothing outside it is ever reached for. */
    var engineDir = path.join(extDir, "engine");
    if (!fs.existsSync(path.join(engineDir, "protocol.js"))) {
        log("The engine folder is missing from " + extDir + ". Re-run install.cmd, then restart Premiere.", "bad");
        return;
    }

    var modules = null;
    var host = null;
    var config = null;
    var legacyRoot = null;
    var memory = null;              /* the open project's memory file, in full */
    var contexts = {};              /* folder id -> { resolved, block: memory.folders[id], config } */
    var loop = null;
    var ui = null;
    var ready = false;
    var escapeVerified = false;
    var binding = { ok: false, reason: "not checked yet" };
    var lastReasonLogged = null;
    var notesLogged = {};
    var activityLines = [];         /* Activity, newest first, the last 200 (screens.md section 8) */
    var previewPlan = null;
    var safetyScanMs = 60000;
    var lastChangeAt = 0;           /* when a check last changed the project, in this session */
    var pausingAt = 0;              /* Pause pressed, its save of the project not done yet */
    var renameRefused = {};         /* folder id -> { rel: why its automatic rename was refused }, this session */

    /* The folder list as the panel shows it: every folder in the sidecar, running or not. */
    var folderView = { enabled: false, list: [], note: "" };
    var folderMessage = null;       /* { text, kind } - the last refusal from Add / an edit */

    /* D15. `consented`: the mirror may change the open project in this session (Start, Scan now, or
       a project it has run on before with autoStart). `startDecision`: what the supervisor should do
       about a project it has just met - "auto" | "preview" | "manual" - consumed once. */
    var consented = false;
    var startDecision = null;
    var lastDecisionKey = null;
    var SUPERVISE_MS = 2000;

    /* D6: the open project's home folder is risky and not answered yet: { root, reason, count, name }. */
    var riskyHome = null;
    var riskChecked = {};           /* home folder -> { count, reason }, counted once per session */

    function loadModules() {
        if (modules) { return modules; }
        modules = {
            protocol: nodeRequire(path.join(engineDir, "protocol.js")),
            host: nodeRequire(path.join(extDir, "js", "host.js")),
            scanner: nodeRequire(path.join(engineDir, "scanner.js")),
            planner: nodeRequire(path.join(engineDir, "planner.js")),
            loop: nodeRequire(path.join(engineDir, "loop.js")),
            memory: nodeRequire(path.join(engineDir, "memory.js")),
            needsyou: nodeRequire(path.join(engineDir, "needsyou.js")),
            problems: nodeRequire(path.join(engineDir, "problems.js")),
            fixname: nodeRequire(path.join(engineDir, "fixname.js")),
            mapping: nodeRequire(path.join(engineDir, "mapping.js")),
            watchconfig: nodeRequire(path.join(engineDir, "watchconfig.js")),
            home: nodeRequire(path.join(engineDir, "home.js")),
            watcher: nodeRequire(path.join(engineDir, "watcher.js")),
            config: nodeRequire(path.join(engineDir, "config.js")),
            colours: nodeRequire(path.join(engineDir, "colours.js")),
            paths: nodeRequire(path.join(engineDir, "paths.js"))
        };
        return modules;
    }

    function invoke(script) {
        return new Promise(function (resolve, reject) {
            cep.evalScript(script, function (result) {
                if (result === "EvalScript error.") { reject(new Error("ExtendScript threw: " + script.slice(0, 60))); }
                else { resolve(result); }
            });
        });
    }

    function saveMemory(why) {
        if (!memory) { return; }
        try {
            modules.memory.save(config.stateDir, memory);
        } catch (e) {
            log("Could not write the mirror's memory (" + why + "): " + e.message, "warn");
        }
    }

    /* screens.md section 8: an Activity line, only at the events listed there. Not a filter over
       log(): the plain sentence is written fresh, and goes to the log file too. */
    function activity(text, kind) {
        activityLines.unshift({ at: Date.now(), text: text, kind: kind || "" });
        if (activityLines.length > 200) { activityLines.length = 200; }
        log(text, kind || "");
    }

    /* "Footage/Day2" -> "Footage ▸ Day2"; no bin -> the top of the project (the user, 2026-11-29). */
    function binWords(binPath) {
        return binPath ? String(binPath).split("/").join(" ▸ ") : "the top of the project";
    }
    var activitySaid = {};
    function activityOnce(text, kind) {
        if (activitySaid[text]) { return; }
        activitySaid[text] = true;
        activity(text, kind);
    }

    /* Gave up (screens.md section 8): said once per file and session. The verb follows the work. */
    var GAVE_UP_VERBS = { "import keeps failing": "import", "image sequence import keeps failing": "import",
                          "refresh keeps failing": "refresh", "re-filing keeps failing": "move",
                          "removal keeps being refused": "remove" };
    function reportGaveUp(flagged) {
        (flagged || []).forEach(function (f) {
            activityOnce("Couldn't " + (GAVE_UP_VERBS[f.reason] || "import") + " " + path.basename(f.rel) + " after " +
                         plural(f.attempts, "try", "tries"), "bad");
        });
    }

    /* A folder offline, and back; an error while checking: said when it starts, not every check. */
    var offlineSaid = {};
    var errorSaid = null;
    function reportStatus(status) {
        (status.folders || []).forEach(function (f) {
            var offline = f.state === "offline";
            if (offline === !!offlineSaid[f.id]) { return; }
            offlineSaid[f.id] = offline;
            var name = path.basename(f.label) || f.label;
            if (offline) { activity(name + " went offline. Nothing was removed.", "warn"); }
            else { activity(name + " is back", "good"); }
        });
        if (status.error && status.error !== errorSaid) {
            errorSaid = status.error;
            activity("Couldn't check the project: " + String(status.error).replace(/\.\s*$/, ""), "bad");
        } else if (!status.error && status.outcome) {
            errorSaid = null;
        }
    }

    function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }

    /* What a check did, as Activity lines: files added (one line per bin) and bins made. */
    function reportCheck(ctx, actions, results) {
        var added = {}, bins = 0, refreshed = 0, removed = 0;
        actions.forEach(function (action, i) {
            var result = results ? results[i] : null;
            if (!result || result.status !== "ok") { return; }
            if (action.type === "import" || action.type === "importSequence") {
                if (!result.payload) { return; }        /* no item reported: it did not land (memory.js) */
                added[action.binPath || ""] = (added[action.binPath || ""] || 0) + 1;
            } else if (action.type === "ensureBin") {
                bins++;
            } else if (action.type === "refresh") {
                refreshed++;
            } else if (action.type === "remove") {
                removed++;
            } else if (action.type === "changePath") {
                activity("Followed your rename: " + path.basename(action.fromRel) + " → " + path.basename(action.rel), "good");
            } else if (action.type === "removeBin") {
                activity("Deleted the empty bin " + action.binPath.split("/").pop() + " (its folder is gone)", "good");
            }
        });
        var name = path.basename(ctx.resolved.root) || ctx.label;
        if (bins) { activity("Made " + plural(bins, "new bin", "new bins") + " in " + name, "good"); }
        Object.keys(added).forEach(function (bin) {
            activity("Added " + plural(added[bin], "file", "files") + " to " + binWords(bin), "good");
        });
        if (refreshed) {
            activity("Refreshed " + (refreshed === 1 ? "1 clip whose file changed" : refreshed + " clips whose files changed"), "good");
        }
        if (removed) { activity("Removed " + plural(removed, "item whose file was", "items whose files were") + " deleted", "good"); }
    }

    /* A note about a file (corrupt, newer version, collision) is worth saying once, not every cycle. */
    function logNoteOnce(note, kind) {
        if (notesLogged[note]) { return; }
        notesLogged[note] = true;
        log(note, kind || "warn");
    }

    /* ---------- view for the panel ---------- */

    function currentPlanView() {
        if (previewPlan) { return previewPlan; }
        var last = loop ? loop.getPlan() : null;
        if (!last) { return null; }
        return {
            plan: last.plan,
            massRemoval: last.plan.massRemoval || null,
            actions: last.plan.actions,
            auto: last.auto,
            held: last.held,
            stats: last.plan.stats,
            flagged: last.plan.flagged,
            mismatched: last.plan.mismatched || [],
            conflicts: last.plan.conflicts,
            warnings: last.plan.warnings,
            timings: last.timings,
            readOnly: false
        };
    }

    /* The folder rows with the loop's view of each (offline is only known to the loop). */
    function foldersForUi(status) {
        var offline = {};
        (status.folders || []).forEach(function (f) { if (f.state === "offline") { offline[f.id] = true; } });
        var list = folderView.list.map(function (entry) {
            var copy = {};
            Object.keys(entry).forEach(function (k) { copy[k] = entry[k]; });
            if (copy.status === "watching" && offline[copy.id]) { copy.status = "offline"; copy.statusText = "the folder cannot be read"; }
            /* What the mirror has of this folder in the project (kept as it is while offline). */
            var block = memory && memory.folders ? memory.folders[copy.id] : null;
            copy.files = block && block.files ? Object.keys(block.files).length : 0;
            return copy;
        });
        var note = folderView.note;
        var kind = folderView.enabled ? "dim" : "warn";
        if (folderView.enabled && folderMessage) { note = folderMessage.text; kind = folderMessage.kind; }
        return { enabled: folderView.enabled, list: list, note: note, noteKind: kind };
    }

    /* D15: what couldn't be added, and a failed check. A mismatched file carries why its rename was
       refused, if it was. */
    function currentProblems(plan, error) {
        var mismatched = (plan.mismatched || []).map(function (entry) {
            var why = renameRefused[entry.folderId] ? renameRefused[entry.folderId][entry.rel] : undefined;
            if (!why) { return entry; }
            var copy = {};
            Object.keys(entry).forEach(function (k) { copy[k] = entry[k]; });
            copy.refused = why;
            return copy;
        });
        return modules.problems.build({ flagged: plan.flagged || [], mismatched: mismatched, errors: error ? [error] : [],
                                        hidden: memory ? memory.hidden : {} });
    }

    /* A problem's dim time (screens.md section 4): when this session first saw it. */
    var problemSince = {};
    function withSince(problems) {
        var next = {};
        problems.forEach(function (p) {
            next[p.key] = problemSince[p.key] || Date.now();
            p.since = next[p.key];
        });
        problemSince = next;
        return problems;
    }

    /* The one question shown (screens.md sections 5 and 6), with the files a mass removal would
       remove, for Show files. */
    function currentQuestion() {
        var question = modules.needsyou.build({
            plan: currentPlanView() || {},
            riskyHome: riskyHome ? { name: riskyHome.name, count: riskyHome.count } : null
        })[0] || null;
        if (question) { question.files = question.actions.map(function (a) { return path.basename(a.rel || ""); }); }
        return question;
    }

    /*
     * The bin tree (plan phase 7, screens.md "The bin tree"): one node per watch folder, in the
     * sidecar's order, and under it one per folder on disk (from its last scan, empty ones too) and
     * per skipped folder. `count` is what the mirror tracks there, its subfolders included; `adding`
     * is what is on its way in, while files are being added.
     */
    var knownDirs = {};             /* folder id -> its folders on disk, from its last scan */
    function pendingImports(status) {
        var plan = loop ? loop.getPlan() : null;
        if (!plan || !(status.adding > 0)) { return []; }
        return plan.auto.filter(function (a) {
            if (a.type !== "import" && a.type !== "importSequence") { return false; }
            var block = memory && memory.folders ? memory.folders[a.folderId] : null;
            if (!block) { return true; }
            return a.seqKey ? !(block.sequences[a.seqKey] && block.sequences[a.seqKey].importedFrames) : !block.files[a.rel];
        });
    }

    function parentOf(rel) {
        var at = String(rel || "").lastIndexOf("/");
        return at < 0 ? "" : rel.slice(0, at);
    }

    function buildTree(status, pending) {
        var offline = {};
        (status.folders || []).forEach(function (f) { if (f.state === "offline") { offline[f.id] = true; } });
        return folderView.list.map(function (row) {
            var block = memory && memory.folders ? memory.folders[row.id] : null;
            var top = { key: row.id + "|", id: row.id, rel: "", name: row.name, isHome: row.isHome, isExtra: !row.isHome,
                        count: 0, adding: 0, children: [] };
            top.state = row.state === "skipped" ? "skipped"
                : row.status === "error" ? (row.statusText === "waiting for your OK" ? "waiting" : "error")
                : offline[row.id] ? "offline" : "syncing";
            if (top.state === "error") { top.statusText = row.overlaps ? "it overlaps " + row.overlaps : row.statusText; }
            var nodes = { "": top };
            function nodeFor(rel, skipped) {
                if (nodes[rel]) { return nodes[rel]; }
                var parent = nodeFor(parentOf(rel), false);
                var node = { key: row.id + "|" + rel, id: row.id, rel: rel, name: rel.split("/").pop(), isHome: false,
                             isExtra: false, state: skipped ? "skipped" : "syncing", count: 0, adding: 0, children: [] };
                parent.children.push(node);
                nodes[rel] = node;
                return node;
            }
            function tally(rel, field) {
                for (var at = parentOf(rel); ; at = parentOf(at)) {
                    nodeFor(at, false)[field]++;
                    if (at === "") { break; }
                }
            }
            if (top.state !== "skipped") {
                (knownDirs[row.id] || []).forEach(function (rel) { if (rel) { nodeFor(rel, false); } });
                (row.skipped || []).forEach(function (rel) { nodeFor(rel, true).state = "skipped"; });
                if (block) {
                    Object.keys(block.files || {}).forEach(function (rel) { tally(rel, "count"); });
                    Object.keys(block.sequences || {}).forEach(function (k) {
                        var s = block.sequences[k];
                        if (s && s.firstRel && s.importedFrames) { tally(s.firstRel, "count"); }
                    });
                }
                pending.forEach(function (a) { if (a.folderId === row.id) { tally(a.rel || "", "adding"); } });
            }
            (function sort(node) {
                node.children.sort(function (a, b) {
                    var x = a.name.toLowerCase(), y = b.name.toLowerCase();
                    return x < y ? -1 : x > y ? 1 : 0;
                });
                node.children.forEach(sort);
            })(top);
            return top;
        });
    }

    /* "Into 2 - Footages › BROLL": the bin most of the files on their way go into. */
    function addingInto(pending) {
        var byBin = {};
        var best = null;
        pending.forEach(function (a) {
            var bin = a.binPath || "";
            byBin[bin] = (byBin[bin] || 0) + 1;
            if (best === null || byBin[bin] > byBin[best]) { best = bin; }
        });
        if (best === null) { return ""; }
        return best ? "Into " + best.split("/").join(" › ") : "Into the top of the project";
    }

    function renderNow() {
        if (!ui) { return; }
        var status = (loop && loop.getStatus()) || {};
        var running = !!(loop && loop.isRunning());
        var folders = foldersForUi(status);
        var problems = withSince(currentProblems(currentPlanView() || {}, running && status.error ? status.error : null));
        var pending = pendingImports(status);
        var home = folderView.list.filter(function (r) { return r.isHome; })[0];
        ui.render({
            ready: ready && escapeVerified,
            dev: !!(config && config.dev),
            activity: activityLines,
            running: running,
            pausedAt: pausingAt || (memory ? memory.pausedAt || 0 : 0),
            lastChangeAt: lastChangeAt,
            status: status,
            binding: binding,
            folders: folders,
            tree: buildTree(status, pending),
            addingInto: addingInto(pending),
            homePath: home ? home.root : "",
            problems: problems,
            question: currentQuestion(),
            settings: config ? { typeColours: config.typeColours, imageSequences: !!config.imageSequences, dev: !!config.dev } : null
        });
    }

    /* ---------- the open project: its memory and its sidecar ---------- */

    /* Load the open project's memory, if it is not the one already loaded. */
    function useProject(projectPath) {
        var key = modules.paths.normalizeForCompare(projectPath);
        if (memory && memory.projectPath === key) { return; }
        var loaded = modules.memory.load(config.stateDir, projectPath);
        loaded.notes.forEach(function (note) {
            if (/no memory for this project yet/.test(note)) { return; }
            log("memory: " + note, /retired/.test(note) ? "" : "warn");
        });
        memory = loaded.memory;
        contexts = {};
        knownDirs = {};
        previewPlan = null;
        consented = false;              /* a different project: it has to earn its start again */
        folderMessage = null;
    }

    /* The open project's sidecar, read once per check (a broken one is moved aside by the read). */
    function readSidecar(projectPath) {
        var wc = modules.watchconfig;
        try {
            var migrated = wc.migrateIfNeeded(projectPath, legacyRoot);
            if (migrated.created) {
                log("Created " + path.basename(migrated.file) + " from the old ads/ setup", "good");
            } else if (/moved aside/.test(migrated.reason)) {
                logNoteOnce(migrated.reason);
            }
        } catch (e) {
            logNoteOnce("Could not create the watch-folder file next to the project: " + e.message);
        }

        var read = wc.read(projectPath);
        read.notes.forEach(function (note) { logNoteOnce(note, "bad"); });
        return read;
    }

    /*
     * D6: is the home folder too broad to copy without asking once? Sets `riskyHome` while the
     * question is open. The count is made once per home folder and session, and stops past 500.
     */
    function checkHomeRisk(projectPath, read) {
        var wc = modules.watchconfig;
        var doc = read.status === "ok" ? read.doc : null;
        var usable = read.status === "ok" || (read.status === "missing" && !wc.corruptAside(projectPath));
        var answered = doc && doc.home && (doc.home.enabled === false || doc.home.riskyAccepted);
        if (!usable || answered || !wc.hasHome(doc)) { riskyHome = null; return Promise.resolve(); }
        var root = modules.home.homeFolderFor(projectPath);
        var key = modules.paths.normalizeForCompare(root);
        var known = riskChecked[key];
        var counted = known ? Promise.resolve(known) : modules.scanner.countMedia(root, { config: config, limit: modules.home.RISKY_COUNT })
            .then(function (count) {
                var homeDir = config.homeDir || nodeRequire("os").homedir();
                var special = config.specialFolders || { Desktop: path.join(homeDir, "Desktop"),
                    Documents: path.join(homeDir, "Documents"), Downloads: path.join(homeDir, "Downloads") };
                riskChecked[key] = { count: count,
                    reason: modules.home.riskyReason(root, { mediaCount: count, homeDir: homeDir, specialFolders: special }) };
                return riskChecked[key];
            });
        return counted.then(function (risk) {
            riskyHome = risk.reason ? { root: root, reason: risk.reason, count: risk.count, name: path.basename(root) || root } : null;
        });
    }

    /* The folders this project mirrors (enabled, not overlapping), or why there are none. */
    function pickFolders(projectPath, read) {
        var wc = modules.watchconfig;
        /* A broken sidecar moved aside is still the user's intent: nothing is mirrored, not even the
           home folder, until it is fixed or deleted. */
        var aside = read.status === "missing" || read.status === "corrupt" ? wc.corruptAside(projectPath) : null;
        if (read.status === "corrupt" || aside) {
            return { reason: "this project has no watch folders yet", all: [], editable: !aside,
                     note: aside ? "Its watch-folder file was broken and moved aside to " + aside +
                                   ". Fix it and rename it back, or delete it to start over." : "" };
        }
        if (read.readOnly) {
            var why = read.status === "readonly"
                ? "its watch-folder file was made by a newer Bin Sync, so it is left alone"
                : "its watch-folder file cannot be used (see the log)";
            return { reason: why, all: [], editable: false, note: "Not editable: " + why + "." };
        }

        /* No sidecar: the home folder alone (ADR 0009). */
        var resolved = wc.foldersFor(read.status === "ok" ? read.doc : null, projectPath, config);
        /* D6: nothing of a risky home folder is planned until the question is answered. */
        resolved.forEach(function (r) {
            if (r.isHome && riskyHome && !r.paused) { r.paused = true; r.pauseReason = "waiting for your OK"; }
        });
        var base = { all: resolved, editable: true, note: "", doc: read.doc };
        if (!resolved.length) { base.reason = "this project has no watch folders yet"; return base; }
        resolved.filter(function (r) { return r.paused && r.enabled; }).forEach(function (r) {
            logNoteOnce("Not mirroring " + modules.paths.toSlashes(r.root) + ": " + r.pauseReason);
        });
        var running = resolved.filter(function (r) { return !r.paused; });
        if (!running.length) {
            base.reason = "every watch folder is paused (" + resolved.map(function (r) {
                return modules.paths.toSlashes(r.root) + ": " + r.pauseReason;
            }).join("; ") + ")";
            return base;
        }
        base.folders = running;
        return base;
    }

    /* One row per folder in the sidecar, in its order. */
    function folderRows(all) {
        return (all || []).map(function (r) {
            var status = !r.enabled ? "paused" : (r.paused ? "error" : "watching");
            var statusText = status === "watching" ? "" : (r.pauseReason === "paused" ? "you paused it" : r.pauseReason);
            /* "Not watched: it overlaps Footage" (the user, 2026-11-28). */
            var other = all.filter(function (o) { return o !== r && modules.watchconfig.overlaps(o.root, r.root); })[0];
            return {
                overlaps: other ? path.basename(other.root) : "",
                isHome: !!r.isHome,
                id: r.id,
                name: path.basename(r.root) || modules.paths.toSlashes(r.root),
                path: r.folder.pathMode === "relative" ? r.folder.path : modules.paths.toSlashes(r.root),
                root: r.root,
                status: status,
                statusText: statusText,
                /* D13: the folder itself switched off is a skipped row; `skipped` lists its skipped
                   subfolders (phase 7 draws both greyed, "not syncing"). */
                state: r.enabled ? "syncing" : "skipped",
                skipped: (r.rules && r.rules.skipped ? r.rules.skipped : []).slice(),
                settings: r.folder
            };
        });
    }

    /* Each folder's memory block and its config: the global rules plus its own file types. */
    function useFolders(list) {
        var next = {};
        list.forEach(function (resolved) {
            next[resolved.id] = {
                resolved: resolved,
                label: modules.paths.toSlashes(resolved.root),
                block: modules.memory.folder(memory, resolved.id),
                config: configFor(resolved)
            };
        });
        contexts = next;
    }

    function contextFor(folderId) {
        return folderId !== undefined && folderId !== null ? contexts[folderId] || null : null;
    }

    /* ---------- the binding rule ---------- */

    function checkBinding() {
        var read = null;
        return host.ping().then(function (info) {
            if (!info.path) { return info; }
            read = readSidecar(info.path);
            return checkHomeRisk(info.path, read).then(function () { return info; });
        }).then(function (info) {
            var projectPath = info.path || "";
            var picked;

            if (!projectPath) {
                picked = { reason: "the project has never been saved - save it first, because watch folders " +
                                   "are kept next to the .prproj", all: [], editable: false,
                           note: "Save the project first: watch folders are saved next to the .prproj." };
            } else {
                useProject(projectPath);
                picked = pickFolders(projectPath, read);
            }

            if (picked.folders) { useFolders(picked.folders); }
            else { contexts = {}; }
            folderView = { enabled: !!picked.editable, list: folderRows(picked.all), note: picked.note || "" };

            var list = (picked.folders || []).map(function (r) {
                return { id: r.id, label: modules.paths.toSlashes(r.root) };
            });
            binding = {
                ok: list.length > 0,
                project: info.project,
                projectPath: projectPath,
                folders: list,
                folderLabel: list.length === 1 ? list[0].label
                    : list.length + " watch folders: " + list.map(function (f) { return f.label; }).join(", "),
                reason: list.length ? "" : picked.reason
            };

            /* Said once per change, whether or not the mirror is running, so the log always explains
               why a project is (not) being mirrored. */
            var said = binding.ok ? "ok:" + binding.projectPath + ":" + binding.folderLabel : "no:" + binding.reason;
            if (said !== lastReasonLogged) {
                lastReasonLogged = said;
                if (binding.ok) {
                    log((list.length === 1 ? "Watch folder for " : "Watch folders for ") + info.project + ": " +
                        list.map(function (f) { return f.label; }).join(", "), "");
                } else {
                    log("Not mirroring " + (info.project || "this project") + ": " + binding.reason, "warn");
                }
            }

            /* D15, decided once each time the open project (or whether it has anything to mirror)
               changes. Acted on by the supervisor; until then the loop is held by `consented`. */
            var decisionKey = (projectPath ? modules.memory.projectKey(projectPath) : "-") + ":" + binding.ok;
            if (decisionKey !== lastDecisionKey) {
                lastDecisionKey = decisionKey;
                startDecision = null;
                /* ADR 0005: a project with something to mirror starts by itself, the first time too.
                   The sidecar's autoStart is ignored: Pause is how to keep it from running (user, 2026-11-28). */
                if (binding.ok && memory) {
                    startDecision = "auto";
                    consented = true;
                }
            }
            return binding;
        });
    }

    /* What the loop sees: the binding, held back until this project has been started, and while it
       is paused (nothing changes while paused, not even from Scan now or an answer). */
    function loopBinding() {
        return checkBinding().then(function (b) {
            if (b.ok && memory && memory.pausedAt) {
                return { ok: false, project: b.project, projectPath: b.projectPath, folders: [], reason: "paused" };
            }
            if (!b.ok || consented) { return b; }
            return { ok: false, project: b.project, projectPath: b.projectPath, folders: [],
                     reason: "not started for this project yet" };
        });
    }

    /* The supervisor's half of D15: a project with something to mirror starts by itself. */
    function actOnStartDecision() {
        var decision = startDecision;
        startDecision = null;
        if (decision !== "auto") { return; }
        /* L6: a project paused here stays paused, across restarts, until Resume. */
        if (pausingAt || (memory && memory.pausedAt)) {
            if (loop && loop.isRunning()) { loop.stop(); }
            renderNow();
            return;
        }
        if (!(loop && loop.isRunning())) {
            log("Mirroring this project's watch folders.", "good");
            createTheLoop().start();
        }
        renderNow();
    }

    /* A light poll that runs whether or not the mirror does: it notices a project being opened. */
    function supervise() {
        checkBinding()
            .then(actOnStartDecision)
            .then(renderNow)
            .catch(function (error) { log("Could not check the open project: " + error.message, "warn"); })
            .then(function () { setTimeout(supervise, SUPERVISE_MS); });
    }

    /* Scan now is the user's say-so for the project that is open right now. */
    function consentNow() {
        return checkBinding().then(function () {
            consented = true;
            startDecision = null;
        });
    }

    /* The system edge (plan section 2): "open" a file with its usual program, or "select" it in an
       Explorer window. Tests hand the panel a fake child_process, so nothing opens for real. */
    function openExternal(kind, file) {
        var args = kind === "select" ? ["/select,\"" + file + "\""] : [file];
        try {
            /* Verbatim: Node would escape the quotes of /select,"…", and Explorer would not find the file. */
            nodeRequire("child_process").spawn("explorer.exe", args,
                { detached: true, stdio: "ignore", windowsVerbatimArguments: kind === "select" }).unref();
        } catch (e) {
            log("Could not open " + file + ": " + e.message, "warn");
        }
    }

    /* L6: Pause is remembered for this project on this machine, in its memory file. */
    /* The project is saved first (the user, 2026-11-28): the loop's save on stop only saves a project
       it may still mirror, so the pause is written down after that save is done. */
    function pause() {
        if (!memory) { return; }
        var at = Date.now();
        var paused = memory;
        pausingAt = at;
        activity("Paused", "");
        renderNow();
        return Promise.resolve(loop ? loop.stop() : null).then(function () {
            if (pausingAt !== at) { return; }           /* Resume was pressed meanwhile */
            pausingAt = 0;
            paused.pausedAt = at;
            if (paused === memory) { saveMemory("Pause"); }
            renderNow();
        });
    }

    function resume() {
        if (!memory) { return; }
        pausingAt = 0;
        memory.pausedAt = 0;
        saveMemory("Resume");
        activity("Resumed", "");
        if (binding.ok) { consented = true; createTheLoop().start(); }
        renderNow();
    }

    /* ---------- the loop ---------- */

    function scanFolder(folder) {
        var ctx = contextFor(folder.id);
        if (!ctx) { return Promise.reject(new Error("no watch folder " + folder.id + " in this project any more")); }
        return modules.scanner.scan(ctx.resolved.root, {
            config: ctx.config,
            subfolders: ctx.resolved.rules.subfolders,
            ignoreFolders: ctx.resolved.rules.ignoreFolders,
            skippedPaths: ctx.resolved.rules.skipped
        });
    }

    /* D18: a recursive watcher on the folder, with the same ignore rules as its scan. */
    function watchFolder(folder, handlers) {
        var ctx = contextFor(folder.id);
        if (!ctx) { throw new Error("no watch folder " + folder.id + " in this project any more"); }
        return modules.watcher.createWatcher({
            root: ctx.resolved.root,
            debounceMs: config.watchDebounceMs,
            isIgnored: modules.watcher.ignoreFilter(ctx.config, ctx.resolved.rules.ignoreFolders),
            onDirty: handlers.onDirty,
            onError: handlers.onError
        });
    }

    function planFolder(input, previous) {
        var ctx = contextFor(input.folder.id);
        return modules.planner.plan({
            snapshot: input.snapshot,
            previous: previous,
            project: input.project,
            state: ctx.block,
            config: ctx.config,
            folder: ctx.resolved,
            premiereColours: memory.premiereColours,
            now: Date.now()
        });
    }

    function remember(plan, actions, results, snapshot, folder) {
        var ctx = folder ? contextFor(folder.id) : null;
        if (!ctx) { return { changed: 0, failed: 0 }; }
        if (snapshot && snapshot.dirs) { knownDirs[folder.id] = snapshot.dirs; }
        var block = ctx.block;
        /* The counters follow what the host confirmed. Adoptions (observations) are recorded too, or
           an item already in the project is never tracked and gets re-adopted every cycle. */
        var applied = modules.memory.applyPlanResult(block,
            { actions: actions, observations: plan.observations || [], mismatched: plan.mismatched || [],
              conflicts: plan.conflicts || [],
              sequences: plan.sequences || [], binRenames: plan.binRenames || [], appliedRevision: plan.appliedRevision,
              appliedTypeColours: plan.appliedTypeColours, leftColours: plan.leftColours || [] },
            results, snapshot, memory.counters);
        var absenceChanged = modules.memory.updateAbsence(block, snapshot, Date.now());
        reportCheck(ctx, actions, results);
        applied.kept.forEach(function (rel) { activity("Kept " + path.basename(rel) + ": it's used in a sequence", ""); });
        applied.leftOut.forEach(function (rel) { activity("Left out " + path.basename(rel) + ": you removed it in Premiere", ""); });
        var learned = learnColours(plan.learnedColours || []);
        Object.keys(applied.recoloured).forEach(function (kind) {
            var r = applied.recoloured[kind];
            activity("Recoloured " + r.count + " " + KIND_WORDS[kind] + " item" + (r.count === 1 ? "" : "s") + " to " +
                     modules.colours.NAMES[r.label], "");
        });
        reportGaveUp(plan.flagged);
        renameMismatched(ctx, folder.id, plan.mismatched || []);
        (plan.binRenames || []).forEach(function (r) {
            log("Following your rename: " + r.from + " → " + r.to + (Object.keys(contexts).length > 1 ? " (" + ctx.label + ")" : ""), "good");
            activity("Followed your rename: " + r.from.split("/").pop() + " → " + r.to.split("/").pop(), "good");
        });
        /* Adoptions, the absence clock, the image sequences' quiet clocks, a followed rename and a
           settled re-file have to survive a restart, so they are written down even on a cycle that
           applied nothing - but then only, so the common case is one write, not two. None of them
           changes the project, so none counts as "changed" (which would schedule a save). */
        if (applied.actions === 0 && (absenceChanged > 0 || applied.observations > 0 || applied.sequencesChanged > 0 ||
                                      applied.renamesFollowed > 0 || applied.revisionSettled || applied.kept.length > 0 ||
                                      applied.leftOut.length > 0 || applied.coloursSettled || learned)) {
            saveMemory(applied.kept.length > 0 ? "an item kept" : applied.leftOut.length > 0 ? "an item left out" : applied.observations > 0 ? "adopted items" : applied.sequencesChanged > 0 ? "image sequences" :
                       applied.renamesFollowed > 0 ? "a bin you renamed" : applied.revisionSettled ? "re-filing" :
                       applied.coloursSettled ? "type colours" : "absence bookkeeping");
        }
        /* L10: an item you moved to another bin stays there. Not a question: one Activity line, once
           per session (the user, 2026-11-28). */
        (plan.conflicts || []).forEach(function (c) {
            if (c.kind !== "moved-in-project") { return; }
            activityOnce("You moved " + path.basename(c.rel) + " to bin \"" + String(c.currentBin || "").split("/").join(" ▸ ") +
                         "\". It stays there.", "");
        });
        if (plan.deletedBins && plan.deletedBins.length) { skipDeletedBins(folder.id, ctx, plan.deletedBins); }
        return { changed: applied.actions, failed: applied.failed };
    }

    /*
     * D13: a bin the mirror made was deleted in the project. The folder it stands for is skipped for
     * this project (written to the sidecar), what went with it is forgotten, and everything else
     * carries on. Nothing is rebuilt behind your back; Turn back on brings it back.
     */
    function skipDeletedBins(id, ctx, deleted) {
        deleted.forEach(function (d) {
            var written = writeSkip(id, d.folderRel, true);
            if (!written) {
                log("You deleted " + d.binPath + " in the project, and the watch-folder file could not be changed to skip " +
                    "its folder - nothing is rebuilt for it this check.", "bad");
                return;
            }
            modules.memory.forgetUnder(ctx.block, d.folderRel, d.binPath);
            activity("Stopped syncing " + skipName(ctx.resolved, d.folderRel) + " (you deleted its bin)", "");
        });
        saveMemory("a bin you deleted");
    }

    /*
     * D24: a row's Stop syncing (`on` true) and Turn back on. `rel` is the folder from the watch
     * folder's root; none is the watch folder itself (the home row turns the home folder off). Its
     * items and bins stay in the project; what the mirror tracked there is forgotten, so turning it
     * back on adopts what is still there and imports the rest.
     */
    function setSkipped(id, rel, on) {
        if (!ready || !escapeVerified) { return refuseEdit("the panel is not ready yet"); }
        var r = rel || "";
        var row = folderView.list.filter(function (x) { return x.id === id; })[0];
        if (!row) { return refuseEdit("there is no folder " + id + " in this project"); }
        if (!writeSkip(id, r, on)) { return refuseEdit("this project's watch-folder file cannot be changed by this Bin Sync (see the log)"); }
        var block = memory && memory.folders ? memory.folders[id] : null;
        if (on && block) {
            modules.memory.forgetUnder(block, r, r ? modules.mapping.binPathFor(row.settings, r + "/-", block.binAliases) : "");
            saveMemory("Stop syncing");
        }
        folderMessage = null;
        log((on ? "Stopped syncing " : "Syncing again: ") + (r ? r : row.name), "");
        return checkBinding().then(function () {
            actOnStartDecision();
            renderNow();
            if (loop && loop.isRunning()) { loop.tick().then(renderNow, renderNow); }
        });
    }

    /* "0 - Export", "BROLL", or the watch folder's own name for its root. */
    function skipName(resolved, rel) {
        return rel ? rel.split("/").pop() : (path.basename(resolved.root) || modules.paths.toSlashes(resolved.root));
    }

    /*
     * Skip a folder (`on` true) or turn it back on, in the sidecar, at once. `rel` is the folder from
     * the watch folder's root; "" is the watch folder itself: the home folder switched off, or an extra
     * folder's enabled. A project with no sidecar gets one that keeps its home folder (ADR 0009).
     * Returns true once it is on disk.
     */
    function writeSkip(id, rel, on) {
        var projectPath = binding.projectPath || "";
        var wc = modules.watchconfig;
        if (!projectPath) { return false; }
        var read = wc.read(projectPath);
        var doc;
        if (read.status === "ok") { doc = read.doc; }
        else if (read.status === "missing" && !wc.corruptAside(projectPath)) { doc = wc.emptyDoc(); doc.home = { enabled: true }; }
        else { return false; }
        var owner;
        if (id === wc.HOME_ID) { owner = doc.home = doc.home || { enabled: true }; }
        else { owner = doc.folders.filter(function (f) { return f.id === id; })[0]; }
        if (!owner) { return false; }
        if (!rel) {
            owner.enabled = !on;
        } else {
            var list = (owner.skipped || []).filter(function (s) { return s.toLowerCase() !== rel.toLowerCase(); });
            if (on) { list.push(rel); }
            if (list.length) { owner.skipped = list; } else { delete owner.skipped; }
        }
        try { wc.write(projectPath, doc); } catch (e) { log("Could not write the watch-folder file: " + e.message, "bad"); return false; }
        return true;
    }

    function createTheLoop() {
        if (loop) { return loop; }
        loop = modules.loop.createLoop({
            config: config,
            safetyScanMs: safetyScanMs,
            log: log,
            onStatus: function (status) {
                /* A live cycle supersedes a read-only preview: otherwise the panel would keep showing
                   the preview's numbers, and the preview's plan, while the loop is actually working. */
                previewPlan = null;
                if (status && status.outcome && status.outcome.applied > 0) { lastChangeAt = Date.now(); }
                if (status) { reportStatus(status); }
                renderNow();
            },
            steps: {
                checkBinding: loopBinding,
                scan: scanFolder,
                watch: watchFolder,
                index: function () { return host.index(); },
                plan: function (input) { return planFolder(input, input.previous); },
                apply: function (actions) { return host.apply(actions, config.batchSize); },
                remember: remember,
                saveState: function () { modules.memory.save(config.stateDir, memory); },
                notify: function (message) { return host.notify(message); },
                saveProject: function () { return host.save(); }
            }
        });
        return loop;
    }

    /* ---------- answers to the mirror's questions ---------- */

    function approvalKey(action) {
        if (action.type === "removeBin") { return "bin:" + action.binPath; }
        if (action.type === "extendSequence") { return "seq:" + action.seqKey; }
        return action.rel;
    }

    /* One answer for every question of a card (a group asks several at once), then one check. */
    function answer(actions, decision) {
        var whats = { approve: "Approved", deny: "Not doing it" };
        var answered = 0;
        actions.forEach(function (action) {
            var ctx = contextFor(action.folderId);
            if (!ctx) { log("That question belongs to a project or folder that is no longer open.", "warn"); return; }
            var label = action.rel || action.binPath || action.type;
            modules.memory.setApproval(ctx.block, approvalKey(action), decision, action.fingerprint || "", action.type);
            log(whats[decision] + ": " + label, decision === "deny" ? "" : "good");
            answered++;
        });
        if (!answered) { return; }
        saveMemory("your answer");
        previewPlan = null;
        var active = createTheLoop();
        active.tick().then(renderNow, renderNow);
    }

    function retry(entries) {
        var asked = 0;
        entries.forEach(function (entry) {
            var ctx = entry ? contextFor(entry.folderId) : null;
            if (!ctx) { return; }
            ctx.block.retryRequested[entry.rel] = true;
            log("Will try " + entry.rel + " once more.", "");
            asked++;
        });
        if (!asked) { return; }
        saveMemory("your retry");
        var active = createTheLoop();
        active.tick().then(renderNow, renderNow);
    }

    /* D14, ADR 0008: the panel's one write into a watch folder, with no click. Each mismatched file
       with a known fix is renamed to the extension its contents show; the next check imports it
       under its new name. A refusal (the name is taken) is a problem, tried again each check. */
    function renameMismatched(ctx, folderId, mismatched) {
        var renamed = 0;
        var refused = renameRefused[folderId] = renameRefused[folderId] || {};
        mismatched.forEach(function (entry) {
            if (!modules.problems.canRename(entry)) { return; }
            var from = path.join(ctx.resolved.root, entry.rel);
            var result = modules.fixname.renameToMatch(from, entry.suggestExtension, ctx.resolved.root);
            if (!result.ok) {
                if (refused[entry.rel] !== result.reason) { log("Did not rename " + entry.rel + ": " + result.reason, "warn"); }
                refused[entry.rel] = result.reason;
                return;
            }
            delete refused[entry.rel];
            activity("Renamed " + path.basename(from) + " to " + path.basename(result.newPath), "good");
            renamed++;
        });
        if (renamed && loop) { loop.tick().then(renderNow, renderNow); }
    }

    /* The system edge (plan section 2): Windows' clip.exe reads UTF-16 with a byte order mark, so
       any file name survives the copy. */
    function copyText(text) {
        try {
            var child = nodeRequire("child_process").spawn("clip.exe", [], { stdio: ["pipe", "ignore", "ignore"] });
            child.on("error", function (e) { log("Could not copy the details: " + e.message, "warn"); });
            /* Required, not the global: a CEP panel's window does not always have Node's Buffer. */
            var Bytes = nodeRequire("buffer").Buffer;
            child.stdin.end(Bytes.concat([Bytes.from([0xff, 0xfe]), Bytes.from(text, "utf16le")]));
            return true;
        } catch (e) {
            log("Could not copy the details: " + e.message, "warn");
            return false;
        }
    }

    function versions() {
        var ours = "?";
        try {
            var manifest = fs.readFileSync(path.join(extDir, "CSXS", "manifest.xml"), "utf8");
            ours = (/ExtensionBundleVersion="([^"]+)"/.exec(manifest) || [])[1] || "?";
        } catch (e) { /* left as "?" */ }
        var premiere = "?";
        try {
            var shown = cep.getHostEnvironment().appVersion;
            try {
                var parsed = JSON.parse(shown);
                if (parsed && parsed.major !== undefined) { shown = parsed.major + "." + parsed.minor; }
            } catch (e) { /* a plain string */ }
            premiere = shown || "?";
        } catch (e) { /* left as "?" */ }
        return "Bin Sync " + ours + ", Premiere " + premiere;
    }

    /* For a bug report (the user, 2026-11-28): the versions, then each file and its error. It answers
       nothing, so the card's buttons stay usable (false). */
    function copyDetails(entries) {
        var lines = [versions()];
        entries.forEach(function (entry) {
            var ctx = entry.rel ? contextFor(entry.folderId) : null;
            if (ctx) { lines.push("File: " + path.join(ctx.resolved.root, entry.rel)); }
            var error = String(entry.lastError || "").replace(/\.?\s*$/, ".");
            lines.push("Error: " + error + (entry.attempts ? " Tried " + entry.attempts + " times." : ""));
        });
        if (copyText(lines.join("\r\n"))) { log("Copied the details", ""); }
        return false;
    }

    /* L15: for a bug report, the versions and the last 50 lines of today's log file (the user,
       2026-11-29: the log, not Activity - it has the detail whoever fixes it needs). */
    function copyReport() {
        var lines = [];
        try {
            lines = fs.readFileSync(bridge.logFile(), "utf8").split("\n")
                .map(function (l) { return l.replace(/\r$/, ""); })
                .filter(function (l) { return l.length > 0; });
        } catch (e) { /* no log yet: the versions alone */ }
        if (copyText([versions()].concat(lines.slice(-50)).join("\r\n"))) { log("Copied the details for a bug report", ""); }
    }

    /* Hide (plan section 1): a problem's key holds its reason, so it comes back only if it happens
       again for a new reason. */
    function hide(key) {
        if (!memory) { return; }
        memory.hidden[key] = true;
        log("Hid a problem", "");
        saveMemory("Hide");
        renderNow();
    }

    /* A problem's button (plan phase 4, screens.md section 4), down the path that already does it. */
    function answerProblem(problem, action) {
        return answerCard({ key: problem.key, kind: problem.kind, actions: [problem.entry] }, { decision: action });
    }

    /* A tree row's Open in Explorer: that folder on disk. D28: Open home folder. */
    function openFolder(id, rel) {
        var row = folderView.list.filter(function (r) { return r.id === id; })[0];
        if (row) { openExternal("open", rel ? path.join(row.root, rel) : row.root); }
    }
    function openHome() {
        var home = folderView.list.filter(function (r) { return r.isHome; })[0];
        if (home) { openExternal("open", home.root); }
    }

    /* Shows the file; it answers nothing, so the card's buttons stay usable (false). */
    function showInExplorer(entry) {
        var ctx = entry ? contextFor(entry.folderId) : null;
        if (ctx) { openExternal("select", path.join(ctx.resolved.root, entry.rel)); }
        return false;
    }

    /* A card's answer (engine/needsyou.js names them), sent down the path that already does it. */
    function answerCard(entry, choice) {
        switch (choice.decision) {
        case "approve": case "deny": return answer(entry.actions, choice.decision);
        case "retry": return entry.kind === "error" ? scanNow() : retry(entry.actions);
        case "explorer": return showInExplorer(entry.actions[0]);
        case "copy": return copyDetails(entry.actions);
        case "hide": return hide(entry.key);
        case "copyHome": return answerRiskyHome(true);
        case "skipHome": return answerRiskyHome(false);
        default: return null;
        }
    }

    /* D6: Copy it switches the home folder on and remembers why it was asked, so it is not asked
       again; Don't copy switches it off for this project. */
    function answerRiskyHome(copy) {
        var asked = riskyHome;
        var name = asked ? asked.name : "the home folder";
        return editSidecar(function (doc) {
            var h = doc.home || {};
            h.enabled = copy;
            if (copy && asked) { h.riskyAccepted = asked.reason; }
            doc.home = h;
            return { ok: true };
        }, function () {
            return copy ? "Copying " + name + " into this project" : "Not copying " + name + " into this project";
        });
    }

    /* ---------- Settings (plan phase 5; the screen is drawn in phase 7) ---------- */

    var KIND_WORDS = { video: "video", audio: "audio", image: "image", graphic: "graphic", sequence: "image sequence" };

    /* Save the Settings store, and use its values in every folder from the next check on. */
    function saveSettings(changes) {
        Object.keys(changes).forEach(function (key) { config[key] = changes[key]; });
        Object.keys(contexts).forEach(function (id) {
            Object.keys(changes).forEach(function (key) { contexts[id].config[key] = changes[key]; });
        });
        try {
            modules.config.writeSettings(config.stateDir, config);
        } catch (e) {
            log("Could not save your settings: " + e.message, "bad");
        }
        if (loop && loop.isRunning()) { loop.tick().then(renderNow, renderNow); } else { renderNow(); }
    }

    /* D22: the colour Premiere gave the mirror's own imports, by kind. Logged when new, so the
       Premiere run (phase 9) can read Premiere's Label Defaults from the log. True when one is new. */
    function learnColours(list) {
        var changed = false;
        list.forEach(function (l) {
            var known = memory.premiereColours[l.kind] = memory.premiereColours[l.kind] || [];
            if (known.indexOf(l.label) !== -1) { return; }
            known.push(l.label);
            changed = true;
            log("Premiere gives new " + KIND_WORDS[l.kind] + " items colour " + l.label, "");
        });
        return changed;
    }

    /* D21: a kind's new colour. The next check recolours what still wears the old one. */
    function setTypeColour(kind, label) {
        var next = Object.assign({}, config.typeColours);
        next[kind] = label;
        saveSettings({ typeColours: next });
    }

    /* D27: one switch for every folder and every project on this PC. */
    function setImageSequences(on) {
        saveSettings({ imageSequences: !!on });
    }

    function scanNow() {
        log("Scanning now ...", "");
        consentNow().then(function () { return createTheLoop().tick(); })
            .then(renderNow, function (error) { log("Scan failed: " + error.message, "bad"); renderNow(); });
    }

    /* ---------- read-only preview ---------- */

    function previewOnly() {
        if (!ready || !escapeVerified) {
            log("Refusing: the escape self-test has not passed in this session.", "bad");
            return;
        }
        var timings = {};
        var started = Date.now();
        checkBinding().then(function () {
            if (!binding.ok) {
                log("Preview: nothing to preview - " + binding.reason + ".", "warn");
                renderNow();
                return null;
            }
            log("Preview: reading the " + (binding.folders.length === 1 ? "folder" : binding.folders.length + " folders") +
                " and the project, changing nothing ...", "");
            var folderList = binding.folders.slice();
            var scanned = [];
            var chain = Promise.resolve();
            folderList.forEach(function (folder) {
                chain = chain.then(function () {
                    return scanFolder(folder).then(function (snapshot) { scanned.push({ folder: folder, snapshot: snapshot }); });
                });
            });
            return chain
                .then(function () {
                    timings.scanMs = Date.now() - started;
                    var indexStarted = Date.now();
                    return host.index().then(function (project) {
                        timings.indexMs = Date.now() - indexStarted;
                        var planStarted = Date.now();
                        var entries = [];
                        scanned.forEach(function (s) {
                            var offline = (s.snapshot.errors || []).some(function (e) { return /watched root/.test(String(e)); });
                            if (offline) {
                                log("Preview: " + s.folder.label + " cannot be read, so it is left out.", "warn");
                                return;
                            }
                            entries.push({ folder: s.folder, snapshot: s.snapshot,
                                           plan: planFolder({ snapshot: s.snapshot, project: project, folder: s.folder }, null) });
                        });
                        var plan = modules.loop.mergePlans(entries);
                        timings.planMs = Date.now() - planStarted;
                        var parts = modules.loop.partitionActions(plan, config);
                        previewPlan = {
                            plan: plan, actions: plan.actions, auto: parts.auto, held: parts.held,
                            stats: plan.stats, flagged: plan.flagged, mismatched: plan.mismatched || [],
                            conflicts: plan.conflicts,
                            warnings: plan.warnings, timings: timings, readOnly: true
                        };
                        log("Preview (nothing applied): " + (plan.stats.filesOnDisk || 0) + " files on disk · " +
                            parts.auto.length + " automatic · " + parts.held.length + " waiting for you · " +
                            (plan.stats.imports || 0) + " imports · " + (plan.stats.refreshes || 0) + " refreshes · " +
                            (plan.stats.removals || 0) + " removals · " + (plan.stats.binsToCreate || 0) + " bins to create · " +
                            (plan.stats.adopts || 0) + " already in the project and left alone" +
                            (plan.stats.mismatched ? " · " + plan.stats.mismatched +
                                " whose contents do not match their name" : ""), "good");
                        activity("Preview: would add " +
                                 plural((plan.stats.imports || 0) + (plan.stats.sequenceImports || 0), "file", "files") +
                                 " and make " + plural(plan.stats.binsToCreate || 0, "bin", "bins") + ". Nothing was changed.", "");
                        if (entries.length > 1) {
                            entries.forEach(function (e) {
                                var st = e.plan.stats;
                                log("      " + e.folder.label + ": " + st.filesOnDisk + " files · " + st.imports + " imports · " +
                                    st.binsToCreate + " bins · " + st.adopts + " already in the project", "");
                            });
                        }
                        log("      scan " + timings.scanMs + " ms · index " + timings.indexMs + " ms · plan " + timings.planMs + " ms", "");
                        renderNow();
                    });
                });
        }).catch(function (error) {
            log("Preview failed: " + error.message, "bad");
        });
    }

    /* ---------- watch folders: add, edit, stop watching ---------- */

    function refuseEdit(text) {
        folderMessage = { text: text, kind: "bad" };
        log("Not saved: " + text, "warn");
        renderNow();
        return Promise.resolve({ ok: false, error: text });
    }

    /*
     * Every edit reads the sidecar fresh, changes it, and writes it at once (D5: "edits are written
     * to the sidecar immediately"). A file that cannot be understood is never written over.
     *   change(doc, projectDir) -> { ok, error? }      after(result) runs only once it is on disk.
     */
    function editSidecar(change, describe, after) {
        if (!ready || !escapeVerified) { return refuseEdit("the panel is not ready yet"); }
        var projectPath = binding.projectPath || "";
        if (!projectPath) { return refuseEdit("save the project first: watch folders are saved next to the .prproj"); }
        var wc = modules.watchconfig;
        var read = wc.read(projectPath);
        var doc;
        if (read.status === "ok") {
            doc = read.doc;
        } else if (read.status === "missing") {
            var aside = wc.corruptAside(projectPath);
            if (aside) { return refuseEdit("the watch-folder file was broken and moved aside to " + aside + " - fix it first"); }
            doc = wc.emptyDoc();
            doc.home = { enabled: true };       /* no sidecar meant the home folder: keep it (ADR 0009) */
        } else {
            return refuseEdit("this project's watch-folder file cannot be changed by this Bin Sync (see the log)");
        }

        var result = change(doc, path.dirname(projectPath));
        if (!result.ok) { return refuseEdit(result.error); }
        try {
            wc.write(projectPath, doc);
        } catch (e) {
            return refuseEdit("could not write the watch-folder file: " + e.message);
        }
        folderMessage = null;
        log(describe(result), "good");
        if (after) { after(result); }
        previewPlan = null;
        return checkBinding().then(function () {
            /* Not started yet: the Preview on screen is out of date, so run it again. */
            var refresh = binding.ok && !consented && !startDecision;
            actOnStartDecision();
            if (refresh) { previewOnly(); }
            renderNow();
            return result;
        });
    }

    function addFolderPath(absPath) {
        var abs = path.resolve(String(absPath || ""));
        var stat = null;
        try { stat = fs.statSync(abs); } catch (e) { stat = null; }
        if (!stat) { return refuseEdit(abs + " cannot be found"); }
        if (!stat.isDirectory()) { return refuseEdit(path.basename(abs) + " is a file - only folders can be watched"); }
        return editSidecar(function (doc, projectDir) {
            /* D8: an extra folder never overlaps the home folder, on or off. */
            if (modules.watchconfig.hasHome(doc)) {
                var homeRoot = modules.home.homeFolderFor(binding.projectPath);
                if (modules.paths.isUnder(homeRoot, abs)) { return { ok: false, error: "That folder is already part of the home folder" }; }
                if (modules.paths.isUnder(abs, homeRoot)) { return { ok: false, error: "That folder already holds the home folder" }; }
            }
            return modules.watchconfig.addFolder(doc, projectDir, abs);
        }, function (result) {
            return "Watching " + modules.paths.toSlashes(abs) + " -> bin " + result.folder.target.binName;
        }).then(function (result) {
            if (result && result.ok !== false) { reportStarted(abs); }
            /* A running mirror looks at the new folder now, not at the next full check. */
            if (result && result.ok !== false && loop && loop.isRunning()) { loop.tick().then(renderNow, renderNow); }
            return result;
        });
    }

    /* "Started watching Footage (168 files)": its media files, counted with its own rules. */
    function reportStarted(abs) {
        var key = modules.paths.normalizeForCompare(abs);
        var ctx = Object.keys(contexts).map(function (id) { return contexts[id]; })
            .filter(function (c) { return modules.paths.normalizeForCompare(c.resolved.root) === key; })[0];
        var name = path.basename(abs);
        if (!ctx) { activity("Started watching " + name, "good"); renderNow(); return; }
        scanFolder({ id: ctx.resolved.id }).then(function (snapshot) {
            activity("Started watching " + name + " (" + plural(Object.keys(snapshot.files || {}).length, "file", "files") + ")", "good");
        }, function () {
            activity("Started watching " + name, "good");
        }).then(renderNow);
    }

    /* S8: window.cep.fs.showOpenDialogEx(false, true, title, dir) -> { err, data: [path] }; Cancel -> []. */
    function pickFolder() {
        var cepFs = window.cep && window.cep.fs;
        if (!cepFs || typeof cepFs.showOpenDialogEx !== "function") {
            return refuseEdit("the folder picker is not available here - drag the folder onto the panel instead");
        }
        var start = binding.projectPath ? path.dirname(binding.projectPath) : "";
        var picked = cepFs.showOpenDialogEx(false, true, "Choose a folder to watch", start);
        if (!picked || picked.err || !picked.data || !picked.data.length) { return Promise.resolve(null); }
        return addFolderPath(picked.data[0]);
    }

    function folderLabel(id) {
        var row = folderView.list.filter(function (r) { return r.id === id; })[0];
        return row ? row.name : id;
    }

    /* The mirror's rules for one folder: the global ones plus its own file types (as useFolders). */
    function configFor(resolved) {
        var merged = {};
        Object.keys(config).forEach(function (key) { merged[key] = config[key]; });
        if (resolved.rules.mediaExtensions) { merged.mediaExtensions = resolved.rules.mediaExtensions; }
        return merged;
    }

    /*
     * L12: how many items already in the project the changed settings would move. The planner's own
     * re-file count, for the folder as it would be with the changes, run as a preview: nothing is
     * saved and nothing changes. 0 when the folder has nothing in the project yet.
     */
    function previewRefile(id, changes) {
        var projectPath = binding.projectPath || "";
        var wc = modules.watchconfig;
        var read = projectPath ? wc.read(projectPath) : null;
        if (!read || read.status !== "ok") { return Promise.resolve(0); }
        var changed = wc.updateFolder(read.doc, id, changes);
        var block = memory && memory.folders ? memory.folders[id] : null;
        if (!changed.ok || !changed.placementChanged || !block || !Object.keys(block.files).length) { return Promise.resolve(0); }
        var resolved = wc.resolve(read.doc, path.dirname(projectPath), config).filter(function (r) { return r.id === id; })[0];
        if (!resolved) { return Promise.resolve(0); }
        var rules = configFor(resolved);
        return modules.scanner.scan(resolved.root, {
            config: rules, subfolders: resolved.rules.subfolders, ignoreFolders: resolved.rules.ignoreFolders
        }).then(function (snapshot) {
            return host.index().then(function (project) {
                var plan = modules.planner.plan({ snapshot: snapshot, previous: null, project: project, state: block,
                                                  config: rules, folder: resolved, now: Date.now() });
                var refile = plan.actions.filter(function (a) { return a.type === "refile"; })[0];
                return refile ? refile.count : 0;
            });
        }).catch(function (error) {
            log("Could not count what the change would move: " + error.message, "warn");
            return 0;
        });
    }

    /* The settings view's one way to save (plan phase 5). `refileDecision` answers the re-file the
       change makes, at the moment of the change (L12): "approve" moves the items, "deny" leaves
       them where they are. It is written down before the next check can ask it. */
    function saveFolder(id, changes, refileDecision) {
        return editSidecar(function (doc) {
            return modules.watchconfig.updateFolder(doc, id, changes);
        }, function () {
            return "Saved " + folderLabel(id) + ": " + Object.keys(changes).join(", ");
        }, function (result) {
            if (!refileDecision || !result.placementChanged || !memory) { return; }
            modules.memory.setApproval(modules.memory.folder(memory, id), "refile", refileDecision,
                                       String(result.folder.revision), "refile");
            saveMemory("your answer");
        }).then(function (result) {
            if (result && result.ok !== false && loop && loop.isRunning()) { loop.tick().then(renderNow, renderNow); }
            return result;
        });
    }

    /* R5: Remove folder (extra folders only) takes it out of the sidecar and forgets it. Its items
       and bins stay in the project, and nothing is asked. */
    function removeFolder(id) {
        var row = folderView.list.filter(function (r) { return r.id === id; })[0];
        var label = row ? row.name : id;
        return editSidecar(function (doc) {
            return modules.watchconfig.removeFolder(doc, id);
        }, function () {
            return "Removed the folder " + label + " from this project. Its items stay.";
        }, function () {
            if (!memory) { return; }
            delete memory.folders[id];
            saveMemory("Remove folder");
        }).then(function (result) {
            if (result && result.ok !== false && loop && loop.isRunning()) { loop.tick().then(renderNow, renderNow); }
            return result;
        });
    }

    /* S7: a folder dropped from Explorer arrives as dataTransfer.files[i].path, absolute. */
    function armDrop() {
        window.addEventListener("dragover", function (e) { if (e && e.preventDefault) { e.preventDefault(); } });
        window.addEventListener("drop", function (e) {
            if (!e) { return; }
            if (e.preventDefault) { e.preventDefault(); }
            var files = (e.dataTransfer && e.dataTransfer.files) || [];
            var list = [];
            for (var i = 0; i < files.length; i++) { if (files[i] && files[i].path) { list.push(files[i].path); } }
            if (!list.length) { refuseEdit("nothing usable was dropped - drop a folder from Explorer"); return; }
            var chain = Promise.resolve();
            list.forEach(function (p) { chain = chain.then(function () { return addFolderPath(p); }); });
        });
    }

    /* ---------- dev buttons ---------- */

    function reportIndex() {
        var started = Date.now();
        return host.index().then(function (index) {
            var pathless = index.items.filter(function (item) { return !item.mediaPath; }).length;
            log("Index: " + index.items.length + " items (" + pathless + " pathless - captions, sequences, presets), " +
                index.bins.length + " bins, walked in " + (Date.now() - started) + " ms", "good");
            index.bins.slice(0, 12).forEach(function (binPath) { log("      bin: " + binPath); });
        });
    }

    function reportInUse() {
        var started = Date.now();
        return host.inUse().then(function (info) {
            log("In-use items across all sequences: " + info.count + " (" + (Date.now() - started) + " ms)", "good");
        });
    }

    /* The open project's index, written in the format the dry run reads (--index): an offline,
       exact Preview of a real project. Changes nothing in the project. */
    function exportIndex() {
        return host.ping().then(function (info) {
            if (!info.path) { log("Export index: save the project first - the file is named after it.", "warn"); return null; }
            return host.index().then(function (index) {
                var file = path.join(config.stateDir, "index-" + modules.memory.projectKey(info.path) + ".tsv");
                fs.mkdirSync(config.stateDir, { recursive: true });
                fs.writeFileSync(file, modules.protocol.encodeIndex(index), "utf8");
                log("Exported the project index (" + index.items.length + " items, " + index.bins.length +
                    " bins) to " + file, "good");
                return file;
            });
        }).catch(function (error) {
            log("Export index failed: " + error.message, "bad");
        });
    }

    /* Deliberate, and safe: losing this file costs nothing - every item is adopted where it is. */
    function forgetMemory() {
        try {
            var projectPath = binding.projectPath || "";
            if (!projectPath) { log("Nothing to forget: the open project has never been saved.", ""); return; }
            if (loop) { loop.stop(); }
            loop = null;
            modules.memory.forget(config.stateDir, projectPath);
            memory = null;
            contexts = {};
            log("The mirror's memory of this project has been cleared. It will re-adopt whatever the " +
                "project already holds.", "warn");
            checkBinding().then(renderNow, renderNow);
        } catch (e) {
            log("Could not clear the mirror's memory: " + e.message, "bad");
        }
    }

    /* ---------- startup ---------- */

    function verifyEscapeTable() {
        host = modules.host.createHost(invoke);
        var started = Date.now();
        return host.selfTest().then(function (result) {
            escapeVerified = result.ok;
            if (result.ok) {
                log("Escape self-test: " + modules.host.ESCAPE_VECTORS.length +
                    " vectors agree between Node and ExtendScript (" + (Date.now() - started) + " ms)", "good");
            } else {
                log("Escape self-test FAILED - " + JSON.stringify(result.mismatches), "bad");
                log("Holding every button: the two sides disagree about encoding, so every command is suspect.", "bad");
            }
            renderNow();
            return result;
        });
    }

    function loadJsx() {
        var started = Date.now();
        var jsxPath = path.join(extDir, "jsx", "binsync.jsx");
        var source = fs.readFileSync(jsxPath, "utf8");
        return invoke(source).then(function () {
            log("Host layer loaded from " + jsxPath + " in " + (Date.now() - started) + " ms", "good");
        });
    }

    function startup() {
        try {
            modules = loadModules();
        } catch (e) {
            log("Cannot load the engine: " + e.message, "bad");
            return;
        }

        /* `window.__binsyncConfig` is a testing seam: the panel's integration test points the memory
           at a temp directory and stands a temp tree in for ads/. Premiere never sets it, so in the
           panel this is exactly config.defaults() and no legacy folder. */
        var seam = window.__binsyncConfig || null;
        var overrides = {};
        if (seam) {
            Object.keys(seam).forEach(function (key) { if (key !== "legacyAdsRoot" && seam[key] !== undefined) { overrides[key] = seam[key]; } });
            if (seam.legacyAdsRoot) { legacyRoot = seam.legacyAdsRoot; }
        }
        /* The Settings store (plan phase 5) in the state folder, under the test seam's values (tests
           never read the real one: their state folder is a temp one). */
        var stateDir = overrides.stateDir || modules.config.defaults().stateDir;
        var settings = modules.config.readSettings(stateDir);
        var merged = {};
        Object.keys(settings.values).forEach(function (key) { merged[key] = settings.values[key]; });
        Object.keys(overrides).forEach(function (key) { merged[key] = overrides[key]; });
        config = modules.config.defaults(merged);
        if (bridge.setLogDir) { bridge.setLogDir(path.join(config.stateDir, "logs")); }
        settings.notes.forEach(function (note) { activity(note, "warn"); });

        /* L4: no interval picker; timings are fixed (R6). */
        safetyScanMs = config.safetyScanMs;

        ui = window.__binsyncUi.createUi({
            onPause: pause,
            onResume: resume,
            onScanNow: scanNow,
            onOpenLog: function () { openExternal("open", bridge.logFile()); },
            onCopyReport: copyReport,
            onAnswer: answerCard,
            onProblem: answerProblem,
            onAddFolder: pickFolder,
            onRemoveFolder: removeFolder,
            onOpenFolder: openFolder,
            onOpenHome: openHome,
            onStopSyncing: function (id, rel) { return setSkipped(id, rel, true); },
            onTurnBackOn: function (id, rel) { return setSkipped(id, rel, false); },
            onTypeColour: setTypeColour,
            onImageSequences: setImageSequences,
            onDevTools: function (on) { saveSettings({ dev: !!on }); }
        });
        armDrop();
        renderNow();

        bridge.whenReady(function () {
            loadJsx()
                .then(function () { return verifyEscapeTable(); })
                .then(function () { return checkBinding(); })
                .then(function () {
                    var devSelfTest = document.getElementById("btnSelfTest");
                    if (devSelfTest) { devSelfTest.onclick = function () { verifyEscapeTable(); }; }
                    var devIndex = document.getElementById("btnIndexHost");
                    if (devIndex) { devIndex.onclick = function () { reportIndex(); }; }
                    var devInUse = document.getElementById("btnInUseHost");
                    if (devInUse) { devInUse.onclick = function () { reportInUse(); }; }
                    var devExport = document.getElementById("btnExportIndex");
                    if (devExport) { devExport.onclick = function () { exportIndex(); }; }
                    var devForget = document.getElementById("btnForget");
                    if (devForget) { devForget.onclick = forgetMemory; }

                    ready = true;
                    log("Ready. The mirror runs for the open project's watch folders, which live in " +
                        "<Project>.binsync.json beside the .prproj.", "good");
                    renderNow();
                    supervise();
                })
                .catch(function (error) {
                    log("Startup failed: " + error.message, "bad");
                });
        });
    }

    window.addEventListener("DOMContentLoaded", startup);
})();
