/*
 * ui.js - everything the panel puts on screen, and nothing about Premiere.
 *
 * Split out from panel-host.js on purpose: this file knows about the DOM, the app knows about the
 * engine, and neither has to be read to understand the other. It is also the only file that has to
 * survive being loaded outside a CEP panel (plain browser, no Node), so it uses no require().
 *
 * Every value that comes from disk - file names, bin names, error text - is inserted with
 * textContent, never innerHTML. A file called `<img onerror=...>` is a file name, not markup.
 */
(function () {
    "use strict";

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) { node.className = className; }
        if (text !== undefined && text !== null) { node.textContent = String(text); }
        return node;
    }

    function button(label, className, onClick) {
        var node = el("button", className || "small", label);
        node.onclick = onClick;
        return node;
    }

    function clear(node) {
        while (node.firstChild) { node.removeChild(node.firstChild); }
    }

    function setText(id, text, kind) {
        var node = document.getElementById(id);
        if (!node) { return; }
        node.textContent = text === undefined || text === null ? "" : String(text);
        if (kind !== undefined) { node.className = kind; }
    }

    /* "1.9s" / "340ms" - a tick's worth of milliseconds is easier to read than four numbers. */
    function ms(value) {
        if (value === undefined || value === null) { return "—"; }
        return value < 1000 ? Math.round(value) + "ms" : (value / 1000).toFixed(1) + "s";
    }

    var REQUIRES = {
        remove: {
            what: function (action) { return "File gone from disk: " + action.rel; },
            why: function (action) {
                return "The mirror put this file in the project" +
                    (action.update && action.update.binPath ? " (bin " + action.update.binPath + ")" : "") +
                    ". The file has been missing long enough that this is a real deletion, not a drive that " +
                    "has not woken up. Nothing is removed unless you say so.";
            },
            yes: { label: "Remove from project", decision: "approve" },
            no: { label: "Keep it", decision: "deny" },
            force: { label: "Remove anyway (it is on a timeline)", decision: "force" }
        },
        changePath: {
            what: function (action) { return "Renamed: " + action.fromRel + "  ->  " + action.rel; },
            why: function () {
                return "Same size and the same timestamp, so this is almost certainly a rename. Re-pointing the " +
                    "existing project item keeps every clip on every timeline linked. Saying no imports the new " +
                    "file as a second item instead and leaves the old one offline.";
            },
            yes: { label: "Point the item at the new file", decision: "approve" },
            no: { label: "Import it as a new item instead", decision: "deny" }
        },
        removeBin: {
            what: function (action) { return "Bin no longer on disk: " + action.binPath; },
            why: function () {
                return "The mirror created this bin and its folder is gone from disk. Deleting a bin is the one " +
                    "thing this build has never done to a real project, so it waits for you.";
            },
            yes: { label: "Delete the bin", decision: "approve" },
            no: { label: "Keep the bin", decision: "deny" }
        }
    };

    function createUi(handlers) {
        var els = {
            pill: document.getElementById("pill"),
            project: document.getElementById("project"),
            numbers: document.getElementById("numbers"),
            approvals: document.getElementById("approvals"),
            needsCount: document.getElementById("needsCount"),
            preview: document.getElementById("preview"),
            autoSummary: document.getElementById("autoSummary"),
            flaggedCard: document.getElementById("flaggedCard"),
            flagged: document.getElementById("flagged"),
            flaggedCount: document.getElementById("flaggedCount"),
            mismatchCard: document.getElementById("mismatchCard"),
            mismatch: document.getElementById("mismatch"),
            mismatchCount: document.getElementById("mismatchCount"),
            conflictsCard: document.getElementById("conflictsCard"),
            conflicts: document.getElementById("conflicts"),
            conflictsCount: document.getElementById("conflictsCount"),
            start: document.getElementById("btnStart"),
            stop: document.getElementById("btnStop"),
            scan: document.getElementById("btnScan"),
            previewBtn: document.getElementById("btnPreview"),
            interval: document.getElementById("interval"),
            clear: document.getElementById("btnClear")
        };

        var logEl = document.getElementById("log");
        if (els.clear && logEl) {
            els.clear.onclick = function () { clear(logEl); };
        }
        if (els.start) { els.start.onclick = function () { handlers.onStart(); }; }
        if (els.stop) { els.stop.onclick = function () { handlers.onStop(); }; }
        if (els.scan) { els.scan.onclick = function () { handlers.onScanNow(); }; }
        if (els.previewBtn) { els.previewBtn.onclick = function () { handlers.onPreview(); }; }
        if (els.interval) {
            els.interval.onchange = function () { handlers.onInterval(parseInt(els.interval.value, 10)); };
        }

        function renderPill(view) {
            var status = view.status || {};
            var text = "stopped";
            var kind = "";
            if (status.running && status.busy) { text = "working"; kind = "busy"; }
            else if (status.running) { text = "watching"; kind = "running"; }
            else if (status.bound === false) { text = "paused"; kind = "paused"; }
            if (status.lastError) { text = "error"; kind = "bad"; }
            els.pill.textContent = text;
            els.pill.className = "pill" + (kind ? " " + kind : "");
        }

        function renderProject(view) {
            var status = view.status || {};
            var binding = view.binding || {};
            var parts = [];
            parts.push(binding.project ? "project: " + binding.project : "project: —");
            if (binding.ok) { parts.push(binding.folderLabel ? "watching " + binding.folderLabel : "watching"); }
            else if (binding.reason) { parts.push(binding.reason); }
            /* A folder the loop could not read is said here as long as it stays that way. */
            var offline = (status.folders || []).filter(function (f) { return f.state === "offline"; });
            if (binding.ok && offline.length) {
                parts.push("offline: " + offline.map(function (f) { return f.label; }).join(", "));
            }
            els.project.textContent = parts.join(" · ");
            els.project.className = binding.ok ? "dim" : "dim";
        }

        function renderNumbers(view) {
            var status = view.status || {};
            var stats = status.stats || {};
            var plan = view.plan;
            var bits = [];
            var t = stats.lastTimings || {};
            bits.push("last cycle " + ms(stats.lastCycleMs));
            if (t.scanMs !== undefined) {
                bits.push("scan " + ms(t.scanMs) + " · index " + ms(t.indexMs) + " · plan " + ms(t.planMs) +
                          (t.applyMs !== undefined ? " · apply " + ms(t.applyMs) : ""));
            }
            if (stats.chunkSize) { bits.push(stats.chunkSize + " per batch"); }
            bits.push("applied " + (stats.applied || 0));
            if (stats.saves) { bits.push(stats.saves + " save" + (stats.saves === 1 ? "" : "s")); }
            if (status.dirty) {
                bits.push("save in " + Math.max(1, Math.round((status.pendingSaveInMs || 0) / 1000)) + "s of quiet");
            }
            if (plan && plan.stats) {
                bits.push(plan.stats.filesOnDisk + " files on disk");
                if (plan.stats.unsettled) { bits.push(plan.stats.unsettled + " still settling"); }
            }
            if (status.lastError) { bits.push("last error: " + status.lastError); }
            els.numbers.textContent = bits.join(" · ");
        }

        function renderApprovals(view) {
            var held = view.plan && view.plan.held ? view.plan.held : [];
            clear(els.approvals);
            els.needsCount.textContent = String(held.length);

            if (!held.length) {
                els.approvals.appendChild(el("div", "dim", "nothing waiting"));
                return;
            }

            held.forEach(function (action) {
                var spec = REQUIRES[action.type];
                var row = el("div", "item");

                if (!spec) {
                    row.appendChild(el("div", "what wrap", action.type + " " + (action.rel || action.binPath || "")));
                    row.appendChild(el("div", "why", "the mirror will not run this unattended"));
                    els.approvals.appendChild(row);
                    return;
                }

                row.appendChild(el("div", "what wrap", spec.what(action)));
                row.appendChild(el("div", "why", spec.why(action)));

                if (view.failureFor && view.failureFor(action)) {
                    row.appendChild(el("div", "why",
                        "Premiere refused this removal: the item is used in a sequence. Removing it anyway leaves " +
                        "that clip offline on that timeline."));
                }

                var acts = el("div", "acts");
                acts.appendChild(button(spec.yes.label, "small", function () {
                    handlers.onApproval(action, spec.yes.decision);
                }));
                acts.appendChild(button(spec.no.label, "small", function () {
                    handlers.onApproval(action, spec.no.decision);
                }));
                if (spec.force && view.failureFor && view.failureFor(action)) {
                    acts.appendChild(button(spec.force.label, "small", function () {
                        handlers.onApproval(action, spec.force.decision);
                    }));
                }
                row.appendChild(acts);
                els.approvals.appendChild(row);
            });
        }

        function renderPreview(view) {
            var plan = view.plan;
            var auto = plan && plan.auto ? plan.auto : [];
            var stats = plan && plan.stats ? plan.stats : {};

            var summary = auto.length + " queued";
            if (stats.imports) { summary += " · " + stats.imports + " import" + (stats.imports === 1 ? "" : "s"); }
            if (stats.binsToCreate) { summary += " · " + stats.binsToCreate + " bin" + (stats.binsToCreate === 1 ? "" : "s"); }
            if (stats.adopts) { summary += " · " + stats.adopts + " already there, left alone"; }
            els.autoSummary.textContent = summary;

            clear(els.preview);
            if (view.planWarnings && view.planWarnings.length) {
                view.planWarnings.forEach(function (warning) {
                    els.preview.appendChild(el("div", "item", "hold on: " + warning));
                });
            }
            if (!auto.length) {
                els.preview.appendChild(el("div", "dim", "nothing to do — the project matches the folder"));
                return;
            }
            auto.slice(0, 10).forEach(function (action) {
                var label = action.type + "  " + (action.rel || action.binPath || "");
                els.preview.appendChild(el("div", "mono wrap", label));
            });
            if (auto.length > 10) {
                els.preview.appendChild(el("div", "dim", "… and " + (auto.length - 10) + " more"));
            }
        }

        /*
         * Files whose contents contradict their name. Premiere picks an importer from the extension,
         * so these can never import, and the fix is a rename - which only a human can decide to do.
         * Naming the file is the whole point: "imported but no project item points at that path" on
         * its own cost a debugging session.
         */
        function renderMismatched(view) {
            var list = (view.plan && view.plan.mismatched) || [];
            els.mismatchCard.hidden = list.length === 0;
            els.mismatchCount.textContent = String(list.length);
            clear(els.mismatch);

            list.forEach(function (entry) {
                var row = el("div", "item");
                row.appendChild(el("div", "what wrap", "Not imported: " + entry.rel));

                var suggested = entry.suggestExtension
                    ? entry.rel.replace(/\.[^./\\]+$/, entry.suggestExtension)
                    : null;
                var why = "The file contains " + entry.detected + " data, but its name says " +
                    (entry.expects || "something else") + ". Premiere chooses its importer from the name, " +
                    "so it cannot read this one.";
                if (suggested) { why += " Rename it to " + suggested + " and it comes in on the next scan."; }
                row.appendChild(el("div", "why wrap", why));
                els.mismatch.appendChild(row);
            });
        }

        function renderFlagged(view) {
            var flagged = view.plan && view.plan.flagged ? view.plan.flagged : [];
            els.flaggedCard.hidden = flagged.length === 0;
            els.flaggedCount.textContent = String(flagged.length);
            clear(els.flagged);
            flagged.forEach(function (entry) {
                var row = el("div", "item");
                row.appendChild(el("div", "what wrap", entry.rel + " — " + entry.reason));
                row.appendChild(el("div", "why", "after " + entry.attempts + " tries: " + (entry.lastError || "no detail")));
                var acts = el("div", "acts");
                acts.appendChild(button("Try again", "small", function () { handlers.onRetry(entry); }));
                row.appendChild(acts);
                els.flagged.appendChild(row);
            });
        }

        var CONFLICT_TEXT = {
            "removed-in-project": "The file is on disk, but no project item points at it any more - you deleted it in " +
                                  "Premiere. The mirror will not import a second copy behind your back.",
            "moved-in-project": "An item the mirror placed has been moved to a different bin. It stays where you put it."
        };

        function renderConflicts(view) {
            var conflicts = view.plan && view.plan.conflicts ? view.plan.conflicts : [];
            els.conflictsCard.hidden = conflicts.length === 0;
            els.conflictsCount.textContent = String(conflicts.length);
            clear(els.conflicts);
            conflicts.forEach(function (entry) {
                var row = el("div", "item");
                row.appendChild(el("div", "what wrap", (entry.rel || "") + " — " + entry.kind));
                row.appendChild(el("div", "why wrap", CONFLICT_TEXT[entry.kind] || entry.detail || ""));
                els.conflicts.appendChild(row);
            });
        }

        function renderButtons(view) {
            var status = view.status || {};
            var ready = !!view.ready;
            if (els.start) { els.start.disabled = !ready || !!status.running; }
            if (els.stop) { els.stop.disabled = !ready || !status.running; }
            if (els.scan) { els.scan.disabled = !ready; }
            if (els.previewBtn) { els.previewBtn.disabled = !ready; }
            if (els.interval) { els.interval.disabled = !ready; }
        }

        function render(view) {
            var safe = view || {};
            renderPill(safe);
            renderProject(safe);
            renderNumbers(safe);
            renderApprovals(safe);
            renderPreview(safe);
            renderMismatched(safe);
            renderFlagged(safe);
            renderConflicts(safe);
            renderButtons(safe);
        }

        return { render: render };
    }

    window.__binsyncUi = { createUi: createUi };
})();
