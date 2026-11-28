/*
 * path-resolution.test.js - proves the fs fallback in extension/js/panel.js works against the
 * exact file:// URL this machine's CEP host returns.
 *
 * Script-style on purpose (it predates the node:test suites): it reads the shipped panel.js,
 * extracts the real functions and runs them with stubbed CEP calls, so it cannot drift from the
 * code that runs.
 *
 *   node test/path-resolution.test.js
 */
"use strict";

var fs = require("fs");
var path = require("path");

var PANEL = path.join(__dirname, "..", "extension", "js", "panel.js");
var SOURCE = fs.readFileSync(PANEL, "utf8");

/* The shape of URL getSystemPath('extension') returned in a live session (user name replaced). */
var REAL_URL = "file:///C:/Users/editor/AppData/Roaming/Adobe/CEP/extensions/com.rishabh.binsync";
/* The same kind of URL, pointing at this repo's extension folder, so the file checks run on any PC. */
var EXT_URL = "file:///" + path.join(__dirname, "..", "extension").split(path.sep).join("/").replace(/^\//, "");

function extract(name) {
    var at = SOURCE.indexOf("function " + name);
    if (at < 0) { throw new Error("panel.js no longer defines " + name); }
    var open = SOURCE.indexOf("{", at);
    var depth = 0;
    for (var i = open; i < SOURCE.length; i++) {
        var ch = SOURCE[i];
        if (ch === "{") { depth++; }
        else if (ch === "}") {
            depth--;
            if (depth === 0) { return SOURCE.slice(at, i + 1); }
        }
    }
    throw new Error("unbalanced braces after " + name);
}

var failures = 0;
function check(label, condition, detail) {
    if (condition) {
        console.log("  ok    " + label);
    } else {
        failures++;
        console.log("  FAIL  " + label + (detail ? "  ->  " + detail : ""));
    }
}

/* ---- toFsPath, exercised through the real source ---- */
var toFsPath = new Function(extract("toFsPath") + "\nreturn toFsPath;")();

console.log("toFsPath");
check("windows file URL", toFsPath(REAL_URL) === "C:/Users/editor/AppData/Roaming/Adobe/CEP/extensions/com.rishabh.binsync", toFsPath(REAL_URL));
check("file://C:/ form", toFsPath("file://C:/a/b") === "C:/a/b", toFsPath("file://C:/a/b"));
check("UNC form", toFsPath("file://server/share/x") === "//server/share/x", toFsPath("file://server/share/x"));
check("plain path untouched", toFsPath("C:/plain/x") === "C:/plain/x", toFsPath("C:/plain/x"));
check("percent-encoding decoded", toFsPath("file:///C:/a%20b") === "C:/a b", toFsPath("file:///C:/a%20b"));

/* ---- loadJsxViaFs, exercised through the real source ---- */
console.log("loadJsxViaFs");
var logs = [];
var evalCalls = 0;
var evalPayload = "";
var stubs = {
    fs: fs,
    log: function (line, kind) { logs.push({ line: line, kind: kind }); },
    evalScript: function (src) { evalCalls++; evalPayload = src; },
    systemPath: function () { return EXT_URL; }
};

var runner = new Function(
    "fs", "log", "evalScript", "systemPath",
    extract("toFsPath") + "\n" + extract("loadJsxViaFs") + "\nreturn loadJsxViaFs();"
);
var result = runner(stubs.fs, stubs.log, stubs.evalScript, stubs.systemPath);

check("returns true", result === true);
check("evaluated exactly once", evalCalls === 1, "evalCalls=" + evalCalls);
check("payload is the real .jsx", evalPayload.indexOf("$._BSN_") > 0, "payload length " + evalPayload.length);
check("logged the resolved path", logs.some(function (l) { return l.line.indexOf("/jsx/binsync.jsx") > 0; }),
      JSON.stringify(logs));

/* ---- the file the fallback points at really is on disk ---- */
console.log("the pointed-at file");
var resolved = toFsPath(EXT_URL).replace(/[\\\/]+$/, "") + "/jsx/binsync.jsx";
check("exists on disk", fs.existsSync(resolved), resolved);
check("ascii-only source (ExtendScript-era safety)",
      fs.readFileSync(resolved).every(function (b) { return b < 128; }));
check("the spike's own script is still on disk as the record of the platform spike",
      fs.existsSync(toFsPath(EXT_URL).replace(/[\\\/]+$/, "") + "/jsx/spike.jsx"));

console.log("");
if (failures === 0) {
    console.log("all checks passed");
    process.exit(0);
}
console.log(failures + " check(s) failed");
process.exit(1);
