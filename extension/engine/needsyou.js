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
 * `actions` are what an answer acts on (the planner's held actions, or gave-up files); the panel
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

/* The folder a file sits in, or the watch folder's name for one at its top. */
function dirOf(rel, where) {
    var parts = String(rel || "").split("/");
    return parts.length > 1 ? parts[parts.length - 2] : where;
}

/* Where a big import will land, in the words of screens.md section 4. The second line for other
   settings: user, 2026-11-28. */
function whereTheyGo(settings, subfolderBins) {
    var target = settings.target || { kind: "root" };
    var mode = settings.subfolders || "nest";
    var place = target.kind === "wrapper" ? "into a new bin \"" + target.binName + "\""
              : target.kind === "bin" ? "into the bin \"" + target.binPath + "\""
              : "at the top of the project";
    if (mode === "flatten") { return "They'll all go " + place + "."; }
    if (mode === "ignore") { return "They'll go " + place + ". Its subfolders are skipped."; }
    var kept = subfolderBins === 1 ? "its 1 subfolder kept as a bin" : "its " + subfolderBins + " subfolders kept as bins";
    if (!subfolderBins) { return "They'll go " + place + "."; }
    return "They'll go " + place + ", with " + kept + (target.kind === "root" ? "" : " inside it") + ".";
}

function card(kind, key, action, title, detail, answers) {
    return { key: kind + ":" + action.folderId + ":" + key, kind: kind, folderId: action.folderId, title: title,
             detail: detail, items: [], answers: answers, actions: [action] };
}

function yesNo(yes, no) {
    return [{ label: yes, decision: "approve", primary: true }, { label: no, decision: "deny" }];
}

/* One card per question, before grouping. */
function single(action, folders) {
    var where = folderName(folders, action.folderId);
    if (action.type === "changePath") {
        var moved = action.matchedBy === "name";
        return card("rename", action.rel, action,
            moved ? baseName(action.rel) + " moved from " + dirOf(action.fromRel, where) + " to " + dirOf(action.rel, where) + " in " + where
                  : baseName(action.fromRel) + " was renamed to " + baseName(action.rel) + " in " + where,
            "Following the " + (moved ? "move" : "rename") + " keeps every clip in your sequences linked. Otherwise it's " +
                "added as a new clip and the old one goes offline.",
            yesNo(moved ? "Follow the move" : "Follow the rename", "Add as a new clip"));
    }
    if (action.type === "removeBin") {
        return card("deletedFolder", action.binPath, action,
            "The folder " + baseName(action.binPath) + " was deleted from " + where,
            "Its bin \"" + binWords(action.binPath) + "\" is still in your project. Delete the bin too?",
            yesNo("Delete the bin", "Keep it"));
    }
    if (action.type === "extendSequence") {
        return card("grownSequence", action.seqKey, action,
            action.name + " grew from " + action.fromFrames + " to " + action.frames + " frames",
            "The clip in your project still has " + action.fromFrames + " frames. Updating it keeps the same clip. Clips " +
                "already in a sequence keep their length.",
            yesNo("Update the clip", "Leave it"));
    }
    /* A re-file is asked in the folder's settings, at the moment of the change (L12), never here. */
    if (action.type === "bigImport") {
        var folder = (folders || []).filter(function (f) { return f.id === action.folderId; })[0] || {};
        var big = card("bigImport", "", action, "Import " + thousands(action.count) + " files from " + where + "?",
            whereTheyGo(folder.settings || {}, action.subfolderBins || 0),
            [{ label: "Import", decision: "approve", primary: true }, { label: "Change settings first", decision: "settings" }]);
        big.examples = (action.examples || []).map(function (e) {
            return (e.binPath ? binWords(e.binPath) + " ▸ " : "") + e.name;
        });
        return big;
    }
    if (action.type === "remove" && action.inUseRefused) {
        return card("removeRefused", action.rel, action, "Premiere kept " + baseName(action.rel) + " because it's used in a sequence",
            "Removing it anyway also takes its clips out of every sequence that uses it.",
            [{ label: "Remove anyway", decision: "force", primary: true }, { label: "Keep it", decision: "deny" }]);
    }
    if (action.type === "remove") {
        return card("removal", action.rel, action, baseName(action.rel) + " was deleted from " + where,
            "It's still in your project. Remove it from the project too?", yesNo("Remove it", "Keep it"));
    }
    return null;
}

/*
 * Two or more cards of the same kind from the same folder become one card (screens.md section 5,
 * "Grouping"). Its answers act on all of them; Review each… opens the single cards.
 */
var GROUPS = {
    removal: {
        title: function (n, where) { return n + " files were deleted from " + where; },
        detail: "They're still in your project. Remove them from the project too?",
        answers: function (n) {
            return [{ label: "Remove all " + n, decision: "approve", primary: true }, { label: "Keep all", decision: "deny" }];
        },
        /* The review list's lines: the file's path, Remove and Keep. */
        item: function (entry) {
            return { key: entry.key, kind: entry.kind, folderId: entry.folderId, title: entry.actions[0].rel, detail: "",
                     items: [], actions: entry.actions,
                     answers: [{ label: "Remove", decision: "approve" }, { label: "Keep", decision: "deny" }] };
        }
    },
    rename: {
        title: function (n, where) { return n + " files were renamed or moved in " + where; },
        answers: function (n) { return yesNo("Follow all " + n, "Add all as new clips"); }
    },
    deletedFolder: {
        title: function (n, where) { return n + " folders were deleted from " + where; },
        answers: function (n) { return yesNo("Delete all " + n + " bins", "Keep them"); }
    },
    grownSequence: {
        title: function (n, where) { return n + " image sequences grew in " + where; },
        answers: function (n) { return yesNo(n === 2 ? "Update both" : "Update all " + n, "Leave them"); }
    },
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
    removedInProject: {
        title: function (n, where) { return "You removed " + n + " files of " + where + " from the project"; },
        answers: function () {
            return [{ label: "Import them again", decision: "importAgain" },
                    { label: "Leave them out", decision: "leaveOut" }];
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

/* Needs a look: only "removed in project" is asked. A moved item stays where it was put (L10). */
function removedInProject(entry, folders) {
    return {
        key: "removedInProject:" + entry.folderId + ":" + entry.rel,
        kind: "removedInProject",
        folderId: entry.folderId,
        title: "You removed " + baseName(entry.rel) + " from the project",
        detail: "The file is still in " + folderName(folders, entry.folderId) + ". Bin Sync won't add it back unless you say so.",
        items: [],
        answers: [{ label: "Import it again", decision: "importAgain" },
                  { label: "Leave it out", decision: "leaveOut" }],
        actions: [entry]
    };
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
    (plan.held || []).forEach(function (action) {
        var entry = single(action, input.folders);
        if (entry) { cards.push(entry); }
    });
    (plan.mismatched || []).forEach(function (entry) {
        if (answeredBefore(input.memory, entry, "ignored")) { return; }
        cards.push(mismatched(entry, input.renameRefused));
    });
    (plan.conflicts || []).forEach(function (entry) {
        if (entry.kind !== "removed-in-project" || answeredBefore(input.memory, entry, "leftOut")) { return; }
        cards.push(removedInProject(entry, input.folders));
    });
    (plan.flagged || []).forEach(function (entry) { cards.push(gaveUp(entry)); });
    return grouped(cards, input.folders);
}

module.exports = { build: build };
