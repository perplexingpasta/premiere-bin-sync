/*
 * memory.js - what the mirror remembers between scans: one file per project, one block per folder.
 *
 *   %LOCALAPPDATA%\PremiereBinSync\projects\<key>.json
 *
 * <key> is the first 16 hex characters of SHA-1 of the normalized project path. The file also holds
 * that path in clear text, for humans and as a check: a file whose projectPath is not this project's
 * is another project's memory (a hash collision), and is moved aside rather than used or overwritten.
 *
 * Because every project has its own file, opening a project never costs another project anything.
 * v1 kept one file for everything and wiped it whenever a different project was opened - that is
 * the bug this layout exists to make impossible, which is why there is no ensureProject any more.
 *
 * Inside, `folders[<watch folder id>]` is a block with the v1 meanings, unchanged:
 *
 *   files[rel]        size + mtime as last accepted, the bin the mirror placed (or adopted) it in,
 *                     and the nodeId as a HINT for display only. Identity for every action comes
 *                     from the fresh project index, because a nodeId belongs to one Premiere
 *                     session - reusing a stored one can point at the wrong item. Also how it came
 *                     in (cameIn: "imported" or "adopted") and colouredWith: the type colour the
 *                     mirror gave it, or null for an adopted item whose colour was picked by hand.
 *                     Either way it is never painted again, except by a change in Settings (D20-D22).
 *   binsCreated[]     bins the mirror created itself. Only these may ever be deleted - a bin you
 *                     made by hand is never touched, only emptied of mirror items that are gone.
 *   failures[rel]     attempts + last error, so failing work is flagged for a human instead of
 *                     being retried every three seconds forever.
 *   retryRequested{}  paths you asked the panel to try again, honoured once.
 *   absent[rel]       since when, and for how many consecutive scans, a recorded file has been
 *                     missing from disk. Persisted, so restarting the panel cannot restart - or
 *                     short-circuit - the grace period before a removal is believed.
 *   approvals[rel]    your answer to a question the mirror asked (approve / deny), together with the
 *                     file identity it was asked about. "deny" on a removal = kept: a "Keep them"
 *                     answer, or Premiere refused because a sequence uses the item (ADR 0007).
 *   sequences[key]    one entry per run of numbered stills (sequences.js): its frame count, a
 *                     signature of its frames, since when it has been quiet, and how many frames the
 *                     project's clip was made from (importedFrames, 0 = not imported yet).
 *   binAliases        { "<bin name the mapping produces>": "<what you renamed it to>" } (D13).
 *                     Applied by mapping.binPathFor, so new files follow a bin you renamed.
 *   leftOut           { rel: "size:mtime" }: files whose item you removed in the project. They are
 *                     never imported again; an item at that path back in the project clears it (D12).
 *   appliedTypeColours  the type colours this folder's items were given. A Settings change makes it
 *                     differ, and items still wearing the old colour get the new one (D21).
 *   appliedRevision   the sidecar revision whose placement the items already in the project follow.
 *                     Lower than the folder's revision = a "Re-file N items?" question is open (D12).
 *
 * At the top, `hidden` is { key: true }: the problems you pressed Hide on (engine/problems.js). A
 * key holds the problem's reason, so the same file failing for a new reason is shown again.
 * `premiereColours` is { kind: [labels] }: the colours Premiere gave the mirror's own imports (D22).
 *
 * Blocks are keyed by the folder's id, not its path, so re-pointing a moved folder keeps its records.
 *
 * If a file is lost or corrupt the mirror rebuilds: nothing matches, everything is adopted in place,
 * and the only cost is one refresh pass. There is no unrecoverable state in this design.
 * Writes are atomic (temp file + rename) so a crash mid-write cannot leave a half-written file.
 */
"use strict";

var fs = require("fs");
var path = require("path");
var crypto = require("crypto");

var paths = require("./paths");
var mapping = require("./mapping");

var VERSION = 2;

function emptyCounters() {
    return { cycles: 0, imports: 0, refreshes: 0, renames: 0, removals: 0, failed: 0 };
}

