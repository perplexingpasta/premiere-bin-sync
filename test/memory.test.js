/*
 * memory - what survives a restart, one file per project, one block per watch folder.
 * Losing a file costs nothing (everything is adopted again); remembering a failed action would be
 * worse, because the mirror would think it had already done the work. And opening one project must
 * never cost another project its memory: that is the bug v1 shipped with.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var os = require("os");
var path = require("path");

var memory = require("../extension/engine/memory");

var PROJECT_A = "C:\\Edits\\A\\A.prproj";
var PROJECT_B = "D:\\Other\\B.prproj";

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), "binsync-memory-")); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* temp */ } }

/* ---------- one file per project ---------- */

test("memory: the key is the first 16 hex of SHA-1 of the normalized project path", function () {
    var key = memory.projectKey(PROJECT_A);
    assert.match(key, /^[0-9a-f]{16}$/);
    assert.equal(memory.projectKey("c:/edits/a/A.PRPROJ"), key, "case and slashes do not make a new project");
    assert.notEqual(memory.projectKey(PROJECT_B), key);
    assert.equal(path.basename(memory.memoryPath("X", PROJECT_A)), key + ".json");
    assert.equal(path.basename(path.dirname(memory.memoryPath("X", PROJECT_A))), "projects");
});

test("memory: a project never seen before starts empty", function () {
    var dir = tmpDir();
    try {
        var loaded = memory.load(dir, PROJECT_A);
        assert.equal(loaded.memory.version, 2);
        assert.equal(loaded.memory.projectPath, "c:/edits/a/a.prproj");
        assert.deepEqual(loaded.memory.folders, {});
        assert.equal(loaded.memory.lastStartedAt, 0);
        assert.match(loaded.notes.join(" "), /no memory/);
    } finally { cleanup(dir); }
});

test("memory: two projects keep separate files, and switching A -> B -> A keeps A intact", function () {
    var dir = tmpDir();
    try {
        var a = memory.load(dir, PROJECT_A).memory;
        memory.folder(a, "f-aaaaaa").files["b-rolls/x.mp4"] = { size: 1, mtimeMs: 1, binPath: "b-rolls" };
        memory.folder(a, "f-aaaaaa").binsCreated.push("b-rolls");
        memory.save(dir, a);

        var b = memory.load(dir, PROJECT_B).memory;
        assert.deepEqual(b.folders, {}, "B knows nothing of A's files");
        memory.folder(b, "f-bbbbbb").files["music/y.wav"] = { size: 2, mtimeMs: 2, binPath: "music" };
        memory.save(dir, b);

        var again = memory.load(dir, PROJECT_A).memory;
        assert.deepEqual(Object.keys(again.folders), ["f-aaaaaa"]);
        assert.equal(again.folders["f-aaaaaa"].files["b-rolls/x.mp4"].binPath, "b-rolls");
        assert.deepEqual(again.folders["f-aaaaaa"].binsCreated, ["b-rolls"]);
        assert.equal(fs.readdirSync(path.join(dir, "projects")).length, 2);
    } finally { cleanup(dir); }
});

test("memory: save is atomic and stores the project path in clear text", function () {
    var dir = tmpDir();
    try {
        var m = memory.load(dir, PROJECT_A).memory;
        var file = memory.save(dir, m);
        assert.equal(file, memory.memoryPath(dir, PROJECT_A));
        assert.deepEqual(fs.readdirSync(path.dirname(file)), [path.basename(file)], "temp file renamed away");
        assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).projectPath, "c:/edits/a/a.prproj");
    } finally { cleanup(dir); }
});

