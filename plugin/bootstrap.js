"use strict";
// Register the manifest entrypoint before loading feature code. No document API is used.
const { entrypoints } = require("uxp");
const VERSION = "1.0.23";
let initialized = false, waitingForDOM = false, panelActions;
async function provenance() {
  try {
    const storage=require("uxp").storage, fs=storage && storage.localFileSystem;
    if(!fs) { console.log(`[VFX Tools ${VERSION}] runtime-provenance-unavailable`);return; }
    const folder=await fs.getPluginFolder();
    console.log(`[VFX Tools ${VERSION}] runtime-provenance ${JSON.stringify({codeVersion:VERSION,pluginPath:fs.getNativePath(folder)})}`);
  } catch(error) { console.error(`[VFX Tools ${VERSION}] runtime-provenance-unavailable`,String(error)); }
}
function failure(error) {
  const message = `${VERSION} failed to start: ${error.message || error}`;
  console.error(`[VFX Tools ${VERSION}] initialization-failed`, error.stack || String(error));
  const notice = document.getElementById("startupStatus");
  if (notice) notice.textContent = message;
  const status = document.getElementById("status");
  if (status) { status.textContent = message; status.className = "filled"; }
}
function mount(rootNode) {
  const panel = document.getElementById("vfx-panel");
  if (!panel) {
    if (!waitingForDOM && document.readyState === "loading") {
      waitingForDOM = true;
      document.addEventListener("DOMContentLoaded", () => { waitingForDOM = false; mount(rootNode); }, { once: true });
      return;
    }
    failure(new Error("Panel markup was not found."));
    return;
  }
  if (rootNode && rootNode !== panel && panel.parentNode !== rootNode) rootNode.appendChild(panel);
  if (initialized) return;
  initialized = true;
  try {
    panelActions = require("./main.js");
    document.getElementById("startupStatus").textContent = VERSION;
    console.log(`[VFX Tools ${VERSION}] panel-ready`);
    void provenance();
  } catch (error) { failure(error); }
}
try {
  entrypoints.setup({
    plugin: { create() { console.log(`[VFX Tools ${VERSION}] plugin-created`); } },
    panels: {
      vfxTools: {
        create(rootNode) { console.log(`[VFX Tools ${VERSION}] panel-create`); mount(rootNode); },
        show(rootNode) { console.log(`[VFX Tools ${VERSION}] panel-show`); mount(rootNode); },
        menuItems: [
          { id: "advancedBody", label: "Advanced Dissolve Options" },
          { id: "diagnosticsBody", label: "Developer / Connection Diagnostics" }
        ],
        invokeMenu(id) { if (panelActions) panelActions.openPanelMenu(id); }
      }
    }
  });
} catch (error) { failure(error); }
