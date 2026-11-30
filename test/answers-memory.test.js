/*
 * answers-memory - Hide is remembered in the memory, against the problem and its reason (simple
 * redesign phase 4, D15, seam S2): a file that changed is shown again. An item removed in Premiere
 * is marked left out (simple redesign phase 3, D12).
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var os = require("os");
var path = require("path");

var memory = require("../extension/engine/memory");
var questions = require("../extension/engine/questions");
var problems = require("../extension/engine/problems");

var PROJECT = "C:\\Edits\\Edit.prproj";
var FOLDERS = [{ id: "f-foot", name: "Footage" }];

/* A memory file written before phase 4: no `hidden`, and its folder block has no `leftOut`. */
function oldFile(stateDir) {
    var m = memory.emptyMemory(PROJECT);
    m.folders["f-foot"] = memory.emptyFolder();
    delete m.hidden;
    delete m.folders["f-foot"].leftOut;
    memory.save(stateDir, m);
}

function unknown(fingerprint) {
    return { rel: "Gfx/clip.mov", folderId: "f-foot", unreadable: true, detected: null, expects: "isobmff",
             suggestExtension: null, fingerprint: fingerprint };
}

/* Rewrites "Ignore for a mismatched file is remembered against its path and size + time, and a
   changed file is asked again": Ignore became Hide (plan section 1, D15). */
test("Hide is remembered in the memory, and the same file changed on disk is shown again", function () {
    var stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "binsync-answers-"));
    try {
        oldFile(stateDir);
        var loaded = memory.load(stateDir, PROJECT).memory;
        assert.deepEqual(loaded.hidden, {}, "an old file is repaired");
        var key = problems.build({ mismatched: [unknown("12:1000")] })[0].key;
        loaded.hidden[key] = true;
        memory.save(stateDir, loaded);

        var again = memory.load(stateDir, PROJECT).memory;
        assert.deepEqual(problems.build({ mismatched: [unknown("12:1000")], hidden: again.hidden }), [], "still hidden");
        var changed = problems.build({ mismatched: [unknown("12:2000")], hidden: again.hidden });
        assert.equal(changed.length, 1, "a changed file is shown again");
        assert.equal(changed[0].text, "clip.mov isn't a file Premiere can open");
    } finally {
        fs.rmSync(stateDir, { recursive: true, force: true });
    }
});

/* Rewrites "Leave it out is remembered against its path and size + time, and a changed file is asked
   again": an item removed in Premiere is left out with no question (D12), and stays out even when its
   file changes; an item at that path back in the project clears it. */
test("an item removed in Premiere is marked left out once, stays out when its file changes, and adoption clears it", function () {
    var stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "binsync-answers-"));
    function removed(fingerprint) {
        return { kind: "removed-in-project", rel: "Talk/interview_02.mp4", folderId: "f-foot", fingerprint: fingerprint };
    }
    try {
        oldFile(stateDir);
        var block = memory.load(stateDir, PROJECT).memory.folders["f-foot"];
        assert.deepEqual(block.leftOut, {}, "an old file is repaired");

        var first = memory.applyPlanResult(block, { actions: [], conflicts: [removed("30:5000")] }, {}, { files: {} });
        assert.deepEqual(first.leftOut, ["Talk/interview_02.mp4"]);
        assert.deepEqual(block.leftOut, { "Talk/interview_02.mp4": "30:5000" });

        var changed = memory.applyPlanResult(block, { actions: [], conflicts: [removed("31:5000")] }, {}, { files: {} });
        assert.deepEqual(changed.leftOut, [], "marked once, not again when the file changes");
        assert.ok(questions.build({ plan: { conflicts: [removed("31:5000")] }, folders: FOLDERS, memory: { folders: { "f-foot": block } } })
            .length === 0, "never a question");

        memory.applyPlanResult(block, { actions: [], observations: [{ rel: "Talk/interview_02.mp4", binPath: "Selects",
                                                                         size: 31, mtimeMs: 5000 }] }, {}, { files: {} });
        assert.deepEqual(block.leftOut, {}, "back in the project: tracked again");
    } finally {
        fs.rmSync(stateDir, { recursive: true, force: true });
    }
});