test("memory: a key collision with a different projectPath starts empty, and moves the other aside", function () {
    var dir = tmpDir();
    try {
        var file = memory.memoryPath(dir, PROJECT_A);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        var other = memory.emptyMemory("c:/somewhere/else.prproj");
        memory.folder(other, "f-cccccc").files["z.mp4"] = { size: 1, mtimeMs: 1, binPath: "z" };
        fs.writeFileSync(file, JSON.stringify(other));

        var loaded = memory.load(dir, PROJECT_A);
        assert.deepEqual(loaded.memory.folders, {});
        assert.equal(loaded.memory.projectPath, "c:/edits/a/a.prproj");
        assert.match(loaded.notes.join(" "), /different project/);
        var aside = fs.readdirSync(path.dirname(file)).filter(function (n) { return /other-project/.test(n); });
        assert.equal(aside.length, 1, "the other project's memory is kept, not overwritten");
    } finally { cleanup(dir); }
});

test("memory: corrupt JSON is moved aside, never deleted", function () {
    var dir = tmpDir();
    try {
        var file = memory.memoryPath(dir, PROJECT_A);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, "{ this is not json");

        var loaded = memory.load(dir, PROJECT_A);
        assert.deepEqual(loaded.memory.folders, {});
        assert.match(loaded.notes.join(" "), /corrupt/);
        assert.equal(fs.existsSync(file), false);
        var aside = fs.readdirSync(path.dirname(file)).filter(function (n) { return n.indexOf("corrupt") !== -1; });
        assert.equal(aside.length, 1, "the damaged file should still be on disk to inspect");
    } finally { cleanup(dir); }
});

test("memory: an unknown version starts fresh rather than guessing", function () {
    var dir = tmpDir();
    try {
        var file = memory.memoryPath(dir, PROJECT_A);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify({ version: 99, projectPath: "c:/edits/a/a.prproj", folders: { x: {} } }));

        var loaded = memory.load(dir, PROJECT_A);
        assert.deepEqual(loaded.memory.folders, {});
        assert.match(loaded.notes.join(" "), /version/);
    } finally { cleanup(dir); }
});

test("memory: a folder block written before a field existed still loads with it", function () {
    var dir = tmpDir();
    try {
        var file = memory.memoryPath(dir, PROJECT_A);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify({
            version: 2, projectPath: "c:/edits/a/a.prproj",
            folders: { "f-aaaaaa": { files: { "x.mp4": { size: 1 } } } }
        }));
        var block = memory.load(dir, PROJECT_A).memory.folders["f-aaaaaa"];
        assert.equal(block.files["x.mp4"].size, 1);
        assert.deepEqual(block.approvals, {});
        assert.deepEqual(block.absent, {});
        assert.deepEqual(block.binsCreated, []);
        assert.deepEqual(block.binAliases, {});
    } finally { cleanup(dir); }
});

test("memory: the v1 state.json is retired exactly once, and never read", function () {
    var dir = tmpDir();
    try {
        var legacy = path.join(dir, "state.json");
        fs.writeFileSync(legacy, JSON.stringify({ version: 1, files: { "x.mp4": { size: 1 } } }));

        var first = memory.load(dir, PROJECT_A);
        assert.deepEqual(first.memory.folders, {}, "v1 records are not migrated");
        assert.equal(fs.existsSync(legacy), false);
        assert.equal(fs.existsSync(path.join(dir, "state.v1-retired.json")), true);
        assert.match(first.notes.join(" "), /retired/);

        var second = memory.load(dir, PROJECT_B);
        assert.doesNotMatch(second.notes.join(" "), /retired/);
        assert.deepEqual(fs.readdirSync(dir).sort(), ["state.v1-retired.json"]);
    } finally { cleanup(dir); }
});

test("memory: a read-only load changes nothing on disk", function () {
    var dir = tmpDir();
    try {
        fs.writeFileSync(path.join(dir, "state.json"), "{}");
        var file = memory.memoryPath(dir, PROJECT_A);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, "{ broken");
        memory.load(dir, PROJECT_A, { readOnly: true });
        assert.equal(fs.existsSync(path.join(dir, "state.json")), true);
        assert.equal(fs.readFileSync(file, "utf8"), "{ broken");
    } finally { cleanup(dir); }
});

