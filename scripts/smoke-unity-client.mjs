#!/usr/bin/env node
// P0-03 — unity-client smoke test. Headless: no browser, no Unity.
//   node scripts/smoke-unity-client.mjs --dir <buildDir> [--expect-data N]
//   node scripts/smoke-unity-client.mjs --base <url>     [--expect-data N]
// --dir checks the player files on disk; --base GETs <base>/index.html and
// <base>/Build/concordia.{loader.js,data.unityweb,wasm.unityweb} and
// requires HTTP 200 for each. Success prints `SMOKE OK data=<bytes>` where
// bytes is the .data payload size; --expect-data pins that size exactly
// (a truncated/partial copy is the failure this exists to catch).
// Any miss, non-200, or byte mismatch: `SMOKE FAIL ...`, exit 1.
// Deploy hook (docs/concordia/UNITY_SMOKE.md): run after deploy against the
// served base; it is read-only and never blocks a deploy by itself.
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const dir = opt("--dir") || process.env.UNITY_BUILD_DIR || null;
const base = (opt("--base") || "").replace(/\/+$/, "") || null;
const expectData = opt("--expect-data") == null ? null : Number(opt("--expect-data"));
const fail = (msg) => { console.error(`SMOKE FAIL ${msg}`); process.exit(1); };
if (!dir && !base) fail("pass --dir <buildDir> or --base <url>");
if (expectData != null && (!Number.isInteger(expectData) || expectData < 0)) fail("--expect-data must be a non-negative integer");

const DATA_CANDIDATES = ["Build/concordia.data.unityweb", "Build/concordia.data"];
let dataBytes = null;

if (dir) {
  const root = path.resolve(dir);
  const index = ["export-index.html", "index.html"].find((f) => fs.existsSync(path.join(root, f)));
  if (!index) fail(`no index/export-index.html in ${root}`);
  if (!fs.existsSync(path.join(root, "Build/concordia.loader.js"))) fail(`no Build/concordia.loader.js in ${root}`);
  const dataRel = DATA_CANDIDATES.find((f) => fs.existsSync(path.join(root, f)));
  if (!dataRel) fail(`no ${DATA_CANDIDATES.join(" or ")} in ${root}`);
  dataBytes = fs.statSync(path.join(root, dataRel)).size;
} else {
  const get = async (rel) => {
    let res;
    try { res = await fetch(`${base}/${rel}`); } catch (e) { fail(`GET ${rel}: ${e.message}`); }
    if (res.status !== 200) fail(`GET ${rel}: HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  };
  await get("index.html");
  await get("Build/concordia.loader.js");
  dataBytes = (await get(DATA_CANDIDATES[0])).length;
  await get("Build/concordia.wasm.unityweb");
}
if (dataBytes === 0) fail("data payload is 0 bytes");
if (expectData != null && dataBytes !== expectData)
  fail(`data bytes ${dataBytes} != expected ${expectData}`);
console.log(`SMOKE OK data=${dataBytes}`);
