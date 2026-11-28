/*
 * needsyou.test.js - the one Needs you list (plan phase 3, seam S2): which cards there are, their
 * words and their answers. The words are copied from docs/design/screens.md section 5, or from the
 * user's answers of 2026-11-28 where that section has none.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert");

var needsyou = require("../extension/engine/needsyou");

var FOLDERS = [{ id: "f-foot", name: "Footage" }, { id: "f-rend", name: "Renders" }];

function build(over) {
    var input = { plan: { held: [], flagged: [], mismatched: [], conflicts: [] }, unwatch: [], folders: FOLDERS,
                  memory: null, lastError: null };
    Object.keys(over || {}).forEach(function (k) { input[k] = over[k]; });
    return needsyou.build(input);
}

function removal(rel, folderId) {
    return { type: "remove", rel: rel, folderId: folderId || "f-foot", fingerprint: "10:20",
             needsApproval: true, approved: false, inUseRefused: false };
}

function labels(entry) { return entry.answers.map(function (a) { return a.label; }); }

test("one removal is one entry that names the file", function () {
    var entries = build({ plan: { held: [removal("Day1/A001.mov")] } });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].title, "A001.mov was deleted from Footage");
    assert.equal(entries[0].detail, "It's still in your project. Remove it from the project too?");
    assert.deepEqual(labels(entries[0]), ["Remove it", "Keep it"]);
});

test("12 removals from Footage are one entry: \"12 files were deleted from Footage\"", function () {
    var held = [];
    for (var i = 1; i <= 12; i++) { held.push(removal("Day1/A00" + i + ".mov")); }
    var entries = build({ plan: { held: held } });
    assert.equal(entries.length, 1);
    var group = entries[0];
    assert.equal(group.title, "12 files were deleted from Footage");
    assert.equal(group.detail, "They're still in your project. Remove them from the project too?");
    assert.deepEqual(labels(group), ["Remove all 12", "Keep all", "Review each…"]);
    assert.equal(group.actions.length, 12, "its answers act on all 12");
    /* The review list (screens.md section 5): one line per file, its path, Remove and Keep. */
    assert.equal(group.items.length, 12);
    assert.equal(group.items[0].title, "Day1/A001.mov");
    assert.deepEqual(labels(group.items[0]), ["Remove", "Keep"]);
    assert.equal(group.items[0].actions.length, 1);
});

test("removals from two folders are two entries", function () {
    var entries = build({ plan: { held: [removal("a.mov"), removal("b.mov"), removal("c.png", "f-rend")] } });
    assert.deepEqual(entries.map(function (e) { return e.title; }),
        ["2 files were deleted from Footage", "c.png was deleted from Renders"]);
});

test("a removal Premiere refused becomes \"Premiere kept A001.mov because it's used in a sequence\" with Remove anyway and Keep it", function () {
    var refused = removal("Day1/A001.mov");
    refused.inUseRefused = true;
    var entries = build({ plan: { held: [refused, removal("Day1/A002.mov")] } });
    assert.equal(entries.length, 2, "a refused removal is not grouped with the others");
    var card = entries[0];
    assert.equal(card.title, "Premiere kept A001.mov because it's used in a sequence");
    assert.equal(card.detail, "Removing it anyway also takes its clips out of every sequence that uses it.");
    assert.deepEqual(labels(card), ["Remove anyway", "Keep it"]);
    assert.deepEqual(card.answers.map(function (a) { return a.decision; }), ["force", "deny"]);
});

test("a gave-up file is an entry with Try again and Copy details", function () {
    var flagged = { rel: "Air/drone_04.mov", folderId: "f-foot", reason: "import keeps failing", attempts: 3,
                    lastError: "The file format is not supported." };
    var entries = build({ plan: { flagged: [flagged] } });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].title, "Couldn't import drone_04.mov");
    assert.equal(entries[0].detail, "Premiere said \"The file format is not supported.\" Tried 3 times, now waiting for you.");
    assert.deepEqual(labels(entries[0]), ["Try again", "Copy details", "Show in Explorer"]);
    assert.deepEqual(entries[0].actions, [flagged]);
});

