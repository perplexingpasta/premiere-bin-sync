/*
 * panel-activity - Activity, the settings file and the hidden developer tools (redesign phase 6, L15).
 *
 * Expected text is copied from docs/design/screens.md, section 8, as literals.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");

var panel = require("./helpers/panel");
var boot = panel.boot, whenReady = panel.whenReady, waitFor = panel.waitFor, textOf = panel.textOf, isShown = panel.isShown;

var DEV_BUTTONS = ["btnSelfTest", "btnIndexHost", "btnInUseHost", "btnForget", "btnExportIndex", "btnSpikes", "btnSpikeClean"];

test("the developer buttons are hidden unless dev is on", async function () {
    var app = boot({ files: { "b-rolls/clip.mp4": 50 } });
    try {
        await whenReady(app);
        DEV_BUTTONS.forEach(function (id) {
            assert.ok(app.byId[id], id + " is still in the panel");
            assert.equal(isShown(app.byId[id]), false, id + " is hidden");
        });
    } finally {
        app.stop();
    }
    var dev = boot({ files: { "b-rolls/clip.mp4": 50 }, dev: true });
    try {
        await whenReady(dev);
        DEV_BUTTONS.forEach(function (id) { assert.equal(isShown(dev.byId[id]), true, id + " shows with dev on"); });
    } finally {
        dev.stop();
    }
});

test("with dev on, Self-test runs the escape self-test again", async function () {
    var app = boot({ files: { "b-rolls/clip.mp4": 50 }, dev: true });
    try {
        await whenReady(app);
        var before = panel.logFileText(app).split("Escape self-test:").length;
        app.byId.btnSelfTest.onclick();
        await waitFor("a second self-test line in the log file", function () {
            return panel.logFileText(app).split("Escape self-test:").length > before;
        });
    } finally {
        app.stop();
    }
});

function activityLines(app) { return panel.activityOf(app); }
function openActivity(app) {
    app.byId.btnFooterActivity.onclick();
    assert.equal(isShown(app.byId.activityView), true, "Activity shows");
    assert.equal(isShown(app.byId.mainView), false, "instead of the main view");
}
function oldFile(app, rel) {
    var full = path.join(app.root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, require("./helpers/fixture").fileOf(rel, 10));
    var old = new Date(Date.now() - 60000);
    fs.utimesSync(full, old, old);
}

test("Activity lists what happened, newest first", async function () {
    var app = panel.bootFootage({ "Footage/Day2/a.mov": 10, "Footage/Day2/b.mov": 10, "Footage/c.mov": 10 });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        openActivity(app);
        var texts = activityLines(app).map(function (l) { return l.text; });
        assert.ok(texts.indexOf("Added 2 files to Footage ▸ Day2") >= 0, texts.join(" | "));
        assert.ok(texts.indexOf("Added 1 file to Footage") >= 0, texts.join(" | "));
        assert.ok(texts.indexOf("Made 2 new bins in Footage") >= 0, texts.join(" | "));
        var added = activityLines(app).filter(function (l) { return l.text === "Added 1 file to Footage"; })[0];
        assert.equal(added.dot, "dot green");
        assert.equal(added.when, "just now");

        oldFile(app, "Footage/d.mov");
        app.byId.btnScan.onclick();
        await waitFor("the new file", function () { return app.context.allClips().length === 4; });
        await waitFor("its line on top", function () {
            var top = activityLines(app)[0];
            return top && top.text === "Added 1 file to Footage" && texts.indexOf(top.text) >= 0 &&
                activityLines(app).length === texts.length + 1;
        });

        app.byId.btnActivityBack.onclick();
        assert.equal(isShown(app.byId.activityView), false);
        assert.equal(isShown(app.byId.mainView), true, "Back returns to the main view");
    } finally {
        app.stop();
    }
});

/* Plan phase 6, test 6: words from the code that must never reach Activity. An independent list,
   not taken from the code. */
var INTERNAL = ["ensureBin", "changePath", "removeBin", "refile", "extendSequence", "bigImport", "nodeId", "undefined", "[object"];
function noInternalWords(app) {
    panel.activityTexts(app).forEach(function (text) {
        INTERNAL.forEach(function (word) { assert.equal(text.indexOf(word), -1, "\"" + word + "\" in Activity: " + text); });
    });
}

/* One line, with its dot, once it is in Activity. Every line on screen is checked for internal
   words on the way, so each event row's test checks its own wording too. */
