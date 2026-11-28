/*
 * panel-bigimport - a newly added folder with more than 200 files asks once before importing
 * (redesign phase 2, L5, ADR 0005).
 *
 * Expected text is copied from docs/design/screens.md, section 4, as literals. The second line for
 * settings the screen does not show was approved by the user on 2026-11-28.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var os = require("os");
var path = require("path");

var panel = require("./helpers/panel");
var boot = panel.boot, waitFor = panel.waitFor, textOf = panel.textOf, findButton = panel.findButton;

function quietly(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

/* A saved project with no watch folders, next to a folder "Shoot" of n files in CamA, CamB, Audio. */
function bootWithShoot(n, more) {
    var files = {};
    var dirs = ["CamA", "CamB", "Audio"];
    for (var i = 0; i < n; i++) { files["Shoot/" + dirs[i % 3] + "/clip" + String(1000 + i) + ".mov"] = 10; }
    Object.keys((more && more.files) || {}).forEach(function (rel) { files[rel] = more.files[rel]; });
    var lone = fs.mkdtempSync(path.join(os.tmpdir(), "binsync-big-"));
    var app = boot({ files: files, projectPath: path.join(lone, "Edit.prproj"), legacyRoot: path.join(lone, "x"),
                     safetyScanMs: more && more.safetyScanMs });
    var stop = app.stop;
    app.stop = function () { stop(); try { fs.rmSync(lone, { recursive: true, force: true }); } catch (e) { /* temp */ } };
    return app;
}

async function addShoot(app) {
    await waitFor("Choose a folder… to switch on", function () { return app.byId.btnChooseFolder.disabled === false; });
    app.picker.next = path.join(app.root, "Shoot");
    app.byId.btnChooseFolder.onclick();
    await waitFor("the question", function () { return /Import 201 files from Shoot\?/.test(textOf(app.byId.approvals)); });
}

test("a new folder of 201 files says \"Import 201 files from <folder>?\" and imports nothing until Import is pressed", async function () {
    var app = bootWithShoot(201);
    try {
        await addShoot(app);
        var card = textOf(app.byId.approvals);
        assert.ok(card.indexOf("They'll go into a new bin \"Shoot\", with its 3 subfolders kept as bins inside it.") >= 0, card);
        assert.ok(card.indexOf("Shoot ▸ Audio ▸ clip1002.mov") >= 0, "an example placement: " + card);
        assert.ok(card.indexOf("Shoot ▸ CamA ▸ clip1000.mov") >= 0, card);
        assert.ok(card.indexOf("Shoot ▸ CamB ▸ clip1001.mov") >= 0, card);
        var importBtn = findButton(app.byId.approvals, "Import");
        assert.ok(importBtn, "Import is offered");
        assert.equal(importBtn.className.split(" ").indexOf("primary") >= 0, true, "Import is the primary button");
        assert.ok(findButton(app.byId.approvals, "Change settings first"), "Change settings first is offered");

        await quietly(3500);                 /* past one full check (3 s here) */
        assert.equal(app.context.allClips().length, 0, "nothing imported before the answer");
        assert.equal(app.context.allBins ? app.context.allBins().length : 0, 0, "and no bins made");

        importBtn.onclick();
        /* The tests import 20 files a round, 3 s apart: the first round shows the import is under way. */
        await waitFor("the import to start", function () { return app.context.allClips().length >= 20; }, 10000);
        assert.ok(app.context.itemAt("Shoot/Audio", "clip1002.mov"), "in the bins the settings say");
    } finally {
        app.stop();
    }
});

/* Until phase 5 the settings view is the old folder editor: this checks only that it opened. */
function fieldNamed(node, name) {
    if (!node) { return null; }
    if (node.name === name) { return node; }
    var children = node.children || [];
    for (var i = 0; i < children.length; i++) {
        var found = fieldNamed(children[i], name);
        if (found) { return found; }
    }
    return null;
}

test("\"Change settings first\" opens that folder's settings and still imports nothing", async function () {
    var app = bootWithShoot(201);
    try {
        await addShoot(app);
        assert.equal(fieldNamed(app.byId.folders, "subfolders"), null, "the settings are closed");
        findButton(app.byId.approvals, "Change settings first").onclick();
        assert.ok(fieldNamed(app.byId.folders, "subfolders"), "the folder's settings are open");

        await new Promise(function (resolve) { setTimeout(resolve, 3500); });
        assert.equal(app.context.allClips().length, 0, "nothing imported");
        assert.ok(/Import 201 files from Shoot\?/.test(textOf(app.byId.approvals)), "still asked");
    } finally {
        app.stop();
    }
});

/* Found in Premiere (P3): with the mirror already running, a folder added second waited for the
   next full check (every minute), so the question did not show. */
test("a big folder added while the mirror is running asks right away, not at the next full check", async function () {
    var app = bootWithShoot(201, { files: { "Clips/a.mov": 10 }, safetyScanMs: 600000 });
    try {
        await waitFor("Choose a folder… to switch on", function () { return app.byId.btnChooseFolder.disabled === false; });
        app.picker.next = path.join(app.root, "Clips");
        app.byId.btnChooseFolder.onclick();
        await waitFor("the first folder's file", function () { return app.context.allClips().length === 1; });
        app.picker.next = path.join(app.root, "Shoot");
        app.byId.btnChooseFolder.onclick();
        await waitFor("the question", function () { return /Import 201 files from Shoot\?/.test(textOf(app.byId.approvals)); }, 5000);
    } finally {
        app.stop();
    }
});