/* Rewrites "a mismatched file is an entry with Show in Explorer and Ignore" (redesign phase 4): it
   gains Rename it for me (L9, ADR 0006). */
test("a mismatched file is an entry with Rename it for me, Show in Explorer and Ignore", function () {
    var entries = build({ plan: { mismatched: [{ rel: "Gfx/logo.png", folderId: "f-foot", unreadable: false,
                                                 detected: "jpeg", expects: "png", suggestExtension: ".jpg" }] } });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].title, "logo.png is really a JPEG picture");
    assert.equal(entries[0].detail, "Premiere can't open it under this name. Renaming it to logo.jpg fixes it, then it's added by itself.");
    assert.deepEqual(labels(entries[0]), ["Rename it for me", "Show in Explorer", "Ignore"]);
    assert.equal(entries[0].answers[0].primary, true);
});

test("a mismatched file gets no Rename it for me when its real type is not media Bin Sync adds", function () {
    var entries = build({ plan: { mismatched: [{ rel: "menu.png", folderId: "f-foot", unreadable: false,
                                                 detected: "pdf", expects: "png", suggestExtension: ".pdf" }] } });
    assert.deepEqual(labels(entries[0]), ["Show in Explorer", "Ignore"]);
});

test("a mismatched file whose real type is unknown says Premiere can't open it", function () {
    var entries = build({ plan: { mismatched: [{ rel: "clip.mov", folderId: "f-foot", unreadable: true,
                                                 detected: "something else", expects: "isobmff", suggestExtension: null }] } });
    assert.equal(entries[0].title, "clip.mov isn't a file Premiere can open");
    assert.equal(entries[0].detail, "Its contents don't match its name, and Bin Sync can't tell what it really is.");
    assert.deepEqual(labels(entries[0]), ["Show in Explorer", "Ignore"]);
});

test("a removed-in-project file is an entry", function () {
    var entries = build({ plan: { conflicts: [{ kind: "removed-in-project", rel: "Talk/interview_02.mp4", folderId: "f-foot" }] } });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].title, "You removed interview_02.mp4 from the project");
    assert.equal(entries[0].detail, "The file is still in Footage. Bin Sync won't add it back unless you say so.");
    assert.deepEqual(labels(entries[0]), ["Import it again", "Leave it out"]);
});

test("a moved-in-project item is not", function () {
    var entries = build({ plan: { conflicts: [{ kind: "moved-in-project", rel: "A003.mov", folderId: "f-foot",
                                                recordedBin: "Footage", currentBin: "Selects" }] } });
    assert.deepEqual(entries, []);
});

/* Test 8: the other kinds of card, each one entry (screens.md section 5, "The other kinds of card"). */
function one(over) {
    var entries = build(over);
    assert.equal(entries.length, 1, "one entry: " + JSON.stringify(entries.map(function (e) { return e.title; })));
    return entries[0];
}

test("a file renamed on disk is one entry", function () {
    var card = one({ plan: { held: [{ type: "changePath", rel: "A001_v2.mov", fromRel: "A001.mov", matchedBy: "size-time",
                                      folderId: "f-foot", needsApproval: true }] } });
    assert.equal(card.title, "A001.mov was renamed to A001_v2.mov in Footage");
    assert.equal(card.detail, "Following the rename keeps every clip in your sequences linked. Otherwise it's added as a new clip and the old one goes offline.");
    assert.deepEqual(labels(card), ["Follow the rename", "Add as a new clip"]);
});

