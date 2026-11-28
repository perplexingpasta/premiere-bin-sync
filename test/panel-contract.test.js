/*
 * panel-contract - the three real panel files, loaded the way Premiere loads them.
 *
 *   index.html's script order (panel.js, ui.js, panel-host.js)  +  mock Premiere  +  a DOM stub
 *
 * The mock is not Premiere and a DOM stub is not CEP, so this does not prove the panel looks right.
 * It proves the wiring is connected: that Start actually starts a cycle, that a cycle reaches the
 * host layer, that a question renders with buttons that do something, and that answering one
 * changes the project. Every one of those has been wrong at least once in this build.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");

var fixture = require("./helpers/fixture");
var memory = require("../extension/engine/memory");
var watchconfig = require("../extension/engine/watchconfig");

var panel = require("./helpers/panel");
var EXTENSION = panel.EXTENSION, FILES = panel.FILES;
var boot = panel.boot, bootWithSfx = panel.bootWithSfx, waitFor = panel.waitFor, whenReady = panel.whenReady;
var readState = panel.readState, readMemory = panel.readMemory;
var statusOf = panel.statusOf, waitForStatus = panel.waitForStatus;
var textOf = panel.textOf, isShown = panel.isShown;

/* What the one Needs you list says right now (redesign phase 3). */
function needsYou(app) { return isShown(app.byId.needsYou) ? textOf(app.byId.needsYou) : ""; }

test("index.html and the panel scripts agree about what exists", function () {
    var html = fs.readFileSync(path.join(EXTENSION, "index.html"), "utf8");
    var declared = {};
    var idPattern = /id="([^"]+)"/g;
    var match;
    while ((match = idPattern.exec(html)) !== null) { declared[match[1]] = true; }

    var scripts = {};
    FILES.forEach(function (file) {
        scripts[file] = fs.readFileSync(path.join(EXTENSION, file), "utf8");
    });

    /* Every id a script asks for has to be in the HTML, or the panel fails at the worst moment. */
    var missing = [];
    Object.keys(scripts).forEach(function (file) {
        var pattern = /getElementById\("([^"]+)"\)/g;
        var found;
        while ((found = pattern.exec(scripts[file])) !== null) {
            if (!declared[found[1]]) { missing.push(found[1] + " (in " + file + ")"); }
        }
    });
    assert.deepEqual(missing, [], "asked for but not in index.html: " + missing.join(", "));

    /* And the other way round: a button in the markup that no script mentions is a dead button. */
    var all = Object.keys(scripts).map(function (file) { return scripts[file]; }).join("\n");
    var unwired = Object.keys(declared).filter(function (id) {
        return /^btn/.test(id) && all.indexOf('"' + id + '"') < 0;
    });
    assert.deepEqual(unwired, [], "buttons nobody wires up: " + unwired.join(", "));

    /* The scripts the panel loads, in the order this test loads them. */
    var srcPattern = /<script src="([^"]+)"/g;
    var sources = [];
    while ((match = srcPattern.exec(html)) !== null) { sources.push(match[1].split("?")[0]); }
    assert.deepEqual(sources, FILES, "index.html loads a different set of files than this test");
    sources.forEach(function (file) {
        assert.ok(fs.existsSync(path.join(EXTENSION, file)), file + " is missing from the extension");
    });
});

test("opening another project mirrors the folder into it too, and each keeps its own memory", async function () {
    var app = boot({ files: { "b-rolls/clip.mp4": 50, "statics/poster.png": 20 } });
    try {
        await whenReady(app);
        await waitFor("both files to be imported and recorded", function () {
            var recorded = readState(app);
            return app.context.allClips().length === 2 && recorded && Object.keys(recorded.files).length === 2;
        });
        app.byId.btnPause.onclick();

        /* Same files, different project (also inside ads/), nothing in it. */
        var second = path.join(app.root, "second.prproj");
        app.context.resetProject(second);
        assert.equal(app.context.allClips().length, 0, "the new project is empty");

        await waitFor("the files to arrive in the second project as well", function () {
            app.byId.btnScan.onclick();
            return app.context.allClips().length === 2;
        });
        assert.ok(app.context.itemAt("b-rolls", "clip.mp4"), "placed in the right bin again");
        assert.equal(needsYou(app), "", "no 'on disk but not in the project' noise: " + needsYou(app));
        assert.ok(fs.existsSync(watchconfig.sidecarPath(second)), "the second project got its own sidecar");

        await waitFor("the second project's memory to be written", function () {
            var recorded = readState(app, second);
            return recorded && Object.keys(recorded.files).length === 2;
        });
        assert.equal(Object.keys(readState(app).files).length, 2, "the first project's memory is untouched");
        assert.ok(app.byId.log.text().indexOf("start fresh") < 0, "nothing was wiped: " + app.byId.log.text());
    } finally {
        app.stop();
    }
});

test("a file that looks broken is listed as not imported, and the good files still come in", async function () {
    var app = boot({ files: { "b-rolls/clip.mp4": 50, "b-rolls/broken.mp4": 40 } });
    try {
        /* What a failed download often leaves behind: an error page saved under the video's name. */
        fs.writeFileSync(path.join(app.root, "b-rolls", "broken.mp4"), "<html><body>403 Forbidden</body></html>");

        await whenReady(app);
        await waitFor("a real cycle to report it", function () {
            app.byId.btnScan.onclick();
            return /broken\.mp4/.test(needsYou(app)) && app.context.itemAt("b-rolls", "clip.mp4") !== null;
        });

        /* screens.md section 5: a mismatched file whose real type is unknown. */
        var shown = needsYou(app);
        assert.ok(shown.indexOf("broken.mp4 isn't a file Premiere can open") >= 0, "the file is named: " + shown);
        assert.ok(shown.indexOf("Its contents don't match its name, and Bin Sync can't tell what it really is.") >= 0, shown);
        assert.equal(app.context.itemAt("b-rolls", "broken.mp4"), null, "never handed to Premiere");
        assert.ok(shown.indexOf("Couldn't import") < 0, "not a failure to retry");
    } finally {
        app.stop();
    }
});

