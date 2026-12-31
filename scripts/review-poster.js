"use strict";
// Drive the panel with real mouse clicks in a private headless Chrome and look for layout faults at
// 220/340/420/520px, tall and low. Photoshop, the Epic action and frame commands are simulated; the
// dissolve, opacity, layer and material-copy code is the real plugin code. No Photoshop connection.
// usage: node scripts/review-poster.js <new output folder> [--no-help] [--plugin <folder>]
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { spawn } = require("node:child_process"), { pathToFileURL } = require("node:url");
const { setTimeout: delay } = require("node:timers/promises");
const args = process.argv.slice(2), output = path.resolve(args[0]), noHelp = args.includes("--no-help");
const source = args.includes("--plugin") ? path.resolve(args[args.indexOf("--plugin") + 1]) : path.resolve(__dirname, "../plugin");
fs.mkdirSync(output, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "vfx-review-"));
const modules = {};
for (const folder of ["", "core", "host"]) for (const name of fs.readdirSync(path.join(source, folder))) {
  if (name.endsWith(".js")) modules[[folder, name].filter(Boolean).join("/")] = fs.readFileSync(path.join(source, folder, name), "utf8");
}
const liquifyMessage = /step\("play-epic", ("[^"]*")\)/.exec(modules["host/epic-flow-map.js"])[1];
const notAdded = /new Error\("(Not added\.[^"]*)"\)/.exec(modules["host/frame-sequence.js"])?.[1] || "Select a single frame to edit.";
modules["host/epic-flow-map.js"] = `exports.makeEpicFlowMap=()=>async({cancelled,stage,status})=>{
  if(!window.sim.docs.length) throw Error("Open a document at the flowmap size first.");
  stage("play-epic"); status(${liquifyMessage}); await window.sim.work(cancelled); };`;
modules["host/frame-sequence.js"] = `exports.makeFrameSequence=()=>async(mode,{cancelled})=>{ const sim=window.sim; if(!sim.docs.length) throw Error("Open a document first.");
  if(sim.docs[0].mode!=="RGB") throw Error("Change the document to RGB mode");
  await sim.work(cancelled); sim.calls.push("sequence-"+mode);
  return mode==="insert" ? "Draw on layer ‘Frame 05’, added at frame 3." : mode ? "Placed 4 frames on a 2×2 sheet layer. To edit frames, hide the sheet." : "Draw on Frame 01."; };`;
const material = fs.readFileSync(path.join(source, "resources/unreal-flow-material.t3d"), "utf8");

