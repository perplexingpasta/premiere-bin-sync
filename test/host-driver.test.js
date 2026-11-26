/*
 * host-driver - the whole loop, end to end, without Premiere:
 *
 *   real binsync.jsx  +  real host driver  +  real planner/state  +  mock Premiere
 *
 * The mock reproduces the quirk that forced the design: importFiles() ignores its target bin, so
 * every placement asserted below only happens because the host moved the item afterwards.
 *
 * This is not a substitute for testing in Premiere - the mock is my model of Premiere, not Premiere.
 * It is a substitute for finding out in Premiere that the loop is wired wrong.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");

var fake = require("./helpers/fake-premiere");
var fixture = require("./helpers/fixture");
var hostModule = require("../extension/js/host");
var scanner = require("../extension/engine/scanner");
var planner = require("../extension/engine/planner");
var stateModule = require("../extension/engine/state");
var configModule = require("../extension/engine/config");

/* Exactly what the panel will do on every scan tick. */
function makeRunner(context, config) {
    var host = hostModule.createHost(context.invoke);
    var previous = null;
    var state = stateModule.emptyState(config.watchedRoot);

    return {
        host: host,
        state: state,
        invoke: context.invoke,
        tick: async function () {
            var snapshot = await scanner.scan(config.watchedRoot, { config: config });
            var project = await host.index();
            var result = planner.plan({
                snapshot: snapshot,
                previous: previous,
                project: project,
                state: state,
                config: config,
                now: Date.now()
            });
            var results = await host.apply(result.actions, config.batchSize);
            stateModule.applyPlanResult(state, result, results, snapshot);
            previous = snapshot;
            return result;
        }
    };
}

function setup(spec, options) {
    var root = fixture.makeTree(spec);
    var config = configModule.defaults({
        watchedRoot: root,
        settleMs: 0,
        batchSize: (options && options.batchSize) || 20,
        maxAttempts: (options && options.maxAttempts) || 3
    });
    var context = fake.create({
        projectPath: options && options.projectPath ? options.projectPath : require("path").join(root, "test.prproj")
    });
    return { root: root, config: config, context: context, runner: makeRunner(context, config) };
}

test("first tick: bins are created, every file is imported AND placed in the right bin", async function () {
    var t = setup({
        "b-rolls/clip one.mp4": 100,
        "projects/A/clips/y.mp4": 100,
        "projects/A/exports/final.mp4": 100,
        "statics/poster.png": 100,
        "notes.md": 10
    });
    try {
        var result = await t.runner.tick();

        assert.equal(result.stats.imports, 4, "only the four media files");
        assert.deepEqual(t.context.allBins(),
            ["b-rolls", "projects", "projects/A", "projects/A/clips", "projects/A/exports", "statics"].sort());

        /* The mock ignored the target bin, so this only passes because the host moved them. */
        assert.ok(t.context.itemAt("b-rolls", "clip one.mp4"), "placed in b-rolls");
        assert.ok(t.context.itemAt("projects/A/clips", "y.mp4"), "placed in the nested clips bin");
        assert.ok(t.context.itemAt("projects/A/exports", "final.mp4"), "placed in the nested exports bin");
        assert.ok(t.context.itemAt("statics", "poster.png"), "placed in statics");
        assert.equal(t.context.root.children.numItems, 3,
            "project root holds only the three top-level bins - the nested ones live inside them");

        /* State remembers the id the host reported, so later scans can adopt its own work. */
        var clip = t.context.itemAt("b-rolls", "clip one.mp4");
        assert.equal(t.runner.state.files["b-rolls/clip one.mp4"].nodeId, clip.nodeId);
        assert.equal(t.runner.state.files["b-rolls/clip one.mp4"].binPath, "b-rolls");
    } finally {
        fixture.remove(t.root);
    }
});

test("second tick: nothing to do, and nothing imported twice", async function () {
    var t = setup({ "b-rolls/clip.mp4": 50, "b-rolls/other.mp4": 50 });
    try {
        await t.runner.tick();
        var clipsAfterFirst = t.context.allClips().length;
        var second = await t.runner.tick();
        assert.deepEqual(second.actions, []);
        assert.equal(t.context.allClips().length, clipsAfterFirst, "no duplicate imports");
        assert.equal(Object.keys(t.runner.state.files).length, 2);
    } finally {
        fixture.remove(t.root);
    }
});