test("a file whose name lies is reported with the fix, not retried", async function () {
    var app = boot({ files: { "b-rolls/clip.mp4": 50, "statics/wallet.png": 40 } });
    try {
        /* The real bytes from his own statics/wallet.png: JPEG data named .png. */
        fs.writeFileSync(path.join(app.root, "statics", "wallet.png"),
            Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]));

        await whenReady(app);
        /* The automatic Preview (D15) already shows the card; a real cycle has to run as well. */
        await waitFor("the mismatch to be reported by a real cycle", function () {
            app.byId.btnScan.onclick();
            return /wallet\.png/.test(needsYou(app)) && app.context.itemAt("b-rolls", "clip.mp4") !== null;
        });

        var shown = needsYou(app);
        assert.ok(shown.indexOf("wallet.png is really a JPEG picture") >= 0, "the file is named, and what it really is: " + shown);
        assert.ok(shown.indexOf("Premiere can't open it under this name. Renaming it to wallet.jpg fixes it, then it's added by itself.") >= 0,
                  "and the one-line fix: " + shown);

        /* Nothing was attempted, so nothing failed and nothing was remembered as imported. */
        assert.equal(app.context.itemAt("statics", "wallet.png"), null);
        assert.ok(shown.indexOf("Couldn't import") < 0, "it is not a failure to retry - it is a name to fix");
        assert.ok(app.context.itemAt("b-rolls", "clip.mp4"), "and the files that are fine still import");
    } finally {
        app.stop();
    }
});

function lastPreviewLine(app) {
    var lines = app.byId.log.text().split("Preview (nothing applied):");
    return lines.length > 1 ? lines[lines.length - 1] : "";
}

async function previewNow(app) {
    var before = app.byId.log.text().split("Preview (nothing applied):").length;
    app.byId.btnPreview.onclick();
    await waitFor("the preview to finish", function () {
        return app.byId.log.text().split("Preview (nothing applied):").length > before;
    });
    return lastPreviewLine(app);
}

test("an item already in the project is adopted AND written down in the mirror's memory", async function () {
    var app = boot({
        files: { "b-rolls/clip.mp4": 50, "statics/poster.png": 20 },
        items: [{ rel: "b-rolls/clip.mp4", binPath: "b-rolls" }]
    });
    try {
        await whenReady(app);
        await waitFor("the adopted file to be recorded on disk", function () {
            var recorded = readState(app);
            return !!(recorded && recorded.files && recorded.files["b-rolls/clip.mp4"]);
        });
        app.byId.btnPause.onclick();
        assert.equal(readState(app).files["b-rolls/clip.mp4"].binPath, "b-rolls", "recorded where it is");
        assert.equal(app.context.allClips().length, 2, "adopted, not imported a second time");
    } finally {
        app.stop();
    }
});

test("an adopted item is tracked afterwards, not re-adopted every cycle", async function () {
    var app = boot({
        files: { "b-rolls/clip.mp4": 50 },
        items: [{ rel: "b-rolls/clip.mp4", binPath: "b-rolls" }]
    });
    try {
        await whenReady(app);
        /* The mirror starts by itself (ADR 0005), so its first check is what adopts the item.
           "an item already in the project is adopted AND written down" checks the adoption itself. */
        await waitFor("the adoption to be recorded", function () {
            var recorded = readState(app);
            return !!(recorded && recorded.files && recorded.files["b-rolls/clip.mp4"]);
        });

        var second = await previewNow(app);
        assert.ok(second.indexOf("0 already in the project") >= 0, "now it is tracked: " + second);
        app.byId.btnPause.onclick();
    } finally {
        app.stop();
    }
});

test("an adopted file that changes on disk is refreshed", async function () {
    var app = boot({
        files: { "b-rolls/clip.mp4": 50 },
        items: [{ rel: "b-rolls/clip.mp4", binPath: "b-rolls" }]
    });
    try {
        await whenReady(app);
        app.byId.btnScan.onclick();
        await waitFor("the adoption to be recorded", function () {
            var recorded = readState(app);
            return !!(recorded && recorded.files && recorded.files["b-rolls/clip.mp4"]);
        });

        fs.writeFileSync(path.join(app.root, "b-rolls", "clip.mp4"), Buffer.alloc(80, 0x61));
        var clip = app.context.itemAt("b-rolls", "clip.mp4");
        await waitFor("the changed file to be refreshed", function () {
            app.byId.btnScan.onclick();
            return (clip.refreshed || 0) >= 1;
        });
        assert.equal(app.context.allClips().length, 1, "refreshed in place, not imported again");
    } finally {
        app.stop();
    }
});

test("opening a project with no watch folders leaves the mirror's memory alone, and says why", async function () {
    var app = boot({ files: { "b-rolls/clip.mp4": 50 } });
    var elsewhere = fs.mkdtempSync(path.join(require("os").tmpdir(), "binsync-elsewhere-"));
    try {
        await whenReady(app);
        await waitFor("the file to be imported and recorded", function () {
            var recorded = readState(app);
            return !!(recorded && recorded.files && recorded.files["b-rolls/clip.mp4"]);
        });
        app.byId.btnPause.onclick();

        var other = path.join(elsewhere, "other.prproj");
        app.context.resetProject(other);
        app.byId.btnScan.onclick();
        await waitFor("the panel to notice the project has no watch folders", function () {
            return statusOf(app) === "Not set up";
        });
        await new Promise(function (resolve) { setTimeout(resolve, 100); });

        assert.ok(readState(app).files["b-rolls/clip.mp4"], "the record survives on disk");
        assert.ok(/no watch folders/.test(app.byId.log.text()), "the log says why: " + app.byId.log.text());
        assert.deepEqual(fs.readdirSync(elsewhere), [], "nothing was written next to that project");
        assert.equal(readMemory(app, other), null, "and no memory was made up for it");
    } finally {
        app.stop();
        try { fs.rmSync(elsewhere, { recursive: true, force: true }); } catch (e) { /* temp */ }
    }
});

