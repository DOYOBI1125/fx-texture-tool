"use strict";
const { checkCancelled } = require("../core/common");
const { findLayer, layerTree } = require("./layer-tree");
function makeWorkspace(ps, adapter) {
  const owned = new Map();
  function silhouetteNames(doc, count) {
    const used = new Set();
    function collect(layers) {
      for (const layer of layers) {
        if (/^\d+$/.test(layer.name)) used.add(Number(layer.name));
        if (layer.kind === ps.constants.LayerKind.GROUP) collect(layer.layers);
      }
    }
    collect(doc.layers);
    const names = [];
    for (let number = 1; names.length < count; number++) {
      if (!used.has(number)) names.push(String(number).padStart(2, "0"));
    }
    return names;
  }
  function target(id) {
    const doc = adapter.documentById(id);
    if (!ps.app.activeDocument || ps.app.activeDocument.id !== id) throw new Error("The target document is not active. Switch back to it and try again.");
    return doc;
  }
  async function prepare(options) {
    if (!Number.isInteger(options.count) || options.count < 1 || options.count > 32) throw new Error("Frame count must be 1–32.");
    if (options.newDocument && (![8,16].includes(options.bits) || !Number.isInteger(options.size) || options.size < 1 || options.size > 8192)) throw new Error("Size must be an integer from 1 to 8192; only RGB 8/16-bit is supported.");
    const cancelled = context => { if (context.isCancelled || options.cancelled && options.cancelled()) throw new Error("Preparation cancelled."); };
    return ps.core.executeAsModal(async context => {
      cancelled(context);
      const doc = options.newDocument ? await ps.app.createDocument({name: "VFX Dissolve", width: options.size, height: options.size, mode: "RGBColorMode", fill: "transparent", depth: options.bits}) : target(options.documentID);
      if (options.newDocument) await context.hostControl.registerAutoCloseDocument(doc.id);
      const frames = await adapter.inHistory(context, doc, "VFX Prepare Silhouette Frames", async () => {
        const list = [];
        const names = silhouetteNames(doc, options.count);
        for (let k=0;k<options.count;k++) {
          cancelled(context);
          const layer = await adapter.createPixelLayer(doc, names[k], true);
          list.push({id:layer.id,name:layer.name,weight:k/options.count});
          await new Promise(resolve => setTimeout(resolve,0));
        }
        cancelled(context); return list;
      });
      if (options.newDocument) await context.hostControl.unregisterAutoCloseDocument(doc.id);
      return {documentID:doc.id,frames};
    }, {commandName:"VFX Prepare Silhouette Workspace"});
  }
  async function select(id, layerID, dissolveFrame = false) {
    await ps.core.executeAsModal(async () => {
      const doc = target(id), kinds = ps.constants.LayerKind;
      const layer = findLayer(doc.layers, kinds, layerID, dissolveFrame);
      if (!layer) throw new Error("There is no layer to select.");
      await adapter.selectLayer(doc, layer);
    }, {commandName:"VFX Select Edit Layer"});
  }
  async function enterDissolve(documentID, cancelled) {
    const open = new Set(Array.from(ps.app.documents, doc => doc.id));
    for (const id of owned.keys()) if (!open.has(id)) owned.delete(id);
    const previousID = owned.get(documentID);
    const layerID = await ps.core.executeAsModal(async context => {
      const check = () => {
        checkCancelled({ cancelled: () => context.isCancelled || cancelled() });
        return target(documentID);
      };
      const doc = check();
      const previous = previousID === undefined ? undefined : findLayer(doc.layers, ps.constants.LayerKind, previousID, true);
      if (!previous && previousID !== undefined) {
        for (const entry of layerTree(doc.layers, ps.constants.LayerKind)) {
          if (entry.layer.id !== previousID) continue;
          throw new Error("Check visibility, locks and type of the prepared layer and its groups, then open again.");
        }
      }
      if (previous && previous.kind === ps.constants.LayerKind.NORMAL && !previous.isBackgroundLayer) {
        if (!previous.visible || previous.locked || previous.allLocked || previous.pixelsLocked)
          throw new Error("Unhide or unlock the prepared layer, then open again.");
        await adapter.selectLayer(doc, previous);
        return previous.id;
      }
      // Existing drawings are used as they are; a blank layer is only for an empty stack.
      if (Array.from(layerTree(doc.layers, ps.constants.LayerKind)).some(entry => !entry.group && !entry.reason)) return;
      return adapter.inHistory(context, doc, "VFX Prepare Silhouette", async () => {
        check();
        const id = (await adapter.createPixelLayer(doc, silhouetteNames(doc, 1)[0], true)).id;
        const layer = Array.from(check().layers).find(candidate => candidate.id === id);
        if (!layer) throw new Error("Select a top-level drawing layer and try again.");
        await adapter.selectLayer(doc, layer);
        check();
        return id;
      });
    }, { commandName: "VFX Prepare Silhouette" });
    if (layerID !== undefined) owned.set(documentID, layerID);
    return layerID;
  }
  return {target,prepare,select,enterDissolve};
}
module.exports={makeWorkspace};
