/*
 * watcher.js - notice a change in a watch folder within about a second (D18).
 *
 * One recursive fs.watch per folder. Raw events are filtered, then debounced into a single "this
 * folder is dirty" call; the loop answers that with a full scan, so the event's details never have
 * to be trusted. Spike S6 (2026-11-27): every event arrives as "rename", with the name relative to
 * the folder and backslashes.
 *
 *   - Premiere's own writes are dropped BEFORE the debounce: Auto-Save, previews and project saves
 *     land inside a project folder constantly while you edit, and each would otherwise be a cycle.
 *   - A stream of changes that never pauses (a long copy) still reports every maxWaitMs, so a
 *     continuous writer cannot hold back the other files in the folder.
 *   - Any error, or a close nobody asked for, is reported once and the watcher closes itself. The
 *     loop then polls that folder instead and tries again later. The 60 s safety scan runs either
 *     way, so a missed event costs at most a minute, never a file.
 */
"use strict";

var fs = require("fs");
var config = require("./config");
var scanner = require("./scanner");

/* Premiere 26.5.1 saves (and auto-saves) <Project>.prproj through a temp file beside it named the
   project plus a GUID, with no extension ("benchee6d39d5-b65d-43d9-85c9-21cb1a7728b5"), seen
   2026-11-27. Without this, every Auto-Save started a cycle. */
var PREMIERE_SAVE_TEMP = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/*
 * Should an event about this relative path be dropped? Every folder segment is tested against the
 * global folder rules and the folder's own ignoreFolders. The last name is dropped when it is one of
 * Premiere's working files or a partial download, or when it names an ignored folder (the Auto-Save
 * folder being created). Anything else counts, media or not: looking costs one scan.
 */
function ignoreFilter(cfg, ignoreFolders) {
    var matches = scanner.folderMatcher(ignoreFolders);
    function ignoredFolder(name) { return config.isIgnoredFolder(name, cfg) || matches(name); }
    return function (rel) {
        if (!rel) { return false; }
        var parts = String(rel).split(/[\\/]+/).filter(Boolean);
        if (!parts.length) { return false; }
        for (var i = 0; i < parts.length - 1; i++) { if (ignoredFolder(parts[i])) { return true; } }
        var last = parts[parts.length - 1];
        var kind = config.classify(last, cfg);
        if (kind === "ignored") { return true; }
        if (kind !== "media" && PREMIERE_SAVE_TEMP.test(last)) { return true; }
        return kind !== "media" && ignoredFolder(last);
    };
}

/*
 * @param {object} options
 *   root, debounceMs, maxWaitMs (default 5 x debounce), isIgnored(rel), onDirty(), onError(error),
 *   watch (default fs.watch), now / setTimer / clearTimer (for tests)
 * @returns {{ close: function }}  Throws when the folder cannot be watched at all.
 */
function createWatcher(options) {
    var debounceMs = options.debounceMs || 750;
    var maxWaitMs = options.maxWaitMs || debounceMs * 5;
    var isIgnored = options.isIgnored || function () { return false; };
    var onDirty = options.onDirty;
    var onError = options.onError || function () {};
    var watch = options.watch || fs.watch;
    var now = options.now || function () { return Date.now(); };
    var setTimer = options.setTimer || function (fn, ms) { return setTimeout(fn, ms); };
    var clearTimer = options.clearTimer || function (id) { clearTimeout(id); };

    var timer = null;
    var firstPendingAt = null;          /* when the oldest unreported change arrived */
    var closed = false;

    function report() {
        timer = null;
        firstPendingAt = null;
        if (!closed) { onDirty(); }
    }

    function changed(eventType, name) {
        if (closed || isIgnored(name ? String(name) : null)) { return; }
        var at = now();
        if (firstPendingAt === null) { firstPendingAt = at; }
        if (timer) { clearTimer(timer); }
        /* Wait for quiet, but never past maxWait from the first unreported change. */
        var wait = Math.min(debounceMs, Math.max(0, firstPendingAt + maxWaitMs - at));
        timer = setTimer(report, wait);
    }

    var handle = watch(options.root, { recursive: true, persistent: false });

    function close() {
        if (closed) { return; }
        closed = true;
        if (timer) { clearTimer(timer); timer = null; }
        try { handle.close(); } catch (e) { /* already gone */ }
    }

    function fail(error) {
        if (closed) { return; }
        close();
        onError(error || new Error("the watcher stopped"));
    }

    handle.on("change", changed);
    handle.on("error", fail);
    handle.on("close", function () { fail(new Error("the watcher closed by itself")); });

    return { close: close };
}

module.exports = { createWatcher: createWatcher, ignoreFilter: ignoreFilter };
