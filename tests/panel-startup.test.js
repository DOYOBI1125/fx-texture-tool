"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const {harness} = require("./helpers/panel");
const fixedRoot = path.resolve(__dirname, "../plugin");
test("cards and buttons are plain keyboard-reachable elements with the exact labels", () => {
  const html = fs.readFileSync(path.join(fixedRoot, "index.html"), "utf8");
  assert.doesNotMatch(html, /<button/);
  for (const [id,label] of [["copyUnrealMaterial","Copy Unreal Material"], ["exportSDF","Create Dissolve Texture"], ["homeButton","Home"]]) {
    const button = new RegExp(`<div class="btn[^"]*" role="button" tabindex="0"[^>]*\\bid="${id}"[^>]*>([^<]+)</div>`).exec(html);
    assert.equal(button?.[1], label);
  }
  for (const [id,label] of [["openDissolve","Dissolve Texture"], ["openFlow","Flowmap"], ["openSequence","Frame Sequence"]]) {
    assert.match(html, new RegExp(`id="${id}" role="button" tabindex="0" aria-label="${label}"`));
  }
});
function homeFixture() {
  let serial = 10;
  const original = {id:1,name:"VFX Absolute UV",kind:"normal",visible:true,isBackgroundLayer:true};
  const doc = {id:7,name:"Mock",width:9,height:5,mode:"RGB",bitsPerChannel:8,activeHistoryState:{id:100},
    layers:[original],activeLayers:[original],async createPixelLayer({name}) {
      const layer = {id:++serial,name,kind:"normal",visible:true};
      this.layers.unshift(layer); this.activeLayers=[layer]; return layer;
    },async createLayerGroup({name,fromLayers}) {
      const group={id:++serial,name,layers:fromLayers,kind:"group",visible:true};
      this.layers=[group,...this.layers.filter(layer=>!fromLayers.includes(layer))];this.activeLayers=[group];return group;
    }};
  const context = {isCancelled:false,hostControl:{
    async suspendHistory() { return {layers:doc.layers.slice(),active:doc.activeLayers.slice()}; },
    async resumeHistory(saved,commit) { if(!commit){doc.layers=saved.layers;doc.activeLayers=saved.active;} }
  }};
  const ps={app:{documents:[doc],activeDocument:doc},
    constants:{DocumentMode:{RGB:"RGB"},BitsPerChannelType:{EIGHT:8,SIXTEEN:16},LayerKind:{NORMAL:"normal",GROUP:"group"}},
    core:{async executeAsModal(fn){return fn(context);}},
    imaging:{async createImageDataFromBuffer(data){return {data,dispose(){}};},
      async encodeImageData(){return "AA==";},
      async putPixels({layerID,imageData}){doc.layers.find(l=>l.id===layerID).data=imageData.data;}}};
  const h=harness(fixedRoot,{photoshop:ps});h.load("bootstrap.js");h.registration.panels.vfxTools.show(h.root);
  const click=id=>h.nodes.get(id).listeners[0].callback();
  return {doc,original,context,ps,h,click};
}
test("Copy starts only the copy and each card starts only its own tool, once", async () => {
  for (const [id, action] of [["copyUnrealMaterial","flow-copy-unreal-material"], ["openDissolve","dissolve-enter"], ["openFlow","flow-create-epic"], ["openSequence","sequence-prepare"]]) {
    const {h, click} = homeFixture();
    await click(id);
    assert.equal(h.nodes.get(id).listeners.filter(item => item.type === "click").length, 1);
    assert.deepEqual(mapTrace(h).filter(item => item.outcome === "accepted").map(item => item.action), [action]);
  }
});
test("dissolve home still reselects its edited drawing layer and replaces an undone layer",async()=>{
  const {doc,h,click}=homeFixture();
  await click("openDissolve");
  assert.equal(h.nodes.get("pageHeader").style.display, "flex");
  const blank=doc.activeLayers[0];assert.equal(blank.data,undefined);
  assert.equal(blank.name,"01");blank.name="직접 지은 이름";blank.paint="edited";await click("homeButton");
  assert.equal(doc.activeLayers[0],blank);
  await click("openDissolve");assert.equal(doc.activeLayers[0],blank);assert.equal(blank.paint,"edited");assert.equal(blank.name,"직접 지은 이름");
  doc.layers=doc.layers.filter(layer=>layer!==blank);await click("homeButton");await click("openDissolve");
  assert.notEqual(doc.activeLayers[0].id,blank.id);assert.equal(doc.layers.length,2);
});
const mapTrace = h => h.logs.filter(line => line.startsWith("[VFX Tools] map-action "))
  .map(line => JSON.parse(line.slice("[VFX Tools] map-action ".length)));
