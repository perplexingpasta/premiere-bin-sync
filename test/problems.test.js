/*
 * problems.test.js - the problems list (simple redesign phase 4, D14, D15, seam S2): which problems
 * there are, their words and their buttons. The words are copied from docs/design/screens.md
 * section 4 as literals.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");

var problems = require("../extension/engine/problems");

function build(over) {
    var input = { flagged: [], mismatched: [], errors: [], hidden: {} };
    Object.keys(over || {}).forEach(function (k) { input[k] = over[k]; });
    return problems.build(input);
}

function jpegAsPng(extra) {
    var entry = { rel: "Gfx/logo.png", folderId: "f-foot", unreadable: false, detected: "jpeg", expects: "png",
                  suggestExtension: ".jpg", fingerprint: "12:34" };
    Object.keys(extra || {}).forEach(function (k) { entry[k] = extra[k]; });
    return entry;
}

test("a mismatched file with a known fix is no problem: it is being renamed", function () {
    assert.deepEqual(build({ mismatched: [jpegAsPng()] }), []);
    assert.equal(problems.canRename(jpegAsPng()), true);
});

test("a mismatched file whose new name is taken is a problem with Show in Explorer and Hide", function () {
    var list = build({ mismatched: [jpegAsPng({ refused: "logo.jpg already exists in Gfx" })] });
    assert.equal(list.length, 1);
    assert.equal(list[0].text, "logo.png is really a JPEG, but logo.jpg already exists");
    assert.deepEqual(list[0].actions, ["explorer", "hide"]);
    assert.equal(list[0].folderId, "f-foot");
    assert.equal(list[0].rel, "Gfx/logo.png");
});

test("a mismatched file whose rename failed for another reason says the reason", function () {
    var list = build({ mismatched: [jpegAsPng({ refused: "EBUSY: resource busy or locked" })] });
    assert.equal(list[0].text, "logo.png is really a JPEG, but it couldn't be renamed: EBUSY: resource busy or locked");
    assert.deepEqual(list[0].actions, ["explorer", "hide"]);
});

test("a file whose contents are unknown, or not media Bin Sync adds, isn't a file Premiere can open", function () {
    var unknown = { rel: "clip.mov", folderId: "f-foot", unreadable: true, detected: "something else", suggestExtension: null,
                    fingerprint: "1:2" };
    var pdf = { rel: "menu.png", folderId: "f-foot", unreadable: false, detected: "pdf", suggestExtension: ".pdf", fingerprint: "3:4" };
    var list = build({ mismatched: [unknown, pdf] });
    assert.deepEqual(list.map(function (p) { return p.text; }),
        ["clip.mov isn't a file Premiere can open", "menu.png isn't a file Premiere can open"]);
    list.forEach(function (p) { assert.deepEqual(p.actions, ["explorer", "hide"]); });
    assert.equal(problems.canRename(unknown), false);
    assert.equal(problems.canRename(pdf), false);
});

test("an import given up after its tries says Premiere couldn't open it, with Try again, Show in Explorer and Hide", function () {
    var flagged = { rel: "Air/drone_04.mov", folderId: "f-foot", reason: "import keeps failing", attempts: 3,
                    lastError: "The file format is not supported." };
    var list = build({ flagged: [flagged] });
    assert.equal(list.length, 1);
    assert.equal(list[0].text, "drone_04.mov: Premiere couldn't open it");
    assert.deepEqual(list[0].actions, ["retry", "explorer", "hide"]);
    assert.equal(list[0].entry, flagged, "what Try again acts on");
});

test("a failed check is a problem with Try again and Copy details, and no Hide", function () {
    var list = build({ errors: ["the project file is locked."] });
    assert.equal(list.length, 1);
    assert.equal(list[0].kind, "error");
    assert.equal(list[0].text, "Couldn't check the project: the project file is locked");
    assert.deepEqual(list[0].actions, ["retry", "copy"]);
});

test("a hidden problem is dropped; the same file for a new reason is shown again", function () {
    var flagged = { rel: "drone.mov", folderId: "f-foot", reason: "import keeps failing", attempts: 3, lastError: "boom" };
    var key = build({ flagged: [flagged] })[0].key;
    var hidden = {};
    hidden[key] = true;
    assert.deepEqual(build({ flagged: [flagged], hidden: hidden }), []);

    var again = { rel: "drone.mov", folderId: "f-foot", reason: "import keeps failing", attempts: 3, lastError: "a new error" };
    assert.equal(build({ flagged: [again], hidden: hidden }).length, 1, "a new reason: shown again");

    var unknown = { rel: "clip.mov", folderId: "f-foot", unreadable: true, fingerprint: "1:2" };
    var mkey = build({ mismatched: [unknown] })[0].key;
    var hid = {};
    hid[mkey] = true;
    assert.deepEqual(build({ mismatched: [unknown], hidden: hid }), []);
    assert.equal(build({ mismatched: [{ rel: "clip.mov", folderId: "f-foot", unreadable: true, fingerprint: "9:9" }], hidden: hid }).length, 1,
                 "the file changed: shown again");
});

test("every problem has a unique key and at least one button", function () {
    var list = build({
        errors: ["boom"],
        flagged: [{ rel: "a.mov", folderId: "f-foot", attempts: 3, lastError: "" }],
        mismatched: [jpegAsPng({ refused: "logo.jpg already exists in Gfx" }),
                     { rel: "b.mov", folderId: "f-foot", unreadable: true, fingerprint: "1:1" }]
    });
    assert.equal(list.length, 4);
    var keys = list.map(function (p) { return p.key; });
    assert.equal(new Set(keys).size, 4, keys.join(", "));
    list.forEach(function (p) { assert.ok(p.actions.length >= 1, p.text); });
});
