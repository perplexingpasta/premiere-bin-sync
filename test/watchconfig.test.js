/*
 * watchconfig - the sidecar file next to the project: what the user wants mirrored, and where.
 *
 * It is the user's intent, so it is never overwritten when it cannot be understood: a broken file is
 * moved aside, a file from a newer Bin Sync is left alone, and a bad edit is refused before it is
 * written rather than discovered later by the scanner.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var os = require("os");
var path = require("path");

var watchconfig = require("../extension/engine/watchconfig");

function tmpDir(prefix) { return fs.mkdtempSync(path.join(os.tmpdir(), prefix || "binsync-wc-")); }
function rm(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* temp */ } }

function folder(overrides) {
    var base = {
        id: "f-aaaaaa", path: "media/SFX", pathMode: "relative", enabled: true,
        target: { kind: "wrapper", binName: "SFX" }, subfolders: "nest", looseFilesBin: null,
        label: null, imageSequences: false, allowedExtensions: null, ignoreFolders: [], revision: 1
    };
    Object.keys(overrides || {}).forEach(function (key) { base[key] = overrides[key]; });
    return base;
}

test("watchconfig: the sidecar sits beside the project, named after it", function () {
    assert.equal(watchconfig.sidecarPath("C:\\Edits\\MyEdit.prproj"), "C:\\Edits\\MyEdit.binsync.json");
    assert.equal(watchconfig.sidecarPath("C:\\Edits\\MyEdit.PRPROJ"), "C:\\Edits\\MyEdit.binsync.json");
    assert.equal(watchconfig.sidecarPath(""), null, "an unsaved project has nowhere to keep one");
});

test("watchconfig: write then read round-trips, atomically", function () {
    var dir = tmpDir();
    try {
        var project = path.join(dir, "MyEdit.prproj");
        var doc = watchconfig.emptyDoc();
        doc.folders.push(folder());
        var file = watchconfig.write(project, doc);
        assert.equal(file, path.join(dir, "MyEdit.binsync.json"));
        assert.deepEqual(fs.readdirSync(dir), ["MyEdit.binsync.json"], "no temp file left behind");

        var read = watchconfig.read(project);
        assert.equal(read.status, "ok");
        assert.equal(read.readOnly, false);
        assert.deepEqual(read.doc, doc);
    } finally { rm(dir); }
});

test("watchconfig: no sidecar is simply 'missing'", function () {
    var dir = tmpDir();
    try {
        var read = watchconfig.read(path.join(dir, "MyEdit.prproj"));
        assert.equal(read.status, "missing");
        assert.equal(read.doc, null);
    } finally { rm(dir); }
});

test("watchconfig: a sidecar from a newer Bin Sync is read-only and left untouched", function () {
    var dir = tmpDir();
    try {
        var project = path.join(dir, "MyEdit.prproj");
        var file = watchconfig.sidecarPath(project);
        var text = JSON.stringify({ binsync: 2, folders: [{ id: "x", whatever: true }] });
        fs.writeFileSync(file, text);

        var read = watchconfig.read(project);
        assert.equal(read.status, "readonly");
        assert.equal(read.readOnly, true);
        assert.match(read.notes.join(" "), /newer Bin Sync/);
        assert.equal(fs.readFileSync(file, "utf8"), text, "byte for byte as it was");
    } finally { rm(dir); }
});

test("watchconfig: a corrupt sidecar is moved aside, never overwritten", function () {
    var dir = tmpDir();
    try {
        var project = path.join(dir, "MyEdit.prproj");
        fs.writeFileSync(watchconfig.sidecarPath(project), "{ not json");

        var read = watchconfig.read(project);
        assert.equal(read.status, "corrupt");
        assert.equal(fs.existsSync(watchconfig.sidecarPath(project)), false);
        var aside = fs.readdirSync(dir).filter(function (n) { return /^MyEdit\.binsync\.corrupt-\d+\.json$/.test(n); });
        assert.equal(aside.length, 1, "the damaged file is still there to inspect: " + fs.readdirSync(dir));
        assert.equal(fs.readFileSync(path.join(dir, aside[0]), "utf8"), "{ not json");
    } finally { rm(dir); }
});

