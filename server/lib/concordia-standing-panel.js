
// AD-A25 standing panel (per country). Countries are the real
// canon rows (Canon/*/countries.json — 70 across 9 worlds, pin
// counts them); standing joins by faction_id to faction-reputation
// scores and derives tier/rank with that module's real thresholds
// (scoreToTier/rankLetterFor). A country with no reputation record
// shows score null and a neutral-labelled no-record state — the
// neutral tier label is presentation, no score is invented.
// Behind cf.standing.panel (default OFF).
import { scoreToTier, rankLetterFor } from "./faction-reputation.js";
export function standingPanel({ countries = [],
  reputations = {} } = {}) {
  const rows = [];
  for (const c of countries) {
    if (!c?.country_id) continue;
    const rep = reputations[c.faction_id] ?? reputations[c.country_id]
      ?? null;
    const score = Number.isFinite(rep?.score) ? rep.score
      : Number.isFinite(rep) ? rep : null;
    rows.push({ countryId: c.country_id, name: c.name ?? null,
      worldId: c.world_id ?? c.worldId ?? null,
      factionId: c.faction_id ?? null, capital: c.capital ?? null,
      score,
      tier: score === null ? "neutral" : scoreToTier(score),
      rank: score === null ? null : rankLetterFor(score),
      hasRecord: score !== null,
      label: score === null ? "no-record-neutral-labelled" : "recorded",
      invented: false });
  }
  rows.sort((a, b) => String(a.worldId).localeCompare(String(b.worldId))
    || a.countryId.localeCompare(b.countryId));
  return { rows, count: rows.length,
    recorded: rows.filter((r) => r.hasRecord).length,
    noRecord: rows.filter((r) => !r.hasRecord).length,
    empty: rows.length === 0,
    emptyReason: rows.length === 0 ? "no-country-rows-honest-empty" : null };
}
export function standingForCountry(panel, countryId) {
  const row = panel?.rows?.find((r) => r.countryId === countryId);
  return row ?? { countryId, hasRecord: false, score: null,
    tier: "neutral", label: "unknown-country-no-record", invented: false };
}
