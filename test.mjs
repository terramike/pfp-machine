// test.mjs — pfp-machine smoke test. Run:  node test.mjs
//
// Covers the pure-logic pipeline end to end: config validation, file
// checking, PNG size checks, seeded generation, duplicate rejection,
// NFTexport-shaped metadata and file naming, batches and batch zips,
// the recipe builder round-trip, allowEmpty layers, the run manifest,
// and the ZIP writer (including a full parse-back of the archive it
// writes).
//
// One honest boundary: compositing pixels is browser-canvas work and
// is exercised by index.html, not here. For the ZIP entries, each
// piece's PNG payload is the real bytes of that piece's Background
// trait file read from disk — a deterministic stand-in that lets this
// test prove the archive format and the seed-reproducibility promise
// ("same seed -> identical zip bytes") without a canvas.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  VERSION, MAX_PER_RUN, MAX_TOTAL, validateConfig, checkFiles, resolveFileKey, pngSize,
  generateRun, buildMetadata, buildManifest, buildRunEntries, buildBatchEntries,
  buildRecipe, createZip, crc32,
  pieceName, pieceImageName, pieceMetaName, slugify, planBatches, batchZipName,
  combinationSpace,
} from "./machine.js";

const here = dirname(fileURLToPath(import.meta.url));
const exampleDir = join(here, "example");
let failures = 0;
function check(label, cond) {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
}

// --- Load the example config and its PNGs from disk -------------------------
const config = JSON.parse(readFileSync(join(exampleDir, "example.json"), "utf8"));

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (name.toLowerCase().endsWith(".png")) out.push(relative(exampleDir, p).replace(/\\/g, "/"));
  }
  return out.sort();
}
const keys = walk(exampleDir);
const bytesByKey = new Map(keys.map((k) => [k, new Uint8Array(readFileSync(join(exampleDir, k)))]));

// --- Validation --------------------------------------------------------------
check("example config passes structural validation", validateConfig(config).length === 0);

const report = checkFiles(config, keys);
check("no referenced files are missing", report.missing.length === 0);
check("empty-file trait (Sparkle / None) is not reported missing",
  !report.missing.some((m) => m.trait === "None"));

let sizesOk = true;
for (const key of report.resolved.values()) {
  const s = pngSize(bytesByKey.get(key));
  if (!s || s.width !== config.width || s.height !== config.height) sizesOk = false;
}
check(`every example PNG is ${config.width}x${config.height}`, sizesOk);
check("pngSize rejects non-PNG bytes", pngSize(new TextEncoder().encode("not a png at all......")) === null);

// --- Seeded generation ---------------------------------------------------------
const runOpts = { count: 12, offset: 1, seed: "smoke-test-seed" };
const run1 = generateRun(config, runOpts);
check("run makes the requested 12 pieces", run1.pieces.length === 12);
check("run is not exhausted (space is 27)", run1.exhausted === false && run1.combinationSpace === 27);
const comboKeys = run1.pieces.map((p) => p.picks.map((x) => x.layer + "=" + x.trait).join("|"));
check("all 12 combinations are unique", new Set(comboKeys).size === 12);
check("piece numbers run 1..12 from offset 1",
  run1.pieces[0].number === 1 && run1.pieces[11].number === 12);

const run2 = generateRun(config, runOpts);
check("same seed reproduces identical trait selections",
  JSON.stringify(run1.pieces) === JSON.stringify(run2.pieces) && run1.seed === run2.seed);

const runOffset = generateRun(config, { count: 2, offset: 101, seed: 7 });
check("offset run numbers pieces 101, 102",
  runOffset.pieces.map((p) => p.number).join(",") === "101,102");

// v2: the old per-run clamp is now the run total; MAX_PER_RUN is the batch size.
const runClamp = generateRun(config, { count: 5000, seed: 1 });
check(`count is clamped to MAX_TOTAL (${MAX_TOTAL})`, runClamp.requested === MAX_TOTAL);
check(`MAX_PER_RUN is the batch size (${MAX_PER_RUN})`, MAX_PER_RUN === 100);
check("a max-size run plans into MAX_TOTAL / MAX_PER_RUN batches",
  planBatches(MAX_TOTAL).length === MAX_TOTAL / MAX_PER_RUN);

// --- NFTexport file naming -------------------------------------------------------
check("piece name is <collection>_<n>, case preserved, no padding",
  pieceName(config, 1) === "Example Bots_1" && pieceName(config, 100) === "Example Bots_100");