test("a project inside ads/ gets its sidecar on first sight, and the log says so", async function () {
    var app = boot({ files: { "b-rolls/clip.mp4": 50 } });
    try {
        await whenReady(app);
        await waitFor("the sidecar to be created", function () {
            return fs.existsSync(watchconfig.sidecarPath(app.projectPath));
        });
        var doc = JSON.parse(fs.readFileSync(watchconfig.sidecarPath(app.projectPath), "utf8"));
        assert.equal(doc.folders.length, 1);
        assert.deepEqual(doc.folders[0].target, { kind: "root" });
        assert.equal(doc.folders[0].looseFilesBin, "ads");
        assert.ok(app.byId.log.text().indexOf("Created test.binsync.json from the old ads/ setup") >= 0,
            app.byId.log.text());
    } finally {
        app.stop();
    }
});

test("a project anywhere with its own sidecar mirrors the folder it names", async function () {
    var elsewhere = fs.mkdtempSync(path.join(require("os").tmpdir(), "binsync-anywhere-"));
    var app = boot({
        files: { "b-rolls/clip.mp4": 50, "loose.png": 20 },
        projectPath: path.join(elsewhere, "Edit.prproj"),
        legacyRoot: path.join(elsewhere, "not-ads"),
        sidecar: function (root) {
            var doc = watchconfig.emptyDoc();
            doc.folders.push({
                id: "f-123abc", path: root.split(path.sep).join("/"), pathMode: "absolute", enabled: true,
                target: { kind: "root" }, subfolders: "nest", looseFilesBin: "Loose", label: null,
                imageSequences: false, allowedExtensions: null, ignoreFolders: [], revision: 1
            });
            return doc;
        }
    });
    try {
        await whenReady(app);
        await waitFor("both files to be imported", function () { return app.context.allClips().length === 2; });
        app.byId.btnPause.onclick();
        assert.ok(app.context.itemAt("b-rolls", "clip.mp4"));
        assert.ok(app.context.itemAt("Loose", "loose.png"), "loose files go to the folder's own loose-files bin");
        await waitFor("the memory to be keyed by the folder's id", function () {
            var recorded = readMemory(app);
            return recorded && recorded.folders["f-123abc"] &&
                Object.keys(recorded.folders["f-123abc"].files).length === 2;
        });
    } finally {
        app.stop();
        try { fs.rmSync(elsewhere, { recursive: true, force: true }); } catch (e) { /* temp */ }
    }
});

test("every log line also lands in the day's panel log file, including the ones before startup", async function () {
    var app = boot({ files: { "b-rolls/clip.mp4": 50 } });
    try {
        await whenReady(app);
        var d = new Date();
        function p(n) { return (n < 10 ? "0" : "") + n; }
        var file = path.join(app.stateDir, "logs",
            "panel-" + d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + ".log");
        await waitFor("the log file to hold the startup lines", function () {
            if (!fs.existsSync(file)) { return false; }
            var text = fs.readFileSync(file, "utf8");
            return text.indexOf("Bridge ready") >= 0 && text.indexOf("Escape self-test") >= 0;
        });
        var first = fs.readFileSync(file, "utf8").split("\n")[0];
        assert.match(first, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /, "each line is timestamped: " + first);
    } finally {
        app.stop();
    }
});

test("Export index writes the project index in the dry run's format", async function () {
    var app = boot({
        files: { "b-rolls/clip.mp4": 50 },
        items: [{ rel: "b-rolls/clip.mp4", binPath: "b-rolls" }]
    });
    try {
        await whenReady(app);
        app.byId.btnExportIndex.onclick();
        var file = path.join(app.stateDir, "index-" + memory.projectKey(app.projectPath) + ".tsv");
        await waitFor("the index file", function () { return fs.existsSync(file); });
        var project = require("../extension/engine/protocol").parseIndex(fs.readFileSync(file, "utf8"));
        assert.equal(project.items.length, 1);
        assert.equal(project.items[0].binPath, "b-rolls");
        assert.equal(project.items[0].mediaPath, path.join(app.root, "b-rolls", "clip.mp4"));
        assert.ok(project.bins.indexOf("b-rolls") >= 0);
    } finally {
        app.stop();
    }
});

