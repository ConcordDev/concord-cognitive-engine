
// SY-C35 loot drops, server only (seeded, auditable roll).
// Drop tables are the real per-species tables in
// server/lib/ecosystem/loot-tables.js (LOOT_TABLES: {item, qtyRange,
// rarity, chance} per species, also used by fauna-spawner/butcher).
// The roll is seeded from (seed + deathId) via sha256 -> mulberry32, so
// the same death re-rolls identically and any drop can be audited from
// its record {seed, deathId, speciesId, drops, rolledBy:"server"}.
// Unknown species has no table: drops:null + tuning-pending named —
// a table is never invented. A client-supplied roll/drops payload is
// refused by name; the client never rolls. Behind cf.loot.drops
// (default OFF).
import { createHash } from "node:crypto";
import { LOOT_TABLES } from "./ecosystem/loot-tables.js";
export function seededRng(seedMaterial) {
  let a = parseInt(createHash("sha256").update(String(seedMaterial))
    .digest("hex").slice(0, 8), 16) >>> 0;
  return function rng() { // mulberry32
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function rollServerLoot({ speciesId, seed, deathId,
  clientDrops = null, rolledBy = "server" } = {}) {
  if (rolledBy !== "server" || clientDrops !== null)
    {return { ok: false, reason: "client-roll-refused",
      note: "loot rolls server-side only; client payload ignored by refusal" };}
  if (!speciesId || !deathId || seed === undefined || seed === null)
    {return { ok: false, reason: "speciesId-seed-deathId-required" };}
  const table = LOOT_TABLES[speciesId];
  if (!table)
    {return { ok: false, reason: "no-loot-table", speciesId, drops: null,
      tuningPending: true,
      note: "no authored drop table for species; none invented" };}
  const rng = seededRng(seed + "\u0000" + deathId + "\u0000" + speciesId);
  const drops = [];
  for (const entry of table) {
    if (rng() >= entry.chance) continue;
    const [min, max] = entry.qtyRange;
    const quantity = min + Math.floor(rng() * (max - min + 1));
    drops.push({ item_id: entry.item, quantity, rarity: entry.rarity });
  }
  return { ok: true, speciesId, deathId, seed, drops,
    audit: { seed, deathId, speciesId, rolledBy: "server",
      tableSize: table.length, dropCount: drops.length } };
}
export function knownSpecies() { return Object.keys(LOOT_TABLES).sort(); }
