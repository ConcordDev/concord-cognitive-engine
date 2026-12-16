#!/usr/bin/env node
// CP-06 — Organic placement tables: completion pass (B4).
//
// Carries the generation checkout's ORGANIC_BIND.json (30 hand-authored rows,
// schema concordia-organic-bind/2) forward VERBATIM and authors placement
// rows for every uncovered non-creature organic, following the authored
// rows' own conventions, extracted from those 30 rows:
//
//   world    = the asset's worldIds[0]; cross-world (ix_*) pieces get one
//              row per worldId (OrganicKit matches rows by world).
//   role     = category map: architecture -> hero, environment -> landmark,
//              flora -> flora (the BindRow vocabulary has no creature role).
//   law      = Hub pieces use the Flower Law vocabulary (architecture and
//              structures stand off the disk: outside_42m; court ground
//              furniture and planted flora sit on it: inside_42m); every
//              non-Hub piece is outside_hub_disk ("the Flower Law is a Hub
//              disk, so it does not travel" — the bind file's own note).
//   snapM    = 4 for architecture and structure-form landmarks, 1 for flora
//              and object-form landmarks (native-bible 4 m / 1 m rule).
//   colliders= mesh for architecture and structure forms; trunk for tree and
//              pole forms; box for ground flora and small objects.
//   sizes    = maxDimension is a placement decision (every TRELLIS mesh is a
//              normalized unit box; the bind header names maxDimension the
//              only size authority). New rows take the scale of their form
//              class from the authored trios' ranges, and every new row's
//              note says it is a CP-06 convention row.
//
// Monsters and fauna get NO row: the BindRow role vocabulary has no creature
// role and creatures place through the Evo creature systems, not OrganicKit
// placement. They are listed in the coverage census with that stated reason
// (the CP-06 done-test's second leg), never force-fitted into a flora row.
//
// Usage: node author-bind.mjs --bind <ORGANIC_BIND.json>
//          --organic <ORGANIC_MANIFEST.json>
//          --out <ORGANIC_BIND.json> --census <CP06-COVERAGE-CENSUS.md>

import { readFile, writeFile } from "node:fs/promises";

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    if (argv[i].startsWith("--")) { args[argv[i].slice(2)] = argv[i + 1]; i++; }
  }
  return args;
}

// Form-class scale table for NEW rows: [maxDimension, colliderHeight].
// Ranges mirror the authored trios (halls 12-20, structures 6-16, trees 9-12,
// ground flora 2-4, small objects 1.6-7).
const ARCH_FORMS = [
  [/stair/, [6, 6]],
  [/facade/, [10, 8]],
  [/door/, [4, 3.5]],
  [/gate/, [8, 6]],
  [/footing|lip/, [8, 4]],
  [/.*/, [9, 5]], // small structures: stable, lockhouse, foundry, wharf
];
const ENV_STRUCTURES = [/arch|pier|spout|column|rib|mouth|stack|shelf|lip|eave|escape|fragment/];
const ENV_STRUCTURE_SCALE = [
  [/column|stack|pier/, [12, 12]],
  [/arch|rib/, [11, 11]],
  [/.*/, [8, 8]],
];
const ENV_OBJECT_SCALE = [
  [/bill_board/, [5, 5]],
  [/bollard|milepost|waystone|cairn|toll|ward_stone|lock/, [2, 2]],
  [/.*/, [2.5, 2.5]], // gutter_mouth, lantern_bracket, court_cobble, salt_verge
];
const FLORA_TREES = [/willow|pine|fig|oak|cypress|linden|cottonwood|plane/];
const FLORA_GROUND_SCALE = [
  [/vine/, [6, 6]],
  [/thorn|scrub|sage/, [3, 3]],
  [/.*/, [2, 2]], // reed, fern, moss, grass, stubble
];

function pick(table, id) {
  for (const [re, v] of table) if (re.test(id)) return v;
  return table[table.length - 1][1];
}

