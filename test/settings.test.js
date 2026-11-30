/*
 * settings.json - machine-wide defaults (redesign phase 6, Q3, seam S2). The file is optional; each
 * value is checked, and one that is not known or not usable is ignored with a plain sentence for
 * Activity (screens.md section 8). Accepted (the user, 2026-11-29): timings, media types and dev.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var os = require("os");
var path = require("path");

var config = require("../extension/engine/config");

function stateDirWith(text) {
    var dir = fs.mkdtempSync(path.join(os.tmpdir(), "binsync-settings-"));
    if (text !== null) { fs.writeFileSync(path.join(dir, "settings.json"), text, "utf8"); }
    return dir;
}

function clean(dir) { fs.rmSync(dir, { recursive: true, force: true }); }

test("settings.json values override the defaults", function () {
    var dir = stateDirWith(JSON.stringify({ safetyScanMs: 30000, maxAttempts: 5, mediaExtensions: [".mov", ".wav"], dev: true }));
    try {
        var read = config.readSettings(dir);
        assert.deepEqual(read.notes, []);
        var merged = config.defaults(read.values);
        assert.equal(merged.safetyScanMs, 30000);
        assert.equal(merged.maxAttempts, 5);
        assert.deepEqual(merged.mediaExtensions, [".mov", ".wav"]);
        assert.equal(merged.dev, true);
        assert.equal(merged.settleMs, 3000, "a value the file does not name keeps its default");
    } finally { clean(dir); }
});

test("an unknown or bad value is ignored and reported", function () {
    var dir = stateDirWith(JSON.stringify({ colour: "red", safetyScanMs: "fast", mediaExtensions: "mov", dev: "yes",
                                            autoApply: { remove: true }, settleMs: 5000 }));
    try {
        var read = config.readSettings(dir);
        assert.deepEqual(read.notes, [
            "Ignored \"colour\" in settings.json: not a setting Bin Sync knows",
            "Ignored \"safetyScanMs\" in settings.json: it must be a number",
            "Ignored \"mediaExtensions\" in settings.json: it must be a list of file types like \".mov\"",
            "Ignored \"dev\" in settings.json: it must be true or false",
            "Ignored \"autoApply\" in settings.json: not a setting Bin Sync knows"
        ]);
        var merged = config.defaults(read.values);
        assert.equal(merged.safetyScanMs, 60000);
        assert.equal(merged.dev, false);
        assert.deepEqual(merged.autoApply, config.defaults().autoApply, "a settings file never changes what the mirror does by itself");
        assert.equal(merged.settleMs, 5000, "the good value next to the bad ones still counts");
    } finally { clean(dir); }
});

test("a settings.json that is not JSON is ignored as a whole and reported", function () {
    var dir = stateDirWith("{ safetyScanMs: 30000 ");
    try {
        var read = config.readSettings(dir);
        assert.deepEqual(read.notes, ["Ignored settings.json: it is not valid JSON. Using the built-in settings."]);
        assert.deepEqual(read.values, {});
    } finally { clean(dir); }
});

test("a missing file means plain defaults", function () {
    var dir = stateDirWith(null);
    try {
        var read = config.readSettings(dir);
        assert.deepEqual(read, { values: {}, notes: [] });
        assert.deepEqual(config.defaults(read.values), config.defaults());
    } finally { clean(dir); }
});