test("the only flow entry starts Epic immediately, blocks reentry, and returns to home after cancelling preparation", async () => {
  const html = fs.readFileSync(path.join(fixedRoot, "index.html"), "utf8");
  const home = /<section id="home">([\s\S]*?)<\/section>/.exec(html)[1];
  assert.deepEqual(Array.from(home.matchAll(/role="button"[^>]*?id="([^"]+)"|id="([^"]+)" role="button"/g), match => match[1] || match[2]), ["openDissolve", "openFlow", "copyUnrealMaterial", "openSequence"]);
  assert.doesNotMatch(html, /id="(?:flowPage|flowMode|epicFlowMap|direction|uv|uvChannels|flowPreview|flowOutput|assignSource|assignMap|flowOptionsToggle|source|map)"/);
  let finishBundle, bundleReads = 0, picks = 0, provenance = true;
  const source={id:1,width:9,height:5};
  const photoshop = { app: { actionTree: [], documents:[source], activeDocument:source },
    core: { executeAsModal(fn) { return fn({hostControl:{}}); } } };
  const storage = { localFileSystem: {
    getFileForOpening() { picks++; throw Error("unexpected picker"); },
    getNativePath() { return fixedRoot; },
    getPluginFolder() {
      if (provenance) { provenance = false; return Promise.resolve({}); }
      bundleReads++; return new Promise((_, reject) => { finishBundle = reject; });
    }
  } };
  const h = harness(fixedRoot,{photoshop,storage}); h.load("bootstrap.js"); h.registration.panels.vfxTools.show(h.root);
  const node = id => h.nodes.get(id), click = id => node(id).listeners[0].callback();
  const first = click("openFlow");
  assert.equal(bundleReads, 1);
  assert.equal(node("home").style.display, "flex");
  assert.equal(node("feedback").style.display, "block");
  assert.equal(node("openFlow").disabled, true);
  assert.equal(node("openDissolve").disabled, true);
  await click("openFlow"); assert.equal(bundleReads, 1, "a second click while working does nothing");
  finishBundle(Object.assign(Error("native cancel"),{number:-128})); await first;
  assert.equal(node("openFlow").disabled, false);
  assert.equal(node("openDissolve").disabled, false);
  assert.equal(node("cancel").style.display, "none");
  assert.match(node("status").textContent, /cancelled/);
  assert.deepEqual(mapTrace(h).map(({action,outcome,stage,page})=>[action,outcome,stage,page]), [
    ["flow-create-epic","accepted","start","home"],["flow-create-epic","cancelled","load-atn","home"]
  ]);
  const retry = click("openFlow"); assert.equal(bundleReads, 2);
  await click("cancel"); finishBundle(Error("cancelled while preparing")); await retry;
  assert.match(node("status").textContent, /cancelled/);
  assert.equal(picks,0);
});
test("Unreal copy sends exact bundled UTF-8 text only on click and reports success or failure without Photoshop", async () => {
  const material = fs.readFileSync(path.join(fixedRoot, "resources/unreal-flow-material.t3d"), "utf8");
  let reads = 0, writes = 0, writeFailure = false, readFailure = false, release;
  const storage = { formats:{utf8:"utf8"}, localFileSystem:{ async getPluginFolder() {
    return { async getEntry(dir) { assert.equal(dir,"resources"); return { async getEntry(file) {
      assert.equal(file,"unreal-flow-material.t3d"); return { async read(opts) {
        assert.equal(opts.format,"utf8"); reads++;
        if (readFailure) throw Error("missing resource");
        return material;
      }};
    }};
  }}; }}};
  const navigator = {clipboard:{async writeText(value) {
    assert.equal(value,material); writes++;
    if (writeFailure) throw Error("injected denial");
    await new Promise(resolve => { release = resolve; });
  }}};
  const h = harness(fixedRoot,{storage,navigator}); h.load("bootstrap.js"); h.registration.panels.vfxTools.show(h.root);
  const node = id => h.nodes.get(id), click = id => node(id).listeners[0].callback();
  assert.equal(writes,0); assert.equal(reads,0);
  const copying = click("copyUnrealMaterial");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(node("cancel").style.display,"none");
  assert.equal(node("copyUnrealMaterial").disabled,true);
  await click("copyUnrealMaterial"); assert.equal(writes,1);
  release(); await copying;
  assert.match(node("status").textContent,/Copied/);
  assert.equal(node("feedback").style.display,"block");
  assert.equal(node("home").style.display,"flex");
  assert.equal(node("copyUnrealMaterial").disabled,false);
  writeFailure = true; await click("copyUnrealMaterial");
  assert.match(node("status").textContent,/clipboard\sblocked/);
  assert.equal(node("status").className,"error filled");
  readFailure = true; await click("copyUnrealMaterial");
  assert.match(node("status").textContent,/bundled\sgraph\scould\snot\sbe\sread/);
  assert.equal(writes,2); assert.equal(h.hostReads,0);
});
test("checked IDs survive a stack refresh and reset across documents", async()=>{
  const {doc,original,ps,h,click}=homeFixture();
  original.name="01";
  await click("openDissolve");
  const prepared=doc.activeLayers[0];
  assert.equal(prepared.name,"02");
  original.isBackgroundLayer=false;await click("refresh");
  const rows=()=>h.nodes.get("frames").children;
  assert.ok(rows().every(row=>row.children.map(cell=>cell.className).join(",")==="checkCell,nameCell,stateCell"));
  const toggle=rows()[1].children[0].children[0];toggle.checked=false;toggle.listeners[0].callback();
  prepared.name="첫 실루엣 편집본";
  doc.layers.unshift({...original,id:93,name:"추가한 그림"});
  await click("refresh");
  const labels=()=>rows().map(row=>row.children[1].textContent);
  assert.deepEqual(labels(),["추가한 그림","첫 실루엣 편집본","01"]);
  assert.deepEqual(rows().map(row => row.children[0].children[0].checked), [true,true,false]);
  doc.layers=doc.layers.filter(l=>l!==prepared);await click("refresh");
  assert.deepEqual(labels(),["추가한 그림","01"]);
  const next={...doc,id:8,layers:[{...original,name:"다른 문서의 같은 ID"}]};
  ps.app.documents.push(next);ps.app.activeDocument=next;await click("refresh");
  assert.deepEqual(labels(),["다른 문서의 같은 ID"]);assert.equal(rows()[0].children[0].children[0].checked,true,"the other document starts from its own drawings");assert.equal(rows()[0].children[2].textContent,"100%");
});
test("two open documents with overlapping layer IDs keep independent home layers",async()=>{
  const {doc,ps,click}=homeFixture();
  await click("openDissolve");const first=doc.activeLayers[0];
  const ordinary={...first,name:"VFX 실루엣",isBackgroundLayer:true};
  const other={...doc,id:8,layers:[ordinary],activeLayers:[ordinary]};
  ps.app.documents.push(other);ps.app.activeDocument=other;
  await click("homeButton");await click("openDissolve");
  const second=other.activeLayers[0];assert.notEqual(second.id,ordinary.id);
  ps.app.activeDocument=doc;await click("homeButton");await click("openDissolve");
  assert.equal(doc.activeLayers[0],first);assert.equal(other.activeLayers[0],second);
});
test("registers manifest panel before main and binds actual UI once without host reads", () => {
  const h = harness(fixedRoot); h.load("bootstrap.js");
  assert.equal(h.setupCalls, 1); assert.equal(h.hostReads, 0);
  const manifest = JSON.parse(fs.readFileSync(path.join(fixedRoot, "manifest.json")));
  for (const entry of manifest.entrypoints.filter(e => e.type === "panel")) assert.ok(h.registration.panels[entry.id]);
  h.registration.plugin.create(); h.registration.panels.vfxTools.create(h.root);
  const listenerCount = Array.from(h.nodes.values()).reduce((sum, node) => sum + node.listeners.length, 0);
  for (const id of ["stage0", "nativeCancel", "refresh", "add", "selectAll", "cancel", "mask", "calculate", "dissolvePreview", "output"]) assert.equal(h.nodes.get(id).listeners.length, 1, `${id} should bind once`);
  assert.equal(h.nodes.get("vfx-panel").parentNode, h.root);
  h.registration.panels.vfxTools.show(h.root); h.registration.panels.vfxTools.show(h.root);
  assert.equal(Array.from(h.nodes.values()).reduce((sum, node) => sum + node.listeners.length, 0), listenerCount);
  assert.equal(h.hostReads, 0); assert.equal(h.nodes.get("startupStatus").textContent, manifest.version);
  for (const id of ["openDissolve","openFlow","copyUnrealMaterial","prepare","onionRefresh","autoOpacity","exportSDF"]) assert.equal(h.nodes.get(id).listeners.length,1);
  assert.equal(h.hostReads,0);
});
test("provenance logs only its own plugin path once, without document access or preventing startup on failure",async()=>{
  let folderReads=0;
  const h=harness(fixedRoot,{storage:{localFileSystem:{async getPluginFolder(){folderReads++;return {own:true};},getNativePath(folder){assert.equal(folder.own,true);return "C:/mock/plugin_0.6.4";}}}});
  h.load("bootstrap.js");h.registration.panels.vfxTools.show(h.root);h.registration.panels.vfxTools.show(h.root);await new Promise(resolve=>setImmediate(resolve));
  assert.equal(folderReads,1);assert.equal(h.hostReads,0);assert.ok(h.logs.some(line=>line.includes('"pluginPath":"C:/mock/plugin_0.6.4"')));
  const failed=harness(fixedRoot,{storage:{localFileSystem:{async getPluginFolder(){throw Error("injected path failure");}}}});failed.load("bootstrap.js");failed.registration.panels.vfxTools.show(failed.root);await new Promise(resolve=>setImmediate(resolve));assert.match(failed.nodes.get("startupStatus").textContent,/^\d+\.\d+\.\d+$/);assert.ok(failed.logs.some(line=>line.includes("runtime-provenance-unavailable")));assert.equal(failed.hostReads,0);
});
test("layer picker reads only on click, excludes real background, shows no basic IDs and blocks changed documents",async()=>{
  const doc={id:7,name:"UI mock",mode:"RGB",bitsPerChannel:8,layers:[{id:1,name:"배경",kind:"normal",visible:true,isBackgroundLayer:true},{id:2,name:"기본 그림",kind:"normal",visible:true},{id:3,name:"실루엣1",kind:"normal",visible:true},{id:4,name:"실루엣2",kind:"normal",visible:true}]};
  let writes=0;const ps={app:{activeDocument:doc,documents:[doc]},constants:{DocumentMode:{RGB:"RGB"},BitsPerChannelType:{EIGHT:8,SIXTEEN:16},LayerKind:{NORMAL:"normal"}},core:{executeAsModal(){writes++;throw Error("no writes expected");}}};
  const h=harness(fixedRoot,{photoshop:ps});h.load("bootstrap.js");h.registration.panels.vfxTools.show(h.root);assert.equal(h.hostReads,0);
  await h.nodes.get("refresh").listeners[0].callback();assert.equal(writes,0);let rows=h.nodes.get("frames").children;assert.equal(rows.length,4);assert.equal(rows[0].children[0].children.length,0,"Background has no box");assert.equal(rows[1].children[0].children[0].checked,true,"an ordinary base layer is a drawing; never guessed by name");
  const uncheck=index=>{const cb=h.nodes.get("frames").children[index].children[0].children[0];cb.checked=false;cb.listeners[0].callback();};uncheck(1);
  assert.equal(h.nodes.get("frames").children.filter(row=>row.children[0].children[0]?.checked).length,2);assert.equal(h.nodes.get("autoOpacity").disabled,false);assert.equal(h.nodes.get("frames").children[3].children[2].textContent,"50%");assert.ok(!h.nodes.get("frames").children[0].children[1].textContent.includes("ID"));
  assert.equal(h.nodes.get("exportSDF").disabled,false);assert.equal(writes,0);
  ps.app.activeDocument={id:99};await h.nodes.get("autoOpacity").listeners[0].callback();assert.match(h.nodes.get("status").textContent,/document changed/);assert.equal(writes,0);
});
test("dissolve header checkbox selects eligible layers in stack order without document writes", async () => {
  const { doc, ps, h, click } = homeFixture();
  const normal = (id, name, extra) => ({ id, name, kind: "normal", visible: true, ...extra });
  const background = normal(1, "Background", { isBackgroundLayer: true });
  const excluded = [background, normal(2, "VFX Dissolve SDF"), normal(3, "VFX Dissolve Output", { kind: "group" }),
    normal(4, "숨김", { visible: false }), normal(5, "잠금", { pixelsLocked: true })];
  doc.layers = excluded.slice();
  doc.activeLayers = [background];
  let mutations = 0;
  ps.core.executeAsModal = () => { mutations++; throw Error("unexpected mutation"); };
  const header = h.nodes.get("selectAll");
  const rows = () => h.nodes.get("frames").children;
  const input = index => rows()[index].children[0].children[0];
  const choose = index => { const control = input(index); control.checked = !control.checked; control.listeners[0].callback(); };
  const state = (checked, mixed, disabled) => {
    assert.deepEqual([header.checked, header.indeterminate, header.disabled], [checked, mixed, disabled]);
    assert.equal(header["aria-checked"], mixed ? "mixed" : String(checked));
  };
  await click("refresh");
  state(false, false, true);
  assert.match(header["aria-label"], /No selectable/);
  assert.ok(rows().slice(1).every((_, i) => input(i + 1).disabled));
  const bottom = normal(6, "배경"), top = normal(7, "위"), middle = normal(8, "중간");
  doc.layers.unshift(bottom);
  await click("refresh");
  state(true, false, false);
  assert.equal(rows()[0].children[2].textContent, "100%");
  assert.match(header["aria-label"], /Deselect/);
  doc.layers.unshift(top, middle);
  await click("refresh");
  state(true, false, false);
  choose(0);
  state(false, true, false);
  assert.match(header["aria-label"], /2 of 3/);
  await click("selectAll");
  state(true, false, false);
  assert.deepEqual(rows().slice(0, 3).map(row => row.children[2].textContent), ["100%", "66.7%", "33.3%"]);
  assert.equal(input(3), undefined, "Background has no box");
  assert.ok(rows().slice(4).every((_, i) => input(i + 4).disabled && !input(i + 4).checked));
  await click("selectAll"); state(false, false, false);
  await click("selectAll"); state(true, false, false);
  assert.deepEqual(rows().slice(0, 3).map(row => row.children[2].textContent), ["100%", "66.7%", "33.3%"]);
  middle.visible = false;
  await click("refresh");
  state(true, false, false);
  assert.equal(input(1).disabled, true);
  ps.app.activeDocument = null;
  await click("refresh");
  state(false, false, true);
  assert.equal(mutations, 0);
});
test("native flyout opens advanced or diagnostic view without changing the document", async () => {
  const { h, click } = homeFixture();
  await click("openDissolve");
  const panel = h.registration.panels.vfxTools, node = id => h.nodes.get(id);
  assert.equal(panel.menuItems.length, 2);
  node("scrollArea").scrollTop = 120;
  const reads = h.hostReads;
  panel.invokeMenu("advancedBody");
  assert.equal(node("advancedBody").style.display, "block");
  assert.equal(node("dissolveActions").style.display, "none");
  panel.invokeMenu("diagnosticsBody");
  assert.equal(node("diagnosticsBody").style.display, "block");
  assert.equal(node("advancedBody").style.display, "none");
  await click("closeDiagnostics");
  assert.equal(node("dissolveActions").style.display, "block");
  assert.equal(node("scrollArea").scrollTop, 120);
  assert.equal(h.hostReads, reads);
});
test("feature module startup errors become visible instead of silent", () => {
  const h = harness(fixedRoot, { failMain: true }); h.load("bootstrap.js"); h.registration.panels.vfxTools.show(h.root);
  assert.match(h.nodes.get("startupStatus").textContent, /failed to start.*injected/);
  assert.ok(h.logs.some(line => line.includes("initialization-failed"))); assert.equal(h.hostReads, 0);
});
test("DOM deferral does not block lifecycle and registers only one pending callback", () => {
  const h = harness(fixedRoot, { loading: true }); h.load("bootstrap.js"); h.registration.panels.vfxTools.create(h.root); h.registration.panels.vfxTools.show(h.root);
  assert.equal(h.documentEvents.length, 1); assert.equal(h.documentEvents[0].type, "DOMContentLoaded"); assert.equal(h.hostReads, 0);
});