test("a sidecar with two folders mirrors both; one going offline leaves the other working", async function () {
    var folders = require("./helpers/folders");
    var elsewhere = fs.mkdtempSync(path.join(require("os").tmpdir(), "binsync-two-"));
    var app = boot({
        files: { "SFX/Hits/a.wav": 10, "SFX/b.wav": 10, "Footage/Day1/c.mp4": 10, "Footage/Day1/Sub/d.mp4": 10 },
        projectPath: path.join(elsewhere, "Two.prproj"),
        legacyRoot: path.join(elsewhere, "not-ads"),
        sidecar: function (root) {
            var doc = watchconfig.emptyDoc();
            doc.folders.push(folders.entry(path.join(root, "SFX"), { target: { kind: "wrapper", binName: "SFX" }, looseFilesBin: null }, "f-sfx001"));
            doc.folders.push(folders.entry(path.join(root, "Footage"), { target: { kind: "bin", binPath: "Shoot" },
                                                                         subfolders: "flatten", looseFilesBin: null }, "f-foot01"));
            return doc;
        }
    });
    try {
        await whenReady(app);
        await waitFor("all four files to be imported", function () { return app.context.allClips().length === 4; });
        await waitFor("both folders to be counted", function () { return panel.textOf(app.byId.statusDetail) === "4 files from 2 folders · last change just now"; });
        assert.deepEqual(app.context.allBins(), ["SFX", "SFX/Hits", "Shoot"]);
        assert.ok(app.context.itemAt("SFX/Hits", "a.wav"));
        assert.ok(app.context.itemAt("Shoot", "d.mp4"));
        /* The mirror keeps running (Pause would stop Scan now too); the test scans by hand as well. */

        /* Footage goes away (an unplugged drive looks exactly like this). */
        fs.renameSync(path.join(app.root, "Footage"), path.join(app.root, "Footage-away"));
        fs.writeFileSync(path.join(app.root, "SFX", "new.wav"), fixture.fileOf("new.wav", 10));
        fixture.ageTree(app.root, 60);
        await waitFor("the new SFX file to arrive while Footage is offline", function () {
            app.byId.btnScan.onclick();
            return app.context.itemAt("SFX", "new.wav") !== null;
        });
        assert.ok(/Footage.*offline/.test(app.byId.log.text()), "the log says which folder is offline: " + app.byId.log.text());
        assert.equal(needsYou(app).indexOf("deleted from"), -1, "and nothing of Footage is proposed for removal");

        fs.renameSync(path.join(app.root, "Footage-away"), path.join(app.root, "Footage"));
        await waitFor("Footage to come back", function () {
            app.byId.btnScan.onclick();
            return /Footage.*back/.test(app.byId.log.text());
        });
        await new Promise(function (resolve) { setTimeout(resolve, 300); });
        assert.equal(app.context.allClips().length, 5, "no duplicates after it comes back");

        var recorded = readMemory(app);
        assert.deepEqual(Object.keys(recorded.folders).sort(), ["f-foot01", "f-sfx001"], "one memory block per folder");
    } finally {
        app.stop();
        try { fs.rmSync(elsewhere, { recursive: true, force: true }); } catch (e) { /* temp */ }
    }
});

test("the panel boots from a plain copy of the extension folder and starts a mirroring cycle", async function () {
    var copyParent = fs.mkdtempSync(path.join(require("os").tmpdir(), "binsync-installed-"));
    var installed = path.join(copyParent, "com.rishabh.binsync");
    fs.cpSync(EXTENSION, installed, { recursive: true });
    var app = boot({ extensionDir: installed });
    try {
        await whenReady(app);

        assert.equal(app.window.__binsyncUi !== undefined, true, "ui.js loaded");
        assert.ok(app.window.__adobe_cep__.loadedJsx >= 1, "the panel loaded the host layer itself");
        /* It starts by itself (ADR 0005): there is no Start to press. */
        await waitFor("the files to be imported", function () {
            return app.context.allClips().length >= 2;
        });
        assert.ok(app.context.itemAt("b-rolls", "clip.mp4"), "imported and placed in the right bin");
        assert.ok(app.context.itemAt("statics", "poster.png"));
        await waitForStatus(app, function (s) { return s === "Up to date"; }, "the mirror to finish");
        assert.equal(panel.textOf(app.byId.statusDetail), "2 files from 1 folder · last change just now", "the panel shows its work");

        app.byId.btnPause.onclick();
        assert.equal(statusOf(app), "Paused");
    } finally {
        app.stop();
        fs.rmSync(copyParent, { recursive: true, force: true });
    }
});

/* "the panel shows a question, and the button in the list gets the removal done" is now "Remove all removes
   every item in the group in one go" in panel-needsyou.test.js (redesign phase 3), double-click check included. */

test("a file moved on disk whose old item is offline: asked as Moved, and yes re-points the item", async function () {
    /* B2A4_26's case: the item was imported before the mirror ever ran, then its file was moved. */
    var app = boot({
        files: { "refs/extra/girl 1.mp4": 50, "b-rolls/clip.mp4": 50 },
        items: [{ rel: "refs/girl 1.mp4", binPath: "refs" }]
    });
    try {
        await whenReady(app);
        await waitFor("the question to appear", function () {
            app.byId.btnScan.onclick();
            return / moved from /.test(needsYou(app));
        });
        var rendered = needsYou(app);
        assert.ok(rendered.indexOf("girl 1.mp4 moved from refs to extra in " + path.basename(app.root)) >= 0, rendered);
        assert.ok(rendered.indexOf("Following the move keeps every clip in your sequences linked.") >= 0, "says why in plain words: " + rendered);
        function copies() {
            return app.context.allClips().filter(function (c) { return c.name === "girl 1.mp4"; }).length;
        }
        assert.equal(copies(), 1, "not imported a second time");

        panel.findButton(app.byId.needsYou, "Follow the move").onclick();

        await waitFor("the item to point at the new place", function () {
            var moved = app.context.itemAt("refs", "girl 1.mp4");
            return !!moved && moved.mediaPath === path.join(app.root, "refs", "extra", "girl 1.mp4");
        });
        app.byId.btnScan.onclick();
        await new Promise(function (r) { setTimeout(r, 50); });
        assert.equal(copies(), 1, "and still no second copy");
    } finally {
        app.byId.btnPause.onclick();
        app.stop();
    }
});

/* ---------- step 6: the folder list, auto-start, unwatch ---------- */

function findAll(node, predicate, out) {
    var list = out || [];
    if (predicate(node)) { list.push(node); }
    (node.children || []).forEach(function (child) { findAll(child, predicate, list); });
    return list;
}

function buttonIn(node, pattern) {
    var found = findAll(node, function (n) { return n.tagName === "button" && pattern.test(n.textContent); });
    return found[0] || null;
}

function fieldIn(node, name) {
    var found = findAll(node, function (n) { return n.name === name; });
    return found[0] || null;
}

function sidecarOf(app) {
    var file = watchconfig.sidecarPath(app.projectPath);
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
}

