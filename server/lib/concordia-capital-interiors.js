
// CP-W21 interiors, capitals part 1 (S8). Capitals are the real
// CP-01 settlement specs of Sovereign Ruins + The Sundering
// (fantasy), ordered by land then preferredVisitOrder; part 1 is
// the first 8, the rest are named as the part-2 queue (not dropped).
// Room programme derivation rule (stated, generated — not authored):
// city_hall blueprint room types (building-interiors.js) form the
// civic core; each district anchor kind adds its room kind
// (trade_zone -> market_stall, lore_anchor -> library). Layouts come
// from the CP-INT-01 grammar (template dimensions/furniture only).
// Layout DATA only; editor placement is proof-blocked-editor.
// Behind cf.content.capitalInteriors (default OFF).
import { generateInterior, validateInterior }
  from "./concordia-interior-grammar.js";
import { BUILDING_ROOM_BLUEPRINTS } from "./building-interiors.js";
export const ANCHOR_ROOM = Object.freeze({
  trade_zone: "market_stall", lore_anchor: "library" });
function seedFor(id) {
  let h = 0x811c9dc5;
  for (const ch of String(id)) { h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}
export function capitalInteriorsPart1(landDocs = [], partSize = 8) {
  const capitals = [];
  for (const doc of landDocs)
    {for (const s of doc?.settlements ?? [])
      {capitals.push({ land: doc.land ?? s.land, spec: s });}}
  capitals.sort((a, b) => String(a.land).localeCompare(String(b.land))
    || (a.spec.preferredVisitOrder ?? 999)
       - (b.spec.preferredVisitOrder ?? 999)
    || String(a.spec.countryId).localeCompare(String(b.spec.countryId)));
  const part1 = capitals.slice(0, partSize);
  const queue = capitals.slice(partSize);
  const interiors = part1.map(({ land, spec }) => {
    const civic = (BUILDING_ROOM_BLUEPRINTS.city_hall ?? [])
      .map((r) => r.room_type);
    const districtRooms = [...new Set((spec.npcAnchors ?? [])
      .map((a) => ANCHOR_ROOM[a.kind]).filter(Boolean))].sort();
    const unmapped = [...new Set((spec.npcAnchors ?? [])
      .map((a) => a.kind).filter((k) => !ANCHOR_ROOM[k]))];
    const roomKinds = [...civic, ...districtRooms];
    const gen = generateInterior(
      { seed: seedFor(spec.countryId), roomKinds });
    return { countryId: spec.countryId, land,
      capitalName: spec.capital?.name ?? null,
      programme: { civicCore: civic, districtRooms,
        unmappedAnchorKinds: unmapped,
        rule: "city_hall blueprint + anchor-kind rooms; generated programme, not authored" },
      layout: gen.ok ? gen.layout : null,
      validation: gen.ok ? (() => { const v = validateInterior(gen.layout);
          return { ok: v.valid, problems: v.problems, counts: v.counts }; })()
        : { ok: false, problems: [gen.reason] },
      claim: "interior layout data; not placed in editor" };
  });
  return { interiors,
    part2Queue: queue.map(({ land, spec }) =>
      ({ countryId: spec.countryId, land,
         capitalName: spec.capital?.name ?? null })),
    counts: { capitals: capitals.length, part1: interiors.length,
      part2Queued: queue.length,
      valid: interiors.filter((i) => i.validation.ok).length },
    placement: "proof-blocked-editor" };
}
