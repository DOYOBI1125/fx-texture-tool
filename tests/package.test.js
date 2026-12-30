"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
test("plugin files resolve within package, panel IDs and manifest API match", () => {
  const root = path.resolve(__dirname, "../plugin"), files = [];
  function visit(folder) { for (const entry of fs.readdirSync(folder, { withFileTypes: true })) entry.isDirectory() ? visit(path.join(folder, entry.name)) : files.push(path.join(folder, entry.name)); }
  visit(root);
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"))), html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const [host] = [].concat(manifest.host);
  assert.equal(manifest.manifestVersion, 5); assert.equal(host.data.apiVersion, 2); assert.deepEqual(manifest.requiredPermissions, { localFileSystem: "request", clipboard: "readAndWrite" }); assert.ok(fs.existsSync(path.join(root, manifest.main)));
  assert.equal(manifest.id, "local.photoshop.vfx.tools.prototype");
  assert.equal(host.app, "PS");
  assert.equal(host.minVersion, "26.0.0");
  assert.equal(manifest.name, "FX Texture Tool");
  assert.equal(manifest.entrypoints[0].id, "vfxTools");
  const panel = manifest.entrypoints[0];
  assert.equal(manifest.version, require("../package.json").version);
  assert.equal(panel.label.default, `${manifest.name} ${manifest.version}`);
  assert.deepEqual(panel.preferredFloatingSize, { width: 420, height: 880 });
  assert.deepEqual(panel.preferredDockedSize, panel.preferredFloatingSize);
  assert.deepEqual(panel.minimumSize, { width: 220, height: 180 });
  assert.ok(html.includes(`${manifest.version} loading`));
  assert.ok(fs.readFileSync(path.join(root, "bootstrap.js"), "utf8").includes(`const VERSION = "${manifest.version}";`));
  const ids = new Set(Array.from(html.matchAll(/id="([^"]+)"/g), m => m[1]));
  for (const file of files.filter(f => f.endsWith(".js"))) { const source = fs.readFileSync(file, "utf8"); new vm.Script(source, { filename: file }); for (const match of source.matchAll(/require\("(\.[^"]+)"\)/g)) { const target = path.resolve(path.dirname(file), match[1].endsWith(".js") ? match[1] : `${match[1]}.js`); assert.ok(target.startsWith(root + path.sep)); assert.ok(fs.existsSync(target)); } if (file.endsWith("main.js")) for (const match of source.matchAll(/\$\("([^"]+)"\)/g)) assert.ok(ids.has(match[1]), `missing ${match[1]}`); }
});
test("shipped plugin text is English only", () => {
  const root = path.resolve(__dirname, "../plugin");
  const hangul = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]/;
  for (const name of fs.readdirSync(root, { recursive: true })) {
    if (/\.(js|html|css|json|t3d)$/.test(name)) assert.ok(!hangul.test(fs.readFileSync(path.join(root, name), "utf8")), name);
  }
});
