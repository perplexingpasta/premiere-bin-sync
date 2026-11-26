/*
 * protocol.js - how commands and results travel between the panel's Node side and ExtendScript.
 *
 * ExtendScript is ES3: no JSON. So the wire format is tab-separated lines with escaped values.
 *
 * Bin paths are NOT sent as a joined string. They travel as one escaped field per component:
 *
 *   ensureBin \t <part> \t <part> ...        the bin path is the list of parts
 *   import    \t <mediaPath> \t <part> ...
 *
 * That is deliberate. The first version joined them with "/" and escaped a literal slash inside a
 * name as "\/" - which a naive split on "/" then split anyway, so a bin named "odd/name" silently
 * became "odd" > "name". One field per component removes the separator, and with it the whole
 * class of bug: nothing has to be split, so nothing can be split wrongly.
 *
 *   command:  verb \t field \t field ...
 *   result:   status \t verb \t payload
 *   status:   ok | skip | refuse | fail
 *
 * Payloads the Node side depends on (the ExtendScript half must return these):
 *   ensureBin  ok \t ensureBin \t created:<binPath> | existing:<binPath>
 *   import     ok \t import \t <nodeId of the item that ended up in the bin>
 *              (command: import \t mediaPath \t importDate \t binComponent ...; the date is written
 *               to the item's Import Date column, and an empty one is not written)
 *   importSequence  ok \t importSequence \t <nodeId>   same fields as import, first frame's path;
 *                                                     imported as numbered stills (one clip)
 *   extendSequence  ok \t extendSequence \t <nodeId>   re-read the clip's frames after the run grew
 *   setLabel   ok \t setLabel \t <nodeId | binPath>
 *              (command: setLabel \t 0-15 \t item \t mediaPath | setLabel \t 0-15 \t bin \t binComponent ...)
 *   move       ok \t move \t <nodeId>
 *   refresh    ok \t refresh \t <nodeId>
 *   changePath ok \t changePath \t <nodeId>
 *   remove     ok \t remove \t <mediaPath>     (refused when the item is used in a sequence,
 *                                                 unless the command carries a trailing "force"
 *                                                 field - which only ever comes from a deliberate
 *                                                 "Remove anyway" in the panel)
 *   removeBin  ok \t removeBin \t <binPath>    (refused when the bin is not empty)
 *   save       ok \t save \t <projectPath>      (the project is saved; refused when it has no path)
 */
"use strict";

var SEPARATOR = "\t";
var LINE = "\n";

/* Order matters: backslash first, or it would double-escape what the later rules produce.
   Only characters that cannot appear in a Windows file name need escaping anyway - but the
   backslash is the escape character itself, and this is also the one table that must be identical
   on the ExtendScript side (proved at panel start by the selfTest verb). */
function escapeValue(value) {
    return String(value === undefined || value === null ? "" : value)
        .split("\\").join("\\\\")
        .split(SEPARATOR).join("\\t")
        .split("\r").join("\\r")
        .split(LINE).join("\\n");
}

function unescapeValue(value) {
    var out = "";
    var s = String(value === undefined || value === null ? "" : value);
    for (var i = 0; i < s.length; i++) {
        var ch = s.charAt(i);
        if (ch !== "\\") { out += ch; continue; }
        var next = s.charAt(i + 1);
        i++;
        if (next === "\\") { out += "\\"; }
        else if (next === "t") { out += SEPARATOR; }
        else if (next === "n") { out += LINE; }
        else if (next === "r") { out += "\r"; }
        else { out += next; }
    }
    return out;
}

/* A bin path becomes the list of its escaped components. */
function binFields(binPath) {
    return String(binPath === undefined || binPath === null ? "" : binPath)
        .split("/")
        .filter(function (part) { return part.length > 0; })
        .map(escapeValue);
}

/* Escaped bin components back to one comparable path string. Mirror of the ExtendScript side. */
function parseBinPath(fields) {
    var list = fields;
    if (!Array.isArray(list)) { list = [list]; }
    return list
        .map(unescapeValue)
        .filter(function (part) { return part.length > 0; })
        .join("/");
}

