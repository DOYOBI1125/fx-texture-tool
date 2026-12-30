"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {createSheet, placeFrame} = require("../plugin/core/frame-sheet");
const {makeFrameSequence} = require("../plugin/host/frame-sequence");
const {makeAdapter} = require("../plugin/host/adapter");
const rgba = (sheet, x, y) => [...sheet.data.slice((sheet.width*y+x)*4,(sheet.width*y+x)*4+4)];

test("box filtering uses document coordinates, native 16 bit alpha and transparent padding", () => {
  const sheet = createSheet(6, 6, 5, 16);
  placeFrame(sheet, 4, {left:3,top:3,width:2,height:2,components:4,data:
    [32768,0,0,16384,0,32768,0,0,0,100,0,0,0,20,0,0]});
  assert.deepEqual(rgba(sheet,3,3),[32768,0,0,1820]);
  assert.deepEqual(rgba(sheet,2,2),[0,0,0,0]);
  assert.deepEqual(rgba(sheet,4,2),[0,0,0,32768]);
  assert.throws(()=>createSheet(2,2,5,8),/at least one pixel/);
});
test("odd rectangular canvas uses a uniform scale centered in each rounded cell", () => {
  const sheet = createSheet(7,4,3,8);
  const data = new Uint8Array(7*4*3).fill(123);
  for (let i=0; i<3; i++) placeFrame(sheet,i,{left:0,top:0,width:7,height:4,components:3,data});
  assert.deepEqual(rgba(sheet,0,0),[123,123,123,191]);
  assert.deepEqual(rgba(sheet,1,0),[123,123,123,255]);
  assert.deepEqual(rgba(sheet,6,3),[0,0,0,255]);
});

test("unused cells alone are opaque across rounded boundaries and supported depths", () => {
  for (const bits of [8,16]) for (const count of [1,4,5,6,7,8,9]) {
    const sheet=createSheet(13,10,count,bits), n=sheet.columns;
    for(let y=0;y<10;y++) for(let x=0;x<13;x++) {
      const col=Math.floor((x+0.5-1e-9)*n/13), row=Math.floor((y+0.5-1e-9)*n/10);
      const alpha=row*n+col<count ? 0 : (bits===8 ? 255 : 32768);
      assert.deepEqual(rgba(sheet,x,y),[0,0,0,alpha]);
    }
  }
});

