/*
 * spike2 - the step-5 probe script (jsx/spike2.jsx), run against the mock Premiere.
 *
 * The mock cannot answer the spike's questions - only Premiere can. What it can prove is the part
 * that must never go wrong on a real project: the probes touch nothing outside their own
 * __binsync_spike bin, imports that land in the root (the importFiles quirk) are gathered into that
 * bin, and the clean-up refuses to delete a bin holding anything the spike did not put there.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");
var os = require("os");

var fake = require("./helpers/fake-premiere");

var SPIKE_JSX = path.join(__dirname, "..", "extension", "jsx", "spike2.jsx");

function load(items) {
    var context = fake.create({ projectPath: "C:\\Temp\\bench\\bench.prproj", items: items || [] });
    context.loadJsx(fs.readFileSync(SPIKE_JSX, "utf8"));
    return context;
}

function q(value) {
    return "'" + String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "'";
}

function spikeDir() {
    var dir = fs.mkdtempSync(path.join(os.tmpdir(), "binsync-spike2-"));
    var frames = path.join(dir, "frames");
    var batch = path.join(dir, "batch");
    fs.mkdirSync(frames);
    fs.mkdirSync(batch);
    for (var i = 1; i <= 3; i++) {
        fs.writeFileSync(path.join(frames, "frame_00" + i + ".png"), "x");
        fs.writeFileSync(path.join(batch, "b" + i + ".wav"), "x");
    }
    return dir;
}

function snapshot(context) {
    return context.allClips().map(function (clip) {
        return clip.nodeId + "@" + (clip.parent ? clip.parent.name : "(none)") + ":" + clip.mediaPath;
    }).sort();
}

test("spike2.jsx is ASCII-only, stays in ES3 and never uses the path lookup", function () {
    var source = fs.readFileSync(SPIKE_JSX, "utf8");
    for (var i = 0; i < source.length; i++) {
        assert.ok(source.charCodeAt(i) <= 127, "non-ASCII character at " + i);
    }
    var code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    assert.equal(/=>/.test(code), false, "no arrow functions");
    assert.equal(/\b(const|let)\s/.test(code), false, "no const or let");
    assert.equal(code.indexOf("`"), -1, "no template literals");
    assert.equal(/\b(Object\.keys|Date\.now|Array\.isArray|JSON\.\w+)\s*\(/.test(code), false, "no ES5+ built-ins");
    assert.equal(/\.(forEach|map|filter)\s*\(/.test(code), false, "no ES5 array methods");
    assert.equal(source.indexOf("findItemsMatchingMediaPath"), -1, "identity comes from getMediaPath only");
});

test("spike2.jsx exposes one probe per question, plus the fingerprint and the clean-up", function () {
    var context = load();
    ["s1Labels", "s2ImportDate", "s3Event", "s4Stills", "s5Grow", "s9LabelBatch", "fingerprint", "inventory", "cleanup"]
        .forEach(function (name) {
            assert.equal(context.invoke("typeof $._BS2_." + name), "function", name);
        });
});

test("the probes touch nothing outside the spike bin, and the clean-up leaves the project as it was", function () {
    var dir = spikeDir();
    var context = load([
        { mediaPath: "C:\\real\\keep.mp4", binPath: "Edit" },
        { mediaPath: "C:\\real\\loose.wav", binPath: "" }
    ]);
    try {
        var before = snapshot(context);
        var fingerprint = context.invoke("$._BS2_.fingerprint()");

        var batch = path.join(dir, "batch");
        var files = fs.readdirSync(batch).map(function (f) { return path.join(batch, f); });
        var list = "[" + files.map(q).join(",") + "]";
        var frame = path.join(dir, "frames", "frame_001.png");

        var results = [
            context.invoke("$._BS2_.s1Labels(" + q(dir) + ")"),
            context.invoke("$._BS2_.s4Stills(" + q(frame) + "," + q(dir) + ")"),
            context.invoke("$._BS2_.s9LabelBatch(" + list + ",false," + q(dir) + ")"),
            context.invoke("$._BS2_.s9LabelBatch(" + list + ",true," + q(dir) + ")")
        ];
        results.forEach(function (r) { assert.ok(/^(ok|FAIL)\|/.test(r), "a probe answers in one line: " + r); });
        /* New items are counted wherever Premiere put them: here in the root (the mock's quirk). */
        assert.match(results[2], /\|newItems=3\|/, results[2]);
        assert.match(results[2], /\|landedInRoot=3\|/, results[2]);
        assert.match(context.invoke("$._BS2_.inventory()"), /^ok\|items=7\|/);

        /* Every import the spike made sits in its bin, none stranded in the root. */
        var spikeClips = context.allClips().filter(function (c) { return c.mediaPath.indexOf(dir) === 0; });
        assert.ok(spikeClips.length > 0, "the probes imported something");
        spikeClips.forEach(function (c) {
            assert.equal(c.parent && c.parent.name, "__binsync_spike", c.name + " was gathered into the spike bin");
        });

        var cleaned = context.invoke("$._BS2_.cleanup(" + q(dir) + ")");
        assert.match(cleaned, /^ok\|/, cleaned);
        assert.deepEqual(snapshot(context), before, "every real item is exactly where it was");
        assert.equal(context.invoke("$._BS2_.fingerprint()"), fingerprint);
        assert.equal(context.allBins().indexOf("__binsync_spike"), -1, "the spike bin is gone");
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("the clean-up refuses to delete a spike bin holding something the spike did not import", function () {
    var dir = spikeDir();
    var context = load([{ mediaPath: "C:\\real\\keep.mp4", binPath: "__binsync_spike" }]);
    try {
        var answer = context.invoke("$._BS2_.cleanup(" + q(dir) + ")");
        assert.match(answer, /^REFUSE\|/, answer);
        assert.ok(context.itemAt("__binsync_spike", "keep.mp4"), "the real item is still there");
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
