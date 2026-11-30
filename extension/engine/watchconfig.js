/*
 * watchconfig.js - the sidecar: <ProjectName>.binsync.json, beside <ProjectName>.prproj.
 *
 * The user's intent for one project: which folders to mirror, and how. It changes only when a setting
 * is edited, never on a cycle. Three promises, because it is the one file here a person may care about:
 *
 *   - It is never overwritten when it cannot be understood. Broken JSON is moved aside to
 *     <name>.binsync.corrupt-<ts>.json; a file from a newer Bin Sync (unknown `binsync` version) or
 *     with fields this build does not understand is read-only, and nothing is mirrored from it.
 *   - Watch folders never overlap (D3): no folder may sit inside another. Adding one that would is
 *     refused; a file that already contains an overlap pauses both folders instead of guessing.
 *   - Two folders never aim at the same bin. That too is refused when adding.
 *
 * Paths (D8): a folder inside the project's own folder is stored relative to it (forward slashes),
 * so the pair travels together; anything else, including an ancestor of the project, is absolute -
 * a "../.." path is fragile.
 *
 * Writes are atomic (temp file + rename).
 */
"use strict";

var fs = require("fs");
var path = require("path");
var crypto = require("crypto");

var paths = require("./paths");
var home = require("./home");

var VERSION = 1;
var HOME_ID = "home";
var TARGET_KINDS = ["wrapper", "root", "bin"];
var SUBFOLDER_MODES = ["nest", "flatten", "ignore"];

function emptyDoc() {
    return { binsync: VERSION, autoStart: true, folders: [] };
}

function sidecarPath(projectPath) {
    if (!projectPath) { return null; }
    var text = String(projectPath);
    if (!/\.prproj$/i.test(text)) { return null; }
    return text.replace(/\.prproj$/i, ".binsync.json");
}

function newFolderId() {
    return "f-" + crypto.randomBytes(3).toString("hex");
}

function isObject(value) { return !!value && typeof value === "object" && !Array.isArray(value); }

/* ---------- validation ---------- */

function validateFolder(f, at) {
    var errors = [];
    var where = "folder " + at + (f && f.id ? " (" + f.id + ")" : "");
    function bad(message) { errors.push(where + ": " + message); }

    if (!isObject(f)) { bad("is not an object"); return errors; }
    if (typeof f.id !== "string" || !f.id) { bad("id must be a non-empty string"); }
    if (typeof f.path !== "string" || !f.path) { bad("path must be a non-empty string"); }
    if (f.pathMode !== "relative" && f.pathMode !== "absolute") { bad("pathMode must be relative or absolute"); }
    if (typeof f.enabled !== "boolean") { bad("enabled must be true or false"); }

    if (!isObject(f.target) || TARGET_KINDS.indexOf(f.target.kind) < 0) {
        bad("target.kind must be one of " + TARGET_KINDS.join(", "));
    } else if (f.target.kind === "wrapper" && (typeof f.target.binName !== "string" || !f.target.binName)) {
        bad("a wrapper target needs a binName");
    } else if (f.target.kind === "bin" && (typeof f.target.binPath !== "string" || !f.target.binPath)) {
        bad("a bin target needs a binPath");
    }

    if (SUBFOLDER_MODES.indexOf(f.subfolders) < 0) { bad("subfolders must be one of " + SUBFOLDER_MODES.join(", ")); }
    if (f.looseFilesBin !== null && f.looseFilesBin !== undefined && typeof f.looseFilesBin !== "string") {
        bad("looseFilesBin must be a bin name or null");
    }
    if (f.label !== null && f.label !== undefined &&
        !(typeof f.label === "number" && Math.floor(f.label) === f.label && f.label >= 0 && f.label <= 15)) {
        bad("label must be null or a whole number 0-15");
    }
    if (f.imageSequences !== undefined && typeof f.imageSequences !== "boolean") { bad("imageSequences must be true or false"); }
    if (f.allowedExtensions !== null && f.allowedExtensions !== undefined &&
        !(Array.isArray(f.allowedExtensions) && f.allowedExtensions.every(function (e) { return typeof e === "string" && e; }))) {
        bad("allowedExtensions must be null or a list of extensions");
    }
    if (f.ignoreFolders !== undefined &&
        !(Array.isArray(f.ignoreFolders) && f.ignoreFolders.every(function (e) { return typeof e === "string"; }))) {
        bad("ignoreFolders must be a list of strings");
    } else if (f.ignoreFolders) {
        /* A pattern is checked here, when the file is read or written, never at scan time: a bad
           one is refused with its reason instead of quietly matching nothing. */
        f.ignoreFolders.forEach(function (rule) {
            if (!(rule.length > 2 && rule.charAt(0) === "/" && rule.charAt(rule.length - 1) === "/")) { return; }
            if (rule.length > 200) { bad("ignoreFolders: " + rule.slice(0, 20) + "... is longer than 200 characters"); return; }
            try { new RegExp(rule.slice(1, -1), "i"); }
            catch (e) { bad("ignoreFolders: " + rule + " is not a valid pattern (" + e.message + ")"); }
        });
    }
    if (f.revision !== undefined && !(typeof f.revision === "number" && f.revision >= 1)) { bad("revision must be a number >= 1"); }
    return errors;
}

