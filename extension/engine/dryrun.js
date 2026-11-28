/*
 * dryrun.js - turn real folders into the action list the mirror would execute.
 *
 *   node extension/engine/dryrun.js --project "D:\\Edits\\MyEdit.prproj"   the exact Preview of a project:
 *                                    every enabled folder of its sidecar, and its memory
 *   node extension/engine/dryrun.js --index index-<key>.tsv          against a real project index, as
 *                                    written by the panel's Export index button
 *   node extension/engine/dryrun.js --root "D:\\some\\folder"        a plain folder, no memory: its
 *                                    subfolders as top-level bins, loose files in a bin named after it
 *   node extension/engine/dryrun.js --state-dir DIR                  where the memory lives (default:
 *                                    %LOCALAPPDATA%\PremiereBinSync)
 *   node extension/engine/dryrun.js --legacy-root DIR                the old ads/ folder: a project inside
 *                                    it with no sidecar is previewed as the migration would set it up
 *   node extension/engine/dryrun.js --json                           machine-readable output
 *   node extension/engine/dryrun.js --limit 15                       how many actions to print
 *
 * Nothing here touches Premiere and nothing is written: the sidecar, the memory and the index are
 * all read-only (no migration, no retiring, no moving aside). With no --index it previews a first
 * run into an empty project, which is exactly what the mirror does the first time it runs.
 *
 * Several folders are planned one by one and merged the way the panel's loop merges them
 * (loop.mergePlans), so the totals here are the totals Preview shows.
 *
 * Index file format: the wire format of $._BSN_.index() (protocol.parseIndex).
 */
"use strict";

var fs = require("fs");
var path = require("path");

var configModule = require("./config");
var scanner = require("./scanner");
var planner = require("./planner");
var loopModule = require("./loop");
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
 * Which folders, with which settings and which memory, the panel would mirror for this project.
 * Mirrors panel-host.js's pickFolders, read-only. Returns { folders: [{ folder, block }], sidecar,
 * notes } or { reason }.
 */
function resolveProject(projectPath, stateDir, legacyRoot, config) {
    var read = watchconfig.read(projectPath);
    var doc = null;
    var sidecar = read.file;
    if (read.status === "ok") {
        doc = read.doc;
    } else if (read.status === "missing" && legacyRoot && watchconfig.migrationApplies(projectPath, legacyRoot).applies) {
        doc = watchconfig.migrationDoc(legacyRoot);
        sidecar = "would be created by the migration";
    } else if (read.status === "missing") {
        return { reason: "this project has no watch folders yet" };
    } else {
        return { reason: "its watch-folder file cannot be used: " + (read.notes.join("; ") || read.status) };
    }

    var running = watchconfig.resolve(doc, path.dirname(projectPath), config).filter(function (r) { return !r.paused; });
    if (!running.length) { return { reason: "this project has no watch folders yet (or all are paused)" }; }

    var loaded = memoryModule.load(stateDir, projectPath, { readOnly: true });
    return {
        folders: running.map(function (r) {
            return { folder: r, block: loaded.memory.folders[r.id] || memoryModule.emptyFolder() };
        }),
        sidecar: sidecar,
        notes: loaded.notes
    };
}

/* A plain folder with no sidecar: the layout v1 used, with the loose-files bin named after it. */
function plainFolder(root) {
    var abs = path.resolve(root);
    return {
        id: null,
        root: abs,
        folder: { target: { kind: "root" }, subfolders: "nest", looseFilesBin: path.basename(abs) || "loose" },
        rules: { mediaExtensions: null, ignoreFolders: [], subfolders: "nest" }
    };
}

function describeAction(action) {
    switch (action.type) {
        case "ensureBin":
            return "create bin        " + action.binPath;
        case "import":
            return "import            " + action.rel + "  ->  " + (action.binPath || "(project root)");
        case "refresh":
            return "refresh (changed) " + action.rel;
        case "move":
            return "move              " + action.rel + "  ->  " + action.binPath;
        case "changePath":
            return "re-point          " + action.fromRel + "  ->  " + action.rel +
                (action.matchedBy === "name" ? "   (moved: old item offline, same name)" : "");
        case "remove":
            return "remove (file gone)" + " " + action.rel;
        case "removeBin":
            return "remove empty bin  " + action.binPath;
        case "refile":
            return "question: re-file " + action.count + " item(s) to match settings revision " + action.revision;
        case "bigImport":
            return "question: import " + action.count + " files from this folder (asked before any bin is made)";
        default:
            return action.type + " " + JSON.stringify(action);
    }
}

function printStats(stats, indent) {
    var p = indent || "";
    console.log(p + "settled          " + stats.settled + "   unsettled: " + stats.unsettled);
    console.log(p + "bins to create   " + stats.binsToCreate);
    console.log(p + "imports          " + stats.imports);
    console.log(p + "refreshes        " + stats.refreshes);
    console.log(p + "adoptions        " + stats.adopts + "   (already in the project, left where they are)");
    console.log(p + "renames          " + stats.renames + "   (re-pointed in place, timeline refs kept)");
    console.log(p + "removals         " + stats.removals + "   deferred: " + stats.removalsDeferred);
    console.log(p + "conflicts        " + stats.conflicts);
    console.log(p + "flagged          " + stats.flagged + "   (failed too often, retried on demand)");
    console.log(p + "mismatched       " + stats.mismatched + "   (contents contradict the name, so Premiere cannot import them)");
}