function encodeCommand(action) {
    switch (action.type) {
        case "ensureBin":
            return ["ensureBin"].concat(binFields(action.binPath)).join(SEPARATOR);
        /* The Import Date (D17) travels before the bin fields, which are variable in number. */
        case "import":
        case "importSequence":
            return [action.type, escapeValue(action.mediaPath), escapeValue(action.importDate || "")]
                .concat(binFields(action.binPath)).join(SEPARATOR);
        case "extendSequence":
            return ["extendSequence", escapeValue(action.mediaPath)].join(SEPARATOR);
        case "setLabel":
            return ["setLabel", String(action.label), action.target === "bin" ? "bin" : "item"]
                .concat(action.target === "bin" ? binFields(action.binPath) : [escapeValue(action.mediaPath)])
                .join(SEPARATOR);
        /* Identity travels as a media path, never as a nodeId: a nodeId belongs to one Premiere
           session, so the host resolves the item itself against a fresh index. */
        case "move":
            return ["move", escapeValue(action.mediaPath)].concat(binFields(action.binPath)).join(SEPARATOR);
        case "refresh":
            return ["refresh", escapeValue(action.mediaPath)].join(SEPARATOR);
        case "changePath":
            return ["changePath", escapeValue(action.oldMediaPath), escapeValue(action.mediaPath)].join(SEPARATOR);
        case "remove":
            return ["remove", escapeValue(action.mediaPath)]
                .concat(action.force ? ["force"] : []).join(SEPARATOR);
        case "removeBin":
            return ["removeBin"].concat(binFields(action.binPath)).join(SEPARATOR);
        default:
            throw new Error("unknown action type: " + action.type);
    }
}

function encodePlan(actions) {
    return actions.map(encodeCommand).join(LINE);
}

function decodeResultLine(line) {
    var parts = String(line || "").split(SEPARATOR);
    return {
        status: parts[0] || "",
        verb: parts[1] || "",
        payload: unescapeValue(parts.slice(2).join(SEPARATOR)),
        raw: line
    };
}

function decodeResults(text) {
    return String(text || "")
        .split(LINE)
        .filter(function (line) { return line.length > 0; })
        .map(decodeResultLine);
}

/*
 * The project index, exactly as $._BSN_.index() sends it:
 *   item  \t nodeId \t mediaPath \t binComponent \t binComponent ...
 *   bin   \t binComponent \t binComponent ...
 *   label \t <0-15>          the colour label of the item or bin on the line before it
 * A label line is only sent when Premiere could read the colour; no line means "unknown", which is
 * also how an index exported before step 7 reads. The panel parses it (host.index) and can write it
 * back to disk unchanged (Export index), so the dry run previews against the very index the panel
 * would have planned with.
 */
function parseIndex(text) {
    var items = [];
    var bins = [];
    var binLabels = {};
    var last = null;
    String(text || "").split(LINE).forEach(function (line) {
        if (!line) { return; }
        var fields = line.replace(/\r$/, "").split(SEPARATOR);
        if (fields[0] === "bin") {
            var binPath = parseBinPath(fields.slice(1));
            bins.push(binPath);
            last = { bin: binPath };
        } else if (fields[0] === "item") {
            var item = {
                nodeId: unescapeValue(fields[1]),
                mediaPath: unescapeValue(fields[2]),
                binPath: parseBinPath(fields.slice(3))
            };
            items.push(item);
            last = { item: item };
        } else if (fields[0] === "label" && last) {
            var value = parseInt(fields[1], 10);
            if (isNaN(value)) { return; }
            if (last.item) { last.item.label = value; } else { binLabels[last.bin] = value; }
        }
    });
    return { items: items, bins: bins, binLabels: binLabels };
}

function encodeIndex(project) {
    var lines = [];
    var binLabels = project.binLabels || {};
    (project.bins || []).forEach(function (binPath) {
        lines.push(["bin"].concat(binFields(binPath)).join(SEPARATOR));
        if (typeof binLabels[binPath] === "number") { lines.push("label" + SEPARATOR + binLabels[binPath]); }
    });
    (project.items || []).forEach(function (item) {
        lines.push(["item", escapeValue(item.nodeId || ""), escapeValue(item.mediaPath || "")]
            .concat(binFields(item.binPath)).join(SEPARATOR));
        if (typeof item.label === "number") { lines.push("label" + SEPARATOR + item.label); }
    });
    return lines.join(LINE) + (lines.length ? LINE : "");
}

module.exports = {
    SEPARATOR: SEPARATOR,
    LINE: LINE,
    escapeValue: escapeValue,
    unescapeValue: unescapeValue,
    binFields: binFields,
    parseBinPath: parseBinPath,
    encodeCommand: encodeCommand,
    encodePlan: encodePlan,
    decodeResultLine: decodeResultLine,
    decodeResults: decodeResults,
    parseIndex: parseIndex,
    encodeIndex: encodeIndex
};
