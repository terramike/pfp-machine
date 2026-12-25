#!/usr/bin/env node
// PFP Machine — headless run (the agent path).
//
// Generates a full run without the browser, producing byte-shaped output
// identical to the web page: same selections, same metadata, same batch
// zips. Selection/metadata/zip logic comes from ../../machine.js (the
// exact module the page runs); compositing is delegated to composite.py
// (PIL) because Node has no built-in canvas.
//
// Usage:
//   node run.mjs <recipe.json> <layersDir> <outDir> <total> [seed] [offset]
//
//   recipe.json  a pfp-machine recipe (the page's Load-recipe format)
//   layersDir    folder the recipe's trait `file` paths are relative to
//   outDir       where batch zips are written (created if missing)
//   total        pieces to generate, 1..1000
//   seed         optional; string or number. Omit for a random seed —
//                the seed actually used is printed and recorded in
//                every manifest, so the run stays reproducible.
//   offset       optional first piece number (default 1)
//
// Requires: node (>=18) and python3 with Pillow for composite.py.

import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  validateConfig, checkFiles, pngSize, generateRun,
  planBatches, buildBatchEntries, createZip, batchZipName,
} from "../../machine.js";

const [recipePath, layersDir, outDir, totalArg, seedArg, offsetArg] = process.argv.slice(2);
if (!recipePath || !layersDir || !outDir || !totalArg) {
  console.error("usage: node run.mjs <recipe.json> <layersDir> <outDir> <total> [seed] [offset]");
  process.exit(2);
}
const total = Number(totalArg);
const offset = offsetArg ? Number(offsetArg) : 1;
const seed = seedArg ?? undefined;

const config = JSON.parse(readFileSync(recipePath, "utf8"));
const problems = validateConfig(config);
if (problems.length) {
  console.error("recipe problems:\n- " + problems.join("\n- "));
  process.exit(1);
}

// Inventory the layer folder (recursive), keyed by recipe-relative path.
const available = new Map();
(function walk(dir, prefix) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? prefix + "/" + entry.name : entry.name;
    if (entry.isDirectory()) walk(join(dir, entry.name), rel);
    else available.set(rel, readFileSync(join(dir, entry.name)));
  }
})(layersDir, "");

const fileCheck = checkFiles(config, [...available.keys()]);
if (fileCheck.missing.length) {
  console.error("missing trait files:\n- " + fileCheck.missing.map((m) => `${m.layer} / ${m.trait}: ${m.file}`).join("\n- "));
  process.exit(1);
}
for (const layer of config.layers) {
  for (const trait of layer.traits) {
    if (!trait.file) continue;
    const size = pngSize(available.get(trait.file));
    if (!size || size.width !== config.width || size.height !== config.height) {
      console.error(`size mismatch: ${trait.file} is ${size ? size.width + "x" + size.height : "not a PNG"}, recipe canvas is ${config.width}x${config.height}`);
      process.exit(1);
    }
  }
}

const run = generateRun(config, { count: total, offset, seed });
if (run.exhausted) {
  console.error(`note: trait space exhausted at ${run.pieces.length} of ${total} requested pieces`);
}

// Composite every piece with PIL, back-to-front in pick order.
mkdirSync(outDir, { recursive: true });
const tmpDir = join(outDir, ".pieces");
mkdirSync(tmpDir, { recursive: true });
const jobs = run.pieces.map((piece) => ({
  out: join(tmpDir, piece.number + ".png"),
  files: piece.picks.filter((p) => p.file).map((p) => join(layersDir, fileCheck.resolved.get(p.file) || p.file)),
}));
const jobsPath = join(tmpDir, "jobs.json");
writeFileSync(jobsPath, JSON.stringify(jobs));
const compositePy = join(dirname(fileURLToPath(import.meta.url)), "composite.py");
execFileSync("python3", [compositePy, jobsPath], { stdio: "inherit" });

const imageBytes = new Map(run.pieces.map((piece) => [
  piece.number,
  readFileSync(join(tmpDir, piece.number + ".png")),
]));

// One zip per batch of 100, exactly like the page's download buttons.
const written = [];
for (const batch of planBatches(run.pieces.length, 100, offset)) {
  const entries = buildBatchEntries(config, run, batch, imageBytes);
  const name = batchZipName(config, batch);
  writeFileSync(join(outDir, name), createZip(entries));
  written.push(name);
}

console.log(JSON.stringify({
  collection: config.name,
  seed: run.seed,
  requested: total,
  generated: run.pieces.length,
  exhausted: run.exhausted,
  zips: written,
}, null, 2));
