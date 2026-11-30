/*
 * planner - the decision layer. Every sync rule in docs/archive/bin-sync-PLAN.md (section 14.5) has a test here, including the three that
 * exist because of mistakes made on a real project:
 *
 *   - a file must settle before it is imported         (half-written downloads)
 *   - a removal needs the whole grace window           (a flaky drive must not delete media)
 *   - adoption is silent, only MOVES are questions     (never fight the editor)
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var path = require("path");

var planner = require("../extension/engine/planner");
var configModule = require("../extension/engine/config");
var stateModule = require("../extension/engine/memory");
var fixture = require("./helpers/fixture");
var folders = require("./helpers/folders");

var ROOT = "C:\\fake-ads";
var OLD = Date.now() - 60000;      /* older than the settle window */
var NEW = Date.now() - 100;        /* just written */

function cfg() { return configModule.defaults({ settleMs: 3000 }); }
function snap(files) { return fixture.snapshotOf(ROOT, files); }
function f(size, mtimeMs) { return { size: size, mtimeMs: mtimeMs }; }
function run(o) {
    return planner.plan({
        snapshot: o.snapshot,
        previous: o.previous === undefined ? null : o.previous,
        project: o.project || { items: [], bins: [] },
        state: o.state || stateModule.emptyFolder(),
        config: cfg(),
        folder: o.folder || folders.resolved(ROOT),
        fileExists: o.fileExists,
        now: Date.now()
    });
}
function types(result) { return result.actions.map(function (a) { return a.type; }); }

/*
 * Every removal test needs one file that is still on disk somewhere else.
 *
 * An empty snapshot while the mirror holds recorded files is DELIBERATELY read as "the drive is not
 * mounted" and suppresses every removal - so without a live file these tests would be testing that
 * guard instead of the removal rule. The live file sits in its own folder so it cannot accidentally
 * keep a bin alive in the bin-removal tests.
 */
var LIVE_REL = "statics/keep.png";
function withLiveFile(state) {
    state.files[LIVE_REL] = { size: 10, mtimeMs: OLD, binPath: "statics", nodeId: "keep" };
    return state;
}
function snapWithLiveFile() { return snap({ "statics/keep.png": f(10, OLD) }); }
function liveItem() {
    return { nodeId: "keep", binPath: "statics", mediaPath: path.join(ROOT, LIVE_REL) };
}

/* A file that has been missing for long enough that the removal grace window is satisfied.
   The window is scans AND wall-clock time, so both have to be faked deliberately here. */
function markAbsent(state, rel, options) {
    var opts = options || {};
    state.absent[rel] = {
        sinceMs: Date.now() - (opts.ms === undefined ? 120000 : opts.ms),
        scans: opts.scans === undefined ? 20 : opts.scans
    };
    return state;
}

test("a settled new file becomes ensureBin + import, parents before children", function () {
    var result = run({ snapshot: snap({ "projects/A/clips/y.mp4": f(10, OLD) }) });

    assert.deepEqual(types(result), ["ensureBin", "ensureBin", "ensureBin", "import"]);
    assert.deepEqual(result.actions.slice(0, 3).map(function (a) { return a.binPath; }),
                     ["projects", "projects/A", "projects/A/clips"]);
    assert.equal(result.actions[3].binPath, "projects/A/clips");
    assert.equal(result.actions[3].mediaPath, path.join(ROOT, "projects/A/clips/y.mp4"));
    assert.equal(result.stats.imports, 1);
    assert.equal(result.stats.binsToCreate, 3);
});

test("a loose file at the root lands in the root bin", function () {
    var result = run({ snapshot: snap({ "loose.mp4": f(10, OLD) }) });
    assert.deepEqual(types(result), ["ensureBin", "import"]);
    assert.equal(result.actions[1].binPath, "ads");
});

test("a file first seen moments ago is left alone until it settles", function () {
    var result = run({ snapshot: snap({ "download.mp4": f(10, NEW) }) });
    assert.deepEqual(types(result), []);
    assert.equal(result.stats.unsettled, 1);
    assert.equal(result.stats.settled, 0);
});

test("a file still changing between two scans is left alone", function () {
    var result = run({
        previous: snap({ "download.mp4": f(10, OLD) }),
        snapshot: snap({ "download.mp4": f(20, NEW) })
    });
    assert.deepEqual(types(result), []);
    assert.equal(result.stats.unsettled, 1);
});

test("a file stable across two consecutive scans is imported", function () {
    var result = run({
        previous: snap({ "b-rolls/clip.mp4": f(10, OLD) }),
        snapshot: snap({ "b-rolls/clip.mp4": f(10, OLD) })
    });
    /* The bin does not exist yet, so it is created first - parents before children, always. */
    assert.deepEqual(types(result), ["ensureBin", "import"]);
    assert.equal(result.actions[1].binPath, "b-rolls");
});

test("an item already in the project is adopted where it is - never re-filed, never a question", function () {
    var result = run({
        snapshot: snap({ "b-rolls/x.mp4": f(10, OLD) }),
        project: {
            items: [{ nodeId: "n1", name: "x.mp4", binPath: "clips", mediaPath: path.join(ROOT, "b-rolls/x.mp4") }],
            bins: ["clips"]
        }
    });
    assert.deepEqual(types(result), []);
    assert.deepEqual(result.conflicts, []);
    assert.equal(result.observations.length, 1);
    assert.equal(result.observations[0].binPath, "clips");
    assert.equal(result.stats.adopts, 1);
});

test("an item the mirror tracks that MOVED is a question, not a correction", function () {
    var state = stateModule.emptyFolder();
    state.files["b-rolls/x.mp4"] = { size: 10, mtimeMs: OLD, binPath: "b-rolls", nodeId: "n1" };

    var result = run({
        snapshot: snap({ "b-rolls/x.mp4": f(10, OLD) }),
        project: {
            items: [{ nodeId: "n1", name: "x.mp4", binPath: "SELECTS", mediaPath: path.join(ROOT, "b-rolls/x.mp4") }],
            bins: ["b-rolls", "SELECTS"]
        },
        state: state
    });

    assert.deepEqual(types(result), []);
    assert.equal(result.conflicts.length, 1);
    assert.equal(result.conflicts[0].kind, "moved-in-project");
    assert.equal(result.conflicts[0].currentBin, "SELECTS");
    assert.equal(result.conflicts[0].expectedBin, "b-rolls");
});

/* One recorded file that has vanished from a tree that is otherwise fine. */
function disappearance(options) {
    var opts = options || {};
    var state = withLiveFile(stateModule.emptyFolder());
    state.files["b-rolls/x.mp4"] = { size: 10, mtimeMs: OLD, binPath: "b-rolls", nodeId: "n1",
                                     mediaPath: path.join(ROOT, "b-rolls/x.mp4") };
    if (opts.absence !== false) {
        state.absent["b-rolls/x.mp4"] = opts.absence || { sinceMs: Date.now() - 120000, scans: 20 };
    }
    if (opts.approval) {
        stateModule.setApproval(state, "b-rolls/x.mp4", opts.approval, planner.sizeTimeKey(10, OLD), "test");
    }
    if (opts.failures) { state.failures["b-rolls/x.mp4"] = opts.failures; }
    if (opts.retry) { state.retryRequested["b-rolls/x.mp4"] = true; }
    if (opts.binsCreated) { state.binsCreated = opts.binsCreated; }

    return {
        state: state,
        snapshot: snapWithLiveFile(),
        previous: snapWithLiveFile(),
        project: {
            items: [liveItem(), { nodeId: "n1", name: "x.mp4", binPath: "b-rolls",
                                  mediaPath: path.join(ROOT, "b-rolls/x.mp4") }],
            bins: ["b-rolls", "projects", "projects/A", "projects/A/clips"]
        }
    };
}

function planDisappearance(options) {
    var setup = disappearance(options);
    return run({ previous: setup.previous, snapshot: setup.snapshot, project: setup.project, state: setup.state });
}

