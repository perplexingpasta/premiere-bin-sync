/*
 * panel-status - the top of the panel: one sentence that says what is going on (redesign phase 1).
 *
 * Expected text is copied from docs/design/screens.md, sections 1, 2 and 3, as literals.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var os = require("os");
var path = require("path");

var watchconfig = require("../extension/engine/watchconfig");
var panel = require("./helpers/panel");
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

test("a project with no watch folders says \"Not set up\" and offers \"Choose a folder…\" and \"Watch this project's folder\"", async function () {
    var app = bootLone();
    try {
        await waitFor("the status line", function () { return line(app) === "Not set up"; });
        assert.equal(detail(app), "This project isn't watching any folders yet.");
        assert.ok(isShown(app.byId.notSetUp), "the guide is shown");
        assert.equal(isShown(app.byId.foldersCard), false, "no empty folder list");

        var choose = findButton(app.byId.notSetUp, "Choose a folder…");
        var watchOwn = findButton(app.byId.notSetUp, "Watch this project's folder");
        assert.ok(choose, "Choose a folder… is offered");
        assert.ok(watchOwn, "Watch this project's folder is offered");
        await waitFor("the buttons to switch on", function () { return !choose.disabled && !watchOwn.disabled; });

        app.picker.next = app.root;
        choose.onclick();
        await waitFor("the chosen folder in the sidecar", function () {
            var file = watchconfig.sidecarPath(app.projectPath);
            return fs.existsSync(file) && JSON.parse(fs.readFileSync(file, "utf8")).folders.length === 1;
        });
    } finally {
        app.stop();
    }
});

/* Rewrites "an unsaved project disables the folder section and says why". */
test("an unsaved project says \"Save your project to start\" and its drop zone is switched off", async function () {
    var app = boot({ files: { "a.wav": 10 }, projectPath: "" });
    try {
        await waitFor("the status line", function () { return line(app) === "Save your project to start"; });
        assert.equal(detail(app), "Bin Sync keeps its settings in a small file next to your project, " +
                                  "so the project needs to be saved once.");
        assert.equal(textOf(app.byId.statusHint), "Press Ctrl + S in Premiere. This panel updates by itself.");
        assert.ok(isShown(app.byId.statusHint));

        assert.ok(isShown(app.byId.notSetUp), "the drop zone is shown");
        assert.ok(/Available once the project is saved\./.test(textOf(app.byId.notSetUp)), textOf(app.byId.notSetUp));
        var choose = findButton(app.byId.notSetUp, "Choose a folder…");
        assert.ok(choose && isShown(choose), "Choose a folder… is shown");
        assert.equal(choose.disabled, true, "and switched off");
        assert.equal(isShown(app.byId.btnWatchProjectFolder), false, "a project with no folder of its own offers no folder of its own");
        assert.equal(app.byId.btnAddFolder.disabled, true);
        assert.equal(textOf(app.byId.footerProject), "Project: Untitled");
    } finally {
        app.stop();
    }
});

/* A project the mirror has run on before (so it starts by itself), watching SFX (2 files) and
   Music (1 file). Always stopped before cleanup: a running mirror keeps node alive. */
function bootRunning(extra) {
    var folders = require("./helpers/folders");
    var memory = require("../extension/engine/memory");
    var elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "binsync-status-"));
    var opts = {
        files: { "SFX/a.wav": 10, "SFX/Hits/b.wav": 10, "Music/m.wav": 10 },
        projectPath: path.join(elsewhere, "Edit.prproj"),
        legacyRoot: path.join(elsewhere, "not-ads"),
        sidecar: function (root) {
            var doc = watchconfig.emptyDoc();
            doc.folders.push(folders.entry(path.join(root, "SFX"), { target: { kind: "wrapper", binName: "SFX" }, looseFilesBin: null }, "f-sfx001"));
            doc.folders.push(folders.entry(path.join(root, "Music"), { target: { kind: "wrapper", binName: "Music" }, looseFilesBin: null }, "f-mus001"));
            return doc;
        },
        before: function (env) {
            var m = memory.emptyMemory(env.projectPath);
            m.lastStartedAt = Date.now() - 86400000;
            memory.save(env.stateDir, m);
        }
    };
    Object.keys(extra || {}).forEach(function (k) { opts[k] = extra[k]; });
    var app = boot(opts);
    var stop = app.stop;
    app.stop = function () {
        if (!app.byId.btnStop.disabled) { app.byId.btnStop.onclick(); }
        stop();
        try { fs.rmSync(elsewhere, { recursive: true, force: true }); } catch (e) { /* temp */ }
    };
    return app;
}

