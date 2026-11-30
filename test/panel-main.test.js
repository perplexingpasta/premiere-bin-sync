/*
 * panel-main - the new panel (simple redesign phase 7, D23-D29, seam S1): the status, the bin tree,
 * its row menus, the problems line and list, the question box, Settings, Open home folder and
 * Activity's buttons, as the owner reads and presses them.
 *
 * Expected text is copied from docs/design/screens.md as literals.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");

var panel = require("./helpers/panel");
var fixture = require("./helpers/fixture");
var boot = panel.boot, waitFor = panel.waitFor, textOf = panel.textOf, findButton = panel.findButton, isShown = panel.isShown;
var treeRows = panel.treeRows, rowNamed = panel.rowNamed;

function quietly(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }
function line(app) { return textOf(app.byId.statusLine); }
function detail(app) { return textOf(app.byId.statusDetail); }

/* A real-looking media file, a minute old, so it is settled at once. */
function newFile(root, rel) {
    var full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, fixture.fileOf(rel, 10));
    var old = new Date(Date.now() - 60000);
    fs.utimesSync(full, old, old);
}

/* Windows, faked at the system edge (plan section 2): every spawn is written down. */
function fakeWindows() {
    var calls = [];
    return {
        calls: calls,
        child_process: {
            spawn: function (command, args, options) {
                var call = { command: command, args: args, options: options, stdin: "" };
                calls.push(call);
                return { unref: function () {}, on: function () { return this; },
                         stdin: { end: function (data) { call.stdin = data; } } };
            }
        }
    };
}

/* The owner's layout, mirrored and settled: 0 - Export, 1 - Project Files (the project), 2 - Footages
   (with BROLL), 3 - Assets, and an empty 4 - Other. */
async function homeLayout(extra) {
    var opts = {
        files: { "0 - Export/a.mp4": 20, "2 - Footages/b.mov": 20, "2 - Footages/BROLL/c.mov": 20, "3 - Assets/d.png": 20 },
        projectIn: "1 - Project Files",
        legacyRoot: null,
        before: function (env) { fs.mkdirSync(path.join(env.root, "4 - Other")); }
    };
    Object.keys(extra || {}).forEach(function (k) { opts[k] = extra[k]; });
    var app = boot(opts);
    try {
        await waitFor("the files to come in", function () {
            var m = panel.readMemory(app);
            return app.context.allClips().length === 4 && m && m.folders.home && Object.keys(m.folders.home.files).length === 4;
        }, 8000);
        await waitFor("All synced", function () { return line(app) === "All synced"; }, 8000);
        return app;
    } catch (e) {
        app.stop();
        throw e;
    }
}

function rowTexts(app) { return treeRows(app).map(function (r) { return "  ".repeat(r.depth) + r.text; }); }

/* The ⋯ menu open under a row: its items' labels. */
function menuOf(row) {
    var menu = panel.byClass(row.item, "menu");
    if (!menu || !isShown(menu)) { return null; }
    return panel.kidsOf(menu).map(textOf);
}

test("a synced home folder says All synced, and the tree shows the home row, its subfolders and their counts", async function () {
    var app = await homeLayout();
    try {
        var home = path.basename(app.root);
        assert.equal(app.byId.statusDot.className, "dot green");
        assert.equal(detail(app), "4 files · last change just now");
        assert.equal(textOf(app.byId.projectName), "test.prproj");
        assert.deepEqual(rowTexts(app), [
            home + " home 4",
            "  0 - Export 1",
            "  1 - Project Files 0",
            "  2 - Footages 2",
            "    BROLL 1",
            "  3 - Assets 1",
            "  4 - Other 0"
        ]);
        var homeItem = treeRows(app)[0].item;
        assert.ok(/\bhome\b/.test(homeItem.className), "the home row has its band: " + homeItem.className);
        assert.equal(app.byId.tree.getAttribute("role"), "tree");
    } finally {
        app.stop();
    }
});

