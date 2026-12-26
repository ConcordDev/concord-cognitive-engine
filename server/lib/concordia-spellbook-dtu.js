
// CI-07 spell-book DTU publish/sell/use. Publish runs the licence
// gate (marketplaceLicenseDenial, forced enabled here so the flag
// state of FF_ASSET_LICENSE_GATE cannot silently waive it) and
// requires at least one real spell row that SY-C37 normalizeSpell
// accepts — an empty or invalid spellbook publishes nothing.
// Sell is a record-only intent in the CI-04 storefront shape:
// moneyMoved 0, no Concord Coin collected while money is off.
// Use validates ownership and that the spell exists in the book's
// real spell data. Behind cf.economy.spellbookDtu (default OFF).
import { marketplaceLicenseDenial, classifyProvenance }
  from "./asset-license-gate.js";
import { normalizeSpell } from "./concordia-spellcasting.js";
export function spellbookSpells(dtu) {
  const rows = dtu?.data?.spells ?? dtu?.meta?.spells ?? [];
  const spells = [], invalid = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const s = normalizeSpell(row);
    if (s) spells.push(s); else invalid.push(row?.id ?? null);
  }
  return { spells, invalid };
}
export function publishSpellbook(dtu) {
  if (!dtu?.id) return { ok: false, reason: "missing-dtu-id" };
  const denial = marketplaceLicenseDenial(dtu, { enabled: true });
  if (denial) {return { ok: false, dtuId: dtu.id,
    reason: denial.code ?? "licence-denied", denial };}
  const { spells, invalid } = spellbookSpells(dtu);
  if (spells.length === 0)
    {return { ok: false, dtuId: dtu.id,
      reason: "no-valid-spells-honest-empty", invalid };}
  return { ok: true, dtuId: dtu.id, published: true,
    spellIds: spells.map((s) => s.id), invalidSpellIds: invalid,
    licenseClass: classifyProvenance(dtu).licenseClass,
    recordOnly: true, moneyMoved: 0 };
}
export function sellSpellbookIntent(dtu, { buyerId, price = 0 } = {}) {
  const pub = publishSpellbook(dtu);
  if (!pub.ok) return { ...pub, moneyMoved: 0 };
  if (!buyerId) return { ok: false, reason: "missing-buyer", moneyMoved: 0 };
  return { ok: true, dtuId: dtu.id, buyerId,
    status: price === 0 ? "recorded_free" : "recorded_money_off",
    recordOnly: true, moneyMoved: 0, ccMoved: 0,
    note: "licence intent recorded; no Concord Coin collected "
      + "while money is off (CI-04 storefront shape)" };
}
export function useSpellbook(dtu, { userId, spellId } = {}) {
  if (!dtu?.id) return { ok: false, reason: "missing-dtu-id" };
  const ownerId = dtu.ownerId ?? dtu.owner_id ?? dtu.meta?.ownerId ?? null;
  if (!ownerId)
    {return { ok: false, reason: "owner-unknown-honest-refusal" };}
  if (userId !== ownerId)
    {return { ok: false, reason: "not-owner", ownerId };}
  const { spells } = spellbookSpells(dtu);
  const spell = spells.find((s) => s.id === spellId);
  if (!spell)
    {return { ok: false, reason: spells.length === 0
      ? "spellbook-empty-honest" : "unknown-spell", spellId };}
  return { ok: true, dtuId: dtu.id, spell,
    castPath: "SY-C37 spellcasting cast() with caller pools" };
}
