/*
 * home - the home folder rule (simple redesign phase 2, D3, D6, ADR 0009, seam S2): which folder a
 * saved project mirrors with no setup, and when that folder is too broad to copy without asking.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");

var home = require("../extension/engine/home");

test("the home folder is the folder above a \"Project Files\" folder, else the project's own folder", function () {
    assert.equal(home.homeFolderFor("C:\\A\\1 - Project Files\\x.prproj"), "C:\\A");
    assert.equal(home.homeFolderFor("C:\\A\\x.prproj"), "C:\\A");
    assert.equal(home.homeFolderFor("C:\\A\\project files\\x.prproj"), "C:\\A");
    assert.equal(home.homeFolderFor("C:\\A\\Project Files Old\\x.prproj"), "C:\\A");
    assert.equal(home.homeFolderFor("C:\\x.prproj"), "C:\\");
});

test("a home folder is risky when it is a drive, a special folder, the user folder, or holds more than 500 media files", function () {
    var facts = {
        mediaCount: 3,
        homeDir: "C:\\Users\\ed",
        specialFolders: { Desktop: "C:\\Users\\ed\\Desktop", Documents: "C:\\Users\\ed\\Documents",
                          Downloads: "C:\\Users\\ed\\Downloads" }
    };
    function withCount(n) { return Object.assign({}, facts, { mediaCount: n }); }

    assert.equal(home.riskyReason("C:\\", facts), "drive");
    assert.equal(home.riskyReason("D:\\", facts), "drive");
    assert.equal(home.riskyReason("C:\\Users\\ed\\Desktop", facts), "Desktop");
    assert.equal(home.riskyReason("c:\\users\\ed\\desktop", facts), "Desktop");
    assert.equal(home.riskyReason("C:\\Users\\ed\\Documents", facts), "Documents");
    assert.equal(home.riskyReason("C:\\Users\\ed\\Downloads", facts), "Downloads");
    assert.equal(home.riskyReason("C:\\Users\\ed", facts), "user folder");
    assert.equal(home.riskyReason("C:\\Users\\ed\\AppData\\Local\\Temp\\ad", facts), "");
    assert.equal(home.riskyReason("C:\\Ads\\Dog Friendly", withCount(501)), "more than 500 files");
    assert.equal(home.riskyReason("C:\\Ads\\Dog Friendly", withCount(500)), "");
});
