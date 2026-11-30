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
 *
 * Step 9 adds two things the editor can do to the mirror's work (D12, D13): rename or delete a bin
 * the mirror made (section 0: a rename is followed silently, a deletion plans nothing at all so the
 * panel can pause the folder and ask), and change a folder's placement settings (section 2d: one
 * "Re-file N items?" question per revision, moves only after a yes).
 */
"use strict";

var fs = require("fs");
var path = require("path");
var paths = require("./paths");
var mapping = require("./mapping");
var sequences = require("./sequences");

function pad2(n) { return (n < 10 ? "0" : "") + n; }

/* The Import Date value (D17): local time, minutes, the way an editor reads it in a column. */
function importDateText(ms) {
    var d = new Date(ms);
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + " " +
           pad2(d.getHours()) + ":" + pad2(d.getMinutes());
}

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
        flagged: 0,
        labels: 0,
        sequenceImports: 0,
        sequencesWaiting: 0,
        sequenceQuestions: 0,
        moves: 0,
        refileQuestions: 0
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
    folderBins(snapshot, settings, aliases).forEach(function (b) { bins[b] = true; });
    return bins;
}

/* D5: a folder that gets a bin for every folder on disk (the home folder), empty ones too. */
function folderBins(snapshot, settings, aliases) {
    if (!settings.binForEveryFolder) { return []; }
    var out = [];
    (snapshot.dirs || []).forEach(function (dir) {
        var binPath = mapping.binPathFor(settings, dir + "/-", aliases);
        if (binPath) { out.push(binPath); }
    });
    return out;
}

function binExistsOnDisk(binPath, snapshot, settings, aliases) {
    return !!binsOnDisk(snapshot, settings, aliases)[binPath];
}

function parentBin(binPath) {
    var at = binPath.lastIndexOf("/");
    return at < 0 ? "" : binPath.slice(0, at);
}

/*
 * Bins the mirror made that are gone from the project (D13), judged by where the items it recorded
 * in them are now. Only the top of a vanished subtree is judged: renaming SFX makes SFX/Hits vanish
 * too, and that is the same rename.
 *
 *   renamed  every recorded item is found, all of them in ONE other bin beside it (same parent),
 *            each at the same place below it  -> { from, to }
 *   deleted  none of its recorded items is in the project any more  -> { binPath, rels }
 *   anything else (items split up, some gone, a bin moved under another parent, no recorded items)
 *            is not a guess this code makes: the ordinary per-item conflicts say what happened.
 */
function vanishedBins(state, projectBins, itemForRel) {
    var created = state.binsCreated || [];
    var isCreated = {};
    created.forEach(function (b) { isCreated[b] = true; });
    var missing = {};
    created.forEach(function (b) { if (b && !projectBins[b]) { missing[b] = true; } });
    var tops = Object.keys(missing).filter(function (b) {
        return !paths.binAncestors(b).some(function (a) { return a !== b && missing[a]; });
    }).sort();

    var out = { renames: [], deleted: [] };
    tops.forEach(function (top) {
        var rels = Object.keys(state.files).filter(function (rel) {
            var record = state.files[rel];
            return record && typeof record.binPath === "string" &&
                   (record.binPath === top || record.binPath.indexOf(top + "/") === 0);
        }).sort();
        if (!rels.length) { return; }
        var found = rels.filter(function (rel) { return !!itemForRel(rel); });
        if (!found.length) { out.deleted.push({ binPath: top, rels: rels }); return; }
        if (found.length !== rels.length) { return; }

        var to = null;
        var agree = rels.every(function (rel) {
            var suffix = state.files[rel].binPath.slice(top.length);       /* "" or "/Hits" */
            var now = itemForRel(rel).binPath || "";
            if (now.length <= suffix.length || now.slice(now.length - suffix.length) !== suffix) { return false; }
            var candidate = now.slice(0, now.length - suffix.length);
            if (to === null) { to = candidate; }
            return candidate === to;
        });
        if (!agree || !to || to === top || parentBin(to) !== parentBin(top) || isCreated[to] || !projectBins[to]) { return; }
        out.renames.push({ from: top, to: to });
    });
    return out;
}