test("refresh reorders checked frames by Photoshop stack and drives assignment and SDF reads", async () => {
  const {doc, original, ps, h, click} = homeFixture();
  original.name = "배경"; original.isBackgroundLayer = true; original.opacity = 72;
  doc.activeHistoryState = {id:1};
  const reads = [];
  ps.action = {batchPlay:async () => [{}]};
  ps.imaging.getPixels = async ({layerID}) => {
    reads.push(layerID);
    return {sourceBounds:{left:0,top:0},imageData:{width:9,height:5,components:4,componentSize:8,colorSpace:"RGB",
      getData:async () => new Uint8Array(9*5*4).fill(255),dispose(){}}};
  };
  await click("openDissolve");
  const first = doc.activeLayers[0]; first.opacity = 100;
  const rows = () => h.nodes.get("frames").children;
  const names = () => rows().map(row=>row.children[1].textContent);
  const values = () => rows().map(row=>row.children[2].textContent);
  const toggle = index => { const cb=rows()[index].children[0].children[0]; cb.checked=!cb.checked; cb.listeners[0].callback(); };
  assert.deepEqual(names(),["01","배경"]);
  const copy = {...first,id:55,name:"01 복사"};
  doc.layers.unshift(copy); await click("refresh");
  const stack = ["01 복사","01","배경"];
  const expected = ["100%","50%","Background"];
  assert.deepEqual(names(),stack); assert.deepEqual(values(),expected);
  toggle(0); assert.deepEqual(values(),["–","100%","Background"]);
  toggle(0); assert.deepEqual(values(),expected);
  await click("selectAll"); assert.deepEqual(values(),["–","–","Background"]);
  toggle(0); toggle(1); await click("refresh");
  assert.deepEqual(names(),stack); assert.deepEqual(values(),expected);
  await click("autoOpacity"); assert.deepEqual([copy.opacity,first.opacity,original.opacity],[100,50,72]);
  await click("exportSDF"); assert.deepEqual(reads,[first.id,copy.id]);
  assert.equal(doc.layers.shift().layers[0].name,"VFX Dissolve SDF");
  toggle(1); assert.deepEqual(names(),stack); assert.deepEqual(values(),["100%","–","Background"]);
  toggle(1);
  doc.layers = [first,copy,original];
  await click("refresh");
  assert.deepEqual(names(),["01","01 복사","배경"]);
  assert.deepEqual(values(),expected);
  await click("autoOpacity"); assert.deepEqual([copy.opacity,first.opacity,original.opacity],[50,100,72]);
  reads.length=0; await click("exportSDF"); assert.deepEqual(reads,[copy.id,first.id]);
});

