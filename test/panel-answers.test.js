/*
 * panel-answers - the answers that fix things, in the booted panel (redesign phase 4, L9, L10,
 * ADR 0006, seam S1).
 *
 * Expected text is copied from docs/design/screens.md sections 5 and 8 as literals, or from the
 * user's answers of 2026-11-28 where they have none.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");

var panel = require("./helpers/panel");
var bootFootage = panel.bootFootage;
var waitFor = panel.waitFor, textOf = panel.textOf, findButton = panel.findButton;

var JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

function needsYou(app) { return textOf(app.byId.needsYou); }

/* A project watching Footage, with logo.png in it: JPEG bytes under a .png name. */
async function bootWithLogo(extra) {
    var app = bootFootage({ "Footage/clip.mov": 10, "Footage/logo.png": 10 }, extra);
    fs.writeFileSync(path.join(app.root, "Footage", "logo.png"), JPEG);
    await panel.whenReady(app);
    await waitFor("the logo card", function () {
        app.byId.btnScan.onclick();
        return needsYou(app).indexOf("logo.png is really a JPEG picture") >= 0 && app.context.itemAt("Footage", "clip.mov");
    });
    return app;
}

test("Rename it for me renames the file, and it is imported on the next check", async function () {
    var app = await bootWithLogo();
    try {
        findButton(app.byId.needsYou, "Rename it for me").onclick();
        await waitFor("logo.jpg in the project", function () { return app.context.itemAt("Footage", "logo.jpg"); });
        assert.equal(fs.existsSync(path.join(app.root, "Footage", "logo.png")), false, "the old name is gone");
        assert.deepEqual(fs.readFileSync(path.join(app.root, "Footage", "logo.jpg")), JPEG, "the same bytes, renamed");
        assert.ok(panel.logFileText(app).indexOf("Renamed logo.png to logo.jpg") >= 0, panel.logFileText(app));
        await waitFor("the card to go", function () { return needsYou(app).indexOf("logo.png") < 0; });
    } finally {
        app.stop();
    }
});

test("Rename it for me when the new name is taken says so in the entry and changes nothing", async function () {
    var taken = Buffer.concat([JPEG, Buffer.from("the real logo.jpg")]);
    var app = await bootWithLogo({ before: function (env) { fs.writeFileSync(path.join(env.root, "Footage", "logo.jpg"), taken); } });
    try {
        var refusal = "Couldn't rename it: logo.jpg already exists in Footage. Nothing was changed.";
        for (var i = 0; i < 2; i++) {
            findButton(app.byId.needsYou, "Rename it for me").onclick();
            await waitFor("the refusal", function () {
                var button = findButton(app.byId.needsYou, "Rename it for me");
                return needsYou(app).indexOf(refusal) >= 0 && button && !button.disabled;
            });
        }
        assert.ok(needsYou(app).indexOf("logo.png is really a JPEG picture") >= 0, "still asked");
        assert.deepEqual(fs.readFileSync(path.join(app.root, "Footage", "logo.png")), JPEG);
        assert.deepEqual(fs.readFileSync(path.join(app.root, "Footage", "logo.jpg")), taken);
        assert.equal(panel.logFileText(app).indexOf("Renamed logo.png"), -1);
    } finally {
        app.stop();
    }
});

function quietly(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

test("Ignore removes the entry, and reopening the panel does not bring it back", async function () {
    var app = await bootWithLogo();
    try {
        findButton(app.byId.needsYou, "Ignore").onclick();
        await waitFor("the card to go", function () { return needsYou(app).indexOf("logo.png") < 0; });
        for (var i = 0; i < 3; i++) { app.byId.btnScan.onclick(); await quietly(80); }
        assert.equal(needsYou(app).indexOf("logo.png"), -1, "not asked again: " + needsYou(app));
        assert.ok(panel.logFileText(app).indexOf("Ignoring logo.png") >= 0, panel.logFileText(app));

        app = await panel.reopen(app);
        await panel.whenReady(app);
        await waitFor("a check in the new panel", function () {
            app.byId.btnScan.onclick();
            return panel.statusOf(app) === "Up to date";
        });
        assert.equal(needsYou(app).indexOf("logo.png"), -1, "still not asked: " + needsYou(app));
        assert.ok(fs.existsSync(path.join(app.root, "Footage", "logo.png")), "and the file is left as it is");
    } finally {
        app.stop();
    }
});

/* Delete an item in the mock project, as the user does in Premiere. */
function removeInProject(app, bin, name) {
    var clip = app.context.itemAt(bin, name);
    clip.parent.children.splice(clip.parent.children.indexOf(clip), 1);
}

async function bootRemoved() {
    var app = bootFootage({ "Footage/a.mov": 10, "Footage/keep.mov": 10 });
    await waitFor("the files to arrive", function () { return app.context.allClips().length === 2; });
    removeInProject(app, "Footage", "a.mov");
    await waitFor("the question", function () {
        app.byId.btnScan.onclick();
        return needsYou(app).indexOf("You removed a.mov from the project") >= 0;
    });
    return app;
}

test("Import it again brings back an item removed in Premiere", async function () {
    var app = await bootRemoved();
    try {
        assert.ok(needsYou(app).indexOf("The file is still in Footage. Bin Sync won't add it back unless you say so.") >= 0);
        findButton(app.byId.needsYou, "Import it again").onclick();
        await waitFor("a.mov back in the project", function () { return app.context.itemAt("Footage", "a.mov"); });
        await waitFor("the card to go", function () { return needsYou(app).indexOf("a.mov") < 0; });
        assert.equal(app.context.allClips().length, 2);
    } finally {
        app.stop();
    }
});

test("Leave it out is remembered; the entry does not come back after reopening", async function () {
    var app = await bootRemoved();
    try {
        findButton(app.byId.needsYou, "Leave it out").onclick();
        await waitFor("the card to go", function () { return needsYou(app).indexOf("a.mov") < 0; });
        for (var i = 0; i < 3; i++) { app.byId.btnScan.onclick(); await quietly(80); }
        assert.equal(needsYou(app).indexOf("a.mov"), -1, "not asked again: " + needsYou(app));
        assert.equal(app.context.itemAt("Footage", "a.mov"), null, "and not added back");

        app = await panel.reopen(app);
        await panel.whenReady(app);
        await waitFor("a check in the new panel", function () {
            app.byId.btnScan.onclick();
            return panel.statusOf(app) === "Up to date";
        });
        assert.equal(needsYou(app).indexOf("a.mov"), -1, "still not asked: " + needsYou(app));
        assert.equal(app.context.itemAt("Footage", "a.mov"), null, "still left out");
        assert.ok(fs.existsSync(path.join(app.root, "Footage", "a.mov")), "and the file is left as it is");
    } finally {
        app.stop();
    }
});

test("an item moved to another bin in Premiere adds one Activity line and no entry", async function () {
    var app = bootFootage({ "Footage/a.mov": 10, "Footage/keep.mov": 10 });
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 2; });
        app.context.project.rootItem.createBin("Selects");
        app.context.itemAt("Footage", "a.mov").moveBin(app.context.binAt("Selects"));
        var line = "You moved a.mov to bin \"Selects\". It stays there.";
        await waitFor("the Activity line", function () {
            app.byId.btnScan.onclick();
            return panel.logFileText(app).indexOf(line) >= 0;
        });
        for (var i = 0; i < 3; i++) { app.byId.btnScan.onclick(); await quietly(80); }
        assert.equal(panel.logFileText(app).split(line).length, 2, "said once: " + panel.logFileText(app));
        assert.equal(needsYou(app).indexOf("a.mov"), -1, "no entry: " + needsYou(app));
        assert.equal(panel.statusOf(app), "Up to date");
        assert.ok(app.context.itemAt("Selects", "a.mov"), "it stays where it was put");
    } finally {
        app.stop();
    }
});

