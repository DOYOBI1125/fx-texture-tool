"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), zlib = require("node:zlib");
const { encodePNG } = require("../plugin/core/png");
test("PNG 8/16bit independent zlib readback preserves samples and threshold keys", () => {
  for (const [bits, max] of [[8, 255], [16, 32768], [16, 65535]]) {
    const width = 257, height = 40, data = bits === 8 ? new Uint8Array(width * height * 4) : new Uint16Array(width * height * 4);
    for (let i = 0; i < data.length; i++) data[i] = i % (max + 1);
    const file = Buffer.from(encodePNG({ data, width, height, bits, maximum: max })), types = [], payloads = [];
    let offset = 8;
    while (offset < file.length) { const size = file.readUInt32BE(offset), type = file.toString("ascii", offset + 4, offset + 8); types.push(type); if (type === "IDAT") payloads.push(file.subarray(offset + 8, offset + 8 + size)); offset += size + 12; }
    assert.deepEqual(types, ["IHDR", "IDAT", "IEND"]);
    const raw = zlib.inflateSync(Buffer.concat(payloads)), stride = width * 4 * bits / 8 + 1;
    for (let y = 0; y < height; y++) { assert.equal(raw[y * stride], 0); for (let x = 0; x < width * 4; x++) { const p = y * stride + 1 + x * bits / 8, stored = bits === 16 ? raw.readUInt16BE(p) : raw[p], restored = Math.round(stored / (bits === 16 ? 65535 : 255) * max); assert.equal(restored, data[y * width * 4 + x]); } }
  }
});
