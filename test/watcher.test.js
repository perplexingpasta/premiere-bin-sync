/*
 * watcher - the recursive fs.watch that tells the loop a folder changed (D18, step 8).
 *
 * The real-folder tests use real temp directories and real fs.watch (spike S6 proved recursive
 * watching works in CEP's Node on this machine); the error tests inject a fake fs.watch so a
 * failure can be produced on demand.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var os = require("os");
var path = require("path");
var EventEmitter = require("events");

var watcherModule = require("../extension/engine/watcher");
var configModule = require("../extension/engine/config");

var DEBOUNCE = 150;

function tempRoot() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "binsync-watch-"));
}

function wait(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

function watchReal(root, extra) {
    var events = { dirty: 0, errors: [] };
    var cfg = configModule.defaults();
    var w = watcherModule.createWatcher({
        root: root,
        debounceMs: DEBOUNCE,
        isIgnored: watcherModule.ignoreFilter(cfg, (extra && extra.ignoreFolders) || []),
        onDirty: function () { events.dirty++; },
        onError: function (error) { events.errors.push(error); }
    });
    return { watcher: w, events: events };
}

test("a file created in a nested folder gives one dirty event after the debounce", async function () {
    var root = tempRoot();
    fs.mkdirSync(path.join(root, "a", "b"), { recursive: true });
    var h = watchReal(root);
    try {
        await wait(50);
        fs.writeFileSync(path.join(root, "a", "b", "clip.mp4"), "x");
        await wait(DEBOUNCE / 3);
        assert.equal(h.events.dirty, 0, "nothing before the debounce has passed");
        await wait(DEBOUNCE * 3);
        assert.equal(h.events.dirty, 1);
    } finally {
        h.watcher.close();
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test("50 rapid writes give one dirty event", async function () {
    var root = tempRoot();
    var h = watchReal(root);
    try {
        await wait(50);
        for (var i = 0; i < 50; i++) { fs.writeFileSync(path.join(root, "f" + i + ".wav"), "x" + i); }
        await wait(DEBOUNCE * 4);
        assert.equal(h.events.dirty, 1);
    } finally {
        h.watcher.close();
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test("writes inside Premiere's Auto-Save folder, and its own project and preview files, give none", async function () {
    var root = tempRoot();
    var h = watchReal(root);
    try {
        await wait(50);
        var autoSave = path.join(root, "Adobe Premiere Pro Auto-Save");
        fs.mkdirSync(autoSave);
        fs.writeFileSync(path.join(autoSave, "edit--12-34-56.prproj"), "x");
        fs.writeFileSync(path.join(autoSave, "edit--12-35-56.mp4"), "x");
        fs.writeFileSync(path.join(root, "edit.prproj"), "x");
        fs.writeFileSync(path.join(root, "voice.wav.cfa"), "x");
        fs.writeFileSync(path.join(root, "voice.pek"), "x");
        await wait(DEBOUNCE * 4);
        assert.equal(h.events.dirty, 0);
    } finally {
        h.watcher.close();
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test("the folder's own ignore rules are honoured too", async function () {
    var root = tempRoot();
    fs.mkdirSync(path.join(root, "_renders"));
    var h = watchReal(root, { ignoreFolders: ["/^_render/"] });
    try {
        await wait(50);
        fs.writeFileSync(path.join(root, "_renders", "out.mp4"), "x");
        await wait(DEBOUNCE * 4);
        assert.equal(h.events.dirty, 0);
    } finally {
        h.watcher.close();
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test("ignoreFilter: folder segments, the last name, and an unknown name", function () {
    var isIgnored = watcherModule.ignoreFilter(configModule.defaults(), ["untitled folder"]);
    assert.equal(isIgnored("Adobe Premiere Pro Auto-Save\\x.prproj"), true);
    assert.equal(isIgnored("Adobe Premiere Pro Auto-Save"), true, "the folder being created");
    assert.equal(isIgnored("shoot/.git/index"), true, "a dot folder");
    assert.equal(isIgnored("Untitled Folder\\a.mp4"), true, "the folder's own rule, any case");
    assert.equal(isIgnored("project.prproj"), true);
    assert.equal(isIgnored("dl\\clip.mp4.crdownload"), true, "a partial download");
    assert.equal(isIgnored("Shoot\\Day 1\\clip.mp4"), false);
    assert.equal(isIgnored("Shoot\\Day 2"), false, "a new folder matters: it may hold media");
    assert.equal(isIgnored("notes.txt"), false, "not media, but cheap to look at: never hide a change");
    assert.equal(isIgnored(null), false, "no name given: assume it matters");
});

/* A fake fs.watch: an emitter the test can make fail. */
function fakeWatch() {
    var made = [];
    function watch(root, options) {
        var emitter = new EventEmitter();
        emitter.root = root;
        emitter.options = options;
        emitter.closed = false;
        emitter.close = function () { emitter.closed = true; };
        made.push(emitter);
        return emitter;
    }
    return { watch: watch, made: made };
}

