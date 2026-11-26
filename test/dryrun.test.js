/*
 * dryrun --project - the offline, exact Preview of a real project: its sidecar (or the one the
 * migration would create), its memory, and its real index exported from the panel. Read-only by
 * contract: a dry run that wrote a sidecar or retired a memory file would change what it previews.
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

test("dryrun --project: no sidecar yet in ads/ previews what the migration would create, and writes nothing", function () {
    var t = setup();
    try {
        var result = JSON.parse(run(["--project", t.project, "--index", t.index, "--state-dir", t.stateDir,
                                     "--legacy-root", t.root, "--json"]));
        assert.equal(result.sidecar, "would be created by the migration");
        assert.equal(result.root, path.resolve(t.root));
        assert.equal(result.stats.imports, 1, "statics/new.png is genuinely not in the project");
        assert.equal(result.stats.adopts, 1, "b-rolls/clip.mp4 is already there");
        assert.equal(result.stats.binsToCreate, 1, "statics");
        assert.equal(result.actions.filter(function (a) { return a.type === "move"; }).length, 0);

        assert.equal(fs.existsSync(watchconfig.sidecarPath(t.project)), false, "no sidecar written");
        assert.deepEqual(fs.readdirSync(t.stateDir), ["index.tsv"], "no memory written");
    } finally { cleanup(t); }
});

test("dryrun --project: reads the sidecar and that project's memory", function () {
    var t = setup();
    try {
        var doc = watchconfig.migrationDoc(t.root);
        doc.folders[0].id = "f-abcdef";
        watchconfig.write(t.project, doc);

        var m = memory.emptyMemory(t.project);
        memory.folder(m, "f-abcdef").files["b-rolls/clip.mp4"] = {
            size: 50, mtimeMs: fs.statSync(path.join(t.root, "b-rolls", "clip.mp4")).mtimeMs, binPath: "b-rolls"
        };
        memory.save(t.stateDir, m);

        var result = JSON.parse(run(["--project", t.project, "--index", t.index, "--state-dir", t.stateDir,
                                     "--legacy-root", t.root, "--json"]));
        assert.equal(result.sidecar, watchconfig.sidecarPath(t.project));
        assert.equal(result.folderId, "f-abcdef");
        assert.equal(result.stats.adopts, 0, "tracked already, so not adopted again");
        assert.equal(result.stats.imports, 1);
        assert.equal(result.stats.refreshes, 0);
    } finally { cleanup(t); }
});

test("dryrun --project: a project with no sidecar outside ads/ says so and plans nothing", function () {
    var t = setup();
    var elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "binsync-dry-else-"));
    try {
        var out = run(["--project", path.join(elsewhere, "X.prproj"), "--state-dir", t.stateDir, "--legacy-root", t.root]);
        assert.match(out, /no watch folders/);
    } finally { cleanup(t); fixture.remove(elsewhere); }
});
