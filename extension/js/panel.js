/*
 * panel.js - the CEP glue, and nothing else.
 *
 * Dependency-free on purpose: no CSInterface.js, no npm. The only CEP call this panel needs is
 * window.__adobe_cep__.evalScript; everything else is plain browser JS plus Node's fs.
 *
 * Two routes get the ExtendScript into the host, because the first one failed once already:
 *   1. <ScriptPath>./jsx/binsync.jsx</ScriptPath> in CSXS/manifest.xml - the host's own mechanism,
 *      no path handling involved (read when Premiere loads the extension).
 *   2. a Node fs read as a fallback. getSystemPath('extension') returns a file:// URL, not a path,
 *      so it must be converted before fs can use it - that mistake is why the fallback exists.
 *
 * The app itself (engine, timer, buttons) lives in panel-host.js, which waits for `whenReady`.
 */
(function () {
    "use strict";

    var cep = window.__adobe_cep__;
    var fs = null;
    var bridgeReady = false;
    var readyListeners = [];

    /* Safe to eval at any time: answers NOTREADY instead of throwing while the bridge is absent. */
    var READY_EXPR = '(typeof $._BSN_ !== "undefined") ? $._BSN_.ping() : "NOTREADY"';

    var logEl = document.getElementById("log");

    function stamp() {
        var d = new Date();
        function p(n) { return (n < 10 ? "0" : "") + n; }
        return p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
    }

    /*
     * The log file: every line the panel shows is also appended to
     * <logDir>\panel-YYYY-MM-DD.log, so a check done in Premiere leaves evidence that can be read
     * afterwards. panel-host.js says where (setLogDir) once it knows; lines logged before that are
     * held and written then, so the startup lines are never missing from the file.
     */
    var logDir = null;
    var heldLines = [];
    var logFileBroken = false;

    function fileStamp(d) {
        function p(n) { return (n < 10 ? "0" : "") + n; }
        return {
            day: d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()),
            time: p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds())
        };
    }

    function writeToFile(entry) {
        if (logFileBroken) { return; }
        try {
            var nodeFs = require("fs");
            var nodePath = require("path");
            var s = fileStamp(entry.at);
            nodeFs.appendFileSync(nodePath.join(logDir, "panel-" + s.day + ".log"),
                s.day + " " + s.time + " " + (entry.kind ? "[" + entry.kind + "] " : "") + entry.line + "\n", "utf8");
        } catch (e) {
            /* Never let the evidence channel break the panel - say so once, on screen only. */
            logFileBroken = true;
            show("Could not write the panel log file in " + logDir + ": " + e.message, "warn");
        }
    }

    function setLogDir(dir) {
        try { require("fs").mkdirSync(dir, { recursive: true }); } catch (e) { /* writeToFile reports it */ }
        logDir = dir;
        var held = heldLines;
        heldLines = [];
        held.forEach(writeToFile);
    }

    function show(line, kind) {
        if (!logEl) { return; }
        var div = document.createElement("div");
        div.className = "line" + (kind ? " " + kind : "");
        div.textContent = "[" + stamp() + "] " + line;
        logEl.appendChild(div);
        logEl.scrollTop = logEl.scrollHeight;
    }

    function log(line, kind) {
        show(line, kind);
        var entry = { at: new Date(), line: String(line), kind: kind || "" };
        if (logDir) { writeToFile(entry); }
        else if (heldLines.length < 1000) { heldLines.push(entry); }
    }

    /* Backslashes and quotes must survive the trip into an ExtendScript string literal. */
    function q(value) {
        return "'" + String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "'";
    }

    /* file:///C:/x/y  ->  C:/x/y   ·   file://server/share -> //server/share */
    function toFsPath(value) {
        if (!value) { return value; }
        var s = String(value);
        if (/^file:\/\//i.test(s)) {
            s = s.replace(/^file:\/\/(\/)?/i, "");
            try { s = decodeURIComponent(s); } catch (e) { /* keep as-is */ }
            if (!/^[a-zA-Z]:[\\\/]/.test(s) && s.indexOf("//") !== 0) { s = "//" + s; }
        }
        return s;
    }

    function systemPath(what) {
        try { return cep.getSystemPath(what); } catch (e) { return null; }
    }

    function evalScript(src, cb) {
        if (!cep || typeof cep.evalScript !== "function") {
            log("No CEP bridge - this file is open outside Premiere.", "bad");
            return;
        }
        cep.evalScript(src, function (result) {
            if (result === "EvalScript error.") { log("ExtendScript threw outside a guard.", "bad"); }
            if (cb) { cb(result); }
        });
    }

    /* Route 2: read the .jsx through Node and eval it into the host. */
    function loadJsxViaFs() {
        if (!fs) { return false; }
        var BS = String.fromCharCode(92);   /* a backslash, without any escaping games */
        var base = String(toFsPath(systemPath("extension")) || "")
            .replace(/[\\\/]+$/, "")
            .split(BS).join("/");
        if (!base) { return false; }
        var jsxPath = base + "/jsx/binsync.jsx";
        var source;
        try {
            source = fs.readFileSync(jsxPath, "utf8");
        } catch (e) {
            log("Fallback could not read " + jsxPath + " - " + e.message, "bad");
            return false;
        }
        log("Fallback: evaluated " + jsxPath, "good");
        evalScript(source, function () {});
        return true;
    }

    /* Poll until the host answers, then stop depending on which route worked. */
    var attempts = 0;
    function waitForBridge() {
        attempts++;
        evalScript(READY_EXPR, function (result) {
            if (result === "NOTREADY" || result === undefined || result === null) {
                if (attempts === 3) {
                    log("Host has not answered yet - trying the fs fallback.", "warn");
                    loadJsxViaFs();
                }
                if (attempts < 12) { setTimeout(waitForBridge, 300); return; }
                log("ExtendScript bridge never responded. Both ScriptPath and the fs fallback failed.", "bad");
                return;
            }
            bridgeReady = true;
            log("Bridge ready: " + result, "good");
            readyListeners.forEach(function (fn) {
                try { fn(); } catch (e) { log("Panel startup threw: " + e.message, "bad"); }
            });
            readyListeners = [];
        });
    }

    /* What the panel can see before Premiere is touched at all. */
    function selfCheck() {
        var bits = [];
        bits.push("cep=" + (cep ? "yes" : "NO"));
        bits.push("node=" + (fs ? "yes" : "NO"));
        var hostInfo = "?";
        try {
            var env = cep.getHostEnvironment();
            var shown = env.appVersion;
            try {
                var parsed = JSON.parse(env.appVersion);
                if (parsed && parsed.major !== undefined) { shown = parsed.major + "." + parsed.minor; }
            } catch (e) { /* appVersion is a plain string, or absent, in some CEP builds */ }
            /* appName is missing in this build, and "undefined undefined" as the first line of a
               log is worse than saying plainly that the version was not reported. */
            hostInfo = [env.appName, shown].filter(Boolean).join(" ") || "Premiere (version not reported)";
        } catch (e) { /* leave as "?" */ }
        bits.push("host=" + hostInfo);
        log("Panel: " + bits.join(" · "), (cep && fs) ? "good" : "bad");

        var raw = systemPath("extension");
        if (raw) {
            log("Extension path (host): " + raw);
            log("Extension path (fs): " + toFsPath(raw));
        }
    }

    window.addEventListener("DOMContentLoaded", function () {
        try { fs = require("fs"); } catch (e) { fs = null; }
        selfCheck();
        if (!fs) {
            log("Node.js unavailable - check the CEFCommandLine parameters in CSXS/manifest.xml.", "bad");
        }
        waitForBridge();
    });

    /* Used by panel-host.js, and handy from the CEP remote debugger. */
    window.__binsync = {
        evalScript: evalScript,
        log: log,
        setLogDir: setLogDir,
        /* Today's log file, for "Open log file". */
        logFile: function () { return require("path").join(logDir || "", "panel-" + fileStamp(new Date()).day + ".log"); },
        q: q,
        toFsPath: toFsPath,
        systemPath: systemPath,
        loadJsxViaFs: loadJsxViaFs,
        isReady: function () { return bridgeReady; },
        whenReady: function (fn) {
            if (bridgeReady) { fn(); } else { readyListeners.push(fn); }
        }
    };
})();
