/*
 * dryrun.js - turn a real folder into the action list the mirror would execute.
 *
 *   node extension/engine/dryrun.js                                  preview the configured watched root
 *   node extension/engine/dryrun.js --root "D:\\some\\folder"
 *   node extension/engine/dryrun.js --index project-index.tsv        preview against a captured project
 *   node extension/engine/dryrun.js --state path/to/state.json       use a real state file (read-only)
 *   node extension/engine/dryrun.js --json                           machine-readable output
 *   node extension/engine/dryrun.js --limit 15                       how many actions to print
 *
 * Nothing here touches Premiere and nothing is written: state is read-only, and the project index
 * is whatever you hand it. With no --index it previews a first run into an empty project, which is
 * exactly what the mirror does the first time it runs.
 *
 * Index file format (tab-separated, same escaping as the wire protocol):
 *   item \t nodeId \t binPath \t mediaPath
 *   bin  \t binPath
 */
"use strict";

var fs = require("fs");
var path = require("path");

var configModule = require("./config");
var scanner = require("./scanner");
var planner = require("./planner");
var stateModule = require("./state");
var protocol = require("./protocol");

function parseArgs(argv) {
    var args = { limit: 12, json: false };
    for (var i = 2; i < argv.length; i++) {
        var a = argv[i];
        if (a === "--json") { args.json = true; }
        else if (a === "--root") { args.root = argv[++i]; }
        else if (a === "--index") { args.index = argv[++i]; }
        else if (a === "--state") { args.state = argv[++i]; }
        else if (a === "--limit") { args.limit = parseInt(argv[++i], 10); }
        else if (a === "--help" || a === "-h") { args.help = true; }
    }
    return args;
}

/* Minimal index reader: enough to preview against a real project later, no dependencies. */
function readIndexFile(file, unescape) {
    var project = { items: [], bins: [] };
    var text = fs.readFileSync(file, "utf8");
    text.split(protocol.LINE).forEach(function (line) {
        if (!line) { return; }
        var parts = line.split(protocol.SEPARATOR);
        var kind = parts[0];
        if (kind === "item") {
            project.items.push({
                nodeId: unescape(parts[1]),
                binPath: unescape(parts[2]),
                mediaPath: unescape(parts[3])
            });
        } else if (kind === "bin") {
            project.bins.push(unescape(parts[1]));
        }
    });
    return project;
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
        console.log("usage: node extension/engine/dryrun.js [--root PATH] [--index FILE] [--state FILE] [--json] [--limit N]");
        return 0;
    }

    var config = configModule.defaults(args.root ? { watchedRoot: args.root } : {});
    var snapshot = await scanner.scan(config.watchedRoot, { config: config });

    var project = { items: [], bins: [] };
    if (args.index) { project = readIndexFile(args.index, protocol.unescapeValue); }

    var state;
    if (args.state) {
        var loaded = stateModule.load({ stateDir: path.dirname(args.state) });
        state = loaded.state;
    } else {
        state = stateModule.emptyState(config.watchedRoot);
    }

    var result = planner.plan({
        snapshot: snapshot,
        previous: null,
        project: project,
        state: state,
        config: config,
        now: Date.now()
    });

    if (args.json) {
        console.log(JSON.stringify({
            root: config.watchedRoot,
            stats: result.stats,
            conflicts: result.conflicts,
            actions: result.actions
        }, null, 2));
        return 0;
    }

    var mediaCount = Object.keys(snapshot.files).length;
    console.log("");
    console.log("watched root     " + config.watchedRoot);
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

main().then(function (code) { process.exit(code); }, function (error) {
    console.error("dry run failed: " + (error && error.stack ? error.stack : error));
    process.exit(1);
});
