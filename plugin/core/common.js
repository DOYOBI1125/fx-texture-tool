"use strict";
function dimensions(width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 8192 || height > 8192) throw new Error("Size must be an integer from 1 to 8192.");
  return width * height;
}
function checkCancelled(options = {}) {
  if (options.cancelled && options.cancelled()) { const error = new Error("Operation cancelled."); error.name = "AbortError"; throw error; }
}
async function checkpoint(options = {}) {
  checkCancelled(options);
  await (options.yieldControl ? options.yieldControl() : new Promise(resolve => setTimeout(resolve, 0)));
  checkCancelled(options);
}
function memoryGuard(bytes, options = {}) {
  if (bytes > (options.maxBytes || 256 * 1024 * 1024)) throw new Error(`Estimated working memory of ${bytes} bytes exceeds the limit.`);
}
function maximum(bits, fullRange = false) {
  if (bits === 8) return 255;
  if (bits === 16) return fullRange ? 65535 : 32768;
  throw new Error("Only RGB 8/16-bit is supported.");
}
module.exports = { dimensions, checkCancelled, checkpoint, memoryGuard, maximum };
