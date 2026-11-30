/*
 * fake-premiere.js - a mock Premiere Pro, so the real binsync.jsx can be executed and tested in
 * Node before it ever runs inside Premiere.
 *
 * It deliberately reproduces the quirks the spike proved on the live application:
 *   - importFiles() IGNORES its target bin: new items land in the project root, so anything that
 *     expects them in a specific bin must move them there itself
 *   - moveBin / deleteBin / changeMediaPath return `true` on success (the docs claim 0)
 *   - a project item is identified by a nodeId that only means something inside one session
 *   - step 5's findings: colour labels read back what was set (S1), the Import Date field is added
 *     once and written through XMP (S2), Events lines (S3), and importFiles with its fourth argument
 *     makes ONE item from a run of numbered stills, whose media path is the first frame's (S4)
 *
 * This cannot prove the real ExtendScript engine behaves the same. It proves the protocol, the
 * batching, the ordering and the guards agree - and those are the parts that are testable here.
 */
"use strict";

var fs = require("fs");
var path = require("path");

var JSX_PATH = path.join(__dirname, "..", "..", "extension", "jsx", "binsync.jsx");
var JSX_SOURCE = fs.readFileSync(JSX_PATH, "utf8");

var nextNodeId = 1;

/* Enough of ExtendScript's XMP library for the Import Date write: properties in, properties out. */
function XMPMeta(text) { this.props = text ? JSON.parse(text) : {}; }
XMPMeta.prototype.setProperty = function (ns, name, value) { this.props[ns + name] = String(value); };
XMPMeta.prototype.getProperty = function (ns, name) { return this.props[ns + name]; };
XMPMeta.prototype.serialize = function () { return JSON.stringify(this.props); };
function ExternalObject(lib) { this.lib = lib; }
var XMP_URI = "http://ns.adobe.com/premierePrivateProjectMetaData/1.0/";

function withLabel(target) {
    target.colorLabel = 0;
    target.getColorLabel = function () { return target.colorLabel; };
    target.setColorLabel = function (n) { target.colorLabel = n; return true; };
    return target;
}

function makeChildren() {
    var children = [];
    /* Dynamic, like the real collections: Premiere reports counts through numItems, and the
       sequence collection through numSequences. */
    Object.defineProperty(children, "numItems", { get: function () { return children.length; } });
    Object.defineProperty(children, "numSequences", { get: function () { return children.length; } });
    return children;
}

function addChild(bin, item) {
    item.parent = bin;
    bin.children.push(item);
}

function removeChild(bin, item) {
    var at = bin.children.indexOf(item);
    if (at >= 0) { bin.children.splice(at, 1); }
}

function makeBin(name, log) {
    var bin = {
        type: 2,
        name: name,
        nodeId: "bin" + (nextNodeId++),
        children: makeChildren(),
        parent: null,
        createBin: function (childName) {
            /* Premiere refuses a duplicate bin name - mimic that, it matters for ensureBinPath. */
            for (var i = 0; i < bin.children.length; i++) {
                if (bin.children[i].type === 2 && bin.children[i].name === childName) { return 0; }
            }
            var created = makeBin(childName, log);
            addChild(bin, created);
            if (log) { log.push("createBin:" + childName); }
            return created;
        },
        deleteBin: function () {
            /* Takes the whole bin and everything in it, exactly like the real call: the contents
               are gone, so nothing may still claim it as a parent. */
            if (!bin.parent) { return false; }
            for (var i = 0; i < bin.children.length; i++) {
                var child = bin.children[i];
                if (log) { log.push("deletedItem:" + child.name); }
                child.parent = null;
                child.deleted = true;
            }
            removeChild(bin.parent, bin);
            bin.parent = null;
            return true;
        },
        moveBin: function (newParent) {
            if (!bin.parent || !newParent) { return false; }
            removeChild(bin.parent, bin);
            addChild(newParent, bin);
            if (log) { log.push("moveBin:" + bin.name + "->" + newParent.name); }
            return true;
        }
    };
    return withLabel(bin);
}

