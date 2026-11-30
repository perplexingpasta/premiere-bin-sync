/*
 * panel.js - the booted panel for tests: the real panel files, loaded the way Premiere loads them,
 * with the mock Premiere, a DOM stub, a temp folder on disk and a temp memory folder (seam S1 of
 * docs/archive/ui-redesign-PLAN.md).
 *
 * Moved here from panel-contract.test.js so other test files can boot the panel too.
 */
"use strict";

var fs = require("fs");
var path = require("path");

var fake = require("./fake-premiere");
var fixture = require("./fixture");
var memory = require("../../extension/engine/memory");
var watchconfig = require("../../extension/engine/watchconfig");
var paths = require("../../extension/engine/paths");

var EXTENSION = path.join(__dirname, "..", "..", "extension");
var FILES = ["js/panel.js", "js/ui.js", "js/panel-host.js", "js/spike2.js"];

var VOID_TAGS = { meta: true, br: true, input: true, img: true, link: true, hr: true };
var ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'", "&rarr;": "→", "&larr;": "←",
                 "&mdash;": "—", "&middot;": "·", "&hellip;": "…", "&rsaquo;": "›", "&nbsp;": " " };

function decode(text) {
    return text.replace(/&[a-z#0-9]+;/g, function (e) { return ENTITIES[e] !== undefined ? ENTITIES[e] : e; });
}

/*
 * index.html's <body> as a tree of stub nodes: each element with its tag, its attributes, `hidden`
 * and `disabled`, and its text. So a test sees the labels and the nesting the user sees. Script and
 * style contents are skipped. Text is kept as text children, as in a browser, so clearing an element
 * (or setting its textContent) takes the markup's text away too.
 */
function parseBody(html, node) {
    var body = html.replace(/<!--[\s\S]*?-->/g, "")
        .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/g, "");
    var start = body.indexOf("<body");
    var end = body.lastIndexOf("</body>");
    body = body.slice(body.indexOf(">", start) + 1, end);

    var root = node("body");
    var stack = [root];
    var byId = {};
    var tag = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^\s=>\/]+(?:\s*=\s*"[^"]*")?)*)\s*\/?>/g;
    var last = 0;
    var match;
    function addText(text) {
        var clean = decode(text.replace(/\s+/g, " "));
        if (!clean.trim()) { return; }
        var text = node("#text");
        text.textContent = clean.trim();
        stack[stack.length - 1].appendChild(text);
    }
    while ((match = tag.exec(body)) !== null) {
        addText(body.slice(last, match.index));
        last = tag.lastIndex;
        var name = match[2].toLowerCase();
        if (match[1]) {
            for (var i = stack.length - 1; i > 0; i--) {
                if (String(stack[i].tagName).toLowerCase() === name) { stack.length = i; break; }
            }
            continue;
        }
        var element = node(name);
        var attr = /([^\s=]+)(?:\s*=\s*"([^"]*)")?/g;
        var a;
        while ((a = attr.exec(match[3])) !== null) {
            var value = a[2] === undefined ? "" : decode(a[2]);
            element.setAttribute(a[1], value);
            if (a[1] === "hidden") { element.hidden = true; }
            else if (a[1] === "disabled") { element.disabled = true; }
            else if (a[1] === "id") { element.id = value; byId[value] = element; }
            else if (a[1] === "class") { element.className = value; }
            else if (a[1] === "value") { element.value = value; }
        }
        stack[stack.length - 1].appendChild(element);
        if (!VOID_TAGS[name]) { stack.push(element); }
    }
    return byId;
}

/* As in a browser, `children` is an HTMLCollection: indexed, with a length, and no forEach or map
   (a panel script that calls them breaks in Premiere: phase 4's Premiere check, 2026-11-28). */
function collection(list) {
    var out = { length: list.length, item: function (i) { return list[i] || null; } };
    list.forEach(function (child, i) { out[i] = child; });
    return out;
}