/* Structural problems only; overlaps are a state the file can be in, handled by resolve(). */
function validate(doc) {
    if (!isObject(doc)) { return ["the sidecar is not a JSON object"]; }
    if (doc.binsync !== VERSION) { return ["unknown binsync version " + JSON.stringify(doc.binsync)]; }
    if (!Array.isArray(doc.folders)) { return ["folders must be a list"]; }
    var errors = [];
    var ids = {};
    doc.folders.forEach(function (f, i) {
        errors = errors.concat(validateFolder(f, i + 1));
        if (f && typeof f.id === "string") {
            if (ids[f.id]) { errors.push("folder " + (i + 1) + ": id " + f.id + " is used twice"); }
            ids[f.id] = true;
        }
    });
    if (doc.autoStart !== undefined && typeof doc.autoStart !== "boolean") { errors.push("autoStart must be true or false"); }
    if (doc.home !== undefined) {
        var h = doc.home;
        if (!isObject(h) || typeof h.enabled !== "boolean") { errors.push("home.enabled must be true or false"); }
        else {
            if (h.skipped !== undefined && !(Array.isArray(h.skipped) && h.skipped.every(function (s) { return typeof s === "string"; }))) {
                errors.push("home.skipped must be a list of folder paths");
            }
            if (h.riskyAccepted !== undefined && typeof h.riskyAccepted !== "string") { errors.push("home.riskyAccepted must be text"); }
        }
    }
    return errors;
}

/* ---------- reading and writing ---------- */

/**
 * @returns {{status: string, doc: object|null, readOnly: boolean, file: string|null,
 *            notes: string[], errors: string[]}}
 *   status: "missing" | "ok" | "readonly" (newer Bin Sync) | "invalid" | "corrupt" | "unsaved" | "error"
 */
function read(projectPath) {
    var file = sidecarPath(projectPath);
    var out = { status: "missing", doc: null, readOnly: false, file: file, notes: [], errors: [] };
    if (!file) { out.status = "unsaved"; return out; }
    if (!fs.existsSync(file)) { return out; }

    var text;
    try { text = fs.readFileSync(file, "utf8"); }
    catch (e) { out.status = "error"; out.readOnly = true; out.notes.push("could not read " + file + ": " + e.message); return out; }

    var parsed;
    try {
        parsed = JSON.parse(text);
    } catch (e) {
        out.status = "corrupt";
        out.readOnly = true;
        var aside = file.replace(/\.json$/, "") + ".corrupt-" + Date.now() + ".json";
        try { fs.renameSync(file, aside); out.notes.push(path.basename(file) + " could not be read as JSON; moved to " + path.basename(aside)); }
        catch (renameError) { out.notes.push(path.basename(file) + " could not be read as JSON, and could not be moved aside: " + renameError.message); }
        return out;
    }

    if (isObject(parsed) && typeof parsed.binsync === "number" && parsed.binsync > VERSION) {
        out.status = "readonly";
        out.readOnly = true;
        out.doc = parsed;
        out.notes.push(path.basename(file) + " was made by a newer Bin Sync (format " + parsed.binsync +
                       "); this one leaves it alone and mirrors nothing from it");
        return out;
    }

    var errors = validate(parsed);
    if (errors.length) {
        out.status = "invalid";
        out.readOnly = true;
        out.doc = parsed;
        out.errors = errors;
        out.notes.push(path.basename(file) + " has settings this build cannot use: " + errors.join("; "));
        return out;
    }

    out.status = "ok";
    out.doc = parsed;
    return out;
}

function write(projectPath, doc) {
    var file = sidecarPath(projectPath);
    if (!file) { throw new Error("the project has never been saved, so it has nowhere to keep watch folders"); }
    var errors = validate(doc);
    if (errors.length) { throw new Error("refusing to write an invalid sidecar: " + errors.join("; ")); }
    var tmp = file + ".tmp-" + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, file);
    return file;
}

