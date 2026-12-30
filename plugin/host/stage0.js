"use strict";
const { maximum } = require("../core/common");
const { makeAdapter } = require("./adapter");
function assert(condition, label) { if (!condition) throw new Error(label); }
function compare(a, b) { assert(a.length === b.length, "Buffer size mismatch"); let maxError = 0, mismatches = 0; for (let i = 0; i < a.length; i++) { const error = Math.abs(a[i] - b[i]); maxError = Math.max(maxError, error); if (error) mismatches++; } return { maxError, mismatches }; }
async function stage0(ps, uxp) {
  const adapter = makeAdapter(ps), report = { date: new Date().toISOString(), host: uxp.host, tests: [], nativeCancel: "Unverified: run separately with Photoshop Cancel Plugin Command", visual: "Unverified: an image load event does not prove rendering", diskRoundtrip: "Unverified" };
  const ownedDocuments = [];
  // Only documents created in this scope are ever targets; all auto-close unsaved.
  await ps.core.executeAsModal(async context => {
    for (const bits of [8, 16]) for (const fullRange of (bits === 8 ? [false] : [false, true])) {
      const doc = await ps.app.createDocument({ name: `VFX_STAGE0_${bits}_${fullRange}_${Date.now()}`, width: 32, height: 24, resolution: 72, mode: "RGBColorMode", fill: "transparent", depth: bits });
      await context.hostControl.registerAutoCloseDocument(doc.id);
      ownedDocuments.push(doc.id);
      const max = maximum(bits, fullRange), data = bits === 8 ? new Uint8Array(8 * 6 * 4) : new Uint16Array(8 * 6 * 4);
      for (let i = 0; i < data.length / 4; i++) { data[i * 4] = [0, Math.round(max / 2), max][i % 3]; data[i * 4 + 1] = max; data[i * 4 + 2] = Math.round(max / 2); data[i * 4 + 3] = i % 2 ? Math.round(max / 2) : max; }
      const patch = { data, width: 8, height: 6, bits, fullRange, components: 4 };
      const sourceID = await adapter.writeInContext(context, doc.id, patch, { name: "Synthetic input", left: 5, top: 3 });
      const source = await adapter.readLayer(doc.id, sourceID, { fullRange });
      assert(source.data[(3 * 32 + 5) * 4 + 3] > 0 && source.data[3] === 0, "Alpha/offset not preserved");
      const before = doc.layers.length;
      const outputID = await adapter.writeInContext(context, doc.id, source, { name: "Pixel roundtrip" });
      const output = await adapter.readLayer(doc.id, outputID, { fullRange });
      const roundtrip = compare(source.data, output.data);
      assert(roundtrip.maxError === 0, "getPixels→putPixels roundtrip error");
      const expected = [];
      for (let y = 0; y < 6; y++) for (let x = 0; x < 8; x++) for (let c = 0; c < 4; c++) expected.push(source.data[((y + 3) * 32 + x + 5) * 4 + c]);
      const initialPatch = compare(data, expected);
      // fullRange may round to Photoshop's effective precision: measured, not asserted equal.
      if (!fullRange) assert(initialPatch.maxError === 0, "Default range patch loss");
      await ps.action.batchPlay([{ _obj: "undo", _options: { dialogOptions: "dontDisplay" } }], {});
      assert(doc.layers.length === before, "One Undo did not remove the result layer");
      for (const hook of ["afterCreate", "afterWrite"]) {
        let failed = false;
        try { await adapter.writeInContext(context, doc.id, source, { [hook]: async () => { throw new Error("Injected synthetic exception"); } }); } catch (error) { if (error.message === "Injected synthetic exception") failed = true; else throw error; }
        assert(failed && doc.layers.length === before, `Leftover layer after ${hook} exception`);
      }
      const outsideID = await adapter.writeInContext(context, doc.id, patch, { name: "Off-canvas synthetic input", left: -2, top: 20 });
      const outside = await adapter.readLayer(doc.id, outsideID, { fullRange });
      assert(outside.data[(20 * 32) * 4 + 3] > 0 && outside.data[(19 * 32) * 4 + 3] === 0 && outside.data[(20 * 32 + 6) * 4 + 3] === 0, "Off-canvas clipping mismatch");
      report.tests.push({ bits, fullRange, roundtrip, initialPatch, alphaOffset: "passed", outsideCanvas: "passed", undoOne: "passed", exceptionRollback: "passed" });
    }
  }, { commandName: "VFX Stage 0 Synthetic Document Test" }).catch(error => { error.stage0Report = report; throw error; });
  assert(ownedDocuments.every(id => !Array.from(ps.app.documents).some(doc => doc.id === id)), "Synthetic document remained after auto close");
  report.documentCleanup = "passed";
  return report;
}
module.exports = { stage0 };
