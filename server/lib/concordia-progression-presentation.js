
// SY-02 progression presentation (server-driven). Events derive
// only from server progression snapshots {skillId,totalExp}
// before/after; level comes from the AD-A32 curve derivation
// (progressionSlot), never from a client-claimed level — a
// snapshot carrying source:"client" or a level claim without exp
// is refused. Level-up fires only on floor-level increase; exp
// gain without level-up is a named lesser event; no change is an
// honest empty list. Render is proof-blocked-runner labelled.
// Behind cf.play.progressionPresentation (default OFF).
import { progressionSlot } from "./concordia-progression-slot.js";
function snapshotLevel(snap) {
  if (!snap?.skillId) return null;
  if (snap.source && snap.source !== "server") return null;
  if (!Number.isFinite(snap.totalExp)) return null;
  const r = progressionSlot({ id: snap.skillId },
    { totalExp: snap.totalExp });
  return r.ok ? r.slot : null;
}
export function progressionPresentationEvents({ before = [],
  after = [] } = {}) {
  const beforeBy = new Map(), refused = [];
  for (const s of before) {
    const slot = snapshotLevel(s);
    if (slot) beforeBy.set(s.skillId, slot);
    else {refused.push({ skillId: s?.skillId ?? null,
      reason: "before-snapshot-not-server-exp" });}
  }
  const events = [];
  for (const s of after) {
    const slot = snapshotLevel(s);
    if (!slot) {
      refused.push({ skillId: s?.skillId ?? null,
        reason: s?.source && s.source !== "server"
          ? "client-claimed-progression-refused"
          : "after-snapshot-not-server-exp" });
      continue;
    }
    const prev = beforeBy.get(s.skillId) ?? null;
    const prevLevel = prev?.level ?? 1;
    const prevExp = prev?.totalExp ?? 0;
    if (slot.level > prevLevel)
      {events.push({ kind: "level-up", skillId: s.skillId,
        fromLevel: prevLevel, toLevel: slot.level,
        totalExp: slot.totalExp, source: "server" });}
    else if (slot.totalExp > prevExp)
      {events.push({ kind: "exp-gain", skillId: s.skillId,
        level: slot.level, expGained: slot.totalExp - prevExp,
        progressToNext: slot.progressToNext, source: "server" });}
    else if (slot.totalExp < prevExp)
      {events.push({ kind: "exp-decrease-named", skillId: s.skillId,
        level: slot.level, expDelta: slot.totalExp - prevExp,
        source: "server" });}
  }
  return { events, refused, empty: events.length === 0,
    emptyReason: events.length === 0
      ? "no-progression-change-honest-empty" : null,
    renderProof: "proof-blocked-runner (presentation render)" };
}
