/*
 * spike2.js - the step-5 spikes, panel side. DEV ONLY: two buttons in the developer row.
 *
 *   Run spikes   makes throwaway media in %LOCALAPPDATA%\PremiereBinSync\spike2, loads
 *                jsx/spike2.jsx and runs S4, S9, S1, S2, S3, S5 against Premiere, then S6 (file
 *                watching, Node only), S8 (the folder picker: pick any folder) and arms S7 (drag
 *                any folder from Explorer onto the panel). Every answer goes to the log, so the
 *                results can be read from the log file afterwards.
 *   Clean up     deletes the __binsync_spike bin (refused unless everything in it is spike media)
 *                and checks the rest of the project is exactly as it was before the run.
 *
 * Nothing here runs unless a button is pressed. Use it in a throwaway project only.
 */
(function () {
    "use strict";

    var B = window.__binsync;
    var runBtn = document.getElementById("btnSpikes");
    var cleanBtn = document.getElementById("btnSpikeClean");
    var fingerprintBefore = null;
    var dropArmed = false;

    function nodeFs() { return require("fs"); }
    function nodePath() { return require("path"); }

    function spikeDir() {
        return nodePath().join(process.env.LOCALAPPDATA || require("os").tmpdir(), "PremiereBinSync", "spike2");
    }

    function call(expr) {
        return new Promise(function (resolve) { B.evalScript(expr, function (r) { resolve(String(r)); }); });
    }

    function wait(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

    /* ---- throwaway media ------------------------------------------------------------------ */

    var CRC = (function () {
        var table = [];
        for (var n = 0; n < 256; n++) {
            var c = n;
            for (var k = 0; k < 8; k++) { c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); }
            table[n] = c >>> 0;
        }
        return table;
    })();

    function crc32(buf) {
        var c = 0xFFFFFFFF;
        for (var i = 0; i < buf.length; i++) { c = CRC[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); }
        return (c ^ 0xFFFFFFFF) >>> 0;
    }

    function chunk(type, data) {
        var len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
        var body = Buffer.concat([Buffer.from(type, "ascii"), data]);
        var crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
        return Buffer.concat([len, body, crc]);
    }

    /* A solid-colour PNG, w x h, 8-bit RGB. Each frame gets its own shade so motion is visible. */
    function png(w, h, r, g, b) {
        var raw = Buffer.alloc((w * 3 + 1) * h);
        for (var y = 0; y < h; y++) {
            var row = y * (w * 3 + 1);
            raw[row] = 0;
            for (var x = 0; x < w; x++) { raw[row + 1 + x * 3] = r; raw[row + 2 + x * 3] = g; raw[row + 3 + x * 3] = b; }
        }
        var ihdr = Buffer.alloc(13);
        ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
        ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
        return Buffer.concat([
            Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
            chunk("IHDR", ihdr),
            chunk("IDAT", require("zlib").deflateSync(raw)),
            chunk("IEND", Buffer.alloc(0))
        ]);
    }

    /* Half a second of silence, 48 kHz mono 16-bit. */
    function wav() {
        var data = Buffer.alloc(48000);
        var h = Buffer.alloc(44);
        h.write("RIFF", 0); h.writeUInt32LE(36 + data.length, 4); h.write("WAVE", 8);
        h.write("fmt ", 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
        h.writeUInt32LE(48000, 24); h.writeUInt32LE(96000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
        h.write("data", 36); h.writeUInt32LE(data.length, 40);
        return Buffer.concat([h, data]);
    }

    function frameName(i) { return "frame_" + ("00" + i).slice(-3) + ".png"; }

    function writeFrames(dir, from, to) {
        for (var i = from; i <= to; i++) {
            var shade = Math.round(255 * i / 60);
            nodeFs().writeFileSync(nodePath().join(dir, frameName(i)), png(64, 36, shade, 255 - shade, 128));
        }
    }

    function writeBatch(dir, prefix, count) {
        nodeFs().mkdirSync(dir, { recursive: true });
        var out = [];
        for (var i = 1; i <= count; i++) {
            var f = nodePath().join(dir, prefix + ("0" + i).slice(-2) + ".wav");
            nodeFs().writeFileSync(f, wav());
            out.push(f);
        }
        return out;
    }

    function prepare() {
        var dir = spikeDir();
        nodeFs().rmSync(dir, { recursive: true, force: true });
        var frames = nodePath().join(dir, "frames");
        nodeFs().mkdirSync(frames, { recursive: true });
        writeFrames(frames, 1, 30);
        return {
            dir: dir,
            frames: frames,
            first: nodePath().join(frames, frameName(1)),
            plain: writeBatch(nodePath().join(dir, "batch-plain"), "p", 20),
            labelled: writeBatch(nodePath().join(dir, "batch-label"), "l", 20)
        };
    }

    function list(files) { return "[" + files.map(B.q).join(",") + "]"; }

    function ms(line) {
        var m = /\|ms=(\d+)/.exec(line);
        return m ? Number(m[1]) : NaN;
    }

    /* ---- S6: fs.watch inside CEP's Node ------------------------------------------------------ */

    function s6Watch(dir) {
        var root = nodePath().join(dir, "watch");
        nodeFs().mkdirSync(nodePath().join(root, "a", "b"), { recursive: true });
        var events = [];
        var watcher;
        try {
            watcher = nodeFs().watch(root, { recursive: true }, function (kind, name) {
                events.push({ at: Date.now(), kind: kind, name: String(name || "") });
            });
        } catch (e) {
            return Promise.resolve("S6 fs.watch recursive: FAIL|" + e.message);
        }
        var steps = [
            { what: "create a/b/new.txt", look: "new.txt", act: function () { nodeFs().writeFileSync(nodePath().join(root, "a", "b", "new.txt"), "x"); } },
            { what: "rename to a/b/renamed.txt", look: "renamed.txt", act: function () { nodeFs().renameSync(nodePath().join(root, "a", "b", "new.txt"), nodePath().join(root, "a", "b", "renamed.txt")); } },
            { what: "create folder a/c", look: "c", act: function () { nodeFs().mkdirSync(nodePath().join(root, "a", "c")); } },
            { what: "create a/c/deep.txt", look: "deep.txt", act: function () { nodeFs().writeFileSync(nodePath().join(root, "a", "c", "deep.txt"), "x"); } },
            { what: "delete a/b/renamed.txt", look: "renamed.txt", act: function () { nodeFs().unlinkSync(nodePath().join(root, "a", "b", "renamed.txt")); } }
        ];
        var report = [];
        var chain = Promise.resolve();
        steps.forEach(function (step) {
            chain = chain.then(function () {
                var mark = events.length;
                var t0 = Date.now();
                step.act();
                return wait(1000).then(function () {
                    var hit = events.slice(mark).filter(function (e) {
                        var base = e.name.split(/[\\\/]/).pop();
                        return base === step.look;
                    })[0];
                    report.push(step.what + " -> " + (hit ? hit.kind + " '" + hit.name + "' after " + (hit.at - t0) + "ms" : "NO EVENT within 1s"));
                });
            });
        });
        return chain.then(function () {
            watcher.close();
            return "S6 fs.watch recursive: " + report.join(" ; ") + " (" + events.length + " events in all)";
        });
    }

    /* ---- S8 and S7: the folder picker and drag-drop -------------------------------------------- */

    function s8Picker(dir) {
        var cepFs = window.cep && window.cep.fs;
        if (!cepFs || typeof cepFs.showOpenDialogEx !== "function") {
            return "S8 folder picker: FAIL|window.cep.fs.showOpenDialogEx is not there (cep="
                + (window.cep ? "yes" : "no") + ")";
        }
        var r = cepFs.showOpenDialogEx(false, true, "Bin Sync spike S8: choose any folder", dir);
        return "S8 folder picker: err=" + (r && r.err) + " data=" + JSON.stringify(r && r.data);
    }

    function armDrop() {
        if (dropArmed) { return; }
        dropArmed = true;
        window.addEventListener("dragover", function (e) { e.preventDefault(); });
        window.addEventListener("drop", function (e) {
            e.preventDefault();
            var files = (e.dataTransfer && e.dataTransfer.files) || [];
            var first = files[0];
            var p = first ? first.path : undefined;
            var isDir = "?";
            try { isDir = p ? nodeFs().statSync(p).isDirectory() : "?"; } catch (err) { isDir = "stat failed: " + err.message; }
            B.log("S7 drag-drop: files=" + files.length + " path=" + JSON.stringify(p) + " name="
                + JSON.stringify(first && first.name) + " isFolder=" + isDir, p ? "good" : "bad");
        });
    }

    /* ---- the run --------------------------------------------------------------------------- */

    function loadJsx() {
        var base = String(B.toFsPath(B.systemPath("extension")) || "").replace(/[\\\/]+$/, "");
        var source = nodeFs().readFileSync(nodePath().join(base, "jsx", "spike2.jsx"), "utf8");
        return call(source).then(function () { return call("typeof $._BS2_"); });
    }

    function run() {
        runBtn.disabled = true;
        var m;
        B.log("Spikes: making throwaway media in " + spikeDir());
        Promise.resolve().then(function () {
            m = prepare();
            return loadJsx();
        }).then(function (loaded) {
            if (loaded !== "object") { throw new Error("spike2.jsx did not load (typeof $._BS2_ = " + loaded + ")"); }
            return call("$._BS2_.fingerprint()");
        }).then(function (fp) {
            fingerprintBefore = fp;
            B.log("Spikes: project before = " + fp);
            return call("$._BS2_.s4Stills(" + B.q(m.first) + "," + B.q(m.dir) + ")");
        }).then(function (r) {
            B.log("S4 numbered stills: " + r);
            return call("$._BS2_.s9LabelBatch(" + list(m.plain) + ",false," + B.q(m.dir) + ")");
        }).then(function (plain) {
            B.log("S9 batch of 20, no labels: " + plain);
            return call("$._BS2_.s9LabelBatch(" + list(m.labelled) + ",true," + B.q(m.dir) + ")").then(function (lab) {
                B.log("S9 batch of 20, labelled: " + lab);
                B.log("S9 time ratio labelled/plain = " + (ms(lab) / ms(plain)).toFixed(2) + " (pass if <= 1.5)");
            });
        }).then(function () {
            return call("$._BS2_.s1Labels(" + B.q(m.dir) + ")");
        }).then(function (r) {
            B.log("S1 colour labels: " + r);
            return call("$._BS2_.s2ImportDate(" + B.q(m.dir) + ")");
        }).then(function (r) {
            B.log("S2 Import Date column: " + r);
            return call("$._BS2_.s3Event(" + B.q("Bin Sync spike S3: if you can read this in Window > Events, S3 passes.") + ")");
        }).then(function (r) {
            B.log("S3 Events panel: " + r);
            writeFrames(m.frames, 31, 60);
            return wait(1500).then(function () {
                return call("$._BS2_.s5Grow(" + B.q(m.first) + "," + B.q(m.dir) + ")");
            });
        }).then(function (r) {
            B.log("S5 growing sequence (frames 31-60 added): " + r);
            return call("$._BS2_.inventory()");
        }).then(function (r) {
            B.log("Spike bin now holds: " + r);
            return s6Watch(m.dir);
        }).then(function (line) {
            B.log(line);
            B.log(s8Picker(m.dir));
            armDrop();
            B.log("S7: now drag any folder from Explorer onto this panel.", "warn");
            B.log("Spikes done. Look at the __binsync_spike bin, then press Clean up spikes.", "good");
        }).catch(function (e) {
            B.log("Spikes stopped: " + e.message, "bad");
        }).then(function () {
            runBtn.disabled = false;
        });
    }

    function clean() {
        var dir = spikeDir();
        loadJsx().then(function () {
            return call("$._BS2_.cleanup(" + B.q(dir) + ")");
        }).then(function (r) {
            B.log("Spike clean-up: " + r, /^ok\|/.test(r) ? "good" : "bad");
            return call("$._BS2_.fingerprint()");
        }).then(function (fp) {
            var same = fingerprintBefore === null ? "no fingerprint from a run in this session"
                     : (fp === fingerprintBefore ? "identical to before the run" : "DIFFERENT from before the run (" + fingerprintBefore + ")");
            B.log("Spikes: project after = " + fp + " - " + same, fp === fingerprintBefore ? "good" : "warn");
        }).catch(function (e) {
            B.log("Spike clean-up stopped: " + e.message, "bad");
        });
    }

    if (runBtn) { runBtn.onclick = run; }
    if (cleanBtn) { cleanBtn.onclick = clean; }
})();