test("watchconfig: a sidecar with invalid fields is reported, not guessed at", function () {
    var dir = tmpDir();
    try {
        var project = path.join(dir, "MyEdit.prproj");
        var doc = watchconfig.emptyDoc();
        doc.folders.push(folder({ subfolders: "sideways", label: 99 }));
        fs.writeFileSync(watchconfig.sidecarPath(project), JSON.stringify(doc));

        var read = watchconfig.read(project);
        assert.equal(read.status, "invalid");
        assert.equal(read.readOnly, true);
        assert.match(read.errors.join(" "), /subfolders/);
        assert.match(read.errors.join(" "), /label/);
    } finally { rm(dir); }
});

test("watchconfig: a folder inside the project's folder is stored relative, one outside absolute", function () {
    var projectDir = path.join("C:", "Edits", "MyEdit");
    assert.deepEqual(watchconfig.pathEntryFor(path.join(projectDir, "media", "SFX"), projectDir),
        { path: "media/SFX", pathMode: "relative" });
    assert.deepEqual(watchconfig.pathEntryFor(path.join("D:", "Shoot"), projectDir),
        { path: "D:/Shoot", pathMode: "absolute" });
    /* The separator guard: a sibling whose name merely starts the same is outside. */
    assert.equal(watchconfig.pathEntryFor(path.join("C:", "Edits", "MyEdit-old", "x"), projectDir).pathMode, "absolute");
    /* The project's own folder travels with it; an ancestor is absolute, because "../.." is fragile. */
    assert.deepEqual(watchconfig.pathEntryFor(projectDir, projectDir), { path: ".", pathMode: "relative" });
    assert.equal(watchconfig.pathEntryFor(path.join("C:", "Edits"), projectDir).pathMode, "absolute");
});

test("watchconfig: paths resolve against the project's folder", function () {
    var projectDir = path.resolve(path.join("C:", "Edits", "MyEdit"));
    assert.equal(watchconfig.resolveFolderPath(folder({ path: "media/SFX", pathMode: "relative" }), projectDir),
        path.resolve(projectDir, "media", "SFX"));
    assert.equal(watchconfig.resolveFolderPath(folder({ path: "D:/Shoot", pathMode: "absolute" }), projectDir),
        path.resolve("D:/Shoot"));
});

test("watchconfig: overlapping folders are rejected when added (equal, child, parent)", function () {
    var projectDir = path.resolve(path.join("C:", "Edits", "MyEdit"));
    var doc = watchconfig.emptyDoc();
    var first = watchconfig.addFolder(doc, projectDir, path.join("C:", "ads"));
    assert.equal(first.ok, true, first.error);

    /* Plain words (simple redesign phase 6): "That folder is already inside Footage". */
    [["C:/ads", "That folder is already inside ads"], ["C:/ads/b-rolls", "That folder is already inside ads"],
     ["C:/", "That folder already holds ads"]].forEach(function (pair) {
        var candidate = pair[0];
        var before = JSON.stringify(doc);
        var again = watchconfig.addFolder(doc, projectDir, path.resolve(candidate), { target: { kind: "bin", binPath: "Other" } });
        assert.equal(again.ok, false, candidate + " should overlap C:/ads");
        assert.equal(again.error, pair[1]);
        assert.equal(JSON.stringify(doc), before, "a refused folder leaves the sidecar as it was");
    });

    /* The separator case: C:/ads-old is a different folder, not one inside C:/ads. */
    var sibling = watchconfig.addFolder(doc, projectDir, path.join("C:", "ads-old"));
    assert.equal(sibling.ok, true, sibling.error);
    assert.equal(doc.folders.length, 2);
});

