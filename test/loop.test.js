/*
 * loop - the timer, without Premiere and without real time.
 *
 * The loop is where a mistake becomes unattended: it decides what runs by itself, how much it does
 * per tick, how often it revisits a question, and when Premiere may be disturbed by a save. Every
 * rule it enforces is tested here with injected steps and a fake clock, so the expensive cases (a
 * slow import batch, a drive that goes quiet, a save that fails) are cheap to reproduce.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");

var loopModule = require("../extension/engine/loop");
var configModule = require("../extension/engine/config");

function action(type, extra) {
    var base = { type: type, rel: type + ".mp4" };
    if (extra) { Object.keys(extra).forEach(function (key) { base[key] = extra[key]; }); }
    return base;
}

function planOf(actions, stats) {
    var merged = { filesOnDisk: 1 };
    if (stats) { Object.keys(stats).forEach(function (key) { merged[key] = stats[key]; }); }
    return {
        actions: actions,
        observations: [],
        conflicts: [],
        flagged: [],
        warnings: [],
        stats: merged,
        generatedAt: 0
    };
}

function someImports(count) {
    var list = [];
    for (var i = 0; i < count; i++) { list.push(action("import", { rel: "f" + i + ".mp4" })); }
    return list;
}

function harness(options) {
    var opts = options || {};
    var clock = {
        t: 1700000000000,
        now: function () { return this.t; },
        advance: function (ms) { this.t += ms; return this.t; }
    };

    var calls = {
        scan: 0, index: 0, plan: 0, bindings: 0, remember: 0,
        apply: [], saveState: 0, saveProject: 0, timer: null
    };
    var logs = [];
    var queue = (opts.plans || []).slice();
    var binding = opts.binding || { ok: true, projectPath: "C:\\ads\\p.prproj" };
    var applyMs = opts.applyMs || 0;
    var saveProjectFails = !!opts.saveProjectFails;
    var saveProjectGate = opts.saveProjectGate || null;
    var indexFailures = opts.indexFailures || 0;

    var config = configModule.defaults({
        loop: {
            budgetActions: opts.budgetActions || 20,
            budgetMs: opts.budgetMs === undefined ? 2000 : opts.budgetMs,
            saveIdleMs: opts.saveIdleMs || 120000
        }
    });

    var loop = loopModule.createLoop({
        config: config,
        safetyScanMs: opts.safetyScanMs || 3000,
        now: function () { return clock.now(); },
        log: function (line, kind) { logs.push({ line: line, kind: kind }); },
        setTimer: function (fn, ms) { calls.timer = { fn: fn, ms: ms }; return calls.timer; },
        clearTimer: function () { calls.timer = null; },
        steps: {
            checkBinding: function () {
                calls.bindings++;
                return Promise.resolve(typeof binding === "function" ? binding() : binding);
            },
            scan: function () {
                calls.scan++;
                return Promise.resolve({
                    root: "C:\\ads", scannedAt: clock.now(),
                    files: { "a.mp4": { size: 1, mtimeMs: 1 } },
                    skipped: { folders: 0, files: 0 }, errors: opts.scanErrors ? opts.scanErrors() : []
                });
            },
            index: function () {
                calls.index++;
                if (indexFailures > 0) { indexFailures--; return Promise.reject(new Error("bridge died")); }
                return Promise.resolve({ items: [], bins: [] });
            },
            plan: function (input) {
                calls.plan++;
                calls.lastPlanInput = input;
                var next = queue.shift();
                return next || planOf([]);
            },
            apply: function (actions) {
                calls.apply.push(actions.map(function (a) { return a.type + ":" + (a.rel || a.binPath); }));
                if (applyMs) { clock.advance(applyMs); }
                var results = {};
                actions.forEach(function (a, i) {
                    results[i] = { status: opts.applyStatus || "ok", payload: "payload", verb: a.type };
                });
                if (opts.applyGate) { return opts.applyGate().then(function () { return results; }); }
                return Promise.resolve(results);
            },
            remember: function (plan, actions, results, snapshot) {
                calls.remember++;
                calls.lastRemembered = actions.length;
                calls.lastSnapshotSeen = snapshot;
                return { changed: actions.length, failed: 0 };
            },
            saveState: function () { calls.saveState++; },
            notify: function (message) { (calls.notify = calls.notify || []).push(message); },
            saveProject: function () {
                calls.saveProject++;
                if (saveProjectFails) { return Promise.reject(new Error("premiere said no")); }
                if (saveProjectGate) { return saveProjectGate; }        /* held open by the test */
                return Promise.resolve();
            },
            watch: opts.watch
        }
    });

    return {
        loop: loop,
        clock: clock,
        calls: calls,
        logs: logs,
        config: config,
        setBinding: function (next) { binding = next; },
        setApplyMs: function (ms) { applyMs = ms; },
        planInputs: function () { return calls.lastPlanInput; },
        logLines: function (pattern) { return logs.filter(function (l) { return pattern.test(l.line); }); }
    };
}