test("a removal waits for the grace window - enough scans AND enough wall-clock time", function () {
    /* Nothing has recorded the absence yet -> defer. */
    var first = planDisappearance({ absence: false });
    assert.deepEqual(types(first), []);
    assert.equal(first.stats.removalsDeferred, 1);

    /* Missing plenty of times, but only for a few seconds: far too early to believe it. */
    var tooSoon = planDisappearance({ absence: { sinceMs: Date.now() - 6000, scans: 40 } });
    assert.deepEqual(types(tooSoon), []);
    assert.equal(tooSoon.stats.removalsDeferred, 1);

    /* Missing for long enough, but only glimpsed twice: not enough evidence either. */
    var tooFew = planDisappearance({ absence: { sinceMs: Date.now() - 120000, scans: 2 } });
    assert.deepEqual(types(tooFew), []);
    assert.equal(tooFew.stats.removalsDeferred, 1);

    /* Both windows satisfied -> proposed, and it is a question rather than an action. */
    var ready = planDisappearance();
    assert.deepEqual(types(ready), ["remove"]);
    assert.equal(ready.actions[0].nodeId, "n1");
    assert.equal(ready.actions[0].needsApproval, true, "removals never run unattended");
    assert.equal(ready.actions[0].fingerprint, planner.sizeTimeKey(10, OLD));
    assert.equal(ready.stats.removals, 1);
});

test("an unreadable or empty watched folder suppresses every removal and says why", function () {
    var project = disappearance().project;

    /* The drive is not mounted: the root cannot even be read. */
    var held = disappearance();
    held.state.binsCreated = ["b-rolls"];
    var unreadable = run({
        snapshot: { root: ROOT, scannedAt: Date.now(), files: {}, skipped: { folders: 0, files: 0 },
                    errors: ["watched root unreadable: ENOENT: no such file or directory"] },
        project: project, state: held.state
    });
    assert.deepEqual(types(unreadable), [], "no removals, and no bin deletions either");
    /* Both recorded files are unreachable here: the vanished one and the live one. */
    assert.equal(unreadable.stats.removalsBlocked, 2);
    assert.equal(unreadable.stats.binsToRemove, 0);
    assert.match(unreadable.warnings.join(" "), /could not be read/);

    /* The root reads fine but looks empty while the mirror holds recorded files: same answer. */
    var emptied = disappearance();
    emptied.state.binsCreated = ["b-rolls"];
    var empty = run({ snapshot: snap({}), project: project, state: emptied.state });
    assert.deepEqual(types(empty), []);
    assert.equal(empty.stats.removalsBlocked, 2);
    assert.equal(empty.stats.binsToRemove, 0);
    assert.match(empty.warnings.join(" "), /is the drive mounted/);
});

/* ---------- approvals: a question you already answered is not asked again ---------- */

test("a denied removal is remembered, not re-asked every cycle", function () {
    var denied = planDisappearance({ approval: "deny" });
    assert.deepEqual(types(denied), []);
    assert.equal(denied.stats.suppressed, 1);

    var approved = planDisappearance({ approval: "approve" });
    assert.deepEqual(types(approved), ["remove"], "an approved removal needs no further asking");
    assert.equal(approved.actions[0].needsApproval, false);
    assert.equal(approved.actions[0].force, false);

    var forced = planDisappearance({ approval: "force" });
    assert.equal(forced.actions[0].force, true, "only 'Remove anyway' sets force");
});

test("a decision about one file does not carry over to a different file at the same path", function () {
    var setup = disappearance({ approval: "deny" });
    setup.state.files["b-rolls/x.mp4"] = { size: 999, mtimeMs: OLD + 5000, binPath: "b-rolls", nodeId: "n1" };

    var result = run({ previous: setup.previous, snapshot: setup.snapshot, project: setup.project, state: setup.state });
    assert.deepEqual(types(result), ["remove"], "a different file deserves a fresh question");
    assert.equal(result.actions[0].needsApproval, true);
});

test("a rename is a question, and saying no falls back to a plain import", function () {
    var state = stateModule.emptyFolder();
    state.files["b-rolls/old.mp4"] = { size: 10, mtimeMs: OLD, binPath: "b-rolls", nodeId: "n1",
                                        mediaPath: path.join(ROOT, "b-rolls/old.mp4") };
    var project = {
        items: [{ nodeId: "n1", binPath: "b-rolls", mediaPath: path.join(ROOT, "b-rolls/old.mp4") }],
        bins: ["b-rolls"]
    };
    var input = {
        previous: snap({ "b-rolls/old.mp4": f(10, OLD) }),
        snapshot: snap({ "b-rolls/new.mp4": f(10, OLD) }),
        project: project,
        state: state
    };

    var question = run(input);
    assert.deepEqual(types(question), ["changePath"]);
    assert.equal(question.actions[0].needsApproval, true, "a re-point is never automatic");

    stateModule.setApproval(state, "b-rolls/new.mp4", "deny", planner.sizeTimeKey(10, OLD), "test");
    var denied = run(input);
    assert.deepEqual(types(denied), ["import"], "the file still has to reach the project somehow");
});

test("a replaced file is refreshed in place, not re-imported", function () {
    var state = stateModule.emptyFolder();
    state.files["b-rolls/x.mp4"] = { size: 10, mtimeMs: OLD, binPath: "b-rolls", nodeId: "n1" };
    var now = Date.now() - 5000;

    var result = run({
        previous: snap({ "b-rolls/x.mp4": f(20, now) }),
        snapshot: snap({ "b-rolls/x.mp4": f(20, now) }),
        project: {
            items: [{ nodeId: "n1", name: "x.mp4", binPath: "b-rolls", mediaPath: path.join(ROOT, "b-rolls/x.mp4") }],
            bins: ["b-rolls"]
        },
        state: state
    });

    assert.deepEqual(types(result), ["refresh"]);
    assert.equal(result.actions[0].nodeId, "n1");
    assert.equal(result.actions[0].update.size, 20);
    assert.equal(result.stats.refreshes, 1);
});

test("a bin the mirror created is removed once its folder is gone - after removals, deepest first", function () {
    var state = withLiveFile(stateModule.emptyFolder());
    state.binsCreated = ["b-rolls", "projects/A/clips"];
    state.files["b-rolls/x.mp4"] = { size: 10, mtimeMs: OLD, binPath: "b-rolls", nodeId: "n1" };
    markAbsent(state, "b-rolls/x.mp4");
    var project = {
        items: [liveItem(), { nodeId: "n1", name: "x.mp4", binPath: "b-rolls", mediaPath: path.join(ROOT, "b-rolls/x.mp4") }],
        bins: ["b-rolls", "projects", "projects/A", "projects/A/clips"]
    };

    var result = run({ previous: snapWithLiveFile(), snapshot: snapWithLiveFile(), project: project, state: state });

    assert.deepEqual(types(result), ["remove", "removeBin", "removeBin"]);
    assert.deepEqual(result.actions.slice(1).map(function (a) { return a.binPath; }),
                     ["projects/A/clips", "b-rolls"]);
    assert.equal(result.stats.binsToRemove, 2);
});

test("a bin holding an item you chose to keep is not offered for deletion", function () {
    /* Seen in Premiere: Keep it on a deleted file, then a question to delete the bin it sits in. */
    var state = withLiveFile(stateModule.emptyFolder());
    state.binsCreated = ["b-rolls", "projects/A/clips"];
    state.files["b-rolls/x.mp4"] = { size: 10, mtimeMs: OLD, binPath: "b-rolls", nodeId: "n1" };
    markAbsent(state, "b-rolls/x.mp4");
    stateModule.setApproval(state, "b-rolls/x.mp4", "deny", planner.sizeTimeKey(10, OLD), "test");
    var project = {
        items: [liveItem(), { nodeId: "n1", name: "x.mp4", binPath: "b-rolls", mediaPath: path.join(ROOT, "b-rolls/x.mp4") }],
        bins: ["b-rolls", "projects", "projects/A", "projects/A/clips"]
    };

    var result = run({ previous: snapWithLiveFile(), snapshot: snapWithLiveFile(), project: project, state: state });

    assert.deepEqual(result.actions.map(function (a) { return a.type + ":" + (a.binPath || a.rel); }),
                     ["removeBin:projects/A/clips"], "the kept item's bin stays; an empty one is still asked about");
});

