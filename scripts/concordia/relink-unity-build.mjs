#!/usr/bin/env node
// P0-02 — verify (and optionally re-link) the stable Unity WebGL build dir.
// Usage: node scripts/concordia/relink-unity-build.mjs --dir <buildDir>
//        [--link-to <stablePath>]
// --dir defaults to $UNITY_BUILD_DIR. A build dir must carry at least one
// player marker (same set as concord-frontend/lib/unity-web-files.ts).
// --link-to creates/replaces a SYMLINK at stablePath pointing at the build;
// it refuses to touch a real file/dir (never deletes a build to link one).
// Exit 1 on any failure. P0-01's off-Mac copy hash proof is not done here:
// proof-blocked-runner (Mac seat) — this script verifies a local dir only.
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const dir = opt("--dir") || process.env.UNITY_BUILD_DIR || "";
const linkTo = opt("--link-to");
if (!dir) { console.error("UNITY_BUILD FAIL no --dir and UNITY_BUILD_DIR unset"); process.exit(1); }
const root = path.resolve(dir);
const MARKERS = ["Build/concordia.loader.js", "Build/concordia.wasm.unityweb", "export-index.html", "index.html"];
const found = MARKERS.filter((m) => fs.existsSync(path.join(root, m)));
if (!found.length) { console.error(`UNITY_BUILD FAIL no player marker in ${root}`); process.exit(1); }
if (linkTo) {
  const target = path.resolve(linkTo);
  let st = null; try { st = fs.lstatSync(target); } catch { /* absent */ }
  if (st && !st.isSymbolicLink()) { console.error(`UNITY_BUILD FAIL ${target} exists and is not a symlink; refusing`); process.exit(1); }
  if (st) fs.unlinkSync(target);
  fs.symlinkSync(root, target, "dir");
  console.log(`UNITY_BUILD LINKED ${target} -> ${root}`);
}
console.log(`UNITY_BUILD OK dir=${root} markers=${found.join(",")}`);