function mount(modules, material) {
  let serial = 7, layerSerial = 200, notify = () => {}, registration;
  const layer = (id, name, extra = {}) => {
    const item = { id, name, kind: "normal", visible: true, opacity: 100, ...extra };
    return item;
  };
  const sim = window.sim = { docs: [], calls: [], fail: "", delay: 0, clip: "", clipFails: false, nested: true };
  sim.work = async cancelled => {
    for (let waited = 0; waited < sim.delay; waited += 20) {
      if (cancelled()) { const error = Error("The operation was cancelled."); error.name = "AbortError"; throw error; }
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    if (sim.fail) throw Error(sim.fail);
  };
  const background = () => layer(1, "Background", { isBackgroundLayer: true });
  const stacks = {
    empty: () => [background()],
    layers: () => [layer(4, "03"), layer(3, "02"), layer(2, "01"), background()],
    many: () => [...Array.from({ length: 24 }, (_, i) => layer(100 + i, String(24 - i).padStart(2, "0"))), background()],
    over: () => [...Array.from({ length: 34 }, (_, i) => layer(100 + i, String(34 - i).padStart(2, "0"))), background()],
    groups: () => [{ id: 20, name: "Flame frames", kind: "group", visible: true, layers: [layer(5, "Smoke ring"), layer(6, "Explosion_silhouette_final_version_with_a_very_long_name_v012")] },
      layer(3, "02"), layer(7, "Hidden sketch", { visible: false }), layer(8, "Locked guide", { locked: true }), layer(9, "Title text", { kind: "text" }),
      { id: 21, name: "Empty group", kind: "group", visible: true, layers: [] }, background()]
  };
  const flat = list => list.flatMap(item => [item, ...flat(item.layers || [])]);
  sim.open = (kind = "layers", mode = "RGB", bits = 8) => {
    const doc = { id: ++serial, name: "Explosion_v012.psd", width: 64, height: 64, mode, bitsPerChannel: bits, layers: stacks[kind](), activeLayers: [], activeHistoryState: { id: 1 },
      async createPixelLayer({ name }) { const next = layer(++layerSerial, name); this.layers.unshift(next); this.activeLayers = [next]; return next; },
      async createLayerGroup({ name, fromLayers }) { const group = { id: ++layerSerial, name, kind: "group", visible: true, layers: fromLayers };
        this.layers = [group, ...this.layers.filter(item => !fromLayers.includes(item))]; this.activeLayers = [group]; return group; } };
    sim.docs = [doc, ...sim.docs]; notify("open");
  };
  sim.paint = (...names) => { for (const name of names) sim.docs[0].layers.unshift(layer(++layerSerial, name)); };
  sim.emit = name => notify(name);
  sim.close = () => { sim.docs = sim.docs.slice(1); notify("close"); };
  sim.convert = mode => { sim.docs[0].mode = mode; notify("convertMode"); };
  const canvasFor = imageData => {
    const canvas = document.createElement("canvas"); canvas.width = imageData.width; canvas.height = imageData.height;
    const context = canvas.getContext("2d"), image = context.createImageData(canvas.width, canvas.height);
    for (let i = 0; i < canvas.width * canvas.height; i++) { for (let c = 0; c < 3; c++) image.data[i * 4 + c] = imageData.data[i * 3 + c]; image.data[i * 4 + 3] = 255; }
    context.putImageData(image, 0, 0); return canvas;
  };
  const ps = { app: { get documents() { return sim.docs; }, get activeDocument() { return sim.docs[0] || null; } },
    constants: { DocumentMode: { RGB: "RGB" }, BitsPerChannelType: { EIGHT: 8, SIXTEEN: 16 }, LayerKind: { NORMAL: "normal", GROUP: "group" }, ElementPlacement: { PLACEBEFORE: "before" } },
    core: { async executeAsModal(fn) {
      let saved;
      return fn({ isCancelled: false, hostControl: {
        async suspendHistory() { saved = sim.docs[0].layers.slice(); await new Promise(resolve => setTimeout(resolve, sim.delay)); return 1; },
        async resumeHistory(_, commit) { if (!commit) sim.docs[0].layers = saved; } } });
    } },
    action: { async batchPlay([command]) {
      if (command._obj === "select") sim.docs[0].activeLayers = flat(sim.docs[0].layers).filter(item => item.id === command._target[0]._id);
      return [{}];
    }, async addNotificationListener(_, callback) { notify = callback; }, async removeNotificationListener() { notify = () => {}; } },
    imaging: {
      // Stacked squares: nested while sim.nested, otherwise each later drawing sticks out to one side.
      async getPixels({ layerID }) {
        const ids = flat(sim.docs[0].layers).filter(item => item.kind === "normal" && !item.isBackgroundLayer).map(item => item.id).reverse(), k = ids.indexOf(layerID);
        const size = sim.nested ? Math.max(8, 56 - k * 8) : 24, left = sim.nested ? (64 - size) / 2 : 4 + k * 12;
        return { sourceBounds: { left, top: (64 - size) / 2 }, imageData: { width: size, height: size, components: 4, componentSize: 8, colorSpace: "RGB",
          async getData() { return new Uint8Array(size * size * 4).fill(sim.blank?.includes(layerID) ? 0 : 255); }, dispose() {} } };
      },
      async createImageDataFromBuffer(data, info) { return { data, width: info.width, height: info.height, dispose() {} }; },
      async putPixels() { sim.calls.push("putPixels"); },
      async encodeImageData({ imageData }) { return canvasFor(imageData).toDataURL("image/jpeg").split(",")[1]; }
    } };
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { async writeText(text) {
    if (sim.clipFails) throw Error("denied"); sim.clip = text; } } });
  const uxp = { entrypoints: { setup(value) { registration = value; } }, storage: { formats: { utf8: "utf8" }, localFileSystem: { async getPluginFolder() {
    return { async getEntry() { return { async getEntry() { return { async read() { return material; } }; } }; } };
  }, getNativePath: () => "review" } } };
  const cache = {};
  function load(id) {
    if (cache[id]) return cache[id].exports;
    const module = cache[id] = { exports: {} };
    new Function("require", "module", "exports", modules[id])(name => {
      if (name === "uxp") return uxp;
      if (name === "photoshop") return ps;
      const item = new URL(name, "https://fixture.invalid/" + id).pathname.slice(1);
      return load(item.endsWith(".js") ? item : item + ".js");
    }, module, module.exports);
    return module.exports;
  }
  sim.actions = [];
  const log = console.log.bind(console);
  console.log = (line, ...rest) => { const found = /map-action (\{.*\})/.exec(line); if (found) { const item = JSON.parse(found[1]); if (item.outcome === "accepted") sim.actions.push(item.action); } log(line, ...rest); };
  load("bootstrap.js"); registration.panels.vfxTools.show(document.body);
  sim.menu = id => registration.panels.vfxTools.invokeMenu(id);
}

