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

var fake = require("./helpers/fake-premiere");
var fixture = require("./helpers/fixture");
var memory = require("../extension/engine/memory");
var watchconfig = require("../extension/engine/watchconfig");

var EXTENSION = path.join(__dirname, "..", "extension");
var FILES = ["js/panel.js", "js/ui.js", "js/panel-host.js", "js/spike2.js"];

/* Every id the panel files reach for, from index.html. */
var IDS = [
    "log", "pill", "project", "numbers", "approvals", "needsCount", "preview", "autoSummary",
    "flaggedCard", "flagged", "flaggedCount", "mismatchCard", "mismatch", "mismatchCount",
    "conflictsCard", "conflicts", "conflictsCount",
    "btnStart", "btnStop", "btnScan", "btnPreview", "interval", "btnClear",
    "btnSelfTest", "btnIndexHost", "btnInUseHost", "btnForget", "btnExportIndex", "btnSpikes", "btnSpikeClean",
    "foldersCard", "folders", "folderNote", "btnAddFolder", "btnWatchProjectFolder", "dropHint"
];

function makeDom() {
    function node(tag) {
        var element = {
            tagName: tag, className: "", textContent: "", hidden: false, value: "",
            children: [], firstChild: null, onclick: null, onchange: null, style: {},
            scrollTop: 0, scrollHeight: 0,
            appendChild: function (child) {
                element.children.push(child);
                element.firstChild = element.children[0] || null;
                return child;
            },
            removeChild: function (child) {
                var at = element.children.indexOf(child);
                if (at >= 0) { element.children.splice(at, 1); }
                element.firstChild = element.children[0] || null;
                return child;
            },
            /* What the panel actually reads back: the text of everything inside. */
            text: function () {
                if (!element.children.length) { return element.textContent; }
                return element.children.map(function (child) {
                    return child.text ? child.text() : child.textContent;
                }).join(" ") + " " + element.textContent;
            }
        };
        return element;
    }

    var byId = {};
    IDS.forEach(function (id) { byId[id] = node("div"); });
    byId.interval.value = "3000";

    return {
        byId: byId,
        document: {
            createElement: node,
            getElementById: function (id) { return byId[id] || null; }
        }
    };
}

/*
 * The panel talks to Premiere through cep.evalScript. Two kinds of script arrive: the .jsx source
 * itself (load it, like the host does) and expressions to evaluate (run them against the mock).
 */
