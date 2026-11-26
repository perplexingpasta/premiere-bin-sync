/*
 * panel-host.js - the app: engine + host layer + timer + approvals, wired to the panel.
 *
 * What it decides:
 *   - the binding rule: the mirror runs for whichever project is open, if that project's sidecar
 *     (<Project>.binsync.json beside the .prproj) has a watch folder it can mirror. Re-checked on
 *     every cycle by the loop, not once at startup.
 *   - whose memory is in use: the open project's own file (memory.js). Opening another project
 *     loads that project's memory; nothing is ever wiped because a different project was opened.
 *   - the one-time migration: a project saved inside the old ads/ folder with no sidecar gets one
 *     describing exactly the v1 setup. LEGACY_ADS_ROOT below is the only place that path lives.
 *   - which of the loop's actions run by themselves and which become a question (config.autoApply)
 *   - what a question means when the answer is "yes" / "no" / "remove it anyway"
 *
 * This build mirrors ONE watch folder per project, with the project root as its target (the v1
 * layout). Several folders and the other targets come with the multi-folder engine.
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

    /* The folder v1 mirrored. Used for one thing only: giving a project saved inside it a sidecar
       the first time it is seen (D20). Nothing else in the extension knows this path. */
    var LEGACY_ADS_ROOT = path.join("C:", "Users", "rexon", "Creative Strategy", "creative-strategy-workspace",
                                    "brands", "cupidsgram", "ads");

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
    var legacyRoot = LEGACY_ADS_ROOT;
    var memory = null;              /* the open project's memory file, in full */
    var block = null;               /* memory.folders[id] for the folder being mirrored */
    var folderConfig = null;        /* config, plus that folder's root and rules */
    var loop = null;
    var ui = null;
    var ready = false;
    var escapeVerified = false;
    var binding = { ok: false, reason: "not checked yet" };
    var lastReasonLogged = null;
    var notesLogged = {};
    var previewPlan = null;
    var intervalMs = 3000;

    function loadModules() {
        if (modules) { return modules; }
        modules = {
            protocol: nodeRequire(path.join(engineDir, "protocol.js")),
            host: nodeRequire(path.join(extDir, "js", "host.js")),
            scanner: nodeRequire(path.join(engineDir, "scanner.js")),
            planner: nodeRequire(path.join(engineDir, "planner.js")),
            loop: nodeRequire(path.join(engineDir, "loop.js")),
            memory: nodeRequire(path.join(engineDir, "memory.js")),
            watchconfig: nodeRequire(path.join(engineDir, "watchconfig.js")),
            config: nodeRequire(path.join(engineDir, "config.js")),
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

    function renderNow() {
        if (!ui) { return; }
        var status = (loop && loop.getStatus()) || {};
        ui.render({
            ready: ready && escapeVerified,
            status: status,
            binding: binding,
            plan: currentPlanView(),
            planWarnings: currentPlanView() ? currentPlanView().warnings : [],
            /* Only offered when Premiere has already refused this removal because the item is used in
               a sequence - so "Remove anyway" is an informed choice, not a guess. */
            failureFor: function (action) { return action && action.inUseRefused ? action.inUseRefused : null; }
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
        block = null;
        folderConfig = null;
        previewPlan = null;
    }

    /* Which single folder this build can mirror, or why there is none. */
    function pickFolder(projectPath) {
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
        if (read.status === "missing" || read.status === "corrupt") {
            return { reason: "this project has no watch folders yet" };
        }
        if (read.readOnly) {
            return { reason: read.status === "readonly"
                ? "its watch-folder file was made by a newer Bin Sync, so it is left alone"
                : "its watch-folder file cannot be used (see the log)" };
        }

        var resolved = wc.resolve(read.doc, path.dirname(projectPath), config);
        var running = resolved.filter(function (r) { return !r.paused; });
        if (!resolved.length) { return { reason: "this project has no watch folders yet" }; }
        if (!running.length) {
            return { reason: "every watch folder is paused (" + resolved.map(function (r) {
                return modules.paths.toSlashes(r.root) + ": " + r.pauseReason;
            }).join("; ") + ")" };
        }
        if (running.length > 1) {
            return { reason: running.length + " watch folders are enabled, and this build mirrors one per project" };
        }
        var chosen = running[0];
        var target = chosen.folder.target || {};
        if (target.kind !== "root" || !chosen.folder.looseFilesBin || chosen.folder.subfolders !== "nest") {
            return { reason: "the watch folder " + modules.paths.toSlashes(chosen.root) + " uses settings this build " +
                     "cannot mirror yet (only target: root, subfolders: nest, with a loose-files bin)" };
        }
        return { folder: chosen };
    }

    function useFolder(resolved) {
        block = modules.memory.folder(memory, resolved.id);
        var merged = {};
        Object.keys(config).forEach(function (key) { merged[key] = config[key]; });
        merged.watchedRoot = resolved.root;
        merged.rootBinName = resolved.folder.looseFilesBin;
        if (resolved.rules.mediaExtensions) { merged.mediaExtensions = resolved.rules.mediaExtensions; }
        folderConfig = merged;
    }

    /* ---------- the binding rule ---------- */

    function checkBinding() {
        return host.ping().then(function (info) {
            var projectPath = info.path || "";
            var picked;

            if (!projectPath) {
                picked = { reason: "the project has never been saved - save it first, because watch folders " +
                                   "are kept next to the .prproj" };
            } else {
                useProject(projectPath);
                picked = pickFolder(projectPath);
            }

            if (picked.folder) { useFolder(picked.folder); }
            else { block = null; folderConfig = null; }

            binding = {
                ok: !!picked.folder,
                project: info.project,
                projectPath: projectPath,
                folderId: picked.folder ? picked.folder.id : null,
                folderLabel: picked.folder ? modules.paths.toSlashes(picked.folder.root) : "",
                reason: picked.folder ? "" : picked.reason
            };

            /* Said once per change, whether or not the mirror is running, so the log always explains
               why a project is (not) being mirrored. */
            var said = binding.ok ? "ok:" + binding.projectPath + ":" + binding.folderLabel : "no:" + binding.reason;
            if (said !== lastReasonLogged) {
                lastReasonLogged = said;
                if (binding.ok) { log("Watch folder for " + info.project + ": " + binding.folderLabel, ""); }
                else { log("Not mirroring " + (info.project || "this project") + ": " + binding.reason, "warn"); }
            }
            return binding;
        });
    }

    /* ---------- the loop ---------- */

    function remember(plan, actions, results, snapshot) {
        if (!block) { return { changed: 0, failed: 0 }; }
        /* The counters follow what the host confirmed. Adoptions (observations) are recorded too, or
           an item already in the project is never tracked and gets re-adopted every cycle. */
        var applied = modules.memory.applyPlanResult(block,
            { actions: actions, observations: plan.observations || [], mismatched: plan.mismatched || [] },
            results, snapshot, memory.counters);
        var absenceChanged = modules.memory.updateAbsence(block, snapshot, Date.now());
        /* Adoptions and the absence clock have to survive a restart, so they are written down even on
           a cycle that applied nothing - but then only, so the common case is one write, not two.
           Neither changes the project, so neither counts as "changed" (which would schedule a save). */
        if (applied.actions === 0 && (absenceChanged > 0 || applied.observations > 0)) {
            saveMemory(applied.observations > 0 ? "adopted items" : "absence bookkeeping");
        }
        return { changed: applied.actions, failed: applied.failed };
    }

    function createTheLoop() {
        if (loop) { return loop; }
        loop = modules.loop.createLoop({
            config: config,
            intervalMs: intervalMs,
            log: log,
            onStatus: function () {
                /* A live cycle supersedes a read-only preview: otherwise the panel would keep showing
                   the preview's numbers, and the preview's plan, while the loop is actually working. */
                previewPlan = null;
                renderNow();
            },
            steps: {
                checkBinding: checkBinding,
                scan: function () { return modules.scanner.scan(folderConfig.watchedRoot, { config: folderConfig }); },
                index: function () { return host.index(); },
                plan: function (input) {
                    return modules.planner.plan({
                        snapshot: input.snapshot,
                        previous: input.previous,
                        project: input.project,
                        state: block,
                        config: folderConfig,
                        now: Date.now()
                    });
                },
                apply: function (actions) { return host.apply(actions, config.batchSize); },
                remember: remember,
                saveState: function () { modules.memory.save(config.stateDir, memory); },
                saveProject: function () { return host.save(); }
            }
        });
        return loop;
    }

    /* ---------- answers to the mirror's questions ---------- */

    function approvalKey(action) {
        return action.type === "removeBin" ? "bin:" + action.binPath : action.rel;
    }

    function answer(action, decision) {
        if (!block) { log("That question belongs to a project that is no longer open.", "warn"); return; }
        var whats = { approve: "Approved", deny: "Not doing it", force: "Removing anyway" };
        var label = action.rel || action.binPath || action.type;
        modules.memory.setApproval(block, approvalKey(action), decision, action.fingerprint || "", action.type);
        saveMemory("your answer about " + label);
        log(whats[decision] + ": " + label, decision === "deny" ? "" : "good");
        previewPlan = null;
        var active = createTheLoop();
        active.tick().then(renderNow, renderNow);
    }

    function retry(rel) {
        if (!block) { return; }
        block.retryRequested[rel] = true;
        saveMemory("your retry of " + rel);
        log("Will try " + rel + " once more.", "");
        var active = createTheLoop();
        active.tick().then(renderNow, renderNow);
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
            log("Preview: reading the folder and the project, changing nothing ...", "");
            var planConfig = folderConfig;
            var planBlock = block;
            return modules.scanner.scan(planConfig.watchedRoot, { config: planConfig })
                .then(function (snapshot) {
                    timings.scanMs = Date.now() - started;
                    var indexStarted = Date.now();
                    return host.index().then(function (project) {
                        timings.indexMs = Date.now() - indexStarted;
                        var planStarted = Date.now();
                        var plan = modules.planner.plan({
                            snapshot: snapshot, previous: null, project: project,
                            state: planBlock, config: planConfig, now: Date.now()
                        });
                        timings.planMs = Date.now() - planStarted;
                        var parts = modules.loop.partitionActions(plan, config);
                        previewPlan = {
                            plan: plan, actions: plan.actions, auto: parts.auto, held: parts.held,
                            stats: plan.stats, flagged: plan.flagged, mismatched: plan.mismatched || [],
                            conflicts: plan.conflicts,
                            warnings: plan.warnings, timings: timings, readOnly: true
                        };
                        log("Preview (nothing applied): " + plan.stats.filesOnDisk + " files on disk · " +
                            parts.auto.length + " automatic · " + parts.held.length + " waiting for you · " +
                            plan.stats.imports + " imports · " + plan.stats.refreshes + " refreshes · " +
                            plan.stats.removals + " removals · " + plan.stats.binsToCreate + " bins to create · " +
                            plan.stats.adopts + " already in the project and left alone" +
                            (plan.stats.mismatched ? " · " + plan.stats.mismatched +
                                " whose contents do not match their name" : ""), "good");
                        log("      scan " + timings.scanMs + " ms · index " + timings.indexMs + " ms · plan " + timings.planMs + " ms", "");
                        renderNow();
                    });
                });
        }).catch(function (error) {
            log("Preview failed: " + error.message, "bad");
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
            block = null;
            folderConfig = null;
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
           panel this is exactly config.defaults() and LEGACY_ADS_ROOT. */
        var seam = window.__binsyncConfig || null;
        var overrides = {};
        if (seam) {
            Object.keys(seam).forEach(function (key) { if (key !== "legacyAdsRoot") { overrides[key] = seam[key]; } });
            if (seam.legacyAdsRoot) { legacyRoot = seam.legacyAdsRoot; }
        }
        config = modules.config.defaults(overrides);
        if (bridge.setLogDir) { bridge.setLogDir(path.join(config.stateDir, "logs")); }

        var intervalEl = document.getElementById("interval");
        intervalMs = intervalEl ? (parseInt(intervalEl.value, 10) || config.scanIntervalMs) : config.scanIntervalMs;

        ui = window.__binsyncUi.createUi({
            onStart: function () { createTheLoop().start(); renderNow(); },
            onStop: function () { if (loop) { loop.stop(); } renderNow(); },
            onScanNow: function () {
                var active = createTheLoop();
                log("Scanning now ...", "");
                active.tick().then(renderNow, renderNow);
            },
            onPreview: previewOnly,
            onInterval: function (ms) {
                intervalMs = ms;
                if (loop) { loop.setIntervalMs(ms); }
                log("Looking for changes every " + Math.round(ms / 1000) + "s.", "");
            },
            onApproval: answer,
            onRetry: retry
        });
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
                    log("Ready. The mirror runs for the open project's watch folder, which lives in " +
                        "<Project>.binsync.json beside the .prproj.", "good");
                    renderNow();
                })
                .catch(function (error) {
                    log("Startup failed: " + error.message, "bad");
                });
        });
    }

    window.addEventListener("DOMContentLoaded", startup);
})();