function emptyFolder() {
    return {
        files: {},
        binsCreated: [],
        binAliases: {},
        failures: {},
        retryRequested: {},
        absent: {},
        approvals: {},
        sequences: {},
        leftOut: {},
        appliedRevision: 1
    };
}

function emptyMemory(projectPath) {
    return {
        version: VERSION,
        projectPath: paths.normalizeForCompare(projectPath || ""),
        lastStartedAt: 0,
        pausedAt: 0,                /* when someone pressed Pause; 0 = not paused */
        updatedAt: Date.now(),
        folders: {},
        pending: { refile: {} },
        hidden: {},                 /* problems you pressed Hide on: { key: true } (problems.js) */
        premiereColours: {},        /* the colours Premiere gives new items: { kind: [labels] } (D22) */
        counters: emptyCounters()
    };
}

function projectKey(projectPath) {
    return crypto.createHash("sha1").update(paths.normalizeForCompare(projectPath || ""), "utf8")
        .digest("hex").slice(0, 16);
}

function memoryPath(stateDir, projectPath) {
    return path.join(stateDir, "projects", projectKey(projectPath) + ".json");
}

/* The block for one watch folder, created on first use. */
function folder(memory, folderId) {
    if (!memory.folders[folderId]) { memory.folders[folderId] = emptyFolder(); }
    return memory.folders[folderId];
}

function isObject(value) { return !!value && typeof value === "object" && !Array.isArray(value); }

/* Every field a block should have, so a file written before a field existed still works. */
function repairFolder(block) {
    var fresh = emptyFolder();
    var out = isObject(block) ? block : {};
    Object.keys(fresh).forEach(function (key) {
        var want = fresh[key];
        var have = out[key];
        if (Array.isArray(want)) { if (!Array.isArray(have)) { out[key] = want; } }
        else if (isObject(want)) { if (!isObject(have)) { out[key] = want; } }
        else if (typeof have !== typeof want) { out[key] = want; }
    });
    /* Older files (phase 6): Pause one folder only and a deleted bin's records are gone (R3, D13). */
    delete out.pausedAt;
    delete out.deletedBins;
    return out;
}

/*
 * v1 kept a single state.json. Its records are not carried over (it was last wiped by the very bug
 * this layout fixes, and every project re-adopts its items in place at no cost). It is renamed once,
 * not deleted, so it can still be read by a human.
 */
function retireLegacy(stateDir) {
    var legacy = path.join(stateDir, "state.json");
    var retired = path.join(stateDir, "state.v1-retired.json");
    if (!fs.existsSync(legacy) || fs.existsSync(retired)) { return false; }
    fs.renameSync(legacy, retired);
    return true;
}

function aside(file, label) {
    return file.replace(/\.json$/, "") + "." + label + "-" + Date.now() + ".json";
}

/**
 * Load one project's memory, tolerating every kind of damage. Returns { memory, notes[], file }.
 * options.readOnly: change nothing on disk (no retiring, no moving aside) - for the dry run.
 */