function makeClip(filePath, log) {
    var clip = {
        type: 1,
        name: path.basename(filePath),
        nodeId: "clip" + (nextNodeId++),
        parent: null,
        mediaPath: filePath,
        getMediaPath: function () { return clip.mediaPath; },
        moveBin: function (newParent) {
            if (!clip.parent || !newParent) { return false; }
            removeChild(clip.parent, clip);
            addChild(newParent, clip);
            if (log) { log.push("moveBin:" + clip.name + "->" + newParent.name); }
            return true;
        },
        refreshMedia: function () {
            clip.refreshed = (clip.refreshed || 0) + 1;
            if (log) { log.push("refreshMedia:" + clip.name); }
            return [];
        },
        canChangeMediaPath: function () { return clip.canChange !== false; },
        changeMediaPath: function (newPath, overrideChecks) {
            clip.mediaPath = newPath;
            clip.name = path.basename(newPath);
            if (log) { log.push("changeMediaPath:" + clip.name); }
            return true;
        },
        projectMetadata: "",
        getProjectMetadata: function () { return clip.projectMetadata; },
        setProjectMetadata: function (text, fields) { clip.projectMetadata = text; return true; }
    };
    return withLabel(clip);
}

/* The kind of media a file is, by extension (docs/archive/simple-redesign-PLAN.md D18), so the mock can give
   a new item Premiere's own colour for that kind (its Label Defaults). */
var KINDS = {
    video: [".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi", ".mxf", ".wmv"],
    audio: [".wav", ".mp3", ".m4a", ".aac", ".aif", ".aiff", ".flac"],
    image: [".png", ".jpg", ".jpeg", ".gif", ".webp", ".tif", ".tiff"],
    graphic: [".psd", ".ai"]
};
function kindOf(filePath, asNumberedStills) {
    if (asNumberedStills) { return "sequence"; }
    var ext = path.extname(filePath).toLowerCase();
    var found = null;
    Object.keys(KINDS).forEach(function (kind) { if (KINDS[kind].indexOf(ext) >= 0) { found = kind; } });
    return found;
}

/**
 * @param {object} options
 * @param {string} options.projectPath   used for ping and for the binding rule
 * @param {Array}  options.items         [{ mediaPath, binPath }] to pre-populate (adoption cases)
 * @param {boolean} options.startEmpty   true for no pre-existing bins
 * @param {object} options.defaultLabels Premiere's Label Defaults, { video, audio, image, graphic,
 *                                       sequence }: the colour a newly imported item of that kind gets
 */
