/*
 * tool-path - the extension folder is self-contained.
 *
 * v1 kept the engine beside the extension and reached it through the AppData junction, which broke
 * the first real session ("Cannot find module '...\Adobe\CEP\extensions\engine\protocol.js'") and
 * made a copy-install impossible. v2 ships the engine INSIDE extension/, so a plain copy of that one
 * folder - what install.ps1 makes on a PC that has never seen this repo - is all the panel needs.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var os = require("os");
var path = require("path");

var EXTENSION = path.join(__dirname, "..", "extension");

function copyExtension() {
    var parent = fs.mkdtempSync(path.join(os.tmpdir(), "binsync-copy-"));
    var copy = path.join(parent, "com.rishabh.binsync");
    fs.cpSync(EXTENSION, copy, { recursive: true });
    return { parent: parent, dir: copy };
}

test("a plain copy of the extension folder carries its whole engine", function () {
    var copy = copyExtension();
    try {
        ["protocol", "paths", "mapping", "scanner", "planner", "loop", "memory", "watchconfig", "config", "sniff"].forEach(function (name) {
            var file = path.join(copy.dir, "engine", name + ".js");
            assert.ok(fs.existsSync(file), "engine/" + name + ".js is inside the extension");
            assert.ok(require(file), "and loads from the copy");
        });
        /* host.js reaches the engine by a path relative to itself: it must resolve inside the copy. */
        var host = require(path.join(copy.dir, "js", "host.js"));
        assert.equal(typeof host.createHost, "function");
        var protocolPath = require.resolve(path.join(copy.dir, "engine", "protocol.js"));
        assert.ok(require.cache[protocolPath], "host.js used the copy's own engine/protocol.js");
    } finally {
        fs.rmSync(copy.parent, { recursive: true, force: true });
    }
});

test("the panel finds its engine inside the extension folder, with no walking up", function () {
    var source = fs.readFileSync(path.join(EXTENSION, "js", "panel-host.js"), "utf8");
    assert.ok(source.indexOf("resolveToolDir") < 0, "the junction resolver is gone");
    assert.ok(source.indexOf("toolDir") < 0, "no tool folder outside the extension is used");
    var host = fs.readFileSync(path.join(EXTENSION, "js", "host.js"), "utf8");
    assert.ok(host.indexOf("../../engine") < 0, "host.js does not reach outside the extension");
});

test("no watch-folder path lives in the extension's code, except the one the ads/ migration needs", function () {
    var hits = [];
    (function walk(dir) {
        fs.readdirSync(dir, { withFileTypes: true }).forEach(function (entry) {
            var full = path.join(dir, entry.name);
            if (entry.isDirectory()) { walk(full); return; }
            if (!/\.(js|jsx|html|xml)$/.test(entry.name)) { return; }
            fs.readFileSync(full, "utf8").split(/\r?\n/).forEach(function (line, i) {
                if (/cupidsgram/i.test(line)) { hits.push(path.relative(EXTENSION, full) + ":" + (i + 1)); }
            });
        });
    })(EXTENSION);
    assert.equal(hits.length, 1, "exactly one: " + hits.join(", "));
    assert.match(hits[0], /panel-host\.js/);
    var source = fs.readFileSync(path.join(EXTENSION, "js", "panel-host.js"), "utf8");
    assert.match(source, /LEGACY_ADS_ROOT = .*cupidsgram/);
    var config = require(path.join(EXTENSION, "engine", "config.js"));
    assert.equal(config.DEFAULT_WATCHED_ROOT, undefined);
    assert.equal(config.defaults().watchedRoot, undefined);
    assert.equal(config.defaults().rootBinName, undefined);
});
