/*
 * mapping - which bin a file belongs in, for every way a watch folder can be set up.
 *
 * The table in bin-sync-PLAN.md (step 4, task 1) is the contract: every row is a test here, so a
 * placement rule cannot change without one of these failing.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");

var mapping = require("../extension/engine/mapping");
var protocol = require("../extension/engine/protocol");

function folder(target, subfolders, looseFilesBin) {
    return { target: target, subfolders: subfolders, looseFilesBin: looseFilesBin === undefined ? null : looseFilesBin };
}

var FILES = ["a.wav", "Hits/b.wav", "Hits/Big/c.wav"];

function row(settings, expected) {
    assert.deepEqual(FILES.map(function (rel) { return mapping.binPathFor(settings, rel); }), expected);
}

test("wrapper SFX, nest: subfolders nest under the wrapper", function () {
    row(folder({ kind: "wrapper", binName: "SFX" }, "nest"), ["SFX", "SFX/Hits", "SFX/Hits/Big"]);
});

test("wrapper SFX, flatten: everything lands in the wrapper", function () {
    row(folder({ kind: "wrapper", binName: "SFX" }, "flatten"), ["SFX", "SFX", "SFX"]);
});

test("wrapper SFX, ignore: loose files only; subfolder files have no bin (they are never scanned)", function () {
    row(folder({ kind: "wrapper", binName: "SFX" }, "ignore"), ["SFX", null, null]);
});

test("root with a loose-files bin, nest: the v1 layout", function () {
    row(folder({ kind: "root" }, "nest", "ads"), ["ads", "Hits", "Hits/Big"]);
});

test("root with no loose-files bin, nest: loose files go to the project root", function () {
    row(folder({ kind: "root" }, "nest", null), ["", "Hits", "Hits/Big"]);
});

test("bin Footage/Day 1, nest", function () {
    row(folder({ kind: "bin", binPath: "Footage/Day 1" }, "nest"),
        ["Footage/Day 1", "Footage/Day 1/Hits", "Footage/Day 1/Hits/Big"]);
});

test("bin Footage/Day 1, flatten", function () {
    row(folder({ kind: "bin", binPath: "Footage/Day 1" }, "flatten"),
        ["Footage/Day 1", "Footage/Day 1", "Footage/Day 1"]);
});

test("the project root is an empty bin path, which travels as no bin fields at all", function () {
    assert.deepEqual(protocol.binFields(""), []);
    assert.equal(protocol.encodeCommand({ type: "import", mediaPath: "C:\\x\\a.wav", binPath: "" }),
                 "import\tC:\\\\x\\\\a.wav\t");
});

test("aliases (D13) apply last, by the longest matching prefix", function () {
    var settings = folder({ kind: "wrapper", binName: "SFX" }, "nest");
    var aliases = { "SFX": "Sound FX", "SFX/Hits": "Sound FX/Impacts" };
    assert.equal(mapping.binPathFor(settings, "a.wav", aliases), "Sound FX");
    assert.equal(mapping.binPathFor(settings, "Hits/b.wav", aliases), "Sound FX/Impacts");
    assert.equal(mapping.binPathFor(settings, "Hits/Big/c.wav", aliases), "Sound FX/Impacts/Big");
    /* A prefix is a whole bin, never part of a name. */
    assert.equal(mapping.binPathFor(folder({ kind: "wrapper", binName: "SFXtra" }, "nest"), "a.wav", aliases), "SFXtra");
});

test("odd bin names stay one name: a backslash or a look-alike slash is not a separator", function () {
    var settings = folder({ kind: "wrapper", binName: "A\\B \u2215 C" }, "nest");
    assert.equal(mapping.binPathFor(settings, "a.wav"), "A\\B \u2215 C");
    assert.deepEqual(protocol.binFields(mapping.binPathFor(settings, "a.wav")), ["A\\\\B \u2215 C"]);
});

test("the bins a folder fills no matter what is on disk: its target and that target's parents", function () {
    assert.deepEqual(mapping.targetBins(folder({ kind: "wrapper", binName: "SFX" }, "nest")), ["SFX"]);
    assert.deepEqual(mapping.targetBins(folder({ kind: "bin", binPath: "Footage/Day 1" }, "nest")),
                     ["Footage", "Footage/Day 1"]);
    assert.deepEqual(mapping.targetBins(folder({ kind: "root" }, "nest", null)), []);
    assert.deepEqual(mapping.targetBins(folder({ kind: "root" }, "nest", "ads")), []);
});