// Runs in the page: every fault is something a person would see.
function audit() {
  const faults = [], shown = element => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
  const name = element => element.id || element.className || element.tagName;
  const panel = document.getElementById("vfx-panel");
  for (const element of panel.querySelectorAll("*")) {
    if (!shown(element) || ["SELECT", "TEXTAREA", "OPTION", "INPUT", "IMG"].includes(element.tagName)) continue;
    const box = element.getBoundingClientRect();
    if (element.closest(".art")) continue;
    if (box.right > innerWidth + 0.5 || box.left < -0.5) faults.push("outside " + name(element));
    else if (element.clientWidth && element.scrollWidth > element.clientWidth + 1) faults.push("too wide for its box " + name(element));
    if ((element.matches(".cardMain, .cardText, .btn")) && element.scrollHeight > element.clientHeight + 1) faults.push("cut off " + name(element));
  }
  const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!shown(parent) || ["OPTION", "TEXTAREA", "SELECT"].includes(parent.tagName)) continue;
    // Layer names are the user's own text, so an unbreakable one may wrap inside itself.
    const userText = parent.closest(".nameCell");
    let offset = 0;
    for (const segment of node.data.split("\n")) {
      const lines = [];
      for (const match of segment.matchAll(/[^\s\u200b]+/g)) {
        const range = document.createRange(); range.setStart(node, offset + match.index); range.setEnd(node, offset + match.index + match[0].length);
        const tops = [...new Set([...range.getClientRects()].map(rect => Math.round(rect.top)))];
        if (!tops.length) continue;
        if (tops.length > 1 && !userText) faults.push("word broken: " + match[0]);
        const line = lines.find(item => Math.abs(item.top - tops[0]) < 4);
        if (line) line.words++; else lines.push({ top: tops[0], words: 1 });
      }
      if (!userText && lines.length > 1 && lines.at(-1).words === 1) faults.push("one word alone on the last line: " + segment);
      offset += segment.length + 1;
    }
  }
  const controls = [...panel.querySelectorAll(".btn, .cardTitle, .cardSub, .stepTitle, #status, #pageTitle, #drawGuide, .art, #homeFooter")].filter(shown);
  for (let i = 0; i < controls.length; i++) for (let j = i + 1; j < controls.length; j++) {
    const a = controls[i], b = controls[j];
    if (a.contains(b) || b.contains(a)) continue;
    const x = a.getBoundingClientRect(), y = b.getBoundingClientRect();
    const scrolled = element => !document.getElementById("scrollArea").contains(element);
    if (scrolled(a) !== scrolled(b)) continue;
    if (x.width && y.width && x.left < y.right - 1 && y.left < x.right - 1 && x.top < y.bottom - 1 && y.top < x.bottom - 1) faults.push("overlap " + name(a) + " / " + name(b));
  }
  if (/[\uac00-\ud7a3]/.test(document.body.innerText)) faults.push("Korean text on screen");
  // A control that grows on focus or hover can slide out from under the pointer and lose the click.
  for (const element of panel.querySelectorAll(".btn, .cardMain")) {
    if (!shown(element)) continue;
    const rect = () => { const r = element.getBoundingClientRect(); return [r.width, r.height, r.left, r.top].map(Math.round).join(); };
    const before = rect(); element.focus({ preventScroll: true });
    if (rect() !== before) faults.push("moves on focus " + name(element));
    element.blur();
  }
  const box = document.getElementById("feedbackScroll");
  if (innerHeight >= 600 && shown(box) && box.scrollHeight > box.clientHeight + 1) faults.push("part of the message is scrolled out of sight");
  const scroll = document.getElementById("scrollArea"), status = document.getElementById("status");
  return { faults: [...new Set(faults)], scrolls: scroll.scrollHeight > scroll.clientHeight + 1, status: status.textContent };
}

