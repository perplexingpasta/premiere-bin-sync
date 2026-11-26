/*
 * mapping.js - which bin a file belongs in, for one watch folder's settings.
 *
 * The contract is the table in bin-sync-PLAN.md (step 4), and every row of it is a test in
 * test/mapping.test.js:
 *
 *   target                 subfolders   a.wav          Hits/b.wav            Hits/Big/c.wav
 *   wrapper SFX            nest         SFX            SFX/Hits              SFX/Hits/Big
 *   wrapper SFX            flatten      SFX            SFX                   SFX
 *   wrapper SFX            ignore       SFX            (not scanned)         (not scanned)
 *   root, loose "ads"      nest         ads            Hits                  Hits/Big
 *   root, loose null       nest         (root)         Hits                  Hits/Big
 *   bin Footage/Day 1      nest         Footage/Day 1  Footage/Day 1/Hits    Footage/Day 1/Hits/Big
 *   bin Footage/Day 1      flatten      Footage/Day 1  Footage/Day 1         Footage/Day 1
 *
 * "(root)" is the empty bin path: the item sits at the top of the project. Bin paths here are the
 * mirror's own "/"-joined form; they reach ExtendScript one component per field (protocol.binFields),
 * so a name is never split on anything but the "/" this module puts between bins.
 *
 * Bins the editor renamed (binAliases, D13) are applied last, by the longest matching prefix.
 */
"use strict";

var paths = require("./paths");

/* The bin the folder itself fills: "" for a root target. */
function targetBin(settings) {
    var t = (settings && settings.target) || {};
    if (t.kind === "wrapper") { return String(t.binName || ""); }
    if (t.kind === "bin") { return String(t.binPath || ""); }
    return "";
}

function join(a, b) {
    if (!a) { return b; }
    if (!b) { return a; }
    return a + "/" + b;
}

function applyAliases(binPath, aliases) {
    if (!aliases || !binPath) { return binPath; }
    var best = null;
    Object.keys(aliases).forEach(function (from) {
        if (!from) { return; }
        if (binPath === from || binPath.indexOf(from + "/") === 0) {
            if (best === null || from.length > best.length) { best = from; }
        }
    });
    if (best === null) { return binPath; }
    return aliases[best] + binPath.slice(best.length);
}

/**
 * @param {object} settings  the folder's sidecar entry: target, subfolders, looseFilesBin
 * @param {string} rel       the file's path inside the watch folder, forward slashes
 * @param {object} [aliases] binAliases from the folder's memory
 * @returns {string|null}    the bin path, "" for the project root, null for a file this folder does
 *                           not mirror (a subfolder file with subfolders: ignore)
 */
function binPathFor(settings, rel, aliases) {
    var r = paths.toSlashes(rel);
    var slash = r.lastIndexOf("/");
    var dir = slash < 0 ? "" : r.slice(0, slash);
    var kind = settings && settings.target ? settings.target.kind : "root";
    var mode = (settings && settings.subfolders) || "nest";

    if (dir && mode === "ignore") { return null; }

    var result;
    if (kind === "root") {
        if (!dir) { result = settings && settings.looseFilesBin ? String(settings.looseFilesBin) : ""; }
        else { result = mode === "flatten" ? (settings && settings.looseFilesBin ? String(settings.looseFilesBin) : "") : dir; }
    } else {
        var top = targetBin(settings);
        result = (!dir || mode === "flatten") ? top : join(top, dir);
    }
    return applyAliases(result, aliases);
}

/* The bins a folder fills whatever is on disk: its target bin and that bin's parents. Empty for a
   root target, whose bins exist only because of the files in it. */
function targetBins(settings, aliases) {
    var top = targetBin(settings);
    return paths.binAncestors(applyAliases(top, aliases));
}

module.exports = {
    binPathFor: binPathFor,
    targetBin: targetBin,
    targetBins: targetBins,
    applyAliases: applyAliases
};