function load(stateDir, projectPath, options) {
    var readOnly = !!(options && options.readOnly);
    var file = memoryPath(stateDir, projectPath);
    var notes = [];
    var fresh = function () { return { memory: emptyMemory(projectPath), notes: notes, file: file }; };

    if (!readOnly) {
        try {
            if (retireLegacy(stateDir)) { notes.push("the v1 state.json was retired to state.v1-retired.json"); }
        } catch (e) {
            notes.push("could not retire the v1 state.json: " + e.message);
        }
    }

    if (!fs.existsSync(file)) {
        notes.push("no memory for this project yet");
        return fresh();
    }

    var parsed;
    try {
        parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (e) {
        if (!readOnly) {
            var moved = aside(file, "corrupt");
            try { fs.renameSync(file, moved); notes.push("memory was corrupt, moved to " + moved); }
            catch (renameError) { notes.push("memory was corrupt and could not be moved aside: " + renameError.message); }
        } else {
            notes.push("memory is corrupt (left as it is)");
        }
        return fresh();
    }

    if (!isObject(parsed) || parsed.version !== VERSION) {
        notes.push("memory version mismatch, starting fresh");
        return fresh();
    }

    if (parsed.projectPath !== paths.normalizeForCompare(projectPath || "")) {
        if (!readOnly) {
            var other = aside(file, "other-project");
            try { fs.renameSync(file, other); } catch (e) { /* the fresh memory overwrites it later */ }
            notes.push("the memory file under this key belongs to a different project (" + parsed.projectPath +
                       "), moved to " + other);
        } else {
            notes.push("the memory file under this key belongs to a different project");
        }
        return fresh();
    }

    if (!isObject(parsed.folders)) { parsed.folders = {}; }
    Object.keys(parsed.folders).forEach(function (id) { parsed.folders[id] = repairFolder(parsed.folders[id]); });
    if (!isObject(parsed.pending)) { parsed.pending = {}; }
    delete parsed.pending.unwatch;          /* the stop-watching question is gone (R5) */
    if (!isObject(parsed.pending.refile)) { parsed.pending.refile = {}; }
    if (!isObject(parsed.hidden)) { parsed.hidden = {}; }
    if (!isObject(parsed.premiereColours)) { parsed.premiereColours = {}; }
    if (!isObject(parsed.counters)) { parsed.counters = emptyCounters(); }
    if (typeof parsed.lastStartedAt !== "number") { parsed.lastStartedAt = 0; }
    if (typeof parsed.pausedAt !== "number") { parsed.pausedAt = 0; }

    return { memory: parsed, notes: notes, file: file };
}

/* Atomic: write beside the target, then rename over it. A crash leaves the old file intact. */
function save(stateDir, memory) {
    var file = path.join(stateDir, "projects", projectKey(memory.projectPath) + ".json");
    var dir = path.dirname(file);
    if (!fs.existsSync(dir)) { fs.mkdirSync(dir, { recursive: true }); }

    memory.updatedAt = Date.now();
    var tmp = file + ".tmp-" + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(memory, null, 2), "utf8");
    fs.renameSync(tmp, file);
    return file;
}

/* Deliberate, and safe: losing a project's memory costs nothing - every item is adopted where it is. */
function forget(stateDir, projectPath) {
    var file = memoryPath(stateDir, projectPath);
    if (fs.existsSync(file)) { fs.unlinkSync(file); return true; }
    return false;
}

/**
 * Apply a planner result to one folder's block. Only actions the host confirmed are applied; failed
 * work is counted against the path instead, so the planner can stop retrying it and flag it.
 *
 * @param {object} block        memory.folders[id]
 * @param {object} planResult   as returned by planner.plan(). Only `actions`, `observations`,
 *                              `conflicts` and `mismatched` are read: the counters follow what the
 *                              host CONFIRMED.
 * @param {object} hostResults  { "<actionIndex>": { status, payload } } for every action attempted
 * @param {object} snapshot     the snapshot the plan was built from
 * @param {object} [counters]   the project's counters (memory.counters); omitted, nothing is counted
 */