/* ---------- one cycle at a time ---------- */

test("a slow cycle is never lapped by the next tick", async function () {
    var h = harness({ applyMs: 5000, plans: [planOf([action("import"), action("import")])] });

    var first = h.loop.tick();
    var second = await h.loop.tick();                    /* fires while the first is still working */

    assert.deepEqual(second, { skipped: true });
    await first;
    assert.equal(h.calls.apply.length, 1, "the imports ran once, not twice");
    assert.equal(h.loop.stats.skipped, 1);
    assert.equal(h.loop.getStatus().busy, false, "and the loop is free again afterwards");
});

/* Found in simple redesign phase 2: adding a folder while the home folder's check was running asked
   for a tick, which was skipped, so the new folder waited for the next full check. */
test("a tick asked for during a running cycle is not lost: one more cycle runs straight after", async function () {
    var release;
    var gate = new Promise(function (resolve) { release = resolve; });
    var h = harness({ safetyScanMs: 60000, plans: [planOf([action("import")])],
                      applyGate: function () { return gate; } });
    h.loop.start();
    var timed = h.calls.timer;
    timed.fn();                                          /* the timed cycle starts, and waits in apply */
    await new Promise(function (resolve) { setImmediate(resolve); });
    var asked = await h.loop.tick();
    assert.deepEqual(asked, { skipped: true });

    release();
    await new Promise(function (resolve) { setTimeout(resolve, 20); });
    assert.equal(h.calls.timer.ms, 0, "the next cycle is armed at once, not after the full check: " + h.calls.timer.ms);
    h.loop.stop();
});

test("a step that throws is reported and does not wedge the loop", async function () {
    var h = harness({ plans: [planOf([action("import")])], indexFailures: 1 });

    await h.loop.tick();
    assert.match(h.loop.stats.lastError, /bridge died/);
    assert.equal(h.loop.getStatus().busy, false, "a failed cycle must not leave the loop busy forever");

    await h.loop.tick();
    assert.equal(h.calls.apply.length, 1, "the next tick runs normally");
    assert.equal(h.loop.stats.lastError, null);
});

/* ---------- the work budget ---------- */

test("a tick applies at most the work budget", async function () {
    var h = harness({
        budgetActions: 20,
        plans: [planOf(someImports(30)), planOf(someImports(30))]
    });

    await h.loop.tick();
    assert.equal(h.calls.apply[0].length, 20);
    assert.equal(h.loop.stats.lastApplied, 20);

    await h.loop.tick();
    assert.equal(h.calls.apply[1].length, 20, "the next tick applies more, from a fresh plan");

    h.calls.apply.forEach(function (batch) {
        assert.ok(batch.length <= 20, "no batch may exceed the budget: " + batch.length);
    });
});

test("a slow chunk halves itself, and grows back when the machine keeps up", async function () {
    var h = harness({
        budgetActions: 20,
        budgetMs: 200,
        applyMs: 500,                                        /* overruns the 200ms budget */
        plans: [planOf(someImports(30)), planOf(someImports(30)), planOf(someImports(30)),
                planOf(someImports(30)), planOf(someImports(30))]
    });

    await h.loop.tick();
    assert.equal(h.calls.apply[0].length, 20);
    assert.equal(h.loop.stats.chunkSize, 10, "a 500ms chunk against a 200ms budget halves the next one");

    await h.loop.tick();
    assert.equal(h.calls.apply[1].length, 10);
    assert.equal(h.loop.stats.chunkSize, 5, "still over budget, still halving (with a floor of 5)");

    h.setApplyMs(10);                                        /* comfortable again */
    await h.loop.tick();
    assert.equal(h.calls.apply[2].length, 5);
    assert.equal(h.loop.stats.chunkSize, 10, "a fast chunk doubles the next one");

    await h.loop.tick();
    assert.equal(h.calls.apply[3].length, 10);
    assert.equal(h.loop.stats.chunkSize, 20);

    await h.loop.tick();
    assert.equal(h.calls.apply[4].length, 20, "and it stops growing at the configured cap");
});

/* ---------- trust: what runs by itself and what waits ---------- */

/* Rewrites "additive work runs; a question waits; an approved answer runs": removals, re-points and
   empty bin deletions run by themselves now (ADR 0007); only an action held as a question waits. */
test("safe work runs by itself, bin deletions included; an action held as a question waits", async function () {
    var h = harness({
        plans: [planOf([
            action("ensureBin", { rel: undefined, binPath: "b-rolls" }),
            action("import"),
            action("refresh"),
            action("remove", { needsApproval: true }),
            action("changePath", { needsApproval: true }),
            action("removeBin", { rel: undefined, binPath: "b-rolls" }),
            action("remove", { rel: "approved.mp4", approved: true }),
            action("removeBin", { rel: undefined, binPath: "old", approved: true })
        ])]
    });

    await h.loop.tick();

    assert.deepEqual(h.calls.apply[0], [
        "ensureBin:b-rolls",
        "import:import.mp4",
        "refresh:refresh.mp4",
        "removeBin:b-rolls",
        "remove:approved.mp4",
        "removeBin:old"
    ], "everything not held runs");
    assert.equal(h.loop.stats.lastHeld, 2, "the two actions held as questions stay back");
    assert.equal(h.loop.getPlan().held.length, 2);
});

