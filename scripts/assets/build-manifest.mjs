#!/usr/bin/env node
// P0-07 — scripts/assets/build-manifest.mjs
//
// Regenerates the single Concordia asset manifest
// (apps/concordia-living-world/unity-client/ASSET_MANIFEST.json) from the
// source lists settled by the P0-06 reconcile
// (docs/concordia/ASSET_RECONCILE.md), plus an orphan report.
//
//   node scripts/assets/build-manifest.mjs --root <repo-root> [--dry-run]
//        [--out <manifest-path>] [--report <report-path>]
//
// Sources, in precedence order (first list to name a path owns the row):
//   1. The current ASSET_MANIFEST.json — the P0-04 Mixamo set (223 rows)
//      is carried forward byte-for-byte as recorded; it was hash-verified
//      at its landing and is not re-derived here.
//   2. Models/Generated/ORGANIC_MANIFEST.json — 125 organic assets
//      (FLUX.1-schnell -> TRELLIS). The row's file is the asset's
//      `lodsFile` (the on-disk GLB is the LODs build); concept images are
//      companions, counted in the report, not rowed.
//   3. Models/Meshy/MESHY_MANIFEST.json — 33 Meshy assets. The row's file
//      is the source GLB named by the manifest; the sibling `_lods.glb`
//      build is recorded as the row's lod_tier when present.
//   4. Assets/Generated_Models/*/<name>_metadata.json — the 12 Tripo
//      models. The row's file is the FBX the registration script
//      (server/scripts/register-external-assets.mjs) registers; PBR
//      textures are companions, counted, not rowed.
//   5. StreamingAssets/HubKit/MANIFEST.json — the 966-entry union
//      catalog. Rows are created per entry at StreamingAssets/HubKit/.
//      Entries classed "Concord-generated (owner)" are skipped: sources
//      2–4 already row those files from their own manifests (the report
//      counts the skip). License per the entry's own license field.
//   6. FreePacks (walked on disk; AURA_MANIFEST.json is a pack-level
//      index, not a file list). Every file in each pack folder is rowed
//      except .meta companions (counted). License: AURA_MANIFEST
//      license_notes where they name the pack, else the known-CC0 pack
//      set below, else blocked_pending — the report lists every pack's
//      class so a founder word can flip a pack in one edit.
//   7. CX plates — files named CX_* under Assets/Concordia/Generated/
//      (the set CX_MANIFEST.md audits: 142 unique plates).
//
// License classes follow CONCORDIA_PLAN.md §2.2's table where it speaks:
// Mixamo in_game_only (carried), Meshy blocked_pending (until Q8
// resolves), HubKit per its manifest rows, CC0 packs tradeable. Two
// classes the table does not name, decided here and declared for the
// office: organic (Concord's own FLUX/TRELLIS pipeline, Apache-2.0/MIT
// inputs, classed "Concord-generated (owner)" by the HubKit manifest)
// is tradeable; Tripo (an external text-to-3D generator of the same
// class as Meshy) is blocked_pending alongside Meshy; CX plates
// (Concord-generated presentation imagery) are in_game_only.
//
// A row is only emitted for a file that exists on disk at run time —
// the rail schema demands a real sha256 and byte count, and this script
// never invents either. Listed-but-absent files, on-disk files no list
// names, and skipped duplicates are all enumerated in the orphan
// report; nothing is silently dropped.

import { existsSync } from "node:fs";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sha256File, validateManifest, RailError } from "./asset-manifest.mjs";

const UNITY_REL = "apps/concordia-living-world/unity-client";
const ASSETS_REL = `${UNITY_REL}/Assets`;

// FreePack publishers whose packs are CC0 (independently classed CC0 by
// the HubKit union manifest for Kenney / Quaternius / Kay Lousberg).
const CC0_PACKS = new Set(["kenney", "kenneyui", "quaternius", "kaykit"]);

function parseArgs(argv) {
  const args = { dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--root") args.root = argv[++i];
    else if (a === "--out") args.out = argv[++i];
    else if (a === "--report") args.report = argv[++i];
    else if (a === "--dry-run") args.dryRun = true;
    else throw new RailError(`unknown argument ${JSON.stringify(a)}`, 2);
  }
  if (!args.root) throw new RailError("--root <repo-root> is required", 2);
  return args;
}

async function readJson(absPath) {
  return JSON.parse(await readFile(absPath, "utf8"));
}

