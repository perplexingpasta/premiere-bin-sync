/*
 * planner.js - the whole decision layer, as a pure function.
 *
 * Input:  what is on disk now, what was on disk last scan, what the project currently holds, and
 *         the mirror's own state. Output: an ordered list of actions for the host, conflicts for
 *         you to settle, and items that have failed too often to keep retrying.
 *         No I/O, no Premiere, no clock of its own - which is why the rules below can be unit-tested
 *         in milliseconds instead of by poking a live project.
 *
 * Three safety rules, each one paid for by a mistake on a real project:
 *
 *   1. Identity comes from the FRESH index, by media path.
 *      A nodeId in state.json belongs to a previous Premiere session. Persisting one and reusing it
 *      for a destructive action is how you delete the wrong item, and a restart would silently stop
 *      removals altogether. Stored nodeIds are display hints only.
 *
 *   2. The mirror only ever acts on items whose media path sits under the watch folder it is planning.
 *      An item with no media path - a caption, a subtitle preset, a sequence - is invisible to it.
 *      Nothing is ever removed because it was "missing from a list"; only because a file the mirror
 *      itself recorded is gone from disk twice in a row.
 *
 *   3. Never fight the editor, never hammer the host, and never believe the disk too early.
 *      Adoption is silent; only MOVES are questions, and so are removals and re-points. A file must
 *      settle before it is touched, a removal needs the file to be missing across removalGrace
 *      scans AND that long in real time, work that failed maxAttempts times is flagged for a human,
 *      and if the watched folder is unreadable or looks empty while the mirror holds recorded files,
 *      every removal is suppressed - an unmounted drive is the one mistake that would otherwise
 *      delete media from a perfectly good project.
 *
 * One call plans ONE watch folder (input.folder, as watchconfig.resolve returns it). Where a file goes
 * is mapping.binPathFor's business; every action, question and flag carries the folder's id, so the
 * loop can merge several folders' plans and still hand each answer back to the right memory block.
 * The unmounted-drive guard is per folder: one offline drive blocks only its own folder's removals.
 */
"use strict";

var path = require("path");
var paths = require("./paths");
var mapping = require("./mapping");

function emptyStats() {
    return {
        filesOnDisk: 0,
        settled: 0,
        unsettled: 0,
        imports: 0,
        refreshes: 0,
        renames: 0,
        adopts: 0,
        removals: 0,
        removalsDeferred: 0,
        removalsBlocked: 0,
        suppressed: 0,
        mismatched: 0,
        binsToCreate: 0,
        binsToRemove: 0,
        conflicts: 0,
        flagged: 0
    };
}

function isSettled(rel, entry, previous, config, now) {
    if (previous && previous.files && previous.files[rel]) {
        var seen = previous.files[rel];
        return seen.size === entry.size && seen.mtimeMs === entry.mtimeMs;
    }
    /* First sighting ever: trust it only if it is already older than the settle window. */
    return (now - entry.mtimeMs) >= config.settleMs;
}

/* Every bin the folder's files on disk map to, with its parents, plus the bins the folder fills
   whatever is on disk (its target). A bin the mirror created that is not in here has no folder any
   more. */
function binsOnDisk(snapshot, settings, aliases) {
    var bins = {};
    mapping.targetBins(settings, aliases).forEach(function (b) { bins[b] = true; });
    Object.keys(snapshot.files).forEach(function (rel) {
        var binPath = mapping.binPathFor(settings, rel, aliases);
        if (!binPath) { return; }
        paths.binAncestors(binPath).forEach(function (b) { bins[b] = true; });
    });
    return bins;
}

function binExistsOnDisk(binPath, snapshot, settings, aliases) {
    return !!binsOnDisk(snapshot, settings, aliases)[binPath];
}

/* Renames are matched on (size, exact mtime): a move within a volume keeps both, a copy usually
   does not. Deliberately conservative - an ambiguous match is no match, and the pair then falls
   back to remove + import, which is slower but never wrong. */
function sizeTimeKey(size, mtimeMs) { return size + ":" + mtimeMs; }