test("the state file is written on a changing tick and never on a quiet one", async function () {
    var h = harness({ plans: [planOf([action("import")]), planOf([]), planOf([])] });

    await h.loop.tick();
    assert.equal(h.calls.saveState, 1, "the mirror's memory is written straight away");

    await h.loop.tick();
    await h.loop.tick();
    assert.equal(h.calls.saveState, 1, "nothing changed, so nothing to write");
});

/* ---------- the binding rule, re-checked every cycle ---------- */

test("outside the watched folder nothing is scanned or applied, and the reason is logged once", async function () {
    var h = harness({ binding: { ok: false, reason: "project is outside the watched folder" } });

    await h.loop.tick();
    await h.loop.tick();

    assert.equal(h.calls.scan, 0);
    assert.equal(h.calls.apply.length, 0);
    assert.equal(h.logLines(/Mirror paused/).length, 1, "a reason is not repeated every three seconds");
});

test("switching to another project drops the plan and the pending save", async function () {
    var h = harness({ plans: [planOf([action("import")])], saveIdleMs: 60000 });

    await h.loop.tick();
    assert.ok(h.loop.getPlan());
    assert.equal(h.loop.getStatus().dirty, true, "there is unsaved work in the open project");

    h.setBinding({ ok: true, projectPath: "C:\\ads\\other.prproj" });
    await h.loop.tick();

    assert.equal(h.loop.getStatus().dirty, false, "the old project's save timer went with the old project");
});

/* ---------- saving the project ---------- */

test("the project is saved only after the work stops", async function () {
    var h = harness({
        saveIdleMs: 60000,
        plans: [planOf([action("import")]), planOf([]), planOf([])]
    });

    await h.loop.tick();
    assert.equal(h.calls.saveProject, 0, "Premiere is not touched while work is happening");

    h.clock.advance(30000);
    await h.loop.tick();
    assert.equal(h.calls.saveProject, 0, "thirty seconds of quiet is not enough");

    h.clock.advance(31000);
    await h.loop.tick();
    assert.equal(h.calls.saveProject, 1, "quiet long enough: one save");
    assert.equal(h.loop.getStatus().dirty, false);

    h.clock.advance(600000);
    await h.loop.tick();
    assert.equal(h.calls.saveProject, 1, "and never again while nothing changes");
});

test("a failing save is reported and retried quietly, not every few seconds", async function () {
    var h = harness({
        saveIdleMs: 60000,
        saveProjectFails: true,
        plans: [planOf([action("import")]), planOf([]), planOf([]), planOf([])]
    });

    await h.loop.tick();
    h.clock.advance(61000);
    await h.loop.tick();
    assert.equal(h.calls.saveProject, 1);
    assert.equal(h.logLines(/Could not save/).length, 1, "you hear about it once");

    h.clock.advance(3000);
    await h.loop.tick();
    assert.equal(h.calls.saveProject, 2, "it keeps trying - unsaved work is not forgotten");
    assert.equal(h.logLines(/Could not save/).length, 1, "without complaining again immediately");

    h.clock.advance(60000);
    await h.loop.tick();
    assert.equal(h.logLines(/Could not save/).length, 2, "and repeats the warning once per idle window");
});

/* ---------- stopping: the last chance to save ---------- */

/* The flush is fired and not awaited, so let the promise chain drain before asserting. */
function drain() { return new Promise(function (resolve) { setTimeout(resolve, 0); }); }

function deferred() {
    var box = {};
    box.promise = new Promise(function (resolve, reject) { box.resolve = resolve; box.reject = reject; });
    return box;
}

test("stopping right after a change saves it, instead of leaving the work unsaved", async function () {
    var h = harness({ plans: [planOf([action("import")])] });
    h.loop.start();
    await h.loop.tick();
    assert.equal(h.loop.getStatus().dirty, true, "the mirror changed the project");
    assert.equal(h.calls.saveProject, 0, "the idle timer has not expired yet");

    h.loop.stop();
    await drain();

    assert.equal(h.calls.saveProject, 1, "stopping is the last moment the mirror can save what it did");
    assert.equal(h.logLines(/Saved the project on Stop/).length, 1);
    assert.equal(h.loop.getStatus().dirty, false, "and the work is no longer unsaved");
});

test("stopping with nothing unsaved never touches the project", async function () {
    var h = harness({ plans: [planOf([])] });
    h.loop.start();
    await h.loop.tick();
    assert.equal(h.loop.getStatus().dirty, false);

    h.loop.stop();
    await drain();

    assert.equal(h.calls.saveProject, 0, "a project the mirror did not change is not the mirror's to save");
    assert.equal(h.logLines(/on Stop/).length, 0);
});

