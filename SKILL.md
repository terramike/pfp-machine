---
name: pfp-machine
description: Generate layered PFP / avatar collections (NFTexport-style) with the PFP Machine — stack PNG layers, roll weighted random combinations, and download NFTexport-shaped metadata + images in batch zips of 100. Use when the user wants to create a generative avatar/NFT collection from layer art, re-roll an existing recipe, or reproduce a past run from its seed. Two operating modes: drive the web page (supervised) or run the headless twin (full automation).
---

# PFP Machine — agent playbook

The PFP Machine builds generative avatar collections the way NFTexport.io
did: a stack of transparent PNG layers, one trait drawn per layer, every
combination unique, metadata emitted in the NFTexport shape. It is
zero-dependency and fully client-side — layer art never leaves the user's
machine in either mode.

- **Page:** https://terramike.github.io/pfp-machine/
- **Repo:** https://github.com/terramike/pfp-machine
- **Core logic:** `machine.js` in the repo — the page and the headless
  runner share it, so both modes produce identical output for the same
  recipe + seed.

## The model (get this right before touching anything)

- A **layer** is one slot in the stack (Background, Character, Hat, …).
  Layers stack in **add order: first layer = back, last layer = front**.
  On the page, the list displays front at the top.
- A **trait** is one PNG inside a layer. Trait names come from filenames
  (`space_4.png` → `space_4`). Every trait PNG in a collection must be
  the **same width × height** — the canvas is set by the first image.
- A layer may be **allow-empty** (a piece can draw nothing from it, and
  then carries no attribute for that layer), and traits may carry
  **weights** (default 1) for rarity.
- A **run** rolls up to 1,000 pieces from one seeded random stream:
  no duplicate combinations, and the same seed always reproduces the
  same collection. Output arrives as **batch zips of 100 pieces**
  (`<collection-slug>-1-100.zip`, `-101-200.zip`, …), each flat zip
  holding PNGs + metadata JSONs + `recipe.json` + `run-manifest.json`.
- Piece files follow NFTexport conventions: metadata `XRPixeljet_3.json`,
  image `xrpixeljet_3.png` (piece name lowercased). Metadata shape:
  `{name, description, external_url: "", image, attributes: [{trait_type, value}], properties: {files, category: "image", creators: []}, compiler: "pfp-machine"}`.

## Recipe format (the interchange file)

```json
{
  "name": "XRPixel Jets II",
  "description": "Copied into every metadata file.",
  "width": 600,
  "height": 600,
  "layers": [
    { "name": "Background", "traits": [{ "name": "space_4", "file": "background/space_4.png", "weight": 1 }] },
    { "name": "Hat", "allowEmpty": true, "traits": [{ "name": "cap", "file": "hat/cap.png" }] }
  ]
}
```

Trait `file` paths are relative to the layer-art root folder. A trait
with `"file": ""` is an explicit empty slot. The page's builder exports
this format ("Download this layer list as a recipe"), the Load-recipe
tab consumes it, and every batch zip carries it as `recipe.json` — so
any past run can be re-created exactly.

## If the layer art is AI-generated

Image models cannot emit transparency, consistent scale, or exact
placement — so generated art needs a prep pipeline before it can
stack. Full guide: `docs/ai-art-pipeline.md` in the repo. The three
lessons, one line each:

- **Key against a sample, not a hex code:** generate parts on flat
  magenta and chroma-key, but sample each image's own background
  color (corners for parts, center for frames) — the model's magenta
  is a different pink every time, and a fixed FF00FF key silently
  leaves some images fully opaque.
- **Measure the strong-alpha box:** place parts by their
  alpha > 128 bounding box, with an alpha floor (~40) zeroed —
  faint key residue stretches the naive box and floats parts off
  their anchors.
- **Normalize per layer:** generated parts arrive at inconsistent
  scales and positions, so scale and anchor each layer by rule
  (edge, bottom, or a measured overlap — e.g. seat heads into the
  body layer's socket band), then eyeball one test composite before
  rolling the run.

## Before a run — the interview

Settle these with the user first; do not guess the creative calls:

1. **Collection name and description** (the description lands in every
   metadata file verbatim).
2. **Layer stack, back to front**, and which folders hold each layer's
   art. Confirm the stack order out loud — it is the one thing that is
   painful to fix after a mint.
3. **Total pieces** and **seed** (a fixed seed = a reproducible,
   auditable roll; no seed = the machine picks one and records it).
4. **Allow-empty layers** and any **rarity weights**; default is every
   layer always draws, all weights 1.
5. **Combination space check:** multiply the per-layer option counts
   (allow-empty adds one). If the space is smaller than the requested
   total, say so before running — the machine reports exhaustion
   honestly rather than duplicating.

## Mode A — drive the page (supervised)

Best when the user wants to watch, or the run is small.

1. Open https://terramike.github.io/pfp-machine/ in the browser.
2. Prefer the **Load recipe** tab: author the recipe JSON yourself from
   the layer folders (inventory them first — names, counts, sizes),
   load it plus the trait files, and let the page validate. Use the
   **Build layers** tab only when the user wants to stack by hand.
3. Set total + seed, Generate, wait for the run to finish, then click
   each batch zip's download button (the page never auto-downloads).
4. File inputs are the fragile step for browser automation: if your
   harness cannot set file/folder inputs reliably, switch to Mode B
   instead of fighting the picker.

## Mode B — headless twin (full automation)

Best for big runs and hands-off operation. Reference implementation in
the repo at `examples/headless/` (`run.mjs` + `composite.py`); it uses
`machine.js` for selections, metadata, and zips, and PIL for
compositing, so output matches the page byte-for-byte in structure.

```bash
node examples/headless/run.mjs <recipe.json> <layersDir> <outDir> <total> [seed] [offset]
```

Requires node ≥ 18 and python3 + Pillow. The runner validates the
recipe, checks every trait file exists and matches the canvas size,
rolls the run, composites each piece back-to-front, and writes the
batch zips to `<outDir>`, printing the seed actually used.

## Verify before you report

- Each batch zip lists: N PNGs + N metadata JSONs + `recipe.json` +
  `run-manifest.json`, flat, N = batch size (last batch may be short).
- Open one metadata file: attributes match the manifest's picks for
  that piece, `image` is the lowercased piece name, counts add up
  across batches to the run total.
- Report back: collection, seed, pieces generated (and any exhaustion),
  and the zip filenames. Show the user a piece or two.

## Guardrails

- **Generation is not minting.** Never mint, list, publish, or upload
  the collection or its art anywhere without the user's explicit word
  for that step.
- **The layer art is the user's work.** Do not copy it into this repo,
  another repo, or any public surface. (The repo's bundled example art
  is synthetic on purpose.)
- Keep the seed and recipe with the output — a run nobody can reproduce
  is a run nobody can audit.
- If sizes mismatch or files are missing, stop and name them plainly;
  never silently skip a trait.