test("watchconfig: two folders aimed at the same bin are rejected when added", function () {
    var projectDir = path.resolve(path.join("C:", "Edits", "MyEdit"));
    var doc = watchconfig.emptyDoc();
    assert.equal(watchconfig.addFolder(doc, projectDir, path.join("C:", "one", "SFX")).ok, true);
    var clash = watchconfig.addFolder(doc, projectDir, path.join("D:", "two", "SFX"));
    assert.equal(clash.ok, false, "both default to a wrapper bin named SFX");
    assert.equal(clash.error, "That folder would fill the same bin as SFX");

    var renamed = watchconfig.addFolder(doc, projectDir, path.join("D:", "two", "SFX"),
        { target: { kind: "wrapper", binName: "SFX 2" } });
    assert.equal(renamed.ok, true, renamed.error);

    var rootA = watchconfig.addFolder(doc, projectDir, path.join("E:", "a"), { target: { kind: "root" } });
    assert.equal(rootA.ok, true);
    var rootB = watchconfig.addFolder(doc, projectDir, path.join("E:", "b"), { target: { kind: "root" } });
    assert.equal(rootB.ok, false, "two folders cannot both own the project root");
});

test("watchconfig: an added folder gets a stable id and the default settings", function () {
    var projectDir = path.resolve(path.join("C:", "Edits", "MyEdit"));
    var doc = watchconfig.emptyDoc();
    var added = watchconfig.addFolder(doc, projectDir, path.join(projectDir, "media", "SFX"));
    assert.equal(added.ok, true);
    assert.match(added.folder.id, /^f-[0-9a-f]{6}$/);
    assert.equal(added.folder.path, "media/SFX");
    assert.equal(added.folder.pathMode, "relative");
    assert.deepEqual(added.folder.target, { kind: "wrapper", binName: "SFX" });
    assert.equal(added.folder.subfolders, "nest");
    assert.equal(added.folder.enabled, true);
    assert.equal(added.folder.revision, 1);
    assert.deepEqual(watchconfig.validate(doc), []);
});

test("watchconfig: a sidecar that already holds an overlap pauses both folders", function () {
    var projectDir = path.resolve(path.join("C:", "Edits", "MyEdit"));
    var doc = watchconfig.emptyDoc();
    doc.folders.push(folder({ id: "f-000001", path: "C:/ads", pathMode: "absolute", target: { kind: "root" }, looseFilesBin: "ads" }));
    doc.folders.push(folder({ id: "f-000002", path: "C:/ads/b-rolls", pathMode: "absolute" }));
    doc.folders.push(folder({ id: "f-000003", path: "D:/music", pathMode: "absolute", target: { kind: "wrapper", binName: "Music" } }));

    var resolved = watchconfig.resolve(doc, projectDir);
    assert.equal(resolved.length, 3);
    assert.equal(resolved[0].paused, true);
    assert.equal(resolved[1].paused, true);
    assert.match(resolved[0].pauseReason, /overlap/i);
    assert.equal(resolved[2].paused, false, "an unrelated folder carries on");
    assert.equal(resolved[2].root, path.resolve("D:/music"));
});

test("watchconfig: a folder's own file types replace the global list, null keeps it", function () {
    var projectDir = path.resolve(path.join("C:", "Edits", "MyEdit"));
    var doc = watchconfig.emptyDoc();
    doc.folders.push(folder({ id: "f-000001", path: "D:/a", pathMode: "absolute", allowedExtensions: [".WAV", "mp3"] }));
    doc.folders.push(folder({ id: "f-000002", path: "D:/b", pathMode: "absolute", target: { kind: "wrapper", binName: "B" } }));
    var resolved = watchconfig.resolve(doc, projectDir, { mediaExtensions: [".mp4", ".wav"] });
    assert.deepEqual(resolved[0].rules.mediaExtensions, [".wav", ".mp3"]);
    assert.deepEqual(resolved[1].rules.mediaExtensions, [".mp4", ".wav"]);
});

/* ---------- migration (D20): the projects that already live inside ads/ ---------- */

