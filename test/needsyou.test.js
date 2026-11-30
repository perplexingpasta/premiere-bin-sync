/*
 * needsyou.test.js - the questions (plan phase 3, seam S2): which cards there are, their words and
 * their answers. The words are copied from docs/design/screens.md section 5, or from the user's
 * answers of 2026-11-28 where that section has none.
 *
 * Simple redesign phase 4: a gave-up file, a mismatched file and a loop error are problems, not
 * cards (D15). "a gave-up file is an entry…", the three "a mismatched file…" tests, "two or more
 * cards… are grouped", "a loop error is an entry…" and "a group whose renames were refused…" are
 * covered by problems.test.js (one test per kind, and Rename it for me is gone: ADR 0008).
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert");

var needsyou = require("../extension/engine/needsyou");

var FOLDERS = [{ id: "f-foot", name: "Footage" }, { id: "f-rend", name: "Renders" }];

function build(over) {
    var input = { plan: { held: [], flagged: [], mismatched: [], conflicts: [] }, unwatch: [], folders: FOLDERS,
                  memory: null, lastError: null };
    Object.keys(over || {}).forEach(function (k) { input[k] = over[k]; });
    return needsyou.build(input);
}

function removal(rel, folderId) {
    return { type: "remove", rel: rel, folderId: folderId || "f-foot", fingerprint: "10:20", needsApproval: true };
}

function labels(entry) { return entry.answers.map(function (a) { return a.label; }); }

/* Rewrites the removal, Remove anyway, rename, move, deleted folder, grown sequence and big import
   cards: none of them asks any more (ADR 0007). */
test("removals, renames, moves, deleted folders, grown sequences and big imports make no entry (ADR 0007)", function () {
    var entries = build({ plan: { held: [removal("a.mov"),
        { type: "changePath", rel: "n.mov", fromRel: "o.mov", matchedBy: "size-time", folderId: "f-foot" },
        { type: "changePath", rel: "Day2/A.mov", fromRel: "Day1/A.mov", matchedBy: "name", folderId: "f-foot" },
        { type: "removeBin", binPath: "Footage/Day3", folderId: "f-foot", needsApproval: true },
        { type: "extendSequence", name: "s_##.png", fromFrames: 1, frames: 2, seqKey: "s", folderId: "f-foot" },
        { type: "bigImport", count: 201, examples: [], folderId: "f-foot" }] } });
    assert.deepEqual(entries, []);
});

test("a mass removal is one entry: \"14 files were deleted from disk\" with Remove 14 items and Keep them", function () {
    var held = [];
    for (var i = 1; i <= 14; i++) { held.push(removal("A0" + (i < 10 ? "0" : "") + i + ".mov", i % 2 ? "f-foot" : "f-rend")); }
    var entries = build({ plan: { held: held, massRemoval: { kind: "massRemoval", count: 14, actions: held } } });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].kind, "massRemoval");
    assert.equal(entries[0].title, "14 files were deleted from disk");
    assert.equal(entries[0].detail, "Remove their items from the project? Items used in a sequence are always kept.");
    assert.deepEqual(labels(entries[0]), ["Remove 14 items", "Keep them"]);
    assert.deepEqual(entries[0].answers.map(function (a) { return a.decision; }), ["approve", "deny"]);
    assert.equal(entries[0].actions.length, 14, "its answers act on all 14, across both folders");
});

/* Rewrites "a removed-in-project file is an entry": it is left out with no question (D12). */
test("a removed-in-project file is not an entry (D12)", function () {
    var entries = build({ plan: { conflicts: [{ kind: "removed-in-project", rel: "Talk/interview_02.mp4", folderId: "f-foot" }] } });
    assert.deepEqual(entries, []);
});

test("a moved-in-project item is not", function () {
    var entries = build({ plan: { conflicts: [{ kind: "moved-in-project", rel: "A003.mov", folderId: "f-foot",
                                                recordedBin: "Footage", currentBin: "Selects" }] } });
    assert.deepEqual(entries, []);
});

/* Test 8: the other kinds of card, each one entry (screens.md section 5, "The other kinds of card"). */
function one(over) {
    var entries = build(over);
    assert.equal(entries.length, 1, "one entry: " + JSON.stringify(entries.map(function (e) { return e.title; })));
    return entries[0];
}

test("a folder whose bin was deleted is one entry", function () {
    var card = one({ folders: [{ id: "f-foot", name: "Footage", binDeleted: true }],
                     memory: { folders: { "f-foot": { deletedBins: { "Footage": ["a.mov"] } } } } });
    assert.equal(card.title, "The bin \"Footage\" was deleted in your project");
    assert.equal(card.detail, "Bin Sync stopped adding to it. Recreate the bin to bring its files back, or stop watching Footage.");
    assert.deepEqual(labels(card), ["Recreate the bin", "Stop watching…"]);
});

test("an unwatch question is one entry", function () {
    var card = one({ unwatch: [{ id: "f-old", label: "Footage", items: 168, bins: 14, refused: [] }] });
    assert.equal(card.title, "You stopped watching Footage");
    assert.equal(card.detail, "Its 168 items and 14 bins are still in your project. Keep them, or remove them. Clips used in a sequence are kept and asked about again.");
    assert.deepEqual(labels(card), ["Keep everything", "Remove 168 items and 14 bins"]);
});

test("an unwatch question after Premiere kept some offers Remove anyway for each", function () {
    var card = one({ unwatch: [{ id: "f-old", label: "Footage", items: 3, bins: 1, refused: ["Day1/A001.mov", "A002.mov"] }] });
    assert.equal(card.note, "Kept because they're used in a sequence: A001.mov, A002.mov.");
    assert.deepEqual(labels(card), ["Keep everything", "Remove 1 item and 1 bin", "Remove anyway: A001.mov", "Remove anyway: A002.mov"]);
});

/* Rewrites "a re-file is one entry": phase 5 asks it in the folder's settings, at the moment of the change (L12). */
test("a re-file is never an entry", function () {
    assert.deepEqual(build({ plan: { held: [{ type: "refile", count: 42, revision: 3, folderId: "f-foot", needsApproval: true }] } }), []);
});

/* One example of every kind build() can return (checked against needsyou.js by reading it). */
test("every entry of every kind has at least one answer", function () {
    var held = [removal("a.mov")];
    var entries = build({
        folders: [{ id: "f-foot", name: "Footage", settings: {} }, { id: "f-gone", name: "Gone", binDeleted: true }],
        unwatch: [{ id: "f-old", label: "Old", items: 1, bins: 0, refused: [] }],
        riskyHome: { name: "Desktop", count: 1240 },
        lastError: "boom",
        plan: {
            held: held,
            massRemoval: { kind: "massRemoval", count: 11, actions: held },
            mismatched: [{ rel: "m.png", folderId: "f-foot", detected: "jpeg" }],
            conflicts: [{ kind: "removed-in-project", rel: "x.mp4", folderId: "f-foot" }],
            flagged: [{ rel: "g.mov", folderId: "f-foot", attempts: 3 }]
        }
    });
    var kinds = entries.map(function (e) { return e.kind; }).sort();
    /* A loop error, a mismatched file and a gave-up file are problems now (problems.js). */
    assert.deepEqual(kinds, ["binDeleted", "massRemoval", "riskyHome", "unwatch"]);
    entries.forEach(function (e) { assert.ok(e.answers.length >= 1, e.kind + " has an answer"); });
});