test("memory: there is no ensureProject any more - nothing is ever wiped on a project change", function () {
    assert.equal(memory.ensureProject, undefined);
});

/* ---------- a folder block: the v1 rules, unchanged ---------- */

function freshBlock() { return memory.emptyFolder(); }
function freshCounters() { return memory.emptyMemory("c:/x.prproj").counters; }

test("memory: only host-confirmed actions are remembered", function () {
    var block = freshBlock();
    var counters = freshCounters();
    block.files["b-rolls/gone.mp4"] = { nodeId: "n2", binPath: "b-rolls", size: 1, mtimeMs: 1 };
    block.files["b-rolls/changed.mp4"] = { nodeId: "n3", binPath: "b-rolls", size: 1, mtimeMs: 1 };
    block.binsCreated = ["old-bin"];

    var planResult = {
        observations: [{ rel: "b-rolls/seen.mp4", nodeId: "n9", binPath: "b-rolls", size: 5, mtimeMs: 1 }],
        actions: [
            { type: "ensureBin", binPath: "b-rolls", update: { binPath: "b-rolls", createdBin: true } },
            { type: "import", rel: "b-rolls/new.mp4", mediaPath: "C:\\ads\\b-rolls\\new.mp4", binPath: "b-rolls", update: { rel: "b-rolls/new.mp4", binPath: "b-rolls" } },
            { type: "remove", rel: "b-rolls/gone.mp4", nodeId: "n2", update: { rel: "b-rolls/gone.mp4", remove: true } },
            { type: "refresh", rel: "b-rolls/changed.mp4", nodeId: "n3", update: { rel: "b-rolls/changed.mp4", nodeId: "n3", binPath: "b-rolls" } },
            { type: "removeBin", binPath: "old-bin", update: { binPath: "old-bin", removeBin: true } }
        ],
        conflicts: [],
        stats: { imports: 1, refreshes: 1, removals: 1, conflicts: 0 }
    };
    var hostResults = {
        0: { status: "ok", payload: "created:b-rolls" },
        1: { status: "ok", payload: "node-42" },
        2: { status: "refuse", payload: "item is used in a sequence" },
        3: { status: "ok", payload: "node-3" },
        4: { status: "ok", payload: "old-bin" }
    };
    var snapshot = { files: { "b-rolls/new.mp4": { size: 7, mtimeMs: 2 }, "b-rolls/changed.mp4": { size: 9, mtimeMs: 3 } } };

    var applied = memory.applyPlanResult(block, planResult, hostResults, snapshot, counters);

    assert.equal(block.files["b-rolls/new.mp4"].nodeId, "node-42");
    assert.equal(block.files["b-rolls/new.mp4"].size, 7);
    assert.equal(block.files["b-rolls/new.mp4"].binPath, "b-rolls");
    assert.ok(block.files["b-rolls/gone.mp4"], "a refused removal must leave the memory untouched");
    /* ADR 0007: refused because a sequence uses it = kept, the record "Keep them" makes; not a failure. */
    assert.equal(block.approvals["b-rolls/gone.mp4"].decision, "deny");
    assert.deepEqual(applied.kept, ["b-rolls/gone.mp4"]);
    assert.equal(block.failures["b-rolls/gone.mp4"], undefined);
    assert.equal(block.files["b-rolls/changed.mp4"].size, 9);
    assert.deepEqual(block.binsCreated, ["b-rolls"]);
    assert.equal(block.files["b-rolls/seen.mp4"].binPath, "b-rolls");

    assert.equal(applied.failed, 0);
    assert.equal(applied.actions, 4);
    assert.equal(applied.observations, 1);
    assert.equal(counters.imports, 1, "the counters are the project's, passed in");
    assert.equal(counters.failed, 0);
});