test("migration: a saved project inside ads/ with no sidecar gets one, with exactly today's setup", function () {
    var ads = tmpDir("binsync-ads-");
    try {
        var project = path.join(ads, "projects", "B2A4", "B2A4_26.prproj");
        fs.mkdirSync(path.dirname(project), { recursive: true });

        var result = watchconfig.migrateIfNeeded(project, ads);
        assert.equal(result.created, true, result.reason);
        assert.equal(result.file, path.join(path.dirname(project), "B2A4_26.binsync.json"));

        var written = JSON.parse(fs.readFileSync(result.file, "utf8"));
        assert.equal(written.binsync, 1);
        assert.equal(written.autoStart, true);
        assert.equal(written.folders.length, 1);
        var f = written.folders[0];
        assert.match(f.id, /^f-[0-9a-f]{6}$/);
        assert.equal(f.path, ads.split(path.sep).join("/"), "stored absolute: ads/ is an ancestor of the project");
        assert.equal(f.pathMode, "absolute");
        assert.equal(f.enabled, true);
        assert.deepEqual(f.target, { kind: "root" });
        assert.equal(f.looseFilesBin, "ads");
        assert.equal(f.subfolders, "nest");
        assert.equal(f.label, null);
        assert.equal(f.imageSequences, false);
        assert.equal(f.allowedExtensions, null);
        assert.deepEqual(f.ignoreFolders, []);
        assert.equal(f.revision, 1);
        assert.deepEqual(watchconfig.validate(written), []);
        assert.equal(watchconfig.resolve(written, path.dirname(project))[0].root, path.resolve(ads));
    } finally { rm(ads); }
});

test("migration: an existing sidecar is never touched", function () {
    var ads = tmpDir("binsync-ads-");
    try {
        var project = path.join(ads, "MyEdit.prproj");
        var file = watchconfig.sidecarPath(project);
        fs.writeFileSync(file, "{\"binsync\":1,\"folders\":[]}");
        var result = watchconfig.migrateIfNeeded(project, ads);
        assert.equal(result.created, false);
        assert.equal(fs.readFileSync(file, "utf8"), "{\"binsync\":1,\"folders\":[]}");

        /* Not even a corrupt one: that is the user's file to look at. */
        fs.writeFileSync(file, "{ broken");
        assert.equal(watchconfig.migrateIfNeeded(project, ads).created, false);
        assert.equal(fs.readFileSync(file, "utf8"), "{ broken");

        /* And once the broken one has been moved aside, the defaults do not quietly replace it. */
        assert.equal(watchconfig.read(project).status, "corrupt");
        var again = watchconfig.migrateIfNeeded(project, ads);
        assert.equal(again.created, false);
        assert.match(again.reason, /moved aside/);
        assert.equal(fs.existsSync(file), false);
    } finally { rm(ads); }
});

test("migration: a project outside ads/, or unsaved, gets nothing", function () {
    var ads = tmpDir("binsync-ads-");
    var elsewhere = tmpDir("binsync-elsewhere-");
    try {
        var outside = path.join(elsewhere, "Other.prproj");
        assert.equal(watchconfig.migrateIfNeeded(outside, ads).created, false);
        assert.deepEqual(fs.readdirSync(elsewhere), []);

        /* ads-old is not ads. */
        var sibling = ads + "-old";
        fs.mkdirSync(sibling);
        try {
            assert.equal(watchconfig.migrateIfNeeded(path.join(sibling, "X.prproj"), ads).created, false);
            assert.deepEqual(fs.readdirSync(sibling), []);
        } finally { rm(sibling); }

        assert.equal(watchconfig.migrateIfNeeded("", ads).created, false);
        assert.equal(watchconfig.migrateIfNeeded(null, ads).created, false);
        assert.deepEqual(fs.readdirSync(ads), []);
    } finally { rm(ads); rm(elsewhere); }
});

test("watchconfig: an ignore rule that is not a usable regex is refused before anything scans with it", function () {
    var good = watchconfig.emptyDoc();
    good.folders.push(folder({ ignoreFolders: ["/^_ame$/", "untitled folder", "/"] }));
    assert.deepEqual(watchconfig.validate(good), [], "a lone slash is a plain name, not a regex");

    var broken = watchconfig.emptyDoc();
    broken.folders.push(folder({ ignoreFolders: ["/([a-z/"] }));
    assert.match(watchconfig.validate(broken).join(" "), /ignoreFolders.*not a valid pattern/);

    var huge = watchconfig.emptyDoc();
    huge.folders.push(folder({ ignoreFolders: ["/" + new Array(202).join("a") + "/"] }));
    assert.match(watchconfig.validate(huge).join(" "), /ignoreFolders.*200 characters/);

    var doc = watchconfig.emptyDoc();
    var added = watchconfig.addFolder(doc, "C:\Edits", "C:\Edits\media\SFX", { ignoreFolders: ["/([/"] });
    assert.equal(added.ok, false, "and addFolder refuses it too");
    assert.equal(doc.folders.length, 0);
});

