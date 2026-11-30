/*
 * loop.js - the timer that keeps the project in step with the folder.
 *
 * Every dependency is injected, so the whole thing runs in the mock harness with fake time instead
 * of needing Premiere to test it. The rules it enforces, each one a consequence of a real failure
 * mode rather than a preference:
 *
 *   1. ONE cycle at a time. A slow import batch must never be lapped by the next tick - two
 *      concurrent cycles would both read the same state and both decide to import the same file.
 *   2. A WORK BUDGET per cycle: at most budgetActions actions, measured against budgetMs. Twenty
 *      imports blocked Premiere's UI for 1.9-3.1 s on a real project, so the chunk shrinks itself
 *      when a chunk turns out slow and grows back when the machine is keeping up.
 *   3. SAFE WORK runs on its own (config.autoApply, ADR 0007): imports, re-points after a rename,
 *      removals of unused items whose files were deleted, empty bin deletions. More than 10
 *      removals at once wait for one answer (questions.js).
 *   4. EVERY WATCH FOLDER, ONE CYCLE, ONE BUDGET. Each enabled folder is scanned and planned, the
 *      project is walked once, and the plans are merged (all bins first). The budget is shared, and
 *      the cycle after one that ran out inside a folder starts at the next folder, so one big folder
 *      cannot starve the others. A folder that cannot be read is skipped - nothing planned, its
 *      memory untouched - said once, and picked up again by itself when it is back.
 *   5. THE BINDING RULE every cycle, not once at startup: the mirror only runs when the open
 *      project has a watch folder in its sidecar. Switch to another project and it goes quiet
 *      (and drops its plan, because a plan is only valid for the project it was made against).
 *   6. MEMORY IS WRITTEN IMMEDIATELY, THE PROJECT ONLY WHEN IDLE. The memory file is the mirror's
 *      memory and costs one small write; project.save() is deferred until saveIdleMs after the last
 *      change, so a run of imports produces one save instead of one per batch.
 *   7. A CHANGE ON DISK STARTS A CYCLE, A TIMER BACKS IT UP (D18). Each readable folder gets a
 *      watcher (steps.watch); its "dirty" starts a cycle at once, or exactly one follow-up when a
 *      cycle is already running. Otherwise the loop looks again after settleMs while something is
 *      still settling, after watchFallbackPollMs while a folder's watcher is broken, and after
 *      safetyScanMs (60 s) when all is quiet. A broken watcher is said once and re-armed after a
 *      safety-scan interval.
 */
"use strict";

var questions = require("./questions");

/*
 * May this action run unattended?
 *
 * Three questions, in order, because they mean different things:
 *   1. Is the planner asking about this specific action? Then it waits, whatever its type.
 *   2. Have you already answered yes about this specific action? Then it runs, even though its
 *      type is normally held - otherwise approving a removal would do nothing at all.
 *   3. Otherwise the type decides: additive work runs, destructive work waits.
 */
function isAutomatic(action, autoApply) {
    if (action.needsApproval) { return false; }
    if (action.approved === true) { return true; }
    return autoApply[action.type] !== false;
}

/* Which planned actions may run unattended. A held action is not a failure - it is a question. */
function partitionActions(plan, config) {
    var autoApply = (config && config.autoApply) || {};
    var auto = [];
    var held = [];
    (plan && plan.actions ? plan.actions : []).forEach(function (action) {
        if (isAutomatic(action, autoApply)) { auto.push(action); } else { held.push(action); }
    });
    return { auto: auto, held: held };
}

function ownerKey(id) { return id === undefined || id === null ? "" : String(id); }

function binDepth(binPath) { return binPath ? String(binPath).split("/").length : 0; }

/*
 * Several folders' plans as one: what the panel shows and what the loop partitions.
 *
 *   - every folder's bins first, each bin once (two folders can need the same parent), parents
 *     before children across all folders; a shared bin remembers every folder that asked for it
 *   - then each folder's own actions, in sidecar order (the loop's cursor decides who goes first)
 *   - counts are summed, except bins to create, which counts distinct bins
 *   - with more than one folder, a warning says which folder it is about
 *
 * @param {Array<{folder: {id, label}, plan: object}>} entries
 */