test("memory: a successful ensureBin is recorded as created by the mirror", function () {
    var block = freshBlock();
    var planResult = {
        observations: [],
        actions: [{ type: "ensureBin", binPath: "b-rolls", update: { binPath: "b-rolls", createdBin: true } }],
        conflicts: [],
        stats: {}
    };
    memory.applyPlanResult(block, planResult, { 0: { status: "ok", payload: "existing:b-rolls" } }, { files: {} }, freshCounters());
    assert.deepEqual(block.binsCreated, ["b-rolls"]);
});

test("memory: failures are counted per path, cleared by success", function () {
    var block = freshBlock();
    var counters = freshCounters();
    block.files["b-rolls/x.mp4"] = { nodeId: "n1", binPath: "b-rolls", size: 1, mtimeMs: 1 };
    var planResult = {
        observations: [], conflicts: [], stats: {},
        actions: [{ type: "refresh", rel: "b-rolls/x.mp4", nodeId: "n1", update: { rel: "b-rolls/x.mp4", nodeId: "n1", binPath: "b-rolls" } }]
    };
    var snapshot = { files: { "b-rolls/x.mp4": { size: 2, mtimeMs: 2 } } };

    memory.applyPlanResult(block, planResult, { 0: { status: "fail", payload: "file locked" } }, snapshot, counters);
    assert.equal(block.failures["b-rolls/x.mp4"].attempts, 1);
    assert.equal(block.failures["b-rolls/x.mp4"].lastError, "file locked");

    memory.applyPlanResult(block, planResult, { 0: { status: "fail", payload: "file locked" } }, snapshot, counters);
    assert.equal(block.failures["b-rolls/x.mp4"].attempts, 2);

    block.retryRequested["b-rolls/x.mp4"] = true;
    memory.applyPlanResult(block, planResult, { 0: { status: "ok", payload: "n1" } }, snapshot, counters);
    assert.equal(block.failures["b-rolls/x.mp4"], undefined);
    assert.equal(block.retryRequested["b-rolls/x.mp4"], undefined);
    assert.equal(block.files["b-rolls/x.mp4"].size, 2);
});

test("memory: a retry that fails again is used up, so it is not tried every check", function () {
    var block = freshBlock();
    var counters = freshCounters();
    var planResult = { actions: [{ type: "import", rel: "b-rolls/x.mp4", binPath: "b-rolls" }] };
    var snapshot = { files: { "b-rolls/x.mp4": { size: 2, mtimeMs: 2 } } };

    block.failures["b-rolls/x.mp4"] = { attempts: 3, lastError: "imported but no project item points at that path" };
    block.retryRequested["b-rolls/x.mp4"] = true;
    memory.applyPlanResult(block, planResult, { 0: { status: "fail", payload: "imported but no project item points at that path" } },
                           snapshot, counters);
    assert.equal(block.retryRequested["b-rolls/x.mp4"], undefined);
    assert.equal(block.failures["b-rolls/x.mp4"].attempts, 4);
});

test("memory: an import reporting no nodeId is a failure, not a memory", function () {
    var block = freshBlock();
    var planResult = {
        observations: [], conflicts: [], stats: {},
        actions: [{ type: "import", rel: "b-rolls/new.mp4", mediaPath: "C:\\ads\\b-rolls\\new.mp4", binPath: "b-rolls", update: { rel: "b-rolls/new.mp4", binPath: "b-rolls" } }]
    };
    var applied = memory.applyPlanResult(block, planResult, { 0: { status: "ok", payload: "" } },
        { files: { "b-rolls/new.mp4": { size: 3, mtimeMs: 3 } } }, freshCounters());
    assert.equal(applied.failed, 1);
    assert.equal(block.files["b-rolls/new.mp4"], undefined);
    assert.equal(block.failures["b-rolls/new.mp4"].attempts, 1);
});