async function main() {
    var args = parseArgs(process.argv);
    if (args.help) {
        console.log("usage: node extension/engine/dryrun.js (--project PRPROJ | --root PATH) [--index FILE] " +
                    "[--state-dir DIR] [--legacy-root DIR] [--json] [--limit N]");
        return 0;
    }
    if (!args.project && !args.root) {
        console.log("Give --project <file.prproj> (its watch folders) or --root <folder>. See --help.");
        return 1;
    }

    var config = configModule.defaults(args.stateDir ? { stateDir: args.stateDir } : {});
    var targets;
    var sidecar = null;

    if (args.project) {
        var picked = resolveProject(path.resolve(args.project), config.stateDir, args.legacyRoot || null, config);
        if (!picked.folders) {
            if (args.json) { console.log(JSON.stringify({ project: args.project, reason: picked.reason }, null, 2)); }
            else { console.log("\nNot mirroring " + args.project + ": " + picked.reason + "\n"); }
            return 0;
        }
        targets = picked.folders;
        sidecar = picked.sidecar;
    } else {
        targets = [{ folder: plainFolder(args.root), block: memoryModule.emptyFolder() }];
    }

    var project = { items: [], bins: [] };
    if (args.index) { project = readIndexFile(args.index); }

    var entries = [];
    for (var i = 0; i < targets.length; i++) {
        var t = targets[i];
        var folderConfig = configModule.defaults(args.stateDir ? { stateDir: args.stateDir } : {});
        if (t.folder.rules && t.folder.rules.mediaExtensions) { folderConfig.mediaExtensions = t.folder.rules.mediaExtensions; }
        var snapshot = await scanner.scan(t.folder.root, {
            config: folderConfig,
            subfolders: t.folder.rules ? t.folder.rules.subfolders : "nest",
            ignoreFolders: t.folder.rules ? t.folder.rules.ignoreFolders : []
        });
        var plan = planner.plan({
            snapshot: snapshot,
            previous: null,
            project: project,
            state: t.block,
            config: folderConfig,
            folder: t.folder,
            now: Date.now()
        });
        entries.push({
            folder: { id: t.folder.id, label: paths.toSlashes(t.folder.root) },
            root: t.folder.root,
            snapshot: snapshot,
            tracked: Object.keys(t.block.files).length,
            plan: plan
        });
    }
    var merged = loopModule.mergePlans(entries);

    if (args.json) {
        console.log(JSON.stringify({
            project: args.project || null,
            sidecar: sidecar,
            folders: entries.map(function (e) {
                return {
                    id: e.folder.id,
                    root: e.root,
                    errors: e.snapshot.errors,
                    stats: e.plan.stats,
                    conflicts: e.plan.conflicts,
                    actions: e.plan.actions
                };
            }),
            stats: merged.stats,
            conflicts: merged.conflicts,
            actions: merged.actions
        }, null, 2));
        return 0;
    }

    console.log("");
    if (args.project) {
        console.log("project          " + args.project);
        console.log("sidecar          " + sidecar);
    }
    entries.forEach(function (e) {
        console.log("");
        console.log("=== watch folder " + (e.folder.id || "") + "  " + paths.toSlashes(e.root) +
                    (args.project ? "   (memory: " + e.tracked + " files tracked)" : ""));
        console.log("  media on disk    " + Object.keys(e.snapshot.files).length + "   (skipped: " +
                    e.snapshot.skipped.files + " files, " + e.snapshot.skipped.folders + " folders)");
        if (e.snapshot.errors.length) {
            console.log("  scan errors      " + e.snapshot.errors.length);
            e.snapshot.errors.slice(0, 5).forEach(function (err) { console.log("    " + err); });
        }
        printStats(e.plan.stats, "  ");
    });

    if (entries.length > 1) {
        console.log("");
        console.log("=== all " + entries.length + " folders together");
        printStats(merged.stats, "  ");
    }

    console.log("");
    console.log("--- first " + args.limit + " actions of " + merged.actions.length);
    merged.actions.slice(0, args.limit).forEach(function (action) {
        console.log("  " + describeAction(action));
    });
    if (merged.actions.length > args.limit) {
        console.log("  ... and " + (merged.actions.length - args.limit) + " more");
    }

    if (merged.mismatched && merged.mismatched.length) {
        console.log("");
        console.log("mismatched files (rename or replace these and they come in on the next run):");
        merged.mismatched.slice(0, args.limit).forEach(function (entry) {
            if (entry.unreadable) {
                console.log("  " + entry.rel + "   looks broken or unfinished (does not start like any " +
                            (entry.expects || "media") + " file)");
                return;
            }
            var suggested = entry.suggestExtension
                ? entry.rel.replace(/\.[^./\\]+$/, entry.suggestExtension) : null;
            console.log("  " + entry.rel + "   contains " + entry.detected + " data, but is named " +
                        (entry.expects || "?") + (suggested ? "   ->  rename it to " + suggested : ""));
        });
    }

    if (merged.conflicts.length) {
        console.log("");
        console.log("--- conflicts (nothing is done about these without your answer)");
        merged.conflicts.slice(0, args.limit).forEach(function (conflict) {
            console.log("  " + conflict.kind + ": " + conflict.rel + " (" + conflict.detail + ")");
        });
    }

    if (merged.flagged.length) {
        console.log("");
        console.log("--- flagged (tried " + config.maxAttempts + " times, waiting for a human)");
        merged.flagged.slice(0, args.limit).forEach(function (item) {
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

module.exports = { readIndexFile: readIndexFile, resolveProject: resolveProject, plainFolder: plainFolder };