const help = noHelp ? "<style>.hint,.cardSub{visibility:hidden}</style>" : "";
const page = fs.readFileSync(path.join(source, "index.html"), "utf8")
  .replace("<head>", '<head><base href="' + pathToFileURL(source + path.sep).href + '">')
  .replace('<script src="bootstrap.js"></script>', help + "<script>(" + mount.toString() + ")(" + JSON.stringify(modules).replace(/</g, "\\u003c") + "," + JSON.stringify(material).replace(/</g, "\\u003c") + ");</script>");
const fixtureFile = path.join(output, "fixture.html");
fs.writeFileSync(fixtureFile, page);
const chrome = path.join(process.env.ProgramFiles, "Google/Chrome/Application/chrome.exe");
const browser = spawn(chrome, ["--headless", "--disable-gpu", "--no-first-run", "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank"],
  { windowsHide: true, stdio: "ignore" });
async function until(fn, what) {
  for (let i = 0; i < 100; i++) { const value = await fn(); if (value) return value; await delay(50); }
  throw Error("timed out: " + what);
}

// Steps: a string runs in the page, {click} is a real mouse click, {wait} holds, {expect} checks the screen.
const open = (...options) => "sim.open(" + options.map(JSON.stringify).join(",") + ")";
const click = (target, extra) => ({ click: target, ...extra });
const expect = (expression, what) => ({ expect: expression, what });
const text = id => `document.getElementById("${id}").textContent`;
const shownId = id => `document.getElementById("${id}").getClientRects().length > 0`;
// Idle: the operation has finished, as a person would see from the buttons becoming usable again.
const idle = expect(`document.getElementById("homeButton").getAttribute("aria-disabled") !== "true"`, "work finished");
const onHome = expect(shownId("openDissolve"), "home is shown");
const dissolveIn = [open("layers"), click("openDissolve")];
const scenarios = {
  "01-home": [onHome],
  "02-dissolve-no-document": [click("openDissolve"), expect(`${text("emptyMessage")}.includes("Open or")`, "asks for a document")],
  "03-dissolve-not-rgb": [open("layers", "Grayscale"), click("openDissolve"), expect(`${text("emptyMessage")}.includes("RGB")`, "asks for RGB")],
  "03b-dissolve-32bit": [open("layers", "RGB", 32), click("openDissolve"), expect(`${text("emptyMessage")}.includes("16 Bits")`, "asks for 8/16")],
  "04-dissolve-no-layers": [open("empty"), click("openDissolve"), expect(`sim.docs[0].layers.length === 2`, "adds one blank layer only when there is none")],
  "05-dissolve-ready": [...dissolveIn, expect(`sim.docs[0].layers.length === 4`, "adds no layer"), expect(`document.querySelectorAll("#frames input:checked").length === 3`, "all drawings checked")],
  "06-dissolve-distributed": [...dissolveIn, click("autoOpacity"), expect(`document.getElementById("exportSDF").getAttribute("uxp-variant") === "cta"`, "Create is next")],
  "07-dissolve-success": [...dissolveIn, click("autoOpacity"), click("exportSDF"), expect(`${text("status")}.includes("Added")`, "success shown")],
  "08-dissolve-failure": [...dissolveIn, "sim.nested=false", click("exportSDF"), expect(`${text("status")}.includes("outside")`, "failure shown"),
    expect(`document.getElementById("preview").src.startsWith("data:image/jpeg")`, "problem preview shown"),
    expect(`${text("previewLabel")}.startsWith("Outside")`, "preview is labelled")],
  "08d-dissolve-empty-layer": [...dissolveIn, "sim.blank=[sim.docs[0].layers[0].id]", click("exportSDF"), expect(`${text("status")}.includes("empty")`, "names the empty layer")],
  "08e-dissolve-all-empty": [open("many"), click("openDissolve"), "sim.blank=sim.docs[0].layers.map(layer => layer.id)", click("exportSDF"), expect(`${text("status")}.includes("more")`, "short list")],
  "08b-dissolve-retry": [...dissolveIn, "sim.nested=false", click("exportSDF"), "sim.nested=true", click("exportSDF"), expect(`${text("status")}.includes("Added")`, "retry succeeds"),
    expect(`!document.getElementById("preview").src.startsWith("data:")`, "old preview cleared")],
  "08c-dissolve-failure-long-name": [open("groups"), click("openDissolve"), "sim.nested=false", click("exportSDF"), expect(`${text("status")}.includes("goes")`, "names the layers"),
    expect(`document.getElementById("exportSDF").getAttribute("uxp-variant") === "cta" && document.getElementById("autoOpacity").getAttribute("uxp-variant") === "secondary"`, "only Create is highlighted")],
  "09-dissolve-many-layers": [open("many"), click("openDissolve"), expect(`document.querySelectorAll("#frames input:checked").length === 24`, "24 checked")],
  "09b-dissolve-over-32": [open("over"), click("openDissolve"), expect(`${text("status")}.includes("32")`, "explains the limit")],
  "09c-dissolve-folders": [open("groups"), click("openDissolve"), click(".groupToggle"), click(".groupToggle"), expect(`document.querySelectorAll("#frames input:checked").length === 4`, "folder contents and top drawing checked")],
  "09d-dissolve-select-all-off": [...dissolveIn, click("selectAll"), expect(`document.getElementById("autoOpacity").getAttribute("aria-disabled") === "true"`, "steps disabled"), click("autoOpacity"), expect(`${text("status")} === ""`, "disabled click does nothing")],
  "09e-dissolve-painted-after-waiting": [click("openDissolve"), open("empty"), "sim.paint('Layer 1','Layer 1 copy')", click("refresh"),
    expect(`document.querySelectorAll("#frames input:checked").length === 2 && document.querySelectorAll("#frames input").length === 2`, "both drawings checked, no box on Background"),
    expect(`document.getElementById("autoOpacity").getAttribute("aria-disabled") !== "true"`, "steps usable")],
  "09f-dissolve-unchecked-stays": [...dissolveIn, click(".layerRow:not(.layerHead) input"), "sim.paint('04')", click("refresh"),
    expect(`[...document.querySelectorAll("#frames input")].map(box => box.checked).join() === "true,false,true,true"`, "new one checked, unchecked one stays off")],
  "09g-dissolve-auto-refresh": [...dissolveIn, "sim.paint('04')", "sim.emit('make')", { wait: 400 },
    expect(`document.querySelectorAll("#frames input:checked").length === 4`, "the new layer is listed and checked without Refresh")],
  "10-dissolve-doc-switch": [...dissolveIn, open("many"), { wait: 400 },
    expect(`document.querySelectorAll("#frames .layerRow").length === 25`, "new document listed without Refresh"),
    expect(`document.querySelectorAll("#frames input:checked").length === 24`, "its drawings are checked")],
  "10b-dissolve-doc-close": [...dissolveIn, "sim.close()", expect(`${text("emptyMessage")}.includes("Open or")`, "waits after close"), open("layers"), expect(shownId("frames"), "comes back")],
  "10c-dissolve-close-while-working": [...dissolveIn, "sim.delay=300", click("autoOpacity", { settle: 30 }), "sim.close()", { wait: 600 },
    expect(`${text("emptyMessage")}.includes("Open or")`, "ends on the waiting screen")],
  "11-flowmap-no-document": [click("openFlow"), expect(`${text("status")}.includes("Open a document")`, "asks for a document")],
  "11b-flowmap-working": [open("layers"), "sim.delay=5000", click("openFlow", { settle: 100 }), expect(`${text("status")}.includes("Liquify")`, "progress shown")],
  "11c-flowmap-success": [open("layers"), click("openFlow"), expect(`${text("status")}.includes("Done")`, "done shown")],
  "11d-flowmap-retry": [click("openFlow"), open("layers"), click("openFlow"), expect(`${text("status")}.includes("Done")`, "retry succeeds")],
  "12-material-success": [click("copyUnrealMaterial"), expect(`sim.clip.startsWith("Begin Object")`, "copied"), expect(`${text("status")}.includes("Copied")`, "success shown"), onHome],
  "13-material-failure": ["sim.clipFails=true", click("copyUnrealMaterial"), expect(`${text("status")}.includes("failed")`, "failure shown"), onHome],
  "13b-material-retry": ["sim.clipFails=true", click("copyUnrealMaterial"), "sim.clipFails=false", click("copyUnrealMaterial"), expect(`${text("status")}.includes("Copied")`, "retry succeeds")],
  "14-sequence-no-document": [click("openSequence"), expect(`${text("status")}.includes("Open a document")`, "asks for a document"), onHome],
  "14b-sequence-not-rgb": [open("layers", "Grayscale"), click("openSequence"), expect(`${text("status")}.includes("RGB")`, "asks for RGB"), onHome],
  "15-sequence-ready": [open("layers"), click("openSequence"), expect(shownId("insertSequence"), "sequence screen")],
  "16-sequence-success": [open("layers"), click("openSequence"), click("exportSequence"), expect(`${text("status")}.includes("Placed")`, "done shown")],
  "17-sequence-failure": [open("layers"), click("openSequence"), "sim.fail=" + JSON.stringify(notAdded), click("insertSequence"), expect(`${text("status")}.includes(${JSON.stringify(notAdded.split(" ")[0])})`, "failure shown"),
    "sim.fail=''", click("insertSequence"), "sim.fail=" + JSON.stringify(notAdded), click("insertSequence")],
  "17b-sequence-cancel": [open("layers"), click("openSequence"), "sim.delay=1000", click("exportSequence", { settle: 100 }), click("cancel"), { wait: 200 },
    expect(`${text("status")}.includes("cancelled")`, "cancel shown"), "sim.delay=0", click("exportSequence"), expect(`${text("status")}.includes("Placed")`, "retry after cancel")],
  "17c-sequence-double-click": [open("layers"), click("openSequence"), "sim.delay=300", click("insertSequence", { settle: 20 }), click("insertSequence", { settle: 20 }), click("homeButton", { settle: 20 }),
    { wait: 500 }, expect(`sim.calls.filter(x => x === "sequence-insert").length === 1`, "one insert only"), expect(shownId("insertSequence"), "stays while working")],
  "18-advanced": [...dissolveIn, "sim.menu('advancedBody')", click("compareToggle"), click("closeAdvanced"), "sim.menu('advancedBody')"],
  "19-advanced-failure": ["sim.menu('advancedBody')", click("compareToggle"), click("calculate"), expect(`${text("status")}.length > 0`, "reason shown")],
  "20-diagnostics": ["sim.menu('diagnosticsBody')"],
  "21-round-trip": [open("layers"), click("openDissolve"), click("autoOpacity"), idle, click("exportSDF"), idle, click("homeButton"), onHome,
    click("openSequence"), idle, click("insertSequence"), idle, click("exportSequence"), idle, click("homeButton"), onHome,
    click("openFlow"), idle, click("copyUnrealMaterial"), onHome, click("openDissolve"), expect(shownId("exportSDF"), "dissolve reopens"),
    expect(`document.getElementById("exportSDF").getAttribute("uxp-variant") === "cta"`, "a next step is highlighted again")],
  "22-keyboard": [open("layers"), "document.getElementById('openDissolve').focus()", { key: "Enter" }, expect(shownId("autoOpacity"), "Enter opens the card"),
    "document.getElementById('homeButton').focus()", { key: " " }, onHome, "document.getElementById('copyUnrealMaterial').focus()", { key: "Enter" },
    expect(`sim.clip.length > 0`, "Enter copies"), onHome]
};
const tools = { openDissolve: "dissolve-enter", openFlow: "flow-create-epic", openSequence: "sequence-prepare" };
for (const [card, action] of Object.entries(tools)) for (const area of ["picture", "text", "empty", "sub"]) {
  scenarios[`23-${card}-${area}`] = [open("layers"), { card, area }, { wait: 250 }, expect(`sim.actions.join() === "${action}"`, `${area} opens ${card} exactly once`)];
}
scenarios["24-copy-only"] = [open("layers"), click("copyUnrealMaterial"), { wait: 250 }, expect(`sim.actions.join() === "flow-copy-unreal-material" && sim.clip.length > 0`, "copy only copies"), onHome];
const WIDTHS = process.env.WIDTHS ? process.env.WIDTHS.split(",").map(Number) : [220, 340, 420, 520], HEIGHTS = [660, 400];