test("it asks fs.watch for a recursive watch of the folder", function () {
    var fake = fakeWatch();
    var w = watcherModule.createWatcher({
        root: "C:\\media", debounceMs: 10, watch: fake.watch,
        isIgnored: function () { return false; }, onDirty: function () {}, onError: function () {}
    });
    assert.equal(fake.made.length, 1);
    assert.equal(fake.made[0].root, "C:\\media");
    assert.equal(fake.made[0].options.recursive, true);
    w.close();
    assert.equal(fake.made[0].closed, true);
});

test("a watcher error is reported once, and the watcher closes itself", function () {
    var fake = fakeWatch();
    var errors = [];
    watcherModule.createWatcher({
        root: "C:\\media", debounceMs: 10, watch: fake.watch,
        isIgnored: function () { return false; }, onDirty: function () {},
        onError: function (error) { errors.push(error.message); }
    });
    fake.made[0].emit("error", new Error("EPERM"));
    fake.made[0].emit("close");
    assert.deepEqual(errors, ["EPERM"]);
    assert.equal(fake.made[0].closed, true);
});

test("a close nobody asked for counts as an error; a close we asked for does not", function () {
    var fake = fakeWatch();
    var errors = [];
    function make() {
        return watcherModule.createWatcher({
            root: "C:\\media", debounceMs: 10, watch: fake.watch,
            isIgnored: function () { return false; }, onDirty: function () {},
            onError: function (error) { errors.push(error.message); }
        });
    }
    make();
    fake.made[0].emit("close");
    assert.equal(errors.length, 1);

    var mine = make();
    mine.close();
    fake.made[1].emit("close");
    assert.equal(errors.length, 1, "our own close is not news");
});

test("a folder that cannot be watched throws at once, so the caller can fall back to polling", function () {
    assert.throws(function () {
        watcherModule.createWatcher({
            root: path.join(os.tmpdir(), "binsync-no-such-folder-" + Date.now()),
            debounceMs: 10, isIgnored: function () { return false; },
            onDirty: function () {}, onError: function () {}
        });
    });
});

test("a stream of changes that never pauses still reports at least every maxWait", function () {
    var fake = fakeWatch();
    var t = 0;
    var timers = [];
    var dirty = 0;
    watcherModule.createWatcher({
        root: "C:\\media", debounceMs: 100, maxWaitMs: 500, watch: fake.watch,
        now: function () { return t; },
        setTimer: function (fn, ms) { var timer = { fn: fn, at: t + ms }; timers.push(timer); return timer; },
        clearTimer: function (timer) { var i = timers.indexOf(timer); if (i >= 0) { timers.splice(i, 1); } },
        isIgnored: function () { return false; }, onDirty: function () { dirty++; }, onError: function () {}
    });
    function runDue() {
        timers.slice().forEach(function (timer) {
            if (timer.at <= t) { timers.splice(timers.indexOf(timer), 1); timer.fn(); }
        });
    }
    /* A big copy: one change event every 50 ms for 2 s. */
    for (t = 0; t <= 2000; t += 50) { runDue(); fake.made[0].emit("change", "change", "big.mov"); }
    assert.ok(dirty >= 3, "reported while the copy was still running (" + dirty + ")");
    t += 1000;
    runDue();
    assert.ok(dirty >= 4, "and once more after it stopped");
});

test("Premiere's save temp files (project name + a GUID, no extension) give no event", function () {
    /* Seen on 2026-11-27 with Premiere 26.5.1: every save and Auto-Save of bench.prproj writes and
       renames these beside the project, before touching bench.prproj itself. */
    var isIgnored = watcherModule.ignoreFilter(configModule.defaults(), []);
    assert.equal(isIgnored("benchee6d39d5-b65d-43d9-85c9-21cb1a7728b5"), true);
    assert.equal(isIgnored("bench1210315a-d387-46df-b5fe-ee4831a92a6d"), true);
    assert.equal(isIgnored("My Edit 2347e74fc-ac4f-41c3-b439-c09d3c23a7a2"), true);
    assert.equal(isIgnored("clip-ee6d39d5-b65d-43d9-85c9-21cb1a7728b5.mp4"), false, "a media file named with a GUID is still media");
    assert.equal(isIgnored("Day 1"), false);
});
