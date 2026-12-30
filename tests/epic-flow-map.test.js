"use strict";
const assert = require("node:assert/strict"), { test } = require("node:test");
const fs = require("node:fs");
const { makeAdapter } = require("../plugin/host/adapter");
const { makeEpicFlowMap } = require("../plugin/host/epic-flow-map");
const { uvMap } = require("../plugin/core/flow");

const official = fs.readFileSync(require.resolve("../plugin/resources/FlowMap.atn"));
const originalLayer = Object.freeze({ id: 10, name: "Protected original" });
function fixture(opts = {}) {
  const source = { id: 1, width: 4, height: 2, mode: "CMYK", bitsPerChannel: 16, layers: [originalLayer] };
  const events = [], writes = [], stages = [];
  let serial = 20, pickerCalls = 0;
  const app = { documents: opts.noDocument ? [] : [source], activeDocument: opts.noDocument ? null : source, actionTree: [],
    async createDocument(options) {
      assert.deepEqual(options,{name:"Epic Flow Map",width:4,height:2,mode:"RGBColorMode",depth:8,fill:"transparent",profile:"sRGB IEC61966-2.1"});
      events.push("new");
      if (opts.returnSource) return source;
      const doc = {
        id: ++serial, width: options.width, height: options.height, mode: "RGB", bitsPerChannel: 8,
        layers: [{ id: ++serial, name: "Empty" }],
        async createPixelLayer({ name }) {
          assert.equal(name, "Epic Identity UV");
          const layer = { id: ++serial, name }; this.layers.unshift(layer);
          return layer;
        },
        async flatten() {
          events.push("flatten");
          this.layers = [{ id: ++serial, name: "Background", isBackgroundLayer: !opts.notBackground, bytes: this.layers[0].bytes }];
          if (opts.wrongTarget) app.activeDocument = source;
        }
      };
      this.documents.push(doc); this.activeDocument = doc; return doc;
    }
  };
  const epic = {name:"Create Flow Map", async play() {
    const work = app.activeDocument;
    assert.notEqual(work,source);
    assert.deepEqual(work.layers.map(l=>[l.name,l.isBackgroundLayer]),[["Background",true]]);
    assert.deepEqual(work.layers[0].bytes, writes.at(-1));
    events.push("play");
    if (opts.play) return opts.play(work);
    work.layers.unshift({id:++serial,name:"FinalFlowmap"});
  }};
  const set = {name:"FlowMap",actions:[epic]};
  if (opts.loaded) app.actionTree.push(set);
  const ps = {
    app, constants:{DocumentMode:{RGB:"RGB"},BitsPerChannelType:{EIGHT:8,SIXTEEN:16}},
    core:{async executeAsModal(fn, options) {
      assert.deepEqual(options,{commandName:"Epic Create Flow Map",interactive:true});
      events.push("modal");
      const autoClose = new Set(), previous = app.activeDocument;
      if (opts.switchDocument) app.activeDocument = {id: 2};
      try { return await fn({ hostControl: {
        async registerAutoCloseDocument(id) { assert.notEqual(id, source.id); autoClose.add(id); events.push("register"); },
        async unregisterAutoCloseDocument(id) { assert.equal(autoClose.delete(id),true); events.push("keep"); }
      }}); } finally {
        if (autoClose.has(app.activeDocument?.id)) app.activeDocument = previous;
        app.documents = app.documents.filter(d => !autoClose.has(d.id));
      }
    }},
    action:{async batchPlay(commands) {
      assert.deepEqual(commands,[{_obj:"open",null:{_path:"bundled-atn",_kind:"local"},_options:{dialogOptions:"silent"}}]);
      events.push("load");
      if (opts.loadResult) return [opts.loadResult];
      app.actionTree.push(set); return [{}];
    }},
    imaging:{
      async createImageDataFromBuffer(data, options) {
        assert.deepEqual(options,{width:4,height:2,components:4,colorSpace:"RGB",colorProfile:"sRGB IEC61966-2.1",fullRange:false});
        assert.ok(data instanceof Uint8Array);
        return {data, dispose() { events.push("dispose"); }};
      },
      async putPixels({documentID,layerID,imageData,replace,targetBounds}) {
        assert.equal(documentID,app.activeDocument.id); assert.notEqual(documentID,source.id);
        assert.equal(replace,true); assert.deepEqual(targetBounds,{left:0,top:0});
        const layer = app.activeDocument.layers.find(l=>l.id===layerID);
        assert.equal(layer.name,"Epic Identity UV");
        layer.bytes = Array.from(imageData.data); writes.push(layer.bytes); events.push("write");
      }
    }
  };
  const file = {async read({format}) { assert.equal(format,"binary"); return opts.badAsset ? new Uint8Array(1) : official; }};
  const storage = {formats:{binary:"binary"},localFileSystem:{
    async getPluginFolder() {
      events.push("bundle");
      return {async getEntry(folder) { assert.equal(folder,"resources"); return { async getEntry(name) { assert.equal(name,"FlowMap.atn"); return file; }}; }};
    },
    createSessionToken(entry) { assert.equal(entry,file); return "bundled-atn"; },
    async getFileForOpening() { pickerCalls++; assert.fail("File picker must never be called"); },
    async getEntryForPersistentToken() { assert.fail("No persistent tokens"); }
  }};
  const run = makeEpicFlowMap(ps,storage,makeAdapter(ps));
  return {app,events,writes,stages,source,set,pickerCalls:()=>pickerCalls,
    run:(cancelled=()=>false)=>run({cancelled,stage:name=>stages.push(name),status(){}})};
}

