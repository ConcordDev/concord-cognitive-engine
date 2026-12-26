
// SY-C14 enemy health bars (pure derivation; HUD renders).
// The bar derives ONLY from server-supplied hp/maxHp (combat:hit
// event shape carries targetHealth/targetMaxHealth — see
// server/lib/event-shapes.js). Missing/invalid server hp = bar
// hidden with a named reason; hp is NEVER invented or estimated
// client-side. Ghost (recent-damage) fraction derives from the
// previous server value only. Behind cf.hud.enemyHealthBars
// (default OFF); flag off = no bars (legacy).
export function deriveHealthBar({ hp, maxHp, previousHp = null,
  showAtFull = false } = {}) {
  if (!Number.isFinite(hp) || !Number.isFinite(maxHp) || maxHp <= 0)
    {return { visible: false, reason: "no-server-hp" };}
  const clampedHp = Math.min(maxHp, Math.max(0, hp));
  const fraction = clampedHp / maxHp;
  if (clampedHp <= 0) {return { visible: false, reason: "dead",
    fraction: 0, hp: 0, maxHp };}
  if (fraction >= 1 && !showAtFull)
    {return { visible: false, reason: "full-hp", fraction: 1, hp: clampedHp, maxHp };}
  let ghostFraction = fraction;
  if (Number.isFinite(previousHp) && previousHp > clampedHp)
    {ghostFraction = Math.min(1, Math.max(fraction, previousHp / maxHp));}
  return { visible: true, fraction, ghostFraction,
    hp: clampedHp, maxHp,
    // Display rounding only; fraction stays exact for the fill.
    label: `${Math.ceil(clampedHp)} / ${Math.ceil(maxHp)}` };
}
/** Batch derivation for a target list; order preserved, ids echoed. */
export function deriveHealthBars(targets = [], opts = {}) {
  return targets.map((t) => ({ id: t?.id ?? null,
    ...deriveHealthBar({ hp: t?.hp, maxHp: t?.maxHp,
      previousHp: t?.previousHp, ...opts }) }));
}
