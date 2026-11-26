/*
 * sniff - what a file really is, versus what its name says.
 *
 * This exists because of a real failure: `statics/hoodie.jpg` holds WebP data and
 * `statics/wallet.png` holds JPEG data. Premiere picks an importer from the extension, so both
 * imported nothing at all, and the only clue was "imported but no project item points at that path".
 *
 * The vectors below are the real headers from those two files, plus the formats this folder actually
 * holds. The rule under test is as much about staying QUIET as about noticing: a false complaint
 * would stop a file being mirrored, which is worse than the problem it reports.
 */
"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");

var sniff = require("../extension/engine/sniff");
var fixture = require("./helpers/fixture");

/* The real first bytes, taken from the files that failed. */
var WEBP = Buffer.concat([
    Buffer.from("RIFF"), Buffer.from([0xb6, 0x1b, 0x00, 0x00]),
    Buffer.from("WEBP"), Buffer.from("VP8L")
]);
var JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

var PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from([0, 0, 0, 13])]);
var GIF = Buffer.from("GIF89a\u0001\u0000\u0001\u0000", "latin1");
var TIFF = Buffer.from("II*\u0000\u0010\u0000\u0000\u0000", "latin1");
var BMP = Buffer.from("BM\u0036\u0000\u0000\u0000\u0000\u0000", "latin1");
var PSD = Buffer.from("8BPS\u0000\u0001\u0000\u0000\u0000\u0000\u0000\u0000", "latin1");
var MP4 = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x20]), Buffer.from("ftypisom")]);
var MOV = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x14]), Buffer.from("ftypqt  ")]);
var MKV = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x23]);
var WAV = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x24, 0x08, 0x00, 0x00]), Buffer.from("WAVEfmt ")]);
var AVI = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x24, 0x08, 0x00, 0x00]), Buffer.from("AVI LIST")]);
var MP3 = Buffer.concat([Buffer.from("ID3"), Buffer.from([0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x0f])]);
var FLAC = Buffer.from("fLaC\u0000\u0000\u0000\u0022", "latin1");
var AIFF = Buffer.concat([Buffer.from("FORM"), Buffer.from([0x00, 0x00, 0x08, 0x00]), Buffer.from("AIFF")]);
var PDF = Buffer.from("%PDF-1.7\n%\u00e2\u00e3\u00cf\u00d3", "latin1");
var POSTSCRIPT = Buffer.from("%!PS-Adobe-3.0 ", "latin1");
var SVG = Buffer.from("<svg xmlns=\"http://www.w3.org/2000/svg\"", "latin1");
var XML = Buffer.from("<?xml version=\"1.0\"?><svg ", "latin1");
var TEXT = Buffer.from("just some text, no signature at all", "latin1");

test("sniff: the two files that failed in Premiere are reported as contradictions", function () {
    var hoodie = sniff.checkExtension("statics/hoodie.jpg", WEBP);
    assert.equal(hoodie.ok, false);
    assert.equal(hoodie.detected, "webp");
    assert.equal(hoodie.suggestExtension, ".webp", "and it says what to rename it to");

    var wallet = sniff.checkExtension("statics/wallet.png", JPEG);
    assert.equal(wallet.ok, false);
    assert.equal(wallet.detected, "jpeg");
    assert.equal(wallet.suggestExtension, ".jpg");
});

test("sniff: every format this folder holds is recognised, and a matching name is not a finding", function () {
    var cases = [
        ["a.png", PNG, "png"], ["a.jpg", JPEG, "jpeg"], ["a.jpeg", JPEG, "jpeg"],
        ["a.gif", GIF, "gif"], ["a.webp", WEBP, "webp"], ["a.tif", TIFF, "tiff"],
        ["a.tiff", TIFF, "tiff"], ["a.bmp", BMP, "bmp"], ["a.psd", PSD, "psd"],
        ["a.mp4", MP4, "isobmff"], ["a.m4v", MP4, "isobmff"], ["a.mov", MOV, "isobmff"],
        ["a.webm", MKV, "matroska"], ["a.mkv", MKV, "matroska"],
        ["a.wav", WAV, "wav"], ["a.avi", AVI, "avi"], ["a.mp3", MP3, "mp3"],
        ["a.flac", FLAC, "flac"], ["a.aif", AIFF, "aiff"], ["a.aiff", AIFF, "aiff"]
    ];
    cases.forEach(function (row) {
        var check = sniff.checkExtension(row[0], row[1]);
        assert.equal(check.detected, row[2], row[0] + " should detect as " + row[2]);
        assert.equal(check.ok, true, row[0] + " should be accepted");
    });
});

test("sniff: agreements are not findings", function () {
    /* mp4, m4v, mov and m4a are one container; the header cannot tell them apart. */
    assert.equal(sniff.checkExtension("clip.mov", MP4).ok, true);
    assert.equal(sniff.checkExtension("clip.mp4", MOV).ok, true);
    /* An m4a may legitimately hold MP3 or FLAC data. */
    assert.equal(sniff.checkExtension("track.m4a", MP3).ok, true);
    assert.equal(sniff.checkExtension("track.m4a", FLAC).ok, true);
    /* Illustrator writes a PDF underneath; an SVG may or may not open with an XML declaration. */
    assert.equal(sniff.checkExtension("logo.ai", PDF).ok, true);
    assert.equal(sniff.checkExtension("logo.ai", POSTSCRIPT).ok, true);
    assert.equal(sniff.checkExtension("logo.svg", SVG).ok, true);
    assert.equal(sniff.checkExtension("logo.svg", XML).ok, true);
});

test("sniff: an unknown or unreadable file gets no opinion at all", function () {
    assert.equal(sniff.detect(TEXT), null);
    assert.equal(sniff.detect(Buffer.alloc(0)), null);
    assert.equal(sniff.checkExtension("notes.mp4", TEXT).ok, null, "unknown content is never a complaint");
    assert.equal(sniff.checkExtension("weird.xyz", PNG).ok, null, "an extension with no promise to keep");
    assert.equal(sniff.checkExtension("a.aac", TEXT).ok, null, "no signature for this extension");
});

test("sniff: the read is cached per path, size and mtime", function () {
    var root = fixture.makeTree({ "statics/pic.png": 40 });
    var file = path.join(root, "statics", "pic.png");
    try {
        sniff.resetCache();
        var first = sniff.sniff(root, "statics/pic.png", 40, 1000);
        assert.equal(first.ok, null, "size-filler content has no signature");

        /* Replace the contents without changing what the cache was told about the file. */
        fs.writeFileSync(file, JPEG);
        var cached = sniff.sniff(root, "statics/pic.png", 40, 1000);
        assert.deepEqual(cached, first, "same size and mtime means the cached answer is reused");

        /* A different mtime is a different file as far as the cache is concerned. */
        var fresh = sniff.sniff(root, "statics/pic.png", 40, 2000);
        assert.equal(fresh.detected, "jpeg");
        assert.equal(fresh.ok, false, "a .png holding JPEG data is a contradiction");
    } finally {
        sniff.resetCache();
        fixture.remove(root);
    }
});