test("first launch and repeat use a bundled action and full-size top-left UV without pickers",async()=>{
  const h=fixture();
  const first=await h.run();
  assert.equal(first.document.width,4); assert.equal(first.document.height,2);
  assert.equal(first.document.layers[0].name,"FinalFlowmap");
  assert.deepEqual(h.writes[0],[
    0,0,0,255,85,0,0,255,170,0,0,255,255,0,0,255,
    0,255,0,255,85,255,0,255,170,255,0,255,255,255,0,255
  ]);
  assert.deepEqual(h.events,["modal","bundle","load","new","register","write","dispose","flatten","play","keep"]);
  h.app.activeDocument=h.source;
  const repeated=await h.run();
  assert.notEqual(first.document.id,repeated.document.id);
  assert.deepEqual(h.app.documents,[h.source,first.document,repeated.document]);
  assert.deepEqual(h.source.layers,[originalLayer]);
  assert.equal(h.pickerCalls(),0);
  assert.equal(h.events.filter(event=>event==="load").length,1);
  assert.deepEqual(h.writes[0],h.writes[1]);
});
test("a single texel axis stays at the origin with edge-aligned work UV", () => {
  for (const [width,height,expected] of [
    [1,1,[0,0,0,255]], [1,2,[0,0,0,255,0,255,0,255]], [2,1,[0,0,0,255,255,0,0,255]]
  ]) assert.deepEqual(Array.from(uvMap(width,height,false,8,{edgeAligned:true}).data),expected);
});
test("preexisting exact action does not read bundled asset, duplicate action rejects",async()=>{
  const h=fixture({loaded:true,badAsset:true});
  await h.run(); assert.equal(h.events.includes("bundle"),false);
  h.app.activeDocument=h.source; h.app.actionTree.push(h.set);
  await assert.rejects(h.run(),/only one FlowMap set/);
  assert.equal(h.writes.length,1);
});
test("missing active document, changed target, and preflight cancellation are non-mutating",async()=>{
  const missing=fixture({noDocument:true});
  await assert.rejects(missing.run(),/Open a document/); assert.deepEqual(missing.events,[]);
  const switched=fixture({switchDocument:true});
  await assert.rejects(switched.run(),/active document changed/); assert.deepEqual(switched.events,["modal"]);
  const cancelled=fixture(); await assert.rejects(cancelled.run(()=>true),{name:"AbortError"});
  assert.deepEqual(cancelled.events,[]);
});
test("bad asset or host refusal aborts without creating a document",async()=>{
  for (const options of [{badAsset:true},{loadResult:{_obj:"error",message:"bad import"}}]) {
    const h=fixture(options);
    await assert.rejects(h.run(),/FlowMap.atn/); assert.deepEqual(h.app.documents,[h.source]);
    assert.equal(h.pickerCalls(),0);
  }
});
test("wrong/background-less/foreign document never receives action playback",async()=>{
  for (const option of ["returnSource","notBackground","wrongTarget"]) {
    const h=fixture({loaded:true,[option]:true});
    await assert.rejects(h.run());
    assert.deepEqual(h.app.documents,[h.source]); assert.deepEqual(h.source.layers,[originalLayer]);
    assert.equal(h.events.includes("play"),false);
  }
});
test("cancellation after pixel write disposes the buffer and closes only the work document",async()=>{
  const h=fixture({loaded:true});
  await assert.rejects(h.run(()=>h.events.includes("write")),{name:"AbortError"});
  assert.deepEqual(h.events,["modal","new","register","write","dispose"]);
  assert.deepEqual(h.app.documents,[h.source]);
});
test("Liquify cancel and missing output discard only the work document and allow retry",async()=>{
  let attempt=0;
  const h=fixture({loaded:true,play(work){
    if (++attempt===1) throw Object.assign(Error("cancel"),{number:-128});
    if (attempt===3) work.layers.unshift({name:"FinalFlowmap",id:77});
  }});
  await assert.rejects(h.run(),{name:"AbortError"});
  assert.deepEqual(h.app.documents,[h.source]);
  await assert.rejects(h.run(),/FinalFlowmap/);
  assert.deepEqual(h.app.documents,[h.source]);
  assert.equal((await h.run()).layerID,77);
  assert.deepEqual(h.source.layers,[originalLayer]);
  assert.equal(h.pickerCalls(),0);
});
