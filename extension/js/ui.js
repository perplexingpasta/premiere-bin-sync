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
            force: { label: "Remove anyway (also takes it out of sequences)", decision: "force" }
        },
        changePath: {
            what: function (action) {
                return (action.matchedBy === "name" ? "Moved: " : "Renamed: ") + action.fromRel + "  ->  " + action.rel;
            },
            why: function (action) {
                if (action.matchedBy === "name") {
                    return "The project's item for " + action.fromRel + " is offline: that file is gone from disk, and " +
                        "this is the only new file with its name, so it was most likely moved. Re-pointing brings the " +
                        "item back online and keeps every clip on every timeline linked. Saying no imports this file " +
                        "as a second item instead and leaves the old one offline.";
                }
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
        },
        extendSequence: {
            what: function (action) {
                return "Image sequence grew from " + action.fromFrames + " to " + action.frames + " frames: " + action.name;
            },
            why: function (action) {
                return "The clip in the project still has " + action.fromFrames + " frames. Re-reading it keeps the same " +
                    "project item; clips already on a timeline keep their own length. Saying no leaves it as it is " +
                    "until more frames arrive.";
            },
            yes: { label: "Re-read the longer range", decision: "approve" },
            no: { label: "Leave it as it is", decision: "deny" }
        },
        refile: {
            what: function (action) {
                return "Re-file " + action.count + " item" + (action.count === 1 ? "" : "s") + " to match the new settings?";
            },
            why: function (action) {
                var shown = (action.examples || []).join(", ");
                var more = action.count - (action.examples || []).length;
                return "You changed where this watch folder puts its files. These are still where the old settings put " +
                    "them: " + shown + (more > 0 ? " and " + more + " more" : "") + ". Yes moves them (clips on timelines " +
                    "are not affected). No leaves them where they are. New files follow the new settings either way.";
            },
            yes: { label: "Re-file them", decision: "approve" },
            no: { label: "Leave them where they are", decision: "deny" }
        },
        /* screens.md section 4. The second line for other settings: user, 2026-11-28. */
        bigImport: {
            what: function (action, folder) {
                return "Import " + thousands(action.count) + " files from " + (folder.name || "this folder") + "?";
            },
            why: function (action, folder) { return whereTheyGo(folder.settings || {}, action.subfolderBins || 0); },
            examples: function (action) {
                return (action.examples || []).map(function (e) {
                    return (e.binPath ? e.binPath.split("/").join(" ▸ ") + " ▸ " : "") + e.name;
                });
            },
            yes: { label: "Import", decision: "approve", primary: true },
            no: { label: "Change settings first", openSettings: true }
        }
    };

    /* 1840 -> "1,840" */
    function thousands(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }

    /* Where a big import will land, in the words of screens.md section 4. */
    function whereTheyGo(settings, subfolderBins) {
        var target = settings.target || { kind: "root" };
        var mode = settings.subfolders || "nest";
        var place = target.kind === "wrapper" ? "into a new bin \"" + target.binName + "\""
                  : target.kind === "bin" ? "into the bin \"" + target.binPath + "\""
                  : "at the top of the project";
        if (mode === "flatten") { return "They'll all go " + place + "."; }
        if (mode === "ignore") { return "They'll go " + place + ". Its subfolders are skipped."; }
        var kept = subfolderBins === 1 ? "its 1 subfolder kept as a bin" : "its " + subfolderBins + " subfolders kept as bins";
        if (!subfolderBins) { return "They'll go " + place + "."; }
        return "They'll go " + place + ", with " + kept + (target.kind === "root" ? "" : " inside it") + ".";
    }

    function createUi(handlers) {
        var els = {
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
            more: document.getElementById("btnMore"),
            menu: document.getElementById("moreMenu"),
            scan: document.getElementById("btnScan"),
            previewBtn: document.getElementById("btnPreview"),
            activity: document.getElementById("btnActivity"),
            openLog: document.getElementById("btnOpenLog"),
            clear: document.getElementById("btnClear"),
            folders: document.getElementById("folders"),
            folderNote: document.getElementById("folderNote"),
            addFolder: document.getElementById("btnAddFolder"),
            watchProject: document.getElementById("btnWatchProjectFolder"),
            chooseFolder: document.getElementById("btnChooseFolder"),
            pause: document.getElementById("btnPause"),
            statusDot: document.getElementById("statusDot"),
            statusLine: document.getElementById("statusLine"),
            statusText: document.getElementById("statusText"),
            statusAgo: document.getElementById("statusAgo"),
            notSetUp: document.getElementById("notSetUp"),
            foldersCard: document.getElementById("foldersCard")
        };

        var openFolderId = null;            /* the folder whose editor is open */
        var lastView = {};                  /* what the panel was last drawn from */
        var foldersSignature = null;        /* what the folder list was last drawn from */

        var logEl = document.getElementById("log");
        if (els.clear && logEl) {
            els.clear.onclick = function () { clear(logEl); };
        }
        /* The ⋯ menu (screens.md section 3). Escape, a click outside, or a choice closes it. */
        function setMenu(open) {
            if (!els.more || !els.menu) { return; }
            els.menu.hidden = !open;
            els.more.setAttribute("aria-expanded", open ? "true" : "false");
        }
        function menuItem(node, act) {
            if (node) { node.onclick = function () { setMenu(false); act(); }; }
        }
        if (els.more) { els.more.onclick = function () { setMenu(els.menu.hidden); }; }
        if (window.addEventListener) {
            window.addEventListener("keydown", function (e) { if (e && e.key === "Escape") { setMenu(false); } });
            window.addEventListener("click", function (e) {
                for (var at = e && e.target; at; at = at.parentNode) { if (at === els.more || at === els.menu) { return; } }
                setMenu(false);
            });
        }
        menuItem(els.scan, function () { handlers.onScanNow(); });
        menuItem(els.previewBtn, function () { handlers.onPreview(); });
        menuItem(els.openLog, function () { handlers.onOpenLog(); });
        if (els.addFolder) { els.addFolder.onclick = function () { handlers.onAddFolder(); }; }
        if (els.watchProject) { els.watchProject.onclick = function () { handlers.onWatchProjectFolder(); }; }
        if (els.chooseFolder) { els.chooseFolder.onclick = function () { handlers.onAddFolder(); }; }
        var paused = false;
        if (els.pause) { els.pause.onclick = function () { if (paused) { handlers.onResume(); } else { handlers.onPause(); } }; }
        /* Until the Activity view exists (plan phase 6), Activity › shows and hides the log. */
        var footerActivity = document.getElementById("btnFooterActivity");
        var logCard = document.getElementById("logCard");
        if (footerActivity && logCard) {
            footerActivity.onclick = function () { logCard.hidden = !logCard.hidden; };
        }
        menuItem(els.activity, function () { if (logCard) { logCard.hidden = !logCard.hidden; } });

        /* ---------- watch folders ---------- */

        var STATUS_MARK = { watching: "●", paused: "⏸", offline: "○", error: "✖" };

        function targetSummary(f) {
            var t = f.target || {};
            if (t.kind === "wrapper") { return "→ bin " + t.binName; }
            if (t.kind === "bin") { return "→ bin " + t.binPath; }
            return "→ project root" + (f.looseFilesBin ? " (loose files in " + f.looseFilesBin + ")" : "");
        }

        function lastSegment(text) {
            var parts = String(text || "").split(/[\\\/]+/).filter(function (p) { return p.length > 0; });
            return parts.length ? parts[parts.length - 1] : String(text || "");
        }

        function control(tag, name, onChange) {
            var node = el(tag, "");
            node.name = name;
            node.onchange = function () { onChange(node); };
            return node;
        }

        function select(name, options, current, onChange) {
            var node = control("select", name, onChange);
            options.forEach(function (opt) {
                var option = el("option", "", opt.text);
                option.value = opt.value;
                node.appendChild(option);
            });
            node.value = current;                /* after the options exist, or the browser ignores it */
            return node;
        }

        function input(name, value, onChange) {
            var node = control("input", name, onChange);
            node.type = "text";
            node.value = value === undefined || value === null ? "" : String(value);
            return node;
        }

        function checkbox(name, checked, onChange) {
            var node = control("input", name, onChange);
            node.type = "checkbox";
            node.checked = !!checked;
            return node;
        }

        function field(labelText, node) {
            var line = el("div", "row field");
            line.appendChild(el("span", "dim flabel", labelText));
            line.appendChild(node);
            return line;
        }

        function splitList(text, pattern) {
            return String(text || "").split(pattern).map(function (s) { return s.trim(); })
                .filter(function (s) { return s.length > 0; });
        }

        /* Every control writes its one change straight away (the panel saves it to the sidecar). */
        function editorFor(entry) {
            var f = entry.settings;
            var t = f.target || {};
            var save = function (changes) { handlers.onEditFolder(entry.id, changes); };
            var box = el("div", "editor");

            var kind = null;
            var binText = null;
            function targetFromInputs() {
                var text = String(binText.value || "").trim().replace(/^\/+|\/+$/g, "");
                if (kind.value === "wrapper") { return { kind: "wrapper", binName: text || lastSegment(entry.path) }; }
                if (kind.value === "bin") { return { kind: "bin", binPath: text }; }
                return { kind: "root" };
            }
            kind = select("targetKind", [
                { value: "wrapper", text: "a bin named after the folder" },
                { value: "root", text: "the project root" },
                { value: "bin", text: "an existing bin" }
            ], t.kind || "wrapper", function () { save({ target: targetFromInputs() }); });
            binText = input("targetBin", t.kind === "bin" ? t.binPath : (t.kind === "wrapper" ? t.binName : ""),
                function () { save({ target: targetFromInputs() }); });
            box.appendChild(field("Put it in", kind));
            var binLine = field(t.kind === "bin" ? "Bin path (a/b)" : "Bin name", binText);
            binLine.hidden = t.kind === "root";
            box.appendChild(binLine);
            var loose = field("Loose files bin", input("looseFilesBin", f.looseFilesBin, function (node) {
                var text = String(node.value || "").trim();
                save({ looseFilesBin: text || null });
            }));
            loose.hidden = t.kind !== "root";
            box.appendChild(loose);

            box.appendChild(field("Subfolders", select("subfolders", [
                { value: "nest", text: "nest (one bin per subfolder)" },
                { value: "flatten", text: "flatten (all into one bin)" },
                { value: "ignore", text: "ignore (top level only)" }
            ], f.subfolders || "nest", function (node) { save({ subfolders: node.value }); })));

            var labels = [{ value: "", text: "none" }];
            for (var i = 0; i <= 15; i++) { labels.push({ value: String(i), text: "label " + i }); }
            box.appendChild(field("Colour label", select("label", labels,
                f.label === null || f.label === undefined ? "" : String(f.label),
                function (node) { save({ label: node.value === "" ? null : parseInt(node.value, 10) }); })));

            box.appendChild(field("Image sequences", checkbox("imageSequences", f.imageSequences, function (node) {
                save({ imageSequences: !!node.checked });
            })));
            box.appendChild(field("File types", input("allowedExtensions",
                f.allowedExtensions ? f.allowedExtensions.join(", ") : "", function (node) {
                    var list = splitList(node.value, /[,\s]+/);
                    save({ allowedExtensions: list.length ? list : null });
                })));
            box.appendChild(el("div", "dim hint", "empty = the usual media types"));
            box.appendChild(field("Skip folders", input("ignoreFolders", (f.ignoreFolders || []).join(", "), function (node) {
                save({ ignoreFolders: splitList(node.value, /,/) });
            })));
            box.appendChild(el("div", "dim hint", "names, comma-separated; /pattern/ for a pattern"));
            box.appendChild(field("Watching", checkbox("enabled", f.enabled !== false, function (node) {
                save({ enabled: !!node.checked });
            })));

            var acts = el("div", "acts");
            acts.appendChild(button("Stop watching this folder", "small", function () {
                openFolderId = null;
                handlers.onRemoveFolder(entry.id);
            }));
            box.appendChild(acts);
            return box;
        }

        /* "Change settings first" (screens.md section 4): open that folder's settings. */
        function openFolder(id) {
            openFolderId = id;
            renderFolders(lastView);
        }

        function renderFolders(view) {
            var folders = view.folders || { enabled: false, list: [], note: "" };
            if (els.folderNote) {
                els.folderNote.textContent = folders.note || "";
                els.folderNote.className = folders.noteKind || "dim";
            }
            if (!els.folders) { return; }
            var signature = JSON.stringify(folders.list) + "|" + openFolderId;
            if (signature === foldersSignature) { return; }       /* keeps an open editor's typing intact */
            foldersSignature = signature;

            clear(els.folders);
            if (!folders.list.length) {
                els.folders.appendChild(el("div", "dim", folders.enabled ? "no watch folders yet" : ""));
                return;
            }
            folders.list.forEach(function (entry) {
                var f = entry.settings;
                var row = el("div", "item folder");
                row.folderId = entry.id;
                row.onclick = function () {
                    openFolderId = openFolderId === entry.id ? null : entry.id;
                    renderFolders(view);
                };
                row.appendChild(el("div", "what wrap", (STATUS_MARK[entry.status] || "") + " " + entry.name));
                var bits = [entry.path, targetSummary(f), f.subfolders || "nest"];
                if (f.label !== null && f.label !== undefined) { bits.push("label " + f.label); }
                row.appendChild(el("div", "why mono wrap", bits.join(" · ")));
                if (entry.status !== "watching") {
                    row.appendChild(el("div", "why wrap", entry.status + (entry.statusText ? ": " + entry.statusText : "")));
                }
                /* D13: a mirror bin was deleted in the project. Asked on the row itself, and the
                   buttons do not open the editor underneath them. */
                if (entry.binDeleted) {
                    var acts = el("div", "acts");
                    acts.appendChild(button("Recreate", "small", function (e) {
                        if (e && e.stopPropagation) { e.stopPropagation(); }
                        handlers.onRecreate(entry.id);
                    }));
                    acts.appendChild(button("Stop watching", "small", function (e) {
                        if (e && e.stopPropagation) { e.stopPropagation(); }
                        openFolderId = null;
                        handlers.onStopAfterDelete(entry.id);
                    }));
                    row.appendChild(acts);
                }
                els.folders.appendChild(row);
                if (openFolderId === entry.id) { els.folders.appendChild(editorFor(entry)); }
            });
        }

        /* "Stopped watching X": keep the items, or remove them (D11). */
        function plural(n, word) { return n + " " + word + (n === 1 ? "" : "s"); }

        function renderUnwatch(list) {
            list.forEach(function (q) {
                var row = el("div", "item");
                row.appendChild(el("div", "what wrap", "Stopped watching " + q.label));
                if (q.refused.length) {
                    row.appendChild(el("div", "why wrap",
                        "Kept because they are used in a sequence: " + q.refused.join(", ") +
                        ". Removing one anyway leaves its clip offline on that timeline."));
                }
                row.appendChild(el("div", "why wrap",
                    "Its " + plural(q.items, "item") + " and the " + plural(q.bins, "bin") + " the mirror made are still " +
                    "in the project. Keep them (the mirror just forgets this folder), or remove them: an item used in " +
                    "a sequence is kept and asked about again, and a bin holding anything else stays."));
                var acts = el("div", "acts");
                acts.appendChild(button("Keep everything", "small", function () { handlers.onUnwatch(q.id, "keep"); }));
                if (q.items - q.refused.length > 0 || (!q.refused.length && q.bins > 0)) {
                    acts.appendChild(button("Remove " + plural(q.items - q.refused.length, "item") + " and " +
                        plural(q.bins, "bin"), "small", function () { handlers.onUnwatch(q.id, "remove"); }));
                }
                q.refused.forEach(function (rel) {
                    acts.appendChild(button("Remove anyway: " + rel + " (also takes it out of sequences)", "small", function () { handlers.onUnwatch(q.id, "force", rel); }));
                });
                row.appendChild(acts);
                els.approvals.appendChild(row);
            });
        }

        /*
         * The one sentence at the top. Exactly one state wins, and the order of these checks is the
         * spec (plan phase 1): not set up, unsaved, paused, working, needs you, error, offline, up to
         * date. Wording from docs/design/screens.md.
         */
        function statusFor(view) {
            var binding = view.binding || {};
            var folders = view.folders || {};
            var saved = !!binding.projectPath;
            if (!view.ready) { return { dot: "", line: "Starting…", detail: "" }; }
            if (binding.projectPath === "") {
                return { dot: "", line: "Save your project to start", unsaved: true, notSetUp: true,
                     hint: "Press Ctrl + S in Premiere. This panel updates by itself.",
                         detail: "Bin Sync keeps its settings in a small file next to your project, so the project " +
                                 "needs to be saved once." };
            }
            if (saved && folders.enabled && !(folders.list || []).length) {
                return { dot: "amber", line: "Not set up", detail: "This project isn't watching any folders yet.", notSetUp: true };
            }
            if (view.pausedAt) {
                return { dot: "amber", line: "Paused", hint: "Paused since " + clockTime(view.pausedAt),
                         detail: "Nothing new is added while paused. It stays paused for this project until you press " +
                                 "Resume, even after closing Premiere." };
            }
            /* Until Start and Stop go (plan phase 2, where Paused takes over). */
            /* Not running yet: about to start, or nothing here it may mirror (until phase 3 asks about it). */
            if (!view.running) {
                if (binding.ok === false && binding.reason) { return { dot: "amber", line: "Not mirroring", detail: sentence(binding.reason) }; }
                return { dot: "", line: "Starting…", detail: "" };
            }
            var status = view.status || {};
            var mirrored = (folders.list || []).filter(function (f) { return f.status === "watching" || f.status === "offline"; });
            var files = 0;
            mirrored.forEach(function (f) { files += f.files || 0; });
            var counts = plural(files, "file") + " from " + plural(mirrored.length, "folder");
            if (status.adding > 0) {
                return { dot: "blue", line: "Adding " + plural(status.adding, "file") + "…", detail: counts };
            }
            if (status.error) {
                return { dot: "red", line: "Something went wrong while checking",
                         detail: sentence(status.error) + " Bin Sync tries again on the next check." };
            }
            /* Running, but nothing here may be mirrored (until phase 3 asks about it under Needs you). */
            if (status.bound === false) {
                return { dot: "amber", line: "Not mirroring", detail: sentence(binding.reason || "") };
            }
            /* Started, but its first check has not finished yet. */
            if (!status.plan) { return { dot: "", line: "Starting…", detail: "" }; }
            var offline = mirrored.filter(function (f) { return f.status === "offline"; });
            if (offline.length) {
                return { dot: "amber", line: "Up to date", detail: counts, showAgo: true, notes: offline.map(function (f) {
                    return f.name + " is offline. It will carry on when the drive is back. Nothing is removed meanwhile.";
                }) };
            }
            return { dot: "green", line: "Up to date", detail: counts, showAgo: true };
        }

        /* "the project is gone" -> "The project is gone." */
        function sentence(text) {
            var s = String(text).replace(/\.?\s*$/, ".");
            return s.charAt(0).toUpperCase() + s.slice(1);
        }

        function show(id, on) {
            var node = document.getElementById(id);
            if (node) { node.hidden = !on; }
        }

        /*
         * A section is redrawn only when what it would show has changed. Otherwise every check would
         * rebuild it: focus and open lists would be lost, and the status would be read aloud again.
         */
        var drawn = {};
        function changed(section, signature) {
            if (drawn[section] === signature) { return false; }
            drawn[section] = signature;
            return true;
        }

        function renderStatus(view) {
            var s = statusFor(view);
            var binding = view.binding || {};
            if (!changed("status", JSON.stringify([s, view.ready, binding.projectPath]))) { return; }
            if (els.statusLine) { els.statusLine.textContent = s.line; }
            if (els.statusText) { els.statusText.textContent = s.detail; }
            if (els.statusDot) { els.statusDot.className = "dot" + (s.dot ? " " + s.dot : ""); }
            var hint = document.getElementById("statusHint");
            if (hint) { hint.textContent = s.hint || ""; hint.hidden = !s.hint; }
            var note = document.getElementById("statusNote");
            if (note) {
                clear(note);
                (s.notes || []).forEach(function (text) { note.appendChild(el("div", "", text)); });
                note.hidden = !(s.notes && s.notes.length);
            }
            if (els.notSetUp) { els.notSetUp.hidden = !s.notSetUp; }
            if (els.foldersCard) { els.foldersCard.hidden = !!s.notSetUp; }
            /* Unsaved: the drop zone is shown switched off, with nothing but a disabled Choose. */
            show("dropZoneOn", !s.unsaved);
            show("dropZoneOff", !!s.unsaved);
            show("reassure", !s.unsaved);
            if (els.watchProject) { els.watchProject.hidden = !!s.unsaved; }
            var footer = document.getElementById("footerProject");
            if (footer && view.ready) {
                footer.textContent = "Project: " + (binding.projectPath ? lastSegment(binding.projectPath) : "Untitled");
            }
        }

        /* "· last change 2 min ago" (screens.md section 3), in its own span: it changes every minute,
           and that must not redraw or re-announce the status. */
        function renderAgo(view) {
            var s = statusFor(view);
            var text = s.showAgo && view.lastChangeAt ? " · last change " + ago(view.lastChangeAt) : "";
            if (els.statusAgo && changed("ago", text)) { els.statusAgo.textContent = text; }
        }

        /* Under a minute: "just now". Then "5 min ago", "today 10:42", "27 Nov 10:42" (user, 2026-11-28). */
        function ago(at) {
            var ms = Date.now() - at;
            if (ms < 60000) { return "just now"; }
            if (ms < 3600000) { return Math.floor(ms / 60000) + " min ago"; }
            return clockTime(at);
        }

        var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        function clockTime(at) {
            var d = new Date(at);
            var now = new Date(Date.now());
            var hm = (d.getHours() < 10 ? "0" : "") + d.getHours() + ":" + (d.getMinutes() < 10 ? "0" : "") + d.getMinutes();
            var sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
            return (sameDay ? "today" : d.getDate() + " " + MONTHS[d.getMonth()]) + " " + hm;
        }

        function renderApprovals(view) {
            var held = view.plan && view.plan.held ? view.plan.held : [];
            var unwatch = view.unwatch || [];
            var refused = held.map(function (action) { return !!(view.failureFor && view.failureFor(action)); });
            if (!changed("approvals", JSON.stringify([held, unwatch, refused]))) { return; }
            clear(els.approvals);
            els.needsCount.textContent = String(held.length + unwatch.length);

            if (!held.length && !unwatch.length) {
                els.approvals.appendChild(el("div", "dim", "nothing waiting"));
                return;
            }
            renderUnwatch(unwatch);

            held.forEach(function (action) {
                var spec = REQUIRES[action.type];
                var row = el("div", "item");

                if (!spec) {
                    row.appendChild(el("div", "what wrap", action.type + " " + (action.rel || action.binPath || "")));
                    row.appendChild(el("div", "why", "the mirror will not run this unattended"));
                    els.approvals.appendChild(row);
                    return;
                }

                var folder = ((view.folders || {}).list || []).filter(function (f) { return f.id === action.folderId; })[0] || {};
                row.appendChild(el("div", "what wrap", spec.what(action, folder)));
                row.appendChild(el("div", "why", spec.why(action, folder)));
                if (spec.examples) {
                    var box = el("div", "examples mono");
                    spec.examples(action).forEach(function (text) { box.appendChild(el("div", "", text)); });
                    row.appendChild(box);
                }

                if (view.failureFor && view.failureFor(action)) {
                    row.appendChild(el("div", "why",
                        "Premiere refused this removal: the item is used in a sequence. Removing it anyway leaves " +
                        "that clip offline on that timeline."));
                }

                var acts = el("div", "acts");
                /* One answer per question: a double-click, or a late click on the other button
                   before the list redraws, must not answer it a second time. */
                var answered = false;
                function answerWith(decision) {
                    return function () {
                        if (answered) { return; }
                        answered = true;
                        for (var i = 0; i < acts.children.length; i++) { acts.children[i].disabled = true; }
                        handlers.onApproval(action, decision);
                    };
                }
                acts.appendChild(button(spec.yes.label, spec.yes.primary ? "small primary" : "small", answerWith(spec.yes.decision)));
                acts.appendChild(button(spec.no.label, "small", spec.no.openSettings
                    ? function () { openFolder(action.folderId); }
                    : answerWith(spec.no.decision)));
                if (spec.force && view.failureFor && view.failureFor(action)) {
                    acts.appendChild(button(spec.force.label, "small", answerWith(spec.force.decision)));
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
            if (!changed("preview", JSON.stringify([summary, view.planWarnings, auto.length, auto.slice(0, 10).map(function (a) {
                return [a.type, a.rel || a.binPath || ""];
            })]))) { return; }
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
            if (!changed("mismatched", JSON.stringify(list))) { return; }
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
                if (entry.unreadable) {
                    why = "This file looks broken or unfinished: it does not start like any " +
                        (entry.expects || "media") + " file. Premiere would stop and wait on an error box, " +
                        "so it was not sent. Replace it with a good copy and it comes in on the next scan.";
                }
                if (suggested) { why += " Rename it to " + suggested + " and it comes in on the next scan."; }
                row.appendChild(el("div", "why wrap", why));
                els.mismatch.appendChild(row);
            });
        }

        function renderFlagged(view) {
            var flagged = view.plan && view.plan.flagged ? view.plan.flagged : [];
            if (!changed("flagged", JSON.stringify(flagged))) { return; }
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
            if (!changed("conflicts", JSON.stringify(conflicts))) { return; }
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
            if (els.more) { els.more.disabled = !ready; }
            if (els.scan) { els.scan.disabled = !ready; }
            if (els.previewBtn) { els.previewBtn.disabled = !ready; }
            var foldersOn = ready && !!(view.folders && view.folders.enabled);
            /* Nothing to pause in a project that is unsaved or not set up (screens.md section 1). */
            paused = !!view.pausedAt;
            var mirrorable = !!(view.binding && view.binding.projectPath) && !!(view.folders && (view.folders.list || []).length);
            if (els.pause) {
                els.pause.hidden = !mirrorable;
                els.pause.disabled = !ready;
                els.pause.textContent = paused ? "Resume" : "Pause";
                els.pause.className = paused ? "primary" : "";
            }
            if (els.addFolder) { els.addFolder.disabled = !foldersOn; }
            if (els.watchProject) { els.watchProject.disabled = !foldersOn; }
            if (els.chooseFolder) { els.chooseFolder.disabled = !foldersOn; }
        }

        function render(view) {
            var safe = view || {};
            lastView = safe;
            renderStatus(safe);
            renderAgo(safe);
            renderFolders(safe);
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
