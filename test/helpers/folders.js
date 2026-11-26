/*
 * folders.js - watch folders as the engine receives them (watchconfig.resolve's shape), for tests.
 *
 * The default is the v1 layout the migration writes: the folder's subfolders become top-level bins
 * and its loose files go in a bin called "ads".
 */
"use strict";

function resolved(root, settings, id) {
    var folder = {
        id: id || "f-test01",
        path: String(root).split("\\").join("/"),
        pathMode: "absolute",
        enabled: true,
        target: { kind: "root" },
        subfolders: "nest",
        looseFilesBin: "ads",
        label: null,
        imageSequences: false,
        allowedExtensions: null,
        ignoreFolders: [],
        revision: 1
    };
    Object.keys(settings || {}).forEach(function (key) { folder[key] = settings[key]; });
    return {
        id: folder.id,
        folder: folder,
        root: root,
        enabled: true,
        paused: false,
        pauseReason: "",
        rules: { mediaExtensions: null, ignoreFolders: folder.ignoreFolders.slice(), subfolders: folder.subfolders }
    };
}

/* The sidecar entry for the same folder, for tests that write a real <Project>.binsync.json. */
function entry(root, settings, id) {
    return resolved(root, settings, id).folder;
}

module.exports = { resolved: resolved, entry: entry };
