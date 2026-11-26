/*
 * binsync.jsx - the Premiere side of the mirror.
 *
 * ExtendScript is ES3: no let/const, no arrow functions, no template literals, no JSON, no
 * Object.keys, no Array.forEach, no Date.now(). Everything is written in that dialect on purpose.
 * The file is ASCII-only on purpose too - a mangled character in a legacy ExtendScript string
 * surfaces as a bare "EvalScript error." with no line number.
 *
 * What lives here:
 *   index      walk the project, emit items and bins on the wire (identity is born here), each with
 *              its colour label when Premiere can read it
 *   apply      execute a batch of commands, one result line per command, in the same order:
 *              ensureBin, import (+ Import Date), importSequence, extendSequence, setLabel, move,
 *              refresh, changePath, remove, removeBin
 *   notify     one line in Window > Events
 *   ping       prove the bridge and report the project path for the binding rule
 *   selfTest   push known vectors through esc/unesc so the Node side can prove parity
 *   echoFields prove that multi-field arguments arrive intact, since that is how bin paths travel
 *
 * Bin paths arrive as one field per component (see engine/protocol.js). Nothing here ever splits a
 * string on a separator, which is why a bin name containing a slash cannot become nesting.
 *
 * Rules this file enforces, because the Node side cannot:
 *   - import does NOT trust importFiles' target bin. That argument is ignored by this build
 *     (verified twice against a live project), so every import is followed by a lookup by media
 *     path and a moveBin into the real target. If the item cannot be found, the command FAILS -
 *     reporting success for an item that never landed would poison the state file.
 *   - commands carry a MEDIA PATH, never a nodeId. A nodeId belongs to one Premiere session, so
 *     the Node side cannot be trusted to hold one across a restart.
 *   - remove refuses when the item is used in any sequence. Removing a single item is only possible
 *     by parking it in a scratch bin and deleting that bin - and deleteBin takes the whole bin with
 *     it, so this guard is the difference between removing a clip and gutting an edit.
 *   - removeBin refuses when the bin is not empty. The Node side only asks for bins it created, but
 *     a hand-made bin must never be reachable from here at all.
 */
