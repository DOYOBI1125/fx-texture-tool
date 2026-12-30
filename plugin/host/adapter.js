"use strict";
const { expandPixels } = require("../core/pixels");
const { checkCancelled, memoryGuard } = require("../core/common");
const { findLayer, layerTree } = require("./layer-tree");
function makeAdapter(ps) {
  function documentById(id) {
    const doc = Array.from(ps.app.documents).find(d => d.id === id);
    if (!doc) throw new Error("The input document was closed.");
    if (doc.mode !== ps.constants.DocumentMode.RGB || ![ps.constants.BitsPerChannelType.EIGHT, ps.constants.BitsPerChannelType.SIXTEEN].includes(doc.bitsPerChannel)) throw new Error("Only RGB 8/16-bit documents are supported.");
    return doc;
  }
  async function selectLayer(doc, layer) {
    const selected = () => doc.activeLayers?.length === 1 && doc.activeLayers[0].id === layer.id;
    if (ps.app.activeDocument?.id !== doc.id) throw new Error("The target document changed.");
    if (selected()) return;
    // Document.activeLayers was read-only before Photoshop 26.9.
    const [result] = await ps.action.batchPlay([{
      _obj: "select", _target: [{ _ref: "layer", _id: layer.id }, { _ref: "document", _id: doc.id }],
      makeVisible: false, _options: { dialogOptions: "dontDisplay" }
    }], {});
    if (result?._obj === "error" || ps.app.activeDocument?.id !== doc.id || !selected())
      throw new Error("Could not select the requested layer.");
  }
  async function validateLayer(documentID, layerID, options = {}) {
    const doc = documentById(documentID);
    const kinds = ps.constants.LayerKind;
    const layer = options.flow
      ? Array.from(layerTree(doc.layers, kinds)).find(entry => entry.layer.id === layerID && entry.flowEligible)?.layer
      : findLayer(doc.layers, kinds, layerID, options.dissolveFrame);
    if (!layer || layer.kind !== ps.constants.LayerKind.NORMAL || !layer.visible || layer.isBackgroundLayer || layer.allLocked || layer.pixelsLocked || layer.positionLocked) {
      throw new Error(options.dissolveFrame ? "Select a normal pixel layer that is not a background or output layer and not in a hidden or locked group." : "Only visible, unlocked, top-level pixel layers are supported.");
    }
    const [desc] = await ps.action.batchPlay([{ _obj: "get", _target: [{ _ref: "layer", _id: layerID }, { _ref: "document", _id: documentID }], _options: { dialogOptions: "dontDisplay" } }], {});
    if (!desc || desc._obj === "error") throw new Error("Could not read the layer properties.");
    const value = v => v && typeof v === "object" ? v._value : v;
    if (desc.hasUserMask || desc.hasVectorMask || desc.hasFilterMask || desc.group || desc.layerEffects || (!options.allowOpacity && desc.opacity !== undefined && ![100, 255].includes(value(desc.opacity))) || (desc.fillOpacity !== undefined && ![100, 255].includes(value(desc.fillOpacity))) || (desc.mode && desc.mode._value !== "normal")) throw new Error("Remove masks, clipping, effects, blend modes and fill opacity from the layer. Calculate Only also needs 100% opacity.");
    return { doc, layer };
  }
  async function readLayer(documentID, layerID, options = {}) {
    const { doc, layer } = await validateLayer(documentID, layerID, { dissolveFrame: options.dissolveFrame, flow: options.flow });
    memoryGuard(doc.width * doc.height * 16, options);
    const historyStateID = doc.activeHistoryState.id;
    const bounds = layer.boundsNoEffects;
    if (bounds && (bounds.right <= bounds.left || bounds.bottom <= bounds.top)) {
      const bits = doc.bitsPerChannel === ps.constants.BitsPerChannelType.SIXTEEN ? 16 : 8;
      return Object.assign(expandPixels({ data: bits === 16 ? new Uint16Array() : new Uint8Array(), width: 0, height: 0, components: 4, left: 0, top: 0, bits, fullRange: !!options.fullRange, colorProfile: doc.colorProfileName }, doc.width, doc.height, options), { documentID, layerID, historyStateID, name: doc.name, empty: true });
    }
    const result = await ps.imaging.getPixels({ documentID, layerID, ...(options.liveModal ? {} : { historyStateID }), sourceBounds: { left: 0, top: 0, right: doc.width, bottom: doc.height }, componentSize: -1, applyAlpha: false });
    const image = result.imageData;
    try {
      if (image.colorSpace !== "RGB" || ![8, 16].includes(image.componentSize)) throw new Error("Unexpected pixel format.");
      const data = await image.getData({ chunky: true, fullRange: !!options.fullRange });
      const snapshot = expandPixels({ data, width: image.width, height: image.height, components: image.components, left: result.sourceBounds.left, top: result.sourceBounds.top, bits: image.componentSize, fullRange: !!options.fullRange, colorProfile: image.colorProfile }, doc.width, doc.height, options);
      if (!options.liveModal && documentById(documentID).activeHistoryState.id !== historyStateID) throw new Error("The document changed while being read. Reload and try again.");
      return Object.assign(snapshot, { documentID, layerID, historyStateID, name: doc.name });
    } finally { image.dispose(); }
  }
  async function inHistory(context, doc, name, operation) {
    const suspension = await context.hostControl.suspendHistory({ documentID: doc.id, name });
    try {
      checkCancelled({ cancelled: () => context.isCancelled });
      const result = await operation();
      checkCancelled({ cancelled: () => context.isCancelled });
      await context.hostControl.resumeHistory(suspension, true);
      return result;
    } catch (error) {
      // Native cancellation disallows further changes: throwing lets host auto-roll back.
      if (!context.isCancelled) await context.hostControl.resumeHistory(suspension, false);
      throw error;
    }
  }
  async function placeFirst(doc, layer) {
    const top = doc.layers[0];
    if (top.id !== layer.id) await layer.move(top, ps.constants.ElementPlacement.PLACEBEFORE);
    if (doc.layers[0]?.id !== layer.id) throw new Error("Could not place the result layer at the top of the document.");
  }
  async function createPixelLayer(doc, name, topLevel = false) {
    const top = topLevel ? doc.layers[0] : undefined;
    const layer = await doc.createPixelLayer({ name });
    if (top && layer.parent) {
      layer.move(top, ps.constants.ElementPlacement.PLACEBEFORE);
      if (layer.parent) throw new Error("Could not place the new layer at the document root.");
    }
    return layer;
  }
  async function writeInContext(context, documentID, pixels, options = {}) {
    const doc = documentById(documentID);
    if (options.requireActive && (!ps.app.activeDocument || ps.app.activeDocument.id !== documentID)) throw new Error("The output document changed. Check it and try again.");
    const bits = doc.bitsPerChannel === ps.constants.BitsPerChannelType.SIXTEEN ? 16 : 8;
    if (bits !== pixels.bits) throw new Error("Output and document bit depths differ.");
    if (options.historyStateID !== undefined && doc.activeHistoryState.id !== options.historyStateID) throw new Error("The input is out of date. Read and calculate again.");
    const write = async () => {
      const layer = await createPixelLayer(doc, options.name || "VFX Result", options.topLevel);
      if (options.firstAtRoot) await placeFirst(doc, layer);
      if (options.afterCreate) await options.afterCreate();
      let image;
      try {
        const profile = pixels.colorProfile || doc.colorProfileName;
        image = await ps.imaging.createImageDataFromBuffer(pixels.data, { width: pixels.width, height: pixels.height, components: pixels.components || 4, colorSpace: "RGB", colorProfile: profile === "None" ? "" : profile, fullRange: !!pixels.fullRange });
        checkCancelled({ cancelled: () => context.isCancelled });
        await ps.imaging.putPixels({ documentID, layerID: layer.id, imageData: image, replace: true, targetBounds: { left: options.left || 0, top: options.top || 0 } });
        if (options.afterWrite) await options.afterWrite();
        return layer.id;
      } finally { if (image) image.dispose(); }
    };
    return options.historyManaged ? write() : inHistory(context, doc, options.name || "VFX Result", write);
  }
  async function writeLayer(documentID, pixels, options = {}) {
    return ps.core.executeAsModal(context => writeInContext(context, documentID, pixels, options), { commandName: options.name || "VFX New Layer Output" });
  }
  async function previewJPEG(pixels) {
    // Explicit display-only conversion, alpha composited onto checkerboard.
    const rgb = new Uint8Array(pixels.width * pixels.height * 3);
    for (let i = 0; i < pixels.width * pixels.height; i++) {
      const a = pixels.data[i * 4 + 3] / pixels.maximum, x = i % pixels.width, y = Math.floor(i / pixels.width), bg = ((x >> 3) + (y >> 3)) % 2 ? 160 : 100;
      for (let c = 0; c < 3; c++) rgb[i * 3 + c] = Math.round(pixels.data[i * 4 + c] / pixels.maximum * 255 * a + bg * (1 - a));
    }
    let image;
    try {
      image = await ps.imaging.createImageDataFromBuffer(rgb, { width: pixels.width, height: pixels.height, components: 3, colorSpace: "RGB", colorProfile: "sRGB IEC61966-2.1" });
      const started = Date.now(), base64 = await ps.imaging.encodeImageData({ imageData: image, base64: true });
      return { url: `data:image/jpeg;base64,${base64}`, encodeMs: Date.now() - started };
    } finally { if (image) image.dispose(); }
  }
  return { documentById, selectLayer, validateLayer, readLayer, inHistory, createPixelLayer, placeFirst, writeInContext, writeLayer, previewJPEG };
}
module.exports = { makeAdapter };
