/*
 * fake-premiere.js - a mock Premiere Pro, so the real binsync.jsx can be executed and tested in
 * Node before it ever runs inside Premiere.
 *
 * It deliberately reproduces the quirks the spike proved on the live application:
 *   - importFiles() IGNORES its target bin: new items land in the project root, so anything that
 *     expects them in a specific bin must move them there itself
 *   - moveBin / deleteBin / changeMediaPath return `true` on success (the docs claim 0)
 *   - a project item is identified by a nodeId that only means something inside one session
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
    return bin;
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
        }
    };
    return clip;
}

/**
 * @param {object} options
 * @param {string} options.projectPath   used for ping and for the binding rule
 * @param {Array}  options.items         [{ mediaPath, binPath }] to pre-populate (adoption cases)
 * @param {boolean} options.startEmpty   true for no pre-existing bins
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
                addChild(root, clip);
                log.push("importFiles:" + path.basename(paths[i]));
            }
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

    var app = {
        version: "26.5.1",
        project: project,
        enableQE: function () { return true; }
    };

    /* Load the real binsync.jsx against this fake host. */
    var dollar = {};
    var loader = new Function("app", "$", JSX_SOURCE + "\nreturn $._BSN_;");
    dollar._BSN_ = loader(app, dollar);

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
        loadJsx: function (source) { return new Function("app", "$", String(source))(app, dollar); },
        log: log,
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
