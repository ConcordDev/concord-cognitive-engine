
// SY-C15 damage numbers (pure aggregation/format; HUD renders).
// Numbers come ONLY from real hit events (combat:hit shape:
// attackerId, victimId, damage, isCrit — event-shapes.js). Rapid
// hits on the same victim inside the aggregation window merge into
// one number (sum, crit if any crit); zero/invalid damage events
// produce no number. Accessibility: settings.enabled=false yields
// no numbers at all; reducedMotion yields static (non-animated)
// presentation metadata. Window has no source value: tuningPending.
// Behind cf.hud.damageNumbers (default OFF).
export const DAMAGE_NUMBER_TUNING = Object.freeze({
  aggregateWindowMs: 350, // proposal
  tuningPending: true,
});
export function aggregateDamageNumbers(events = [],
  { settings = {}, tuning = DAMAGE_NUMBER_TUNING } = {}) {
  if (settings.enabled === false) return [];
  const sorted = events
    .filter((e) => e && typeof e.victimId === "string"
      && Number.isFinite(e.damage) && e.damage > 0
      && Number.isFinite(e.tsMs))
    .slice().sort((a, b) => a.tsMs - b.tsMs);
  const out = []; const open = new Map(); // victimId -> open group
  for (const e of sorted) {
    const last = open.get(e.victimId);
    if (last && e.tsMs - last.lastTsMs <= tuning.aggregateWindowMs) {
      last.total += e.damage; last.hits += 1;
      last.isCrit = last.isCrit || !!e.isCrit;
      last.lastTsMs = e.tsMs;
    } else {
      const group = { victimId: e.victimId, total: e.damage, hits: 1,
        isCrit: !!e.isCrit, firstTsMs: e.tsMs, lastTsMs: e.tsMs };
      out.push(group); open.set(e.victimId, group);
    }
  }
  return out.map((n) => ({
    victimId: n.victimId, hits: n.hits, isCrit: n.isCrit,
    // Display rounding only; total stays exact.
    text: `${Math.round(n.total)}${n.isCrit ? "!" : ""}`,
    total: n.total, firstTsMs: n.firstTsMs, lastTsMs: n.lastTsMs,
    animated: settings.reducedMotion !== true,
    tuningPending: true,
  }));
}
