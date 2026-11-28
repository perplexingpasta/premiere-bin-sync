/*
 * fixture.js - build throwaway trees on disk for the engine tests.
 *
 * Every test that needs files uses one of these so the tests never depend on the real ads/ tree.
 * Sizes are tiny on purpose; mtimes are made explicit because the settle rule reads them.
 */
"use strict";

var fs = require("fs");
var os = require("os");
var path = require("path");

/* The first bytes of a valid file of each type. A media name over plain filler bytes is reported as
   broken and never imported (sniff.js), so a fixture file opens like the real thing. */
var HEADERS = {
    ".mp4": "\u0000\u0000\u0000\u0008ftyp", ".m4v": "\u0000\u0000\u0000\u0008ftyp",
    ".m4a": "\u0000\u0000\u0000\u0008ftyp", ".mov": "\u0000\u0000\u0000\u0008ftyp",
    ".wav": "RIFF\u0000\u0000\u0000\u0000WAVE", ".avi": "RIFF\u0000\u0000\u0000\u0000AVI ",
    ".webp": "RIFF\u0000\u0000\u0000\u0000WEBP", ".aif": "FORM\u0000\u0000\u0000\u0000AIFF",
    ".aiff": "FORM\u0000\u0000\u0000\u0000AIFF", ".mp3": "ID3", ".flac": "fLaC",
    ".jpg": "ÿØÿ", ".jpeg": "ÿØÿ", ".png": "\u0089PNG\r\n\u001a\n",
    ".gif": "GIF89a", ".bmp": "BM", ".tif": "II*\u0000", ".tiff": "II*\u0000", ".psd": "8BPS",
    ".webm": "\u001aEß£", ".mkv": "\u001aEß£",
    ".ai": "%PDF", ".svg": "<svg"
};

/* spec: { "b-rolls/clip.mp4": 100, "notes.md": 5 } - missing directories are created. */
function makeTree(spec) {
    var dir = fs.mkdtempSync(path.join(os.tmpdir(), "binsync-fixture-"));
    Object.keys(spec).forEach(function (rel) {
        var full = path.join(dir, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, fileOf(rel, spec[rel]));
    });
    return dir;
}

/* `size` bytes that open like a real file of rel's type; a size too small for the header grows to fit it. */
function fileOf(rel, size) {
    var header = HEADERS[path.extname(rel).toLowerCase()];
    var head = header ? Buffer.from(header, "latin1") : Buffer.alloc(0);
    var content = Buffer.alloc(Math.max(size, head.length), 0x61);
    head.copy(content, 0);
    return content;
}

function remove(dir) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* temp dir */ }
}

/* Give every file in the tree an age, so the settle rule can be controlled per test. */
function ageTree(dir, secondsAgo) {
    var when = new Date(Date.now() - secondsAgo * 1000);
    walk(dir).forEach(function (full) {
        fs.utimesSync(full, when, when);
    });
}

function walk(dir) {
    var out = [];
    fs.readdirSync(dir, { withFileTypes: true }).forEach(function (entry) {
        var full = path.join(dir, entry.name);
        if (entry.isDirectory()) { out = out.concat(walk(full)); }
        else { out.push(full); }
    });
    return out;
}

/* A snapshot shaped exactly like scanner.scan() returns, for planner tests.
   { "b-rolls/clip.mp4": { size: 100, mtimeMs: 1000 } } */
function snapshotOf(root, files) {
    return { root: root, scannedAt: Date.now(), files: files, skipped: { folders: 0, files: 0 }, errors: [] };
}

/* Try to create a directory junction; returns null when the platform will not allow it. */
function tryJunction(linkPath, targetPath) {
    try {
        var execFileSync = require("child_process").execFileSync;
        execFileSync("cmd.exe", ["/c", "mklink", "/J", linkPath, targetPath], { stdio: "ignore" });
        return fs.existsSync(linkPath) ? linkPath : null;
    } catch (e) {
        return null;
    }
}

module.exports = {
    makeTree: makeTree,
    fileOf: fileOf,
    remove: remove,
    ageTree: ageTree,
    walk: walk,
    snapshotOf: snapshotOf,
    tryJunction: tryJunction
};
