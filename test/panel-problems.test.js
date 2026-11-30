/*
 * panel-problems - mismatched files fixed by themselves, and the problems list, in the booted panel
 * (simple redesign phase 4, D14, D15, ADR 0008, seam S1).
 *
 * Expected text is copied from docs/design/screens.md sections 4 and 12 as literals.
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
function quietly(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

/* Footage with clip.mov and logo.png, whose bytes are a JPEG. */
async function bootWithLogo(extra) {
    var app = bootFootage({ "Footage/clip.mov": 10, "Footage/logo.png": 10 }, extra);
    fs.writeFileSync(path.join(app.root, "Footage", "logo.png"), JPEG);
    await panel.whenReady(app);
    return app;
}

test("a JPEG named logo.png is renamed to logo.jpg with no click, then imported", async function () {
    var app = await bootWithLogo();
    try {
        await waitFor("logo.jpg in the project", function () {
            app.byId.btnScan.onclick();
            return app.context.itemAt("Footage", "logo.jpg");
        }, 8000);
        assert.equal(fs.existsSync(path.join(app.root, "Footage", "logo.png")), false, "the old name is gone");
        assert.deepEqual(fs.readFileSync(path.join(app.root, "Footage", "logo.jpg")), JPEG, "the same bytes, renamed");
        assert.ok(panel.activityTexts(app).indexOf("Renamed logo.png to logo.jpg") >= 0, panel.activityTexts(app).join("\n"));
        assert.equal(needsYou(app).indexOf("logo"), -1, "nothing asked: " + needsYou(app));
    } finally {
        app.stop();
    }
});

/* The problem whose sentence starts with `text`, as a card (until phase 7 draws the problems list). */
function problemCard(app, text) {
    function find(node) {
        if (node.entryKey && textOf(node).indexOf(text) === 0) { return node; }
        var kids = panel.kidsOf(node);
        for (var i = 0; i < kids.length; i++) { var found = find(kids[i]); if (found) { return found; } }
        return null;
    }
    return find(app.byId.needsYou);
}

function labelsIn(node) {
    var out = [];
    (function walk(n) {
        if (String(n.tagName).toLowerCase() === "button") { out.push(textOf(n)); }
        panel.kidsOf(n).forEach(walk);
    })(node);
    return out;
}

test("logo.png when logo.jpg already exists is not renamed: both files are left alone, and one problem says why", async function () {
    var taken = Buffer.concat([JPEG, Buffer.from("the real logo.jpg")]);
    var app = await bootWithLogo({ before: function (env) { fs.writeFileSync(path.join(env.root, "Footage", "logo.jpg"), taken); } });
    try {
        var text = "logo.png is really a JPEG, but logo.jpg already exists";
        await waitFor("the problem", function () {
            app.byId.btnScan.onclick();
            return problemCard(app, text) && app.context.itemAt("Footage", "logo.jpg");
        }, 8000);
        for (var i = 0; i < 3; i++) { app.byId.btnScan.onclick(); await quietly(80); }
        assert.deepEqual(fs.readFileSync(path.join(app.root, "Footage", "logo.png")), JPEG);
        assert.deepEqual(fs.readFileSync(path.join(app.root, "Footage", "logo.jpg")), taken);
        assert.equal(needsYou(app).split(text).length, 2, "one problem: " + needsYou(app));
        assert.deepEqual(labelsIn(problemCard(app, text)), ["Show in Explorer", "Hide"]);
        assert.equal(panel.activityTexts(app).join("\n").indexOf("Renamed logo.png"), -1);
    } finally {
        app.stop();
    }
});

test("clip.mov whose contents are nothing Bin Sync knows is a problem, with Show in Explorer and Hide", async function () {
    var app = bootFootage({ "Footage/a.mov": 10, "Footage/clip.mov": 10 });
    try {
        fs.writeFileSync(path.join(app.root, "Footage", "clip.mov"), "<html><body>403 Forbidden</body></html>");
        await panel.whenReady(app);
        var text = "clip.mov isn't a file Premiere can open";
        await waitFor("the problem", function () { app.byId.btnScan.onclick(); return problemCard(app, text); }, 8000);
        assert.deepEqual(labelsIn(problemCard(app, text)), ["Show in Explorer", "Hide"]);
        assert.equal(app.context.itemAt("Footage", "clip.mov"), null, "never handed to Premiere");
        assert.ok(fs.existsSync(path.join(app.root, "Footage", "clip.mov")), "and left as it is");
    } finally {
        app.stop();
    }
});

test("an import that fails 3 times is a problem; Try again tries once more, and when it works the problem goes", async function () {
    var app = bootFootage({ "Footage/clip.mov": 10, "Footage/drone_04.mov": 10 });
    try {
        /* Premiere makes no item for drone_04.mov, until it is fixed. */
        var broken = true;
        var importFiles = app.context.project.importFiles;
        app.context.project.importFiles = function (paths, a, b, c) {
            return importFiles.call(this, paths.filter(function (p) { return !broken || !/drone_04\.mov$/.test(p); }), a, b, c);
        };
        await panel.whenReady(app);
        var text = "drone_04.mov: Premiere couldn't open it";
        await waitFor("the problem", function () { app.byId.btnScan.onclick(); return problemCard(app, text); }, 8000);
        assert.deepEqual(labelsIn(problemCard(app, text)), ["Try again", "Show in Explorer", "Hide"]);

        broken = false;
        findButton(problemCard(app, text), "Try again").onclick();
        await waitFor("drone_04.mov in the project", function () { return app.context.itemAt("Footage", "drone_04.mov"); }, 8000);
        await waitFor("the problem to go", function () { app.byId.btnScan.onclick(); return !problemCard(app, text); });
    } finally {
        app.stop();
    }
});

test("Hide takes the problem away, and reopening the panel does not bring it back", async function () {
    var app = bootFootage({ "Footage/a.mov": 10, "Footage/clip.mov": 10 });
    try {
        fs.writeFileSync(path.join(app.root, "Footage", "clip.mov"), "<html><body>403 Forbidden</body></html>");
        await panel.whenReady(app);
        var text = "clip.mov isn't a file Premiere can open";
        await waitFor("the problem", function () { app.byId.btnScan.onclick(); return problemCard(app, text); }, 8000);
        findButton(problemCard(app, text), "Hide").onclick();
        await waitFor("the problem to go", function () { return !problemCard(app, text); });
        for (var i = 0; i < 3; i++) { app.byId.btnScan.onclick(); await quietly(80); }
        assert.equal(problemCard(app, text), null, "still hidden: " + needsYou(app));

        app = await panel.reopen(app);
        await panel.whenReady(app);
        await waitFor("a check in the new panel", function () {
            app.byId.btnScan.onclick();
            return panel.statusOf(app) === "Up to date";
        });
        assert.equal(problemCard(app, text), null, "still hidden after reopening: " + needsYou(app));
        assert.ok(fs.existsSync(path.join(app.root, "Footage", "clip.mov")), "and the file is left as it is");
    } finally {
        app.stop();
    }
});
