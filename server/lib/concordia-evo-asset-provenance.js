
// CI-06 crafted/looted -> evo-asset provenance records. A record
// is created only from a real craft or loot event shape carrying
// item + source ids; unknown kinds and missing ids are refused,
// never backfilled. Licence class is inherited from the source
// artifact via classifyProvenance and is never upgraded:
// blocked_pending/unknown records are non-tradeable and say so.
// Record-only: nothing is minted, listed, or sold here
// (moneyMoved 0); evo-asset minting is a later gated step.
// Behind cf.economy.evoAssetProvenance (default OFF).
import { createHash } from "node:crypto";
import { classifyProvenance } from "./asset-license-gate.js";
const KINDS = new Set(["craft", "loot"]);
export function provenanceRecord(event) {
  const kind = event?.kind ?? event?.type;
  if (!KINDS.has(kind))
    {return { ok: false, reason: "unknown-event-kind-refused",
      kind: kind ?? null };}
  const itemId = event.itemId ?? event.item_id;
  const sourceId = event.sourceId ?? event.recipeId ?? event.speciesId
    ?? event.deathId ?? null;
  if (!itemId || !sourceId)
    {return { ok: false, reason: "missing-item-or-source-id-honest" };}
  const c = classifyProvenance(event.artifact ?? { meta: event.meta ?? {} });
  const material = [kind, itemId, sourceId,
    event.actorId ?? "", event.eventId ?? ""].join("|");
  const recordId = "evo_" + createHash("sha256")
    .update(material).digest("hex").slice(0, 16);
  return { ok: true, record: { recordId, origin: kind, itemId,
    sourceId, actorId: event.actorId ?? null,
    licenseClass: c.licenseClass,
    tradeable: c.licenseClass === "tradeable",
    tradeableReason: c.licenseClass === "tradeable" ? null
      : `licence-${c.licenseClass}-inherited-not-upgraded`,
    recordOnly: true, minted: false, moneyMoved: 0 } };
}
export function provenanceRecords(events = []) {
  const records = [], refused = [], seen = new Set();
  for (const e of events) {
    const r = provenanceRecord(e);
    if (!r.ok) { refused.push({ reason: r.reason }); continue; }
    if (seen.has(r.record.recordId)) {
      refused.push({ reason: "duplicate-event-record",
        recordId: r.record.recordId }); continue;
    }
    seen.add(r.record.recordId); records.push(r.record);
  }
  return { records, refused, empty: records.length === 0,
    emptyReason: records.length === 0
      ? "no-craft-or-loot-events-honest-empty" : null };
}