test("stopping after switching projects does not save the wrong one", async function () {
    var h = harness({ plans: [planOf([action("import")])] });
    h.loop.start();
    await h.loop.tick();

    /* The changes belong to the project that was open then; this one has none of them. */
    h.setBinding({ ok: true, projectPath: "C:\\ads\\other project.prproj" });
    h.loop.stop();
    await drain();

    assert.equal(h.calls.saveProject, 0);
    assert.equal(h.logLines(/not saved/).length, 1, "say so, rather than saving a project with none of our work in it");
});

test("a save that fails on Stop is reported and the work stays marked unsaved", async function () {
    var h = harness({ saveProjectFails: true, plans: [planOf([action("import")])] });
    h.loop.start();
    await h.loop.tick();

    h.loop.stop();
    await drain();

    assert.equal(h.calls.saveProject, 1);
    assert.equal(h.logLines(/Could not save the project on Stop/).length, 1);
    assert.match(h.logLines(/Could not save the project on Stop/)[0].line, /Ctrl\+S/,
        "tell the human the one thing that still protects the work");
    assert.equal(h.loop.getStatus().dirty, true, "still unsaved, so the idle path can still try");
});

test("a change that lands while Stop is saving is not swallowed", async function () {
    var gate = deferred();
    var h = harness({
        saveProjectGate: gate.promise,
        plans: [planOf([action("import")]), planOf([action("import", { rel: "second.mp4" })])]
    });
    h.loop.start();
    await h.loop.tick();

    h.loop.stop();
    await drain();
    assert.equal(h.calls.saveProject, 1, "the Stop save is in flight and held open");

    /* A second change lands while that save is still running - the case where clearing the flag
       unconditionally would lose it: the save in flight does not contain this work. */
    h.clock.advance(5000);
    await h.loop.tick();
    gate.resolve();
    await drain();

    assert.equal(h.loop.getStatus().dirty, true, "the later change is still unsaved work");

    h.clock.advance(121000);
    await h.loop.tick();
    assert.equal(h.calls.saveProject, 2, "and the idle path still gets to save it");
    assert.equal(h.loop.getStatus().dirty, false);
});

/* ---------- warnings and the timer ---------- */

test("a plan warning is logged when it appears, not on every tick", async function () {
    var warned = planOf([action("import")], { removalsBlocked: 2 });
    warned.warnings = ["the watched folder looks empty while 12 mirrored files are missing from disk - is the drive mounted?"];
    var h = harness({ plans: [warned, warned, warned] });

    await h.loop.tick();
    await h.loop.tick();
    await h.loop.tick();

    assert.equal(h.logLines(/Hold on/).length, 1);
});

test("changing the safety-scan interval re-arms the timer", function () {
    var h = harness({ safetyScanMs: 60000 });

    h.loop.start();
    assert.equal(h.calls.timer.ms, 0, "start() takes one cycle immediately");
    assert.equal(h.loop.stats.safetyScanMs, 60000);

    h.loop.setSafetyScanMs(300000);
    assert.equal(h.calls.timer.ms, 300000);
    assert.equal(h.loop.stats.safetyScanMs, 300000);

    h.loop.stop();
    assert.equal(h.calls.timer, null, "stop() clears the pending timer");
    assert.equal(h.loop.isRunning(), false);
});

test("the plan is always given the previous snapshot, so the settle rule works between ticks", async function () {
    var h = harness({ plans: [planOf([]), planOf([])] });

    await h.loop.tick();
    assert.equal(h.planInputs().previous, null, "the first tick has nothing to compare against");

    await h.loop.tick();
    assert.ok(h.planInputs().previous, "the second tick compares against the first scan");
    assert.equal(typeof h.planInputs().previous.files["a.mp4"].size, "number");
});

/* ---------- several watch folders in one cycle (step 4) ---------- */

/*
 * A loop over real folder ids. planFor(folderId, cycle) returns that folder's plan; apply answers ok
 * with a payload, and remember() records exactly what each folder was handed.
 */
