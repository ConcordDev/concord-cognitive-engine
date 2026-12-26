
// PF-08 cloud streaming spike (optional, Q17-gated). DECISION
// BRIEF DATA ONLY: a cost model over the plan estimates already
// in docs/DEPLOYMENT_TOPOLOGY.md (Setup A pixel streaming:
// ~5-15 Mbps + a GPU render context per concurrent user; cloud
// refs ~$8/hr/GPU; one GPU serves thousands of cognition
// requests but only a handful of render sessions; recommendation
// there and in plan: NOT on the build path / recommends no).
// Q17 is UNDECIDED (Ramaj go/no-go). This module claims NO
// prototype, makes NO external call, and spends nothing; every
// figure is labelled plan-estimate, never measured.
// Behind cf.perf.cloudStreamingSpike (default OFF).
export const PLAN_ESTIMATES = Object.freeze({
  mbpsPerUser: Object.freeze({ low: 5, high: 15 }),
  gpuHourUsd: 8,
  renderSessionsPerGpu: "a handful (plan wording; no exact figure authored)",
  cognitionRequestsPerGpu: "thousands (plan wording)",
  source: "docs/DEPLOYMENT_TOPOLOGY.md Setup A (plan estimates, not measured)",
  basis: "plan-estimate-labelled" });
export function cloudStreamingCostModel({ concurrentUsers,
    hoursPerMonth = null, usersPerGpu = null } = {}) {
  if (!Number.isInteger(concurrentUsers) || concurrentUsers <= 0)
    {return { ok: false, reason: "concurrentUsers-required-positive-integer",
      note: "caller supplies the scenario; no audience size invented" };}
  const { mbpsPerUser, gpuHourUsd } = PLAN_ESTIMATES;
  const bandwidthMbps = { low: concurrentUsers * mbpsPerUser.low,
    high: concurrentUsers * mbpsPerUser.high };
  // GPU count needs a users-per-GPU assumption the plan does not
  // pin ("a handful"): caller-supplied or named missing.
  let gpus = null, monthlyGpuUsd = null;
  if (Number.isFinite(usersPerGpu) && usersPerGpu > 0) {
    gpus = Math.ceil(concurrentUsers / usersPerGpu);
    if (Number.isFinite(hoursPerMonth) && hoursPerMonth > 0)
      {monthlyGpuUsd = gpus * gpuHourUsd * hoursPerMonth;}
  }
  return { ok: true, scenario: { concurrentUsers,
      hoursPerMonth, usersPerGpu },
    bandwidthMbps,
    bandwidthGbps: { low: bandwidthMbps.low / 1000,
      high: bandwidthMbps.high / 1000 },
    gpus, monthlyGpuUsd,
    missingInputs: [
      ...(gpus === null
        ? ["usersPerGpu: plan says only 'a handful' of render sessions per GPU; caller/Ramaj assumption required"] : []),
      ...(monthlyGpuUsd === null && gpus !== null
        ? ["hoursPerMonth required for a monthly figure"] : [])],
    excludes: ["egress/bandwidth charges", "encoder/media-bridge build",
      "matchmaking + VRAM reclaim build", "support/ops",
      "cognition GPU contention (Setup A starves brains on shared GPU)"],
    estimates: PLAN_ESTIMATES,
    prototypeClaimed: false, externalCallsMade: false,
    spendIncurredUsd: 0 };
}
export function cloudStreamingDecisionBrief(scenario = {}) {
  const model = cloudStreamingCostModel(scenario);
  return { ticket: "PF-08", gate: "Q17 cloud streaming go/no-go",
    q17Status: "undecided (Ramaj call)",
    planRecommendation: "no — plan recommends no; DEPLOYMENT_TOPOLOGY Setup A 'deliberately not on the build path', Setup B client-render is the default",
    onlyWorthItIf: "dedicated render GPU (second card or MIG partition), never the shared cognition GPU (plan wording)",
    reuseIfPursued: ["existing WebRTC signalling (webrtc-signalling.js + simple-peer)",
      "_sweepSocketState per-session context reclaim",
      "CONCORD_PIXEL_STREAM flag named in plan (not created here)"],
    netNewIfPursued: ["headless renderer", "NVENC encoder",
      "media bridge", "matchmaking", "VRAM reclaim"],
    model,
    prototypeClaimed: false, externalCallsMade: false,
    spendIncurredUsd: 0,
    proof: "decision-brief data only; proof-blocked-decision (Q17)" };
}