function applyPlanResult(block, planResult, hostResults, snapshot, counters) {
    var applied = { observations: 0, actions: 0, failed: 0, byType: {}, renamesFollowed: 0, revisionSettled: false, kept: [],
                    leftOut: [], recoloured: {}, coloursSettled: false };
    var now = Date.now();
    var tally = counters || emptyCounters();

    /* A bin you renamed first: the cycle's own results already use the new name. */
    (planResult.binRenames || []).forEach(function (rename) {
        mapping.followRename(block, rename.from, rename.to);
        applied.renamesFollowed++;
    });
    if (typeof planResult.appliedRevision === "number" && planResult.appliedRevision !== block.appliedRevision) {
        block.appliedRevision = planResult.appliedRevision;
        delete block.approvals.refile;
        applied.revisionSettled = true;
    }
    /* The type colours this folder's items now wear (D21): a later change in Settings recolours
       the items still wearing these. */
    /* An item already in the project whose colour was picked by hand keeps it, for good (D22). */
    (planResult.leftColours || []).forEach(function (rel) {
        if (block.files[rel] && block.files[rel].colouredWith === undefined) {
            block.files[rel].colouredWith = null;
            applied.coloursSettled = true;
        }
    });
    if (planResult.appliedTypeColours &&
        JSON.stringify(planResult.appliedTypeColours) !== JSON.stringify(block.appliedTypeColours)) {
        block.appliedTypeColours = planResult.appliedTypeColours;
        applied.coloursSettled = true;
    }

    function remember(rel, update, size, mtimeMs) {
        var existing = block.files[rel] || {};
        block.files[rel] = {
            size: size !== undefined ? size : existing.size,
            mtimeMs: mtimeMs !== undefined ? mtimeMs : existing.mtimeMs,
            binPath: update.binPath !== undefined ? update.binPath : existing.binPath,
            nodeId: update.nodeId !== undefined ? update.nodeId : existing.nodeId,
            mediaPath: update.mediaPath !== undefined ? update.mediaPath : existing.mediaPath,
            lastSeen: now
        };
        if (existing.colouredWith !== undefined) { block.files[rel].colouredWith = existing.colouredWith; }
        /* How it came in, "imported" or "adopted", so its colour is chosen the right way (D22). */
        var cameIn = update.cameIn || existing.cameIn;
        if (cameIn) { block.files[rel].cameIn = cameIn; }
    }

    function noteFailure(rel, result, status) {
        var record = block.failures[rel] || { attempts: 0, lastError: "" };
        record.attempts = (record.attempts || 0) + 1;
        record.lastAttemptAt = now;
        record.lastError = (result && result.payload) || status || "unknown";
        block.failures[rel] = record;
    }

    /* A file whose contents contradict its name was never handed to Premiere at all, so a record of
       it failing an import is about a different attempt - and left standing it surfaces later as a
       file that "gave up", which nothing ever tried. The verdict supersedes the history. */
    (planResult.mismatched || []).forEach(function (entry) {
        if (!entry || !entry.rel) { return; }
        delete block.failures[entry.rel];
        delete block.retryRequested[entry.rel];
    });

    (planResult.observations || []).forEach(function (observation) {
        remember(observation.rel, { binPath: observation.binPath, nodeId: observation.nodeId, mediaPath: observation.mediaPath,
                                    cameIn: block.files[observation.rel] ? undefined : "adopted" },
                 observation.size, observation.mtimeMs);
        delete block.leftOut[observation.rel];                  /* back in the project: tracked again */
        applied.observations++;
    });

    /* An item you removed in Premiere stays out (D12): marked once, no question. */
    (planResult.conflicts || []).forEach(function (conflict) {
        if (conflict.kind !== "removed-in-project" || block.leftOut[conflict.rel] !== undefined) { return; }
        block.leftOut[conflict.rel] = conflict.fingerprint;
        applied.leftOut.push(conflict.rel);
    });

    /* Each run's quiet clock, every cycle (it is how a run becomes ready). Counted only when it
       actually changed, so a quiet project is not rewritten every few seconds. */
    applied.sequencesChanged = 0;
    (planResult.sequences || []).forEach(function (update) {
        var before = block.sequences[update.key];
        var next = {};
        Object.keys(update.entry).forEach(function (k) { next[k] = update.entry[k]; });
        if (before && before.nodeId) { next.nodeId = before.nodeId; }
        if (before && before.colouredWith !== undefined) { next.colouredWith = before.colouredWith; }
        if (JSON.stringify(before) !== JSON.stringify(next)) { applied.sequencesChanged++; }
        block.sequences[update.key] = next;
    });

    (planResult.actions || []).forEach(function (action, index) {
        var result = hostResults ? hostResults[index] : null;
        var status = result && result.status ? result.status : "unknown";
        var rel = action.rel || (action.update ? action.update.rel : null);
        var entry = snapshot && snapshot.files ? snapshot.files[action.rel] : null;
        var ok = status === "ok";

        /* A colour is not the file's business: a failed one is reported, never held against the
           file (which would end up "given up" for its import). */
        if (action.type === "setLabel") {
            if (ok) {
                applied.actions++;
                applied.byType.setLabel = (applied.byType.setLabel || 0) + 1;
                /* Set once (D20): an item the mirror coloured is never painted again. */
                var coloured = action.seqKey ? block.sequences[action.seqKey] : block.files[action.rel];
                if (coloured) { coloured.colouredWith = action.label; }
                if (action.recolour) {
                    var tally = applied.recoloured[action.kind] || { count: 0, label: action.label };
                    tally.count++;
                    applied.recoloured[action.kind] = tally;
                }
            }
            else { applied.failed++; }
            return;
        }

        /* Host contract: an import that cannot report which item it produced did not land.
           Treating it as success would remember an item that does not exist. */
        if (action.type === "import" && ok && !(result && result.payload)) { ok = false; }

        /* Premiere refused because a sequence uses the item: kept, the same record "Keep them" makes,
           so it is never tried again and never asked (ADR 0007). Not a failure. */
        if (action.type === "remove" && status === "refuse" && /used in a sequence/i.test((result && result.payload) || "")) {
            setApproval(block, action.rel, "deny", action.fingerprint, "used in a sequence");
            delete block.failures[action.rel];
            applied.kept.push(action.rel);
            return;
        }

        if (!ok) {
            applied.failed++;
            if (rel) { noteFailure(rel, result, status); }
            return;
        }

        if (rel) {
            delete block.failures[rel];
            delete block.retryRequested[rel];
            delete block.absent[rel];
        }
        applied.actions++;
        applied.byType[action.type] = (applied.byType[action.type] || 0) + 1;

        var update = action.update || {};

        if (action.type === "ensureBin") {
            if (update.createdBin && block.binsCreated.indexOf(action.binPath) === -1) {
                block.binsCreated.push(action.binPath);
            }
            return;
        }
        if (action.type === "removeBin") {
            block.binsCreated = block.binsCreated.filter(function (b) { return b !== action.binPath; });
            delete block.approvals["bin:" + action.binPath];
            return;
        }
        if (action.type === "remove") {
            delete block.files[action.rel];
            delete block.absent[action.rel];
            /* The question is settled: forget the answer, or a future file at the same path would
               inherit a decision made about a different file. */
            delete block.approvals[action.rel];
            return;
        }
        if (action.type === "import") {
            remember(action.rel, {
                binPath: action.binPath,
                nodeId: result.payload,
                mediaPath: action.mediaPath,
                cameIn: "imported"
            }, entry ? entry.size : undefined, entry ? entry.mtimeMs : undefined);
            return;
        }
        if (action.type === "refresh") {
            remember(action.rel, {
                nodeId: action.nodeId,
                binPath: update.binPath,
                mediaPath: update.mediaPath
            }, entry ? entry.size : undefined, entry ? entry.mtimeMs : undefined);
            return;
        }
        if (action.type === "changePath") {
            /* The item was re-pointed at the new path: the old path's entry is gone, and so is any
               record of the old path failing - the mirror may have tried it under that name. */
            if (update.removeRel) {
                delete block.files[update.removeRel];
                delete block.absent[update.removeRel];
                delete block.failures[update.removeRel];
                delete block.retryRequested[update.removeRel];
            }
            delete block.approvals[action.rel];
            remember(action.rel, {
                nodeId: result.payload || action.nodeId,
                binPath: update.binPath,
                mediaPath: action.mediaPath
            }, entry ? entry.size : undefined, entry ? entry.mtimeMs : undefined);
            return;
        }
        if (action.type === "move") {
            remember(action.rel, { binPath: action.binPath, nodeId: action.nodeId },
                   entry ? entry.size : undefined, entry ? entry.mtimeMs : undefined);
            return;
        }
        /* A sequence lives in `sequences`, never in `files`: its frames are not files to the mirror. */
        if (action.type === "importSequence" || action.type === "extendSequence") {
            var seq = block.sequences[action.seqKey] || {};
            seq.importedFrames = action.frames;
            seq.firstRel = action.rel;
            seq.nodeId = (result && result.payload) || seq.nodeId;
            block.sequences[action.seqKey] = seq;
            delete block.approvals["seq:" + action.seqKey];
        }
    });

    /* Counters follow what the host CONFIRMED, not what was planned. */
    tally.cycles = (tally.cycles || 0) + 1;
    tally.imports = (tally.imports || 0) + (applied.byType.import || 0) + (applied.byType.importSequence || 0);
    tally.refreshes = (tally.refreshes || 0) + (applied.byType.refresh || 0);
    tally.renames = (tally.renames || 0) + (applied.byType.changePath || 0);
    tally.removals = (tally.removals || 0) + (applied.byType.remove || 0);
    tally.failed = (tally.failed || 0) + applied.failed;

    return applied;
}

