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
            status: document.getElementById("status"),
            notSetUp: document.getElementById("notSetUp"),
            foldersCard: document.getElementById("foldersCard")
        };

        var openFolderId = null;            /* the folder whose editor is open */
        var lastView = {};                  /* what the panel was last drawn from */
        var foldersSignature = null;        /* what the folder list was last drawn from */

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
        /* Activity (screens.md section 8): from the footer or the ⋯ menu; Back returns to Main. */
        var activityOpen = false;
        var activity$ = { view: document.getElementById("activityView"), list: document.getElementById("activityList"),
                          back: document.getElementById("btnActivityBack") };
        function setActivity(open) {
            activityOpen = open;
            renderSettings(lastView);
            renderActivity(lastView);
        }
        var footerActivity = document.getElementById("btnFooterActivity");
        if (footerActivity) { footerActivity.onclick = function () { setActivity(true); }; }
        menuItem(els.activity, function () { setActivity(true); });
        if (activity$.back) { activity$.back.onclick = function () { setActivity(false); }; }
        var activityOpenLog = document.getElementById("btnActivityOpenLog");
        if (activityOpenLog) { activityOpenLog.onclick = function () { handlers.onOpenLog(); }; }
        var copyReport = document.getElementById("btnCopyReport");
        if (copyReport) { copyReport.onclick = function () { handlers.onCopyReport(); }; }

        /* ---------- watch folders ---------- */

        function lastSegment(text) {
            var parts = String(text || "").split(/[\\\/]+/).filter(function (p) { return p.length > 0; });
            return parts.length ? parts[parts.length - 1] : String(text || "");
        }

        function splitList(text, pattern) {
            return String(text || "").split(pattern).map(function (s) { return s.trim(); })
                .filter(function (s) { return s.length > 0; });
        }

        /* ---------- a folder's settings (screens.md section 6) ---------- */

        var STATE_WORDS = { watching: "Watching", paused: "Paused", offline: "Offline", error: "Not watched",
                            binDeleted: "Its bin was deleted" };
        var fs$ = {
            view: document.getElementById("folderSettings"),
            main: document.getElementById("mainView"),
            back: document.getElementById("btnBack"),
            name: document.getElementById("fsName"),
            dot: document.getElementById("fsDot"),
            state: document.getElementById("fsState"),
            path: document.getElementById("fsPath"),
            target: document.getElementById("fsTarget"),
            wrapperOption: document.getElementById("fsTargetWrapper"),
            binLine: document.getElementById("fsBinLine"),
            binPath: document.getElementById("fsBinPath"),
            subfolders: document.getElementById("fsSubfolders"),
            example: document.getElementById("fsExample"),
            exampleFile: document.getElementById("fsExampleFile"),
            exampleWhere: document.getElementById("fsExampleWhere")
        };
        /* The settings shown, not saved yet: { target, subfolders }. Kept across redraws (R1). */
        var draft = null;
        var wrapperName = "";

        function copyOf(value) { return JSON.parse(JSON.stringify(value)); }

        /* The draft from the controls. A wrapper keeps the bin name it had (or the folder's name). */
        function targetFromControls() {
            if (fs$.target.value === "wrapper") { return { kind: "wrapper", binName: wrapperName }; }
            if (fs$.target.value === "bin") {
                return { kind: "bin", binPath: String(fs$.binPath.value || "").trim().replace(/^\/+|\/+$/g, "") };
            }
            return { kind: "root" };
        }

        function fillControls(entry) {
            var t = draft.target || {};
            wrapperName = t.kind === "wrapper" ? t.binName : entry.name;
            if (fs$.wrapperOption) { fs$.wrapperOption.textContent = "A bin named \"" + wrapperName + "\""; }
            fs$.target.value = t.kind || "wrapper";
            fs$.binPath.value = t.kind === "bin" ? t.binPath : "";
            fs$.subfolders.value = draft.subfolders || "nest";
            fs$.binLine.hidden = fs$.target.value !== "bin";
        }

        /* "For example" (screens.md section 6): a real file, and where the draft puts it. */
        function drawExample(id) {
            var shown = handlers.exampleFor ? handlers.exampleFor(id, draft) : null;
            fs$.example.hidden = !shown;
            if (!shown) { return; }
            fs$.exampleFile.textContent = shown.file;
            fs$.exampleWhere.textContent = "→ " + shown.where;
        }

        function placementOf(s) { return JSON.stringify([s.target || null, s.subfolders || "nest"]); }

        /* A placement change saves at once, unless it would move items already in the project: then
           it is held right here until Apply and move / New files only / Cancel (L12). */
        function draftChanged() {
            var id = openFolderId;
            var entry = entryOf(lastView, id);
            draft = { target: targetFromControls(), subfolders: fs$.subfolders.value };
            fs$.binLine.hidden = fs$.target.value !== "bin";
            drawExample(id);
            if (!entry) { return; }
            if (placementOf(draft) === placementOf(entry.settings)) { return; }
            if (draft.target.kind === "bin" && !draft.target.binPath) { return; }     /* no path typed yet */
            var asked = draft;
            var changes = { target: draft.target, subfolders: draft.subfolders };
            Promise.resolve(handlers.onPreviewRefile(id, changes)).then(function (count) {
                if (draft !== asked || openFolderId !== id) { return; }               /* changed again since */
                if (count > 0) { setHold({ id: id, changes: changes, count: count }); }
                else { setHold(null); save(id, changes, "deny"); }
            });
        }

        /* Every save from the settings view. A refusal (another folder fills that bin, a bad pattern)
           is said right here, since the folder list is hidden, and the saved values come back. */
        var noteEl = document.getElementById("fsNote");
        function setNote(text) {
            if (!noteEl) { return; }
            noteEl.textContent = text || "";
            noteEl.hidden = !text;
        }
        function save(id, changes, decision) {
            setNote("");
            return Promise.resolve(handlers.onSaveFolder(id, changes, decision)).then(function (result) {
                if (!result || result.ok !== false || openFolderId !== id) { return; }
                resetDraft();
                var entry = entryOf(lastView, id);
                if (entry) { fillMore(entry.settings); }
                setNote("Not saved: " + sentence(result.error));
            });
        }

        /* The re-file hold (screens.md section 6): { id, changes, count } while it is asked. */
        var held = null;
        var holdEl = document.getElementById("fsHold");
        var holdTitle = document.getElementById("fsHoldTitle");
        function setHold(next) {
            held = next;
            if (holdEl) { holdEl.hidden = !held; }
            if (held && holdTitle) {
                holdTitle.textContent = "This moves " + thousands(held.count) + (held.count === 1 ? " item" : " items") +
                                        " already in your project";
            }
        }
        function answerHold(decision) {
            if (!held) { return; }
            var asked = held;
            setHold(null);
            save(asked.id, asked.changes, decision);
        }
        /* Opening the view, Cancel, and Back while held (the user, 2026-11-28): the saved values. */
        function resetDraft() {
            setHold(null);
            var entry = entryOf(lastView, openFolderId);
            if (!entry) { return; }
            draft = { target: copyOf(entry.settings.target || { kind: "wrapper", binName: entry.name }),
                      subfolders: entry.settings.subfolders || "nest" };
            fillControls(entry);
            drawExample(entry.id);
        }
        var applyMove = document.getElementById("btnApplyMove");
        var newOnly = document.getElementById("btnNewOnly");
        var cancelHold = document.getElementById("btnCancelHold");
        if (applyMove) { applyMove.onclick = function () { answerHold("approve"); }; }
        if (newOnly) { newOnly.onclick = function () { answerHold("deny"); }; }
        if (cancelHold) { cancelHold.onclick = resetDraft; }

        /* More options (screens.md section 6). None of these moves items, so each saves at once. */
        var more = {
            toggle: document.getElementById("btnMoreOptions"),
            box: document.getElementById("fsMore"),
            label: document.getElementById("fsLabel"),
            types: document.getElementById("fsTypes"),
            skip: document.getElementById("fsSkip"),
            sequences: document.getElementById("fsSequences")
        };
        function setMore(open) {
            if (more.box) { more.box.hidden = !open; }
            if (more.toggle) { more.toggle.setAttribute("aria-expanded", open ? "true" : "false"); }
        }
        if (more.toggle) { more.toggle.onclick = function () { setMore(more.box.hidden); }; }

        function fillMore(f) {
            more.label.value = f.label === null || f.label === undefined ? "" : String(f.label);
            more.types.value = f.allowedExtensions ? f.allowedExtensions.join(", ") : "";
            more.skip.value = (f.ignoreFolders || []).join(", ");
            more.sequences.checked = !!f.imageSequences;
        }
        function saveNow(changes) { if (openFolderId) { save(openFolderId, changes, null); } }
        if (more.label) {
            more.label.onchange = function () { saveNow({ label: more.label.value === "" ? null : parseInt(more.label.value, 10) }); };
            more.types.onchange = function () {
                var list = splitList(more.types.value, /[,\s]+/).map(function (e) { return e.replace(/^\./, ""); });
                saveNow({ allowedExtensions: list.length ? list : null });
            };
            more.skip.onchange = function () { saveNow({ ignoreFolders: splitList(more.skip.value, /,/) }); };
            more.sequences.onchange = function () { saveNow({ imageSequences: !!more.sequences.checked }); };
        }
        if (fs$.target) { fs$.target.onchange = draftChanged; }
        if (fs$.subfolders) { fs$.subfolders.onchange = draftChanged; }
        if (fs$.binPath) { fs$.binPath.onchange = draftChanged; }

        function entryOf(view, id) {
            return ((view.folders && view.folders.list) || []).filter(function (e) { return e.id === id; })[0] || null;
        }

        /* Only one view shows at a time; Back returns to Main. */
        function showSettings(open) {
            if (fs$.view) { fs$.view.hidden = !open || activityOpen; }
            if (fs$.main) { fs$.main.hidden = !!open || activityOpen; }
            if (activity$.view) { activity$.view.hidden = !activityOpen; }
        }

        function renderSettings(view) {
            var entry = openFolderId ? entryOf(view, openFolderId) : null;
            if (openFolderId && !entry) { openFolderId = null; }    /* the folder is gone */
            showSettings(!!entry);
            if (!entry) { return; }
            var state = rowState(entry, !!view.pausedAt);
            if (fs$.name) { fs$.name.textContent = entry.name; }
            if (fs$.dot) { fs$.dot.className = "dot" + (state.dot ? " " + state.dot : ""); }
            if (fs$.state) { fs$.state.textContent = entry.waiting ? "Waiting for your OK" : STATE_WORDS[entry.status] || ""; }
            if (fs$.path) { fs$.path.textContent = entry.root + " · " + files(entry.files || 0); }
            if (pauseFolderBtn) {
                pauseFolderBtn.textContent = entry.status === "paused" ? "Resume this folder" : "Pause this folder only";
                /* A deleted bin is answered under Needs you (Recreate), not here. */
                pauseFolderBtn.hidden = !!entry.binDeleted;
            }
        }

        /* Stop watching… asks what to do with its items, under Needs you (D11), so back to Main. */
        var stopWatchingBtn = document.getElementById("btnStopWatching");
        if (stopWatchingBtn) {
            stopWatchingBtn.onclick = function () {
                var id = openFolderId;
                if (!id) { return; }
                resetDraft();
                openFolderId = null;
                renderSettings(lastView);
                handlers.onRemoveFolder(id);
            };
        }

        /* Q2: one folder paused, on this machine. */
        var pauseFolderBtn = document.getElementById("btnPauseFolder");
        if (pauseFolderBtn) {
            pauseFolderBtn.onclick = function () {
                var entry = entryOf(lastView, openFolderId);
                if (!entry) { return; }
                if (entry.status === "paused") { handlers.onResumeFolder(entry.id); } else { handlers.onPauseFolder(entry.id); }
            };
        }

        /* "Change settings first" (screens.md section 4), or a row: open that folder's settings. */
        function openFolder(id) {
            openFolderId = id;
            setNote("");
            resetDraft();
            var entry = entryOf(lastView, id);
            if (entry) { fillMore(entry.settings); }
            setMore(false);
            renderSettings(lastView);
        }
        if (fs$.back) {
            fs$.back.onclick = function () {
                resetDraft();
                openFolderId = null;
                renderSettings(lastView);
            };
        }

        function thousands(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
        function files(n) { return thousands(n) + (n === 1 ? " file" : " files"); }

        /* Where a folder's files go, in the row's words (screens.md section 3; the user, 2026-11-28). */
        function whereInto(f) {
            var t = f.target || {};
            if (t.kind === "wrapper") { return "Into bin \"" + t.binName + "\""; }
            if (t.kind === "bin") { return "Into bin \"" + String(t.binPath).split("/").join(" ▸ ") + "\""; }
            return "Into the top of the project";
        }

        /* A row's dot and dim line. The whole mirror paused: grey dots and plain counts (section 7). */
        function rowState(entry, mirrorPaused) {
            if (entry.binDeleted) { return { dot: "amber", line: "Its bin was deleted" }; }
            if (entry.status === "error" && entry.overlaps) { return { dot: "red", line: "Not watched: it overlaps " + entry.overlaps }; }
            if (entry.status === "paused") { return { dot: "", line: "Paused · " + files(entry.files || 0) }; }
            if (mirrorPaused) { return { dot: "", line: whereInto(entry.settings) + " · " + files(entry.files || 0) }; }
            if (entry.waiting) { return { dot: "ring", line: "Waiting for your OK · " + files(entry.waiting) }; }
            if (entry.status === "offline") { return { dot: "amber", line: "Offline · " + files(entry.files || 0) + " kept as they are" }; }
            if (entry.status === "error") { return { dot: "red", line: "Not watched: " + (entry.statusText || "") }; }
            return { dot: "green", line: whereInto(entry.settings) + " · " + files(entry.files || 0) };
        }

        function renderFolders(view) {
            var folders = view.folders || { enabled: false, list: [], note: "" };
            if (els.folderNote) {
                els.folderNote.textContent = folders.note || "";
                els.folderNote.className = folders.noteKind || "dim";
            }
            if (!els.folders) { return; }
            var mirrorPaused = !!view.pausedAt;
            var signature = JSON.stringify(folders.list) + "|" + mirrorPaused;
            if (signature === foldersSignature) { return; }       /* keeps an open editor's typing intact */
            foldersSignature = signature;

            clear(els.folders);
            if (!folders.list.length) {
                els.folders.appendChild(el("div", "dim", folders.enabled ? "no watch folders yet" : ""));
                return;
            }
            folders.list.forEach(function (entry) {
                /* One clickable control per folder (screens.md section 3). */
                var row = el("button", "folderRow");
                row.folderId = entry.id;
                row.onclick = function () { openFolder(entry.id); };
                var state = rowState(entry, mirrorPaused);
                row.appendChild(el("span", "dot" + (state.dot ? " " + state.dot : "")));
                var words = el("span", "words");
                words.appendChild(el("span", "name wrap", entry.name));
                words.appendChild(el("span", "line dim wrap", state.line));
                row.appendChild(words);
                row.appendChild(el("span", "chev", "›"));
                els.folders.appendChild(row);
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
                return { dot: "amber", line: "Paused", paused: true, hint: "Paused since " + clockTime(view.pausedAt),
                         detail: "Nothing new is added while paused. It stays paused for this project until you press " +
                                 "Resume, even after closing Premiere." };
            }
            var status = view.status || {};
            var mirrored = (folders.list || []).filter(function (f) { return f.status === "watching" || f.status === "offline"; });
            /* The home folder switched off, and nothing else to copy (plan phase 2, screens.md section 9). */
            var homeOff = (folders.list || []).some(function (f) { return f.isHome && f.status === "paused"; });
            if (homeOff && !mirrored.length) {
                return { dot: "amber", line: "Not copying anything", detail: "Turn the home folder back on, or add a folder." };
            }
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
            /* Paused: a warm background and a pause sign in place of the dot (screens.md section 7). */
            if (els.status) { els.status.className = s.paused ? "paused" : ""; }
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

        /* Each line: a coloured dot, one plain sentence, a dim time under it. Newest first. */
        var ACTIVITY_DOTS = { good: "green", warn: "amber", bad: "red" };
        function renderActivity(view) {
            if (!activity$.list || !activityOpen) { return; }
            var lines = (view.activity || []).map(function (l) { return { kind: l.kind, text: l.text, when: ago(l.at) }; });
            if (!changed("activity", JSON.stringify(lines))) { return; }
            clear(activity$.list);
            lines.forEach(function (l) {
                var row = el("div", "act");
                row.appendChild(el("span", "dot" + (ACTIVITY_DOTS[l.kind] ? " " + ACTIVITY_DOTS[l.kind] : "")));
                var words = el("div", "words");
                words.appendChild(el("div", "", l.text));
                words.appendChild(el("div", "dim", l.when));
                row.appendChild(words);
                activity$.list.appendChild(row);
            });
        }

        var devTools = document.getElementById("devTools");
        function render(view) {
            var safe = view || {};
            lastView = safe;
            renderStatus(safe);
            renderAgo(safe);
            renderFolders(safe);
            renderSettings(safe);
            renderNeedsYou(safe);
            renderActivity(safe);
            renderButtons(safe);
            if (devTools) { devTools.hidden = !safe.dev; }
        }

        return { render: render };
    }

    window.__binsyncUi = { createUi: createUi };
})();
