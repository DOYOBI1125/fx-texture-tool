"use strict";
const { dimensions, maximum, memoryGuard } = require("./common");
function expandPixels(source, width, height, options = {}) {
  const count = dimensions(width, height), max = maximum(source.bits, source.fullRange);
  memoryGuard(count * 4 * (source.bits / 8), options);
  if (![3, 4].includes(source.components) || source.data.length !== source.width * source.height * source.components) throw new Error("RGB/RGBA buffer size does not match.");
  if (!Number.isInteger(source.left) || !Number.isInteger(source.top)) throw new Error("Integer pixel offsets are required.");
  const out = source.bits === 8 ? new Uint8Array(count * 4) : new Uint16Array(count * 4);
  let clipped = 0;
  for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
    const dx = x + source.left, dy = y + source.top, p = (y * source.width + x) * source.components;
    if (dx < 0 || dy < 0 || dx >= width || dy >= height) { clipped++; continue; }
    const q = (dy * width + dx) * 4;
    out[q] = source.data[p]; out[q + 1] = source.data[p + 1]; out[q + 2] = source.data[p + 2]; out[q + 3] = source.components === 4 ? source.data[p + 3] : max;
  }
  return { data: out, width, height, components: 4, bits: source.bits, fullRange: !!source.fullRange, maximum: max, clipped, colorProfile: source.colorProfile };
}
function maskFromPixels(snapshot, mode = "alpha", cutoff = 0.5) {
  if (!["alpha", "luminance"].includes(mode) || !Number.isFinite(cutoff) || cutoff < 0 || cutoff > 1) throw new Error("Invalid mask criteria.");
  const out = new Uint8Array(snapshot.width * snapshot.height), max = snapshot.maximum;
  for (let i = 0; i < out.length; i++) {
    const p = i * 4, alpha = snapshot.data[p + 3] / max;
    const value = mode === "alpha" ? alpha : alpha * (0.2126 * snapshot.data[p] + 0.7152 * snapshot.data[p + 1] + 0.0722 * snapshot.data[p + 2]) / max;
    out[i] = alpha > 0 && value >= cutoff ? 1 : 0;
  }
  return out;
}
function alphaCoverage(snapshot) {
  return snapshot.data.constructor.from(
    { length: snapshot.width * snapshot.height },
    (_, i) => snapshot.data[i * 4 + 3]
  );
}
// A drawing with no pixel in its mask would become a black step, so the calculation stops and names it.
function requireShapes(drawings) {
  const missing = drawings.filter(drawing => !drawing.mask.includes(1));
  if (!missing.length) return;
  const short = name => name.length > 24 ? name.slice(0, 23) + "…" : name;
  const names = missing.slice(0, 3).map(drawing => `"${short(drawing.name)}"`).join(", ") + (missing.length > 3 ? ` and ${missing.length - 3} more` : "");
  const one = missing.length === 1, subject = (one ? "Layer " : "Layers ") + names;
  // Fully transparent is empty. Paint that the mask ignores (faint, or dark in brightness mode) is not.
  const transparent = missing.every(drawing => !drawing.painted);
  throw new Error(transparent
    ? `${subject} ${one ? "is" : "are"} empty. Paint ${one ? "a shape" : "them"} first.`
    : `${subject} ${one ? "has" : "have"} no solid shape. Paint ${one ? "it" : "them"} solid white.`);
}
function drawingOf(name, snapshot, mode) {
  return { name, mask: maskFromPixels(snapshot, mode), painted: alphaCoverage(snapshot).some(Boolean) };
}
function grayRGBA(result) {
  const data = result.maximum === 255 ? new Uint8Array(result.data.length * 4) : new Uint16Array(result.data.length * 4);
  for (let i = 0; i < result.data.length; i++) {
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = result.data[i];
    data[i * 4 + 3] = result.coverage ? result.coverage[i] : result.maximum;
  }
  return data;
}
module.exports = { expandPixels, maskFromPixels, alphaCoverage, grayRGBA, drawingOf, requireShapes };
