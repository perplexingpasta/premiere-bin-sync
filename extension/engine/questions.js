/*
 * questions.js - the mass-removal question (D11, ADR 0007).
 *
 * Removals run by themselves, but more than MASS_REMOVAL of them due at once, across the whole
 * project in one cycle, is usually an accident (a renamed folder, an unplugged drive the offline
 * rule did not catch). So all of them are held as one question: Remove them, or Keep them.
 *
 * Counted: `remove` actions not already approved by a yes. Not counted: bin removals. While the
 * question is open the bin removals wait too, so nothing is removed until it is answered (screens.md
 * section 5).
 *
 * Pure: no I/O.
 */
"use strict";

var MASS_REMOVAL = 10;

function held(action) {
    var copy = {};
    Object.keys(action).forEach(function (k) { copy[k] = action[k]; });
    copy.needsApproval = true;
    return copy;
}

/* (merged plan) -> { plan, question }. The plan is a copy; question is null or
   { kind: "massRemoval", count, actions: [the held removals] }. */
function massRemoval(plan) {
    var actions = plan.actions || [];
    var due = actions.filter(function (a) { return a.type === "remove" && !a.approved; });
    if (due.length <= MASS_REMOVAL) { return { plan: plan, question: null }; }

    var out = {};
    Object.keys(plan).forEach(function (k) { out[k] = plan[k]; });
    var question = { kind: "massRemoval", count: due.length, actions: [] };
    out.actions = actions.map(function (a) {
        if (a.type === "removeBin") { return held(a); }
        if (due.indexOf(a) < 0) { return a; }
        var copy = held(a);
        question.actions.push(copy);
        return copy;
    });
    return { plan: out, question: question };
}

module.exports = { massRemoval: massRemoval, MASS_REMOVAL: MASS_REMOVAL };
