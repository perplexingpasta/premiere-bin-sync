/*
 * questions.js - the two questions the panel can ask (ADR 0007): mass removal (D11) and a risky
 * home folder (D6).
 *
 * Removals run by themselves, but more than MASS_REMOVAL of them due at once, across the whole
 * project in one cycle, is usually an accident (a renamed folder, an unplugged drive the offline
 * rule did not catch). So all of them are held as one question: Remove them, or Keep them.
 *
 * Counted: `remove` actions not already approved by a yes. Not counted: bin removals. While the
 * question is open the bin removals wait too, so nothing is removed until it is answered (screens.md
 * section 5).
 *
 *   build({ plan, riskyHome }) -> entries, the questions as the panel shows them
 *   entry = { key, kind, folderId, title, detail, items: [], answers: [answer...], actions }
 *   answer = { label, decision, primary? }
 *
 * The words live here, not in ui.js, so they are tested without the DOM. They come from
 * docs/design/screens.md sections 5 and 6. `actions` are what an answer acts on (the held
 * removals); the panel answers each of them through its one answer path.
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

function plural(n, word) { return n + " " + word + (n === 1 ? "" : "s"); }

/* 1840 -> "1,840" */
function thousands(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }

/* D11, screens.md section 5: more than 10 removals due at once, held as one question. */
function massRemovalCard(q) {
    return { key: "massRemoval", kind: "massRemoval", folderId: null,
             title: thousands(q.count) + " files were deleted from disk",
             detail: "Remove their items from the project? Items used in a sequence are always kept.",
             items: [], actions: q.actions,
             answers: [{ label: "Remove " + thousands(q.count) + " items", decision: "approve", primary: true },
                       { label: "Keep them", decision: "deny" }] };
}

/* D6: the home folder is too broad to copy without asking once. More than 500 is all the count knows. */
function riskyHomeCard(q) {
    var held = q.count > 500 ? "more than 500 files" : plural(q.count, "file");
    return { key: "riskyHome", kind: "riskyHome", folderId: "home",
             title: "Copy everything in " + q.name + " into this project?",
             detail: "This project is saved in " + q.name + ", which holds " + held + ".",
             items: [], actions: [],
             answers: [{ label: "Copy it", decision: "copyHome", primary: true }, { label: "Don't copy", decision: "skipHome" }] };
}

function build(input) {
    var plan = input.plan || {};
    var cards = [];
    if (input.riskyHome) { cards.push(riskyHomeCard(input.riskyHome)); }
    if (plan.massRemoval) { cards.push(massRemovalCard(plan.massRemoval)); }
    return cards;
}

module.exports = { massRemoval: massRemoval, MASS_REMOVAL: MASS_REMOVAL, build: build };