test("watchconfig: resolve hands the scanner each folder's own subfolder mode and ignore rules", function () {
    var doc = watchconfig.emptyDoc();
    doc.folders.push(folder({ subfolders: "ignore", ignoreFolders: ["skip"] }));
    var resolved = watchconfig.resolve(doc, "C:\Edits");
    assert.equal(resolved[0].rules.subfolders, "ignore");
    assert.deepEqual(resolved[0].rules.ignoreFolders, ["skip"]);
});

/* ---------- step 6: editing a folder from the panel ---------- */

test("watchconfig: updateFolder changes one folder and bumps the revision only for placement", function () {
    var doc = watchconfig.emptyDoc();
    doc.folders.push(folder());
    var labelled = watchconfig.updateFolder(doc, "f-aaaaaa", { label: 3 });
    assert.equal(labelled.ok, true, labelled.error);
    assert.equal(doc.folders[0].label, 3);
    assert.equal(doc.folders[0].revision, 1, "a colour is not a placement change");

    var flat = watchconfig.updateFolder(doc, "f-aaaaaa", { subfolders: "flatten" });
    assert.equal(flat.ok, true, flat.error);
    assert.equal(doc.folders[0].subfolders, "flatten");
    assert.equal(doc.folders[0].revision, 2, "subfolder mode moves items: new revision");

    var target = watchconfig.updateFolder(doc, "f-aaaaaa", { target: { kind: "bin", binPath: "Footage/Day 1" } });
    assert.equal(target.ok, true, target.error);
    assert.equal(doc.folders[0].revision, 3);

    var same = watchconfig.updateFolder(doc, "f-aaaaaa", { subfolders: "flatten" });
    assert.equal(same.ok, true);
    assert.equal(doc.folders[0].revision, 3, "setting the same value again is not a change");
});

test("watchconfig: updateFolder refuses a bad value or a shared target, and leaves the doc as it was", function () {
    var doc = watchconfig.emptyDoc();
    doc.folders.push(folder());
    doc.folders.push(folder({ id: "f-bbbbbb", path: "media/Music", target: { kind: "wrapper", binName: "Music" } }));
    var before = JSON.stringify(doc);

    var bad = watchconfig.updateFolder(doc, "f-aaaaaa", { label: 99 });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /label/);

    var clash = watchconfig.updateFolder(doc, "f-aaaaaa", { target: { kind: "wrapper", binName: "Music" } });
    assert.equal(clash.ok, false);
    assert.match(clash.error, /same bin/);

    var missing = watchconfig.updateFolder(doc, "f-nope00", { label: 1 });
    assert.equal(missing.ok, false);

    var regex = watchconfig.updateFolder(doc, "f-aaaaaa", { ignoreFolders: ["/([/"] });
    assert.equal(regex.ok, false, "an invalid pattern is refused when it is saved");

    var id = watchconfig.updateFolder(doc, "f-aaaaaa", { id: "f-cccccc", path: "elsewhere" });
    assert.equal(id.ok, false, "id and path are not editable fields");

    assert.equal(JSON.stringify(doc), before, "nothing changed");
});

test("watchconfig: removeFolder drops exactly that folder", function () {
    var doc = watchconfig.emptyDoc();
    doc.folders.push(folder());
    doc.folders.push(folder({ id: "f-bbbbbb", path: "media/Music", target: { kind: "wrapper", binName: "Music" } }));
    var removed = watchconfig.removeFolder(doc, "f-aaaaaa");
    assert.equal(removed.ok, true);
    assert.equal(removed.folder.id, "f-aaaaaa");
    assert.deepEqual(doc.folders.map(function (f) { return f.id; }), ["f-bbbbbb"]);
    assert.equal(watchconfig.removeFolder(doc, "f-aaaaaa").ok, false, "a second remove finds nothing");
});

