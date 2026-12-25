// machine.js — pfp-machine core logic.
//
// Pure functions only: no DOM, no network, no dependencies. The same
// module runs in the browser page (index.html) and in the Node smoke
// test (test.mjs), so what the test proves is what the page does.
//
// Layer JSON format v1:
//   {
//     "name": "Collection Name",
//     "description": "optional text copied into every metadata file",
//     "width": 1000, "height": 1000,
//     "layers": [
//       { "name": "Background", "traits": [
//         { "name": "Nebula", "file": "background/nebula.png", "weight": 10 },
//         { "name": "None",   "file": "",                      "weight": 3 }
//       ]}
//     ]
//   }
// Layers stack in array order (first = bottom). `weight` is optional
// (default 1). A trait with an empty `file` is an empty slot: nothing
// is drawn for that layer, and no attribute is emitted for it.
//
// v2 adds two things, both optional, both backwards compatible:
//   * a layer may carry "allowEmpty": true — the machine may draw
//     nothing from that layer (an implicit empty pick of weight 1;
//     no attribute is emitted), on top of the layer's real traits.
//   * runs may ask for up to MAX_TOTAL pieces; they download in
//     batches of MAX_PER_RUN, NFTexport-style, one zip per batch.

export const COMPILER = "pfp-machine";
export const VERSION = "2.0.0";
export const MAX_PER_RUN = 100; // pieces per batch zip
export const MAX_TOTAL = 1000; // pieces per run, across all batches

// ---------------------------------------------------------------------------
// Seeds and the PRNG
// ---------------------------------------------------------------------------