/* ---------- paths (D8) ---------- */

function pathEntryFor(absPath, projectDir) {
    var abs = path.resolve(absPath);
    var dir = path.resolve(projectDir);
    if (paths.isUnder(dir, abs)) {
        var rel = path.relative(dir, abs);
        return { path: rel ? paths.toSlashes(rel) : ".", pathMode: "relative" };
    }
    return { path: paths.toSlashes(abs), pathMode: "absolute" };
}

function resolveFolderPath(f, projectDir) {
    if (f.pathMode === "relative") { return path.resolve(projectDir, f.path); }
    return path.resolve(f.path);
}

function overlaps(a, b) {
    return paths.isUnder(a, b) || paths.isUnder(b, a);
}

/* What "the same bin" means for D6: two folders whose top-level bin would be one and the same. */
function targetKey(f) {
    var t = f.target || {};
    if (t.kind === "wrapper") { return "bin:" + t.binName; }
    if (t.kind === "bin") { return "bin:" + t.binPath; }
    return "root";
}

/**
 * Add a folder to the document, after checking D3 and D6. The document is changed only on success.
 * @returns {{ok: boolean, error?: string, folder?: object}}
 */
function addFolder(doc, projectDir, absPath, settings) {
    var abs = path.resolve(absPath);
    var entry = pathEntryFor(abs, projectDir);
    var name = path.basename(abs) || paths.toSlashes(abs);
    var f = {
        id: newFolderId(),
        path: entry.path,
        pathMode: entry.pathMode,
        enabled: true,
        target: { kind: "wrapper", binName: name },
        subfolders: "nest",
        looseFilesBin: null,
        label: null,
        imageSequences: false,
        allowedExtensions: null,
        ignoreFolders: [],
        revision: 1
    };
    Object.keys(settings || {}).forEach(function (key) { f[key] = settings[key]; });

    var ids = doc.folders.map(function (other) { return other.id; });
    while (ids.indexOf(f.id) >= 0) { f.id = newFolderId(); }

    var errors = validateFolder(f, doc.folders.length + 1);
    if (errors.length) { return { ok: false, error: errors.join("; ") }; }

    for (var i = 0; i < doc.folders.length; i++) {
        var other = doc.folders[i];
        var otherAbs = resolveFolderPath(other, projectDir);
        if (overlaps(otherAbs, abs)) {
            return { ok: false, error: paths.toSlashes(abs) + " overlaps the watch folder " + paths.toSlashes(otherAbs) +
                     " (one is inside the other). Add the subfolder on its own and exclude it from the parent instead." };
        }
        if (targetKey(other) === targetKey(f)) {
            return { ok: false, error: "the watch folder " + paths.toSlashes(otherAbs) + " already fills the same bin" +
                     (f.target.kind === "root" ? " (the project root)" : " (" + targetKey(f).slice(4) + ")") +
                     ". Pick another target bin." };
        }
    }

    doc.folders.push(f);
    return { ok: true, folder: f };
}

/* The settings the panel's editor may change. The id and the path are the folder's identity. */
var EDITABLE = ["enabled", "target", "subfolders", "looseFilesBin", "label", "imageSequences",
                "allowedExtensions", "ignoreFolders"];
/* Changing any of these moves where items belong, which is a new revision (D12). */
var PLACEMENT = ["target", "subfolders", "looseFilesBin"];

function findFolder(doc, id) {
    for (var i = 0; i < doc.folders.length; i++) { if (doc.folders[i].id === id) { return i; } }
    return -1;
}

/**
 * Change one folder's settings, after checking them and D6 (no two folders fill the same bin).
 * The document is changed only on success.
 * @returns {{ok: boolean, error?: string, folder?: object, placementChanged?: boolean}}
 */
