"use strict";
const { dimensions, checkpoint, memoryGuard, maximum } = require("./common");
const { distanceTo, insideDistance } = require("./edt");
async function nestingReport(masks, width, height, options = {}) {
  const violations = [];
  for (let k = 0; k < masks.length - 1; k++) {
    const positions = [], previous = masks[k], next = masks[k + 1];
    let count = 0;
    for (let i = 0; i < previous.length; i++) if (next[i] && !previous[i]) { count++; if (positions.length < 65536) positions.push(i); }
    if (count) {
      const distances = await distanceTo(previous, width, height, 1, options);
      let maxDistance = 0;
      for (let i = 0; i < previous.length; i++) if (next[i] && !previous[i]) maxDistance = Math.max(maxDistance, distances[i]);
      violations.push({ frame: k + 1, count, ratio: count / previous.length, maxDistance, positions, overlayTruncated: count > positions.length });
    }
  }
  return violations;
}
async function distanceFromErosion(initial, current, width, height, options) {
  const features = new Uint8Array(current.length);
  const frontier = new Int32Array(current.length);
  let head = 0, tail = 0, foreground = 0;
  // 1: previously erased foreground; 2: surviving foreground reached from it.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (initial[i]) {
        foreground++;
        if (!current[i]) {
          features[i] = 1;
          frontier[tail++] = i;
        }
      }
    }
    if (y % 32 === 0) await checkpoint(options);
  }
  while (head < tail) {
    const i = frontier[head++], x = i % width, y = Math.floor(i / width);
    for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
      for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
        const neighbor = ny * width + nx;
        if (current[neighbor] && !features[neighbor]) {
          features[neighbor] = 2;
          frontier[tail++] = neighbor;
        }
      }
    }
    if (head % 32768 === 0) await checkpoint(options);
  }
  const distance = await distanceTo(features, width, height, 1, options);
  return { features, distance, coversForeground: tail === foreground };
}
async function dissolve(masks, width, height, options = {}) {
  const count = dimensions(width, height), n = masks.length;
  if (!n || masks.some(m => !(m instanceof Uint8Array) || m.length !== count || m.some(v => v !== 0 && v !== 1))) throw new Error("Binary masks on the same canvas are required.");
  memoryGuard(count * (n + 48) + Math.max(width, height) * 32, options);
  const L = maximum(options.bits || 16, !!options.fullRange);
  const weights = options.weights || masks.map((_, k) => k / n);
  if (weights.length !== n || weights[0] !== 0 || weights.some((v, k) => !Number.isFinite(v) || v < 0 || v >= 1 || (k && v <= weights[k - 1]))) throw new Error("Timing must start at 0 and strictly increase below 1.");
  const keys = weights.map(w => Math.round(w * L));
  const finalNonempty = masks[n - 1].some(Boolean);
  const thresholds = finalNonempty ? keys.concat(L) : keys;
  if (thresholds.some((q, k) => k && q <= thresholds[k - 1])) throw new Error("An interval has no integer threshold step. Change the timing or bit depth.");
  const violations = await nestingReport(masks, width, height, options);
  if (violations.length) { const error = new Error("These drawings are not nested, so one dissolve cannot reproduce them. Nothing was corrected."); error.violations = violations; throw error; }
  const output = L === 255 ? new Uint8Array(count) : new Uint16Array(count);
  let hasErosion = false;
  for (let k = 0; k < n; k++) {
    await checkpoint(options);
    const a = masks[k], b = masks[k + 1];
    if (!a.some((value, i) => value && (!b || !b[i]))) continue;
    const low = keys[k], high = b ? keys[k + 1] : L;
    // Fixed exterior pixels never belonged to the silhouette. Where a component
    // has an observed erosion front, measure from erased foreground instead.
    const erosion = hasErosion ? await distanceFromErosion(masks[0], a, width, height, options) : null;
    hasErosion = true;
    const inside = erosion?.coversForeground ? erosion.distance : await insideDistance(a, width, height, options);
    if (erosion && !erosion.coversForeground) {
      for (let i = 0; i < count; i++) if (erosion.features[i] === 2) inside[i] = erosion.distance[i];
      await checkpoint(options);
    }
    const outside = b && b.some(Boolean) ? await distanceTo(b, width, height, 1, options) : null;
    let deepest = 1;
    if (!outside) for (let i = 0; i < count; i++) if (a[i]) deepest = Math.max(deepest, inside[i]);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (a[i] && (!b || !b[i])) {
          const ratio = outside ? inside[i] / (inside[i] + outside[i]) : inside[i] / deepest;
          output[i] = Math.max(low + 1, Math.min(high, Math.ceil(low + (high - low) * ratio)));
        }
      }
      if (y % 32 === 0) await checkpoint(options);
    }
  }
  return { data: output, width, height, maximum: L, keys, weights: Array.from(weights), finalInterval: finalNonempty, warnings: thresholds.slice(1).map((q, k) => q - thresholds[k]).some(v => v < 16) ? ["Fewer than 16 steps per interval. A higher bit depth is recommended."] : [] };
}
function threshold(data, q) { return Uint8Array.from(data, value => value > q ? 1 : 0); }

function previewDissolve({ data, coverage, width, height, maximum }, q) {
  const values = new Uint8Array(data.length * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      let opacity = data[i] > q ? coverage?.[i] ?? maximum : 0;
      if (coverage && coverage[i] && data[i] === 0 && q < maximum) {
        // Sub-cutoff samples carry coverage only. Follow an adjacent surviving
        // texel for display while leaving their stored dissolve value at zero.
        let visible = q === 0;
        for (let ny = Math.max(0, y - 1); !visible && ny <= Math.min(height - 1, y + 1); ny++) {
          for (let nx = Math.max(0, x - 1); !visible && nx <= Math.min(width - 1, x + 1); nx++) {
            visible = data[ny * width + nx] > q;
          }
        }
        if (visible) opacity = coverage[i];
      }
      const whiteOnBlack = Math.round(opacity * 255 / maximum);
      values.fill(whiteOnBlack, i * 4, i * 4 + 3);
      values[i * 4 + 3] = 255;
    }
  }
  return { data: values, width, height, maximum: 255, bits: 8 };
}
module.exports = { dissolve, nestingReport, threshold, previewDissolve };
