/*
 * panel-colours - type colours, the Settings store and the image sequences switch, in the booted
 * panel (simple redesign phase 5, D17-D22, D27, seam S1).
 *
 * Colours are Premiere's label indexes (docs/design/screens.md, "The colour labels"): 1 Iris,
 * 2 Caribbean, 6 Rose, 9 Blue, 15 Yellow. Expected text is from screens.md section 12.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");

var panel = require("./helpers/panel");
var boot = panel.boot, waitFor = panel.waitFor;

function quietly(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

/* Check now, until `fn` is true. */
function checkUntil(app, what, fn, ms) {
    return waitFor(what, function () { app.byId.btnScan.onclick(); return fn(); }, ms || 8000);
}

function labelOf(app, binPath, name) {
    var item = app.context.itemAt(binPath, name);
    return item ? item.getColorLabel() : undefined;
}

test("new items get their type colour: video Iris, audio Caribbean, image Rose, graphic Yellow", async function () {
    var app = boot({ files: { "Media/a.mp4": 10, "Media/b.wav": 10, "Media/c.png": 10, "Media/d.psd": 10 } });
    try {
        await panel.whenReady(app);
        await checkUntil(app, "the four colours", function () {
            return labelOf(app, "Media", "a.mp4") === 1 && labelOf(app, "Media", "b.wav") === 2 &&
                   labelOf(app, "Media", "c.png") === 6 && labelOf(app, "Media", "d.psd") === 15;
        });
    } finally {
        app.stop();
    }
});

test("a colour you change by hand in Premiere stays, check after check (D20)", async function () {
    var app = boot({ files: { "Media/a.mp4": 10 } });
    try {
        await panel.whenReady(app);
        await checkUntil(app, "a.mp4 coloured Iris", function () { return labelOf(app, "Media", "a.mp4") === 1; });
        app.context.itemAt("Media", "a.mp4").setColorLabel(9);
        for (var i = 0; i < 3; i++) { app.byId.btnScan.onclick(); await quietly(150); }
        assert.equal(labelOf(app, "Media", "a.mp4"), 9);
    } finally {
        app.stop();
    }
});

test("the Settings store's colour is used: video Blue (9) makes a new .mov Blue", async function () {
    var app = boot({ files: { "Media/clip.mov": 10 }, settings: { typeColours: { video: 9 } } });
    try {
        await panel.whenReady(app);
        await checkUntil(app, "clip.mov coloured Blue", function () { return labelOf(app, "Media", "clip.mov") === 9; });
    } finally {
        app.stop();
    }
});

function storeOf(app) {
    return JSON.parse(require("fs").readFileSync(require("path").join(app.stateDir, "settings.json"), "utf8"));
}

test("changing video from Iris to Blue in Settings recolours the items still Iris; a colour picked by hand stays (D21)", async function () {
    var app = boot({ files: { "Media/a.mp4": 10, "Media/b.mp4": 10, "Media/c.mov": 10 } });
    try {
        await panel.whenReady(app);
        await checkUntil(app, "the three clips coloured Iris", function () {
            return ["a.mp4", "b.mp4", "c.mov"].every(function (n) { return labelOf(app, "Media", n) === 1; });
        });
        app.context.itemAt("Media", "c.mov").setColorLabel(5);
        app.handlers().onTypeColour("video", 9);
        assert.equal(storeOf(app).typeColours.video, 9, "saved in the Settings store");
        await checkUntil(app, "a.mp4 and b.mp4 recoloured Blue", function () {
            return labelOf(app, "Media", "a.mp4") === 9 && labelOf(app, "Media", "b.mp4") === 9;
        });
        assert.equal(labelOf(app, "Media", "c.mov"), 5, "picked by hand: left alone");
        await waitFor("the Activity line", function () {
            return panel.activityTexts(app).indexOf("Recoloured 2 video items to Blue") >= 0;
        });
    } finally {
        app.stop();
    }
});

