/*
 * colours.js - the kind of media a file is, and the colour each kind gets (simple redesign D17, D18).
 *
 * A colour is one of Premiere's 16 label indexes (0 Violet ... 15 Yellow). The type colours are set
 * in Settings and are the same on every project on this PC; these are the "Familiar" defaults.
 */
"use strict";

var path = require("path");

var KINDS = {
    video: [".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi", ".mxf", ".wmv"],
    audio: [".wav", ".mp3", ".m4a", ".aac", ".aif", ".aiff", ".flac"],
    image: [".png", ".jpg", ".jpeg", ".gif", ".webp", ".tif", ".tiff"],
    graphic: [".psd", ".ai"]
};

/* Premiere's 16 colour labels, by index (docs/design/screens.md, "The colour labels"). */
var NAMES = ["Violet", "Iris", "Caribbean", "Lavender", "Cerulean", "Forest", "Rose", "Mango",
             "Purple", "Blue", "Teal", "Magenta", "Tan", "Green", "Brown", "Yellow"];

/* An image sequence is not a file type: it is a clip made from numbered stills ("sequence"). */
var DEFAULT_TYPE_COLOURS = { video: 1, audio: 2, image: 6, graphic: 15, sequence: 1 };

function kindOf(rel) {
    var ext = path.extname(String(rel)).toLowerCase();
    var found = null;
    Object.keys(KINDS).forEach(function (kind) { if (KINDS[kind].indexOf(ext) !== -1) { found = kind; } });
    return found;
}

module.exports = {
    kindOf: kindOf,
    NAMES: NAMES,
    DEFAULT_TYPE_COLOURS: DEFAULT_TYPE_COLOURS
};
