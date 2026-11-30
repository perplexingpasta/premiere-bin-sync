/*
 * questions - the mass-removal rule (plan phase 3, D11, seam S2): more than 10 removals due at once,
 * across the whole project, become one question. And the two questions the panel can ask, their
 * words and their answers (screens.md sections 5 and 6), moved here from needsyou.test.js in phase 8.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");

var questions = require("../extension/engine/questions");

function removals(folderId, n, from) {
    var out = [];
    for (var i = 0; i < n; i++) {
        out.push({ type: "remove", rel: "f" + (from + i) + ".mov", fingerprint: "10:1", folderId: folderId });
    }
    return out;
}

test("11 removals across two folders are one mass-removal question holding all 11", function () {
    var plan = { actions: [{ type: "import", rel: "new.mov", folderId: "a" }]
        .concat(removals("a", 6, 0), removals("b", 5, 6), [{ type: "removeBin", binPath: "Gone", folderId: "a" }]) };
    var out = questions.massRemoval(plan);
    assert.ok(out.question, "one question");
    assert.equal(out.question.count, 11);
    assert.equal(out.question.actions.length, 11);
    var held = out.plan.actions.filter(function (a) { return a.needsApproval && a.type === "remove"; });
    assert.deepEqual(held.map(function (a) { return a.rel; }).sort(),
                     out.question.actions.map(function (a) { return a.rel; }).sort());
    var byType = {};
    out.plan.actions.forEach(function (a) { byType[a.type] = !!a.needsApproval; });
    assert.equal(byType.import, false, "imports carry on");
    assert.equal(byType.removeBin, true, "nothing is removed until it is answered, bins included");
    assert.equal(plan.actions.filter(function (a) { return a.needsApproval; }).length, 0, "the plan given is not changed");
});

test("10 removals are no question", function () {
    var plan = { actions: removals("a", 10, 0) };
    var out = questions.massRemoval(plan);
    assert.equal(out.question, null);
    assert.ok(out.plan.actions.every(function (a) { return !a.needsApproval; }));
});

test("removals already approved by a yes are not counted again", function () {
    var approved = removals("a", 11, 0).map(function (a) { a.approved = true; return a; });
    var out = questions.massRemoval({ actions: approved });
    assert.equal(out.question, null);
});

test("bin removals do not count toward the 10", function () {
    var bins = [];
    for (var i = 0; i < 12; i++) { bins.push({ type: "removeBin", binPath: "B" + i, folderId: "a" }); }
    var out = questions.massRemoval({ actions: removals("a", 10, 0).concat(bins) });
    assert.equal(out.question, null);
});

/* ---------- the questions (moved from needsyou.test.js, phase 8) ---------- */

function labels(entry) { return entry.answers.map(function (a) { return a.label; }); }

function heldRemoval(rel, folderId) {
    return { type: "remove", rel: rel, folderId: folderId || "f-foot", fingerprint: "10:20", needsApproval: true };
}

test("a mass removal is one question: \"14 files were deleted from disk\" with Remove 14 items and Keep them", function () {
    var held = [];
    for (var i = 1; i <= 14; i++) { held.push(heldRemoval("A0" + (i < 10 ? "0" : "") + i + ".mov", i % 2 ? "f-foot" : "f-rend")); }
    var entries = questions.build({ plan: { held: held, massRemoval: { kind: "massRemoval", count: 14, actions: held } } });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].kind, "massRemoval");
    assert.equal(entries[0].title, "14 files were deleted from disk");
    assert.equal(entries[0].detail, "Remove their items from the project? Items used in a sequence are always kept.");
    assert.deepEqual(labels(entries[0]), ["Remove 14 items", "Keep them"]);
    assert.deepEqual(entries[0].answers.map(function (a) { return a.decision; }), ["approve", "deny"]);
    assert.equal(entries[0].actions.length, 14, "its answers act on all 14, across both folders");
});

test("a risky home folder is one question", function () {
    var entries = questions.build({ riskyHome: { name: "Desktop", count: 1240 } });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].title, "Copy everything in Desktop into this project?");
    assert.equal(entries[0].detail, "This project is saved in Desktop, which holds more than 500 files.",
                 "the count stops past 500 (phase 2)");
    assert.deepEqual(labels(entries[0]), ["Copy it", "Don't copy"]);
});

/* Also covers needsyou.test.js's "removals, renames, moves, deleted folders, grown sequences and big
   imports make no entry (ADR 0007)", "a removed-in-project file is not an entry (D12)", "a
   moved-in-project item is not" and "a re-file is never an entry": every one of those is in the
   plan here, and only the two questions come back. */
test("only the mass removal and the risky home folder are questions, and each has an answer", function () {
    var held = [heldRemoval("a.mov"),
        { type: "changePath", rel: "n.mov", fromRel: "o.mov", matchedBy: "size-time", folderId: "f-foot" },
        { type: "removeBin", binPath: "Footage/Day3", folderId: "f-foot", needsApproval: true },
        { type: "extendSequence", name: "s_##.png", fromFrames: 1, frames: 2, seqKey: "s", folderId: "f-foot" },
        { type: "bigImport", count: 201, examples: [], folderId: "f-foot" },
        { type: "refile", count: 42, revision: 3, folderId: "f-foot", needsApproval: true }];
    var entries = questions.build({
        riskyHome: { name: "Desktop", count: 1240 },
        plan: {
            held: held,
            massRemoval: { kind: "massRemoval", count: 11, actions: [held[0]] },
            mismatched: [{ rel: "m.png", folderId: "f-foot", detected: "jpeg" }],
            conflicts: [{ kind: "removed-in-project", rel: "x.mp4", folderId: "f-foot" },
                        { kind: "moved-in-project", rel: "A003.mov", folderId: "f-foot", recordedBin: "Footage", currentBin: "Selects" }],
            flagged: [{ rel: "g.mov", folderId: "f-foot", attempts: 3 }]
        }
    });
    assert.deepEqual(entries.map(function (e) { return e.kind; }).sort(), ["massRemoval", "riskyHome"]);
    entries.forEach(function (e) { assert.ok(e.answers.length >= 1, e.kind + " has an answer"); });
});
