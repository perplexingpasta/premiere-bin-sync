/*
 * panel-folders - the folder list and a folder's settings (redesign phase 5, L11, L12, Q2, R2).
 *
 * Expected text is copied from docs/design/screens.md, sections 3 and 6, as literals. Wording the
 * screens do not show was approved by the user on 2026-11-28 (see the plan's phase 5 notes).
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");

var panel = require("./helpers/panel");
var waitFor = panel.waitFor, textOf = panel.textOf, findButton = panel.findButton, isShown = panel.isShown;

function findAll(node, predicate, out) {
    var list = out || [];
    if (predicate(node)) { list.push(node); }
    panel.kidsOf(node).forEach(function (child) { findAll(child, predicate, list); });
    return list;
}

/* A folder's row in the list: one clickable control carrying its folder id. */
function rowOf(app, id) {
    return findAll(app.byId.folders, function (n) { return n.folderId === id; })[0] || null;
}

/* Footage with two clips in Day1, mirrored and settled. */
async function runningFootage(files) {
    var app = panel.bootFootage(files || { "Footage/Day1/A001.mov": 10, "Footage/Day1/A002.mov": 10 });
    var count = Object.keys(files || { a: 1, b: 1 }).length;
    try {
        await waitFor("the files to arrive", function () {
            var state = panel.readState(app);
            return app.context.allClips().length === count && state && Object.keys(state.files).length === count;
        });
        await waitFor("Up to date", function () { return panel.statusOf(app) === "Up to date"; });
        return app;
    } catch (e) {
        app.stop();                     /* a running mirror keeps node alive */
        throw e;
    }
}

test("each folder row shows its name, where its files go and how many files, with a dot for its state", async function () {
    var app = await runningFootage();
    try {
        await waitFor("the row to count its files", function () { var r = rowOf(app, "f-foot01"); return r && /2 files/.test(textOf(r)); });
        var row = rowOf(app, "f-foot01");
        assert.equal(row.tagName, "BUTTON", "a row is one clickable control");
        var text = textOf(row);
        assert.ok(text.indexOf("Footage") === 0, "the folder name first: " + text);
        assert.ok(text.indexOf("Into bin \"Footage\" · 2 files") >= 0, text);
        var dot = findAll(row, function (n) { return /\bdot\b/.test(n.className); })[0];
        assert.ok(dot && /\bgreen\b/.test(dot.className), "a green dot while watching: " + (dot && dot.className));
    } finally {
        app.stop();
    }
});