function mergePlans(entries) {
    var list = entries || [];
    var merged = {
        actions: [], observations: [], conflicts: [], flagged: [], mismatched: [], warnings: [],
        stats: {}, folders: [], generatedAt: 0
    };
    var bins = {};
    var binOrder = [];
    var rest = [];

    list.forEach(function (entry) {
        var p = entry.plan || {};
        var id = entry.folder ? entry.folder.id : null;
        merged.folders.push({ id: id, label: entry.folder ? (entry.folder.label || id) : null, stats: p.stats || {} });
        (p.actions || []).forEach(function (action) {
            if (action.type !== "ensureBin") { rest.push(action); return; }
            if (!bins[action.binPath]) {
                var copy = {};
                Object.keys(action).forEach(function (k) { copy[k] = action[k]; });
                copy.folderIds = [];
                delete copy.folderId;
                bins[action.binPath] = copy;
                binOrder.push(action.binPath);
            }
            var owner = action.folderId !== undefined ? action.folderId : id;
            if (bins[action.binPath].folderIds.indexOf(owner) < 0) { bins[action.binPath].folderIds.push(owner); }
        });
        ["observations", "conflicts", "flagged", "mismatched"].forEach(function (key) {
            merged[key] = merged[key].concat(p[key] || []);
        });
        (p.warnings || []).forEach(function (warning) {
            merged.warnings.push(list.length > 1 && entry.folder ? (entry.folder.label || id) + ": " + warning : warning);
        });
        Object.keys(p.stats || {}).forEach(function (key) {
            if (typeof p.stats[key] === "number") { merged.stats[key] = (merged.stats[key] || 0) + p.stats[key]; }
        });
        merged.generatedAt = Math.max(merged.generatedAt, p.generatedAt || 0);
    });

    binOrder.sort(function (a, b) {
        var da = binDepth(a), db = binDepth(b);
        if (da !== db) { return da - db; }
        return a < b ? -1 : a > b ? 1 : 0;
    });
    merged.actions = binOrder.map(function (b) { return bins[b]; }).concat(rest);
    if (list.length) { merged.stats.binsToCreate = binOrder.length; }
    return merged;
}

/*
 * The one line a cycle sends to Premiere's Events panel (D17), or null when there is nothing worth
 * saying: "Bin Sync: 12 imported into SFX, 3 into Shoot, 1 re-pointed; 2 failed - see the panel".
 * Imports (an image sequence counts as one), re-points, removals and failures are news; bins and
 * colours are not.
 */
function notifyMessage(slice, results) {
    var perBin = {};
    var order = [];
    var failed = 0;
    var repointed = 0;
    var removed = 0;
    (slice || []).forEach(function (action, index) {
        var status = results && results[index] ? results[index].status : "unknown";
        /* D10: an item a sequence uses is kept, not failed; Activity already says "Kept …". */
        if (action.type === "remove" && status === "refuse" &&
            /used in a sequence/i.test(results[index].payload || "")) { return; }
        if (status === "fail" || status === "refuse" || status === "unknown") { failed++; return; }
        if (status !== "ok") { return; }
        if (action.type === "changePath") { repointed++; return; }
        if (action.type === "remove") { removed++; return; }
        if (action.type !== "import" && action.type !== "importSequence") { return; }
        var bin = action.binPath || "";
        if (perBin[bin] === undefined) { perBin[bin] = 0; order.push(bin); }
        perBin[bin]++;
    });
    var parts = order.map(function (bin, i) {
        return perBin[bin] + (i === 0 ? " imported into " : " into ") + (bin || "the project root");
    });
    if (repointed) { parts.push(repointed + " re-pointed"); }
    if (removed) { parts.push(removed + " removed from the project"); }
    var text = parts.join(", ");
    if (failed) { text += (text ? "; " : "") + failed + " failed - see the panel"; }
    return text ? "Bin Sync: " + text : null;
}

function countByStatus(results) {
    var counts = { ok: 0, skip: 0, refuse: 0, fail: 0, unknown: 0 };
    Object.keys(results || {}).forEach(function (key) {
        var status = results[key] && results[key].status ? results[key].status : "unknown";
        if (counts[status] === undefined) { counts.unknown++; } else { counts[status]++; }
    });
    return counts;
}