/* A node's children as a plain array, for test code. */
function kidsOf(node) {
    var children = (node && node.children) || [];
    var out = [];
    for (var i = 0; i < children.length; i++) { out.push(children[i]); }
    return out;
}

function makeDom(extensionDir) {
    function node(tag) {
        var attributes = {};
        var own = "";
        var kids = [];
        var element = {
            /* Upper case, as a browser reports an HTML element's tag. */
            tagName: tag.charAt(0) === "#" ? tag : tag.toUpperCase(), className: "", hidden: false, disabled: false, value: "",
            firstChild: null, parentNode: null, onclick: null, onchange: null, style: {},
            scrollTop: 0, scrollHeight: 0,
            appendChild: function (child) {
                kids.push(child);
                element.firstChild = kids[0] || null;
                child.parentNode = element;
                return child;
            },
            removeChild: function (child) {
                var at = kids.indexOf(child);
                if (at >= 0) { kids.splice(at, 1); }
                element.firstChild = kids[0] || null;
                child.parentNode = null;
                return child;
            },
            setAttribute: function (name, value) { attributes[name] = String(value); },
            removeAttribute: function (name) { delete attributes[name]; },
            getAttribute: function (name) {
                return Object.prototype.hasOwnProperty.call(attributes, name) ? attributes[name] : null;
            },
            /* What the panel actually reads back: the text of everything inside. */
            text: function () {
                if (!kids.length) { return own; }
                return kids.map(function (child) {
                    return child.text ? child.text() : child.textContent;
                }).join(" ") + " " + own;
            }
        };
        /* As in a browser: reading gives all the text inside; writing replaces everything inside. */
        Object.defineProperty(element, "children", {
            enumerable: true, configurable: true,
            get: function () { return collection(kids); }
        });
        Object.defineProperty(element, "textContent", {
            enumerable: true, configurable: true,
            get: function () { return kids.length ? element.text() : own; },
            set: function (value) {
                kids.forEach(function (child) { child.parentNode = null; });
                kids.length = 0;
                element.firstChild = null;
                own = value === undefined || value === null ? "" : String(value);
            }
        });
        return element;
    }

    var byId = parseBody(fs.readFileSync(path.join(extensionDir || EXTENSION, "index.html"), "utf8"), node);
    /* A 3 s safety check keeps the tests quick. */

    return {
        byId: byId,
        document: {
            createElement: node,
            getElementById: function (id) { return byId[id] || null; }
        }
    };
}

/*
 * The panel talks to Premiere through cep.evalScript. Two kinds of script arrive: the .jsx source
 * itself (load it, like the host does) and expressions to evaluate (run them against the mock).
 */
