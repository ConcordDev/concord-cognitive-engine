
// SY-C09 peril counters + perfect dodge (server-authoritative, pure).
// Peril kind + required counter REUSE the existing substrate
// server/lib/combat/telegraph-peril.js (perilFor/PERIL_COUNTER/
// counterNegates: thrust->dodge, sweep->jump, grab->break, parry
// universal) — not re-invented here. This layer adds the timing
// judgement: the counter action must START inside the detection
// window before impact; a dodge started inside the tighter perfect
// window is a perfect dodge. Windows have no source values in
// tree: tuningPending proposals. No fake success: wrong counter,
// wrong timing, or non-peril attack never reads as negated.
// Behind cf.combat.perilCounters (default OFF).
import { perilFor, counterNegates } from "./combat/telegraph-peril.js";
export const PERIL_TUNING = Object.freeze({
  counterWindowMsBeforeImpact: 500, // proposal
  perfectDodgeWindowMsBeforeImpact: 150, // proposal (tighter, inside counter window)
  tuningPending: true,
});
export function judgePerilCounter({ attack = {}, defenseAction,
  defenseStartMs, impactAtMs, tuning = PERIL_TUNING } = {}) {
  const { perilKind, counter } = perilFor(attack);
  if (!perilKind) return { ok: false, outcome: "not-perilous", perilKind: null };
  if (!Number.isFinite(defenseStartMs) || !Number.isFinite(impactAtMs))
    {return { ok: false, outcome: "invalid", reason: "invalid-clock", perilKind };}
  const lead = impactAtMs - defenseStartMs;
  if (!counterNegates(perilKind, defenseAction))
    {return { ok: false, outcome: "wrong-counter", perilKind,
      requiredCounter: counter, leadMs: lead };}
  if (lead < 0 || lead > tuning.counterWindowMsBeforeImpact)
    {return { ok: false, outcome: "mistimed", perilKind,
      requiredCounter: counter, leadMs: lead };}
  const perfectDodge = defenseAction === "dodge"
    && lead <= tuning.perfectDodgeWindowMsBeforeImpact;
  return { ok: true, outcome: perfectDodge ? "perfect-dodge" : "countered",
    perilKind, requiredCounter: counter, leadMs: lead,
    perfectDodge, tuningPending: true };
}
