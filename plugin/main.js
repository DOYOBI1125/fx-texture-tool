"use strict";
const ps = require("photoshop"), uxp = require("uxp");
const { makeAdapter } = require("./host/adapter");
const { stage0 } = require("./host/stage0");
const { dissolve, previewDissolve } = require("./core/dissolve");
const { alphaCoverage, drawingOf, requireShapes } = require("./core/pixels");
const { makeWorkspace } = require("./host/workspace");
const { makeEpicFlowMap } = require("./host/epic-flow-map");
const { makeFrameSequence } = require("./host/frame-sequence");
const { onion } = require("./core/onion");
const { makeOpacityExport } = require("./host/opacity-export");
const { layerTree } = require("./host/layer-tree");
const { copyUnrealMaterial } = require("./host/unreal-material");
const adapter = makeAdapter(ps), $ = id => document.getElementById(id);
// Buttons are plain elements, so blocking a disabled one is up to the panel.
function setDisabled(element, value) { element.disabled = value; element.setAttribute("aria-disabled", String(value)); }
function press(element, action) {
  element.addEventListener("click", event => {
    if (element.disabled) return;
    return action(event);
  });
}
function textButton(label) {
  const element = document.createElement("div");
  element.textContent = label;
  element.setAttribute("role", "button");
  element.setAttribute("tabindex", "0");
  return element;
}
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
const workspace = makeWorkspace(ps, adapter);
const createEpicFlowMap = makeEpicFlowMap(ps, uxp.storage, adapter);
const frameSequence = makeFrameSequence(ps, adapter);
const opacityExport = makeOpacityExport(ps, adapter);
let documentID, frames = [], choices = [], result, snapshot, cancelled = false, busy = false;
let distribution, created = false, overlapFailed = false, watchingDocument = false;
let activePage = "home", menuSection, workScroll = 0, homeFeedback = false;
let dissolveState = "ready", syncTimer, layerTimer, queuedUserChange, listedSignature, seenHistory;
const EMPTY_MESSAGES = {none:"Open or\nCreate a\nDocument", mode:"Change the\ndocument to\nRGB mode", depth:"Change the\ndocument to 8 or\n16 Bits/Channel"};
const PAGE_SLOTS = {home:"homeSlot", sequencePage:"sequenceTopSlot", dissolvePage:"layersSlot"};
const MENU_SLOTS = {advancedBody:"advancedSlot", diagnosticsBody:"diagnosticsSlot"};
// One status element moves to the step that produced the message.
function near(slot) {
  const box = $("feedback"), target = $(slot);
  if (box.parentNode !== target) target.appendChild(box);
}
for (const id of ["timing","blank","individual","compare"]) {
  const toggle = $(id + "Toggle"), body = $(id + "Body");
  press(toggle, () => {
    const opening = body.style.display === "none";
    body.style.display = opening ? "block" : "none";
    toggle.setAttribute("aria-expanded", String(opening));
  });
}
function showView() {
  const empty = activePage === "dissolvePage" && !menuSection && dissolveState !== "ready";
  for (const id of ["home","sequencePage","dissolvePage","advancedBody","diagnosticsBody"]) {
    const shown = id === (menuSection || activePage) && !(empty && id === "dissolvePage");
    $(id).style.display = !shown ? "none" : id === "home" || id === "sequencePage" ? "flex" : "block";
  }
  const working = activePage !== "home";
  const dissolveActionsVisible = activePage === "dissolvePage" && !menuSection && !empty;
  $("dissolveEmpty").style.display = empty ? "flex" : "none";
  if (empty) $("emptyMessage").textContent = EMPTY_MESSAGES[dissolveState];
  $("vfx-panel").className = menuSection ? "menuView" : !working ? "homeView" : empty ? "emptyView" : dissolveActionsVisible ? "dissolveView" : "pageView";
  $("pageHeader").style.display = working && !menuSection ? "flex" : "none";
  $("pageHeader").className = activePage === "sequencePage" ? "sequenceBand" : "dissolveBand";
  $("workFooter").style.display = dissolveActionsVisible || menuSection === "advancedBody" ? "block" : "none";
  $("feedback").style.display = !empty && (working || menuSection || homeFeedback) ? "block" : "none";
  $("dissolveActions").style.display = dissolveActionsVisible ? "block" : "none";
}
function openPanelMenu(id) {
  if (busy) return;
  if (!menuSection) workScroll = $("scrollArea").scrollTop;
  menuSection = id;
  near(MENU_SLOTS[id]);
  showView();
  $("scrollArea").scrollTop = 0;
}
for (const id of ["closeAdvanced", "closeDiagnostics"]) {
  press($(id), () => {
    if (busy) return;
    menuSection = undefined;
    near(PAGE_SLOTS[activePage]);
    showView();
    $("scrollArea").scrollTop = workScroll;
    queueLayerSync(false);
  });
}
module.exports = { openPanelMenu };
$("vfx-panel").addEventListener("keydown", event => {
  if ((event.key === "Enter" || event.key === " ") && event.target?.getAttribute?.("role") === "button") {
    event.preventDefault?.();
    event.target.click();
  }
});
function runSequence(exporting) {
  return run(async () => {
    homeFeedback = !exporting;
    showView();
    const message = await frameSequence(exporting, {cancelled:() => cancelled,
      progress:(frame, count) => status("Compositing frame " + frame + "/" + count)});
    if (!exporting) page("sequencePage");
    // The new drawing instruction replaces the previous one under the heading.
    if (exporting === "insert") near("sequenceTopSlot");
    // After the sheet exists the frame button stops being the highlighted next step.
    $("insertSequence").setAttribute("uxp-variant", exporting === true ? "secondary" : "cta");
    status(exporting === true ? "✓ " + message : message);
  }, exporting === "insert" ? "sequence-insert" : exporting ? "sequence-export" : "sequence-prepare", true,
  exporting === "insert" ? "insertSlot" : exporting ? "exportSlot" : "sequenceSlot");
}
function enterFlow() {
  return run(async stage => {
    homeFeedback = true;
    showView();
    await createEpicFlowMap({
      cancelled: () => cancelled,
      stage(name) {
        stage(name);
        // The Photoshop dialog owns cancellation while the action is playing.
        if (name === "play-epic") $("cancel").style.display = "none";
      },
      status
    });
    status("✓ Done. See the FinalFlowmap layer.");
  }, "flow-create-epic", true, "flowSlot");
}
function copyFlowMaterial() {
  return run(async stage => {
    homeFeedback = true;
    showView();
    await copyUnrealMaterial(uxp.storage, () => globalThis.navigator?.clipboard, stage);
    status("✓ Copied. Paste into an Unreal material graph.");
  }, "flow-copy-unreal-material", false, "materialSlot");
}
function page(name) {
  activePage = name;
  if (name !== "dissolvePage") stopWatching();
  homeFeedback = false;
  showView();
  $("scrollArea").scrollTop = 0;
  clearPreview();
  near(PAGE_SLOTS[name]);
  status("");
  $("pageTitle").textContent = {dissolvePage:"Dissolve\nTexture", sequencePage:"Frame\nSequence", home:""}[name];
}
const collapsedGroups = new Set();
// Every selectable layer is checked unless the user unchecked it, remembered per document.
const uncheckedByDocument = new Map();
function unchecked() {
  let ids = uncheckedByDocument.get(documentID);
  if (!ids) uncheckedByDocument.set(documentID, ids = new Set());
  return ids;
}
const eligibleFrame = choice => !choice.group && !choice.reason;
const eligibleFrames = () => choices.filter(eligibleFrame);
const distributionKey = () => JSON.stringify([documentID, ...frames.map(frame => frame.id)]);
function documentState() {
  try {
    if (ps.app.documents && !ps.app.documents.length) return "none";
    const doc = ps.app.activeDocument;
    if (!doc) return "none";
    if (doc.mode !== ps.constants.DocumentMode.RGB) return "mode";
    const bits = ps.constants.BitsPerChannelType;
    return [bits.EIGHT, bits.SIXTEEN].includes(doc.bitsPerChannel) ? "ready" : "depth";
  } catch (_) { return "none"; }
}
// Follows documents being opened, closed or converted. Loading the list never edits the document.
function syncDissolve() {
  if (busy || activePage !== "dissolvePage") return;
  const state = documentState();
  if (state === "ready" && dissolveState !== "ready") {
    dissolveState = state;
    if (!menuSection) near("layersSlot");
    try {
      const doc = ps.app.activeDocument;
      setDocument(doc, doc.id !== documentID);
      status(selectionHint());
    } catch (error) { status(error?.message || String(error), true); }
    showView();
  } else if (state !== "ready" && state !== dissolveState) {
    dissolveState = state;
    if (state === "none") clearDocument();
    showView();
  }
  scheduleSync();
}
const dissolveShowing = () => activePage === "dissolvePage" && !menuSection;
function focusedRow() {
  const active = document.activeElement;
  if (!active) return;
  for (const row of Array.from($("frames").children)) {
    for (const [cell, control] of [[0, "checkbox"], [1, "disclosure"]]) {
      if (row.children[cell]?.children[0] === active) return { id: Number(row.getAttribute("data-layer-id")), control };
    }
  }
}
// Brings the list up to date with Photoshop. It only reads: no modal scope, selection or history step.
// userChange is false right after the panel's own work, whose message has to stay.
function syncLayers(userChange) {
  if (busy || !dissolveShowing() || dissolveState !== "ready") return;
  try {
    const doc = ps.app.activeDocument;
    // Brush strokes and layer clicks end here, so the list is not redrawn for them.
    if (!doc || signatureOf(doc.id, readChoices(doc)) === listedSignature) return;
    const switched = doc.id !== documentID, hint = selectionHint(), scroll = $("scrollArea").scrollTop, focus = focusedRow();
    if (switched) {
      setDocument(doc, true);
      if (userChange) { clearPreview(); near("layersSlot"); status(selectionHint()); }
    } else {
      const before = distributionKey();
      refreshChoices(doc);
      syncDissolveFrames();
      if (distributionKey() !== before) { invalidate(); overlapFailed = false; }
      renderFrames(focus);
      fillLayerPicker();
      // Only the layer limit message follows the list; any other message stays.
      if (userChange && hint !== selectionHint()) { near("layersSlot"); status(selectionHint()); }
      $("scrollArea").scrollTop = scroll;
    }
  } catch (error) { console.log("[VFX Tools] layer list update skipped", String(error)); }
}
// A burst of events becomes one read.
function queueLayerSync(userChange) {
  if (!dissolveShowing()) return;
  queuedUserChange = queuedUserChange !== false && userChange;
  if (layerTimer !== undefined) clearTimeout(layerTimer);
  layerTimer = setTimeout(() => {
    const change = queuedUserChange;
    layerTimer = queuedUserChange = undefined;
    syncLayers(change);
  }, 150);
  layerTimer?.unref?.();
}
// Redo and History panel steps have no documented event, and notifications are not guaranteed.
// Once a second this reads two IDs; the layers are read only when one of them has moved.
function checkHistory() {
  if (busy || !dissolveShowing()) return;
  let mark;
  try {
    const doc = ps.app.activeDocument;
    mark = doc && `${doc.id}:${doc.activeHistoryState?.id}`;
  } catch (_) { /* No usable document: the state check below handles it. */ }
  if (documentState() !== "ready") syncDissolve();
  else if (mark !== seenHistory) { seenHistory = mark; syncLayers(true); }
}
function scheduleSync() {
  if (syncTimer !== undefined || activePage !== "dissolvePage") return;
  syncTimer = setTimeout(() => {
    syncTimer = undefined;
    if (dissolveState === "ready") checkHistory(); else syncDissolve();
    scheduleSync();
  }, 1000);
  syncTimer?.unref?.();
}
// Names from Adobe's event code table. "hide" is not in it, so it is registered on its own.
const LAYER_EVENTS = ["make", "delete", "duplicate", "paste", "cut", "copyToLayer", "cutToLayer", "placeEvent",
  "set", "rename", "move", "show", "groupEvent", "ungroup", "mergeLayersNew", "mergeVisible", "flattenImage",
  "undo", "revert", "select", "open", "close", "convertMode"];