test("the folder list shows each watch folder, and a row opens an editor that writes to the sidecar", async function () {
    var app = bootWithSfx();
    try {
        await whenReady(app);
        await waitFor("the folder row", function () { return /SFX/.test(app.byId.folders.text()); });
        var row = findAll(app.byId.folders, function (n) { return n.folderId === "f-sfx001"; })[0];
        assert.ok(row, "the row carries its folder id");
        assert.ok(/nest/.test(app.byId.folders.text()), "the subfolder mode is shown: " + app.byId.folders.text());

        row.onclick();
        var mode = fieldIn(app.byId.folders, "subfolders");
        assert.ok(mode, "the editor has a subfolder control");
        mode.value = "flatten";
        mode.onchange();
        await waitFor("the sidecar to hold the edit", function () {
            var doc = sidecarOf(app);
            return doc && doc.folders[0].subfolders === "flatten";
        });
        assert.equal(sidecarOf(app).folders[0].revision, 2, "a placement change is a new revision");

        var label = fieldIn(app.byId.folders, "label");
        label.value = "5";
        label.onchange();
        await waitFor("the label to be saved", function () { return sidecarOf(app).folders[0].label === 5; });
    } finally {
        app.stop();
    }
});

test("adding an overlapping folder is refused and the sidecar is left as it was", async function () {
    var app = bootWithSfx();
    try {
        await whenReady(app);
        var before = fs.readFileSync(watchconfig.sidecarPath(app.projectPath), "utf8");
        app.picker.next = app.root;                                 /* the parent of SFX */
        app.byId.btnAddFolder.onclick();
        await waitFor("the refusal", function () { return /overlaps/.test(app.byId.folderNote.textContent); });
        assert.equal(fs.readFileSync(watchconfig.sidecarPath(app.projectPath), "utf8"), before);

        app.picker.next = path.join(app.root, "SFX", "Hits");      /* a child of SFX */
        app.byId.btnAddFolder.onclick();
        await waitFor("the second refusal", function () {
            return /overlaps/.test(app.byId.folderNote.textContent) && app.picker.calls === 2;
        });
        assert.equal(fs.readFileSync(watchconfig.sidecarPath(app.projectPath), "utf8"), before);
    } finally {
        app.stop();
    }
});

test("a folder inside the project's folder is saved relative, one outside absolute (by button and by drop)", async function () {
    var outside = fs.mkdtempSync(path.join(require("os").tmpdir(), "binsync-outside-"));
    var app = boot({
        files: { "media/SFX/a.wav": 10 },
        projectPath: undefined,
        legacyRoot: path.join(outside, "not-ads")
    });
    try {
        await whenReady(app);
        assert.equal(sidecarOf(app), null, "no sidecar to begin with");

        app.picker.next = path.join(app.root, "media", "SFX");
        app.byId.btnAddFolder.onclick();
        await waitFor("the first folder", function () { var d = sidecarOf(app); return d && d.folders.length === 1; });
        var first = sidecarOf(app).folders[0];
        assert.equal(first.pathMode, "relative");
        assert.equal(first.path, "media/SFX");
        assert.deepEqual(first.target, { kind: "wrapper", binName: "SFX" }, "default target: a wrapper bin named after it");
        assert.equal(first.subfolders, "nest");

        /* Dropped from Explorer: the event carries the folder's absolute path (spike S7). */
        var prevented = 0;
        app.window.dispatch("drop", {
            preventDefault: function () { prevented++; },
            dataTransfer: { files: [{ path: outside, name: path.basename(outside) }] }
        });
        await waitFor("the dropped folder", function () { var d = sidecarOf(app); return d && d.folders.length === 2; });
        assert.ok(prevented >= 1, "the drop does not navigate the panel away");
        var second = sidecarOf(app).folders[1];
        assert.equal(second.pathMode, "absolute");
        assert.equal(second.path, outside.split(path.sep).join("/"));
    } finally {
        app.stop();
        try { fs.rmSync(outside, { recursive: true, force: true }); } catch (e) { /* temp */ }
    }
});

test("'Watch this project's folder' adds it as a wrapper bin, and refuses when it would overlap", async function () {
    var lone = fs.mkdtempSync(path.join(require("os").tmpdir(), "binsync-lone-"));
    var app = boot({ files: { "a.wav": 10 }, projectPath: path.join(lone, "Lone.prproj"), legacyRoot: path.join(lone, "x") });
    var app2 = null;
    try {
        await whenReady(app);
        app.byId.btnWatchProjectFolder.onclick();
        await waitFor("the folder", function () { var d = sidecarOf(app); return d && d.folders.length === 1; });
        var f = sidecarOf(app).folders[0];
        assert.equal(f.path, ".");
        assert.equal(f.pathMode, "relative");
        assert.deepEqual(f.target, { kind: "wrapper", binName: path.basename(lone) });

        app2 = bootWithSfx({ projectPath: undefined });
        await whenReady(app2, "the second panel to become ready");
        var before = fs.readFileSync(watchconfig.sidecarPath(app2.projectPath), "utf8");
        app2.byId.btnWatchProjectFolder.onclick();              /* the project sits in root, which holds SFX */
        await waitFor("the refusal", function () { return /overlaps/.test(app2.byId.folderNote.textContent); });
        assert.equal(fs.readFileSync(watchconfig.sidecarPath(app2.projectPath), "utf8"), before);
    } finally {
        app.stop();
        if (app2) { app2.stop(); }
        try { fs.rmSync(lone, { recursive: true, force: true }); } catch (e) { /* temp */ }
    }
});

test("a project the mirror has run on before starts by itself after the supervisor's first look", async function () {
    var app = bootWithSfx({
        before: function (env) {
            var m = memory.emptyMemory(env.projectPath);
            m.lastStartedAt = Date.now() - 86400000;
            memory.save(env.stateDir, m);
        }
    });
    try {
        await waitForStatus(app, function (s) { return s === "Up to date"; }, "the mirror to start by itself");
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 2; });
        assert.ok(/Mirror started/.test(app.byId.log.text()));
        assert.ok(!/Preview \(nothing applied\)/.test(app.byId.log.text()), "no Preview first");
        app.byId.btnPause.onclick();
    } finally {
        app.stop();
    }
});

