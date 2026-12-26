
// MA-11 first-launch mature notice (pure state machine; client
// renders, runner proof labelled). Shown once per account per
// notice version, only when the account is mature-eligible
// (MA-01) and cf.mature is on — ineligible accounts never see a
// mature opt-in. Decline is a first-class honest path: mature
// stays off, no re-prompt loop, no dark pattern (accept/decline
// equal prominence is part of the notice model the client must
// render; a version bump re-shows exactly once).
export const NOTICE_VERSION = 1;
export function createNoticeState(stored = null) {
  return { version: stored?.version ?? 0,
    decision: stored?.decision ?? null, // "accepted" | "declined" | null
    shownCount: stored?.shownCount ?? 0 };
}
export function shouldShowNotice(state, { eligible = false,
  flagOn = false, version = NOTICE_VERSION } = {}) {
  if (!eligible) return { show: false, reason: "not-eligible" };
  if (!flagOn) return { show: false, reason: "cf.mature-off" };
  if (state.version >= version && state.decision)
    {return { show: false, reason: "already-decided", decision: state.decision };}
  return { show: true, reason: state.version < version
    ? "new-notice-version" : "first-launch",
    notice: { version, equalProminence: true,
      choices: ["accept", "decline"],
      declineConsequence: "mature content stays off" } };
}
export function recordNoticeDecision(state, { decision,
  version = NOTICE_VERSION } = {}) {
  if (decision !== "accepted" && decision !== "declined")
    {return { ok: false, reason: "unknown-decision" };}
  state.version = version; state.decision = decision;
  state.shownCount += 1;
  return { ok: true, decision,
    matureEnabled: decision === "accepted" };
}
