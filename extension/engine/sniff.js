/*
 * sniff.js - what is this file, really?
 *
 * Premiere chooses an importer from the file's EXTENSION. Hand it WebP data in a file called
 * `hoodie.jpg` and the JPEG importer fails, quietly: `importFiles` returns, no item appears, and
 * nothing says why. That happened twice on the first real run (`statics/hoodie.jpg` is WebP,
 * `statics/wallet.png` is JPEG), and the honest fix is not to retry - it is to name the problem
 * before Premiere is asked to do something impossible.
 *
 * Three rules keep this quiet and useful:
 *
 *   1. Only confident signatures are used.
 *   2. A file with a media name whose bytes match NOTHING known (junk, an empty file, an error page
 *      saved as .mp4) is reported as broken and never handed to Premiere: Premiere shows a modal
 *      "File Import Failure" box for it despite suppressUI, and the cycle waits on a click
 *      (2026-11-26). So the signatures below cover the known ways a valid file of each type opens;
 *      a rare valid file that opens some other way is listed as not imported, never lost. A file that could not be read at all (locked, gone) still gets no opinion.
 *   3. Otherwise only CONTRADICTIONS are reported. `mov`, `mp4` and `m4a` are all the same container, an
 *      Illustrator file is usually a PDF underneath, and an SVG may or may not carry an XML
 *      declaration. Those are agreements, not findings.
 *
 * Reading is cached in memory, keyed by path + size + mtime, so a steady tree costs nothing per
 * scan and a changed file is looked at again.
 */
"use strict";

var fs = require("fs");
var path = require("path");

var HEAD_BYTES = 16;

function startsWith(buffer, bytes, offset) {
    var at = offset || 0;
    if (buffer.length < at + bytes.length) { return false; }
    for (var i = 0; i < bytes.length; i++) {
        if (buffer[at + i] !== bytes[i]) { return false; }
    }
    return true;
}

function ascii(buffer, offset, length) {
    if (buffer.length < offset + length) { return ""; }
    return buffer.toString("latin1", offset, offset + length);
}

/* The families a signature can land in. Deliberately coarse: containers are grouped. */
var SIGNATURES = [
    { format: "webp", match: function (b) { return ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP"; } },
    /* RF64 and BW64: the same wav, over 4 GB. */
    { format: "wav", match: function (b) { return /^(RIFF|RF64|BW64)$/.test(ascii(b, 0, 4)) && ascii(b, 8, 4) === "WAVE"; } },
    { format: "avi", match: function (b) { return ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "AVI "; } },
    { format: "jpeg", match: function (b) { return startsWith(b, [0xff, 0xd8, 0xff]); } },
    { format: "png", match: function (b) { return startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); } },
    { format: "gif", match: function (b) { return ascii(b, 0, 6) === "GIF87a" || ascii(b, 0, 6) === "GIF89a"; } },
    { format: "bmp", match: function (b) { return ascii(b, 0, 2) === "BM"; } },
    /* "+" in place of "*" is BigTIFF. */
    { format: "tiff", match: function (b) { return /^(II[*+]\u0000|MM\u0000[*+])$/.test(ascii(b, 0, 4)); } },
    { format: "psd", match: function (b) { return ascii(b, 0, 4) === "8BPS"; } },
    /* EBML: Matroska and WebM share it; the extension decides which one it is, not the header. */
    { format: "matroska", match: function (b) { return startsWith(b, [0x1a, 0x45, 0xdf, 0xa3]); } },
    /* ISO base media file format: mp4, m4v, m4a and QuickTime .mov are all this. Older QuickTime
       files may open with any of these boxes before ftyp or moov. */
    { format: "isobmff", match: function (b) { return /^(ftyp|moov|mdat|free|skip|wide|pnot|uuid)$/.test(ascii(b, 4, 4)); } },
    { format: "mp3", match: function (b) { return ascii(b, 0, 3) === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0); } },
    { format: "flac", match: function (b) { return ascii(b, 0, 4) === "fLaC"; } },
    { format: "aiff", match: function (b) { return ascii(b, 0, 4) === "FORM" && (ascii(b, 8, 4) === "AIFF" || ascii(b, 8, 4) === "AIFC"); } },
    { format: "pdf", match: function (b) { return ascii(b, 0, 4) === "%PDF"; } },
    { format: "postscript", match: function (b) { return ascii(b, 0, 4) === "%!PS"; } },
    { format: "svg", match: function (b) { return ascii(b, 0, 4) === "<svg" || ascii(b, 0, 5) === "<?xml"; } }
];

