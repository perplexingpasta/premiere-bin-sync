/*
 * fixname - "Rename it for me" (redesign phase 4, L9, ADR 0006, seam S2): the panel's only write
 * into a watch folder. One file, to the extension its contents show, never over another file.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var os = require("os");
var path = require("path");

var fixname = require("../extension/engine/fixname");

var JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

function tree() {
    var root = fs.mkdtempSync(path.join(os.tmpdir(), "binsync-fixname-"));
    fs.mkdirSync(path.join(root, "Footage"));
    fs.writeFileSync(path.join(root, "Footage", "logo.png"), JPEG);
    return root;
}

function clean(root) { fs.rmSync(root, { recursive: true, force: true }); }

test("renames logo.png to logo.jpg", function () {
    var root = tree();
    try {
        var from = path.join(root, "Footage", "logo.png");
        var result = fixname.renameToMatch(from, ".jpg", root);
        assert.deepEqual(result, { ok: true, newPath: path.join(root, "Footage", "logo.jpg") });
        assert.equal(fs.existsSync(from), false);
        assert.deepEqual(fs.readFileSync(path.join(root, "Footage", "logo.jpg")), JPEG);
    } finally {
        clean(root);
    }
});

test("refuses when logo.jpg already exists, and both files are left as they were", function () {
    var root = tree();
    try {
        var other = Buffer.from("the real logo.jpg");
        fs.writeFileSync(path.join(root, "Footage", "logo.jpg"), other);
        var result = fixname.renameToMatch(path.join(root, "Footage", "logo.png"), ".jpg", root);
        assert.deepEqual(result, { ok: false, reason: "logo.jpg already exists in Footage" });
        assert.deepEqual(fs.readFileSync(path.join(root, "Footage", "logo.png")), JPEG);
        assert.deepEqual(fs.readFileSync(path.join(root, "Footage", "logo.jpg")), other);
    } finally {
        clean(root);
    }
});

test("refuses a path outside the watch folder", function () {
    var root = tree();
    try {
        var outside = path.join(root, "elsewhere.png");
        fs.writeFileSync(outside, JPEG);
        var result = fixname.renameToMatch(outside, ".jpg", path.join(root, "Footage"));
        assert.deepEqual(result, { ok: false, reason: "it isn't in the watch folder" });
        assert.ok(fs.existsSync(outside), "left as it was");
        assert.equal(fs.existsSync(path.join(root, "elsewhere.jpg")), false);
    } finally {
        clean(root);
    }
});

test("refuses when the file is gone, with a reason the panel can show", function () {
    var root = tree();
    try {
        fs.unlinkSync(path.join(root, "Footage", "logo.png"));
        var result = fixname.renameToMatch(path.join(root, "Footage", "logo.png"), ".jpg", root);
        assert.deepEqual(result, { ok: false, reason: "the file is gone" });
        assert.equal(fs.existsSync(path.join(root, "Footage", "logo.jpg")), false);
    } finally {
        clean(root);
    }
});

test("refuses an extension that is not a known media type", function () {
    var root = tree();
    try {
        var from = path.join(root, "Footage", "logo.png");
        [".pdf", ".exe", "", ".jpg/x"].forEach(function (ext) {
            var result = fixname.renameToMatch(from, ext, root);
            assert.deepEqual(result, { ok: false, reason: "\"" + ext + "\" isn't a kind of media Bin Sync adds" }, ext);
        });
        assert.deepEqual(fs.readdirSync(path.join(root, "Footage")), ["logo.png"], "nothing was renamed");
    } finally {
        clean(root);
    }
});
