"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { distanceTo, insideDistance } = require("../plugin/core/edt");
const { dissolve, threshold } = require("../plugin/core/dissolve");
const { expandPixels, maskFromPixels } = require("../plugin/core/pixels");
const { uvMap, sample, preview } = require("../plugin/core/flow");
const fast = { yieldControl: async () => {} };
test("8-bit and 16-bit absolute UV sample non-square texel centers within quantization bounds", async () => {
  const w = 513, h = 7;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4;
    data[p] = Math.round(255 * x / (w - 1)); data[p + 1] = y * 40; data[p + 3] = 255;
  }
  for (const bits of [8, 16]) {
    const uv = uvMap(w, h, false, bits), max = bits === 8 ? 255 : 32768;
    assert.equal(uv.bits, bits); assert.equal(uv.maximum, max);
    assert.equal(uv.data.BYTES_PER_ELEMENT, bits / 8);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      assert.ok(Math.abs(uv.data[p] / max * w - 0.5 - x) <= w / (2 * max) + 1e-12);
      assert.ok(Math.abs(uv.data[p + 1] / max * h - 0.5 - y) <= h / (2 * max) + 1e-12);
      assert.equal(uv.data[p + 2], 0); assert.equal(uv.data[p + 3], max);
    }
    const output = await preview({width:w,height:h,data,maximum:255}, uv, {...fast,mode:"uv"});
    assert.ok(output.data.every((value, i) => Math.abs(value - data[i]) <= 1));
  }
});
function shape(w, h, predicate) { return Uint8Array.from({ length: w * h }, (_, i) => predicate(i % w, Math.floor(i / w)) ? 1 : 0); }
test("exact EDT agrees with independent exhaustive nearest-feature oracle", async () => {
  let state = 391;
  for (const [w, h] of [[1, 1], [1, 9], [8, 1], [7, 11], [12, 9]]) for (let round = 0; round < 5; round++) {
    const mask = shape(w, h, () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state % 5 === 0; });
    const result = await distanceTo(mask, w, h, 1, fast);
    for (let i = 0; i < mask.length; i++) { let expected = Infinity; for (let j = 0; j < mask.length; j++) if (mask[j]) expected = Math.min(expected, Math.hypot(i % w - j % w, Math.floor(i / w) - Math.floor(j / w))); assert.ok(result[i] === expected || Math.abs(result[i] - expected) < 1e-12); }
  }
});
test("EDT degenerates and exterior pixel-centre policy", async () => {
  const filled = new Uint8Array(25).fill(1), empty = new Uint8Array(25);
  assert.equal((await insideDistance(filled, 5, 5, fast))[12], 3);
  assert.ok((await distanceTo(empty, 5, 5, 1, fast)).every(v => v === Infinity));
  assert.ok((await insideDistance(empty, 5, 5, fast)).every(v => v === 0));
});
test("integer dissolve keys exactly reconstruct nested circles, rectangles, holes and islands", async () => {
  const w = 25, h = 21;
  const cases = [
    [9, 6, 2].map(r => shape(w, h, (x, y) => (x - 12) ** 2 + (y - 10) ** 2 <= r * r)),
    [0, 3, 7].map(r => shape(w, h, (x, y) => x >= r && x < w - r && y >= r && y < h - r)),
    [0, 2, 4].map(r => shape(w, h, (x, y) => ((x - 7) ** 2 + (y - 10) ** 2 < (7 - r) ** 2 || (r === 0 && x > 20 && y < 4)) && (x - 7) ** 2 + (y - 10) ** 2 > 4)),
    [new Uint8Array(w * h), new Uint8Array(w * h)],
    [new Uint8Array(w * h).fill(1), new Uint8Array(w * h)],
    [new Uint8Array(w * h).fill(1), new Uint8Array(w * h).fill(1)]
  ];
  for (const masks of cases) for (const bits of [8, 16]) for (const fullRange of (bits === 8 ? [false] : [false, true])) {
    const result = await dissolve(masks, w, h, { ...fast, bits, fullRange });
    for (let k = 0; k < masks.length; k++) assert.deepEqual(threshold(result.data, result.keys[k]), masks[k]);
    assert.ok(threshold(result.data, result.maximum).every(v => v === 0));
    assert.ok(result.data.every((q, i) => masks[0][i] ? q > 0 : q === 0));
  }
});
test("final interval distributes interior and already empty final mask adds no interval", async () => {
  const a = new Uint8Array(81).fill(1), b = shape(9, 9, (x, y) => x > 1 && x < 7 && y > 1 && y < 7);
  const result = await dissolve([a, b], 9, 9, fast);
  assert.equal(result.finalInterval, true); assert.ok(result.data[40] > result.data[20]); assert.equal(result.data[40], result.maximum);
  assert.equal((await dissolve([a, b, new Uint8Array(81)], 9, 9, fast)).finalInterval, false);
});
test("a bottom-up dissolve proceeds across stationary top and sides between keys and through the end", async () => {
  const w = 19, h = 16;
  const masks = [14, 11, 11, 7].map(cut => shape(w, h, (x, y) => x >= 2 && x < 17 && y >= 2 && y < cut));
  for (const bits of [8, 16]) for (const explicitEnd of [false, true]) {
    const input = explicitEnd ? [...masks, new Uint8Array(w * h)] : masks;
    const { data, keys, maximum, finalInterval } = await dissolve(input, w, h, { ...fast, bits });
    for (let k = 0; k < input.length; k++) assert.deepEqual(threshold(data, keys[k]), input[k]);
    assert.equal(finalInterval, !explicitEnd);
    assert.equal(data[2 * w + 2], explicitEnd ? keys.at(-1) : maximum);
    for (let y = 2; y < 11; y++) {
      const row = data.subarray(y * w + 2, y * w + 17);
      assert.ok(row.every(value => value === row[0]));
      if (y > 2) assert.ok(row[0] < data[(y - 1) * w + 2]);
    }
  }
});
test("an isolated island with no observed erosion still dissolves from its own outline", async () => {
  const w = 32, h = 16;
  const masks = [14, 7].map(cut => shape(w, h, (x, y) =>
    (x >= 2 && x < 13 && y >= 2 && y < cut) || (x >= 21 && x <= 25 && y >= 5 && y <= 9)));
  const { data } = await dissolve(masks, w, h, { ...fast, bits: 16 });
  assert.equal(data[7 * w + 21], data[7 * w + 25]);
  assert.ok(data[7 * w + 23] > data[7 * w + 21]);
});
test("moving, growth and reappearance inputs report locations and remain unchanged", async () => {
  for (const masks of [[Uint8Array.of(1, 0, 0), Uint8Array.of(0, 1, 0)], [Uint8Array.of(1, 0, 0), Uint8Array.of(1, 1, 0)], [Uint8Array.of(1, 0, 0), Uint8Array.of(0, 0, 0), Uint8Array.of(1, 0, 0)]]) {
    const original = masks.map(m => new Uint8Array(m));
    await assert.rejects(dissolve(masks, 3, 1, fast), error => error.violations.length > 0 && error.violations[0].positions.length > 0);
    assert.deepEqual(masks, original);
  }
});
test("custom times, integer capacity, malformed binary and memory guards", async () => {
  const masks = [Uint8Array.of(1, 1, 1), Uint8Array.of(0, 1, 1), Uint8Array.of(0, 0, 1)];
  const result = await dissolve(masks, 3, 1, { ...fast, bits: 8, weights: [0, 0.1, 0.9] });
  assert.deepEqual(result.keys, [0, 26, 230]);
  await assert.rejects(dissolve(masks, 3, 1, { ...fast, bits: 8, weights: [0, 0.0001, 0.9] }), /threshold step/);
  await assert.rejects(dissolve(masks, 3, 1, { ...fast, weights: [0, 0.5, 1] }), /below 1/);
  await assert.rejects(dissolve([Uint8Array.of(2)], 1, 1, fast), /Binary/);
  await assert.rejects(dissolve(masks, 3, 1, { ...fast, maxBytes: 1 }), /limit/);
});
test("cooperative cancellation after yielding and retry leave no poisoned shared state", async () => {
  let cancelled = false;
  const mask = new Uint8Array(1024).fill(1);
  await assert.rejects(dissolve([mask], 32, 32, { cancelled: () => cancelled, yieldControl: async () => { cancelled = true; } }), { name: "AbortError" });
  assert.deepEqual(threshold((await dissolve([mask], 32, 32, fast)).data, 0), mask);
});
test("8/16 default and fullRange offsets, clipping, missing alpha, transparent RGB", () => {
  for (const [bits, fullRange, max] of [[8, false, 255], [16, false, 32768], [16, true, 65535]]) {
    const ArrayType = bits === 8 ? Uint8Array : Uint16Array;
    const input = { data: new ArrayType([max, max, max, 0, 0, max, 0, max]), width: 2, height: 1, left: -1, top: 1, components: 4, bits, fullRange };
    const expanded = expandPixels(input, 3, 3); assert.equal(expanded.clipped, 1); assert.equal(expanded.data[3 * 4 + 3], max); assert.equal(expanded.data[3], 0);
    const transparent = expandPixels({ ...input, left: 0, top: 0 }, 3, 3);
    assert.equal(maskFromPixels(transparent, "luminance")[0], 0);
    const rgb = expandPixels({ ...input, width: 1, components: 3, data: new ArrayType([max, 0, 0]), left: 0, top: 0 }, 3, 3);
    assert.equal(rgb.data[3], max);
  }
});
test("neutral absolute UV has only measured quantization error, V increases down", async () => {
  const w = 16, h = 12, max = 255, data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const p = (y * w + x) * 4; data[p] = x * 16; data[p + 1] = y * 20; data[p + 3] = max; }
  const source = { data, width: w, height: h, maximum: max };
  for (const fullRange of [false, true]) { const uv = uvMap(w, h, fullRange); assert.ok(uv.data[4 * w + 1] > uv.data[1]); const result = await preview(source, uv, { ...fast, mode: "uv" }); assert.ok(result.data.every((v, i) => Math.abs(v - data[i]) <= 1)); }
});
test("direction neutral 127/128 no drift, phase seam continuity and address modes", async () => {
  const source = { data: Uint8Array.of(255, 0, 0, 255, 0, 255, 0, 255), width: 2, height: 1, maximum: 255 };
  const map = { data: Uint8Array.of(128, 127, 0, 255, 127, 128, 0, 255), width: 2, height: 1, maximum: 255, bits: 8 };
  assert.deepEqual((await preview(source, map, { ...fast, time: 83.21 })).data, source.data);
  map.data[0] = map.data[4] = 255;
  const a = await preview(source, map, { ...fast, time: 0.999999 }), b = await preview(source, map, { ...fast, time: 1.000001 });
  assert.ok(a.data.every((v, i) => Math.abs(v - b.data[i]) <= 1));
  assert.deepEqual(sample(source, -0.25, 0.5, "repeat"), [0, 1, 0, 1]);
  assert.deepEqual(sample(source, -0.25, 0.5, "clamp"), [1, 0, 0, 1]);
});
test("undefined UV is reported and transparent RGB does not bleed in sampler", async () => {
  const source = { data: Uint8Array.of(255, 0, 0, 0, 0, 255, 0, 255), width: 2, height: 1, maximum: 255 };
  assert.deepEqual(sample(source, 0.5, 0.5), [0, 1, 0, 0.5]);
  const map = uvMap(2, 1); map.data[3] = 0;
  const result = await preview(source, map, { ...fast, mode: "uv" }); assert.equal(result.undefinedUV, 1); assert.equal(result.data[3], 0);
});

test("the guided workflow, duplicating the full shape and erasing a little upward, dissolves layer by layer", async () => {
  const { dissolve, threshold } = require("../plugin/core/dissolve");
  const size = 64, layers = [];
  let shape = Uint8Array.from({ length: size * size }, (_, i) => Number(Math.hypot(i % size - 32, Math.floor(i / size) - 32) <= 28));
  const erase = (x, y, radius) => { shape = shape.map((v, i) => v && Number(Math.hypot(i % size - x, Math.floor(i / size) - y) > radius)); layers.push(shape); };
  layers.push(shape);
  erase(60, 32, 14); // a bite out of the edge
  erase(24, 24, 7);  // a hole in the middle
  erase(32, 40, 0);  // a single pixel
  layers.push(shape); // a duplicate left as it is
  shape = shape.map((v, i) => v && Number(Math.abs(i % size - 32) > 3)); layers.push(shape); // split in two
  erase(18, 36, 12);
  const result = await dissolve(layers, size, size, { bits: 8 });
  layers.forEach((mask, k) => assert.deepEqual(threshold(result.data, result.keys[k]), mask, "layer " + (k + 1)));
  assert.ok(threshold(result.data, result.maximum).every(v => !v));
});
