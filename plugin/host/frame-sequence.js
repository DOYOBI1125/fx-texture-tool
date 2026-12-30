"use strict";
const {createSheet, placeFrame} = require("../core/frame-sheet");
const {checkCancelled} = require("../core/common");

const marker = "fxTextureToolFrameSheet";
const target = name => ({_ref:name, _enum:"ordinal", _value:"targetEnum"});

function makeFrameSequence(ps, adapter) {
  async function play(descriptor) {
    try {
      const [result] = await ps.action.batchPlay([{...descriptor, _options:{dialogOptions:"silent"}}], {});
      if (!result || result._obj === "error") {
        const error = new Error(result?.message || "Photoshop could not run the frame command.");
        error.number = result?.result;
        throw error;
      }
      return result;
    } catch (error) {
      const command = [descriptor._obj, ...(descriptor._target || []).map(ref => ref._property || ref._ref)].join("/");
      console.error("[VFX Tools] frame-sequence command failed", command, error.number ?? "?");
      throw error;
    }
  }
  async function property(ref, key) {
    return (await play({_obj:"get", _target:[{_property:key}, ref]}))[key];
  }
  const selectFrame = index => play({_obj:"select", _target:[{_ref:"animationFrameClass", _index:index}]});
  async function frameCount() {
    const count = await property({_ref:"animationClass"}, "frameCount");
    if (Number.isSafeInteger(count) && count >= 0) return count;
    throw new Error("Could not read the frame animation frame count.");
  }
  async function inspectTimeline(doc) {
    const enabled = await property({_ref:"animationClass"}, "enabled");
    console.log("[VFX Tools] frame-sequence animationEnabled", enabled);
    if (enabled === true) {
      const count = await frameCount();
      if (count > 0) return {kind:"frames", count};
      throw new Error("The frame animation reports no frames.");
    }
    if (enabled !== false) throw new Error("Could not read the animation state.");
    const hasTimeline = await property({_ref:"document", _id:doc.id}, "hasTimeline");
    console.log("[VFX Tools] frame-sequence hasTimeline", hasTimeline);
    if (hasTimeline === false) return {kind:"empty"};
    if (hasTimeline === true) {
      const duration = await property({_ref:"timeline"}, "frameCount");
      console.log("[VFX Tools] frame-sequence videoFrames", duration);
      if (Number.isSafeInteger(duration) && duration > 0) return {kind:"video"};
    }
    throw new Error("Stopped because the timeline state could not be read.");
  }
  async function showTimeline() {
    const panels = await property(target("application"), "panelList");
    const panel = panels?.find(item => item.ID === "panelid.static.animation");
    if (!panel) throw new Error("The Photoshop Timeline panel was not found.");
    if (!panel.visible || panel.obscured)
      await play({_obj:"select", _target:[{_ref:"$Mn", _enum:"$MnIt", _value:"toggleAnimationPalette"}]});
  }
  async function prepare(ctx, doc, options) {
    const state = await inspectTimeline(doc);
    if (state.kind === "video")
      throw new Error("Your video timeline was left as is. Run this in a frame animation document.");
    await showTimeline();
    if (state.kind === "frames") return "Opened the existing animation (frames: " + state.count + ").";
    return adapter.inHistory(ctx, doc, "Create Frame Sequence", async () => {
      const layers = [await adapter.createPixelLayer(doc, "Frame 01", true)];
      await play({_obj:"makeFrameAnimation"});
      for (let i = 1; i < 4; i++) {
        checkCancelled(options);
        const name = "Frame 0" + (i + 1);
        const before = new Set(Array.from(doc.layers, layer => layer.id));
        await play({_obj:"duplicate", _target:[target("animationFrameClass")]});
        const nativeLayer = Array.from(doc.layers).find(layer => !before.has(layer.id) && layer.kind === ps.constants.LayerKind.NORMAL);
        if (nativeLayer) nativeLayer.name = name;
        layers.push(nativeLayer || await adapter.createPixelLayer(doc, name, true));
      }
      if (await frameCount() !== 4) throw new Error("Could not verify the four frames.");
      // Set frame one first because Photoshop can propagate first-frame changes.
      for (let i = 0; i < 4; i++) {
        await selectFrame(i + 1);
        for (const [j, layer] of layers.entries()) if (layer.visible !== (i === j)) layer.visible = i === j;
      }
      for (let i = 3; i >= 0; i--) {
        await selectFrame(i + 1);
        if (layers.some((layer, j) => layer.visible !== (i === j)))
          throw new Error("Could not verify per-frame layer visibility.");
      }
      await play({_obj:"select", _target:[{_ref:"layer", _id:layers[0].id}], makeVisible:false});
      checkCancelled(options);
      return "Draw on Frame 01.";
    });
  }
  async function outputs(layers) {
    const found = [];
    for (const layer of Array.from(layers)) {
      const settings = await property({_ref:"layer", _id:layer.id}, "generatorSettings");
      if (settings?.[marker]?.json === "1") found.push(layer);
      else if (layer.kind === ps.constants.LayerKind.GROUP) found.push(...await outputs(layer.layers));
    }
    return found;
  }
  async function insertBlank(ctx, doc, options) {
    const state = await inspectTimeline(doc);
    if (state.kind !== "frames") throw new Error("Create a frame animation first.");
    return adapter.inHistory(ctx, doc, "Add Next Frame", async () => {
      const count = state.count + 1;
      const ref = target("animationFrameClass");
      const delayAt = i => property({_ref:"animationFrameClass", _index:i}, "animationFrameDelay");
      const setDelay = value => play({_obj:"set", _target:[ref], to:{_obj:"animationFrameClass", animationFrameDelay:value}});
      const originalLayers = [];
      function visit(layers) {
        for (const layer of Array.from(layers)) {
          originalLayers.push(layer);
          if (layer.kind === ps.constants.LayerKind.GROUP) visit(layer.layers);
        }
      }
      visit(doc.layers);
      const sheets = new Set((await outputs(doc.layers)).map(layer => layer.id));
      await play({_obj:"duplicate", _target:[ref]});
      if (await frameCount() !== count) throw new Error("Not added. Select one frame in the Timeline.");
      // Photoshop exposes indexed delays but no readable current frame index.
      const delays = [];
      for (let i = 1; i <= count; i++) delays.push(await delayAt(i));
      const delay = await property(ref, "animationFrameDelay");
      if (![delay, ...delays].every(Number.isFinite)) throw new Error("Could not read the frame delays.");
      await setDelay(delay === 1 ? 0 : 1);
      const changed = [];
      for (let i = 1; i <= count; i++) if (await delayAt(i) !== delays[i-1]) changed.push(i);
      await setDelay(delay);
      const inserted = changed[0];
      if (changed.length !== 1 || inserted < 2 || await delayAt(inserted) !== delay)
        throw new Error("Could not determine where the frame was inserted.");
      const native = Array.from(doc.layers).filter(layer => !originalLayers.some(old => old.id === layer.id));
      if (native.length > 1 || native.some(layer => layer.kind !== ps.constants.LayerKind.NORMAL || layer.bounds.width || layer.bounds.height))
        throw new Error("Could not verify the layer Photoshop duplicated.");
      const visibleHere = originalLayers.filter(layer => layer.visible && !layer.isBackgroundLayer);
      const hide = new Set(visibleHere.filter(layer => sheets.has(layer.id)));
      const preserved = new Map();
      for (let i = 1; i <= count; i++) {
        if (i === inserted) continue;
        checkCancelled(options);
        await selectFrame(i);
        preserved.set(i, originalLayers.map(layer => layer.visible));
        for (const layer of visibleHere) if (!layer.visible) hide.add(layer);
      }
      await selectFrame(inserted);
      for (const layer of hide) if (layer.visible) layer.visible = false;
      const used = new Set(originalLayers.map(layer => layer.name));
      let number = count;
      const editName = () => "Frame " + String(number).padStart(2,"0");
      // Documents made by 1.0.7 and earlier use the Korean prefix; keep their numbers taken.
      const taken = () => used.has(editName()) || used.has("\uD504\uB808\uC784 " + String(number).padStart(2,"0"));
      while (taken()) number++;
      const edit = native[0] || await adapter.createPixelLayer(doc, editName(), true);
      if (native.length) edit.name = editName();
      await adapter.placeFirst(doc, edit);
      // Apply frame one first, then repair any visibility propagated to later frames.
      for (let i = 1; i <= count; i++) {
        checkCancelled(options);
        await selectFrame(i);
        if (edit.visible !== (i === inserted)) edit.visible = i === inserted;
      }
      for (let i = 1; i <= count; i++) {
        await selectFrame(i);
        if (edit.visible !== (i === inserted)) throw new Error("Could not verify the new layer’s visibility per frame.");
        const flags = preserved.get(i);
        if (flags && originalLayers.some((layer, j) => layer.visible !== flags[j]))
          throw new Error("Cancelled because the visibility of existing frames changed.");
      }
      await selectFrame(inserted);
      await play({_obj:"select", _target:[{_ref:"layer", _id:edit.id}], makeVisible:false});
      return "Draw on layer ‘" + edit.name + "’, added at frame " + inserted + ".";
    });
  }
  async function exportSheet(ctx, doc, options) {
    const state = await inspectTimeline(doc);
    if (state.kind !== "frames") throw new Error("Create a frame animation first.");
    const count = state.count;
    const bits = doc.bitsPerChannel === ps.constants.BitsPerChannelType.SIXTEEN ? 16 : 8;
    const sheet = createSheet(doc.width, doc.height, count, bits);
    const work = await doc.duplicate("VFX Frame Capture", false);
    if (work.id === doc.id) throw new Error("Could not verify the separate capture document.");
    await ctx.hostControl.registerAutoCloseDocument(work.id);
    try {
      if (ps.app.activeDocument.id !== work.id || await frameCount() !== count)
        throw new Error("The duplicated document has a different frame count.");
      const prior = await outputs(work.layers);
      for (let i = 0; i < count; i++) {
        checkCancelled(options);
        await selectFrame(i + 1);
        for (const layer of prior) if (layer.visible) layer.visible = false;
        options.progress(i + 1, count);
        const {imageData, sourceBounds} = await ps.imaging.getPixels({documentID:work.id, componentSize:bits, applyAlpha:false});
        try {
          if (imageData.width && imageData.height) {
            if (imageData.colorSpace !== "RGB" || ![3,4].includes(imageData.components) || imageData.componentSize !== bits)
              throw new Error("Unexpected channels or bit depth in composite pixels.");
            placeFrame(sheet, i, {left:sourceBounds.left, top:sourceBounds.top, width:imageData.width, height:imageData.height,
              components:imageData.components, data:await imageData.getData({chunky:true, fullRange:false})});
          }
        } finally { imageData.dispose(); }
      }
    } finally {
      if (!ctx.isCancelled) await work.closeWithoutSaving();
    }
    checkCancelled(options);
    if (ps.app.activeDocument.id !== doc.id) throw new Error("The output document changed.");
    return adapter.inHistory(ctx, doc, "Create Frame Sheet", async () => {
      const id = await adapter.writeInContext(ctx, doc.id, sheet, {name:"Frame Sheet " + sheet.columns + "×" + sheet.columns,
        requireActive:true, firstAtRoot:true, historyManaged:true});
      const ref = {_ref:"layer", _id:id};
      await play({_obj:"set", _target:[{_property:"generatorSettings"}, ref], property:marker, to:{_obj:"null", json:"1"}});
      if ((await property(ref, "generatorSettings"))?.[marker]?.json !== "1") throw new Error("Could not identify the output layer.");
      await play({_obj:"select", _target:[ref], makeVisible:false});
      if (doc.activeLayers.length !== 1 || doc.activeLayers[0].id !== id) throw new Error("Could not select the output layer.");
      checkCancelled(options);
      return "Placed " + count + (count === 1 ? " frame" : " frames") + " on a " + sheet.columns + "×" + sheet.columns + " sheet layer. To edit frames, hide the sheet.";
    });
  }
  return async function sequence(exporting, options) {
    const id = ps.app.activeDocument?.id;
    if (!id) throw new Error("Open a document first.");
    const {mode, bitsPerChannel} = ps.app.activeDocument, types = ps.constants.BitsPerChannelType;
    if (mode !== ps.constants.DocumentMode.RGB) throw new Error("Change the document to RGB mode");
    if (![types.EIGHT, types.SIXTEEN].includes(bitsPerChannel)) throw new Error("Change the document to 8 or 16 Bits/Channel");
    return ps.core.executeAsModal(ctx => {
      if (ps.app.activeDocument?.id !== id) throw new Error("The working document changed.");
      const doc = adapter.documentById(id);
      const controls = {...options, cancelled:() => ctx.isCancelled || options.cancelled()};
      if (exporting === "insert") return insertBlank(ctx, doc, controls);
      return exporting ? exportSheet(ctx, doc, controls) : prepare(ctx, doc, controls);
    }, {commandName:exporting === "insert" ? "Add Next Frame" : exporting ? "Create Frame Sheet" : "Create Frame Sequence"});
  };
}
module.exports = {makeFrameSequence};