/* Added beyond the plan's list: the row wording the user approved on 2026-11-28. */
test("a row says where its files go for each kind of target, and an overlapping folder says it is not watched", async function () {
    var folders = require("./helpers/folders");
    var watchconfig = require("../extension/engine/watchconfig");
    var app = panel.bootFootage({ "Footage/a.mov": 10, "Music/m.wav": 10, "Music/Old/o.wav": 10, "Stills/s.png": 10 }, {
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
        await waitFor("the counts", function () { return /1 file/.test(textOf(rowOf(app, "f-stil01"))); });
        assert.ok(textOf(rowOf(app, "f-foot01")).indexOf("Into the top of the project · 1 file") >= 0, textOf(rowOf(app, "f-foot01")));
        assert.ok(textOf(rowOf(app, "f-stil01")).indexOf("Into bin \"Selects ▸ Day1\" · 1 file") >= 0, textOf(rowOf(app, "f-stil01")));
        assert.ok(textOf(rowOf(app, "f-mus001")).indexOf("Not watched: it overlaps Old") >= 0, textOf(rowOf(app, "f-mus001")));
        assert.ok(textOf(rowOf(app, "f-old001")).indexOf("Not watched: it overlaps Music") >= 0, textOf(rowOf(app, "f-old001")));
    } finally {
        app.stop();
    }
});

test("clicking a row opens its settings; Back returns to the folder list", async function () {
    var app = await runningFootage();
    try {
        assert.equal(isShown(app.byId.folderSettings), false, "closed to begin with");
        rowOf(app, "f-foot01").onclick();
        assert.ok(isShown(app.byId.folderSettings), "the settings view shows");
        assert.equal(isShown(app.byId.foldersCard), false, "one view at a time: the folder list is hidden");
        assert.equal(isShown(app.byId.status), false, "and so is the rest of the main view");
        assert.equal(textOf(app.byId.fsName), "Footage", "the header names the folder");
        assert.equal(textOf(app.byId.fsState), "Watching", "and its state");
        assert.ok(textOf(app.byId.fsPath).indexOf(path.join(app.root, "Footage") + " · 2 files") >= 0, textOf(app.byId.fsPath));
        assert.equal(app.byId.btnBack.getAttribute("aria-label"), "Back to folders");

        app.byId.btnBack.onclick();
        assert.equal(isShown(app.byId.folderSettings), false, "Back closes it");
        assert.ok(isShown(app.byId.foldersCard), "and the folder list is back");
    } finally {
        app.stop();
    }
});

/* A real-looking media file, a minute old, so it is settled at once. */
function newFile(app, rel) {
    var full = path.join(app.root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, require("./helpers/fixture").fileOf(rel, 10));
    var old = new Date(Date.now() - 60000);
    fs.utimesSync(full, old, old);
}

/* Choose an option in one of the settings view's selects, the way a browser reports it. */
function choose(node, value) {
    node.value = value;
    node.onchange();
}

test("the example under the settings uses a real file from that folder and changes as the settings change", async function () {
    var app = await runningFootage({ "Footage/Day1/A001.mov": 10, "Footage/Day1/A002.mov": 10, "Footage/top.mov": 10 });
    try {
        rowOf(app, "f-foot01").onclick();
        assert.ok(isShown(app.byId.fsExample), "the example shows");
        assert.equal(textOf(app.byId.fsExampleFile), "Footage\\Day1\\A001.mov", "the first file in a subfolder");
        assert.equal(textOf(app.byId.fsExampleWhere), "→ Footage ▸ Day1 ▸ A001.mov");
        choose(app.byId.fsSubfolders, "flatten");
        assert.equal(textOf(app.byId.fsExampleWhere), "→ Footage ▸ A001.mov");
        choose(app.byId.fsSubfolders, "ignore");
        assert.equal(textOf(app.byId.fsExampleWhere), "→ (skipped, Day1 is a subfolder)");
        choose(app.byId.fsSubfolders, "nest");
        choose(app.byId.fsTarget, "root");
        assert.equal(textOf(app.byId.fsExampleWhere), "→ Day1 ▸ A001.mov");
        choose(app.byId.fsTarget, "bin");
        assert.ok(isShown(app.byId.fsBinPath), "a bin that's already there asks for its path");
        app.byId.fsBinPath.value = "Selects";
        app.byId.fsBinPath.onchange();
        assert.equal(textOf(app.byId.fsExampleWhere), "→ Selects ▸ Day1 ▸ A001.mov");
    } finally {
        app.stop();
    }
});

function sidecarOf(app) {
    var watchconfig = require("../extension/engine/watchconfig");
    return JSON.parse(fs.readFileSync(watchconfig.sidecarPath(app.projectPath), "utf8"));
}

test("changing a setting of a folder with no items in the project saves at once and asks nothing", async function () {
    var app = panel.bootFootage({ "Footage/readme.txt": 10 });
    try {
        await waitFor("Up to date", function () { return panel.statusOf(app) === "Up to date"; });
        rowOf(app, "f-foot01").onclick();
        choose(app.byId.fsSubfolders, "flatten");
        await waitFor("the sidecar to hold the change", function () { return sidecarOf(app).folders[0].subfolders === "flatten"; });
        assert.equal(sidecarOf(app).folders[0].revision, 2, "a placement change is a new revision");
        assert.equal(isShown(app.byId.fsHold), false, "nothing is asked here");
        app.byId.btnScan.onclick();
        await new Promise(function (resolve) { setTimeout(resolve, 200); });
        assert.ok(!/This moves/.test(textOf(app.byId.needsYou)), "nor under Needs you");
    } finally {
        app.stop();
    }
});

function sidecarText(app) {
    var watchconfig = require("../extension/engine/watchconfig");
    return fs.readFileSync(watchconfig.sidecarPath(app.projectPath), "utf8");
}

/* Footage mirrored (Day1/A001.mov, Day1/A002.mov), its settings open, Subfolders changed to flatten. */
async function heldFlatten() {
    var app = await runningFootage();
    try {
        var before = sidecarText(app);
        rowOf(app, "f-foot01").onclick();
        choose(app.byId.fsSubfolders, "flatten");
        await waitFor("the hold", function () { return isShown(app.byId.fsHold); });
        return { app: app, before: before };
    } catch (e) {
        app.stop();                     /* a running mirror keeps node alive */
        throw e;
    }
}

test("changing Subfolders on a folder with items holds the change: \"This moves N items already in your project\", and the sidecar is unchanged", async function () {
    var held = await heldFlatten();
    var app = held.app;
    try {
        assert.equal(app.byId.fsHold.getAttribute("role"), "alert");
        var text = textOf(app.byId.fsHold);
        assert.ok(text.indexOf("This moves 2 items already in your project") === 0, text);
        assert.ok(text.indexOf("Clips in your sequences are not affected, only which bin they sit in.") >= 0, text);
        assert.ok(findButton(app.byId.fsHold, "Apply and move"), "Apply and move");
        assert.ok(findButton(app.byId.fsHold, "New files only"), "New files only");
        assert.ok(findButton(app.byId.fsHold, "Cancel"), "Cancel");
        await new Promise(function (resolve) { setTimeout(resolve, 200); });
        assert.equal(sidecarText(app), held.before, "nothing saved while it is held");
        assert.ok(app.context.itemAt("Footage/Day1", "A001.mov"), "and nothing moved");
    } finally {
        app.stop();
    }
});

/* Rewrites the yes half of "switching nest to flatten asks 'This moves 1 item already in your
   project'…" (panel-contract.test.js): the re-file is asked in settings now (L12). */
test("Apply and move saves the setting and moves the items", async function () {
    var held = await heldFlatten();
    var app = held.app;
    try {
        findButton(app.byId.fsHold, "Apply and move").onclick();
        await waitFor("the items to move", function () {
            return app.context.itemAt("Footage", "A001.mov") && app.context.itemAt("Footage", "A002.mov");
        });
        assert.equal(sidecarOf(app).folders[0].subfolders, "flatten", "the setting is saved");
        assert.equal(isShown(app.byId.fsHold), false, "the hold is gone");
    } finally {
        app.stop();
    }
});

/* Rewrites the no half of "switching nest to flatten asks 'This moves 1 item already in your
   project'; New files only keeps it, and a new file lands in the flattened bin". */
test("New files only saves the setting and leaves the items where they are", async function () {
    var held = await heldFlatten();
    var app = held.app;
    try {
        findButton(app.byId.fsHold, "New files only").onclick();
        await waitFor("the setting to be saved", function () { return sidecarOf(app).folders[0].subfolders === "flatten"; });
        await waitFor("the revision to be settled", function () {
            app.byId.btnScan.onclick();
            return panel.readState(app).appliedRevision === 2;
        });
        newFile(app, "Footage/Day1/n.mov");
        await waitFor("a new file to land in the flattened bin", function () {
            app.byId.btnScan.onclick();
            return app.context.itemAt("Footage", "n.mov");
        });
        assert.ok(app.context.itemAt("Footage/Day1", "A001.mov"), "the old items stay where they were");
        assert.ok(!/This moves/.test(textOf(app.byId.needsYou)), "not asked again under Needs you");
    } finally {
        app.stop();
    }
});

test("Cancel puts the old values back and saves nothing", async function () {
    var held = await heldFlatten();
    var app = held.app;
    try {
        findButton(app.byId.fsHold, "Cancel").onclick();
        assert.equal(isShown(app.byId.fsHold), false, "the hold is gone");
        assert.equal(app.byId.fsSubfolders.value, "nest", "the saved value is back");
        assert.equal(textOf(app.byId.fsExampleWhere), "→ Footage ▸ Day1 ▸ A001.mov", "and the example with it");
        await new Promise(function (resolve) { setTimeout(resolve, 200); });
        assert.equal(sidecarText(app), held.before, "nothing saved");
        assert.ok(app.context.itemAt("Footage/Day1", "A001.mov"), "nothing moved");
    } finally {
        app.stop();
    }
});

/* A placement changed outside the panel (the sidecar edited by hand) is not asked later under Needs
   you either: nothing moves (L12). */
test("a re-file is never asked under Needs you any more", async function () {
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
        assert.ok(!/This moves/.test(textOf(app.byId.needsYou)), textOf(app.byId.needsYou));
        assert.equal(panel.statusOf(app), "Up to date");
        assert.ok(app.context.itemAt("Footage/Day1", "A001.mov"), "nothing moved");
    } finally {
        app.stop();
    }
});