async function lineShows(app, text, dot, poke) {
    await waitFor("the Activity line: " + text, function () {
        if (poke) { poke(); }
        return panel.activityTexts(app).indexOf(text) >= 0;
    });
    noInternalWords(app);
    var found = panel.activityOf(app).filter(function (l) { return l.text === text; })[0];
    if (dot) { assert.equal(found.dot, dot, text); }
    return found;
}
function scan(app) { return function () { app.byId.btnScan.onclick(); }; }
function quietly(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }
async function scanFewTimes(app) {
    for (var i = 0; i < 3; i++) { app.byId.btnScan.onclick(); await quietly(80); }
}
function count(app, text) { return panel.activityTexts(app).filter(function (t) { return t === text; }).length; }

test("Activity: a changed file re-read says Refreshed", async function () {
    var app = panel.bootFootage({ "Footage/a.mov": 10, "Footage/b.mov": 10 });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 2; });
        var full = path.join(app.root, "Footage", "a.mov");
        fs.writeFileSync(full, require("./helpers/fixture").fileOf("a.mov", 30));
        var old = new Date(Date.now() - 30000);
        fs.utimesSync(full, old, old);
        await lineShows(app, "Refreshed 1 clip whose file changed", "dot green", scan(app));
    } finally {
        app.stop();
    }
});

test("Activity: a bin renamed in Premiere is followed", async function () {
    var app = panel.bootWithSfx();
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 2; });
        app.context.binAt("SFX").name = "Sound FX";
        await lineShows(app, "Followed your rename: SFX → Sound FX", "dot green", scan(app));
    } finally {
        app.stop();
    }
});

test("Activity: removals done after a yes", async function () {
    var app = panel.bootFootage({ "Footage/a.mov": 10, "Footage/b.mov": 10, "Footage/keep.mov": 10 });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        fs.unlinkSync(path.join(app.root, "Footage", "a.mov"));
        fs.unlinkSync(path.join(app.root, "Footage", "b.mov"));
        await waitFor("the question", function () {
            app.byId.btnScan.onclick();
            return panel.findButton(app.byId.needsYou, "Remove all 2");
        });
        panel.findButton(app.byId.needsYou, "Remove all 2").onclick();
        await lineShows(app, "Removed 2 items from the project (you said yes)", "dot green");
    } finally {
        app.stop();
    }
});

test("Activity: an item moved to another bin in Premiere, said once", async function () {
    var app = panel.bootFootage({ "Footage/a.mov": 10, "Footage/keep.mov": 10 });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 2; });
        app.context.project.rootItem.createBin("Selects");
        app.context.itemAt("Footage", "a.mov").moveBin(app.context.binAt("Selects"));
        var line = "You moved a.mov to bin \"Selects\". It stays there.";
        await lineShows(app, line, "dot", scan(app));
        await scanFewTimes(app);
        assert.equal(count(app, line), 1, "said once");
    } finally {
        app.stop();
    }
});

test("Activity: a watch folder added and stopped", async function () {
    var app = panel.bootFootage({ "Footage/a.mov": 10, "Footage/Day1/b.mov": 10, "Music/m.wav": 10, "Music/notes.txt": 10 });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 2; });
        app.picker.next = path.join(app.root, "Music");
        app.byId.btnAddFolder.onclick();
        await lineShows(app, "Started watching Music (1 file)", "dot green");

        panel.findButton(app.byId.folders, "Footage").onclick();
        app.byId.btnStopWatching.onclick();
        await lineShows(app, "Stopped watching Footage", "dot");
    } finally {
        app.stop();
    }
});

test("Activity: Pause and Resume, of the mirror and of one folder", async function () {
    var app = panel.bootRunning();
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        app.byId.btnPause.onclick();
        await lineShows(app, "Paused", "dot");
        await waitFor("Resume", function () { return textOf(app.byId.btnPause) === "Resume"; });
        app.byId.btnPause.onclick();
        await lineShows(app, "Resumed", "dot");

        panel.findButton(app.byId.folders, "SFX").onclick();
        app.byId.btnPauseFolder.onclick();
        await lineShows(app, "Paused SFX only", "dot");
        await waitFor("Resume this folder", function () { return textOf(app.byId.btnPauseFolder) === "Resume this folder"; });
        app.byId.btnPauseFolder.onclick();
        await lineShows(app, "Resumed SFX", "dot");
    } finally {
        app.stop();
    }
});

test("Activity: a folder offline, and back", async function () {
    var app = panel.bootRunning();
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        fs.renameSync(path.join(app.root, "Music"), path.join(app.root, "Music-away"));
        await lineShows(app, "Music went offline. Nothing was removed.", "dot amber", scan(app));
        fs.renameSync(path.join(app.root, "Music-away"), path.join(app.root, "Music"));
        await lineShows(app, "Music is back", "dot green", scan(app));
    } finally {
        app.stop();
    }
});

