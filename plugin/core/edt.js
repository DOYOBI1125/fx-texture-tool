"use strict";
const { dimensions, checkpoint, memoryGuard } = require("./common");
// Lower envelope of squared parabolas, separable exact Euclidean distance.
// Finite sentinel exceeds every possible squared canvas distance.
function transform(f, n, d, v, z) {
  let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * (q - v[k]));
    while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * (q - v[k])); }
    v[++k] = q; z[k] = s; z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) ** 2 + f[v[k]]; }
}
async function distanceTo(mask, width, height, feature = 1, options = {}) {
  const count = dimensions(width, height);
  if (mask.length !== count) throw new Error("Mask size does not match.");
  memoryGuard(count * 16 + Math.max(width, height) * 32, options);
  const sentinel = 4 * (width * width + height * height + 1);
  let found = false;
  const work = new Float64Array(count), out = new Float64Array(count);
  const n = Math.max(width, height), f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) { const hit = mask[y * width + x] === feature; found ||= hit; f[x] = hit ? 0 : sentinel; }
    transform(f, width, d, v, z); work.set(d.subarray(0, width), y * width);
    if (y % 32 === 0) await checkpoint(options);
  }
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) f[y] = work[y * width + x];
    transform(f, height, d, v, z);
    for (let y = 0; y < height; y++) out[y * width + x] = found ? Math.sqrt(d[y]) : Infinity;
    if (x % 32 === 0) await checkpoint(options);
  }
  return out;
}
async function insideDistance(mask, width, height, options = {}) {
  const result = await distanceTo(mask, width, height, 0, options);
  // Outside canvas is empty; nearest exterior pixel centre lies at -1 or size.
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    result[i] = mask[i] ? Math.min(result[i], x + 1, width - x, y + 1, height - y) : 0;
  }
  return result;
}
module.exports = { distanceTo, insideDistance };
