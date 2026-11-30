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
var colours = require("./colours");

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

        /* What the loop may apply on its own (ADR 0007): following a rename or move, removing an
           unused item whose file was deleted (Premiere refuses one a sequence uses), deleting an
           empty mirror bin whose folder is gone, and re-reading a grown image sequence. The removal
           grace and the offline-folder rule still guard removals, and more than 10 at once ask
           (questions.js). */
        autoApply: {
            ensureBin: true,
            import: true,
            refresh: true,
            changePath: true,
            remove: true,
            removeBin: true,
            setLabel: true,
            importSequence: true,
            extendSequence: true,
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

        /* Image sequences (D14, D27): off unless Settings turns them on, for every folder. A run is this
           many numbered stills or more, and it is imported only once nothing about it has changed for
           this long. */
        imageSequences: false,
        sequenceMinFrames: 3,
        sequenceQuietMs: 10000,

        /* The colour each kind of media gets when it comes in (D17), from Settings. */
        typeColours: Object.assign({}, colours.DEFAULT_TYPE_COLOURS),

        mediaExtensions: MEDIA_EXTENSIONS.slice(),
        ignoredExtensions: IGNORED_EXTENSIONS.slice(),
        ignoredSuffixes: IGNORED_SUFFIXES.slice(),
        ignoredFolderPrefixes: IGNORED_FOLDER_PREFIXES.slice(),

        /* L15: the developer buttons show only when Settings says so ("Show developer tools"). */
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

/* The Settings store (R6): <stateDir>\settings.json, written only by the panel's Settings screen.
   It holds the type colours, the image sequences switch and the developer tools switch, and nothing
   else: timings are fixed, and an old hand-edited file's keys (timings, media types) are ignored
   silently. A value that isn't usable keeps its default. Returns { values, notes }: `values` go into
   defaults(); a file that can't be read is one note for Activity. A missing file is no note. */
function readSettings(stateDir) {
    var out = { values: {}, notes: [] };
    var text;
    try { text = require("fs").readFileSync(path.join(stateDir, "settings.json"), "utf8"); }
    catch (e) { return out; }
    var doc;
    try { doc = JSON.parse(text.replace(/^\ufeff/, "")); } catch (e) { doc = null; }
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
        out.notes.push("Couldn't read your settings, so the defaults are used.");
        return out;
    }
    if (doc.typeColours && typeof doc.typeColours === "object") {
        var typeColours = Object.assign({}, colours.DEFAULT_TYPE_COLOURS);
        Object.keys(typeColours).forEach(function (kind) {
            var label = doc.typeColours[kind];
            if (typeof label === "number" && Math.floor(label) === label && label >= 0 && label <= 15) { typeColours[kind] = label; }
        });
        out.values.typeColours = typeColours;
    }
    if (typeof doc.imageSequences === "boolean") { out.values.imageSequences = doc.imageSequences; }
    if (typeof doc.dev === "boolean") { out.values.dev = doc.dev; }
    return out;
}

/* Save the Settings store; only the panel's Settings screen calls this. Written whole, through a
   temp file, so a crash mid-write cannot leave half a file. */
function writeSettings(stateDir, values) {
    var fs = require("fs");
    var file = path.join(stateDir, "settings.json");
    var doc = { typeColours: Object.assign({}, values.typeColours), imageSequences: !!values.imageSequences, dev: !!values.dev };
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(file + ".tmp", JSON.stringify(doc, null, 2), "utf8");
    fs.renameSync(file + ".tmp", file);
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
    writeSettings: writeSettings,
    classify: classify,
    isIgnoredFolder: isIgnoredFolder,
    MEDIA_EXTENSIONS: MEDIA_EXTENSIONS,
    IGNORED_EXTENSIONS: IGNORED_EXTENSIONS,
    IGNORED_SUFFIXES: IGNORED_SUFFIXES,
    IGNORED_FOLDER_PREFIXES: IGNORED_FOLDER_PREFIXES
};