function updateFolder(doc, id, changes) {
    var at = findFolder(doc, id);
    if (at < 0) { return { ok: false, error: "there is no watch folder " + id + " in this project" }; }
    var keys = Object.keys(changes || {});
    var locked = keys.filter(function (k) { return EDITABLE.indexOf(k) < 0; });
    if (locked.length) { return { ok: false, error: "these cannot be edited: " + locked.join(", ") }; }

    var current = doc.folders[at];
    var next = JSON.parse(JSON.stringify(current));
    keys.forEach(function (k) { next[k] = changes[k]; });
    var placementChanged = PLACEMENT.some(function (k) {
        return JSON.stringify(next[k] === undefined ? null : next[k]) !== JSON.stringify(current[k] === undefined ? null : current[k]);
    });
    if (placementChanged) { next.revision = (current.revision || 1) + 1; }
    /* Watching again: whatever paused it (you, or a deleted bin) is over. */
    if (changes.enabled === true) { delete next.pausedReason; }

    var errors = validateFolder(next, at + 1);
    if (errors.length) { return { ok: false, error: errors.join("; ") }; }
    for (var i = 0; i < doc.folders.length; i++) {
        if (i !== at && targetKey(doc.folders[i]) === targetKey(next)) {
            return { ok: false, error: "another watch folder already fills the same bin" +
                     (next.target.kind === "root" ? " (the project root)" : " (" + targetKey(next).slice(4) + ")") +
                     ". Pick another target bin." };
        }
    }
    doc.folders[at] = next;
    return { ok: true, folder: next, placementChanged: placementChanged };
}

/* Pause a folder for a reason the panel shows on its row (D13: "bin-deleted"). */
function pauseFolder(doc, id, reason) {
    var at = findFolder(doc, id);
    if (at < 0) { return { ok: false, error: "there is no watch folder " + id + " in this project" }; }
    doc.folders[at].enabled = false;
    doc.folders[at].pausedReason = reason;
    return { ok: true, folder: doc.folders[at] };
}

/* Take a folder out of the document. What happens to its items is the panel's question (D11). */
function removeFolder(doc, id) {
    var at = findFolder(doc, id);
    if (at < 0) { return { ok: false, error: "there is no watch folder " + id + " in this project" }; }
    var removed = doc.folders.splice(at, 1)[0];
    return { ok: true, folder: removed };
}

/* ---------- resolution ---------- */

function normalizeExtensions(list) {
    return list.map(function (ext) {
        var e = String(ext).toLowerCase();
        return e.charAt(0) === "." ? e : "." + e;
    });
}

/**
 * The folders as the engine sees them: absolute root, merged rules, and whether they may run.
 * A folder is `paused` when the user disabled it or when it overlaps another folder in the file.
 * @param {object} doc          a valid sidecar
 * @param {string} projectDir   the .prproj's folder
 * @param {object} [globalConfig]  supplies the default mediaExtensions
 */
/* The sidecar stores a short code for why a folder was paused; the panel shows these words. */
var PAUSE_WORDS = { "bin-deleted": "its bin was deleted in the project" };

function resolve(doc, projectDir, globalConfig) {
    var defaults = (globalConfig && globalConfig.mediaExtensions) || null;
    var resolved = doc.folders.map(function (f) {
        return {
            id: f.id,
            folder: f,
            root: resolveFolderPath(f, projectDir),
            enabled: f.enabled === true,
            paused: f.enabled !== true,
            pauseReason: f.enabled === true ? "" : (PAUSE_WORDS[f.pausedReason] || f.pausedReason || "paused"),
            rules: {
                mediaExtensions: f.allowedExtensions ? normalizeExtensions(f.allowedExtensions)
                                                     : (defaults ? defaults.slice() : null),
                ignoreFolders: (f.ignoreFolders || []).slice(),
                subfolders: f.subfolders || "nest"
            }
        };
    });

    for (var i = 0; i < resolved.length; i++) {
        for (var j = i + 1; j < resolved.length; j++) {
            if (overlaps(resolved[i].root, resolved[j].root)) {
                [resolved[i], resolved[j]].forEach(function (r, k) {
                    var other = k === 0 ? resolved[j] : resolved[i];
                    r.paused = true;
                    r.pauseReason = "overlaps " + paths.toSlashes(other.root) + " - watch folders may not sit inside each other";
                });
            }
        }
    }
    return resolved;
}

/* ---------- the home folder (ADR 0009) ---------- */

/* Whether this project has a home folder at all (D2, D7): no sidecar, or one that says so, or one
   with nothing in it. A sidecar that lists folders but says nothing of `home` is a hand-made setup. */
function hasHome(doc) {
    if (!doc) { return true; }
    if (isObject(doc.home)) { return true; }
    return !(doc.folders && doc.folders.length);
}

/* The home folder as a watch folder: the project root, subfolders nested, loose files at the top,
   and a bin for every subfolder, empty or not (D4, D5). Never written to the sidecar. */