test("primary SDF export feeds the coverage preview without rereading or changing the document", async () => {
  const { doc, ps, h, click } = homeFixture();
  doc.activeHistoryState = { id: 1 };
  ps.action = { batchPlay: async () => [{}] };
  let reads = 0, previewBytes;
  ps.imaging.getPixels = async () => {
    reads++;
    return { sourceBounds: { left: 2, top: 1 }, imageData: {
      width: 2, height: 1, components: 4, componentSize: 8, colorSpace: "RGB",
      getData: async () => Uint8Array.of(255, 255, 255, 192, 255, 255, 255, 63), dispose() {}
    } };
  };
  ps.imaging.encodeImageData = async ({ imageData }) => {
    previewBytes = imageData.data;
    return "AA==";
  };
  await click("openDissolve");
  doc.activeLayers[0].opacity = 100;
  await click("exportSDF");
  const [layer,matte] = doc.layers[0].layers, p = doc.width + 2;
  assert.equal(layer.name, "VFX Dissolve SDF");
  assert.ok(matte.data.every(value => value === 0));
  assert.deepEqual(Array.from(layer.data.slice(p * 4 + 3, p * 4 + 8)), [192, 0, 0, 0, 63]);
  const layerCount = doc.layers.length;
  h.nodes.get("time").value = "0";
  await click("dissolvePreview");
  assert.deepEqual(Array.from(previewBytes.slice(p * 3, p * 3 + 6)), [192, 192, 192, 63, 63, 63]);
  assert.equal(h.nodes.get("preview").src, "data:image/jpeg;base64,AA==");
  h.nodes.get("time").value = "1";
  await click("dissolvePreview");
  assert.ok(previewBytes.every(value => value === 0));
  assert.equal(reads, 1);
  assert.equal(doc.layers.length, layerCount);
});

test("dissolve footer guides distribution and retries without gating direct export", async () => {
  const {doc, original, ps, h, click} = homeFixture();
  original.isBackgroundLayer = true;
  const node = id => h.nodes.get(id);
  const appearance = (distribute, generate, done = "", disabled = false) => {
    assert.deepEqual([node("autoOpacity")["uxp-variant"],node("exportSDF")["uxp-variant"],node("opacityDone").textContent],
      [distribute,generate,done]);
    assert.equal(node("opacityDone").style.display, done ? "block" : "none");
    assert.equal(node("autoOpacity").disabled, disabled);
    assert.equal(node("exportSDF").disabled, disabled);
  };
  let onDocumentEvent, modalCalls = [], rejection, release;
  ps.action = {batchPlay:async () => [{}], async addNotificationListener(events, callback) {
    assert.ok(events.includes("select")); onDocumentEvent = callback;
  }};
  const execute = ps.core.executeAsModal;
  ps.core.executeAsModal = async (operation, options) => {
    modalCalls.push(options.commandName);
    if (options.commandName === rejection) await new Promise((_, reject) => { release = reject; });
    return execute(operation);
  };
  ps.imaging.getPixels = async () => ({sourceBounds:{left:0,top:0}, imageData:{width:9,height:5,components:4,componentSize:8,colorSpace:"RGB",
    getData:async () => new Uint8Array(9*5*4).fill(255),dispose(){}}});

  await click("openDissolve");
  const first = doc.activeLayers[0]; first.opacity = 100;
  const second = {...first, id:55, name:"두 번째"};
  doc.layers.unshift(second);
  await click("refresh");
  appearance("cta","secondary");
  await click("exportSDF"); // Distribution is optional.
  assert.equal(doc.layers[0].name, "VFX Dissolve Output");
  appearance("secondary","secondary"); // Finished: no next step is highlighted.
  await click("selectAll"); await click("selectAll"); // Changing the selection brings the next step back.
  appearance("cta","secondary");

  const assign = "VFX Distribute Opacity", generate = "VFX Create Dissolve Map";
  rejection = assign;
  const assigning = click("autoOpacity"), count = modalCalls.length;
  appearance("cta","secondary","",true);
  await click("autoOpacity"); await click("exportSDF");
  assert.equal(modalCalls.length,count);
  release(Error("합성 분배 오류")); await assigning;
  assert.match(node("status").textContent,/합성\s분배\s오류/);
  appearance("cta","secondary");

  rejection = undefined;
  await click("autoOpacity");
  appearance("secondary","cta","✓ Opacity set on 2 layers");
  assert.equal(node("status").textContent,"");
  assert.equal(node("feedback").parentNode, node("distributeSlot"));
  onDocumentEvent("select"); // Selecting a layer in the same document is not a reset.
  first.name = "이름만 변경";
  await click("refresh");
  appearance("secondary","cta","✓ Opacity set on 2 layers");

  rejection = generate;
  const generating = click("exportSDF"), beforeDuplicates = modalCalls.length;
  appearance("secondary","cta","✓ Opacity set on 2 layers",true);
  await click("exportSDF"); await click("autoOpacity");
  assert.equal(modalCalls.length,beforeDuplicates);
  release(Object.assign(Error("실루엣 범위"),{violations:[{positions:[]}]})); await generating;
  assert.match(node("status").textContent,/later shape goes outside the earlier\sone/);
  appearance("secondary","cta","✓ Opacity set on 2 layers");
  assert.equal(node("feedback").parentNode, node("createSlot"));
  rejection = undefined;
  await click("exportSDF");
  assert.match(node("status").textContent,/Added\sthe\sVFX\sDissolve\sOutput\sgroup/);

  doc.layers = [first,second,original];
  await click("refresh");
  appearance("cta","secondary");
  await click("autoOpacity");
  appearance("secondary","cta","✓ Opacity set on 2 layers");
  const input = node("frames").children[0].children[0].children[0];
  input.checked = false; input.listeners[0].callback();
  appearance("cta","secondary");
  await click("autoOpacity");
  appearance("secondary","cta","✓ Opacity set on 1 layer");

  const other = {...doc, id:8, layers:[first,second]};
  ps.app.documents.push(other); ps.app.activeDocument = other;
  onDocumentEvent("select");
  appearance("cta","secondary");
  await click("exportSDF");
  assert.match(node("status").textContent,/working document changed/);
  await click("refresh");
  appearance("cta","secondary"); // Another document: its drawings are checked, the old guide is gone.
  other.layers = [original]; await click("refresh");
  appearance("secondary","secondary","",true);
  assert.equal(node("selectAll").disabled,true);
});