test("an item you deleted in the project is a question, not a silent re-import", function () {
    var state = stateModule.emptyFolder();
    state.files["b-rolls/x.mp4"] = { size: 10, mtimeMs: OLD, binPath: "b-rolls", nodeId: "n1" };

    var result = run({
        snapshot: snap({ "b-rolls/x.mp4": f(10, OLD) }),
        project: { items: [], bins: ["b-rolls"] },
        state: state
    });

    assert.deepEqual(types(result), []);
    assert.equal(result.conflicts.length, 1);
    assert.equal(result.conflicts[0].kind, "removed-in-project");
});

test("pathless items (captions, subtitle presets, sequences) and foreign media are invisible", function () {
    var result = run({
        snapshot: snap({}),
        project: {
            items: [
                { nodeId: "cap1", name: "tiktok", binPath: "clips", mediaPath: "" },
                { nodeId: "seq1", name: "B2A4_26", binPath: "sequences", mediaPath: "" },
                { nodeId: "n2", name: "elsewhere.mp4", binPath: "other", mediaPath: "D:\\elsewhere\\x.mp4" }
            ],
            bins: ["clips", "sequences", "other"]
        }
    });
    assert.deepEqual(types(result), []);
    assert.deepEqual(result.conflicts, []);
    assert.deepEqual(result.observations, []);
});

test("a bin that already exists in the project is not re-created", function () {
    var result = run({
        snapshot: snap({ "b-rolls/x.mp4": f(10, OLD) }),
        project: { items: [], bins: ["b-rolls"] }
    });
    assert.deepEqual(types(result), ["import"]);
    assert.equal(result.stats.binsToCreate, 0);
});

test("the plan is deterministic: same input, same order", function () {
    var input = {
        snapshot: snap({ "b-rolls/b.mp4": f(1, OLD), "b-rolls/a.mp4": f(1, OLD), "statics/c.png": f(1, OLD) })
    };
    var first = types(run(input)).join(",");
    var second = types(run(input)).join(",");
    assert.equal(first, second);
    assert.deepEqual(run(input).actions.filter(function (a) { return a.type === "import"; })
        .map(function (a) { return a.rel; }), ["b-rolls/a.mp4", "b-rolls/b.mp4", "statics/c.png"]);
});

test("a file that looks broken or unfinished is never handed to Premiere", function () {
    /* Premiere shows a modal box for it despite suppressUI, and the whole cycle waits on a click. */
    var junk = { size: 10, mtimeMs: OLD, format: null, formatOk: false, unreadable: true, expects: "isobmff", suggestExtension: null };
    var result = run({ snapshot: snap({ "b-rolls/broken.mp4": junk }) });
    assert.deepEqual(types(result), [], "no import is attempted");
    assert.equal(result.stats.mismatched, 1);
    assert.equal(result.mismatched[0].rel, "b-rolls/broken.mp4");
    assert.equal(result.mismatched[0].unreadable, true);
});

test("a file whose contents contradict its name is never handed to Premiere", function () {
    /* Exactly the shape the scanner produces for statics/wallet.png: a JPEG wearing a .png name. */
    var liar = { size: 10, mtimeMs: OLD, format: "jpeg", formatOk: false, expects: "png", suggestExtension: ".jpg" };

    var result = run({ snapshot: snap({ "statics/wallet.png": liar }) });
    assert.deepEqual(types(result), [], "no import is attempted: it could only ever fail");
    assert.equal(result.stats.mismatched, 1);
    assert.equal(result.mismatched[0].rel, "statics/wallet.png");
    assert.equal(result.mismatched[0].detected, "jpeg");
    assert.equal(result.mismatched[0].suggestExtension, ".jpg");

    /* Once it is in the project - however it got there - there is nothing to complain about. */
    var present = run({
        snapshot: snap({ "statics/wallet.png": liar }),
        project: {
            items: [{ nodeId: "n1", binPath: "statics", mediaPath: path.join(ROOT, "statics/wallet.png") }],
            bins: ["statics"]
        }
    });
    assert.equal(present.stats.mismatched, 0);
    assert.deepEqual(types(present), []);
});

/* ---------- identity: the bug class that deleted a real project item ---------- */

test("identity comes from the fresh index, never from a stored nodeId", function () {
    var state = withLiveFile(stateModule.emptyFolder());
    /* Stored id is from a previous Premiere session (AAA); the project reports ZZZ now. */
    state.files["b-rolls/x.mp4"] = { size: 10, mtimeMs: OLD, binPath: "b-rolls", nodeId: "AAA", mediaPath: path.join(ROOT, "b-rolls/x.mp4") };
    markAbsent(state, "b-rolls/x.mp4");
    var project = {
        items: [liveItem(), { nodeId: "ZZZ", name: "x.mp4", binPath: "b-rolls", mediaPath: path.join(ROOT, "b-rolls/x.mp4") }],
        bins: ["b-rolls"]
    };

    var result = run({ previous: snapWithLiveFile(), snapshot: snapWithLiveFile(), project: project, state: state });
    assert.deepEqual(types(result), ["remove"]);
    assert.equal(result.actions[0].nodeId, "ZZZ", "the removal must target the id the project reports now");
});

test("a stale stored nodeId can never reach a different item", function () {
    var state = stateModule.emptyFolder();
    state.files["b-rolls/gone.mp4"] = { size: 10, mtimeMs: OLD, binPath: "b-rolls", nodeId: "AAA", mediaPath: path.join(ROOT, "b-rolls/gone.mp4") };
    /* The project does know AAA - as a completely different file. */
    var project = {
        items: [{ nodeId: "AAA", name: "other.mp4", binPath: "b-rolls", mediaPath: path.join(ROOT, "b-rolls/other.mp4") }],
        bins: ["b-rolls"]
    };

    var result = run({ previous: snap({}), snapshot: snap({}), project: project, state: state });
    assert.deepEqual(types(result), [], "nothing may be removed: that path is not in the project");
});

/* ---------- renames ---------- */

test("a rename is re-pointed in place so timeline references survive", function () {
    var state = stateModule.emptyFolder();
    state.files["b-rolls/old.mp4"] = { size: 10, mtimeMs: OLD, binPath: "b-rolls", nodeId: "n1", mediaPath: path.join(ROOT, "b-rolls/old.mp4") };
    var project = {
        items: [{ nodeId: "n1", name: "old.mp4", binPath: "b-rolls", mediaPath: path.join(ROOT, "b-rolls/old.mp4") }],
        bins: ["b-rolls"]
    };

    var result = run({
        previous: snap({ "b-rolls/old.mp4": f(10, OLD) }),
        snapshot: snap({ "b-rolls/new.mp4": f(10, OLD) }),      /* same size, same mtime: a move */
        project: project,
        state: state
    });

    assert.deepEqual(types(result), ["changePath"]);
    assert.equal(result.actions[0].nodeId, "n1");
    assert.equal(result.actions[0].fromRel, "b-rolls/old.mp4");
    assert.equal(result.actions[0].rel, "b-rolls/new.mp4");
    assert.equal(result.stats.renames, 1);
    assert.equal(result.stats.imports, 0);
    assert.equal(result.stats.removals, 0);
});

test("an ambiguous rename is no rename: it falls back to import + remove", function () {
    var state = stateModule.emptyFolder();
    state.files["b-rolls/a.mp4"] = { size: 10, mtimeMs: OLD, binPath: "b-rolls", nodeId: "n1", mediaPath: path.join(ROOT, "b-rolls/a.mp4") };
    state.files["b-rolls/b.mp4"] = { size: 10, mtimeMs: OLD, binPath: "b-rolls", nodeId: "n2", mediaPath: path.join(ROOT, "b-rolls/b.mp4") };
    var project = {
        items: [
            { nodeId: "n1", binPath: "b-rolls", mediaPath: path.join(ROOT, "b-rolls/a.mp4") },
            { nodeId: "n2", binPath: "b-rolls", mediaPath: path.join(ROOT, "b-rolls/b.mp4") }
        ],
        bins: ["b-rolls"]
    };

    var result = run({
        previous: snap({ "b-rolls/a.mp4": f(10, OLD), "b-rolls/b.mp4": f(10, OLD) }),
        snapshot: snap({ "b-rolls/c.mp4": f(10, OLD) }),
        project: project,
        state: state
    });

    assert.equal(result.stats.renames, 0, "two candidates with the same size+mtime is not evidence");
    assert.ok(result.actions.some(function (a) { return a.type === "import"; }));
});

