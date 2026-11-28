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

    function createUi(handlers) {
        var els = {
            needsYou: document.getElementById("needsYou"),
            needsYouList: document.getElementById("needsYouList"),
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

        var STATUS_MARK = { watching: "●", paused: "⏸", offline: "○", error: "✖", binDeleted: "!" };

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
                /* D13: a mirror bin was deleted in the project. It is asked under Needs you; the row
                   only says why the folder stopped, and it is not Paused (Q2). */
                if (entry.binDeleted) {
                    row.appendChild(el("div", "why wrap", "Its bin was deleted"));
                } else if (entry.status !== "watching") {
                    row.appendChild(el("div", "why wrap", entry.status + (entry.statusText ? ": " + entry.statusText : "")));
                }
                els.folders.appendChild(row);
                if (openFolderId === entry.id) { els.folders.appendChild(editorFor(entry)); }
            });
        }

        function plural(n, word) { return n + " " + word + (n === 1 ? "" : "s"); }

        /*
         * The one sentence at the top. Exactly one state wins, and the order of these checks is the
         * spec (plan phase 1): not set up, unsaved, paused, working, error, needs you, offline, up to
         * date. An error comes before Needs you, so its reason stays on top (user, 2026-11-28); it is
         * also a card in the list. Wording from docs/design/screens.md.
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
            var status = view.status || {};
            var mirrored = (folders.list || []).filter(function (f) { return f.status === "watching" || f.status === "offline"; });
            var files = 0;
            mirrored.forEach(function (f) { files += f.files || 0; });
            var counts = plural(files, "file") + " from " + plural(mirrored.length, "folder");
            if (view.running && status.adding > 0) {
                return { dot: "blue", line: "Adding " + plural(status.adding, "file") + "…", detail: counts };
            }
            if (view.running && status.error) {
                return { dot: "red", line: "Something went wrong while checking",
                         detail: sentence(status.error) + " Bin Sync tries again on the next check." };
            }
            /* screens.md section 5: the number counts cards, not files. */
            var needs = (view.needsYou || []).length;
            if (needs) {
                return { dot: "amber", line: needs === 1 ? "1 thing needs you" : needs + " things need you",
                         detail: "Everything else is up to date · " + plural(files, "file") };
            }
            /* Not running yet: about to start, or nothing here it may mirror. */
            if (!view.running) {
                if (binding.ok === false && binding.reason) { return { dot: "amber", line: "Not mirroring", detail: sentence(binding.reason) }; }
                return { dot: "", line: "Starting…", detail: "" };
            }
            /* Running, but nothing here may be mirrored. */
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

        /*
         * The one Needs you list (plan phase 3, screens.md section 5). The cards and their words come
         * from engine/needsyou.js; this only draws them. A card's answer goes back to panel-host.js
         * with the card, which knows what it acts on.
         */
        var REVIEW_SHOWN = 3;               /* lines in an open Review each… list, then "and N more" */
        var openReviews = {};               /* card key -> its Review each… list is open */

        function buttonsOf(node, out) {
            var list = out || [];
            /* A browser's tagName is upper case, and `children` has no forEach. */
            if (String(node.tagName).toLowerCase() === "button") { list.push(node); }
            var children = node.children || [];
            for (var i = 0; i < children.length; i++) { buttonsOf(children[i], list); }
            return list;
        }

        function cardFor(entry) {
            var box = el("div", entry.kind === "error" || entry.kind === "gaveUp" ? "need bad" : "need");
            box.entryKey = entry.key;
            box.appendChild(el("div", "what wrap", entry.title));
            if (entry.detail) { box.appendChild(el("div", "why wrap", entry.detail)); }
            if (entry.note) { box.appendChild(el("div", "why wrap", entry.note)); }
            if (entry.examples && entry.examples.length) {
                var examples = el("div", "examples mono");
                entry.examples.forEach(function (text) { examples.appendChild(el("div", "", text)); });
                box.appendChild(examples);
            }
            var acts = el("div", "acts");
            /* One answer per card: a double-click, or a late click on another button before the list
               redraws, must not answer it a second time. */
            var answered = false;
            entry.answers.forEach(function (answer) {
                if (answer.decision === "review") {
                    var open = !!openReviews[entry.key];
                    var toggle = button(open ? "Hide list" : answer.label, "small quiet", function () {
                        if (openReviews[entry.key]) { delete openReviews[entry.key]; } else { openReviews[entry.key] = true; }
                        renderNeedsYou(lastView);
                    });
                    toggle.setAttribute("aria-expanded", open ? "true" : "false");
                    acts.appendChild(toggle);
                    return;
                }
                var node = button(answer.label, "small" + (answer.primary ? " primary" : "") + (answer.quiet ? " quiet" : ""), function () {
                    if (answered) { return; }
                    /* "Change settings first" (screens.md section 4) opens that folder's settings. */
                    if (answer.decision === "settings") { openFolder(entry.folderId); return; }
                    answered = true;
                    var buttons = buttonsOf(box);
                    var was = buttons.map(function (b) { return b.disabled; });
                    buttons.forEach(function (b) { b.disabled = true; });
                    /* false: the question is still open (a refused rename, Show in Explorer, Copy
                       details), so the card can be answered again. */
                    if (handlers.onAnswer(entry, answer) === false) {
                        answered = false;
                        buttons.forEach(function (b, i) { b.disabled = was[i]; });
                    }
                });
                acts.appendChild(node);
            });
            box.appendChild(acts);
            if (openReviews[entry.key] && entry.items.length) {
                var review = el("div", "review");
                entry.items.slice(0, REVIEW_SHOWN).forEach(function (item) { review.appendChild(cardFor(item)); });
                if (entry.items.length > REVIEW_SHOWN) {
                    review.appendChild(el("div", "dim", "and " + (entry.items.length - REVIEW_SHOWN) + " more"));
                }
                box.appendChild(review);
            }
            return box;
        }

        function renderNeedsYou(view) {
            var entries = view.needsYou || [];
            if (!els.needsYou || !changed("needsYou", JSON.stringify([entries, openReviews]))) { return; }
            els.needsYou.hidden = !entries.length;
            clear(els.needsYouList);
            entries.forEach(function (entry) { els.needsYouList.appendChild(cardFor(entry)); });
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
            renderNeedsYou(safe);
            renderButtons(safe);
        }

        return { render: render };
    }

    window.__binsyncUi = { createUi: createUi };
})();