function fixture() {
  let next = 20;
  const app = {documents:[], activeDocument:null};
  const constants = {DocumentMode:{RGB:"RGB"},BitsPerChannelType:{EIGHT:8,SIXTEEN:16},LayerKind:{NORMAL:"normal",GROUP:"group"}};
  function document(frames = []) {
    const doc = {id:++next, width:6, height:6, mode:"RGB", bitsPerChannel:8, layers:[], frames, index:0,
      get activeLayers(){return this.layers.filter(layer=>layer.id===this.selected);},
      set activeLayers(layers){this.selected=layers[0]?.id;},
      async createPixelLayer({name}) {
        const id = ++next;
        const layer = {id,name,kind:"normal",settings:{},get visible(){return !!doc.frames[doc.index]?.visible[id];},
          set visible(value){doc.frames[doc.index].visible[id]=value;}};
        doc.layers.unshift(layer);
        for (const frame of doc.frames) frame.visible[id]=true;
        return layer;
      },
      async duplicate() {
        const copy = document(structuredClone(doc.frames));
        copy.layers = doc.layers.map(layer=>{
          const id=layer.id;
          return {id,kind:layer.kind,settings:structuredClone(layer.settings),
            get visible(){return !!copy.frames[copy.index].visible[id];},set visible(v){copy.frames[copy.index].visible[id]=v;}};
        });
        copy.closeWithoutSaving = async () => {app.documents.pop(); app.activeDocument=doc;};
        return copy;
      }};
    app.documents.push(doc); app.activeDocument=doc;
    return doc;
  }
  const doc=document(), panels=[{ID:"panelid.static.animation", visible:false}];
  let saved;
  const ctx={hostControl:{async registerAutoCloseDocument(){},async suspendHistory(){
    saved={frames:structuredClone(doc.frames),layers:doc.layers.slice(),index:doc.index};
  },async resumeHistory(_,commit){if(!commit) Object.assign(doc,saved);} }};
  const ps={app,constants,core:{executeAsModal:fn=>fn(ctx)},action:{
    validateReference(ref){assert.equal(ref._ref,"animationFrameClass");assert.equal(ref._index,1);return !!app.activeDocument.frames.length;},
    async batchPlay([cmd]){
    assert.equal(cmd._options.dialogOptions,"silent");
    const d=app.activeDocument, t=cmd._target || [], prop=t[0]?._property, ref=t.at(-1);
    const layer=d.layers.find(l=>l.id===ref?._id);
    if(cmd._obj==="get") {
      const props={panelList:panels,hasTimeline:!!d.video,enabled:!!d.frames.length,
        animationFrameDelay:d.frames[(ref._index || d.index+1)-1]?.delay || 0,
        frameCount:ref._ref==="timeline" ? (d.video ? 150 : 0) : (d.frames.length || 1),generatorSettings:layer?.settings};
      assert.ok(prop in props, "Unsupported Photoshop property "+prop);
      return [{[prop]:props[prop]}];
    }
    if (cmd._obj==="makeFrameAnimation") d.frames.push({color:10,visible:{}});
    else if(cmd._obj==="duplicate") {d.frames.splice(d.index+1,0,structuredClone(d.frames[d.index]));d.index++;}
    else if(cmd._obj==="select" && ref._index) d.index=ref._index-1;
    else if(cmd._obj==="select" && ref._value==="toggleAnimationPalette") panels[0].visible=true;
    else if(cmd._obj==="select" && layer) d.selected=layer.id;
    else if(cmd._obj==="set" && ref._ref==="animationFrameClass") d.frames[d.index].delay=cmd.to.animationFrameDelay;
    else if(cmd._obj==="set") layer.settings[cmd.property]=cmd.to;
    else throw Error("unexpected command");
    return [{}];
  }},imaging:{
    async getPixels({documentID,layerID,applyAlpha}) {
      const d=app.activeDocument;
      assert.notEqual(d,doc);assert.equal(documentID,d.id);assert.equal(layerID,undefined);assert.equal(applyAlpha,false);
      assert.ok(d.layers.every(l=>!l.settings.fxTextureToolFrameSheet || !l.visible));
      const data=new Uint8Array(6*6*4);
      for(let i=0;i<data.length;i+=4)data.set([d.frames[d.index].color,0,0,128],i);
      return {sourceBounds:{left:0,top:0}, imageData:{width:6,height:6,colorSpace:"RGB",componentSize:8,components:4,
        async getData(){return data;},dispose(){}}};
    },async createImageDataFromBuffer(data){return {data,dispose(){}};},
    async putPixels({layerID,imageData}){doc.layers.find(l=>l.id===layerID).data=imageData.data;}
  }};
  return {doc,app,ps,run:makeFrameSequence(ps,makeAdapter(ps)),options:{cancelled:()=>false,progress(){}}};
}
test("native frames keep their edit layers and existing sequences reopen without rebuilding", async()=>{
  const {doc,run,options}=fixture();
  await run(false,options);
  assert.equal(doc.index,0);assert.equal(doc.layers.length,4);
  assert.equal(doc.selected,doc.layers[3].id);
  for(const [i,frame] of doc.frames.entries()) assert.deepEqual(doc.layers.filter(l=>frame.visible[l.id]).map(l=>l.name),["Frame 0"+(i+1)]);
  doc.index=2;
  await run(false,options);
  assert.equal(doc.index,2);assert.equal(doc.layers.length,4);
});
test("home button prepares four independent frames above a locked 512px RGB8 background",async()=>{
  const {doc,ps}=fixture();
  const background={id:1,name:"배경",kind:"normal",isBackgroundLayer:true,locked:true,visible:true};
  Object.assign(doc,{width:512,height:512,activeLayers:[background]});
  doc.layers.push(background);
  const {harness}=require("./helpers/panel");
  const panel=harness(require("node:path").resolve(__dirname,"../plugin"),{photoshop:ps});
  panel.load("bootstrap.js");panel.registration.panels.vfxTools.show(panel.root);
  await panel.nodes.get("openSequence").listeners[0].callback();
  assert.equal(panel.nodes.get("sequencePage").style.display,"flex",panel.nodes.get("status").textContent);
  assert.equal(doc.layers.at(-1),background);
  assert.equal(doc.frames.length,4);
  assert.equal(doc.layers.length,5);
  assert.equal(doc.index,0);
  for(const [i,frame] of doc.frames.entries()) {
    assert.deepEqual(doc.layers.filter(l=>frame.visible[l.id]).map(l=>l.name),["Frame 0"+(i+1)]);
  }
});
test("live changes, duplicate frames, renamed previous outputs and cancellation use a disposable capture document",async()=>{
  const {doc,app,run,options}=fixture();
  await run(false,options);
  doc.frames.forEach((f,i)=>f.color=(i+1)*10);
  doc.frames=[doc.frames[3],doc.frames[0],doc.frames[2],structuredClone(doc.frames[2]),{color:80,visible:{}}];
  doc.index=2;
  for(let i=0;i<2;i++){
    await run(true,options);
    const output=doc.layers[0];
    assert.equal(doc.selected,output.id);
    output.name="이름을 바꾼 결과";
    assert.deepEqual([0,1,2,3,4,5].map(n=>rgba({width:6,data:output.data},(n%3)*2,Math.floor(n/3)*2)),[40,10,30,30,80,0].map(v=>[v,0,0,v?128:255]));
    assert.equal(doc.frames.length,5);assert.equal(doc.index,2);assert.deepEqual(app.documents,[doc]);
  }
  const layers=doc.layers.slice();
  await assert.rejects(run(true,{cancelled:()=>true,progress(){}}),/cancelled/);
  assert.deepEqual(app.documents,[doc]);assert.deepEqual(doc.layers,layers);
});
test("video timelines are protected",async()=>{
  const {doc,run,options}=fixture();doc.video=true;
  await assert.rejects(run(false,options),/video timeline/);
  assert.equal(doc.layers.length,0);
});