/* ---------- a file moved on disk whose old item is offline and was never tracked ----------
   Found on B2A4_26 (2026-11-28): files moved into a subfolder after the first run. The project's
   items still point at the old place (offline), the mirror's memory had no record of them, so the
   size+mtime rename match never saw them and every one was planned as a second import. */

function offlineItem(nodeId, rel) {
    return { nodeId: nodeId, name: path.basename(rel), binPath: "refs", mediaPath: path.join(ROOT, rel) };
}

test("a moved file whose old item is offline is a re-point question, not a second import", function () {
    var result = run({
        snapshot: snap({ "refs/extra/girl 1.mp4": f(10, OLD) }),
        project: { items: [offlineItem("n1", "refs/girl 1.mp4")], bins: ["refs"] }
    });

    assert.deepEqual(types(result), ["changePath"], "no import, and no bin made for the new folder");
    var action = result.actions[0];
    assert.equal(action.needsApproval, true, "a re-point is never automatic");
    assert.equal(action.matchedBy, "name");
    assert.equal(action.nodeId, "n1");
    assert.equal(action.fromRel, "refs/girl 1.mp4");
    assert.equal(action.oldMediaPath, path.join(ROOT, "refs/girl 1.mp4"));
    assert.equal(action.mediaPath, path.join(ROOT, "refs/extra/girl 1.mp4"));
    assert.equal(action.update.binPath, "refs", "the item stays in the bin it is in");
    assert.equal(result.stats.renames, 1);
    assert.equal(result.stats.imports, 0);
});

test("the name match ignores case, as Windows does", function () {
    var result = run({
        snapshot: snap({ "refs/extra/Girl 1.MP4": f(10, OLD) }),
        project: { items: [offlineItem("n1", "refs/girl 1.mp4")], bins: ["refs"] }
    });
    assert.deepEqual(types(result), ["changePath"]);
});

test("no name match while the old file is still on disk: that is a copy, not a move", function () {
    var result = run({
        snapshot: snap({ "refs/extra/girl 1.mp4": f(10, OLD) }),
        project: { items: [offlineItem("n1", "refs/girl 1.mp4")], bins: ["refs"] },
        fileExists: function () { return true; }
    });
    assert.equal(result.stats.renames, 0);
    assert.equal(result.stats.imports, 1);
});

test("no name match when two offline items share the name, or two new files do", function () {
    var twoOld = run({
        snapshot: snap({ "refs/extra/girl 1.mp4": f(10, OLD) }),
        project: { items: [offlineItem("n1", "refs/girl 1.mp4"), offlineItem("n2", "old/girl 1.mp4")], bins: ["refs"] }
    });
    assert.equal(twoOld.stats.renames, 0, "which of the two? not evidence");
    assert.equal(twoOld.stats.imports, 1);

    var twoNew = run({
        snapshot: snap({ "refs/a/girl 1.mp4": f(10, OLD), "refs/b/girl 1.mp4": f(20, OLD) }),
        project: { items: [offlineItem("n1", "refs/girl 1.mp4")], bins: ["refs"] }
    });
    assert.equal(twoNew.stats.renames, 0);
    assert.equal(twoNew.stats.imports, 2);
});

test("an offline item outside the watch folder is never matched", function () {
    var outside = { nodeId: "n1", name: "girl 1.mp4", binPath: "refs", mediaPath: "D:\\elsewhere\\girl 1.mp4" };
    var result = run({
        snapshot: snap({ "refs/extra/girl 1.mp4": f(10, OLD) }),
        project: { items: [outside], bins: ["refs"] }
    });
    assert.equal(result.stats.renames, 0);
    assert.equal(result.stats.imports, 1);
});

test("saying no to the name match imports the file as a new item", function () {
    var state = stateModule.emptyFolder();
    stateModule.setApproval(state, "refs/extra/girl 1.mp4", "deny", planner.sizeTimeKey(10, OLD), "test");
    var result = run({
        snapshot: snap({ "refs/extra/girl 1.mp4": f(10, OLD) }),
        project: { items: [offlineItem("n1", "refs/girl 1.mp4")], bins: ["refs"] },
        state: state
    });
    assert.deepEqual(types(result), ["ensureBin", "import"]);
});

/* ---------- backoff: failing work must not hammer the host every three seconds ---------- */

test("a removal that keeps being refused is flagged, not retried forever", function () {
    var state = withLiveFile(stateModule.emptyFolder());
    state.files["b-rolls/x.mp4"] = { size: 10, mtimeMs: OLD, binPath: "b-rolls", nodeId: "n1", mediaPath: path.join(ROOT, "b-rolls/x.mp4") };
    state.failures["b-rolls/x.mp4"] = { attempts: 3, lastError: "item is used in a sequence" };
    markAbsent(state, "b-rolls/x.mp4");
    var project = {
        items: [liveItem(), { nodeId: "n1", binPath: "b-rolls", mediaPath: path.join(ROOT, "b-rolls/x.mp4") }],
        bins: ["b-rolls"]
    };

    var result = run({ previous: snapWithLiveFile(), snapshot: snapWithLiveFile(), project: project, state: state });
    assert.deepEqual(types(result), []);
    assert.equal(result.flagged.length, 1);
    assert.equal(result.flagged[0].reason, "removal keeps being refused");
    assert.equal(result.stats.flagged, 1);
});

test("a manual retry gets exactly one more attempt", function () {
    var state = withLiveFile(stateModule.emptyFolder());
    state.files["b-rolls/x.mp4"] = { size: 10, mtimeMs: OLD, binPath: "b-rolls", nodeId: "n1", mediaPath: path.join(ROOT, "b-rolls/x.mp4") };
    state.failures["b-rolls/x.mp4"] = { attempts: 5, lastError: "item is used in a sequence" };
    state.retryRequested["b-rolls/x.mp4"] = true;
    markAbsent(state, "b-rolls/x.mp4");
    var project = {
        items: [liveItem(), { nodeId: "n1", binPath: "b-rolls", mediaPath: path.join(ROOT, "b-rolls/x.mp4") }],
        bins: ["b-rolls"]
    };

    var result = run({ previous: snapWithLiveFile(), snapshot: snapWithLiveFile(), project: project, state: state });
    assert.deepEqual(types(result), ["remove"]);
    assert.equal(result.flagged.length, 0);
});

test("an import that keeps failing is flagged; below the threshold it is retried", function () {
    var state = stateModule.emptyFolder();
    state.failures["b-rolls/hard.mp4"] = { attempts: 3, lastError: "unsupported codec" };
    var givenUp = run({ snapshot: snap({ "b-rolls/hard.mp4": f(10, OLD) }), state: state });
    assert.deepEqual(types(givenUp), []);
    assert.equal(givenUp.flagged[0].reason, "import keeps failing");

    state.failures["b-rolls/hard.mp4"].attempts = 2;
    var stillTrying = run({ snapshot: snap({ "b-rolls/hard.mp4": f(10, OLD) }), state: state });
    assert.deepEqual(types(stillTrying), ["ensureBin", "import"]);
});

/* ---------- several watch folders (step 4) ---------- */

var SFX_ROOT = "C:\media\SFX";
var FOOTAGE_ROOT = "D:\shoot\Footage";
function sfxFolder(settings) {
    var s = { target: { kind: "wrapper", binName: "SFX" }, looseFilesBin: null };
    Object.keys(settings || {}).forEach(function (k) { s[k] = settings[k]; });
    return folders.resolved(SFX_ROOT, s, "f-sfx001");
}
function footageFolder(settings) {
    var s = { target: { kind: "bin", binPath: "Shoot" }, subfolders: "flatten", looseFilesBin: null };
    Object.keys(settings || {}).forEach(function (k) { s[k] = settings[k]; });
    return folders.resolved(FOOTAGE_ROOT, s, "f-foot01");
}

