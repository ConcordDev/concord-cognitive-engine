
// AD-A12 attend_event objective. Authored rows are real:
// first_day_attend_event carries rsvp_event + attend_event on
// target first_day_planted_cycle ("Be present at the central
// plaza when the event opens at dusk"). Attendance = server-known
// presence inside the event window (AD-A09 window spec over the
// world clock); an RSVP alone never counts, and absent presence
// or window is named, never assumed. Behind cf.quest.attendEvent.
import { phaseInWindow } from "./concordia-time-window.js";
import { getDayPhase, getWorldPhase } from "./world-clock.js";
export function authoredAttendObjectives(quest) {
  return (quest?.objectives ?? []).filter((o) => o?.type === "attend_event");
}
export function validateAttendance({ quest, target, window = null,
  presence = null, rsvp = false, phase = null, nowMs = null } = {}) {
  const objectives = authoredAttendObjectives(quest);
  if (!objectives.length)
    {return { ok: false, reason: "quest-has-no-attend-event-objective",
      honestEmpty: true };}
  const obj = objectives.find((o) => o.target === target);
  if (!obj) {return { ok: false, reason: "attend-target-not-authored",
    authoredTargets: objectives.map((o) => o.target) };}
  if (!presence || presence.serverKnown !== true)
    {return { ok: false, reason: rsvp
        ? "rsvp-is-not-attendance" : "presence-unverified",
      note: "server-known presence required; RSVP alone never counts" };}
  if (presence.zone && obj.zone && presence.zone !== obj.zone)
    {return { ok: false, reason: "not-in-event-zone",
      zone: presence.zone, eventZone: obj.zone };}
  const spec = window ?? obj.window ?? null;
  if (!spec)
    {return { ok: false, reason: "event-window-undefined-honest",
      note: "scheduler must supply the event window; none invented from prose" };}
  const p = Number.isFinite(phase) ? phase
    : getWorldPhase(nowMs ?? Date.now());
  const inside = phaseInWindow(p, spec);
  if (inside === null)
    {return { ok: false, reason: "window-spec-invalid", window: spec };}
  if (!inside)
    {return { ok: false, reason: "outside-event-window", phase: p,
      segment: getDayPhase(((p % 1) + 1) % 1), window: spec };}
  return { ok: true, objectiveId: obj.id, target: obj.target, phase: p,
    segment: getDayPhase(((p % 1) + 1) % 1),
    zone: presence.zone ?? null, zoneKnown: Boolean(presence.zone && obj.zone),
    report: { type: "attend_event", target: obj.target } };
}
