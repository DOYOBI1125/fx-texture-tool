"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {makeAdapter}=require("../plugin/host/adapter");
const {makeOpacityExport}=require("../plugin/host/opacity-export");
const {threshold, previewDissolve}=require("../plugin/core/dissolve");
function fixture(bits=8) {
  const maximum=bits===16?32768:255,events=[],frames=[];
  const doc={id:7,width:7,height:1,mode:"RGB",bitsPerChannel:bits,colorProfileName:"sRGB",activeHistoryState:{id:123},layers:[]};
  function layer(id,count,opacity,name) {
    const data=bits===16?new Uint16Array(5*4):new Uint8Array(5*4);
    for(let x=0;x<count;x++) {data[x*4]=maximum;data[x*4+3]=maximum;}
    if(count) data[3]=bits===16?16384:128; // intrinsic half alpha survives preparation opacity
    return {id,name,opacity,kind:"normal",visible:true,isBackgroundLayer:false,boundsNoEffects:{left:1,top:0,right:6,bottom:1},data};
  }
  const base=layer(1,5,100,"base");base.isBackgroundLayer=true;doc.layers.push(base,layer(2,5,42,"not a frame"));
  for(let k=0;k<5;k++){doc.layers.push(layer(10+k,5-k,17+k,k===0?"Background":"frame"));frames.push({id:10+k,name:"frame",weight:k/5});}
  const initial=doc.layers.slice(), prior=new Map(initial.map(l=>[l.id,l.opacity]));
  const restore=()=>{doc.layers=initial.slice();doc.activeLayers=[initial.at(-1)];for(const l of initial)l.opacity=prior.get(l.id);};
  doc.activeLayers=[initial.at(-1)];
  const f={events,doc,frames,maximum,wrote:false,failRead:0,failWrite:false,failGroup:false,nativeCancel:false};
  const context={isCancelled:false,hostControl:{async suspendHistory(){events.push("suspend");return 1;},async resumeHistory(_,commit){events.push(commit?"commit":"rollback");if(!commit)restore();}}};
  const ps={app:{documents:[doc],activeDocument:doc},constants:{DocumentMode:{RGB:"RGB"},BitsPerChannelType:{EIGHT:8,SIXTEEN:16},LayerKind:{NORMAL:"normal"},ElementPlacement:{PLACEBEFORE:"placeBefore"}},
    action:{async batchPlay(descriptors){const id=descriptors[0]._target[0]._id,l=doc.layers.find(l=>l.id===id);return [{opacity:l.opacity,fillOpacity:100,mode:{_value:"normal"}}];}},
    core:{async executeAsModal(operation){events.push("modal");try{return await operation(context);}catch(error){if(context.isCancelled){events.push("native-auto-rollback");restore();}throw error;}}},
    imaging:{async getPixels(options){
      events.push("read:"+options.layerID);assert.equal(options.applyAlpha,false);assert.equal("historyStateID" in options,false,"export must read current normalized state inside suspension");
      const l=doc.layers.find(l=>l.id===options.layerID);assert.equal(l.opacity,100);if(f.failRead===l.id)throw Error("read failure");
      return {sourceBounds:{left:1,top:0},imageData:{colorSpace:"RGB",componentSize:bits,width:5,height:1,components:4,colorProfile:"sRGB",async getData(){return l.data.slice();},dispose(){events.push("dispose-read");}}};
    },async createImageDataFromBuffer(data){return {data:data.slice(),dispose(){events.push("dispose-write");}};},async putPixels({layerID,imageData}){
      f.output=imageData.data;doc.layers.find(l=>l.id===layerID).data=f.output;
      f.wrote=true;if(f.nativeCancel)context.isCancelled=true;if(f.failWrite)throw Error("write failure");
    }}
  };
  let nextID=88;
  function insertOutput(name) {
    const output={id:nextID++,name,visible:true,move(target){
      doc.layers.splice(doc.layers.indexOf(this),1);
      doc.layers.splice(doc.layers.indexOf(target),0,this);
    }};
    doc.layers.splice(doc.layers.indexOf(doc.activeLayers[0]),0,output);
    doc.activeLayers=[output];return output;
  }
  doc.createPixelLayer=async ({name})=>{events.push("create");return insertOutput(name);};
  doc.createLayerGroup=async ({name,fromLayers})=>{
    if(f.failGroup) throw Error("group failure");
    const group=insertOutput(name);
    group.layers=fromLayers;
    for(const child of fromLayers)doc.layers.splice(doc.layers.indexOf(child),1);
    return group;
  };
  f.ps=ps;f.context=context;f.adapter=makeAdapter(ps);f.api=makeOpacityExport(ps,f.adapter);f.originalPixels=doc.layers.map(l=>Array.from(l.data));return f;
}
test("five explicit IDs receive20/40/60/80/100 in one Undo group; backgrounds and non-targets untouched",async()=>{
  const f=fixture();await f.api.assign(7,f.frames);
  assert.deepEqual(f.doc.layers.slice(2).map(l=>l.opacity),[20,40,60,80,100]);assert.deepEqual(f.doc.layers.slice(0,2).map(l=>l.opacity),[100,42]);
  assert.equal(f.events.filter(x=>x==="suspend").length,1);assert.equal(f.events.at(-1),"commit");assert.deepEqual(f.doc.layers.map(l=>Array.from(l.data)),f.originalPixels);
});
test("8/16bit export restores input opacity, places an isolated group at the top, and preserves integer masks",async()=>{
  for(const bits of [8,16]) {
    const f=fixture(bits), output=await f.api.exportLayer(7,f.frames);
    const [group,...source]=f.doc.layers;
    const [timing,matte]=group.layers;
    assert.equal(output.layerID,timing.id);assert.equal(f.doc.layers.length,8);
    assert.deepEqual(source.map(l=>l.opacity),[100,42,17,18,19,20,21]);
    assert.ok(source.every(l=>l.visible));
    assert.equal(matte.data.length,7*3);assert.ok(matte.data.every(v=>v===0));
    assert.equal(f.events.filter(x=>x==="suspend").length,1);assert.equal(f.events.filter(x=>x==="commit").length,1);
    assert.deepEqual(source.map(l=>Array.from(l.data)),f.originalPixels);
    for(let k=0;k<5;k++)assert.deepEqual(Array.from(threshold(output.result.data,output.result.keys[k])),[0,...Array.from({length:5},(_,x)=>Number(x<5-k)),0]);
    assert.ok(Array.from(threshold(output.result.data,output.result.maximum)).every(v=>v===0));
  }
});
test("8/16bit alpha export preserves coverage separately from integer timing", async () => {
  for (const bits of [8, 16]) {
    const f = fixture(bits);
    const faint = Math.round(f.maximum / 4);
    const edge = Math.round(f.maximum * 3 / 4);
    f.doc.layers[2].data[3] = edge;
    f.doc.layers[2].data[4 * 4 + 3] = faint;
    const { result } = await f.api.exportLayer(7, f.frames);
    assert.deepEqual(Array.from(result.coverage), [0, edge, f.maximum, f.maximum, f.maximum, faint, 0]);
    assert.deepEqual(Array.from(f.output.filter((_, i) => i % 4 === 3)), Array.from(result.coverage));
    assert.deepEqual(Array.from(f.output.filter((_, i) => i % 4 === 0)), Array.from(result.data));
    assert.equal(result.data[5], 0);
    assert.deepEqual(Array.from(threshold(result.data, 0)), [0, 1, 1, 1, 1, 0, 0]);
    const replayGray = q => Array.from(previewDissolve(result, q).data.filter((_, i) => i % 4 === 0));
    assert.deepEqual(replayGray(0), [0, 191, 255, 255, 255, 64, 0]);
    assert.equal(replayGray(result.data[4] - 1)[5], 64);
    assert.equal(replayGray(result.data[4])[5], 0);
    assert.deepEqual(replayGray(result.maximum), [0, 0, 0, 0, 0, 0, 0]);
  }
});
// The fixture paints red, which the brightness mode does not count as a shape.
function paintWhite(f) { for (const layer of f.doc.layers.slice(2)) for (let i = 0; i < layer.data.length; i += 4) if (layer.data[i + 3]) layer.data.fill(f.maximum, i, i + 3); }
test("luminance mode keeps an opaque timing map", async () => {
  const f = fixture(); paintWhite(f);
  const { result } = await f.api.exportLayer(7, f.frames, { mask: "luminance" });
  assert.equal(result.coverage, undefined);
  assert.ok(f.output.every((value, i) => i % 4 !== 3 || value === f.maximum));
});
test("assignment cancellation rolls all targets back, invalid target sets fail before mutation",async()=>{
  const f=fixture();await assert.rejects(f.api.assign(7,f.frames,{cancelled:()=>f.doc.layers[2].opacity===20}),/cancelled/);assert.deepEqual(f.doc.layers.slice(2).map(l=>l.opacity),[17,18,19,20,21]);
  for(const frames of [[{id:1,weight:0}],[f.frames[0],f.frames[0]],[]]){const g=fixture();await assert.rejects(g.api.assign(7,frames));assert.ok(!g.events.includes("suspend"));}
});
test("read/write/group failures and cooperative/native cancellation restore opacity and remove output via history",async()=>{
  for(const mode of ["read","write","group","cancel","native"]) {
    const f=fixture();f.failRead=mode==="read"?11:0;f.failWrite=mode==="write";f.failGroup=mode==="group";f.nativeCancel=mode==="native";
    await assert.rejects(f.api.exportLayer(7,f.frames,{cancelled:()=>mode==="cancel"&&f.wrote}));
    assert.equal(f.doc.layers.length,7);assert.deepEqual(f.doc.layers.slice(2).map(l=>l.opacity),[17,18,19,20,21]);
    if(mode==="native"){assert.ok(!f.events.includes("rollback"));assert.ok(f.events.includes("native-auto-rollback"));}else assert.ok(f.events.includes("rollback"));
  }
});
test("non-nested silhouettes and invalid timing rollback100% normalization without output",async()=>{
  for(const mode of ["grow","time"]){const f=fixture();if(mode==="grow"){f.doc.layers[2].data[3]=0;}else f.frames[1].weight=0;await assert.rejects(f.api.exportLayer(7,f.frames));assert.equal(f.doc.layers.length,7);assert.equal(f.doc.layers[2].opacity,17);assert.ok(f.events.includes("rollback"));}
});
test("output chooser cancellation completes before modal or opacity changes; no file writer is claimed",async()=>{
  const f=fixture();assert.deepEqual(await f.api.exportLayer(7,f.frames,{chooseOutput:async()=>null}),{cancelled:true});assert.deepEqual(f.events,[]);assert.equal(f.doc.layers[2].opacity,17);
  await assert.rejects(f.api.exportLayer(7,f.frames,{chooseOutput:async()=>{throw Error("picker failure");}}),/picker failure/);assert.deepEqual(f.events,[]);
});