test("clicking a row opens and closes it, and aria-expanded follows", async function () {
    var app = await homeLayout();
    try {
        var footages = rowNamed(app, "2 - Footages");
        assert.equal(footages.toggle.getAttribute("aria-expanded"), "true");
        footages.toggle.onclick();
        assert.equal(footages.toggle.getAttribute("aria-expanded"), "false");
        assert.equal(rowNamed(app, "BROLL"), null, "BROLL is hidden inside the closed row");
        footages.toggle.onclick();
        assert.equal(footages.toggle.getAttribute("aria-expanded"), "true");
        assert.ok(rowNamed(app, "BROLL"), "BROLL shows again");
        /* A row with no subfolders has nothing to open (screens.md: "does nothing when clicked"). */
        assert.equal(rowNamed(app, "0 - Export").toggle.getAttribute("aria-expanded"), null);
    } finally {
        app.stop();
    }
});

test("while files are coming in the dot pulses blue, the detail says where they go, and the rows on the way show +N", async function () {
    var app = await homeLayout();
    try {
        var seen = [];
        var node = app.byId.statusLine;
        var real = Object.getOwnPropertyDescriptor(node, "textContent");
        Object.defineProperty(node, "textContent", {
            get: function () { return real.get.call(node); },
            set: function (next) {
                real.set.call(node, next);
                seen.push({ line: String(next), dot: app.byId.statusDot.className, detail: textOf(app.byId.statusText) });
            }
        });
        var dot = app.byId.statusDot;
        var cls = dot.className;
        var dots = [];
        Object.defineProperty(dot, "className", { get: function () { return cls; }, set: function (v) { cls = v; dots.push(v); } });
        var tree = [];
        var details = [];
        var detailNode = app.byId.statusText;
        var realDetail = Object.getOwnPropertyDescriptor(detailNode, "textContent");
        Object.defineProperty(detailNode, "textContent", {
            get: function () { return realDetail.get.call(detailNode); },
            set: function (next) { realDetail.set.call(detailNode, next); details.push(String(next)); tree.push(rowTexts(app)); }
        });

        newFile(app.root, "2 - Footages/BROLL/e.mov");
        await waitFor("e.mov to come in", function () {
            app.byId.btnScan.onclick();
            return app.context.itemAt("2 - Footages/BROLL", "e.mov");
        });
        await waitFor("All synced again", function () { return line(app) === "All synced"; });
        var adding = seen.filter(function (s) { return s.line === "Adding 1 file…"; })[0];
        assert.ok(adding, "said while it went in: " + JSON.stringify(seen));
        assert.ok(details.indexOf("Into 2 - Footages › BROLL") >= 0, "the detail named the bin: " + JSON.stringify(details));
        assert.ok(dots.indexOf("dot blue pulse") >= 0, "the dot pulsed: " + JSON.stringify(dots));
        assert.equal(app.byId.statusDot.className, "dot green", "and stopped after");
        var during = tree.filter(function (t) { return t.join("\n").indexOf("+1") >= 0; })[0];
        assert.ok(during, "the rows showed +1: " + JSON.stringify(tree));
        assert.deepEqual(during.filter(function (t) { return t.indexOf("+1") >= 0; }).map(function (t) { return t.trim(); }),
                         [path.basename(app.root) + " home 4 +1", "2 - Footages 2 +1", "BROLL 1 +1"]);
        assert.deepEqual(rowTexts(app).map(function (t) { return t.trim(); }).filter(function (t) { return /\+/.test(t); }), [],
                         "no +N once it is in");
        assert.equal(rowNamed(app, "BROLL").text, "BROLL 2");
    } finally {
        app.stop();
    }
});

/* A shared folder outside the project's own: <elsewhere>/Editing Resources with a subfolder. */
function editingResources() {
    var elsewhere = fixture.makeTree({ "Editing Resources/LUTs/look.png": 20 });
    return { folder: path.join(elsewhere, "Editing Resources"), remove: function () { fixture.remove(elsewhere); } };
}

