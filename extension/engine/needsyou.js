/*
 * needsyou.js - the one Needs you list (plan phase 3, L7, L8): everything waiting on a person, as
 * cards with a sentence and at least one answer.
 *
 *   build({ plan, unwatch, folders, memory, lastError }) -> entries
 *   entry = { key, kind, folderId, title, detail, items: [entry...], answers: [answer...], actions }
 *   answer = { label, decision, primary?, quiet?, rel? }
 *
 * The words live here, not in ui.js, so they are tested without the DOM. They come from
 * docs/design/screens.md section 5, and from the user's answers of 2026-11-28 where it has none.
 * `actions` are what an answer acts on (the held removals, or gave-up files); the panel
 * answers each of them through its one answer path, so a group is no new way to answer.
 *
 * Pure: no I/O, no DOM.
 */
"use strict";

var config = require("./config");

function baseName(rel) {
    var parts = String(rel || "").split("/");
    return parts[parts.length - 1];
}

function folderName(folders, id) {
    var row = (folders || []).filter(function (f) { return f.id === id; })[0];
    return row ? row.name : "this folder";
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

/*
 * Two or more cards of the same kind from the same folder become one card (screens.md section 5,
 * "Grouping"). Its answers act on all of them; Review each… opens the single cards.
 */
var GROUPS = {
    mismatched: {
        title: function (n, where) { return n + " files in " + where + " have the wrong extension"; },
        /* Only when every one of them has a known fix (screens.md section 5). */
        answers: function (n, list) {
            var all = list.every(function (e) { return e.answers.some(function (a) { return a.decision === "renameForMe"; }); });
            return all ? [{ label: "Rename all " + n + " for me", decision: "renameForMe", primary: true }] : [];
        },
        /* The user, 2026-11-28: each file's line says why it was not renamed. */
        note: function (list) {
            var refused = list.filter(function (e) { return e.note; }).length;
            return refused ? "Couldn't rename " + refused + " of them. Review each… says why." : "";
        }
    },
    gaveUp: {
        title: function (n, where) { return "Couldn't import " + n + " files from " + where; },
        answers: function () {
            return [{ label: "Try again", decision: "retry", primary: true }, { label: "Copy details", decision: "copyDetails" }];
        }
    }
};

var REVIEW = { label: "Review each…", decision: "review", quiet: true };

function group(kind, folderId, list, folders) {
    var spec = GROUPS[kind];
    var actions = [];
    list.forEach(function (e) { actions = actions.concat(e.actions || []); });
    var card = {
        key: kind + ":" + folderId,
        kind: kind,
        folderId: folderId,
        title: spec.title(list.length, folderName(folders, folderId)),
        detail: spec.detail || "",
        items: list.map(spec.item ? spec.item : function (e) { return e; }),
        answers: spec.answers(list.length, list).concat([REVIEW]),
        actions: actions
    };
    var note = spec.note ? spec.note(list) : "";
    if (note) { card.note = note; }
    return card;
}

function grouped(cards, folders) {
    var out = [];
    var seen = {};
    cards.forEach(function (card) {
        if (!GROUPS[card.kind]) { out.push(card); return; }
        var at = card.kind + "\u0000" + card.folderId;
        if (!seen[at]) { seen[at] = []; out.push(seen[at]); }
        seen[at].push(card);
    });
    return out.map(function (slot) {
        if (!Array.isArray(slot)) { return slot; }
        return slot.length === 1 ? slot[0] : group(slot[0].kind, slot[0].folderId, slot, folders);
    });
}

/* "The file format is not supported." -> the same, and "" -> nothing. */
function quoted(text) {
    var s = String(text || "").trim();
    if (!s) { return ""; }
    return "Premiere said \"" + s.replace(/\.?$/, ".") + "\" ";
}

function gaveUp(entry) {
    return {
        key: "gaveUp:" + entry.folderId + ":" + entry.rel,
        kind: "gaveUp",
        folderId: entry.folderId,
        title: "Couldn't import " + baseName(entry.rel),
        detail: quoted(entry.lastError) + "Tried " + entry.attempts + " times, now waiting for you.",
        items: [],
        answers: [{ label: "Try again", decision: "retry", primary: true }, { label: "Copy details", decision: "copyDetails" },
                  { label: "Show in Explorer", decision: "showInExplorer", quiet: true }],
        actions: [entry]
    };
}

/* What sniff.js found, in plain words (user, 2026-11-28). PostScript is not in that list: added. */
var KINDS = {
    jpeg: "a JPEG picture", png: "a PNG picture", gif: "a GIF picture", bmp: "a BMP picture", tiff: "a TIFF picture",
    webp: "a WebP picture", psd: "a Photoshop file", wav: "a WAV sound file", mp3: "an MP3 sound file",
    flac: "a FLAC sound file", aiff: "an AIFF sound file", isobmff: "an MP4 or MOV video", matroska: "an MKV video",
    avi: "an AVI video", pdf: "a PDF", svg: "an SVG picture", postscript: "a PostScript file"
};

function mismatched(entry, refused) {
    var name = baseName(entry.rel);
    var kind = entry.unreadable ? null : KINDS[entry.detected];
    var answers = [{ label: "Show in Explorer", decision: "showInExplorer" },
                   { label: "Ignore", decision: "ignore", quiet: true }];
    /* Only a rename fixname.js will do (ADR 0006): to an extension Bin Sync adds. */
    if (kind && config.MEDIA_EXTENSIONS.indexOf(entry.suggestExtension) !== -1) {
        answers.unshift({ label: "Rename it for me", decision: "renameForMe", primary: true });
    }
    var card = { key: "mismatched:" + entry.folderId + ":" + entry.rel, kind: "mismatched", folderId: entry.folderId,
                 items: [], answers: answers, actions: [entry] };
    if (!kind) {
        card.title = name + " isn't a file Premiere can open";
        card.detail = "Its contents don't match its name, and Bin Sync can't tell what it really is.";
        return card;
    }
    var why = refused && refused[entry.folderId] ? refused[entry.folderId][entry.rel] : null;
    if (why) { card.note = "Couldn't rename it: " + why + ". Nothing was changed."; }
    card.title = name + " is really " + kind;
    card.detail = "Premiere can't open it under this name." + (entry.suggestExtension
        ? " Renaming it to " + name.replace(/\.[^.]+$/, "") + entry.suggestExtension + " fixes it, then it's added by itself."
        : "");
    return card;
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

/* Ignore or Leave it out was said to this file as it is now (same path, same size + time). */
function answeredBefore(memory, entry, list) {
    var block = memory && memory.folders ? memory.folders[entry.folderId] : null;
    var said = block && block[list] ? block[list][entry.rel] : undefined;
    return said !== undefined && said === entry.fingerprint;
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
    if (input.lastError) {
        var reason = String(input.lastError).replace(/\.?\s*$/, ".");
        cards.push({ key: "error", kind: "error", folderId: null, title: "Something went wrong while checking",
                     detail: reason.charAt(0).toUpperCase() + reason.slice(1) + " Bin Sync tries again on the next check.",
                     items: [], actions: [{ lastError: String(input.lastError) }],
                     answers: [{ label: "Try again", decision: "scan", primary: true },
                               { label: "Copy details", decision: "copyDetails" }] });
    }
    (input.unwatch || []).forEach(function (q) { cards.push(unwatchCard(q)); });
    (input.folders || []).forEach(function (row) { if (row.binDeleted) { cards.push(binDeletedCard(row, input.memory)); } });
    if (plan.massRemoval) { cards.push(massRemovalCard(plan.massRemoval)); }
    (plan.mismatched || []).forEach(function (entry) {
        if (answeredBefore(input.memory, entry, "ignored")) { return; }
        cards.push(mismatched(entry, input.renameRefused));
    });
    (plan.flagged || []).forEach(function (entry) { cards.push(gaveUp(entry)); });
    return grouped(cards, input.folders);
}

module.exports = { build: build };
