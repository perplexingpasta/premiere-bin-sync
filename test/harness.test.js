/*
 * harness.test.js - the test harness the simple redesign needs (docs/archive/simple-redesign-PLAN.md,
 * phase 0): a project saved in a "Project Files" subfolder, Premiere's own colour for each kind of
 * new item, and a Settings store written before the panel opens.
 *
 * Premiere refusing to remove an item used in a sequence is already in the mock (the real
 * binsync.jsx walks the sequences `addSequenceWith` makes): host-driver.test.js covers it.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert");
var fs = require("fs");
var path = require("path");

var fake = require("./helpers/fake-premiere");
var panel = require("./helpers/panel");

test("boot({ projectIn }) saves the project in that subfolder of the temp tree", function () {
    var app = panel.boot({ projectIn: "1 - Project Files" });
    try {
        assert.equal(app.projectPath, path.join(app.root, "1 - Project Files", "test.prproj"));
        assert.ok(fs.statSync(path.join(app.root, "1 - Project Files")).isDirectory());
        assert.equal(app.context.project.path, app.projectPath);
    } finally {
        app.stop();
    }
});

test("an imported item wears Premiere's default colour for its kind", function () {
    var context = fake.create({ projectPath: "C:\\x\\test.prproj",
                                defaultLabels: { video: 3, audio: 2, image: 4, graphic: 5, sequence: 7 } });
    context.project.importFiles(["C:\\x\\a.mov", "C:\\x\\b.wav", "C:\\x\\c.png", "C:\\x\\d.psd", "C:\\x\\e.txt"], true, null, false);
    context.project.importFiles(["C:\\x\\f_001.png"], true, null, true);
    var labels = {};
    context.allClips().forEach(function (clip) { labels[clip.name] = clip.getColorLabel(); });
    assert.deepEqual(labels, { "a.mov": 3, "b.wav": 2, "c.png": 4, "d.psd": 5, "e.txt": 0, "f_001.png": 7 });
});

test("without a default label table, an imported item has colour 0, as before", function () {
    var context = fake.create({ projectPath: "C:\\x\\test.prproj" });
    context.project.importFiles(["C:\\x\\a.mov"], true, null, false);
    assert.equal(context.allClips()[0].getColorLabel(), 0);
});

test("boot({ defaultLabels }) hands Premiere's default colours to the mock project", function () {
    var app = panel.boot({ defaultLabels: { video: 3 } });
    try {
        app.context.project.importFiles([path.join(app.root, "x.mov")], true, null, false);
        assert.equal(app.context.root.children[app.context.root.children.length - 1].getColorLabel(), 3);
    } finally {
        app.stop();
    }
});

test("boot({ settings }) writes the Settings store into the state folder before the panel opens", function () {
    var seen = null;
    var app = panel.boot({
        settings: { typeColours: { video: 9 }, imageSequences: true },
        before: function (env) { seen = fs.readFileSync(path.join(env.stateDir, "settings.json"), "utf8"); }
    });
    try {
        assert.deepEqual(JSON.parse(seen), { typeColours: { video: 9 }, imageSequences: true });
    } finally {
        app.stop();
    }
});
