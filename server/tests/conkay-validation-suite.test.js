// tests/conkay-validation-suite.test.js
//
// Gate for ConKay's published-benchmark suite (tests/conkay/validation/):
// every case is declared with its source, units, assumptions and tolerance;
// every case runs ConKay's real solver and its status is the reviewed one
// (PASS, or a listed known failure); and the harness reports a wrong answer as
// FAIL with the measured error, never as a pass.

import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { ALL_CASES, KNOWN_FAILURES, LEFT_OUT } from "./conkay/validation/index.js";
import { runSuite, runCase, caseProblems, markdownTable, NotRunError } from "./conkay/validation/harness.js";

describe("ConKay published-benchmark suite: declarations", () => {
  it("has cases for every covered solver family, with unique ids", () => {
    const fams = new Set(ALL_CASES.map((c) => c.family));
    for (const f of ["frame-fe", "conduction", "pressure-vessel", "solid-fea", "truss2d", "mass-properties", "materials", "aero", "cfd", "chemistry", "em"]) assert.ok(fams.has(f), f);
    assert.equal(new Set(ALL_CASES.map((c) => c.id)).size, ALL_CASES.length);
  });
  it("every case cites a source and states units, assumptions and a tolerance", () => {
    for (const c of ALL_CASES) assert.deepEqual(caseProblems(c), [], c.id);
  });
  it("every known failure and every left-out item carries a reason", () => {
    for (const [id, why] of Object.entries(KNOWN_FAILURES)) {
      assert.ok(ALL_CASES.some((c) => c.id === id), `known failure ${id} is a case`);
      assert.ok(why.length > 20, id);
    }
    for (const l of LEFT_OUT) assert.ok(l.what && l.reason, JSON.stringify(l));
  });
});

// Families whose solver is an external program (CalculiX, Cantera, Meep, FEniCSx):
// without it installed the case is NOT RUN with the reason. Every other family
// is pure JS and must run.
const EXTERNAL_KERNEL_FAMILIES = new Set(["solid-fea", "chemistry", "em"]);

describe("ConKay published-benchmark suite: results", () => {
  let report;
  before(async () => { report = await runSuite(ALL_CASES); });

  it("every case is PASS, a listed known FAIL, or (external-kernel families only) NOT RUN without its kernel", () => {
    for (const r of report.results) {
      if (r.status === "NOT_RUN") {
        assert.ok(EXTERNAL_KERNEL_FAMILIES.has(r.family), `${r.id}: only the external-kernel cases may be NOT RUN (${r.reason})`);
        continue;
      }
      const want = KNOWN_FAILURES[r.id] ? "FAIL" : "PASS";
      assert.equal(r.status, want, `${r.id}: expected ${r.expected}, got ${r.got}, error ${r.errorPct?.toFixed(4)} % (tolerance ${r.tolerancePct} %)${r.reason ? `: ${r.reason}` : ""}`);
    }
    assert.equal(report.summary.invalid, 0);
  });
  it("a FAIL carries the measured error, larger than the tolerance", () => {
    for (const r of report.results.filter((x) => x.status === "FAIL")) {
      assert.ok(Number.isFinite(r.got) && r.errorPct > r.tolerancePct, r.id);
    }
  });
  it("the table has one row per case and says it is not a certification", () => {
    const md = markdownTable(report);
    assert.match(md, /not a certification/);
    for (const r of report.results) assert.ok(md.includes(`| ${r.id} |`), r.id);
    assert.equal(report.schema, "conkay-validation/1");
  });
});

describe("harness honesty", () => {
  const base = { family: "t", solver: "s", title: "t", source: "a cited source", units: "m", assumptions: ["a"], tolerance: { rel: 0.01 }, expected: () => 2 };
  it("a wrong answer is FAIL with its error", async () => {
    const r = await runCase({ ...base, id: "wrong", run: () => 4 });
    assert.equal(r.status, "FAIL");
    assert.equal(r.errorPct, 100);
  });
  it("an answer inside the band is PASS, just outside it is FAIL", async () => {
    assert.equal((await runCase({ ...base, id: "in", run: () => 2.019 })).status, "PASS");
    assert.equal((await runCase({ ...base, id: "out", run: () => 2.021 })).status, "FAIL");
  });
  it("a solver that throws is FAIL; a missing kernel is NOT_RUN, never PASS", async () => {
    assert.equal((await runCase({ ...base, id: "throws", run: () => { throw new Error("boom"); } })).status, "FAIL");
    const nr = await runCase({ ...base, id: "nr", run: () => { throw new NotRunError("ccx not installed"); } });
    assert.equal(nr.status, "NOT_RUN");
    assert.equal(nr.reason, "ccx not installed");
  });
  it("a non-finite answer is FAIL; a case with no source is INVALID", async () => {
    assert.equal((await runCase({ ...base, id: "nan", run: () => NaN })).status, "FAIL");
    assert.equal((await runCase({ ...base, id: "nosrc", source: "", run: () => 2 })).status, "INVALID");
  });
});
