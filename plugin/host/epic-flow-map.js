"use strict";
const { crc } = require("../core/png");
const { uvMap } = require("../core/flow");
const RESULT = "FinalFlowmap";
const SET = "FlowMap", ACTION = "Create Flow Map";
const ATN = { name: "FlowMap.atn", size: 6571, checksum: 0x967d18c6 };
const PROFILE = "sRGB IEC61966-2.1";

function installedAction(app) {
  const sets = Array.from(app.actionTree).filter(set => set.name === SET);
  if (!sets.length) return undefined;
  const actions = sets.length === 1 ? Array.from(sets[0].actions).filter(action => action.name === ACTION) : [];
  if (actions.length !== 1) throw new Error("In Photoshop Actions, keep only one FlowMap set with one Create Flow Map action inside, then try again.");
  return actions[0];
}
function abort() {
  return Object.assign(new Error("Epic flowmap creation was cancelled."), { name: "AbortError" });
}
function cancelledByHost(error) {
  return [error?.number, error?.result, error?.code, error?.id].some(code => Number(code) === -128) || error?.name === "AbortError";
}
function makeEpicFlowMap(ps, storage, adapter) {
  const checkpoint = (cancelled, context) => {
    if (cancelled() || context?.isCancelled) throw abort();
  };
  async function bundledAction() {
    const fs = storage.localFileSystem;
    const resources = await (await fs.getPluginFolder()).getEntry("resources");
    const file = await resources.getEntry(ATN.name);
    const bytes = new Uint8Array(await file.read({ format: storage.formats.binary }));
    if (bytes.length !== ATN.size || crc(bytes) !== ATN.checksum) throw new Error("Could not verify the Epic action file bundled with the plugin.");
    return fs.createSessionToken(file);
  }
  function requireBase(doc, constants, { width, height }, background) {
    const layers = Array.from(doc.layers);
    if (doc.mode !== constants.DocumentMode.RGB || doc.bitsPerChannel !== constants.BitsPerChannelType.EIGHT ||
        doc.width !== width || doc.height !== height || (background && (layers.length !== 1 || !layers[0].isBackgroundLayer)))
      throw new Error("Could not prepare an RGB 8-bit UV background at the current canvas size.");
  }
  return async function create({ cancelled, stage, status }) {
    const { app, core, action, constants } = ps;
    let phase = "prepare";
    const step = (name, message) => { phase = name; stage(name); status(message); };
    let context;
    try {
      checkpoint(cancelled);
      const source = app.documents.length ? app.activeDocument : undefined;
      if (!source) throw new Error("Open a document at the flowmap size first.");
      const sourceID = source.id;
      return await core.executeAsModal(async executionContext => {
        context = executionContext;
        const originalIDs = new Set(Array.from(app.documents, doc => doc.id));
        const { hostControl } = context;
        checkpoint(cancelled, context);
        const current = app.documents.length ? app.activeDocument : undefined;
        if (!current || current.id !== sourceID) throw new Error("The active document changed. Click again in the document you want.");
        const { width, height } = current;
        step("prepare-uv", `Preparing ${width}×${height} Epic UV…`);
        // The work UV starts at the top left and reaches the full RG endpoints.
        const pixels = uvMap(width, height, false, 8, { edgeAligned: true });
        checkpoint(cancelled, context);
        let epic = installedAction(app);
        if (!epic) {
          step("load-atn", "Loading the FlowMap action set into Photoshop…");
          const token = await bundledAction();
          checkpoint(cancelled, context);
          const [load] = await action.batchPlay([{
            _obj: "open", null: { _path: token, _kind: "local" },
            _options: { dialogOptions: "silent" }
          }], {});
          if (Number(load?.result) === -128) throw abort();
          if (String(load?._obj).toLowerCase() === "error") throw new Error(load.message || "ATN load failed");
          epic = installedAction(app);
          if (!epic) throw new Error("FlowMap > Create Flow Map was not found in Actions.");
        }
        checkpoint(cancelled, context);
        step("write-uv", "Writing Epic UV to a layer in a separate work document…");
        const work = await app.createDocument({ name: "Epic Flow Map", width, height, mode: "RGBColorMode", depth: 8, fill: "transparent", profile: PROFILE });
        if (!work || originalIDs.has(work.id)) throw new Error("Could not verify the separate work document.");
        await hostControl.registerAutoCloseDocument(work.id);
        requireBase(work, constants, pixels, false);
        checkpoint(cancelled, context);
        await adapter.writeInContext(context, work.id, { ...pixels, colorProfile: PROFILE }, {
          name: "Epic Identity UV", requireActive: true, historyManaged: true
        });
        checkpoint(cancelled, context);
        // The recorded Epic action addresses the true Background layer, not a layer with that name.
        await work.flatten();
        requireBase(work, constants, pixels, true);
        if (app.activeDocument?.id !== work.id) throw new Error("The UV work document is not active.");
        checkpoint(cancelled, context);
        step("play-epic", "Click OK in Liquify when done.");
        await epic.play();
        checkpoint(cancelled, context);
        const map = Array.from(work.layers)[0];
        if (app.activeDocument?.id !== work.id || map?.name !== RESULT)
          throw new Error("No FinalFlowmap layer at the top. Check whether Liquify was cancelled or the action stopped.");
        await hostControl.unregisterAutoCloseDocument(work.id);
        return { document: work, layerID: map.id };
      }, { commandName: "Epic Create Flow Map", interactive: true });
    } catch (error) {
      if (cancelled() || context?.isCancelled || cancelledByHost(error)) throw abort();
      if (phase === "load-atn") throw new Error("Could not load the bundled FlowMap.atn automatically. " + (error.message || ""));
      if (phase === "play-epic") throw new Error("The Epic action did not finish, so the UV work document was closed. " + (error.message || ""));
      throw error;
    }
  };
}
module.exports = { makeEpicFlowMap };
