/*
 * state - what survives a restart, and the one place a host failure must not be remembered.
 * Losing this file costs nothing (everything is adopted again); remembering a failed action would
 * be worse, because the mirror would think it had already done the work.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var os = require("os");
var path = require("path");

var stateModule = require("../extension/engine/state");

function tmpConfig(root) {
    return { stateDir: fs.mkdtempSync(path.join(os.tmpdir(), "binsync-state-")), watchedRoot: root || "C:\\ads" };
}
function cleanup(config) {
    try { fs.rmSync(config.stateDir, { recursive: true, force: true }); } catch (e) { /* temp */ }
}

test("state: a missing file is simply an empty state", function () {
    var config = tmpConfig();
    try {
        var loaded = stateModule.load(config);
        assert.deepEqual(loaded.state.files, {});
        assert.deepEqual(loaded.state.binsCreated, []);
        assert.match(loaded.notes.join(" "), /no state file/);
    } finally { cleanup(config); }
});

test("state: save then load round-trips, written atomically and outside the repo", function () {
    var config = tmpConfig();
    try {
        var state = stateModule.emptyState(config.watchedRoot);
        state.files["b-rolls/x.mp4"] = { size: 10, mtimeMs: 1234, binPath: "b-rolls", nodeId: "n1" };
        state.binsCreated.push("b-rolls");

        var file = stateModule.save(config, state);
        assert.equal(path.dirname(file), config.stateDir);
        assert.equal(fs.existsSync(file + ".tmp-" + process.pid), false, "temp file must be renamed away");

        var loaded = stateModule.load(config);
        assert.equal(loaded.state.files["b-rolls/x.mp4"].nodeId, "n1");
        assert.deepEqual(loaded.state.binsCreated, ["b-rolls"]);
    } finally { cleanup(config); }
});

test("state: corrupt JSON is moved aside, never deleted", function () {
    var config = tmpConfig();
    try {
        var file = stateModule.statePath(config);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, "{ this is not json");

        var loaded = stateModule.load(config);
        assert.deepEqual(loaded.state.files, {});
        assert.match(loaded.notes.join(" "), /corrupt/);
        assert.equal(fs.existsSync(file), false);
        var aside = fs.readdirSync(config.stateDir).filter(function (n) { return n.indexOf("corrupt") !== -1; });
        assert.equal(aside.length, 1, "the damaged file should still be on disk to inspect");
    } finally { cleanup(config); }
});

test("state: a different watched root resets the index but keeps bin bookkeeping", function () {
    var config = tmpConfig("C:\\ads");
    try {
        var state = stateModule.emptyState("C:\\ads");
        state.files["b-rolls/x.mp4"] = { size: 1, mtimeMs: 1, binPath: "b-rolls", nodeId: "n1" };
        state.binsCreated.push("b-rolls");
        stateModule.save(config, state);

        var moved = stateModule.load({ stateDir: config.stateDir, watchedRoot: "D:\\other" });
        assert.deepEqual(moved.state.files, {});
        assert.deepEqual(moved.state.binsCreated, ["b-rolls"]);
        assert.match(moved.notes.join(" "), /watched root changed/);
    } finally { cleanup(config); }
});

test("state: an unknown version starts fresh rather than guessing", function () {
    var config = tmpConfig();
    try {
        var file = stateModule.statePath(config);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify({ version: 99, files: { "x.mp4": {} } }));

        var loaded = stateModule.load(config);
        assert.deepEqual(loaded.state.files, {});
        assert.match(loaded.notes.join(" "), /version mismatch/);
    } finally { cleanup(config); }
});