/* The system edge (plan section 2): what the panel asked Windows to run, instead of running it. */
function fakeWindows() {
    var calls = [];
    return {
        calls: calls,
        child_process: {
            spawn: function (command, args, options) {
                var call = { command: command, args: args, options: options, stdin: "" };
                calls.push(call);
                return {
                    unref: function () {},
                    on: function () { return this; },
                    stdin: { end: function (data) { call.stdin = data; } }
                };
            }
        }
    };
}

test("Show in Explorer opens Explorer with the file selected", async function () {
    var windows = fakeWindows();
    var app = await bootWithLogo({ fakes: { child_process: windows.child_process } });
    try {
        findButton(app.byId.needsYou, "Show in Explorer").onclick();
        var file = path.join(app.root, "Footage", "logo.png");
        await waitFor("Explorer to be asked", function () { return windows.calls.length === 1; });
        assert.equal(windows.calls[0].command, "explorer.exe");
        assert.deepEqual(windows.calls[0].args, ["/select,\"" + file + "\""]);
        /* Passed as written: Node would otherwise escape the quotes, and Explorer would not find it. */
        assert.equal(windows.calls[0].options.windowsVerbatimArguments, true);
        assert.ok(findButton(app.byId.needsYou, "Show in Explorer").disabled === false, "the card is still there to answer");
    } finally {
        app.stop();
    }
});

test("Copy details copies the file path, the error and the panel version", async function () {
    var windows = fakeWindows();
    var app = bootFootage({ "Footage/clip.mov": 10, "Footage/drone.mov": 10 }, { fakes: { child_process: windows.child_process } });
    try {
        /* Premiere never makes an item for drone.mov. */
        var importFiles = app.context.project.importFiles;
        app.context.project.importFiles = function (paths, a, b, c) {
            return importFiles.call(this, paths.filter(function (p) { return !/drone\.mov$/.test(p); }), a, b, c);
        };
        await panel.whenReady(app);
        await waitFor("the gave-up card", function () {
            app.byId.btnScan.onclick();
            return needsYou(app).indexOf("Couldn't import drone.mov") >= 0;
        }, 8000);

        findButton(app.byId.needsYou, "Copy details").onclick();
        await waitFor("the clipboard to be written", function () { return windows.calls.length === 1; });
        assert.equal(windows.calls[0].command, "clip.exe");
        /* clip.exe reads UTF-16 with a byte order mark, so any file name survives. */
        var bytes = windows.calls[0].stdin;
        assert.deepEqual([bytes[0], bytes[1]], [0xff, 0xfe]);
        var version = /ExtensionBundleVersion="([^"]+)"/.exec(fs.readFileSync(path.join(panel.EXTENSION, "CSXS", "manifest.xml"), "utf8"))[1];
        assert.equal(bytes.slice(2).toString("utf16le"),
            "Bin Sync " + version + ", Premiere 26.5.1\r\n" +
            "File: " + path.join(app.root, "Footage", "drone.mov") + "\r\n" +
            "Error: imported but no project item points at that path. Tried 3 times.");
        assert.ok(panel.logFileText(app).indexOf("Copied the details") >= 0);
        assert.equal(findButton(app.byId.needsYou, "Copy details").disabled, false, "the card is still there to answer");
    } finally {
        app.stop();
    }
});