function homeFolder(doc, projectPath, globalConfig) {
    var root = home.homeFolderFor(projectPath);
    var enabled = !(doc && isObject(doc.home) && doc.home.enabled === false);
    var defaults = (globalConfig && globalConfig.mediaExtensions) || null;
    var f = {
        id: HOME_ID, path: paths.toSlashes(root), pathMode: "absolute", enabled: enabled,
        target: { kind: "root" }, subfolders: "nest", looseFilesBin: null, label: null,
        imageSequences: false, allowedExtensions: null, ignoreFolders: [], binForEveryFolder: true
    };
    return {
        id: HOME_ID, folder: f, root: root, isHome: true,
        enabled: enabled, paused: !enabled, pauseReason: enabled ? "" : "paused",
        rules: { mediaExtensions: defaults ? defaults.slice() : null, ignoreFolders: [], subfolders: "nest" }
    };
}

/**
 * Every folder this project mirrors, as resolve() gives them, with the home folder first when the
 * project has one.
 * @param {object|null} doc  a valid sidecar, or null when there is none
 */
function foldersFor(doc, projectPath, globalConfig) {
    var listed = doc ? resolve(doc, path.dirname(projectPath), globalConfig) : [];
    if (!hasHome(doc)) { return listed; }
    return [homeFolder(doc, projectPath, globalConfig)].concat(listed);
}

/* ---------- migration (D20) ---------- */

/* Exactly the v1 behaviour, as a sidecar: ads/ mirrored with its subfolders as top-level bins and
   its loose files in a bin called "ads". */
function migrationDoc(legacyRoot) {
    var doc = emptyDoc();
    doc.folders.push({
        id: newFolderId(),
        path: paths.toSlashes(path.resolve(legacyRoot)),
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
    });
    return doc;
}

/* Would the migration apply to this project? (No I/O beyond checking the sidecar exists.) */
function migrationApplies(projectPath, legacyRoot) {
    var file = sidecarPath(projectPath);
    if (!file) { return { applies: false, reason: "the project has never been saved" }; }
    if (!legacyRoot || !paths.isUnder(path.resolve(legacyRoot), path.resolve(projectPath))) {
        return { applies: false, reason: "the project is not inside the old ads/ folder" };
    }
    if (fs.existsSync(file)) { return { applies: false, reason: "the project already has a sidecar" }; }
    /* A broken sidecar that was moved aside is still the user's intent: replacing it with the
       defaults on the next cycle would quietly undo whatever they had set. */
    var corrupt = corruptAside(projectPath);
    if (corrupt) {
        return { applies: false, reason: "a broken sidecar was moved aside to " + corrupt +
                 " - fix it and rename it back, or delete it to start over" };
    }
    return { applies: true, reason: "" };
}

/* The name of a broken sidecar moved aside for this project, or null. While one exists, no new
   sidecar is created in its place (by the migration or by adding a folder). */
function corruptAside(projectPath) {
    var file = sidecarPath(projectPath);
    if (!file) { return null; }
    var base = path.basename(file).replace(/\.json$/, "") + ".corrupt-";
    var corrupt = [];
    try { corrupt = fs.readdirSync(path.dirname(file)).filter(function (n) { return n.indexOf(base) === 0; }); }
    catch (e) { corrupt = []; }
    return corrupt.length ? corrupt[0] : null;
}

/**
 * A project saved inside ads/ with no sidecar gets one, once. Anything else is left alone - in
 * particular an existing sidecar, even a broken one, is never replaced.
 * @returns {{created: boolean, reason: string, file?: string, doc?: object}}
 */
function migrateIfNeeded(projectPath, legacyRoot) {
    var check = migrationApplies(projectPath, legacyRoot);
    if (!check.applies) { return { created: false, reason: check.reason }; }
    var doc = migrationDoc(legacyRoot);
    var file = write(projectPath, doc);
    return { created: true, reason: "", file: file, doc: doc };
}

module.exports = {
    VERSION: VERSION,
    emptyDoc: emptyDoc,
    sidecarPath: sidecarPath,
    newFolderId: newFolderId,
    validate: validate,
    read: read,
    write: write,
    pathEntryFor: pathEntryFor,
    resolveFolderPath: resolveFolderPath,
    overlaps: overlaps,
    targetKey: targetKey,
    addFolder: addFolder,
    updateFolder: updateFolder,
    pauseFolder: pauseFolder,
    removeFolder: removeFolder,
    resolve: resolve,
    HOME_ID: HOME_ID,
    hasHome: hasHome,
    foldersFor: foldersFor,
    migrationDoc: migrationDoc,
    migrationApplies: migrationApplies,
    corruptAside: corruptAside,
    migrateIfNeeded: migrateIfNeeded
};
