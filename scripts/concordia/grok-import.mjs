// CP-03 Grok slice inventory + structured import.
// Plan home: ~/.zuko/grok-slices/out/S01…S24 -> Canon/<land>/grok/*.json.
// Measured 2026-12-24 on this VM: that directory does not exist and no
// slice files are in the repo — inventory reports NOT FOUND honestly
// (0/24), it does not fabricate slices. The importer is real and tested
// against labelled TEST fixtures: when the slices land (Mac seat), point
// --from at them and each slice parses to counts of
// creatures/quests/npcs/politics with schema errors named per entry.
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";

// Slice -> home land, from CONCORDIA_PLAN §6 (Grok slices -> homes).
export const SLICE_HOMES = {
  S01: "concordia-hub", S02: "concordia-hub", S03: "fantasy", S04: "fantasy",
  S05: "tunya", S06: "tunya", S07: "sovereign-ruins", S08: "sovereign-ruins",
  S09: "crime", S10: "crime", S11: "cyber", S12: "cyber",
  S13: "concord-link-frontier", S14: "concord-link-frontier",
  S15: "superhero", S16: "superhero", S17: "lattice-crucible", S18: "lattice-crucible",
  S19: "sere", S20: "sere", S21: "concordia-hub", S22: "concordia-hub",
  S23: "concordia-hub", S24: "concordia-hub",
};
export const CATEGORIES = ["creatures", "quests", "npcs", "politics"];

/** Validate one parsed slice doc. Entries need a string id or name;
 * unknown categories are named, not dropped. */
export function validateSlice(id, doc) {
  const errors = [], counts = {};
  if (!doc || typeof doc !== "object" || Array.isArray(doc))
    return { id, ok: false, counts, errors: ["slice doc is not an object"] };
  for (const key of Object.keys(doc))
    if (!CATEGORIES.includes(key) && !["slice", "title", "land", "notes"].includes(key))
      errors.push(`unknown category "${key}" (named, not imported)`);
  for (const cat of CATEGORIES) {
    const list = doc[cat];
    if (list == null) { counts[cat] = 0; continue; }
    if (!Array.isArray(list)) { errors.push(`${cat} is not an array`); counts[cat] = 0; continue; }
    counts[cat] = list.length;
    list.forEach((e, i) => {
      if (!e || typeof e !== "object") errors.push(`${cat}[${i}] is not an object`);
      else if (typeof (e.id ?? e.name) !== "string" || !(e.id ?? e.name))
        errors.push(`${cat}[${i}] has no string id/name`);
    });
  }
  return { id, land: SLICE_HOMES[id] ?? null, ok: errors.length === 0, counts, errors };
}

/** Inventory a directory of S01…S24 (.json files or folders with
 * slice.json). Missing slices are listed missing — never invented. */
export function inventorySlices(dir) {
  const found = [], missing = [];
  for (const id of Object.keys(SLICE_HOMES)) {
    const candidates = [path.join(dir, `${id}.json`), path.join(dir, id, "slice.json"),
      path.join(dir, id.toLowerCase() + ".json")];
    const file = candidates.find((c) => fs.existsSync(c));
    if (!file) { missing.push(id); continue; }
    let doc;
    try { doc = JSON.parse(fs.readFileSync(file, "utf8")); }
    catch (e) { found.push({ id, land: SLICE_HOMES[id], ok: false, counts: {}, errors: [`unparseable: ${e.message}`] }); continue; }
    found.push({ ...validateSlice(id, doc), file });
  }
  return { dir, exists: fs.existsSync(dir), found, missing,
    totals: Object.fromEntries(CATEGORIES.map((c) =>
      [c, found.reduce((n, s) => n + (s.counts?.[c] || 0), 0)])) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fromIdx = process.argv.indexOf("--from");
  const dir = fromIdx >= 0 ? process.argv[fromIdx + 1]
    : path.join(process.env.HOME || "~", ".zuko/grok-slices/out");
  const inv = inventorySlices(dir);
  if (!inv.exists) console.log(`NOT FOUND: ${dir} does not exist on this machine (0/24 slices)`);
  for (const s of inv.found)
    console.log(`${s.id} -> ${s.land}: ${JSON.stringify(s.counts)}${s.errors.length ? " ERRORS " + s.errors.join("; ") : ""}`);
  console.log(`found ${inv.found.length}/24, missing ${inv.missing.length}: ${inv.missing.join(" ") || "none"}`);
  console.log(`totals ${JSON.stringify(inv.totals)}`);
  if (inv.found.some((s) => !s.ok)) process.exit(1);
}