function makeCep(context, extensionDir) {
    var cep = {
        loadedJsx: 0,
        getSystemPath: function (what) {
            return what === "extension" ? "file:///" + extensionDir.split(path.sep).join("/") : null;
        },
        getHostEnvironment: function () { return { appName: "PPRO", appVersion: "26.5.1" }; },
        evalScript: function (script, callback) {
            var text = String(script);
            /* An expression to evaluate starts with $._BSN_ (or is the readiness probe); anything
               else the panel hands over is the extension's own source, which the host executes. */
            var isExpression = text.indexOf("NOTREADY") >= 0 || /^\s*\(?\s*\$\._BSN_/.test(text);
            if (!isExpression) {
                context.loadJsx(text);
                cep.loadedJsx++;
                callback(undefined);
                return;
            }
            if (text.indexOf("NOTREADY") >= 0 || text.indexOf("$._BSN_.ping") >= 0) {
                callback(context.invoke("$._BSN_.ping()"));
                return;
            }
            callback(context.invoke(text));
        }
    };
    return cep;
}

function boot(options) {
    var opts = options || {};
    /* `root`, `stateDir` and `context` are given by reopen(): the same disk, memory and project. */
    var root = opts.root || fixture.makeTree(opts.files || { "b-rolls/clip.mp4": 50, "statics/poster.png": 20 });
    /* `projectIn: "1 - Project Files"` saves the project in that subfolder of the tree, the owner's
       layout (docs/archive/simple-redesign-PLAN.md D3). */
    if (opts.projectPath === undefined && opts.projectIn) { fs.mkdirSync(path.join(root, opts.projectIn), { recursive: true }); }
    var projectPath = opts.projectPath === undefined ? path.join(root, opts.projectIn || "", "test.prproj") : opts.projectPath;
    /* A sidecar written before the panel opens: a function of the fixture root, so a test can point
       a project anywhere at the temp tree. */
    if (opts.sidecar && projectPath) { watchconfig.write(projectPath, opts.sidecar(root)); }
    /* Anything else on disk before the panel opens (a memory file, a second folder). */
    var stateDir = opts.stateDir || fs.mkdtempSync(path.join(require("os").tmpdir(), "binsync-panel-state-"));
    /* The Settings store (plan phase 5), as the panel will find it when it opens. */
    if (opts.settings) { fs.writeFileSync(path.join(stateDir, "settings.json"), JSON.stringify(opts.settings, null, 2)); }
    if (opts.before) { opts.before({ root: root, stateDir: stateDir, projectPath: projectPath }); }
    /* `legacyRoot` (default: the temp tree) stands in for the old ads/ folder. A project saved inside
       it, with no sidecar yet, gets the hand-made sidecar the old ads/ migration wrote: the tree, its
       subfolders as top-level bins and loose files in a bin called "ads". The panel no longer makes
       it (phase 8); many older tests are written against that setup. `legacyRoot: null` = none. */
    var legacyRoot = opts.legacyRoot === undefined ? root : opts.legacyRoot;
    if (legacyRoot && projectPath && /\.prproj$/i.test(projectPath) &&
        paths.isUnder(path.resolve(legacyRoot), path.resolve(projectPath)) &&
        !fs.existsSync(watchconfig.sidecarPath(projectPath)) && !watchconfig.corruptAside(projectPath)) {
        watchconfig.write(projectPath, { binsync: watchconfig.VERSION, autoStart: true,
                                         folders: [require("./folders").entry(path.resolve(legacyRoot), {}, watchconfig.newFolderId())] });
    }
    /* Items already in the project before the panel opens, given by their path under the root:
       the adoption cases. */
    var items = (opts.items || []).map(function (spec) {
        return { mediaPath: path.join(root, spec.rel), binPath: spec.binPath };
    });
    var context = opts.context || fake.create({ projectPath: projectPath, items: items, defaultLabels: opts.defaultLabels });
    /* Where the panel is "installed". Default: the repo's extension folder. A test can hand it a
       plain copy, which is what install.ps1 puts on a PC that has never seen this repo. */
    var extensionDir = opts.extensionDir || EXTENSION;
    var dom = makeDom(extensionDir);
    /* The folder picker (spike S8's shape): the test says which folder the user "chooses". */
    var picker = { next: null, calls: 0 };
    var timers = [];
    var listeners = {};

    var windowStub = {
        __adobe_cep__: makeCep(context, extensionDir),
        /* The memory goes to a temp directory: a test must never read or write the real
           %LOCALAPPDATA%\PremiereBinSync. */
        __binsyncConfig: {
            stateDir: stateDir,
            settleMs: 0,
            /* The full safety check, every 3 s here instead of every minute (a test can make it as
               slow as the real one, to show something happens without waiting for it). */
            safetyScanMs: opts.safetyScanMs || 3000,
            /* The grace window has its own tests in planner.test.js; here it is shortened so the
               panel's question-and-answer wiring can be exercised without waiting a minute. */
            removalGrace: { scans: 1, ms: 0 },
            /* Likewise the quiet window of an image sequence (sequences.test.js covers it). */
            sequenceQuietMs: 0,
            loop: { budgetActions: 20, budgetMs: 2000, saveIdleMs: 60000 },
            /* L15: the developer buttons, hidden unless a test (or the Settings store) asks for them. */
            dev: opts.dev,
            /* Where the risky home folder check (plan phase 2, D6) looks for the user folder and the
               Desktop, Documents and Downloads. A test can name a temp folder as one of them. */
            homeDir: opts.homeDir,
            specialFolders: opts.specialFolders
        },
        cep: {
            fs: {
                showOpenDialogEx: function (multi, chooseDir, title, initial) {
                    picker.calls++;
                    picker.lastInitial = initial;
                    return { err: 0, data: picker.next ? [picker.next.split(path.sep).join("/")] : [] };
                }
            }
        },
        addEventListener: function (name, fn) { (listeners[name] = listeners[name] || []).push(fn); },
        dispatch: function (name, event) {
            (listeners[name] || []).forEach(function (fn) { fn(event); });
        }
    };

    /* The system edge (plan section 2): `fakes: { child_process: ... }` hands the panel a stand-in
       for that one module name; every other name is Node's real module. */
    var fakes = opts.fakes || {};
    var panelRequire = function (name) {
        return Object.prototype.hasOwnProperty.call(fakes, name) ? fakes[name] : require(name);
    };

    /* The clock the panel scripts see. `clock: { now: ms }` fixes it; a test moves it by changing
       `now`. The engine keeps the real clock. Set it later than any real file time: the planner gets
       the panel's "now", and a file changed after "now" waits to settle, so it is never imported. */
    var clock = opts.clock || null;
    var panelDate = Date;
    if (clock) {
        panelDate = function () {
            return arguments.length ? new (Function.prototype.bind.apply(Date, [null].concat([].slice.call(arguments))))() : new Date(clock.now);
        };
        panelDate.now = function () { return clock.now; };
    }

    var sourceOf = function (file) { return fs.readFileSync(path.join(extensionDir, file), "utf8"); };
    var load = function (file) {
        var factory = new Function("window", "document", "require", "setTimeout", "clearTimeout", "console", "Date",
                                   sourceOf(file) + "\n//# sourceURL=" + file);
        factory(windowStub, dom.document, panelRequire,
                function (fn, ms) { var id = { fn: fn, ms: ms }; timers.push(id); return id; },
                function (id) { var at = timers.indexOf(id); if (at >= 0) { timers.splice(at, 1); } },
                console, panelDate);
    };

    FILES.forEach(load);
    /* The handlers panel-host.js hands to ui.js, so a test can do what a screen ui.js does not draw
       yet would do (the Settings screen, phase 7, calls onTypeColour and onImageSequences). */
    var handlers = {};
    /* The last view panel-host.js handed to ui.js, so a test can read what a screen ui.js does not
       draw yet would show (the bin tree, phase 7). */
    var lastView = null;
    var createUi = windowStub.__binsyncUi && windowStub.__binsyncUi.createUi;
    if (createUi) {
        windowStub.__binsyncUi.createUi = function (h) {
            handlers = h;
            var ui = createUi(h);
            var render = ui.render;
            ui.render = function (view) { lastView = view; return render.apply(ui, arguments); };
            return ui;
        };
    }
    windowStub.dispatch("DOMContentLoaded");      /* the event Premiere fires when the panel opens */

    return {
        options: opts,
        root: root, context: context, dom: dom, window: windowStub, timers: timers,
        handlers: function () { return handlers; },
        lastView: function () { return lastView; },
        byId: dom.byId,
        stateDir: stateDir,
        projectPath: projectPath,
        picker: picker,
        /* The supervisor's poll, fired by hand (the panel's timers never fire on their own here). */
        supervise: function () {
            var due = timers.filter(function (t) { return t.ms === 2000; });
            due.forEach(function (t) { timers.splice(timers.indexOf(t), 1); t.fn(); });
            return due.length;
        },
        stop: function () {
            /* The mirror starts by itself (ADR 0005), and a running mirror keeps node alive. */
            var pause = dom.byId.btnPause;
            if (pause && pause.onclick && textOf(pause) === "Pause") { pause.onclick(); }
            /* Every saved project now has a home folder to mirror (plan phase 2), so a panel stopped
               before its first check would start afterwards and keep node alive. An unsaved project
               never starts. */
            context.resetProject("");
            fixture.remove(root);
            try { fs.rmSync(stateDir, { recursive: true, force: true }); } catch (e) { /* temp */ }
        }
    };
}

/*
 * The panel closed and opened again on the same project: the same disk, memory folder and Premiere
 * project, and a new panel. The old one is paused first (a running mirror keeps node alive and
 * would go on checking); that pause is taken out of the memory again, so the new panel runs.
 * Stopping the new panel cleans up after both.
 */
async function reopen(app) {
    if (textOf(app.byId.btnPause) === "Pause") { app.byId.btnPause.onclick(); }
    await waitFor("the old panel to pause", function () {
        var m = readMemory(app);
        return m && m.pausedAt > 0;
    });
    var opts = {};
    Object.keys(app.options).forEach(function (k) { opts[k] = app.options[k]; });
    opts.root = app.root;
    opts.stateDir = app.stateDir;
    opts.context = app.context;
    delete opts.sidecar;
    opts.before = function (env) {
        var loaded = memory.load(env.stateDir, env.projectPath).memory;
        loaded.pausedAt = 0;
        memory.save(env.stateDir, loaded);
    };
    var again = boot(opts);
    var stop = again.stop;
    again.stop = function () { stop(); app.stop(); };
    return again;
}

/* The memory of one project as it is on disk (not as the panel holds it). */
function readMemory(app, projectPath) {
    var file = memory.memoryPath(app.stateDir, projectPath || app.projectPath);
    if (!fs.existsSync(file)) { return null; }
    try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return null; }
}