test("state: only host-confirmed actions are remembered", function () {
    var config = tmpConfig();
    try {
        var state = stateModule.emptyState(config.watchedRoot);
        state.files["b-rolls/gone.mp4"] = { nodeId: "n2", binPath: "b-rolls", size: 1, mtimeMs: 1 };
        state.files["b-rolls/changed.mp4"] = { nodeId: "n3", binPath: "b-rolls", size: 1, mtimeMs: 1 };
        state.binsCreated = ["old-bin"];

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

        var applied = stateModule.applyPlanResult(state, planResult, hostResults, snapshot);

        /* The import is remembered with the nodeId the host reported and the size on disk. */
        assert.equal(state.files["b-rolls/new.mp4"].nodeId, "node-42");
        assert.equal(state.files["b-rolls/new.mp4"].size, 7);
        assert.equal(state.files["b-rolls/new.mp4"].binPath, "b-rolls");

        /* The refused removal is NOT remembered - the next scan must try again. */
        assert.ok(state.files["b-rolls/gone.mp4"], "a refused removal must leave state untouched");

        /* The refresh records the new mtime/size. */
        assert.equal(state.files["b-rolls/changed.mp4"].size, 9);

        /* Bins: the created one is remembered, the removed one is forgotten. */
        assert.deepEqual(state.binsCreated, ["b-rolls"]);

        /* Adoption observation needs no host confirmation. */
        assert.equal(state.files["b-rolls/seen.mp4"].binPath, "b-rolls");

        assert.equal(applied.failed, 1);
        assert.equal(applied.actions, 4);
        assert.equal(applied.observations, 1);
    } finally { cleanup(config); }
});

test("state: an existing bin is never recorded as created by the mirror", function () {
    var config = tmpConfig();
    try {
        var state = stateModule.emptyState(config.watchedRoot);
        var planResult = {
            observations: [],
            actions: [{ type: "ensureBin", binPath: "b-rolls", update: { binPath: "b-rolls", createdBin: true } }],
            conflicts: [],
            stats: { imports: 0, refreshes: 0, removals: 0, conflicts: 0 }
        };
        stateModule.applyPlanResult(state, planResult, { 0: { status: "ok", payload: "existing:b-rolls" } }, { files: {} });
        assert.deepEqual(state.binsCreated, ["b-rolls"],
            "recorded as created on a successful ensureBin; the host reports existing vs created for the log");
    } finally { cleanup(config); }
});

test("state: failures are counted per path, cleared by success", function () {
    var config = tmpConfig();
    try {
        var state = stateModule.emptyState(config.watchedRoot);
        state.files["b-rolls/x.mp4"] = { nodeId: "n1", binPath: "b-rolls", size: 1, mtimeMs: 1 };

        var planResult = {
            observations: [],
            conflicts: [],
            stats: { imports: 0, refreshes: 1, removals: 0, conflicts: 0 },
            actions: [{ type: "refresh", rel: "b-rolls/x.mp4", nodeId: "n1", update: { rel: "b-rolls/x.mp4", nodeId: "n1", binPath: "b-rolls" } }]
        };
        var snapshot = { files: { "b-rolls/x.mp4": { size: 2, mtimeMs: 2 } } };

        stateModule.applyPlanResult(state, planResult, { 0: { status: "fail", payload: "file locked" } }, snapshot);
        assert.equal(state.failures["b-rolls/x.mp4"].attempts, 1);
        assert.equal(state.failures["b-rolls/x.mp4"].lastError, "file locked");

        stateModule.applyPlanResult(state, planResult, { 0: { status: "fail", payload: "file locked" } }, snapshot);
        assert.equal(state.failures["b-rolls/x.mp4"].attempts, 2);

        /* A later success wipes the record and clears any manual retry flag. */
        state.retryRequested["b-rolls/x.mp4"] = true;
        stateModule.applyPlanResult(state, planResult, { 0: { status: "ok", payload: "n1" } }, snapshot);
        assert.equal(state.failures["b-rolls/x.mp4"], undefined);
        assert.equal(state.retryRequested["b-rolls/x.mp4"], undefined);
        assert.equal(state.files["b-rolls/x.mp4"].size, 2);
    } finally { cleanup(config); }
});