test("memory: changePath moves the entry to the new path and forgets the old one", function () {
    var block = freshBlock();
    var counters = freshCounters();
    block.files["b-rolls/old.mp4"] = { nodeId: "n1", binPath: "b-rolls", size: 1, mtimeMs: 1 };
    var planResult = {
        observations: [], conflicts: [], stats: {},
        actions: [{
            type: "changePath", rel: "b-rolls/new.mp4", fromRel: "b-rolls/old.mp4", nodeId: "n1",
            mediaPath: "C:\\ads\\b-rolls\\new.mp4",
            update: { rel: "b-rolls/new.mp4", removeRel: "b-rolls/old.mp4", nodeId: "n1", binPath: "b-rolls", mediaPath: "C:\\ads\\b-rolls\\new.mp4" }
        }]
    };
    memory.applyPlanResult(block, planResult, { 0: { status: "ok", payload: "n1" } },
        { files: { "b-rolls/new.mp4": { size: 5, mtimeMs: 9 } } }, counters);
    assert.equal(block.files["b-rolls/old.mp4"], undefined);
    assert.equal(block.files["b-rolls/new.mp4"].nodeId, "n1");
    assert.equal(block.files["b-rolls/new.mp4"].size, 5);
    assert.equal(counters.renames, 1);
});

test("memory: a file that is on disk but cannot import loses its failure record", function () {
    var block = freshBlock();
    block.failures["statics/hoodie.jpg"] = { attempts: 3, lastError: "imported but no project item points at that path" };
    block.retryRequested["statics/hoodie.jpg"] = true;
    memory.applyPlanResult(block, {
        observations: [], actions: [], conflicts: [],
        mismatched: [{ rel: "statics/hoodie.jpg", detected: "webp", expects: "jpeg", suggestExtension: ".webp" }],
        stats: { mismatched: 1 }
    }, {}, { files: {} }, freshCounters());
    assert.equal(block.failures["statics/hoodie.jpg"], undefined);
    assert.equal(block.retryRequested["statics/hoodie.jpg"], undefined);
});

test("memory: a re-pointed rename forgets the old path's failures too", function () {
    var block = freshBlock();
    block.files["statics/wallet(1).png"] = { nodeId: "n1", binPath: "statics", size: 10, mtimeMs: 1 };
    block.failures["statics/wallet(1).png"] = { attempts: 2, lastError: "file locked" };
    block.retryRequested["statics/wallet(1).png"] = true;
    memory.applyPlanResult(block, {
        observations: [], conflicts: [], stats: {},
        actions: [{
            type: "changePath", rel: "statics/wallet.png", nodeId: "n1",
            mediaPath: "C:\\ads\\statics\\wallet.png",
            update: { rel: "statics/wallet.png", removeRel: "statics/wallet(1).png", nodeId: "n1", binPath: "statics", mediaPath: "C:\\ads\\statics\\wallet.png" }
        }]
    }, { 0: { status: "ok", payload: "n1" } }, { files: {} }, freshCounters());
    assert.equal(block.files["statics/wallet.png"].binPath, "statics");
    assert.equal(block.files["statics/wallet(1).png"], undefined);
    assert.equal(block.failures["statics/wallet(1).png"], undefined);
});

/* ---------- absence: the counter that stands between a flaky drive and a removed item ---------- */

test("memory: absence is counted in scans and timed, cleared the moment the file returns", function () {
    var block = freshBlock();
    block.files["b-rolls/x.mp4"] = { nodeId: "n1", binPath: "b-rolls", size: 1, mtimeMs: 1 };
    block.files["b-rolls/keep.mp4"] = { nodeId: "n2", binPath: "b-rolls", size: 1, mtimeMs: 1 };

    var keepOnly = { files: { "b-rolls/keep.mp4": { size: 1, mtimeMs: 1 } } };
    memory.updateAbsence(block, keepOnly, 1000);
    assert.deepEqual(block.absent["b-rolls/x.mp4"], { sinceMs: 1000, scans: 1, lastAbsentAt: 1000 });
    assert.equal(block.absent["b-rolls/keep.mp4"], undefined);

    memory.updateAbsence(block, keepOnly, 4000);
    assert.equal(block.absent["b-rolls/x.mp4"].scans, 2);
    assert.equal(block.absent["b-rolls/x.mp4"].sinceMs, 1000);

    memory.updateAbsence(block, { files: { "b-rolls/x.mp4": { size: 1, mtimeMs: 1 }, "b-rolls/keep.mp4": { size: 1, mtimeMs: 1 } } }, 7000);
    assert.equal(block.absent["b-rolls/x.mp4"], undefined);

    memory.updateAbsence(block, keepOnly, 9000);
    assert.ok(block.absent["b-rolls/x.mp4"]);
    delete block.files["b-rolls/x.mp4"];
    memory.updateAbsence(block, keepOnly, 12000);
    assert.equal(block.absent["b-rolls/x.mp4"], undefined);
});