async function walkFiles(absDir) {
  const out = [];
  let entries;
  try {
    entries = await readdir(absDir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = path.join(absDir, e.name);
    if (e.isDirectory()) out.push(...(await walkFiles(p)));
    else if (e.isFile()) out.push(p);
  }
  return out;
}

export async function buildManifest({ root }) {
  const unityAbs = path.join(root, UNITY_REL);
  const assetsAbs = path.join(unityAbs, "Assets");
  const rowsByPath = new Map();
  const report = {
    generated: new Date().toISOString(),
    carried_mixamo_rows: 0,
    skipped_duplicates: [],
    listed_not_on_disk: [],
    on_disk_not_listed: [],
    companions: { meta_files: 0, tripo_textures: 0, organic_concepts: 0 },
    derivative_lods_files: 0,
    source_lists: [],
    freepack_license_classes: {},
    family_counts: {},
  };

  const rel = (abs) => path.relative(root, abs).split(path.sep).join("/");
  // Absolute paths the adapters have already accounted for (source lists
  // consumed, Tripo companions, Meshy LOD derivatives): the orphan sweep
  // skips these so it names only files nothing explains.
  const accountedFor = new Set();
  const account = (abs) => accountedFor.add(path.resolve(abs));
  const assetsRel = (assetsPath) =>
    `${ASSETS_REL}/${assetsPath.replace(/^Assets\//, "")}`;

  async function addRow({ repoPath, family, source, license_class, lod_tier = null }) {
    if (rowsByPath.has(repoPath)) {
      report.skipped_duplicates.push({ path: repoPath, from: source });
      return;
    }
    const abs = path.join(root, repoPath);
    if (!existsSync(abs)) {
      report.listed_not_on_disk.push({ path: repoPath, from: source });
      return;
    }
    const st = await stat(abs);
    rowsByPath.set(repoPath, {
      path: repoPath,
      sha256: await sha256File(abs),
      bytes: st.size,
      family,
      source,
      license_class,
      lod_tier,
    });
  }

  // 1. Carry the P0-04 Mixamo set forward as recorded.
  const currentPath = path.join(unityAbs, "ASSET_MANIFEST.json");
  if (existsSync(currentPath)) {
    const current = await readJson(currentPath);
    for (const row of current.rows ?? []) {
      if (row.family === "animations/mixamo" && !rowsByPath.has(row.path)) {
        rowsByPath.set(row.path, row);
        report.carried_mixamo_rows++;
      }
    }
  }

  // 2. Organic — ORGANIC_MANIFEST.json (assets is a dict keyed by id).
  const organicPath = path.join(assetsAbs, "Concordia/Models/Generated/ORGANIC_MANIFEST.json");
  if (existsSync(organicPath)) {
    account(organicPath);
    report.source_lists.push(rel(organicPath));
    const organic = await readJson(organicPath);
    for (const asset of Object.values(organic.assets ?? {})) {
      if (!asset.lodsFile) continue;
      await addRow({
        repoPath: assetsRel(asset.lodsFile),
        family: "models/organic",
        source: "Models/Generated/ORGANIC_MANIFEST.json",
        license_class: "tradeable",
        lod_tier: "lods",
      });
      if (asset.conceptFile) report.companions.organic_concepts++;
    }
  }

  // 3. Meshy — MESHY_MANIFEST.json (assets is a list).
  const meshyPath = path.join(assetsAbs, "Concordia/Models/Meshy/MESHY_MANIFEST.json");
  if (existsSync(meshyPath)) {
    account(meshyPath);
    report.source_lists.push(rel(meshyPath));
    const meshy = await readJson(meshyPath);
    for (const asset of meshy.assets ?? []) {
      if (!asset.glb) continue;
      const lodsSibling = asset.glb.replace(/\.glb$/i, "_lods.glb");
      const lodsAbs = path.join(assetsAbs, lodsSibling.replace(/^Assets\//, ""));
      if (existsSync(lodsAbs)) {
        account(lodsAbs);
        report.derivative_lods_files++;
      }
      await addRow({
        repoPath: assetsRel(asset.glb),
        family: "models/meshy",
        source: "Models/Meshy/MESHY_MANIFEST.json",
        license_class: "blocked_pending",
        lod_tier: existsSync(path.join(assetsAbs, lodsSibling.replace(/^Assets\//, "")))
          ? "lods"
          : null,
      });
    }
  }

  // 4. Tripo — Generated_Models/*/<name>_metadata.json.
  const tripoDir = path.join(assetsAbs, "Generated_Models");
  for (const modelDir of await walkDirs(tripoDir)) {
    const name = path.basename(modelDir);
    if (!existsSync(path.join(modelDir, `${name}_metadata.json`))) continue;
    await addRow({
      repoPath: rel(path.join(modelDir, `${name}.fbx`)),
      family: "models/tripo",
      source: "Generated_Models (Tripo metadata)",
      license_class: "blocked_pending",
    });
    for (const f of await walkFiles(modelDir)) {
      account(f);
      if (/\.(jpg|png)$/i.test(f)) report.companions.tripo_textures++;
    }
  }

  // 5. HubKit — StreamingAssets/HubKit/MANIFEST.json (union catalog).
  const hubkitDir = path.join(assetsAbs, "StreamingAssets/HubKit");
  const hubkitManifestPath = path.join(hubkitDir, "MANIFEST.json");
  if (existsSync(hubkitManifestPath)) {
    account(hubkitManifestPath);
    report.source_lists.push(rel(hubkitManifestPath));
    const hubkit = await readJson(hubkitManifestPath);
    for (const entry of hubkit.files ?? []) {
      if (!entry.file) continue;
      if (entry.license === "Concord-generated (owner)") {
        report.skipped_duplicates.push({
          path: rel(path.join(hubkitDir, entry.file)),
          from: "HubKit MANIFEST.json (generated set; rowed from its own manifest)",
        });
        continue;
      }
      await addRow({
        repoPath: rel(path.join(hubkitDir, entry.file)),
        family: "hubkit",
        source: `HubKit MANIFEST.json (${entry.author ?? "unknown"})`,
        license_class: entry.license === "Mixamo" ? "in_game_only" : "tradeable",
      });
    }
  }

  // 6. FreePacks — walked; AURA_MANIFEST.json supplies license notes.
  const freepacksDir = path.join(assetsAbs, "Concordia/FreePacks");
  let auraNotes = {};
  const auraPath = path.join(freepacksDir, "AURA_MANIFEST.json");
  if (existsSync(auraPath)) {
    account(auraPath);
    report.source_lists.push(rel(auraPath));
    const aura = await readJson(auraPath);
    auraNotes = aura.license_notes ?? {};
  }
  for (const packDir of await walkDirs(freepacksDir)) {
    const pack = path.basename(packDir);
    if (pack === "Logs") continue;
    let licenseClass = "blocked_pending";
    const noted = Object.entries(auraNotes).find(([k]) =>
      k.toLowerCase().startsWith(pack.toLowerCase())
    );
    if (noted && /cc0/i.test(noted[1])) licenseClass = "tradeable";
    else if (CC0_PACKS.has(pack.toLowerCase())) licenseClass = "tradeable";
    report.freepack_license_classes[pack] = licenseClass;
    for (const f of await walkFiles(packDir)) {
      if (f.endsWith(".meta")) {
        report.companions.meta_files++;
        continue;
      }
      await addRow({
        repoPath: rel(f),
        family: `freepacks/${pack.toLowerCase()}`,
        source: `FreePacks/${pack} (AURA_MANIFEST.json)`,
        license_class: licenseClass,
      });
    }
  }

  // 7. CX plates — CX_* files under Assets/Concordia/Generated/.
  const generatedDir = path.join(assetsAbs, "Concordia/Generated");
  for (const f of await walkFiles(generatedDir)) {
    const base = path.basename(f);
    if (!base.startsWith("CX_") || base.endsWith(".meta")) continue;
    await addRow({
      repoPath: rel(f),
      family: "images/cx-plates",
      source: "Generated/CX_MANIFEST.md",
      license_class: "in_game_only",
    });
  }

  // Orphan sweep: files on disk in the swept folders that no row names.
  const sweptDirs = [
    path.join(assetsAbs, "Concordia/Models/Generated"),
    path.join(assetsAbs, "Concordia/Models/Meshy"),
    path.join(assetsAbs, "Generated_Models"),
    hubkitDir,
    freepacksDir,
  ];
  for (const dir of sweptDirs) {
    for (const f of await walkFiles(dir)) {
      if (f.endsWith(".meta")) continue;
      if (accountedFor.has(path.resolve(f))) continue;
      const repoPath = rel(f);
      if (!rowsByPath.has(repoPath)) {
        report.on_disk_not_listed.push({ path: repoPath, swept_from: rel(dir) });
      }
    }
  }

  const rows = [...rowsByPath.values()].sort((a, b) => a.path.localeCompare(b.path));
  for (const row of rows) {
    report.family_counts[row.family] = (report.family_counts[row.family] ?? 0) + 1;
  }
  const manifest = {
    version: 1,
    generated: {
      by: "P0-07 regeneration (build-manifest.mjs)",
      date: new Date().toISOString().slice(0, 10),
      from: "P0-06 reconcile (docs/concordia/ASSET_RECONCILE.md)",
      note: "Full-catalog regeneration: Mixamo set carried forward from P0-04; all other rows derived from the source lists named in each row's source field and hashed from disk at run time.",
    },
    rows,
  };
  validateManifest(manifest, "regenerated manifest");
  return { manifest, report };
}

async function walkDirs(absDir) {
  let entries;
  try {
    entries = await readdir(absDir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.filter((e) => e.isDirectory()).map((e) => path.join(absDir, e.name));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const root = path.resolve(args.root);
  const outPath = args.out
    ? path.resolve(args.out)
    : path.join(root, UNITY_REL, "ASSET_MANIFEST.json");
  const reportPath = args.report
    ? path.resolve(args.report)
    : path.join(root, UNITY_REL, "ASSET_ORPHAN_REPORT.json");
  const { manifest, report } = await buildManifest({ root });
  if (!args.dryRun) {
    await writeFile(outPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
    await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  }
  console.log(
    JSON.stringify(
      {
        rows: manifest.rows.length,
        family_counts: report.family_counts,
        carried_mixamo_rows: report.carried_mixamo_rows,
        listed_not_on_disk: report.listed_not_on_disk.length,
        on_disk_not_listed: report.on_disk_not_listed.length,
        skipped_duplicates: report.skipped_duplicates.length,
        dry_run: args.dryRun,
        out: args.dryRun ? null : outPath,
        report: args.dryRun ? null : reportPath,
      },
      null,
      2
    )
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(err instanceof RailError ? err.code : 1);
  });
}