test("a row's ⋯ menu offers Open in Explorer and Stop syncing, and Remove folder only on an added folder", async function () {
    var extra = editingResources();
    var app = await homeLayout();
    try {
        app.picker.next = extra.folder;
        app.byId.btnAddFolder.onclick();
        await waitFor("the added folder's row", function () { return rowNamed(app, "Editing Resources"); }, 8000);
        await waitFor("its file", function () { return app.context.allClips().length === 5; }, 8000);

        var home = treeRows(app)[0];
        assert.equal(home.more.getAttribute("aria-label"), "More for " + path.basename(app.root));
        assert.equal(home.more.getAttribute("aria-haspopup"), "menu");
        assert.equal(menuOf(home), null, "closed to begin with");
        home.more.onclick();
        assert.equal(home.more.getAttribute("aria-expanded"), "true");
        assert.deepEqual(menuOf(home), ["Open in Explorer", "Stop syncing"]);
        home.more.onclick();
        assert.equal(menuOf(home), null, "⋯ again closes it");
        assert.equal(home.more.getAttribute("aria-expanded"), "false");

        var sub = rowNamed(app, "3 - Assets");
        sub.more.onclick();
        assert.deepEqual(menuOf(sub), ["Open in Explorer", "Stop syncing"]);

        var added = rowNamed(app, "Editing Resources");
        assert.equal(added.text, "Editing Resources added 1");
        added.more.onclick();
        assert.equal(menuOf(sub), null, "one menu at a time");
        assert.deepEqual(menuOf(added), ["Open in Explorer", "Stop syncing", "Remove folder"]);
    } finally {
        app.stop();
        extra.remove();
    }
});

test("Stop syncing from a row's menu greys it out with \"not syncing\"; its menu then offers Turn back on", async function () {
    var app = await homeLayout();
    try {
        var assets = rowNamed(app, "3 - Assets");
        assets.more.onclick();
        findButton(panel.byClass(assets.item, "menu"), "Stop syncing").onclick();
        await waitFor("the row to be skipped", function () {
            var row = rowNamed(app, "3 - Assets");
            return row && row.text === "3 - Assets not syncing";
        });
        var row = rowNamed(app, "3 - Assets");
        assert.ok(/\bskip\b/.test(row.item.className), "drawn dimmed: " + row.item.className);
        assert.equal(menuOf(row), null, "the menu closed with the choice");
        row.more.onclick();
        assert.deepEqual(menuOf(row), ["Open in Explorer", "Turn back on"]);
        findButton(panel.byClass(row.item, "menu"), "Turn back on").onclick();
        await waitFor("the row to sync again", function () {
            app.byId.btnScan.onclick();
            var again = rowNamed(app, "3 - Assets");
            return again && again.text === "3 - Assets 1";
        });
    } finally {
        app.stop();
    }
});

var JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

test("the problems line counts what couldn't be added and opens the list; Hide takes one away", async function () {
    var app = panel.bootFootage({ "Footage/clip.mov": 10, "Footage/logo.png": 10 });
    try {
        fs.writeFileSync(path.join(app.root, "Footage", "logo.png"), JPEG);
        fs.writeFileSync(path.join(app.root, "Footage", "logo.jpg"), Buffer.concat([JPEG, Buffer.from("the real logo")]));
        fs.writeFileSync(path.join(app.root, "Footage", "x.mov"), "<html><body>403 Forbidden</body></html>");
        await panel.whenReady(app);
        await waitFor("two problems", function () {
            app.byId.btnScan.onclick();
            return panel.problemsLine(app) === "2 files couldn't be added ›";
        }, 8000);
        assert.equal(isShown(app.byId.problemsView), false);

        app.byId.btnProblems.onclick();
        assert.ok(isShown(app.byId.problemsView), "the list opens");
        assert.equal(isShown(app.byId.mainView), false, "instead of the main view");
        var items = panel.kidsOf(app.byId.problemsList);
        assert.deepEqual(items.map(function (i) { return textOf(panel.kidsOf(i)[0]); }),
                         ["logo.png is really a JPEG, but logo.jpg already exists", "x.mov isn't a file Premiere can open"]);
        assert.equal(textOf(panel.kidsOf(items[0])[1]), "just now", "a dim time");
        assert.deepEqual(panel.kidsOf(panel.kidsOf(items[1])[2]).map(textOf), ["Show in Explorer", "Hide"]);

        findButton(items[1], "Hide").onclick();
        await waitFor("the hidden problem to go", function () { return panel.kidsOf(app.byId.problemsList).length === 1; });
        app.byId.btnProblemsBack.onclick();
        assert.ok(isShown(app.byId.mainView), "Back returns to the main view");
        assert.equal(panel.problemsLine(app), "1 file couldn't be added ›");
    } finally {
        app.stop();
    }
});

