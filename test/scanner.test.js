/*
 * scanner - reads the tree, and must never follow a link out of it, never pick up Premiere's own
 * housekeeping files, and never pick up half-written downloads.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var path = require("path");

var scanner = require("../extension/engine/scanner");
var configModule = require("../extension/engine/config");
var fixture = require("./helpers/fixture");

function cfgFor(root) {
    return configModule.defaults({ settleMs: 0 });
}

test("scanner: mirrors media, ignores junk, Premiere folders and partial downloads", async function () {
    var root = fixture.makeTree({
        "b-rolls/clip one.mp4": 120,
        "b-rolls/thumb.png": 40,
        "references/ai people/sarah/1.jpg": 30,
        "projects/B2A4C1/clips/line.wav": 90,
        "notes.md": 10,                                  /* other: left alone */
        "bundle.zip": 10,                                /* other */
        "installer.exe": 10,                             /* other */
        "rough-cut.prproj": 10,                          /* ignored extension */
        "clip.mp4.crdownload": 10,                       /* ignored suffix */
        "clip.mp4.part": 10,                             /* ignored suffix */
        "Adobe Premiere Pro Auto-Save/B2A4_26.prproj": 10,   /* ignored folder */
        "Adobe Premiere Pro Video Previews/B1A1.PRV/Rendered - x.mov": 10,
        ".git/config": 10                                /* ignored dot folder */
    });

    try {
        var result = await scanner.scan(root, { config: cfgFor(root) });
        var found = Object.keys(result.files).sort();

        assert.deepEqual(found, [
            "b-rolls/clip one.mp4",
            "b-rolls/thumb.png",
            "projects/B2A4C1/clips/line.wav",
            "references/ai people/sarah/1.jpg"
        ].sort());
        assert.equal(result.files["b-rolls/clip one.mp4"].size, 120);
        assert.equal(typeof result.files["b-rolls/clip one.mp4"].mtimeMs, "number");
        assert.deepEqual(result.errors, []);
    } finally {
        fixture.remove(root);
    }
});

test("scanner: never follows a junction out of the watched tree", async function (t) {
    var outside = fixture.makeTree({ "secret.mp4": 50 });
    var root = fixture.makeTree({ "inside.mp4": 50 });
    var link = path.join(root, "linked-folder");
    var created = fixture.tryJunction(link, outside);

    if (!created) {
        /* Junctions need no admin on NTFS, but a non-NTFS temp dir would refuse. */
        t.diagnostic("junction could not be created here - skipping the link assertion");
        fixture.remove(root);
        fixture.remove(outside);
        return;
    }

    try {
        var result = await scanner.scan(root, { config: cfgFor(root) });
        assert.deepEqual(Object.keys(result.files), ["inside.mp4"]);
        assert.equal(result.files["linked-folder/secret.mp4"], undefined);
    } finally {
        try { require("fs").rmdirSync(link); } catch (e) { /* best effort */ }
        fixture.remove(root);
        fixture.remove(outside);
    }
});

test("scanner: an unreadable root is reported, not thrown", async function () {
    var missing = path.join(require("os").tmpdir(), "binsync-does-not-exist-" + Date.now());
    var result = await scanner.scan(missing, { config: cfgFor(missing) });
    assert.deepEqual(Object.keys(result.files), []);
    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0], /unreadable/);
});

test("scanner: an empty tree is a valid, empty result", async function () {
    var root = fixture.makeTree({});
    try {
        var result = await scanner.scan(root, { config: cfgFor(root) });
        assert.deepEqual(Object.keys(result.files), []);
        assert.deepEqual(result.errors, []);
    } finally {
        fixture.remove(root);
    }
});

test("scanner: a file whose contents contradict its name is flagged, not mirrored blind", async function () {
    var root = fixture.makeTree({ "statics/other.mp4": 100, "statics/pic.png": 40 });
    /* Filler bytes under a video's name: no video opens like this. */
    require("fs").writeFileSync(path.join(root, "statics", "other.mp4"), Buffer.alloc(100, 0x61));
    /* The real bytes from statics/wallet.png: a JPEG wearing a .png name. */
    require("fs").writeFileSync(path.join(root, "statics", "pic.png"),
        Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]));
    try {
        var result = await scanner.scan(root, { config: cfgFor(root) });

        var liar = result.files["statics/pic.png"];
        assert.equal(liar.format, "jpeg", "what the contents say");
        assert.equal(liar.expects, "png", "what the name promised");
        assert.equal(liar.formatOk, false);
        assert.equal(liar.suggestExtension, ".jpg", "and what to rename it to");

        var junk = result.files["statics/other.mp4"];
        assert.equal(junk.formatOk, false, "filler bytes under a media name are not a video");
        assert.equal(junk.unreadable, true);
        assert.equal(junk.format, null);
    } finally {
        fixture.remove(root);
    }
});

