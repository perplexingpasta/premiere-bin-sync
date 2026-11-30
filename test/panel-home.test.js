/*
 * panel-home - a saved project with no setup mirrors its home folder (simple redesign phase 2,
 * D2-D6, D16, ADR 0009, seam S1).
 *
 * The project sits in the owner's layout: <Ad>\1 - Project Files\Edit.prproj, beside 0 - Export,
 * 2 - Footages and 4 - Other. `legacyRoot: null` keeps the old ads/ migration out of the way.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");

var panel = require("./helpers/panel");
var boot = panel.boot, waitFor = panel.waitFor;

function sidecarOf(app) { return app.projectPath.replace(/\.prproj$/, ".binsync.json"); }

test("a project in \"1 - Project Files\" mirrors the folder above it: bins at the top, exact names, empty folders too", async function () {
    var app = boot({
        files: { "0 - Export/a.mp4": 20, "2 - Footages/BROLL/b.mov": 20, "._0 - Export": 4 },
        projectIn: "1 - Project Files",
        projectPath: undefined,
        legacyRoot: null,
        before: function (env) { fs.mkdirSync(path.join(env.root, "4 - Other")); }
    });
    try {
        await waitFor("both files to come in", function () { return app.context.allClips().length === 2; }, 8000);
        await waitFor("every bin", function () { return app.context.allBins().length === 5; }, 8000);
        assert.deepEqual(app.context.allBins(),
                         ["0 - Export", "1 - Project Files", "2 - Footages", "2 - Footages/BROLL", "4 - Other"]);
        assert.ok(app.context.itemAt("0 - Export", "a.mp4"), "a.mp4 is in 0 - Export");
        assert.ok(app.context.itemAt("2 - Footages/BROLL", "b.mov"), "b.mov is in 2 - Footages/BROLL");
        assert.equal(fs.existsSync(sidecarOf(app)), false, "no sidecar was written");
        assert.ok(!/need/i.test(panel.statusOf(app)), "no question: " + panel.statusOf(app));
        assert.equal(panel.isShown(app.byId.needsYou), false, "nothing waits for an answer");
    } finally {
        app.stop();
    }
});


test("a loose file in the home folder lands at the top of the project", async function () {
    var app = boot({ files: { "notes.mp3": 20, "2 - Footages/b.mov": 20 }, projectIn: "1 - Project Files", legacyRoot: null });
    try {
        await waitFor("both files to come in", function () { return app.context.allClips().length === 2; }, 8000);
        assert.ok(app.context.itemAt("", "notes.mp3"), "notes.mp3 is at the top of the project");
    } finally {
        app.stop();
    }
});

test("a project saved straight in a folder (no \"Project Files\") mirrors that folder's subfolders", async function () {
    var app = boot({ files: { "Footage/a.mov": 20, "Audio/m.wav": 20 }, legacyRoot: null });
    try {
        assert.equal(path.dirname(app.projectPath), app.root);
        await waitFor("both files to come in", function () { return app.context.allClips().length === 2; }, 8000);
        assert.ok(app.context.itemAt("Footage", "a.mov"), "a.mov is in Footage");
        assert.ok(app.context.itemAt("Audio", "m.wav"), "m.wav is in Audio");
        assert.deepEqual(app.context.allBins(), ["Audio", "Footage"]);
    } finally {
        app.stop();
    }
});

/* ---------- a risky home folder asks once (D6) ---------- */

function question(app) { return panel.isShown(app.byId.needsYou) ? panel.textOf(app.byId.needsYou) : ""; }
function quietly(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

test("a home folder on the Desktop asks \"Copy everything in Desktop into this project?\" and copies nothing until Copy it", async function () {
    var root = require("./helpers/fixture").makeTree({ "Footage/a.mov": 20, "m.wav": 20 });
    var desktop = path.join(root, "Desktop");
    fs.mkdirSync(desktop);
    fs.renameSync(path.join(root, "Footage"), path.join(desktop, "Footage"));
    fs.renameSync(path.join(root, "m.wav"), path.join(desktop, "m.wav"));
    var app = boot({ root: root, projectPath: path.join(desktop, "Ad.prproj"), legacyRoot: null,
                     specialFolders: { Desktop: desktop } });
    try {
        await waitFor("the question", function () { return /Copy everything in Desktop into this project\?/.test(question(app)); }, 5000);
        assert.ok(question(app).indexOf("This project is saved in Desktop, which holds 2 files.") >= 0, question(app));
        await quietly(3500);                 /* past one full check (3 s here) */
        assert.equal(app.context.allClips().length, 0, "nothing copied before the answer");
        assert.equal(app.context.allBins().length, 0, "and no bins made");

        panel.findButton(app.byId.needsYou, "Copy it").onclick();
        await waitFor("both files to come in", function () { return app.context.allClips().length === 2; }, 8000);
        var doc = JSON.parse(fs.readFileSync(path.join(desktop, "Ad.binsync.json"), "utf8"));
        assert.deepEqual(doc.home, { enabled: true, riskyAccepted: "Desktop" });

        var again = await panel.reopen(app);
        app = again;
        await panel.whenReady(again);
        await quietly(500);
        assert.equal(question(again), "", "not asked again");
    } finally {
        app.stop();
    }
});

test("Don't copy switches the home folder off: nothing comes in, and the status says \"Not copying anything\"", async function () {
    var root = require("./helpers/fixture").makeTree({ "Desktop/Footage/a.mov": 20 });
    var desktop = path.join(root, "Desktop");
    var app = boot({ root: root, projectPath: path.join(desktop, "Ad.prproj"), legacyRoot: null,
                     specialFolders: { Desktop: desktop } });
    try {
        await waitFor("the question", function () { return /Copy everything in Desktop/.test(question(app)); }, 5000);
        panel.findButton(app.byId.needsYou, "Don't copy").onclick();
        await panel.waitForStatus(app, function (s) { return s === "Not copying anything"; }, "Not copying anything");
        assert.equal(panel.textOf(app.byId.statusText), "Turn the home folder back on, or add a folder.");
        var doc = JSON.parse(fs.readFileSync(path.join(desktop, "Ad.binsync.json"), "utf8"));
        assert.deepEqual(doc.home, { enabled: false });
        assert.equal(question(app), "", "the question is gone");
        await quietly(3500);
        assert.equal(app.context.allClips().length, 0, "nothing copied");
    } finally {
        app.stop();
    }
});