/* Rewrites "the folder list shows each watch folder, and a row opens an editor that writes to the
   sidecar" (panel-contract.test.js): the row is test 1, the placement half is tests 4 to 8. */
test("More options holds colour label, file types, skip folders and image sequences, and each one saves", async function () {
    var app = await runningFootage();
    try {
        rowOf(app, "f-foot01").onclick();
        var toggle = app.byId.btnMoreOptions;
        assert.equal(isShown(app.byId.fsMore), false, "closed to begin with");
        assert.equal(toggle.getAttribute("aria-expanded"), "false");
        toggle.onclick();
        assert.ok(isShown(app.byId.fsMore), "More options opens");
        assert.equal(toggle.getAttribute("aria-expanded"), "true");

        choose(app.byId.fsLabel, "5");
        await waitFor("the label to be saved", function () { return sidecarOf(app).folders[0].label === 5; });
        app.byId.fsTypes.value = "mov, mp4";
        app.byId.fsTypes.onchange();
        await waitFor("the file types", function () { return JSON.stringify(sidecarOf(app).folders[0].allowedExtensions) === "[\"mov\",\"mp4\"]"; });
        app.byId.fsSkip.value = "Proxies, _old";
        app.byId.fsSkip.onchange();
        await waitFor("the skip folders", function () { return JSON.stringify(sidecarOf(app).folders[0].ignoreFolders) === "[\"Proxies\",\"_old\"]"; });
        app.byId.fsSequences.checked = true;
        app.byId.fsSequences.onchange();
        await waitFor("image sequences", function () { return sidecarOf(app).folders[0].imageSequences === true; });
        assert.equal(sidecarOf(app).folders[0].revision, 1, "none of these moves items, so none is a new revision");
        assert.equal(isShown(app.byId.fsHold), false, "and nothing is held");

        choose(app.byId.fsLabel, "");
        await waitFor("None to be saved", function () { return sidecarOf(app).folders[0].label === null; });
    } finally {
        app.stop();
    }
});

