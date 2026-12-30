"use strict";

const outputNames = new Set([
  "VFX Dissolve", "VFX Dissolve SDF", "VFX Dissolve Black Matte",
  "VFX Dissolve Output", "VFX Flowmap Output"
]);

function layerBlock(layer) {
  if (layer.isBackgroundLayer) return "Background";
  if (!layer.visible) return "Hidden";
  if (layer.locked || layer.allLocked || layer.pixelsLocked || layer.positionLocked || layer.transparentPixelsLocked) {
    return "Locked";
  }
  return "";
}

function* layerTree(layers, kinds, parent = null) {
  for (const layer of Array.from(layers)) {
    const kind = layer.kind;
    const group = kinds.GROUP !== undefined && kind === kinds.GROUP;
    let block, reason;
    const entry = { layer, group, parent, depth: parent ? parent.depth + 1 : 0,
      get reason() {
        return reason ??= parent?.reason || (outputNames.has(layer.name) ? "Output" : (block ??= layerBlock(layer))) ||
          (!group && kind !== kinds.NORMAL ? "Not pixel" : "");
      },
      get flowEligible() { return !parent && kind === kinds.NORMAL && !(block ??= layerBlock(layer)); }
    };
    yield entry;
    if (group) yield* layerTree(layer.layers || [], kinds, entry);
  }
}

function findLayer(layers, kinds, id, dissolveFrame = false) {
  if (!dissolveFrame) return Array.from(layers).find(layer => layer.id === id);
  for (const entry of layerTree(layers, kinds)) {
    if (entry.layer.id === id) return !entry.group && !entry.reason ? entry.layer : undefined;
  }
}

module.exports = { layerTree, findLayer };
