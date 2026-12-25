
// PF-P07 perf budget probe (all profiles). Evaluates PF-01 PerfProbe
// sample medians against the PF-02 quality-profile budgets
// (QualityProfiles.cs, plan §9). Honesty rules: a profile with no
// samples is NOT MEASURED (never pass); Q-Desktop-Ultra budgets are
// unset in the plan and stay "unset" here; fps has no plan budget so
// it is reported, never judged. Estimates pending PF-01 measurement
// on real surfaces (proof-blocked-editor/runner).
export const PROFILES = {
  "Q-Web2":          { maxRenderers: 400,  maxSkinned: 30,  maxLights: 8,  heapCapBytes: 1638 * 1024 * 1024 },
  "Q-WebGPU":        { maxRenderers: 800,  maxSkinned: 40,  maxLights: 16, heapCapBytes: 1638 * 1024 * 1024 },
  "Q-Desktop":       { maxRenderers: 3000, maxSkinned: 100, maxLights: 64, heapCapBytes: null },
  "Q-Desktop-Ultra": { maxRenderers: null, maxSkinned: null, maxLights: null, heapCapBytes: null },
};
const FIELD_BUDGET = { renderers: "maxRenderers", skinned: "maxSkinned",
  lights: "maxLights", heapBytes: "heapCapBytes" };
export function evaluateBudgets(summaryRows) {
  return Object.entries(PROFILES).map(([profile, budget]) => {
    const row = summaryRows.find((r) => r.profile === profile);
    if (!row) return { profile, verdict: "not-measured", samples: 0, fields: {} };
    const fields = {};
    let anyFail = false, anyJudged = false;
    for (const [field, budgetKey] of Object.entries(FIELD_BUDGET)) {
      const cap = budget[budgetKey];
      const median = row[field] ?? null;
      let verdict;
      if (cap == null) verdict = profile === "Q-Desktop-Ultra" ? "unset" : "not-applicable";
      else if (median == null) verdict = "not-measured";
      else verdict = median <= cap ? "pass" : "fail";
      if (verdict === "fail") anyFail = true;
      if (verdict === "pass" || verdict === "fail") anyJudged = true;
      fields[field] = { median, budget: cap, verdict };
    }
    const verdict = anyFail ? "fail"
      : anyJudged ? "pass"
      : profile === "Q-Desktop-Ultra" ? "unset" : "not-measured";
    return { profile, verdict, samples: row.samples, fpsMedian: row.fps ?? null, fields };
  });
}
export function renderBudgetReport(rows) {
  const lines = ["| Profile | Verdict | Samples | fps (reported, no plan budget) |",
    "|---|---|---|---|"];
  for (const r of rows)
    lines.push(`| ${r.profile} | ${r.verdict === "not-measured" ? "NOT MEASURED" : r.verdict} | ${r.samples} | ${r.fpsMedian ?? "na"} |`);
  return lines.join("\n");
}