test("two folders holding the same file name: two imports, two bins, two media paths", function () {
    var files = { "Hits/boom.wav": f(10, OLD) };
    var a = run({ snapshot: fixture.snapshotOf(SFX_ROOT, files), folder: sfxFolder() });
    var b = run({ snapshot: fixture.snapshotOf(FOOTAGE_ROOT, files), folder: footageFolder() });

    var importA = a.actions.filter(function (x) { return x.type === "import"; });
    var importB = b.actions.filter(function (x) { return x.type === "import"; });
    assert.equal(importA.length, 1);
    assert.equal(importB.length, 1);
    assert.equal(importA[0].binPath, "SFX/Hits");
    assert.equal(importB[0].binPath, "Shoot");
    assert.equal(importA[0].mediaPath, path.join(SFX_ROOT, "Hits/boom.wav"));
    assert.equal(importB[0].mediaPath, path.join(FOOTAGE_ROOT, "Hits/boom.wav"));
});

test("a file of another folder in the project is not this folder's business", function () {
    /* The same relative path, already imported from folder B: folder A still imports its own. */
    var project = {
        items: [{ nodeId: "n1", binPath: "Shoot", mediaPath: path.join(FOOTAGE_ROOT, "Hits/boom.wav") }],
        bins: ["Shoot"]
    };
    var a = run({ snapshot: fixture.snapshotOf(SFX_ROOT, { "Hits/boom.wav": f(10, OLD) }), folder: sfxFolder(), project: project });
    assert.equal(a.stats.imports, 1);
    assert.equal(a.stats.adopts, 0);
});

test("folder A offline blocks only A's removals; B's still come up after the grace period", function () {
    function trackedState(root, bin) {
        var state = stateModule.emptyFolder();
        state.files["gone.wav"] = { size: 10, mtimeMs: OLD, binPath: bin, nodeId: "g", mediaPath: path.join(root, "gone.wav") };
        state.files["kept.wav"] = { size: 10, mtimeMs: OLD, binPath: bin, nodeId: "k", mediaPath: path.join(root, "kept.wav") };
        markAbsent(state, "gone.wav");
        return state;
    }
    function projectFor(root, bin) {
        return { items: [
            { nodeId: "g", binPath: bin, mediaPath: path.join(root, "gone.wav") },
            { nodeId: "k", binPath: bin, mediaPath: path.join(root, "kept.wav") }
        ], bins: [bin] };
    }

    var offline = fixture.snapshotOf(SFX_ROOT, {});
    offline.errors = ["watched root unreadable: ENOENT"];
    var a = run({ snapshot: offline, previous: offline, folder: sfxFolder(),
                  state: trackedState(SFX_ROOT, "SFX"), project: projectFor(SFX_ROOT, "SFX") });
    assert.deepEqual(types(a), [], "nothing at all is removed from an offline folder");
    assert.equal(a.stats.removalsBlocked, 2);

    var live = fixture.snapshotOf(FOOTAGE_ROOT, { "kept.wav": f(10, OLD) });
    var b = run({ snapshot: live, previous: live, folder: footageFolder(),
                  state: trackedState(FOOTAGE_ROOT, "Shoot"), project: projectFor(FOOTAGE_ROOT, "Shoot") });
    assert.deepEqual(types(b), ["remove"]);
    assert.equal(b.actions[0].rel, "gone.wav");
});

test("flatten: two files of the same name from different subfolders are both imported, by media path", function () {
    var result = run({
        snapshot: fixture.snapshotOf(FOOTAGE_ROOT, { "Day1/take.mp4": f(10, OLD), "Day2/take.mp4": f(10, OLD) }),
        folder: footageFolder()
    });
    var imports = result.actions.filter(function (x) { return x.type === "import"; });
    assert.deepEqual(imports.map(function (x) { return x.binPath; }), ["Shoot", "Shoot"]);
    assert.deepEqual(imports.map(function (x) { return x.mediaPath; }),
                     [path.join(FOOTAGE_ROOT, "Day1/take.mp4"), path.join(FOOTAGE_ROOT, "Day2/take.mp4")]);
    assert.deepEqual(result.actions.filter(function (x) { return x.type === "ensureBin"; }).map(function (x) { return x.binPath; }),
                     ["Shoot"]);
});

test("a root folder with no loose-files bin imports its loose files into the project root", function () {
    var result = run({
        snapshot: fixture.snapshotOf(SFX_ROOT, { "loose.wav": f(10, OLD) }),
        folder: folders.resolved(SFX_ROOT, { target: { kind: "root" }, looseFilesBin: null })
    });
    assert.deepEqual(types(result), ["import"], "no bin to create for the root");
    assert.equal(result.actions[0].binPath, "");
});

test("a folder's bins follow a recorded rename (binAliases)", function () {
    var state = stateModule.emptyFolder();
    state.binAliases = { "SFX": "Sound FX" };
    var result = run({
        snapshot: fixture.snapshotOf(SFX_ROOT, { "Hits/boom.wav": f(10, OLD) }),
        folder: sfxFolder(), state: state,
        project: { items: [], bins: ["Sound FX"] }
    });
    assert.deepEqual(result.actions.map(function (x) { return x.type + ":" + x.binPath; }),
                     ["ensureBin:Sound FX/Hits", "import:Sound FX/Hits"]);
});

test("the bins a folder fills always count as on disk: an empty wrapper or loose-files bin is not proposed for removal", function () {
    var state = stateModule.emptyFolder();
    state.binsCreated = ["SFX", "SFX/Old"];
    var result = run({ snapshot: fixture.snapshotOf(SFX_ROOT, { "a.wav": f(10, OLD) }), folder: sfxFolder(), state: state,
                       project: { items: [], bins: ["SFX", "SFX/Old"] } });
    assert.deepEqual(result.actions.filter(function (x) { return x.type === "removeBin"; }).map(function (x) { return x.binPath; }),
                     ["SFX/Old"], "the wrapper stays; its vanished subfolder's bin is a question");

    var v1 = stateModule.emptyFolder();
    v1.binsCreated = ["ads", "b-rolls"];
    var loose = run({ snapshot: snap({ "loose.mp4": f(10, OLD), "b-rolls/x.mp4": f(10, OLD) }), state: v1,
                      project: { items: [], bins: ["ads", "b-rolls"] } });
    assert.equal(loose.stats.binsToRemove, 0, "a loose-files bin with loose files in it is on disk");
});

test("every action, question and flag says which folder it belongs to", function () {
    var state = stateModule.emptyFolder();
    state.failures["Hits/bad.wav"] = { attempts: 3, lastError: "codec" };
    var result = run({
        snapshot: fixture.snapshotOf(SFX_ROOT, { "Hits/boom.wav": f(10, OLD), "Hits/bad.wav": f(10, OLD) }),
        folder: sfxFolder(), state: state
    });
    assert.ok(result.actions.length > 0);
    result.actions.forEach(function (x) { assert.equal(x.folderId, "f-sfx001", x.type); });
    assert.equal(result.flagged[0].folderId, "f-sfx001");
    assert.equal(result.folderId, "f-sfx001");
});

/* ---------- step 7: labels, Import Date, image sequences ---------- */

var sequencesModule = require("../extension/engine/sequences");

function sfxItem(rel, extra) {
    var item = { nodeId: "n-" + rel, binPath: "SFX", mediaPath: path.join(SFX_ROOT, rel) };
    Object.keys(extra || {}).forEach(function (k) { item[k] = extra[k]; });
    return item;
}
function tracked(state, rel, binPath) {
    state.files[rel] = { size: 10, mtimeMs: OLD, binPath: binPath || "SFX", nodeId: "n-" + rel };
    return state;
}

test("labels: a tracked item whose colour differs from the folder's gets setLabel, which runs by itself", function () {
    var state = tracked(tracked(stateModule.emptyFolder(), "a.wav"), "b.wav");
    var result = run({
        snapshot: fixture.snapshotOf(SFX_ROOT, { "a.wav": f(10, OLD), "b.wav": f(10, OLD) }),
        folder: sfxFolder({ label: 4 }), state: state,
        project: { items: [sfxItem("a.wav", { label: 2 }), sfxItem("b.wav", { label: 4 })], bins: ["SFX"] }
    });
    var labels = result.actions.filter(function (x) { return x.type === "setLabel"; });
    assert.equal(labels.length, 1, "only the one that differs");
    assert.equal(labels[0].label, 4);
    assert.equal(labels[0].mediaPath, path.join(SFX_ROOT, "a.wav"));
    assert.ok(!labels[0].needsApproval, "harmless (D12): no question");
    assert.equal(result.stats.labels, 1);
    assert.equal(configModule.defaults().autoApply.setLabel, true);
});

