/*
 * mapping - which bin a file belongs in, for every way a watch folder can be set up.
 *
 * The table in docs/archive/bin-sync-PLAN.md (step 4, task 1) is the contract: every row is a test here, so a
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

/* ---------- step 9: following a bin you renamed (D13) ---------- */

function block(files, binsCreated, aliases) {
    var b = { files: {}, binsCreated: binsCreated.slice(), binAliases: aliases || {} };
    Object.keys(files).forEach(function (rel) { b.files[rel] = { binPath: files[rel], size: 1, mtimeMs: 1 }; });
    return b;
}

test("followRename: the bin, everything below it and the items in it take the new name", function () {
    var b = block({ "a.wav": "SFX", "Hits/b.wav": "SFX/Hits", "x.wav": "SFXtra" }, ["SFX", "SFX/Hits", "SFXtra"]);
    mapping.followRename(b, "SFX", "Sound FX");
    assert.deepEqual(b.binAliases, { "SFX": "Sound FX" });
    assert.deepEqual(b.binsCreated, ["Sound FX", "Sound FX/Hits", "SFXtra"], "a bin whose name merely starts the same is left");
    assert.equal(b.files["a.wav"].binPath, "Sound FX");
    assert.equal(b.files["Hits/b.wav"].binPath, "Sound FX/Hits");
    assert.equal(b.files["x.wav"].binPath, "SFXtra");

    var settings = folder({ kind: "wrapper", binName: "SFX" }, "nest");
    assert.equal(mapping.binPathFor(settings, "Hits/Big/c.wav", b.binAliases), "Sound FX/Hits/Big");
    assert.deepEqual(mapping.targetBins(settings, b.binAliases), ["Sound FX"]);
});

test("followRename: a second rename below a renamed bin is keyed by the name the mapping produces", function () {
    var b = block({ "Hits/b.wav": "Sound FX/Hits" }, ["Sound FX", "Sound FX/Hits"], { "SFX": "Sound FX" });
    mapping.followRename(b, "Sound FX/Hits", "Sound FX/Bangs");
    var settings = folder({ kind: "wrapper", binName: "SFX" }, "nest");
    assert.equal(mapping.binPathFor(settings, "Hits/c.wav", b.binAliases), "Sound FX/Bangs");
    assert.equal(mapping.binPathFor(settings, "Other/d.wav", b.binAliases), "Sound FX/Other");
    assert.equal(b.files["Hits/b.wav"].binPath, "Sound FX/Bangs");

    mapping.followRename(b, "Sound FX", "Audio");
    assert.equal(mapping.binPathFor(settings, "Hits/c.wav", b.binAliases), "Audio/Bangs");
    assert.equal(mapping.binPathFor(settings, "a.wav", b.binAliases), "Audio");
    assert.deepEqual(b.binsCreated, ["Audio", "Audio/Bangs"]);

    mapping.followRename(b, "Audio", "SFX");
    assert.equal(mapping.binPathFor(settings, "a.wav", b.binAliases), "SFX", "renamed back");
});
