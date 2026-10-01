/*
 * host.js - the Node side of the wire protocol: talks to $._BSN_ inside Premiere.
 *
 * Used by the panel and by the tests, unchanged. `invoke` is the only transport it knows about -
 * in the panel that is cep.evalScript wrapped in a Promise; in the tests it is a mock Premiere.
 * Keeping the transport injectable is what lets the whole loop (scan -> plan -> apply -> remember)
 * be tested in Node without Premiere.
 *
 * Two rules encoded here, both from the host contract in PLAN.md:
 *   - commands carry media paths, never nodeIds (a nodeId belongs to one Premiere session)
 *   - the escape table is verified against the host at startup, because esc/unesc is the one
 *     coupling between the two languages that can corrupt silently
 */
"use strict";

var protocol = require("../../engine/protocol");

/* Fixed vectors for the startup parity check. Deliberately awkward: spaces, backslashes, a literal
   backslash-t that must not become a tab, and non-ASCII that must survive the bridge. */
var ESCAPE_VECTORS = [
    "",
    "plain.mp4",
    "C:\\Users\\rexon\\Creative Strategy\\brands\\cupidsgram\\ads\\b-rolls\\clip.mp4",
    "references/ai people/sarah lexis - ugc girl in bedroom/1.png",
    "C:\\t",
    "back\\\\slash.mp4",
    "em dash - accent e - quote \"q\".mov",
    "unicode: \u00e9\u00e8\u00fc\u00f1 \u2013 ok",
    "a value with  spaces   and tabs\tinside"
];

function HostError(message, script) {
    this.name = "HostError";
    this.message = message;
    this.script = script;
}
HostError.prototype = Object.create(Error.prototype);

/* Build a JavaScript string literal that survives evalScript: everything outside printable ASCII
   is escaped as \uXXXX, so a non-ASCII path cannot be mangled by the bridge. */
function toJsLiteral(text) {
    var out = "\"";
    var s = String(text);
    for (var i = 0; i < s.length; i++) {
        var code = s.charCodeAt(i);
        var ch = s.charAt(i);
        if (ch === "\"") { out += "\\\""; }
        else if (ch === "\\") { out += "\\\\"; }
        else if (ch === "\n") { out += "\\n"; }
        else if (ch === "\r") { out += "\\r"; }
        else if (ch === "\t") { out += "\\t"; }
        else if (code >= 32 && code < 127) { out += ch; }
        else { out += "\\u" + ("0000" + code.toString(16)).slice(-4); }
    }
    return out + "\"";
}

