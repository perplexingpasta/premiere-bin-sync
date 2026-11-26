/*
 * panel-host.js - the app: engine + host layer + timer + approvals, wired to the panel.
 *
 * What it decides:
 *   - the binding rule (the mirror only runs when the open project's file lives inside ads/),
 *     re-checked on every cycle by the loop, not once at startup
 *   - which of the loop's actions run by themselves and which become a question (config.autoApply)
 *   - what a question means when the answer is "yes" / "no" / "remove it anyway"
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

    /*
     * The extension folder in AppData is a JUNCTION to this repo. Path arithmetic cannot see through
     * it: `extDir + "/.."` resolves through the LINK's parent, which is Adobe's CEP\extensions folder,
     * not the tool folder. So ask the filesystem for the real path first, then walk upward looking for
     * engine/protocol.js. Walking up also covers a copy-install, where the engine simply is not there
     * and the honest answer is "cannot load" with a reason, not a confusing module error.
     */
    function resolveToolDir(startDir) {
        var candidates = [];
        try { candidates.push(fs.realpathSync(startDir)); } catch (e) { /* not a link, or gone */ }
        candidates.push(startDir);

        for (var c = 0; c < candidates.length; c++) {
            var dir = candidates[c];
            for (var depth = 0; depth < 4; depth++) {
                var probe = path.join(dir, "engine", "protocol.js");
                try { if (fs.existsSync(probe)) { return dir; } } catch (e) { /* keep walking */ }
                var parent = path.dirname(dir);
                if (!parent || parent === dir) { break; }
                dir = parent;
            }
        }
        return null;
    }

    var toolDir = resolveToolDir(extDir);
    if (!toolDir) {
        log("The engine folder is not reachable from " + extDir + ".", "bad");
        log("install.ps1 keeps the engine beside the extension by junction; a copy of extension/ alone " +
            "cannot work. Re-run install.cmd, then restart Premiere.", "bad");
        return;
    }
    log("Tool folder resolved to " + toolDir, "");

    var modules = null;
    var host = null;
    var config = null;
    var state = null;
    var loop = null;
    var ui = null;
    var ready = false;
    var escapeVerified = false;
    var binding = { ok: false, reason: "not checked yet" };
    var previewPlan = null;
    var intervalMs = 3000;

    function loadModules() {
        if (modules) { return modules; }
        modules = {
            protocol: nodeRequire(path.join(toolDir, "engine", "protocol.js")),
            host: nodeRequire(path.join(toolDir, "extension", "js", "host.js")),
            scanner: nodeRequire(path.join(toolDir, "engine", "scanner.js")),
            planner: nodeRequire(path.join(toolDir, "engine", "planner.js")),
            loop: nodeRequire(path.join(toolDir, "engine", "loop.js")),
            state: nodeRequire(path.join(toolDir, "engine", "state.js")),
            config: nodeRequire(path.join(toolDir, "engine", "config.js")),
            paths: nodeRequire(path.join(toolDir, "engine", "paths.js"))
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

    function saveState(why) {
        try {
            modules.state.save(config, state);
        } catch (e) {
            log("Could not write the mirror's memory (" + why + "): " + e.message, "warn");
        }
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

    /* ---------- the binding rule ---------- */

    function checkBinding() {
        return host.ping().then(function (info) {
            var root = modules.paths.normalizeForCompare(config.watchedRoot);
            var projectPath = modules.paths.normalizeForCompare(info.path || "");
            var inside = !!projectPath && projectPath.indexOf(root + "/") === 0;

            /* The mirror's file records belong to one project: see state.ensureProject. This runs
               before the planner in the same cycle, so the first plan for a newly opened project is
               already made against a clean slate. Only a project the mirror will run on may claim
               the records: merely opening one elsewhere must not wipe them. */
            if (inside) {
                var switched = modules.state.ensureProject(state, projectPath);
                if (switched.changed) {
                    log("A different project is open, so the mirror's file records start fresh here. " +
                        "Whatever this project already holds is adopted where it is.", "warn");
                    saveState("project change");
                }
            }

            binding = {
                ok: inside,
                project: info.project,
                projectPath: info.path || "",
                reason: inside ? "" : (info.path
                    ? "the open project is outside the watched folder"
                    : "the project has never been saved, so it cannot be inside the watched folder")
            };
            return binding;
        });
    }

    /* ---------- the loop ---------- */

    function remember(plan, actions, results, snapshot) {
        /* The counters follow what the host confirmed. Adoptions (observations) are recorded too, or
           an item already in the project is never tracked and gets re-adopted every cycle. */
        var applied = modules.state.applyPlanResult(state,
            { actions: actions, observations: plan.observations || [], mismatched: plan.mismatched || [],
              conflicts: [] }, results, snapshot);
        var absenceChanged = modules.state.updateAbsence(state, snapshot, Date.now());
        /* Adoptions and the absence clock have to survive a restart, so they are written down even on
           a cycle that applied nothing - but then only, so the common case is one write, not two.
           Neither changes the project, so neither counts as "changed" (which would schedule a save). */
        if (applied.actions === 0 && (absenceChanged > 0 || applied.observations > 0)) {
            saveState(applied.observations > 0 ? "adopted items" : "absence bookkeeping");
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
                scan: function () { return modules.scanner.scan(config.watchedRoot, { config: config }); },
                index: function () { return host.index(); },
                plan: function (input) {
                    return modules.planner.plan({
                        snapshot: input.snapshot,
                        previous: input.previous,
                        project: input.project,
                        state: state,
                        config: config,
                        now: Date.now()
                    });
                },
                apply: function (actions) { return host.apply(actions, config.batchSize); },
                remember: remember,
                saveState: function () { modules.state.save(config, state); },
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
        var whats = { approve: "Approved", deny: "Not doing it", force: "Removing anyway" };
        var label = action.rel || action.binPath || action.type;
        modules.state.setApproval(state, approvalKey(action), decision, action.fingerprint || "", action.type);
        saveState("your answer about " + label);
        log(whats[decision] + ": " + label, decision === "deny" ? "" : "good");
        previewPlan = null;
        var active = createTheLoop();
        active.tick().then(renderNow, renderNow);
    }

    function retry(rel) {
        state.retryRequested[rel] = true;
        saveState("your retry of " + rel);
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
        log("Preview: reading the folder and the project, changing nothing ...", "");
        modules.scanner.scan(config.watchedRoot, { config: config })
            .then(function (snapshot) {
                timings.scanMs = Date.now() - started;
                var indexStarted = Date.now();
                return host.index().then(function (project) {
                    timings.indexMs = Date.now() - indexStarted;
                    var planStarted = Date.now();
                    var plan = modules.planner.plan({
                        snapshot: snapshot, previous: null, project: project,
                        state: state, config: config, now: Date.now()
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
            })
            .catch(function (error) {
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

    /* Deliberate, and safe: losing this file costs nothing - every item is adopted where it is. */
    function forgetMemory() {
        try {
            var file = modules.state.statePath(config);
            if (fs.existsSync(file)) { fs.unlinkSync(file); }
            state = modules.state.emptyState(config.watchedRoot);
            if (loop) { loop.stop(); }
            loop = null;
            log("The mirror's memory has been cleared. It will re-adopt whatever the project already holds.", "warn");
            renderNow();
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
            log("Cannot load the engine through the junction: " + e.message, "bad");
            return;
        }

        /* `window.__binsyncConfig` is a testing seam: the panel's integration test points the mirror
           at a temp folder and a temp state directory. Premiere never sets it, so in the panel this
           is exactly config.defaults(). */
        config = modules.config.defaults(window.__binsyncConfig || null);
        var loaded = modules.state.load(config);
        state = loaded.state;
        loaded.notes.forEach(function (note) { log("state: " + note, ""); });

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
                    var devForget = document.getElementById("btnForget");
                    if (devForget) { devForget.onclick = forgetMemory; }

                    ready = true;
                    log("Watched folder: " + config.watchedRoot, "");
                    log("Ready. Start the mirror when the project you want is open - it only runs for a " +
                        "project saved inside the watched folder.", "good");
                    renderNow();
                })
                .catch(function (error) {
                    log("Startup failed: " + error.message, "bad");
                });
        });
    }

    window.addEventListener("DOMContentLoaded", startup);
})();
