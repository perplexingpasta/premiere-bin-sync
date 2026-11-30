/*
 * panel-status - the top of the panel: one sentence that says what is going on (redesign phase 1;
 * rewritten for the simple redesign's approved screens in phase 7).
 *
 * Expected text is copied from docs/design/screens.md, sections 1, 2, 3 and 8, as literals.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var os = require("os");
var path = require("path");

var watchconfig = require("../extension/engine/watchconfig");
var panel = require("./helpers/panel");
var bootRunning = panel.bootRunning;
var boot = panel.boot, waitFor = panel.waitFor, textOf = panel.textOf, findButton = panel.findButton, isShown = panel.isShown;

function line(app) { return textOf(app.byId.statusLine); }
function detail(app) { return textOf(app.byId.statusDetail); }

/* A saved project in a folder of its own, with no sidecar: nothing is watched. */
function bootLone(files) {
    var lone = fs.mkdtempSync(path.join(os.tmpdir(), "binsync-status-"));
    var app = boot({ files: files || { "a.wav": 10 }, projectPath: path.join(lone, "Lone.prproj"), legacyRoot: path.join(lone, "x") });
    var stop = app.stop;
    app.stop = function () { stop(); try { fs.rmSync(lone, { recursive: true, force: true }); } catch (e) { /* temp */ } };
    return app;
}

/* Rewrites "a project with no watch folders says Not set up" (plan phase 2, test 10): a saved project
   with no sidecar is never Not set up any more. It mirrors its home folder (ADR 0009). */
test("a saved project with no sidecar is not \"Not set up\": it mirrors its home folder at once", async function () {
    var app = bootLone();
    try {
        fs.writeFileSync(path.join(path.dirname(app.projectPath), "a.wav"), require("./helpers/fixture").fileOf("a.wav", 10));
        await waitFor("the status line", function () { return line(app) === "All synced"; }, 8000);
        assert.ok(app.context.itemAt("", "a.wav"), "the home folder's file came in");
        assert.ok(isShown(app.byId.binsCard), "the bin tree shows, not a setup guide");
        assert.equal(fs.existsSync(watchconfig.sidecarPath(app.projectPath)), false, "no sidecar written");
    } finally {
        app.stop();
    }
});

/* Rewrites "an unsaved project disables the folder section and says why"; phase 7: screens.md
   section 8 (the drop zone and Choose a folder… are gone). */
test("an unsaved project says \"Save your project to start\", shows the dashed box, and + Add folder is off", async function () {
    var app = boot({ files: { "a.wav": 10 }, projectPath: "" });
    try {
        await waitFor("the status line", function () { return line(app) === "Save your project to start"; });
        assert.equal(detail(app), "Bin Sync copies the folder your project is saved in, so save it once (Ctrl + S).");
        assert.equal(app.byId.statusDot.className, "dot");
        assert.ok(isShown(app.byId.unsavedBox), "the dashed box is shown");
        assert.equal(textOf(app.byId.unsavedBox), "Your bins show up here once the project is saved. This panel updates by itself.");
        assert.equal(isShown(app.byId.binsCard), false, "no bin tree");
        assert.equal(isShown(app.byId.btnPause), false, "no Pause");
        assert.equal(app.byId.btnAddFolder.disabled, true);
        assert.equal(textOf(app.byId.projectName), "Untitled");
    } finally {
        app.stop();
    }
});

test("a running mirror with nothing to do says \"All synced\" with its file count", async function () {
    var app = bootRunning();
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        await waitFor("the status line", function () { return line(app) === "All synced"; });
        /* screens.md section 1: "110 files · last change 2 min ago". The files came in a moment ago,
           and under a minute it says "just now" (user, 2026-11-28). */
        assert.equal(detail(app), "3 files · last change just now");
        assert.equal(app.byId.statusDot.className, "dot green");
        assert.equal(textOf(app.byId.projectName), "Edit.prproj");
    } finally {
        app.stop();
    }
});

