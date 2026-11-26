/*
 * paths + protocol - the two pure pieces everything else stands on.
 * If these are right, a backslash or a space in a file name can never corrupt a command.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");

var paths = require("../extension/engine/paths");
var protocol = require("../extension/engine/protocol");

test("isUnder: containment with a separator guard", function () {
    var root = "C:\\Users\\rexon\\Creative Strategy\\creative-strategy-workspace\\brands\\cupidsgram\\ads";
    assert.equal(paths.isUnder(root, root + "\\b-rolls\\clip.mp4"), true);
    assert.equal(paths.isUnder(root, root), true);
    assert.equal(paths.isUnder(root, "C:\\Users\\rexon\\ads-old\\clip.mp4"), false);
    assert.equal(paths.isUnder(root, "D:\\elsewhere\\clip.mp4"), false);
    assert.equal(paths.isUnder(root, ""), false);
    assert.equal(paths.isUnder("", root), false);
});

test("isUnder: case and separator insensitive, trailing slash tolerated", function () {
    assert.equal(paths.isUnder("C:/Users/Rexon/Ads/", "c:\\users\\rexon\\ads\\x.mp4"), true);
    assert.equal(paths.isUnder("C:/ads", "c:/ADS-deep/x.mp4"), false);
});

test("relativeTo", function () {
    assert.equal(paths.relativeTo("C:\\ads", "C:\\ads\\b-rolls\\x.mp4"), "b-rolls/x.mp4");
    assert.equal(paths.relativeTo("C:\\ads", "C:\\ads"), null);
    assert.equal(paths.relativeTo("C:\\ads", "C:\\other\\x.mp4"), null);
});

test("binAncestors: parents before children, no duplicates", function () {
    assert.deepEqual(paths.binAncestors("a/b/c"), ["a", "a/b", "a/b/c"]);
    assert.deepEqual(paths.binAncestors("b-rolls"), ["b-rolls"]);
    assert.deepEqual(paths.binAncestors(""), []);
});

test("binDepth / binName / binParent", function () {
    assert.equal(paths.binDepth("a/b/c"), 3);
    assert.equal(paths.binDepth(""), 0);
    assert.equal(paths.binName("a/b/c"), "c");
    assert.equal(paths.binParent("a/b/c"), "a/b");
    assert.equal(paths.binParent("a"), null);
});

test("protocol: escape/unescape round-trips every shape a real path has", function () {
    var vectors = [
        "",
        "plain.mp4",
        "C:\\Users\\rexon\\Creative Strategy\\creative-strategy-workspace\\brands\\cupidsgram\\ads\\b-rolls\\clip.mp4",
        "sarah lexis - ugc girl in bedroom/1.png",
        "projects/B2A4C1 - personalized DIY angle emily ai ugc/clips",
        "a\tb.mp4",                       /* literal tab in a value */
        "line\nbreak.mp4",                /* literal newline */
        "C:\\t",                          /* literal backslash + t: must not become a tab */
        "back\\\\slash.mp4",              /* doubled backslash */
        "em dash - accent é - quote \"q\".mov"
    ];
    vectors.forEach(function (value) {
        var encoded = protocol.escapeValue(value);
        assert.equal(encoded.indexOf("\t"), -1, "escaped value must contain no raw tab: " + JSON.stringify(value));
        assert.equal(encoded.indexOf("\n"), -1, "escaped value must contain no raw newline: " + JSON.stringify(value));
        assert.equal(protocol.unescapeValue(encoded), value, "round trip failed for " + JSON.stringify(value));
    });
});

test("protocol: encodeCommand shapes (bin paths are one field per component)", function () {
    var tab = protocol.SEPARATOR;
    assert.equal(protocol.encodeCommand({ type: "ensureBin", binPath: "b-rolls" }), "ensureBin" + tab + "b-rolls");
    assert.equal(protocol.encodeCommand({ type: "ensureBin", binPath: "projects/A/clips" }),
                 ["ensureBin", "projects", "A", "clips"].join(tab));
    assert.equal(protocol.encodeCommand({ type: "removeBin", binPath: "a/b" }),
                 ["removeBin", "a", "b"].join(tab));
    assert.equal(protocol.encodeCommand({ type: "refresh", mediaPath: "C:\\ads\\x.mp4" }),
                 ["refresh", protocol.escapeValue("C:\\ads\\x.mp4")].join(tab));
    assert.equal(protocol.encodeCommand({ type: "import", mediaPath: "C:\\ads\\x.mp4", binPath: "b-rolls", importDate: "2026-11-27 09:05" }),
                 ["import", protocol.escapeValue("C:\\ads\\x.mp4"), "2026-11-27 09:05", "b-rolls"].join(tab));
    assert.equal(protocol.encodeCommand({ type: "importSequence", mediaPath: "C:\\a\\f_001.png", binPath: "SFX/Shots", importDate: "d" }),
                 ["importSequence", protocol.escapeValue("C:\\a\\f_001.png"), "d", "SFX", "Shots"].join(tab));
    assert.equal(protocol.encodeCommand({ type: "extendSequence", mediaPath: "C:\\a\\f_001.png", frames: 90 }),
                 ["extendSequence", protocol.escapeValue("C:\\a\\f_001.png")].join(tab));
    assert.equal(protocol.encodeCommand({ type: "setLabel", target: "item", mediaPath: "C:\\a\\x.wav", label: 4 }),
                 ["setLabel", "4", "item", protocol.escapeValue("C:\\a\\x.wav")].join(tab));
    assert.equal(protocol.encodeCommand({ type: "setLabel", target: "bin", binPath: "SFX/Hits", label: 0 }),
                 ["setLabel", "0", "bin", "SFX", "Hits"].join(tab));
    assert.equal(protocol.encodeCommand({ type: "changePath", oldMediaPath: "C:\\a\\old.mp4", mediaPath: "C:\\a\\new.mp4" }),
                 ["changePath", protocol.escapeValue("C:\\a\\old.mp4"), protocol.escapeValue("C:\\a\\new.mp4")].join(tab));
    assert.throws(function () { protocol.encodeCommand({ type: "nonsense" }); });
});

