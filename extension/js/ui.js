/*
 * ui.js - everything the panel puts on screen, and nothing about Premiere.
 *
 * Split out from panel-host.js on purpose: this file knows about the DOM, the app knows about the
 * engine, and neither has to be read to understand the other. It is also the only file that has to
 * survive being loaded outside a CEP panel (plain browser, no Node), so it uses no require().
 *
 * What it draws is docs/design/screens.md (simple redesign phase 7): the status, the problems line,
 * the question, the bin tree, Settings, Problems and Activity. panel-host.js hands it a view object;
 * the words of the status come from here, everything else is decided there.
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

    /* Writes only what changed, so nothing is re-read aloud or redrawn for nothing. */
    function setText(node, text) {
        var next = text === undefined || text === null ? "" : String(text);
        if (node && node.textContent !== next) { node.textContent = next; }
    }
    function setAttr(node, name, value) {
        if (!node) { return; }
        if (value === null) {
            if (node.getAttribute(name) !== null && node.removeAttribute) { node.removeAttribute(name); }
            return;
        }
        if (node.getAttribute(name) !== String(value)) { node.setAttribute(name, String(value)); }
    }
    function setClass(node, className) { if (node && node.className !== className) { node.className = className; } }

    function thousands(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
    function plural(n, word) { return thousands(n) + " " + word + (n === 1 ? "" : "s"); }

    function lastSegment(text) {
        var parts = String(text || "").split(/[\\\/]+/).filter(function (p) { return p.length > 0; });
        return parts.length ? parts[parts.length - 1] : String(text || "");
    }

    /* "the project is gone" -> "The project is gone." */
    function sentence(text) {
        var s = String(text).replace(/\.?\s*$/, ".");
        return s.charAt(0).toUpperCase() + s.slice(1);
    }

    /* Under a minute: "just now". Then "5 min ago", "today 10:42", "27 Nov 10:42" (user, 2026-11-28). */
    var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    function clockTime(at) {
        var d = new Date(at);
        var now = new Date(Date.now());
        var hm = (d.getHours() < 10 ? "0" : "") + d.getHours() + ":" + (d.getMinutes() < 10 ? "0" : "") + d.getMinutes();
        var sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
        return (sameDay ? "today" : d.getDate() + " " + MONTHS[d.getMonth()]) + " " + hm;
    }
    function ago(at) {
        var ms = Date.now() - at;
        if (ms < 60000) { return "just now"; }
        if (ms < 3600000) { return Math.floor(ms / 60000) + " min ago"; }
        return clockTime(at);
    }

    /* Premiere's 16 colour labels: the swatch the panel draws (screens.md "The colour labels"). */
    var SWATCHES = ["#a68fd9", "#7584e6", "#27b3a2", "#df86e0", "#33a6e3", "#4f9e4f", "#e57a98", "#f0963a",
                    "#9457c9", "#3a63dd", "#1f8b8b", "#d03c8d", "#c6a26f", "#4cbc57", "#8e5f3e", "#e4cc3d"];
    var KINDS = [["video", "Video"], ["audio", "Audio"], ["image", "Image"], ["graphic", "Graphic"], ["sequence", "Sequence"]];

    function createUi(handlers) {
        function $(id) { return document.getElementById(id); }
        var els = {
            views: { main: $("mainView"), problems: $("problemsView"), settings: $("settingsView"), activity: $("activityView") },
            projectName: $("projectName"),
            status: $("status"), statusDot: $("statusDot"), statusLine: $("statusLine"), statusText: $("statusText"),
            statusAgo: $("statusAgo"), statusNote: $("statusNote"),
            problemsLine: $("btnProblems"), problemsText: $("problemsText"), problemsList: $("problemsList"),
            question: $("question"),
            unsaved: $("unsavedBox"),
            bins: $("binsCard"), tree: $("tree"), binsNote: $("binsNote"), openHome: $("btnOpenHome"), colourKey: $("btnColourKey"),
            devTools: $("devTools"),
            pause: $("btnPause"), addFolder: $("btnAddFolder"),
            activityList: $("activityList"), scan: $("btnScan"),
            sequences: $("btnSequences"), dev: $("btnDevTools")
        };
        var lastView = {};

        /* ---------- views: one at a time; Back returns to Main ---------- */

        var current = "main";
        function setView(name) {
            current = name;
            Object.keys(els.views).forEach(function (key) { if (els.views[key]) { els.views[key].hidden = key !== name; } });
            render(lastView);
        }
        function onClick(node, fn) { if (node) { node.onclick = fn; } }
        onClick($("btnSettings"), function () { setView("settings"); });
        onClick(els.colourKey, function () { setView("settings"); });
        onClick($("btnFooterActivity"), function () { setView("activity"); });
        onClick(els.problemsLine, function () { setView("problems"); });
        ["btnProblemsBack", "btnSettingsBack", "btnActivityBack"].forEach(function (id) {
            onClick($(id), function () { setView("main"); });
        });

        var paused = false;
        onClick(els.pause, function () { if (paused) { handlers.onResume(); } else { handlers.onPause(); } });
        onClick(els.addFolder, function () { handlers.onAddFolder(); });
        onClick(els.openHome, function () { handlers.onOpenHome(); });
        onClick(els.scan, function () { handlers.onScanNow(); });
        onClick($("btnActivityOpenLog"), function () { handlers.onOpenLog(); });
        onClick($("btnCopyReport"), function () { handlers.onCopyReport(); });

        /* ---------- the status (screens.md "Shared layout", sections 1-3, 5-9) ---------- */

        /* What the mirror has of the folders it copies, from the tree's top rows. */
        function filesShown(view) {
            var n = 0;
            (view.tree || []).forEach(function (t) { if (t.state === "syncing" || t.state === "offline") { n += t.count || 0; } });
            return n;
        }

        /* Exactly one state wins; the order of these checks is the spec. */
        function statusFor(view) {
            var binding = view.binding || {};
            var tree = view.tree || [];
            if (!view.ready) { return { dot: "", line: "Starting…", detail: "" }; }
            if (binding.projectPath === "") {
                return { dot: "", line: "Save your project to start", unsaved: true,
                         detail: "Bin Sync copies the folder your project is saved in, so save it once (Ctrl + S)." };
            }
            if (view.pausedAt) {
                return { dot: "amber", line: "Paused", paused: true,
                         detail: "Nothing new is added until you press Resume, even after closing Premiere." };
            }
            if (view.question) {
                return { dot: "amber", line: "Waiting for your OK",
                         detail: view.question.kind === "riskyHome" ? "Nothing is copied until you answer." : "Nothing is removed until you answer." };
            }
            var copying = tree.filter(function (t) { return t.state === "syncing" || t.state === "offline"; });
            var homeOff = tree.some(function (t) { return t.isHome && t.state === "skipped"; });
            if (homeOff && !copying.length) {
                return { dot: "amber", line: "Not copying anything", detail: "Turn the home folder back on, or add a folder." };
            }
            var status = view.status || {};
            if (view.running && status.adding > 0) {
                return { dot: "blue pulse", line: "Adding " + plural(status.adding, "file") + "…", detail: view.addingInto || "" };
            }
            if (view.running && status.error) {
                return { dot: "red", line: "Something went wrong while checking", detail: "" };
            }
            if (!view.running) {
                if (binding.ok === false && binding.reason) { return { dot: "amber", line: "Not mirroring", detail: sentence(binding.reason) }; }
                return { dot: "", line: "Starting…", detail: "" };
            }
            if (status.bound === false) { return { dot: "amber", line: "Not mirroring", detail: sentence(binding.reason || "") }; }
            if (!status.plan) { return { dot: "", line: "Starting…", detail: "" }; }
            return { dot: "green", line: "All synced", detail: plural(filesShown(view), "file"), showAgo: true,
                     notes: copying.filter(function (t) { return t.state === "offline"; }).map(function (t) {
                         return t.name + " is offline. Nothing is removed meanwhile.";
                     }) };
        }

        var drawn = {};
        function changed(section, signature) {
            if (drawn[section] === signature) { return false; }
            drawn[section] = signature;
            return true;
        }

        function renderStatus(view, s) {
            if (!changed("status", JSON.stringify(s))) { return; }
            setText(els.statusLine, s.line);
            setText(els.statusText, s.detail);
            setClass(els.statusDot, "dot" + (s.dot ? " " + s.dot : ""));
            setClass(els.status, s.paused ? "paused" : "");
            if (els.statusNote) {
                clear(els.statusNote);
                (s.notes || []).forEach(function (text) { els.statusNote.appendChild(el("div", "", text)); });
                els.statusNote.hidden = !(s.notes && s.notes.length);
            }
        }

        /* "· last change 2 min ago", in its own span: it changes every minute, and that must not
           redraw or re-announce the status. */
        function renderAgo(view, s) {
            var text = s.showAgo && view.lastChangeAt ? " · last change " + ago(view.lastChangeAt) : "";
            if (changed("ago", text)) { setText(els.statusAgo, text); }
        }

        function renderHeader(view) {
            if (!view.ready) { return; }
            var p = (view.binding || {}).projectPath;
            setText(els.projectName, p ? lastSegment(p) : p === "" ? "Untitled" : "");
        }

        /* ---------- the problems line and list (screens.md sections 3 and 4) ---------- */

        function renderProblemsLine(view) {
            var problems = view.problems || [];
            var errors = problems.filter(function (p) { return p.kind === "error"; }).length;
            var files = problems.length - errors;
            var parts = [];
            if (errors) { parts.push("Couldn't check the project"); }
            if (files) { parts.push(plural(files, "file") + " couldn't be added"); }
            if (els.problemsLine) {
                els.problemsLine.hidden = !problems.length;
                setClass(els.problemsLine, "probline" + (errors ? " bad" : ""));
            }
            setText(els.problemsText, parts.join(" · "));
        }

        var PROBLEM_BUTTONS = { retry: ["Try again", "small"], explorer: ["Show in Explorer", "small"],
                                copy: ["Copy details", "small"], hide: ["Hide", "small quiet"] };
        var problemTimes = {};              /* key -> its time line, updated in place */

        /* Disables a row's or a card's buttons for one answer; a false return (Show in Explorer,
           Copy details) means nothing was answered, so they come back on. */
        function answerOnce(box, act) {
            return function () {
                if (box.answered) { return; }           /* one answer for the whole box */
                box.answered = true;
                var buttons = buttonsOf(box);
                var was = buttons.map(function (b) { return b.disabled; });
                buttons.forEach(function (b) { b.disabled = true; });
                if (act() === false) {
                    box.answered = false;
                    buttons.forEach(function (b, i) { b.disabled = was[i]; });
                }
            };
        }

        function buttonsOf(node, out) {
            var list = out || [];
            /* A browser's tagName is upper case, and `children` has no forEach. */
            if (String(node.tagName).toLowerCase() === "button") { list.push(node); }
            var children = node.children || [];
            for (var i = 0; i < children.length; i++) { buttonsOf(children[i], list); }
            return list;
        }

        function renderProblemsList(view) {
            var problems = view.problems || [];
            if (current === "problems" && !problems.length) { setView("main"); return; }
            if (!els.problemsList) { return; }
            var signature = JSON.stringify(problems.map(function (p) { return [p.key, p.text, p.actions]; }));
            if (changed("problems", signature)) {
                clear(els.problemsList);
                problemTimes = {};
                problems.forEach(function (problem) {
                    var item = el("div", "item");
                    item.appendChild(el("p", "", problem.text));
                    var when = el("span", "when", "");
                    item.appendChild(when);
                    problemTimes[problem.key] = when;
                    var row = el("div", "btns");
                    problem.actions.forEach(function (action) {
                        var b = PROBLEM_BUTTONS[action];
                        if (!b) { return; }
                        row.appendChild(button(b[0], b[1], answerOnce(row, function () { return handlers.onProblem(problem, action); })));
                    });
                    item.appendChild(row);
                    els.problemsList.appendChild(item);
                });
            }
            problems.forEach(function (p) { setText(problemTimes[p.key], p.since ? ago(p.since) : ""); });
        }

        /* ---------- the question (screens.md sections 5 and 6) ---------- */

        var FILES_SHOWN = 3;
        var filesOpen = false;
        function renderQuestion(view) {
            var q = view.question;
            if (!els.question) { return; }
            if (!changed("question", JSON.stringify([q, filesOpen]))) { return; }
            els.question.hidden = !q;
            clear(els.question);
            if (!q) { filesOpen = false; return; }
            els.question.appendChild(el("h3", "", q.title));
            els.question.appendChild(el("p", "", q.detail));
            var row = el("div", "btns");
            q.answers.forEach(function (answer) {
                row.appendChild(button(answer.label, answer.primary ? "primary" : "",
                                       answerOnce(row, function () { return handlers.onAnswer(q, answer); })));
            });
            if (q.kind === "massRemoval" && q.files && q.files.length) {
                var toggle = button(filesOpen ? "Hide files" : "Show files", "quiet", function () {
                    filesOpen = !filesOpen;
                    renderQuestion(lastView);
                });
                toggle.setAttribute("aria-expanded", filesOpen ? "true" : "false");
                row.appendChild(toggle);
            }
            els.question.appendChild(row);
            if (filesOpen) {
                var list = el("div", "files mono");
                q.files.slice(0, FILES_SHOWN).forEach(function (f) { list.appendChild(el("div", "", f)); });
                if (q.files.length > FILES_SHOWN) { list.appendChild(el("div", "", "… and " + thousands(q.files.length - FILES_SHOWN) + " more")); }
                els.question.appendChild(list);
            }
        }

        /* ---------- the bin tree (screens.md "The bin tree") ---------- */

        /*
         * Every row is made once and kept, keyed by its folder, so a check that only changes a count
         * changes that count's text and nothing else: open rows, an open menu and the keyboard's
         * place all survive. A closed row's subfolders stay built, just hidden.
         */
        var rows = {};                      /* key -> the row's parts */
        var openRows = {};                  /* key -> open (true) or closed (false) */
        var openMenu = null;                /* the key whose ⋯ menu is open */

        function toggleRow(key) {
            openRows[key] = !openRows[key];
            renderTree(lastView);
        }
        function toggleMenu(key) {
            openMenu = openMenu === key ? null : key;
            renderTree(lastView);
        }
        if (window.addEventListener) {
            window.addEventListener("keydown", function (e) {
                if (e && e.key === "Escape" && openMenu) { openMenu = null; renderTree(lastView); }
            });
            window.addEventListener("click", function (e) {
                if (!openMenu) { return; }
                var parts = rows[openMenu];
                for (var at = e && e.target; at; at = at.parentNode) { if (parts && (at === parts.more || at === parts.menu)) { return; } }
                openMenu = null;
                renderTree(lastView);
            });
        }

        function makeRow(key) {
            var p = { item: el("div", ""), row: el("div", "row"), tg: el("button", "tg"), chev: el("span", "chev"),
                      fold: el("span", "fold"), nm: el("span", "nm"), pill: el("span", "pill"), cnt: el("span", "cnt"),
                      plus: el("span", "plus"), more: el("button", "more", "⋯"), menu: el("div", "menu"),
                      group: el("div", ""), kids: [], menuSignature: null };
            p.item.setAttribute("role", "treeitem");
            p.more.setAttribute("aria-haspopup", "menu");
            p.menu.setAttribute("role", "menu");
            p.menu.hidden = true;
            p.group.setAttribute("role", "group");
            p.tg.appendChild(p.chev);
            p.tg.appendChild(p.fold);
            p.tg.appendChild(p.nm);
            p.tg.appendChild(p.pill);
            p.tg.appendChild(p.cnt);
            p.tg.appendChild(p.plus);
            p.row.appendChild(p.tg);
            p.row.appendChild(p.more);
            p.item.appendChild(p.row);
            p.item.appendChild(p.menu);
            p.item.appendChild(p.group);
            p.tg.onclick = function () { if (p.hasKids) { toggleRow(key); } };
            p.more.onclick = function () { toggleMenu(key); };
            return p;
        }

        function countWords(node) {
            if (node.state === "skipped") { return "not syncing"; }
            if (node.state === "offline") { return "offline · " + plural(node.count, "file") + " kept"; }
            if (node.state === "waiting") { return "waiting for your OK"; }
            if (node.state === "error") { return "not syncing: " + node.statusText; }
            return thousands(node.count);
        }

        function fillMenu(p, node, depth) {
            var skipped = node.state === "skipped";
            var signature = JSON.stringify([skipped, node.isExtra && depth === 0]);
            if (p.menuSignature === signature) { return; }
            p.menuSignature = signature;
            clear(p.menu);
            function item(label, act) {
                var b = button(label, "", function () { openMenu = null; renderTree(lastView); act(); });
                b.setAttribute("role", "menuitem");
                p.menu.appendChild(b);
            }
            item("Open in Explorer", function () { handlers.onOpenFolder(node.id, node.rel); });
            if (skipped) { item("Turn back on", function () { handlers.onTurnBackOn(node.id, node.rel); }); }
            else { item("Stop syncing", function () { handlers.onStopSyncing(node.id, node.rel); }); }
            if (node.isExtra && depth === 0) { item("Remove folder", function () { handlers.onRemoveFolder(node.id); }); }
        }

        /* The rows a list of nodes should show, in order; a container is only re-filled when that
           list changed. */
        function placeChildren(container, p, wanted) {
            var same = wanted.length === p.kids.length && wanted.every(function (n, i) { return n === p.kids[i]; });
            if (same) { return; }
            clear(container);
            wanted.forEach(function (n) { container.appendChild(n); });
            p.kids = wanted;
        }

        function drawNode(node, depth, parentIsHome, seen) {
            seen[node.key] = true;
            var p = rows[node.key] || (rows[node.key] = makeRow(node.key));
            var hasKids = node.children.length > 0 && node.state !== "skipped";
            /* Open at first: the home row and its subfolders; and on the way to a folder filling up. */
            if (openRows[node.key] === undefined) { openRows[node.key] = depth === 0 ? !!node.isHome : depth === 1 && parentIsHome; }
            if (hasKids && node.adding > 0 && node.children.some(function (c) { return c.adding > 0; })) { openRows[node.key] = true; }
            var open = hasKids && openRows[node.key];
            p.hasKids = hasKids;
            setClass(p.item, (node.isHome && depth === 0 ? "home" : "") + (node.state === "skipped" ? " skip" : "") + (open ? " open" : ""));
            setAttr(p.item, "aria-expanded", hasKids ? (open ? "true" : "false") : null);
            setAttr(p.tg, "aria-expanded", hasKids ? (open ? "true" : "false") : null);
            setClass(p.tg, "tg" + (hasKids ? "" : " leaf"));
            setClass(p.chev, "chev" + (hasKids ? " on" : ""));
            if (p.row.style) { p.row.style.paddingLeft = (4 + depth * 14) + "px"; }
            setText(p.nm, node.name);
            setAttr(p.nm, "title", node.name);
            var pill = depth === 0 ? (node.isHome ? "home" : "added") : "";
            setText(p.pill, pill);
            p.pill.hidden = !pill;
            setText(p.cnt, countWords(node));
            var warn = node.state === "offline" || node.state === "waiting" || node.state === "error";
            setClass(p.cnt, "cnt" + (warn ? " warn" : ""));
            var plus = node.adding > 0 && node.state === "syncing" ? "+" + thousands(node.adding) : "";
            setText(p.plus, plus);
            p.plus.hidden = !plus;
            setAttr(p.more, "aria-label", "More for " + node.name);
            setAttr(p.more, "aria-expanded", openMenu === node.key ? "true" : "false");
            fillMenu(p, node, depth);
            p.menu.hidden = openMenu !== node.key;
            p.group.hidden = !open;
            placeChildren(p.group, p, hasKids ? node.children.map(function (c) {
                return drawNode(c, depth + 1, !!node.isHome && depth === 0, seen);
            }) : []);
            return p.item;
        }

        var treeTop = { kids: [] };
        function renderTree(view) {
            if (!els.tree) { return; }
            var seen = {};
            var tree = view.tree || [];
            placeChildren(els.tree, treeTop, tree.map(function (node) { return drawNode(node, 0, false, seen); }));
            Object.keys(rows).forEach(function (key) { if (!seen[key]) { delete rows[key]; } });
            if (openMenu && !seen[openMenu]) { openMenu = null; }
        }

        function renderBins(view, s) {
            var tree = view.tree || [];
            var saved = !!(view.binding && view.binding.projectPath);
            if (els.unsaved) { els.unsaved.hidden = !s.unsaved; }
            if (els.bins) { els.bins.hidden = !(view.ready && saved && tree.length); }
            renderTree(view);
            if (els.openHome) { els.openHome.hidden = !view.homePath; }
            var note = (view.folders && view.folders.note) || "";
            if (els.binsNote) { setText(els.binsNote, note); els.binsNote.hidden = !note; }
            /* The colour key: only while something is being copied (screens.md sections 6 and 9). */
            var copying = tree.some(function (t) { return t.state === "syncing" || t.state === "offline"; });
            if (els.colourKey) { els.colourKey.hidden = !copying; }
            var colours = (view.settings && view.settings.typeColours) || {};
            KINDS.forEach(function (k) {
                var sw = $("key" + k[1]);
                if (sw && sw.style && colours[k[0]] !== undefined) { sw.style.background = SWATCHES[colours[k[0]]]; }
            });
        }

        /* ---------- the footer ---------- */

        function renderFooter(view, s) {
            var ready = !!view.ready;
            var saved = !!(view.binding && view.binding.projectPath);
            paused = !!view.pausedAt;
            var something = (view.tree || []).some(function (t) { return t.state !== "skipped"; });
            if (els.pause) {
                els.pause.hidden = !(saved && (paused || something));
                els.pause.disabled = !ready;
                setText(els.pause, paused ? "Resume" : "Pause");
                setClass(els.pause, paused ? "primary" : "");
            }
            if (els.addFolder) { els.addFolder.disabled = !(ready && view.folders && view.folders.enabled) || !!s.unsaved; }
            if (els.scan) { els.scan.disabled = !ready; }
        }

        /* ---------- Settings (screens.md section 11) ---------- */

        var drawnColours = {};
        KINDS.forEach(function (k) {
            var select = $("col" + k[1]);
            if (!select) { return; }
            select.onchange = function () {
                var label = parseInt(select.value, 10);
                drawnColours[k[0]] = label;
                var sw = $("sw" + k[1]);
                if (sw && sw.style) { sw.style.background = SWATCHES[label]; }
                handlers.onTypeColour(k[0], label);
            };
        });
        function switchOn(node) { return !!node && node.getAttribute("aria-checked") === "true"; }
        onClick(els.sequences, function () {
            var on = !switchOn(els.sequences);
            setAttr(els.sequences, "aria-checked", on ? "true" : "false");
            handlers.onImageSequences(on);
        });
        onClick(els.dev, function () {
            var on = !switchOn(els.dev);
            setAttr(els.dev, "aria-checked", on ? "true" : "false");
            handlers.onDevTools(on);
        });

        function renderSettings(view) {
            var settings = view.settings;
            if (!settings) { return; }
            KINDS.forEach(function (k) {
                var label = settings.typeColours ? settings.typeColours[k[0]] : undefined;
                if (label === undefined || drawnColours[k[0]] === label) { return; }
                drawnColours[k[0]] = label;
                var select = $("col" + k[1]);
                if (select) { select.value = String(label); }
                var sw = $("sw" + k[1]);
                if (sw && sw.style) { sw.style.background = SWATCHES[label]; }
            });
            setAttr(els.sequences, "aria-checked", settings.imageSequences ? "true" : "false");
            setAttr(els.dev, "aria-checked", settings.dev ? "true" : "false");
        }

        /* ---------- Activity (screens.md section 12): a dim time, then the sentence ---------- */

        function renderActivity(view) {
            if (!els.activityList || current !== "activity") { return; }
            var lines = (view.activity || []).map(function (l) { return { kind: l.kind, text: l.text, when: ago(l.at) }; });
            if (!changed("activity", JSON.stringify(lines))) { return; }
            clear(els.activityList);
            lines.forEach(function (l) {
                var row = el("div", "item");
                row.appendChild(el("span", "when", l.when));
                row.appendChild(el("span", l.kind || "", l.text));
                els.activityList.appendChild(row);
            });
        }

        function render(view) {
            var safe = view || {};
            lastView = safe;
            var s = statusFor(safe);
            renderHeader(safe);
            renderStatus(safe, s);
            renderAgo(safe, s);
            renderProblemsLine(safe);
            renderQuestion(safe);
            renderBins(safe, s);
            renderFooter(safe, s);
            renderSettings(safe);
            renderProblemsList(safe);
            renderActivity(safe);
            if (els.devTools) { els.devTools.hidden = !safe.dev; }
        }

        return { render: render };
    }

    window.__binsyncUi = { createUi: createUi };
})();