/* The block of the project's first watch folder (the only one, in every test but the two-folder one). */
function readState(app, projectPath) {
    var recorded = readMemory(app, projectPath);
    if (!recorded || !recorded.folders) { return null; }
    var ids = Object.keys(recorded.folders);
    return ids.length ? recorded.folders[ids[0]] : null;
}

/* The panel resolves through promises; wait for a condition instead of a fixed number of ticks. */
async function waitFor(description, condition, timeoutMs) {
    var deadline = Date.now() + (timeoutMs || 4000);
    while (Date.now() < deadline) {
        var value = await condition();
        if (value) { return value; }
        await new Promise(function (resolve) { setTimeout(resolve, 20); });
    }
    throw new Error("timed out waiting for: " + description);
}

/* The panel is ready once the escape self-test passed and it knows the project: Scan now switches on. */
function whenReady(env, description) {
    return waitFor(description || "the panel to become ready", function () { return env.byId.btnScan.disabled === false; });
}

/* What the top of the panel says right now: its one status sentence. */
function statusOf(env) {
    return textOf(env.byId.statusLine);
}

/* Wait until what the top of the panel says matches `predicate(text)`. */
function waitForStatus(env, predicate, description) {
    return waitFor(description || "the status to change", function () { return predicate(statusOf(env)); });
}