async function main() {
  const args = parseArgs(process.argv);
  const bind = JSON.parse(await readFile(args.bind, "utf8"));
  const organic = JSON.parse(await readFile(args.organic, "utf8"));
  const assets = organic.assets ?? {};

  const existing = new Map(bind.rows.map((r) => [r.id, r]));
  const newRows = [];
  const reasons = [];

  for (const [id, a] of Object.entries(assets)) {
    if (existing.has(id)) continue;
    const cat = a.category;
    if (cat === "monsters" || cat === "fauna") {
      reasons.push({ id, category: cat, worlds: a.worldIds ?? [] });
      continue;
    }
    const worlds = a.worldIds ?? [];
    for (const world of worlds) {
      const hub = world === "Hub";
      let row;
      if (cat === "architecture") {
        const [max, colH] = pick(ARCH_FORMS, id);
        row = { id, world, role: "hero", maxDimension: max, colliderHeight: colH, snapM: 4, colliders: "mesh", law: hub ? "outside_42m" : "outside_hub_disk" };
      } else if (cat === "environment") {
        const structure = ENV_STRUCTURES.some((re) => re.test(id));
        const [max, colH] = structure ? pick(ENV_STRUCTURE_SCALE, id) : pick(ENV_OBJECT_SCALE, id);
        const courtGround = /cobble|verge|bracket/.test(id);
        row = { id, world, role: "landmark", maxDimension: max, colliderHeight: colH, snapM: structure ? 4 : 1, colliders: structure ? "mesh" : "box", law: hub ? (courtGround ? "inside_42m" : "outside_42m") : "outside_hub_disk" };
      } else if (cat === "flora") {
        const tree = FLORA_TREES.some((re) => re.test(id));
        const [max, colH] = tree ? [10.5, 10.5] : pick(FLORA_GROUND_SCALE, id);
        row = { id, world, role: "flora", maxDimension: max, colliderHeight: colH, snapM: 1, colliders: tree ? "trunk" : "box", law: hub ? "inside_42m" : "outside_hub_disk" };
      }
      row.note = `CP-06 convention row (2026-12-01): form-class scale and law per the bind file's authored trios; sizes are placement decisions (meshes are normalized unit boxes).`;
      newRows.push(row);
    }
  }

  const out = {
    schema: bind.schema,
    note: bind.note + " CP-06 (2026-12-01, B4): this file was carried into the repo from the generation checkout and completed — the 30 authored rows stand verbatim; convention rows (marked in their notes) cover every remaining non-creature organic; monsters and fauna carry stated reasons in the CP-06 coverage census instead of rows, as the BindRow role vocabulary has no creature role.",
    rows: [...bind.rows, ...newRows],
  };
  await writeFile(args.out, JSON.stringify(out, null, 2) + "\n");

  const ruled = new Set(out.rows.map((r) => r.id));
  const census = [
    "# CP-06 coverage census — Organic placement tables (B4, 2026-12-01)",
    "",
    `Total organics (ORGANIC_MANIFEST.json): ${Object.keys(assets).length}`,
    `Ruled (at least one placement row): ${ruled.size}`,
    `Reasoned (no row, stated reason): ${reasons.length}`,
    `Uncovered: ${Object.keys(assets).length - ruled.size - reasons.length}`,
    "",
    "## Stated reasons (no placement row)",
    "",
    "Monsters and fauna carry no OrganicKit placement row: the BindRow role",
    "vocabulary (hero | landmark | flora) has no creature role, and creatures",
    "place through the Evo creature systems, not OrganicKit placement. A flora",
    "row for a creature would be a fake rule, so the done-test's stated-reason",
    "leg is used for all 21:",
    "",
    ...reasons.map((r) => `- ${r.id} (${r.category}; worlds: ${r.worlds.join(", ")})`),
    "",
    "## Provenance",
    "",
    "- 30 rows: hand-authored in the generation checkout, carried verbatim.",
    `- ${newRows.length} rows: CP-06 convention rows (marked in their notes),`,
    "  authored by the conventions extracted from the 30 (see author-bind.mjs).",
    "- Cross-world (ix_*) pieces carry one row per worldId.",
    "",
  ].join("\n");
  await writeFile(args.census, census);
  console.log(JSON.stringify({ rows_total: out.rows.length, rows_new: newRows.length, ruled_ids: ruled.size, reasoned: reasons.length }, null, 2));
}

main().catch((err) => { console.error(`author-bind: ${err.message}`); process.exit(1); });
