/*
 * paths.js - path and bin-path arithmetic.
 *
 * Two different path ideas in this system, and mixing them up is how you delete the wrong thing:
 *
 *   mediaPath  a real path on disk, e.g. C:\...\ads\b-rolls\clip.mp4
 *   binPath    a location in the project's bin tree, e.g. "projects/B2A4C1/clips" - always forward
 *              slashes, never a leading or trailing slash; "" is the project root. Which bin a file
 *              belongs in is mapping.js's business.
 *
 * Comparison between disk paths and Premiere's reported paths is done on a normalised form
 * (lowercase, forward slashes), because Windows is case-insensitive and Premiere hands back
 * whatever casing the file was imported with.
 */
"use strict";

var path = require("path");

function toSlashes(p) {
    return String(p || "").split("\\").join("/");
}

function normalizeForCompare(p) {
    return toSlashes(p).toLowerCase();
}

/* True when `child` sits inside `root`, with a separator guard so
   "C:/ads-old/x" is NOT considered inside "C:/ads". */
function isUnder(root, child) {
    var r = normalizeForCompare(root).replace(/\/+$/, "");
    var c = normalizeForCompare(child);
    if (!r || !c) { return false; }
    return c === r || c.indexOf(r + "/") === 0;
}

/* Relative, forward-slashed path of `filePath` inside `root`. Returns null when not under root. */
function relativeTo(root, filePath) {
    var abs = path.resolve(filePath);
    var base = path.resolve(root);
    var rel = path.relative(base, abs);
    if (!rel || rel === ".") { return null; }
    if (rel.indexOf("..") === 0) { return null; }
    return toSlashes(rel);
}

function binDepth(binPath) {
    if (!binPath) { return 0; }
    return binPath.split("/").length;
}

/* "a/b/c" -> ["a", "a/b", "a/b/c"] - every bin that must exist, parents first. */
function binAncestors(binPath) {
    if (!binPath) { return []; }
    var parts = binPath.split("/").filter(function (p) { return p.length > 0; });
    var out = [];
    var acc = "";
    for (var i = 0; i < parts.length; i++) {
        acc = acc ? acc + "/" + parts[i] : parts[i];
        out.push(acc);
    }
    return out;
}

function binName(binPath) {
    var parts = String(binPath || "").split("/");
    return parts[parts.length - 1];
}

function binParent(binPath) {
    var slash = String(binPath || "").lastIndexOf("/");
    return slash < 0 ? null : String(binPath).slice(0, slash);
}

module.exports = {
    toSlashes: toSlashes,
    normalizeForCompare: normalizeForCompare,
    isUnder: isUnder,
    relativeTo: relativeTo,
    binDepth: binDepth,
    binAncestors: binAncestors,
    binName: binName,
    binParent: binParent
};