/* Today's log file (every line the panel logs), or "" before it exists. */
function logFileText(env) {
    var d = new Date();
    function p(n) { return (n < 10 ? "0" : "") + n; }
    var file = path.join(env.stateDir, "logs", "panel-" + d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + ".log");
    try { return fs.readFileSync(file, "utf8"); } catch (e) { return ""; }
}

/* The Activity view's lines, top to bottom: { kind, text, when }. `kind` is the sentence's class:
   "" plain, "good", "warn" (amber) or "bad" (red). Opens Activity to read them, and goes Back again
   if it was closed. */
function activityOf(env) {
    var wasOpen = !env.byId.activityView.hidden;
    env.byId.btnFooterActivity.onclick();
    var lines = kidsOf(env.byId.activityList).map(function (row) {
        var kids = kidsOf(row);
        return { kind: kids[1].className, text: textOf(kids[1]), when: textOf(kids[0]) };
    });
    if (!wasOpen) { env.byId.btnActivityBack.onclick(); }
    return lines;
}
function activityTexts(env) { return activityOf(env).map(function (l) { return l.text; }); }

/* All the text inside a node, with runs of whitespace made one space. */
function textOf(node) {
    var raw = node.text ? node.text() : node.textContent;
    return String(raw).replace(/\s+/g, " ").trim();
}

