# PFP Machine

Stack picture layers — backgrounds, bodies, extras — into one-of-one
profile pictures, each with its own metadata file, ready for a mint.

It is a single web page plus one small JavaScript module. There is no
server, no build step, no account, and no tracking: your layer pictures
and your layer list never leave your computer, and the page works
offline. Fork it, host it anywhere static files live, make it yours.

## Five-minute quickstart

1. Download or clone this repo and open `index.html` in a browser
   (double-clicking works; so does any static host, e.g. GitHub Pages).
2. Click **Load the built-in example** — or, if you opened the file
   directly from disk, pick `example/example.json` as the layer list
   and the PNGs inside `example/` as the pictures.
3. Leave the settings as they are and hit **Generate**. Ten little
   robots-and-spaceships pictures appear.
4. Hit **Download the zip**. Inside: `0001.png` … `0010.png`, a
   matching `0001.json` … `0010.json` of metadata, and a
   `run-manifest.json` describing the whole run.

That is the entire workflow. Now swap in your own art.

## The layer list format

One JSON file describes your collection:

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
- **`weight` is rarity.** Optional, default 1. A weight-10 trait is
  picked about ten times as often as a weight-1 trait.
- **An empty slot** is a trait with `"file": ""` (conventionally named
  `None`): nothing is drawn for that layer, and the metadata carries
  no attribute for it.
- Layer names must be unique; trait names must be unique per layer.
- Missing or wrong-sized pictures are listed by name on the page —
  nothing is ever silently skipped.

## Runs, the 100 cap, and numbering

Each run makes **at most 100 pieces**. The pictures are built in your
browser tab, and a hundred large pictures is about what a tab can
hold comfortably — the cap is your machine's memory, not an account
limit. For a 500-piece collection, run five times and set
**Start numbering at** to 1, 101, 201, 301, 401. Files are named by
number, zero-padded: `0001.png`, `0101.png`, and so on.

Combinations never repeat inside a run. If your layer list holds
fewer unique combinations than you asked for, the machine stops when
the space runs dry and tells you plainly how many it could make.

## Seeds: same seed, same set

Type anything into the seed box — a word, a number, your dog's name —
and that seed fully determines the run: same layer list plus same
seed produces the identical set of pieces, in any browser, forever.
Leave it blank and the machine picks a random seed, then shows you
what it used. The seed is also written into `run-manifest.json`, so
every run you have ever downloaded can be reproduced exactly.

## What's in the zip

- `NNNN.png` — the composited picture.
- `NNNN.json` — its metadata, in the shape NFTexport.io made familiar
  and mint pipelines already eat: `name`, `description`, `image`,
  `attributes` (`trait_type` / `value` per layer), `properties.files`,
  `category`, `creators`, and a `compiler` field that reads
  `pfp-machine`.
- `run-manifest.json` — collection name, the seed, how many pieces
  were made and requested, the starting number, the full weights
  snapshot, and the generator version.

ZIP files are written uncompressed ("store" mode) by a small writer
in `machine.js` — PNGs barely compress, and skipping compression
libraries keeps the whole tool dependency-free. Archive timestamps
are pinned to the ZIP epoch (1980-01-01) so a reproduced run is
byte-for-byte identical, not just trait-for-trait.

## The example

`example/` is a complete toy collection — gradient skies, geometric
ships, dot-pattern sparkles — drawn from scratch by
`example/make_example.py` (needs Python + Pillow) so the repo ships
with art anyone may use. Its layer list, `example/example.json`, is a
good template for your own.

## Testing

`node test.mjs` runs the smoke test: validation, seeded generation,
metadata shape, manifest, duplicate exhaustion, and a full parse-back
of a generated ZIP with CRC checks — including the promise that two
runs with the same seed produce identical ZIP bytes. (Pixel
compositing itself is browser-canvas work, exercised by the page.)

## License

MIT — see `LICENSE`. Created by Mike Mingucci.