$._BSN_ = (function () {

    var TAB = "\t";
    var NL = "\n";
    var BS = String.fromCharCode(92);          /* a backslash, without escaping games */
    var SCRATCH_BIN = "__binsync_trash";
    var DATE_FIELD = "BinSyncImportDate";      /* the Import Date column (step 5, S2) */
    var XMP_URI = "http://ns.adobe.com/premierePrivateProjectMetaData/1.0/";

    function s(value) { return value === undefined || value === null ? "" : String(value); }

    /* --- the escape table. Mirror of engine/protocol.js; selfTest() proves it at panel start. --- */
    function esc(value) {
        var out = s(value);
        out = out.split(BS).join(BS + BS);
        out = out.split(TAB).join(BS + "t");
        out = out.split("\r").join(BS + "r");
        out = out.split(NL).join(BS + "n");
        return out;
    }

    function unesc(value) {
        var input = s(value);
        var out = "";
        for (var i = 0; i < input.length; i++) {
            var ch = input.charAt(i);
            if (ch !== BS) { out += ch; continue; }
            var next = input.charAt(i + 1);
            i++;
            if (next === BS) { out += BS; }
            else if (next === "t") { out += TAB; }
            else if (next === "n") { out += NL; }
            else if (next === "r") { out += "\r"; }
            else if (next === "/") { out += "/"; }
            else { out += next; }
        }
        return out;
    }

    function normalize(p) {
        var out = s(p).split(BS).join("/");
        return out.toLowerCase();
    }

    /* --- project helpers --- */

    function proj() {
        if (!app.project) { throw new Error("no project is open"); }
        return app.project;
    }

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
            var child = null;
            try { child = parent.children[i]; } catch (e) { continue; }
            if (child && isBin(child) && child.name === name) { return child; }
        }
        return null;
    }

    /* fields is an array of escaped names; returns the bin item or null. */
    function findBinPath(fields) {
        var node = proj().rootItem;
        for (var i = 0; i < fields.length; i++) {
            node = findChildBin(node, unesc(fields[i]));
            if (!node) { return null; }
        }
        return node;
    }

    function ensureBinPath(fields) {
        var node = proj().rootItem;
        for (var i = 0; i < fields.length; i++) {
            var name = unesc(fields[i]);
            var next = findChildBin(node, name);
            if (!next) {
                var created = null;
                try { created = node.createBin(name); } catch (e) { return null; }
                if (!created || created === 0 || created === false) { return null; }
                next = created;
            }
            node = next;
        }
        return node;
    }

    function binPathText(fields) {
        var parts = [];
        for (var i = 0; i < fields.length; i++) { parts.push(unesc(fields[i])); }
        return parts.join("/");
    }

    function mediaPathOf(item) {
        try { return item.getMediaPath() || ""; } catch (e) { return ""; }
    }

    /* A colour label line for the index, or nothing when it cannot be read (unknown, not wrong). */
    function pushLabel(lines, item) {
        var value = null;
        try { value = item.getColorLabel(); } catch (e) { value = null; }
        if (typeof value === "number") { lines.push("label" + TAB + value); }
    }

    /* --- the index: one walk per batch, not one per file --- */

    function collect(bin, prefixFields, byPath, binOfNode, lines) {
        if (lines && prefixFields.length > 0) {
            lines.push(["bin"].concat(prefixFields).join(TAB));
            pushLabel(lines, bin);
        }
        var n = childCount(bin);
        for (var i = 0; i < n; i++) {
            var child = null;
            try { child = bin.children[i]; } catch (e) { continue; }
            if (!child) { continue; }
            if (isBin(child)) {
                var childPrefix = prefixFields.slice();
                childPrefix.push(esc(child.name));
                collect(child, childPrefix, byPath, binOfNode, lines);
            } else {
                var mp = mediaPathOf(child);
                if (byPath && mp) { byPath[normalize(mp)] = child; }
                if (binOfNode) {
                    try { if (child.nodeId) { binOfNode[child.nodeId] = prefixFields.join(NL); } } catch (e) {}
                }
                if (lines) {
                    /* nodeId, mediaPath, then the bin components - fixed positions, no ambiguity. */
                    lines.push(["item", esc(child.nodeId), esc(mp)].concat(prefixFields).join(TAB));
                    pushLabel(lines, child);
                }
            }
        }
    }

    function buildIndex() {
        var byPath = {};
        var binOfNode = {};
        collect(proj().rootItem, [], byPath, binOfNode, null);
        return { byPath: byPath, binOfNode: binOfNode };
    }

    function indexText() {
        var lines = [];
        collect(proj().rootItem, [], null, null, lines);
        return lines.join(NL);
    }

    /* --- which items are referenced by sequences (the removal guard's data) --- */

    function inUseSet() {
        var used = {};
        var seqs = null;
        try { seqs = proj().sequences; } catch (e) { return used; }
        var sequenceCount = 0;
        try { sequenceCount = seqs.numSequences; } catch (e) { sequenceCount = 0; }
        for (var s = 0; s < sequenceCount; s++) {
            var seq = null;
            try { seq = seqs[s]; } catch (e) { continue; }
            if (!seq) { continue; }
            var lists = [];
            try { lists.push(seq.videoTracks); } catch (e) {}
            try { lists.push(seq.audioTracks); } catch (e) {}
            for (var l = 0; l < lists.length; l++) {
                var tracks = lists[l];
                var trackCount = 0;
                try { trackCount = tracks.numTracks; } catch (e) { trackCount = 0; }
                for (var t = 0; t < trackCount; t++) {
                    var track = null;
                    try { track = tracks[t]; } catch (e) { continue; }
                    if (!track) { continue; }
                    var clipCount = 0;
                    try { clipCount = track.clips.numItems; } catch (e) { clipCount = 0; }
                    for (var c = 0; c < clipCount; c++) {
                        try {
                            var item = track.clips[c].projectItem;
                            if (item && item.nodeId) { used[item.nodeId] = true; }
                        } catch (e) {}
                    }
                }
            }
        }
        return used;
    }

    /* --- results --- */

    function ok(payload) { return { status: "ok", payload: s(payload) }; }
    function fail(message) { return { status: "fail", payload: esc(message) }; }
    function refuse(message) { return { status: "refuse", payload: esc(message) }; }
    function skip(message) { return { status: "skip", payload: esc(message) }; }

    /* --- command handlers --- */

    function handleEnsureBin(fields) {
        var binFields = fields.slice(1);
        if (binFields.length === 0) { return fail("ensureBin needs at least one component"); }
        var existed = findBinPath(binFields) !== null;
        var bin = ensureBinPath(binFields);
        if (!bin) { return fail("could not create bin " + binPathText(binFields)); }
        return ok(esc((existed ? "existing:" : "created:") + binPathText(binFields)));
    }

    /* The Import Date column (D17). The field is added to the project's metadata schema once per
       project per session; writing the value goes through XMP. Either failing leaves the import
       itself standing - the item landed, only its column is empty. */
    var dateFieldFor = null;
    function writeImportDate(item, value) {
        if (!value) { return false; }
        try {
            var p = proj();
            if (dateFieldFor !== p.path) {
                p.addPropertyToProjectMetadataSchema(DATE_FIELD, "Import Date", 2);
                dateFieldFor = p.path;
            }
            if (ExternalObject.AdobeXMPScript === undefined) {
                ExternalObject.AdobeXMPScript = new ExternalObject("lib:AdobeXMPScript");
            }
            var xmp = new XMPMeta(item.getProjectMetadata());
            xmp.setProperty(XMP_URI, DATE_FIELD, value);
            return item.setProjectMetadata(xmp.serialize(), [DATE_FIELD]);
        } catch (e) {
            return false;
        }
    }

    /* Find the item that now points at mediaPath and make sure it sits in the target bin. Returns a
       result object, and the item on success (for the Import Date). */
    function place(index, mediaPath, targetFields) {
        var item = index.byPath[normalize(mediaPath)];
        if (!item) { return { result: fail("imported but no project item points at that path") }; }
        var target = binPathText(targetFields);
        var currentFields = index.binOfNode[item.nodeId];
        var current = currentFields ? binPathText(currentFields.split(NL)) : "";
        if (current !== target) {
            var bin = ensureBinPath(targetFields);
            if (!bin) { return { result: fail("no target bin " + target) }; }
            try { item.moveBin(bin); } catch (e2) {
                return { result: fail("moveBin threw: " + e2.toString()) };
            }
        }
        return { result: ok(esc(item.nodeId)), item: item };
    }

    /* One importFiles call for the whole batch, then one lookup pass. The target bin argument is
       passed but not trusted: this build ignores it, so placement is done explicitly afterwards.
       Fields: import, mediaPath, importDate, bin components. */
    function handleImportGroup(slots) {
        var paths = [];
        var i;
        for (i = 0; i < slots.length; i++) { paths.push(unesc(slots[i].fields[1])); }

        var anchorBin = slots.length ? ensureBinPath(slots[0].fields.slice(3)) : null;
        var thrown = null;
        try {
            app.project.importFiles(paths, true, anchorBin, false);
        } catch (e) {
            thrown = e.toString();
        }

        var index = buildIndex();
        for (i = 0; i < slots.length; i++) {
            var slot = slots[i];
            if (thrown) { slot.result = fail("importFiles threw: " + thrown); continue; }
            var placed = place(index, unesc(slot.fields[1]), slot.fields.slice(3));
            slot.result = placed.result;
            if (placed.item) { writeImportDate(placed.item, unesc(slot.fields[2])); }
        }
    }

    /* A run of numbered stills as ONE clip (D14, step 5 S4): importFiles of the first frame with the
       fourth argument true. Same fields as import. */
    function handleImportSequence(fields) {
        var mediaPath = unesc(fields[1]);
        var targetFields = fields.slice(3);
        var bin = ensureBinPath(targetFields);
        try {
            app.project.importFiles([mediaPath], true, bin, true);
        } catch (e) {
            return fail("importFiles threw: " + e.toString());
        }
        var placed = place(buildIndex(), mediaPath, targetFields);
        if (placed.item) { writeImportDate(placed.item, unesc(fields[2])); }
        return placed.result;
    }

    /* The run grew after import: re-point the clip at its own first frame and refresh it, which makes
       Premiere read the longer range in place (step 5 S5). Timeline clips keep their own length. */
    function handleExtendSequence(fields, index) {
        var mediaPath = unesc(fields[1]);
        var item = index.byPath[normalize(mediaPath)];
        if (!item) { return refuse("no project item points at " + mediaPath); }
        var canChange = true;
        try { canChange = item.canChangeMediaPath(); } catch (e) { canChange = true; }
        if (canChange === false) { return refuse("this item's media path cannot be changed"); }
        var changed = null;
        try { changed = item.changeMediaPath(mediaPath, true); } catch (e2) {
            return fail("changeMediaPath threw: " + e2.toString());
        }
        if (changed === false || changed === null) { return fail("changeMediaPath returned " + changed); }
        try { item.refreshMedia(); } catch (e3) { return fail("refreshMedia threw: " + e3.toString()); }
        return ok(esc(item.nodeId));
    }

    /* Fields: setLabel, 0-15, "item", mediaPath | setLabel, 0-15, "bin", bin components. */
    function handleSetLabel(fields, index) {
        var value = parseInt(fields[1], 10);
        if (isNaN(value) || value < 0 || value > 15) { return fail("no such colour label " + fields[1]); }
        var target = null;
        var payload = "";
        if (fields[2] === "bin") {
            target = findBinPath(fields.slice(3));
            if (!target) { return skip("bin is gone"); }
            payload = binPathText(fields.slice(3));
        } else {
            var mediaPath = unesc(fields[3]);
            target = index.byPath[normalize(mediaPath)];
            if (!target) { return skip("no project item points at " + mediaPath); }
            payload = target.nodeId;
        }
        try { target.setColorLabel(value); } catch (e) { return fail("setColorLabel threw: " + e.toString()); }
        return ok(esc(payload));
    }

    function handleMove(fields, index) {
        var mediaPath = unesc(fields[1]);
        var item = index.byPath[normalize(mediaPath)];
        if (!item) { return refuse("no project item points at " + mediaPath); }
        var bin = ensureBinPath(fields.slice(2));
        if (!bin) { return fail("no target bin " + binPathText(fields.slice(2))); }
        try { item.moveBin(bin); } catch (e) { return fail("moveBin threw: " + e.toString()); }
        return ok(esc(item.nodeId));
    }

    function handleRefresh(fields, index) {
        var mediaPath = unesc(fields[1]);
        var item = index.byPath[normalize(mediaPath)];
        if (!item) { return refuse("no project item points at " + mediaPath); }
        try { item.refreshMedia(); } catch (e) { return fail("refreshMedia threw: " + e.toString()); }
        return ok(esc(item.nodeId));
    }

    /* Lenient on the return value (this build returns true where the docs promise 0) and
       self-healing either way: if the path did not actually change, the next scan sees the old path
       still in the project and the new one missing, and falls back to import + guarded remove. */
    function handleChangePath(fields, index) {
        var oldPath = unesc(fields[1]);
        var newPath = unesc(fields[2]);
        var item = index.byPath[normalize(oldPath)];
        if (!item) { return refuse("no project item points at " + oldPath); }

        var canChange = true;
        try {
            if (typeof item.canChangeMediaPath === "function") { canChange = item.canChangeMediaPath(); }
        } catch (e) { canChange = true; }
        if (canChange === false) { return refuse("this item's media path cannot be changed"); }

        var result = null;
        try { result = item.changeMediaPath(newPath, false); } catch (e) {
            return fail("changeMediaPath threw: " + e.toString());
        }
        if (result === false || result === null) { return fail("changeMediaPath returned " + result); }
        return ok(esc(item.nodeId));
    }

    /* The only way to delete one item. The in-use guard is not optional: deleteBin removes the bin
       and everything in it, so an item referenced by a sequence must never get this far. */
    function handleRemove(fields, index, inUse) {
        var mediaPath = unesc(fields[1]);
        var force = s(fields[2]) === "force";     /* only ever sent after a deliberate "Remove anyway" */
        var item = index.byPath[normalize(mediaPath)];
        if (!item) { return skip("already gone from the project"); }
        if (!force && inUse[item.nodeId]) { return refuse("item is used in a sequence"); }

        var scratch = ensureBinPath([esc(SCRATCH_BIN)]);
        if (!scratch) { return fail("could not create the scratch bin"); }
        try { item.moveBin(scratch); } catch (e) {
            return fail("moveBin to scratch threw: " + e.toString());
        }
        var result = null;
        try { result = scratch.deleteBin(); } catch (e) {
            return fail("deleteBin threw: " + e.toString());
        }
        if (result === false) { return fail("deleteBin returned false"); }
        return ok(esc(mediaPath));
    }

    function handleRemoveBin(fields) {
        var binFields = fields.slice(1);
        var bin = findBinPath(binFields);
        if (!bin) { return skip("bin is already gone"); }
        if (childCount(bin) !== 0) { return refuse("bin is not empty"); }
        var result = null;
        try { result = bin.deleteBin(); } catch (e) { return fail("deleteBin threw: " + e.toString()); }
        if (result === false) { return fail("deleteBin returned false"); }
        return ok(esc(binPathText(binFields)));
    }

    /* --- entry points --- */

    function apply(text) {
        var lines = s(text).split(NL);
        var slots = [];
        var i;

        for (i = 0; i < lines.length; i++) {
            if (!lines[i]) { continue; }
            var fields = lines[i].split(TAB);
            slots.push({ verb: fields[0], fields: fields, result: null });
        }

        /* Bins first, in the order the planner gave them (parents before children). */
        for (i = 0; i < slots.length; i++) {
            if (slots[i].verb === "ensureBin") { slots[i].result = handleEnsureBin(slots[i].fields); }
        }

        /* Then imports, all in one call, with a single lookup pass afterwards. */
        var imports = [];
        for (i = 0; i < slots.length; i++) {
            if (slots[i].verb === "import") { imports.push(slots[i]); }
        }
        if (imports.length > 0) { handleImportGroup(imports); }

        /* Then everything else, in order, against a fresh index. */
        var index = buildIndex();
        var inUse = null;
        for (i = 0; i < slots.length; i++) {
            var slot = slots[i];
            if (slot.result) { continue; }
            if (slot.verb === "importSequence") {
                slot.result = handleImportSequence(slot.fields);
                index = buildIndex();             /* the new clip is visible to what follows */
            }
            else if (slot.verb === "extendSequence") { slot.result = handleExtendSequence(slot.fields, index); }
            else if (slot.verb === "setLabel") { slot.result = handleSetLabel(slot.fields, index); }
            else if (slot.verb === "move") { slot.result = handleMove(slot.fields, index); }
            else if (slot.verb === "refresh") { slot.result = handleRefresh(slot.fields, index); }
            else if (slot.verb === "changePath") { slot.result = handleChangePath(slot.fields, index); }
            else if (slot.verb === "remove") {
                if (!inUse) { inUse = inUseSet(); }
                slot.result = handleRemove(slot.fields, index, inUse);
            }
            else if (slot.verb === "removeBin") { slot.result = handleRemoveBin(slot.fields); }
            else { slot.result = fail("unknown verb " + slot.verb); }
        }

        /* Results in the ORIGINAL order: the Node side matches them to actions by position. */
        var out = [];
        for (i = 0; i < slots.length; i++) {
            var r = slots[i].result || fail("not executed");
            out.push(r.status + TAB + slots[i].verb + TAB + r.payload);
        }
        return out.join(NL);
    }

    /* The project is saved by the panel only after the mirror has been quiet for a while. There is
       nothing to save if the project has never been saved itself - project.save() would raise a
       Save As dialog nobody asked for.

       This is an entry point, so it returns a wire line and not one of the handler result objects:
       ok/fail/refuse are the shapes the apply() aggregator collects, and returning one of those here
       would stringify to "[object Object]". */
    function saveProject() {
        var p = proj();
        if (!p.path) {
            return "refuse" + TAB + "save" + TAB + esc("project has never been saved, so there is no path to save to");
        }
        try { p.save(); } catch (e) {
            return "fail" + TAB + "save" + TAB + esc("save threw: " + e.toString());
        }
        return "ok" + TAB + "save" + TAB + esc(p.path);
    }

    /* One line in Window > Events (D17, step 5 S3). The message arrives escaped. */
    function notify(field) {
        try { app.setSDKEventMessage(unesc(field), "info"); } catch (e) {
            return "fail" + TAB + "notify" + TAB + esc("setSDKEventMessage threw: " + e.toString());
        }
        return "ok" + TAB + "notify" + TAB;
    }

    function ping() {
        var p = proj();
        return "ok|premiere=" + app.version + "|project=" + p.name + "|path=" + p.path;
    }

    function inUse() {
        var used = inUseSet();
        var count = 0;
        for (var key in used) { if (used[key] === true) { count++; } }
        return "ok|usedItems=" + count;
    }

    /* Vectors arrive escaped and newline-joined; the whole payload is escaped on the way out, so a
       multi-line answer cannot be mistaken for several result lines. */
    function selfTest(field) {
        var raw = unesc(field);
        var parts = raw.split(NL);
        var out = [];
        for (var i = 0; i < parts.length; i++) { out.push(esc(parts[i])); }
        return "ok" + TAB + "selfTest" + TAB + esc(out.join(NL));
    }

    /* Every field echoed back escaped, so the Node side can prove multi-field arguments (which is
       how bin paths travel) survive the bridge intact. Fields stay escaped and are joined with a
       raw tab, which is safe precisely because an escaped field can never contain one. */
    function echoFields(text) {
        var lines = s(text).split(NL);
        var out = [];
        for (var i = 0; i < lines.length; i++) {
            if (!lines[i]) { continue; }
            var fields = lines[i].split(TAB);
            var echoed = [];
            for (var f = 0; f < fields.length; f++) { echoed.push(esc(unesc(fields[f]))); }
            out.push(echoed.join(TAB));
        }
        return "ok" + TAB + "echoFields" + TAB + esc(out.join(NL));
    }

    return {
        version: function () { return "ok|binsync 1"; },
        ping: ping,
        index: indexText,
        apply: apply,
        save: saveProject,
        inUse: inUse,
        notify: notify,
        selfTest: selfTest,
        echoFields: echoFields
    };
})();
