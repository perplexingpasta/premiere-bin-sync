/*
 * panel-needsyou - the one Needs you list in the booted panel (redesign phase 3, L7, L8, seam S1).
 *
 * Expected text is copied from docs/design/screens.md section 5 as literals, or from the user's
 * answers of 2026-11-28 where that section has none.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var os = require("os");
var path = require("path");

var panel = require("./helpers/panel");
var folders = require("./helpers/folders");
var watchconfig = require("../extension/engine/watchconfig");
var waitFor = panel.waitFor, textOf = panel.textOf, findButton = panel.findButton, isShown = panel.isShown;
var statusOf = panel.statusOf, readState = panel.readState;

function quietly(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

/* A project outside the fixture tree whose sidecar watches <root>/Footage as a wrapper bin. */
function bootFootage(files) {
    var lone = fs.mkdtempSync(path.join(os.tmpdir(), "binsync-needs-"));
    var app = panel.boot({
        files: files,
        projectPath: path.join(lone, "Edit.prproj"),
        legacyRoot: path.join(lone, "not-ads"),
        sidecar: function (root) {
            var doc = watchconfig.emptyDoc();
            doc.folders.push(folders.entry(path.join(root, "Footage"),
                { target: { kind: "wrapper", binName: "Footage" }, looseFilesBin: null }, "f-foot01"));
            return doc;
        }
    });
    var stop = app.stop;
    app.stop = function () { stop(); try { fs.rmSync(lone, { recursive: true, force: true }); } catch (e) { /* temp */ } };
    return app;
}

function buttonsIn(node, out) {
    var list = out || [];
    if (String(node.tagName).toLowerCase() === "button") { list.push(node); }
    (node.children || []).forEach(function (child) { buttonsIn(child, list); });
    return list;
}

/* The card a button sits in. */
function cardOf(node) {
    for (var at = node; at; at = at.parentNode) { if (at.entryKey) { return at; } }
    return null;
}

function needsYou(app) { return textOf(app.byId.needsYou); }

/* Delete files on disk and wait until their question is asked (one check records the absence, the
   next asks). */
async function deleteAndWait(app, rels, title) {
    rels.forEach(function (rel) { fs.unlinkSync(path.join(app.root, rel)); });
    await waitFor("the question: " + title, function () {
        app.byId.btnScan.onclick();
        return isShown(app.byId.needsYou) && needsYou(app).indexOf(title) >= 0;
    });
}

var FOUR = { "Footage/a.mov": 10, "Footage/b.mov": 10, "Footage/c.mov": 10, "Footage/keep.mov": 10 };

test("Remove all removes every item in the group in one go", async function () {
    var app = bootFootage(FOUR);
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 4; });
        await deleteAndWait(app, ["Footage/a.mov", "Footage/b.mov", "Footage/c.mov"], "3 files were deleted from Footage");
        assert.ok(needsYou(app).indexOf("They're still in your project. Remove them from the project too?") >= 0, needsYou(app));

        var removeAll = findButton(app.byId.needsYou, "Remove all 3");
        assert.ok(removeAll, "Remove all 3 is offered: " + needsYou(app));
        var card = cardOf(removeAll);
        removeAll.onclick();
        /* A double-click, or a late click on another button, must not answer a second time. */
        removeAll.onclick();
        findButton(card, "Keep all").onclick();
        buttonsIn(card).forEach(function (b) { assert.equal(b.disabled, true, textOf(b) + " is off after one answer"); });
        ["a.mov", "b.mov", "c.mov"].forEach(function (name) {
            assert.equal(app.byId.log.text().split("Approved: " + name).length, 2, "answered once: " + name);
        });
        assert.ok(app.byId.log.text().indexOf("Not doing it") < 0, "Keep all did nothing");

        await waitFor("all three to be removed", function () { return app.context.allClips().length === 1; });
        await waitFor("the card to go", function () { return needsYou(app).indexOf("deleted from Footage") < 0; });
        assert.ok(app.context.itemAt("Footage", "keep.mov"), "the file still on disk stays");
    } finally {
        app.stop();
    }
});

test("Keep all keeps them, and they are not asked again on the next cycle", async function () {
    var app = bootFootage(FOUR);
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 4; });
        await deleteAndWait(app, ["Footage/a.mov", "Footage/b.mov"], "2 files were deleted from Footage");
        findButton(app.byId.needsYou, "Keep all").onclick();
        await waitFor("the card to go", function () { return needsYou(app).indexOf("deleted from Footage") < 0; });
        for (var i = 0; i < 3; i++) { app.byId.btnScan.onclick(); await quietly(80); }
        assert.equal(needsYou(app).indexOf("deleted from Footage"), -1, "not asked again: " + needsYou(app));
        assert.equal(app.context.allClips().length, 4, "both kept in the project");
        var answers = readState(app).approvals;
        assert.equal(answers["a.mov"].decision, "deny");
        assert.equal(answers["b.mov"].decision, "deny");
    } finally {
        app.stop();
    }
});