test("memory: a removal forgets both the absence and the answer it was given", function () {
    var block = freshBlock();
    block.files["b-rolls/x.mp4"] = { nodeId: "n1", binPath: "b-rolls", size: 1, mtimeMs: 1 };
    memory.updateAbsence(block, { files: {} }, 1000);
    memory.setApproval(block, "b-rolls/x.mp4", "approve", "1:1", "test");
    block.binsCreated = ["b-rolls"];

    memory.applyPlanResult(block, {
        observations: [], conflicts: [], stats: {},
        actions: [
            { type: "remove", rel: "b-rolls/x.mp4", mediaPath: "C:\\ads\\b-rolls\\x.mp4", update: { rel: "b-rolls/x.mp4", remove: true } },
            { type: "removeBin", binPath: "b-rolls", update: { binPath: "b-rolls", removeBin: true } }
        ]
    }, { 0: { status: "ok", payload: "C:\\ads\\b-rolls\\x.mp4" }, 1: { status: "ok", payload: "b-rolls" } },
    { files: {} }, freshCounters());

    assert.equal(block.files["b-rolls/x.mp4"], undefined);
    assert.equal(block.absent["b-rolls/x.mp4"], undefined);
    assert.equal(block.approvals["b-rolls/x.mp4"], undefined);
    assert.deepEqual(block.binsCreated, []);
});

test("memory: approvals record the identity they were about", function () {
    var block = freshBlock();
    memory.setApproval(block, "b-rolls/x.mp4", "deny", "10:2000", "not my file");
    assert.equal(block.approvals["b-rolls/x.mp4"].decision, "deny");
    assert.equal(block.approvals["b-rolls/x.mp4"].fingerprint, "10:2000");
    assert.equal(block.approvals["b-rolls/x.mp4"].reason, "not my file");
    memory.clearApproval(block, "b-rolls/x.mp4");
    assert.equal(block.approvals["b-rolls/x.mp4"], undefined);
});

/* ---------- step 7: sequences and labels ---------- */

test("memory: the quiet clock of every run is kept, and a confirmed importSequence records its frames", function () {
    var block = freshBlock();
    var entry = { firstRel: "S/f_001.png", frames: 60, signature: "abc", quietSince: 1000, importedFrames: 0 };
    var plan = {
        sequences: [{ key: "S/f_#.png", entry: entry }],
        actions: [{ type: "importSequence", rel: "S/f_001.png", seqKey: "S/f_#.png", frames: 60, binPath: "SFX/S",
                    mediaPath: "C:\\m\\S\\f_001.png", update: {} }]
    };
    var counters = freshCounters();
    var applied = memory.applyPlanResult(block, plan, { 0: { status: "ok", payload: "n9" } }, null, counters);
    assert.equal(counters.imports, 1, "a sequence brought in is an import");
    assert.equal(block.sequences["S/f_#.png"].quietSince, 1000);
    assert.equal(block.sequences["S/f_#.png"].importedFrames, 60);
    assert.equal(block.sequences["S/f_#.png"].nodeId, "n9");
    assert.equal(block.files["S/f_001.png"], undefined, "a sequence is not a file");
    assert.equal(applied.actions, 1);
    assert.ok(applied.sequencesChanged > 0);
});