test("nested group selection survives collapse and refresh and drives the production opacity and SDF paths by ID", async () => {
  const {doc, original, ps, h, click} = homeFixture();
  const frame = (id, extra = {}) => ({id, name:"같은 이름", kind:"normal", visible:true, opacity:100, ...extra});
  const group = (id, layers, extra = {}) => ({id, name:"같은 그룹", kind:"group", visible:true, layers, ...extra});
  const a = frame(21), b = frame(22), c = frame(23), d = frame(24);
  const empty = group(35, []), output = group(36, [group(37, [frame(41)])], {name:"VFX Dissolve Output"});
  const hidden = group(38, [group(39, [frame(42)])], {visible:false});
  const locked = group(40, [frame(43)], {allLocked:true});
  const inner = group(31, [a, hidden]), outer = group(32, [inner, b, empty]), other = group(33, [c, locked]);
  original.isBackgroundLayer = true;
  doc.layers = [outer, output, other, d, original];
  doc.activeHistoryState = {id:1};
  const reads = [], commands = [];
  ps.action = {batchPlay:async ([command]) => { commands.push(command._target.map(ref => ref._id)); return [{}]; }};
  ps.imaging.getPixels = async ({layerID,documentID}) => {
    assert.equal(documentID, doc.id);
    reads.push(layerID);
    const bytes = new Uint8Array(doc.width * doc.height * 4).fill(255);
    bytes[3] = 150 + layerID;
    return {sourceBounds:{left:0,top:0},imageData:{width:doc.width,height:doc.height,components:4,componentSize:8,colorSpace:"RGB",
      getData:async () => bytes,dispose(){}}};
  };
  const active = id => h.nodes.get(id);
  const rows = () => active("frames").children;
  const row = id => rows().find(item => item["data-layer-id"] === String(id));
  const box = id => id ? row(id).children[0].children[0] : active("selectAll");
  const state = (id, checked, mixed, disabled = false) => {
    assert.deepEqual([box(id).checked, box(id).indeterminate, box(id).disabled], [checked,mixed,disabled]);
  };
  const toggle = id => box(id).listeners[0].callback();
  const disclose = id => row(id).children[1].children[0].listeners[0].callback();
  const visible = () => rows().map(item => Number(item["data-layer-id"]));
  const ranks = () => active("onionFrame").children.map(option => option.textContent);
  const planned = ids => ids.map(id => row(id).children[2].textContent);
  const originalGroups = [inner,outer,other,hidden,locked,empty,output];
  const groupState = () => originalGroups.map(item => [item.name,item.visible,item.allLocked,item.layers.map(child=>child.id)]);
  const before = groupState();
  await click("refresh");
  assert.deepEqual(visible(), [32,31,21,38,39,42,22,35,36,37,41,33,23,40,43,24,1]);
  assert.equal(box(1), undefined, "Background has no box");
  for (const id of [35,36,37,38,39,40,41,42,43]) state(id,false,false,true);
  state(null,true,false);
  await click("selectAll"); // Start from nothing checked.
  toggle(21);
  state(31,true,false); state(32,false,true); state(null,false,true);
  disclose(31); disclose(32);
  assert.deepEqual(visible(), [32,36,37,41,33,23,40,43,24,1]);
  toggle(32);
  state(32,true,false); state(null,false,true);
  toggle(); state(null,true,false); state(33,true,false);
  assert.equal(active("onionFrame").children.length, 4);
  assert.deepEqual(planned([23,24]),["50%","25%"]);
  toggle(33); toggle(33);
  assert.deepEqual(planned([23,24]),["50%","25%"]);
  assert.equal(ranks().length,4);
  assert.deepEqual(groupState(),before);
  assert.deepEqual(commands,[]);

  outer.name = "새 그룹 이름"; a.name = "첫 중첩 프레임";
  inner.layers = [hidden];
  other.layers = [c,a,locked];
  doc.layers = [other,output,d,outer,original];
  await click("refresh");
  assert.equal(row(32).children[1].children[0]["aria-expanded"],"false");
  state(32,true,false); state(null,true,false);
  assert.match(ranks()[2], /첫 중첩 프레임/);
  assert.deepEqual(planned([23,24,21]),["100%","50%","75%"]);
  const refreshedGroups = groupState();
  ps.imaging.encodeImageData = async () => "AA==";
  active("onionEnabled").checked = true;
  active("onionFrame").value = "0";
  active("onionOpacity").value = "0.35";
  await click("onionRefresh");
  assert.equal(active("onionPreview").src, "data:image/jpeg;base64,AA==");
  assert.deepEqual(reads, [22,24,21,23]);
  reads.length = 0;
  await click("calculate");
  assert.deepEqual(reads, [22,24,21,23]);
  assert.match(active("status").textContent, /Calculated/);
  reads.length = 0;
  await click("autoOpacity");
  assert.deepEqual([b,d,a,c].map(item=>item.opacity), [25,50,75,100]);
  await click("exportSDF");
  assert.deepEqual(reads, [22,24,21,23]);
  assert.ok(commands.every(([layerID,documentID]) => [24,22,21,23].includes(layerID) && documentID === 7));
  assert.deepEqual([b,d,a,c].map(item=>item.opacity), [25,50,75,100]);
  assert.equal(doc.layers[0].layers[0].data[3], 172);
  assert.deepEqual(groupState(), refreshedGroups);
  assert.deepEqual(doc.layers.slice(1).map(layer=>layer.id), [33,36,24,32,1]);

  // Change a protected ancestor after rendering. The next processing request must stop before any write.
  outer.allLocked = true;
  await click("autoOpacity");
  assert.match(active("status").textContent, /Layers changed/);
  assert.deepEqual([b,d,a,c].map(item=>item.opacity), [25,50,75,100]);
  state(32,false,false,true);
  disclose(32);
  assert.equal(row(31).children[1].children[0]["aria-expanded"],"false");
  disclose(32);
  const second = {...doc, id:8, layers:[group(32,[frame(21)])]};
  ps.app.documents.push(second); ps.app.activeDocument = second;
  await click("refresh");
  assert.deepEqual(visible(),[32,21]);
  assert.equal(row(32).children[1].children[0]["aria-expanded"],"true");
  state(32,true,false); state(null,true,false); // checked from this document, not carried over
});

test("dissolve waits for a usable document and switches without editing it", async () => {
  const {doc, ps, h, click} = homeFixture();
  let notify, writes = 0;
  ps.action = {batchPlay:async () => [{}], async addNotificationListener(events, callback) {
    assert.ok(["open","close","make","convertMode"].every(name => events.includes(name))); notify = callback;
  }};
  ps.core.executeAsModal = async () => { writes++; throw Error("no writes expected"); };
  const node = id => h.nodes.get(id);
  const waiting = message => {
    assert.equal(node("dissolveEmpty").style.display, "flex");
    assert.equal(node("emptyMessage").textContent, message);
    for (const id of ["dissolvePage","dissolveActions","feedback","home"]) assert.equal(node(id).style.display, "none", id);
    assert.equal(node("pageHeader").style.display, "flex");
    assert.equal(node("pageTitle").textContent, "Dissolve\nTexture");
  };
  ps.app.documents = []; ps.app.activeDocument = null;
  await click("openDissolve");
  waiting("Open or\nCreate a\nDocument");
  ps.app.documents = [doc]; ps.app.activeDocument = doc; doc.mode = "Grayscale";
  notify("open");
  waiting("Change the\ndocument to\nRGB mode");
  doc.mode = "RGB"; doc.bitsPerChannel = 32;
  notify("convertMode");
  waiting("Change the\ndocument to 8 or\n16 Bits/Channel");
  doc.bitsPerChannel = 8;
  notify("convertMode");
  assert.equal(node("dissolveEmpty").style.display, "none");
  assert.equal(node("dissolvePage").style.display, "block");
  assert.equal(node("dissolveActions").style.display, "block");
  assert.equal(node("frames").children.length, 1);
  ps.app.documents = []; ps.app.activeDocument = null;
  notify("close");
  waiting("Open or\nCreate a\nDocument");
  assert.equal(writes, 0);
});
test("the waiting screen also finds a document without a notification", async () => {
  const {doc, original, ps, h, click} = homeFixture();
  original.isBackgroundLayer = false;
  ps.app.documents = []; ps.app.activeDocument = null;
  await click("openDissolve");
  ps.app.documents = [doc]; ps.app.activeDocument = doc;
  const keepAlive = setTimeout(() => {}, 1500);
  await new Promise(resolve => setTimeout(resolve, 1300));
  clearTimeout(keepAlive);
  assert.equal(h.nodes.get("dissolvePage").style.display, "block");
  assert.equal(h.nodes.get("noLayers").style.display, "none");
  doc.layers = []; await click("refresh");
  assert.equal(h.nodes.get("noLayers").style.display, "block");
});

test("dissolve entry checks every eligible drawing and adds no layer when drawings exist", async () => {
  const {doc, h, click} = homeFixture();
  const layer = (id, name, extra) => ({id, name, kind:"normal", visible:true, ...extra});
  const nested = layer(4, "nested");
  doc.layers = [layer(2, "top"), {id:3, name:"group", kind:"group", visible:true, layers:[nested]},
    layer(5, "hidden", {visible:false}), layer(6, "locked", {pixelsLocked:true}), layer(7, "bottom"),
    layer(1, "Background", {isBackgroundLayer:true})];
  const before = doc.layers.slice();
  await click("openDissolve");
  assert.deepEqual(doc.layers, before, "no blank layer is added");
  const rows = h.nodes.get("frames").children;
  assert.deepEqual(rows.filter(row => row.children[0].children[0]?.checked).map(row => row["data-layer-id"]), ["2","3","4","7"]);
  assert.deepEqual(rows.filter(row => ["2","4","7"].includes(row["data-layer-id"])).map(row => row.children[2].textContent), ["100%","66.7%","33.3%"]);
  assert.equal(h.nodes.get("autoOpacity").disabled, false);
});