test("\"A bin that's already there…\" shows a text box for the bin's path, as the old editor does", async function () {
    var app = panel.bootFootage({ "Footage/readme.txt": 10 });
    try {
        await waitFor("Up to date", function () { return panel.statusOf(app) === "Up to date"; });
        rowOf(app, "f-foot01").onclick();
        assert.equal(isShown(app.byId.fsBinPath), false, "no text box for a bin named after the folder");
        choose(app.byId.fsTarget, "bin");
        assert.ok(isShown(app.byId.fsBinPath), "a text box, not a list of every bin (R1)");
        var label = findAll(app.byId.folderSettings, function (n) { return n.tagName === "LABEL" && n.getAttribute("for") === "fsBinPath"; })[0];
        assert.equal(textOf(label), "Bin path (a/b)");
        await new Promise(function (resolve) { setTimeout(resolve, 100); });
        assert.equal(sidecarOf(app).folders[0].target.kind, "wrapper", "nothing saved before a path is typed");
        assert.ok(!/Not saved/.test(panel.logFileText(app)), "and no refusal for an empty box: " + panel.logFileText(app));
        app.byId.fsBinPath.value = "Selects/Day1";
        app.byId.fsBinPath.onchange();
        await waitFor("the bin to be saved", function () {
            return JSON.stringify(sidecarOf(app).folders[0].target) === "{\"kind\":\"bin\",\"binPath\":\"Selects/Day1\"}";
        });
    } finally {
        app.stop();
    }
});