test("export from a lower root moves only the new sheet and rolls back failed placement or selection",async()=>{
  for(const failure of ["none","placement","selection"]){
    const {doc,ps,run,options}=fixture();
    await run(false,options);
    const original=doc.layers.slice(), selected=doc.selected;
    const create=doc.createPixelLayer.bind(doc);
    ps.constants.ElementPlacement={PLACEBEFORE:"before"};
    doc.createPixelLayer=async args=>{
      const added=await create(args);
      doc.layers.shift();
      doc.layers.splice(2,0,added);
      added.move=(anchor,placement)=>{
        assert.equal(anchor,original[0]);assert.equal(placement,"before");
        if(failure==="placement")return;
        doc.layers.splice(doc.layers.indexOf(added),1);
        doc.layers.unshift(added);
      };
      return added;
    };
    if(failure==="selection"){
      const play=ps.action.batchPlay;
      ps.action.batchPlay=async ([cmd])=>cmd._obj==="select"&&cmd._target[0]._ref==="layer"?[{}]:play([cmd]);
    }
    if(failure==="none"){
      await run(true,options);
      assert.equal(doc.selected,doc.layers[0].id);
      assert.deepEqual(doc.layers.slice(1),original);
    }else{
      await assert.rejects(run(true,options),/place|select/);
      assert.deepEqual(doc.layers,original);
      assert.equal(doc.selected,selected);
    }
  }
});

