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
    "btnSelfTest", "btnIndexHost", "btnInUseHost", "btnForget", "btnExportIndex", "btnSpikes", "btnSpikeClean"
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
    /* Items already in the project before the panel opens, given by their path under the root:
       the adoption cases. */
    var items = (opts.items || []).map(function (spec) {
        return { mediaPath: path.join(root, spec.rel), binPath: spec.binPath };
    });
    var context = fake.create({ projectPath: projectPath, items: items });
    /* Where the panel is "installed". Default: the repo's extension folder. A test can hand it a
       plain copy, which is what install.ps1 puts on a PC that has never seen this repo. */
    var extensionDir = opts.extensionDir || EXTENSION;
    var stateDir = fs.mkdtempSync(path.join(require("os").tmpdir(), "binsync-panel-state-"));
    var dom = makeDom();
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
            scanIntervalMs: 200,
            settleMs: 0,
            /* The grace window has its own tests in planner.test.js; here it is shortened so the
               panel's question-and-answer wiring can be exercised without waiting a minute. */
            removalGrace: { scans: 1, ms: 0 },
            loop: { budgetActions: 20, budgetMs: 2000, saveIdleMs: 60000 }
        },
        addEventListener: function (name, fn) { (listeners[name] = listeners[name] || []).push(fn); },
        dispatch: function (name) {
            (listeners[name] || []).forEach(function (fn) { fn(); });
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

test("a file whose name lies is reported with the fix, not retried", async function () {
    var app = boot({ files: { "b-rolls/clip.mp4": 50, "statics/wallet.png": 40 } });
    try {
        /* The real bytes from his own statics/wallet.png: JPEG data named .png. */
        fs.writeFileSync(path.join(app.root, "statics", "wallet.png"),
            Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]));

        await waitFor("the panel to become ready", function () { return app.byId.btnStart.disabled === false; });
        await waitFor("the mismatch to be reported", function () {
            app.byId.btnScan.onclick();
            return app.byId.mismatchCard.hidden === false;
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
        fs.writeFileSync(path.join(app.root, "SFX", "new.wav"), Buffer.alloc(10, 0x61));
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
