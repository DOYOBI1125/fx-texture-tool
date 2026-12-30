"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {makeWorkspace}=require("../plugin/host/workspace");
const {makeAdapter}=require("../plugin/host/adapter");
const {onion}=require("../plugin/core/onion");
function fixture(failAt=0) {
  let count=0; const calls=[], doc={id:7,mode:"RGB",bitsPerChannel:8,layers:[],async createPixelLayer(options){ count++; if(count===failAt) throw Error("injected"); const layer={id:100+count,name:options.name,visible:true,opacity:100};this.layers.push(layer);return layer;}};
  const context={isCancelled:false,hostControl:{async suspendHistory(){calls.push("suspend");return doc.layers.length;},async resumeHistory(n,commit){calls.push(commit?"commit":"rollback");if(!commit)doc.layers.length=n;},async registerAutoCloseDocument(id){calls.push("register:"+id);},async unregisterAutoCloseDocument(id){calls.push("unregister:"+id);}}};
  const ps={app:{documents:[doc],activeDocument:doc,async createDocument(options){calls.push(options);return doc;}},constants:{DocumentMode:{RGB:"RGB"},BitsPerChannelType:{EIGHT:8,SIXTEEN:16},LayerKind:{NORMAL:"normal",GROUP:"group"}},core:{async executeAsModal(operation){return operation(context);}}};
  let selection = [];
  Object.defineProperty(doc, "activeLayers", { get: () => selection });
  ps.action = { async batchPlay([command]) {
    assert.equal(command._obj, "select");
    assert.equal(command.makeVisible, false);
    const [layer, document] = command._target;
    assert.deepEqual(document, {_ref:"document", _id:doc.id});
    selection = doc.layers.filter(item => item.id === layer._id);
    return [{}];
  } };
  return {doc,ps,context,calls,work:makeWorkspace(ps,makeAdapter(ps))};
}
test("existing-document frame preparation commits one history group without touching existing attributes",async()=>{
  const f=fixture(), original={id:1,visible:false,opacity:37};f.doc.layers.push(original);
  const result=await f.work.prepare({documentID:7,count:3});
  assert.equal(result.frames.length,3);assert.deepEqual(result.frames.map(x=>x.weight),[0,1/3,2/3]);
  assert.deepEqual(result.frames.map(x=>x.name),["01","02","03"]);
  assert.deepEqual(f.calls,["suspend","commit"]);assert.deepEqual(original,{id:1,visible:false,opacity:37});
});
test("home and additional frames skip numeric aliases and nested names, filling gaps", async()=>{
  const f=fixture();
  const group={id:1,name:"1",kind:"group",layers:[{id:2,name:"003",visible:false}]};
  f.doc.layers.push(group);
  await f.work.enterDissolve(7,()=>false);
  assert.equal(f.doc.activeLayers[0].name,"02");
  const extra=await f.work.prepare({documentID:7,count:2});
  assert.deepEqual(extra.frames.map(frame=>frame.name),["04","05"]);
  assert.equal(group.name,"1");assert.equal(group.layers[0].name,"003");
});
test("silhouette numbering continues across the two-digit boundary", async()=>{
  const f=fixture();
  for(let n=1;n<=98;n++) f.doc.layers.push({id:1000+n,name:String(n).padStart(2,"0")});
  const result=await f.work.prepare({documentID:7,count:3});
  assert.deepEqual(result.frames.map(frame=>frame.name),["99","100","101"]);
});
test("new document is registered for automatic close until successful frame preparation",async()=>{
  const f=fixture();await f.work.prepare({newDocument:true,size:512,bits:16,count:2});
  assert.equal(f.calls[0].depth,16);assert.equal(f.calls[0].fill,"transparent");assert.deepEqual(f.calls.slice(1),["register:7","suspend","commit","unregister:7"]);
});
test("failed and cooperatively cancelled preparation rolls back layers and retains new-doc close registration",async()=>{
  const f=fixture(2);await assert.rejects(f.work.prepare({newDocument:true,size:512,bits:8,count:3}),/injected/);
  assert.equal(f.doc.layers.length,0);assert.ok(f.calls.includes("rollback"));assert.ok(!f.calls.includes("unregister:7"));
  const g=fixture();await assert.rejects(g.work.prepare({documentID:7,count:3,cancelled:()=>g.doc.layers.length>0}),/cancelled/);assert.equal(g.doc.layers.length,0);
});
test("native cancellation is propagated without forbidden rollback and switched target cannot mutate",async()=>{
  const f=fixture();f.ps.app.activeDocument={id:9};await assert.rejects(f.work.prepare({documentID:7,count:2}),/not active/);assert.equal(f.doc.layers.length,0);
  f.ps.app.activeDocument=f.doc;const create=f.doc.createPixelLayer;f.doc.createPixelLayer=async function(options){const result=await create.call(this,options);f.context.isCancelled=true;return result;};
  await assert.rejects(f.work.prepare({documentID:7,count:2}),/cancelled/);assert.ok(!f.calls.includes("rollback"));
});
test("explicit layer selection changes selection only and rejects missing IDs",async()=>{
  const f=fixture();f.doc.layers.push({id:3,visible:false,opacity:28});await f.work.select(7,3);assert.equal(f.doc.activeLayers[0],f.doc.layers[0]);assert.equal(f.doc.layers[0].visible,false);await assert.rejects(f.work.select(7,99),/no layer/);
});
test("onion composites neighbour alpha in canvas coordinates, handles 16bit and never mutates inputs",()=>{
  const image=(alpha,max=255)=>({width:2,height:1,maximum:max,data:new Uint16Array([0,0,0,alpha,0,0,0,0])});
  const images=[image(32768,32768),image(0),image(0)],before=images.map(p=>Array.from(p.data));
  const result=onion(images,1,0.5);assert.deepEqual(Array.from(result.data.slice(0,4)),[0,220,255,128]);assert.equal(result.data[7],0);
  assert.deepEqual(images.map(p=>Array.from(p.data)),before);assert.equal(onion(images,1,0).data[3],0);
  images[1].data[3]=255;assert.deepEqual(Array.from(onion(images,1).data.slice(0,4)),[255,255,255,255]);
  assert.throws(()=>onion(images,4),/out of range/);assert.throws(()=>onion(images,0,NaN),/out of range/);
});
