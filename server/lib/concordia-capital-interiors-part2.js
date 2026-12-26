
// CP-W22 interiors part 2 + Seven Spokes Inn. Part 2 is exactly
// the B11 CP-W21 part-2 queue: re-running capitalInteriorsPart1
// over Ruins+Sundering specs derives the queue (6 sovereign-ruins
// capitals; part 1 took the 8 fantasy capitals by land/visit
// order) — queue ids are matched back to their real specs and fed
// through the same programme/grammar, so part1+part2 = 14 with
// none dropped or duplicated. Seven Spokes Inn: the real hub zone
// row (content/world/concordia-hub/zones.json, sanctuary rules)
// plus the inn blueprint room kinds (building-interiors.js)
// through CP-INT-01 grammar. Generated layout DATA only; editor
// placement proof-blocked-editor, no placed/authored claim.
// Behind cf.content.capitalInteriorsPart2 (default OFF).
import { capitalInteriorsPart1, ANCHOR_ROOM }
  from "./concordia-capital-interiors.js";
import { generateInterior, validateInterior }
  from "./concordia-interior-grammar.js";
import { BUILDING_ROOM_BLUEPRINTS } from "./building-interiors.js";
export { ANCHOR_ROOM };
function seedFor(id) {
  let h = 0x811c9dc5;
  for (const ch of String(id)) { h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}
export function capitalInteriorsPart2(landDocs = []) {
  const part1 = capitalInteriorsPart1(landDocs);
  const queueIds = new Set(part1.part2Queue.map((q) => q.countryId));
  const queueDocs = (Array.isArray(landDocs) ? landDocs : [])
    .map((doc) => ({ land: doc.land,
      settlements: (doc.settlements ?? [])
        .filter((s) => queueIds.has(s.countryId)) }))
    .filter((d) => d.settlements.length);
  const part2 = capitalInteriorsPart1(queueDocs, queueIds.size);
  return { interiors: part2.interiors,
    counts: { capitals: part1.counts.capitals,
      part1: part1.counts.part1, part2: part2.interiors.length,
      part2Queued: part1.counts.part2Queued,
      valid: part2.interiors.filter((i) => i.validation.ok).length,
      reconciles: part1.counts.part1 + part2.interiors.length
        === part1.counts.capitals },
    queueSource: "B11 CP-W21 part2Queue re-derived from real specs",
    placement: "proof-blocked-editor",
    claim: "interior layout data; not placed in editor" };
}
export function sevenSpokesInn(zoneRow = null) {
  if (!zoneRow || zoneRow.name !== "The Seven Spokes Inn")
    {return { ok: false, reason: "seven-spokes-zone-row-not-supplied",
      note: "real row is content/world/concordia-hub/zones.json; none invented" };}
  const roomKinds = (BUILDING_ROOM_BLUEPRINTS.inn ?? [])
    .map((r) => r.room_type);
  const gen = generateInterior(
    { seed: seedFor(zoneRow.name), roomKinds });
  const validation = gen.ok
    ? (() => { const v = validateInterior(gen.layout);
        return { ok: v.valid, problems: v.problems,
          counts: v.counts }; })()
    : { ok: false, problems: [gen.reason] };
  return { ok: gen.ok && validation.ok, name: zoneRow.name,
    kind: zoneRow.kind ?? null,
    at: { x: zoneRow.x ?? null, z: zoneRow.z ?? null,
      radius: zoneRow.radius ?? null },
    rules: zoneRow.rules ?? null,
    sanctuary: zoneRow.kind === "sanctuary"
      && zoneRow.rules?.combat === false
      && zoneRow.rules?.pvp === false,
    programme: { roomKinds,
      rule: "inn blueprint room kinds via CP-INT-01 grammar; generated layout, not authored interior" },
    layout: gen.ok ? gen.layout : null, validation,
    placement: "proof-blocked-editor",
    claim: "inn layout data; not placed in editor" };
}