test("Activity: a file renamed by Rename it for me", async function () {
    var JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
    var app = panel.bootFootage({ "Footage/clip.mov": 10, "Footage/logo.png": 10 });
    try {
        fs.writeFileSync(path.join(app.root, "Footage", "logo.png"), JPEG);
        await whenReady(app);
        await waitFor("the logo card", function () {
            app.byId.btnScan.onclick();
            return panel.findButton(app.byId.needsYou, "Rename it for me");
        });
        panel.findButton(app.byId.needsYou, "Rename it for me").onclick();
        await lineShows(app, "Renamed logo.png to logo.jpg", "dot green");
    } finally {
        app.stop();
    }
});

test("Activity: a file given up on, said once", async function () {
    var app = panel.bootFootage({ "Footage/clip.mov": 10, "Footage/drone.mov": 10 });
    try {
        /* Premiere never makes an item for drone.mov. */
        var importFiles = app.context.project.importFiles;
        app.context.project.importFiles = function (paths, a, b, c) {
            return importFiles.call(this, paths.filter(function (p) { return !/drone\.mov$/.test(p); }), a, b, c);
        };
        await whenReady(app);
        var line = "Couldn't import drone.mov after 3 tries";
        await lineShows(app, line, "dot red", scan(app));
        await scanFewTimes(app);
        assert.equal(count(app, line), 1, "said once");
    } finally {
        app.stop();
    }
});

test("Activity: an error while checking, said once", async function () {
    var app = panel.bootRunning();
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        var cep = app.window.__adobe_cep__;
        var real = cep.evalScript;
        cep.evalScript = function (script, callback) {
            if (String(script).indexOf("$._BSN_.index()") === 0) { callback("EvalScript error."); return; }
            real(script, callback);
        };
        var line = "Couldn't check the project: ExtendScript threw: $._BSN_.index()";
        await lineShows(app, line, "dot red", scan(app));
        await scanFewTimes(app);
        assert.equal(count(app, line), 1, "said once");
        cep.evalScript = real;
    } finally {
        app.stop();
    }
});

test("Activity: a settings file value ignored", async function () {
    var app = boot({
        files: { "b-rolls/clip.mp4": 50 },
        before: function (env) {
            fs.writeFileSync(path.join(env.stateDir, "settings.json"), JSON.stringify({ colour: "red", settleMs: "soon" }));
        }
    });
    try {
        await whenReady(app);
        await lineShows(app, "Ignored \"colour\" in settings.json: not a setting Bin Sync knows", "dot amber");
        await lineShows(app, "Ignored \"settleMs\" in settings.json: it must be a number", "dot amber");
    } finally {
        app.stop();
    }
});

test("timings, the project index and start-up lines never reach Activity", async function () {
    var app = panel.bootFootage({ "Footage/a.mov": 10 }, { dev: true });
    try {
        await waitFor("the file to arrive", function () { return app.context.allClips().length === 1; });
        app.byId.btnIndexHost.onclick();
        app.byId.btnSelfTest.onclick();
        await waitFor("the index line in the log file", function () { return /Index: /.test(panel.logFileText(app)); });
        var texts = panel.activityTexts(app);
        assert.ok(texts.length > 0, "Activity is not empty");
        texts.forEach(function (t) {
            assert.ok(!/\bms\b|Index:|bin: |Escape self-test|Bridge ready|Host layer|Panel:|Extension path|Ready\.|Watch folder for|Mirroring this project/.test(t),
                "not for Activity: " + t);
        });
    } finally {
        app.stop();
    }
});

test("Activity keeps the last 200 lines; the log file keeps every line", async function () {
    var app = panel.bootRunning();
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        /* 211 presses: Paused, Resumed, Paused, ... ending Paused. */
        for (var i = 0; i < 211; i++) { app.byId.btnPause.onclick(); }
        var lines = panel.activityTexts(app);
        assert.equal(lines.length, 200, "Activity keeps the last 200");
        assert.equal(lines[0], "Paused", "newest first");

        var text = panel.logFileText(app);
        var pauses = text.split("\n").filter(function (l) { return / Paused\r?$| Resumed\r?$/.test(l); });
        assert.equal(pauses.length, 211, "the log file keeps every line");
        /* Lines logged before startup knew where the log goes are in it too, each timestamped. */
        assert.ok(text.indexOf("Bridge ready") >= 0 && text.indexOf("Escape self-test") >= 0);
        assert.match(text.split("\n")[0], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /, "each line is timestamped");
    } finally {
        app.stop();
    }
});