check("image name is the piece name lowercased + .png (space stays a space)",
  pieceImageName(config, 1) === "example bots_1.png");
check("metadata name is the piece name as-is + .json",
  pieceMetaName(config, 1) === "Example Bots_1.json");
check("slugify is for zip names only: lowercase, non-alphanumerics -> hyphens",
  slugify("Example Bots") === "example-bots" && slugify("XRPixel Jets!") === "xrpixel-jets" &&
  slugify("  ") === "pfp");

// --- Metadata shape --------------------------------------------------------------
const meta = buildMetadata(config, run1.pieces[0]);
check("metadata carries the NFTexport shape",
  meta.name === `${config.name}_1` && meta.external_url === "" &&
  typeof meta.description === "string" &&
  meta.image === pieceImageName(config, 1) &&
  Array.isArray(meta.attributes) &&
  meta.properties.files.length === 1 &&
  meta.properties.files[0].uri === meta.image &&
  meta.properties.files[0].type === "image/png" &&
  meta.properties.category === "image" &&
  Array.isArray(meta.properties.creators) &&
  meta.compiler === "pfp-machine");
check("metadata image is the lowercased piece name, metadata name keeps the case",
  meta.image === "example bots_1.png" && meta.name === "Example Bots_1");
check("metadata attributes cover exactly the non-empty picks",
  meta.attributes.length === run1.pieces[0].picks.filter((p) => p.file).length &&
  meta.attributes.every((a) => a.trait_type && a.value));

const noneMeta = buildMetadata(config, {
  number: 7,
  picks: [
    { layer: "Background", trait: "Dawn", file: "background/dawn.png" },
    { layer: "Sparkle", trait: "None", file: "" },
  ],
});
check("empty-slot pick emits no attribute",
  noneMeta.attributes.length === 1 && noneMeta.attributes[0].trait_type === "Background");

// --- Manifest ----------------------------------------------------------------------
const manifest = buildManifest(config, run1);
check("manifest records collection, seed, counts, weights, version",
  manifest.collection === config.name &&
  manifest.seed === run1.seed &&
  manifest.count === 12 &&
  manifest.offset === 1 &&
  manifest.version === VERSION &&
  manifest.weights.length === config.layers.length &&
  manifest.weights[0].traits[0].weight === 5);

// --- ZIP: build, reproducibility, parse-back -----------------------------------------
function standInImageBytes(piece) {
  const bg = piece.picks.find((p) => p.layer === "Background");
  return bytesByKey.get(resolveFileKey(bg.file, keys));
}
const zip1 = createZip(buildRunEntries(config, run1, standInImageBytes));
const zip2 = createZip(buildRunEntries(config, run2, standInImageBytes));
check("two runs with the same seed produce identical zip bytes",
  zip1.length === zip2.length && zip1.every((b, i) => b === zip2[i]));

// Parse the archive back: EOCD -> central directory -> stored data.
function parseZip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("no EOCD");
  const count = dv.getUint16(eocd + 10, true);
  let at = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const entries = [];
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(at, true) !== 0x02014b50) throw new Error("bad central header");
    const crc = dv.getUint32(at + 16, true);
    const size = dv.getUint32(at + 20, true);
    const nameLen = dv.getUint16(at + 28, true);
    const name = dec.decode(bytes.subarray(at + 46, at + 46 + nameLen));
    const localAt = dv.getUint32(at + 42, true);
    const lNameLen = dv.getUint16(localAt + 26, true);
    const lExtraLen = dv.getUint16(localAt + 28, true);
    const dataAt = localAt + 30 + lNameLen + lExtraLen;
    const data = bytes.subarray(dataAt, dataAt + size);
    entries.push({ name, crc, data });
    at += 46 + nameLen;
  }
  return entries;
}
const parsed = parseZip(zip1);
const expectedNames = [];
for (const piece of run1.pieces) expectedNames.push(pieceImageName(config, piece.number), pieceMetaName(config, piece.number));
expectedNames.push("run-manifest.json");
check(`zip holds ${expectedNames.length} entries (12 PNG + 12 JSON + manifest)`,
  parsed.length === expectedNames.length);
check("zip entry names and order match the run",
  parsed.map((e) => e.name).join("|") === expectedNames.join("|"));