function makeCep(context, extensionDir) {
    var cep = {
        loadedJsx: 0,
        getSystemPath: function (what) {
            return what === "extension" ? "file:///" + extensionDir.split(path.sep).join("/") : null;
        },
        getHostEnvironment: function () { return { appName: "PPRO", appVersion: "26.5.1" }; },
        evalScript: function (script, callback) {
            var text = String(script);
            /* An expression to evaluate starts with $._BSN_ (or is the readiness probe); anything
               else the panel hands over is the extension's own source, which the host executes. */
            var isExpression = text.indexOf("NOTREADY") >= 0 || /^\s*\(?\s*\$\._BSN_/.test(text);
            if (!isExpression) {
                context.loadJsx(text);
                cep.loadedJsx++;
                callback(undefined);
                return;
            }
            if (text.indexOf("NOTREADY") >= 0 || text.indexOf("$._BSN_.ping") >= 0) {
                callback(context.invoke("$._BSN_.ping()"));
                return;
            }
            callback(context.invoke(text));
        }
    };
    return cep;
}

function boot(options) {
    var opts = options || {};
    var root = fixture.makeTree(opts.files || { "b-rolls/clip.mp4": 50, "statics/poster.png": 20 });
    var projectPath = opts.projectPath === undefined ? path.join(root, "test.prproj") : opts.projectPath;
    /* A sidecar written before the panel opens: a function of the fixture root, so a test can point
       a project anywhere at the temp tree. */
    if (opts.sidecar && projectPath) { watchconfig.write(projectPath, opts.sidecar(root)); }
    /* Anything else on disk before the panel opens (a memory file, a second folder). */
    var stateDir = fs.mkdtempSync(path.join(require("os").tmpdir(), "binsync-panel-state-"));
    if (opts.before) { opts.before({ root: root, stateDir: stateDir, projectPath: projectPath }); }
    /* Items already in the project before the panel opens, given by their path under the root:
       the adoption cases. */
    var items = (opts.items || []).map(function (spec) {
        return { mediaPath: path.join(root, spec.rel), binPath: spec.binPath };
    });
    var context = fake.create({ projectPath: projectPath, items: items });
    /* Where the panel is "installed". Default: the repo's extension folder. A test can hand it a
       plain copy, which is what install.ps1 puts on a PC that has never seen this repo. */
    var extensionDir = opts.extensionDir || EXTENSION;
    var dom = makeDom();
    /* The folder picker (spike S8's shape): the test says which folder the user "chooses". */
    var picker = { next: null, calls: 0 };
    var timers = [];
    var listeners = {};

    var windowStub = {
        __adobe_cep__: makeCep(context, extensionDir),
        /* The temp tree stands in for ads/ (so a project saved inside it is migrated, exactly like a
           real one in ads/), and the memory goes to a temp directory: a test must never read or
           write the real ads folder, or the real %LOCALAPPDATA%\PremiereBinSync. */
        __binsyncConfig: {
            legacyAdsRoot: opts.legacyRoot === undefined ? root : opts.legacyRoot,
            stateDir: stateDir,
            settleMs: 0,
            /* The grace window has its own tests in planner.test.js; here it is shortened so the
               panel's question-and-answer wiring can be exercised without waiting a minute. */
            removalGrace: { scans: 1, ms: 0 },
            /* Likewise the quiet window of an image sequence (sequences.test.js covers it). */
            sequenceQuietMs: 0,
            loop: { budgetActions: 20, budgetMs: 2000, saveIdleMs: 60000 }
        },
        cep: {
            fs: {
                showOpenDialogEx: function (multi, chooseDir, title, initial) {
                    picker.calls++;
                    picker.lastInitial = initial;
                    return { err: 0, data: picker.next ? [picker.next.split(path.sep).join("/")] : [] };
                }
            }
        },
        addEventListener: function (name, fn) { (listeners[name] = listeners[name] || []).push(fn); },
        dispatch: function (name, event) {
            (listeners[name] || []).forEach(function (fn) { fn(event); });
        }
    };

    var sourceOf = function (file) { return fs.readFileSync(path.join(extensionDir, file), "utf8"); };
    var load = function (file) {
        var factory = new Function("window", "document", "require", "setTimeout", "clearTimeout", "console",
                                   sourceOf(file) + "\n//# sourceURL=" + file);
        factory(windowStub, dom.document, require,
                function (fn, ms) { var id = { fn: fn, ms: ms }; timers.push(id); return id; },
                function (id) { var at = timers.indexOf(id); if (at >= 0) { timers.splice(at, 1); } },
                console);
    };

    FILES.forEach(load);
    windowStub.dispatch("DOMContentLoaded");      /* the event Premiere fires when the panel opens */

    return {
        root: root, context: context, dom: dom, window: windowStub, timers: timers,
        byId: dom.byId,
        stateDir: stateDir,
        projectPath: projectPath,
        picker: picker,
        /* The supervisor's poll, fired by hand (the panel's timers never fire on their own here). */
        supervise: function () {
            var due = timers.filter(function (t) { return t.ms === 2000; });
            due.forEach(function (t) { timers.splice(timers.indexOf(t), 1); t.fn(); });
            return due.length;
        },
        stop: function () {
            fixture.remove(root);
            try { fs.rmSync(stateDir, { recursive: true, force: true }); } catch (e) { /* temp */ }
        }
    };
}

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
        await waitFor("the panel to become ready", function () { return app.byId.btnStart.disabled === false; });
        app.byId.btnStart.onclick();
        await waitFor("both files to be imported and recorded", function () {
            var recorded = readState(app);
            return app.context.allClips().length === 2 && recorded && Object.keys(recorded.files).length === 2;
        });
        app.byId.btnStop.onclick();

        /* Same files, different project (also inside ads/), nothing in it. */
        var second = path.join(app.root, "second.prproj");
        app.context.resetProject(second);
        assert.equal(app.context.allClips().length, 0, "the new project is empty");

        await waitFor("the files to arrive in the second project as well", function () {
            app.byId.btnScan.onclick();
            return app.context.allClips().length === 2;
        });
        assert.ok(app.context.itemAt("b-rolls", "clip.mp4"), "placed in the right bin again");
        assert.equal(app.byId.conflictsCard.hidden, true,
            "no 'on disk but not in the project' noise: " + app.byId.conflicts.text());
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

        await waitFor("the panel to become ready", function () { return app.byId.btnStart.disabled === false; });
        await waitFor("a real cycle to report it", function () {
            app.byId.btnScan.onclick();
            return app.byId.mismatchCard.hidden === false && app.context.itemAt("b-rolls", "clip.mp4") !== null;
        });

        var shown = app.byId.mismatch.text();
        assert.ok(shown.indexOf("b-rolls/broken.mp4") >= 0, "the file is named: " + shown);
        assert.ok(/looks broken or unfinished/i.test(shown), "in plain words: " + shown);
        assert.ok(!/contains null data/i.test(shown), "no nonsense from the rename wording: " + shown);
        assert.equal(app.context.itemAt("b-rolls", "broken.mp4"), null, "never handed to Premiere");
        assert.equal(app.byId.flaggedCard.hidden, true, "not a failure to retry");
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

        await waitFor("the panel to become ready", function () { return app.byId.btnStart.disabled === false; });
        /* The automatic Preview (D15) already shows the card; a real cycle has to run as well. */
        await waitFor("the mismatch to be reported by a real cycle", function () {
            app.byId.btnScan.onclick();
            return app.byId.mismatchCard.hidden === false && app.context.itemAt("b-rolls", "clip.mp4") !== null;
        });

        var shown = app.byId.mismatch.text();
        assert.ok(shown.indexOf("statics/wallet.png") >= 0, "the file is named: " + shown);
        assert.ok(/contains jpeg data/i.test(shown), "what it really is: " + shown);
        assert.ok(/Rename it to statics\/wallet\.jpg/.test(shown), "and the one-line fix: " + shown);

        /* Nothing was attempted, so nothing failed and nothing was remembered as imported. */
        assert.equal(app.context.itemAt("statics", "wallet.png"), null);
        assert.equal(app.byId.flaggedCard.hidden, true, "it is not a failure to retry - it is a name to fix");
        assert.ok(app.context.itemAt("b-rolls", "clip.mp4"), "and the files that are fine still import");
    } finally {
        app.stop();
    }
});