test("a big batch is chunked and every result still lands on the right action", async function () {
    var spec = {};
    for (var i = 1; i <= 8; i++) { spec["b-rolls/clip" + i + ".mp4"] = 10 * i; }
    var t = setup(spec, { batchSize: 3 });
    try {
        var applies = 0;
        var countingInvoke = function (script) {
            if (script.indexOf("$._BSN_.apply(") === 0) { applies++; }
            return t.context.invoke(script);
        };
        var runner = makeRunner({ invoke: countingInvoke }, t.config);
        await runner.tick();

        assert.equal(applies, Math.ceil(9 / 3), "9 actions (1 bin + 8 imports) in chunks of 3");
        assert.equal(t.context.allClips().length, 8);
        assert.equal(Object.keys(runner.state.files).length, 8);
        Object.keys(runner.state.files).forEach(function (rel) {
            assert.ok(runner.state.files[rel].nodeId, "every import recorded the nodeId the host returned");
        });
    } finally {
        fixture.remove(t.root);
    }
});

test("a file replaced on disk is refreshed, not re-imported", async function () {
    var t = setup({ "b-rolls/clip.mp4": 50 });
    try {
        await t.runner.tick();
        var clip = t.context.itemAt("b-rolls", "clip.mp4");
        assert.equal(clip.refreshed || 0, 0);

        /* Same name, new content: size and mtime change. */
        await new Promise(function (resolve) { setTimeout(resolve, 10); });
        require("fs").writeFileSync(require("path").join(t.root, "b-rolls", "clip.mp4"), Buffer.alloc(80));

        /* One scan to see the change, one scan to confirm it has stopped changing: a file that is
           still being written must never be touched. That is the settle rule, not a delay bug. */
        var first = await t.runner.tick();
        assert.equal(first.stats.refreshes, 0, "a changed file is not acted on until it settles");
        assert.equal(first.stats.unsettled, 1);

        var second = await t.runner.tick();
        assert.equal(second.stats.refreshes, 1);
        assert.equal(second.stats.imports, 0, "a replaced file is not a new file");
        assert.equal(clip.refreshed, 1);
        assert.equal(t.context.allClips().length, 1, "still exactly one project item");
    } finally {
        fixture.remove(t.root);
    }
});

test("a file deleted on disk is removed once the grace window has passed, and its empty bin goes with it", async function () {
    /* The second file matters: unlinking the only file would leave an empty tree, which the mirror
       deliberately reads as "the drive is not mounted" and refuses to remove anything from. */
    var t = setup({ "b-rolls/doomed.mp4": 50, "statics/keep.png": 20 });
    var rel = "b-rolls/doomed.mp4";
    try {
        await t.runner.tick();
        var clip = t.context.itemAt("b-rolls", "doomed.mp4");
        require("fs").unlinkSync(require("path").join(t.root, "b-rolls", "doomed.mp4"));

        var first = await t.runner.tick();
        assert.equal(first.stats.removalsDeferred, 1, "one miss is not enough");
        assert.ok(t.context.itemAt("b-rolls", "doomed.mp4"), "a flaky drive must not delete today's media");

        /* Missing in plenty of scans, but only for a few seconds: still not evidence. */
        t.runner.state.absent[rel] = { sinceMs: Date.now() - 5000, scans: 40 };
        var tooSoon = await t.runner.tick();
        assert.equal(tooSoon.stats.removalsDeferred, 1);
        assert.ok(t.context.itemAt("b-rolls", "doomed.mp4"), "wall-clock time is half of the window");

        /* Both windows satisfied. This runner applies whatever the planner returns, so the removal
           goes through here; that the planner marked it as a question is asserted below, and the
           real loop's handling of that question is covered by the approval test further down. */
        t.runner.state.absent[rel] = { sinceMs: Date.now() - 120000, scans: 20 };
        var ready = await t.runner.tick();
        assert.equal(ready.stats.removals, 1);
        assert.equal(ready.actions[0].needsApproval, true, "removals are never automatic");
        assert.equal(t.context.itemAt("b-rolls", "doomed.mp4"), null, "the item is gone from the project");
        assert.equal(t.runner.state.files[rel], undefined);
        assert.equal(t.context.allBins().indexOf("b-rolls"), -1, "the bin the mirror created went with it");
        assert.equal(clip.parent, null);
    } finally {
        fixture.remove(t.root);
    }
});