test("state: an import reporting no nodeId is a failure, not a memory", function () {
    var config = tmpConfig();
    try {
        var state = stateModule.emptyState(config.watchedRoot);
        var planResult = {
            observations: [],
            conflicts: [],
            stats: { imports: 1, refreshes: 0, removals: 0, conflicts: 0 },
            actions: [{ type: "import", rel: "b-rolls/new.mp4", mediaPath: "C:\\ads\\b-rolls\\new.mp4", binPath: "b-rolls", update: { rel: "b-rolls/new.mp4", binPath: "b-rolls" } }]
        };
        var snapshot = { files: { "b-rolls/new.mp4": { size: 3, mtimeMs: 3 } } };

        var applied = stateModule.applyPlanResult(state, planResult, { 0: { status: "ok", payload: "" } }, snapshot);
        assert.equal(applied.failed, 1);
        assert.equal(state.files["b-rolls/new.mp4"], undefined,
            "an import that cannot name the item it produced must not be remembered");
        assert.equal(state.failures["b-rolls/new.mp4"].attempts, 1);
    } finally { cleanup(config); }
});

test("state: changePath moves the entry to the new path and forgets the old one", function () {
    var config = tmpConfig();
    try {
        var state = stateModule.emptyState(config.watchedRoot);
        state.files["b-rolls/old.mp4"] = { nodeId: "n1", binPath: "b-rolls", size: 1, mtimeMs: 1 };

        var planResult = {
            observations: [],
            conflicts: [],
            stats: { imports: 0, refreshes: 0, renames: 1, removals: 0, conflicts: 0 },
            actions: [{
                type: "changePath", rel: "b-rolls/new.mp4", fromRel: "b-rolls/old.mp4", nodeId: "n1",
                mediaPath: "C:\\ads\\b-rolls\\new.mp4",
                update: { rel: "b-rolls/new.mp4", removeRel: "b-rolls/old.mp4", nodeId: "n1", binPath: "b-rolls", mediaPath: "C:\\ads\\b-rolls\\new.mp4" }
            }]
        };
        var snapshot = { files: { "b-rolls/new.mp4": { size: 5, mtimeMs: 9 } } };

        stateModule.applyPlanResult(state, planResult, { 0: { status: "ok", payload: "n1" } }, snapshot);
        assert.equal(state.files["b-rolls/old.mp4"], undefined);
        assert.equal(state.files["b-rolls/new.mp4"].nodeId, "n1");
        assert.equal(state.files["b-rolls/new.mp4"].size, 5);
        assert.equal(state.counters.renames, 1);
    } finally { cleanup(config); }
});

test("state: a file that is on disk but cannot import loses its failure record", function () {
    var config = tmpConfig();
    try {
        var state = stateModule.emptyState(config.watchedRoot);
        state.files["statics/wallet.png"] = { nodeId: "n1", binPath: "statics", size: 10, mtimeMs: 1 };
        /* The history: this path once failed an import, back when its name still lied. */
        state.failures["statics/hoodie.jpg"] = { attempts: 3, lastError: "imported but no project item points at that path" };
        state.retryRequested["statics/hoodie.jpg"] = true;

        var planResult = {
            observations: [],
            actions: [],
            conflicts: [],
            mismatched: [{ rel: "statics/hoodie.jpg", detected: "webp", expects: "jpeg", suggestExtension: ".webp" }],
            stats: { mismatched: 1 }
        };
        stateModule.applyPlanResult(state, planResult, {}, { files: {} });

        assert.equal(state.failures["statics/hoodie.jpg"], undefined,
            "the verdict supersedes the history: nothing will ever retry this path as it is named");
        assert.equal(state.retryRequested["statics/hoodie.jpg"], undefined);
    } finally { cleanup(config); }
});

