#!/usr/bin/env node
// P0-05/P0-06 — metadata-only manifest for a local Mixamo set.
// Scans --dir recursively for .fbx, hashes each file, reads the Unity GUID
// from <meta-dir>/<name>.meta (or a sibling .meta) when present, and writes
// rows {name, relPath, bytes, sha256, guid, family, license_class}.
// It NEVER copies raw files anywhere: Mixamo raw must not enter this public
// repo (redistribution). The output is the dossier/rail record; the bytes
// live in the operator's store (Q2 home still undecided — proof-blocked-
// decision, named in docs/concordia/MIXAMO_CLIPS.md).
//   node scripts/assets/mixamo-metadata.mjs --dir <set> [--meta-dir <dir>]
//     --family animations/mixamo|characters/mixamo --out <json>
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const dir = opt("--dir"), metaDir = opt("--meta-dir"), out = opt("--out");
const family = opt("--family") || "animations/mixamo";
if (!dir || !out) { console.error("usage: --dir <set> --out <json> [--meta-dir <dir>] [--family <f>]"); process.exit(2); }

function walk(d, acc = []) {
  for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (e.name.toLowerCase().endsWith(".fbx")) acc.push(p);
  }
  return acc;
}
const guidOf = (fbx) => {
  const candidates = [fbx + ".meta",
    metaDir ? path.join(metaDir, path.basename(fbx) + ".meta") : null].filter(Boolean);
  for (const c of candidates) {
    if (!fs.existsSync(c)) continue;
    const m = fs.readFileSync(c, "utf8").match(/^guid:\s*([0-9a-f]{32})/m);
    if (m) return m[1];
  }
  return null; // honest null: no .meta found, GUID not invented
};
const rows = walk(path.resolve(dir)).map((p) => {
  const buf = fs.readFileSync(p);
  return {
    name: path.basename(p),
    relPath: path.relative(path.resolve(dir), p).split(path.sep).join("/"),
    bytes: buf.length,
    sha256: createHash("sha256").update(buf).digest("hex"),
    guid: guidOf(p),
    family,
    license_class: "in_game_only",
  };
});
const manifest = {
  kind: "mixamo-metadata-manifest", version: 1, family,
  generatedFrom: "local operator set (metadata only; no raw files in git)",
  count: rows.length,
  totalBytes: rows.reduce((s, r) => s + r.bytes, 0),
  rows,
};
fs.writeFileSync(out, JSON.stringify(manifest, null, 1) + "\n");
console.log(`MIXAMO_METADATA OK family=${family} count=${manifest.count} bytes=${manifest.totalBytes} out=${out}`);
