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

/* Phase 7: walks the new screens (the problems list, a row's menu, Settings, Activity) instead of the
   folder settings view. */
test("every clickable thing ui.js makes is a <button> or a link", async function () {
    var app = panel.bootFootage({ "Footage/a.mov": 10, "Footage/Day1/b.mov": 10, "Footage/c.mov": 10 });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        var found = clickableNonButtons(app);
        assert.ok(panel.treeRows(app).length >= 2, "tree rows are drawn");

        /* A problem on screen: a file that is nothing Premiere can open. */
        fs.writeFileSync(path.join(app.root, "Footage", "x.mov"), "<html><body>403 Forbidden</body></html>");
        await waitFor("the problem", function () {
            app.byId.btnScan.onclick();
            return findButton(app.byId.problemsList, "Hide");
        });
        app.byId.btnProblems.onclick();
        clickableNonButtons(app, found);
        app.byId.btnProblemsBack.onclick();

        var row = panel.treeRows(app)[0];
        row.more.onclick();
        clickableNonButtons(app, found);

        app.byId.btnSettings.onclick();
        assert.ok(isShown(app.byId.settingsView));
        clickableNonButtons(app, found);
        app.byId.btnSettingsBack.onclick();
        app.byId.btnFooterActivity.onclick();
        assert.ok(isShown(app.byId.activityView));
        clickableNonButtons(app, found);

        assert.deepEqual(Object.keys(found), []);
    } finally {
        app.stop();
    }
});

/* screens.md "Shared layout": main screens have the footer (Pause, + Add folder, Activity ›) and the
   gear; Settings, Activity and Problems have a Back arrow and their title. One view at a time.
   Rewrites "each view has its own footer: the project line shows only under the main view". */
test("the footer shows only under the main view; Settings, Problems and Activity have Back and their title", async function () {
    var app = panel.bootFootage({ "Footage/a.mov": 10 });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 1; });
        assert.ok(isShown(app.byId.btnFooterActivity), "under the main view");
        assert.ok(isShown(app.byId.btnAddFolder));
        assert.ok(isShown(app.byId.btnSettings));
        [["btnSettings", "settingsView", "btnSettingsBack", "Settings"],
         ["btnFooterActivity", "activityView", "btnActivityBack", "Activity"]].forEach(function (v) {
            app.byId[v[0]].onclick();
            assert.ok(isShown(app.byId[v[1]]), v[3] + " shows");
            assert.equal(isShown(app.byId.mainView), false, "instead of the main view");
            assert.equal(isShown(app.byId.btnFooterActivity), false, "no main footer under " + v[3]);
            assert.equal(app.byId[v[2]].getAttribute("aria-label"), "Back");
            assert.equal(textOf(app.byId[v[2]].parentNode).replace(/^← /, ""), v[3]);
            app.byId[v[2]].onclick();
            assert.ok(isShown(app.byId.mainView), "Back returns to the main view");
        });
        assert.equal(textOf(app.byId.btnProblemsBack.parentNode).replace(/^← /, ""), "Problems");
    } finally {
        app.stop();
    }
});

/* screens.md "The bin tree": a box headed Bins, with Open home folder on the right of the heading.
   Rewrites "the folder list is headed Folders, with + Add" (+ Add folder is in the footer now). */
test("the bin tree is headed Bins, with Open home folder on the right", async function () {
    var app = panel.boot({ files: { "Footage/a.mov": 10 }, legacyRoot: null });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 1; });
        var head = app.byId.btnOpenHome.parentNode;
        assert.equal(textOf(head), "Bins Open home folder");
        assert.ok(isShown(app.byId.btnOpenHome));
        assert.equal(textOf(app.byId.btnAddFolder), "+ Add folder");
    } finally {
        app.stop();
    }
});