/* The card (or review line) whose key ends with `tail`. */
function cardNamed(node, tail) {
    if (node.entryKey && node.entryKey.slice(-tail.length) === tail) { return node; }
    var children = node.children || [];
    for (var i = 0; i < children.length; i++) {
        var found = cardNamed(children[i], tail);
        if (found) { return found; }
    }
    return null;
}

test("Review each… lists the files; answering one leaves the others asked", async function () {
    var app = bootFootage(FOUR);
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 4; });
        await deleteAndWait(app, ["Footage/a.mov", "Footage/b.mov", "Footage/c.mov"], "3 files were deleted from Footage");
        var review = findButton(app.byId.needsYou, "Review each…");
        assert.equal(review.getAttribute("aria-expanded"), "false");
        review.onclick();
        var hide = findButton(app.byId.needsYou, "Hide list");
        assert.ok(hide, "Review each… becomes Hide list");
        assert.equal(hide.getAttribute("aria-expanded"), "true");
        ["a.mov", "b.mov", "c.mov"].forEach(function (rel) {
            var line = cardNamed(app.byId.needsYou, ":" + rel);
            assert.ok(line, rel + " has a line");
            assert.equal(textOf(line), rel + " Remove Keep", "its path, Remove and Keep, and no note about sequences");
        });

        findButton(cardNamed(app.byId.needsYou, ":a.mov"), "Remove").onclick();
        await waitFor("a.mov to be removed", function () { return app.context.itemAt("Footage", "a.mov") === null; });
        await waitFor("the card to count two", function () {
            return needsYou(app).indexOf("2 files were deleted from Footage") >= 0;
        });
        assert.ok(cardNamed(app.byId.needsYou, ":b.mov") && cardNamed(app.byId.needsYou, ":c.mov"), "the others are still asked");
        assert.equal(cardNamed(app.byId.needsYou, ":a.mov"), null);
        assert.ok(app.context.itemAt("Footage", "b.mov") && app.context.itemAt("Footage", "c.mov"), "and still in the project");
    } finally {
        app.stop();
    }
});

test("an open Review each… list stays open across a check", async function () {
    var five = { "Footage/a.mov": 10, "Footage/b.mov": 10, "Footage/c.mov": 10, "Footage/d.mov": 10, "Footage/keep.mov": 10 };
    var app = bootFootage(five);
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 5; });
        await deleteAndWait(app, ["Footage/a.mov", "Footage/b.mov"], "2 files were deleted from Footage");
        findButton(app.byId.needsYou, "Review each…").onclick();
        var hide = findButton(app.byId.needsYou, "Hide list");
        var line = cardNamed(app.byId.needsYou, ":a.mov");
        for (var i = 0; i < 3; i++) { app.byId.btnScan.onclick(); await quietly(80); }
        assert.ok(findButton(app.byId.needsYou, "Hide list") === hide, "the same button: not redrawn");
        assert.ok(cardNamed(app.byId.needsYou, ":a.mov") === line, "the same line");

        /* The group changes: the list is drawn again, and stays open. */
        await deleteAndWait(app, ["Footage/c.mov"], "3 files were deleted from Footage");
        assert.ok(findButton(app.byId.needsYou, "Hide list"), "still open");
        assert.ok(cardNamed(app.byId.needsYou, ":c.mov"), "with the new file in it");
    } finally {
        app.stop();
    }
});

test("while anything needs you, the status says \"N things need you\", then \"1 thing needs you\", then \"Up to date\"", async function () {
    var app = bootFootage({ "Footage/a.mov": 10, "Footage/b.mov": 10, "Footage/keep.mov": 10, "Footage/logo.png": 10 });
    try {
        /* JPEG bytes under a .png name: a mismatched file, never imported. */
        fs.writeFileSync(path.join(app.root, "Footage", "logo.png"),
            Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]));
        await panel.whenReady(app);
        await waitFor("the files to arrive", function () { app.byId.btnScan.onclick(); return app.context.allClips().length === 3; });
        await deleteAndWait(app, ["Footage/a.mov", "Footage/b.mov"], "2 files were deleted from Footage");
        await waitFor("the mismatched file too", function () { return needsYou(app).indexOf("logo.png is really a JPEG picture") >= 0; });

        /* Two cards: the one for 2 deleted files counts as 1 (cards, not files). */
        assert.equal(statusOf(app), "2 things need you");
        assert.equal(app.byId.statusDot.className, "dot amber");
        assert.equal(textOf(app.byId.statusText), "Everything else is up to date · 3 files");

        findButton(app.byId.needsYou, "Keep all").onclick();
        await panel.waitForStatus(app, function (s) { return s === "1 thing needs you"; }, "one card left");

        fs.unlinkSync(path.join(app.root, "Footage", "logo.png"));
        await waitFor("the list to empty", function () { app.byId.btnScan.onclick(); return statusOf(app) === "Up to date"; });
        assert.equal(isShown(app.byId.needsYou), false, "the list is hidden when empty");
    } finally {
        app.stop();
    }
});
