/*
 * dryrun --project - the offline, exact dry run of a real project: its sidecar (or its home folder
 * when it has none), its memory, and its real index exported from the panel. Read-only by contract:
 * a dry run that wrote a sidecar or retired a memory file would change what it shows.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var os = require("os");
var path = require("path");
var childProcess = require("child_process");

var fixture = require("./helpers/fixture");
var protocol = require("../extension/engine/protocol");
var watchconfig = require("../extension/engine/watchconfig");
var memory = require("../extension/engine/memory");

var DRYRUN = path.join(__dirname, "..", "extension", "engine", "dryrun.js");

function run(args) {
    var out = childProcess.spawnSync(process.execPath, [DRYRUN].concat(args), { encoding: "utf8" });
    assert.equal(out.status, 0, "dry run failed: " + out.stderr + out.stdout);
    return out.stdout;
}

function setup() {
    var root = fixture.makeTree({ "b-rolls/clip.mp4": 50, "statics/new.png": 20 });
    fixture.ageTree(root, 60);
    var project = path.join(root, "projects", "P", "P.prproj");
    fs.mkdirSync(path.dirname(project), { recursive: true });
    var stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "binsync-dry-state-"));
    var index = path.join(stateDir, "index.tsv");
    fs.writeFileSync(index, protocol.encodeIndex({
        items: [{ nodeId: "n1", mediaPath: path.join(root, "b-rolls", "clip.mp4"), binPath: "b-rolls" }],
        bins: ["b-rolls"]
    }), "utf8");
    return { root: root, project: project, stateDir: stateDir, index: index };
}

function cleanup(t) { fixture.remove(t.root); fixture.remove(t.stateDir); }

/* Phase 8: was "no sidecar yet in ads/ previews what the migration would create, and writes nothing".
   The old ads/ migration and --legacy-root are gone; a project with no sidecar is its home folder. */
test("dryrun --project: no sidecar previews the home folder against the index, and writes nothing", function () {
    var t = setup();
    var project = path.join(t.root, "1 - Project Files", "P.prproj");
    fs.mkdirSync(path.dirname(project), { recursive: true });
    try {
        var result = JSON.parse(run(["--project", project, "--index", t.index, "--state-dir", t.stateDir, "--json"]));
        assert.equal(result.sidecar, "none: the home folder alone");
        assert.equal(result.folders.length, 1);
        assert.equal(result.folders[0].id, "home");
        assert.equal(result.folders[0].root, path.resolve(t.root));
        assert.equal(result.stats.imports, 1, "statics/new.png is genuinely not in the project");
        assert.equal(result.stats.adopts, 1, "b-rolls/clip.mp4 is already there");

        assert.equal(fs.existsSync(watchconfig.sidecarPath(project)), false, "no sidecar written");
        assert.deepEqual(fs.readdirSync(t.stateDir), ["index.tsv"], "no memory written");
    } finally { cleanup(t); }
});

test("dryrun --project: reads the sidecar and that project's memory", function () {
    var t = setup();
    try {
        var doc = watchconfig.emptyDoc();
        doc.folders.push(require("./helpers/folders").entry(t.root, {}, "f-abcdef"));     /* the old ads/ setup, hand-made */
        watchconfig.write(t.project, doc);

        var m = memory.emptyMemory(t.project);
        memory.folder(m, "f-abcdef").files["b-rolls/clip.mp4"] = {
            size: 50, mtimeMs: fs.statSync(path.join(t.root, "b-rolls", "clip.mp4")).mtimeMs, binPath: "b-rolls"
        };
        memory.save(t.stateDir, m);

        var result = JSON.parse(run(["--project", t.project, "--index", t.index, "--state-dir", t.stateDir, "--json"]));
        assert.equal(result.sidecar, watchconfig.sidecarPath(t.project));
        assert.equal(result.folders[0].id, "f-abcdef");
        assert.equal(result.stats.adopts, 0, "tracked already, so not adopted again");
        assert.equal(result.stats.imports, 1);
        assert.equal(result.stats.refreshes, 0);
    } finally { cleanup(t); }
});

/* Rewrites "a project with no sidecar outside ads/ says so and plans nothing" (plan phase 2, test 10):
   such a project now mirrors its home folder (ADR 0009). */
test("dryrun --project: a project with no sidecar previews its home folder, a bin for every folder", function () {
    var t = setup();
    var ad = fixture.makeTree({ "0 - Export/a.mp4": 20, "2 - Footages/BROLL/b.mov": 20, "1 - Project Files/X.prproj": 4 });
    fs.mkdirSync(path.join(ad, "4 - Other"));
    fixture.ageTree(ad, 60);
    try {
        var result = JSON.parse(run(["--project", path.join(ad, "1 - Project Files", "X.prproj"), "--state-dir", t.stateDir,
                                     "--json"]));
        assert.equal(result.folders.length, 1);
        assert.equal(result.folders[0].id, "home");
        assert.equal(result.folders[0].root, ad);
        assert.deepEqual(result.actions.filter(function (a) { return a.type === "ensureBin"; }).map(function (a) { return a.binPath; }),
                         ["0 - Export", "1 - Project Files", "2 - Footages", "4 - Other", "2 - Footages/BROLL"]);
        assert.equal(fs.existsSync(watchconfig.sidecarPath(path.join(ad, "1 - Project Files", "X.prproj"))), false, "no sidecar written");
    } finally { cleanup(t); fixture.remove(ad); }
});

test("dryrun --project: several folders get a section each, and the totals add up", function () {
    var t = setup();
    var folders = require("./helpers/folders");
    try {
        var doc = watchconfig.emptyDoc();
        doc.folders.push(folders.entry(path.join(t.root, "b-rolls"), { target: { kind: "wrapper", binName: "Rolls" }, looseFilesBin: null }, "f-rolls1"));
        doc.folders.push(folders.entry(path.join(t.root, "statics"), { target: { kind: "bin", binPath: "Art/Stills" }, looseFilesBin: null }, "f-stat01"));
        watchconfig.write(t.project, doc);

        var result = JSON.parse(run(["--project", t.project, "--state-dir", t.stateDir, "--json"]));
        assert.deepEqual(result.folders.map(function (f) { return f.id; }), ["f-rolls1", "f-stat01"]);
        assert.equal(result.folders[0].stats.imports, 1);
        assert.equal(result.folders[1].stats.imports, 1);
        assert.equal(result.stats.imports, 2);
        assert.deepEqual(result.actions.filter(function (a) { return a.type === "ensureBin"; }).map(function (a) { return a.binPath; }),
                         ["Art", "Rolls", "Art/Stills"]);

        var text = run(["--project", t.project, "--state-dir", t.stateDir]);
        assert.match(text, /f-rolls1/);
        assert.match(text, /f-stat01/);
    } finally { cleanup(t); }
});

/* Rewrites "dryrun --root: a big import is shown as a question in words": a big folder no longer asks
   (ADR 0007, R4). */
test("dryrun --root: a big folder is shown as imports, with no question", function () {
    var files = {};
    for (var i = 0; i < 201; i++) { files["Day1/clip" + String(1000 + i) + ".mov"] = 10; }
    var root = fixture.makeTree(files);
    fixture.ageTree(root, 60);
    try {
        var out = run(["--root", root, "--limit", "5"]);
        assert.ok(!/question/.test(out), "no question: " + out);
        assert.ok(/import/.test(out), out);
        assert.ok(!/bigImport/.test(out), "no raw action: " + out);
    } finally {
        fixture.remove(root);
    }
});