test("a failed Create Dissolve Texture shows where the shapes break out", async () => {
  const {doc, ps, h, click} = homeFixture();
  const layer = (id, name) => ({id, name, kind:"normal", visible:true, opacity:100});
  doc.layers = [layer(3, "outside"), layer(2, "inside")];
  ps.action = {batchPlay:async () => [{}]};
  ps.imaging.getPixels = async ({layerID}) => ({sourceBounds:{left:layerID === 2 ? 0 : 5, top:0}, imageData:{width:2, height:2, components:4, componentSize:8, colorSpace:"RGB",
    getData:async () => new Uint8Array(16).fill(255), dispose() {}}});
  let shown;
  ps.imaging.encodeImageData = async ({imageData}) => { shown = imageData.data; return "AA=="; };
  await click("refresh");
  await click("exportSDF");
  assert.match(h.nodes.get("status").textContent, /^Not\screated\.\soutside\sgoes\soutside\sinside\./);
  assert.equal(h.nodes.get("preview").src, "data:image/jpeg;base64,AA==");
  assert.ok(shown[5 * 3] > 200 && shown[5 * 3 + 1] < 50, "the stray pixel is marked red");
  assert.equal(shown[0], shown[1], "pixels inside the earlier shape are not marked");
  assert.equal(doc.layers.length, 2, "the failed export leaves the document unchanged");
});

test("an overlap failure names both layers and leaves Create as the one next button; repainting and pressing it is enough", async () => {
  const {doc, ps, h, click} = homeFixture();
  const layer = (id, name) => ({id, name, kind:"normal", visible:true, opacity:100});
  doc.layers = [layer(3, "02"), layer(2, "01")];
  ps.action = {batchPlay:async () => [{}]};
  let inside = false;
  ps.imaging.getPixels = async ({layerID}) => ({sourceBounds:{left:layerID === 2 || inside ? 0 : 5, top:0}, imageData:{width:2, height:2, components:4, componentSize:8, colorSpace:"RGB",
    getData:async () => new Uint8Array(16).fill(255), dispose() {}}});
  const emphasis = () => ["autoOpacity","exportSDF"].map(id => h.nodes.get(id)["uxp-variant"]);
  await click("openDissolve");
  await click("exportSDF");
  assert.match(h.nodes.get("status").textContent, /^Not\screated\.\s02\sgoes\soutside\s01\./);
  assert.deepEqual(emphasis(), ["secondary","cta"]);
  inside = true;
  await click("exportSDF");
  assert.match(h.nodes.get("status").textContent, /✓/, "no Refresh or Distribute is needed after repainting");
});

test("the opacity column says the values are not applied until Distribute Opacity has run", async () => {
  const {doc, ps, h, click} = homeFixture();
  const layer = (id, name) => ({id, name, kind:"normal", visible:true, opacity:100});
  doc.layers = [layer(3, "02"), layer(2, "01")];
  ps.action = {batchPlay:async () => [{}]};
  await click("openDissolve");
  assert.equal(h.nodes.get("opacityHead").textContent, "New Opacity");
  await click("autoOpacity");
  assert.equal(h.nodes.get("opacityHead").textContent, "Opacity");
  const box = h.nodes.get("frames").children[0].children[0].children[0];
  box.checked = false; box.listeners[0].callback();
  assert.equal(h.nodes.get("opacityHead").textContent, "New Opacity");
});

test("buttons and headings name what happens", () => {
  const html = fs.readFileSync(path.join(fixedRoot, "index.html"), "utf8");
  for (const text of [">Add Next Frame<", ">Create Frame Sheet<", ">Empty cells become black.<", ">Select Layers<"]) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /Export|Add Blank Frame|Check your layers/);
});

test("the failure preview is labelled with the earlier layer and the column matches whether opacity was applied", async () => {
  for (const applied of [false, true]) {
    const {doc, ps, h, click} = homeFixture();
    const layer = (id, name) => ({id, name, kind:"normal", visible:true, opacity:100});
    doc.layers = [layer(3, "02"), layer(2, "01")];
    ps.action = {batchPlay:async () => [{}]};
    ps.imaging.getPixels = async ({layerID}) => ({sourceBounds:{left:layerID === 2 ? 0 : 5, top:0}, imageData:{width:2, height:2, components:4, componentSize:8, colorSpace:"RGB",
      getData:async () => new Uint8Array(16).fill(255), dispose() {}}});
    const label = h.nodes.get("previewLabel");
    await click("openDissolve");
    if (applied) await click("autoOpacity");
    await click("exportSDF");
    assert.equal(label.textContent, "Outside\u00a001");
    assert.equal(label.style.display, "block");
    assert.equal(h.nodes.get("opacityHead").textContent, applied ? "Opacity" : "New Opacity");
    assert.deepEqual(doc.layers.map(item => item.opacity), applied ? [100, 50] : [100, 100], "the failed export keeps the opacities");
    await click("homeButton");
    assert.equal(label.style.display, "none");
  }
});

test("each home card is one button under one click layer, and Copy sits outside every card button", () => {
  const html = fs.readFileSync(path.join(fixedRoot, "index.html"), "utf8");
  const home = /<section id="home">([\s\S]*?)<\/section>/.exec(html)[1];
  // Walk the div tree so containment is checked, not just text order.
  const root = {children:[]}, stack = [root];
  for (const [tag, close, name, attrs] of home.matchAll(/<(\/?)(div|img|p)\b([^>]*)>/g)) {
    if (close) { stack.pop(); continue; }
    const node = {name, id:/ id="([^"]+)"/.exec(attrs)?.[1], cls:/ class="([^"]+)"/.exec(attrs)?.[1] || "", role:/ role="([^"]+)"/.exec(attrs)?.[1], children:[]};
    stack.at(-1).children.push(node);
    if (name !== "img") stack.push(node);
    assert.ok(tag);
  }
  const all = node => [node, ...node.children.flatMap(all)];
  for (const id of ["openDissolve","openFlow","openSequence"]) {
    const card = all(root).find(node => node.id === id), inside = all(card).slice(1);
    assert.equal(card.role, "button");
    assert.equal(card.children.at(-1).cls, "cardHit", `${id}: the click layer is painted last`);
    assert.ok(inside.some(node => node.name === "img") && inside.some(node => node.cls === "cardText"));
    assert.ok(!inside.some(node => node.role === "button" || node.id === "copyUnrealMaterial"), `${id} holds no second button`);
  }
  const css = fs.readFileSync(path.join(fixedRoot, "style.css"), "utf8");
  assert.match(css, /\.cardHit \{[^}]*position: absolute;[^}]*top: 0;[^}]*right: 0;[^}]*bottom: 0;[^}]*left: 0;/);
});

// The owner's screenshot: two pixel layers over Background, nothing checked, both buttons disabled.
const listState = h => h.nodes.get("frames").children.map(row => [row.children[1].textContent, row.children[0].children[0]?.checked]);
const paint = (doc, ...names) => { for (const [index, name] of names.entries()) doc.layers.unshift({id:70 + index + doc.layers.length, name, kind:"normal", visible:true}); };

test("layers painted after the waiting screen listed a background-only document are checked", async () => {
  const {doc, ps, h, click} = homeFixture();
  let notify;
  ps.action = {async addNotificationListener(_, callback) { notify = callback; }};
  ps.app.documents = []; ps.app.activeDocument = null;
  await click("openDissolve");
  ps.app.documents = [doc]; ps.app.activeDocument = doc;
  notify("open");
  paint(doc, "레이어 1", "레이어 1 복사");
  await click("refresh");
  assert.deepEqual(listState(h), [["레이어 1 복사", true], ["레이어 1", true], ["VFX Absolute UV", undefined]]);
  assert.equal(h.nodes.get("autoOpacity").disabled, false);
  assert.equal(h.nodes.get("exportSDF").disabled, false);
});

test("layers that replace the prepared blank layer are checked", async () => {
  const {doc, h, click} = homeFixture();
  await click("openDissolve");
  doc.layers = doc.layers.filter(layer => layer.name !== "01");
  paint(doc, "레이어 1", "레이어 1 복사");
  await click("refresh");
  assert.deepEqual(listState(h).slice(0, 2), [["레이어 1 복사", true], ["레이어 1", true]]);
});