test("scanner: subfolders 'ignore' reads only the files directly in the folder", async function () {
    var root = fixture.makeTree({ "a.wav": 10, "Hits/b.wav": 10, "Hits/Big/c.wav": 10 });
    try {
        var result = await scanner.scan(root, { config: cfgFor(root), subfolders: "ignore" });
        assert.deepEqual(Object.keys(result.files), ["a.wav"]);
    } finally {
        fixture.remove(root);
    }
});

test("scanner: ignoreFolders - a plain name matches any folder of that name, at any depth, any case", async function () {
    var root = fixture.makeTree({
        "keep/a.wav": 10,
        "Untitled Folder/b.wav": 10,
        "keep/deep/untitled folder/c.wav": 10,
        "untitled folder 2/d.wav": 10                 /* a whole name, not a prefix */
    });
    try {
        var result = await scanner.scan(root, { config: cfgFor(root), ignoreFolders: ["untitled folder"] });
        assert.deepEqual(Object.keys(result.files).sort(), ["keep/a.wav", "untitled folder 2/d.wav"]);
        assert.ok(result.skipped.folders >= 2);
    } finally {
        fixture.remove(root);
    }
});

test("scanner: ignoreFolders - /regex/ is tested against each folder name, case-insensitively", async function () {
    var root = fixture.makeTree({
        "keep/a.wav": 10,
        "_AME/b.wav": 10,
        "keep/old_ame_renders/c.wav": 10,
        "keep/x/_ame/d.wav": 10
    });
    try {
        var result = await scanner.scan(root, { config: cfgFor(root), ignoreFolders: ["/^_ame$/"] });
        assert.deepEqual(Object.keys(result.files).sort(), ["keep/a.wav", "keep/old_ame_renders/c.wav"]);
        var loose = await scanner.scan(root, { config: cfgFor(root), ignoreFolders: ["/_AME/"] });
        assert.deepEqual(Object.keys(loose.files), ["keep/a.wav"], "an unanchored regex matches inside a name");
    } finally {
        fixture.remove(root);
    }
});

test("scanner: the global ignore rules still apply alongside a folder's own", async function () {
    var root = fixture.makeTree({ "a.wav": 10, "Adobe Premiere Pro Auto-Save/x.wav": 10, "skip/y.wav": 10 });
    try {
        var result = await scanner.scan(root, { config: cfgFor(root), ignoreFolders: ["skip"] });
        assert.deepEqual(Object.keys(result.files), ["a.wav"]);
    } finally {
        fixture.remove(root);
    }
});

/* ---------- junk files and folders (simple redesign phase 2, D5, D16) ---------- */

test("scanner: Mac leftovers (._ files, .DS_Store) are skipped silently, never reported as broken", async function () {
    var root = fixture.makeTree({ "Footage/a.mov": 20, "Footage/._a.mov": 4, "._0 - Export": 4, ".DS_Store": 6 });
    try {
        var result = await scanner.scan(root, { config: cfgFor(root) });
        assert.deepEqual(Object.keys(result.files), ["Footage/a.mov"]);
    } finally {
        fixture.remove(root);
    }
});

test("scanner: lists every folder it walks, empty ones too, but never a skipped one", async function () {
    var root = fixture.makeTree({ "0 - Export/a.mp4": 20, "2 - Footages/BROLL/b.mov": 20,
                                  "1 - Project Files/Adobe Premiere Pro Auto-Save/x.prproj": 4, ".git/config": 4 });
    require("fs").mkdirSync(path.join(root, "4 - Other"));
    try {
        var result = await scanner.scan(root, { config: cfgFor(root) });
        assert.deepEqual(result.dirs.slice().sort(),
                         ["0 - Export", "1 - Project Files", "2 - Footages", "2 - Footages/BROLL", "4 - Other"]);
    } finally {
        fixture.remove(root);
    }
});

test("scanner: countMedia counts media with the scan's rules, and stops just past the limit", async function () {
    var spec = { "a.mov": 4, "b/c.wav": 4, "._a.mov": 4, "notes.md": 4, "Adobe Premiere Pro Auto-Save/x.mov": 4 };
    for (var i = 0; i < 8; i++) { spec["many/" + i + ".png"] = 4; }
    var root = fixture.makeTree(spec);
    try {
        assert.equal(await scanner.countMedia(root, { config: cfgFor(root) }), 10);
        assert.equal(await scanner.countMedia(root, { config: cfgFor(root), limit: 5 }), 6);
    } finally {
        fixture.remove(root);
    }
});