// FNV-1a 32-bit string hash — turns a text seed into a uint32.
export function hashSeedString(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// Accepts a number or a string seed. Plain integers are used as-is;
// any other string is hashed. Returns null for "no seed given".
export function toSeedUint32(seed) {
  if (typeof seed === "number" && Number.isFinite(seed)) return seed >>> 0;
  if (typeof seed === "string" && seed.trim() !== "") {
    const t = seed.trim();
    if (/^\d+$/.test(t)) return Number(t) >>> 0;
    return hashSeedString(t);
  }
  return null;
}

// mulberry32: tiny, fast, deterministic PRNG. Same seed -> same stream,
// in every browser and every Node version.
export function mulberry32(seedUint32) {
  let a = seedUint32 >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Weighted picking and run generation
// ---------------------------------------------------------------------------

export function traitWeight(trait) {
  const w = trait ? trait.weight : undefined;
  return typeof w === "number" && Number.isFinite(w) && w > 0 ? w : 1;
}

export function pickWeightedIndex(rng, traits) {
  let total = 0;
  for (const t of traits) total += traitWeight(t);
  let r = rng() * total;
  for (let i = 0; i < traits.length; i++) {
    r -= traitWeight(traits[i]);
    if (r < 0) return i;
  }
  return traits.length - 1;
}

// The pick options for one layer: its real traits, plus — when the
// layer allows empty — one implicit empty pick (weight 1) that draws
// nothing and emits no attribute.
const EMPTY_PICK = { name: "None", file: "", weight: 1 };
export function effectiveTraits(layer) {
  const traits = layer && Array.isArray(layer.traits) ? layer.traits : [];
  return layer && layer.allowEmpty ? [...traits, EMPTY_PICK] : traits;
}

// Total number of distinct trait combinations the config can produce.
export function combinationSpace(config) {
  return config.layers.reduce((acc, layer) => acc * Math.max(1, effectiveTraits(layer).length), 1);
}

// Generate up to `count` unique trait combinations (count is clamped
// to MAX_TOTAL). One seeded PRNG stream drives the whole run and
// duplicates are rejected across the whole run, so splitting a run
// into batch zips afterwards never changes which pieces exist.
// options: { count, offset = 1, seed = null, maxAttemptsPerPiece = 250 }
// Returns { seed, requested, offset, pieces, exhausted, combinationSpace }.
// Each piece is { number, picks: [{ layer, trait, file }] }.
// If the combination space runs dry before `count` pieces are made,
// `exhausted` is true and `pieces` holds what could be made — the
// caller must say so plainly rather than pretend the run completed.
export function generateRun(config, options = {}) {
  const count = Math.max(0, Math.min(MAX_TOTAL, Math.floor(options.count ?? 0)));
  const offset = Math.max(0, Math.floor(options.offset ?? 1));
  const maxAttempts = Math.max(1, Math.floor(options.maxAttemptsPerPiece ?? 250));
  let seed = toSeedUint32(options.seed);
  if (seed === null) seed = (Math.random() * 0x100000000) >>> 0;
  const rng = mulberry32(seed);
  const seen = new Set();
  const pieces = [];
  let exhausted = false;

  for (let i = 0; i < count; i++) {
    let picks = null;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const candidate = config.layers.map((layer) => {
        const options = effectiveTraits(layer);
        if (options.length === 0) {
          return { layer: layer.name, trait: "None", file: "" };
        }
        const trait = options[pickWeightedIndex(rng, options)];
        return { layer: layer.name, trait: trait.name, file: trait.file || "" };
      });
      const key = candidate.map((p) => p.layer + "=" + p.trait).join("|");
      if (!seen.has(key)) {
        seen.add(key);
        picks = candidate;
        break;
      }
    }
    if (!picks) {
      exhausted = true;
      break;
    }
    pieces.push({ number: offset + i, picks });
  }

  return { seed, requested: count, offset, pieces, exhausted, combinationSpace: combinationSpace(config) };
}

// ---------------------------------------------------------------------------
// Piece naming — the NFTexport.io conventions
// ---------------------------------------------------------------------------

// "XRPixeljet_1" — collection name, underscore, piece number.
export function pieceName(config, number) {
  return `${config.name}_${number}`;
}

// "xrpixeljet_1.png" — the piece name lowercased, plus ".png".
// (Lowercased literally: a space in the collection name stays a space.)
export function pieceImageName(config, number) {
  return pieceName(config, number).toLowerCase() + ".png";
}

// "XRPixeljet_1.json" — the piece name as-is, plus ".json".
export function pieceMetaName(config, number) {
  return pieceName(config, number) + ".json";
}

// For ZIP filenames only: lowercase, every run of non-alphanumerics
// becomes one hyphen, no leading/trailing hyphens.
export function slugify(text) {
  const slug = String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "pfp";
}

// ---------------------------------------------------------------------------
// Batches — runs download in zips of MAX_PER_RUN pieces
// ---------------------------------------------------------------------------

// Split a run of `total` pieces (numbered from `offset`) into batch
// ranges of `size` pieces. planBatches(250) ->
// [{start:1,end:100},{start:101,end:200},{start:201,end:250}]
export function planBatches(total, size = MAX_PER_RUN, offset = 1) {
  const t = Math.max(0, Math.floor(total) || 0);
  const s = Math.max(1, Math.floor(size) || MAX_PER_RUN);
  const first = Math.max(0, Math.floor(offset) || 0);
  const batches = [];
  for (let start = first; start < first + t; start += s) {
    batches.push({ start, end: Math.min(first + t - 1, start + s - 1) });
  }
  return batches;
}

// "xrpixel-jets-101-200.zip"
export function batchZipName(config, batch) {
  return `${slugify(config.name)}-${batch.start}-${batch.end}.zip`;
}

// ---------------------------------------------------------------------------
// Recipes — turn builder state into the loader's layer JSON
// ---------------------------------------------------------------------------

// The page's layer builder keeps its own working state (it may carry
// image bytes, UI ids, and other extras). buildRecipe distils it into
// a clean layer-list JSON — the exact format validateConfig and the
// Load-recipe tab eat — so a built recipe can be downloaded, saved,
// and re-loaded later. Per-layer `allowEmpty` is carried through;
// extra fields on traits (bytes, ids) are dropped, and every trait
// gets an explicit numeric weight.
export function buildRecipe(state) {
  const clean = { name: "", description: "", width: 0, height: 0, layers: [] };
  if (!state || typeof state !== "object") return clean;
  clean.name = typeof state.name === "string" ? state.name : "";
  clean.description = typeof state.description === "string" ? state.description : "";
  clean.width = state.width || 0;
  clean.height = state.height || 0;
  clean.layers = (Array.isArray(state.layers) ? state.layers : []).map((layer) => {
    const out = { name: layer && typeof layer.name === "string" ? layer.name : "" };
    if (layer && layer.allowEmpty) out.allowEmpty = true;
    out.traits = (layer && Array.isArray(layer.traits) ? layer.traits : []).map((t) => ({
      name: t && typeof t.name === "string" ? t.name : "",
      file: t && typeof t.file === "string" ? t.file : "",
      weight: traitWeight(t),
    }));
    return out;
  });
  return clean;
}

// ---------------------------------------------------------------------------
// Metadata (NFTexport.io shape) and the run manifest
// ---------------------------------------------------------------------------

// One piece's metadata, in the shape NFTexport.io writes and mint
// pipelines already eat: name, description, image, attributes,
// properties.files, category, creators, compiler.
export function buildMetadata(config, piece) {
  const image = pieceImageName(config, piece.number);
  const attributes = [];
  for (const pick of piece.picks) {
    if (!pick.file) continue; // empty slot: nothing drawn, no attribute
    attributes.push({ trait_type: pick.layer, value: pick.trait });
  }
  return {
    name: pieceName(config, piece.number),
    description: config.description || "",
    external_url: "",
    image,
    attributes,
    properties: {
      files: [{ uri: image, type: "image/png" }],
      category: "image",
      creators: [],
    },
    compiler: COMPILER,
  };
}

// run-manifest.json: everything needed to reproduce the run —
// collection, seed, counts, and a snapshot of the weights used.
// When `batch` ({start, end}) is given, the manifest is scoped to
// that batch: `count` counts only the batch's pieces and a `batch`
// field names the range this zip covers.
export function buildManifest(config, run, batch = null) {
  const inRange = batch
    ? run.pieces.filter((p) => p.number >= batch.start && p.number <= batch.end)
    : run.pieces;
  const manifest = {
    collection: config.name,
    generator: COMPILER,
    version: VERSION,
    seed: run.seed,
    count: inRange.length,
    requested: run.requested,
    offset: run.offset,
    exhausted: run.exhausted,
    combinationSpace: run.combinationSpace,
    width: config.width,
    height: config.height,
    weights: config.layers.map((layer) => ({
      layer: layer.name,
      allowEmpty: !!layer.allowEmpty,
      traits: (layer.traits || []).map((t) => ({
        name: t.name,
        file: t.file || "",
        weight: traitWeight(t),
      })),
    })),
  };
  if (batch) manifest.batch = { start: batch.start, end: batch.end };
  return manifest;
}

function imageBytesFor(imageBytes, piece) {
  return typeof imageBytes === "function" ? imageBytes(piece) : imageBytes.get(piece.number);
}

// Build the zip entry list for a whole run. `imageBytes` supplies
// each piece's composited PNG: either a Map keyed by piece number or
// a function (piece) => Uint8Array. Entry order is fixed: for each
// piece its PNG then its metadata JSON, manifest last.
export function buildRunEntries(config, run, imageBytes) {
  const enc = new TextEncoder();
  const entries = [];
  for (const piece of run.pieces) {
    entries.push({ name: pieceImageName(config, piece.number), data: imageBytesFor(imageBytes, piece) });
    entries.push({
      name: pieceMetaName(config, piece.number),
      data: enc.encode(JSON.stringify(buildMetadata(config, piece), null, 2)),
    });
  }
  entries.push({
    name: "run-manifest.json",
    data: enc.encode(JSON.stringify(buildManifest(config, run), null, 2)),
  });
  return entries;
}

// Build the zip entry list for ONE batch of a run: the batch's PNGs
// and metadata JSONs (flat, NFTexport-style), then recipe.json — the
// full layer recipe, so the batch can be re-created on its own — and
// a batch-scoped run-manifest.json.
export function buildBatchEntries(config, run, batch, imageBytes) {
  const enc = new TextEncoder();
  const pieces = run.pieces.filter((p) => p.number >= batch.start && p.number <= batch.end);
  const entries = [];
  for (const piece of pieces) {
    entries.push({ name: pieceImageName(config, piece.number), data: imageBytesFor(imageBytes, piece) });
    entries.push({
      name: pieceMetaName(config, piece.number),
      data: enc.encode(JSON.stringify(buildMetadata(config, piece), null, 2)),
    });
  }
  entries.push({
    name: "recipe.json",
    data: enc.encode(JSON.stringify(buildRecipe(config), null, 2)),
  });
  entries.push({
    name: "run-manifest.json",
    data: enc.encode(JSON.stringify(buildManifest(config, run, batch), null, 2)),
  });
  return entries;
}

// ---------------------------------------------------------------------------
// CRC32 and a store-mode (no compression) ZIP writer
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

// ZIP with stored (uncompressed) entries. PNGs barely compress, so
// store mode loses almost nothing and needs no compression library.
// The DOS timestamp is pinned to 1980-01-01 (the zip epoch) so the
// same inputs always produce byte-identical archives — that is what
// makes "same seed, same zip" a testable promise.
export function createZip(entries) {
  const enc = new TextEncoder();
  const DOS_TIME = 0;
  const DOS_DATE = 0x21; // 1980-01-01
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const data = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data);
    const crc = crc32(data);

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); // local file header signature
    local.setUint16(4, 20, true); // version needed to extract
    local.setUint16(6, 0x0800, true); // flag: UTF-8 names
    local.setUint16(8, 0, true); // method 0 = stored
    local.setUint16(10, DOS_TIME, true);
    local.setUint16(12, DOS_DATE, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true); // compressed size
    local.setUint32(22, data.length, true); // uncompressed size
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true); // extra field length
    chunks.push(new Uint8Array(local.buffer), nameBytes, data);

    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); // central directory signature
    cen.setUint16(4, 20, true); // version made by
    cen.setUint16(6, 20, true); // version needed to extract
    cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, 0, true);
    cen.setUint16(12, DOS_TIME, true);
    cen.setUint16(14, DOS_DATE, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, data.length, true);
    cen.setUint32(24, data.length, true);
    cen.setUint16(28, nameBytes.length, true);
    cen.setUint32(42, offset, true); // local header offset
    central.push({ header: new Uint8Array(cen.buffer), nameBytes });

    offset += 30 + nameBytes.length + data.length;
  }

  const centralStart = offset;
  let centralSize = 0;
  for (const c of central) {
    chunks.push(c.header, c.nameBytes);
    centralSize += 46 + c.nameBytes.length;
  }

  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); // end of central directory
  end.setUint16(8, entries.length, true); // entries on this disk
  end.setUint16(10, entries.length, true); // entries total
  end.setUint32(12, centralSize, true);
  end.setUint32(16, centralStart, true);
  end.setUint16(20, 0, true); // comment length
  chunks.push(new Uint8Array(end.buffer));

  let total = 0;
  for (const ch of chunks) total += ch.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const ch of chunks) {
    out.set(ch, at);
    at += ch.length;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

// Structural problems with the layer JSON itself, as plain strings.
// A layer may optionally carry "allowEmpty": true (v2) — it is
// accepted here and needs no trait of its own; v1 recipes, which
// never heard of it, load exactly as before.
export function validateConfig(config) {
  const problems = [];
  if (!config || typeof config !== "object") return ["The layer JSON is not an object."];
  if (!config.name) problems.push("The JSON has no collection \"name\".");
  if (!Number.isInteger(config.width) || config.width <= 0) problems.push("\"width\" must be a positive whole number.");
  if (!Number.isInteger(config.height) || config.height <= 0) problems.push("\"height\" must be a positive whole number.");
  if (!Array.isArray(config.layers) || config.layers.length === 0) {
    problems.push("\"layers\" must be a non-empty list.");
    return problems;
  }
  const layerNames = new Set();
  config.layers.forEach((layer, li) => {
    const label = layer && layer.name ? `Layer "${layer.name}"` : `Layer ${li + 1}`;
    if (!layer || !layer.name) problems.push(`Layer ${li + 1} has no name.`);
    else if (layerNames.has(layer.name)) problems.push(`Two layers are named "${layer.name}" — layer names must be unique.`);
    else layerNames.add(layer.name);
    if (!layer || !Array.isArray(layer.traits) || layer.traits.length === 0) {
      problems.push(`${label} has no traits. Add at least one trait (a "None" trait with an empty file counts).`);
      return;
    }
    const traitNames = new Set();
    layer.traits.forEach((trait, ti) => {
      if (!trait || !trait.name) problems.push(`${label}, trait ${ti + 1} has no name.`);
      else if (traitNames.has(trait.name)) problems.push(`${label} has two traits named "${trait.name}" — trait names must be unique within a layer.`);
      else traitNames.add(trait.name);
      if (trait && trait.weight !== undefined && traitWeight(trait) !== trait.weight) {
        problems.push(`${label}, trait "${trait.name}" has a weight that is not a positive number — it will be treated as 1.`);
      }
    });
  });
  return problems;
}

// Find the user-supplied file key that a trait's `file` refers to.
// Matches, in order: the exact path, any key ending in "/<file>",
// then any key with the same file name. Returns null when absent.
export function resolveFileKey(traitFile, availableKeys) {
  if (!traitFile) return null;
  const wanted = traitFile.replace(/\\/g, "/");
  for (const key of availableKeys) if (key === wanted) return key;
  for (const key of availableKeys) if (key.endsWith("/" + wanted)) return key;
  const base = wanted.split("/").pop();
  for (const key of availableKeys) if (key.split("/").pop() === base) return key;
  return null;
}

// Which referenced files are missing, and where each found file lives.
// `availableKeys` are the names of the files the user picked (their
// paths as the browser reports them). Empty-file traits are skipped.
export function checkFiles(config, availableKeys) {
  const missing = [];
  const resolved = new Map(); // trait file -> matched key
  for (const layer of config.layers || []) {
    for (const trait of layer.traits || []) {
      const file = trait.file || "";
      if (!file) continue;
      const key = resolveFileKey(file, availableKeys);
      if (key === null) missing.push({ layer: layer.name, trait: trait.name, file });
      else resolved.set(file, key);
    }
  }
  return { missing, resolved };
}

// Width/height of a PNG from its header bytes, or null if the bytes
// are not a PNG. Used to check every layer image against the size
// the JSON declares — before anything is generated.
export function pngSize(bytes) {
  if (!bytes || bytes.length < 24) return null;
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) if (bytes[i] !== sig[i]) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: dv.getUint32(16), height: dv.getUint32(20) };
}