/* R1. Takes over the open-editor half of "after a check with no changes, the panel's buttons are
   the same ones as before…" (panel-status.test.js). */
test("unsaved changes in the settings view survive a check", async function () {
    var held = await heldFlatten();
    var app = held.app;
    try {
        app.byId.btnMoreOptions.onclick();
        app.byId.fsTypes.value = "mov, mp";                 /* typed, not yet committed */
        var buttons = findAll(app.byId.folderSettings, function (n) { return n.tagName === "BUTTON"; });
        for (var i = 0; i < 3; i++) {
            app.byId.btnScan.onclick();
            await new Promise(function (resolve) { setTimeout(resolve, 100); });
        }
        assert.ok(isShown(app.byId.folderSettings), "the settings view stays open");
        assert.ok(isShown(app.byId.fsHold), "the hold is still asked");
        assert.equal(app.byId.fsSubfolders.value, "flatten", "the changed setting is kept");
        assert.ok(isShown(app.byId.fsMore), "More options stays open");
        assert.equal(app.byId.fsTypes.value, "mov, mp", "with what was typed");
        var after = findAll(app.byId.folderSettings, function (n) { return n.tagName === "BUTTON"; });
        assert.equal(after.length, buttons.length);
        after.forEach(function (b, at) { assert.ok(b === buttons[at], "button " + textOf(b) + " was rebuilt"); });
        assert.equal(sidecarText(app), held.before, "and nothing was saved");
    } finally {
        app.stop();
    }
});

/* SFX (a.wav, Hits/b.wav) and Music (m.wav), mirrored and settled. */
async function runningTwo() {
    var app = panel.bootRunning();
    try {
        await waitFor("the files to arrive", function () {
            var m = panel.readMemory(app);
            return app.context.allClips().length === 3 && m && m.folders["f-sfx001"] && Object.keys(m.folders["f-sfx001"].files).length === 2;
        });
        await waitFor("Up to date", function () { return panel.statusOf(app) === "Up to date"; });
        return app;
    } catch (e) {
        app.stop();
        throw e;
    }
}

test("Pause this folder only stops just that folder; its row says Paused and the others keep going", async function () {
    var app = await runningTwo();
    try {
        var before = sidecarText(app);
        rowOf(app, "f-sfx001").onclick();
        findButton(app.byId.folderSettings, "Pause this folder only").onclick();
        await waitFor("the button to offer Resume", function () { return findButton(app.byId.folderSettings, "Resume this folder"); });
        assert.equal(textOf(app.byId.fsState), "Paused");
        app.byId.btnBack.onclick();
        assert.ok(textOf(rowOf(app, "f-sfx001")).indexOf("Paused · 2 files") >= 0, textOf(rowOf(app, "f-sfx001")));
        assert.ok(textOf(rowOf(app, "f-mus001")).indexOf("Into bin \"Music\" · 1 file") >= 0, "the other folder keeps going");

        newFile(app, "SFX/new.wav");
        newFile(app, "Music/new2.wav");
        await waitFor("the other folder's new file", function () {
            app.byId.btnScan.onclick();
            return app.context.itemAt("Music", "new2.wav");
        });
        await new Promise(function (resolve) { setTimeout(resolve, 200); });
        assert.equal(app.context.itemAt("SFX", "new.wav"), null, "nothing new from the paused folder");
        assert.equal(sidecarText(app), before, "the sidecar is unchanged (R2)");
        assert.ok(panel.readMemory(app).folders["f-sfx001"].pausedAt > 0, "the pause is in this machine's memory");
        assert.ok(/Paused SFX only/.test(panel.logFileText(app)), "the log says so");
    } finally {
        app.stop();
    }
});