// An empty layer in Photoshop has no bounds, so nothing is read for it.
function erase(f, id) { const layer = f.doc.layers.find(l => l.id === id); layer.data.fill(0); layer.boundsNoEffects = { left: 0, top: 0, right: 0, bottom: 0 }; }
async function assertStopped(f, frames, options, message) {
  const opacities = f.doc.layers.map(l => l.opacity), layers = f.doc.layers.slice();
  await assert.rejects(f.api.exportLayer(7, frames, options), { message });
  assert.deepEqual(f.doc.layers.map(l => l.opacity), opacities);
  assert.deepEqual(f.doc.layers, layers);
  assert.ok(!f.events.includes("create") && !f.events.includes("commit"));
}
test("a single empty layer stops Create and names it, without changing the document", async () => {
  const f = fixture(); erase(f, 10); f.doc.layers[2].name = "01";
  await assertStopped(f, [f.frames[0]], {}, 'Layer "01" is empty. Paint a shape first.');
});
test("some empty layers among painted ones are all named, briefly", async () => {
  const two = fixture(); two.doc.layers.slice(2).forEach((l, k) => l.name = "0" + (k + 1));
  erase(two, 11); erase(two, 14);
  await assertStopped(two, two.frames, {}, 'Layers "02", "05" are empty. Paint them first.');
  const many = fixture(); many.doc.layers.slice(2).forEach((l, k) => l.name = "0" + (k + 1));
  for (const id of [10, 11, 12, 13]) erase(many, id);
  await assertStopped(many, many.frames, {}, 'Layers "01", "02", "03" and 1 more are empty. Paint them first.');
});
test("paint the mask ignores stops too: black follows the Silhouette from setting", async () => {
  const black = () => { const f = fixture(); paintWhite(f); const layer = f.doc.layers[2]; layer.name = "01";
    for (let i = 0; i < layer.data.length; i += 4) layer.data.fill(0, i, i + 3); return f; };
  // Alpha only (default) ignores colour, so black paint is a shape.
  const alpha = black(); await alpha.api.exportLayer(7, alpha.frames);
  assert.ok(alpha.events.includes("commit"));
  const bright = black();
  await assertStopped(bright, bright.frames, { mask: "luminance" }, 'Layer "01" has no solid shape. Paint it solid white.');
});
test("all layers painted creates the output", async () => {
  const f = fixture(); await f.api.exportLayer(7, f.frames);
  assert.ok(f.events.includes("create") && f.events.includes("commit"));
});
