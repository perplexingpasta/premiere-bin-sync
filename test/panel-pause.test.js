/*
 * panel-pause - the mirror runs by itself, and Pause stops it until Resume, across restarts
 * (redesign phase 2, ADR 0005, L4 and L6).
 *
 * Expected text is copied from docs/design/screens.md, section 7, as literals.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");

var panel = require("./helpers/panel");
var bootRunning = panel.bootRunning, waitFor = panel.waitFor, textOf = panel.textOf, readMemory = panel.readMemory;

function line(app) { return textOf(app.byId.statusLine); }
function detail(app) { return textOf(app.byId.statusDetail); }
/* A real-looking file, already older than the settle window. */
function newFile(app, rel) {
    var full = path.join(app.root, rel);
    fs.writeFileSync(full, require("./helpers/fixture").fileOf(rel, 10));
    var old = new Date(Date.now() - 60000);
    fs.utimesSync(full, old, old);
}
function quietly(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

/* Phase 7: screens.md section 7 has no "Paused since…" line; the box turns warm instead. */
test("Pause stops the mirror and the status says Paused, in a warm box", async function () {
    var clock = { now: new Date(2030, 10, 28, 10, 42, 0).getTime() };
    var app = bootRunning({ clock: clock });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        await waitFor("All synced", function () { return line(app) === "All synced"; });
        assert.equal(textOf(app.byId.btnPause), "Pause");

        app.byId.btnPause.onclick();
        await waitFor("Paused", function () { return line(app) === "Paused"; });
        assert.equal(detail(app), "Nothing new is added until you press Resume, even after closing Premiere.");
        assert.equal(app.byId.status.className, "paused");
        assert.equal(app.byId.statusDot.className, "dot amber");
        assert.equal(textOf(app.byId.btnPause), "Resume", "Resume replaces Pause");
        /* Written once the project is saved (Pause saves it first). */
        await waitFor("the pause to be saved for this project", function () { return readMemory(app).pausedAt === clock.now; });

        newFile(app, "SFX/new.wav");
        await quietly(1500);           /* longer than the watcher's 750 ms wait for quiet */
        assert.equal(app.context.allClips().length, 3, "nothing new is added while paused");
    } finally {
        app.stop();
    }
});

/* Found in Premiere: Pause logged "not saved", because the project already counted as paused when the
   save on stop looked at it. The user asked (2026-11-28) for Pause to save the project first. */
test("Pause saves the project first when the mirror changed it", async function () {
    var app = bootRunning();
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        assert.equal(app.context.project.saved || 0, 0, "not saved yet: the save waits for quiet");

        app.byId.btnPause.onclick();
        await waitFor("the project to be saved", function () { return (app.context.project.saved || 0) === 1; });
        assert.equal(line(app), "Paused");
        assert.ok(!/are not saved/.test(panel.logFileText(app)), "no \"not saved\" warning");
    } finally {
        app.stop();
    }
});

/* "Boot twice on the same state dir": the second panel finds the memory file the first one wrote
   when Pause was pressed (that write is checked in the test above). */
test("a paused project stays paused when the panel opens again", async function () {
    var memory = require("../extension/engine/memory");
    var clock = { now: new Date(2030, 10, 28, 15, 0, 0).getTime() };
    var pausedAt = new Date(2030, 10, 27, 10, 42, 0).getTime();
    var app = bootRunning({
        clock: clock,
        before: function (env) {
            var m = memory.emptyMemory(env.projectPath);
            m.pausedAt = pausedAt;
            memory.save(env.stateDir, m);
        }
    });
    try {
        await waitFor("Paused", function () { app.supervise(); return line(app) === "Paused"; });
        assert.equal(textOf(app.byId.btnPause), "Resume");
        await quietly(400);
        app.supervise();
        await quietly(200);
        assert.equal(app.context.allClips().length, 0, "nothing was added");
        assert.equal(line(app), "Paused");
    } finally {
        app.stop();
    }
});

test("Resume starts it again, and files added while paused come in", async function () {
    var app = bootRunning();
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        app.byId.btnPause.onclick();
        await waitFor("Paused", function () { return line(app) === "Paused"; });
        newFile(app, "SFX/new.wav");
        await quietly(1500);
        assert.equal(app.context.allClips().length, 3, "not while paused");

        app.byId.btnPause.onclick();
        await waitFor("the file added while paused", function () { return app.context.itemAt("SFX", "new.wav"); });
        await waitFor("All synced", function () { return line(app) === "All synced"; });
        assert.equal(textOf(app.byId.btnPause), "Pause");
        assert.equal(readMemory(app).pausedAt, 0, "no longer paused for this project");
    } finally {
        app.stop();
    }
});

/* Rewrites "the ⋯ menu offers Scan now, Preview changes, Activity and Open log file…": the header ⋯
   menu is gone (plan section 1). Check now and Open log file are under Activity (panel-main "Activity
   has Check now…"); Preview is gone (R1). What stays is how a menu closes, now a tree row's ⋯ menu. */
test("a row's ⋯ menu is a menu of menu items, and Escape, a click outside, or a choice closes it", async function () {
    var opened = [];
    var fakeChildProcess = {
        spawn: function (command, args) { opened.push([command, args]); return { unref: function () {} }; }
    };
    var app = bootRunning({ fakes: { child_process: fakeChildProcess } });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        await waitFor("the SFX row", function () { return panel.rowNamed(app, "SFX"); });
        var row = panel.rowNamed(app, "SFX");
        var menu = panel.byClass(row.item, "menu");
        assert.equal(menu.getAttribute("role"), "menu");
        assert.equal(panel.isShown(menu), false, "closed at first");

        row.more.onclick();
        assert.ok(panel.isShown(menu), "open");
        panel.kidsOf(menu).forEach(function (b) { assert.equal(b.getAttribute("role"), "menuitem"); });

        app.window.dispatch("keydown", { key: "Escape" });
        assert.equal(panel.isShown(menu), false, "Escape closes it");
        assert.equal(row.more.getAttribute("aria-expanded"), "false");
        row.more.onclick();
        app.window.dispatch("click", { target: row.more });
        assert.ok(panel.isShown(menu), "a click on ⋯ itself leaves it to ⋯");
        app.window.dispatch("click", { target: app.byId.statusLine });
        assert.equal(panel.isShown(menu), false, "a click outside closes it");

        row.more.onclick();
        panel.findButton(menu, "Open in Explorer").onclick();
        assert.equal(panel.isShown(menu), false, "choosing closes it");
        assert.deepEqual(opened, [["explorer.exe", [path.join(app.root, "SFX")]]]);
    } finally {
        app.stop();
    }
});