/* Rewrites "a project the mirror has never run on gets a Preview and waits for Start; Start remembers it"
   (ADR 0005: the first-time Preview gate is gone). */
test("a project with watch folders starts by itself when opened, even if the mirror never ran on it", async function () {
    var app = bootWithSfx();
    try {
        assert.equal(fs.existsSync(memory.memoryPath(app.stateDir, app.projectPath)), false, "never run on before");
        await waitFor("the files to arrive by themselves", function () { return app.context.allClips().length === 2; });
        await waitForStatus(app, function (s) { return s === "Up to date"; }, "Up to date");
        assert.ok(!/Preview \(nothing applied\)/.test(app.byId.log.text()), "no Preview first");
        app.byId.btnPause.onclick();
    } finally {
        app.stop();
    }
});

/* Rewrites "adding a folder before Start runs the Preview again, so it covers every folder" (ADR 0005:
   no Preview gate, so there is nothing to run again). */
test("adding a folder starts the mirror: its files arrive without pressing anything", async function () {
    var lone = fs.mkdtempSync(path.join(require("os").tmpdir(), "binsync-add-"));
    var app = boot({ files: { "SFX/a.wav": 10, "SFX/Hits/b.wav": 10 }, projectPath: path.join(lone, "Edit.prproj"),
                     legacyRoot: path.join(lone, "not-ads") });
    try {
        await waitForStatus(app, function (s) { return s === "Not set up"; }, "Not set up");
        await waitFor("Choose a folder… to switch on", function () { return app.byId.btnChooseFolder.disabled === false; });
        app.picker.next = path.join(app.root, "SFX");
        app.byId.btnChooseFolder.onclick();
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 2; });
        assert.ok(app.context.itemAt("SFX/Hits", "b.wav"), "in the bins its subfolders make");
        await waitForStatus(app, function (s) { return s === "Up to date"; }, "Up to date");
        app.byId.btnPause.onclick();
    } finally {
        app.stop();
        try { fs.rmSync(lone, { recursive: true, force: true }); } catch (e) { /* temp */ }
    }
});

/* Rewrites "switching to a never-seen project while running stops the mirror and previews instead"
   (ADR 0005: no Preview gate; L6: each project keeps its own pause). */
test("switching to another project follows that project's own pause", async function () {
    var app = bootWithSfx({
        before: function (env) {
            var m = memory.emptyMemory(path.join(path.dirname(env.projectPath), "Paused.prproj"));
            m.pausedAt = Date.now() - 3600000;
            memory.save(env.stateDir, m);
        }
    });
    try {
        await waitFor("the mirror to start by itself", function () { return app.context.allClips().length === 2; });

        var paused = path.join(app.elsewhere, "Paused.prproj");
        fs.copyFileSync(watchconfig.sidecarPath(app.projectPath), watchconfig.sidecarPath(paused));
        app.context.resetProject(paused);
        await waitForStatus(app, function (s) { app.supervise(); return s === "Paused"; }, "the paused project to say Paused");
        /* Past one full check (3 s in these tests): a mirror left running would have imported by now. */
        await new Promise(function (resolve) { setTimeout(resolve, 3500); });
        assert.equal(app.context.allClips().length, 0, "nothing imported into a project paused here");
        assert.equal(statusOf(app), "Paused");

        var fresh = path.join(app.elsewhere, "Fresh.prproj");
        fs.copyFileSync(watchconfig.sidecarPath(app.projectPath), watchconfig.sidecarPath(fresh));
        app.context.resetProject(fresh);
        await waitFor("a project that is not paused to mirror", function () { app.supervise(); return app.context.allClips().length === 2; });
        app.byId.btnPause.onclick();
    } finally {
        app.stop();
    }
});

async function mirrorSfx(app) {
    await whenReady(app);
    await waitFor("both files imported and recorded", function () {
        var recorded = readState(app);
        return app.context.allClips().length === 2 && recorded && Object.keys(recorded.files).length === 2;
    });
    app.byId.btnPause.onclick();
}

function stopWatching(app) {
    var row = findAll(app.byId.folders, function (n) { return n.folderId === "f-sfx001"; })[0];
    row.onclick();
    var remove = buttonIn(app.byId.folders, /^Stop watching/);
    assert.ok(remove, "the editor offers Stop watching");
    remove.onclick();
}

test("unwatch -> Keep everything: the folder leaves the sidecar, its memory goes, the project is untouched", async function () {
    var app = bootWithSfx();
    try {
        await mirrorSfx(app);
        var bins = app.context.allBins();
        stopWatching(app);
        await waitFor("the folder to leave the sidecar", function () { return sidecarOf(app).folders.length === 0; });
        await waitFor("the question", function () { return /You stopped watching SFX/.test(needsYou(app)); });

        buttonIn(app.byId.needsYou, /^Keep everything/).onclick();
        await waitFor("the question to go", function () { return !/You stopped watching/.test(needsYou(app)); });
        var recorded = readMemory(app);
        assert.equal(recorded.folders["f-sfx001"], undefined, "the memory block is deleted");
        assert.deepEqual(recorded.pending.unwatch, {});
        assert.equal(app.context.allClips().length, 2, "the items stay");
        assert.deepEqual(app.context.allBins(), bins, "the bins stay");
    } finally {
        app.stop();
    }
});