test("memory: a failed importSequence is counted against its first frame, and nothing is recorded as imported", function () {
    var block = freshBlock();
    var plan = {
        sequences: [{ key: "k", entry: { firstRel: "f_001.png", frames: 5, signature: "s", quietSince: 1, importedFrames: 0 } }],
        actions: [{ type: "importSequence", rel: "f_001.png", seqKey: "k", frames: 5, update: {} }]
    };
    memory.applyPlanResult(block, plan, { 0: { status: "fail", payload: "no item" } }, null);
    assert.equal(block.sequences.k.importedFrames, 0);
    assert.equal(block.failures["f_001.png"].attempts, 1);
});

/* Phase 8: no longer "…and forgets the answer": a grown sequence is not asked about (ADR 0007), and an
   old file's "seq:" answers are dropped when it loads ("an old memory file loads…"). */
test("memory: a confirmed extendSequence records the longer range", function () {
    var block = freshBlock();
    block.sequences.k = { firstRel: "f_001.png", frames: 90, signature: "s", quietSince: 1, importedFrames: 60 };
    memory.applyPlanResult(block, { actions: [{ type: "extendSequence", rel: "f_001.png", seqKey: "k", frames: 90, update: {} }] },
                           { 0: { status: "ok", payload: "n1" } }, null);
    assert.equal(block.sequences.k.importedFrames, 90);
});

test("memory: a label is a change to the project, but a failed one is never held against the file", function () {
    var block = freshBlock();
    var actions = [{ type: "setLabel", target: "item", rel: "a.wav", label: 4, update: {} }];
    var ok = memory.applyPlanResult(block, { actions: actions }, { 0: { status: "ok", payload: "n1" } }, null);
    assert.equal(ok.actions, 1);
    var bad = memory.applyPlanResult(block, { actions: actions }, { 0: { status: "fail", payload: "x" } }, null);
    assert.equal(bad.failed, 1);
    assert.equal(block.failures["a.wav"], undefined);
});

/* ---------- step 9 ---------- */

test("memory: a followed bin rename is written down before the cycle's own results", function () {
    var block = memory.emptyFolder();
    block.files["a.wav"] = { size: 1, mtimeMs: 1, binPath: "SFX" };
    block.binsCreated = ["SFX"];
    var plan = {
        binRenames: [{ from: "SFX", to: "Sound FX" }],
        actions: [{ type: "import", rel: "b.wav", mediaPath: "C:\\m\\b.wav", binPath: "Sound FX", update: {} }]
    };
    var applied = memory.applyPlanResult(block, plan, { 0: { status: "ok", payload: "n2" } }, { files: { "b.wav": { size: 2, mtimeMs: 2 } } });
    assert.deepEqual(block.binAliases, { "SFX": "Sound FX" });
    assert.deepEqual(block.binsCreated, ["Sound FX"]);
    assert.equal(block.files["a.wav"].binPath, "Sound FX");
    assert.equal(block.files["b.wav"].binPath, "Sound FX");
    assert.equal(applied.renamesFollowed, 1, "so the panel can say so and write the memory");
});

/* Phase 8: "memory: a settled re-file records the revision and forgets the answer; a move records its
   new bin" is removed: re-filing is gone (R2), so nothing plans a move or settles a revision. */

/* Simple redesign phase 6. Rewrites "a block from before step 9 gains deletedBins on load" and "a
   memory file written before folder pausedAt existed loads every folder as not paused": Pause one
   folder only is gone (R3), and a deleted bin now skips its folder in the sidecar (D13).
   Phase 8 widens it to a whole old file, written here as text (never read from the real
   %LOCALAPPDATA%): its open re-file and stop-watching questions, its settled revision and its
   answers of kinds that no longer exist are dropped; a removal's Keep stays. */