test("labels: no label set, or a colour the index could not read, means no setLabel", function () {
    var state = tracked(stateModule.emptyFolder(), "a.wav");
    var snapshot = fixture.snapshotOf(SFX_ROOT, { "a.wav": f(10, OLD) });
    var none = run({ snapshot: snapshot, folder: sfxFolder({ label: null }), state: state,
                     project: { items: [sfxItem("a.wav", { label: 2 })], bins: ["SFX"] } });
    assert.equal(none.actions.length, 0);
    var unknown = run({ snapshot: snapshot, folder: sfxFolder({ label: 4 }), state: state,
                        project: { items: [sfxItem("a.wav")], bins: ["SFX"] } });
    assert.equal(unknown.actions.length, 0);
});

test("labels: the bins the mirror made get the folder's colour too; a bin made by hand does not", function () {
    var state = tracked(stateModule.emptyFolder(), "a.wav");
    state.binsCreated = ["SFX"];
    var result = run({
        snapshot: fixture.snapshotOf(SFX_ROOT, { "a.wav": f(10, OLD) }),
        folder: sfxFolder({ label: 4 }), state: state,
        project: { items: [sfxItem("a.wav", { label: 4 })], bins: ["SFX", "Mine"], binLabels: { "SFX": 0, "Mine": 0 } }
    });
    assert.deepEqual(result.actions.map(function (x) { return x.type + ":" + (x.binPath || x.rel); }), ["setLabel:SFX"]);
    assert.equal(result.actions[0].target, "bin");
});

