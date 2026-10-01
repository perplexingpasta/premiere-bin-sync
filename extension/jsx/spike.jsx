/*
 * spike.jsx - ExtendScript side of the Bin Sync spike.
 *
 * ExtendScript is ES3: no let/const, no arrow functions, no template literals, no JSON.
 * Everything is wrapped so a failure returns a string instead of throwing into the void -
 * an exception here comes back to the panel as a useless "EvalScript error."
 *
 * v4 is READ-ONLY BY DESIGN. v3 proved two things the hard way:
 *   - importFiles() ignores its targetBin argument (returns true, import lands elsewhere)
 *   - findItemsMatchingMediaPath() is not a path lookup: it returned 114 unrelated items for one
 *     path, then 0 for the same path a moment later. It moved a real project item by mistake.
 * So there is no path lookup here any more. The index is built by walking the tree and reading
 * getMediaPath() on every item - which is what the engine will do too. Nothing in this file
 * touches any project item other than the two dedicated __binsync_* bins, and deleteBin refuses
 * to run unless the bin holds exactly one item whose media path is the test clip.
 */
$._BS_ = (function () {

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

    /* ProjectItem.type: 1 = clip, 2 = bin, 3 = file, 4 = root.
       The fallback covers builds where .type is unreliable on some item classes. */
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

    function ensureBin(name) {
        var existing = findChildBin(proj().rootItem, name);
        if (existing) { return existing; }
        var created = proj().rootItem.createBin(name);
        if (!created || created === 0) { return null; }
        return created;
    }

    /* Lowercase, forward slashes - so C:\A\b.mp4 and c:/a/b.mp4 compare equal.
       Built with fromCharCode so there is no backslash escaping to get wrong. */
    function normalize(p) {
        if (!p) { return ""; }
        var BS = String.fromCharCode(92);
        return String(p).split(BS).join("/").toLowerCase();
    }

    function mediaPathOf(item) {
        try { return item.getMediaPath() || ""; } catch (e) { return ""; }
    }

    /* Depth-first walk of the whole project. Every non-bin item goes through the visitor, which
       receives (item, parentBinPath, mediaPath). This is the engine's indexer, prototyped. */
    function walk(bin, prefix, visitor) {
        var n = childCount(bin);
        for (var i = 0; i < n; i++) {
            var c = null;
            try { c = bin.children[i]; } catch (e) { continue; }
            if (!c) { continue; }
            if (isBin(c)) {
                walk(c, prefix + "/" + c.name, visitor);
            } else {
                visitor(c, prefix, mediaPathOf(c));
            }
        }
    }

    return {

        /* Proof the bridge is alive, plus the three values the project-binding rule needs. */
        ping: guard(function () {
            var p = proj();
            return "ok|premiere=" + app.version
                 + "|project=" + p.name
                 + "|path=" + p.path;
        }),

        createBin: guard(function (name) {
            var b = ensureBin(name);
            if (!b) { return "FAIL|createBin returned 0"; }
            return "ok|bin=" + b.name + "|children=" + childCount(b);
        }),

        /* READ-ONLY. Walks every item in the project and reports whether a given media path is
           present, using getMediaPath() rather than findItemsMatchingMediaPath(). This is the
           primitive the whole mirror depends on, so it runs against real data with zero risk. */
        indexReport: guard(function (pathToFind) {
            var total = 0, withPath = 0, withoutPath = 0, matches = [];
            walk(proj().rootItem, "(root)", function (item, prefix, mediaPath) {
                total++;
                if (mediaPath) { withPath++; } else { withoutPath++; }
                if (pathToFind && normalize(mediaPath) === normalize(pathToFind)) {
                    matches.push(prefix + "/" + item.name);
                }
            });
            return "ok|itemsWalked=" + total
                 + "|withMediaPath=" + withPath
                 + "|withoutMediaPath=" + withoutPath
                 + "|matches=" + matches.length
                 + "[" + matches.slice(0, 5).join(",") + "]";
        }),

        /* Where the deletion guard gets its data: every clip referenced by every sequence. */
        inUse: guard(function () {
            var seqs = app.project.sequences;
            var count = 0;
            try { count = seqs.numSequences; } catch (e) { count = 0; }
            var used = [];
            for (var s = 0; s < count; s++) {
                var seq = null;
                try { seq = seqs[s]; } catch (e) { continue; }
                if (!seq) { continue; }
                var trackLists = [];
                try { trackLists.push(seq.videoTracks); } catch (e) {}
                try { trackLists.push(seq.audioTracks); } catch (e) {}
                for (var t = 0; t < trackLists.length; t++) {
                    var list = trackLists[t];
                    var trackCount = 0;
                    try { trackCount = list.numTracks; } catch (e) { trackCount = 0; }
                    for (var i = 0; i < trackCount; i++) {
                        var track = null;
                        try { track = list[i]; } catch (e) { continue; }
                        if (!track) { continue; }
                        var clipCount = 0;
                        try { clipCount = track.clips.numItems; } catch (e) { clipCount = 0; }
                        for (var c = 0; c < clipCount; c++) {
                            try {
                                var pi = track.clips[c].projectItem;
                                if (pi && pi.nodeId) { used.push(pi.name + "#" + pi.nodeId); }
                            } catch (e) {}
                        }
                    }
                }
            }
            return "ok|sequences=" + count + "|usedItems=" + used.length + "|" + used.slice(0, 8).join(" ;; ");
        }),

        /* Report what a bin currently holds. Read-only. */
        listBin: guard(function (binName) {
            var b = findChildBin(proj().rootItem, binName);
            if (!b) { return "FAIL|no bin named " + binName; }
            var n = childCount(b);
            var names = [];
            for (var i = 0; i < n && i < 12; i++) { names.push(b.children[i].name); }
            return "ok|children=" + n + "|" + names.join(" ;; ");
        }),

        /* deleteBin is the only way to remove a single item. Guarded so it can only ever remove
           the test clip: exactly one item, whose media path must match expectedMediaPath. */
        deleteTrick: guard(function (binName, trashName, expectedMediaPath) {
            var b = findChildBin(proj().rootItem, binName);
            if (!b) { return "FAIL|no bin named " + binName; }
            var n = childCount(b);
            if (n === 0) { return "SKIP|bin is already empty"; }
            if (n !== 1) { return "REFUSE|bin holds " + n + " items; refusing to delete anything"; }
            var item = b.children[0];
            var mp = mediaPathOf(item);
            if (!mp || normalize(mp) !== normalize(expectedMediaPath)) {
                return "REFUSE|'" + item.name + "' is not the test clip (mediaPath=" + mp + ")";
            }
            var trash = ensureBin(trashName);
            if (!trash) { return "FAIL|could not create trash bin " + trashName; }
            var moved = item.moveBin(trash);
            var inTrash = childCount(trash);
            var deleted = trash.deleteBin();
            var trashGone = (findChildBin(proj().rootItem, trashName) === null);
            return "ok|moved=" + item.name + "|moveBin=" + moved
                 + "|itemsInTrash=" + inTrash + "|deleteBin=" + deleted
                 + "|trashBinGone=" + trashGone;
        }),

        /* Cleanup: removes an EMPTY helper bin. Refuses if anything is still inside. */
        dropBin: guard(function (binName) {
            var b = findChildBin(proj().rootItem, binName);
            if (!b) { return "SKIP|no bin named " + binName; }
            var n = childCount(b);
            if (n !== 0) { return "REFUSE|bin holds " + n + " items; refusing to delete it"; }
            var deleted = b.deleteBin();
            return "ok|deleteBin=" + deleted
                 + "|binStillThere=" + (findChildBin(proj().rootItem, binName) !== null);
        })
    };
})();
