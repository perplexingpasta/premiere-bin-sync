/*
 * needsyou.js - the questions (plan phase 3, L7, L8): everything waiting on a person's answer, as
 * cards with a sentence and at least one answer. What couldn't be added is a problem, not a
 * question (engine/problems.js, simple redesign phase 4).
 *
 *   build({ plan, unwatch, riskyHome, folders, memory }) -> entries
 *   entry = { key, kind, folderId, title, detail, items: [entry...], answers: [answer...], actions }
 *   answer = { label, decision, primary?, quiet?, rel? }
 *
 * The words live here, not in ui.js, so they are tested without the DOM. They come from
 * docs/design/screens.md section 5, and from the user's answers of 2026-11-28 where it has none.
 * `actions` are what an answer acts on (the held removals); the panel answers each of them
 * through its one answer path.
 *
 * Pure: no I/O, no DOM.
 */
"use strict";

function baseName(rel) {
    var parts = String(rel || "").split("/");
    return parts[parts.length - 1];
}

function plural(n, word) { return n + " " + word + (n === 1 ? "" : "s"); }

/* 1840 -> "1,840" */
function thousands(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }

/* "Footage/Day3" -> "Footage ▸ Day3" */
function binWords(binPath) { return String(binPath || "").split("/").join(" ▸ "); }

/* D11, screens.md section 5: more than 10 removals due at once, held as one question. */
function massRemovalCard(q) {
    return { key: "massRemoval", kind: "massRemoval", folderId: null,
             title: thousands(q.count) + " files were deleted from disk",
             detail: "Remove their items from the project? Items used in a sequence are always kept.",
             items: [], actions: q.actions,
             answers: [{ label: "Remove " + thousands(q.count) + " items", decision: "approve", primary: true },
                       { label: "Keep them", decision: "deny" }] };
}

/* "You stopped watching Footage": keep its items, or remove them (D11). */
function unwatchCard(q) {
    var answers = [{ label: "Keep everything", decision: "keep", primary: true }];
    var left = q.items - q.refused.length;
    if (left > 0 || (!q.refused.length && q.bins > 0)) {
        answers.push({ label: "Remove " + plural(left, "item") + " and " + plural(q.bins, "bin"), decision: "remove" });
    }
    q.refused.forEach(function (rel) {
        answers.push({ label: "Remove anyway: " + baseName(rel), decision: "removeAnyway", rel: rel });
    });
    var entry = { key: "unwatch:" + q.id, kind: "unwatch", folderId: q.id, title: "You stopped watching " + q.label,
                  detail: "Its " + plural(q.items, "item") + " and " + plural(q.bins, "bin") + " are still in your project. " +
                          "Keep them, or remove them. Clips used in a sequence are kept and asked about again.",
                  items: [], answers: answers, actions: [] };
    if (q.refused.length) {
        entry.note = "Kept because they're used in a sequence: " + q.refused.map(baseName).join(", ") + ".";
    }
    return entry;
}

/* D13: a mirror bin was deleted in the project, so its folder stopped (it is not Paused, Q2). */
function binDeletedCard(row, memory) {
    var block = memory && memory.folders ? memory.folders[row.id] : null;
    var bins = block && block.deletedBins ? Object.keys(block.deletedBins).sort() : [];
    return { key: "binDeleted:" + row.id, kind: "binDeleted", folderId: row.id,
             title: "The bin \"" + binWords(bins[0] || row.name) + "\" was deleted in your project",
             detail: "Bin Sync stopped adding to it. Recreate the bin to bring its files back, or stop watching " + row.name + ".",
             items: [], actions: [],
             answers: [{ label: "Recreate the bin", decision: "recreate", primary: true },
                       { label: "Stop watching…", decision: "stopWatching" }] };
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
    (input.unwatch || []).forEach(function (q) { cards.push(unwatchCard(q)); });
    (input.folders || []).forEach(function (row) { if (row.binDeleted) { cards.push(binDeletedCard(row, input.memory)); } });
    if (plan.massRemoval) { cards.push(massRemovalCard(plan.massRemoval)); }
    return cards;
}

module.exports = { build: build };
