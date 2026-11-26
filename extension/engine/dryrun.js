/*
 * dryrun.js - turn a real folder into the action list the mirror would execute.
 *
 *   node extension/engine/dryrun.js --project "D:\\Edits\\MyEdit.prproj"   the exact Preview of a project:
 *                                    its sidecar (or the one the ads/ migration would create) and its memory
 *   node extension/engine/dryrun.js --index index-<key>.tsv          against a real project index, as
 *                                    written by the panel's Export index button
 *   node extension/engine/dryrun.js --root "D:\\some\\folder"        a plain folder, no memory, v1 layout
 *   node extension/engine/dryrun.js --state-dir DIR                  where the memory lives (default:
 *                                    %LOCALAPPDATA%\PremiereBinSync)
 *   node extension/engine/dryrun.js --legacy-root DIR                the old ads/ folder, for the migration
 *   node extension/engine/dryrun.js --json                           machine-readable output
 *   node extension/engine/dryrun.js --limit 15                       how many actions to print
 *
 * Nothing here touches Premiere and nothing is written: the sidecar, the memory and the index are
 * all read-only (no migration, no retiring, no moving aside). With no --index it previews a first
 * run into an empty project, which is exactly what the mirror does the first time it runs.
 *
 * Index file format: the wire format of $._BSN_.index() (protocol.parseIndex).
 */
"use strict";

var fs = require("fs");
var path = require("path");

var configModule = require("./config");
var scanner = require("./scanner");
var planner = require("./planner");
var memoryModule = require("./memory");
var watchconfig = require("./watchconfig");
var protocol = require("./protocol");
var paths = require("./paths");

function parseArgs(argv) {
    var args = { limit: 12, json: false };
    for (var i = 2; i < argv.length; i++) {
        var a = argv[i];
        if (a === "--json") { args.json = true; }
        else if (a === "--root") { args.root = argv[++i]; }
        else if (a === "--project") { args.project = argv[++i]; }
        else if (a === "--index") { args.index = argv[++i]; }
        else if (a === "--state-dir") { args.stateDir = argv[++i]; }
        else if (a === "--legacy-root") { args.legacyRoot = argv[++i]; }
        else if (a === "--limit") { args.limit = parseInt(argv[++i], 10); }
        else if (a === "--help" || a === "-h") { args.help = true; }
    }
    return args;
}

function readIndexFile(file) {
    return protocol.parseIndex(fs.readFileSync(file, "utf8"));
}

/*
 * Which folder, with which settings and which memory, the panel would mirror for this project.
 * Mirrors panel-host.js's pickFolder, read-only. Returns { folder, block, sidecar } or { reason }.
 */
function resolveProject(projectPath, stateDir, legacyRoot, config) {
    var read = watchconfig.read(projectPath);
    var doc = null;
    var sidecar = read.file;
    if (read.status === "ok") {
        doc = read.doc;
    } else if (read.status === "missing" && watchconfig.migrationApplies(projectPath, legacyRoot).applies) {
        doc = watchconfig.migrationDoc(legacyRoot);
        sidecar = "would be created by the migration";
    } else if (read.status === "missing") {
        return { reason: "this project has no watch folders yet" };
    } else {
        return { reason: "its watch-folder file cannot be used: " + (read.notes.join("; ") || read.status) };
    }

    var running = watchconfig.resolve(doc, path.dirname(projectPath), config).filter(function (r) { return !r.paused; });
    if (!running.length) { return { reason: "this project has no watch folders yet (or all are paused)" }; }
    if (running.length > 1) { return { reason: running.length + " watch folders are enabled, and this build mirrors one" }; }

    var chosen = running[0];
    var loaded = memoryModule.load(stateDir, projectPath, { readOnly: true });
    var block = loaded.memory.folders[chosen.id] || memoryModule.emptyFolder();
    return { folder: chosen, block: block, sidecar: sidecar, notes: loaded.notes };
}

function describeAction(action) {
    switch (action.type) {
        case "ensureBin":
            return "create bin        " + action.binPath;
        case "import":
            return "import            " + action.rel + "  ->  " + action.binPath;
        case "refresh":
            return "refresh (changed) " + action.rel;
        case "move":
            return "move              " + action.rel + "  ->  " + action.binPath;
        case "changePath":
            return "re-point          " + action.rel + "  ->  " + action.mediaPath;
        case "remove":
            return "remove (file gone)" + " " + action.rel;
        case "removeBin":
            return "remove empty bin  " + action.binPath;
        default:
            return action.type + " " + JSON.stringify(action);
    }
}