test("a bin you made by hand is never deleted, even when it empties", async function () {
    var t = setup({ "b-rolls/doomed.mp4": 50, "statics/keep.png": 20 });
    var rel = "b-rolls/doomed.mp4";
    try {
        var handMade = t.context.root.createBin("MY SELECTS");
        assert.ok(handMade);

        await t.runner.tick();
        require("fs").unlinkSync(require("path").join(t.root, "b-rolls", "doomed.mp4"));
        await t.runner.tick();                                   /* records the absence */
        t.runner.state.absent[rel] = { sinceMs: Date.now() - 120000, scans: 20 };
        await t.runner.tick();                                   /* removal + bin removal */

        assert.ok(t.context.allBins().indexOf("MY SELECTS") >= 0, "a hand-made bin is not the mirror's to remove");
        assert.equal(t.context.allBins().indexOf("b-rolls"), -1, "the mirror's own bin is removed");
    } finally {
        fixture.remove(t.root);
    }
});

test("media used in a sequence is refused, then flagged - never deleted", async function () {
    var t = setup({ "b-rolls/used.mp4": 50, "statics/keep.png": 20 }, { maxAttempts: 3 });
    var rel = "b-rolls/used.mp4";
    try {
        await t.runner.tick();
        var clip = t.context.itemAt("b-rolls", "used.mp4");
        t.context.addSequenceWith([clip]);                       /* now it is on a timeline */

        require("fs").unlinkSync(require("path").join(t.root, "b-rolls", "used.mp4"));

        var miss = await t.runner.tick();                         /* first miss: no absence recorded yet */
        assert.equal(miss.stats.removalsDeferred, 1);

        t.runner.state.absent[rel] = { sinceMs: Date.now() - 120000, scans: 20 };

        var attempt1 = await t.runner.tick();                     /* refused by the host */
        assert.equal(attempt1.stats.removals, 1);
        assert.equal(t.runner.state.failures[rel].attempts, 1);
        assert.ok(t.context.itemAt("b-rolls", "used.mp4"), "the item is still there - it is on a timeline");

        await t.runner.tick();                                    /* attempt 2 */
        await t.runner.tick();                                    /* attempt 3 */
        assert.equal(t.runner.state.failures[rel].attempts, 3);

        var after = await t.runner.tick();                        /* now it is flagged, not retried */
        assert.equal(after.stats.removals, 0, "no more doomed attempts");
        assert.equal(after.flagged.length, 1);
        assert.equal(after.flagged[0].rel, rel);
        assert.ok(t.context.itemAt("b-rolls", "used.mp4"), "still on the timeline, exactly as it should be");
    } finally {
        fixture.remove(t.root);
    }
});

test("save is refused for a project that has never been saved, and works for one that has", async function () {
    var t = setup({ "b-rolls/clip.mp4": 50 });
    try {
        var host = hostModule.createHost(t.context.invoke);
        var saved = await host.save();
        assert.equal(saved.path, t.context.project.path);
        assert.equal(t.context.project.saved, 1, "project.save() was called exactly once");

        var neverSaved = fake.create({ projectPath: "" });
        var unsavedHost = hostModule.createHost(neverSaved.invoke);
        await assert.rejects(function () { return unsavedHost.save(); }, /never been saved/);
    } finally {
        fixture.remove(t.root);
    }
});

test("an in-use item is refused, and only a deliberate force removes it", async function () {
    var t = setup({ "b-rolls/used.mp4": 50 });
    var rel = "b-rolls/used.mp4";
    try {
        await t.runner.tick();
        var clip = t.context.itemAt("b-rolls", "used.mp4");
        t.context.addSequenceWith([clip]);

        var host = t.runner.host;
        var mediaPath = require("path").join(t.root, "b-rolls", "used.mp4");

        var refused = await host.apply([{ type: "remove", rel: rel, mediaPath: mediaPath }]);
        assert.equal(refused[0].status, "refuse");
        assert.ok(t.context.itemAt("b-rolls", "used.mp4"), "the guard held");

        /* This is what the panel's "Remove anyway" produces, and nothing else does. */
        var forced = await host.apply([{ type: "remove", rel: rel, mediaPath: mediaPath, force: true }]);
        assert.equal(forced[0].status, "ok");
        assert.equal(t.context.itemAt("b-rolls", "used.mp4"), null);
        assert.equal(t.context.allClips().length, 0);
    } finally {
        fixture.remove(t.root);
    }
});

