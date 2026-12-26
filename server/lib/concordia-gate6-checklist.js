
// GATE-6 M6 gate (QA-6) — HEADLESS HALF ONLY. Evaluates
// evidence records supplied by the caller (from actual B15
// test/load/two-client runs); it invents no evidence and a
// missing record is a named FAIL, never a pass. Even with all
// headless evidence green the gate is NOT claimed passed:
// editor session, Unity runner legs, and Ramaj judgement are
// labelled outstanding. Behind cf.net.gate6Checklist (OFF).
export const GATE6_REQUIREMENTS = Object.freeze([
  { id: "WF-09", label: "AOI interest management tests" },
  { id: "WF-10", label: "movement authority tests" },
  { id: "MU-M02", label: "remote players tests" },
  { id: "MU-M03", label: "nameplates + report/block tests" },
  { id: "MU-M04", label: "remote combat presentation tests" },
  { id: "MU-M05", label: "chat panel tests" },
  { id: "MU-M06", label: "party invite tests" },
  { id: "MU-M07", label: "party HUD tests" },
  { id: "MU-M09", label: "visibility + presence tests" },
  { id: "MU-01", label: "load bots measured local run (capacity unclaimed)" },
  { id: "MU-02", label: "anti-cheat basics tests" },
  { id: "MU-M08", label: "party dungeon tests" },
  { id: "MU-M10", label: "two-client automated server proof" },
  { id: "MU-05", label: "overflow instances tests" },
  { id: "RECONNECT", label: "reconnect/resume evidence (MU-M09+MU-M10)" },
]);
export const GATE6_OUTSTANDING = Object.freeze([
  "Unity two-client rendering leg: proof-blocked-runner",
  "EditMode C# mirrors: proof-blocked-runner",
  "production capacity: not established by in-process MU-01 run",
  "Ramaj gate judgement: not recorded",
  "editor session (56 editor tickets are Ramaj seat): not claimed",
]);
export function evaluateGate6({ evidence = {} } = {}) {
  const rows = GATE6_REQUIREMENTS.map((req) => {
    const ev = evidence[req.id];
    if (!ev) {return { ...req, status: "missing",
      detail: "no evidence record supplied" };}
    if (ev.pass !== true) {return { ...req, status: "fail",
      detail: ev.detail ?? "evidence record not passing" };}
    return { ...req, status: "pass-headless",
      detail: ev.detail ?? null, source: ev.source ?? null };
  });
  const missing = rows.filter((r) => r.status !== "pass-headless");
  return { gate: "GATE-6", headlessComplete: missing.length === 0,
    gatePassed: false,
    gateNote: "NOT claimed passed: headless half only; " +
      GATE6_OUTSTANDING.join("; "),
    rows, missingOrFailing: missing.map((r) => r.id),
    outstanding: GATE6_OUTSTANDING.slice() };
}