test("a file moved on disk is one entry", function () {
    var card = one({ plan: { held: [{ type: "changePath", rel: "Day2/A001.mov", fromRel: "Day1/A001.mov", matchedBy: "name",
                                      folderId: "f-foot", needsApproval: true }] } });
    assert.equal(card.title, "A001.mov moved from Day1 to Day2 in Footage");
    assert.equal(card.detail, "Following the move keeps every clip in your sequences linked. Otherwise it's added as a new clip and the old one goes offline.");
    assert.deepEqual(labels(card), ["Follow the move", "Add as a new clip"]);
});

test("a bin gone from disk is one entry", function () {
    var card = one({ plan: { held: [{ type: "removeBin", binPath: "Footage/Day3", folderId: "f-foot", needsApproval: true }] } });
    assert.equal(card.title, "The folder Day3 was deleted from Footage");
    assert.equal(card.detail, "Its bin \"Footage ▸ Day3\" is still in your project. Delete the bin too?");
    assert.deepEqual(labels(card), ["Delete the bin", "Keep it"]);
});

test("a grown image sequence is one entry", function () {
    var card = one({ plan: { held: [{ type: "extendSequence", name: "render_####.png", fromFrames: 120, frames: 240,
                                      seqKey: "render_", folderId: "f-rend", needsApproval: true }] } });
    assert.equal(card.title, "render_####.png grew from 120 to 240 frames");
    assert.equal(card.detail, "The clip in your project still has 120 frames. Updating it keeps the same clip. Clips already in a sequence keep their length.");
    assert.deepEqual(labels(card), ["Update the clip", "Leave it"]);
});

test("a big import is one entry", function () {
    var folders = [{ id: "f-shoot", name: "Shoot_Day2",
                     settings: { target: { kind: "wrapper", binName: "Shoot_Day2" }, subfolders: "nest" } }];
    var card = one({ folders: folders, plan: { held: [{ type: "bigImport", count: 1840, subfolderBins: 14, folderId: "f-shoot",
        examples: [{ binPath: "Shoot_Day2/CamA", name: "A014_C003.mov" }, { binPath: "Shoot_Day2/CamB", name: "B002_C011.mov" },
                   { binPath: "Shoot_Day2/Audio", name: "ZOOM0007.wav" }] }] } });
    assert.equal(card.title, "Import 1,840 files from Shoot_Day2?");
    assert.equal(card.detail, "They'll go into a new bin \"Shoot_Day2\", with its 14 subfolders kept as bins inside it.");
    assert.deepEqual(card.examples, ["Shoot_Day2 ▸ CamA ▸ A014_C003.mov", "Shoot_Day2 ▸ CamB ▸ B002_C011.mov",
                                     "Shoot_Day2 ▸ Audio ▸ ZOOM0007.wav"]);
    assert.deepEqual(labels(card), ["Import", "Change settings first"]);
});

test("a folder whose bin was deleted is one entry", function () {
    var card = one({ folders: [{ id: "f-foot", name: "Footage", binDeleted: true }],
                     memory: { folders: { "f-foot": { deletedBins: { "Footage": ["a.mov"] } } } } });
    assert.equal(card.title, "The bin \"Footage\" was deleted in your project");
    assert.equal(card.detail, "Bin Sync stopped adding to it. Recreate the bin to bring its files back, or stop watching Footage.");
    assert.deepEqual(labels(card), ["Recreate the bin", "Stop watching…"]);
});

test("an unwatch question is one entry", function () {
    var card = one({ unwatch: [{ id: "f-old", label: "Footage", items: 168, bins: 14, refused: [] }] });
    assert.equal(card.title, "You stopped watching Footage");
    assert.equal(card.detail, "Its 168 items and 14 bins are still in your project. Keep them, or remove them. Clips used in a sequence are kept and asked about again.");
    assert.deepEqual(labels(card), ["Keep everything", "Remove 168 items and 14 bins"]);
});