function create(options) {
    var opts = options || {};
    var log = [];
    var root = makeBin("root", log);
    root.type = 4;

    var project = {
        /* An empty string is a project that has never been saved - the mock has to be able to say so,
           because that is what makes project.save() the wrong thing to call. */
        name: opts.projectPath === undefined ? "test.prproj"
              : (opts.projectPath ? path.basename(opts.projectPath) : "Untitled"),
        path: opts.projectPath === undefined ? "C:\\ads\\test.prproj" : opts.projectPath,
        rootItem: root,
        sequences: makeChildren(),
        importFiles: function (paths, suppressUI, targetBin, asNumberedStills) {
            /* The quirk that forced the whole design: the target bin is ignored, items land at root. */
            for (var i = 0; i < paths.length; i++) {
                var clip = makeClip(paths[i], log);
                if (asNumberedStills) { clip.numberedStills = true; }
                var kind = kindOf(paths[i], asNumberedStills);
                if (opts.defaultLabels && kind && opts.defaultLabels[kind] !== undefined) { clip.colorLabel = opts.defaultLabels[kind]; }
                addChild(root, clip);
                log.push("importFiles:" + path.basename(paths[i]) + (asNumberedStills ? " (numbered stills)" : ""));
            }
            return true;
        },
        /* S2: true the first time a field is added, undefined on every later call. */
        metadataSchema: {},
        addPropertyToProjectMetadataSchema: function (name, label, type) {
            if (project.metadataSchema[name]) { return undefined; }
            project.metadataSchema[name] = { label: label, type: type };
            return true;
        },
        save: function () { project.saved = (project.saved || 0) + 1; return true; }
    };

    (opts.items || []).forEach(function (spec) {
        var bin = root;
        if (spec.binPath) {
            spec.binPath.split("/").forEach(function (part) {
                var existing = null;
                for (var i = 0; i < bin.children.length; i++) {
                    if (bin.children[i].type === 2 && bin.children[i].name === part) { existing = bin.children[i]; }
                }
                bin = existing || bin.createBin(part);
            });
        }
        addChild(bin, makeClip(spec.mediaPath, log));
    });

    var events = [];
    var app = {
        version: "26.5.1",
        project: project,
        enableQE: function () { return true; },
        setSDKEventMessage: function (message, type) { events.push({ message: message, type: type }); return true; }
    };

    /* Load the real binsync.jsx against this fake host. */
    var dollar = {};
    var loader = new Function("app", "$", "ExternalObject", "XMPMeta", JSX_SOURCE + "\nreturn $._BSN_;");
    dollar._BSN_ = loader(app, dollar, ExternalObject, XMPMeta);

    /* An invoke() that behaves like cep.evalScript against a loaded extension. */
    function invoke(script) {
        var evaluate = new Function("app", "$", "return (" + script + ");");
        return String(evaluate(app, dollar));
    }

    return {
        app: app,
        project: project,
        root: root,
        /* Stand in for "you opened a different project": same mock, new path, nothing in it. */
        resetProject: function (newPath) {
            project.path = newPath === undefined ? project.path : newPath;
            project.name = project.path ? path.basename(project.path) : "Untitled";
            /* Truncate rather than replace: the children containers carry a numItems getter. */
            project.rootItem.children.length = 0;
            project.sequences.length = 0;
            project.saved = 0;
            return project;
        },
        /* Evaluating the .jsx source, the way cep.evalScript does when it is handed a script rather
           than an expression. Tests that drive the panel need this route too. */
        loadJsx: function (source) {
            return new Function("app", "$", "ExternalObject", "XMPMeta", String(source))(app, dollar, ExternalObject, XMPMeta);
        },
        log: log,
        events: events,
        importDateOf: function (clip) {
            return clip.projectMetadata ? new XMPMeta(clip.projectMetadata).getProperty(XMP_URI, "BinSyncImportDate") : undefined;
        },
        binAt: function (binPath) {
            var bin = root;
            binPath.split("/").forEach(function (part) {
                var next = null;
                for (var i = 0; i < bin.children.length; i++) {
                    if (bin.children[i].type === 2 && bin.children[i].name === part) { next = bin.children[i]; }
                }
                bin = next || {};
            });
            return bin.type === 2 ? bin : null;
        },
        invoke: invoke,

        /* Helpers for assertions. */
        allBins: function () {
            var out = [];
            (function walk(bin, prefix) {
                for (var i = 0; i < bin.children.length; i++) {
                    var child = bin.children[i];
                    if (child.type === 2) {
                        var binPath = prefix ? prefix + "/" + child.name : child.name;
                        out.push(binPath);
                        walk(child, binPath);
                    }
                }
            })(root, "");
            return out.sort();
        },
        itemAt: function (binPath, fileName) {
            var bin = root;
            if (binPath) {
                binPath.split("/").forEach(function (part) {
                    for (var i = 0; i < bin.children.length; i++) {
                        if (bin.children[i].type === 2 && bin.children[i].name === part) { bin = bin.children[i]; }
                    }
                });
            }
            for (var i = 0; i < bin.children.length; i++) {
                if (bin.children[i].name === fileName) { return bin.children[i]; }
            }
            return null;
        },
        allClips: function () {
            var out = [];
            (function walk(bin) {
                for (var i = 0; i < bin.children.length; i++) {
                    var child = bin.children[i];
                    if (child.type === 2) { walk(child); } else { out.push(child); }
                }
            })(root);
            return out;
        },
        addSequenceWith: function (clips) {
            /* Plain collections in the shape the ExtendScript walk expects:
               sequence.videoTracks[i].clips[j].projectItem */
            var clipCollection = { numItems: clips.length };
            for (var c = 0; c < clips.length; c++) {
                clipCollection[c] = { projectItem: clips[c] };
            }
            var tracks = { numTracks: 1 };
            tracks[0] = { clips: clipCollection };
            var sequence = {
                name: "seq" + (project.sequences.length + 1),
                videoTracks: tracks,
                audioTracks: { numTracks: 0 }
            };
            project.sequences.push(sequence);
            return sequence;
        }
    };
}

module.exports = {
    create: create,
    JSX_PATH: JSX_PATH
};
