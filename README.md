# PFP Machine

Stack picture layers — backgrounds, bodies, extras — into one-of-one
profile pictures, each with its own metadata file, ready for a mint.

It is a single web page plus one small JavaScript module. There is no
server, no build step, no account, and no tracking: your layer pictures
and your layer list never leave your computer, and the page works
offline. Fork it, host it anywhere static files live, make it yours.

## Demo — Circuit & Steam (a test collection)

![One Circuit & Steam card: a goggle-eyed steampunk robot with a wrench and a ray gun, in a brass gear frame over a blue circuit-board background](docs/circuit-and-steam-card.png)

![Contact sheet of all 24 Circuit & Steam pieces](docs/circuit-and-steam-contact-sheet.png)

*Circuit & Steam — 24 pieces generated end-to-end by an agent from
AI-generated layers, seed `steam-test-1`. Six layers (circuit-board
backgrounds, robot bodies, tool arms left and right, robot heads,
card borders), five traits each, 15,625 possible combinations —
art generated, chroma-keyed, placed, and rolled with no human
touching an image editor. It is a test collection, flaws and all
(a faint magenta fringe here, a tall head crowding its frame there);
the pipeline that made it is documented in
[docs/ai-art-pipeline.md](docs/ai-art-pipeline.md). The machine also
runs live at <https://terramike.github.io/pfp-machine/>.*

## Five-minute quickstart

1. Download or clone this repo and open `index.html` in a browser
   (double-clicking works; so does any static host, e.g. GitHub Pages).
2. On the **Build layers** tab, name your collection, then stack
   layers (next section). In a hurry? Switch to **Load recipe** and
   click **Load the built-in example** instead.
3. Leave the settings as they are and hit **Generate**. Little
   preview pictures appear.
4. Hit a **Download** button for each batch zip you want. Inside:
   the pictures, a metadata file for each, plus the recipe and run
   manifest (details below).

That is the entire workflow. Now swap in your own art.

## Building layers in the page

The **Build layers** tab is the front door:

- **Name the collection** (and optionally write the description that
  gets copied into every metadata file).
- **Add layers.** Layers are added back-to-front: the first layer you
  add is the background, at the back of every picture, and each new
  layer lands in front of the ones before it. The on-screen list
  shows the stack the way image editors do — **top of the list =
  front of the image** — so your last-added layer sits on top. The
  ↑ ↓ buttons re-stack any layer.
- **Fill each layer** with pictures: pick files, or pick a whole
  folder. Each picture becomes a *trait*, named after its file
  (`space_4.png` becomes the trait `space_4`). The first picture you
  add anywhere sets the canvas size; every other picture must match
  it exactly, and any that don't are named in plain language before
  anything is generated.
- **"This layer can be empty"** — tick it and some pieces will draw
  nothing from that layer (and carry no attribute for it). Handy for
  optional extras like hats or sparkles.
- **Rarity weights** live under each layer's "Rarity weights"
  section: default 1; a weight-10 trait is picked about ten times
  as often as a weight-1 trait.
- **Download the recipe** at any time: the builder writes out the
  layer list as a JSON file (the format below). Save it, share it,
  or feed it back through the **Load recipe** tab later — it
  re-creates the exact same stack.

## The layer list format (recipes)

One JSON file describes a collection:

```json
{
  "name": "Collection Name",
  "description": "Optional text copied into every metadata file.",
  "width": 1000,
  "height": 1000,
  "layers": [
    { "name": "Background", "traits": [
      { "name": "Nebula", "file": "background/nebula.png", "weight": 10 },
      { "name": "Void",   "file": "background/void.png",   "weight": 2 }
    ]},
    { "name": "Body", "traits": [
      { "name": "Red",  "file": "body/red.png" },
      { "name": "None", "file": "", "weight": 3 }
    ]},
    { "name": "Hat", "allowEmpty": true, "traits": [
      { "name": "Cap", "file": "hat/cap.png" }
    ]}
  ]
}
```

Rules, all enforced by the on-page checker before anything is made:

- **Layers stack in list order** — the first layer is the bottom.
  Every picture must be a PNG of exactly `width` × `height`.
- **`file`** is the picture's path as you pick it. Pick a folder and
  paths like `background/nebula.png` match directly; pick loose files
  and the machine matches by file name.
- **`weight` is rarity.** Optional, default 1.
- **An empty slot** is a trait with `"file": ""` (conventionally named
  `None`): nothing is drawn for that layer, and the metadata carries
  no attribute for it.
- **`allowEmpty`** (optional, per layer): the machine may also draw
  nothing from this layer, as if it had one extra empty trait of
  weight 1. Recipes written before this existed — which never mention
  it — load exactly as before.
