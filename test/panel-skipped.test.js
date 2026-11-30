/*
 * panel-skipped - skipped folders and extra folders (simple redesign phase 6, D8, D12-D13, D24, R3,
 * R5, seam S1).
 *
 * The bin tree is drawn in phase 7, so a row's menu (Stop syncing, Turn back on, Remove folder) is
 * pressed here through the handlers panel-host.js gives ui.js, and a row's look is read from the
 * view it hands over. The Activity line comes from the plan's section 3 and screens.md section 12.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");

var panel = require("./helpers/panel");
var fixture = require("./helpers/fixture");
var watchconfig = require("../extension/engine/watchconfig");
var boot = panel.boot, waitFor = panel.waitFor;

function sidecarOf(app) {
    var file = watchconfig.sidecarPath(app.projectPath);
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
}

/* A real-looking media file, a minute old, so it is settled at once. */
function newFile(root, rel) {
    var full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, fixture.fileOf(rel, 10));
    var old = new Date(Date.now() - 60000);
    fs.utimesSync(full, old, old);
}

function quietly(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

/* Run `n` checks, one after another (Check now, then a pause for it to finish). */
async function checks(app, n) {
    for (var i = 0; i < n; i++) {
        app.byId.btnScan.onclick();
        await quietly(250);
    }
}

/* The owner's layout, mirrored and settled: 0 - Export, 2 - Footages (with BROLL), 3 - Assets. */
async function homeLayout(extra) {
    var opts = {
        files: { "0 - Export/a.mp4": 20, "2 - Footages/b.mov": 20, "2 - Footages/BROLL/c.mov": 20, "3 - Assets/d.png": 20 },
        projectIn: "1 - Project Files",
        legacyRoot: null
    };
    Object.keys(extra || {}).forEach(function (k) { opts[k] = extra[k]; });
    var app = boot(opts);
    try {
        await waitFor("the files to come in", function () {
            var m = panel.readMemory(app);
            return app.context.allClips().length === 4 && m && m.folders.home && Object.keys(m.folders.home.files).length === 4;
        }, 8000);
        return app;
    } catch (e) {
        app.stop();
        throw e;
    }
}

/* The home folder's row in the view (phase 7 draws it as the tree's home row). */
function homeRow(app) {
    return app.lastView().folders.list.filter(function (r) { return r.isHome; })[0];
}

test("deleting the bin 0 - Export in Premiere skips that folder: nothing is recreated, 2 - Footages keeps syncing, Activity says so", async function () {
    var app = await homeLayout();
    try {
        app.context.binAt("0 - Export").deleteBin();
        app.byId.btnScan.onclick();
        await waitFor("0 - Export to be skipped", function () {
            var doc = sidecarOf(app);
            return doc && doc.home && JSON.stringify(doc.home.skipped) === "[\"0 - Export\"]";
        });
        assert.equal(sidecarOf(app).home.enabled, true, "the home folder stays on");
        newFile(app.root, "2 - Footages/e.mov");
        await checks(app, 3);
        await waitFor("the new file in 2 - Footages", function () { return app.context.itemAt("2 - Footages", "e.mov"); });
        assert.equal(app.context.allBins().indexOf("0 - Export"), -1, "0 - Export is not made again");
        assert.equal(app.context.itemAt("0 - Export", "a.mp4"), null, "nor is a.mp4 brought back");
        assert.ok(panel.activityTexts(app).indexOf("Stopped syncing 0 - Export (you deleted its bin)") >= 0,
                  panel.activityTexts(app).join(" | "));
        assert.equal(panel.isShown(app.byId.question), false, "no question");
    } finally {
        app.stop();
    }
});

test("deleting the nested bin 2 - Footages/BROLL skips only that path", async function () {
    var app = await homeLayout();
    try {
        app.context.binAt("2 - Footages/BROLL").deleteBin();
        app.byId.btnScan.onclick();
        await waitFor("BROLL to be skipped", function () {
            var doc = sidecarOf(app);
            return doc && doc.home && JSON.stringify(doc.home.skipped) === "[\"2 - Footages/BROLL\"]";
        });
        newFile(app.root, "2 - Footages/BROLL/f.mov");
        newFile(app.root, "2 - Footages/g.mov");
        await checks(app, 3);
        await waitFor("the new file beside BROLL", function () { return app.context.itemAt("2 - Footages", "g.mov"); });
        assert.equal(app.context.allBins().indexOf("2 - Footages/BROLL"), -1, "BROLL is not made again");
        assert.ok(app.context.itemAt("2 - Footages", "b.mov"), "2 - Footages keeps its item");
        assert.ok(panel.activityTexts(app).indexOf("Stopped syncing BROLL (you deleted its bin)") >= 0,
                  panel.activityTexts(app).join(" | "));
    } finally {
        app.stop();
    }
});

test("Turn back on for 0 - Export brings its bin and its file back, with no duplicates", async function () {
    var app = await homeLayout();
    try {
        app.context.binAt("0 - Export").deleteBin();
        app.byId.btnScan.onclick();
        await waitFor("0 - Export to be skipped", function () { var d = sidecarOf(app); return d && d.home && d.home.skipped; });
        await waitFor("three items left", function () { return app.context.allClips().length === 3; });

        app.handlers().onTurnBackOn("home", "0 - Export");
        await waitFor("a.mp4 back in 0 - Export", function () { return app.context.itemAt("0 - Export", "a.mp4"); });
        assert.equal(sidecarOf(app).home.skipped, undefined, "nothing is skipped any more");
        await checks(app, 2);
        assert.equal(app.context.allClips().length, 4, "one item per file");
        assert.equal(app.context.allBins().filter(function (b) { return b === "0 - Export"; }).length, 1, "one bin");
    } finally {
        app.stop();
    }
});

test("Stop syncing on 3 - Assets keeps its item, adds nothing new from it, and its row is skipped", async function () {
    var app = await homeLayout();
    try {
        await app.handlers().onStopSyncing("home", "3 - Assets");
        assert.deepEqual(sidecarOf(app).home.skipped, ["3 - Assets"]);
        newFile(app.root, "3 - Assets/h.png");
        newFile(app.root, "2 - Footages/i.mov");
        await checks(app, 3);
        await waitFor("the other folder's new file", function () { return app.context.itemAt("2 - Footages", "i.mov"); });
        assert.equal(app.context.itemAt("3 - Assets", "h.png"), null, "nothing new from 3 - Assets");
        assert.ok(app.context.itemAt("3 - Assets", "d.png"), "its item stays");
        assert.ok(app.context.allBins().indexOf("3 - Assets") >= 0, "and so does its bin");
        assert.deepEqual(homeRow(app).skipped, ["3 - Assets"], "drawn as skipped (phase 7 greys it)");
    } finally {
        app.stop();
    }
});

test("Stop syncing on the home row turns the home folder off: nothing new comes in, and the status says \"Not copying anything\"", async function () {
    var app = await homeLayout();
    try {
        await app.handlers().onStopSyncing("home");
        assert.equal(sidecarOf(app).home.enabled, false);
        await panel.waitForStatus(app, function (s) { return s === "Not copying anything"; }, "Not copying anything");
        assert.equal(homeRow(app).state, "skipped");
        newFile(app.root, "2 - Footages/j.mov");
        await quietly(3500);                 /* past one full check (3 s here) */
        assert.equal(app.context.itemAt("2 - Footages", "j.mov"), null, "nothing new comes in");
        assert.equal(app.context.allClips().length, 4, "what was copied stays");
    } finally {
        app.stop();
    }
});

/* ---------- extra folders (D8) ---------- */

/* A shared folder outside the project's own: <elsewhere>/Editing Resources with a nested subfolder. */
function editingResources() {
    var elsewhere = fixture.makeTree({ "Editing Resources/LUTs/look.png": 20, "Editing Resources/SFX/Hits/bang.wav": 20 });
    return { root: elsewhere, folder: path.join(elsewhere, "Editing Resources"),
             remove: function () { fixture.remove(elsewhere); } };
}

async function withExtra(app, extra) {
    app.picker.next = extra.folder;
    await app.handlers().onAddFolder();
    await waitFor("the extra folder's files", function () { return app.context.allClips().length === 6; }, 8000);
}

test("+ Add folder adds Editing Resources: one bin named after it, its subfolders nested inside, and a sidecar that keeps the home folder", async function () {
    var extra = editingResources();
    var app = await homeLayout();
    try {
        assert.equal(sidecarOf(app), null, "no sidecar to begin with");
        await withExtra(app, extra);
        assert.ok(app.context.itemAt("Editing Resources/LUTs", "look.png"), "look.png in Editing Resources ▸ LUTs");
        assert.ok(app.context.itemAt("Editing Resources/SFX/Hits", "bang.wav"), "bang.wav in Editing Resources ▸ SFX ▸ Hits");
        var doc = sidecarOf(app);
        assert.deepEqual(doc.home, { enabled: true });
        assert.equal(doc.folders.length, 1);
        assert.deepEqual(doc.folders[0].target, { kind: "wrapper", binName: "Editing Resources" });
        assert.equal(doc.folders[0].subfolders, "nest");
    } finally {
        app.stop();
        extra.remove();
    }
});

test("adding a folder inside the home folder is refused with \"That folder is already part of the home folder\", and nothing is written", async function () {
    var app = await homeLayout();
    try {
        app.picker.next = path.join(app.root, "2 - Footages");
        await app.handlers().onAddFolder();
        assert.equal(app.lastView().folders.note, "That folder is already part of the home folder");
        assert.equal(sidecarOf(app), null, "nothing written");
    } finally {
        app.stop();
    }
});

test("dropping a folder on the panel adds it, the same as + Add folder", async function () {
    var extra = editingResources();
    var app = await homeLayout();
    try {
        var prevented = 0;
        app.window.dispatch("drop", { preventDefault: function () { prevented++; },
                                      dataTransfer: { files: [{ path: extra.folder, name: "Editing Resources" }] } });
        await waitFor("the dropped folder's files", function () { return app.context.allClips().length === 6; }, 8000);
        assert.ok(prevented >= 1, "the drop does not navigate the panel away");
        assert.ok(app.context.itemAt("Editing Resources/SFX/Hits", "bang.wav"));
        assert.deepEqual(sidecarOf(app).folders[0].target, { kind: "wrapper", binName: "Editing Resources" });
    } finally {
        app.stop();
        extra.remove();
    }
});

/* R5: replaces the unwatch flow (Keep everything / Remove N items and N bins / Remove anyway). */
test("Remove folder on Editing Resources takes it out of the sidecar, keeps its items and bins, and asks nothing", async function () {
    var extra = editingResources();
    var app = await homeLayout();
    try {
        await withExtra(app, extra);
        var id = sidecarOf(app).folders[0].id;
        var bins = app.context.allBins();
        await app.handlers().onRemoveFolder(id);
        assert.deepEqual(sidecarOf(app).folders, [], "the entry is gone");
        assert.deepEqual(sidecarOf(app).home, { enabled: true }, "the home folder is untouched");
        await checks(app, 2);
        assert.equal(app.context.allClips().length, 6, "every item stays");
        assert.deepEqual(app.context.allBins(), bins, "every bin stays");
        assert.equal(panel.isShown(app.byId.question), false, "no question");
        var m = panel.readMemory(app);
        assert.equal(m.folders[id], undefined, "its memory block is dropped");
    } finally {
        app.stop();
        extra.remove();
    }
});

test("deleting Editing Resources' own bin in Premiere skips that whole folder, and its row is skipped", async function () {
    var extra = editingResources();
    var app = await homeLayout();
    try {
        await withExtra(app, extra);
        var id = sidecarOf(app).folders[0].id;
        app.context.binAt("Editing Resources").deleteBin();
        app.byId.btnScan.onclick();
        await waitFor("the folder to be skipped", function () { return sidecarOf(app).folders[0].enabled === false; });
        assert.equal(sidecarOf(app).home.enabled, true, "the home folder carries on");
        await checks(app, 3);
        assert.equal(app.context.allBins().indexOf("Editing Resources"), -1, "its bin is not made again");
        var row = app.lastView().folders.list.filter(function (r) { return r.id === id; })[0];
        assert.equal(row.state, "skipped");
        assert.ok(panel.activityTexts(app).indexOf("Stopped syncing Editing Resources (you deleted its bin)") >= 0,
                  panel.activityTexts(app).join(" | "));
    } finally {
        app.stop();
        extra.remove();
    }
});