/* The times past "just now" (user, 2026-11-28): "5 min ago", then "today 10:42", then "27 Nov 10:42". */
test("the last change grows older: 5 min ago, then today 09:00, then 28 Nov 09:00", async function () {
    var clock = { now: new Date(2030, 10, 28, 9, 0, 0).getTime() };
    var app = bootRunning({ clock: clock });
    function check() { app.byId.btnScan.onclick(); }
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        /* Their type colours are set on the next check (phase 5), which is a change too. */
        await waitFor("their type colours", function () {
            check();
            return app.context.allClips().every(function (c) { return c.getColorLabel() !== 0; });
        });
        await waitFor("just now", function () { return detail(app) === "3 files · last change just now"; });

        clock.now += 5 * 60000;
        await waitFor("5 min ago", function () { check(); return detail(app) === "3 files · last change 5 min ago"; });

        clock.now = new Date(2030, 10, 28, 10, 30, 0).getTime();
        await waitFor("today", function () { check(); return detail(app) === "3 files · last change today 09:00"; });

        clock.now = new Date(2030, 10, 29, 8, 0, 0).getTime();
        await waitFor("yesterday's date", function () { check(); return detail(app) === "3 files · last change 28 Nov 09:00"; });
        assert.equal(line(app), "All synced");
    } finally {
        app.stop();
    }
});

/* Every sentence the status line is set to, in order: some last only for one chunk of imports. */
function recordLines(app) {
    var seen = [];
    var node = app.byId.statusLine;
    var real = Object.getOwnPropertyDescriptor(node, "textContent");
    Object.defineProperty(node, "textContent", {
        get: function () { return real.get.call(node); },
        set: function (next) { real.set.call(node, next); seen.push(String(next)); }
    });
    return seen;
}

function newFile(app, rel) {
    var fixture = require("./helpers/fixture");
    var full = path.join(app.root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, fixture.fileOf(rel, 10));
    var old = new Date(Date.now() - 60000);
    fs.utimesSync(full, old, old);
}

test("while files are being added the status says \"Adding N files…\"", async function () {
    var app = bootRunning();
    var seen = recordLines(app);
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        await waitFor("the status line", function () { return line(app) === "All synced"; });
        assert.ok(seen.indexOf("Adding 3 files…") >= 0, "said while they went in: " + JSON.stringify(seen));
        assert.equal(app.byId.statusDot.className, "dot green");

        seen.length = 0;
        var dots = [];
        var dot = app.byId.statusDot;
        var cls = dot.className;
        Object.defineProperty(dot, "className", { get: function () { return cls; }, set: function (v) { cls = v; dots.push(v); } });
        newFile(app, "SFX/c.wav");
        await waitFor("the new file", function () {
            app.byId.btnScan.onclick();
            return app.context.itemAt("SFX", "c.wav");
        });
        await waitFor("the status line", function () { return line(app) === "All synced"; });
        assert.ok(seen.indexOf("Adding 1 file…") >= 0, "one file is one file: " + JSON.stringify(seen));
        assert.ok(dots.indexOf("dot blue pulse") >= 0, "working is blue, pulsing: " + JSON.stringify(dots));
    } finally {
        app.stop();
    }
});

/* The panel checks within a second of any file change, and the status area is read aloud
   (aria-live): a flicker, or even the same words written again, would be announced every time. */
test("a check with nothing to do never changes the status line", async function () {
    var app = bootRunning();
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        await waitFor("the status line", function () { return line(app) === "All synced"; });
        await new Promise(function (resolve) { setTimeout(resolve, 100); });
        var seen = recordLines(app);
        for (var i = 0; i < 3; i++) {
            app.byId.btnScan.onclick();
            await new Promise(function (resolve) { setTimeout(resolve, 80); });
        }
        assert.equal(app.context.allClips().length, 3, "nothing to do");
        assert.deepEqual(seen, [], "the status line was not touched");
        assert.equal(line(app), "All synced");
    } finally {
        app.stop();
    }
});

/* Rewrites the "offline: <folder>" part of "a sidecar with two folders mirrors both; one going
   offline leaves the other working" (that test still checks the log and the other folder). Phase 7:
   screens.md section 3 keeps the green dot and puts the note in amber under the detail. */