test("a project opened after Settings changed elsewhere recolours its items still wearing the old colour (D21)", async function () {
    var app = boot({ files: { "Media/a.mp4": 10, "Media/b.wav": 10 } });
    var again = null;
    try {
        await panel.whenReady(app);
        await checkUntil(app, "a.mp4 Iris and its colours remembered", function () {
            var m = panel.readMemory(app);
            var blocks = m ? Object.keys(m.folders).map(function (id) { return m.folders[id]; }) : [];
            return labelOf(app, "Media", "a.mp4") === 1 && labelOf(app, "Media", "b.wav") === 2 &&
                   blocks.some(function (b) { return b.appliedTypeColours && b.appliedTypeColours.video === 1; });
        });
        /* Settings changed in another project's panel, while this one was closed. */
        require("fs").writeFileSync(require("path").join(app.stateDir, "settings.json"),
                                    JSON.stringify({ typeColours: { video: 9 }, imageSequences: false, dev: false }));
        again = await panel.reopen(app);
        await panel.whenReady(again);
        await checkUntil(again, "a.mp4 recoloured Blue", function () { return labelOf(again, "Media", "a.mp4") === 9; });
        assert.equal(labelOf(again, "Media", "b.wav"), 2, "audio's colour did not change");
        await waitFor("the Activity line", function () {
            return panel.activityTexts(again).indexOf("Recoloured 1 video item to Blue") >= 0;
        });
    } finally {
        if (again) { again.stop(); } else { app.stop(); }
    }
});

test("items already in the project are coloured once if they wear Premiere's colour, and a fresh import teaches it (D22)", async function () {
    var app = boot({
        files: { "Media/a.mp4": 10, "Media/b.mp4": 10, "Media/c.mp4": 10 },
        items: [{ rel: "Media/a.mp4", binPath: "Media" }, { rel: "Media/b.mp4", binPath: "Media" }, { rel: "Media/c.mp4", binPath: "Media" }],
        defaultLabels: { video: 3 }
    });
    try {
        /* a and b wear Premiere's colour for video; c was picked by hand. */
        app.context.itemAt("Media", "a.mp4").setColorLabel(3);
        app.context.itemAt("Media", "b.mp4").setColorLabel(3);
        app.context.itemAt("Media", "c.mp4").setColorLabel(11);
        await panel.whenReady(app);
        await checkUntil(app, "a.mp4 and b.mp4 coloured Iris", function () {
            return labelOf(app, "Media", "a.mp4") === 1 && labelOf(app, "Media", "b.mp4") === 1;
        });
        for (var i = 0; i < 3; i++) { app.byId.btnScan.onclick(); await quietly(150); }
        assert.equal(labelOf(app, "Media", "c.mp4"), 11, "picked by hand: left alone");

        var fixture = require("./helpers/fixture");
        var full = require("path").join(app.root, "Media", "new.mp4");
        require("fs").writeFileSync(full, fixture.fileOf("Media/new.mp4", 10));
        var old = new Date(Date.now() - 60000);
        require("fs").utimesSync(full, old, old);
        await checkUntil(app, "new.mp4 coloured Iris", function () { return labelOf(app, "Media", "new.mp4") === 1; });
        await waitFor("the learned colour in the log", function () {
            return panel.logFileText(app).indexOf("Premiere gives new video items colour 3") >= 0;
        });
    } finally {
        app.stop();
    }
});

test("the bins the mirror makes are never coloured (D19)", async function () {
    var app = boot({ files: { "Media/Day1/a.mp4": 10, "Audio/b.wav": 10 } });
    try {
        await panel.whenReady(app);
        await checkUntil(app, "the items coloured", function () {
            return labelOf(app, "Media/Day1", "a.mp4") === 1 && labelOf(app, "Audio", "b.wav") === 2;
        });
        for (var i = 0; i < 2; i++) { app.byId.btnScan.onclick(); await quietly(150); }
        var bins = app.context.allBins();
        assert.deepEqual(bins, ["Audio", "Media", "Media/Day1"]);
        bins.forEach(function (binPath) { assert.equal(app.context.binAt(binPath).getColorLabel(), 0, binPath); });
    } finally {
        app.stop();
    }
});

test("image sequences are off by default; the Settings switch turns them on for every project (D27)", async function () {
    var frames = {};
    for (var n = 1; n <= 5; n++) { frames["Shots/f_00" + n + ".png"] = 10; }
    var app = boot({ files: frames });
    var settings = null;
    try {
        await panel.whenReady(app);
        await checkUntil(app, "five separate images", function () { return app.context.allClips().length === 5; });
        assert.ok(app.context.allClips().every(function (c) { return !c.numberedStills; }));
        app.handlers().onImageSequences(true);
        settings = storeOf(app);
        assert.equal(settings.imageSequences, true, "saved in the Settings store");
    } finally {
        app.stop();
    }
    /* A fresh project on this PC, so nothing already imported has to be re-filed. */
    var fresh = boot({ files: frames, settings: settings });
    try {
        await panel.whenReady(fresh);
        await checkUntil(fresh, "one sequence clip", function () { return fresh.context.itemAt("Shots", "f_001.png"); });
        assert.equal(fresh.context.allClips().length, 1);
        assert.equal(fresh.context.itemAt("Shots", "f_001.png").numberedStills, true);
    } finally {
        fresh.stop();
    }
});