function multiHarness(options) {
    var opts = options || {};
    var folderList = opts.folders || [{ id: "A", label: "A" }, { id: "B", label: "B" }];
    var offline = opts.offline || {};
    var calls = { scans: [], index: 0, plans: [], apply: [], remembered: [] };
    var logs = [];
    var cycle = 0;
    var config = configModule.defaults({ loop: { budgetActions: opts.budgetActions || 20, budgetMs: 2000, saveIdleMs: 120000 } });

    var loop = loopModule.createLoop({
        config: config,
        now: function () { return 1700000000000; },
        log: function (line, kind) { logs.push({ line: line, kind: kind }); },
        setTimer: function () { return {}; },
        clearTimer: function () {},
        steps: {
            checkBinding: function () {
                cycle++;
                return Promise.resolve({ ok: true, projectPath: "C:\p.prproj", folders: folderList });
            },
            scan: function (folder) {
                calls.scans.push(folder.id);
                return Promise.resolve({
                    root: "C:\\" + folder.id, scannedAt: 0, files: {}, skipped: { folders: 0, files: 0 },
                    errors: offline[folder.id] ? ["watched root unreadable: ENOENT"] : []
                });
            },
            index: function () { calls.index++; return Promise.resolve({ items: [], bins: [] }); },
            plan: function (input) {
                calls.plans.push(input.folder.id);
                return opts.planFor(input.folder.id, cycle);
            },
            apply: function (actions) {
                calls.apply.push(actions.map(function (a) { return a.type + ":" + (a.rel || a.binPath); }));
                var results = {};
                actions.forEach(function (a, i) { results[i] = { status: "ok", payload: "n-" + i, verb: a.type }; });
                return Promise.resolve(results);
            },
            remember: function (plan, actions, results, snapshot, folder) {
                calls.remembered.push({
                    folder: folder.id,
                    actions: actions.map(function (a) { return a.type + ":" + (a.rel || a.binPath); }),
                    results: Object.keys(results).length
                });
                return { changed: actions.length, failed: 0 };
            },
            saveState: function () {},
            saveProject: function () { return Promise.resolve(); }
        }
    });
    return { loop: loop, calls: calls, logs: logs, offline: offline,
             logLines: function (pattern) { return logs.filter(function (l) { return pattern.test(l.line); }); } };
}

function importsFor(folderId, count) {
    var list = [];
    for (var i = 0; i < count; i++) { list.push(action("import", { rel: folderId + "/f" + i + ".wav", folderId: folderId })); }
    return list;
}

test("several folders: one index walk per cycle, one scan and one plan per folder", async function () {
    var h = multiHarness({ planFor: function () { return planOf([]); } });
    await h.loop.tick();
    assert.equal(h.calls.index, 1);
    assert.deepEqual(h.calls.scans, ["A", "B"], "in sidecar order");
    assert.deepEqual(h.calls.plans, ["A", "B"]);
});

test("several folders share one work budget, and a big folder cannot starve a small one", async function () {
    /* Folder A holds 500 new files, folder B holds one. */
    var h = multiHarness({
        budgetActions: 20,
        planFor: function (id) { return planOf(id === "A" ? importsFor("A", 500) : importsFor("B", 1)); }
    });
    await h.loop.tick();
    await h.loop.tick();

    h.calls.apply.forEach(function (batch) { assert.ok(batch.length <= 20, "one shared budget: " + batch.length); });
    var applied = [].concat.apply([], h.calls.apply);
    assert.ok(applied.indexOf("import:B/f0.wav") >= 0, "B's file is imported within the first two cycles: " + applied.join(", "));
});

test("bins from every folder are created first, parents before children, each bin once", async function () {
    var h = multiHarness({
        planFor: function (id) {
            var bins = id === "A"
                ? [action("ensureBin", { rel: undefined, binPath: "SFX", folderId: "A" }),
                   action("ensureBin", { rel: undefined, binPath: "SFX/Hits/Big", folderId: "A" })]
                : [action("ensureBin", { rel: undefined, binPath: "Shoot/Day 1", folderId: "B" }),
                   action("ensureBin", { rel: undefined, binPath: "SFX", folderId: "B" })];
            return planOf(bins.concat(importsFor(id, 1)), { binsToCreate: 2, imports: 1 });
        }
    });
    await h.loop.tick();
    assert.deepEqual(h.calls.apply[0], [
        "ensureBin:SFX", "ensureBin:Shoot/Day 1", "ensureBin:SFX/Hits/Big",
        "import:A/f0.wav", "import:B/f0.wav"
    ]);
    var plan = h.loop.getPlan().plan;
    assert.equal(plan.stats.binsToCreate, 3, "the merged count is of distinct bins");
    assert.equal(plan.stats.imports, 2);
});

test("each folder's memory hears only about its own actions, with its own results", async function () {
    var h = multiHarness({
        planFor: function (id) {
            return planOf([action("ensureBin", { rel: undefined, binPath: "Shared", folderId: id })].concat(importsFor(id, 2)));
        }
    });
    await h.loop.tick();
    assert.deepEqual(h.calls.remembered, [
        { folder: "A", actions: ["ensureBin:Shared", "import:A/f0.wav", "import:A/f1.wav"], results: 3 },
        { folder: "B", actions: ["ensureBin:Shared", "import:B/f0.wav", "import:B/f1.wav"], results: 3 }
    ], "a bin both folders needed is created once and reported to both");
});