test("memory: an old memory file loads, without the parts of removed features, and keeps a removal's Keep", function () {
    var dir = tmpDir();
    try {
        var old = {
            version: 2,
            projectPath: memory.emptyMemory(PROJECT_A).projectPath,
            lastStartedAt: 1764320000000,
            pausedAt: 0,
            updatedAt: 1764320520000,
            pending: { refile: { "f-1": { revision: 2 } }, unwatch: { "f-old": { label: "Old", files: {}, binsCreated: [] } } },
            folders: {
                "f-1": {
                    files: { "a.wav": { size: 10, mtimeMs: 1, binPath: "SFX", nodeId: "n1" } },
                    binsCreated: ["SFX", "SFX/Hits"],
                    binAliases: {}, failures: {}, retryRequested: {}, absent: {}, sequences: {}, leftOut: {},
                    approvals: {
                        "gone.wav": { decision: "deny", fingerprint: "10:1", reason: "remove" },
                        "refile": { decision: "approve", fingerprint: "2", reason: "refile" },
                        "bigImport": { decision: "approve", fingerprint: "201", reason: "bigImport" },
                        "bin:SFX/Hits": { decision: "deny", fingerprint: "", reason: "removeBin" },
                        "seq:shot_": { decision: "approve", fingerprint: "12", reason: "extendSequence" }
                    },
                    appliedRevision: 2,
                    pausedAt: 1764320520000,
                    deletedBins: { "SFX/Hits": ["Hits/b.wav"] }
                }
            },
            counters: { cycles: 4, imports: 1, refreshes: 0, renames: 0, removals: 0, failed: 0 }
        };
        fs.mkdirSync(path.dirname(memory.memoryPath(dir, PROJECT_A)), { recursive: true });
        fs.writeFileSync(memory.memoryPath(dir, PROJECT_A), JSON.stringify(old, null, 2), "utf8");

        var loaded = memory.load(dir, PROJECT_A);
        assert.deepEqual(loaded.notes, [], "it loads with nothing to say");
        var block = loaded.memory.folders["f-1"];
        assert.deepEqual(Object.keys(block.files), ["a.wav"], "its records are kept");
        assert.deepEqual(block.binsCreated, ["SFX", "SFX/Hits"]);
        assert.equal("pausedAt" in block, false);
        assert.equal("deletedBins" in block, false);
        assert.equal("appliedRevision" in block, false);
        assert.equal("pending" in loaded.memory, false, "the old re-file and stop-watching questions are dropped");
        assert.deepEqual(Object.keys(block.approvals), ["gone.wav"], "only the removal's Keep stays");
    } finally {
        cleanup(dir);
    }
});

/* ---------- pause (redesign phase 2) ---------- */

test("memory: pause is saved in the project's memory and read back", function () {
    var dir = tmpDir();
    try {
        var m = memory.load(dir, PROJECT_A).memory;
        assert.equal(m.pausedAt, 0, "a new project is not paused");
        m.pausedAt = 1764320520000;
        memory.save(dir, m);
        assert.equal(memory.load(dir, PROJECT_A).memory.pausedAt, 1764320520000);
        assert.equal(memory.load(dir, PROJECT_B).memory.pausedAt, 0, "pause belongs to one project");
    } finally { cleanup(dir); }
});

test("memory: a memory file written before pausedAt existed loads as not paused", function () {
    var dir = tmpDir();
    try {
        var old = memory.load(dir, PROJECT_A).memory;
        delete old.pausedAt;
        old.lastStartedAt = 1764000000000;
        memory.save(dir, old);
        var raw = JSON.parse(fs.readFileSync(memory.memoryPath(dir, PROJECT_A), "utf8"));
        assert.equal("pausedAt" in raw, false, "the file on disk has no pausedAt");

        var loaded = memory.load(dir, PROJECT_A).memory;
        assert.equal(loaded.pausedAt, 0);
        assert.equal(loaded.lastStartedAt, 1764000000000, "lastStartedAt is kept");
    } finally { cleanup(dir); }
});