test("a layer unchecked by hand stays unchecked while new layers arrive checked", async () => {
  const {doc, ps, h, click} = homeFixture();
  paint(doc, "a", "b");
  await click("openDissolve");
  const box = name => h.nodes.get("frames").children.find(row => row.children[1].textContent === name).children[0].children[0];
  const toggle = box("a"); toggle.checked = false; toggle.listeners[0].callback();
  const checked = () => listState(h).filter(row => row[1]).map(row => row[0]);
  paint(doc, "c");
  await click("refresh");
  assert.deepEqual(checked(), ["c", "b"]);
  await click("homeButton"); await click("openDissolve");
  assert.deepEqual(checked(), ["c", "b"], "coming back");
  const a = doc.layers.find(layer => layer.name === "a");
  a.visible = false; await click("refresh"); a.visible = true; await click("refresh");
  assert.deepEqual(checked(), ["c", "b"], "hidden and shown again");
  const b = doc.layers.find(layer => layer.name === "b");
  b.visible = false; await click("refresh"); b.visible = true; await click("refresh");
  assert.deepEqual(checked(), ["c", "b"], "a checked layer comes back checked");
  const other = {...doc, id:8, layers:[{id:a.id, name:"other", kind:"normal", visible:true}]};
  ps.app.documents.push(other); ps.app.activeDocument = other; await click("refresh");
  assert.deepEqual(checked(), ["other"], "the same layer ID in another document is its own layer");
  ps.app.activeDocument = doc; await click("refresh");
  assert.deepEqual(checked(), ["c", "b"], "switching back");
  await click("selectAll"); assert.deepEqual(checked(), ["c", "b", "a"]);
  await click("selectAll"); paint(doc, "d"); await click("refresh");
  assert.deepEqual(checked(), ["d"], "Select All off is also a choice by hand");
});