/* Footage with keep.mov and 11 more clips. */
function twelve() {
    var files = { "Footage/keep.mov": 10 };
    for (var i = 1; i <= 11; i++) { files["Footage/c" + (i < 10 ? "0" : "") + i + ".mov"] = 10; }
    return files;
}

test("the mass-removal question draws with its words and buttons, and Show files lists three paths and the rest", async function () {
    var app = panel.bootFootage(twelve());
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 12; });
        Object.keys(twelve()).forEach(function (rel) { if (rel !== "Footage/keep.mov") { fs.unlinkSync(path.join(app.root, rel)); } });
        await waitFor("the question", function () {
            app.byId.btnScan.onclick();
            return panel.questionText(app).indexOf("11 files were deleted from disk") === 0;
        });
        assert.equal(line(app), "Waiting for your OK");
        assert.equal(app.byId.statusDot.className, "dot amber");
        assert.equal(detail(app), "Nothing is removed until you answer.");
        assert.equal(app.byId.question.getAttribute("aria-label"), "Question");
        assert.equal(panel.questionText(app), "11 files were deleted from disk " +
            "Remove their items from the project? Items used in a sequence are always kept. " +
            "Remove 11 items Keep them Show files");

        findButton(app.byId.question, "Show files").onclick();
        assert.equal(panel.questionText(app), "11 files were deleted from disk " +
            "Remove their items from the project? Items used in a sequence are always kept. " +
            "Remove 11 items Keep them Hide files c01.mov c02.mov c03.mov … and 8 more");
        findButton(app.byId.question, "Hide files").onclick();
        assert.ok(findButton(app.byId.question, "Show files"), "back to Show files");

        findButton(app.byId.question, "Keep them").onclick();
        await waitFor("the question to go", function () { return panel.questionText(app) === ""; });
        assert.equal(app.context.allClips().length, 12, "nothing removed");
    } finally {
        app.stop();
    }
});

test("the risky home folder question draws with its words, and the home row waits for your OK", async function () {
    var root = fixture.makeTree({ "Desktop/Footage/a.mov": 20, "Desktop/m.wav": 20 });
    var desktop = path.join(root, "Desktop");
    var app = boot({ root: root, projectPath: path.join(desktop, "Ad.prproj"), legacyRoot: null,
                     specialFolders: { Desktop: desktop } });
    try {
        await waitFor("the question", function () { return panel.questionText(app) !== ""; }, 5000);
        assert.equal(panel.questionText(app), "Copy everything in Desktop into this project? " +
            "This project is saved in Desktop, which holds 2 files. Copy it Don't copy");
        await waitFor("the status", function () { return line(app) === "Waiting for your OK"; });
        assert.equal(detail(app), "Nothing is copied until you answer.");
        assert.deepEqual(rowTexts(app), ["Desktop home waiting for your OK"]);
        assert.equal(isShown(app.byId.btnColourKey), false, "no colour key while it waits");
        findButton(app.byId.question, "Copy it").onclick();
        await waitFor("both files to come in", function () { return app.context.allClips().length === 2; }, 8000);
    } finally {
        app.stop();
    }
});

test("Settings: changing Video to Blue saves it, shows its swatch, and recolours the video items", async function () {
    var app = await homeLayout();
    try {
        await waitFor("the type colours", function () {
            app.byId.btnScan.onclick();
            return app.context.itemAt("0 - Export", "a.mp4").getColorLabel() === 1;
        });
        app.byId.btnSettings.onclick();
        assert.ok(isShown(app.byId.settingsView), "Settings opens");
        assert.equal(isShown(app.byId.mainView), false);
        assert.equal(app.byId.colVideo.value, "1", "Video shows Iris");
        assert.equal(app.byId.swVideo.style.background, "#7584e6");
        assert.equal(app.byId.btnSequences.getAttribute("aria-checked"), "false");
        assert.equal(app.byId.btnDevTools.getAttribute("aria-checked"), "false");

        app.byId.colVideo.value = "9";
        app.byId.colVideo.onchange();
        assert.equal(app.byId.swVideo.style.background, "#3a63dd", "the new swatch at once");
        var store = JSON.parse(fs.readFileSync(path.join(app.stateDir, "settings.json"), "utf8"));
        assert.equal(store.typeColours.video, 9);
        await waitFor("the recolour", function () {
            app.byId.btnScan.onclick();
            return app.context.itemAt("0 - Export", "a.mp4").getColorLabel() === 9;
        });

        app.byId.btnDevTools.onclick();
        assert.equal(app.byId.btnDevTools.getAttribute("aria-checked"), "true");
        assert.equal(JSON.parse(fs.readFileSync(path.join(app.stateDir, "settings.json"), "utf8")).dev, true);
        app.byId.btnSettingsBack.onclick();
        assert.ok(isShown(app.byId.mainView));
        await waitFor("the developer tools on the main screen", function () { return isShown(app.byId.devTools); });
    } finally {
        app.stop();
    }
});

