/*
 * unwatch - what happens to a folder's items when you stop watching it (D11).
 *
 * Removing a watch folder never touches the project on its own. It leaves a question: keep
 * everything (the mirror just forgets), or remove the items and the bins the mirror made. The second
 * answer goes through the same guards as any removal: an item on a timeline is refused and listed
 * for "Remove anyway", and only bins the mirror itself created are tried, deepest first - the host
 * refuses any that is not empty, so a bin you filled by hand survives.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var path = require("path");

var unwatch = require("../extension/engine/unwatch");
var memoryLib = require("../extension/engine/memory");

var ROOT = "C:\\Media\\SFX";

function memoryWithFolder() {
    var m = memoryLib.emptyMemory("C:\\Edits\\Edit.prproj");
    var block = memoryLib.folder(m, "f-sfx001");
    block.files["a.wav"] = { size: 1, mtimeMs: 1, binPath: "SFX", mediaPath: ROOT + "\\a.wav" };
    block.files["Hits/b.wav"] = { size: 1, mtimeMs: 1, binPath: "SFX/Hits", mediaPath: ROOT + "\\Hits\\b.wav" };
    block.files["Hits/c.wav"] = { size: 1, mtimeMs: 1, binPath: "SFX/Hits" };          /* no mediaPath recorded */
    block.binsCreated = ["SFX", "SFX/Hits"];
    memoryLib.folder(m, "f-other1").files["x.wav"] = { size: 1, mtimeMs: 1, binPath: "Other" };
    return m;
}

function index(paths) {
    return { items: paths.map(function (p, i) { return { nodeId: "n" + i, mediaPath: p, binPath: "" }; }), bins: [] };
}

test("unwatch: begin moves the folder's records into a question and drops its memory block", function () {
    var m = memoryWithFolder();
    var entry = unwatch.begin(m, "f-sfx001", { label: "SFX", root: ROOT });
    assert.equal(m.folders["f-sfx001"], undefined, "the block is gone: nothing is scanned or remembered for it");
    assert.ok(m.folders["f-other1"], "other folders are untouched");
    assert.equal(m.pending.unwatch["f-sfx001"], entry);
    assert.equal(entry.label, "SFX");
    assert.deepEqual(Object.keys(entry.files).sort(), ["Hits/b.wav", "Hits/c.wav", "a.wav"]);
    assert.equal(entry.files["Hits/c.wav"], path.join(ROOT, "Hits", "c.wav"),
        "a record without a mediaPath is resolved against the root");
    assert.deepEqual(entry.binsCreated, ["SFX", "SFX/Hits"]);
    assert.deepEqual(unwatch.counts(entry), { items: 3, bins: 2, refused: 0 });
});

test("unwatch: keep forgets the question and changes nothing else", function () {
    var m = memoryWithFolder();
    unwatch.begin(m, "f-sfx001", { label: "SFX", root: ROOT });
    unwatch.finish(m, "f-sfx001");
    assert.deepEqual(m.pending.unwatch, {});
    assert.ok(m.folders["f-other1"]);
});

test("unwatch: the removal plan removes items still in the project, then the mirror's bins deepest first", function () {
    var m = memoryWithFolder();
    var entry = unwatch.begin(m, "f-sfx001", { label: "SFX", root: ROOT });
    /* c.wav is already gone from the project; paths compare without caring about case or slashes. */
    var actions = unwatch.planRemoval(entry, index(["c:/media/sfx/a.wav", ROOT + "\\Hits\\b.wav", "C:\\elsewhere\\z.wav"]));
    assert.deepEqual(actions.map(function (a) { return a.type + " " + (a.rel || a.binPath); }),
        ["remove Hits/b.wav", "remove a.wav", "removeBin SFX/Hits", "removeBin SFX"]);
    assert.ok(actions.every(function (a) { return !a.force; }), "nothing is forced unless asked");
    assert.equal(actions[0].mediaPath, ROOT + "\\Hits\\b.wav");
});

test("unwatch: results - removed items go, an in-use refusal waits for Remove anyway, done when nothing is left", function () {
    var m = memoryWithFolder();
    var entry = unwatch.begin(m, "f-sfx001", { label: "SFX", root: ROOT });
    var actions = unwatch.planRemoval(entry, index([ROOT + "\\a.wav", ROOT + "\\Hits\\b.wav", ROOT + "\\Hits\\c.wav"]));
    var results = {};
    actions.forEach(function (a, i) {
        if (a.rel === "Hits/b.wav") { results[i] = { status: "refuse", payload: "item is used in a sequence" }; }
        else if (a.type === "removeBin") { results[i] = { status: "refuse", payload: "bin is not empty" }; }
        else { results[i] = { status: "ok", payload: "" }; }
    });
    var summary = unwatch.applyResults(entry, actions, results);
    assert.deepEqual(summary, { removed: 2, refused: ["Hits/b.wav"], failed: [], binsRemoved: 0, done: false });
    assert.deepEqual(Object.keys(entry.files), ["Hits/b.wav"]);
    assert.deepEqual(unwatch.counts(entry), { items: 1, bins: 2, refused: 1 });

    /* "Remove anyway" for that one item: forced, and the bins are tried again. */
    var again = unwatch.planRemoval(entry, index([ROOT + "\\Hits\\b.wav"]), { force: ["Hits/b.wav"] });
    assert.deepEqual(again.map(function (a) { return a.type + " " + (a.rel || a.binPath) + (a.force ? " force" : ""); }),
        ["remove Hits/b.wav force", "removeBin SFX/Hits", "removeBin SFX"]);
    var ok = {};
    again.forEach(function (a, i) { ok[i] = { status: a.binPath === "SFX" ? "refuse" : "ok", payload: "" }; });
    var last = unwatch.applyResults(entry, again, ok);
    assert.equal(last.done, true, "no items left: the question is finished");
    assert.equal(last.binsRemoved, 1);

    unwatch.finish(m, "f-sfx001");
    assert.deepEqual(m.pending.unwatch, {});
});

test("unwatch: an item already gone from the project is dropped from the question without an action", function () {
    var m = memoryWithFolder();
    var entry = unwatch.begin(m, "f-sfx001", { label: "SFX", root: ROOT });
    var actions = unwatch.planRemoval(entry, index([]));
    assert.deepEqual(actions.map(function (a) { return a.type; }), ["removeBin", "removeBin"]);
    assert.deepEqual(Object.keys(entry.files), [], "nothing left to ask about");
});

test("unwatch: a refused item that is not on a timeline is reported as failed, not offered Remove anyway", function () {
    var m = memoryWithFolder();
    var entry = unwatch.begin(m, "f-sfx001", { label: "SFX", root: ROOT });
    var actions = unwatch.planRemoval(entry, index([ROOT + "\\a.wav"]));
    var results = {};
    actions.forEach(function (a, i) {
        results[i] = a.type === "remove" ? { status: "fail", payload: "deleteBin returned false" } : { status: "skip", payload: "" };
    });
    var summary = unwatch.applyResults(entry, actions, results);
    assert.deepEqual(summary.refused, []);
    assert.deepEqual(summary.failed, ["a.wav"]);
    assert.ok(entry.files["a.wav"], "kept in the question so it can be tried again");
});