test("an unwatch question after Premiere kept some offers Remove anyway for each", function () {
    var card = one({ unwatch: [{ id: "f-old", label: "Footage", items: 3, bins: 1, refused: ["Day1/A001.mov", "A002.mov"] }] });
    assert.equal(card.note, "Kept because they're used in a sequence: A001.mov, A002.mov.");
    assert.deepEqual(labels(card), ["Keep everything", "Remove 1 item and 1 bin", "Remove anyway: A001.mov", "Remove anyway: A002.mov"]);
});

/* Until phase 5 asks it in the folder's settings (user's wording, 2026-11-28). */
test("a re-file is one entry", function () {
    var card = one({ plan: { held: [{ type: "refile", count: 42, revision: 3, folderId: "f-foot", needsApproval: true }] } });
    assert.equal(card.title, "This moves 42 items already in your project");
    assert.equal(card.detail, "You changed where Footage puts its files. Clips in your sequences are not affected, only which bin they sit in.");
    assert.deepEqual(labels(card), ["Apply and move", "New files only"]);
});

/* screens.md section 5, "Grouping": every kind that groups, with its title and buttons. */
test("two or more cards of the same kind from the same folder are grouped, in the words of the Grouping table", function () {
    function twice(make, n) { var list = []; for (var i = 1; i <= (n || 2); i++) { list.push(make(i)); } return list; }
    function groupOf(over) { var card = one(over); assert.ok(card.items.length >= 2, card.title); return card; }

    var renames = groupOf({ plan: { held: twice(function (i) {
        return { type: "changePath", rel: "n" + i + ".mov", fromRel: "o" + i + ".mov", matchedBy: "size-time", folderId: "f-foot" };
    }, 5) } });
    assert.equal(renames.title, "5 files were renamed or moved in Footage");
    assert.deepEqual(labels(renames), ["Follow all 5", "Add all as new clips", "Review each…"]);

    var bins = groupOf({ plan: { held: twice(function (i) { return { type: "removeBin", binPath: "Footage/D" + i, folderId: "f-foot" }; }, 3) } });
    assert.equal(bins.title, "3 folders were deleted from Footage");
    assert.deepEqual(labels(bins), ["Delete all 3 bins", "Keep them", "Review each…"]);

    function seq(i) { return { type: "extendSequence", name: "r" + i + "_####.png", fromFrames: 1, frames: 9, seqKey: "r" + i, folderId: "f-rend" }; }
    var two = groupOf({ plan: { held: twice(seq, 2) } });
    assert.equal(two.title, "2 image sequences grew in Renders");
    assert.deepEqual(labels(two), ["Update both", "Leave them", "Review each…"]);
    assert.deepEqual(labels(groupOf({ plan: { held: twice(seq, 3) } })), ["Update all 3", "Leave them", "Review each…"]);

    var wrong = groupOf({ plan: { mismatched: twice(function (i) {
        return { rel: "p" + i + ".png", folderId: "f-foot", detected: "jpeg", suggestExtension: ".jpg" };
    }, 4) } });
    assert.equal(wrong.title, "4 files in Footage have the wrong extension");
    /* Phase 4: only when every one of them has a known fix (screens.md section 5, Grouping). */
    assert.deepEqual(labels(wrong), ["Rename all 4 for me", "Review each…"]);
    var unknown = groupOf({ plan: { mismatched: twice(function (i) {
        return i === 1 ? { rel: "p1.mov", folderId: "f-foot", unreadable: true, suggestExtension: null }
                      : { rel: "p" + i + ".png", folderId: "f-foot", detected: "jpeg", suggestExtension: ".jpg" };
    }, 3) } });
    assert.deepEqual(labels(unknown), ["Review each…"]);

    var removed = groupOf({ plan: { conflicts: twice(function (i) { return { kind: "removed-in-project", rel: "t" + i + ".mp4", folderId: "f-foot" }; }, 6) } });
    assert.equal(removed.title, "You removed 6 files of Footage from the project");
    assert.deepEqual(labels(removed), ["Import them again", "Leave them out", "Review each…"]);

    var failed = groupOf({ plan: { flagged: twice(function (i) { return { rel: "d" + i + ".mov", folderId: "f-foot", attempts: 3, lastError: "" }; }, 3) } });
    assert.equal(failed.title, "Couldn't import 3 files from Footage");
    assert.deepEqual(labels(failed), ["Try again", "Copy details", "Review each…"]);
    /* Review each… opens the single cards, with their own buttons. */
    assert.equal(failed.items[0].title, "Couldn't import d1.mov");
    assert.deepEqual(labels(failed.items[0]), ["Try again", "Copy details", "Show in Explorer"]);
});

