
// CP-INT-02 room props dressing (S10). Assigns real HubKit manifest
// rows to the furniture slots of a CP-INT-01 layout. Matching rule
// (deterministic, stated): a furniture name matches a row when a
// furniture token equals a stem token of a furniture/props-family
// row (CP-08 classifyHubKitRow); first match in sorted-stem order
// wins. Licence is carried verbatim; blocked_pending rows are
// excluded and counted, never assigned. Unmatched furniture is a
// named gap, not substituted. Output is assignment DATA (slot
// indices), not a placed scene. Behind cf.content.roomProps (OFF).
import { classifyHubKitRow } from "./concordia-hubkit-families.js";
const PROP_FAMILIES = new Set(["furniture", "props"]);
function tokens(s) {
  return String(s ?? "").toLowerCase().split(/[_\\-\\s]+/)
    .map((t) => t.replace(/\\d+$/, "")).filter(Boolean);
}
export function assignRoomProps(layout, manifestRows = []) {
  const rows = Array.isArray(manifestRows) ? manifestRows : [];
  let blockedExcluded = 0;
  const candidates = [];
  for (const row of rows) {
    const c = classifyHubKitRow(row);
    if (c.blocked) { blockedExcluded++; continue; }
    if (!PROP_FAMILIES.has(c.family)) continue;
    candidates.push({ stem: c.stem, family: c.family,
      license_class: c.license_class, source: c.source,
      stemTokens: tokens(c.stem) });
  }
  candidates.sort((a, b) => a.stem.localeCompare(b.stem));
  const rooms = layout?.rooms ?? [];
  const assignments = [], gaps = [];
  for (const room of rooms) {
    (room.furniture ?? []).forEach((furniture, slot) => {
      const ft = tokens(furniture);
      const hit = candidates.find((c) =>
        ft.some((t) => c.stemTokens.includes(t)));
      if (hit) {assignments.push({ roomId: room.roomId, slot, furniture,
        stem: hit.stem, family: hit.family,
        license_class: hit.license_class, source: hit.source,
        claim: "prop assignment data; not placed in a scene" });}
      else {gaps.push({ roomId: room.roomId, slot, furniture,
        reason: "no non-blocked HubKit furniture/props stem token match" });}
    });
  }
  const slots = rooms.reduce((n, r) => n + (r.furniture ?? []).length, 0);
  return { assignments, gaps,
    counts: { manifestRows: rows.length, candidates: candidates.length,
      blockedExcluded, rooms: rooms.length, slots,
      assigned: assignments.length, gaps: gaps.length,
      reconciles: assignments.length + gaps.length === slots },
    provenance: "HubKit manifest rows via CP-08 classification; licence verbatim" };
}
