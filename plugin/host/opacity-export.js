"use strict";
const { dissolve } = require("../core/dissolve");
const { alphaCoverage, grayRGBA, drawingOf, requireShapes } = require("../core/pixels");
function makeOpacityExport(ps, adapter) {
  function target(id) {
    const doc=adapter.documentById(id);
    if (!ps.app.activeDocument || ps.app.activeDocument.id!==id) throw new Error("The target document changed. Check it and try again.");
    return doc;
  }
  function check(context, options) {
    if (context.isCancelled || options.cancelled && options.cancelled()) { const error=new Error("Opacity/output operation cancelled."); error.name="AbortError"; throw error; }
  }
  async function layers(id, frames) {
    if (!frames.length || frames.length>32 || new Set(frames.map(f=>f.id)).size!==frames.length) throw new Error("Choose 1–32 different frame layers.");
    const list=[];
    for (const frame of frames) {
      const {layer}=await adapter.validateLayer(id,frame.id,{allowOpacity:true,dissolveFrame:true});
      if (!Number.isFinite(layer.opacity) || layer.opacity<0 || layer.opacity>100 || layer.locked) throw new Error("Check the layer opacity and lock state.");
      list.push(layer);
    }
    return list;
  }
  async function assign(documentID, frames, options={}) {
    const copy=frames.map(f=>({...f}));
    return ps.core.executeAsModal(async context=> {
      const doc=target(documentID), selected=await layers(documentID,copy);
      check(context,options);
      return adapter.inHistory(context,doc,"VFX Distribute Frame Opacity",async()=> {
        for(let k=0;k<selected.length;k++) {check(context,options);selected[k].opacity=(k+1)/selected.length*100;await new Promise(resolve=>setTimeout(resolve,0));}
        check(context,options);
        return selected.map(l=>({id:l.id,opacity:l.opacity}));
      });
    },{commandName:"VFX Distribute Opacity"});
  }
  async function writeResultInContext(context, doc, result, options) {
    const top = doc.layers[0];
    const writeOptions = { ...options, requireActive: true, historyManaged: true, topLevel: true };
    let matteID;
    if (result.coverage) {
      // Keep the timing layer's straight RGB/A and isolate its display from
      // the visible source layers below. Only the new output owns this matte.
      const Type = result.bits === 16 ? Uint16Array : Uint8Array;
      matteID = await adapter.writeInContext(context, doc.id, {
        ...result, data: new Type(result.width * result.height * 3), components: 3
      }, { ...writeOptions, name: "VFX Dissolve Black Matte" });
      delete writeOptions.historyStateID; // The matte write already checked the input snapshot.
    }
    const layerID = await adapter.writeInContext(context, doc.id, {
      ...result, data: grayRGBA(result), components: 4
    }, writeOptions);
    const dataLayer = doc.activeLayers[0];
    if (dataLayer?.id !== layerID) throw new Error("The dissolve result layer was not found.");
    let output = dataLayer;
    if (matteID !== undefined) {
      const matte = Array.from(dataLayer.parent?.layers || doc.layers).find(layer => layer.id === matteID);
      if (!matte) throw new Error("The dissolve black matte layer was not found.");
      output = await doc.createLayerGroup({ name: "VFX Dissolve Output", fromLayers: [dataLayer, matte] });
      if (output.layers[0]?.id !== layerID) dataLayer.move(matte, ps.constants.ElementPlacement.PLACEBEFORE);
      if (output.layers[0]?.id !== layerID || output.layers[1]?.id !== matteID) {
        throw new Error("Could not set the layer order in the dissolve output group.");
      }
    }
    if (top && doc.layers[0]?.id !== output.id) output.move(top, ps.constants.ElementPlacement.PLACEBEFORE);
    if (doc.layers[0]?.id !== output.id) throw new Error("Could not place the dissolve output at the top of the document.");
    return layerID;
  }
  async function writeResult(documentID, result, options) {
    return ps.core.executeAsModal(context => {
      const doc = target(documentID);
      return adapter.inHistory(context, doc, options.name, () => writeResultInContext(context, doc, result, options));
    }, { commandName: options.name });
  }
  async function exportLayer(documentID, frames, options={}) {
    const copy=frames.map(f=>({...f}));
    // Optional output preflight must finish before *any* document mutation.
    // A future file chooser may return false/null on cancellation; no file writer is provided here.
    if (options.chooseOutput && !await options.chooseOutput()) return {cancelled:true};
    return ps.core.executeAsModal(async context=> {
      const doc=target(documentID), selected=await layers(documentID,copy);
      if(doc.width*doc.height*(copy.length+64)>256*1024*1024) throw new Error("Exceeds the 256 MiB calculation limit.");
      check(context,options);
      return adapter.inHistory(context,doc,"VFX Create Dissolve Map",async()=> {
        const mode=options.mask||"alpha", drawings=[];
        let colorProfile, coverage;
        for(const layer of selected) {
          check(context,options);
          const opacity = layer.opacity;
          if (opacity !== 100) layer.opacity = 100;
          const pixels=await adapter.readLayer(documentID,layer.id,{liveModal:true,dissolveFrame:true});
          check(context,options);
          if (opacity !== 100) layer.opacity = opacity;
          if(!drawings.length && mode==="alpha") coverage=alphaCoverage(pixels);
          drawings.push(drawingOf(layer.name,pixels,mode));colorProfile=pixels.colorProfile;
        }
        requireShapes(drawings);
        const masks=drawings.map(drawing=>drawing.mask);
        const bits=doc.bitsPerChannel===ps.constants.BitsPerChannelType.SIXTEEN?16:8;
        const result=await dissolve(masks,doc.width,doc.height,{bits,weights:copy.map(f=>f.weight),cancelled:()=>context.isCancelled || options.cancelled && options.cancelled()});
        result.coverage=coverage;
        check(context,options);
        const output=await writeResultInContext(context,doc,{...result,bits,colorProfile},{name:"VFX Dissolve SDF"});
        check(context,options);
        return {layerID:output,result,colorProfile};
      });
    },{commandName:"VFX Create Dissolve Map"});
  }
  return {assign,exportLayer,writeResult};
}
module.exports={makeOpacityExport};
