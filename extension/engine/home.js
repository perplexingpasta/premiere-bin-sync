/*
 * home.js - the home folder (ADR 0009): the folder a saved project mirrors with no setup.
 *
 *   homeFolderFor(projectPath)  the folder above the project's folder when that folder's name holds
 *                               "Project Files" (any case), otherwise the project's own folder (D3).
 *   riskyReason(folder, facts)  "" for a folder that is fine to copy, or why it is too broad to copy
 *                               without asking once (D6).
 *
 * Pure: the caller passes in everything that needs the disk or the system (the media count, the
 * user folder, the special folders).
 */
"use strict";

var path = require("path");

var paths = require("./paths");

var RISKY_COUNT = 500;

function homeFolderFor(projectPath) {
    var dir = path.dirname(path.resolve(String(projectPath)));
    if (/project files/i.test(path.basename(dir))) { return path.dirname(dir); }
    return dir;
}

function same(a, b) {
    return !!a && !!b && paths.normalizeForCompare(path.resolve(a)) === paths.normalizeForCompare(path.resolve(b));
}

/**
 * @param {string} folderPath
 * @param {object} facts  { mediaCount, homeDir, specialFolders: { Desktop, Documents, Downloads } }
 * @returns {string}  "" | "drive" | "Desktop" | "Documents" | "Downloads" | "user folder" | "more than 500 files"
 */
function riskyReason(folderPath, facts) {
    var f = facts || {};
    var abs = path.resolve(String(folderPath));
    if (path.parse(abs).root === abs) { return "drive"; }
    var special = f.specialFolders || {};
    var names = ["Desktop", "Documents", "Downloads"];
    for (var i = 0; i < names.length; i++) {
        if (same(abs, special[names[i]])) { return names[i]; }
    }
    if (same(abs, f.homeDir)) { return "user folder"; }
    if ((f.mediaCount || 0) > RISKY_COUNT) { return "more than 500 files"; }
    return "";
}

module.exports = { homeFolderFor: homeFolderFor, riskyReason: riskyReason, RISKY_COUNT: RISKY_COUNT };
