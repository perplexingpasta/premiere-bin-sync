/*
 * tool-path - the bug that broke the first real Premiere session.
 *
 * panel-host.js needs the engine folder, and it cannot get there with path arithmetic: the extension
 * folder in AppData is a JUNCTION, and "junction/.." resolves through the LINK's parent (Adobe's
 * CEP\extensions folder), not the real tool folder. The first session died with
 * "Cannot find module '...\Adobe\CEP\extensions\engine\protocol.js'".
 *
 * These tests extract the real resolver from the shipped file and run it against a real junction, so
 * the same mistake cannot come back quietly.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var os = require("os");
var path = require("path");

var fixture = require("./helpers/fixture");

var PANEL_HOST = path.join(__dirname, "..", "extension", "js", "panel-host.js");
var TOOL_DIR = path.join(__dirname, "..");

function loadResolver() {
    var source = fs.readFileSync(PANEL_HOST, "utf8");
    var at = source.indexOf("function resolveToolDir");
    if (at < 0) { throw new Error("panel-host.js no longer defines resolveToolDir"); }
    var open = source.indexOf("{", at);
    var depth = 0;
    for (var i = open; i < source.length; i++) {
        if (source[i] === "{") { depth++; }
        else if (source[i] === "}") {
            depth--;
            if (depth === 0) {
                var body = source.slice(at, i + 1);
                return new Function("fs", "path", body + "\nreturn resolveToolDir;")(fs, path);
            }
        }
    }
    throw new Error("unbalanced braces after resolveToolDir");
}

test("resolveToolDir sees through a junction to the real tool folder", function (t) {
    var resolveToolDir = loadResolver();
    var linkParent = fs.mkdtempSync(path.join(os.tmpdir(), "binsync-junction-"));
    var link = path.join(linkParent, "com.rishabh.binsync");

    if (!fixture.tryJunction(link, path.join(TOOL_DIR, "extension"))) {
        t.diagnostic("junctions unavailable here - asserting the plain-path case only");
        try {
            assert.equal(path.resolve(resolveToolDir(path.join(TOOL_DIR, "extension"))),
                         path.resolve(TOOL_DIR));
        } finally {
            fs.rmSync(linkParent, { recursive: true, force: true });
        }
        return;
    }

    try {
        var found = resolveToolDir(link);
        assert.ok(found, "a junction to the extension folder must resolve to the tool folder");
        assert.equal(path.resolve(found), path.resolve(TOOL_DIR), "resolved " + found);
        assert.ok(fs.existsSync(path.join(found, "engine", "protocol.js")));
        assert.ok(fs.existsSync(path.join(found, "extension", "js", "host.js")));
    } finally {
        try { require("child_process").execFileSync("cmd.exe", ["/c", "rmdir", link], { stdio: "ignore" }); }
        catch (e) { /* best effort */ }
        fs.rmSync(linkParent, { recursive: true, force: true });
    }
});

test("resolveToolDir returns null when the engine is genuinely absent", function () {
    var resolveToolDir = loadResolver();
    var lonely = fs.mkdtempSync(path.join(os.tmpdir(), "binsync-lonely-"));
    try {
        /* A copy of extension/ alone: the honest answer is null, so the panel can say why instead of
           reporting a baffling module error. */
        fs.mkdirSync(path.join(lonely, "js"), { recursive: true });
        assert.equal(resolveToolDir(path.join(lonely, "js")), null);
    } finally {
        fs.rmSync(lonely, { recursive: true, force: true });
    }
});

test("resolveToolDir does not walk past the tool folder into the repo", function () {
    var resolveToolDir = loadResolver();
    var found = resolveToolDir(path.join(TOOL_DIR, "extension", "js"));
    assert.equal(path.resolve(found), path.resolve(TOOL_DIR),
        "the first ancestor holding engine/protocol.js is the tool folder itself");
});
