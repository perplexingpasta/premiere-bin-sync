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
var stateModule = require("../extension/engine/memory");
var configModule = require("../extension/engine/config");
var foldersHelper = require("./helpers/folders");

/* Exactly what the panel will do on every scan tick. */
function makeRunner(context, config, folder) {
    var host = hostModule.createHost(context.invoke);
    var previous = null;
    var state = stateModule.emptyFolder();

    return {
        host: host,
        state: state,
        invoke: context.invoke,
        tick: async function () {
            var snapshot = await scanner.scan(folder.root, { config: config });
            var project = await host.index();
            var result = planner.plan({
                snapshot: snapshot,
                previous: previous,
                project: project,
                state: state,
                config: config,
                folder: folder,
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
        settleMs: 0,
        batchSize: (options && options.batchSize) || 20,
        maxAttempts: (options && options.maxAttempts) || 3
    });
    var context = fake.create({
        projectPath: options && options.projectPath ? options.projectPath : require("path").join(root, "test.prproj")
    });
    var folder = foldersHelper.resolved(root);
    return { root: root, config: config, folder: folder, context: context, runner: makeRunner(context, config, folder) };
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

/* Was "second tick: nothing to do, and nothing imported twice": the second tick now gives the new
   items their type colour (phase 5, D17, D20), so nothing is left by the third. */
test("second tick: only the type colours, and nothing imported twice; the third has nothing to do", async function () {
    var t = setup({ "b-rolls/clip.mp4": 50, "b-rolls/other.mp4": 50 });
    try {
        await t.runner.tick();
        var clipsAfterFirst = t.context.allClips().length;
        var second = await t.runner.tick();
        assert.deepEqual(second.actions.map(function (a) { return a.type; }), ["setLabel", "setLabel"]);
        var third = await t.runner.tick();
        assert.deepEqual(third.actions, []);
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
        var runner = makeRunner({ invoke: countingInvoke }, t.config, t.folder);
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

        /* Both windows satisfied: removed with no question (ADR 0007). */
        t.runner.state.absent[rel] = { sinceMs: Date.now() - 120000, scans: 20 };
        var ready = await t.runner.tick();
        assert.equal(ready.stats.removals, 1);
        assert.ok(!ready.actions[0].needsApproval, "no question");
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

/* Rewrites "media used in a sequence is refused, then flagged - never deleted": a refusal because a
   sequence uses the item is taken as "keep", silently, and never retried (ADR 0007). */
test("media used in a sequence is refused once, then kept - never deleted, never tried again", async function () {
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
        assert.equal(t.runner.state.approvals[rel].decision, "deny", "kept");
        assert.equal(t.runner.state.failures[rel], undefined, "not a failure");
        assert.ok(t.context.itemAt("b-rolls", "used.mp4"), "the item is still there - it is on a timeline");

        for (var i = 0; i < 3; i++) {
            var after = await t.runner.tick();
            assert.equal(after.stats.removals, 0, "never tried again");
            assert.equal(after.flagged.length, 0, "and never flagged");
        }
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

/* Rewrites "the loop holds a removal for approval, and only then applies it" (ADR 0007). */
test("the loop applies a removal by itself through the real host", async function () {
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
                scan: function () { return scanner.scan(t.folder.root, { config: t.config }); },
                index: function () { return host.index(); },
                plan: function (input) {
                    return planner.plan({
                        snapshot: input.snapshot, previous: input.previous, project: input.project,
                        state: t.runner.state, config: t.config, folder: t.folder, now: Date.now()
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
        assert.equal(loop.getPlan().held.length, 0, "nothing waits for you");
        assert.equal(t.context.itemAt("b-rolls", "doomed.mp4"), null, "removed");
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

/* ---------- several watch folders through the real loop (step 4) ---------- */

test("two folders and a root folder with no loose-files bin, mirrored end to end", async function () {
    var loopModule = require("../extension/engine/loop");
    var folders = require("./helpers/folders");
    var pathModule = require("path");
    var base = fixture.makeTree({
        "SFX/Hits/a.wav": 10, "SFX/b.wav": 10,
        "Footage/Day1/c.mp4": 10, "Footage/Day1/Sub/d.mp4": 10,
        "Loose/e.png": 10, "Loose/Stills/f.png": 10
    });
    var list = [
        folders.resolved(pathModule.join(base, "SFX"), { target: { kind: "wrapper", binName: "SFX" }, looseFilesBin: null }, "f-sfx001"),
        folders.resolved(pathModule.join(base, "Footage"), { target: { kind: "bin", binPath: "Shoot" }, subfolders: "flatten", looseFilesBin: null }, "f-foot01"),
        folders.resolved(pathModule.join(base, "Loose"), { target: { kind: "root" }, looseFilesBin: null }, "f-root01")
    ];
    var byId = {};
    list.forEach(function (f) { byId[f.id] = { folder: f, state: stateModule.emptyFolder() }; });
    var config = configModule.defaults({ settleMs: 0 });
    var context = fake.create({ projectPath: pathModule.join(base, "test.prproj") });
    var host = hostModule.createHost(context.invoke);

    var loop = loopModule.createLoop({
        config: config,
        steps: {
            checkBinding: function () {
                return Promise.resolve({ ok: true, projectPath: context.project.path,
                                         folders: list.map(function (f) { return { id: f.id, label: f.root }; }) });
            },
            scan: function (folder) {
                var f = byId[folder.id].folder;
                return scanner.scan(f.root, { config: config, subfolders: f.rules.subfolders, ignoreFolders: f.rules.ignoreFolders });
            },
            index: function () { return host.index(); },
            plan: function (input) {
                return planner.plan({
                    snapshot: input.snapshot, previous: input.previous, project: input.project,
                    state: byId[input.folder.id].state, config: config, folder: byId[input.folder.id].folder, now: Date.now()
                });
            },
            apply: function (actions) { return host.apply(actions, config.batchSize); },
            remember: function (plan, actions, results, snapshot, folder) {
                var block = byId[folder.id].state;
                var applied = stateModule.applyPlanResult(block,
                    { actions: actions, observations: plan.observations || [], mismatched: plan.mismatched || [] }, results, snapshot);
                stateModule.updateAbsence(block, snapshot, Date.now());
                return { changed: applied.actions, failed: applied.failed };
            },
            saveState: function () {},
            saveProject: function () { return Promise.resolve(); }
        }
    });

    try {
        await loop.tick();
        assert.deepEqual(context.allBins(), ["SFX", "SFX/Hits", "Shoot", "Stills"]);
        assert.ok(context.itemAt("SFX/Hits", "a.wav"));
        assert.ok(context.itemAt("SFX", "b.wav"));
        assert.ok(context.itemAt("Shoot", "c.mp4"), "flattened into the target bin");
        assert.ok(context.itemAt("Shoot", "d.mp4"));
        assert.ok(context.itemAt("", "e.png"), "a loose file of a root folder with no loose-files bin sits at the project root");
        assert.ok(context.itemAt("Stills", "f.png"));
        assert.equal(context.allClips().length, 6);

        assert.deepEqual(Object.keys(byId["f-sfx001"].state.files).sort(), ["Hits/a.wav", "b.wav"]);
        assert.deepEqual(Object.keys(byId["f-foot01"].state.files).sort(), ["Day1/Sub/d.mp4", "Day1/c.mp4"]);
        assert.deepEqual(Object.keys(byId["f-root01"].state.files).sort(), ["Stills/f.png", "e.png"]);
        assert.equal(byId["f-root01"].state.files["e.png"].binPath, "");

        await loop.tick();                                      /* the type colours (phase 5) */
        await loop.tick();
        assert.equal(context.allClips().length, 6, "a later cycle changes nothing");
        assert.equal(loop.getPlan().plan.actions.length, 0);
    } finally {
        fixture.remove(base);
    }
});

/* ---------- step 7: labels, Import Date, the Events panel, image sequences ---------- */

/* Like makeRunner, but only what may run unattended is applied (questions wait, as in the loop),
   and a cycle that imported something sends its Events line. */
function step7Runner(context, config, folder) {
    var loopModule = require("../extension/engine/loop");
    var host = hostModule.createHost(context.invoke);
    var state = stateModule.emptyFolder();
    var previous = null;
    return {
        state: state,
        tick: async function () {
            var snapshot = await scanner.scan(folder.root, { config: config });
            var result = planner.plan({ snapshot: snapshot, previous: previous, project: await host.index(), state: state,
                                        config: config, folder: folder, now: Date.now() });
            var auto = loopModule.partitionActions(result, config).auto;
            var results = await host.apply(auto, config.batchSize);
            stateModule.applyPlanResult(state, { actions: auto, observations: result.observations,
                                                 sequences: result.sequences }, results, snapshot);
            var message = loopModule.notifyMessage(auto, results);
            if (message) { await host.notify(message); }
            previous = snapshot;
            return result;
        }
    };
}

/* Was "... then everything turns the folder's colour": a folder's own colour is ignored now, items
   get their type colour and bins none (phase 5, D17, D19). */
test("step 7 end to end: a quiet run is ONE clip, imports get an Import Date and one Events line, then each item gets its type colour", async function () {
    var spec = { "Stills/a.png": 10, "Stills/b.png": 10 };
    for (var n = 1; n <= 5; n++) { spec["Shots/frame_00" + n + ".png"] = 10; }
    var root = fixture.makeTree(spec);
    fixture.ageTree(root, 60);
    /* Image sequences on in Settings (phase 5, D27); the folder's own colour 4 is ignored. */
    var config = configModule.defaults({ settleMs: 0, sequenceQuietMs: 0, imageSequences: true });
    var context = fake.create({ projectPath: require("path").join(root, "bench.prproj") });
    var folder = foldersHelper.resolved(root, { target: { kind: "wrapper", binName: "Bench" }, looseFilesBin: null, label: 4 });
    var runner = step7Runner(context, config, folder);
    var state = runner.state;
    var tick = runner.tick;

    try {
        await tick();
        var clips = context.allClips();
        assert.deepEqual(clips.map(function (c) { return c.name; }).sort(), ["a.png", "b.png", "frame_001.png"],
                         "five frames became one clip, and no frame was imported as a still");
        var seqClip = context.itemAt("Bench/Shots", "frame_001.png");
        assert.ok(seqClip, "the sequence sits in the bin its folder maps to");
        assert.equal(seqClip.numberedStills, true, "imported as numbered stills");
        clips.forEach(function (clip) {
            assert.match(context.importDateOf(clip) || "", /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, clip.name + " has an Import Date");
        });
        assert.deepEqual(context.events, [{ message: "Bin Sync: 2 imported into Bench/Stills, 1 into Bench/Shots", type: "info" }]);
        assert.equal(Object.values(state.sequences)[0].importedFrames, 5);

        var second = await tick();
        assert.ok(second.actions.every(function (a) { return a.type === "setLabel"; }), second.actions.map(function (a) { return a.type; }).join(","));
        assert.equal(context.itemAt("Bench/Stills", "a.png").getColorLabel(), 6, "an image is Rose");
        assert.equal(context.itemAt("Bench/Stills", "b.png").getColorLabel(), 6);
        assert.equal(seqClip.getColorLabel(), 1, "an image sequence is Iris");
        ["Bench", "Bench/Stills", "Bench/Shots"].forEach(function (binPath) {
            assert.equal(context.binAt(binPath).getColorLabel(), 0, binPath + " is not coloured");
        });
        assert.equal(context.events.length, 1, "a colour change is not an Events line");

        var third = await tick();
        assert.equal(third.actions.length, 0, "settled");
    } finally {
        fixture.remove(root);
    }
});

/* Rewrites "step 7: a grown sequence is re-read in place when you say yes" (ADR 0007). */
test("step 7: a grown sequence is re-read in place with no question, keeping its project item", async function () {
    var spec = {};
    for (var n = 1; n <= 5; n++) { spec["frame_00" + n + ".png"] = 10; }
    var root = fixture.makeTree(spec);
    fixture.ageTree(root, 60);
    var config = configModule.defaults({ settleMs: 0, sequenceQuietMs: 0, imageSequences: true });
    var context = fake.create({ projectPath: require("path").join(root, "bench.prproj") });
    var folder = foldersHelper.resolved(root, { target: { kind: "wrapper", binName: "Seq" }, looseFilesBin: null });
    var runner = step7Runner(context, config, folder);
    try {
        await runner.tick();
        var clip = context.itemAt("Seq", "frame_001.png");
        assert.ok(clip);
        await runner.tick();                                    /* its type colour (phase 5) */
        for (var m = 6; m <= 8; m++) { require("fs").writeFileSync(require("path").join(root, "frame_00" + m + ".png"), "x"); }
        fixture.ageTree(root, 60);
        var answered = await runner.tick();
        assert.deepEqual(answered.actions.map(function (a) { return a.type; }), ["extendSequence"]);
        var question = answered.actions[0];
        assert.ok(!question.needsApproval, "no question");
        assert.ok(context.log.indexOf("changeMediaPath:frame_001.png") >= 0, "re-pointed at its own first frame");
        assert.ok(clip.refreshed >= 1, "and refreshed");
        assert.equal(context.itemAt("Seq", "frame_001.png"), clip, "the same project item");
        assert.equal(context.allClips().length, 1);
        assert.equal(runner.state.sequences[question.seqKey].importedFrames, 8);
    } finally {
        fixture.remove(root);
    }
});

/* ---------- step 9: re-file and bins renamed in the project, through the real .jsx ---------- */

/* Like step7Runner, but the folder's settings can change between ticks and the whole plan result
   reaches the memory (renames followed, revision settled), as the panel hands it over. */
function step9Runner(context, config, folder) {
    var loopModule = require("../extension/engine/loop");
    var host = hostModule.createHost(context.invoke);
    var state = stateModule.emptyFolder();
    var previous = null;
    return {
        state: state,
        folder: folder,
        tick: async function () {
            var snapshot = await scanner.scan(folder.root, { config: config });
            var result = planner.plan({ snapshot: snapshot, previous: previous, project: await host.index(), state: state,
                                        config: config, folder: folder, now: Date.now() });
            var auto = loopModule.partitionActions(result, config).auto;
            var results = await host.apply(auto, config.batchSize);
            stateModule.applyPlanResult(state, { actions: auto, observations: result.observations, sequences: result.sequences,
                                                 binRenames: result.binRenames, appliedRevision: result.appliedRevision },
                                        results, snapshot);
            previous = snapshot;
            return result;
        }
    };
}

test("step 9 end to end: nest -> flatten, yes moves the items through the real move verb; a renamed bin is followed", async function () {
    var root = fixture.makeTree({ "a.wav": 10, "Hits/b.wav": 10, "Hits/Big/c.wav": 10 });
    fixture.ageTree(root, 60);
    var config = configModule.defaults({ settleMs: 0 });
    var context = fake.create({ projectPath: require("path").join(root, "bench.prproj") });
    var folder = foldersHelper.resolved(root, { target: { kind: "wrapper", binName: "SFX" }, looseFilesBin: null });
    var runner = step9Runner(context, config, folder);
    try {
        await runner.tick();
        assert.ok(context.itemAt("SFX/Hits/Big", "c.wav"));

        folder.folder.subfolders = "flatten";
        folder.folder.revision = 2;
        var asked = await runner.tick();
        var question = asked.actions.filter(function (a) { return a.type === "refile"; })[0];
        assert.equal(question.count, 2);
        assert.ok(context.itemAt("SFX/Hits", "b.wav"), "nothing moved before the yes");

        runner.state.approvals.refile = { decision: "approve", fingerprint: question.fingerprint };
        await runner.tick();
        assert.ok(context.itemAt("SFX", "b.wav") && context.itemAt("SFX", "c.wav"), "moved by the host");
        assert.equal(runner.state.files["Hits/Big/c.wav"].binPath, "SFX");
        await runner.tick();
        assert.equal(runner.state.appliedRevision, 2, "settled once nothing is left to move");
        assert.equal(runner.state.approvals.refile, undefined);

        context.binAt("SFX").name = "Sound FX";
        var dPath = require("path").join(root, "Hits", "d.wav");
        require("fs").writeFileSync(dPath, fixture.fileOf(dPath, 10));
        var old = new Date(Date.now() - 60000);
        require("fs").utimesSync(dPath, old, old);              /* settled; the others keep their dates */
        var after = await runner.tick();
        assert.deepEqual(after.binRenames, [{ from: "SFX", to: "Sound FX" }]);
        assert.ok(context.itemAt("Sound FX", "d.wav"), "the new file lands in the renamed bin");
        assert.equal(after.actions.filter(function (a) { return a.type === "ensureBin"; }).length, 0);
        assert.deepEqual(context.allBins().filter(function (b) { return /^SFX/.test(b); }), [], "SFX is not rebuilt");
        assert.deepEqual(runner.state.binAliases, { "SFX": "Sound FX" });
        await runner.tick();                                    /* d.wav's type colour (phase 5) */
        var quiet = await runner.tick();
        assert.deepEqual(quiet.actions.filter(function (a) { return a.type !== "removeBin"; }), [], "settled");
    } finally {
        fixture.remove(root);
    }
});