function createHost(invoke) {
    if (typeof invoke !== "function") { throw new Error("createHost needs an invoke(script) function"); }

    function call(script) {
        return Promise.resolve(invoke(script)).then(function (raw) {
            var text = raw === undefined || raw === null ? "" : String(raw);
            if (text === "EvalScript error." || text.indexOf("EvalScript error") === 0) {
                throw new HostError("ExtendScript threw outside its guard", script);
            }
            return text;
        });
    }

    return {
        HostError: HostError,
        toJsLiteral: toJsLiteral,

        /* { premiere, project, path } - the project path is what the binding rule checks. */
        ping: function () {
            return call("$._BSN_.ping()").then(function (text) {
                var parts = text.split("|");
                var out = { raw: text };
                parts.forEach(function (part) {
                    var eq = part.indexOf("=");
                    if (eq > 0) { out[part.slice(0, eq)] = part.slice(eq + 1); }
                });
                if (out.premiere === undefined) { throw new HostError("unexpected ping reply", text); }
                return out;
            });
        },

        /* Compare the host's escape table against ours, vector by vector. */
        selfTest: function (vectors) {
            var list = vectors || ESCAPE_VECTORS;
            var payload = list.join("\n");
            return call("$._BSN_.selfTest(" + toJsLiteral(protocol.escapeValue(payload)) + ")")
                .then(function (text) {
                    var lines = protocol.decodeResults(text);
                    if (!lines.length || lines[0].status !== "ok") {
                        throw new HostError("selfTest did not return a result line", text);
                    }
                    var got = lines[0].payload.split("\n");
                    var mismatches = [];
                    list.forEach(function (vector, index) {
                        var expected = protocol.escapeValue(vector);
                        if (got[index] !== expected) {
                            mismatches.push({ index: index, vector: vector, expected: expected, got: got[index] });
                        }
                    });
                    if (got.length !== list.length) {
                        mismatches.push({ index: -1, vector: "(count)", expected: String(list.length), got: String(got.length) });
                    }
                    return { ok: mismatches.length === 0, mismatches: mismatches };
                });
        },

        /* Prove that multi-field arguments arrive intact, since that is how bin paths travel.
           Fields come back still escaped (that is the host's own esc/unesc round trip) and are
           returned as escaped text for comparison against protocol.escapeValue. */
        echoFields: function (fieldGroups) {
            var text = fieldGroups.map(function (fields) {
                return fields.map(protocol.escapeValue).join(protocol.SEPARATOR);
            }).join("\n");
            return call("$._BSN_.echoFields(" + toJsLiteral(text) + ")")
                .then(function (reply) {
                    var lines = protocol.decodeResults(reply);
                    if (!lines.length || lines[0].status !== "ok") {
                        throw new HostError("echoFields did not return a result line", reply);
                    }
                    return lines[0].payload.split("\n").map(function (line) {
                        return line.split(protocol.SEPARATOR);
                    });
                });
        },

        /* The fresh project index: { items: [{nodeId, binPath, mediaPath}], bins: [binPath] }.
           Bin paths arrive as one field per component and are re-joined here. */
        index: function () {
            return call("$._BSN_.index()").then(function (text) {
                var items = [];
                var bins = [];
                text.split(protocol.LINE).forEach(function (line) {
                    if (!line) { return; }
                    var fields = line.split(protocol.SEPARATOR);
                    if (fields[0] === "bin") {
                        bins.push(protocol.parseBinPath(fields.slice(1)));
                    } else if (fields[0] === "item") {
                        items.push({
                            nodeId: protocol.unescapeValue(fields[1]),
                            mediaPath: protocol.unescapeValue(fields[2]),
                            binPath: protocol.parseBinPath(fields.slice(3))
                        });
                    }
                });
                return { items: items, bins: bins };
            });
        },

        inUse: function () {
            return call("$._BSN_.inUse()").then(function (text) {
                var match = /usedItems=(\d+)/.exec(text);
                return { count: match ? parseInt(match[1], 10) : null, raw: text };
            });
        },

        /* Save the open project. Refused when it has never been saved itself: project.save() would
           raise a Save As dialog that nobody asked for. */
        save: function () {
            return call("$._BSN_.save()").then(function (text) {
                var line = protocol.decodeResults(text)[0];
                if (!line || line.status !== "ok") {
                    throw new HostError("could not save the project: " + ((line && line.payload) || text));
                }
                return { path: line.payload };
            });
        },

        /* Execute actions in chunks, returning { "<actionIndex>": {status, payload} }.
           Results are matched to actions by position inside each chunk. */
        apply: function (actions, chunkSize) {
            var size = chunkSize && chunkSize > 0 ? chunkSize : 20;
            var results = {};
            var chunks = [];
            for (var i = 0; i < actions.length; i += size) {
                chunks.push({ offset: i, actions: actions.slice(i, i + size) });
            }

            var chain = Promise.resolve();
            chunks.forEach(function (chunk) {
                chain = chain.then(function () {
                    var plan = protocol.encodePlan(chunk.actions);
                    return call("$._BSN_.apply(" + toJsLiteral(plan) + ")").then(function (text) {
                        var lines = protocol.decodeResults(text);
                        if (lines.length !== chunk.actions.length) {
                            throw new HostError("expected " + chunk.actions.length + " results, got " +
                                lines.length + " (the batch and its answer must line up)", text);
                        }
                        lines.forEach(function (line, index) {
                            results[chunk.offset + index] = { status: line.status, payload: line.payload, verb: line.verb };
                        });
                    });
                });
            });

            return chain.then(function () { return results; });
        }
    };
}

module.exports = {
    createHost: createHost,
    toJsLiteral: toJsLiteral,
    ESCAPE_VECTORS: ESCAPE_VECTORS,
    HostError: HostError
};
