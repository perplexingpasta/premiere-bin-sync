/*
 * answers-memory - Ignore and Leave it out are remembered in the memory, against the file's path and
 * size + time (redesign phase 4, L9, L10, seam S2). The same rule ADR 0004 uses for answers: a file
 * that changed is asked about again.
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

test("Leave it out is remembered against its path and size + time, and a changed file is asked again", function () {
    var stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "binsync-answers-"));
    function removed(fingerprint) {
        return { kind: "removed-in-project", rel: "Talk/interview_02.mp4", folderId: "f-foot", fingerprint: fingerprint };
    }
    try {
        oldFile(stateDir);
        var loaded = memory.load(stateDir, PROJECT).memory;
        assert.deepEqual(loaded.folders["f-foot"].leftOut, {}, "an old file is repaired");
        loaded.folders["f-foot"].leftOut["Talk/interview_02.mp4"] = "30:5000";
        memory.save(stateDir, loaded);

        var again = memory.load(stateDir, PROJECT).memory;
        assert.deepEqual(needsyou.build({ plan: { conflicts: [removed("30:5000")] }, folders: FOLDERS, memory: again }), []);
        var changed = needsyou.build({ plan: { conflicts: [removed("31:5000")] }, folders: FOLDERS, memory: again });
        assert.equal(changed.length, 1, "a changed file is asked again");
        assert.equal(changed[0].title, "You removed interview_02.mp4 from the project");
    } finally {
        fs.rmSync(stateDir, { recursive: true, force: true });
    }
});
