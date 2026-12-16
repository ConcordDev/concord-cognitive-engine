// server/tests/conkay/validation/harness.js
//
// Published-benchmark harness for ConKay's solvers (CONKAY_ULTIMATE_PLAN.md,
// Phase A: "prove the solvers against published cases").
//
// A case is { id, family, solver, title, source, units, assumptions,
// tolerance: { rel } , expected: () => number, run: () => number | Promise<number> }.
//   - `expected` evaluates the cited closed form or published value. It never
//     calls ConKay code.
//   - `run` calls ConKay's real solver and returns the compared quantity. A run
//     that cannot be performed in this environment (a missing external kernel)
//     throws a NotRunError and the case is reported NOT_RUN with the reason,
//     never PASS.
// The verdict is computed here from the numbers: PASS when
// |got − expected| / |expected| ≤ tolerance.rel, else FAIL with the measured
// error. Nothing is tuned to make a case pass.
//
// What a PASS means: on this case, with these inputs, ConKay's solver agreed
// with the cited reference to within the stated band. It is not a
// certification of any design or of the solver outside the case.

export class NotRunError extends Error {
  constructor(reason) { super(reason); this.name = "NotRunError"; }
}

const REQUIRED = ["id", "family", "solver", "title", "source", "units", "assumptions"];

/** Problems with a case's declaration (empty when it is complete). */
export function caseProblems(c) {
  const out = [];
  for (const k of REQUIRED) {
    const v = c?.[k];
    if (v == null || (typeof v === "string" && !v.trim()) || (Array.isArray(v) && !v.length)) out.push(`missing ${k}`);
  }
  if (!(c?.tolerance?.rel > 0)) out.push("tolerance.rel must be > 0");
  if (typeof c?.expected !== "function") out.push("expected must be a function");
  if (typeof c?.run !== "function") out.push("run must be a function");
  return out;
}

/** Run one case. Never throws. */
export async function runCase(c) {
  const base = { id: c.id, family: c.family, solver: c.solver, title: c.title, source: c.source, units: c.units, assumptions: c.assumptions, tolerancePct: c.tolerance?.rel * 100 };
  const problems = caseProblems(c);
  if (problems.length) return { ...base, status: "INVALID", reason: problems.join("; ") };
  let expected;
  try { expected = c.expected(); } catch (e) { return { ...base, status: "INVALID", reason: `expected value: ${e.message}` }; }
  if (!Number.isFinite(expected) || expected === 0) return { ...base, status: "INVALID", reason: `expected value must be finite and non-zero, got ${expected}` };
  const t0 = Date.now();
  let got;
  try { got = await c.run(); } catch (e) {
    if (e instanceof NotRunError) return { ...base, expected, status: "NOT_RUN", reason: e.message };
    return { ...base, expected, status: "FAIL", reason: `solver threw: ${e.message}`, ms: Date.now() - t0 };
  }
  const ms = Date.now() - t0;
  if (!Number.isFinite(got)) return { ...base, expected, got, status: "FAIL", reason: "solver returned a non-finite value", ms };
  const errorPct = (Math.abs(got - expected) / Math.abs(expected)) * 100;
  return { ...base, expected, got, errorPct, status: errorPct <= c.tolerance.rel * 100 ? "PASS" : "FAIL", ms };
}

/** Run every case in order; returns { summary, results }. */
export async function runSuite(cases, { meta = {} } = {}) {
  const results = [];
  for (const c of cases) results.push(await runCase(c));
  const count = (s) => results.filter((r) => r.status === s).length;
  return {
    schema: "conkay-validation/1",
    meta,
    summary: { total: results.length, pass: count("PASS"), fail: count("FAIL"), notRun: count("NOT_RUN"), invalid: count("INVALID") },
    results,
  };
}

const fmt = (v) => (Number.isFinite(v) ? (Math.abs(v) >= 1e4 || Math.abs(v) < 1e-3 ? v.toExponential(4) : v.toPrecision(6)) : "—");

/** The human-readable table: case, source, expected, got, error %, pass/fail. */
export function markdownTable(report) {
  const s = report.summary;
  const lines = [
    `ConKay published-benchmark suite: ${s.pass} PASS, ${s.fail} FAIL, ${s.notRun} NOT RUN${s.invalid ? `, ${s.invalid} INVALID` : ""} (of ${s.total}).`,
    "Each row checks one solver output against a cited reference on one case. It is not a certification.",
    "",
    "| Case | Solver | Source | Expected | Got | Error % | Tol % | Result |",
    "|---|---|---|---:|---:|---:|---:|---|",
  ];
  for (const r of report.results) {
    const src = String(r.source).split(/;|\. /)[0].replace(/\|/g, "/");
    const res = r.status === "PASS" || r.status === "FAIL" ? r.status : `${r.status}: ${r.reason}`;
    lines.push(`| ${r.id} | ${r.solver} | ${src} | ${fmt(r.expected)} ${r.units} | ${fmt(r.got)} | ${Number.isFinite(r.errorPct) ? r.errorPct.toFixed(4) : "—"} | ${Number.isFinite(r.tolerancePct) ? +r.tolerancePct.toPrecision(3) : "—"} | ${res.replace(/\|/g, "/")} |`);
  }
  return lines.join("\n") + "\n";
}
