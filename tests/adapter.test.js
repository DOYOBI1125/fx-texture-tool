"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { makeAdapter } = require("../plugin/host/adapter");
function mock() {
  const doc = { id: 7, mode: "RGB", bitsPerChannel: 16, width: 8, height: 8, colorProfileName: "sRGB", activeHistoryState: { id: 5 }, layers: [], async createPixelLayer() { const layer = { id: 12 }; this.layers.push(layer); return layer; } };
  const log = [], context = { isCancelled: false, hostControl: { async suspendHistory() { log.push("suspend"); return {}; }, async resumeHistory(_, commit) { log.push(commit ? "commit" : "rollback"); if (!commit) doc.layers = []; } } };
  const ps = { app: { documents: [doc] }, constants: { DocumentMode: { RGB: "RGB" }, BitsPerChannelType: { EIGHT: 8, SIXTEEN: 16 }, LayerKind: { NORMAL: "normal" } }, core: { executeAsModal: async fn => fn(context) }, imaging: { async createImageDataFromBuffer(_, options) { log.push(options); return { dispose() { log.push("dispose"); } }; }, async putPixels() { log.push("put"); } } };
  return { doc, context, ps, log, adapter: makeAdapter(ps), pixels: { data: new Uint16Array(16), width: 2, height: 2, bits: 16, fullRange: true } };
}
test("output creates one transaction, explicitly preserves range and disposes", async () => {
  const m = mock(); await m.adapter.writeLayer(7, m.pixels); assert.equal(m.doc.layers.length, 1); assert.equal(m.log[0], "suspend"); assert.equal(m.log[1].fullRange, true); assert.deepEqual(m.log.slice(-3), ["put", "dispose", "commit"]);
});
test("exceptions at creation and write rollback without residue", async () => {
  for (const hook of ["afterCreate", "afterWrite"]) { const m = mock(); await assert.rejects(m.adapter.writeLayer(7, m.pixels, { [hook]: async () => { throw new Error("injected"); } }), /injected/); assert.equal(m.doc.layers.length, 0); assert.equal(m.log.at(-1), "rollback"); if (hook === "afterWrite") assert.ok(m.log.includes("dispose")); }
});
test("native cancellation throws for host auto rollback, makes no forbidden resume call", async () => {
  const m = mock(); await assert.rejects(m.adapter.writeLayer(7, m.pixels, { afterWrite: async () => { m.context.isCancelled = true; } }), { name: "AbortError" }); assert.ok(m.log.includes("dispose")); assert.ok(!m.log.includes("commit") && !m.log.includes("rollback"));
});
test("stale input, closed document and bit mismatch fail before mutation", async () => {
  const m = mock(); await assert.rejects(m.adapter.writeLayer(7, m.pixels, { historyStateID: 4 }), /out of date/); await assert.rejects(m.adapter.writeLayer(77, m.pixels), /was closed/); await assert.rejects(m.adapter.writeLayer(7, { ...m.pixels, bits: 8 }), /bit depth/); assert.equal(m.log.length, 0);
  m.ps.app.activeDocument={id:99}; await assert.rejects(m.adapter.writeLayer(7,m.pixels,{requireActive:true}),/output document changed/); assert.equal(m.doc.layers.length,0); assert.equal(m.log.length,0);
});
test("dissolve validates nested IDs against current ancestor eligibility before querying pixels", async () => {
  const {doc, ps, adapter} = mock();
  ps.constants.LayerKind.GROUP = "group";
  const frame = {id:21, name:"Frame", kind:"normal", visible:true};
  const inner = {id:22, name:"Inner", kind:"group", visible:true, layers:[frame]};
  const outer = {id:23, name:"Outer", kind:"group", visible:true, layers:[inner]};
  doc.layers = [outer];
  const requests = [];
  ps.action = {batchPlay: async ([command]) => { requests.push(command._target.map(ref=>ref._id)); return [{}]; }};
  const options = {dissolveFrame:true};
  assert.equal((await adapter.validateLayer(7,21,options)).layer, frame);
  await assert.rejects(adapter.validateLayer(7,21), /top-level/);
  await assert.rejects(adapter.validateLayer(7,22,options), /normal pixel layer/);
  outer.visible = false;
  await assert.rejects(adapter.validateLayer(7,21,options), /hidden/);
  outer.visible = true;
  inner.positionLocked = true;
  await assert.rejects(adapter.validateLayer(7,21,options), /locked/);
  inner.positionLocked = false;
  outer.name = "VFX Dissolve Output";
  await assert.rejects(adapter.validateLayer(7,21,options), /output layer/);
  assert.deepEqual(requests, [[21,7]]);
});
test("a new dissolve layer created inside a group is moved above the top group before writing", async () => {
  const {doc, ps, adapter, pixels} = mock();
  ps.constants.ElementPlacement = {PLACEBEFORE:"before"};
  const existing = {id:30};
  const top = {id:31, layers:[existing]};
  doc.layers = [top];
  const calls = [];
  doc.createPixelLayer = async ({name}) => {
    const added = {id:32,name,parent:top,move(anchor, placement) {
      calls.push([anchor.id,placement]);
      top.layers.pop();
      doc.layers.unshift(this);
      this.parent = null;
    }};
    top.layers.push(added);
    return added;
  };
  ps.imaging.putPixels = async () => { calls.push("pixels"); };
  await adapter.writeLayer(7,pixels,{name:"New",topLevel:true});
  assert.deepEqual(calls,[[31,"before"],"pixels"]);
  assert.deepEqual(doc.layers.map(layer=>layer.id),[32,31]);
  assert.deepEqual(top.layers,[existing]);
});
