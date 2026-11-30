/*
 * panel-folders - the watch folders of a hand-made setup, as rows of the bin tree (simple redesign
 * phase 7; was the folder list and a folder's settings, redesign phase 5).
 *
 * Phase 7 removed the folder settings screen (R2), so its tests went with it: "clicking a row opens
 * its settings", "the example under the settings…", "changing a setting… saves at once", "changing
 * Subfolders… holds the change", "Apply and move…", "New files only…", "Cancel…", "More options…",
 * "\"A bin that's already there…\" shows a text box…", "unsaved changes in the settings view survive a
 * check" and "a change the watch-folder file refuses says why in the settings view". Nothing in the
 * panel edits a folder's placement any more; the re-file itself goes in phase 8 (planner tests cover
 * it until then). A row's open state surviving a check is panel-main "a check that changes a count…".
 *
 * Expected text is copied from docs/design/screens.md "The bin tree" as literals.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");

var panel = require("./helpers/panel");
var waitFor = panel.waitFor, textOf = panel.textOf, findButton = panel.findButton;

function sidecarOf(app) {
    return JSON.parse(fs.readFileSync(require("../extension/engine/watchconfig").sidecarPath(app.projectPath), "utf8"));
}

/* Footage with two clips in Day1, mirrored and settled. */
async function runningFootage() {
    var app = panel.bootFootage({ "Footage/Day1/A001.mov": 10, "Footage/Day1/A002.mov": 10 });
    try {
        await waitFor("the files to arrive", function () {
            var state = panel.readState(app);
            return app.context.allClips().length === 2 && state && Object.keys(state.files).length === 2;
        });
        await waitFor("All synced", function () { return panel.statusOf(app) === "All synced"; });
        return app;
    } catch (e) {
        app.stop();                     /* a running mirror keeps node alive */
        throw e;
    }
}

/* Rewrites "each folder row shows its name, where its files go and how many files, with a dot for its
   state" and "a row says where its files go for each kind of target, and an overlapping folder says it
   is not watched": the tree shows names and counts, not where files go (screens.md "The bin tree"). */
test("a hand-made setup: each folder is a top row marked added, with its count; an overlapping one is not syncing", async function () {
    var folders = require("./helpers/folders");
    var watchconfig = require("../extension/engine/watchconfig");
    var app = panel.bootFootage({ "Footage/a.mov": 10, "Music/m.wav": 10, "Music/Old/o.wav": 10, "Stills/Day1/s.png": 10 }, {
        sidecar: function (root) {
            var doc = watchconfig.emptyDoc();
            doc.folders.push(folders.entry(path.join(root, "Footage"), { target: { kind: "root" }, looseFilesBin: null }, "f-foot01"));
            doc.folders.push(folders.entry(path.join(root, "Stills"), { target: { kind: "bin", binPath: "Selects/Day1" }, looseFilesBin: null }, "f-stil01"));
            doc.folders.push(folders.entry(path.join(root, "Music"), { target: { kind: "wrapper", binName: "Music" }, looseFilesBin: null }, "f-mus001"));
            doc.folders.push(folders.entry(path.join(root, "Music", "Old"), { target: { kind: "wrapper", binName: "Old" }, looseFilesBin: null }, "f-old001"));
            return doc;
        }
    });
    try {
        await waitFor("the two good folders' files", function () { return app.context.allClips().length === 2; });
        await waitFor("the counts", function () {
            var stills = panel.rowNamed(app, "Stills");
            return stills && stills.text === "Stills added 1";
        });
        /* Opened on the way while its file came in (screens.md section 2); opened here if not. */
        var stills = panel.rowNamed(app, "Stills");
        if (stills.toggle.getAttribute("aria-expanded") === "false") { stills.toggle.onclick(); }
        assert.deepEqual(panel.treeRows(app).map(function (r) { return "  ".repeat(r.depth) + r.text; }), [
            "Footage added 1",
            "Stills added 1",
            "  Day1 1",
            "Music added not syncing: it overlaps Old",
            "Old added not syncing: it overlaps Music"
        ]);
        assert.equal(app.byId.btnOpenHome.hidden, true, "a hand-made setup has no home folder to open");
    } finally {
        app.stop();
    }
});

