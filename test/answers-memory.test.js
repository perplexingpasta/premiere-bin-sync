/*
 * answers-memory - Ignore is remembered in the memory, against the file's path and size + time
 * (redesign phase 4, L9, seam S2): a file that changed is asked about again. An item removed in
 * Premiere is marked left out (simple redesign phase 3, D12).
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var os = require("os");
var path = require("path");

var memory = require("../extension/engine/memory");
var needsyou = require("../extension/engine/needsyou");

var PROJECT = "C:\\Edits\\Edit.prproj";
var FOLDERS = [{ id: "f-foot", name: "Footage" }];

/* A memory file written before phase 4: its folder block has no `ignored` or `leftOut`. */
function oldFile(stateDir) {
    var m = memory.emptyMemory(PROJECT);
    m.folders["f-foot"] = memory.emptyFolder();
    delete m.folders["f-foot"].ignored;
    delete m.folders["f-foot"].leftOut;
    memory.save(stateDir, m);
}

function mismatched(fingerprint) {
    return { rel: "Gfx/logo.png", folderId: "f-foot", unreadable: false, detected: "jpeg", expects: "png",
             suggestExtension: ".jpg", fingerprint: fingerprint };
}

test("Ignore for a mismatched file is remembered against its path and size + time, and a changed file is asked again", function () {
    var stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "binsync-answers-"));
    try {
        oldFile(stateDir);
        var loaded = memory.load(stateDir, PROJECT).memory;
        assert.deepEqual(loaded.folders["f-foot"].ignored, {}, "an old file is repaired");
        loaded.folders["f-foot"].ignored["Gfx/logo.png"] = "12:1000";
        memory.save(stateDir, loaded);

        var again = memory.load(stateDir, PROJECT).memory;
        assert.deepEqual(again.folders["f-foot"].ignored, { "Gfx/logo.png": "12:1000" });
        var same = needsyou.build({ plan: { mismatched: [mismatched("12:1000")] }, folders: FOLDERS, memory: again });
        assert.deepEqual(same, [], "not asked again");
        var changed = needsyou.build({ plan: { mismatched: [mismatched("12:2000")] }, folders: FOLDERS, memory: again });
        assert.equal(changed.length, 1, "a changed file is asked again");
        assert.equal(changed[0].title, "logo.png is really a JPEG picture");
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
        assert.ok(needsyou.build({ plan: { conflicts: [removed("31:5000")] }, folders: FOLDERS, memory: { folders: { "f-foot": block } } })
            .length === 0, "never a question");

        memory.applyPlanResult(block, { actions: [], observations: [{ rel: "Talk/interview_02.mp4", binPath: "Selects",
                                                                         size: 31, mtimeMs: 5000 }] }, {}, { files: {} });
        assert.deepEqual(block.leftOut, {}, "back in the project: tracked again");
    } finally {
        fs.rmSync(stateDir, { recursive: true, force: true });
    }
});
