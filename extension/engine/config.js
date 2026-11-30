/*
 * config.js - every rule of the mirror in one place.
 *
 * The engine reads nothing else: no hardcoded paths, no hardcoded extensions. If a rule needs to
 * change, it changes here (or in the JSON the panel passes in), never inside scanner/planner.
 * Which folders are mirrored, and into which bins, is not a rule of the machine: it lives in each
 * project's <Project>.binsync.json (watchconfig.js), and no folder path is ever named in here.
 */
"use strict";

var path = require("path");

/* What the mirror will import. Premiere imports far more than this; this is what an editor's
   download folder actually holds, and keeping the list tight keeps junk out of the bins.

   Two entries are deliberate: .webp is here because Premiere reads it (and because a WebP file
   wearing a .jpg name is exactly what broke the first live run), and .svg is NOT here because
   Premiere cannot import SVG at all - mirroring it would only produce failures. */
var MEDIA_EXTENSIONS = [
    ".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi", ".mxf", ".wmv",
    ".wav", ".mp3", ".m4a", ".aac", ".aif", ".aiff", ".flac",
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".tif", ".tiff", ".psd", ".ai"
];

/* Premiere's own project and preview files: never media, never mirrored. */
var IGNORED_EXTENSIONS = [".prproj", ".cfa", ".pek", ".prin", ".prv", ".prproj~"];

/* Half-written downloads. The settle rule catches most of them anyway; this catches the rest. */
var IGNORED_SUFFIXES = [".crdownload", ".part", ".tmp", ".download", ".partial", ".!ut", ".crdownload~"];

/* Folders Premiere itself writes into the watched tree (Auto-Save, Video/Audio Previews).
   Ignoring these is mandatory, not cosmetic: Premiere rewrites them constantly while you edit,
   which would otherwise flood the mirror with its own housekeeping files. */
var IGNORED_FOLDER_PREFIXES = ["adobe "];

function defaultStateDir() {
    var base = process.env.LOCALAPPDATA || process.env.HOME || process.cwd();
    return path.join(base, "PremiereBinSync");
}

function defaults(overrides) {
    var config = {
        /* Change detection (D18): a recursive watcher per folder starts a cycle within about a second
           of a change, after watchDebounceMs of quiet. The full safety scan runs every safetyScanMs
           anyway, so a missed event costs at most that long. A folder whose watcher fails is polled
           every watchFallbackPollMs (spike S6's fallback) until it can be watched again. */
        safetyScanMs: 60000,
        watchDebounceMs: 750,
        watchFallbackPollMs: 5000,

        /* A newly added folder with more new files than this asks once before importing (L5, ADR 0005). */
        bigImportFiles: 200,

        /* A file must look identical in two consecutive scans (or already be this old on the very
           first sighting) before the mirror will touch it - so half-written downloads are invisible.
           While anything is still settling (or work is left over from the budget, or an image
           sequence is waiting for quiet) the loop looks again after this long, not after the safety
           scan. */
        settleMs: 3000,

        /* Actions per ExtendScript call. A 280-file import in one call freezes Premiere's UI for
           minutes, and any dialog inside that window hangs the scripting host outright. */
        batchSize: 20,

        /* Work that fails this many times is flagged for a human instead of being retried every
           scan. A removal refused because the item is used in a sequence would otherwise hammer
           the host forever. */
        maxAttempts: 3,

        /* What the loop may apply on its own. Only additive work: a bin that should exist, a file
           that should be imported, a file whose contents were replaced. Anything that can change or
           remove something the editor already has - a removal, a re-point after a rename - is
           queued for a human instead. */
        autoApply: {
            ensureBin: true,
            import: true,
            refresh: true,
            changePath: false,
            remove: false,
            removeBin: false,
            /* Step 7: a colour is harmless (D12) and a quiet image sequence is an import; a sequence
               that grew after it was imported is re-read only after a yes. */
            setLabel: true,
            importSequence: true,
            extendSequence: false,
            /* Step 9: re-filing moves items you already have, so it runs only after a yes to the
               "Re-file N items?" question (D12). */
            refile: false,
            move: false
        },

        /* How absent a file has to be before the mirror believes it is gone: at least this many
           consecutive scans AND at least this long. Two scans three seconds apart is not evidence
           enough for a share drive that has not mounted yet, and the cost of being wrong is a
           project item removed while the file still exists. */
        removalGrace: { scans: 5, ms: 60000 },

        /* The loop's work budget. 20 imports measured 1.9-3.1 s of blocked Premiere UI on a real
           project, so a tick applies at most this many actions and shrinks its own chunk when a
           chunk turns out to be slow. The project is saved only after this long with no changes. */
        loop: { budgetActions: 20, budgetMs: 2000, saveIdleMs: 120000 },

        /* Image sequences (D14), for folders with imageSequences on: a run is this many numbered
           stills or more, and it is imported only once nothing about it has changed for this long. */
        sequenceMinFrames: 3,
        sequenceQuietMs: 10000,

        mediaExtensions: MEDIA_EXTENSIONS.slice(),
        ignoredExtensions: IGNORED_EXTENSIONS.slice(),
        ignoredSuffixes: IGNORED_SUFFIXES.slice(),
        ignoredFolderPrefixes: IGNORED_FOLDER_PREFIXES.slice(),

        /* L15: the developer buttons show only when settings.json says "dev": true. */
        dev: false,

        /* Where the memory (projects/), the logs and exported indexes live. Outside the extension and
           outside git. */
        stateDir: defaultStateDir()
    };

    if (overrides) {
        Object.keys(overrides).forEach(function (key) {
            config[key] = overrides[key];
        });
    }
    return config;
}