/* The first button, depth-first, whose text starts with `label`. */
function findButton(node, label) {
    if (!node) { return null; }
    if (String(node.tagName).toLowerCase() === "button" && textOf(node).indexOf(label) === 0) { return node; }
    var children = node.children || [];
    for (var i = 0; i < children.length; i++) {
        var found = findButton(children[i], label);
        if (found) { return found; }
    }
    return null;
}

/* Shown means no `hidden` on the node or on any node that holds it. */
function isShown(node) {
    for (var at = node; at; at = at.parentNode) {
        if (at.hidden) { return false; }
    }
    return true;
}

/* The first node inside `node` (itself included) whose class list has `cls`. */
function byClass(node, cls) {
    if (!node) { return null; }
    if ((" " + (node.className || "") + " ").indexOf(" " + cls + " ") >= 0) { return node; }
    var kids = kidsOf(node);
    for (var i = 0; i < kids.length; i++) {
        var found = byClass(kids[i], cls);
        if (found) { return found; }
    }
    return null;
}

/*
 * The bin tree's rows as the user sees them (plan phase 7, screens.md "The bin tree"): only rows not
 * hidden inside a closed row, top to bottom. Each: { text, name, depth, item, toggle, more }, where
 * `text` is the row's button text ("2 - Footages 34") and `item` the treeitem around it.
 */
function treeRows(app) {
    var out = [];
    (function walk(node, depth) {
        kidsOf(node).forEach(function (child) {
            if (child.hidden) { return; }
            if (child.getAttribute && child.getAttribute("role") === "treeitem") {
                var toggle = byClass(child, "tg");
                out.push({ text: textOf(toggle), name: textOf(byClass(toggle, "nm")), depth: depth, item: child,
                           toggle: toggle, more: byClass(child, "more") });
                walk(child, depth + 1);
            } else {
                walk(child, depth);
            }
        });
    })(app.byId.tree, 0);
    return out;
}

/* The tree row whose name is `name`. */
function rowNamed(app, name) {
    return treeRows(app).filter(function (r) { return r.name === name; })[0] || null;
}

/* The question box's text, or "" when no question is shown (screens.md sections 5 and 6). */
function questionText(app) {
    return isShown(app.byId.question) ? textOf(app.byId.question) : "";
}

/* The problems line's text, or "" when it is not shown (screens.md section 3). */
function problemsLine(app) {
    return isShown(app.byId.btnProblems) ? textOf(app.byId.btnProblems) : "";
}

/* A project outside ads/ whose sidecar watches <root>/SFX as a wrapper bin "SFX". */
function bootWithSfx(extra) {
    var folders = require("./folders");
    var elsewhere = fs.mkdtempSync(path.join(require("os").tmpdir(), "binsync-s6-"));
    var opts = {
        files: { "SFX/a.wav": 10, "SFX/Hits/b.wav": 10 },
        projectPath: path.join(elsewhere, "Edit.prproj"),
        legacyRoot: path.join(elsewhere, "not-ads"),
        sidecar: function (root) {
            var doc = watchconfig.emptyDoc();
            doc.folders.push(folders.entry(path.join(root, "SFX"),
                { target: { kind: "wrapper", binName: (extra && extra.binName) || "SFX" }, looseFilesBin: null }, "f-sfx001"));
            return doc;
        }
    };
    Object.keys(extra || {}).forEach(function (k) { if (k !== "binName") { opts[k] = extra[k]; } });
    var app = boot(opts);
    var stop = app.stop;
    app.stop = function () { stop(); try { fs.rmSync(elsewhere, { recursive: true, force: true }); } catch (e) { /* temp */ } };
    app.elsewhere = elsewhere;
    return app;
}

