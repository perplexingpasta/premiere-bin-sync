/*
 * The Settings store (simple redesign phase 5, R6, seam S2): <stateDir>\settings.json, written only by
 * the panel's Settings screen. It holds the type colours, the image sequences switch and the
 * developer tools switch. Old keys from the hand-edited settings.json (timings, media types) are
 * ignored silently; a file that can't be read means the defaults, with one note for Activity.
 *
 * Rewritten in phase 5. What each old test became:
 *   "settings.json values override the defaults"          -> "the store's colours and switches are used"
 *   "an unknown or bad value is ignored and reported"     -> "old keys, unknown keys and bad values are
 *                                                            ignored with no note" (R6: timings are fixed)
 *   "a settings.json that is not JSON is ignored ..."     -> "a store that can't be read means the defaults, and one note"
 *   "a missing file means plain defaults"                 -> unchanged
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

test("the store's colours and switches are used; a colour it doesn't name keeps its default", function () {
    var dir = stateDirWith(JSON.stringify({ typeColours: { video: 9 }, imageSequences: true, dev: true }));
    try {
        var read = config.readSettings(dir);
        assert.deepEqual(read.notes, []);
        var merged = config.defaults(read.values);
        assert.deepEqual(merged.typeColours, { video: 9, audio: 2, image: 6, graphic: 15, sequence: 1 });
        assert.equal(merged.imageSequences, true);
        assert.equal(merged.dev, true);
    } finally { clean(dir); }
});

test("old keys, unknown keys and bad values are ignored with no note", function () {
    var dir = stateDirWith(JSON.stringify({ safetyScanMs: 30000, settleMs: 5000, mediaExtensions: [".mov"], colour: "red",
                                            autoApply: { remove: true }, typeColours: { video: 99, audio: "blue", image: 3 },
                                            imageSequences: "yes", dev: 1 }));
    try {
        var read = config.readSettings(dir);
        assert.deepEqual(read.notes, []);
        var merged = config.defaults(read.values);
        assert.equal(merged.safetyScanMs, 60000, "timings are fixed (R6)");
        assert.equal(merged.settleMs, 3000);
        assert.deepEqual(merged.mediaExtensions, config.MEDIA_EXTENSIONS);
        assert.deepEqual(merged.autoApply, config.defaults().autoApply, "the store never changes what the mirror does by itself");
        assert.deepEqual(merged.typeColours, { video: 1, audio: 2, image: 3, graphic: 15, sequence: 1 });
        assert.equal(merged.imageSequences, false);
        assert.equal(merged.dev, false);
    } finally { clean(dir); }
});

test("a store that can't be read means the defaults, and one note", function () {
    var dir = stateDirWith("{ typeColours: ");
    try {
        var read = config.readSettings(dir);
        assert.deepEqual(read.notes, ["Couldn't read your settings, so the defaults are used."]);
        assert.deepEqual(config.defaults(read.values), config.defaults());
    } finally { clean(dir); }
});

test("a missing file means plain defaults", function () {
    var dir = stateDirWith(null);
    try {
        var read = config.readSettings(dir);
        assert.deepEqual(read, { values: {}, notes: [] });
        assert.deepEqual(config.defaults(read.values), config.defaults());
        assert.equal(config.defaults().imageSequences, false, "image sequences are off by default (D27)");
    } finally { clean(dir); }
});