test("an offline folder is named in an amber note that says nothing is removed, and its row says offline", async function () {
    var app = bootRunning();
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        await waitFor("the status line", function () { return line(app) === "All synced"; });
        assert.equal(isShown(app.byId.statusNote), false, "no note while everything is readable");

        fs.renameSync(path.join(app.root, "Music"), path.join(app.root, "Music-away"));
        await waitFor("the offline note", function () {
            app.byId.btnScan.onclick();
            return isShown(app.byId.statusNote);
        });
        assert.equal(textOf(app.byId.statusNote), "Music is offline. Nothing is removed meanwhile.");
        assert.equal(app.byId.statusDot.className, "dot green");
        assert.equal(panel.rowNamed(app, "Music").text, "Music added offline · 1 file kept");
        assert.equal(line(app), "All synced");
        assert.equal(detail(app), "3 files · last change just now", "its files are kept, and still counted");
        assert.equal(app.context.allClips().length, 3, "nothing was removed");

        fs.renameSync(path.join(app.root, "Music-away"), path.join(app.root, "Music"));
        await waitFor("the note to go", function () {
            app.byId.btnScan.onclick();
            return !isShown(app.byId.statusNote);
        });
        assert.equal(app.byId.statusDot.className, "dot green");
    } finally {
        app.stop();
    }
});

/* Phase 7: the reason is a problem (screens.md "Status lines not drawn as their own screen"), and
   the problems line is red. */
test("a loop error turns the status red, and the reason is a red problems line", async function () {
    var app = bootRunning();
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        await waitFor("the status line", function () { return line(app) === "All synced"; });

        /* What CEP hands back when the script in Premiere throws. */
        var cep = app.window.__adobe_cep__;
        var real = cep.evalScript;
        cep.evalScript = function (script, callback) {
            if (String(script).indexOf("$._BSN_.index()") === 0) { callback("EvalScript error."); return; }
            real(script, callback);
        };
        await waitFor("the error", function () {
            app.byId.btnScan.onclick();
            return line(app) === "Something went wrong while checking";
        });
        assert.equal(detail(app), "");
        assert.equal(app.byId.statusDot.className, "dot red");
        assert.equal(panel.problemsLine(app), "Couldn't check the project ›");
        assert.equal(app.byId.btnProblems.className, "probline bad");
        assert.equal(textOf(app.byId.problemsList), "Couldn't check the project: ExtendScript threw: $._BSN_.index() just now Try again Copy details");

        cep.evalScript = real;
        await waitFor("the next good check to clear it", function () {
            app.byId.btnScan.onclick();
            return line(app) === "All synced";
        });
        assert.equal(app.byId.statusDot.className, "dot green");
    } finally {
        app.stop();
    }
});

function allButtons(app) {
    var top = app.byId.status;
    while (top.parentNode) { top = top.parentNode; }
    var out = [];
    (function walk(node) {
        if (node.tagName === "BUTTON") { out.push(node); }
        panel.kidsOf(node).forEach(walk);
    })(top);
    return out;
}

/* Today every check clears and rebuilds every list, so a keyboard user loses their place and typing
   is cut off. */
/* The open-editor half moved to panel-folders.test.js, "unsaved changes in the settings view survive a check" (phase 5). */
test("after a check with no changes, the panel's buttons are the same ones as before", async function () {
    var app = bootRunning();
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        /* A problem on screen: a file that is nothing Premiere can open (removals no longer ask,
           ADR 0007; a mismatched file with a fix is renamed by itself, ADR 0008). */
        fs.writeFileSync(path.join(app.root, "SFX", "broken.wav"), "<html><body>403 Forbidden</body></html>");
        await waitFor("the problem", function () {
            app.byId.btnScan.onclick();
            return findButton(app.byId.problemsList, "Hide");
        });

        await new Promise(function (resolve) { setTimeout(resolve, 100); });
        var before = allButtons(app);
        for (var i = 0; i < 3; i++) {
            app.byId.btnScan.onclick();
            await new Promise(function (resolve) { setTimeout(resolve, 80); });
        }
        var after = allButtons(app);
        assert.equal(after.length, before.length, "the same number of buttons");
        after.forEach(function (b, at) { assert.ok(b === before[at], "button " + JSON.stringify(b.textContent) + " was rebuilt"); });
    } finally {
        app.stop();
    }
});