/* A project watching SFX (2 files) and Music (1 file). It starts by itself (ADR 0005). Always stopped before cleanup: a running mirror keeps node alive. */
function bootRunning(extra) {
    var folders = require("./folders");
    var elsewhere = fs.mkdtempSync(path.join(require("os").tmpdir(), "binsync-status-"));
    var opts = {
        files: { "SFX/a.wav": 10, "SFX/Hits/b.wav": 10, "Music/m.wav": 10 },
        projectPath: path.join(elsewhere, "Edit.prproj"),
        legacyRoot: path.join(elsewhere, "not-ads"),
        sidecar: function (root) {
            var doc = watchconfig.emptyDoc();
            doc.folders.push(folders.entry(path.join(root, "SFX"), { target: { kind: "wrapper", binName: "SFX" }, looseFilesBin: null }, "f-sfx001"));
            doc.folders.push(folders.entry(path.join(root, "Music"), { target: { kind: "wrapper", binName: "Music" }, looseFilesBin: null }, "f-mus001"));
            return doc;
        }
    };
    Object.keys(extra || {}).forEach(function (k) { opts[k] = extra[k]; });
    var app = boot(opts);
    var stop = app.stop;
    app.stop = function () {
        stop();
        try { fs.rmSync(elsewhere, { recursive: true, force: true }); } catch (e) { /* temp */ }
    };
    return app;
}

/* A project outside ads/ whose sidecar watches <root>/Footage as a wrapper bin "Footage". Moved here
   from panel-needsyou.test.js (phase 4) so the answer tests can use it too. */
function bootFootage(files, extra) {
    var folders = require("./folders");
    var lone = fs.mkdtempSync(path.join(require("os").tmpdir(), "binsync-needs-"));
    var opts = {
        files: files,
        projectPath: path.join(lone, "Edit.prproj"),
        legacyRoot: path.join(lone, "not-ads"),
        sidecar: function (root) {
            var doc = watchconfig.emptyDoc();
            doc.folders.push(folders.entry(path.join(root, "Footage"),
                { target: { kind: "wrapper", binName: "Footage" }, looseFilesBin: null }, "f-foot01"));
            return doc;
        }
    };
    Object.keys(extra || {}).forEach(function (k) { opts[k] = extra[k]; });
    var app = boot(opts);
    var stop = app.stop;
    app.stop = function () { stop(); try { fs.rmSync(lone, { recursive: true, force: true }); } catch (e) { /* temp */ } };
    return app;
}

module.exports = {
    bootRunning: bootRunning,
    bootFootage: bootFootage,
    kidsOf: kidsOf,
    reopen: reopen,
    EXTENSION: EXTENSION,
    FILES: FILES,
    makeDom: makeDom,
    makeCep: makeCep,
    boot: boot,
    bootWithSfx: bootWithSfx,
    readMemory: readMemory,
    readState: readState,
    waitFor: waitFor,
    whenReady: whenReady,
    statusOf: statusOf,
    waitForStatus: waitForStatus,
    textOf: textOf,
    logFileText: logFileText,
    activityOf: activityOf,
    activityTexts: activityTexts,
    findButton: findButton,
    isShown: isShown,
    byClass: byClass,
    treeRows: treeRows,
    rowNamed: rowNamed,
    questionText: questionText,
    problemsLine: problemsLine
};