test("a folder that goes offline is skipped and said once; the others carry on; it resumes by itself", async function () {
    var h = multiHarness({ planFor: function (id) { return planOf(importsFor(id, 1)); } });
    h.offline.A = true;
    await h.loop.tick();
    await h.loop.tick();

    assert.deepEqual(h.calls.plans, ["B", "B"], "nothing is planned against an unreadable folder");
    assert.deepEqual(h.calls.remembered.map(function (r) { return r.folder; }), ["B", "B"],
        "and its memory is not touched (its files would all look absent)");
    assert.equal(h.logLines(/A.*offline/).length, 1, "said once: " + JSON.stringify(h.logs));
    var folderStates = h.loop.getStatus().folders;
    assert.deepEqual(folderStates.map(function (f) { return f.id + ":" + f.state; }), ["A:offline", "B:watching"]);

    delete h.offline.A;
    await h.loop.tick();
    assert.deepEqual(h.calls.plans.slice(-2), ["A", "B"]);
    assert.equal(h.logLines(/A is back/).length, 1, "and its return is said too: " + JSON.stringify(h.logs));
    assert.deepEqual(h.loop.getStatus().folders.map(function (f) { return f.state; }), ["watching", "watching"]);
});

/* ---------- step 7: one Events-panel line per cycle that imported something ---------- */

test("the Events line counts what landed per bin, and the failures, and says nothing on a quiet cycle", function () {
    var slice = [
        { type: "ensureBin", binPath: "SFX" },
        { type: "import", rel: "a.wav", binPath: "SFX" },
        { type: "import", rel: "b.wav", binPath: "SFX" },
        { type: "import", rel: "c.mp4", binPath: "Shoot" },
        { type: "importSequence", rel: "f_001.png", binPath: "Shoot" },
        { type: "import", rel: "bad.mp4", binPath: "Shoot" },
        { type: "setLabel", rel: "a.wav" },
        { type: "import", rel: "top.mp4", binPath: "" }
    ];
    var results = { 0: { status: "ok" }, 1: { status: "ok" }, 2: { status: "ok" }, 3: { status: "ok" },
                    4: { status: "ok" }, 5: { status: "fail" }, 6: { status: "ok" }, 7: { status: "ok" } };
    assert.equal(loopModule.notifyMessage(slice, results),
                 "Bin Sync: 2 imported into SFX, 2 into Shoot, 1 into the project root; 1 failed - see the panel");
    assert.equal(loopModule.notifyMessage([{ type: "import", rel: "x", binPath: "A" }], { 0: { status: "fail" } }),
                 "Bin Sync: 1 failed - see the panel");
    assert.equal(loopModule.notifyMessage([{ type: "setLabel", rel: "x" }], { 0: { status: "ok" } }), null,
                 "a colour change alone is not news");
    assert.equal(loopModule.notifyMessage([], {}), null);
});

test("the Events line also says what your answers did: re-pointed and removed items", function () {
    var slice = [
        { type: "import", rel: "a.wav", binPath: "SFX" },
        { type: "changePath", rel: "extra/b.png", fromRel: "b.png" },
        { type: "changePath", rel: "extra/c.png", fromRel: "c.png" },
        { type: "remove", rel: "gone.mp4" }
    ];
    var results = { 0: { status: "ok" }, 1: { status: "ok" }, 2: { status: "ok" }, 3: { status: "ok" } };
    assert.equal(loopModule.notifyMessage(slice, results),
                 "Bin Sync: 1 imported into SFX, 2 re-pointed, 1 removed from the project");
    assert.equal(loopModule.notifyMessage([slice[1]], { 0: { status: "ok" } }), "Bin Sync: 1 re-pointed");
});

test("a removal Premiere refuses because a sequence uses the item is kept, not a failure: the Events line leaves it out", function () {
    var slice = [
        { type: "import", rel: "a.wav", binPath: "SFX" },
        { type: "remove", rel: "A001.mov" }
    ];
    var results = { 0: { status: "ok" }, 1: { status: "refuse", payload: "item is used in a sequence" } };
    assert.equal(loopModule.notifyMessage(slice, results), "Bin Sync: 1 imported into SFX");
    assert.equal(loopModule.notifyMessage([slice[1]], { 0: results[1] }), null, "a kept item alone is not news");
    assert.equal(loopModule.notifyMessage([slice[1]], { 0: { status: "refuse", payload: "bin is not empty" } }),
                 "Bin Sync: 1 failed - see the panel", "any other refusal still counts as failed");
});

test("the loop sends one Events line per cycle that applied imports, and none on a quiet one", async function () {
    var h = harness({ plans: [planOf([action("import", { binPath: "SFX" }), action("import", { rel: "b.mp4", binPath: "SFX" })])] });
    await h.loop.tick();
    await h.loop.tick();
    assert.deepEqual(h.calls.notify, ["Bin Sync: 2 imported into SFX"]);
});

/* ---------- step 8: the watcher triggers cycles, the safety scan backs it up ---------- */

function flush() {
    var p = Promise.resolve();
    for (var i = 0; i < 10; i++) { p = p.then(function () { return new Promise(function (r) { setImmediate(r); }); }); }
    return p;
}

/* Run the armed timer, as if its time had come, and let the cycle finish. */
async function fire(h) {
    var timer = h.calls.timer;
    assert.ok(timer, "a timer is armed");
    h.calls.timer = null;
    timer.fn();
    await flush();
    return timer.ms;
}

