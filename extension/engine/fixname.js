/*
 * fixname.js - a mismatched file renamed by itself (ADR 0008): the panel's one write into a watch folder.
 *
 *   renameToMatch(absPath, newExtension, folderRoot) -> { ok: true, newPath } | { ok: false, reason }
 *
 * One file, renamed to the extension its contents show, with no click. Nothing else in a watch folder
 * is ever written, moved or deleted by the panel.
 */
"use strict";

var fs = require("fs");
var path = require("path");

var paths = require("./paths");
var config = require("./config");

function renameToMatch(absPath, newExtension, folderRoot) {
    /* Resolved first, so "Footage/../x.png" is not taken for a file in Footage. */
    var file = path.resolve(absPath);
    var root = path.resolve(folderRoot);
    if (file === root || !paths.isUnder(root, file)) { return { ok: false, reason: "it isn't in the watch folder" }; }
    if (config.MEDIA_EXTENSIONS.indexOf(newExtension) === -1) {
        return { ok: false, reason: "\"" + newExtension + "\" isn't a kind of media Bin Sync adds" };
    }
    if (!fs.existsSync(file)) { return { ok: false, reason: "the file is gone" }; }
    var newPath = file.slice(0, file.length - path.extname(file).length) + newExtension;
    /* On Windows a rename replaces a file already there: checked immediately before, so it never
       overwrites. */
    if (fs.existsSync(newPath)) { return { ok: false, reason: path.basename(newPath) + " already exists in " + path.basename(path.dirname(newPath)) }; }
    try {
        fs.renameSync(file, newPath);
    } catch (e) {
        /* Gone between the check and the rename, or locked by another program. */
        return { ok: false, reason: e.code === "ENOENT" ? "the file is gone" : e.message };
    }
    return { ok: true, newPath: newPath };
}

module.exports = { renameToMatch: renameToMatch };