/* A placement changed outside the panel (the sidecar edited by hand) is not asked later either:
   nothing moves (L12). Was "…never asked under Needs you any more". */
test("a re-file is never asked any more", async function () {
    var app = await runningFootage();
    try {
        var watchconfig = require("../extension/engine/watchconfig");
        var doc = sidecarOf(app);
        var changed = watchconfig.updateFolder(doc, "f-foot01", { subfolders: "flatten" });
        assert.ok(changed.ok && changed.placementChanged);
        watchconfig.write(app.projectPath, doc);
        for (var i = 0; i < 3; i++) {
            app.byId.btnScan.onclick();
            await new Promise(function (resolve) { setTimeout(resolve, 150); });
        }
        assert.equal(panel.questionText(app), "");
        assert.equal(panel.statusOf(app), "All synced");
        assert.ok(app.context.itemAt("Footage/Day1", "A001.mov"), "nothing moved");
    } finally {
        app.stop();
    }
});

/* Phase 6: "Pause this folder only stops just that folder…" and "a paused folder stays paused when the
   panel opens again, and Resume this folder…" are gone with Pause one folder only (R3). Stop syncing
   a folder replaces it: panel-skipped "Stop syncing on 3 - Assets…" and "Stop syncing on the home row…". */

/* The old panel's Pause wrote enabled: false to the sidecar, so old projects can have it. Phase 6:
   such a folder is a skipped row, and Turn back on (not Resume this folder) switches it on. Phase 7:
   read from the tree and pressed in the row's menu. */
test("a sidecar from an older version with enabled: false shows that folder as skipped, and Turn back on sets enabled back to true", async function () {
    var folders = require("./helpers/folders");
    var watchconfig = require("../extension/engine/watchconfig");
    var app = panel.bootRunning({
        sidecar: function (root) {
            var doc = watchconfig.emptyDoc();
            doc.folders.push(folders.entry(path.join(root, "SFX"), { target: { kind: "wrapper", binName: "SFX" }, looseFilesBin: null, enabled: false }, "f-sfx001"));
            doc.folders.push(folders.entry(path.join(root, "Music"), { target: { kind: "wrapper", binName: "Music" }, looseFilesBin: null }, "f-mus001"));
            return doc;
        }
    });
    try {
        await waitFor("the other folder's file", function () { return app.context.allClips().length === 1; });
        await waitFor("the row to be skipped", function () {
            var row = panel.rowNamed(app, "SFX");
            return row && row.text === "SFX added not syncing";
        });
        var row = panel.rowNamed(app, "SFX");
        row.more.onclick();
        findButton(panel.byClass(row.item, "menu"), "Turn back on").onclick();
        await waitFor("enabled back to true", function () { return sidecarOf(app).folders[0].enabled === true; });
        await waitFor("its files to come in", function () { return app.context.itemAt("SFX", "a.wav") && app.context.itemAt("SFX/Hits", "b.wav"); });
    } finally {
        app.stop();
    }
});

/* Moved from panel-contract.test.js (plan phase 5, test 18). Simple redesign phase 6: in plain words.
   Phase 7: the sentence shows under the bin tree. */
test("a folder that overlaps another is refused with a sentence, and the sidecar is left as it was", async function () {
    var app = panel.bootWithSfx();
    try {
        await panel.whenReady(app);
        var before = fs.readFileSync(require("../extension/engine/watchconfig").sidecarPath(app.projectPath), "utf8");
        app.picker.next = app.root;                                 /* the parent of SFX */
        app.byId.btnAddFolder.onclick();
        await waitFor("the refusal", function () { return textOf(app.byId.binsNote) === "That folder already holds SFX"; });
        assert.ok(panel.isShown(app.byId.binsNote), "shown under the bin tree");
        assert.equal(fs.readFileSync(require("../extension/engine/watchconfig").sidecarPath(app.projectPath), "utf8"), before);

        app.picker.next = path.join(app.root, "SFX", "Hits");      /* a child of SFX */
        app.byId.btnAddFolder.onclick();
        await waitFor("the second refusal", function () {
            return textOf(app.byId.binsNote) === "That folder is already inside SFX" && app.picker.calls === 2;
        });
        assert.equal(fs.readFileSync(require("../extension/engine/watchconfig").sidecarPath(app.projectPath), "utf8"), before);
    } finally {
        app.stop();
    }
});
