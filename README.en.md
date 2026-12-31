[한국어](README.md) | **English**

# FX Texture Tool — Photoshop plugin

## Overview

**The tedious steps behind every effect texture, packed into one click.**

You just draw. The panel blends dissolve maps, converts flowmaps and lays out sequence sheets, right inside Photoshop.

<img src="docs/images/home.png" alt="FX Texture Tool home screen" width="310">

## Install

1. Download [FX-Texture-Tool-1.0.23.ccx](release/FX-Texture-Tool-1.0.23.ccx?raw=true) and double-click it.
2. When Creative Cloud desktop opens, click **Install**, then **OK**.
3. In Photoshop, open **FX Texture Tool** from the **Plugins** menu.

<img src="docs/images/install-en.png" alt="Install steps: double-click the file, Install, OK, then open FX Texture Tool from the Plugins menu" width="340">

## Supported versions

Photoshop 26.0 or later is required.

## How to use

Click a card on the home screen to start. Documents must be RGB, 8 or 16 bits per channel.

### Dissolve Texture

<img src="docs/images/dissolve-demo.gif" alt="Painting layers, blending them with SDF, then dissolving" width="100%">

<img src="docs/images/dissolve-panel.png" alt="Dissolve screen" width="250">

1. Paint the full shape in white on the bottom layer. Duplicate it, erase a little, and repeat upward; 4–8 layers usually work best. Each upper shape must fit inside the shape below it. If a layer is empty, nothing is created and the panel names the layer.
2. Check the layer list. Every selectable layer is checked; `Select All` toggles them. Background, hidden and locked layers cannot be selected. Up to 32 layers.
3. Optionally press `Distribute Opacity` to spread opacity evenly from bottom to top.
4. Press `Create Dissolve Texture`. The result is added at the top of the document; save the file from Photoshop yourself.

The list follows layers as you add or delete them, and `Refresh` reads them again. Layers with masks, clipping, effects or blend modes are not supported. `Advanced Dissolve Options` in the panel menu holds the silhouette source, timing, blank layers and onion skin.

### Flowmap

<img src="docs/images/flowmap-demo.gif" alt="Liquifying UVs into a flowmap, then a texture flowing along it" width="100%">

1. With a document of the size you want open, click the `Flowmap` card.
2. A separate document filled with UVs is created and Liquify opens. The first run adds a `FlowMap` set to the Actions panel.
3. Smudge the flow and press **OK**. The `FinalFlowmap` layer in the new document is the result. Your original document is not changed, and nothing is saved automatically.

### Frame Sequence

<img src="docs/images/sequence-demo.gif" alt="Drawing frames, making a 3x3 sheet, then playing it" width="100%">

<img src="docs/images/sequence-panel.png" alt="Frame Sequence screen" width="250">

1. Click the `Frame Sequence` card. Without an animation it creates four frames (`Frame 01`–`04`) and opens the Timeline. Video timeline documents are left as they are.
2. Draw on each frame. For more, select one frame in the Timeline and press `Add Next Frame`.
3. Press `Create Frame Sheet` to add a square grid sheet layer. Empty cells are black.

### Copy Unreal Material

Copies flowmap material nodes to the clipboard. Paste them into an Unreal material graph. The texture slots arrive empty: assign textures to `FlowMap` and `MainTexture`, then connect the outputs.

## Credits

The Flowmap feature uses Epic Games' FlowMap Photoshop action (`plugin/resources/FlowMap.atn`, also included in the installer). Source: Epic Games' article [Photoshop Generated Flow Maps](https://www.unrealengine.com/blog/photoshop-generated-flow-maps). The rights to that file belong to Epic Games. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Development

Run the tests with `node --test tests/*.test.js` on Node.js 20 or later.

The animations are illustrations of each feature, and the panel pictures and the install guide are real screen captures (Korean Photoshop UI).