/* Simple redesign phase 6. Rewrites "a folder paused because its bin was deleted says so in plain
   words": a deleted bin skips its folder now (D13); a sidecar from before, with pausedReason
   "bin-deleted", reads as a folder that is switched off (skipped), and Turn back on switches it on. */
test("watchconfig: skipped folders come from home.skipped and a folder's own skipped; an old bin-deleted pause is just switched off", function () {
    var doc = watchconfig.emptyDoc();
    doc.home = { enabled: true, skipped: ["0 - Export"] };
    doc.folders.push(folder({ skipped: ["Hits"] }));
    doc.folders.push(folder({ id: "f-bbbbbb", path: "media/Music", target: { kind: "wrapper", binName: "Music" },
                              enabled: false, pausedReason: "bin-deleted" }));
    assert.deepEqual(watchconfig.validate(doc), []);
    var list = watchconfig.foldersFor(doc, "C:\\Edits\\Ad\\Ad.prproj", null);
    assert.deepEqual(list.map(function (r) { return r.id + ":" + r.rules.skipped.join(","); }),
                     ["home:0 - Export", "f-aaaaaa:Hits", "f-bbbbbb:"]);
    assert.equal(list[2].paused, true);
    assert.equal(list[2].pauseReason, "paused");

    doc.folders[0].skipped = "Hits";
    assert.match(watchconfig.validate(doc).join("; "), /skipped must be a list of folder paths/);
});

/* ---------- the home folder (simple redesign phase 2, D2, D7, ADR 0009) ---------- */

test("watchconfig: no sidecar means the home folder, as a root target with nested subfolders", function () {
    var project = "C:\\Ads\\Dog\\1 - Project Files\\Dog.prproj";
    var list = watchconfig.foldersFor(null, project, { mediaExtensions: [".mp4"] });
    assert.equal(list.length, 1);
    var home = list[0];
    assert.equal(home.id, "home");
    assert.equal(home.root, "C:\\Ads\\Dog");
    assert.equal(home.paused, false);
    assert.equal(home.isHome, true);
    assert.deepEqual(home.folder.target, { kind: "root" });
    assert.equal(home.folder.subfolders, "nest");
    assert.equal(home.folder.looseFilesBin, null);
    assert.equal(home.folder.binForEveryFolder, true);
    assert.deepEqual(home.rules.mediaExtensions, [".mp4"]);
});

test("watchconfig: a sidecar with home switched off has no running home folder", function () {
    var doc = watchconfig.emptyDoc();
    doc.home = { enabled: false };
    assert.deepEqual(watchconfig.validate(doc), []);
    var list = watchconfig.foldersFor(doc, "C:\\Ads\\Dog\\Dog.prproj", {});
    assert.equal(list.length, 1, "the home folder is still listed, switched off");
    assert.equal(list[0].id, "home");
    assert.equal(list[0].paused, true);
    assert.equal(list[0].enabled, false);
});

test("watchconfig: an old hand-made sidecar keeps its folders exactly, with no home folder", function () {
    /* The shape of the owner's old hand-made sidecar (made by the old ads/ migration), written here: never read from disk. */
    var doc = {
        binsync: 1, autoStart: true,
        folders: [{
            id: "f-3c9a1e", path: "C:/Users/someone/ads", pathMode: "absolute", enabled: true,
            target: { kind: "root" }, subfolders: "nest", looseFilesBin: "ads", label: null,
            imageSequences: false, allowedExtensions: null, ignoreFolders: [], revision: 1
        }]
    };
    var project = "C:\\Users\\someone\\ads\\projects\\Old\\Old_26.prproj";
    var list = watchconfig.foldersFor(doc, project, {});
    assert.deepEqual(list.map(function (r) { return r.id; }), ["f-3c9a1e"]);
    assert.deepEqual(list, watchconfig.resolve(doc, path.dirname(project), {}));
});
