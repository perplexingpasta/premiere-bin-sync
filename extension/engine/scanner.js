/*
 * scanner.js - read the watched tree off disk.
 *
 * Produces a flat map of relative path -> { size, mtimeMs } for allowlisted media only. Nothing is
 * interpreted here; whether a file is new, replaced or half-downloaded is the planner's business.
 *
 * Async on purpose: this runs inside the panel's Node context on a timer, and a synchronous walk of
 * a large tree would block the panel's UI thread.
 *
 * Symlinks and junctions are never followed. A junction loop (or a symlinked media library) would
 * otherwise let the scanner walk out of the watched folder and mirror something unrelated.
 */
"use strict";

var fs = require("fs");
var path = require("path");
var config = require("./config");
var paths = require("./paths");
var sniff = require("./sniff");

async function scan(root, options) {
    var cfg = options && options.config ? options.config : (options || config.defaults());
    var result = {
        root: root,
        scannedAt: Date.now(),
        files: {},                                  /* relPath -> { size, mtimeMs } */
        skipped: { folders: 0, files: 0 },
        errors: []
    };

    var rootStats;
    try {
        rootStats = await fs.promises.stat(root);
    } catch (e) {
        result.errors.push("watched root unreadable: " + e.message);
        return result;
    }
    if (!rootStats.isDirectory()) {
        result.errors.push("watched root is not a directory: " + root);
        return result;
    }

    await walk(root, "", cfg, result);
    return result;
}

async function walk(dir, prefix, cfg, result) {
    var entries;
    try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (e) {
        result.errors.push("cannot read " + dir + ": " + e.message);
        return;
    }

    for (var i = 0; i < entries.length; i++) {
        var entry = entries[i];
        var name = entry.name;
        var rel = prefix ? prefix + "/" + name : name;
        var full = path.join(dir, name);

        if (entry.isSymbolicLink()) {
            /* Never follow: junctions and symlinks can point anywhere. */
            result.skipped.folders++;
            continue;
        }

        if (entry.isDirectory()) {
            if (config.isIgnoredFolder(name, cfg)) {
                result.skipped.folders++;
                continue;
            }
            await walk(full, rel, cfg, result);
            continue;
        }

        /* Anything that is neither file nor directory (sockets, devices) is not media. */
        if (!entry.isFile()) {
            result.skipped.files++;
            continue;
        }

        /* classify() works on the file name: extension rules plus partial-download suffixes. */
        if (config.classify(name, cfg) !== "media") {
            result.skipped.files++;
            continue;
        }

        var stats;
        try {
            stats = await fs.promises.stat(full);
        } catch (e) {
            result.errors.push("cannot stat " + rel + ": " + e.message);
            continue;
        }

        /* What the contents say they are, checked (once per version of the file) against what the
           name promises. Premiere picks its importer from the extension, so a contradiction here is
           a file that cannot be imported at all - and the planner refuses to try. */
        var probe = sniff.sniff(result.root, paths.toSlashes(rel), stats.size, Math.floor(stats.mtimeMs));

        result.files[paths.toSlashes(rel)] = {
            size: stats.size,
            mtimeMs: Math.floor(stats.mtimeMs),
            format: probe.detected || null,
            formatOk: probe.ok,
            expects: probe.expects || null,
            suggestExtension: probe.suggestExtension || null
        };
    }
}

module.exports = { scan: scan };