/* The fingerprint of a question about a bin: bins have no size or mtime to speak of, and a bin that
   is not empty is refused by the host anyway, so "this bin is empty and no longer on disk" is the
   whole identity of the question. */
var BIN_FINGERPRINT = "bin-empty";

/**
 * @param {object} input
 * @param {object} input.snapshot   scanner output: { root, files: { rel: {size, mtimeMs} } }
 * @param {object|null} input.previous  the snapshot taken one scan earlier, or null
 * @param {object} input.project    { items: [{nodeId, name, binPath, mediaPath}], bins: [binPath] }
 * @param {object} input.state      { files: { rel: {size, mtimeMs, binPath, nodeId, mediaPath} },
 *                                    binsCreated: [binPath],
 *                                    failures: { rel: { attempts, lastError, lastAttemptAt } },
 *                                    retryRequested: { rel: true },
 *                                    absent: { rel: { sinceMs, scans } },
 *                                    approvals: { rel: { decision, fingerprint } } }
 * @param {object} input.folder     one watch folder: { id, root, folder: <its sidecar entry> }
 * @param {object} input.config
 * @param {number} input.now
 */
function plan(input) {
    var snapshot = input.snapshot;
    var previous = input.previous || null;
    var project = input.project || { items: [], bins: [] };
    var state = input.state || { files: {}, binsCreated: [] };
    var config = input.config;
    var folder = input.folder;
    if (!folder || !folder.root) { throw new Error("planner.plan needs the watch folder it is planning"); }
    var folderId = folder.id || null;
    var settings = folder.folder || {};
    var aliases = state.binAliases || null;
    var now = input.now || Date.now();

    var failures = state.failures || {};
    var retryRequested = state.retryRequested || {};
    var absent = state.absent || {};
    var approvals = state.approvals || {};
    var maxAttempts = config.maxAttempts || 3;
    var grace = config.removalGrace || { scans: 5, ms: 60000 };

    var stats = emptyStats();
    var warnings = [];
    var actions = [];
    var observations = [];
    var conflicts = [];
    var flagged = [];
    var mismatched = [];
    var neededBins = {};
    var projectBins = {};

    project.items.forEach(function (item) {
        if (item && item.binPath) { projectBins[item.binPath] = true; }
    });
    (project.bins || []).forEach(function (binPath) {
        if (binPath) { projectBins[binPath] = true; }
    });

    /* The fresh index. Everything below identifies items through these two maps. */
    var byMediaPath = {};
    project.items.forEach(function (item) {
        if (!item) { return; }
        if (item.mediaPath) { byMediaPath[paths.normalizeForCompare(item.mediaPath)] = item; }
    });

    function needBin(binPath) {
        if (!binPath || projectBins[binPath]) { return; }
        paths.binAncestors(binPath).forEach(function (ancestor) {
            if (!projectBins[ancestor]) { neededBins[ancestor] = true; }
        });
    }

    function mediaPathFor(rel) { return path.join(folder.root, rel); }

    function itemForRel(rel) {
        return byMediaPath[paths.normalizeForCompare(mediaPathFor(rel))] || null;
    }

    /* Has this relative path failed too often to keep trying? */
    function isGivenUp(rel) {
        var record = failures[rel];
        if (!record || !record.attempts) { return false; }
        if (retryRequested[rel]) { return false; }              /* you asked for one more attempt */
        return record.attempts >= maxAttempts;
    }
    function flag(rel, reason) {
        var record = failures[rel] || { attempts: 0, lastError: "" };
        stats.flagged++;
        flagged.push({
            rel: rel,
            reason: reason,
            attempts: record.attempts,
            lastError: record.lastError || ""
        });
    }

    var relPaths = Object.keys(snapshot.files).sort();

    /* ---------- 1. classify what appeared and what vanished, to spot renames ---------- */
    var appeared = {};      /* rel -> { size, mtimeMs } - settled, unknown to state, not in project */
    var vanished = {};      /* rel -> { size, mtimeMs, item } - gone from disk, still in project */

    relPaths.forEach(function (rel) {
        var entry = snapshot.files[rel];
        if (!isSettled(rel, entry, previous, config, now)) { return; }
        if (state.files[rel]) { return; }
        if (itemForRel(rel)) { return; }                        /* adopted, not new */
        appeared[rel] = { size: entry.size, mtimeMs: entry.mtimeMs };
    });

    Object.keys(state.files).forEach(function (rel) {
        if (snapshot.files[rel]) { return; }
        var tracked = state.files[rel];
        if (!tracked) { return; }
        var item = itemForRel(rel);                             /* fresh index, never the stored id */
        if (!item) { return; }                                  /* already gone: nothing to re-point */
        vanished[rel] = { size: tracked.size, mtimeMs: tracked.mtimeMs, item: item };
    });

    var vanishedByKey = {};
    Object.keys(vanished).forEach(function (rel) {
        var key = sizeTimeKey(vanished[rel].size, vanished[rel].mtimeMs);
        if (!vanishedByKey[key]) { vanishedByKey[key] = []; }
        vanishedByKey[key].push(rel);
    });

    var renameFrom = {};    /* new rel -> old rel */
    var renameTo = {};      /* old rel -> new rel */
    Object.keys(appeared).sort().forEach(function (rel) {
        var key = sizeTimeKey(appeared[rel].size, appeared[rel].mtimeMs);
        var candidates = vanishedByKey[key] || [];
        if (candidates.length !== 1) { return; }                /* no match, or ambiguous: not a rename */
        var from = candidates[0];
        if (renameTo[from]) { return; }                         /* already claimed */

        /* If you already said no to re-pointing this one, it falls back to a plain import instead:
           a new item beside the old one, which is slower and untidier but cannot mis-point a link. */
        var answered = approvals[rel];
        if (answered && answered.fingerprint === key && answered.decision === "deny") { return; }

        renameFrom[rel] = from;
        renameTo[from] = rel;
    });

    /* ---------- 2. disk -> project ---------- */
    relPaths.forEach(function (rel) {
        stats.filesOnDisk++;
        var entry = snapshot.files[rel];

        if (!isSettled(rel, entry, previous, config, now)) { stats.unsettled++; return; }
        stats.settled++;

        var mediaPath = mediaPathFor(rel);
        var expectedBin = mapping.binPathFor(settings, rel, aliases);
        if (expectedBin === null) { return; }                    /* not this folder's to mirror */
        var tracked = state.files[rel];
        var item = itemForRel(rel);

        /* The file's contents contradict its name, so Premiere's importer - chosen by extension -
           cannot read it. Importing anyway produces no item and an error that names nothing; the
           only fix is a rename, and only you can do that. */
        if (!item && entry.formatOk === false) {
            stats.mismatched++;
            mismatched.push({
                rel: rel,
                detected: entry.format || "something else",
                expects: entry.expects || null,
                suggestExtension: entry.suggestExtension || null
            });
            return;
        }

        if (!item) {
            /* A rename lands here: re-point the existing project item, keeping timeline references. */
            if (renameFrom[rel]) {
                var source = vanished[renameFrom[rel]];
                var oldMediaPath = mediaPathFor(renameFrom[rel]);
                /* A rename is a re-point of an item you already have, so it is a question, not a
                   chore: the identity here is the NEW file's size and mtime. */
                var renameAnswer = approvals[rel];
                var renameDecision = renameAnswer && renameAnswer.fingerprint === sizeTimeKey(entry.size, entry.mtimeMs)
                    ? renameAnswer.decision : null;
                stats.renames++;
                actions.push({
                    type: "changePath",
                    rel: rel,
                    fromRel: renameFrom[rel],
                    nodeId: source.item.nodeId,          /* display only - identity travels by path */
                    oldMediaPath: oldMediaPath,
                    mediaPath: mediaPath,
                    fingerprint: sizeTimeKey(entry.size, entry.mtimeMs),
                    needsApproval: renameDecision !== "approve",
                    approved: renameDecision === "approve",
                    update: {
                        rel: rel,
                        removeRel: renameFrom[rel],
                        nodeId: source.item.nodeId,
                        binPath: source.item.binPath,
                        mediaPath: mediaPath
                    }
                });
                return;
            }

            if (tracked) {
                /* The file is on disk, the mirror recorded it, but no project item points at it.
                   Never guess between "you deleted it" and "it was re-pointed" - ask. */
                conflicts.push({
                    kind: "removed-in-project",
                    rel: rel,
                    mediaPath: mediaPath,
                    lastKnownNodeId: tracked.nodeId || null,
                    detail: "the file is on disk but no project item points at it any more"
                });
                stats.conflicts++;
                return;
            }

            if (isGivenUp(rel)) { flag(rel, "import keeps failing"); return; }

            needBin(expectedBin);
            stats.imports++;
            actions.push({
                type: "import",
                rel: rel,
                mediaPath: mediaPath,
                binPath: expectedBin,
                update: { rel: rel, binPath: expectedBin, mediaPath: mediaPath }
            });
            return;
        }

        /* Present in the project. */
        if (!tracked) {
            /* Adoption: record it exactly where it is. Never re-filed, never asked about. */
            stats.adopts++;
            observations.push({
                rel: rel,
                nodeId: item.nodeId,
                binPath: item.binPath,
                mediaPath: mediaPath,
                size: entry.size,
                mtimeMs: entry.mtimeMs
            });
            return;
        }

        if (tracked.binPath !== item.binPath) {
            conflicts.push({
                kind: "moved-in-project",
                rel: rel,
                mediaPath: mediaPath,
                nodeId: item.nodeId,
                name: item.name,
                recordedBin: tracked.binPath,
                currentBin: item.binPath,
                expectedBin: expectedBin,
                detail: "this item moved out of the bin the mirror put it in"
            });
            stats.conflicts++;
            return;
        }

        if (tracked.size !== entry.size || tracked.mtimeMs !== entry.mtimeMs) {
            if (isGivenUp(rel)) { flag(rel, "refresh keeps failing"); return; }
            stats.refreshes++;
            actions.push({
                type: "refresh",
                rel: rel,
                nodeId: item.nodeId,                     /* display only - identity travels by path */
                mediaPath: mediaPath,
                update: {
                    rel: rel,
                    nodeId: item.nodeId,
                    binPath: item.binPath,
                    mediaPath: mediaPath,
                    size: entry.size,
                    mtimeMs: entry.mtimeMs
                }
            });
        }
    });

    /* ---------- 3. project <- disk (files that vanished) ---------- */

    /* Root sanity first. An unmounted drive looks exactly like "every file was deleted", and the
       consequence of believing it is media deleted out of a live project. */
    var rootUnreadable = (snapshot.errors || []).some(function (error) {
        return /watched root/.test(String(error));
    });
    var recordedCount = Object.keys(state.files).length;
    var diskLooksEmpty = stats.filesOnDisk === 0 && recordedCount > 0;
    var removalsBlocked = rootUnreadable || diskLooksEmpty;

    if (rootUnreadable) {
        warnings.push("the watched folder could not be read - no removals this cycle");
    } else if (diskLooksEmpty) {
        warnings.push("the watched folder looks empty while " + recordedCount + " mirrored files are " +
                      "missing from disk - is the drive mounted? No removals this cycle.");
    }

    Object.keys(state.files).sort().forEach(function (rel) {
        if (snapshot.files[rel]) { return; }                    /* still on disk */
        if (renameTo[rel]) { return; }                          /* handled as a rename */
        var tracked = state.files[rel];
        if (!tracked) { return; }

        var item = itemForRel(rel);                             /* fresh index, never the stored id */
        if (!item) { return; }                                  /* already gone from the project */

        if (removalsBlocked) { stats.removalsBlocked++; return; }

        /* Absence has to hold for a while, in scans AND in wall-clock time, before this is even
           proposed - the clock survives a panel restart because it lives in the state file. */
        var absence = absent[rel];
        var longEnough = absence && (absence.scans || 0) >= grace.scans &&
                         (now - (absence.sinceMs || now)) >= grace.ms;
        if (!longEnough) { stats.removalsDeferred++; return; }

        if (isGivenUp(rel)) { flag(rel, "removal keeps being refused"); return; }

        var identity = sizeTimeKey(tracked.size, tracked.mtimeMs);
        var answer = approvals[rel];
        var decision = answer && answer.fingerprint === identity ? answer.decision : null;
        var refusedAsInUse = !!(failures[rel] && /used in a sequence/i.test(failures[rel].lastError || ""));

        if (decision === "deny") { stats.suppressed++; return; }

        /* An approved removal that the host refused because the item sits on a timeline comes back
           as a question with the "remove it anyway" option - rather than being retried three times
           and then quietly given up on. */
        var askAgain = !decision || (decision === "approve" && refusedAsInUse);

        stats.removals++;
        actions.push({
            type: "remove",
            rel: rel,
            nodeId: item.nodeId,                                /* fresh id, by media path */
            mediaPath: tracked.mediaPath || mediaPathFor(rel),
            fingerprint: identity,
            needsApproval: askAgain,
            approved: !askAgain,
            force: decision === "force",                        /* only a deliberate "Remove anyway" */
            inUseRefused: refusedAsInUse,
            update: { rel: rel, remove: true }
        });
    });

    /* ---------- 4. bins that no longer correspond to anything on disk ---------- */
    var liveBins = removalsBlocked ? {} : binsOnDisk(snapshot, settings, aliases);
    (state.binsCreated || []).forEach(function (binPath) {
        /* An empty snapshot makes every mirror bin look orphaned. Same unmounted-drive reasoning as
           above: deleting bins is destructive, so it is suppressed with the removals. */
        if (removalsBlocked) { return; }
        if (liveBins[binPath]) { return; }

        /* Deleting a bin is the one destructive path this build has never run against a real
           project, so it is always a question - approving it is what lets it through. */
        var binAnswer = approvals["bin:" + binPath];
        var binDecision = binAnswer && binAnswer.fingerprint === BIN_FINGERPRINT ? binAnswer.decision : null;
        if (binDecision === "deny") { stats.suppressed++; return; }

        stats.binsToRemove++;
        actions.push({
            type: "removeBin",
            binPath: binPath,
            fingerprint: BIN_FINGERPRINT,
            needsApproval: !binDecision,
            approved: binDecision === "approve",
            update: { binPath: binPath, removeBin: true }
        });
    });

    /* ---------- order ---------- */
    var ensureBins = Object.keys(neededBins).sort(function (a, b) {
        var da = paths.binDepth(a), db = paths.binDepth(b);
        if (da !== db) { return da - db; }                       /* parents before children */
        return a < b ? -1 : a > b ? 1 : 0;
    });
    stats.binsToCreate = ensureBins.length;

    var nonBin = actions.filter(function (a) { return a.type !== "removeBin"; });
    var binRemovals = actions.filter(function (a) { return a.type === "removeBin"; });

    /* Add and fix first, removals last: the project's bin tree stays valid at every step. */
    var addOrFix = nonBin.filter(function (a) { return a.type !== "remove"; });
    var removals = nonBin.filter(function (a) { return a.type === "remove"; });

    binRemovals.sort(function (a, b) { return paths.binDepth(b.binPath) - paths.binDepth(a.binPath); });

    var ordered = ensureBins.map(function (binPath) {
        return { type: "ensureBin", binPath: binPath, update: { binPath: binPath, createdBin: true } };
    }).concat(addOrFix, removals, binRemovals);

    [ordered, observations, conflicts, flagged, mismatched].forEach(function (list) {
        list.forEach(function (entry) { entry.folderId = folderId; });
    });

    return {
        actions: ordered,
        observations: observations,
        conflicts: conflicts,
        flagged: flagged,
        mismatched: mismatched,
        warnings: warnings,
        stats: stats,
        folderId: folderId,
        generatedAt: now
    };
}

module.exports = {
    plan: plan,
    isSettled: isSettled,
    binExistsOnDisk: binExistsOnDisk,
    binsOnDisk: binsOnDisk,
    sizeTimeKey: sizeTimeKey,
    BIN_FINGERPRINT: BIN_FINGERPRINT
};