test("a paused folder stays paused when the panel opens again, and Resume this folder brings in what arrived meanwhile", async function () {
    var first = await runningTwo();
    var app = first;
    try {
        rowOf(first, "f-sfx001").onclick();
        findButton(first.byId.folderSettings, "Pause this folder only").onclick();
        await waitFor("the pause to be saved", function () { return panel.readMemory(first).folders["f-sfx001"].pausedAt > 0; });
        newFile(first, "SFX/late.wav");

        app = await panel.reopen(first);
        await panel.whenReady(app);
        await waitFor("the row to say Paused", function () { var r = rowOf(app, "f-sfx001"); return r && /Paused · 2 files/.test(textOf(r)); });
        app.byId.btnScan.onclick();
        await new Promise(function (resolve) { setTimeout(resolve, 300); });
        assert.equal(app.context.itemAt("SFX", "late.wav"), null, "still paused after opening again");

        rowOf(app, "f-sfx001").onclick();
        findButton(app.byId.folderSettings, "Resume this folder").onclick();
        await waitFor("what arrived meanwhile", function () { return app.context.itemAt("SFX", "late.wav"); });
        assert.equal(panel.readMemory(app).folders["f-sfx001"].pausedAt, 0);
        assert.equal(textOf(app.byId.fsState), "Watching");
    } finally {
        app.stop();
    }
});

/* The old panel's Pause wrote enabled: false to the sidecar, so old projects can have it. */
test("a sidecar from an older version with enabled: false and no reason shows that folder as Paused, and Resume sets enabled back to true", async function () {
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
        await waitFor("the row to say Paused", function () { var r = rowOf(app, "f-sfx001"); return r && /Paused · 0 files/.test(textOf(r)); });
        rowOf(app, "f-sfx001").onclick();
        findButton(app.byId.folderSettings, "Resume this folder").onclick();
        await waitFor("enabled back to true", function () { return sidecarOf(app).folders[0].enabled === true; });
        await waitFor("its files to come in", function () { return app.context.itemAt("SFX", "a.wav") && app.context.itemAt("SFX/Hits", "b.wav"); });
    } finally {
        app.stop();
    }
});

/* Moved from panel-contract.test.js (plan phase 5, test 18). */
test("a folder that overlaps another is refused with a sentence, and the sidecar is left as it was", async function () {
    var app = panel.bootWithSfx();
    try {
        await panel.whenReady(app);
        var before = fs.readFileSync(require("../extension/engine/watchconfig").sidecarPath(app.projectPath), "utf8");
        app.picker.next = app.root;                                 /* the parent of SFX */
        app.byId.btnAddFolder.onclick();
        await waitFor("the refusal", function () { return /overlaps/.test(app.byId.folderNote.textContent); });
        assert.equal(fs.readFileSync(require("../extension/engine/watchconfig").sidecarPath(app.projectPath), "utf8"), before);

        app.picker.next = path.join(app.root, "SFX", "Hits");      /* a child of SFX */
        app.byId.btnAddFolder.onclick();
        await waitFor("the second refusal", function () {
            return /overlaps/.test(app.byId.folderNote.textContent) && app.picker.calls === 2;
        });
        assert.equal(fs.readFileSync(require("../extension/engine/watchconfig").sidecarPath(app.projectPath), "utf8"), before);
    } finally {
        app.stop();
    }
});

/* Added beyond the plan's list: with the settings view open the folder list is hidden, so a refused
   save says why right there. */
test("a change the watch-folder file refuses says why in the settings view, and nothing is saved", async function () {
    var app = await runningTwo();
    try {
        var before = sidecarText(app);
        rowOf(app, "f-mus001").onclick();
        choose(app.byId.fsTarget, "bin");
        app.byId.fsBinPath.value = "SFX";                   /* the bin SFX already fills */
        app.byId.fsBinPath.onchange();
        await waitFor("the refusal", function () { return isShown(app.byId.fsNote) && /already fills the same bin/.test(textOf(app.byId.fsNote)); });
        assert.equal(isShown(app.byId.fsHold), false, "a change that cannot be saved is not asked about");
        assert.equal(app.byId.fsTarget.value, "wrapper", "the saved value is back");
        assert.equal(sidecarText(app), before, "nothing saved");
        assert.ok(app.context.itemAt("Music", "m.wav"), "nothing moved");
    } finally {
        app.stop();
    }
});