test("a running mirror with nothing to do says \"Up to date\" with its file and folder counts", async function () {
    var app = bootRunning();
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        await waitFor("the status line", function () { return line(app) === "Up to date"; });
        assert.equal(detail(app), "3 files from 2 folders");
        assert.equal(app.byId.statusDot.className, "dot green");
        assert.equal(textOf(app.byId.footerProject), "Project: Edit.prproj");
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
        await waitFor("the status line", function () { return line(app) === "Up to date"; });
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
        await waitFor("the status line", function () { return line(app) === "Up to date"; });
        assert.ok(seen.indexOf("Adding 1 file…") >= 0, "one file is one file: " + JSON.stringify(seen));
        assert.ok(dots.indexOf("dot blue") >= 0, "working is blue: " + JSON.stringify(dots));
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
        await waitFor("the status line", function () { return line(app) === "Up to date"; });
        await new Promise(function (resolve) { setTimeout(resolve, 100); });
        var seen = recordLines(app);
        for (var i = 0; i < 3; i++) {
            app.byId.btnScan.onclick();
            await new Promise(function (resolve) { setTimeout(resolve, 80); });
        }
        assert.equal(app.context.allClips().length, 3, "nothing to do");
        assert.deepEqual(seen, [], "the status line was not touched");
        assert.equal(line(app), "Up to date");
    } finally {
        app.stop();
    }
});

/* Rewrites the "offline: <folder>" part of "a sidecar with two folders mirrors both; one going
   offline leaves the other working" (that test still checks the log and the other folder). */
test("an offline folder turns the status amber, names the folder, and says nothing was removed", async function () {
    var app = bootRunning();
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        await waitFor("the status line", function () { return line(app) === "Up to date"; });
        assert.equal(isShown(app.byId.statusNote), false, "no note while everything is readable");

        fs.renameSync(path.join(app.root, "Music"), path.join(app.root, "Music-away"));
        await waitFor("the offline note", function () {
            app.byId.btnScan.onclick();
            return isShown(app.byId.statusNote);
        });
        assert.equal(textOf(app.byId.statusNote),
            "Music is offline. It will carry on when the drive is back. Nothing is removed meanwhile.");
        assert.equal(app.byId.statusDot.className, "dot amber");
        assert.equal(line(app), "Up to date");
        assert.equal(detail(app), "3 files from 2 folders", "its files are kept, and still counted");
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

test("a loop error turns the status red with the reason", async function () {
    var app = bootRunning();
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        await waitFor("the status line", function () { return line(app) === "Up to date"; });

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
        assert.equal(detail(app), "ExtendScript threw: $._BSN_.index(). Bin Sync tries again on the next check.");
        assert.equal(app.byId.statusDot.className, "dot red");

        cep.evalScript = real;
        await waitFor("the next good check to clear it", function () {
            app.byId.btnScan.onclick();
            return line(app) === "Up to date";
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
        if (node.tagName === "button") { out.push(node); }
        (node.children || []).forEach(walk);
    })(top);
    return out;
}

function fieldNamed(node, name) {
    if (node.name === name) { return node; }
    var children = node.children || [];
    for (var i = 0; i < children.length; i++) {
        var found = fieldNamed(children[i], name);
        if (found) { return found; }
    }
    return null;
}

/* Today every check clears and rebuilds every list, so a keyboard user loses their place and typing
   is cut off. */
test("after a check with no changes, the panel's buttons are the same ones as before, and an open folder editor stays open with what was typed", async function () {
    var app = bootRunning();
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        fs.unlinkSync(path.join(app.root, "SFX", "a.wav"));
        await waitFor("the removal question", function () {
            app.byId.btnScan.onclick();
            return findButton(app.byId.approvals, "Remove from project");
        });
        var row = null;
        (function walk(node) {
            if (node.folderId === "f-sfx001") { row = node; }
            (node.children || []).forEach(walk);
        })(app.byId.folders);
        row.onclick();
        var typed = fieldNamed(app.byId.folders, "targetBin");
        assert.ok(typed, "the editor is open");
        typed.value = "Sound FX half-typ";               /* typed, not yet committed */

        await new Promise(function (resolve) { setTimeout(resolve, 100); });
        var before = allButtons(app);
        for (var i = 0; i < 3; i++) {
            app.byId.btnScan.onclick();
            await new Promise(function (resolve) { setTimeout(resolve, 80); });
        }
        var after = allButtons(app);
        assert.equal(after.length, before.length, "the same number of buttons");
        after.forEach(function (b, at) { assert.ok(b === before[at], "button " + JSON.stringify(b.textContent) + " was rebuilt"); });
        assert.ok(fieldNamed(app.byId.folders, "targetBin") === typed, "the editor is still open");
        assert.equal(typed.value, "Sound FX half-typ", "with what was typed");
    } finally {
        app.stop();
    }
});
