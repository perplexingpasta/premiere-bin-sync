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

test("Pause stops the mirror and the status says Paused, with the time it was paused", async function () {
    var clock = { now: new Date(2030, 10, 28, 10, 42, 0).getTime() };
    var app = bootRunning({ clock: clock });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        await waitFor("Up to date", function () { return line(app) === "Up to date"; });
        assert.equal(textOf(app.byId.btnPause), "Pause");

        app.byId.btnPause.onclick();
        await waitFor("Paused", function () { return line(app) === "Paused"; });
        assert.equal(detail(app), "Nothing new is added while paused. It stays paused for this project until you " +
                                  "press Resume, even after closing Premiere.");
        assert.equal(textOf(app.byId.statusHint), "Paused since today 10:42");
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
        assert.equal(textOf(app.byId.statusHint), "Paused since 27 Nov 10:42");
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
        await waitFor("Up to date", function () { return line(app) === "Up to date"; });
        assert.equal(textOf(app.byId.btnPause), "Pause");
        assert.equal(readMemory(app).pausedAt, 0, "no longer paused for this project");
    } finally {
        app.stop();
    }
});

/* screens.md section 3: the ⋯ menu (role="menu") holds Scan now, Preview changes, Activity and
   Open log file (L4). It opens from a button named "More". */
test("the ⋯ menu offers Scan now, Preview changes, Activity and Open log file, and Scan now runs a cycle", async function () {
    var opened = [];
    var fakeChildProcess = {
        spawn: function (command, args) { opened.push([command, args]); return { unref: function () {} }; }
    };
    var app = bootRunning({ fakes: { child_process: fakeChildProcess } });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 3; });
        var more = app.byId.btnMore;
        assert.equal(more.getAttribute("aria-label"), "More");
        assert.equal(more.getAttribute("aria-haspopup"), "menu");
        assert.equal(more.getAttribute("aria-expanded"), "false");
        var menu = app.byId.moreMenu;
        assert.equal(menu.getAttribute("role"), "menu");
        assert.equal(panel.isShown(menu), false, "closed at first");

        more.onclick();
        assert.ok(panel.isShown(menu), "open");
        assert.equal(more.getAttribute("aria-expanded"), "true");
        var labels = panel.kidsOf(menu).map(function (b) { return textOf(b); });
        assert.deepEqual(labels, ["Scan now", "Preview changes", "Activity", "Open log file"]);
        panel.kidsOf(menu).forEach(function (b) { assert.equal(b.getAttribute("role"), "menuitem"); });

        app.window.dispatch("keydown", { key: "Escape" });
        assert.equal(panel.isShown(menu), false, "Escape closes it");
        assert.equal(more.getAttribute("aria-expanded"), "false");
        more.onclick();
        app.window.dispatch("click", { target: app.byId.statusLine });
        assert.equal(panel.isShown(menu), false, "a click outside closes it");

        more.onclick();
        panel.findButton(menu, "Open log file").onclick();
        assert.equal(panel.isShown(menu), false, "choosing closes it");
        var d = new Date();
        var day = d.getFullYear() + "-" + (d.getMonth() < 9 ? "0" : "") + (d.getMonth() + 1) + "-" + (d.getDate() < 10 ? "0" : "") + d.getDate();
        assert.deepEqual(opened, [["explorer.exe", [path.join(app.stateDir, "logs", "panel-" + day + ".log")]]]);

        var before = panel.logFileText(app).split("Scanning now").length;
        more.onclick();
        panel.findButton(menu, "Scan now").onclick();
        await waitFor("a cycle", function () { return panel.logFileText(app).split("Scanning now").length > before; });
        newFile(app, "SFX/scanned.wav");
        more.onclick();
        panel.findButton(menu, "Scan now").onclick();
        await waitFor("the scan to bring the file in", function () { return app.context.itemAt("SFX", "scanned.wav"); });
    } finally {
        app.stop();
    }
});