function fakeWatcher(options) {
    var opts = options || {};
    var made = [];
    var calls = 0;
    return {
        made: made,
        watch: function (folder, handlers) {
            calls++;
            if (opts.throwFirst && calls === 1) { throw new Error("EPERM: cannot watch"); }
            var w = { folder: folder, handlers: handlers, closed: false, close: function () { w.closed = true; } };
            made.push(w);
            return w;
        }
    };
}

test("with no changes on disk, the loop looks again only every safetyScanMs", async function () {
    var fw = fakeWatcher();
    var h = harness({ safetyScanMs: 60000, watch: fw.watch });
    h.loop.start();
    assert.equal(await fire(h), 0);
    assert.equal(h.calls.timer.ms, 60000);
    await fire(h);
    assert.equal(h.calls.timer.ms, 60000);
    assert.equal(h.calls.scan, 2);
    assert.equal(fw.made.length, 1, "one watcher for the folder, armed once");
    assert.equal(h.loop.getStatus().stats.safetyScanMs, 60000);
});

test("a change while the loop is idle runs a cycle at once", async function () {
    var fw = fakeWatcher();
    var h = harness({ safetyScanMs: 60000, watch: fw.watch });
    h.loop.start();
    await fire(h);
    fw.made[0].handlers.onDirty();
    assert.equal(h.calls.timer.ms, 0, "the 60 s wait is replaced by an immediate cycle");
    await fire(h);
    assert.equal(h.calls.scan, 2);
    assert.equal(h.calls.timer.ms, 60000, "then back to the safety scan");
});

test("changes during a cycle schedule exactly one follow-up cycle", async function () {
    var fw = fakeWatcher();
    var release = null;
    var gated = false;
    var h = harness({
        safetyScanMs: 60000, watch: fw.watch,
        plans: [planOf([]), planOf([action("import")])],
        applyGate: function () {
            if (!gated) { return Promise.resolve(); }
            return new Promise(function (resolve) { release = resolve; });
        }
    });
    h.loop.start();
    await fire(h);                                   /* quiet cycle: arms the watcher */
    gated = true;
    fw.made[0].handlers.onDirty();
    await fire(h);                                   /* the cycle is now stuck inside apply */
    assert.ok(release, "the import is in flight");
    fw.made[0].handlers.onDirty();
    fw.made[0].handlers.onDirty();
    fw.made[0].handlers.onDirty();
    assert.equal(h.calls.timer, null, "nothing is armed while a cycle runs");
    gated = false;
    release();
    await flush();
    assert.equal(h.calls.timer.ms, 0, "one follow-up, at once");
    await fire(h);
    assert.equal(h.calls.timer.ms, 60000, "and only one");
    assert.equal(h.calls.scan, 3);
});

test("a file still settling, work left over, or a waiting image sequence is looked at again after settleMs", async function () {
    var cases = [
        planOf([], { unsettled: 1 }),
        planOf(someImports(30)),
        planOf([], { sequencesWaiting: 1 })
    ];
    for (var i = 0; i < cases.length; i++) {
        var h = harness({ safetyScanMs: 60000, budgetActions: 20, plans: [cases[i]] });
        h.loop.start();
        await fire(h);
        assert.equal(h.calls.timer.ms, h.config.settleMs, "case " + i);
        await fire(h);
        assert.equal(h.calls.timer.ms, 60000, "case " + i + ": settled, so back to the safety scan");
    }
});

test("a manual cycle that leaves work over carries on after settleMs, not at the next safety scan", async function () {
    /* Seen in Premiere: after Import on a big folder, the first 20 came in and the rest waited a
       whole minute, because the answer ran its own cycle and the timer was still the safety scan. */
    var h = harness({ safetyScanMs: 60000, budgetActions: 20, plans: [planOf([]), planOf(someImports(30))] });
    h.loop.start();
    await fire(h);
    assert.equal(h.calls.timer.ms, 60000, "quiet: the safety scan");
    await h.loop.tick();                            /* an answer (Import) runs a cycle at once */
    assert.equal(h.calls.apply[0].length, 20);
    assert.equal(h.calls.timer.ms, h.config.settleMs, "the 10 left over come after settleMs");
    await fire(h);
    assert.equal(h.calls.timer.ms, 60000, "done, so back to the safety scan");
    h.loop.stop();
});

test("a manual cycle while the mirror is stopped arms no timer", async function () {
    var h = harness({ plans: [planOf(someImports(30))] });
    await h.loop.tick();
    assert.equal(h.calls.timer, null);
});

