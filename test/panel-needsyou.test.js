/*
 * panel-needsyou - the one Needs you list in the booted panel (redesign phase 3, L7, L8, seam S1).
 *
 * Expected text is copied from docs/design/screens.md section 5 as literals, or from the user's
 * answers of 2026-11-28 where that section has none.
 *
 * Simple redesign phase 3: the removal cards are gone (ADR 0007). The card behaviour these tests
 * guard (one answer per card, the status count) is now shown with the mass-removal question and,
 * since phase 4, a problem.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");

var panel = require("./helpers/panel");
var bootFootage = panel.bootFootage;
var waitFor = panel.waitFor, textOf = panel.textOf, findButton = panel.findButton, isShown = panel.isShown;
var statusOf = panel.statusOf;

function buttonsIn(node, out) {
    var list = out || [];
    if (String(node.tagName).toLowerCase() === "button") { list.push(node); }
    panel.kidsOf(node).forEach(function (child) { buttonsIn(child, list); });
    return list;
}

/* The card a button sits in. */
function cardOf(node) {
    for (var at = node; at; at = at.parentNode) { if (at.entryKey) { return at; } }
    return null;
}

function needsYou(app) { return textOf(app.byId.needsYou); }

var JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

/* Footage with keep.mov and 11 more clips. */
function twelve() {
    var files = { "Footage/keep.mov": 10 };
    for (var i = 1; i <= 11; i++) { files["Footage/c" + (i < 10 ? "0" : "") + i + ".mov"] = 10; }
    return files;
}

async function deleteEleven(app) {
    Object.keys(twelve()).forEach(function (rel) { if (rel !== "Footage/keep.mov") { fs.unlinkSync(path.join(app.root, rel)); } });
    await waitFor("the mass-removal question", function () {
        app.byId.btnScan.onclick();
        return isShown(app.byId.needsYou) && needsYou(app).indexOf("11 files were deleted from disk") >= 0;
    });
}

/* Rewrites "Remove all removes every item in the group in one go" with the mass-removal question. */
test("Remove 11 items answers once: a double-click or a late click on Keep them does nothing more", async function () {
    var app = bootFootage(twelve());
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 12; });
        await deleteEleven(app);
        var remove = findButton(app.byId.needsYou, "Remove 11 items");
        var card = cardOf(remove);
        remove.onclick();
        remove.onclick();
        findButton(card, "Keep them").onclick();
        buttonsIn(card).forEach(function (b) { assert.equal(b.disabled, true, textOf(b) + " is off after one answer"); });
        assert.equal(panel.logFileText(app).split("Approved: c01.mov").length, 2, "answered once");
        assert.ok(panel.logFileText(app).indexOf("Not doing it") < 0, "Keep them did nothing");
        await waitFor("all eleven to be removed", function () { return app.context.allClips().length === 1; });
    } finally {
        app.stop();
    }
});

/* "Keep all keeps them, and they are not asked again" is covered by panel-decides "11 files deleted
   at once, Keep them: all stay, and reopening asks nothing". */

/* "Review each… lists the files; answering one leaves the others asked" and "an open Review each…
   list stays open across a check" are gone (simple redesign phase 4): the wrong-extension group was
   the last kind of card that grouped. A mismatched file with a fix is renamed by itself (ADR 0008),
   and problems are one row each (screens.md section 4). */

test("while anything needs you, the status says \"N things need you\", then \"1 thing needs you\", then \"Up to date\"", async function () {
    var files = twelve();
    files["Footage/logo.png"] = 10;
    var app = bootFootage(files);
    try {
        /* JPEG bytes under a .png name, and logo.jpg already taken: a problem, never imported. */
        fs.writeFileSync(path.join(app.root, "Footage", "logo.png"), JPEG);
        fs.writeFileSync(path.join(app.root, "Footage", "logo.jpg"), Buffer.concat([JPEG, Buffer.from("the real logo")]));
        await panel.whenReady(app);
        await waitFor("the files to arrive", function () { app.byId.btnScan.onclick(); return app.context.allClips().length === 13; });
        await deleteEleven(app);
        await waitFor("the problem too", function () {
            return needsYou(app).indexOf("logo.png is really a JPEG, but logo.jpg already exists") >= 0;
        });

        /* Two cards: the one for 11 deleted files counts as 1 (cards, not files). */
        assert.equal(statusOf(app), "2 things need you");
        assert.equal(app.byId.statusDot.className, "dot amber");
        assert.equal(textOf(app.byId.statusText), "Everything else is up to date · 13 files");

        findButton(app.byId.needsYou, "Keep them").onclick();
        await panel.waitForStatus(app, function (s) { return s === "1 thing needs you"; }, "one card left");

        fs.unlinkSync(path.join(app.root, "Footage", "logo.png"));
        await waitFor("the list to empty", function () { app.byId.btnScan.onclick(); return statusOf(app) === "Up to date"; });
        assert.equal(isShown(app.byId.needsYou), false, "the list is hidden when empty");
    } finally {
        app.stop();
    }
});
