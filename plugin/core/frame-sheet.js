"use strict";
const { maximum, memoryGuard } = require("./common");

function createSheet(width, height, count, bits) {
  const columns = Math.ceil(Math.sqrt(count));
  if (!Number.isSafeInteger(count) || count < 1 || columns > Math.min(width, height))
    throw new Error("The canvas must give every frame at least one pixel.");
  memoryGuard(width * height * 4 * (bits / 8) * 3);
  const BufferType = bits === 16 ? Uint16Array : Uint8Array;
  const data = new BufferType(width * height * 4);
  const opaque = maximum(bits);
  for (let index = count; index < columns * columns; index++) {
    const {left, top, right, bottom} = cellBounds(width, height, columns, index);
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) data[(y * width + x) * 4 + 3] = opaque;
    }
  }
  return {width, height, bits, columns, count, data};
}

function cellBounds(width, height, columns, index) {
  const col = index % columns, row = Math.floor(index / columns);
  return {left: Math.round(col * width / columns), right: Math.round((col + 1) * width / columns),
    top: Math.round(row * height / columns), bottom: Math.round((row + 1) * height / columns)};
}

// Box filter in premultiplied alpha; returned RGB is straight alpha for Photoshop.
function placeFrame(sheet, index, frame) {
  const {width, height, columns, bits, data} = sheet;
  const {left, top, right, bottom} = cellBounds(width, height, columns, index);
  const scale = Math.min((right - left) / width, (bottom - top) / height);
  const ox = left + (right - left - width * scale) / 2, oy = top + (bottom - top - height * scale) / 2;
  const opaque = maximum(bits);
  for (let y = top; y < bottom; y++) {
    const y0 = (y - oy) / scale, y1 = (y + 1 - oy) / scale;
    for (let x = left; x < right; x++) {
      const x0 = (x - ox) / scale, x1 = (x + 1 - ox) / scale;
      let alpha = 0, red = 0, green = 0, blue = 0;
      for (let sy = Math.max(frame.top, Math.floor(y0)); sy < Math.min(frame.top + frame.height, y1); sy++) {
        const dy = Math.min(y1, sy + 1) - Math.max(y0, sy);
        for (let sx = Math.max(frame.left, Math.floor(x0)); sx < Math.min(frame.left + frame.width, x1); sx++) {
          const i = ((sy - frame.top) * frame.width + sx - frame.left) * frame.components;
          const coverage = dy * (Math.min(x1, sx + 1) - Math.max(x0, sx));
          const weight = coverage * (frame.components === 4 ? frame.data[i + 3] : opaque);
          alpha += weight;
          red += weight * frame.data[i];
          green += weight * frame.data[i + 1];
          blue += weight * frame.data[i + 2];
        }
      }
      const offset = (y * width + x) * 4;
      if (alpha > 0) {
        data[offset] = Math.round(red / alpha);
        data[offset + 1] = Math.round(green / alpha);
        data[offset + 2] = Math.round(blue / alpha);
        data[offset + 3] = Math.round(alpha * scale * scale);
      }
    }
  }
}
module.exports = {createSheet, placeFrame};
