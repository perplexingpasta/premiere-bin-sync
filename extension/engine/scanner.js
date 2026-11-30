/*
 * scanner.js - read the watched tree off disk.
 *
 * Produces a flat map of relative path -> { size, mtimeMs } for allowlisted media only. Nothing is
 * interpreted here; whether a file is new, replaced or half-downloaded is the planner's business.
 *
 * Async on purpose: this runs inside the panel's Node context on a timer, and a synchronous walk of
 * a large tree would block the panel's UI thread.
 *
 * Per folder (options): subfolders "ignore" reads only the files directly in the folder, and
 * ignoreFolders adds the folder's own rules to the global ones. Each rule is tested against every
 * folder NAME on the way down (never a whole path): a plain string matches a name exactly, ignoring
 * case; "/.../" is a case-insensitive regex. Bad patterns are refused by watchconfig before they
 * get here; one that slips through anyway is skipped rather than allowed to stop the scan.
 * skippedPaths are skipped folders (D13): whole paths from the root ("2 - Footages/BROLL").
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

/* "name" or "/regex/" -> a test on one folder name. */
function folderMatcher(rules) {
    var tests = [];
    (rules || []).forEach(function (rule) {
        var text = String(rule || "");
        if (!text) { return; }
        if (text.length > 2 && text.charAt(0) === "/" && text.charAt(text.length - 1) === "/") {
            var re;
            try { re = new RegExp(text.slice(1, -1), "i"); } catch (e) { return; }
            tests.push(function (name) { return re.test(name); });
            return;
        }
        var lowered = text.toLowerCase();
        tests.push(function (name) { return name.toLowerCase() === lowered; });
    });
    return function (name) {
        for (var i = 0; i < tests.length; i++) { if (tests[i](name)) { return true; } }
        return false;
    };
}

async function scan(root, options) {
    var opts = options || {};
    var cfg = opts.config || config.defaults();
    var skippedPaths = {};
    (opts.skippedPaths || []).forEach(function (rel) { skippedPaths[paths.toSlashes(rel).toLowerCase()] = true; });
    var walkOpts = {
        subfolders: opts.subfolders || "nest",
        ignored: folderMatcher(opts.ignoreFolders),
        skippedPaths: skippedPaths                  /* skipped folders (D13), by path from the root */
    };
    var result = {
        root: root,
        scannedAt: Date.now(),
        files: {},                                  /* relPath -> { size, mtimeMs } */
        dirs: [],                                   /* every folder walked, relPath, empty ones too */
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

    await walk(root, "", cfg, result, walkOpts);
    return result;
}

async function walk(dir, prefix, cfg, result, walkOpts) {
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
            if (walkOpts.subfolders === "ignore" || config.isIgnoredFolder(name, cfg) || walkOpts.ignored(name) ||
                walkOpts.skippedPaths[paths.toSlashes(rel).toLowerCase()]) {
                result.skipped.folders++;
                continue;
            }
            result.dirs.push(paths.toSlashes(rel));
            await walk(full, rel, cfg, result, walkOpts);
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
            unreadable: probe.unreadable === true,
            expects: probe.expects || null,
            suggestExtension: probe.suggestExtension || null
        };
    }
}

/* How many media files a folder holds, with the scan's rules (junk, Premiere's own folders, links
   skipped), stopping once it passes `limit`. For the risky home folder check (D6): cheap, because
   nothing is opened. */
async function countMedia(root, options) {
    var opts = options || {};
    var cfg = opts.config || config.defaults();
    var limit = opts.limit || Infinity;
    var count = 0;
    async function walkCount(dir) {
        var entries;
        try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (e) { return; }
        for (var i = 0; i < entries.length && count <= limit; i++) {
            var entry = entries[i];
            if (entry.isSymbolicLink()) { continue; }
            if (entry.isDirectory()) {
                if (!config.isIgnoredFolder(entry.name, cfg)) { await walkCount(path.join(dir, entry.name)); }
            } else if (entry.isFile() && config.classify(entry.name, cfg) === "media") {
                count++;
            }
        }
    }
    await walkCount(root);
    return Math.min(count, limit + 1);
}

module.exports = { scan: scan, folderMatcher: folderMatcher, countMedia: countMedia };