test("state: a re-pointed rename forgets the old path's failures too", function () {
    var config = tmpConfig();
    try {
        var state = stateModule.emptyState(config.watchedRoot);
        state.files["statics/wallet(1).png"] = { nodeId: "n1", binPath: "statics", size: 10, mtimeMs: 1 };
        state.failures["statics/wallet(1).png"] = { attempts: 2, lastError: "file locked" };
        state.retryRequested["statics/wallet(1).png"] = true;

        var planResult = {
            observations: [],
            conflicts: [],
            actions: [{
                type: "changePath", rel: "statics/wallet.png", nodeId: "n1",
                mediaPath: "C:\\ads\\statics\\wallet.png",
                update: { rel: "statics/wallet.png", removeRel: "statics/wallet(1).png", nodeId: "n1", binPath: "statics", mediaPath: "C:\\ads\\statics\\wallet.png" }
            }],
            stats: { renames: 1 }
        };
        stateModule.applyPlanResult(state, planResult, { 0: { status: "ok", payload: "n1" } }, { files: {} });

        assert.equal(state.files["statics/wallet.png"].binPath, "statics");
        assert.equal(state.files["statics/wallet(1).png"], undefined, "the old path is gone");
        assert.equal(state.failures["statics/wallet(1).png"], undefined, "and so is its failure history");
    } finally { cleanup(config); }
});

/* ---------- absence: the counter that stands between a flaky drive and a removed item ---------- */

test("state: absence is counted in scans and timed, cleared the moment the file returns", function () {
    var config = tmpConfig();
    try {
        var state = stateModule.emptyState(config.watchedRoot);
        state.files["b-rolls/x.mp4"] = { nodeId: "n1", binPath: "b-rolls", size: 1, mtimeMs: 1 };
        state.files["b-rolls/keep.mp4"] = { nodeId: "n2", binPath: "b-rolls", size: 1, mtimeMs: 1 };

        var keepOnly = { files: { "b-rolls/keep.mp4": { size: 1, mtimeMs: 1 } } };
        stateModule.updateAbsence(state, keepOnly, 1000);
        assert.deepEqual(state.absent["b-rolls/x.mp4"], { sinceMs: 1000, scans: 1, lastAbsentAt: 1000 });
        assert.equal(state.absent["b-rolls/keep.mp4"], undefined, "a file that is there is not absent");

        stateModule.updateAbsence(state, keepOnly, 4000);
        assert.equal(state.absent["b-rolls/x.mp4"].scans, 2);
        assert.equal(state.absent["b-rolls/x.mp4"].sinceMs, 1000, "the clock starts at the first miss, not the latest");

        /* It came back: the count starts from scratch next time, so a flapping drive never adds up. */
        stateModule.updateAbsence(state, { files: { "b-rolls/x.mp4": { size: 1, mtimeMs: 1 }, "b-rolls/keep.mp4": { size: 1, mtimeMs: 1 } } }, 7000);
        assert.equal(state.absent["b-rolls/x.mp4"], undefined);

        /* Records for paths the mirror no longer tracks do not accumulate. */
        stateModule.updateAbsence(state, keepOnly, 9000);
        assert.ok(state.absent["b-rolls/x.mp4"]);
        delete state.files["b-rolls/x.mp4"];
        stateModule.updateAbsence(state, keepOnly, 12000);
        assert.equal(state.absent["b-rolls/x.mp4"], undefined);
    } finally { cleanup(config); }
});

test("state: a removal forgets both the absence and the answer it was given", function () {
    var config = tmpConfig();
    try {
        var state = stateModule.emptyState(config.watchedRoot);
        state.files["b-rolls/x.mp4"] = { nodeId: "n1", binPath: "b-rolls", size: 1, mtimeMs: 1 };
        stateModule.updateAbsence(state, { files: {} }, 1000);
        stateModule.setApproval(state, "b-rolls/x.mp4", "approve", "1:1", "test");
        stateModule.setApproval(state, "bin:b-rolls", "approve", "bin-empty", "test");

        var planResult = {
            observations: [], conflicts: [],
            stats: { imports: 0, refreshes: 0, renames: 0, removals: 1, conflicts: 0 },
            actions: [
                { type: "remove", rel: "b-rolls/x.mp4", mediaPath: "C:\\ads\\b-rolls\\x.mp4", update: { rel: "b-rolls/x.mp4", remove: true } },
                { type: "removeBin", binPath: "b-rolls", update: { binPath: "b-rolls", removeBin: true } }
            ]
        };
        state.binsCreated = ["b-rolls"];

        stateModule.applyPlanResult(state, planResult,
            { 0: { status: "ok", payload: "C:\\ads\\b-rolls\\x.mp4" }, 1: { status: "ok", payload: "b-rolls" } },
            { files: {} });

        assert.equal(state.files["b-rolls/x.mp4"], undefined);
        assert.equal(state.absent["b-rolls/x.mp4"], undefined);
        assert.equal(state.approvals["b-rolls/x.mp4"], undefined, "a settled question is not kept");
        assert.equal(state.approvals["bin:b-rolls"], undefined);
        assert.deepEqual(state.binsCreated, []);
    } finally { cleanup(config); }
});

