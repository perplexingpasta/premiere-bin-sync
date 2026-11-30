/*
 * colours.test.js - the kind of media a file is, and the type colours (simple redesign phase 5,
 * D17, D18, seam S2). The lists are copied from docs/archive/simple-redesign-PLAN.md D18 as literals.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");

var colours = require("../extension/engine/colours");

test("every file type in D18 is its kind; an unknown one is no kind", function () {
    var kinds = {
        video: [".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi", ".mxf", ".wmv"],
        audio: [".wav", ".mp3", ".m4a", ".aac", ".aif", ".aiff", ".flac"],
        image: [".png", ".jpg", ".jpeg", ".gif", ".webp", ".tif", ".tiff"],
        graphic: [".psd", ".ai"]
    };
    Object.keys(kinds).forEach(function (kind) {
        kinds[kind].forEach(function (ext) {
            assert.equal(colours.kindOf("Footage/Day1/clip" + ext), kind, ext);
            assert.equal(colours.kindOf("CLIP" + ext.toUpperCase()), kind, ext + " in capitals");
        });
    });
    assert.equal(colours.kindOf("notes.pdf"), null);
    assert.equal(colours.kindOf("README"), null);
});

test("the Familiar type colours are the defaults (D17)", function () {
    assert.deepEqual(colours.DEFAULT_TYPE_COLOURS, { video: 1, audio: 2, image: 6, graphic: 15, sequence: 1 });
});