- Layer names must be unique; trait names must be unique per layer.
- Missing or wrong-sized pictures are listed by name on the page —
  nothing is ever silently skipped.

## Runs, batches, and numbering

One run makes **up to 1000 pieces**, and downloads them the way
NFTexport.io did: **in batch zips of 100**. Nothing downloads on its
own — after a run, the page lists one button per batch
(`…-1-100.zip`, `…-101-200.zip`, …) and each zip is built when you
click it. The pictures are generated in your browser tab; batching
keeps each download a comfortable size, and a run's seed drives the
whole run as one stream, so where the batch lines fall never changes
which pieces you get.

Combinations never repeat inside a run. If your layer list holds
fewer unique combinations than you asked for, the machine stops when
the space runs dry and tells you plainly how many it could make.

## File naming (the NFTexport conventions)

Pieces are named after the collection — no zero-padding:

- Piece name: `XRPixeljet_1`
- Metadata file: `XRPixeljet_1.json` (piece name as-is)
- Picture file: `xrpixeljet_1.png` (piece name **lowercased**)
- Batch zip: `xrpixel-jets-1-100.zip` (a hyphenated slug of the
  collection name, plus the piece range it holds)

The metadata's `image` field and `properties.files` entry point at
the lowercased picture name, exactly as NFTexport wrote them.

## Seeds: same seed, same set

Type anything into the seed box — a word, a number, your dog's name —
and that seed fully determines the run: same layer list plus same
seed produces the identical set of pieces, in any browser, forever.
Leave it blank and the machine picks a random seed, then shows you
what it used. The seed is also written into every `run-manifest.json`,
so any run you have ever downloaded can be reproduced exactly.

## What's in each batch zip

Flat, no folders — the way mint pipelines expect:

- `<Collection>_<n>.png` (lowercased) — the composited pictures in
  this batch's range.
- `<Collection>_<n>.json` — each piece's metadata, in the shape
  NFTexport.io made familiar: `name`, `description`, `image`,
  `attributes` (`trait_type` / `value` per layer, in layer order),
  `properties.files`, `category`, `creators`, and a `compiler` field
  that reads `pfp-machine`.
- `recipe.json` — **the full layer recipe for the run.** This is the
  upgrade on NFTexport: any batch zip can re-create the entire
  collection — load the recipe, use the seed from the manifest, and
  the same pieces come out.
- `run-manifest.json` — collection name, the seed, how many pieces
  were made and requested, the starting number, this batch's range,
  the full weights snapshot, and the generator version.

ZIP files are written uncompressed ("store" mode) by a small writer
in `machine.js` — PNGs barely compress, and skipping compression
libraries keeps the whole tool dependency-free. Archive timestamps
are pinned to the ZIP epoch (1980-01-01) so a reproduced run is
byte-for-byte identical, not just trait-for-trait.

## For agents

This repo ships a skill: [`SKILL.md`](SKILL.md) teaches an AI agent to
run the machine for its user — the layer model, the pre-run interview,
verification, and guardrails. Two operating modes:

- **Drive the page** (supervised): open the Pages site, load a recipe,
  generate, click the batch zips down.
- **Headless twin** (full automation): `examples/headless/run.mjs` uses
  this repo's own `machine.js` for selections, metadata, and zips, with
  a small PIL compositor — output identical in shape to the page's.

Making the layer art with an image model instead? Read [docs/ai-art-pipeline.md](docs/ai-art-pipeline.md) first — models can't emit transparency, and the chroma-key + placement lessons there are the difference between a stack that assembles and one that floats.

```bash
node examples/headless/run.mjs <recipe.json> <layersDir> <outDir> <total> [seed] [offset]
```

## The example

`example/` is a complete toy collection — gradient skies, geometric
ships, dot-pattern sparkles — drawn from scratch by
`example/make_example.py` (needs Python + Pillow) so the repo ships
with art anyone may use. Its layer list, `example/example.json`, is a
good template for your own.

## Testing

`node test.mjs` runs the smoke test: validation, seeded generation,
NFTexport metadata shape and file naming, batch planning and batch
zip contents, the recipe builder round-trip, `allowEmpty` layers,
duplicate exhaustion, and a full parse-back of generated ZIPs with
CRC checks — including the promises that two runs with the same seed
produce identical ZIP bytes, and that a 250-piece run split into
three batches selects exactly the same combinations as one unbatched
run. (Pixel compositing itself is browser-canvas work, exercised by
the page.)

## License

MIT — see `LICENSE`. Created by Mike Mingucci.