function createLoop(options) {
    var config = options.config;
    var steps = options.steps;
    var log = options.log || function () {};
    var onStatus = options.onStatus || function () {};
    var now = options.now || function () { return Date.now(); };
    var setTimer = options.setTimer || function (fn, ms) { return setTimeout(fn, ms); };
    var clearTimer = options.clearTimer || function (id) { clearTimeout(id); };

    var budget = config.loop || {};
    var budgetActions = budget.budgetActions || 20;
    var budgetMs = budget.budgetMs || 2000;
    var saveIdleMs = budget.saveIdleMs || 120000;
    var safetyScanMs = options.safetyScanMs || config.safetyScanMs || 60000;
    var recheckMs = config.settleMs || 3000;
    var pollMs = config.watchFallbackPollMs || 5000;

    var running = false;
    var busy = false;
    var timer = null;
    var previousSnapshots = {};          /* folder id -> the snapshot one scan earlier */
    var folderStates = {};               /* folder id -> "watching" | "offline" */
    var currentFolders = null;
    var cursor = 0;                      /* which folder's work comes first in the next slice */
    var lastProjectPath = null;
    var bound = null;                   /* tri-state: null = not asked yet */
    var dirtySince = null;              /* when the mirror last changed the open project */
    var lastSaveErrorAt = null;
    var chunkSize = budgetActions;
    var lastTick = null;                /* the cycle in flight, so Stop can wait for it */
    var cycling = false;                /* a timer-started cycle has not re-armed the timer yet */
    var followUp = false;               /* a change arrived during a cycle: run one more at once */
    var soon = false;                   /* the last cycle left something to look at again shortly */
    var watchers = {};                  /* folder key -> { handle, retry } or { failedAt } */

    var stats = {
        ticks: 0,
        skipped: 0,
        cycles: 0,
        applied: 0,
        failed: 0,
        saves: 0,
        lastTimings: null,
        lastCycleMs: null,
        lastApplied: 0,
        lastHeld: 0,
        lastError: null,
        lastWarning: null,
        lastAt: null,
        safetyScanMs: safetyScanMs,
        /* What started each cycle: the proof that a quiet project costs one scan a minute. */
        cyclesBy: { start: 0, change: 0, settle: 0, safety: 0, poll: 0, manual: 0 },
        chunkSize: chunkSize
    };

    var lastPlan = null;
    var lastPlanSignature = "";
    var lastStatus = null;

    function publish(extra) {
        var status = {
            running: running,
            busy: busy,
            bound: bound,
            folders: folderStatus(),
            dirty: dirtySince !== null,
            pendingSaveInMs: dirtySince === null ? null : Math.max(0, saveIdleMs - (now() - dirtySince)),
            stats: stats,
            plan: lastPlan ? {
                actions: lastPlan.plan.actions.length,
                auto: lastPlan.auto.length,
                held: lastPlan.held.length,
                stats: lastPlan.plan.stats,
                warnings: lastPlan.plan.warnings || [],
                conflicts: lastPlan.plan.conflicts,
                flagged: lastPlan.plan.flagged,
                timings: lastPlan.timings,
                snapshotAt: lastPlan.snapshot.scannedAt
            } : null
        };
        if (extra) { Object.keys(extra).forEach(function (key) { status[key] = extra[key]; }); }
        lastStatus = status;
        onStatus(status);
        return status;
    }

    function planSignature(plan) {
        var s = plan.stats;
        return [s.filesOnDisk, s.imports, s.refreshes, s.renames, s.removals, s.removalsDeferred,
                s.removalsBlocked, s.binsToCreate, s.conflicts, s.flagged, plan.actions.length].join("|");
    }

    /* Save-when-idle: only after real changes, only after quiet, never allowed to throw. */
    function saveIfIdle(at) {
        if (dirtySince === null || (at - dirtySince) < saveIdleMs) { return null; }
        var changedAt = dirtySince;
        return Promise.resolve()
            .then(function () { return steps.saveProject(); })
            .then(function () {
                stats.saves++;
                /* Only clear the flag this save was for: a change that landed while the save was in
                   flight has a later dirtySince, and clearing it would lose that save for good. */
                if (dirtySince === changedAt) { dirtySince = null; }
                lastSaveErrorAt = null;
                log("Project saved (quiet for " + Math.round(saveIdleMs / 1000) + "s after the last change).", "");
            }, function (error) {
                var message = error && error.message ? error.message : String(error);
                if (at - (lastSaveErrorAt || 0) > saveIdleMs) {
                    lastSaveErrorAt = at;
                    log("Could not save the project: " + message, "warn");
                }
            });
    }

    /*
     * Stopping is the one moment the mirror owes the project a save: it changed something, and the
     * idle timer that would have saved it never fires again. Two rules keep that honest - only ever
     * save a change this mirror made, and only to the project it was made in. Without the second
     * rule, stopping after switching projects would save a project the mirror never touched.
     */
    function flushSave() {
        if (dirtySince === null) { return null; }
        var changedAt = dirtySince;
        var changedProject = lastProjectPath;

        return Promise.resolve()
            .then(function () { return steps.checkBinding(); })
            .then(function (binding) {
                var projectPath = binding ? binding.projectPath : null;
                if (!binding || !binding.ok || projectPath !== changedProject) {
                    log("The mirror's changes to the project it changed are not saved. Open that project " +
                        "with the mirror running, or save it by hand.", "warn");
                    publish();
                    return null;
                }
                return Promise.resolve()
                    .then(function () { return steps.saveProject(); })
                    .then(function () {
                        stats.saves++;
                        if (dirtySince === changedAt) { dirtySince = null; }
                        lastSaveErrorAt = null;
                        log("Saved the project on Stop - it had changes the mirror made.", "");
                        /* The cycle that made the change already published; without this the panel
                           would go on saying "unsaved" until something else moved. */
                        publish();
                    });
            })
            .then(null, function (error) {
                var message = error && error.message ? error.message : String(error);
                log("Could not save the project on Stop: " + message + " - press Ctrl+S before closing.", "warn");
            });
    }

    /* stop() returns at once, so the panel does not freeze; the flush runs after it, and its promise
       is handed back for a caller that has to wait (Pause). */
    function safeFlush() {
        try {
            return flushSave();
        } catch (error) {
            log("Could not save the project on Stop: " + (error && error.message ? error.message : String(error)) +
                " - press Ctrl+S before closing.", "warn");
        }
    }

    /* ---------- several watch folders in one cycle ---------- */

    /* The binding names the folders in sidecar order. A binding without a list (the tests' single-
       folder harnesses) is one folder with no id. */
    function foldersOf(binding) {
        if (binding && binding.folders && binding.folders.length) { return binding.folders; }
        return [{ id: null, label: (binding && binding.folderLabel) || "", implicit: true }];
    }
    function keyOf(folder) { return folder && folder.id !== undefined && folder.id !== null ? String(folder.id) : ""; }
    function labelOf(folder) { return (folder && (folder.label || folder.id)) || "the watch folder"; }

    function isOffline(snapshot) {
        return (snapshot && snapshot.errors || []).some(function (error) { return /watched root/.test(String(error)); });
    }

    /* Said once when a folder goes offline and once when it comes back; never every cycle. */
    function noteFolderState(folder, snapshot) {
        var key = keyOf(folder);
        var wasOffline = folderStates[key] === "offline";
        var offline = isOffline(snapshot);
        folderStates[key] = offline ? "offline" : "watching";
        if (offline && !wasOffline) {
            var reason = (snapshot.errors || []).filter(function (e) { return /watched root/.test(String(e)); })[0] || "";
            log("Watch folder " + labelOf(folder) + " is offline (" + reason + ") - skipped; the others carry on.", "warn");
        } else if (!offline && wasOffline) {
            log("Watch folder " + labelOf(folder) + " is back - mirroring it again.", "good");
        }
        return offline;
    }

    /* Scan every folder, walk the project once, plan every folder that can be read. */
    function runFolders(list) {
        var timings = { scanMs: 0, indexMs: 0, planMs: 0 };
        var scanned = [];
        currentFolders = list;
        var scanStart = now();
        var chain = Promise.resolve();
        list.forEach(function (folder) {
            chain = chain.then(function () {
                return steps.scan(folder).then(function (snapshot) {
                    scanned.push({ folder: folder, snapshot: snapshot, offline: noteFolderState(folder, snapshot) });
                });
            });
        });
        return chain.then(function () {
            timings.scanMs = now() - scanStart;
            var indexStart = now();
            return steps.index().then(function (project) {
                timings.indexMs = now() - indexStart;
                var planStart = now();
                var entries = [];
                scanned.forEach(function (s) {
                    /* Nothing is planned against an unreadable folder, and its memory is left alone:
                       every one of its files would look deleted. */
                    if (s.offline) { return; }
                    var key = keyOf(s.folder);
                    var folderPlan = steps.plan({
                        snapshot: s.snapshot,
                        previous: previousSnapshots[key] || null,
                        project: project,
                        folder: s.folder
                    });
                    previousSnapshots[key] = s.snapshot;
                    entries.push({ folder: s.folder, snapshot: s.snapshot, plan: folderPlan });
                });
                timings.planMs = now() - planStart;
                /* D11: more than 10 removals across the whole project are held as one question. */
                var mass = questions.massRemoval(mergePlans(entries));
                mass.plan.massRemoval = mass.question;
                return {
                    entries: entries,
                    plan: mass.plan,
                    snapshot: entries.length ? entries[0].snapshot : { scannedAt: now(), files: {} },
                    project: project,
                    timings: timings
                };
            });
        });
    }

    function belongsTo(action, folder) {
        if (folder && folder.implicit) { return true; }               /* the only folder there is */
        var key = keyOf(folder);
        if (action.folderIds) {
            return action.folderIds.some(function (id) { return ownerKey(id) === key; });
        }
        return ownerKey(action.folderId) === key;
    }

    /*
     * This cycle's share of the automatic work. Bins first (every folder's, parents before children),
     * then the folders' own work starting at the cursor. When the budget runs out inside a folder, the
     * next cycle starts at the folder after it - so a 500-file folder cannot starve a 1-file one.
     */
    function takeSlice(auto, entries) {
        var bins = auto.filter(function (a) { return a.type === "ensureBin"; });
        var rest = auto.filter(function (a) { return a.type !== "ensureBin"; });
        var order = [];
        var n = entries.length;
        for (var i = 0; i < n; i++) { order.push(entries[(cursor + i) % n]); }
        var ordered = bins.slice();
        order.forEach(function (entry) {
            rest.forEach(function (a) { if (belongsTo(a, entry.folder)) { ordered.push(a); } });
        });
        /* Anything no folder claims (should not happen) still runs, last. */
        rest.forEach(function (a) { if (ordered.indexOf(a) < 0) { ordered.push(a); } });

        var slice = ordered.slice(0, chunkSize);
        if (ordered.length > slice.length && n > 1) {
            var last = slice[slice.length - 1];
            var at = -1;
            for (var j = 0; j < n; j++) { if (last && belongsTo(last, entries[j].folder)) { at = j; } }
            cursor = at >= 0 ? (at + 1) % n : cursor;
        } else {
            cursor = 0;
        }
        return slice;
    }

    /* Each folder's memory hears about its own actions only, with its own results re-numbered. */
    function rememberEach(entries, slice, results) {
        var total = { changed: 0, failed: 0 };
        entries.forEach(function (entry) {
            var mine = [];
            var mineResults = {};
            slice.forEach(function (action, index) {
                if (!belongsTo(action, entry.folder)) { return; }
                if (results[index] !== undefined) { mineResults[mine.length] = results[index]; }
                mine.push(action);
            });
            var outcome = steps.remember(entry.plan, mine, mineResults, entry.snapshot, entry.folder) || { changed: 0, failed: 0 };
            total.changed += outcome.changed || 0;
            total.failed += outcome.failed || 0;
        });
        return total;
    }

    /* An image sequence is one clip, so it counts as one file being added. */
    function countImports(actions) {
        return actions.filter(function (a) { return a.type === "import" || a.type === "importSequence"; }).length;
    }

    function folderStatus() {
        return (currentFolders || []).map(function (folder) {
            return { id: folder.id, label: labelOf(folder), state: folderStates[keyOf(folder)] || "watching" };
        });
    }

    function tick() {
        if (busy) {
            stats.skipped++;
            /* Asked for while a cycle runs (a folder just added, an answer): not lost, one more
               cycle runs straight after this one. */
            if (running) { followUp = true; }
            return Promise.resolve({ skipped: true });
        }
        busy = true;
        soon = false;
        stats.ticks++;
        stats.lastAt = now();
        var cycleStart = now();

        return steps.checkBinding()
            .then(function (binding) {
                var projectPath = binding ? binding.projectPath : null;
                if (projectPath !== lastProjectPath) {
                    /* A different project: any plan or save timer belongs to the old one. */
                    lastPlan = null;
                    dirtySince = null;
                    lastProjectPath = projectPath;
                    previousSnapshots = {};
                    folderStates = {};
                    cursor = 0;
                }
                var isBound = !!(binding && binding.ok);
                if (bound !== isBound) {
                    bound = isBound;
                    if (isBound) {
                        log("Mirror running: watching " + ((binding && binding.folderLabel) || "the project's watch folder") + ".", "good");
                    } else {
                        log("Mirror paused: " + (binding && binding.reason ? binding.reason : "no project"), "warn");
                    }
                }
                if (!isBound) {
                    return { idle: true };
                }

                return runFolders(foldersOf(binding));
            })
            .then(function (cycle) {
                if (!cycle || cycle.idle) { return cycle; }

                var plan = cycle.plan;
                var parts = partitionActions(plan, config);
                lastPlan = {
                    plan: plan,
                    auto: parts.auto,
                    held: parts.held,
                    timings: cycle.timings,
                    snapshot: cycle.snapshot,
                    project: cycle.project,
                    at: now()
                };

                var signature = planSignature(plan);
                if (signature !== lastPlanSignature) {
                    lastPlanSignature = signature;
                    if (plan.actions.length) {
                        log("Plan: " + plan.actions.length + " action(s) - " + parts.auto.length +
                            " automatic, " + parts.held.length + " waiting for you" +
                            (plan.stats.filesOnDisk ? " · " + plan.stats.filesOnDisk + " files on disk" : ""), "");
                    }
                }
                (plan.warnings || []).forEach(function (warning) {
                    if (warning !== stats.lastWarning) {
                        stats.lastWarning = warning;
                        log("Hold on: " + warning, "warn");
                    }
                });

                stats.lastHeld = parts.held.length;
                stats.lastApplied = 0;
                var waiting = (plan.stats.unsettled || 0) > 0 || (plan.stats.sequencesWaiting || 0) > 0;
                soon = waiting;

                /* remember() runs for EVERY readable folder on EVERY cycle, even one with nothing to
                   apply: it is where the absence bookkeeping lives, and a missing file has to be
                   noticed on quiet cycles too, or its grace window never opens in a project that is
                   otherwise finished. */
                if (!parts.auto.length) {
                    var quiet = rememberEach(cycle.entries, [], {});
                    if (quiet.changed > 0) { dirtySince = now(); }
                    return { cycle: cycle, parts: parts, applied: 0 };
                }

                var slice = takeSlice(parts.auto, cycle.entries);
                soon = waiting || parts.auto.length > slice.length;
                /* The panel says "Adding N files…" from this: every import still to run, published
                   once before the chunk goes in, and what is left over afterwards. */
                var toAdd = countImports(parts.auto);
                var leftToAdd = toAdd - countImports(slice);
                if (toAdd > 0) { publish({ adding: toAdd }); }
                var applyStart = now();
                return steps.apply(slice).then(function (results) {
                    var applyMs = now() - applyStart;
                    var counts = countByStatus(results);
                    var remembered = rememberEach(cycle.entries, slice, results || {});

                    stats.applied += slice.length;
                    stats.failed += remembered.failed || 0;
                    stats.lastApplied = slice.length;
                    cycle.timings.applyMs = applyMs;

                    Object.keys(results || {}).forEach(function (key) {
                        var result = results[key];
                        if (result.status === "ok" || result.status === "skip") { return; }
                        /* The message alone ("imported but no project item points at that path") does
                           not say which file, which is the only thing that makes it fixable. */
                        var subject = slice[Number(key)] || {};
                        var what = subject.rel || subject.binPath || subject.type || "";
                        log("  " + (subject.type || result.verb) + " " + what + " -> " + result.status +
                            ": " + result.payload, result.status === "refuse" ? "warn" : "bad");
                    });

                    var message = notifyMessage(slice, results || {});
                    if (message) { log(message, ""); }
                    if (message && steps.notify) {
                        /* A line in the Events panel is a courtesy: it can never fail the cycle. */
                        try {
                            Promise.resolve(steps.notify(message)).then(null, function () {});
                        } catch (e) { /* ignored */ }
                    }

                    if (remembered.changed > 0) {
                        dirtySince = now();
                        try {
                            Promise.resolve(steps.saveState()).then(null, function (error) {
                                log("Could not write the state file: " +
                                    (error && error.message ? error.message : String(error)), "warn");
                            });
                        } catch (e) {
                            log("Could not write the state file: " + e.message, "warn");
                        }
                    }

                    /* Self-tuning: a chunk that overran the budget halves, a quick one grows back. */
                    if (applyMs > budgetMs && chunkSize > 5) {
                        chunkSize = Math.max(5, Math.floor(chunkSize / 2));
                    } else if (applyMs < budgetMs / 2 && chunkSize < budgetActions) {
                        chunkSize = Math.min(budgetActions, chunkSize * 2);
                    }
                    stats.chunkSize = chunkSize;

                    return { cycle: cycle, parts: parts, applied: slice.length, counts: counts, applyMs: applyMs,
                             adding: leftToAdd };
                });
            })
            .then(function (outcome) {
                var saving = saveIfIdle(now());
                if (!saving) { return outcome; }
                return saving.then(function () { return outcome; });
            })
            .then(function (outcome) {
                stats.cycles++;
                stats.lastCycleMs = now() - cycleStart;
                stats.lastTimings = outcome && outcome.cycle ? outcome.cycle.timings : null;
                stats.lastError = null;
                return { outcome: outcome };
            }, function (error) {
                stats.lastError = error && error.message ? error.message : String(error);
                log("Cycle failed: " + stats.lastError, "bad");
                return { error: stats.lastError };
            })
            .then(function (result) {
                /* busy clears before the status is published, or every listener is told about a loop
                   that looks permanently busy - which is what the first version of this did. */
                busy = false;
                syncWatchers();
                if (result.error) { return publish({ error: result.error }); }
                return publish({ outcome: { applied: (result.outcome && result.outcome.applied) || 0 },
                                 adding: (result.outcome && result.outcome.adding) || 0 });
            });
    }

    /* ---------- when to look again (rule 7) ---------- */

    function anyWatcherFailed() {
        return Object.keys(watchers).some(function (key) { return watchers[key].failedAt !== undefined; });
    }

    function nextDelay() {
        if (followUp) { followUp = false; return { ms: 0, reason: "change" }; }
        var next = { ms: safetyScanMs, reason: "safety" };
        if (soon && recheckMs < next.ms) { next = { ms: recheckMs, reason: "settle" }; }
        if (anyWatcherFailed() && pollMs < next.ms) { next = { ms: pollMs, reason: "poll" }; }
        return next;
    }

    function arm(delay, reason) {
        if (!running) { return; }
        if (timer) { clearTimer(timer); }
        timer = setTimer(function () {
            timer = null;
            cycling = true;
            stats.cyclesBy[reason] = (stats.cyclesBy[reason] || 0) + 1;
            lastTick = tick();
            lastTick.then(function () {
                cycling = false;
                var next = nextDelay();
                arm(next.ms, next.reason);
            });
        }, delay);
    }

    /* A watcher's "dirty": now, or once more straight after the cycle that is running. */
    function requestCycle(folder) {
        if (!running) { return; }
        if (busy || cycling) { followUp = true; return; }
        log("Change in " + labelOf(folder) + " - looking now.", "");
        arm(0, "change");
    }

    function closeWatcher(key) {
        var entry = watchers[key];
        delete watchers[key];
        if (entry && entry.handle) {
            try { entry.handle.close(); } catch (e) { /* already gone */ }
        }
    }

    function watcherFailed(key, folder, error) {
        var entry = watchers[key];
        if (entry && entry.handle) {
            try { entry.handle.close(); } catch (e) { /* already gone */ }
        }
        watchers[key] = { failedAt: now() };
        if (!(entry && entry.retry)) {
            log("Watch folder " + labelOf(folder) + ": change notifications stopped (" +
                (error && error.message ? error.message : String(error)) + ") - checking it every " +
                Math.round(pollMs / 1000) + "s instead.", "warn");
        }
        if (running && !busy && !cycling) { arm(pollMs, "poll"); }
    }

    function armWatcher(key, folder) {
        var previous = watchers[key];
        var entry = { handle: null, label: labelOf(folder), retry: !!(previous && previous.failedAt !== undefined) };
        watchers[key] = entry;
        try {
            entry.handle = steps.watch(folder, {
                onDirty: function () { requestCycle(folder); },
                onError: function (error) { if (watchers[key] === entry) { watcherFailed(key, folder, error); } }
            });
        } catch (error) {
            watcherFailed(key, folder, error);
            return;
        }
        if (entry.retry) {
            entry.retry = false;
            log("Watch folder " + labelOf(folder) + ": change notifications are back.", "good");
        }
    }

    /* One watcher per readable folder while the mirror runs; none for anything else. */
    function syncWatchers() {
        if (!steps.watch) { return; }
        var wanted = {};
        if (running && bound) {
            (currentFolders || []).forEach(function (folder) {
                var key = keyOf(folder);
                if (folderStates[key] !== "offline") { wanted[key] = folder; }
            });
        }
        Object.keys(watchers).forEach(function (key) { if (!wanted[key]) { closeWatcher(key); } });
        Object.keys(wanted).forEach(function (key) {
            var entry = watchers[key];
            /* Same folder id, new place (re-pointed): watch the new place. */
            if (entry && entry.handle && entry.label !== labelOf(wanted[key])) { closeWatcher(key); entry = null; }
            if (entry && entry.handle) { return; }
            if (entry && now() - entry.failedAt < safetyScanMs) { return; }
            armWatcher(key, wanted[key]);
        });
    }

    function start() {
        if (running) { return; }
        running = true;
        log("Mirror started: it reacts to changes in the watch folders, with a full check every " +
            Math.round(safetyScanMs / 1000) + "s.", "good");
        arm(0, "start");
    }

    /* Returns when the save on stop (if any) is done, so a caller can wait for it. */
    function stop() {
        if (!running) { return Promise.resolve(); }
        running = false;
        followUp = false;
        if (timer) { clearTimer(timer); timer = null; }
        syncWatchers();
        log("Mirror stopped.", "");
        /* A tick may still be in flight, and it can still mark the project dirty: let it settle. */
        var flushed = (lastTick || Promise.resolve()).then(safeFlush, safeFlush);
        publish();
        return flushed;
    }

    /* One manual cycle, whether or not the timer is running. Used by "Scan now", by answers and by
       tests. While running, it re-arms the timer the way a timed cycle does, so work it left over
       carries on after settleMs instead of waiting for the next safety scan. */
    function once() {
        stats.cyclesBy.manual++;
        lastTick = tick();
        lastTick.then(function (result) {
            if (!running || cycling || (result && result.skipped)) { return; }
            var next = nextDelay();
            arm(next.ms, next.reason);
        });
        return lastTick;
    }

    function setSafetyScanMs(ms) {
        var next = Math.max(1000, ms || safetyScanMs);
        if (next === safetyScanMs) { return safetyScanMs; }
        safetyScanMs = next;
        stats.safetyScanMs = safetyScanMs;
        if (running && timer && !cycling) { var next = nextDelay(); arm(next.ms, next.reason); }
        return safetyScanMs;
    }

    return {
        start: start,
        stop: stop,
        tick: once,
        setSafetyScanMs: setSafetyScanMs,
        isRunning: function () { return running; },
        stats: stats,
        getPlan: function () { return lastPlan; },
        getStatus: function () { return lastStatus; }
    };
}

module.exports = {
    createLoop: createLoop,
    partitionActions: partitionActions,
    mergePlans: mergePlans,
    notifyMessage: notifyMessage,
    countByStatus: countByStatus
};
