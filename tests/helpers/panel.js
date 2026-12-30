"use strict";
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
function harness(folder, options = {}) {
  const html = fs.readFileSync(path.join(folder, "index.html"), "utf8"), nodes = new Map();
  function node(id) {let content="";return {id,style:{},setAttribute(key,value){this[key]=value;},getAttribute(key){return this[key];},focus(){document.activeElement=this;},listeners:[],children:[],get textContent(){return content;},set textContent(value){content=value;this.children=[];},appendChild(child){this.children.push(child);child.parentNode=this;},addEventListener(type,callback){this.listeners.push({type,callback});}};}
  for (const match of html.matchAll(/id="([^"]+)"/g)) nodes.set(match[1], node(match[1]));
  for (const match of html.matchAll(/<input\b[^>]*id="([^"]+)"[^>]*value="([^"]*)"[^>]*>/g)) nodes.get(match[1]).value = match[2];
  const root = { appendChild(node) { node.parentNode = this; } }, logs = [], cache = {}, documentEvents = [];
  let registration, setupCalls = 0, hostReads = 0;
  const uxp = {storage:options.storage, entrypoints: { setup(value) { setupCalls++; if (setupCalls > 1) throw new Error("duplicate setup"); registration = value; } } };
  const photoshop = new Proxy({}, { get(_, key) { hostReads++; if(options.photoshop)return options.photoshop[key];throw new Error(`Forbidden host access on startup: ${String(key)}`); } });
  const document = { readyState: options.loading ? "loading" : "complete",createElement(){return node();}, getElementById(id) { if (options.loading && id === "vfx-panel") return null; return nodes.get(id) || null; }, addEventListener(type, callback) { documentEvents.push({ type, callback }); } };
  function load(id) {
    if (options.failMain && id === "main.js") throw new Error("injected main load error");
    if (cache[id]) return cache[id].exports;
    const module = { exports: {} }; cache[id] = module;
    const source = fs.readFileSync(path.join(folder, id), "utf8");
    const fn = new vm.Script(`(function(require,module,exports){${source}\n})`, { filename: id }).runInNewContext({ document, navigator: options.navigator, console: { log: (...args) => logs.push(args.join(" ")), error: (...args) => logs.push(args.join(" ")) }, setTimeout, clearTimeout, Uint8Array, Uint16Array, Uint32Array, Float64Array, Int32Array });
    fn(name => { if (name === "uxp") return uxp; if (name === "photoshop") return photoshop; const target = path.posix.normalize(path.posix.join(path.posix.dirname(id), name)); return load(target.endsWith(".js") ? target : target + ".js"); }, module, module.exports);
    return module.exports;
  }
  return { load, document, root, nodes, logs, documentEvents, get registration() { return registration; }, get setupCalls() { return setupCalls; }, get hostReads() { return hostReads; } };
}
module.exports = {harness};
