/*
 * panel-decides - the mirror decides safe changes by itself (plan phase 3, ADR 0007, D9-D12, seam S1).
 *
 * Expected text comes from docs/design/screens.md (sections 5 and 12) as literals, and from the
 * owner's answer of 2026-11-30 for the left-out line.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");

var panel = require("./helpers/panel");
var bootFootage = panel.bootFootage;
var waitFor = panel.waitFor, textOf = panel.textOf, isShown = panel.isShown;

function quietly(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

function needsYou(app) { return isShown(app.byId.needsYou) ? textOf(app.byId.needsYou) : ""; }

/* Run a check and wait until it has finished (the panel ignores a check while one runs). */
async function checks(app, n) {
    for (var i = 0; i < n; i++) { app.byId.btnScan.onclick(); await quietly(80); }
}

test("3 files deleted on disk: their items are removed with no question, and Activity says so", async function () {
    var app = bootFootage({ "Footage/a.mov": 10, "Footage/b.mov": 10, "Footage/c.mov": 10, "Footage/keep.mov": 10 });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 4; });
        ["a.mov", "b.mov", "c.mov"].forEach(function (name) { fs.unlinkSync(path.join(app.root, "Footage", name)); });
        await waitFor("the three items to be removed", function () {
            app.byId.btnScan.onclick();
            assert.equal(needsYou(app), "", "no question");
            return app.context.allClips().length === 1;
        });
        assert.ok(app.context.itemAt("Footage", "keep.mov"), "the file still on disk stays");
        await waitFor("the Activity line", function () {
            return panel.activityTexts(app).indexOf("Removed 3 items whose files were deleted") >= 0;
        });
    } finally {
        app.stop();
    }
});

function twelveFiles() {
    var files = { "Footage/keep.mov": 10 };
    for (var i = 1; i <= 11; i++) { files["Footage/c" + (i < 10 ? "0" : "") + i + ".mov"] = 10; }
    return files;
}

async function deleteEleven(app) {
    await waitFor("the files to arrive", function () { return app.context.allClips().length === 12; });
    Object.keys(twelveFiles()).forEach(function (rel) {
        if (rel !== "Footage/keep.mov") { fs.unlinkSync(path.join(app.root, rel)); }
    });
    await waitFor("the mass-removal question", function () {
        app.byId.btnScan.onclick();
        return needsYou(app).indexOf("11 files were deleted from disk") >= 0;
    });
}

test("11 files deleted at once: one question, nothing removed until Remove 11 items", async function () {
    var app = bootFootage(twelveFiles());
    try {
        await deleteEleven(app);
        assert.ok(needsYou(app).indexOf("Remove their items from the project? Items used in a sequence are always kept.") >= 0,
                  needsYou(app));
        await checks(app, 2);
        assert.equal(app.context.allClips().length, 12, "nothing removed while it waits");
        panel.findButton(app.byId.needsYou, "Remove 11 items").onclick();
        await waitFor("all eleven to be removed", function () { return app.context.allClips().length === 1; });
        await waitFor("the question to go", function () { return needsYou(app).indexOf("deleted from disk") < 0; });
    } finally {
        app.stop();
    }
});

test("11 files deleted at once, Keep them: all stay, and reopening asks nothing", async function () {
    var app = bootFootage(twelveFiles());
    var again = null;
    try {
        await deleteEleven(app);
        panel.findButton(app.byId.needsYou, "Keep them").onclick();
        await waitFor("the question to go", function () { return needsYou(app).indexOf("deleted from disk") < 0; });
        await checks(app, 2);
        assert.equal(app.context.allClips().length, 12, "all kept");
        again = await panel.reopen(app);
        await panel.whenReady(again);
        await checks(again, 3);
        assert.equal(needsYou(again).indexOf("deleted from disk"), -1, "not asked again: " + needsYou(again));
        assert.equal(again.context.allClips().length, 12);
    } finally {
        if (again) { again.stop(); } else { app.stop(); }
    }
});

test("a file renamed on disk: its item is re-pointed with no question, and Activity says so", async function () {
    var app = bootFootage({ "Footage/A001.mov": 10, "Footage/keep.mov": 10 });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 2; });
        var item = app.context.itemAt("Footage", "A001.mov");
        fs.renameSync(path.join(app.root, "Footage", "A001.mov"), path.join(app.root, "Footage", "A001_v2.mov"));
        await waitFor("the item to follow the rename", function () {
            app.byId.btnScan.onclick();
            assert.equal(needsYou(app), "", "no question");
            return item.mediaPath === path.join(app.root, "Footage", "A001_v2.mov");
        });
        assert.equal(app.context.allClips().length, 2, "the same item, not a second one");
        await waitFor("the Activity line", function () {
            return panel.activityTexts(app).indexOf("Followed your rename: A001.mov → A001_v2.mov") >= 0;
        });
    } finally {
        app.stop();
    }
});

