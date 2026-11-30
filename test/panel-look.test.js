/*
 * panel-look - the booted panel's views and keyboard reach (redesign phase 7, L16, L17, seam S1).
 * Tab and Enter / Space only reach what is a real button or link, so that is checked too.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");

var panel = require("./helpers/panel");
var waitFor = panel.waitFor, findButton = panel.findButton, isShown = panel.isShown, textOf = panel.textOf;

/* Every node that can be clicked and is not a <button> or <a>, anywhere in the panel. */
function clickableNonButtons(app, out) {
    var seen = [];
    var found = out || {};
    function walk(node) {
        if (!node || seen.indexOf(node) >= 0) { return; }
        seen.push(node);
        var tag = String(node.tagName).toLowerCase();
        if (node.onclick && tag !== "button" && tag !== "a") {
            found[tag + (node.id ? "#" + node.id : "") + " \"" + textOf(node).slice(0, 40) + "\""] = true;
        }
        panel.kidsOf(node).forEach(walk);
    }
    Object.keys(app.byId).forEach(function (id) { walk(app.byId[id]); });
    return found;
}

test("every clickable thing ui.js makes is a <button> or a link", async function () {
    var app = panel.bootFootage({ "Footage/a.mov": 10, "Footage/b.mov": 10, "Footage/c.mov": 10 });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        var found = clickableNonButtons(app);
        assert.ok(app.byId.folders.firstChild, "a folder row is drawn");

        /* A grouped Needs you card, with its Review each… list open: two JPEGs under a .png name
           (removals no longer ask, ADR 0007). */
        var jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
        fs.writeFileSync(path.join(app.root, "Footage", "x.png"), jpeg);
        fs.writeFileSync(path.join(app.root, "Footage", "y.png"), jpeg);
        await waitFor("the question", function () {
            app.byId.btnScan.onclick();
            return findButton(app.byId.needsYou, "Review each…");
        });
        findButton(app.byId.needsYou, "Review each…").onclick();
        assert.ok(findButton(app.byId.needsYou, "Hide list"), "the review list is open");
        clickableNonButtons(app, found);

        /* Activity, then a folder's settings. */
        app.byId.btnFooterActivity.onclick();
        assert.ok(isShown(app.byId.activityView));
        clickableNonButtons(app, found);
        app.byId.btnActivityBack.onclick();
        app.byId.folders.firstChild.onclick();
        assert.ok(isShown(app.byId.folderSettings));
        clickableNonButtons(app, found);

        assert.deepEqual(Object.keys(found), []);
    } finally {
        app.stop();
    }
});

/* screens.md: Main's footer is "Project: <file name>" and "Activity ›" (Shared layout); the settings
   view's is Pause this folder only / Stop watching… (section 6); Activity's is Open log file / Copy
   details for a bug report (section 8). One view, one footer. */
test("each view has its own footer: the project line shows only under the main view", async function () {
    var app = panel.bootFootage({ "Footage/a.mov": 10 });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 1; });
        assert.ok(isShown(app.byId.footerProject), "under the main view");
        assert.ok(isShown(app.byId.btnFooterActivity));

        app.byId.btnFooterActivity.onclick();
        assert.equal(isShown(app.byId.footerProject), false, "not under Activity");
        assert.equal(isShown(app.byId.btnFooterActivity), false);
        assert.ok(isShown(app.byId.btnCopyReport), "Activity's own buttons are");
        app.byId.btnActivityBack.onclick();
        assert.ok(isShown(app.byId.footerProject), "back under the main view");

        app.byId.folders.firstChild.onclick();
        assert.equal(isShown(app.byId.footerProject), false, "not under a folder's settings");
        assert.ok(isShown(app.byId.btnStopWatching), "the settings' own buttons are");
        app.byId.btnBack.onclick();
        assert.ok(isShown(app.byId.footerProject));
    } finally {
        app.stop();
    }
});

/* screens.md section 3: a "Folders" label, with an "+ Add" button on the right. */
test("the folder list is headed Folders, with + Add", async function () {
    var app = panel.bootFootage({ "Footage/a.mov": 10 });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 1; });
        var head = app.byId.btnAddFolder.parentNode;
        assert.equal(textOf(head).replace(/\s+/g, " ").trim(), "Folders + Add");
        assert.ok(/\blabel\b/.test(panel.kidsOf(head)[0].className), "styled as a section label");
    } finally {
        app.stop();
    }
});