test("no Activity line shows an internal word", async function () {
    var app = panel.bootFootage({ "Footage/Day1/a.mov": 10, "Footage/b.mov": 10, "Footage/keep.mov": 10 });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        app.context.binAt("Footage/Day1").name = "Day One";
        fs.unlinkSync(path.join(app.root, "Footage", "b.mov"));
        await waitFor("the question", function () {
            app.byId.btnScan.onclick();
            return panel.findButton(app.byId.needsYou, "Remove it");
        });
        panel.findButton(app.byId.needsYou, "Remove it").onclick();
        await lineShows(app, "Removed 1 item from the project (you said yes)", "dot green");
        app.byId.btnPause.onclick();
        await lineShows(app, "Paused", "dot");
        assert.ok(panel.activityTexts(app).length >= 6, panel.activityTexts(app).join(" | "));
        noInternalWords(app);
    } finally {
        app.stop();
    }
});

test("Preview changes adds one Activity line saying what the mirror would do, and changes nothing", async function () {
    var app = panel.bootFootage({ "Footage/a.mov": 10 });
    try {
        await waitFor("the file to arrive", function () { return app.context.allClips().length === 1; });
        app.byId.btnPause.onclick();
        await waitFor("Resume", function () { return textOf(app.byId.btnPause) === "Resume"; });
        oldFile(app, "Footage/Day3/b.mov");
        oldFile(app, "Footage/Day3/c.mov");
        var before = panel.activityTexts(app).length;

        app.byId.btnPreview.onclick();
        var line = "Preview: would add 2 files and make 1 bin. Nothing was changed.";
        await lineShows(app, line, "dot");
        assert.equal(panel.activityTexts(app).length, before + 1, "one line: " + panel.activityTexts(app).join(" | "));
        assert.equal(app.context.allClips().length, 1, "nothing was imported");
        assert.equal(app.context.binAt("Footage/Day3"), null, "no bin was made");
    } finally {
        app.stop();
    }
});

/* The system edge (plan section 2): what the panel asked Windows to run, instead of running it. */
function fakeWindows() {
    var calls = [];
    return {
        calls: calls,
        child_process: {
            spawn: function (command, args, options) {
                var call = { command: command, args: args, options: options, stdin: "" };
                calls.push(call);
                return { unref: function () {}, on: function () { return this; }, stdin: { end: function (data) { call.stdin = data; } } };
            }
        }
    };
}
function todaysLog(app) {
    var d = new Date();
    function p(n) { return (n < 10 ? "0" : "") + n; }
    return path.join(app.stateDir, "logs", "panel-" + d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + ".log");
}

test("Open log file opens today's log", async function () {
    var windows = fakeWindows();
    var app = panel.bootFootage({ "Footage/a.mov": 10 }, { fakes: { child_process: windows.child_process } });
    try {
        await whenReady(app);
        openActivity(app);
        panel.findButton(app.byId.activityView, "Open log file").onclick();
        assert.equal(windows.calls.length, 1);
        assert.equal(windows.calls[0].command, "explorer.exe");
        assert.deepEqual(windows.calls[0].args, [todaysLog(app)]);
    } finally {
        app.stop();
    }
});

test("Copy details for a bug report copies the panel version, Premiere's version and the last 50 lines", async function () {
    var windows = fakeWindows();
    var app = panel.bootFootage({ "Footage/a.mov": 10 }, { fakes: { child_process: windows.child_process } });
    try {
        await waitFor("the file to arrive", function () { return app.context.allClips().length === 1; });
        for (var i = 0; i < 60; i++) { app.byId.btnPause.onclick(); }
        openActivity(app);
        var logLines = fs.readFileSync(todaysLog(app), "utf8").split("\n").filter(function (l) { return l.length > 0; });
        assert.ok(logLines.length > 50, "more than 50 lines in the log");

        panel.findButton(app.byId.activityView, "Copy details for a bug report").onclick();
        await waitFor("the clipboard to be written", function () { return windows.calls.length === 1; });
        assert.equal(windows.calls[0].command, "clip.exe");
        var bytes = windows.calls[0].stdin;
        assert.deepEqual([bytes[0], bytes[1]], [0xff, 0xfe], "UTF-16 with a byte order mark, as clip.exe reads it");
        var version = /ExtensionBundleVersion="([^"]+)"/.exec(fs.readFileSync(path.join(panel.EXTENSION, "CSXS", "manifest.xml"), "utf8"))[1];
        assert.equal(bytes.slice(2).toString("utf16le"),
            ["Bin Sync " + version + ", Premiere 26.5.1"].concat(logLines.slice(-50)).join("\r\n"));
    } finally {
        app.stop();
    }
});

test("the ⋯ menu's Activity opens the Activity view too", async function () {
    var app = panel.bootFootage({ "Footage/a.mov": 10 });
    try {
        await whenReady(app);
        app.byId.btnMore.onclick();
        app.byId.btnActivity.onclick();
        assert.equal(isShown(app.byId.activityView), true);
        assert.equal(isShown(app.byId.mainView), false);
    } finally {
        app.stop();
    }
});
