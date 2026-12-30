"use strict";

async function copyUnrealMaterial(storage, getClipboard, stage) {
  stage("read-material-resource");
  let text;
  try {
    const folder = await storage.localFileSystem.getPluginFolder();
    const resources = await folder.getEntry("resources");
    const material = await resources.getEntry("unreal-flow-material.t3d");
    text = await material.read({ format: storage.formats.utf8 });
    if (typeof text !== "string" || !text.startsWith("Begin Object ") || !text.endsWith("End Object\n")) {
      throw new Error("Invalid T3D resource");
    }
  } catch {
    throw new Error("Copy failed: the bundled graph\ncould not be read.");
  }

  stage("write-clipboard");
  try {
    await getClipboard().writeText(text);
  } catch {
    throw new Error("Copy failed: clipboard blocked.\nClick the button again.");
  }
}

module.exports = { copyUnrealMaterial };
