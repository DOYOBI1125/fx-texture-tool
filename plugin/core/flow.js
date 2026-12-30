"use strict";
const { dimensions, maximum, memoryGuard, checkpoint } = require("./common");
function uvMap(width, height, fullRange = false, bits = 16, { edgeAligned = false } = {}) {
  const count = dimensions(width, height), max = maximum(bits, fullRange);
  const Sample = bits === 8 ? Uint8Array : Uint16Array;
  memoryGuard(count * 4 * Sample.BYTES_PER_ELEMENT);
  const data = new Sample(count * 4);
  for (let y = 0; y < height; y++) {
    const v = edgeAligned ? y / Math.max(1, height - 1) : (y + 0.5) / height;
    const g = Math.round(v * max);
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const u = edgeAligned ? x / Math.max(1, width - 1) : (x + 0.5) / width;
      data[p] = Math.round(u * max); data[p + 1] = g; data[p + 3] = max;
    }
  }
  return { data, width, height, bits, fullRange, maximum: max, components: 4 };
}
function sample(image, u, v, address = "clamp") {
  if (!["repeat", "clamp"].includes(address)) throw new Error("Invalid address mode.");
  const px = u * image.width - 0.5, py = v * image.height - 0.5, x0 = Math.floor(px), y0 = Math.floor(py), tx = px - x0, ty = py - y0;
  const index = (x, y) => {
    if (address === "repeat") { x = ((x % image.width) + image.width) % image.width; y = ((y % image.height) + image.height) % image.height; }
    else { x = Math.max(0, Math.min(image.width - 1, x)); y = Math.max(0, Math.min(image.height - 1, y)); }
    return (y * image.width + x) * 4;
  };
  const indices = [index(x0, y0), index(x0 + 1, y0), index(x0, y0 + 1), index(x0 + 1, y0 + 1)], weights = [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty];
  // Bilinear interpolation in premultiplied alpha avoids transparent RGB bleed.
  const out = [0, 0, 0, 0];
  for (let j = 0; j < 4; j++) { const p = indices[j], a = image.data[p + 3] / image.maximum; out[3] += a * weights[j]; for (let c = 0; c < 3; c++) out[c] += image.data[p + c] / image.maximum * a * weights[j]; }
  if (out[3]) for (let c = 0; c < 3; c++) out[c] /= out[3];
  return out;
}
async function preview(image, map, options = {}) {
  const count = dimensions(map.width, map.height); memoryGuard(count * 8, options);
  const mode = options.mode || "direction", address = options.address || "clamp", strength = options.strength ?? 0.05, time = options.time ?? 0;
  if (!["direction", "uv"].includes(mode) || !Number.isFinite(strength) || !Number.isFinite(time) || Math.abs(strength) > 10) throw new Error("Invalid Flow settings.");
  const out = new Uint8Array(count * 4); let undefinedUV = 0;
  const decode = value => { const d = value / map.maximum * 2 - 1; return map.bits === 8 && (value === 127 || value === 128) ? 0 : d; };
  const p0 = ((time % 1) + 1) % 1, p1 = (p0 + 0.5) % 1, blend = Math.abs(1 - 2 * p0);
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const p = (y * map.width + x) * 4, u = (x + 0.5) / map.width, v = (y + 0.5) / map.height;
      if (!map.data[p + 3]) { undefinedUV++; continue; }
      let color;
      if (mode === "uv") color = sample(image, map.data[p] / map.maximum, map.data[p + 1] / map.maximum, address);
      else {
        const dx = decode(map.data[p]), dy = decode(map.data[p + 1]) * (options.flipG ? -1 : 1);
        const a = sample(image, u - dx * strength * p0, v - dy * strength * p0, address), b = sample(image, u - dx * strength * p1, v - dy * strength * p1, address);
        const alpha = a[3] * (1 - blend) + b[3] * blend;
        color = [0, 0, 0, alpha];
        if (alpha) for (let c = 0; c < 3; c++) color[c] = (a[c] * a[3] * (1 - blend) + b[c] * b[3] * blend) / alpha;
      }
      for (let c = 0; c < 4; c++) out[p + c] = Math.round(Math.max(0, Math.min(1, color[c])) * 255);
    }
    if (y % 16 === 0) await checkpoint(options);
  }
  return { data: out, width: map.width, height: map.height, bits: 8, maximum: 255, components: 4, undefinedUV };
}
module.exports = { uvMap, sample, preview };
