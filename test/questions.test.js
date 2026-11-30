/*
 * questions - the mass-removal rule (plan phase 3, D11, seam S2): more than 10 removals due at once,
 * across the whole project, become one question.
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