test("the loop holds a removal for approval, and only then applies it", async function () {
    var loopModule = require("../extension/engine/loop");
    var t = setup({ "b-rolls/doomed.mp4": 50, "statics/keep.png": 20 });
    var rel = "b-rolls/doomed.mp4";
    try {
        await t.runner.tick();                                    /* the file is mirrored */
        require("fs").unlinkSync(require("path").join(t.root, "b-rolls", "doomed.mp4"));
        t.runner.state.absent[rel] = { sinceMs: Date.now() - 120000, scans: 20 };

        var host = t.runner.host;
        var loop = loopModule.createLoop({
            config: t.config,
            steps: {
                checkBinding: function () {
                    return Promise.resolve({ ok: true, projectPath: t.context.project.path });
                },
                scan: function () { return scanner.scan(t.config.watchedRoot, { config: t.config }); },
                index: function () { return host.index(); },
                plan: function (input) {
                    return planner.plan({
                        snapshot: input.snapshot, previous: input.previous, project: input.project,
                        state: t.runner.state, config: t.config, now: Date.now()
                    });
                },
                apply: function (actions) { return host.apply(actions, t.config.batchSize); },
                remember: function (plan, actions, results, snapshot) {
                    var applied = stateModule.applyPlanResult(t.runner.state,
                        { actions: actions, observations: plan.observations || [], mismatched: plan.mismatched || [],
                          conflicts: [], stats: plan.stats }, results, snapshot);
                    stateModule.updateAbsence(t.runner.state, snapshot, Date.now());
                    return { changed: applied.actions, failed: applied.failed };
                },
                saveState: function () {},
                saveProject: function () { return Promise.resolve(); }
            }
        });

        await loop.tick();
        assert.ok(t.context.itemAt("b-rolls", "doomed.mp4"), "the loop only asks - nothing was removed");
        var held = loop.getPlan().held.filter(function (a) { return a.type === "remove"; });
        assert.equal(held.length, 1, "the removal is waiting for you");

        /* Approving it is the only thing that lets it through. */
        stateModule.setApproval(t.runner.state, rel, "approve", held[0].fingerprint, "test");
        await loop.tick();
        assert.equal(t.context.itemAt("b-rolls", "doomed.mp4"), null, "approved removals run");
        assert.equal(t.runner.state.files[rel], undefined);
    } finally {
        fixture.remove(t.root);
    }
});

test("an item already in the project is adopted where it is and never re-filed", async function () {
    var spec = { "b-rolls/clip.mp4": 50 };
    var t = setup(spec);
    try {
        /* Pre-import it by hand, but filed in a bin the mirror would not have chosen. */
        var handmade = t.context.root.createBin("clips");
        t.context.project.importFiles([require("path").join(t.root, "b-rolls", "clip.mp4")], true, null, false);
        var imported = t.context.root.children[t.context.root.children.length - 1];
        imported.moveBin(handmade);

        var result = await t.runner.tick();
        assert.equal(result.stats.adopts, 1, "adopted, not re-imported");
        assert.equal(result.stats.imports, 0);
        assert.deepEqual(result.actions, []);
        assert.ok(t.context.itemAt("clips", "clip.mp4"), "still where you put it");
        assert.equal(t.runner.state.files["b-rolls/clip.mp4"].binPath, "clips");
    } finally {
        fixture.remove(t.root);
    }
});

test("the startup self-test reports a mismatch instead of running blind", async function () {
    var t = setup({ "b-rolls/clip.mp4": 10 });
    try {
        /* A host that answers with the wrong escaping must be caught, not trusted. */
        var brokenInvoke = function (script) {
            if (script.indexOf("$._BSN_.selfTest(") === 0) {
                return "ok\tselfTest\tWRONG-ESCAPE";
            }
            return t.context.invoke(script);
        };
        var host = hostModule.createHost(brokenInvoke);
        var result = await host.selfTest(["a\\b.mp4"]);
        assert.equal(result.ok, false);
        assert.ok(result.mismatches.length > 0);
    } finally {
        fixture.remove(t.root);
    }
});