function onPhotoshopEvent() {
  if (activePage !== "dissolvePage") return;
  if (distribution) {
    let same = false;
    try { same = ps.app.activeDocument?.id === documentID; } catch (_) { /* A closed or unavailable document also invalidates the guide. */ }
    if (!same) { distribution = undefined; renderSelectionControls(); }
  }
  // The panel's own work raises events too; run() reads once after it finishes.
  if (busy) return;
  if (dissolveState === "ready" && documentState() === "ready") queueLayerSync(true);
  else syncDissolve();
}
async function watchDissolveDocument() {
  if (watchingDocument || activePage !== "dissolvePage" || !ps.action?.addNotificationListener) return;
  watchingDocument = true;
  try {
    await ps.action.addNotificationListener(LAYER_EVENTS, onPhotoshopEvent);
  } catch (error) {
    watchingDocument = false;
    console.log("[VFX Tools] document notification unavailable", String(error));
    return;
  }
  try { await ps.action.addNotificationListener(["hide"], onPhotoshopEvent); }
  catch (error) { console.log("[VFX Tools] hide notification unavailable", String(error)); }
}
// Leaving the screen stops the timers and the listener.
function stopWatching() {
  for (const timer of [syncTimer, layerTimer]) if (timer !== undefined) clearTimeout(timer);
  syncTimer = layerTimer = queuedUserChange = undefined;
  if (!watchingDocument) return;
  watchingDocument = false;
  for (const events of [LAYER_EVENTS, ["hide"]]) {
    try { Promise.resolve(ps.action.removeNotificationListener?.(events, onPhotoshopEvent)).catch(() => {}); }
    catch (error) { console.log("[VFX Tools] notification removal failed", String(error)); }
  }
}
function syncDissolveFrames(resetWeights = false) {
  const selected = new Map(frames.map(frame => [frame.id, frame]));
  const off = unchecked();
  const stack = eligibleFrames().filter(choice => !off.has(choice.id)).reverse();
  const next = stack.map(choice => selected.get(choice.id) || { id: choice.id });
  const changed = next.length !== frames.length || next.some((frame, i) => frame !== frames[i]);
  next.forEach((frame, index) => {
    frame.name = stack[index].name;
    if (changed || resetWeights) frame.weight = index / next.length;
  });
  frames = next;
}
function enterDissolve() {
  return run(async stage => {
    stage("open-view");
    // Coming back is a new visit: highlight the next step again instead of leaving both buttons neutral.
    created = overlapFailed = false;
    const state = documentState();
    dissolveState = state;
    page("dissolvePage");
    stage("active-document");
    void watchDissolveDocument();
    if (state !== "ready") {
      clearDocument();
      showView();
      return;
    }
    const doc = ps.app.activeDocument;
    if (doc.id !== documentID) clearDocument();
    const id = doc.id, sameDocument = documentID === id;
    stage("prepare-layer");
    await workspace.enterDissolve(id, () => cancelled);
    stage("load-layers");
    const current = workspace.target(id);
    setDocument(current, !sameDocument);
    status(selectionHint());
  }, "dissolve-enter");
}
press($("openDissolve"), enterDissolve);
press($("openFlow"), enterFlow);
press($("openSequence"), () => runSequence(false));
press($("insertSequence"), () => runSequence("insert"));
press($("exportSequence"), () => runSequence(true));
press($("copyUnrealMaterial"), copyFlowMaterial);
press($("homeButton"), () => { if (!busy) page("home"); });
press($("prepare"), () => run(async () => {
  const newDocument = $("documentMode").value === "new";
  if (!newDocument) { const doc=ps.app.activeDocument;if(!doc)throw new Error("Open a document first."); if(doc.id!==documentID)setDocument(doc);confirmedTarget(); }
  const prepared = await workspace.prepare({newDocument, documentID, count:Number($("frameCount").value), size:Number($("canvasSize").value), bits:Number($("depth").value), cancelled:()=>cancelled});
  setDocument(adapter.documentById(prepared.documentID)); frames=prepared.frames; syncDissolveFrames(true);
  renderFrames();
  status("Blank layers are ready. Draw a silhouette on each.");
}, undefined, true, "prepareSlot"));
press($("onionRefresh"), () => run(async () => {
  if (!$("onionEnabled").checked) { $("onionPreview").src=""; status("Panel onion skin is off."); return; }
  const index=Number($("onionFrame").value); confirmedFrames();
  const doc=confirmedTarget(), history=doc.activeHistoryState.id;
  if (!frames.length) throw new Error("Prepare or choose frames first.");
  if (doc.width*doc.height*16*frames.length > 256*1024*1024) throw new Error("Onion skin input exceeds the 256 MiB limit.");
  const images=[];
  for (const frame of frames) { if (cancelled) throw new Error("Onion skin cancelled."); const image=await adapter.readLayer(documentID,frame.id,{dissolveFrame:true}); if(image.historyStateID!==history) throw new Error("The input changed while being read."); images.push(image); }
  await showPreview(onion(images,index,Number($("onionOpacity").value)),"onionPreview");
  status("Previous: cyan. Current: white. Next: magenta.");
}, undefined, true, "onionSlot"));
$("onionEnabled").addEventListener("change", () => { if (!$("onionEnabled").checked) $("onionPreview").src=""; });
function status(text, error = false) {
  $("status").className = [error ? "error" : "", text ? "filled" : ""].filter(Boolean).join(" ");
  // Keep the last two words of each line together so no word is left alone.
  $("status").textContent = text.replace(/ (?=\S+$)/gm, "\u00a0");
  $("feedbackScroll").scrollTop = 0;
  if (text) $("feedback").scrollIntoView?.({block:"nearest"});
}
function invalidate() { result = undefined; snapshot = undefined; created = false; }
function confirmedFrames() {
  const doc = confirmedTarget();
  const ids = frames.map(frame => frame.id);
  refreshChoices(doc);
  syncDissolveFrames();
  renderFrames();
  if (ids.length !== frames.length || ids.some((id, index) => id !== frames[index].id)) {
    invalidate();
    throw new Error("Layers changed. Check the list and click again.");
  }
  if (!frames.length) throw new Error("Select at least one layer.");
}
press($("autoOpacity"), () => run(async () => {
  distribution = undefined;
  overlapFailed = false;
  renderSelectionControls();
  confirmedFrames();
  const key = distributionKey();
  const assigned = await opacityExport.assign(documentID, frames, {cancelled:()=>cancelled});
  invalidate();
  if (ps.app.activeDocument?.id === documentID) distribution = {key, count: assigned.length};
  status("");
}, undefined, true, "distributeSlot"));
press($("exportSDF"), () => run(async stage => {
  stage("check-frames");
  confirmedFrames(); invalidate();
  clearPreview();
  try {
    stage("write-layer");
    const output=await opacityExport.exportLayer(documentID,frames,{mask:$("mask").value,cancelled:()=>cancelled});
    const doc=adapter.documentById(documentID);
    result=output.result;
    snapshot={documentID,historyStateID:doc.activeHistoryState.id,width:doc.width,height:doc.height,bits:result.maximum===255?8:16,colorProfile:output.colorProfile};
    created = true;
    overlapFailed = false;
      status(result.coverage ? "✓ Added the VFX Dissolve Output group." : "✓ Added the VFX Dissolve SDF layer.");
  } catch(error) {
    $("report").value=JSON.stringify({message:error.message,violations:error.violations},null,2);
    // The failed export left no result; the preview only needs the canvas size.
    if (error?.violations) { const doc=adapter.documentById(documentID); snapshot={documentID,width:doc.width,height:doc.height}; }
    throw error;
  }
}, "dissolve-export", true, "createSlot"));
let actionSerial = 0;
function traceAction(sequence, action, outcome, stage) {
  const state = {sequence,action,outcome,stage,page:activePage,
    overlay: Boolean(menuSection), documentReady: documentID !== undefined};
  console.log("[VFX Tools] map-action " + JSON.stringify(state));
}
async function run(operation, action, cancellable = true, slot) {
  const sequence = action ? ++actionSerial : 0;
  if (busy) {
    if (action) traceAction(sequence, action, "blocked", "busy");
    return;
  }
  busy = true; cancelled = false;
  if (slot) near(slot);
  let stage = "start", outcome = "completed";
  try {
    if (action) traceAction(sequence, action, "accepted", stage);
    renderSelectionControls();
    $("cancel").style.display = cancellable ? "block" : "none"; status("Working…");
    await operation(value => { stage = value; });
  } catch (error) {
    outcome = error?.number === 9 ? "host-busy" : error?.name === "AbortError" ? "cancelled" : "failed";
    let message = error?.message || String(error);
    if (error?.violations) {
      // violation.frame is the index of the later (upper) drawing in the checked stack.
      const index = error.violations[0]?.frame, later = frames[index], earlier = frames[index - 1];
      message = (later && earlier ? wrappable(later.name) + " goes outside " + wrappable(earlier.name) + "." : "A later shape goes outside the earlier one.") + "\nFix the drawing or layer order.";
      overlapFailed = true;
    }
    // The export rolls back as a whole, so a failed Create leaves nothing behind.
    if (action === "dissolve-export" && outcome !== "cancelled") message = "Not created. " + message;
    status(message, outcome !== "cancelled");
    if (error?.violations && snapshot) {
      $("report").value = JSON.stringify(error.violations.map(({ positions, ...rest }) => ({ ...rest, maxDistance: Number.isFinite(rest.maxDistance) ? rest.maxDistance : "Previous frame is empty: infinite distance" })), null, 2);
      const pixels = { data: new Uint8Array(snapshot.width * snapshot.height * 4), width: snapshot.width, height: snapshot.height, maximum: 255 };
      for (const violation of error.violations) for (const i of violation.positions) { pixels.data[i * 4] = 255; pixels.data[i * 4 + 3] = 255; }
      await showPreview(pixels);
      const earlier = frames[error.violations[0]?.frame - 1];
      if (earlier) previewLabel("Outside\u00a0" + wrappable(earlier.name));
      $("workFooter").scrollIntoView?.({block:"nearest"});
    }
  } finally {
    busy = false;
    $("cancel").style.display = "none";
    if (action) traceAction(sequence, action, outcome, stage);
    renderSelectionControls();
    // A document closed during the operation returns the screen to the waiting state.
    if (activePage === "dissolvePage" && dissolveState === "ready" && documentState() === "none") syncDissolve();
    else scheduleSync();
    queueLayerSync(false);
  }
}
// The label belongs to the failure picture only, so it goes whenever that picture changes.
function previewLabel(text) {
  $("previewLabel").textContent = text;
  $("previewLabel").style.display = text ? "block" : "none";
}
function clearPreview() { $("preview").src = ""; previewLabel(""); }
async function showPreview(pixels, target = "preview") {
  if (target === "preview") previewLabel("");
  if (Math.max(pixels.width, pixels.height) > 512) {
    const scale = Math.min(512 / pixels.width, 512 / pixels.height), width = Math.max(1, Math.round(pixels.width * scale)), height = Math.max(1, Math.round(pixels.height * scale)), data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const p = (Math.min(pixels.height - 1, Math.floor((y + 0.5) / scale)) * pixels.width + Math.min(pixels.width - 1, Math.floor((x + 0.5) / scale))) * 4;
      for (let c = 0; c < 4; c++) data[(y * width + x) * 4 + c] = Math.round(pixels.data[p + c] / pixels.maximum * 255);
    }
    pixels = { data, width, height, maximum: 255 };
  }
  const encoded = await adapter.previewJPEG(pixels), started = Date.now();
  $(target).onload = () => { $("previewMetrics").textContent = `JPEG encode ${encoded.encodeMs}ms; image load ${Date.now() - started}ms; ${pixels.width}×${pixels.height}. For visual checks only.`; };
  $(target).src = encoded.url;
}
function selectionHint() {
  if (frames.length > 32) return "Select 32 layers or fewer.";
  return "";
}
function setCheckbox(checkbox, count, total) {
  const all = total > 0 && count === total;
  const mixed = !all && count > 0;
  checkbox.checked = all;
  checkbox.indeterminate = mixed;
  checkbox.disabled = !total;
  checkbox.setAttribute("aria-checked", mixed ? "mixed" : String(all));
  return all;
}
function renderSelectionControls() {
  const total = eligibleFrames().length;
  const checkbox = $("selectAll");
  const all = setCheckbox(checkbox, frames.length, total);
  checkbox.disabled = busy || !total;
  const action = !total ? "No selectable layers" : all ? "Deselect all layers" : "Select all selectable layers";
  checkbox.setAttribute("aria-label", total ? `${action} (${frames.length} of ${total} selected)` : action);
  if (distribution && distribution.key !== distributionKey()) distribution = undefined;
  $("noLayers").style.display = documentID !== undefined && !total ? "block" : "none";
  const validCount = total > 0 && frames.length > 0 && frames.length <= 32;
  const distribute = $("autoOpacity"), generate = $("exportSDF"), done = $("opacityDone");
  for (const button of [distribute, generate]) setDisabled(button, busy || !frames.length || frames.length > 32);
  // Emphasis is guidance only. Both buttons retain the same eligibility checks.
  const variant = (button, primary) => button.setAttribute("uxp-variant", primary ? "cta" : "secondary");
  // Once the texture exists nothing is highlighted: there is no next step to press.
  // After an overlap failure the next press is Create again: it reads the repainted layers itself.
  variant(distribute, validCount && !distribution && !created && !overlapFailed);
  variant(generate, (Boolean(distribution) || overlapFailed) && validCount && !created);
  // Until Distribute Opacity runs, the column shows what it would set.
  const heading = distribution ? "Opacity" : "New Opacity";
  if ($("opacityHead").textContent !== heading) $("opacityHead").textContent = heading;
  const label = distribution ? `✓ Opacity set on ${plural(distribution.count, "layer")}` : "";
  if (done.textContent !== label) done.textContent = label;
  done.style.display = label ? "block" : "none";
  setDisabled($("openFlow"), busy);
  setDisabled($("openSequence"), busy);
  setDisabled($("insertSequence"), busy);
  setDisabled($("exportSequence"), busy);
  setDisabled($("copyUnrealMaterial"), busy);
  // These do nothing while work runs, so they look that way too.
  for (const id of ["openDissolve", "homeButton", "refresh"]) setDisabled($(id), busy);
}
function updateSelection(focus) {
  overlapFailed = false;
  syncDissolveFrames(true);
  invalidate();
  renderFrames(focus);
  near("layersSlot");
  status(selectionHint());
}
function setSelected(eligible, select, focus) {
  const off = unchecked();
  for (const { id } of eligible) if (select) off.delete(id); else off.add(id);
  updateSelection(focus);
}
$("selectAll").addEventListener("change", () => {
  if (busy) return renderSelectionControls();
  const eligible = eligibleFrames();
  setSelected(eligible, frames.length !== eligible.length);
});
// Long file-style names may wrap after a separator instead of in the middle of a word.
const wrappable = name => name.replace(/([_.\-])/g, "$1\u200b");
function renderLayerRows(focus) {
  const list = $("frames");
  const indices = new Map(frames.map((frame, index) => [frame.id, index]));
  list.textContent = "";
  let collapsedDepth = Infinity;
  let focusTarget;
  for(const choice of choices) {
    if (choice.depth > collapsedDepth) continue;
    collapsedDepth = Infinity;
    const index = indices.get(choice.id), selected = index !== undefined;
    const eligible = choice.group ? choice.descendants : eligibleFrame(choice) ? [choice] : [];
    const count = eligible.filter(layer => indices.has(layer.id)).length;
    const row = document.createElement("div");
    row.className = "layerRow" + (choice.group ? " groupRow" : "") + (count ? " checkedRow" : "") + (eligible.length ? "" : " offRow");
    row.setAttribute("role","row");
    row.setAttribute("data-layer-id", String(choice.id));
    const cell = className => {
      const element = document.createElement("div");
      element.className = className;
      element.setAttribute("role","cell");
      row.appendChild(element);
      return element;
    };
    const checkCell = cell("checkCell"), checkbox = document.createElement("input");
    // Background can never be picked, so it keeps the empty column and gets no box.
    const boxed = choice.reason !== "Background";
    checkbox.type = "checkbox";
    const all = setCheckbox(checkbox, count, eligible.length);
    checkbox.setAttribute("aria-label", choice.group ? `Group ‘${choice.name}’ (${count} of ${eligible.length} selected)` : "Select " + choice.name);
    if (focus?.id === choice.id && focus.control === "checkbox") focusTarget = checkbox;
    checkbox.addEventListener("change", () => {
      if (busy || !eligible.length) { setCheckbox(checkbox, count, eligible.length); return; }
      setSelected(eligible, !all, document.activeElement === checkbox ? { id: choice.id, control: "checkbox" } : undefined);
    });
    if (boxed) checkCell.appendChild(checkbox);
    const title = cell("nameCell");
    title.style.paddingLeft = `${4 + Math.min(choice.depth, 6) * 7}px`;
    if (choice.group) {
      const collapsed = collapsedGroups.has(choice.id);
      if (collapsed) collapsedDepth = choice.depth;
      const arrow = textButton(collapsed ? "▸" : "▾");
      arrow.className = "btn groupToggle";
      arrow.setAttribute("aria-expanded", String(!collapsed));
      arrow.setAttribute("aria-label", `${collapsed ? "Expand" : "Collapse"} group ‘${choice.name}’`);
      if (focus?.id === choice.id && focus.control === "disclosure") focusTarget = arrow;
      press(arrow, () => {
        if (busy) return;
        if (collapsed) collapsedGroups.delete(choice.id);
        else collapsedGroups.add(choice.id);
        renderLayerRows(document.activeElement === arrow ? { id: choice.id, control: "disclosure" } : undefined);
      });
      title.appendChild(arrow);
      const name = document.createElement("span");
      name.textContent = wrappable(choice.name);
      title.appendChild(name);
    } else title.textContent = wrappable(choice.name);
    const badge = cell("stateCell");
    if (choice.group) badge.textContent = choice.reason || (eligible.length ? `${count}/${eligible.length}` : "None");
    else badge.textContent = selected ? `${Number(((index + 1) / frames.length * 100).toFixed(1))}%` : choice.reason || "–";
    list.appendChild(row);
  }
  if (focusTarget) focusTarget.focus();
}
function renderFrames(focus) {
  $("onionFrame").textContent = "";
  $("timingFields").textContent = "";
  renderSelectionControls();
  renderLayerRows(focus);
  frames.forEach((frame, index) => {
    const option = document.createElement("option"); option.value = index; option.textContent = `${index + 1}. ${frame.name}`; $("onionFrame").appendChild(option);
    const row = document.createElement("div"); row.className = "frame";
    const label = document.createElement("span"); label.textContent = `${index + 1}. ${frame.name} dissolve timing `; row.appendChild(label);
    const input = document.createElement("input"); input.type = "number"; input.min = 0; input.max = 0.999; input.step = 0.001; input.value = frame.weight;
    input.addEventListener("change", () => { frame.weight = Number(input.value); invalidate(); }); row.appendChild(input);
    $("timingFields").appendChild(row);
    const edit = textButton("Draw This Frame"); edit.className = "btn"; press(edit, () => run(async () => { confirmedTarget(); await workspace.select(documentID, frame.id, true); status("Layer selected. Draw a white silhouette."); }, undefined, true, "timingSlot")); row.appendChild(edit);
  });
}
const signatureOf = (id, list) => JSON.stringify([id, list.map(c => [c.id, c.name, c.group, c.depth, c.reason])]);
function readChoices(doc) {
  const groups = new Map();
  return Array.from(layerTree(doc.layers, ps.constants.LayerKind), entry => {
    const { layer, group, depth, reason } = entry;
    const choice = { id: layer.id, name: layer.name, group, depth, reason };
    if (group) {
      choice.descendants = [];
      groups.set(choice.id, choice);
    } else if (eligibleFrame(choice)) {
      for (let parent = entry.parent; parent; parent = parent.parent) groups.get(parent.layer.id).descendants.push(choice);
    }
    return choice;
  });
}
function refreshChoices(doc) {
  choices = readChoices(doc);
  listedSignature = signatureOf(doc.id, choices);
  const groups = new Set(choices.filter(choice => choice.group).map(choice => choice.id));
  for (const id of collapsedGroups) if (!groups.has(id)) collapsedGroups.delete(id);
}
function setDocument(doc, reset = true) {
  adapter.documentById(doc.id);
  if (doc.id !== documentID) { collapsedGroups.clear(); distribution = undefined; overlapFailed = false; }
  documentID = doc.id;
  void watchDissolveDocument();
  refreshChoices(doc);
  if (reset) { frames = []; invalidate(); }
  syncDissolveFrames();
  renderFrames();
  fillLayerPicker();
}
function fillLayerPicker() {
  const list = $("layers");
  list.textContent = "";
  const empty = document.createElement("option");
  empty.value = ""; empty.selected = true; empty.textContent = "Select a layer"; list.appendChild(empty);
  for (const layer of eligibleFrames()) {
    const option = document.createElement("option");
    option.value = layer.id; option.textContent = layer.name; list.appendChild(option);
  }
}
function clearDocument() {
  documentID = listedSignature = undefined;
  distribution = undefined;
  overlapFailed = false;
  choices = []; frames = []; collapsedGroups.clear();
  invalidate();
  renderFrames();
  $("layers").textContent = "";
  $("layers").value = "";
  clearPreview();
}
function confirmedTarget() {
  const active = ps.app.activeDocument;
  if (active?.id !== documentID || !active) distribution = undefined;
  if (!active) throw new Error("Open a document first.");
  if (active.id !== documentID) throw new Error("The working document changed. Click Refresh.");
  return workspace.target(documentID);
}
press($("refresh"), () => run(async () => {
  const state = documentState();
  dissolveState = state;
  showView();
  if (state !== "ready") {
    if (state === "none") clearDocument();
    void watchDissolveDocument();
    return;
  }
  try {
    const doc = ps.app.activeDocument;
    setDocument(doc, doc.id !== documentID);
    invalidate();
    status(selectionHint());
  } catch (error) {
    clearDocument();
    throw new Error(error?.message || String(error));
  }
}, undefined, true, "layersSlot"));
press($("add"), () => run(async () => { const layer = eligibleFrames().find(l => l.id === Number($("layers").value)); if (!layer || frames.some(f => f.id === layer.id)) { status(selectionHint()); return; } unchecked().delete(layer.id); updateSelection(); near("addSlot"); }, undefined, true, "addSlot"));
press($("cancel"), () => { cancelled = true; });
$("mask").addEventListener("change", invalidate);
press($("calculate"), () => run(async () => {
  invalidate(); status("Reading input…");
  confirmedFrames();
  const doc = confirmedTarget(), bits = doc.bitsPerChannel === ps.constants.BitsPerChannelType.SIXTEEN ? 16 : 8;
  const history = doc.activeHistoryState.id, drawings = [], mode = $("mask").value;
  if (doc.width * doc.height * (frames.length + 64) > 256 * 1024 * 1024) throw new Error("Exceeds the 256 MiB calculation limit.");
  let coverage;
  for (const frame of frames) {
    const input = await adapter.readLayer(documentID, frame.id, { dissolveFrame: true });
    if (input.historyStateID !== history) throw new Error("The document changed while the input layers were being read.");
    if (!drawings.length && mode === "alpha") coverage = alphaCoverage(input);
    drawings.push(drawingOf(frame.name, input, mode));
    snapshot = { documentID, historyStateID: history, width: doc.width, height: doc.height, bits, colorProfile: input.colorProfile };
  }
  requireShapes(drawings);
  result = await dissolve(drawings.map(drawing => drawing.mask), doc.width, doc.height, { bits, weights: frames.map(f => f.weight), cancelled: () => cancelled });
  result.coverage = coverage;
  status(`Calculated. Integer keys: ${result.keys.join(", ")}; max ${result.maximum}. ${result.warnings.join(" ")}`);
}, undefined, true, "calculateSlot"));
press($("dissolvePreview"), () => run(async () => {
  if (!result) throw new Error("Calculate first.");
  await showPreview(previewDissolve(result, Math.round(Number($("time").value) * result.maximum)));
  status(adapter.documentById(snapshot.documentID).activeHistoryState.id === snapshot.historyStateID ? "Threshold preview of the input snapshot" : "This snapshot is out of date. Calculate again.");
}, undefined, true, "previewSlot"));
press($("output"), () => run(async () => {
  confirmedTarget();
  if (!result || !snapshot) throw new Error("Calculate first.");
  await opacityExport.writeResult(snapshot.documentID, { ...result, ...snapshot }, { name: "VFX Dissolve", historyStateID: snapshot.historyStateID });
  invalidate(); status("Added the dissolve result at the top of the document.");
}, undefined, true, "outputSlot"));
press($("stage0"), () => run(async () => { status("Testing a dedicated synthetic document…"); const report = await stage0(ps, uxp); $("report").value = JSON.stringify(report, null, 2); console.log(JSON.stringify(report)); status("Harness test returned. Review the JSON and the actual screen separately."); }, undefined, true, "stage0Slot"));
press($("nativeCancel"), () => run(async () => {
  let testID;
  try {
    await ps.core.executeAsModal(async context => {
      const doc = await ps.app.createDocument({ name: `VFX_CANCEL_${Date.now()}`, width: 32, height: 32, mode: "RGBColorMode", fill: "transparent", depth: 8 }); testID = doc.id;
      await context.hostControl.registerAutoCloseDocument(doc.id);
      await adapter.inHistory(context, doc, "Cancel leftover test", async () => {
        await doc.createPixelLayer({ name: "Synthetic layer to cancel" });
        status("Cancel within 30 seconds with Photoshop Plugins > Cancel Plugin Command.");
        for (let i = 0; i < 300; i++) { if (context.isCancelled) throw new Error("Host cancel observed"); await new Promise(resolve => setTimeout(resolve, 100)); }
        throw new Error("Not cancelled: test failed");
      });
    }, { commandName: "VFX Native Cancel Test" });
  } catch (error) { const remaining = Array.from(ps.app.documents).some(doc => doc.id === testID); $("report").value = JSON.stringify({ error: error.message, testDocumentRemaining: remaining, nativeCancel: "Judge from both the error message and the actual cancel action" }, null, 2); if (remaining) throw new Error("A synthetic document remains. Investigate the failed cleanup."); status("No synthetic document remains after the modal. Judge the cancel from the report and your actions."); }
}, undefined, true, "cancelTestSlot"));