test("a file moved to another subfolder: its item is re-pointed with no question", async function () {
    var app = bootFootage({ "Footage/Day1/A001.mov": 10, "Footage/Day2/keep.mov": 10 });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 2; });
        var item = app.context.itemAt("Footage/Day1", "A001.mov");
        fs.renameSync(path.join(app.root, "Footage", "Day1", "A001.mov"), path.join(app.root, "Footage", "Day2", "A001.mov"));
        await waitFor("the item to follow the move", function () {
            app.byId.btnScan.onclick();
            assert.equal(needsYou(app), "", "no question");
            return item.mediaPath === path.join(app.root, "Footage", "Day2", "A001.mov");
        });
        assert.equal(app.context.allClips().length, 2, "the same item, not a second one");
    } finally {
        app.stop();
    }
});

test("a folder deleted on disk: its empty mirror bin is deleted, and Activity says so", async function () {
    var app = bootFootage({ "Footage/Day3/A001.mov": 10, "Footage/keep.mov": 10 });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 2; });
        assert.ok(app.context.binAt("Footage/Day3"), "the bin was made");
        fs.rmSync(path.join(app.root, "Footage", "Day3"), { recursive: true, force: true });
        await waitFor("the bin to be deleted", function () {
            app.byId.btnScan.onclick();
            assert.equal(needsYou(app), "", "no question");
            return !app.context.binAt("Footage/Day3");
        });
        assert.ok(app.context.itemAt("Footage", "keep.mov"), "the rest stays");
        await waitFor("the Activity line", function () {
            return panel.activityTexts(app).indexOf("Deleted the empty bin Day3 (its folder is gone)") >= 0;
        });
    } finally {
        app.stop();
    }
});

test("an item removed in Premiere is left out with no question, said once; dragged back in, it is adopted", async function () {
    var app = bootFootage({ "Footage/A001.mov": 10, "Footage/keep.mov": 10 });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 2; });
        var clip = app.context.itemAt("Footage", "A001.mov");
        var bin = clip.parent;
        bin.children.splice(bin.children.indexOf(clip), 1);
        await waitFor("the Activity line", function () {
            app.byId.btnScan.onclick();
            return panel.activityTexts(app).indexOf("Left out A001.mov: you removed it in Premiere") >= 0;
        });
        await checks(app, 3);
        assert.equal(app.context.itemAt("Footage", "A001.mov"), null, "never imported again");
        assert.equal(needsYou(app), "", "no question");
        assert.equal(panel.activityTexts(app).filter(function (t) { return t.indexOf("Left out A001.mov") === 0; }).length, 1,
                     "said once");
        assert.ok(panel.readState(app).leftOut["A001.mov"], "the memory marks it left out");

        /* Dragged back in by hand, in another bin. */
        var selects = app.context.project.rootItem.createBin("Selects");
        selects.children.push(clip);
        clip.parent = selects;
        await waitFor("it to be adopted again", function () {
            app.byId.btnScan.onclick();
            var state = panel.readState(app);
            return state && !state.leftOut["A001.mov"] && state.files["A001.mov"].binPath === "Selects";
        });
    } finally {
        app.stop();
    }
});

test("a big folder (more than 200 files) imports with no question", async function () {
    var files = {};
    var dirs = ["CamA", "CamB", "Audio"];
    for (var i = 0; i < 201; i++) { files["Footage/" + dirs[i % 3] + "/clip" + String(1000 + i) + ".mov"] = 10; }
    var app = bootFootage(files);
    try {
        /* 20 files a round, 3 s apart here: the first round shows the import is under way. */
        await waitFor("the import to start", function () {
            assert.equal(needsYou(app), "", "no question");
            return app.context.allClips().length >= 20;
        }, 10000);
        assert.ok(app.context.itemAt("Footage/Audio", "clip1002.mov"), "in the bins the folders say");
    } finally {
        app.stop();
    }
});

/* How many times the panel asked Premiere to remove this file (each try is one log line). */
function removalTries(app, rel) { return panel.logFileText(app).split("remove " + rel + " -> ").length - 1; }

test("a deleted file whose item is used in a sequence is kept, said once, and never tried again", async function () {
    var app = bootFootage({ "Footage/A001.mov": 10, "Footage/keep.mov": 10 });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 2; });
        app.context.addSequenceWith([app.context.itemAt("Footage", "A001.mov")]);
        fs.unlinkSync(path.join(app.root, "Footage", "A001.mov"));
        await waitFor("Premiere to refuse the removal", function () {
            app.byId.btnScan.onclick();
            return removalTries(app, "A001.mov") === 1;
        });
        await waitFor("the Activity line", function () {
            return panel.activityTexts(app).indexOf("Kept A001.mov: it's used in a sequence") >= 0;
        });
        await checks(app, 3);
        assert.equal(removalTries(app, "A001.mov"), 1, "no further removal is attempted");
        assert.ok(app.context.itemAt("Footage", "A001.mov"), "the item stays");
        assert.equal(needsYou(app), "", "no question");
        assert.equal(panel.activityTexts(app).filter(function (t) { return t.indexOf("Kept A001.mov") === 0; }).length, 1,
                     "said once");
    } finally {
        app.stop();
    }
});