check("every stored entry's CRC32 checks out",
  parsed.every((e) => crc32(e.data) === e.crc));
const metaFromZip = JSON.parse(new TextDecoder().decode(parsed.find((e) => e.name === pieceMetaName(config, 1)).data));
check("metadata JSON inside the zip parses and matches the builder output",
  JSON.stringify(metaFromZip) === JSON.stringify(buildMetadata(config, run1.pieces[0])));
const manifestFromZip = JSON.parse(new TextDecoder().decode(parsed.find((e) => e.name === "run-manifest.json").data));
check("manifest inside the zip matches the builder output",
  JSON.stringify(manifestFromZip) === JSON.stringify(buildManifest(config, run1)));

// --- Duplicate rejection against a tiny combination space ------------------------------
const tiny = {
  name: "Tiny", width: 2, height: 2,
  layers: [{ name: "Only", traits: [
    { name: "A", file: "a.png" },
    { name: "B", file: "b.png" },
  ] }],
};
const dryRun = generateRun(tiny, { count: 5, seed: 3 });
check("tiny space (2 combos) yields exactly 2 pieces and reports exhausted",
  dryRun.pieces.length === 2 && dryRun.exhausted === true);

// --- Batches (v2) ----------------------------------------------------------------------
const batches250 = planBatches(250);
check("planBatches(250) -> [1-100, 101-200, 201-250]",
  JSON.stringify(batches250) === JSON.stringify([
    { start: 1, end: 100 }, { start: 101, end: 200 }, { start: 201, end: 250 },
  ]));
check("planBatches(0) is empty and planBatches(100) is one batch",
  planBatches(0).length === 0 && JSON.stringify(planBatches(100)) === JSON.stringify([{ start: 1, end: 100 }]));
check("planBatches honours the offset (numbering start)",
  JSON.stringify(planBatches(150, 100, 1000)) === JSON.stringify([
    { start: 1000, end: 1099 }, { start: 1100, end: 1149 },
  ]));
check("batch zip name is <slug>-<start>-<end>.zip",
  batchZipName(config, batches250[1]) === "example-bots-101-200.zip");

// A 250-piece run over a 252-combination space, split into 3 batches,
// must select exactly the same combinations as the one unbatched run —
// batching is packaging, never a new roll of the dice.
const bigConfig = {
  name: "Big Test", width: 2, height: 2,
  layers: [
    { name: "A", traits: [1, 2, 3, 4, 5, 6].map((i) => ({ name: `a${i}`, file: `a${i}.png` })) },
    { name: "B", traits: [1, 2, 3, 4, 5, 6].map((i) => ({ name: `b${i}`, file: `b${i}.png` })) },
    { name: "C", traits: [1, 2, 3, 4, 5, 6, 7].map((i) => ({ name: `c${i}`, file: `c${i}.png` })) },
  ],
};
const bigRun = generateRun(bigConfig, { count: 250, offset: 1, seed: "batch-equivalence" });
check("250-piece run over a 252 space makes all 250, unexhausted",
  bigRun.pieces.length === 250 && bigRun.exhausted === false && bigRun.combinationSpace === 252);
const bigRunAgain = generateRun(bigConfig, { count: 250, offset: 1, seed: "batch-equivalence" });
check("the unbatched 250 run is itself reproducible from the seed",
  JSON.stringify(bigRun.pieces) === JSON.stringify(bigRunAgain.pieces));
const partitioned = batches250.flatMap((b) => bigRun.pieces.filter((p) => p.number >= b.start && p.number <= b.end));
check("the 3 batches partition the run: sizes 100/100/50, numbers 1..250 in order",
  batches250.map((b) => bigRun.pieces.filter((p) => p.number >= b.start && p.number <= b.end).length).join(",") === "100,100,50" &&
  partitioned.map((p) => p.number).every((n, i) => n === i + 1));
check("batched pieces select exactly the unbatched run's combinations, in order",
  JSON.stringify(partitioned.map((p) => p.picks)) === JSON.stringify(bigRunAgain.pieces.map((p) => p.picks)));

