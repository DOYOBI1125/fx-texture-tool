"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { createHash } = require("node:crypto"), { readFileSync } = require("node:fs");
const { join } = require("node:path");

test("ships the complete UE clipboard export with no project texture bindings", () => {
  const bytes = readFileSync(join(__dirname,"../plugin/resources/unreal-flow-material.t3d"));
  const text = new TextDecoder("utf-8",{fatal:true}).decode(bytes);
  assert.deepEqual(Buffer.from(text,"utf8"),bytes);
  assert.equal(createHash("sha256").update(bytes).digest("hex"),"1163e32d3a893f4e502e1e67d9cffd61eb6bb8d3cbca251f8dc07d4b2dadf4af");
  assert.equal(text.split("\n").length,267);
  assert.match(text,/End Object\n$/);
  assert.doesNotMatch(text,/\r|\/Game\//i);
  assert.equal([...text.matchAll(/^ +Texture=None$/gm)].length,2);
  assert.deepEqual([...text.matchAll(/ParameterName="([^"]+)"/g)].map(m => m[1]),["FlowMap","MainTexture","Flow_Str"]);
  assert.equal([...text.matchAll(/^Begin Object Class=/gm)].length,12);
});
