/*
 * jsx-parity - runs the REAL binsync.jsx in Node and checks the parts that can corrupt silently:
 *
 *   - the escape table, which the Node side and the ExtendScript side must implement identically
 *   - bin-path splitting, which decides bin names
 *   - the ban on findItemsMatchingMediaPath, the lookup that returned 114 wrong items
 *
 * If these pass, a backslash, a space or a non-ASCII character cannot silently turn into a
 * mis-typed path or a bin named after half a path.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");

var fake = require("./helpers/fake-premiere");
var hostModule = require("../extension/js/host");
var protocol = require("../extension/engine/protocol");
var paths = require("../extension/engine/paths");

test("binsync.jsx loads and exposes the expected entry points", function () {
    var context = fake.create({ projectPath: "C:\\ads\\test.prproj" });
    var api = context.app;                                     /* triggers nothing, just loads */
    assert.ok(api);
    var reply = context.invoke("$._BSN_.version()");
    assert.equal(reply, "ok|binsync 1");
});

/*
 * Every entry point has to hand back a STRING.
 *
 * The handler helpers (ok/fail/refuse/skip) build result objects for apply() to collect, and the
 * first version of the save verb returned one of those by mistake - so the panel saw
 * "[object Object]" instead of a status line, and the project would never have been saved. Each
 * entry point is checked for that shape here.
 */
test("every ExtendScript entry point returns a wire line, not an internal result object", function () {
    var context = fake.create({ projectPath: "C:\\ads\\test.prproj" });
    var entryPoints = [
        { name: "version", script: "$._BSN_.version()", status: "ok" },
        { name: "ping", script: "$._BSN_.ping()", status: "ok" },
        { name: "inUse", script: "$._BSN_.inUse()", status: "ok" },
        { name: "save", script: "$._BSN_.save()", status: "ok" },
        { name: "selfTest", script: '$._BSN_.selfTest("x")', status: "ok" },
        { name: "echoFields", script: '$._BSN_.echoFields("a")', status: "ok" },
        { name: "notify", script: '$._BSN_.notify("Bin Sync: test")', status: "ok" },
        { name: "index", script: "$._BSN_.index()", status: null }   /* a list of bin/item lines */
    ];

    entryPoints.forEach(function (entry) {
        var raw = context.invoke(entry.script);
        assert.equal(typeof raw, "string", entry.name + " returned " + typeof raw);
        assert.equal(raw.indexOf("[object"), -1, entry.name + " stringified an object: " + raw);
        if (entry.status) {
            assert.ok(new RegExp("^" + entry.status + "\\b").test(raw),
                entry.name + " must answer with a status line, got: " + raw);
        }
    });
});

test("the force field is only ever added to a forced removal", function () {
    var plain = protocol.encodeCommand({ type: "remove", mediaPath: "C:\\ads\\x.mp4" });
    var forced = protocol.encodeCommand({ type: "remove", mediaPath: "C:\\ads\\x.mp4", force: true });
    assert.equal(plain.split(protocol.SEPARATOR).length, 2);
    assert.equal(forced, plain + protocol.SEPARATOR + "force");
});

test("the escape table in binsync.jsx matches protocol.js for every vector", function () {
    var context = fake.create({});
    /* Call the host the way the panel does, through the real driver. */
    var host = hostModule.createHost(context.invoke);
    return host.selfTest().then(function (result) {
        assert.equal(result.mismatches.length, 0,
            "escape mismatches: " + JSON.stringify(result.mismatches));
        assert.equal(result.ok, true);
    });
});

test("the escape table survives non-ASCII, backslashes and literal escape sequences", function () {
    var context = fake.create({});
    var host = hostModule.createHost(context.invoke);
    var vectors = [
        "C:\\Users\\editor\\Creative Work\\media\\b-rolls\\clip.mp4",
        "C:\\t",                                  /* literal backslash-t: must NOT become a tab */
        "back\\\\slash.mp4",
        "unicode \u00e9\u00e8\u00fc\u00f1 \u2013 em dash",
        "spaces and   gaps.mp4"
    ];
    return host.selfTest(vectors).then(function (result) {
        assert.equal(result.ok, true, JSON.stringify(result.mismatches));
    });
});

test("multi-field arguments arrive intact - that is how bin paths travel", function () {
    var context = fake.create({});
    var host = hostModule.createHost(context.invoke);
    var groups = [
        ["b-rolls"],
        ["projects", "B2A4C1 - personalized DIY angle emily ai ugc", "clips"],
        ["references", "ai people", "sarah lexis - ugc girl in bedroom"],
        ["a", "b", "c", "d", "e"],
        ["name with  spaces", "and\\backslash", "unicode \u00e9\u00e8"]
    ];
    return host.echoFields(groups).then(function (echoed) {
        var expected = groups.map(function (fields) { return fields.map(protocol.escapeValue); });
        assert.deepEqual(echoed, expected, "every component must come back exactly as sent");
    });
});

test("a bin component containing a slash stays one component", function () {
    var context = fake.create({});
    var host = hostModule.createHost(context.invoke);
    return host.echoFields([["odd", "name/with slash"], ["odd/name", "x"]]).then(function (echoed) {
        assert.deepEqual(echoed, [["odd", "name/with slash"], ["odd/name", "x"]],
            "nothing may be split on a separator, because no separator is ever sent");
    });
});

test("binsync.jsx never splits anything on a slash", function () {
    var source = fs.readFileSync(fake.JSX_PATH, "utf8");
    assert.equal(source.indexOf('.split("/")'), -1,
        "bin components travel as fields; splitting on a slash is the bug this design removed");
});

test("binsync.jsx is ASCII-only and stays in the ES3 dialect", function () {
    var source = fs.readFileSync(fake.JSX_PATH, "utf8");
    var bytes = fs.readFileSync(fake.JSX_PATH);
    var nonAscii = [];
    for (var i = 0; i < source.length; i++) {
        if (source.charCodeAt(i) > 127) { nonAscii.push(i); }
    }
    assert.deepEqual(nonAscii, [], "ExtendScript mangles non-ASCII characters into useless errors");

    /* Comments mention these constructs, so strip them before looking for real usage. */
    var code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    assert.equal(/=>/.test(code), false, "no arrow functions");
    assert.equal(/\bconst\s/.test(code), false, "no const");
    assert.equal(/\blet\s/.test(code), false, "no let");
    assert.equal(code.indexOf("`"), -1, "no template literals");
    assert.equal(/\bObject\.keys\s*\(/.test(code), false, "no Object.keys in ES3");
    assert.equal(/\bDate\.now\s*\(/.test(code), false, "no Date.now in ES3");
    assert.equal(/\bArray\.isArray\s*\(/.test(code), false, "no Array.isArray in ES3");
    assert.equal(/\bJSON\.\w+\s*\(/.test(code), false, "no JSON in ExtendScript");
    assert.equal(/\.forEach\s*\(/.test(code), false, "no Array.prototype.forEach in ES3");
    assert.equal(/\.map\s*\(/.test(code), false, "no Array.prototype.map in ES3");
    assert.equal(/\.filter\s*\(/.test(code), false, "no Array.prototype.filter in ES3");
    assert.ok(bytes.length > 0);
});

test("binsync.jsx never calls the lookup that returned 114 wrong items", function () {
    var source = fs.readFileSync(fake.JSX_PATH, "utf8");
    assert.equal(source.indexOf("findItemsMatchingMediaPath"), -1,
        "identity must come from a full walk + getMediaPath(), never from that call");
});
