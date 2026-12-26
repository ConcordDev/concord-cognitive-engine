
// SY-C31 boss presenter + bar. The bar derives ONLY from
// server-supplied hp/maxHp via the SY-C14 health-bar derivation;
// phases come ONLY from a server-supplied phase table
// ([{atFraction, label}] descending thresholds) — with no table the
// encounter is honestly single-phase, no phase boundaries invented.
// Boss registry reality (B10 CP-05): no authored creature row
// carries a boss flag and Meshy bosses are licence-blocked, so a
// null boss presents hidden with that named reason. Presenter is a
// pure state machine (hidden/intro/active/phase-change/defeated);
// rendering is runner work and SY-C24 is the cross-lane editor dep
// (proof-blocked-runner). Behind cf.hud.bossPresenter (default OFF).
import { deriveHealthBar } from "./concordia-health-bar.js";
export function bossPhase(phases, fraction) {
  if (!Array.isArray(phases) || !phases.length)
    {return { phaseIndex: 0, label: null,
      note: "no server phase table; single-phase, none invented" };}
  const sorted = [...phases]
    .filter((p) => Number.isFinite(p?.atFraction))
    .sort((a, b) => b.atFraction - a.atFraction);
  let idx = 0;
  for (const p of sorted) if (fraction <= p.atFraction) idx++;
  return { phaseIndex: idx,
    label: idx > 0 ? sorted[idx - 1].label ?? null : null,
    phaseCount: sorted.length + 1 };
}
export function deriveBossBar({ boss = null, previousHp = null } = {}) {
  if (!boss)
    {return { visible: false, state: "hidden",
      reason: "no-boss: no authored boss flag in creature rows (CP-05); Meshy bosses licence-blocked; none invented" };}
  const bar = deriveHealthBar({ hp: boss.hp, maxHp: boss.maxHp,
    previousHp, showAtFull: true });
  if (!bar.visible && bar.reason === "no-server-hp")
    {return { visible: false, state: "hidden",
      reason: "no-server-hp: boss hp never estimated client-side",
      bossId: boss.id ?? null };}
  if (bar.fraction === 0)
    {return { visible: false, state: "defeated", fraction: 0,
      bossId: boss.id ?? null, name: boss.name ?? null };}
  const phase = bossPhase(boss.phases, bar.fraction);
  return { visible: true, state: "active", bossId: boss.id ?? null,
    name: boss.name ?? null, fraction: bar.fraction,
    ghostFraction: bar.ghostFraction, label: bar.label, phase,
    crossLane: "SY-C24 editor presentation; runner render proof-blocked-runner" };
}
const TRANSITIONS = Object.freeze({
  hidden: ["intro", "hidden"],
  intro: ["active", "hidden"],
  active: ["active", "phase-change", "defeated", "hidden"],
  "phase-change": ["active", "defeated", "hidden"],
  defeated: ["hidden"] });
export function presenterTransition(state, event) {
  const next = { show: state === "hidden" ? "intro" : state,
    introDone: "active", phaseCrossed: "phase-change",
    phaseDone: "active", hpZero: "defeated", hide: "hidden",
    tick: state }[event];
  if (next === undefined)
    {return { ok: false, reason: `unknown event ${event}`, state };}
  if (!(TRANSITIONS[state] ?? []).includes(next))
    {return { ok: false, reason: `illegal ${state} -> ${next}`, state };}
  return { ok: true, state: next };
}
