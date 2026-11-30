/*
 * problems.js - the problems list (simple redesign phase 4, D14, D15, ADR 0008): things that could
 * not be added, or a check that failed. A problem never asks; it is a sentence and a few buttons.
 *
 *   canRename(entry) -> true when a mismatched file has a known fix, so the panel renames it by itself
 *   build({ flagged, mismatched, errors, hidden }) -> [problem]
 *   problem = { key, kind, text, actions: ["retry" | "explorer" | "copy" | "hide"], folderId?, rel?, entry }
 *
 * `mismatched` entries are the planner's, with `refused` (why the rename was refused) added by the
 * panel. `hidden` is { key: true }: what Hide was pressed on. A key holds the problem's reason, so
 * the same file failing for a new reason (or changed on disk) is shown again.
 *
 * Pure: no I/O, no DOM.
 */
"use strict";

var config = require("./config");

/* What sniff.js found, when a rename can fix it: only kinds Bin Sync adds (screens.md section 4). */
var KINDS = {
    jpeg: "a JPEG", png: "a PNG", gif: "a GIF", bmp: "a BMP", tiff: "a TIFF", webp: "a WebP", psd: "a Photoshop file",
    wav: "a WAV", mp3: "an MP3", flac: "a FLAC", aiff: "an AIFF", isobmff: "an MP4 or MOV", matroska: "an MKV",
    avi: "an AVI"
};

/* ADR 0008: only when its real type is known, and only to an extension Bin Sync adds. */
function canRename(entry) {
    return !!entry && !entry.unreadable && !!KINDS[entry.detected] &&
        config.MEDIA_EXTENSIONS.indexOf(entry.suggestExtension) !== -1;
}

function baseName(rel) {
    var parts = String(rel || "").split("/");
    return parts[parts.length - 1];
}

/* "the project file is locked." -> "the project file is locked" */
function trimmed(text) { return String(text || "").trim().replace(/\.\s*$/, ""); }

function mismatchedProblem(entry) {
    var name = baseName(entry.rel);
    var problem = { kind: "mismatched", folderId: entry.folderId, rel: entry.rel, entry: entry, actions: ["explorer", "hide"] };
    if (!canRename(entry)) {
        problem.text = name + " isn't a file Premiere can open";
    } else if (entry.refused) {
        var newName = name.replace(/\.[^.]+$/, "") + entry.suggestExtension;
        problem.text = name + " is really " + KINDS[entry.detected] + ", but " +
            (String(entry.refused).indexOf(newName + " already exists") === 0 ? newName + " already exists"
                                                                               : "it couldn't be renamed: " + entry.refused);
    } else {
        return null;                    /* being renamed by itself (ADR 0008) */
    }
    problem.key = ["mismatched", entry.folderId, entry.rel, entry.fingerprint || "", problem.text].join("|");
    return problem;
}

/* What gave up, by the planner's reason. Removals refused are kept now (ADR 0007), so rare. */
var GAVE_UP = { "refresh keeps failing": "Premiere couldn't refresh it", "re-filing keeps failing": "Premiere couldn't move it",
                "removal keeps being refused": "Premiere couldn't remove it" };

function gaveUpProblem(entry) {
    var text = baseName(entry.rel) + ": " + (GAVE_UP[entry.reason] || "Premiere couldn't open it");
    return { key: ["gaveUp", entry.folderId, entry.rel, entry.lastError || "", text].join("|"), kind: "gaveUp",
             folderId: entry.folderId, rel: entry.rel, entry: entry, text: text, actions: ["retry", "explorer", "hide"] };
}

function build(input) {
    var hidden = input.hidden || {};
    var list = [];
    (input.errors || []).forEach(function (error) {
        list.push({ key: "error|" + error, kind: "error", entry: { lastError: String(error) },
                    text: "Couldn't check the project: " + trimmed(error), actions: ["retry", "copy"] });
    });
    (input.mismatched || []).forEach(function (entry) {
        var problem = mismatchedProblem(entry);
        if (problem) { list.push(problem); }
    });
    (input.flagged || []).forEach(function (entry) { list.push(gaveUpProblem(entry)); });
    return list.filter(function (p) { return !hidden[p.key]; });
}

module.exports = { canRename: canRename, build: build };
