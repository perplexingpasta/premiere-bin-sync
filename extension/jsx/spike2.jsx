/*
 * spike2.jsx - the step-5 probes: one function per Premiere API the v2 plan depends on but nobody
 * has run yet (S1 labels, S2 an Import Date column, S3 the Events panel, S4 numbered stills,
 * S5 a growing still sequence, S9 labelling a batch right after import). S6-S8 are panel-side
 * (js/spike2.js), because they ask CEP and Node, not Premiere.
 *
 * DEV ONLY, and loaded only when the developer row's "Run spikes" button is pressed.
 *
 * Every probe answers in one line - "ok|key=value|..." or "FAIL|why" - and never throws: an
 * exception here comes back to the panel as a useless "EvalScript error.".
 *
 * Safety, the same rule as the original spike: nothing outside the __binsync_spike bin is touched.
 * importFiles ignores its target bin, so every probe that imports gathers its new items (the ones
 * whose media lives inside the spike's own folder) into that bin straight away. cleanup() refuses
 * to delete the bin unless every item in it is media from the spike folder or the spike's own
 * sequence. ES3, ASCII only.
 */
$._BS2_ = (function () {

    var SPIKE_BIN = "__binsync_spike";
    var SPIKE_SEQ = "__binsync_spike_seq";
    var FIELD = "BinSyncImportDate";
    var XMP_URI = "http://ns.adobe.com/premierePrivateProjectMetaData/1.0/";

    function guard(fn) {
        return function () {
            try {
                return fn.apply(null, arguments);
            } catch (e) {
                return "FAIL|" + e.toString();
            }
        };
    }

    function proj() {
        if (!app.project) { throw new Error("no project is open"); }
        return app.project;
    }

    function now() { return new Date().getTime(); }

    function isBin(item) {
        try { if (item.type === 2) { return true; } } catch (e) {}
        var hasCreateBin = false, hasChildren = false;
        try { hasCreateBin = (typeof item.createBin === "function"); } catch (e) {}
        try { hasChildren = (typeof item.children === "object"); } catch (e) {}
        return hasCreateBin && hasChildren;
    }

    function childCount(bin) {
        try { return bin.children.numItems; } catch (e) { return -1; }
    }

    function findChildBin(parent, name) {
        var n = childCount(parent);
        for (var i = 0; i < n; i++) {
            var c = parent.children[i];
            if (c && c.name === name && isBin(c)) { return c; }
        }
        return null;
    }

    function spikeBin(create) {
        var existing = findChildBin(proj().rootItem, SPIKE_BIN);
        if (existing || !create) { return existing; }
        var made = proj().rootItem.createBin(SPIKE_BIN);
        if (!made || made === 0) { throw new Error("createBin returned 0"); }
        return made;
    }

    function normalize(p) {
        if (!p) { return ""; }
        var BS = String.fromCharCode(92);
        return String(p).split(BS).join("/").toLowerCase();
    }

    function mediaPathOf(item) {
        try { return item.getMediaPath() || ""; } catch (e) { return ""; }
    }

    function inside(p, dir) {
        var a = normalize(p), d = normalize(dir);
        if (d.charAt(d.length - 1) !== "/") { d = d + "/"; }
        return a.indexOf(d) === 0;
    }

    /* Premiere hands out a fresh wrapper object on every read, so identity is the nodeId. */
    function same(a, b) {
        if (!a || !b) { return false; }
        try { return a.nodeId === b.nodeId; } catch (e) { return false; }
    }

    function isSpikeSequence(item) {
        var seq = false;
        try { seq = item.isSequence(); } catch (e) { seq = false; }
        return item.name === SPIKE_SEQ && (seq || !mediaPathOf(item));
    }

    /* Every non-bin item under `bin`, depth first. skip: a bin not to descend into. */
    function items(bin, skip, out) {
        var n = childCount(bin);
        for (var i = 0; i < n; i++) {
            var c = null;
            try { c = bin.children[i]; } catch (e) { continue; }
            if (!c) { continue; }
            if (isBin(c)) {
                if (!same(c, skip)) { items(c, skip, out); }
            } else {
                out.push(c);
            }
        }
        return out;
    }

    /* Move every item whose media sits in the spike folder, and the spike sequence, into the spike
       bin. Returns the items that were not in it before. */
    function gather(dir) {
        var bin = spikeBin(true);
        var strays = items(proj().rootItem, bin, []);
        var moved = [];
        for (var i = 0; i < strays.length; i++) {
            var it = strays[i];
            if (inside(mediaPathOf(it), dir) || isSpikeSequence(it)) {
                it.moveBin(bin);
                moved.push(it);
            }
        }
        return moved;
    }

    /* nodeIds of everything in the spike bin now, so a probe can tell which items are new wherever
       Premiere put them (the original spike saw importFiles ignore its target bin). */
    function idsInSpikeBin() {
        var seen = {};
        var bin = spikeBin(false);
        if (!bin) { return seen; }
        var all = items(bin, null, []);
        for (var i = 0; i < all.length; i++) { seen["n" + all[i].nodeId] = true; }
        return seen;
    }

    function newSince(known) {
        var all = items(spikeBin(true), null, []);
        var fresh = [];
        for (var i = 0; i < all.length; i++) {
            if (!known["n" + all[i].nodeId]) { fresh.push(all[i]); }
        }
        return fresh;
    }

    function seconds(t) {
        try { return Math.round(t.seconds * 1000) / 1000; } catch (e) { return "?"; }
    }

    /* In and out point of an item, in seconds. Premiere's signature has changed between builds
       (with and without a media-type argument), so both are tried. */
    function span(item) {
        var inS = "?", outS = "?";
        try { outS = seconds(item.getOutPoint(1)); } catch (e) {
            try { outS = seconds(item.getOutPoint()); } catch (e2) { outS = "err"; }
        }
        try { inS = seconds(item.getInPoint(1)); } catch (e) {
            try { inS = seconds(item.getInPoint()); } catch (e2) { inS = "err"; }
        }
        return inS + "-" + outS;
    }

    function findByMedia(dir, mediaPath) {
        var bin = spikeBin(false);
        if (!bin) { return null; }
        var all = items(bin, null, []);
        for (var i = 0; i < all.length; i++) {
            if (normalize(mediaPathOf(all[i])) === normalize(mediaPath)) { return all[i]; }
        }
        return null;
    }

    function firstClip() {
        var bin = spikeBin(false);
        if (!bin) { return null; }
        var all = items(bin, null, []);
        for (var i = 0; i < all.length; i++) {
            if (mediaPathOf(all[i])) { return all[i]; }
        }
        return null;
    }

    function pad(n) { return (n < 10 ? "0" : "") + n; }

    function isoNow() {
        var d = new Date();
        return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate())
             + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
    }

    /* Set labels 0-15, read each back. Leaves the target on label 4 so the colour can be seen. */
    function labelRun(target) {
        if (!target) { return "none"; }
        if (typeof target.setColorLabel !== "function") { return "no-setColorLabel"; }
        var agree = 0, first = "";
        for (var i = 0; i < 16; i++) {
            var setResult = "", back = "";
            try { setResult = target.setColorLabel(i); } catch (e) { setResult = "threw:" + e.toString(); }
            try { back = target.getColorLabel(); } catch (e) { back = "threw:" + e.toString(); }
            if (back === i) { agree++; } else if (!first) { first = i + "->set=" + setResult + ",got=" + back; }
        }
        try { target.setColorLabel(4); } catch (e) {}
        return agree + "/16" + (first ? "(first-miss " + first + ")" : "");
    }

    function hash(s) {
        var h = 5381;
        for (var i = 0; i < s.length; i++) { h = ((h * 33) + s.charCodeAt(i)) % 2147483647; }
        return h;
    }

    function describeTree(bin, prefix, skip, out) {
        var n = childCount(bin);
        for (var i = 0; i < n; i++) {
            var c = null;
            try { c = bin.children[i]; } catch (e) { continue; }
            if (!c || same(c, skip)) { continue; }
            if (isBin(c)) {
                out.push("B:" + prefix + "/" + c.name);
                describeTree(c, prefix + "/" + c.name, skip, out);
            } else {
                out.push("I:" + prefix + "/" + c.name + "|" + c.nodeId + "|" + normalize(mediaPathOf(c)));
            }
        }
        return out;
    }

    return {

        /* Everything in the project outside the spike bin, as one comparable line. */
        fingerprint: guard(function () {
            var lines = describeTree(proj().rootItem, "", spikeBin(false), []);
            lines.sort();
            return "ok|entries=" + lines.length + "|hash=" + hash(lines.join("\n"));
        }),

        /* S1: labels on a clip and on a bin. */
        s1Labels: guard(function (dir) {
            var bin = spikeBin(true);
            var sub = findChildBin(bin, "labels") || bin.createBin("labels");
            return "ok|clip=" + labelRun(firstClip()) + "|bin=" + labelRun(sub);
        }),

        /* S2: a custom Import Date column, written on one item and read back. */
        s2ImportDate: guard(function (dir) {
            var p = proj();
            var r1 = "", r2 = "";
            try { r1 = p.addPropertyToProjectMetadataSchema(FIELD, "Import Date", 2); } catch (e) { r1 = "threw:" + e.toString(); }
            try { r2 = p.addPropertyToProjectMetadataSchema(FIELD, "Import Date", 2); } catch (e) { r2 = "threw:" + e.toString(); }
            var clip = firstClip();
            if (!clip) { return "FAIL|no clip in the spike bin|addSchema=" + r1 + "|again=" + r2; }
            if (ExternalObject.AdobeXMPScript === undefined) {
                ExternalObject.AdobeXMPScript = new ExternalObject("lib:AdobeXMPScript");
            }
            var value = isoNow();
            var xmp = new XMPMeta(clip.getProjectMetadata());
            xmp.setProperty(XMP_URI, FIELD, value);
            var setResult = clip.setProjectMetadata(xmp.serialize(), [FIELD]);
            var back = new XMPMeta(clip.getProjectMetadata()).getProperty(XMP_URI, FIELD);
            var raw = clip.getProjectMetadata();
            var occurrences = raw.split(FIELD).length - 1;
            return "ok|addSchema=" + r1 + "|again=" + r2 + "|item=" + clip.name + "|wrote=" + value
                 + "|set=" + setResult + "|readBack=" + back + "|fieldMentions=" + occurrences;
        }),

        /* S3: one message to Window > Events. */
        s3Event: guard(function (message) {
            var r = app.setSDKEventMessage(message, "info");
            return "ok|setSDKEventMessage=" + r;
        }),

        /* S4: a folder of numbered stills imported as one clip. */
        s4Stills: guard(function (firstFrame, dir) {
            var bin = spikeBin(true);
            var t0 = now();
            var known = idsInSpikeBin();
            var r = proj().importFiles([firstFrame], true, bin, true);
            var ms = now() - t0;
            var strays = gather(dir).length;
            var fresh = newSince(known);
            var names = [], paths = [], spans = [];
            for (var i = 0; i < fresh.length; i++) {
                names.push(fresh[i].name);
                paths.push(mediaPathOf(fresh[i]));
                spans.push(span(fresh[i]));
            }
            return "ok|importFiles=" + r + "|ms=" + ms + "|newItems=" + fresh.length + "|landedInRoot=" + strays
                 + "|names=" + names.join(",") + "|mediaPaths=" + paths.join(",") + "|inOut=" + spans.join(",");
        }),

        /* S5: frames were added on disk; can the existing stills item be extended in place? */
        s5Grow: guard(function (firstFrame, dir) {
            var item = findByMedia(dir, firstFrame);
            if (!item) { return "FAIL|no stills item whose media path is " + firstFrame; }
            var bin = spikeBin(true);
            var before = span(item);
            var seq = null, seqNote = "";
            try {
                seq = proj().createNewSequenceFromClips(SPIKE_SEQ, [item], bin);
                seqNote = seq ? "made" : "returned " + seq;
            } catch (e) { seqNote = "threw:" + e.toString(); }
            gather(dir);
            var can = "", changed = "", refreshed = "";
            try { can = item.canChangeMediaPath(); } catch (e) { can = "threw:" + e.toString(); }
            try { changed = item.changeMediaPath(firstFrame, true); } catch (e) { changed = "threw:" + e.toString(); }
            try { refreshed = item.refreshMedia(); } catch (e) { refreshed = "threw:" + e.toString(); }
            var after = span(item);
            var linked = "no-sequence", offline = "";
            try { offline = item.isOffline(); } catch (e) { offline = "threw"; }
            if (seq) {
                try {
                    var clip = seq.videoTracks[0].clips[0];
                    linked = (clip.projectItem.nodeId === item.nodeId) + ",clipEnd=" + seconds(clip.end);
                } catch (e) { linked = "threw:" + e.toString(); }
            }
            return "ok|before=" + before + "|sequence=" + seqNote + "|canChange=" + can + "|changeMediaPath=" + changed
                 + "|refreshMedia=" + refreshed + "|after=" + after + "|mediaPath=" + mediaPathOf(item)
                 + "|offline=" + offline + "|timelineLinked=" + linked;
        }),

        /* S9: import a batch with suppressUI, optionally labelling each new item straight after. */
        s9LabelBatch: guard(function (files, label, dir) {
            var bin = spikeBin(true);
            var t0 = now();
            var known = idsInSpikeBin();
            var r = proj().importFiles(files, true, bin, false);
            var strays = gather(dir).length;
            var fresh = newSince(known);
            var agree = 0, labelNote = "";
            if (label) {
                for (var i = 0; i < fresh.length; i++) {
                    try {
                        fresh[i].setColorLabel(5);
                        if (fresh[i].getColorLabel() === 5) { agree++; }
                    } catch (e) { if (!labelNote) { labelNote = e.toString(); } }
                }
            }
            var ms = now() - t0;
            return "ok|files=" + files.length + "|labelled=" + label + "|importFiles=" + r + "|ms=" + ms
                 + "|newItems=" + fresh.length + "|landedInRoot=" + strays + "|labelsAgree=" + agree
                 + (labelNote ? "|labelError=" + labelNote : "");
        }),

        /* What the spike bin holds: name, colour label and in-out span of each item. */
        inventory: guard(function () {
            var bin = spikeBin(false);
            if (!bin) { return "ok|items=0"; }
            var all = items(bin, null, []);
            var shown = [];
            for (var i = 0; i < all.length && i < 12; i++) {
                var label = "?";
                try { label = all[i].getColorLabel(); } catch (e) { label = "?"; }
                shown.push(all[i].name + "[label " + label + ", " + span(all[i]) + "]");
            }
            return "ok|items=" + all.length + "|" + shown.join(" ; ");
        }),

        /* Remove the spike bin - only if everything in it is the spike's own. */
        cleanup: guard(function (dir) {
            var bin = spikeBin(false);
            if (!bin) { return "SKIP|no spike bin"; }
            gather(dir);
            var all = items(bin, null, []);
            var foreign = [];
            for (var i = 0; i < all.length; i++) {
                if (!inside(mediaPathOf(all[i]), dir) && !isSpikeSequence(all[i])) {
                    foreign.push(all[i].name);
                }
            }
            if (foreign.length) {
                return "REFUSE|the spike bin holds items the spike did not import: " + foreign.slice(0, 5).join(", ");
            }
            var deleted = bin.deleteBin();
            return "ok|items=" + all.length + "|deleteBin=" + deleted + "|gone=" + (spikeBin(false) === null);
        })
    };
})();