test("a watcher error is said once, the folder is polled every few seconds, and the watcher is re-armed on the next safety scan", async function () {
    var fw = fakeWatcher();
    var h = harness({ safetyScanMs: 60000, watch: fw.watch });
    h.loop.start();
    await fire(h);
    fw.made[0].handlers.onError(new Error("EPERM"));
    assert.equal(h.logLines(/change notifications stopped/).length, 1);
    assert.equal(h.calls.timer.ms, h.config.watchFallbackPollMs);
    await fire(h);
    assert.equal(h.calls.timer.ms, h.config.watchFallbackPollMs, "still polling");
    assert.equal(fw.made.length, 1, "not re-armed before a safety-scan interval has passed");
    h.clock.advance(60000);
    await fire(h);
    assert.equal(fw.made.length, 2, "re-armed");
    assert.equal(h.calls.timer.ms, 60000, "and back to the safety scan");
    assert.equal(h.logLines(/change notifications stopped/).length, 1, "the error was said once");
    assert.equal(h.logLines(/change notifications are back/).length, 1);
});

test("a folder that cannot be watched at all is polled instead", async function () {
    var fw = fakeWatcher({ throwFirst: true });
    var h = harness({ safetyScanMs: 60000, watch: fw.watch });
    h.loop.start();
    await fire(h);
    assert.equal(h.logLines(/change notifications stopped/).length, 1);
    assert.equal(h.calls.timer.ms, h.config.watchFallbackPollMs);
});

test("Stop, a paused mirror and an offline folder each close the watcher; a change after Stop does nothing", async function () {
    var fw = fakeWatcher();
    var offline = false;
    var h = harness({ safetyScanMs: 60000, watch: fw.watch,
                      scanErrors: function () { return offline ? ["watched root unreadable: ENOENT"] : []; } });
    h.loop.start();
    await fire(h);
    offline = true;
    await fire(h);
    assert.equal(fw.made[0].closed, true, "offline: closed");
    offline = false;
    await fire(h);
    assert.equal(fw.made.length, 2, "back: watched again");
    h.setBinding({ ok: false, reason: "another project" });
    await fire(h);
    assert.equal(fw.made[1].closed, true, "not bound: closed");
    h.setBinding({ ok: true, projectPath: "C:\ads\p.prproj" });
    await fire(h);
    assert.equal(fw.made.length, 3);
    h.loop.stop();
    assert.equal(fw.made[2].closed, true, "stopped: closed");
    fw.made[2].handlers.onDirty();
    assert.equal(h.calls.timer, null, "a late event after Stop arms nothing");
});

test("a folder re-pointed to a new place gets a watcher on the new place", async function () {
    var fw = fakeWatcher();
    var h = harness({ safetyScanMs: 60000, watch: fw.watch,
                      binding: { ok: true, projectPath: "C:\p.prproj", folders: [{ id: "A", label: "C:/old" }] } });
    h.loop.start();
    await fire(h);
    assert.equal(fw.made[0].folder.label, "C:/old");
    h.setBinding({ ok: true, projectPath: "C:\p.prproj", folders: [{ id: "A", label: "D:/new" }] });
    await fire(h);
    assert.equal(fw.made[0].closed, true);
    assert.equal(fw.made[1].folder.label, "D:/new");
    h.loop.stop();
});

test("every cycle is counted by what started it, and a change says so in the log", async function () {
    var fw = fakeWatcher();
    var h = harness({ safetyScanMs: 60000, watch: fw.watch,
                      plans: [planOf([]), planOf([], { unsettled: 1 }), planOf([action("import", { binPath: "SFX" })])] });
    h.loop.start();
    await fire(h);                                  /* start */
    fw.made[0].handlers.onDirty();
    await fire(h);                                  /* change: a file still settling */
    await fire(h);                                  /* settle: imports it */
    await fire(h);                                  /* safety */
    await h.loop.tick();                            /* manual (Scan now) */
    assert.deepEqual(h.loop.stats.cyclesBy, { start: 1, change: 1, settle: 1, safety: 1, poll: 0, manual: 1 });
    assert.equal(h.logLines(/^Change in .* - looking now\.$/).length, 1);
    assert.equal(h.logLines(/^Bin Sync: 1 imported into SFX$/).length, 1, "the Events line is in the log too");
    h.loop.stop();
});

/* ---------- what the panel's status line reads (redesign phase 1) ---------- */

test("the loop reports how many files it is about to add", async function () {
    var seenWhileApplying = null;
    var h = null;
    var imports = someImports(29).concat([action("importSequence", { rel: "shots/f_001.png" })]);
    h = harness({
        budgetActions: 20,
        plans: [planOf([action("ensureBin", { binPath: "b" }), action("refresh")].concat(imports)),
                planOf(someImports(10)), planOf([])],
        applyGate: function () {
            if (seenWhileApplying === null) { seenWhileApplying = h.loop.getStatus().adding; }
            return Promise.resolve();
        }
    });

    await h.loop.tick();
    assert.equal(seenWhileApplying, 30, "every import still to run in this check, and nothing else");
    assert.equal(h.loop.getStatus().adding, 30 - 18, "after the first chunk (20 actions, 18 of them imports), what is left");

    await h.loop.tick();
    await h.loop.tick();
    assert.equal(h.loop.getStatus().adding || 0, 0, "a check with nothing to add says so");
});
