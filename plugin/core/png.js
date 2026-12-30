"use strict";
// PNG with stored DEFLATE blocks. No host codec, profile, gamma or dithering.
const { dimensions, memoryGuard } = require("./common");
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function crc(bytes) { let value = 0xffffffff; for (const b of bytes) value = crcTable[(value ^ b) & 255] ^ (value >>> 8); return (value ^ 0xffffffff) >>> 0; }
function be32(out, offset, value) { out[offset] = value >>> 24; out[offset + 1] = value >>> 16; out[offset + 2] = value >>> 8; out[offset + 3] = value; }
function chunk(type, data) {
  const out = new Uint8Array(data.length + 12); be32(out, 0, data.length);
  for (let i = 0; i < 4; i++) out[i + 4] = type.charCodeAt(i);
  out.set(data, 8); be32(out, out.length - 4, crc(out.subarray(4, out.length - 4))); return out;
}
function encodePNG(pixels) {
  const count = dimensions(pixels.width, pixels.height), bits = pixels.bits;
  if (![8, 16].includes(bits) || pixels.data.length !== count * 4 || ![255, 32768, 65535].includes(pixels.maximum)) throw new Error("PNG output needs an RGBA 8/16-bit buffer.");
  memoryGuard(count * (bits === 16 ? 32 : 16));
  const bytesPerPixel = bits / 8 * 4, rowBytes = pixels.width * bytesPerPixel, raw = new Uint8Array((rowBytes + 1) * pixels.height);
  for (let y = 0; y < pixels.height; y++) for (let x = 0; x < pixels.width * 4; x++) {
    const value = Math.round(pixels.data[y * pixels.width * 4 + x] / pixels.maximum * (bits === 16 ? 65535 : 255)), p = y * (rowBytes + 1) + 1 + x * bits / 8;
    if (bits === 16) { raw[p] = value >>> 8; raw[p + 1] = value; } else raw[p] = value;
  }
  const blocks = Math.ceil(raw.length / 65535), deflate = new Uint8Array(2 + blocks * 5 + raw.length + 4); deflate.set([0x78, 0x01]);
  let target = 2, a = 1, b = 0;
  for (let offset = 0; offset < raw.length; offset += 65535) {
    const size = Math.min(65535, raw.length - offset), inverse = size ^ 65535;
    deflate[target++] = offset + size === raw.length ? 1 : 0;
    deflate[target++] = size & 255; deflate[target++] = size >>> 8; deflate[target++] = inverse & 255; deflate[target++] = inverse >>> 8;
    deflate.set(raw.subarray(offset, offset + size), target); target += size;
    for (let i = offset; i < offset + size; i++) { a = (a + raw[i]) % 65521; b = (b + a) % 65521; }
  }
  be32(deflate, target, (b << 16) | a);
  const header = new Uint8Array(13); be32(header, 0, pixels.width); be32(header, 4, pixels.height); header[8] = bits; header[9] = 6;
  const chunks = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk("IHDR", header), chunk("IDAT", deflate), chunk("IEND", new Uint8Array())];
  const out = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0)); let offset = 0; for (const c of chunks) { out.set(c, offset); offset += c.length; } return out;
}
module.exports = { encodePNG, crc };