test("unwatch -> Remove: unused items go, an in-use one is refused with Remove anyway, a hand-made bin survives", async function () {
    var app = bootWithSfx();
    try {
        await mirrorSfx(app);
        var used = app.context.itemAt("SFX", "a.wav");
        app.context.addSequenceWith([used]);
        var sfxBin = app.context.root.children.filter(function (c) { return c.type === 2 && c.name === "SFX"; })[0];
        sfxBin.createBin("Mine");                                   /* made by hand inside the target */

        stopWatching(app);
        await waitFor("the question", function () { return /You stopped watching SFX/.test(needsYou(app)); });
        var removeAll = buttonIn(app.byId.needsYou, /^Remove 2 items and 2 bins/);
        assert.ok(removeAll, "the question says what it removes: " + needsYou(app));
        removeAll.onclick();

        await waitFor("the unused item to go", function () { return app.context.itemAt("SFX/Hits", "b.wav") === null; });
        await waitFor("the refusal to be listed", function () { return /a\.wav/.test(needsYou(app)) &&
                                                                       buttonIn(app.byId.needsYou, /^Remove anyway: a\.wav/); });
        assert.ok(app.context.itemAt("SFX", "a.wav"), "the item on a timeline is still there");
        assert.ok(app.context.allBins().indexOf("SFX/Mine") >= 0, "the hand-made bin survives");
        assert.equal(app.context.allBins().indexOf("SFX/Hits"), -1, "the emptied mirror bin is gone");
        assert.ok(needsYou(app).indexOf("Kept because they're used in a sequence: a.wav.") >= 0,
                  "the card says why it was kept: " + needsYou(app));

        buttonIn(app.byId.needsYou, /^Remove anyway: a\.wav/).onclick();
        await waitFor("the forced removal", function () { return app.context.itemAt("SFX", "a.wav") === null; });
        await waitFor("the question to be finished", function () { return !/You stopped watching/.test(needsYou(app)); });
        assert.ok(app.context.allBins().indexOf("SFX/Mine") >= 0, "still there");
        assert.ok(app.context.allBins().indexOf("SFX") >= 0, "and so is the bin that holds it");
        assert.deepEqual(readMemory(app).pending.unwatch, {});
    } finally {
        app.stop();
    }
});