/* What each extension promises, and which signatures keep that promise. */
var EXTENSIONS = {
    ".jpg": { expects: "jpeg", accepts: ["jpeg"] },
    ".jpeg": { expects: "jpeg", accepts: ["jpeg"] },
    ".png": { expects: "png", accepts: ["png"] },
    ".gif": { expects: "gif", accepts: ["gif"] },
    ".webp": { expects: "webp", accepts: ["webp"] },
    ".bmp": { expects: "bmp", accepts: ["bmp"] },
    ".tif": { expects: "tiff", accepts: ["tiff"] },
    ".tiff": { expects: "tiff", accepts: ["tiff"] },
    ".psd": { expects: "psd", accepts: ["psd"] },
    ".mp4": { expects: "isobmff", accepts: ["isobmff"] },
    ".m4v": { expects: "isobmff", accepts: ["isobmff"] },
    ".m4a": { expects: "isobmff", accepts: ["isobmff", "mp3", "flac"] },
    ".mov": { expects: "isobmff", accepts: ["isobmff"] },
    ".webm": { expects: "matroska", accepts: ["matroska"] },
    ".mkv": { expects: "matroska", accepts: ["matroska"] },
    ".avi": { expects: "avi", accepts: ["avi"] },
    ".wav": { expects: "wav", accepts: ["wav"] },
    ".mp3": { expects: "mp3", accepts: ["mp3"] },
    ".flac": { expects: "flac", accepts: ["flac"] },
    ".aif": { expects: "aiff", accepts: ["aiff"] },
    ".aiff": { expects: "aiff", accepts: ["aiff"] },
    /* Illustrator writes a PDF or an EPS; a modern .ai is a PDF with an extra stream. */
    ".ai": { expects: "pdf", accepts: ["pdf", "postscript"] },
    ".svg": { expects: "svg", accepts: ["svg"] }
};

/* The extension to suggest when the content says otherwise. */
var CANONICAL = {
    jpeg: ".jpg", png: ".png", gif: ".gif", webp: ".webp", bmp: ".bmp", tiff: ".tif",
    psd: ".psd", matroska: ".mkv", isobmff: ".mp4", mp3: ".mp3", flac: ".flac",
    aiff: ".aif", wav: ".wav", avi: ".avi", pdf: ".pdf", svg: ".svg"
};

function detect(buffer) {
    if (!buffer || !buffer.length) { return null; }
    for (var i = 0; i < SIGNATURES.length; i++) {
        if (SIGNATURES[i].match(buffer)) { return SIGNATURES[i].format; }
    }
    return null;
}

/*
 * Does the name keep the promise the contents make?
 *   true  - the signature agrees with the extension
 *   false - it contradicts it, or (unreadable: true) matches nothing at all: Premiere cannot import it
 *   null  - nothing conclusive (the file could not be read, or an extension with no signature of its own)
 */
function checkExtension(fileName, buffer) {
    var entry = EXTENSIONS[path.extname(String(fileName).toLowerCase())];
    if (!entry) { return { ok: null, expects: null, detected: detect(buffer) }; }
    if (!buffer) { return { ok: null, expects: entry.expects, detected: null }; }
    var detected = detect(buffer);
    if (!detected) { return { ok: false, unreadable: true, expects: entry.expects, detected: null, suggestExtension: null }; }
    if (entry.accepts.indexOf(detected) !== -1) { return { ok: true, expects: entry.expects, detected: detected }; }
    return { ok: false, expects: entry.expects, detected: detected, suggestExtension: CANONICAL[detected] || null };
}

/* path + size + mtime -> what it is. A steady tree costs one lookup per file per session. */
var cache = {};

function sniff(root, rel, size, mtimeMs) {
    var key = rel + "|" + size + "|" + mtimeMs;
    if (Object.prototype.hasOwnProperty.call(cache, key)) { return cache[key]; }

    var buffer = null;
    try {
        var fd = fs.openSync(path.join(root, rel), "r");
        try {
            buffer = Buffer.alloc(HEAD_BYTES);
            var read = fs.readSync(fd, buffer, 0, HEAD_BYTES, 0);
            buffer = buffer.slice(0, read);
        } finally {
            fs.closeSync(fd);
        }
    } catch (e) {
        buffer = null;                                  /* gone, locked, unreadable: no opinion */
    }

    var result = checkExtension(rel, buffer);
    cache[key] = result;

    var keys = Object.keys(cache);
    if (keys.length > 4000) { cache = {}; }             /* bounded: never grows all session */
    return result;
}

function resetCache() { cache = {}; }

module.exports = {
    HEAD_BYTES: HEAD_BYTES,
    detect: detect,
    checkExtension: checkExtension,
    sniff: sniff,
    resetCache: resetCache,
    EXTENSIONS: EXTENSIONS,
    CANONICAL: CANONICAL
};