async function verify() {
  const port = await until(() => { try { return fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { return undefined; } }, "browser");
  const pages = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
  const socket = new WebSocket(pages.find(item => item.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener("open", resolve, { once: true }); socket.addEventListener("error", reject, { once: true }); });
  let serial = 0;
  const pending = new Map(), errors = [];
  socket.addEventListener("message", ({ data }) => { const msg = JSON.parse(data), job = pending.get(msg.id); if (job) { pending.delete(msg.id); job(msg); }
    if (msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text); });
  const send = (method, params = {}) => new Promise(resolve => { const id = ++serial; pending.set(id, resolve); socket.send(JSON.stringify({ id, method, params })); }).then(msg => {
    if (msg.error) throw Error(JSON.stringify(msg.error)); return msg.result;
  });
  const evalJS = async expression => {
    const value = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (value.exceptionDetails) throw Error(expression + " " + JSON.stringify(value.exceptionDetails));
    return value.result.value;
  };
  await send("Runtime.enable");
  const report = {}, problems = [];
  let current;
  try {
    for (const [scenario, steps] of Object.entries(scenarios).filter(([name]) => name.startsWith(process.env.ONLY || ""))) for (const width of WIDTHS) for (const height of HEIGHTS) {
      const key = `${scenario}-${width}x${height}`;
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      await send("Page.navigate", { url: "about:blank" });
      await send("Page.navigate", { url: pathToFileURL(fixtureFile).href });
      await until(() => evalJS('!!window.sim && !!window.sim.menu && document.readyState === "complete"'), "panel");
      errors.length = 0;
      try {
        for (const step of steps) {
          current = step;
          if (typeof step === "string") await evalJS(step + ";0");
          else if (step.click) {
            const selector = JSON.stringify(step.click[0] === "." ? step.click : "#" + step.click);
            const point = await evalJS(`(() => { const e = document.querySelector(${selector}); e.scrollIntoView({block:"nearest"}); const r = e.getBoundingClientRect();
              const x = r.left + r.width / 2, y = r.top + Math.min(r.height / 2, 20), hit = document.elementFromPoint(x, y);
              return {x, y, ok: !!hit && (hit === e || e.contains(hit))}; })()`);
            if (!point.ok) throw Error("cannot be clicked: " + step.click);
            if (process.env.ONLY) await evalJS(`window.seen = []; for (const type of ["mousedown","mouseup","click"]) document.addEventListener(type, e => seen.push(type + " " + (e.target.id || e.target.className)), true); 0`);
            for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: point.x, y: point.y, button: "left", clickCount: 1 });
            if (process.env.ONLY) console.log(width, height, step.click, JSON.stringify(point), await evalJS("seen.join()"));
          } else if (step.card) {
            const point = await evalJS(`(() => { const card = document.getElementById("${step.card}"), pick = s => card.querySelector(s).getBoundingClientRect();
              card.scrollIntoView({block:"nearest"});
              const whole = card.getBoundingClientRect(), art = pick(".art"), title = pick(".cardTitle"), sub = pick(".cardSub");
              const at = { picture: [art.left + art.width / 2, art.top + art.height / 2], text: [title.left + 20, title.top + 12],
                empty: [art.left - 8, whole.top + whole.height * 0.62], sub: [sub.left + 20, sub.top + 8] }["${step.area}"];
              const hit = document.elementFromPoint(at[0], at[1]);
              return { x: at[0], y: at[1], ok: !!hit && hit.className === "cardHit" && card.contains(hit) }; })()`);
            if (!point.ok) throw Error("the click layer is not on top at " + step.area);
            for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: point.x, y: point.y, button: "left", clickCount: 1 });
          } else if (step.key) {
            const info = step.key === "Enter" ? { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 } : { key: " ", code: "Space", windowsVirtualKeyCode: 32 };
            await send("Input.dispatchKeyEvent", { type: "keyDown", ...info }); await send("Input.dispatchKeyEvent", { type: "keyUp", ...info });
          } else if (step.expect) await until(() => evalJS(step.expect), step.what);
          await delay(step.wait || step.settle || 60);
        }
      } catch (error) { const at = steps.indexOf(current);
        problems.push(key + ": " + error.message + " (step " + at + ", status " + JSON.stringify(await evalJS(text("status"))) + ")"); }
      await evalJS(`document.activeElement && document.activeElement.blur(); 0`);
      await delay(40);
      const result = report[key] = await evalJS("(" + audit.toString() + ")()");
      for (const fault of result.faults) problems.push(key + ": " + fault);
      for (const error of errors) problems.push(key + ": page error " + error);
      const image = await send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(output, key + ".png"), Buffer.from(image.data, "base64"));
    }
    fs.writeFileSync(path.join(output, "audit.json"), JSON.stringify({ screens: report, problems }, null, 2));
    console.log(`rendered ${Object.keys(report).length} screens (${Object.keys(scenarios).length} flows); problems: ${problems.length}`);
    const grouped = new Map();
    for (const problem of problems) {
      const [key, ...rest] = problem.split(": "), label = key.replace(/-(\d+x\d+)$/, "") + ": " + rest.join(": ");
      grouped.set(label, [...(grouped.get(label) || []), key.match(/(\d+x\d+)$/)[1]]);
    }
    for (const [label, sizes] of grouped) console.log(" " + label + "  [" + sizes.join(" ") + "]");
  } finally { socket.close(); }
}
verify().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => browser.kill());