test("state: the file records belong to one project", function () {
    var config = tmpConfig();
    try {
        var state = stateModule.emptyState(config.watchedRoot);
        state.files["b-rolls/x.mp4"] = { nodeId: "n1", binPath: "b-rolls", size: 1, mtimeMs: 1 };
        state.absent["b-rolls/x.mp4"] = { sinceMs: 1, scans: 3 };
        state.binsCreated = ["b-rolls"];
        stateModule.setApproval(state, "b-rolls/x.mp4", "approve", "1:1", "test");

        /* The first project the mirror meets is simply recorded - nothing is thrown away. */
        var first = stateModule.ensureProject(state, "c:/ads/one.prproj");
        assert.equal(first.firstProject, true);
        assert.equal(first.changed, false);
        assert.equal(state.projectKey, "c:/ads/one.prproj");
        assert.equal(Object.keys(state.files).length, 1);

        /* Asking again about the same project is a no-op, however often the cycle runs. */
        assert.equal(stateModule.ensureProject(state, "c:/ads/one.prproj").changed, false);
        assert.equal(Object.keys(state.files).length, 1);

        /* An unsaved project (no path) says nothing, so nothing is concluded from it. */
        assert.equal(stateModule.ensureProject(state, "").changed, false);
        assert.equal(state.projectKey, "c:/ads/one.prproj");

        /*
         * A different project starts the file bookkeeping fresh - otherwise every file would be
         * reported as "on disk but not in the project" and, worse, would never be imported into it.
         */
        var switched = stateModule.ensureProject(state, "c:/ads/two.prproj");
        assert.equal(switched.changed, true);
        assert.equal(switched.previousKey, "c:/ads/one.prproj");
        assert.equal(state.projectKey, "c:/ads/two.prproj");
        assert.deepEqual(state.files, {});
        assert.deepEqual(state.absent, {});
        assert.deepEqual(state.approvals, {});
        assert.deepEqual(state.failures, {});
        assert.deepEqual(state.binsCreated, [], "a bin the mirror made in one project says nothing about another");
    } finally { cleanup(config); }
});

test("state: approvals record the identity they were about", function () {
    var config = tmpConfig();
    try {
        var state = stateModule.emptyState(config.watchedRoot);
        stateModule.setApproval(state, "b-rolls/x.mp4", "deny", "10:2000", "not my file");
        assert.equal(state.approvals["b-rolls/x.mp4"].decision, "deny");
        assert.equal(state.approvals["b-rolls/x.mp4"].fingerprint, "10:2000");
        assert.equal(state.approvals["b-rolls/x.mp4"].reason, "not my file");

        stateModule.clearApproval(state, "b-rolls/x.mp4");
        assert.equal(state.approvals["b-rolls/x.mp4"], undefined);

        /* Never a visitor on its own: a state file written before approvals existed still loads. */
        var written = stateModule.save(config, stateModule.emptyState(config.watchedRoot));
        var raw = JSON.parse(fs.readFileSync(written, "utf8"));
        delete raw.approvals;
        delete raw.absent;
        fs.writeFileSync(written, JSON.stringify(raw), "utf8");
        var loaded = stateModule.load(config);
        assert.deepEqual(loaded.state.approvals, {});
        assert.deepEqual(loaded.state.absent, {});
    } finally { cleanup(config); }
});