async function main() {
    var args = parseArgs(process.argv);
    if (args.help) {
        console.log("usage: node extension/engine/dryrun.js [--project PRPROJ | --root PATH] [--index FILE] " +
                    "[--state-dir DIR] [--legacy-root DIR] [--json] [--limit N]");
        return 0;
    }

    var base = configModule.defaults(args.stateDir ? { stateDir: args.stateDir } : {});
    var config = base;
    var block = memoryModule.emptyFolder();
    var context = { sidecar: null, folderId: null };

    if (args.project) {
        var picked = resolveProject(path.resolve(args.project), base.stateDir,
                                    args.legacyRoot || configModule.DEFAULT_WATCHED_ROOT, base);
        if (!picked.folder) {
            if (args.json) { console.log(JSON.stringify({ project: args.project, reason: picked.reason }, null, 2)); }
            else { console.log("\nNot mirroring " + args.project + ": " + picked.reason + "\n"); }
            return 0;
        }
        config = configModule.defaults({
            stateDir: base.stateDir,
            watchedRoot: picked.folder.root,
            rootBinName: picked.folder.folder.looseFilesBin,
            mediaExtensions: picked.folder.rules.mediaExtensions || base.mediaExtensions
        });
        block = picked.block;
        context.sidecar = picked.sidecar;
        context.folderId = picked.folder.id;
    } else if (args.root) {
        config = configModule.defaults({ stateDir: base.stateDir, watchedRoot: args.root });
    }

    var snapshot = await scanner.scan(config.watchedRoot, { config: config });

    var project = { items: [], bins: [] };
    if (args.index) { project = readIndexFile(args.index); }

    var result = planner.plan({
        snapshot: snapshot,
        previous: null,
        project: project,
        state: block,
        config: config,
        now: Date.now()
    });

    if (args.json) {
        console.log(JSON.stringify({
            root: config.watchedRoot,
            sidecar: context.sidecar,
            folderId: context.folderId,
            stats: result.stats,
            conflicts: result.conflicts,
            actions: result.actions
        }, null, 2));
        return 0;
    }

    var mediaCount = Object.keys(snapshot.files).length;
    console.log("");
    if (args.project) {
        console.log("project          " + args.project);
        console.log("sidecar          " + context.sidecar);
        console.log("watch folder     " + context.folderId + "   (memory: " +
                    Object.keys(block.files).length + " files tracked)");
    }
    console.log("watched root     " + paths.toSlashes(config.watchedRoot));
    console.log("media on disk    " + mediaCount + "   (skipped: " + snapshot.skipped.files +
                " files, " + snapshot.skipped.folders + " folders)");
    console.log("settled          " + result.stats.settled + "   unsettled: " + result.stats.unsettled);
    console.log("");
    console.log("bins to create   " + result.stats.binsToCreate);
    console.log("imports          " + result.stats.imports);
    console.log("refreshes        " + result.stats.refreshes);
    console.log("adoptions        " + result.stats.adopts + "   (already in the project, left where they are)");
    console.log("renames          " + result.stats.renames + "   (re-pointed in place, timeline refs kept)");
    console.log("removals         " + result.stats.removals + "   deferred: " + result.stats.removalsDeferred);
    console.log("conflicts        " + result.stats.conflicts);
    console.log("flagged          " + result.stats.flagged + "   (failed too often, retried on demand)");
    console.log("mismatched       " + result.stats.mismatched + "   (contents contradict the name, so Premiere cannot import them)");
    if (snapshot.errors.length) {
        console.log("");
        console.log("scan errors      " + snapshot.errors.length);
        snapshot.errors.slice(0, 5).forEach(function (e) { console.log("  " + e); });
    }

    console.log("");
    console.log("--- first " + args.limit + " actions of " + result.actions.length);
    result.actions.slice(0, args.limit).forEach(function (action) {
        console.log("  " + describeAction(action));
    });
    if (result.actions.length > args.limit) {
        console.log("  ... and " + (result.actions.length - args.limit) + " more");
    }

    if (result.mismatched && result.mismatched.length) {
        console.log("");
        console.log("mismatched files (rename these and they come in on the next run):");
        result.mismatched.slice(0, args.limit).forEach(function (entry) {
            var suggested = entry.suggestExtension
                ? entry.rel.replace(/\.[^./\\]+$/, entry.suggestExtension) : null;
            console.log("  " + entry.rel + "   contains " + entry.detected + " data, but is named " +
                        (entry.expects || "?") + (suggested ? "   ->  rename it to " + suggested : ""));
        });
    }

    if (result.conflicts.length) {
        console.log("");
        console.log("--- conflicts (nothing is done about these without your answer)");
        result.conflicts.slice(0, args.limit).forEach(function (conflict) {
            console.log("  " + conflict.kind + ": " + conflict.rel + " (" + conflict.detail + ")");
        });
    }

    if (result.flagged.length) {
        console.log("");
        console.log("--- flagged (tried " + "3" + " times, waiting for a human)");
        result.flagged.slice(0, args.limit).forEach(function (item) {
            console.log("  " + item.rel + " - " + item.reason + " (attempts " + item.attempts +
                        ", last: " + item.lastError + ")");
        });
    }

    console.log("");
    return 0;
}

if (require.main === module) {
    main().then(function (code) { process.exit(code); }, function (error) {
        console.error("dry run failed: " + (error && error.stack ? error.stack : error));
        process.exit(1);
    });
}

module.exports = { readIndexFile: readIndexFile, resolveProject: resolveProject };