/* The planner never changes the memory it is given: a rename is planned against a copy. */
function withRenames(state, renames) {
    var copy = {};
    Object.keys(state).forEach(function (k) { copy[k] = state[k]; });
    copy.files = {};
    Object.keys(state.files).forEach(function (rel) {
        var record = {};
        Object.keys(state.files[rel] || {}).forEach(function (k) { record[k] = state.files[rel][k]; });
        copy.files[rel] = record;
    });
    copy.binsCreated = (state.binsCreated || []).slice();
    copy.binAliases = {};
    Object.keys(state.binAliases || {}).forEach(function (k) { copy.binAliases[k] = state.binAliases[k]; });
    renames.forEach(function (r) { mapping.followRename(copy, r.from, r.to); });
    return copy;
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
    var fileExists = input.fileExists || fs.existsSync;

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

    /* ---------- 0. a bin the mirror made is gone from the project (D13) ---------- */
    var binCheck = vanishedBins(state, projectBins, itemForRel);
    if (binCheck.deleted.length) {
        /* Never rebuilt behind your back: nothing at all is planned for this folder, and the panel
           pauses it until you choose Recreate or Stop watching. */
        warnings.push("you deleted " + binCheck.deleted.map(function (d) { return d.binPath; }).join(", ") +
                      " in the project - this folder is paused until you choose Recreate or Stop watching");
        return {
            actions: [], observations: [], conflicts: [], flagged: [], mismatched: [], warnings: warnings,
            sequences: [], stats: stats, folderId: folderId, generatedAt: now,
            binRenames: [], deletedBins: binCheck.deleted
        };
    }
    if (binCheck.renames.length) {
        state = withRenames(state, binCheck.renames);
        aliases = state.binAliases;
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

    /* Numbered stills that form a run (imageSequences on) are not files to this planner: the run is
       handled as one clip in section 2b, and a frame must never be imported as a still on its own. */
    var detected = settings.imageSequences
        ? sequences.detect(snapshot.files, { minFrames: config.sequenceMinFrames || 3 })
        : { runs: [], members: {} };
    var frameOf = detected.members;
    var sequenceUpdates = [];

    var relPaths = Object.keys(snapshot.files).filter(function (rel) { return !frameOf[rel]; }).sort();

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

    /* A move the memory never saw: the project has an item under this folder whose file is gone
       from disk (offline in Premiere) and that the mirror has no record of, so the size+mtime match
       above cannot see it. A new file with the same name is then almost certainly that file, moved.
       Only a unique match on both sides counts, and it is still only a question. */
    var appearedByName = {};
    Object.keys(appeared).forEach(function (rel) {
        var name = paths.normalizeForCompare(path.basename(rel));
        (appearedByName[name] = appearedByName[name] || []).push(rel);
    });
    var orphansByName = {};
    project.items.forEach(function (item) {
        if (!item || !item.mediaPath || !paths.isUnder(folder.root, item.mediaPath)) { return; }
        var rel = paths.relativeTo(folder.root, item.mediaPath);
        if (!rel || snapshot.files[rel] || state.files[rel]) { return; }
        var name = paths.normalizeForCompare(path.basename(rel));
        if (!appearedByName[name]) { return; }                  /* the disk is read only for a candidate */
        if (fileExists(item.mediaPath)) { return; }             /* still on disk: a copy, not a move */
        (orphansByName[name] = orphansByName[name] || []).push({ rel: rel, item: item });
    });
    Object.keys(appearedByName).forEach(function (name) {
        var news = appearedByName[name];
        var olds = orphansByName[name] || [];
        if (news.length !== 1 || olds.length !== 1) { return; }
        var rel = news[0];
        var from = olds[0].rel;
        if (renameFrom[rel] || renameTo[from]) { return; }
        var answered = approvals[rel];
        if (answered && answered.decision === "deny" &&
            answered.fingerprint === sizeTimeKey(appeared[rel].size, appeared[rel].mtimeMs)) { return; }
        vanished[from] = { item: olds[0].item, byName: true };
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
           only fix is a rename, and only you can do that. Or the contents match nothing at all
           (unreadable): Premiere would stop on a modal error box, so it is never handed over. */
        if (!item && entry.formatOk === false) {
            stats.mismatched++;
            mismatched.push({
                rel: rel,
                unreadable: entry.unreadable === true,
                detected: entry.format || "something else",
                expects: entry.expects || null,
                suggestExtension: entry.suggestExtension || null,
                fingerprint: sizeTimeKey(entry.size, entry.mtimeMs)     /* what Ignore is remembered against */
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
                    matchedBy: source.byName ? "name" : "size-time",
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
                    fingerprint: sizeTimeKey(entry.size, entry.mtimeMs),    /* what Leave it out is remembered against */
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
                importDate: importDateText(now),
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

    /* ---------- 2b. image sequences: one clip per quiet run (D14) ---------- */
    var quietMs = config.sequenceQuietMs === undefined ? 10000 : config.sequenceQuietMs;
    var sequenceMemory = state.sequences || {};
    stats.filesOnDisk += Object.keys(frameOf).length;
    detected.runs.forEach(function (run) {
        var entry = sequences.track(run, snapshot.files, sequenceMemory[run.key] || null, now);
        sequenceUpdates.push({ key: run.key, entry: entry });
        if (!sequences.isReady(entry, now, quietMs)) { stats.sequencesWaiting++; return; }

        var firstRel = entry.importedFrames ? entry.firstRel : run.firstRel;
        var binPath = mapping.binPathFor(settings, firstRel, aliases);
        if (binPath === null) { return; }
        var item = itemForRel(firstRel);

        if (!entry.importedFrames) {
            /* Already in the project (imported by hand): adopted as the sequence, never imported twice. */
            if (item) { entry.importedFrames = run.count; entry.firstRel = firstRel; stats.adopts++; return; }
            if (isGivenUp(firstRel)) { flag(firstRel, "image sequence import keeps failing"); return; }
            needBin(binPath);
            stats.sequenceImports++;
            actions.push({
                type: "importSequence",
                rel: firstRel,
                seqKey: run.key,
                name: run.name,
                mediaPath: mediaPathFor(firstRel),
                binPath: binPath,
                frames: run.count,
                importDate: importDateText(now),
                update: { rel: firstRel, binPath: binPath, mediaPath: mediaPathFor(firstRel) }
            });
            return;
        }

        if (!item) { return; }                                  /* removed in the project: left alone */
        if (run.count > entry.importedFrames) {
            /* Re-reading the longer range changes a clip you already have, so it is a question. The
               answer is tied to the frame count, so more frames later ask again. */
            var fingerprint = String(run.count);
            var answer = approvals["seq:" + run.key];
            var decision = answer && answer.fingerprint === fingerprint ? answer.decision : null;
            if (decision === "deny") { stats.suppressed++; return; }
            stats.sequenceQuestions++;
            actions.push({
                type: "extendSequence",
                rel: firstRel,
                seqKey: run.key,
                name: run.name,
                mediaPath: mediaPathFor(firstRel),
                fromFrames: entry.importedFrames,
                frames: run.count,
                fingerprint: fingerprint,
                needsApproval: decision !== "approve",
                approved: decision === "approve",
                update: {}
            });
        } else if (run.count < entry.importedFrames) {
            warnings.push(run.name + ": " + (entry.importedFrames - run.count) + " frames fewer on disk than when " +
                          "it was imported - the clip is left as it is");
        }
    });

    /* ---------- 2c. colour labels (D5, D12: applied at once, no question) ---------- */
    var label = typeof settings.label === "number" ? settings.label : null;
    function labelItem(rel) {
        var item = itemForRel(rel);
        /* A colour the index could not read is unknown, not wrong: leave it. */
        if (!item || typeof item.label !== "number" || item.label === label) { return; }
        stats.labels++;
        actions.push({ type: "setLabel", target: "item", rel: rel, mediaPath: mediaPathFor(rel), label: label, update: {} });
    }
    if (label !== null) {
        Object.keys(state.files).sort().forEach(labelItem);
        sequenceUpdates.forEach(function (u) { if (u.entry.importedFrames) { labelItem(u.entry.firstRel); } });
        /* Only bins the mirror made: a bin made by hand keeps whatever colour you gave it. */
        (state.binsCreated || []).forEach(function (binPath) {
            var current = project.binLabels ? project.binLabels[binPath] : undefined;
            if (!projectBins[binPath] || typeof current !== "number" || current === label) { return; }
            stats.labels++;
            actions.push({ type: "setLabel", target: "bin", binPath: binPath, label: label, update: {} });
        });
    }

    /* ---------- 2d. re-file after a placement change (D12) ---------- */
    /* A change to target / subfolders / looseFilesBin raises the folder's revision. Items still in
       the bin the mirror recorded, whose bin under the new settings differs, are asked about ONCE
       per revision. Yes moves them (over as many cycles as the budget needs); the revision is settled
       when nothing is left to move, or on a no. New files follow the new settings either way. */
    var revision = typeof settings.revision === "number" ? settings.revision : 1;
    var appliedRevision = typeof state.appliedRevision === "number" ? state.appliedRevision : 1;
    var settledRevision;
    if (revision > appliedRevision) {
        var toMove = [];
        Object.keys(state.files).sort().forEach(function (rel) {
            var record = state.files[rel];
            if (!record || !snapshot.files[rel]) { return; }        /* gone from disk: removal's business */
            var item = itemForRel(rel);
            if (!item || item.binPath !== record.binPath) { return; } /* moved by hand: yours to keep */
            var target = mapping.binPathFor(settings, rel, aliases);
            if (target === null || target === record.binPath) { return; }
            if (isGivenUp(rel)) { flag(rel, "re-filing keeps failing"); return; }
            toMove.push({ rel: rel, item: item, target: target });
        });
        var refileAnswer = approvals.refile;
        var refileDecision = refileAnswer && refileAnswer.fingerprint === String(revision) ? refileAnswer.decision : null;
        if (!toMove.length || refileDecision === "deny") {
            settledRevision = revision;
        } else if (refileDecision === "approve") {
            toMove.forEach(function (m) {
                needBin(m.target);
                stats.moves++;
                actions.push({
                    type: "move",
                    rel: m.rel,
                    nodeId: m.item.nodeId,                       /* display only - identity travels by path */
                    mediaPath: mediaPathFor(m.rel),
                    binPath: m.target,
                    fromBin: m.item.binPath,
                    approved: true,
                    update: { rel: m.rel, binPath: m.target }
                });
            });
        } else {
            stats.refileQuestions++;
            actions.push({
                type: "refile",
                revision: revision,
                count: toMove.length,
                examples: toMove.slice(0, 3).map(function (m) { return m.rel + "  ->  " + (m.target || "(project root)"); }),
                fingerprint: String(revision),
                needsApproval: true,
                approved: false,
                update: {}
            });
        }
    }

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
    /* A bin still holding the mirror's own items whose files are on disk is not orphaned - after a
       "no" to re-filing, the old bins keep their items, and the host would only refuse to delete them.
       Nor is a bin holding an item whose file is gone but which you chose to keep (Keep it). */
    Object.keys(state.files).forEach(function (rel) {
        var record = state.files[rel];
        var kept = approvals[rel] && approvals[rel].decision === "deny";
        if (record && record.binPath && (snapshot.files[rel] || kept)) {
            paths.binAncestors(record.binPath).forEach(function (b) { liveBins[b] = true; });
        }
    });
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

    folderBins(snapshot, settings, aliases).forEach(needBin);

    /* ---------- 4. a big import asks first (L5, ADR 0005) ---------- */
    /* A folder the mirror has never put anything in, with more new files than bigImportFiles: one
       question before any bin is made, because a wrong setting on a big folder leaves many bins to
       clean up by hand. Files already in the project still count as adopted, but they are written
       down only after the yes: otherwise the next check would see a folder it has imported into and
       go ahead without asking. */
    function isImport(a) { return a.type === "import" || a.type === "importSequence"; }
    var adding = actions.filter(isImport);
    var bigAnswer = approvals.bigImport;
    if (!Object.keys(state.files).length && adding.length > config.bigImportFiles &&
        !(bigAnswer && bigAnswer.decision === "approve")) {
        var firstIn = {};
        adding.map(function (a) { return a.rel || ""; }).sort().forEach(function (rel) {
            var bin = adding.filter(function (a) { return a.rel === rel; })[0].binPath;
            if (!(bin in firstIn)) { firstIn[bin] = rel.split("/").pop(); }
        });
        var bins = Object.keys(firstIn).sort();
        var topBin = mapping.binPathFor(settings, "loose-file", aliases);
        actions = actions.filter(function (a) { return !isImport(a); });
        neededBins = {};
        observations.length = 0;
        stats.imports = 0;
        actions.push({
            type: "bigImport",
            count: adding.length,
            examples: bins.slice(0, 3).map(function (bin) { return { binPath: bin, name: firstIn[bin] }; }),
            subfolderBins: bins.filter(function (bin) { return bin !== topBin; }).length,
            fingerprint: "",
            needsApproval: true,
            approved: false,
            update: {}
        });
    }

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
        sequences: sequenceUpdates,
        stats: stats,
        folderId: folderId,
        generatedAt: now,
        binRenames: binCheck.renames,                           /* memory.applyPlanResult follows them */
        deletedBins: [],
        appliedRevision: settledRevision                        /* undefined while a re-file is open */
    };
}

module.exports = {
    plan: plan,
    importDateText: importDateText,
    isSettled: isSettled,
    binExistsOnDisk: binExistsOnDisk,
    binsOnDisk: binsOnDisk,
    sizeTimeKey: sizeTimeKey,
    BIN_FINGERPRINT: BIN_FINGERPRINT
};