// Batch 2's zip: pieces 101-200 only, plus recipe.json and a manifest naming 101-200.
const batch2 = batches250[1];
const entries2 = buildBatchEntries(bigConfig, bigRun, batch2, (piece) => new Uint8Array([piece.number % 256, 7]));
const parsed2 = parseZip(createZip(entries2));
const expected2 = [];
for (let n = 101; n <= 200; n++) expected2.push(pieceImageName(bigConfig, n), pieceMetaName(bigConfig, n));
expected2.push("recipe.json", "run-manifest.json");
check("batch-2 zip holds pieces 101-200 (200 files) + recipe.json + run-manifest.json",
  parsed2.length === expected2.length && parsed2.map((e) => e.name).join("|") === expected2.join("|"));
const manifest2 = JSON.parse(new TextDecoder().decode(parsed2.find((e) => e.name === "run-manifest.json").data));
check("batch-2 manifest names range 101-200 and counts 100 pieces",
  manifest2.batch && manifest2.batch.start === 101 && manifest2.batch.end === 200 && manifest2.count === 100);
const recipe2 = JSON.parse(new TextDecoder().decode(parsed2.find((e) => e.name === "recipe.json").data));
check("batch-2 recipe.json is a valid layer list for the same collection",
  validateConfig(recipe2).length === 0 && recipe2.name === "Big Test" && recipe2.layers.length === 3);
const meta101 = JSON.parse(new TextDecoder().decode(parsed2.find((e) => e.name === pieceMetaName(bigConfig, 101)).data));
check("batch-2 metadata uses the NFTexport naming inside the zip too",
  meta101.name === "Big Test_101" && meta101.image === "big test_101.png");

// --- Recipe builder round-trip (v2) ------------------------------------------------------
const builderState = {
  name: "Round Trip",
  description: "built in the page",
  width: 400,
  height: 400,
  layers: [
    { id: 1, name: "Background", allowEmpty: false, traits: [
      { id: 11, name: "Dawn", file: "dawn.png", weight: 5, bytes: new Uint8Array([1, 2, 3]) },
      { id: 12, name: "Dusk", file: "dusk.png" },
    ] },
    { id: 2, name: "Hat", allowEmpty: true, traits: [
      { id: 21, name: "Cap", file: "cap.png", weight: 2 },
    ] },
  ],
};
const recipe = buildRecipe(builderState);
check("recipe built from builder state passes validation",
  validateConfig(recipe).length === 0);
check("recipe keeps name, description and canvas size",
  recipe.name === "Round Trip" && recipe.description === "built in the page" &&
  recipe.width === 400 && recipe.height === 400);
check("recipe carries allowEmpty only where it is set",
  recipe.layers[1].allowEmpty === true && recipe.layers[0].allowEmpty === undefined);
check("recipe makes every weight explicit and drops builder extras (bytes, ids)",
  recipe.layers[0].traits[0].weight === 5 && recipe.layers[0].traits[1].weight === 1 &&
  !("bytes" in recipe.layers[0].traits[0]) && !("id" in recipe.layers[0].traits[0]) &&
  !("id" in recipe.layers[0]));
check("a v1 recipe (no allowEmpty anywhere) still validates and loads",
  validateConfig(config).length === 0 && config.layers.every((l) => l.allowEmpty === undefined));

// --- allowEmpty layers (v2) ----------------------------------------------------------------
const hatConfig = {
  name: "Hats", width: 2, height: 2,
  layers: [
    { name: "Base", traits: [{ name: "Plain", file: "plain.png" }] },
    { name: "Hat", allowEmpty: true, traits: [{ name: "Cap", file: "cap.png" }] },
  ],
};
check("allowEmpty adds one implicit empty option to the combination space",
  combinationSpace(hatConfig) === 2);
const hatRun = generateRun(hatConfig, { count: 2, seed: 42 });
check("allowEmpty run makes both combinations (with and without the hat)",
  hatRun.pieces.length === 2 && hatRun.exhausted === false);
const barePiece = hatRun.pieces.find((p) => p.picks.find((x) => x.layer === "Hat").file === "");
check("one piece really does draw nothing from the allowEmpty layer", !!barePiece);
const bareMeta = barePiece && buildMetadata(hatConfig, barePiece);
check("the bare piece's metadata has no attribute for the empty layer",
  !!bareMeta && bareMeta.attributes.length === 1 && bareMeta.attributes[0].trait_type === "Base");
const manifestHat = buildManifest(hatConfig, hatRun);
check("manifest snapshot records the layer's allowEmpty flag",
  manifestHat.weights[1].allowEmpty === true && manifestHat.weights[0].allowEmpty === false);

// --- Verdict ------------------------------------------------------------------------------
console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