test("protocol: the index carries each item's and each bin's colour label, and round-trips", function () {
    var tab = protocol.SEPARATOR;
    var text = ["bin" + tab + "SFX", "label" + tab + "4",
                "item" + tab + "n1" + tab + protocol.escapeValue("C:\\a\\x.wav") + tab + "SFX", "label" + tab + "2",
                "item" + tab + "n2" + tab + protocol.escapeValue("C:\\a\\y.wav") + tab + "SFX"].join("\n");
    var parsed = protocol.parseIndex(text);
    assert.equal(parsed.items[0].label, 2);
    assert.equal(parsed.items[1].label, undefined, "no label line: unknown");
    assert.deepEqual(parsed.binLabels, { "SFX": 4 });
    assert.deepEqual(protocol.parseIndex(protocol.encodeIndex(parsed)), parsed);
    assert.deepEqual(protocol.parseIndex("item" + tab + "n" + tab + "p").binLabels, {}, "an index without labels still parses");
});

test("protocol: identity never travels as a nodeId, only as a media path", function () {
    var command = protocol.encodeCommand({ type: "remove", nodeId: "n1", mediaPath: "C:\\ads\\x.mp4" });
    assert.equal(command.indexOf("n1"), -1, "a stored nodeId must never reach the host");
    assert.ok(command.indexOf(protocol.escapeValue("C:\\ads\\x.mp4")) > 0);
});

test("protocol: bin components survive a name that contains a slash", function () {
    /* The old design joined components with "/" and escaped the literal one - which a split on
       "/" then split anyway. Components travel as separate fields, so nothing is ever split. */
    var fields = protocol.binFields("odd/name");
    assert.deepEqual(fields, ["odd", "name"]);
    assert.deepEqual(protocol.binFields("one component with spaces"), ["one component with spaces"]);
    assert.equal(protocol.parseBinPath(fields), "odd/name");
    assert.equal(protocol.parseBinPath(["projects", "B2A4C1 - emily", "clips"]), "projects/B2A4C1 - emily/clips");
    /* A component that itself contains a slash stays whole. */
    var literal = protocol.binFields("odd").concat([protocol.escapeValue("name/with slash")]);
    assert.equal(protocol.parseBinPath(literal), "odd/name/with slash");
    assert.deepEqual(literal.map(protocol.unescapeValue), ["odd", "name/with slash"]);
});

test("protocol: a whole plan survives the wire and results come back parsed", function () {
    var plan = [
        { type: "ensureBin", binPath: "b-rolls" },
        { type: "import", mediaPath: "C:\\ads\\b-rolls\\clip one.mp4", binPath: "b-rolls" },
        { type: "remove", nodeId: "n7" }
    ];
    var text = protocol.encodePlan(plan);
    assert.equal(text.split(protocol.LINE).length, 3);

    var fakeAnswer = [
        "ok" + protocol.SEPARATOR + "ensureBin" + protocol.SEPARATOR + "created:b-rolls",
        "ok" + protocol.SEPARATOR + "import" + protocol.SEPARATOR + "node-42",
        "refuse" + protocol.SEPARATOR + "remove" + protocol.SEPARATOR + "item is used in a sequence"
    ].join(protocol.LINE);

    var results = protocol.decodeResults(fakeAnswer);
    assert.equal(results.length, 3);
    assert.equal(results[0].status, "ok");
    assert.equal(results[0].payload, "created:b-rolls");
    assert.equal(results[1].payload, "node-42");
    assert.equal(results[2].status, "refuse");
    assert.equal(results[2].payload, "item is used in a sequence");
});
