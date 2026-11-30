/*
 * panel-needsyou - answering a question in the booted panel (redesign phase 3, L7, L8, seam S1).
 * Simple redesign phase 7: Needs you is gone; a question is the question box under the status, and
 * what couldn't be added is the problems line (screens.md sections 3 and 5).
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

function needsYou(app) { return panel.questionText(app); }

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
        return needsYou(app).indexOf("11 files were deleted from disk") >= 0;
    });
}

/* Rewrites "Remove all removes every item in the group in one go" with the mass-removal question. */
test("Remove 11 items answers once: a double-click or a late click on Keep them does nothing more", async function () {
    var app = bootFootage(twelve());
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 12; });
        await deleteEleven(app);
        var remove = findButton(app.byId.question, "Remove 11 items");
        var card = app.byId.question;
        remove.onclick();
        remove.onclick();
        findButton(card, "Keep them").onclick();
        buttonsIn(card).filter(function (b) { return textOf(b) !== "Show files"; }).forEach(function (b) {
            assert.equal(b.disabled, true, textOf(b) + " is off after one answer");
        });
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

/* Rewrites "while anything needs you, the status says \"N things need you\", then \"1 thing needs
   you\", then \"Up to date\"": a question says Waiting for your OK; a problem never changes the status,
   it is the problems line (screens.md sections 3 and 5). */
test("a question says Waiting for your OK; once answered, a problem left over is only the problems line", async function () {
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
        await waitFor("the problem too", function () { return panel.problemsLine(app) === "1 file couldn't be added ›"; });
        assert.equal(statusOf(app), "Waiting for your OK");
        assert.equal(app.byId.statusDot.className, "dot amber");

        findButton(app.byId.question, "Keep them").onclick();
        await panel.waitForStatus(app, function (s) { return s === "All synced"; }, "All synced");
        assert.equal(needsYou(app), "", "no question");
        assert.equal(panel.problemsLine(app), "1 file couldn't be added ›", "the problem stays on its line");

        fs.unlinkSync(path.join(app.root, "Footage", "logo.png"));
        await waitFor("the problems line to go", function () { app.byId.btnScan.onclick(); return panel.problemsLine(app) === ""; });
        assert.equal(statusOf(app), "All synced");
    } finally {
        app.stop();
    }
});
