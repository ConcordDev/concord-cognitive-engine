// CP-01 settlement compiler: compiles the 70 Canon countries
// (Resources/Concordia/Canon/<land>/countries.json) into deterministic
// settlement specs at Resources/Concordia/World/<land>/settlements.json.
// Every field is derived from the source row: capital + gate anchor,
// grammar = theme, NPC anchors = anchors[], neighbour roads = edges to
// the countries named in disputed_border (the only neighbour relation in
// the data — where it is null, roads are honestly empty, never invented).
// Output is sorted and stable: re-running produces byte-identical files.
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";

export const LAND_FOLDERS = [
  "concord-link-frontier", "crime", "cyber", "fantasy", "lattice-crucible",
  "sere", "sovereign-ruins", "superhero", "tunya",
];

export function compileLand(folder, countries) {
  const byId = new Map(countries.map((c) => [c.country_id, c]));
  const specs = countries.map((c) => {
    const anchors = Array.isArray(c.anchors) ? c.anchors : [];
    // Entry anchor: the *_gate anchor where the data has one (62/70);
    // 8 Tunya countries name their entry as the capital anchor instead
    // (threshold/forge/crash-site…) — recorded with its source, never
    // relabelled as a gate the data does not name.
    const gateAnchor = anchors.find((a) => a && typeof a.id === "string" && a.id.endsWith("_gate"));
    const capitalAnchor = !gateAnchor && c.capital
      ? anchors.find((a) => a && a.name === c.capital.name) : null;
    const gate = gateAnchor || capitalAnchor || null;
    const gateSource = gateAnchor ? "gate_anchor" : capitalAnchor ? "capital_anchor" : null;
    const neighbours = Array.isArray(c.disputed_border) ? c.disputed_border : [];
    const roads = neighbours
      .filter((id) => byId.has(id))
      .map((id) => ({
        to: id,
        fromCapital: c.capital ? { x: c.capital.x, z: c.capital.z } : null,
        toCapital: byId.get(id).capital
          ? { x: byId.get(id).capital.x, z: byId.get(id).capital.z } : null,
        source: "disputed_border",
      }))
      .sort((a, b) => a.to.localeCompare(b.to));
    const unknownNeighbours = neighbours.filter((id) => !byId.has(id)).sort();
    return {
      countryId: c.country_id,
      factionId: c.faction_id ?? null,
      name: c.name,
      land: folder,
      grammar: c.theme ?? null,
      techLevel: c.tech_level ?? null,
      magicLevel: c.magic_level ?? null,
      capital: c.capital ? { name: c.capital.name, x: c.capital.x, z: c.capital.z } : null,
      gate: gate ? { id: gate.id, name: gate.name, x: gate.x, z: gate.z, source: gateSource } : null,
      npcAnchors: anchors
        .map((a) => ({ id: a.id, name: a.name, x: a.x, z: a.z, kind: a.kind ?? null }))
        .sort((a, b) => String(a.id).localeCompare(String(b.id))),
      territoryRadius: typeof c.territory_radius === "number" ? c.territory_radius : null,
      preferredVisitOrder: c.preferred_visit_order ?? null,
      neighbourRoads: roads,
      unknownNeighbours, // named, never dropped silently or invented
    };
  }).sort((a, b) => a.countryId.localeCompare(b.countryId));
  return {
    kind: "concordia-settlements/v1",
    land: folder,
    source: `Resources/Concordia/Canon/${folder}/countries.json`,
    count: specs.length,
    settlements: specs,
  };
}

export function compileAll(canonRoot) {
  const out = new Map();
  let total = 0;
  for (const folder of LAND_FOLDERS) {
    const doc = JSON.parse(fs.readFileSync(path.join(canonRoot, folder, "countries.json"), "utf8"));
    const compiled = compileLand(folder, doc.countries);
    total += compiled.count;
    out.set(folder, compiled);
  }
  return { lands: out, total };
}

export function render(compiled) {
  return JSON.stringify(compiled, null, 2) + "\n";
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const res = path.join(root, "apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia");
  const { lands, total } = compileAll(path.join(res, "Canon"));
  const check = process.argv.includes("--check");
  let drift = 0;
  for (const [folder, compiled] of lands) {
    const dest = path.join(res, "World", folder, "settlements.json");
    const text = render(compiled);
    if (check) {
      const current = fs.existsSync(dest) ? fs.readFileSync(dest, "utf8") : null;
      if (current !== text) { console.error(`DRIFT ${folder}`); drift++; }
    } else {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, text);
    }
    console.log(`${folder}: ${compiled.count} settlements`);
  }
  console.log(`total: ${total} settlements across ${lands.size} lands`);
  if (total !== 70) { console.error(`FAIL expected 70 countries, compiled ${total}`); process.exit(1); }
  if (drift) { console.error(`FAIL ${drift} land file(s) drifted from compiler output`); process.exit(1); }
}
