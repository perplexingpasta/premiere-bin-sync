/*
 * state.js - what the mirror remembers between scans.
 *
 * Deliberately small, and deliberately not the source of truth for anything important:
 *
 *   files[rel]        size + mtime as last accepted, the bin the mirror placed (or adopted) it in,
 *                     and the nodeId as a HINT for display only. Identity for every action comes
 *                     from the fresh project index, because a nodeId belongs to one Premiere
 *                     session - reusing a stored one can point at the wrong item.
 *   binsCreated[]     bins the mirror created itself. Only these may ever be deleted - a bin you
 *                     made by hand is never touched, only emptied of mirror items that are gone.
 *   failures[rel]     attempts + last error, so failing work is flagged for a human instead of
 *                     being retried every three seconds forever.
 *   retryRequested{}  paths you asked the panel to try again, honoured once.
 *   absent[rel]       since when, and for how many consecutive scans, a recorded file has been
 *                     missing from disk. Persisted, so restarting the panel cannot restart - or
 *                     short-circuit - the grace period before a removal is believed.
 *                     lastAbsentAt is informational: the last scan that confirmed it still missing.
 *   approvals[rel]    your answer to a question the mirror asked (approve / deny / force), together
 *                     with the file identity it was asked about. Without this, a question you already
 *                     answered would be asked again on the very next tick, forever.
 *   projectKey        which project all of the above is about. See ensureProject().
 *
 * If this file is lost or corrupt the mirror rebuilds: nothing matches, everything is adopted in
 * place, and the only cost is one refresh pass. There is no unrecoverable state in this design.
 *
 * Writes are atomic (temp file + rename) so a crash mid-write cannot leave a half state file.
 */
"use strict";

var fs = require("fs");
var path = require("path");

var VERSION = 1;

function emptyState(watchedRoot) {
    return {
        version: VERSION,
        watchedRoot: watchedRoot || "",
        projectKey: "",
        updatedAt: Date.now(),
        files: {},
        binsCreated: [],
        failures: {},
        retryRequested: {},
        absent: {},
        approvals: {},
        conflictsAnswered: {},
        counters: { cycles: 0, imports: 0, refreshes: 0, renames: 0, removals: 0, failed: 0 }
    };
}

function statePath(config) {
    return path.join(config.stateDir, "state.json");
}

/**
 * Load state, tolerating every kind of damage. Returns { state, notes[] }.
 * A corrupt file is renamed aside rather than deleted, so it can still be inspected.
 */
function load(config) {
    var file = statePath(config);
    var notes = [];

    if (!fs.existsSync(file)) {
        return { state: emptyState(config.watchedRoot), notes: ["no state file yet"] };
    }

    var raw;
    try {
        raw = fs.readFileSync(file, "utf8");
    } catch (e) {
        notes.push("could not read state: " + e.message);
        return { state: emptyState(config.watchedRoot), notes: notes };
    }

    var parsed;
    try {
        parsed = JSON.parse(raw);
    } catch (e) {
        var aside = file.replace(/\.json$/, "") + ".corrupt-" + Date.now() + ".json";
        try { fs.renameSync(file, aside); notes.push("state was corrupt, moved to " + aside); }
        catch (renameError) { notes.push("state was corrupt and could not be moved aside: " + renameError.message); }
        return { state: emptyState(config.watchedRoot), notes: notes };
    }

    if (!parsed || typeof parsed !== "object" || parsed.version !== VERSION) {
        notes.push("state version mismatch, starting fresh");
        return { state: emptyState(config.watchedRoot), notes: notes };
    }

    /* A different watched root invalidates the file-index mapping but not the bin bookkeeping. */
    if (parsed.watchedRoot && parsed.watchedRoot !== config.watchedRoot) {
        notes.push("watched root changed (" + parsed.watchedRoot + " -> " + config.watchedRoot + "), index reset");
        parsed.files = {};
        parsed.failures = {};
        parsed.watchedRoot = config.watchedRoot;
    }

    if (!parsed.files || typeof parsed.files !== "object") { parsed.files = {}; }
    if (!Array.isArray(parsed.binsCreated)) { parsed.binsCreated = []; }
    if (!parsed.failures || typeof parsed.failures !== "object") { parsed.failures = {}; }
    if (!parsed.retryRequested || typeof parsed.retryRequested !== "object") { parsed.retryRequested = {}; }
    if (!parsed.absent || typeof parsed.absent !== "object") { parsed.absent = {}; }
    if (!parsed.approvals || typeof parsed.approvals !== "object") { parsed.approvals = {}; }
    if (typeof parsed.projectKey !== "string") { parsed.projectKey = ""; }
    if (!parsed.conflictsAnswered || typeof parsed.conflictsAnswered !== "object") { parsed.conflictsAnswered = {}; }
    if (!parsed.counters) { parsed.counters = emptyState().counters; }

    return { state: parsed, notes: notes };
}