test("text from disk is shown as text: a bin name that looks like markup stays a string", async function () {
    var app = bootWithSfx({ binName: "<img src=x onerror=alert(1)>" });
    try {
        await whenReady(app);
        await waitFor("the row", function () { return /<img src=x onerror=alert\(1\)>/.test(app.byId.folders.text()); });
        var withHtml = findAll(app.byId.folders, function (n) { return n.innerHTML !== undefined; });
        assert.deepEqual(withHtml, [], "nothing in the folder list is set through innerHTML");
        var ui = fs.readFileSync(path.join(EXTENSION, "js", "ui.js"), "utf8");
        assert.equal(/innerHTML/.test(ui.replace(/\/\*[\s\S]*?\*\//g, "")), false, "ui.js never uses innerHTML");
    } finally {
        app.stop();
    }
});

/* ---------- step 7 ---------- */

test("an image sequence lands as one clip, gets the folder's colour, and a longer run asks before it is re-read", async function () {
    var folders = require("./helpers/folders");
    var files = {};
    for (var n = 1; n <= 5; n++) { files["Shots/frame_00" + n + ".png"] = 10; }
    var elsewhere = fs.mkdtempSync(path.join(require("os").tmpdir(), "binsync-s7-"));
    var app = boot({
        files: files,
        projectPath: path.join(elsewhere, "Edit.prproj"),
        legacyRoot: path.join(elsewhere, "not-ads"),
        sidecar: function (root) {
            var doc = watchconfig.emptyDoc();
            doc.folders.push(folders.entry(path.join(root, "Shots"),
                { target: { kind: "wrapper", binName: "Shots" }, looseFilesBin: null, label: 4, imageSequences: true }, "f-shots1"));
            return doc;
        },
        before: function (env) {
            var m = memory.emptyMemory(env.projectPath);
            m.lastStartedAt = Date.now() - 86400000;
            memory.save(env.stateDir, m);
        }
    });
    try {
        await waitForStatus(app, function (s) { return s === "Up to date"; }, "the mirror to start by itself");
        await waitFor("the sequence clip", function () { return app.context.itemAt("Shots", "frame_001.png"); });
        var clip = app.context.itemAt("Shots", "frame_001.png");
        assert.equal(app.context.allClips().length, 1, "five frames, one clip");
        assert.equal(clip.numberedStills, true);
        await waitFor("the folder's colour", function () { return clip.getColorLabel() === 4; });
        assert.ok(app.context.events.some(function (e) { return /^Bin Sync: 1 imported into Shots/.test(e.message); }),
                  JSON.stringify(app.context.events));

        for (var m = 6; m <= 8; m++) { fs.writeFileSync(path.join(app.root, "Shots", "frame_00" + m + ".png"), "x"); }
        await waitFor("the question", function () { return /grew from 5 to 8 frames/.test(needsYou(app)); });
        assert.equal(app.context.log.indexOf("changeMediaPath:frame_001.png"), -1, "nothing re-read before the yes");
        buttonIn(app.byId.needsYou, /^Update the clip/).onclick();
        await waitFor("the re-read", function () { return app.context.log.indexOf("changeMediaPath:frame_001.png") >= 0; });
        await waitFor("the answer to be settled", function () {
            var block = readMemory(app).folders["f-shots1"];
            var seq = block.sequences[Object.keys(block.sequences)[0]];
            return seq.importedFrames === 8 && !/grew from/.test(needsYou(app));
        });
        assert.equal(app.context.allClips().length, 1);
        app.byId.btnPause.onclick();
    } finally {
        app.stop();
        try { fs.rmSync(elsewhere, { recursive: true, force: true }); } catch (e) { /* temp */ }
    }
});

/* ---------- step 9: bins you rename or delete in Premiere (D13), re-file (D12) ---------- */

function seenBefore(env) {
    var m = memory.emptyMemory(env.projectPath);
    m.lastStartedAt = Date.now() - 86400000;
    memory.save(env.stateDir, m);
}

async function runningSfx() {
    var app = bootWithSfx({ before: seenBefore });
    await waitForStatus(app, function (s) { return s === "Up to date"; }, "the mirror to start by itself");
    await waitFor("both files imported and recorded", function () {
        var recorded = readState(app);
        return app.context.allClips().length === 2 && recorded && Object.keys(recorded.files).length === 2;
    });
    return app;
}

function newFile(app, rel) {
    var full = path.join(app.root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, fixture.fileOf(rel, 10));
    var old = new Date(Date.now() - 60000);
    fs.utimesSync(full, old, old);
}

test("a mirror bin you rename in Premiere is followed: the log says so and a new file lands in it", async function () {
    var app = await runningSfx();
    try {
        app.context.binAt("SFX").name = "Sound FX";
        newFile(app, "SFX/Hits/c.wav");
        await waitFor("the new file in the renamed bin", function () {
            app.byId.btnScan.onclick();
            return app.context.itemAt("Sound FX/Hits", "c.wav");
        });
        assert.ok(/Following your rename: SFX → Sound FX/.test(app.byId.log.text()), app.byId.log.text());
        assert.equal(app.context.allBins().indexOf("SFX"), -1, "the old name is not rebuilt");
        var block = readState(app);
        assert.deepEqual(block.binAliases, { "SFX": "Sound FX" });
        assert.equal(block.files["a.wav"].binPath, "Sound FX");
        assert.equal(needsYou(app), "", "no questions about the items that came along");
        app.byId.btnPause.onclick();
    } finally {
        app.stop();
    }
});

/* Rewrites "a mirror bin you delete in Premiere pauses its folder with Recreate / Stop watching…"
   (redesign phase 3): asked under Needs you, and the row says "Its bin was deleted", not Paused (Q2). */
test("a folder whose bin was deleted is asked under Needs you with Recreate and Stop watching; Recreate brings the files back", async function () {
    var app = await runningSfx();
    try {
        app.context.binAt("SFX").deleteBin();
        app.byId.btnScan.onclick();
        await waitFor("the folder to pause", function () {
            var doc = sidecarOf(app);
            return doc.folders[0].enabled === false && doc.folders[0].pausedReason === "bin-deleted";
        });
        await waitFor("Needs you to offer Recreate the bin", function () { return buttonIn(app.byId.needsYou, /^Recreate the bin$/); });
        var asked = needsYou(app);
        assert.ok(asked.indexOf("The bin \"SFX\" was deleted in your project") >= 0, asked);
        assert.ok(asked.indexOf("Bin Sync stopped adding to it. Recreate the bin to bring its files back, or stop watching SFX.") >= 0, asked);
        assert.ok(buttonIn(app.byId.needsYou, /^Stop watching…$/), "and Stop watching…");
        assert.equal(statusOf(app), "1 thing needs you");
        var row = textOf(app.byId.folders);
        assert.ok(row.indexOf("Its bin was deleted") >= 0, "the row says why: " + row);
        assert.ok(!/paused/i.test(row), "and does not call it Paused: " + row);
        assert.equal(buttonIn(app.byId.folders, /^Recreate/), null, "the question is asked once, under Needs you");
        assert.ok(/deleted SFX in the project/.test(app.byId.log.text()), app.byId.log.text());

        app.byId.btnScan.onclick();
        await new Promise(function (resolve) { setTimeout(resolve, 200); });
        assert.equal(app.context.allClips().length, 0, "nothing reimported while it waits for you");

        buttonIn(app.byId.needsYou, /^Recreate the bin$/).onclick();
        await waitFor("the files back in a new SFX bin", function () {
            app.byId.btnScan.onclick();
            return app.context.itemAt("SFX", "a.wav") && app.context.itemAt("SFX/Hits", "b.wav");
        });
        var doc = sidecarOf(app);
        assert.equal(doc.folders[0].enabled, true);
        assert.equal(doc.folders[0].pausedReason, undefined);
        assert.deepEqual(readState(app).deletedBins, {});
        app.byId.btnPause.onclick();
    } finally {
        app.stop();
    }
});

test("after a deleted bin, Stop watching forgets the folder and keeps the project as it is", async function () {
    var app = await runningSfx();
    try {
        app.context.binAt("SFX/Hits").deleteBin();
        app.byId.btnScan.onclick();
        await waitFor("Needs you to offer Stop watching…", function () { return buttonIn(app.byId.needsYou, /^Stop watching…$/); });
        buttonIn(app.byId.needsYou, /^Stop watching…$/).onclick();
        await waitFor("the folder to leave the sidecar", function () { return sidecarOf(app).folders.length === 0; });
        var recorded = readMemory(app);
        assert.equal(recorded.folders["f-sfx001"], undefined);
        assert.deepEqual(recorded.pending.unwatch, {}, "nothing left to ask");
        assert.ok(app.context.itemAt("SFX", "a.wav"), "what is left in the project stays");
    } finally {
        app.stop();
    }
});

test("switching nest to flatten asks 'This moves 1 item already in your project'; New files only keeps it, and a new file lands in the flattened bin", async function () {
    var app = await runningSfx();
    try {
        var row = findAll(app.byId.folders, function (n) { return n.folderId === "f-sfx001"; })[0];
        row.onclick();
        var mode = fieldIn(app.byId.folders, "subfolders");
        mode.value = "flatten";
        mode.onchange();
        await waitFor("the question", function () {
            app.byId.btnScan.onclick();
            return /This moves 1 item already in your project/.test(needsYou(app));
        });
        assert.ok(app.context.itemAt("SFX/Hits", "b.wav"), "nothing moved before the answer");

        buttonIn(app.byId.needsYou, /^New files only/).onclick();
        await waitFor("the revision to be settled", function () { return readState(app).appliedRevision === 2; });
        newFile(app, "SFX/Hits/n.wav");
        await waitFor("the new file", function () {
            app.byId.btnScan.onclick();
            return app.context.itemAt("SFX", "n.wav");
        });
        assert.ok(app.context.itemAt("SFX/Hits", "b.wav"), "the old item stays where it was");
        assert.ok(!/This moves/.test(needsYou(app)), "asked once");
        app.byId.btnPause.onclick();
    } finally {
        app.stop();
    }
});