test("Open home folder opens the home folder in Explorer, and a row's Open in Explorer opens its folder", async function () {
    var windows = fakeWindows();
    var app = await homeLayout({ fakes: { child_process: windows.child_process } });
    try {
        assert.equal(textOf(app.byId.btnOpenHome), "Open home folder");
        app.byId.btnOpenHome.onclick();
        assert.equal(windows.calls.length, 1);
        assert.equal(windows.calls[0].command, "explorer.exe");
        assert.deepEqual(windows.calls[0].args, [app.root]);

        var broll = rowNamed(app, "BROLL");
        broll.more.onclick();
        findButton(panel.byClass(broll.item, "menu"), "Open in Explorer").onclick();
        assert.deepEqual(windows.calls[1].args, [path.join(app.root, "2 - Footages", "BROLL")]);
    } finally {
        app.stop();
    }
});

test("Activity has Check now, Open log file and Copy details for a bug report under its list, and each works", async function () {
    var windows = fakeWindows();
    var app = await homeLayout({ fakes: { child_process: windows.child_process } });
    try {
        app.byId.btnFooterActivity.onclick();
        assert.ok(isShown(app.byId.activityView));
        var buttons = [app.byId.btnScan, app.byId.btnActivityOpenLog, app.byId.btnCopyReport];
        assert.deepEqual(buttons.map(textOf), ["Check now", "Open log file", "Copy details for a bug report"]);
        buttons.forEach(function (b) { assert.ok(isShown(b), textOf(b) + " shows"); });

        newFile(app.root, "4 - Other/f.wav");
        app.byId.btnScan.onclick();
        await waitFor("Check now to bring f.wav in", function () { return app.context.itemAt("4 - Other", "f.wav"); });

        app.byId.btnActivityOpenLog.onclick();
        assert.equal(windows.calls[0].command, "explorer.exe");
        assert.ok(/panel-\d{4}-\d\d-\d\d\.log$/.test(windows.calls[0].args[0]), windows.calls[0].args[0]);
        app.byId.btnCopyReport.onclick();
        assert.equal(windows.calls[1].command, "clip.exe");
    } finally {
        app.stop();
    }
});

test("a check that changes a count keeps open and closed rows, open menus, and the same buttons", async function () {
    var app = await homeLayout();
    try {
        var footages = rowNamed(app, "2 - Footages");
        footages.toggle.onclick();                    /* closed by the owner */
        var assets = rowNamed(app, "3 - Assets");
        assets.more.onclick();                        /* a menu open */
        var homeToggle = treeRows(app)[0].toggle;

        newFile(app.root, "2 - Footages/g.mov");
        await waitFor("g.mov to come in", function () {
            app.byId.btnScan.onclick();
            return app.context.itemAt("2 - Footages", "g.mov");
        });
        await waitFor("the new count", function () { return rowNamed(app, "2 - Footages").text === "2 - Footages 3"; });
        var after = rowNamed(app, "2 - Footages");
        assert.equal(after.toggle, footages.toggle, "the same button, not a rebuilt one");
        assert.equal(after.toggle.getAttribute("aria-expanded"), "false", "still closed");
        assert.equal(rowNamed(app, "BROLL"), null);
        assert.equal(treeRows(app)[0].toggle, homeToggle);
        assert.deepEqual(menuOf(rowNamed(app, "3 - Assets")), ["Open in Explorer", "Stop syncing"], "the menu stays open");
        assert.equal(rowNamed(app, "3 - Assets").more, assets.more);
    } finally {
        app.stop();
    }
});
