/*
 * sequences.js - numbered stills grouped into runs, for folders with imageSequences on (D14).
 *
 * A run is at least `minFrames` still images in the same folder that share a prefix and an extension,
 * with the frame number in the trailing digits of the name (3 or more: cleanup_000.png is a frame,
 * sframe_00.png is not). Gaps in the numbering are allowed - Premiere decides what it reads. Only
 * still formats count: three numbered .mp4 files are three clips, not a sequence.
 *
 * A run is READY once nothing about it (which frames, their sizes and times) has changed for the
 * quiet window. Until then its frames are invisible to the normal import path, so a render that is
 * still writing never turns into hundreds of single stills.
 *
 * Runs are keyed by folder + prefix + extension, not by the first frame, so a frame added in front
 * of the run is still the same run. Pure: no clock, no disk.
 */
"use strict";

var crypto = require("crypto");

var STILL_EXTENSIONS = [".png", ".jpg", ".jpeg", ".tif", ".tiff", ".psd"];

/* prefix (ending in a non-digit, or empty), the frame number, the extension */
var FRAME = /^(.*\D)?(\d{3,})(\.[A-Za-z0-9]+)$/;

function split(rel) {
    var slash = rel.lastIndexOf("/");
    return { dir: slash < 0 ? "" : rel.slice(0, slash), name: slash < 0 ? rel : rel.slice(slash + 1) };
}

/**
 * @param {object} files     snapshot.files: { rel: { size, mtimeMs } }
 * @param {object} options   { minFrames }
 * @returns {{ runs: Array, members: Object }}  members: rel -> run key, for every frame of every run
 */
function detect(files, options) {
    var minFrames = (options && options.minFrames) || 3;
    var groups = {};

    Object.keys(files || {}).forEach(function (rel) {
        var parts = split(rel);
        var match = FRAME.exec(parts.name);
        if (!match) { return; }
        var ext = match[3].toLowerCase();
        if (STILL_EXTENSIONS.indexOf(ext) < 0) { return; }
        var prefix = match[1] || "";
        var key = parts.dir + "/" + prefix + "#" + ext;
        if (!groups[key]) { groups[key] = { key: key, dir: parts.dir, prefix: prefix, ext: ext, frames: [] }; }
        groups[key].frames.push({ rel: rel, n: parseInt(match[2], 10), digits: match[2], extText: match[3] });
    });

    var runs = [];
    var members = {};
    Object.keys(groups).sort().forEach(function (key) {
        var g = groups[key];
        if (g.frames.length < minFrames) { return; }
        g.frames.sort(function (a, b) { return a.n - b.n || (a.rel < b.rel ? -1 : 1); });
        var first = g.frames[0];
        var last = g.frames[g.frames.length - 1];
        var run = {
            key: key,
            dir: g.dir,
            prefix: g.prefix,
            ext: g.ext,
            frames: g.frames.map(function (f) { return f.rel; }),
            firstRel: first.rel,
            lastRel: last.rel,
            count: g.frames.length,
            name: (g.dir ? g.dir + "/" : "") + g.prefix + "[" + first.digits + "-" + last.digits + "]" + first.extText
        };
        run.frames.forEach(function (rel) { members[rel] = key; });
        runs.push(run);
    });
    return { runs: runs, members: members };
}

/* Which frames, and their sizes and times, as one short string. */
function signatureOf(run, files) {
    var text = run.frames.map(function (rel) {
        var f = files[rel] || {};
        return rel + ":" + f.size + ":" + f.mtimeMs;
    }).join("\n");
    return crypto.createHash("sha1").update(text, "utf8").digest("hex").slice(0, 16);
}

/**
 * The run's memory entry after this scan: the quiet clock restarts whenever the signature changes.
 * importedFrames (how many frames the project's clip was made from) is carried over untouched.
 */
function track(run, files, previous, now) {
    var signature = signatureOf(run, files);
    var prev = previous || null;
    var same = prev && prev.signature === signature;
    return {
        firstRel: prev && prev.importedFrames ? prev.firstRel : run.firstRel,
        frames: run.count,
        signature: signature,
        quietSince: same ? prev.quietSince : now,
        importedFrames: prev && prev.importedFrames ? prev.importedFrames : 0
    };
}

function isReady(entry, now, quietMs) {
    return !!entry && (now - entry.quietSince) >= (quietMs || 0);
}

module.exports = {
    STILL_EXTENSIONS: STILL_EXTENSIONS,
    detect: detect,
    track: track,
    isReady: isReady,
    signatureOf: signatureOf
};
