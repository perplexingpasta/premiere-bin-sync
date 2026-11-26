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
 *   3. ONLY ADDITIVE WORK runs on its own (config.autoApply). Removals, re-points after a rename and
 *      bin deletions go to the panel's approval list and wait for a human. The dangerous
 *      ExtendScript paths have never run in a real project, so nothing dangerous runs unattended.
 *   4. THE BINDING RULE every cycle, not once at startup: the mirror only runs when the open
 *      project has a watch folder in its sidecar. Switch to another project and it goes quiet
 *      (and drops its plan, because a plan is only valid for the project it was made against).
 *   5. MEMORY IS WRITTEN IMMEDIATELY, THE PROJECT ONLY WHEN IDLE. The memory file is the mirror's
 *      memory and costs one small write; project.save() is deferred until saveIdleMs after the last
 *      change, so a run of imports produces one save instead of one per batch.
 */
"use strict";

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
    var intervalMs = options.intervalMs || config.scanIntervalMs || 3000;

    var running = false;
    var busy = false;
    var timer = null;
    var previousSnapshot = null;
    var lastProjectPath = null;
    var bound = null;                   /* tri-state: null = not asked yet */
    var dirtySince = null;              /* when the mirror last changed the open project */
    var lastSaveErrorAt = null;
    var chunkSize = budgetActions;
    var lastTick = null;                /* the cycle in flight, so Stop can wait for it */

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
        intervalMs: intervalMs,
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

    /* stop() is synchronous and the panel must not freeze, so the flush is fire-and-forget. */
    function safeFlush() {
        try {
            flushSave();
        } catch (error) {
            log("Could not save the project on Stop: " + (error && error.message ? error.message : String(error)) +
                " - press Ctrl+S before closing.", "warn");
        }
    }

    function tick() {
        if (busy) {
            stats.skipped++;
            return Promise.resolve({ skipped: true });
        }
        busy = true;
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

                var timings = { scanMs: 0, indexMs: 0, planMs: 0 };
                var scanStart = now();
                return steps.scan().then(function (snapshot) {
                    timings.scanMs = now() - scanStart;
                    var indexStart = now();
                    return steps.index().then(function (project) {
                        timings.indexMs = now() - indexStart;
                        var planStart = now();
                        var plan = steps.plan({
                            snapshot: snapshot,
                            previous: previousSnapshot,
                            project: project
                        });
                        timings.planMs = now() - planStart;
                        previousSnapshot = snapshot;
                        return { snapshot: snapshot, project: project, plan: plan, timings: timings };
                    });
                });
            })
            .then(function (cycle) {
                if (!cycle || cycle.idle) { return cycle; }

                var parts = partitionActions(cycle.plan, config);
                var plan = cycle.plan;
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

                /* remember() runs on EVERY cycle, even one with nothing to apply: it is where the
                   absence bookkeeping lives, and a missing file has to be noticed on quiet cycles
                   too, or its grace window never opens in a project that is otherwise finished. */
                if (!parts.auto.length) {
                    var recorded = steps.remember(plan, [], {}, cycle.snapshot) || { changed: 0, failed: 0 };
                    if (recorded.changed > 0) { dirtySince = now(); }
                    return { cycle: cycle, parts: parts, applied: 0 };
                }

                var slice = parts.auto.slice(0, chunkSize);
                var applyStart = now();
                return steps.apply(slice).then(function (results) {                    var applyMs = now() - applyStart;
                    var counts = countByStatus(results);
                    var remembered = steps.remember(plan, slice, results, cycle.snapshot) || { changed: 0, failed: 0 };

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

                    return { cycle: cycle, parts: parts, applied: slice.length, counts: counts, applyMs: applyMs };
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
                if (result.error) { return publish({ error: result.error }); }
                return publish({ outcome: { applied: (result.outcome && result.outcome.applied) || 0 } });
            });
    }

    function arm(delay) {
        if (!running) { return; }
        timer = setTimer(function () {
            lastTick = tick();
            lastTick.then(function () { arm(intervalMs); });
        }, delay);
    }

    function start() {
        if (running) { return; }
        running = true;
        log("Mirror started (every " + Math.round(intervalMs / 1000) + "s).", "good");
        arm(0);
    }

    function stop() {
        if (!running) { return; }
        running = false;
        if (timer) { clearTimer(timer); timer = null; }
        log("Mirror stopped.", "");
        /* A tick may still be in flight, and it can still mark the project dirty: let it settle. */
        (lastTick || Promise.resolve()).then(safeFlush, safeFlush);
        publish();
    }

    /* One manual cycle, whether or not the timer is running. Used by "Scan now" and by tests. */
    function once() { lastTick = tick(); return lastTick; }

    function setIntervalMs(ms) {
        var next = Math.max(1000, ms || intervalMs);
        if (next === intervalMs) { return intervalMs; }
        intervalMs = next;
        stats.intervalMs = intervalMs;
        if (running && timer) {
            clearTimer(timer);
            timer = null;
            arm(intervalMs);
        }
        return intervalMs;
    }

    return {
        start: start,
        stop: stop,
        tick: once,
        setIntervalMs: setIntervalMs,
        isRunning: function () { return running; },
        stats: stats,
        getPlan: function () { return lastPlan; },
        getStatus: function () { return lastStatus; }
    };
}

module.exports = {
    createLoop: createLoop,
    partitionActions: partitionActions,
    countByStatus: countByStatus
};