/* Atomic: write beside the target, then rename over it. A crash leaves the old file intact. */
function save(config, state) {
    var file = statePath(config);
    var dir = path.dirname(file);

    if (!fs.existsSync(dir)) { fs.mkdirSync(dir, { recursive: true }); }

    state.updatedAt = Date.now();
    var tmp = file + ".tmp-" + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
    fs.renameSync(tmp, file);
    return file;
}

/**
 * Apply a planner result to state. Only actions the host confirmed are applied; failed work is
 * counted against the path instead, so the planner can stop retrying it and flag it for a human.
 *
 * @param {object} state
 * @param {object} planResult   as returned by planner.plan(). Only `actions`, `observations` and
 *                              `conflicts` are read: the counters follow what the host CONFIRMED, so
 *                              `stats` is deliberately not used here.
 * @param {object} hostResults  { "<actionIndex>": { status, payload } } for every action attempted
 * @param {object} snapshot     the snapshot the plan was built from
 */
function applyPlanResult(state, planResult, hostResults, snapshot) {
    var applied = { observations: 0, actions: 0, failed: 0, byType: {} };
    var now = Date.now();

    function remember(rel, update, size, mtimeMs) {
        var existing = state.files[rel] || {};
        state.files[rel] = {
            size: size !== undefined ? size : existing.size,
            mtimeMs: mtimeMs !== undefined ? mtimeMs : existing.mtimeMs,
            binPath: update.binPath !== undefined ? update.binPath : existing.binPath,
            nodeId: update.nodeId !== undefined ? update.nodeId : existing.nodeId,
            mediaPath: update.mediaPath !== undefined ? update.mediaPath : existing.mediaPath,
            lastSeen: now
        };
    }

    function noteFailure(rel, result, status) {
        var record = state.failures[rel] || { attempts: 0, lastError: "" };
        record.attempts = (record.attempts || 0) + 1;
        record.lastAttemptAt = now;
        record.lastError = (result && result.payload) || status || "unknown";
        state.failures[rel] = record;
    }

    /* A file whose contents contradict its name was never handed to Premiere at all, so a record of
       it failing an import is about a different attempt - and left standing it surfaces later as a
       file that "gave up", which nothing ever tried. The verdict supersedes the history. */
    (planResult.mismatched || []).forEach(function (entry) {
        if (!entry || !entry.rel) { return; }
        delete state.failures[entry.rel];
        delete state.retryRequested[entry.rel];
    });

    planResult.observations.forEach(function (observation) {
        remember(observation.rel, observation, observation.size, observation.mtimeMs);
        applied.observations++;
    });

    planResult.actions.forEach(function (action, index) {
        var result = hostResults ? hostResults[index] : null;
        var status = result && result.status ? result.status : "unknown";
        var rel = action.rel || (action.update ? action.update.rel : null);
        var entry = snapshot && snapshot.files ? snapshot.files[action.rel] : null;
        var ok = status === "ok";

        /* Host contract: an import that cannot report which item it produced did not land.
           Treating it as success would remember an item that does not exist. */
        if (action.type === "import" && ok && !(result && result.payload)) { ok = false; }

        if (!ok) {
            applied.failed++;
            if (rel) { noteFailure(rel, result, status); }
            return;
        }

        if (rel) {
            delete state.failures[rel];
            delete state.retryRequested[rel];
            delete state.absent[rel];
        }
        applied.actions++;
        applied.byType[action.type] = (applied.byType[action.type] || 0) + 1;

        var update = action.update || {};

        if (action.type === "ensureBin") {
            if (update.createdBin && state.binsCreated.indexOf(action.binPath) === -1) {
                state.binsCreated.push(action.binPath);
            }
            return;
        }
        if (action.type === "removeBin") {
            state.binsCreated = state.binsCreated.filter(function (b) { return b !== action.binPath; });
            delete state.approvals["bin:" + action.binPath];
            return;
        }
        if (action.type === "remove") {
            delete state.files[action.rel];
            delete state.absent[action.rel];
            /* The question is settled: forget the answer, or a future file at the same path would
               inherit a decision made about a different file. */
            delete state.approvals[action.rel];
            return;
        }
        if (action.type === "import") {
            remember(action.rel, {
                binPath: action.binPath,
                nodeId: result.payload,
                mediaPath: action.mediaPath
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
                delete state.files[update.removeRel];
                delete state.absent[update.removeRel];
                delete state.failures[update.removeRel];
                delete state.retryRequested[update.removeRel];
            }
            delete state.approvals[action.rel];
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
        }
    });

    /* Counters follow what the host CONFIRMED, not what was planned: a cycle that planned five
       imports and applied none is not five imports. */
    state.counters.cycles = (state.counters.cycles || 0) + 1;
    state.counters.imports += applied.byType.import || 0;
    state.counters.refreshes += applied.byType.refresh || 0;
    state.counters.renames += applied.byType.changePath || 0;
    state.counters.removals += applied.byType.remove || 0;
    /* Deliberately not a running total: conflicts are a level (how many are unresolved right now),
       and remember() runs every cycle, so adding them up would count one conflict once per tick. */
    state.counters.failed += applied.failed;

    return applied;
}

/*
 * Which project are these records about?
 *
 * Every record above answers "what did the mirror place in THE PROJECT", so it belongs to one
 * project. Open a different one and the same 268 files are simply not there yet - keeping the
 * records would report each of them as "on disk but not in the project" and, worse, stop them being
 * imported at all. So a project change starts the file bookkeeping fresh.
 *
 * Forgetting is safe by design, which is what makes this the right answer: whatever the new project
 * already holds is adopted exactly where it is - never re-filed, never duplicated, never asked
 * about. Nothing on disk is deleted because the mirror forgot about it.
 *
 * @param {object} state
 * @param {string} projectKey  the project's path, normalized for comparison (paths.normalizeForCompare)
 * @returns {{changed: boolean, previousKey: string, firstProject: boolean}}
 */
function ensureProject(state, projectKey) {
    var next = projectKey || "";
    /* An unsaved project has no path, and nothing can be concluded from that - leave the records alone. */
    if (!next) { return { changed: false, previousKey: state.projectKey || "", firstProject: false }; }

    if (!state.projectKey) {
        state.projectKey = next;
        return { changed: false, previousKey: "", firstProject: true };
    }
    if (state.projectKey === next) {
        return { changed: false, previousKey: next, firstProject: false };
    }

    var previous = state.projectKey;
    state.projectKey = next;
    state.files = {};
    state.absent = {};
    state.failures = {};
    state.retryRequested = {};
    state.approvals = {};
    /* Bins live in a project too: "b-rolls" created in one project says nothing about a bin of the
       same name in another, and the mirror may only ever delete bins it made itself. */
    state.binsCreated = [];
    return { changed: true, previousKey: previous, firstProject: false };
}

/*
 * Absence bookkeeping: for every path the mirror recorded, how long has it been missing?
 *
 * This is what stands between a flaky drive and a removed project item, so it is deliberately
 * persisted and deliberately slow: a path needs removalGrace.scans AND removalGrace.ms before the
 * planner will even propose the removal. Called once per cycle with the fresh snapshot.
 */
function updateAbsence(state, snapshot, now) {
    var present = (snapshot && snapshot.files) || {};
    var changed = 0;
    var at = now || Date.now();

    Object.keys(state.files).forEach(function (rel) {
        if (present[rel]) {
            if (state.absent[rel]) { delete state.absent[rel]; changed++; }   /* it came back */
            return;
        }
        var record = state.absent[rel];
        if (!record) {
            state.absent[rel] = { sinceMs: at, scans: 1, lastAbsentAt: at };
            changed++;
            return;
        }
        record.scans = (record.scans || 0) + 1;
        record.lastAbsentAt = at;
        /* The old name meant the opposite of what it held; drop it rather than carry both. */
        delete record.lastSeenMs;
        changed++;
    });

    /* Records for paths the mirror no longer tracks are noise; a removal deletes its own entry. */
    Object.keys(state.absent).forEach(function (rel) {
        if (!state.files[rel]) { delete state.absent[rel]; }
    });

    return changed;
}

/* Your answer to a question the mirror asked, remembered until the situation changes. */
function setApproval(state, rel, decision, fingerprint, reason) {
    state.approvals[rel] = {
        decision: decision,                 /* "approve" | "deny" | "force" */
        fingerprint: fingerprint || "",
        reason: reason || "",
        at: Date.now()
    };
    return state.approvals[rel];
}

function clearApproval(state, rel) {
    delete state.approvals[rel];
}

module.exports = {
    VERSION: VERSION,
    emptyState: emptyState,
    statePath: statePath,
    load: load,
    save: save,
    applyPlanResult: applyPlanResult,
    ensureProject: ensureProject,
    updateAbsence: updateAbsence,
    setApproval: setApproval,
    clearApproval: clearApproval
};
