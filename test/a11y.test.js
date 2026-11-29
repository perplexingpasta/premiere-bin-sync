/*
 * Keyboard and screen readers (redesign phase 7, L17): static checks of the shipped files (seam S3).
 * The rules are properties of the markup, so reading the files is exact and cheap.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert");
var fs = require("fs");
var path = require("path");

var EXTENSION = require("./helpers/panel").EXTENSION;

function read(rel) { return fs.readFileSync(path.join(EXTENSION, rel), "utf8"); }

/* Every opening tag of one name, with its attributes as a plain object. */
function tags(html, name) {
    var out = [];
    var pattern = new RegExp("<" + name + "\\b([^>]*)>", "gi");
    var match;
    while ((match = pattern.exec(html)) !== null) {
        var attrs = {};
        var attr = /([\w-]+)(?:="([^"]*)")?/g;
        var a;
        while ((a = attr.exec(match[1])) !== null) { attrs[a[1].toLowerCase()] = a[2] === undefined ? "" : a[2]; }
        out.push({ attrs: attrs, at: match.index, end: pattern.lastIndex });
    }
    return out;
}

test("every select and text field in index.html, and every one ui.js makes, has a label tied to it", function () {
    var html = read("index.html");
    var labelled = {};
    tags(html, "label").forEach(function (t) { if (t.attrs["for"]) { labelled[t.attrs["for"]] = true; } });
    var fields = tags(html, "select").concat(tags(html, "textarea"), tags(html, "input").filter(function (t) {
        return ["hidden", "button", "submit"].indexOf(t.attrs.type) < 0;
    }));
    assert.ok(fields.length >= 7, "the folder settings fields are found: " + fields.length);
    var missing = fields.filter(function (t) { return !t.attrs.id || !labelled[t.attrs.id]; })
        .map(function (t) { return html.slice(t.at, t.end); });
    assert.deepEqual(missing, [], "fields without a <label for>");

    /* ui.js draws no field of its own: a field it made would have no label in the markup. */
    var ui = read("js/ui.js").replace(/\/\*[\s\S]*?\*\//g, "");
    assert.deepEqual(ui.match(/el\(\s*"(input|select|textarea)"|createElement\(\s*"(input|select|textarea)"/g) || [], []);
});

test("the status area announces changes", function () {
    var status = tags(read("index.html"), "section").filter(function (t) { return t.attrs.id === "status"; });
    assert.equal(status.length, 1, "one status section");
    assert.equal(status[0].attrs["aria-live"], "polite");
});

test("icon-only buttons (⋯, Back) have an aria-label", function () {
    var html = read("index.html");
    var names = {};
    var noName = [];
    tags(html, "button").forEach(function (t) {
        var close = html.indexOf("</button>", t.end);
        var shown = html.slice(t.end, close).replace(/<[^>]*>/g, "").replace(/&[a-z]+;|&#\d+;/g, "•");
        if (/[A-Za-z0-9]/.test(shown)) { return; }
        if (!t.attrs["aria-label"]) { noName.push(t.attrs.id || html.slice(t.at, t.end)); }
        names[t.attrs.id] = t.attrs["aria-label"];
    });
    assert.deepEqual(noName, [], "buttons that show only a symbol and have no name");
    /* screens.md, "Shared layout and style". */
    assert.deepEqual(names, { btnMore: "More", btnBack: "Back to folders", btnActivityBack: "Back to folders" });
});

/* A PNG's width and height, from its IHDR chunk. */
function pngSize(file) {
    var bytes = fs.readFileSync(file);
    assert.equal(bytes.toString("latin1", 1, 4), "PNG", file + " is a PNG");
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

test("the manifest names a panel icon, and the icon files exist", function () {
    var manifest = read("CSXS/manifest.xml");
    var icons = {};
    var pattern = /<Icon Type="(\w+)">([^<]+)<\/Icon>/g;
    var match;
    while ((match = pattern.exec(manifest)) !== null) { icons[match[1]] = match[2].trim(); }
    assert.deepEqual(Object.keys(icons).sort(), ["DarkNormal", "Normal", "RollOver"]);
    Object.keys(icons).forEach(function (type) {
        var file = path.join(EXTENSION, icons[type]);
        assert.ok(/^\.\/icons\/[\w-]+\.png$/.test(icons[type]), type + " is a PNG in extension/icons: " + icons[type]);
        assert.ok(fs.existsSync(file), type + ": " + icons[type] + " exists");
        assert.deepEqual(pngSize(file), [23, 23], type + " is 23 × 23");
        /* The same picture at twice the size, for high-DPI screens. */
        assert.deepEqual(pngSize(file.replace(/\.png$/, "@2x.png")), [46, 46], type + " @2x is 46 × 46");
    });
});