/* What settings.json may change (Q3; the user, 2026-11-29): timings, media types and dev. Never what
   the mirror may do on its own (autoApply), so a settings file cannot make it remove without asking. */
var SETTING_KINDS = {
    safetyScanMs: "number", watchDebounceMs: "number", watchFallbackPollMs: "number",
    bigImportFiles: "number", settleMs: "number", batchSize: "number", maxAttempts: "number",
    sequenceMinFrames: "number", sequenceQuietMs: "number",
    mediaExtensions: "types",
    dev: "boolean"
};

var KIND_WORDS = {
    number: "it must be a number",
    types: "it must be a list of file types like \".mov\"",
    boolean: "it must be true or false"
};

function usable(kind, value) {
    if (kind === "number") { return typeof value === "number" && isFinite(value) && value > 0; }
    if (kind === "boolean") { return typeof value === "boolean"; }
    return Array.isArray(value) && value.every(function (t) { return typeof t === "string" && /^\.[^.\\\/]+$/.test(t); });
}

/* <stateDir>\settings.json, if it is there: { values, notes }. `values` go into defaults(); each
   note is one plain sentence for Activity (screens.md section 8). A missing file is no note. */
function readSettings(stateDir) {
    var out = { values: {}, notes: [] };
    var text;
    try { text = require("fs").readFileSync(path.join(stateDir, "settings.json"), "utf8"); }
    catch (e) { return out; }
    var doc;
    try { doc = JSON.parse(text.replace(/^﻿/, "")); } catch (e) { doc = null; }
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
        out.notes.push("Ignored settings.json: it is not valid JSON. Using the built-in settings.");
        return out;
    }
    Object.keys(doc).forEach(function (key) {
        var kind = Object.prototype.hasOwnProperty.call(SETTING_KINDS, key) ? SETTING_KINDS[key] : null;
        if (!kind) { out.notes.push("Ignored \"" + key + "\" in settings.json: not a setting Bin Sync knows"); return; }
        if (!usable(kind, doc[key])) { out.notes.push("Ignored \"" + key + "\" in settings.json: " + KIND_WORDS[kind]); return; }
        out.values[key] = kind === "types" ? doc[key].map(lower) : doc[key];
    });
    return out;
}

function lower(s) { return String(s).toLowerCase(); }

/* "media"   - allowlisted, will be mirrored
   "ignored" - Premiere's own working files, partial downloads
   "other"   - everything else (zip, pdf, exe, md...) - left completely alone */
function classify(name, config) {
    var lowerName = lower(name);
    var ext = path.extname(lowerName);

    /* Junk files (D16): a Mac's leftovers, "._clip.mov" beside every file it copied and .DS_Store.
       They wear media names but hold no media, so without this they would show up as broken files. */
    if (lowerName.slice(0, 2) === "._" || lowerName === ".ds_store") { return "ignored"; }

    if (config.ignoredExtensions.indexOf(ext) !== -1) { return "ignored"; }
    for (var i = 0; i < config.ignoredSuffixes.length; i++) {
        if (lowerName.length >= config.ignoredSuffixes[i].length &&
            lowerName.slice(-config.ignoredSuffixes[i].length) === config.ignoredSuffixes[i]) {
            return "ignored";
        }
    }
    if (config.mediaExtensions.indexOf(ext) !== -1) { return "media"; }
    return "other";
}

function isIgnoredFolder(name, config) {
    if (!name) { return false; }
    if (name.charAt(0) === ".") { return true; }              /* .git, .obsidian, .DS_Store-ish */
    var lowerName = lower(name);
    for (var i = 0; i < config.ignoredFolderPrefixes.length; i++) {
        var prefix = config.ignoredFolderPrefixes[i];
        if (lowerName.length >= prefix.length && lowerName.slice(0, prefix.length) === prefix) {
            return true;
        }
    }
    return false;
}

module.exports = {
    defaults: defaults,
    readSettings: readSettings,
    classify: classify,
    isIgnoredFolder: isIgnoredFolder,
    MEDIA_EXTENSIONS: MEDIA_EXTENSIONS,
    IGNORED_EXTENSIONS: IGNORED_EXTENSIONS,
    IGNORED_SUFFIXES: IGNORED_SUFFIXES,
    IGNORED_FOLDER_PREFIXES: IGNORED_FOLDER_PREFIXES
};
