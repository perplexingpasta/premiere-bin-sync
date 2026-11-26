/*
 * unwatch.js - what happens to a folder's items when you stop watching it (D11).
 *
 * Stopping watching takes the folder out of the sidecar at once, so nothing scans it any more. Its
 * items and bins stay in the project, and a question is left in the project's memory:
 *
 *   memory.pending.unwatch[<folder id>] = { label, root, files: { rel: mediaPath }, binsCreated,
 *                                           refused: { rel: true }, at }
 *
 *   Keep everything  -> the question is dropped; the mirror simply forgets the folder.
 *   Remove           -> `remove` for every recorded item still in the project, then `removeBin` for
 *                       the bins the mirror created, deepest first.
 *
 * The removal uses the host's ordinary guards: an item used in a sequence is refused and stays in
 * the question with "Remove anyway" (a forced remove, one item at a time), and a bin is deleted only
 * when it is empty - so a bin holding anything you put there by hand survives. Bins the mirror did
 * not create are never even tried. The question is finished when no item is left to ask about.
 *
 * Pure: no I/O. The panel runs the actions through the host and hands the results back.
 */
"use strict";

var path = require("path");
var paths = require("./paths");

/* Move one folder's records into a question, and drop its memory block. */
function begin(memory, folderId, info) {
    var block = memory.folders[folderId] || { files: {}, binsCreated: [] };
    var root = (info && info.root) || "";
    var files = {};
    Object.keys(block.files || {}).forEach(function (rel) {
        var record = block.files[rel] || {};
        files[rel] = record.mediaPath || path.join(root, rel.split("/").join(path.sep));
    });
    var entry = {
        label: (info && info.label) || folderId,
        root: root,
        files: files,
        binsCreated: (block.binsCreated || []).slice(),
        refused: {},
        at: Date.now()
    };
    if (!memory.pending) { memory.pending = { unwatch: {}, refile: {} }; }
    if (!memory.pending.unwatch) { memory.pending.unwatch = {}; }
    memory.pending.unwatch[folderId] = entry;
    delete memory.folders[folderId];
    return entry;
}

/* The question is settled, either way. */
function finish(memory, folderId) {
    if (memory.pending && memory.pending.unwatch) { delete memory.pending.unwatch[folderId]; }
}

function counts(entry) {
    return {
        items: Object.keys(entry.files).length,
        bins: entry.binsCreated.length,
        refused: Object.keys(entry.refused).length
    };
}

/**
 * The actions for "Remove". An item no longer in the project is dropped from the question here.
 * @param {object} entry          the pending question (changed: items already gone are dropped)
 * @param {object} projectIndex   a fresh host.index()
 * @param {object} [options]      { force: [rel] } - "Remove anyway": only these items, forced
 */
function planRemoval(entry, projectIndex, options) {
    var forced = (options && options.force) || null;
    var present = {};
    (projectIndex.items || []).forEach(function (item) {
        if (item.mediaPath) { present[paths.normalizeForCompare(item.mediaPath)] = true; }
    });

    var actions = [];
    Object.keys(entry.files).sort().forEach(function (rel) {
        var mediaPath = entry.files[rel];
        if (!present[paths.normalizeForCompare(mediaPath)]) {
            delete entry.files[rel];
            delete entry.refused[rel];
            return;
        }
        if (forced && forced.indexOf(rel) < 0) { return; }
        actions.push({ type: "remove", rel: rel, mediaPath: mediaPath, force: !!forced });
    });

    entry.binsCreated.slice().sort(function (a, b) {
        var d = paths.binDepth(b) - paths.binDepth(a);
        return d !== 0 ? d : (a < b ? -1 : a > b ? 1 : 0);
    }).forEach(function (binPath) {
        actions.push({ type: "removeBin", binPath: binPath });
    });
    return actions;
}

/**
 * Fold the host's answers back into the question.
 * @returns {{removed, refused: string[], failed: string[], binsRemoved, done}}
 */
function applyResults(entry, actions, results) {
    var summary = { removed: 0, refused: [], failed: [], binsRemoved: 0, done: false };
    actions.forEach(function (action, index) {
        var result = (results && results[index]) || { status: "unknown", payload: "" };
        if (action.type === "removeBin") {
            if (result.status === "ok") { summary.binsRemoved++; }
            /* Gone (ok, or already gone): never try it again. Refused because it is not empty: it
               stays on the list while there are items left that could empty it. */
            if (result.status === "ok" || result.status === "skip") {
                entry.binsCreated = entry.binsCreated.filter(function (b) { return b !== action.binPath; });
            }
            return;
        }
        if (result.status === "ok" || result.status === "skip") {
            summary.removed += result.status === "ok" ? 1 : 0;
            delete entry.files[action.rel];
            delete entry.refused[action.rel];
        } else if (result.status === "refuse" && /used in a sequence/i.test(result.payload || "")) {
            entry.refused[action.rel] = true;
            summary.refused.push(action.rel);
        } else {
            summary.failed.push(action.rel);
        }
    });
    summary.done = Object.keys(entry.files).length === 0;
    return summary;
}

module.exports = {
    begin: begin,
    finish: finish,
    counts: counts,
    planRemoval: planRemoval,
    applyResults: applyResults
};