test("the header reads as the Select All control and Background has no checkbox", () => {
  const html = fs.readFileSync(path.join(fixedRoot, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(fixedRoot, "style.css"), "utf8");
  assert.match(html, /<span class="nameCell" role="columnheader">Select All<\/span><span class="stateCell" role="columnheader" id="opacityHead">New Opacity</);
  assert.match(css, /\.layerHead, \.layerHead \.nameCell, \.layerHead \.stateCell \{ color: #8e8e96; font-size: 11px; font-weight: 400;/);
  assert.match(css, /\.layerRow\.layerHead \{ min-height: 26px; padding: 1px 0; \}/);
});

// Auto refresh. Photoshop is simulated: emit() stands for an action notification.
const settle = (ms = 230) => new Promise(resolve => setTimeout(resolve, ms));
async function watched({ unavailable = false } = {}) {
  const f = homeFixture(), registered = new Map(), calls = { modal: 0, batch: 0, reads: 0 };
  let stack = [{id:3, name:"b", kind:"normal", visible:true, opacity:100}, {id:2, name:"a", kind:"normal", visible:true, opacity:100}, f.original];
  Object.defineProperty(f.doc, "layers", { get() { calls.reads++; return stack; }, set(value) { stack = value; } });
  const modal = f.ps.core.executeAsModal;
  f.ps.core.executeAsModal = (...args) => { calls.modal++; return modal(...args); };
  f.ps.action = {
    async batchPlay() { calls.batch++; return [{}]; },
    async addNotificationListener(events, callback) {
      if (unavailable) throw Error("no notifications");
      for (const event of events) registered.set(event, callback);
    },
    async removeNotificationListener(events, callback) { for (const event of events) if (registered.get(event) === callback) registered.delete(event); }
  };
  const emit = (...events) => { for (const event of events) registered.get(event)?.(event, {}); };
  const rows = () => f.h.nodes.get("frames").children;
  const list = () => rows().filter(row => row.children[0].children[0]).map(row => (row.children[0].children[0].checked ? "+" : "-") + row.children[1].textContent);
  const box = name => rows().find(row => row.children[1].textContent === name).children[0].children[0];
  const uncheck = name => { const control = box(name); control.checked = false; control.listeners[0].callback(); };
  await f.click("openDissolve");
  await settle(20);
  return { ...f, registered, calls, emit, rows, list, box, uncheck, get layers() { return stack; }, set layers(value) { stack = value; } };
}
const pixel = (id, name) => ({id, name, kind:"normal", visible:true, opacity:100});

test("new, duplicated, pasted, deleted, renamed, reordered, grouped and merged layers update the list by themselves", async () => {
  const f = await watched();
  for (const name of ["make","delete","duplicate","paste","cut","copyToLayer","cutToLayer","placeEvent","set","rename","move","show","hide",
    "groupEvent","ungroup","mergeLayersNew","mergeVisible","flattenImage","undo","revert","select","open","close","convertMode"]) assert.ok(f.registered.has(name), name);
  const after = async (event, change, expected) => { change(); f.emit(event); await settle(); assert.deepEqual(f.list(), expected, event); };
  await after("make", () => f.layers.unshift(pixel(4, "c")), ["+c","+b","+a"]);
  await after("duplicate", () => f.layers.unshift(pixel(5, "c copy")), ["+c copy","+c","+b","+a"]);
  await after("paste", () => f.layers.unshift(pixel(6, "pasted")), ["+pasted","+c copy","+c","+b","+a"]);
  await after("delete", () => f.layers = f.layers.filter(layer => layer.id < 5 && layer.id !== 4), ["+b","+a"]);
  await after("set", () => f.layers[0].name = "B", ["+B","+a"]);
  await after("move", () => f.layers = [f.layers[1], f.layers[0], f.original], ["+a","+B"]);
  assert.equal(f.rows()[0].children[2].textContent, "100%");
  const ungrouped = f.layers;
  await after("groupEvent", () => f.layers = [{id:9, name:"g", kind:"group", visible:true, layers:ungrouped.slice(0, 2)}, f.original], ["+","+a","+B"]);
  await after("ungroup", () => f.layers = ungrouped, ["+a","+B"]);
  await after("mergeLayersNew", () => f.layers = [pixel(10, "merged"), f.original], ["+merged"]);
  await after("undo", () => f.layers = ungrouped, ["+a","+B"]);
});

test("a history step without an event is picked up by the once-a-second ID check", async () => {
  const f = await watched();
  await settle(1100);
  f.layers.unshift(pixel(4, "redone")); f.doc.activeHistoryState = {id:101};
  await settle(1100);
  assert.deepEqual(f.list(), ["+redone","+b","+a"]);
  const reads = f.calls.reads;
  await settle(2100);
  assert.equal(f.calls.reads, reads, "nothing moved, so the layers are not read again");
});

test("opening, switching and closing documents update the list", async () => {
  const f = await watched();
  const other = {...f.doc, id:8, layers:[pixel(2, "other")]};
  f.ps.app.documents.push(other); f.ps.app.activeDocument = other; f.emit("open"); await settle();
  assert.deepEqual(f.list(), ["+other"]);
  f.ps.app.activeDocument = f.doc; f.emit("select"); await settle();
  assert.deepEqual(f.list(), ["+b","+a"]);
  f.ps.app.documents = []; f.ps.app.activeDocument = null; f.emit("close");
  assert.equal(f.h.nodes.get("dissolveEmpty").style.display, "flex");
});

test("a burst of events is one read, and events that change no layer redraw nothing", async () => {
  const f = await watched();
  await settle();
  const row = f.rows()[0];
  let reads = f.calls.reads;
  for (let i = 0; i < 20; i++) f.emit("set", "select");
  await settle();
  assert.equal(f.calls.reads - reads, 1);
  assert.equal(f.rows()[0], row, "same row element: no redraw");
  f.layers.unshift(pixel(4, "c"));
  reads = f.calls.reads;
  for (let i = 0; i < 5; i++) f.emit("make");
  assert.equal(f.calls.reads, reads, "nothing is read until the burst is over");
  await settle();
  assert.deepEqual(f.list(), ["+c","+b","+a"]);
});

test("nothing is listened to or read once the Dissolve screen is left", async () => {
  const f = await watched();
  f.emit("make");
  await f.click("homeButton");
  assert.equal(f.registered.size, 0);
  const reads = f.calls.reads;
  f.layers.unshift(pixel(4, "c")); f.doc.activeHistoryState = {id:101};
  await settle(1300);
  assert.equal(f.calls.reads, reads);
  await f.click("openDissolve"); await settle(20);
  assert.ok(f.registered.has("make"));
  f.h.registration.panels.vfxTools.invokeMenu("advancedBody");
  const hidden = f.calls.reads;
  f.layers.unshift(pixel(5, "d")); f.emit("make"); await settle();
  assert.equal(f.calls.reads, hidden, "not while a menu view covers the screen");
  await f.click("closeAdvanced"); await settle();
  assert.deepEqual(f.list().slice(0, 1), ["+d"]);
});

test("auto refresh only reads: no modal scope, no batchPlay, same selection and history", async () => {
  const f = await watched();
  const before = {...f.calls}, active = f.doc.activeLayers.slice(), history = f.doc.activeHistoryState.id;
  f.layers.unshift(pixel(4, "c")); f.emit("make"); await settle(1300);
  assert.deepEqual([f.calls.modal, f.calls.batch], [before.modal, before.batch]);
  assert.deepEqual(f.doc.activeLayers, active);
  assert.equal(f.doc.activeHistoryState.id, history);
});

test("events raised by the panel's own work neither read mid-operation nor wipe the message", async () => {
  const f = await watched();
  let release, during;
  const modal = f.ps.core.executeAsModal;
  f.ps.core.executeAsModal = async () => {
    await new Promise(resolve => { release = resolve; });
    const reads = f.calls.reads;
    f.layers.unshift(pixel(4, "made by the tool")); f.emit("make", "set", "select");
    await settle();
    during = f.calls.reads - reads;
    throw Error("the tool failed");
  };
  const running = f.click("autoOpacity");
  await settle(20); release(); await running;
  assert.equal(during, 0);
  const message = f.h.nodes.get("status").textContent;
  assert.match(message, /tool\sfailed/);
  f.emit("set"); await settle();
  assert.deepEqual(f.list(), ["+made by the tool","+b","+a"], "read once it has finished");
  assert.equal(f.h.nodes.get("status").textContent, message);
  f.ps.core.executeAsModal = modal;
});

test("a failed Create message survives the refresh that follows it", async () => {
  const f = await watched();
  f.ps.imaging.getPixels = async ({layerID}) => ({sourceBounds:{left:layerID === 2 ? 0 : 5, top:0}, imageData:{width:2, height:2, components:4, componentSize:8, colorSpace:"RGB",
    getData:async () => new Uint8Array(16).fill(255), dispose() {}}});
  await f.click("exportSDF");
  await settle();
  assert.match(f.h.nodes.get("status").textContent, /^Not\screated\./);
  assert.equal(f.h.nodes.get("preview").src, "data:image/jpeg;base64,AA==");
  f.layers[0].name = "renamed"; f.emit("set"); await settle();
  assert.match(f.h.nodes.get("status").textContent, /^Not\screated\./);
});

test("auto refresh keeps hand-unchecked layers, scroll position and keyboard focus", async () => {
  const f = await watched();
  f.uncheck("a");
  f.box("b").focus();
  f.h.nodes.get("scrollArea").scrollTop = 120;
  const a = f.layers.find(layer => layer.name === "a");
  a.name = "A"; f.layers.unshift(pixel(4, "c")); f.emit("make"); await settle();
  assert.deepEqual(f.list(), ["+c","+b","-A"]);
  assert.equal(f.h.nodes.get("scrollArea").scrollTop, 120);
  assert.equal(f.h.document.activeElement, f.box("b"));
  f.layers = [a, ...f.layers.filter(layer => layer !== a)]; f.emit("move"); await settle();
  assert.deepEqual(f.list(), ["-A","+c","+b"], "reordered");
  f.layers = f.layers.filter(layer => layer !== a); f.emit("delete"); await settle();
  f.layers = [a, ...f.layers]; f.emit("undo"); await settle();
  assert.deepEqual(f.list(), ["-A","+c","+b"], "delete undone");
});

test("without notifications the screen, Refresh and the history check still work", async () => {
  const f = await watched({ unavailable: true });
  assert.deepEqual(f.list(), ["+b","+a"]);
  assert.equal(f.registered.size, 0);
  f.layers.unshift(pixel(4, "c")); await f.click("refresh");
  assert.deepEqual(f.list(), ["+c","+b","+a"]);
  f.layers.unshift(pixel(5, "d")); f.doc.activeHistoryState = {id:101};
  await settle(1100);
  assert.deepEqual(f.list(), ["+d","+c","+b","+a"]);
});

test("the message box is drawn only while there is a message", async () => {
  // UXP does not follow the browser on :empty, so the box hangs on a class that status() sets.
  const css = fs.readFileSync(path.join(fixedRoot, "style.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(css, /:empty/);
  for (const [, selectors, body] of css.matchAll(/([^{}]*#status[^{}]*)\{([^{}]*)\}/g)) {
    if (/(^|;|\s)(padding|background|border[\w-]*|margin)\s*:(?!\s*0\s*;)/.test(body))
      for (const selector of selectors.split(",")) assert.match(selector, /#status(\.error)?\.filled/, selector.trim());
    assert.doesNotMatch(body, /(^|;|\s)border(-top|-right|-bottom|-left)?\s*:/, "border shorthand: " + selectors.trim());
  }
  // Photoshop showed a side colour losing to the base border-color, so overrides use the same property names.
  assert.doesNotMatch(css, /border-(top|right|bottom|left)-(color|style)/);
  assert.match(css, /#sequenceTopSlot #status\.filled \{[^}]*border-left-width: 4px;[^}]*border-color: #e8662a;/);
  const {doc,h,click} = homeFixture();
  const filled = () => /\bfilled\b/.test(h.nodes.get("status").className || "");
  const check = step => assert.equal(filled(), h.nodes.get("status").textContent !== "", step);
  check("startup"); assert.equal(filled(), false);
  await click("openDissolve");
  assert.equal(h.nodes.get("status").textContent, ""); assert.equal(filled(), false, "no message on entering Dissolve");
  check("enter");
  await click("homeButton"); check("home"); assert.equal(filled(), false);
  doc.mode = "Grayscale";
  await click("openSequence"); check("failure"); assert.equal(filled(), true);
  assert.match(h.nodes.get("status").className, /\berror\b/);
  await click("openDissolve"); await click("homeButton");
  assert.equal(h.nodes.get("status").textContent, ""); assert.equal(filled(), false, "the box leaves with the message");
});
test("an empty layer stops Create and Calculate Only with its name; painting it is enough", async () => {
  const {doc, ps, h, click} = homeFixture();
  const layer = (id, name) => ({id, name, kind:"normal", visible:true, opacity:100});
  doc.layers = [layer(3, "02"), layer(2, "01")];
  ps.action = {batchPlay:async () => [{}]};
  let painted = false;
  ps.imaging.getPixels = async ({layerID}) => ({sourceBounds:{left:0, top:0}, imageData:{width:2, height:2, components:4, componentSize:8, colorSpace:"RGB",
    getData:async () => new Uint8Array(16).fill(layerID === 2 || painted ? 255 : 0), dispose() {}}});
  const status = () => h.nodes.get("status").textContent.replace(/\u00a0/g, " ");
  await click("openDissolve");
  await click("exportSDF");
  assert.equal(status(), 'Not created. Layer "02" is empty. Paint a shape first.');
  await click("calculate");
  assert.equal(status(), 'Layer "02" is empty. Paint a shape first.');
  assert.equal(doc.layers.length, 2);
  assert.deepEqual(doc.layers.map(item => item.opacity), [100, 100]);
  painted = true;
  await click("calculate");
  assert.match(status(), /^Calculated/);
  await click("exportSDF");
  assert.match(status(), /✓/);
});
test("the drawing guide lives in the header and only the Dissolve header shows it", () => {
  const html = fs.readFileSync(path.join(__dirname, "../plugin/index.html"), "utf8"), css = fs.readFileSync(path.join(__dirname, "../plugin/style.css"), "utf8");
  const header = html.slice(html.indexOf('id="pageHeader"'), html.indexOf('id="homeButton"'));
  assert.ok(header.includes('id="drawGuide"'));
  for (const line of ["Start with the full shape on the bottom layer.", "Duplicate it, erase a little, and repeat upward.", "4–8 layers usually work best."])
    assert.ok(header.replace(/&nbsp;/g, " ").includes(`<p>${line}</p>`), line);
  assert.match(css, /#drawGuide \{ display: none; \}/);
  assert.match(css, /\.dissolveBand #drawGuide \{ display: block;/);
  assert.doesNotMatch(css, /\.sequenceBand #drawGuide/);
});
