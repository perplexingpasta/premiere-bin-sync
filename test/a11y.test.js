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
    assert.ok(fields.length >= 5, "the Settings colour selects are found: " + fields.length);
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

test("icon-only buttons (⚙, Back) have an aria-label", function () {
    var html = read("index.html");
    var names = {};
    var noName = [];
    tags(html, "button").forEach(function (t) {
        var close = html.indexOf("</button>", t.end);
        var shown = html.slice(t.end, close).replace(/<[^>]*>/g, "").replace(/&[a-z]+;|&#\d+;/g, "•");
        if (/[A-Za-z0-9]/.test(shown)) { return; }
        if (/<span id=/.test(html.slice(t.end, close))) { return; }     /* its words are set by ui.js (the problems line) */
        if (!t.attrs["aria-label"]) { noName.push(t.attrs.id || html.slice(t.at, t.end)); }
        names[t.attrs.id] = t.attrs["aria-label"];
    });
    assert.deepEqual(noName, [], "buttons that show only a symbol and have no name");
    /* screens.md, "Shared layout and style". */
    assert.deepEqual(names, { btnSettings: "Settings", btnProblemsBack: "Back", btnSettingsBack: "Back", btnActivityBack: "Back" });
    /* The tree rows' ⋯ buttons are made by ui.js: each is named "More for <name>" (panel-main). */
    assert.ok(/setAttr\(p\.more, "aria-label", "More for " \+ node\.name\)/.test(read("js/ui.js")));
});

/* Plan phase 7, test 12; screens.md "Shared layout", "The bin tree" and section 11. */
test("the tree, the question, the switches and the colour key carry their roles and names", function () {
    var html = read("index.html");
    function byId(id) {
        var t = tags(html, "[a-z]+").filter(function (x) { return x.attrs.id === id; })[0];
        assert.ok(t, id + " exists");
        return t.attrs;
    }
    assert.equal(byId("tree").role, "tree");
    assert.equal(byId("tree")["aria-label"], "Bins");
    assert.equal(byId("question")["aria-label"], "Question");
    assert.equal(byId("btnColourKey")["aria-label"], "Colours for new items, change in Settings");
    ["btnSequences", "btnDevTools"].forEach(function (id) {
        assert.equal(byId(id).role, "switch", id);
        assert.equal(byId(id)["aria-checked"], "false", id + " is off by default");
    });
});

/* D29: the pulse does not move when the system asks for reduced motion. */
test("the working pulse is switched off under prefers-reduced-motion", function () {
    var css = read("index.html");
    assert.ok(/\.dot\.pulse\s*\{\s*animation:\s*pulse/.test(css), "the pulse is an animation on .dot.pulse");
    var rule = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([^}]*\})\s*\}/.exec(css);
    assert.ok(rule, "a reduced-motion rule");
    assert.ok(/\.dot\.pulse\s*\{\s*animation:\s*none/.test(rule[1]), rule[1]);
});

/* Plan phase 7, test 13: words of removed screens (R1, R2, R3, ADR 0007) are gone from what is drawn. */
test("removed words are gone from index.html and ui.js", function () {
    var shipped = read("index.html") + read("js/ui.js");
    ["Needs you", "Preview", "Put its files in", "Subfolders", "Pause this folder only", "Stop watching", "Review each"]
        .forEach(function (word) { assert.equal(shipped.indexOf(word), -1, "\"" + word + "\" is still there"); });
});

/* Plan phase 7 verify: every colour in the panel's CSS is one screens.md names (a 2-digit alpha
   suffix is the same colour, see-through). */
test("every CSS colour in index.html is named in screens.md", function () {
    var named = {};
    (fs.readFileSync(path.join(__dirname, "..", "docs", "design", "screens.md"), "utf8").match(/#[0-9a-f]{6}\b/gi) || [])
        .forEach(function (c) { named[c.toLowerCase()] = true; });
    var css = /<style>([\s\S]*?)<\/style>/.exec(read("index.html"))[1].replace(/\/\*[\s\S]*?\*\//g, "");
    var used = css.match(/#[0-9a-f]{3,8}\b/gi) || [];
    var unknown = used.map(function (c) { return c.toLowerCase().slice(0, 7); }).filter(function (c) { return !named[c]; });
    assert.deepEqual(unknown, []);
    assert.equal(/rgba?\(|hsla?\(/.test(css), false, "colours are written as hex");
    /* The swatches ui.js draws are the 16 of screens.md "The colour labels". */
    var swatches = /var SWATCHES = \[([^\]]*)\]/.exec(read("js/ui.js"))[1].match(/#[0-9a-f]{6}/g);
    assert.equal(swatches.length, 16);
    swatches.forEach(function (c) { assert.ok(named[c], c + " is a named swatch"); });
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