test("middle insertion retains existing frames, user artwork, timing and numbered names after reentry",async()=>{
  const {doc,run,options}=fixture();
  await run(false,options);
  doc.index=1;
  const shared=await doc.createPixelLayer({name:"프레임 05"});
  doc.frames[1].delay=0.25;
  await run(true,options);
  const sheet=doc.layers[0];
  const old=structuredClone(doc.frames);
  await run("insert",options);
  const edit=doc.layers[0];
  assert.equal(edit.name,"Frame 06");
  assert.equal(doc.selected,edit.id);
  assert.equal(doc.index,2);
  assert.equal(doc.frames[2].delay,0.25);
  assert.equal(doc.frames[2].visible[sheet.id],false);
  assert.ok(doc.frames[2].visible[shared.id]);
  for(const [i,frame] of doc.frames.entries()){
    assert.equal(frame.visible[edit.id],i===2);
    if(i===2)continue;
    const { [edit.id]:added, ...previous }=frame.visible;
    assert.deepEqual(previous,old[i<2?i:i-1].visible);
  }
  await run(false,options);
  assert.equal(doc.index,2);
  assert.equal(doc.selected,edit.id);
});

test("Photoshop's inactive one-frame count is ignored on fresh and video documents",async()=>{
  for(const video of [false,true]){
    const {doc,ps,run,options}=fixture();doc.video=video;
    ps.action.validateReference=()=>true;
    if(video) await assert.rejects(run(false,options),/video timeline/);
    else await run(false,options);
    assert.equal(doc.layers.length,video?0:4);
  }
});
test("an existing timeline with indeterminate duration stays untouched",async()=>{
  const {doc,ps,run,options}=fixture();doc.video=true;
  const play=ps.action.batchPlay;
  ps.action.batchPlay=async ([cmd])=>cmd._target.at(-1)._ref==="timeline" ? [{frameCount:0}] : play([cmd]);
  await assert.rejects(run(false,options),/timeline state/);
  assert.equal(doc.layers.length,0);assert.equal(doc.frames.length,0);
});

test("a read failure or an unrecognized timeline stops before creating a sequence", async()=>{
  for(const reply of [{_obj:"error",result:-1717,message:"읽기 불가"},{hasTimeline:null},{}]){
    const {ps,run,doc,options}=fixture();
    ps.action.batchPlay=async ([cmd])=>{
      assert.equal(cmd._options.dialogOptions,"silent");
      if(cmd._target[0]._property==="enabled") return [{enabled:false}];
      assert.equal(cmd._target[0]._property,"hasTimeline");
      return [reply];
    };
    await assert.rejects(run(false,options),/timeline state|읽기 불가/);
    assert.equal(doc.layers.length,0);assert.equal(doc.frames.length,0);
  }
});

test("a failed native duplicate rolls back both new layers and animation",async()=>{
  const {ps,run,doc,options}=fixture();
  const background={id:1,kind:"normal",isBackgroundLayer:true};
  doc.layers.push(background);
  const play=ps.action.batchPlay;
  ps.action.batchPlay=async ([cmd])=>{
    if(cmd._obj==="duplicate") return [{_obj:"error",result:-1717,message:"복제 불가"}];
    return play([cmd]);
  };
  await assert.rejects(run(false,options),/복제 불가/);
  assert.deepEqual(doc.layers,[background]);assert.equal(doc.frames.length,0);
});

test("a document outside RGB 8/16-bit is refused with a next step before anything starts", async () => {
  for (const [change, message] of [[{mode:"Grayscale"}, /Change the document to RGB mode/], [{bitsPerChannel:32}, /Change the document to 8 or 16 Bits\/Channel/]]) {
    for (const exporting of [false, "insert", true]) {
      const {doc, app, ps, run, options} = fixture();
      Object.assign(doc, change);
      let modals = 0;
      ps.core.executeAsModal = async operation => { modals++; return operation({hostControl:{}}); };
      await assert.rejects(run(exporting, options), message);
      assert.equal(modals, 0);
      assert.equal(app.documents.length, 1);
    }
  }
});

test("a multi-frame selection says nothing was added and where to select one frame", async()=>{
  const {doc,ps,run,options}=fixture();
  await run(false,options);
  const original=ps.action.batchPlay;
  ps.action.batchPlay=async commands=>{
    const result=await original(commands);
    if(commands[0]._obj==="duplicate") doc.frames.push(structuredClone(doc.frames[0]));
    return result;
  };
  await assert.rejects(run("insert",options),{message:"Not added. Select one frame in the Timeline."});
  assert.equal(doc.frames.length,4);
});