test("Import Date: every import carries the local time it was planned, as YYYY-MM-DD HH:MM", function () {
    var result = run({ snapshot: fixture.snapshotOf(SFX_ROOT, { "a.wav": f(10, OLD) }), folder: sfxFolder() });
    var imp = result.actions.filter(function (x) { return x.type === "import"; })[0];
    assert.match(imp.importDate, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    assert.equal(planner.importDateText(new Date(2026, 10, 27, 9, 5).getTime()), "2026-11-27 09:05");
});

function frameFiles(from, to, mtimeMs) {
    var out = {};
    for (var n = from; n <= to; n++) { out["Shots/frame_" + ("00" + n).slice(-3) + ".png"] = f(10, mtimeMs || OLD); }
    return out;
}
function quietState(files, extra) {
    var state = stateModule.emptyFolder();
    var run1 = sequencesModule.detect(files, { minFrames: 3 }).runs[0];
    state.sequences[run1.key] = sequencesModule.track(run1, files, null, Date.now() - 60000);
    Object.keys(extra || {}).forEach(function (k) { state.sequences[run1.key][k] = extra[k]; });
    return { state: state, key: run1.key };
}

test("sequences off: numbered stills are imported one by one, as before", function () {
    var result = run({ snapshot: fixture.snapshotOf(SFX_ROOT, frameFiles(1, 5)), folder: sfxFolder() });
    assert.equal(result.stats.imports, 5);
});

test("sequences: a run that is still changing is invisible - no stills, no sequence yet", function () {
    var result = run({ snapshot: fixture.snapshotOf(SFX_ROOT, frameFiles(1, 5)), folder: sfxFolder({ imageSequences: true }) });
    assert.equal(result.actions.length, 0, types(result).join(","));
    assert.equal(result.stats.sequencesWaiting, 1);
    assert.equal(result.sequences.length, 1, "the quiet clock is handed to memory");
});

test("sequences: a quiet run becomes ONE importSequence of its first frame, into the bin its folder maps to", function () {
    var files = frameFiles(1, 60);
    files["Shots/poster.png"] = f(10, OLD);
    var q = quietState(files);
    var result = run({ snapshot: fixture.snapshotOf(SFX_ROOT, files), folder: sfxFolder({ imageSequences: true }), state: q.state });
    assert.deepEqual(types(result).sort(), ["ensureBin", "ensureBin", "import", "importSequence"].sort());
    var seq = result.actions.filter(function (x) { return x.type === "importSequence"; })[0];
    assert.equal(seq.mediaPath, path.join(SFX_ROOT, "Shots/frame_001.png"));
    assert.equal(seq.binPath, "SFX/Shots");
    assert.equal(seq.frames, 60);
    assert.equal(seq.seqKey, q.key);
    assert.match(seq.importDate, /^\d{4}-/);
    assert.equal(result.actions.filter(function (x) { return x.type === "import"; })[0].rel, "Shots/poster.png",
                 "a still that is not part of a run imports as usual");
});

test("sequences: growth after import is a question; yes is remembered by frame count, no stays quiet", function () {
    var files = frameFiles(1, 90);
    var q = quietState(files, { importedFrames: 60 });
    var project = { items: [sfxItem("Shots/frame_001.png", { binPath: "SFX/Shots" })], bins: ["SFX", "SFX/Shots"] };
    var folder = sfxFolder({ imageSequences: true });
    var asked = run({ snapshot: fixture.snapshotOf(SFX_ROOT, files), folder: folder, state: q.state, project: project });
    assert.deepEqual(types(asked), ["extendSequence"]);
    var question = asked.actions[0];
    assert.equal(question.needsApproval, true);
    assert.equal(question.fromFrames, 60);
    assert.equal(question.frames, 90);
    assert.equal(question.name, "Shots/frame_[001-090].png");

    q.state.approvals["seq:" + q.key] = { decision: "approve", fingerprint: "90" };
    var yes = run({ snapshot: fixture.snapshotOf(SFX_ROOT, files), folder: folder, state: q.state, project: project });
    assert.equal(yes.actions[0].approved, true);
    assert.equal(yes.actions[0].needsApproval, false);

    q.state.approvals["seq:" + q.key] = { decision: "deny", fingerprint: "90" };
    var no = run({ snapshot: fixture.snapshotOf(SFX_ROOT, files), folder: folder, state: q.state, project: project });
    assert.equal(no.actions.length, 0);
});

test("sequences: frames removed after import are left alone, said as a warning", function () {
    var files = frameFiles(1, 40);
    var q = quietState(files, { importedFrames: 60 });
    var project = { items: [sfxItem("Shots/frame_001.png", { binPath: "SFX/Shots" })], bins: ["SFX", "SFX/Shots"] };
    var result = run({ snapshot: fixture.snapshotOf(SFX_ROOT, files), folder: sfxFolder({ imageSequences: true }),
                       state: q.state, project: project });
    assert.equal(result.actions.length, 0);
    assert.ok(result.warnings.some(function (w) { return /20 frames fewer/.test(w); }), result.warnings.join(" | "));
});

test("sequences: a first frame already in the project is adopted as the sequence, not imported again", function () {
    var files = frameFiles(1, 10);
    var q = quietState(files);
    var project = { items: [sfxItem("Shots/frame_001.png", { binPath: "Mine" })], bins: ["Mine"] };
    var result = run({ snapshot: fixture.snapshotOf(SFX_ROOT, files), folder: sfxFolder({ imageSequences: true }),
                       state: q.state, project: project });
    assert.equal(result.actions.length, 0, types(result).join(","));
    assert.equal(result.sequences[0].entry.importedFrames, 10);
});

test("labels: an imported sequence's clip is labelled like any other item", function () {
    var files = frameFiles(1, 10);
    var q = quietState(files, { importedFrames: 10 });
    var project = { items: [sfxItem("Shots/frame_001.png", { binPath: "SFX/Shots", label: 0 })], bins: ["SFX", "SFX/Shots"] };
    var result = run({ snapshot: fixture.snapshotOf(SFX_ROOT, files), folder: sfxFolder({ imageSequences: true, label: 4 }),
                       state: q.state, project: project });
    assert.deepEqual(types(result), ["setLabel"]);
    assert.equal(result.actions[0].mediaPath, path.join(SFX_ROOT, "Shots/frame_001.png"));
});

/* ---------- step 9: re-file (D12), following bin renames and deletions (D13) ---------- */

/* SFX mirrored with nest: a.wav in SFX, Hits/b.wav and Hits/Big/c.wav below it, all where the
   mirror put them, plus Hits/d.wav, which you moved into a bin of your own. */
function refileSetup() {
    var state = stateModule.emptyFolder();
    tracked(state, "a.wav", "SFX");
    tracked(state, "Hits/b.wav", "SFX/Hits");
    tracked(state, "Hits/Big/c.wav", "SFX/Hits/Big");
    tracked(state, "Hits/d.wav", "SFX/Hits");
    state.binsCreated = ["SFX", "SFX/Hits", "SFX/Hits/Big"];
    var files = { "a.wav": f(10, OLD), "Hits/b.wav": f(10, OLD), "Hits/Big/c.wav": f(10, OLD), "Hits/d.wav": f(10, OLD) };
    var project = {
        items: [sfxItem("a.wav"), sfxItem("Hits/b.wav", { binPath: "SFX/Hits" }),
                sfxItem("Hits/Big/c.wav", { binPath: "SFX/Hits/Big" }), sfxItem("Hits/d.wav", { binPath: "Mine" })],
        bins: ["SFX", "SFX/Hits", "SFX/Hits/Big", "Mine"]
    };
    return { state: state, files: files, project: project };
}

test("re-file: a placement change asks once, counting only the items still where the mirror put them", function () {
    var s = refileSetup();
    var result = run({ snapshot: fixture.snapshotOf(SFX_ROOT, s.files), project: s.project, state: s.state,
                       folder: sfxFolder({ subfolders: "flatten", revision: 2 }) });
    var questions = result.actions.filter(function (a) { return a.type === "refile"; });
    assert.equal(questions.length, 1, types(result).join(","));
    assert.equal(questions[0].count, 2, "b and c move; a is already in SFX; d was moved by hand");
    assert.equal(questions[0].needsApproval, true);
    assert.equal(questions[0].fingerprint, "2");
    assert.equal(result.actions.filter(function (a) { return a.type === "move"; }).length, 0, "nothing moves before a yes");
    assert.equal(result.appliedRevision, undefined, "still unanswered");
});

test("re-file: yes moves them, and only once they are all moved is the revision settled", function () {
    var s = refileSetup();
    s.state.approvals.refile = { decision: "approve", fingerprint: "2" };
    var folder = sfxFolder({ subfolders: "flatten", revision: 2 });
    var yes = run({ snapshot: fixture.snapshotOf(SFX_ROOT, s.files), project: s.project, state: s.state, folder: folder });
    var moves = yes.actions.filter(function (a) { return a.type === "move"; });
    assert.deepEqual(moves.map(function (m) { return m.rel + ">" + m.binPath; }).sort(), ["Hits/Big/c.wav>SFX", "Hits/b.wav>SFX"]);
    assert.ok(moves.every(function (m) { return m.approved === true && !m.needsApproval; }));
    assert.equal(moves[0].mediaPath, path.join(SFX_ROOT, moves[0].rel));
    assert.equal(yes.actions.filter(function (a) { return a.type === "refile"; }).length, 0);
    assert.equal(yes.appliedRevision, undefined, "not settled while moves are still to do");

    /* The moves landed. */
    s.state.files["Hits/b.wav"].binPath = "SFX";
    s.state.files["Hits/Big/c.wav"].binPath = "SFX";
    s.project.items[1].binPath = "SFX";
    s.project.items[2].binPath = "SFX";
    var after = run({ snapshot: fixture.snapshotOf(SFX_ROOT, s.files), project: s.project, state: s.state, folder: folder });
    assert.equal(after.appliedRevision, 2);
    assert.equal(after.actions.filter(function (a) { return a.type === "move" || a.type === "refile"; }).length, 0);
});

test("re-file: no settles the revision with no moves, and a new file follows the new setting", function () {
    var s = refileSetup();
    s.state.approvals.refile = { decision: "deny", fingerprint: "2" };
    s.files["Hits/new.wav"] = f(10, OLD);
    var result = run({ snapshot: fixture.snapshotOf(SFX_ROOT, s.files), project: s.project, state: s.state,
                       folder: sfxFolder({ subfolders: "flatten", revision: 2 }) });
    assert.equal(result.appliedRevision, 2);
    assert.equal(result.actions.filter(function (a) { return a.type === "move" || a.type === "refile"; }).length, 0);
    var imp = result.actions.filter(function (a) { return a.type === "import"; });
    assert.equal(imp.length, 1);
    assert.equal(imp[0].binPath, "SFX", "flattened");
    assert.equal(result.conflicts.filter(function (c) { return c.rel !== "Hits/d.wav"; }).length, 0,
                 "old items are not a conflict: they are where the mirror recorded them");
});

test("re-file: an answer about an older revision does not count for a newer one", function () {
    var s = refileSetup();
    s.state.approvals.refile = { decision: "deny", fingerprint: "2" };
    var result = run({ snapshot: fixture.snapshotOf(SFX_ROOT, s.files), project: s.project, state: s.state,
                       folder: sfxFolder({ subfolders: "flatten", revision: 3 }) });
    assert.equal(result.actions.filter(function (a) { return a.type === "refile"; }).length, 1);
    assert.equal(result.appliedRevision, undefined);
});

test("re-file: nothing to move settles the revision silently", function () {
    var state = stateModule.emptyFolder();
    var result = run({ snapshot: fixture.snapshotOf(SFX_ROOT, { "a.wav": f(10, OLD) }), state: state,
                       folder: sfxFolder({ subfolders: "flatten", revision: 4 }) });
    assert.equal(result.appliedRevision, 4);
    assert.equal(result.actions.filter(function (a) { return a.type === "refile"; }).length, 0);
});

test("a mirror bin that still holds items whose files are on disk is not proposed for deletion", function () {
    /* After "no" to re-filing nest -> flatten, SFX/Hits no longer maps to anything, but it still
       holds the mirror's own items: deleting it would only ever be refused. */
    var s = refileSetup();
    s.state.appliedRevision = 2;
    var result = run({ snapshot: fixture.snapshotOf(SFX_ROOT, s.files), project: s.project, state: s.state,
                       folder: sfxFolder({ subfolders: "flatten", revision: 2 }) });
    assert.equal(result.actions.filter(function (a) { return a.type === "removeBin"; }).length, 0, types(result).join(","));
});

/* SFX and SFX/Hits made by the mirror, one item in each, and two new files waiting. */
function binSetup() {
    var state = stateModule.emptyFolder();
    tracked(state, "a.wav", "SFX");
    tracked(state, "Hits/b.wav", "SFX/Hits");
    state.binsCreated = ["SFX", "SFX/Hits"];
    var files = { "a.wav": f(10, OLD), "Hits/b.wav": f(10, OLD), "new.wav": f(10, OLD), "Hits/new2.wav": f(10, OLD) };
    return { state: state, files: files };
}

test("bin renamed in the project: followed, no question, and new files go into the new name", function () {
    var s = binSetup();
    var project = {
        items: [sfxItem("a.wav", { binPath: "Sound FX" }), sfxItem("Hits/b.wav", { binPath: "Sound FX/Hits" })],
        bins: ["Sound FX", "Sound FX/Hits"]
    };
    var result = run({ snapshot: fixture.snapshotOf(SFX_ROOT, s.files), project: project, state: s.state, folder: sfxFolder() });
    assert.deepEqual(result.binRenames, [{ from: "SFX", to: "Sound FX" }]);
    assert.deepEqual(result.conflicts, []);
    assert.equal(result.actions.filter(function (a) { return a.type === "ensureBin"; }).length, 0, types(result).join(","));
    var bins = result.actions.filter(function (a) { return a.type === "import"; }).map(function (a) { return a.rel + ">" + a.binPath; }).sort();
    assert.deepEqual(bins, ["Hits/new2.wav>Sound FX/Hits", "new.wav>Sound FX"]);
    assert.equal(s.state.files["a.wav"].binPath, "SFX", "the planner changes nothing it was given");
});

test("a nested mirror bin renamed: followed below the same parent", function () {
    var s = binSetup();
    var project = {
        items: [sfxItem("a.wav"), sfxItem("Hits/b.wav", { binPath: "SFX/Bangs" })],
        bins: ["SFX", "SFX/Bangs"]
    };
    var result = run({ snapshot: fixture.snapshotOf(SFX_ROOT, s.files), project: project, state: s.state, folder: sfxFolder() });
    assert.deepEqual(result.binRenames, [{ from: "SFX/Hits", to: "SFX/Bangs" }]);
    assert.equal(result.actions.filter(function (a) { return a.rel === "Hits/new2.wav"; })[0].binPath, "SFX/Bangs");
});

test("ambiguous: items of a vanished bin split across two bins is not a rename - conflicts instead", function () {
    var s = binSetup();
    tracked(s.state, "Hits/c.wav", "SFX/Hits");
    s.files["Hits/c.wav"] = f(10, OLD);
    var project = {
        items: [sfxItem("a.wav"), sfxItem("Hits/b.wav", { binPath: "SFX/One" }), sfxItem("Hits/c.wav", { binPath: "SFX/Two" })],
        bins: ["SFX", "SFX/One", "SFX/Two"]
    };
    var result = run({ snapshot: fixture.snapshotOf(SFX_ROOT, s.files), project: project, state: s.state, folder: sfxFolder() });
    assert.deepEqual(result.binRenames || [], []);
    assert.equal(result.conflicts.filter(function (c) { return c.kind === "moved-in-project"; }).length, 2);
    assert.deepEqual(result.deletedBins || [], []);
});

test("bin deleted in the project with its items: the folder stops, no imports, and it says which bin", function () {
    var s = binSetup();
    var result = run({ snapshot: fixture.snapshotOf(SFX_ROOT, s.files), project: { items: [], bins: [] },
                       state: s.state, folder: sfxFolder() });
    assert.equal(result.actions.length, 0, types(result).join(","));
    assert.equal(result.conflicts.length, 0, "not a flood of removed-in-project conflicts");
    assert.deepEqual(result.deletedBins.map(function (d) { return d.binPath; }), ["SFX"]);
    assert.deepEqual(result.deletedBins[0].rels.sort(), ["Hits/b.wav", "a.wav"]);
});

test("a nested mirror bin deleted with its items: also stops the folder", function () {
    var s = binSetup();
    var result = run({ snapshot: fixture.snapshotOf(SFX_ROOT, s.files), project: { items: [sfxItem("a.wav")], bins: ["SFX"] },
                       state: s.state, folder: sfxFolder() });
    assert.deepEqual(result.deletedBins.map(function (d) { return d.binPath; }), ["SFX/Hits"]);
    assert.equal(result.actions.length, 0);
});

/* ---------- a big import asks first (redesign phase 2, L5, ADR 0005) ---------- */

/* n settled files spread over CamA, CamB and Audio: what a freshly copied shoot looks like. */
function shoot(n) {
    var files = {};
    var dirs = ["CamA", "CamB", "Audio"];
    for (var i = 0; i < n; i++) {
        files[dirs[i % 3] + "/clip" + String(1000 + i) + ".mov"] = f(10, OLD);
    }
    return files;
}
var SHOOT = folders.resolved(ROOT, { target: { kind: "wrapper", binName: "Shoot_Day2" }, looseFilesBin: null }, "f-shoot1");

test("a folder the mirror has never imported into, with more than 200 files to import, holds them as one bigImport question", function () {
    var result = run({ snapshot: snap(shoot(201)), folder: SHOOT });

    var held = result.actions.filter(function (a) { return a.type === "bigImport"; });
    assert.equal(held.length, 1, "one question for the whole folder");
    assert.equal(held[0].folderId, "f-shoot1");
    assert.equal(held[0].count, 201);
    assert.equal(held[0].needsApproval, true);
    /* screens.md section 4 shows three placements, one per subfolder: "Shoot_Day2 ▸ CamA ▸ A014_C003.mov". */
    assert.deepEqual(held[0].examples, [
        { binPath: "Shoot_Day2/Audio", name: "clip1002.mov" },
        { binPath: "Shoot_Day2/CamA", name: "clip1000.mov" },
        { binPath: "Shoot_Day2/CamB", name: "clip1001.mov" }
    ]);
    assert.equal(held[0].subfolderBins, 3, "with its 3 subfolders kept as bins inside it");
    assert.deepEqual(types(result).filter(function (t) { return t === "import" || t === "ensureBin"; }), [],
                     "no bins and no imports before the answer");
});

test("exactly 200 files import without asking", function () {
    var result = run({ snapshot: snap(shoot(200)), folder: SHOOT });
    assert.equal(types(result).indexOf("bigImport"), -1, "no question");
    assert.equal(types(result).filter(function (t) { return t === "import"; }).length, 200);
    assert.equal(configModule.defaults().bigImportFiles, 200, "the limit is a setting, 200 by default");
});

test("files already in the project are adopted, not counted toward a big import", function () {
    var files = shoot(250);
    var inProject = Object.keys(files).sort().slice(0, 60).map(function (rel) {
        return { nodeId: "n-" + rel, binPath: "Selects", mediaPath: path.join(ROOT, rel) };
    });
    var small = run({ snapshot: snap(files), folder: SHOOT, project: { items: inProject, bins: ["Selects"] } });
    assert.equal(types(small).indexOf("bigImport"), -1, "190 new files: no question");
    assert.equal(small.stats.adopts, 60);
    assert.equal(small.stats.imports, 190);

    var bigger = shoot(271);
    var held = run({ snapshot: snap(bigger), folder: SHOOT, project: { items: inProject, bins: ["Selects"] } });
    var question = held.actions.filter(function (a) { return a.type === "bigImport"; })[0];
    assert.ok(question, "211 new files: asked");
    assert.equal(question.count, 211, "the 60 already in the project are not counted");
    assert.equal(held.stats.adopts, 60, "they are still adopted where they are");
    assert.deepEqual(held.observations, [],
        "written down only after the answer, so the folder still counts as never imported into");
});

test("once bigImport is approved, the folder imports as usual", function () {
    var state = stateModule.emptyFolder();
    stateModule.setApproval(state, "bigImport", "approve", "", "bigImport");
    var result = run({ snapshot: snap(shoot(201)), folder: SHOOT, state: state });
    assert.equal(types(result).indexOf("bigImport"), -1, "not asked again");
    assert.equal(types(result).filter(function (t) { return t === "import"; }).length, 201);
    assert.ok(types(result).indexOf("ensureBin") >= 0, "its bins are made");

    var denied = stateModule.emptyFolder();
    stateModule.setApproval(denied, "bigImport", "deny", "", "bigImport");
    assert.ok(types(run({ snapshot: snap(shoot(201)), folder: SHOOT, state: denied })).indexOf("bigImport") >= 0,
              "anything but a yes keeps it held");
});


/* ---------- every folder gets a bin (simple redesign phase 2, D5) ---------- */

test("a folder with binForEveryFolder gets a bin for each folder on disk, empty ones too, and keeps them", function () {
    var folder = folders.resolved(ROOT, { target: { kind: "root" }, looseFilesBin: null, binForEveryFolder: true }, "home");
    var snapshot = snap({ "0 - Export/a.mp4": f(10, OLD) });
    snapshot.dirs = ["0 - Export", "2 - Footages", "2 - Footages/BROLL", "4 - Other"];
    var result = run({ snapshot: snapshot, folder: folder });
    assert.deepEqual(result.actions.filter(function (a) { return a.type === "ensureBin"; }).map(function (a) { return a.binPath; }),
                     ["0 - Export", "2 - Footages", "4 - Other", "2 - Footages/BROLL"]);

    /* Made earlier and still on disk: not an orphan to delete. */
    var state = stateModule.emptyFolder();
    state.binsCreated = ["4 - Other"];
    var later = run({ snapshot: snapshot, folder: folder, state: state,
                      project: { items: [], bins: ["0 - Export", "2 - Footages", "2 - Footages/BROLL", "4 - Other"] } });
    assert.deepEqual(types(later).filter(function (t) { return t === "removeBin" || t === "ensureBin"; }), []);
});

test("a folder without binForEveryFolder still makes bins only for its files (hand-made setups, D7)", function () {
    var snapshot = snap({ "b-rolls/a.mp4": f(10, OLD) });
    snapshot.dirs = ["b-rolls", "empty"];
    var result = run({ snapshot: snapshot });
    assert.deepEqual(result.actions.filter(function (a) { return a.type === "ensureBin"; }).map(function (a) { return a.binPath; }),
                     ["b-rolls"]);
});