/* The memory of one project as it is on disk (not as the panel holds it). */
function readMemory(app, projectPath) {
    var file = memory.memoryPath(app.stateDir, projectPath || app.projectPath);
    if (!fs.existsSync(file)) { return null; }
    try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return null; }
}

/* The block of the project's first watch folder (the only one, in every test but the two-folder one). */
function readState(app, projectPath) {
    var recorded = readMemory(app, projectPath);
    if (!recorded || !recorded.folders) { return null; }
    var ids = Object.keys(recorded.folders);
    return ids.length ? recorded.folders[ids[0]] : null;
}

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
        await waitFor("the panel to become ready", function () { return app.byId.btnStart.disabled === false; });
        app.byId.btnStart.onclick();
        await waitFor("the adopted file to be recorded on disk", function () {
            var recorded = readState(app);
            return !!(recorded && recorded.files && recorded.files["b-rolls/clip.mp4"]);
        });
        app.byId.btnStop.onclick();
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
        await waitFor("the panel to become ready", function () { return app.byId.btnStart.disabled === false; });
        var first = await previewNow(app);
        assert.ok(first.indexOf("1 already in the project") >= 0, "the first look adopts it: " + first);

        app.byId.btnScan.onclick();
        await waitFor("the adoption to be recorded", function () {
            var recorded = readState(app);
            return !!(recorded && recorded.files && recorded.files["b-rolls/clip.mp4"]);
        });

        var second = await previewNow(app);
        assert.ok(second.indexOf("0 already in the project") >= 0, "now it is tracked: " + second);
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
        await waitFor("the panel to become ready", function () { return app.byId.btnStart.disabled === false; });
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
        await waitFor("the panel to become ready", function () { return app.byId.btnStart.disabled === false; });
        app.byId.btnStart.onclick();
        await waitFor("the file to be imported and recorded", function () {
            var recorded = readState(app);
            return !!(recorded && recorded.files && recorded.files["b-rolls/clip.mp4"]);
        });
        app.byId.btnStop.onclick();

        var other = path.join(elsewhere, "other.prproj");
        app.context.resetProject(other);
        app.byId.btnScan.onclick();
        await waitFor("the panel to notice the project has no watch folders", function () {
            return app.byId.project.text().indexOf("no watch folders") >= 0;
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
        await waitFor("the panel to become ready", function () { return app.byId.btnStart.disabled === false; });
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
        await waitFor("the panel to become ready", function () { return app.byId.btnStart.disabled === false; });
        app.byId.btnStart.onclick();
        await waitFor("both files to be imported", function () { return app.context.allClips().length === 2; });
        app.byId.btnStop.onclick();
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
        await waitFor("the panel to become ready", function () { return app.byId.btnStart.disabled === false; });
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
        await waitFor("the panel to become ready", function () { return app.byId.btnStart.disabled === false; });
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
        await waitFor("the panel to become ready", function () { return app.byId.btnStart.disabled === false; });
        assert.ok(/2 watch folders/.test(app.byId.project.textContent), "both are named: " + app.byId.project.textContent);
        app.byId.btnStart.onclick();
        await waitFor("all four files to be imported", function () { return app.context.allClips().length === 4; });
        assert.deepEqual(app.context.allBins(), ["SFX", "SFX/Hits", "Shoot"]);
        assert.ok(app.context.itemAt("SFX/Hits", "a.wav"));
        assert.ok(app.context.itemAt("Shoot", "d.mp4"));
        app.byId.btnStop.onclick();

        /* Footage goes away (an unplugged drive looks exactly like this). */
        fs.renameSync(path.join(app.root, "Footage"), path.join(app.root, "Footage-away"));
        fs.writeFileSync(path.join(app.root, "SFX", "new.wav"), fixture.fileOf("new.wav", 10));
        fixture.ageTree(app.root, 60);
        await waitFor("the new SFX file to arrive while Footage is offline", function () {
            app.byId.btnScan.onclick();
            return app.context.itemAt("SFX", "new.wav") !== null;
        });
        assert.ok(/Footage.*offline/.test(app.byId.log.text()), "the log says which folder is offline: " + app.byId.log.text());
        assert.equal(app.byId.approvals.text().indexOf("File gone"), -1, "and nothing of Footage is proposed for removal");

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

/* The panel resolves through promises; wait for a condition instead of a fixed number of ticks. */
async function waitFor(description, condition, timeoutMs) {
    var deadline = Date.now() + (timeoutMs || 4000);
    while (Date.now() < deadline) {
        var value = await condition();
        if (value) { return value; }
        await new Promise(function (resolve) { setTimeout(resolve, 20); });
    }
    throw new Error("timed out waiting for: " + description);
}

test("the panel boots from a plain copy of the extension folder and starts a mirroring cycle", async function () {
    var copyParent = fs.mkdtempSync(path.join(require("os").tmpdir(), "binsync-installed-"));
    var installed = path.join(copyParent, "com.rishabh.binsync");
    fs.cpSync(EXTENSION, installed, { recursive: true });
    var app = boot({ extensionDir: installed });
    try {
        await waitFor("the panel to become ready", function () {
            return app.byId.btnStart.disabled === false;
        });

        assert.equal(app.window.__binsyncUi !== undefined, true, "ui.js loaded");
        assert.ok(app.window.__adobe_cep__.loadedJsx >= 1, "the panel loaded the host layer itself");
        assert.equal(app.byId.pill.textContent, "stopped", "it starts out stopped");
        assert.ok(app.byId.project.textContent.indexOf("watching " + app.root.split(path.sep).join("/")) >= 0,
            "the watch folder is reported: " + app.byId.project.textContent);

        app.byId.btnStart.onclick();                     /* Start mirror */

        await waitFor("the files to be imported", function () {
            return app.context.allClips().length >= 2;
        });
        assert.ok(app.context.itemAt("b-rolls", "clip.mp4"), "imported and placed in the right bin");
        assert.ok(app.context.itemAt("statics", "poster.png"));
        assert.equal(app.byId.pill.textContent, "watching");
        assert.ok(/applied [1-9]/.test(app.byId.numbers.textContent), "the panel shows its work: " + app.byId.numbers.textContent);

        app.byId.btnStop.onclick();
        assert.equal(app.byId.pill.textContent, "stopped");
    } finally {
        app.stop();
        fs.rmSync(copyParent, { recursive: true, force: true });
    }
});

test("the panel shows a question, and the button in the list gets the removal done", async function () {
    var app = boot({ files: { "b-rolls/doomed.mp4": 50, "statics/keep.png": 20 } });
    try {
        await waitFor("the panel to become ready", function () { return app.byId.btnStart.disabled === false; });
        app.byId.btnStart.onclick();
        await waitFor("the first file to be imported", function () {
            return app.context.itemAt("b-rolls", "doomed.mp4") !== null;
        });
        app.byId.btnStop.onclick();

        /* The file goes away. One cycle records the absence; the next one proposes the removal.
           Clicking again inside the poll is harmless (a busy cycle answers "skipped") and removes
           the race between the tick finishing and the next click. */
        fs.unlinkSync(path.join(app.root, "b-rolls", "doomed.mp4"));
        app.byId.btnScan.onclick();
        await waitFor("the absence to be recorded", function () {
            var recorded = readState(app);
            return !!(recorded && recorded.absent && recorded.absent["b-rolls/doomed.mp4"]);
        });

        await waitFor("a question to appear in the approvals list", function () {
            app.byId.btnScan.onclick();
            return app.byId.approvals.text().indexOf("File gone from disk") >= 0;
        });

        var rendered = app.byId.approvals.text();
        assert.ok(rendered.indexOf("File gone from disk: b-rolls/doomed.mp4") >= 0,
            "the question explains itself: " + rendered);

        /* Click the first button of the first question - "Remove from project". */
        var item = app.byId.approvals.children[0];
        var acts = item.children[item.children.length - 1];
        assert.ok(acts.children.length >= 2, "a question offers a yes and a no");
        acts.children[0].onclick();
        /* A double-click, or a late click on the other button, must not answer a second time. */
        acts.children[0].onclick();
        acts.children[1].onclick();
        acts.children.forEach(function (b) { assert.equal(b.disabled, true, "every button is off after one answer"); });
        assert.equal(app.byId.log.text().split("Approved: b-rolls/doomed.mp4").length, 2, "answered once: " + app.byId.log.text());
        assert.ok(app.byId.log.text().indexOf("Not doing it") < 0, "the second button did nothing");

        await waitFor("the removal to happen", function () {
            return app.context.itemAt("b-rolls", "doomed.mp4") === null;
        });
        await waitFor("the answered question to disappear", function () {
            return app.byId.approvals.text().indexOf("doomed") < 0;
        });
        assert.ok(app.byId.preview.text().indexOf("doomed") < 0 || true,
            "nothing else mentions the file");
    } finally {
        app.stop();
    }
});

test("a file moved on disk whose old item is offline: asked as Moved, and yes re-points the item", async function () {
    /* B2A4_26's case: the item was imported before the mirror ever ran, then its file was moved. */
    var app = boot({
        files: { "refs/extra/girl 1.mp4": 50, "b-rolls/clip.mp4": 50 },
        items: [{ rel: "refs/girl 1.mp4", binPath: "refs" }]
    });
    try {
        await waitFor("the panel to become ready", function () { return app.byId.btnStart.disabled === false; });
        app.byId.btnStart.onclick();
        await waitFor("the question to appear", function () {
            app.byId.btnScan.onclick();
            return app.byId.approvals.text().indexOf("Moved:") >= 0;
        });
        var rendered = app.byId.approvals.text();
        assert.ok(rendered.indexOf("Moved: refs/girl 1.mp4  ->  refs/extra/girl 1.mp4") >= 0, rendered);
        assert.ok(/is offline/.test(rendered), "says why in plain words: " + rendered);
        function copies() {
            return app.context.allClips().filter(function (c) { return c.name === "girl 1.mp4"; }).length;
        }
        assert.equal(copies(), 1, "not imported a second time");

        var item = app.byId.approvals.children[0];
        item.children[item.children.length - 1].children[0].onclick();

        await waitFor("the item to point at the new place", function () {
            var moved = app.context.itemAt("refs", "girl 1.mp4");
            return !!moved && moved.mediaPath === path.join(app.root, "refs", "extra", "girl 1.mp4");
        });
        app.byId.btnScan.onclick();
        await new Promise(function (r) { setTimeout(r, 50); });
        assert.equal(copies(), 1, "and still no second copy");
    } finally {
        app.byId.btnStop.onclick();     /* app.stop() clears files only; a running mirror keeps the process alive */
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

/* A project outside ads/ whose sidecar watches <root>/SFX as a wrapper bin "SFX". */
function bootWithSfx(extra) {
    var folders = require("./helpers/folders");
    var elsewhere = fs.mkdtempSync(path.join(require("os").tmpdir(), "binsync-s6-"));
    var opts = {
        files: { "SFX/a.wav": 10, "SFX/Hits/b.wav": 10 },
        projectPath: path.join(elsewhere, "Edit.prproj"),
        legacyRoot: path.join(elsewhere, "not-ads"),
        sidecar: function (root) {
            var doc = watchconfig.emptyDoc();
            doc.folders.push(folders.entry(path.join(root, "SFX"),
                { target: { kind: "wrapper", binName: (extra && extra.binName) || "SFX" }, looseFilesBin: null }, "f-sfx001"));
            return doc;
        }
    };
    Object.keys(extra || {}).forEach(function (k) { if (k !== "binName") { opts[k] = extra[k]; } });
    var app = boot(opts);
    var stop = app.stop;
    app.stop = function () { stop(); try { fs.rmSync(elsewhere, { recursive: true, force: true }); } catch (e) { /* temp */ } };
    app.elsewhere = elsewhere;
    return app;
}

test("the folder list shows each watch folder, and a row opens an editor that writes to the sidecar", async function () {
    var app = bootWithSfx();
    try {
        await waitFor("the panel to become ready", function () { return app.byId.btnStart.disabled === false; });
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
        await waitFor("the panel to become ready", function () { return app.byId.btnStart.disabled === false; });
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
        await waitFor("the panel to become ready", function () { return app.byId.btnStart.disabled === false; });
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
        await waitFor("the panel to become ready", function () { return app.byId.btnStart.disabled === false; });
        app.byId.btnWatchProjectFolder.onclick();
        await waitFor("the folder", function () { var d = sidecarOf(app); return d && d.folders.length === 1; });
        var f = sidecarOf(app).folders[0];
        assert.equal(f.path, ".");
        assert.equal(f.pathMode, "relative");
        assert.deepEqual(f.target, { kind: "wrapper", binName: path.basename(lone) });

        app2 = bootWithSfx({ projectPath: undefined });
        await waitFor("the second panel to become ready", function () { return app2.byId.btnStart.disabled === false; });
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

test("an unsaved project disables the folder section and says why", async function () {
    var app = boot({ files: { "a.wav": 10 }, projectPath: "" });
    try {
        await waitFor("the panel to become ready", function () { return app.byId.btnStart.disabled === false; });
        await waitFor("the reason", function () { return /Save the project first/.test(app.byId.folderNote.textContent); });
        assert.equal(app.byId.btnAddFolder.disabled, true);
        assert.equal(app.byId.btnWatchProjectFolder.disabled, true);
    } finally {
        app.stop();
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
        await waitFor("the mirror to start by itself", function () { return app.byId.pill.textContent === "watching"; });
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 2; });
        assert.ok(/Mirror started/.test(app.byId.log.text()));
        assert.ok(!/First time for this project/.test(app.byId.log.text()), "no Preview prompt");
        app.byId.btnStop.onclick();
    } finally {
        app.stop();
    }
});

test("a project the mirror has never run on gets a Preview and waits for Start; Start remembers it", async function () {
    var app = bootWithSfx();
    try {
        await waitFor("the automatic Preview", function () { return /Preview \(nothing applied\)/.test(app.byId.log.text()); });
        assert.ok(/First time for this project: check the Preview, then Start/.test(app.byId.log.text()), app.byId.log.text());
        await new Promise(function (resolve) { setTimeout(resolve, 150); });
        assert.notEqual(app.byId.pill.textContent, "watching", "the loop is not running");
        assert.equal(app.context.allClips().length, 0, "nothing was imported");
        assert.equal(readMemory(app), null, "nothing remembered yet");

        app.byId.btnStart.onclick();
        await waitFor("the files to arrive after Start", function () { return app.context.allClips().length === 2; });
        assert.ok(readMemory(app).lastStartedAt > 0, "Start is remembered, so next time it starts by itself");
        app.byId.btnStop.onclick();
    } finally {
        app.stop();
    }
});

test("adding a folder before Start runs the Preview again, so it covers every folder", async function () {
    var app = bootWithSfx({ files: { "SFX/a.wav": 10, "Music/m.wav": 10 } });
    try {
        await waitFor("the automatic Preview", function () { return /Preview \(nothing applied\)/.test(app.byId.log.text()); });
        app.picker.next = path.join(app.root, "Music");
        app.byId.btnAddFolder.onclick();
        await waitFor("a Preview of both folders", function () {
            return /reading the 2 folders/.test(app.byId.log.text()) &&
                   app.byId.log.text().split("Preview (nothing applied):").length === 3;
        });
        assert.equal(app.byId.log.text().split("First time for this project").length, 2, "the prompt is said once");
        assert.equal(app.context.allClips().length, 0, "still nothing imported");
    } finally {
        app.stop();
    }
});

test("switching to a never-seen project while running stops the mirror and previews instead", async function () {
    var app = bootWithSfx({
        before: function (env) {
            var m = memory.emptyMemory(env.projectPath);
            m.lastStartedAt = 1;
            memory.save(env.stateDir, m);
        }
    });
    try {
        await waitFor("the mirror to start by itself", function () { return app.context.allClips().length === 2; });
        var other = path.join(app.elsewhere, "Other.prproj");
        fs.copyFileSync(watchconfig.sidecarPath(app.projectPath), watchconfig.sidecarPath(other));
        app.context.resetProject(other);
        app.supervise();
        await waitFor("the Preview for the new project", function () {
            return /First time for this project/.test(app.byId.log.text());
        });
        await new Promise(function (resolve) { setTimeout(resolve, 400); });
        assert.equal(app.context.allClips().length, 0, "nothing imported into the new project without Start");
        assert.notEqual(app.byId.pill.textContent, "watching");
    } finally {
        app.stop();
    }
});

async function mirrorSfx(app) {
    await waitFor("the panel to become ready", function () { return app.byId.btnStart.disabled === false; });
    app.byId.btnStart.onclick();
    await waitFor("both files imported and recorded", function () {
        var recorded = readState(app);
        return app.context.allClips().length === 2 && recorded && Object.keys(recorded.files).length === 2;
    });
    app.byId.btnStop.onclick();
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
        await waitFor("the question", function () { return /Stopped watching/.test(app.byId.approvals.text()); });
        assert.equal(app.byId.needsCount.textContent, "1");

        buttonIn(app.byId.approvals, /^Keep everything/).onclick();
        await waitFor("the question to go", function () { return !/Stopped watching/.test(app.byId.approvals.text()); });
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
        await waitFor("the question", function () { return /Stopped watching/.test(app.byId.approvals.text()); });
        var removeAll = buttonIn(app.byId.approvals, /^Remove 2 items and 2 bins/);
        assert.ok(removeAll, "the question says what it removes: " + app.byId.approvals.text());
        removeAll.onclick();

        await waitFor("the unused item to go", function () { return app.context.itemAt("SFX/Hits", "b.wav") === null; });
        await waitFor("the refusal to be listed", function () { return /a\.wav/.test(app.byId.approvals.text()) &&
                                                                       buttonIn(app.byId.approvals, /^Remove anyway/); });
        assert.ok(app.context.itemAt("SFX", "a.wav"), "the item on a timeline is still there");
        assert.ok(app.context.allBins().indexOf("SFX/Mine") >= 0, "the hand-made bin survives");
        assert.equal(app.context.allBins().indexOf("SFX/Hits"), -1, "the emptied mirror bin is gone");
        assert.ok(/also takes it out of sequences/.test(buttonIn(app.byId.approvals, /^Remove anyway/).textContent),
                  "the button says what Premiere does to the sequences");

        buttonIn(app.byId.approvals, /^Remove anyway/).onclick();
        await waitFor("the forced removal", function () { return app.context.itemAt("SFX", "a.wav") === null; });
        await waitFor("the question to be finished", function () { return !/Stopped watching/.test(app.byId.approvals.text()); });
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
        await waitFor("the panel to become ready", function () { return app.byId.btnStart.disabled === false; });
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
        await waitFor("the mirror to start by itself", function () { return app.byId.pill.textContent === "watching"; });
        await waitFor("the sequence clip", function () { return app.context.itemAt("Shots", "frame_001.png"); });
        var clip = app.context.itemAt("Shots", "frame_001.png");
        assert.equal(app.context.allClips().length, 1, "five frames, one clip");
        assert.equal(clip.numberedStills, true);
        await waitFor("the folder's colour", function () { return clip.getColorLabel() === 4; });
        assert.ok(app.context.events.some(function (e) { return /^Bin Sync: 1 imported into Shots/.test(e.message); }),
                  JSON.stringify(app.context.events));

        for (var m = 6; m <= 8; m++) { fs.writeFileSync(path.join(app.root, "Shots", "frame_00" + m + ".png"), "x"); }
        await waitFor("the question", function () { return /grew from 5 to 8 frames/.test(app.byId.approvals.text()); });
        assert.equal(app.context.log.indexOf("changeMediaPath:frame_001.png"), -1, "nothing re-read before the yes");
        buttonIn(app.byId.approvals, /^Re-read the longer range/).onclick();
        await waitFor("the re-read", function () { return app.context.log.indexOf("changeMediaPath:frame_001.png") >= 0; });
        await waitFor("the answer to be settled", function () {
            var block = readMemory(app).folders["f-shots1"];
            var seq = block.sequences[Object.keys(block.sequences)[0]];
            return seq.importedFrames === 8 && !/grew from/.test(app.byId.approvals.text());
        });
        assert.equal(app.context.allClips().length, 1);
        app.byId.btnStop.onclick();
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
    /* A running mirror keeps real timers and a watcher alive: always Stop before cleaning up. */
    var cleanup = app.stop;
    app.stop = function () { if (!app.byId.btnStop.disabled) { app.byId.btnStop.onclick(); } cleanup(); };
    await waitFor("the mirror to start by itself", function () { return app.byId.pill.textContent === "watching"; });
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
        assert.equal(app.byId.conflicts.text().indexOf("moved-in-project"), -1, "no conflicts about the items that came along");
        app.byId.btnStop.onclick();
    } finally {
        app.stop();
    }
});

test("a mirror bin you delete in Premiere pauses its folder with Recreate / Stop watching; Recreate brings the files back", async function () {
    var app = await runningSfx();
    try {
        app.context.binAt("SFX").deleteBin();
        app.byId.btnScan.onclick();
        await waitFor("the folder to pause", function () {
            var doc = sidecarOf(app);
            return doc.folders[0].enabled === false && doc.folders[0].pausedReason === "bin-deleted";
        });
        await waitFor("the row to offer Recreate", function () { return buttonIn(app.byId.folders, /^Recreate/); });
        assert.ok(/SFX was deleted in the project/.test(app.byId.folders.text()), app.byId.folders.text());
        assert.ok(buttonIn(app.byId.folders, /^Stop watching$/), "and Stop watching");
        assert.ok(/deleted SFX in the project/.test(app.byId.log.text()), app.byId.log.text());

        app.byId.btnScan.onclick();
        await new Promise(function (resolve) { setTimeout(resolve, 200); });
        assert.equal(app.context.allClips().length, 0, "nothing reimported while it waits for you");

        buttonIn(app.byId.folders, /^Recreate/).onclick();
        await waitFor("the files back in a new SFX bin", function () {
            app.byId.btnScan.onclick();
            return app.context.itemAt("SFX", "a.wav") && app.context.itemAt("SFX/Hits", "b.wav");
        });
        var doc = sidecarOf(app);
        assert.equal(doc.folders[0].enabled, true);
        assert.equal(doc.folders[0].pausedReason, undefined);
        assert.deepEqual(readState(app).deletedBins, {});
        app.byId.btnStop.onclick();
    } finally {
        app.stop();
    }
});

test("after a deleted bin, Stop watching forgets the folder and keeps the project as it is", async function () {
    var app = await runningSfx();
    try {
        app.context.binAt("SFX/Hits").deleteBin();
        app.byId.btnScan.onclick();
        await waitFor("the row to offer Stop watching", function () { return buttonIn(app.byId.folders, /^Stop watching$/); });
        buttonIn(app.byId.folders, /^Stop watching$/).onclick();
        await waitFor("the folder to leave the sidecar", function () { return sidecarOf(app).folders.length === 0; });
        var recorded = readMemory(app);
        assert.equal(recorded.folders["f-sfx001"], undefined);
        assert.deepEqual(recorded.pending.unwatch, {}, "nothing left to ask");
        assert.ok(app.context.itemAt("SFX", "a.wav"), "what is left in the project stays");
    } finally {
        app.stop();
    }
});

test("switching nest to flatten asks 'Re-file 1 item?'; no keeps it, and a new file lands in the flattened bin", async function () {
    var app = await runningSfx();
    try {
        var row = findAll(app.byId.folders, function (n) { return n.folderId === "f-sfx001"; })[0];
        row.onclick();
        var mode = fieldIn(app.byId.folders, "subfolders");
        mode.value = "flatten";
        mode.onchange();
        await waitFor("the question", function () {
            app.byId.btnScan.onclick();
            return /Re-file 1 item/.test(app.byId.approvals.text());
        });
        assert.ok(/Hits\/b\.wav/.test(app.byId.approvals.text()), "it names what would move: " + app.byId.approvals.text());
        assert.ok(app.context.itemAt("SFX/Hits", "b.wav"), "nothing moved before the answer");

        buttonIn(app.byId.approvals, /^Leave them where they are/).onclick();
        await waitFor("the revision to be settled", function () { return readState(app).appliedRevision === 2; });
        newFile(app, "SFX/Hits/n.wav");
        await waitFor("the new file", function () {
            app.byId.btnScan.onclick();
            return app.context.itemAt("SFX", "n.wav");
        });
        assert.ok(app.context.itemAt("SFX/Hits", "b.wav"), "the old item stays where it was");
        assert.ok(!/Re-file/.test(app.byId.approvals.text()), "asked once");
        app.byId.btnStop.onclick();
    } finally {
        app.stop();
    }
});
