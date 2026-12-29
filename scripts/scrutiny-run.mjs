#!/usr/bin/env node
// scripts/scrutiny-run.mjs
//
// Resumable batch scrutiny over the seed DTU packs. Each DTU receives a
// verdict (proved | refuted | unknown | not_checkable) recorded in its
// own meta.scrutiny when --write is passed; without --write the run is
// a report plus resume state only.
//
// Usage:
//   node scripts/scrutiny-run.mjs [--write] [--use-model]
//     [--seed-dir <dir>] [--state <file>]
//     [--max-claims <n>] [--max-cost <n>] [--json]
//
// Environment (flags win):
//   SCRUTINY_SEED_DIR    seed pack directory (default server/data/seed)
//   SCRUTINY_STATE_PATH  resume/cache state file (default: beside the
//                        seed dir, never inside it)
//   SCRUTINY_MAX_CLAIMS  claims sent to a checker per run (default 25)
//   SCRUTINY_MAX_COST    cost units per run (default 25)
//   SCRUTINY_USE_MODEL   "1" allows model formalisation of claims that
//                        carry no prepared formalisation (off by default)
//   CONCORD_Z3_PATH      checker binary path (else `z3` on PATH)
//
// Checker install (the gate degrades to unknown/checker_unavailable
// without it, and those results are retried on the next run):
//   macOS:  brew install z3
//   Linux:  apt-get install z3   (the server image already installs it)
// Then make sure `z3` is on the server process PATH, or set
// CONCORD_Z3_PATH to the binary.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { runScrutiny } from "../server/lib/scrutiny-run.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SEED_DIR = path.resolve(HERE, "..", "server", "data", "seed");

function parseCap(name, raw) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a non-negative integer`);
  return n;
}

export function parseArgs(argv, env = process.env) {
  const opts = {
    seedDir: env.SCRUTINY_SEED_DIR || DEFAULT_SEED_DIR,
    statePath: env.SCRUTINY_STATE_PATH || undefined,
    maxClaims: parseCap("SCRUTINY_MAX_CLAIMS", env.SCRUTINY_MAX_CLAIMS || 25),
    maxCost: parseCap("SCRUTINY_MAX_COST", env.SCRUTINY_MAX_COST || 25),
    useModel: env.SCRUTINY_USE_MODEL === "1",
    write: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--write") opts.write = true;
    else if (a === "--use-model") opts.useModel = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--seed-dir" || a === "--state" || a === "--max-claims" || a === "--max-cost") {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--")) throw new Error(`${a} requires a value`);
      if (a === "--seed-dir") opts.seedDir = value;
      else if (a === "--state") opts.statePath = value;
      else if (a === "--max-claims") opts.maxClaims = parseCap("--max-claims", value);
      else opts.maxCost = parseCap("--max-cost", value);
    }
    else throw new Error(`unknown argument: ${a}`);
  }
  return opts;
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const opts = parseArgs(argv, env);
  const summary = await runScrutiny(opts);
  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    const v = summary.verdicts;
    console.log(
      `scrutiny: packs=${summary.packs} dtus=${summary.dtus} processed=${summary.processed} `
      + `skipped=${summary.skippedUnchanged} checkedClaims=${summary.checkedClaims} `
      + `cost=${summary.costUsed} capped=${summary.capped}`
      + `${summary.cappedReason ? ` (${summary.cappedReason})` : ""} `
      + `proved=${v.proved} refuted=${v.refuted} unknown=${v.unknown} not_checkable=${v.not_checkable} `
      + `invalid=${summary.invalidDtus} packsSkipped=${summary.packsSkipped} errors=${summary.errors.length}`
      + (opts.write ? "" : " (dry run: pass --write to record verdicts)"),
    );
  }
  return summary;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`scrutiny-run: ${err?.message || err}`);
    process.exitCode = 1;
  });
}