/*
 * Absence bookkeeping: for every path the mirror recorded, how long has it been missing?
 *
 * This is what stands between a flaky drive and a removed project item, so it is deliberately
 * persisted and deliberately slow: a path needs removalGrace.scans AND removalGrace.ms before the
 * planner will even propose the removal. Called once per cycle with the fresh snapshot.
 */
function updateAbsence(block, snapshot, now) {
    var present = (snapshot && snapshot.files) || {};
    var changed = 0;
    var at = now || Date.now();

    Object.keys(block.files).forEach(function (rel) {
        if (present[rel]) {
            if (block.absent[rel]) { delete block.absent[rel]; changed++; }   /* it came back */
            return;
        }
        var record = block.absent[rel];
        if (!record) {
            block.absent[rel] = { sinceMs: at, scans: 1, lastAbsentAt: at };
            changed++;
            return;
        }
        record.scans = (record.scans || 0) + 1;
        record.lastAbsentAt = at;
        delete record.lastSeenMs;
        changed++;
    });

    /* Records for paths the mirror no longer tracks are noise; a removal deletes its own entry. */
    Object.keys(block.absent).forEach(function (rel) {
        if (!block.files[rel]) { delete block.absent[rel]; }
    });

    return changed;
}

/* Your answer to a question the mirror asked, remembered until the situation changes. */
function setApproval(block, rel, decision, fingerprint, reason) {
    block.approvals[rel] = {
        decision: decision,                 /* "approve" | "deny" */
        fingerprint: fingerprint || "",
        reason: reason || "",
        at: Date.now()
    };
    return block.approvals[rel];
}

