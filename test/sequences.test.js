/*
 * sequences - numbered stills grouped into runs, and the quiet timer that decides when a run is ready
 * (D14). A run is imported as ONE clip only once nothing about it has changed for sequenceQuietMs;
 * until then its frames are invisible, so a render that is still writing frames never turns into
 * hundreds of single stills.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");

var sequences = require("../extension/engine/sequences");

function files(list, size, mtimeMs) {
    var out = {};
    list.forEach(function (rel) { out[rel] = { size: size || 10, mtimeMs: mtimeMs || 1000 }; });
    return out;
}
function frames(prefix, from, to, ext, pad) {
    var out = [];
    for (var n = from; n <= to; n++) {
        var digits = String(n);
        while (digits.length < (pad || 3)) { digits = "0" + digits; }
        out.push(prefix + digits + (ext || ".png"));
    }
    return out;
}

test("sequences: 3+ trailing digits, same prefix and extension, at least the minimum frames", function () {
    var found = sequences.detect(files(frames("renders/cleanup_", 0, 4)), { minFrames: 3 });
    assert.equal(found.runs.length, 1);
    var run = found.runs[0];
    assert.equal(run.firstRel, "renders/cleanup_000.png");
    assert.equal(run.lastRel, "renders/cleanup_004.png");
    assert.equal(run.count, 5);
    assert.equal(run.name, "renders/cleanup_[000-004].png");
    assert.equal(found.members["renders/cleanup_002.png"], run.key);
});

test("sequences: two digits is not a frame number (sframe_00 stays a still)", function () {
    var found = sequences.detect(files(["sframe_00.png", "sframe_01.png", "sframe_02.png"]), { minFrames: 3 });
    assert.equal(found.runs.length, 0);
    assert.deepEqual(found.members, {});
});

test("sequences: below the minimum stays stills (shot_001.png alone, or two frames)", function () {
    assert.equal(sequences.detect(files(["shot_001.png"]), { minFrames: 3 }).runs.length, 0);
    assert.equal(sequences.detect(files(["shot_001.png", "shot_002.png"]), { minFrames: 3 }).runs.length, 0);
});

test("sequences: two runs interleaved in one folder, and the same prefix with another extension, stay apart", function () {
    var list = frames("a_", 1, 3).concat(frames("b_", 1, 3)).concat(frames("a_", 1, 3, ".jpg"));
    var found = sequences.detect(files(list), { minFrames: 3 });
    assert.deepEqual(found.runs.map(function (r) { return r.name; }).sort(),
                     ["a_[001-003].jpg", "a_[001-003].png", "b_[001-003].png"]);
});

test("sequences: mixed padding is one run, ordered by number", function () {
    var found = sequences.detect(files(["f_0998.png", "f_0999.png", "f_1000.png", "f_1001.png"]), { minFrames: 3 });
    assert.equal(found.runs.length, 1);
    assert.equal(found.runs[0].firstRel, "f_0998.png");
    assert.equal(found.runs[0].lastRel, "f_1001.png");

    var grown = sequences.detect(files(["g_998.png", "g_999.png", "g_1000.png"]), { minFrames: 3 });
    assert.equal(grown.runs.length, 1, "999 -> 1000 changes the width, not the run");
    assert.equal(grown.runs[0].firstRel, "g_998.png");
});

test("sequences: the same names in different folders are different runs", function () {
    var found = sequences.detect(files(frames("one/f_", 1, 3).concat(frames("two/f_", 1, 3))), { minFrames: 3 });
    assert.equal(found.runs.length, 2);
});

test("sequences: numbered video files are never a sequence (only stills are)", function () {
    var found = sequences.detect(files(frames("clip_", 1, 5, ".mp4")), { minFrames: 3 });
    assert.equal(found.runs.length, 0);
});

test("sequences: the quiet timer starts at first sight, holds while nothing changes, restarts on any change", function () {
    var list = frames("f_", 1, 5);
    var run = sequences.detect(files(list), { minFrames: 3 }).runs[0];
    var first = sequences.track(run, files(list), null, 1000);
    assert.equal(first.quietSince, 1000);
    assert.equal(first.frames, 5);
    assert.equal(sequences.isReady(first, 5000, 10000), false);

    var same = sequences.track(run, files(list), first, 8000);
    assert.equal(same.quietSince, 1000, "nothing changed: the clock keeps running");
    assert.equal(sequences.isReady(same, 11000, 10000), true);

    var touched = files(list);
    touched["f_003.png"] = { size: 10, mtimeMs: 9999 };
    var changed = sequences.track(run, touched, same, 12000);
    assert.equal(changed.quietSince, 12000, "a frame rewritten: wait again");
    assert.equal(sequences.isReady(changed, 13000, 10000), false);
});

test("sequences: growth keeps what was imported, so the planner can ask about the longer range", function () {
    var short = frames("f_", 1, 120);
    var run = sequences.detect(files(short), { minFrames: 3 }).runs[0];
    var entry = sequences.track(run, files(short), null, 1000);
    entry.importedFrames = 120;

    var long = frames("f_", 1, 240);
    var grownRun = sequences.detect(files(long), { minFrames: 3 }).runs[0];
    var grown = sequences.track(grownRun, files(long), entry, 50000);
    assert.equal(grown.frames, 240);
    assert.equal(grown.importedFrames, 120);
    assert.equal(grown.quietSince, 50000);
    assert.equal(grown.firstRel, "f_001.png");
});
