/*
 * panel-answers - the buttons that fix things, in the booted panel (redesign phase 4, L10, seam
 * S1; simple redesign phase 4, D15).
 *
 * Expected text is copied from docs/design/screens.md sections 4 and 12 as literals, or from the
 * user's answers of 2026-11-28 where they have none.
 *
 * Simple redesign phase 4: "Rename it for me renames the file…", "Rename it for me when the new
 * name is taken…" and "Ignore removes the entry…" are gone. They are covered by panel-problems
 * "a JPEG named logo.png is renamed to logo.jpg with no click…", "logo.png when logo.jpg already
 * exists is not renamed…" and "Hide takes the problem away…" (D14, ADR 0008).
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");

var panel = require("./helpers/panel");
var bootFootage = panel.bootFootage;
var waitFor = panel.waitFor, textOf = panel.textOf, findButton = panel.findButton;

function needsYou(app) { return textOf(app.byId.problemsList); }
function quietly(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

/* Delete an item in the mock project, as the user does in Premiere. */
/* "Import it again brings back an item removed in Premiere" and "Leave it out is remembered" are
   gone: an item removed in Premiere is left out with no question (D12), covered by panel-decides
   "an item removed in Premiere is left out with no question, said once; dragged back in, it is
   adopted". */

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
        assert.equal(panel.statusOf(app), "All synced");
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

/* A problem on screen: clip.mov is nothing Premiere can open. */
async function bootWithBroken(extra) {
    var app = bootFootage({ "Footage/a.mov": 10, "Footage/clip.mov": 10 }, extra);
    fs.writeFileSync(path.join(app.root, "Footage", "clip.mov"), "<html><body>403 Forbidden</body></html>");
    await panel.whenReady(app);
    await waitFor("the problem", function () {
        app.byId.btnScan.onclick();
        return needsYou(app).indexOf("clip.mov isn't a file Premiere can open") >= 0;
    }, 8000);
    return app;
}

test("Show in Explorer opens Explorer with the file selected", async function () {
    var windows = fakeWindows();
    var app = await bootWithBroken({ fakes: { child_process: windows.child_process } });
    try {
        findButton(app.byId.problemsList, "Show in Explorer").onclick();
        var file = path.join(app.root, "Footage", "clip.mov");
        await waitFor("Explorer to be asked", function () { return windows.calls.length === 1; });
        assert.equal(windows.calls[0].command, "explorer.exe");
        assert.deepEqual(windows.calls[0].args, ["/select,\"" + file + "\""]);
        /* Passed as written: Node would otherwise escape the quotes, and Explorer would not find it. */
        assert.equal(windows.calls[0].options.windowsVerbatimArguments, true);
        assert.ok(findButton(app.byId.problemsList, "Show in Explorer").disabled === false, "the problem is still there");
    } finally {
        app.stop();
    }
});

/* Rewrites "Copy details copies the file path, the error and the panel version": a file that
   couldn't be added has Try again, Show in Explorer and Hide; Copy details is on a failed check
   (screens.md section 4). */
test("Copy details on a failed check copies the panel version and the error", async function () {
    var windows = fakeWindows();
    var app = bootFootage({ "Footage/clip.mov": 10 }, { fakes: { child_process: windows.child_process } });
    var cep = app.window.__adobe_cep__;
    var real = cep.evalScript;
    try {
        await waitFor("the files to arrive", function () { return app.context.allClips().length === 1; });
        /* What CEP hands back when the script in Premiere throws. */
        cep.evalScript = function (script, callback) {
            if (String(script).indexOf("$._BSN_.index()") === 0) { callback("EvalScript error."); return; }
            real(script, callback);
        };
        var text = "Couldn't check the project: ExtendScript threw: $._BSN_.index()";
        await waitFor("the problem", function () {
            app.byId.btnScan.onclick();
            return needsYou(app).indexOf(text) >= 0;
        }, 8000);

        findButton(app.byId.problemsList, "Copy details").onclick();
        await waitFor("the clipboard to be written", function () { return windows.calls.length === 1; });
        assert.equal(windows.calls[0].command, "clip.exe");
        /* clip.exe reads UTF-16 with a byte order mark, so any file name survives. */
        var bytes = windows.calls[0].stdin;
        assert.deepEqual([bytes[0], bytes[1]], [0xff, 0xfe]);
        var version = /ExtensionBundleVersion="([^"]+)"/.exec(fs.readFileSync(path.join(panel.EXTENSION, "CSXS", "manifest.xml"), "utf8"))[1];
        assert.equal(bytes.slice(2).toString("utf16le"),
            "Bin Sync " + version + ", Premiere 26.5.1\r\n" +
            "Error: ExtendScript threw: $._BSN_.index().");
        assert.ok(panel.logFileText(app).indexOf("Copied the details") >= 0);
        assert.equal(findButton(app.byId.problemsList, "Copy details").disabled, false, "the problem is still there");
        cep.evalScript = real;
    } finally {
        cep.evalScript = real;
        app.stop();
    }
});