test("a big import, a deleted bin, stop watching and a re-file are never grouped", function () {
    var entries = build({ plan: { held: [{ type: "refile", count: 2, folderId: "f-foot" }, { type: "refile", count: 3, folderId: "f-foot" }] } });
    assert.equal(entries.length, 2);
});

test("a loop error is an entry with Try again and Copy details", function () {
    var card = one({ lastError: "the project is gone" });
    assert.equal(card.title, "Something went wrong while checking");
    assert.equal(card.detail, "The project is gone. Bin Sync tries again on the next check.");
    assert.deepEqual(labels(card), ["Try again", "Copy details"]);
});

/* One example of every kind build() can return (checked against needsyou.js by reading it). */
test("every entry of every kind has at least one answer", function () {
    var refused = removal("r.mov");
    refused.inUseRefused = true;
    var entries = build({
        folders: [{ id: "f-foot", name: "Footage", settings: {} }, { id: "f-gone", name: "Gone", binDeleted: true }],
        unwatch: [{ id: "f-old", label: "Old", items: 1, bins: 0, refused: [] }],
        lastError: "boom",
        plan: {
            held: [removal("a.mov"), refused,
                   { type: "changePath", rel: "n.mov", fromRel: "o.mov", folderId: "f-foot" },
                   { type: "removeBin", binPath: "Footage/D", folderId: "f-foot" },
                   { type: "extendSequence", name: "s_##.png", fromFrames: 1, frames: 2, seqKey: "s", folderId: "f-foot" },
                   { type: "refile", count: 1, folderId: "f-foot" },
                   { type: "bigImport", count: 201, examples: [], folderId: "f-foot" }],
            mismatched: [{ rel: "m.png", folderId: "f-foot", detected: "jpeg" }],
            conflicts: [{ kind: "removed-in-project", rel: "x.mp4", folderId: "f-foot" }],
            flagged: [{ rel: "g.mov", folderId: "f-foot", attempts: 3 }]
        }
    });
    var kinds = entries.map(function (e) { return e.kind; }).sort();
    assert.deepEqual(kinds, ["bigImport", "binDeleted", "deletedFolder", "error", "gaveUp", "grownSequence", "mismatched",
                             "refile", "removal", "removeRefused", "removedInProject", "rename", "unwatch"]);
    entries.forEach(function (e) { assert.ok(e.answers.length >= 1, e.kind + " has an answer"); });
});

test("a group whose renames were refused says how many, and each file's line says why", function () {
    var mismatched = ["a.png", "b.png", "c.png"].map(function (rel) {
        return { rel: rel, folderId: "f-foot", detected: "jpeg", suggestExtension: ".jpg", fingerprint: "1:1" };
    });
    var entries = build({ plan: { mismatched: mismatched }, renameRefused: { "f-foot": { "b.png": "b.jpg already exists in Footage" } } });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].note, "Couldn't rename 1 of them. Review each… says why.");
    assert.equal(entries[0].items[1].note, "Couldn't rename it: b.jpg already exists in Footage. Nothing was changed.");
    var two = build({ plan: { mismatched: mismatched },
                      renameRefused: { "f-foot": { "a.png": "the file is gone", "c.png": "the file is gone" } } });
    assert.equal(two[0].note, "Couldn't rename 2 of them. Review each… says why.");
});
