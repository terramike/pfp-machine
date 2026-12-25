// test.mjs — pfp-machine smoke test. Run:  node test.mjs
//
// Covers the pure-logic pipeline end to end: config validation, file
// checking, PNG size checks, seeded generation, duplicate rejection,
// NFTexport-shaped metadata, the run manifest, and the ZIP writer
// (including a full parse-back of the archive it writes).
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
  VERSION, MAX_PER_RUN, validateConfig, checkFiles, resolveFileKey, pngSize,
  generateRun, buildMetadata, buildManifest, buildRunEntries, createZip, crc32,
  pieceImageName, pieceMetaName,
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

const runClamp = generateRun(config, { count: 5000, seed: 1 });
check(`count is clamped to MAX_PER_RUN (${MAX_PER_RUN})`, runClamp.requested === MAX_PER_RUN);

// --- Metadata shape --------------------------------------------------------------
const meta = buildMetadata(config, run1.pieces[0]);
check("metadata carries the NFTexport shape",
  meta.name === `${config.name}_1` && meta.external_url === "" &&
  typeof meta.description === "string" &&
  meta.image === pieceImageName(1) &&
  Array.isArray(meta.attributes) &&
  meta.properties.files.length === 1 &&
  meta.properties.files[0].uri === meta.image &&
  meta.properties.files[0].type === "image/png" &&
  meta.properties.category === "image" &&
  Array.isArray(meta.properties.creators) &&
  meta.compiler === "pfp-machine");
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
for (const piece of run1.pieces) expectedNames.push(pieceImageName(piece.number), pieceMetaName(piece.number));
expectedNames.push("run-manifest.json");
check(`zip holds ${expectedNames.length} entries (12 PNG + 12 JSON + manifest)`,
  parsed.length === expectedNames.length);
check("zip entry names and order match the run",
  parsed.map((e) => e.name).join("|") === expectedNames.join("|"));
check("every stored entry's CRC32 checks out",
  parsed.every((e) => crc32(e.data) === e.crc));
const metaFromZip = JSON.parse(new TextDecoder().decode(parsed.find((e) => e.name === pieceMetaName(1)).data));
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

// --- Verdict ------------------------------------------------------------------------------
console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