function clearApproval(block, rel) {
    delete block.approvals[rel];
}

/*
 * A skipped folder (D13): forget the files tracked under `rel` ("" = the whole watch folder) and the
 * bins the mirror made at or under `binPath`. Their items and bins stay in the project, never
 * touched again; turning the folder back on adopts what is still there and imports the rest.
 */
function forgetUnder(block, rel, binPath) {
    function under(r) { return !rel || r === rel || String(r).indexOf(rel + "/") === 0; }
    ["files", "absent", "failures", "retryRequested", "approvals", "leftOut"].forEach(function (key) {
        Object.keys(block[key] || {}).forEach(function (r) { if (under(r)) { delete block[key][r]; } });
    });
    Object.keys(block.sequences || {}).forEach(function (key) {
        var entry = block.sequences[key];
        if (!rel || (entry && entry.firstRel && under(entry.firstRel))) { delete block.sequences[key]; }
    });
    block.binsCreated = (block.binsCreated || []).filter(function (b) {
        if (!rel) { return false; }
        return binPath ? b !== binPath && b.indexOf(binPath + "/") !== 0 : true;
    });
}

module.exports = {
    VERSION: VERSION,
    projectKey: projectKey,
    memoryPath: memoryPath,
    emptyMemory: emptyMemory,
    emptyFolder: emptyFolder,
    folder: folder,
    load: load,
    save: save,
    forget: forget,
    retireLegacy: retireLegacy,
    applyPlanResult: applyPlanResult,
    updateAbsence: updateAbsence,
    setApproval: setApproval,
    clearApproval: clearApproval,
    forgetUnder: forgetUnder
};
