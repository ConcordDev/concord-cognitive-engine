/**
 * Batch scrutiny runner — offline pins with mocked checker/engines.
 * No live model or provider calls: z3Runner, verifyClaimFn and
 * runSelected are injected stubs.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { runScrutiny, checkClaim, extractClaims, dtuHash } from "../lib/scrutiny-run.js";
import { provePreparedSmt, persistProvenClaim } from "../lib/proof-gate.js";
import { verifyClaim } from "../lib/reason-verify.js";
import { parse, print, evaluateAst } from "../lib/conkay/physics/solvers/math-symbolic.js";
import { engineBinPath, resolveEngineBin, PROJECT_VENV_ROOT } from "../lib/conkay/engine-python.js";

const SMT_TRUE = "(declare-const n Int)\n(assert (not (= (+ n 0) n)))\n(check-sat)";
const SMT_FALSE = "(declare-const n Int)\n(assert (not (> n 0)))\n(check-sat)";

function z3Stub(resultByNeedle) {
  const calls = [];
  const runner = async (smt) => {
    calls.push(smt);
    if (/get-model/.test(smt)) return { available: true, result: "sat", raw: "sat\n((define-fun n () Int 0))" };
    for (const [needle, result] of Object.entries(resultByNeedle)) {
      if (smt.includes(needle)) return { available: true, result, raw: result };
    }
    return { available: true, result: "unknown", raw: "unknown" };
  };
  runner.calls = calls;
  return runner;
}

async function seedDirWith(dtus) {
  const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
  await writeFile(path.join(dir, "manifest.json"), JSON.stringify({ packs: [{ file: "pack.json" }] }));
  await writeFile(path.join(dir, "pack.json"), JSON.stringify(dtus, null, 2));
  return dir;
}

const dtu = (id, claims, extra = {}) => ({
  id,
  human: { summary: claims[0] || "" },
  core: { claims, invariants: [] },
  machine: {},
  meta: {},
  ...extra,
});

describe("scrutiny — prepared formalisation path", () => {
  it("checks prepared SMT directly with no model call; refuted carries a counterexample", async () => {
    let modelCalled = false;
    const r = await provePreparedSmt(SMT_FALSE, {
      claim: "for all integers n, n > 0",
      brainFn: async () => { modelCalled = true; return { text: "" }; },
      z3Runner: z3Stub({ "(not (> n 0))": "sat" }),
    });
    assert.equal(modelCalled, false);
    assert.equal(r.verdict, "refuted");
    assert.equal(r.formalisation, SMT_FALSE);
    assert.match(r.counterexample, /define-fun n/);
    assert.equal(r.engine, "z3");
  });

  it("unsat of the negation is proved through checkClaim", async () => {
    const r = await checkClaim("for all integers n, n + 0 = n",
      dtu("d1", [], { machine: { smt: SMT_TRUE } }),
      { z3Runner: z3Stub({ "(+ n 0)": "unsat" }) });
    assert.equal(r.verdict, "proved");
    assert.equal(r.formalisation, SMT_TRUE);
  });

  it("checker unavailable degrades to unknown and is not cacheable", async () => {
    const r = await checkClaim("for all integers n, n + 0 = n",
      dtu("d1", [], { machine: { smt: SMT_TRUE } }),
      { z3Runner: async () => ({ available: false, result: null, raw: "ENOENT" }) });
    assert.equal(r.verdict, "unknown");
    assert.equal(r.reason, "checker_unavailable");
    assert.equal(r.cacheable, false);
  });
});

describe("scrutiny — claim routing", () => {
  it("philosophical prose is not_checkable, never refuted", async () => {
    const r = await checkClaim("Meaning is what a life makes of its limits", dtu("d1", []), {});
    assert.equal(r.verdict, "not_checkable");
    assert.equal(r.cost, 0);
  });

  it("formalisable claim without formalisation or model use is unknown", async () => {
    const r = await checkClaim("for all integers n, n + 0 = n", dtu("d1", []), {});
    assert.equal(r.verdict, "unknown");
    assert.equal(r.reason, "no_formalisation");
    assert.equal(r.cacheable, false);
  });

  it("model path uses verifyClaim with council off and no separate persistence", async () => {
    let seen = null;
    const r = await checkClaim("for all integers n, n + 0 = n", dtu("d1", []), {
      useModel: true,
      verifyClaimFn: async (db, opts) => {
        seen = opts;
        return { verdict: "proven", proof: { verdict: "proven", smt: SMT_TRUE, engine: "z3" } };
      },
    });
    assert.equal(seen.useCouncil, false);
    assert.equal(seen.persistProof, false);
    assert.equal(r.verdict, "proved");
    assert.equal(r.cost, 5);
  });

  it("numeric spec runs through the solver router and refutes on mismatch", async () => {
    const spec = { solverId: "math.symbolic", target: "evaluate", inputs: {}, expected: { result: 4 }, tolerance: 1e-9 };
    const ok = await checkClaim("2 + 2 = 4", dtu("d1", [], { machine: { numericCheck: spec } }), {
      runSelected: async () => ({ status: "PASS", outputs: { result: 4 } }),
    });
    assert.equal(ok.verdict, "proved");
    assert.equal(ok.engine, "math.symbolic");
    const bad = await checkClaim("2 + 2 = 5", dtu("d2", [], { machine: { numericCheck: { ...spec, expected: { result: 5 } } } }), {
      runSelected: async () => ({ status: "PASS", outputs: { result: 4 } }),
    });
    assert.equal(bad.verdict, "refuted");
    assert.deepEqual(bad.counterexample, [{ key: "result", expected: 5, actual: 4 }]);
    const absent = await checkClaim("x", dtu("d3", [], { machine: { numericCheck: spec } }), {
      runSelected: async () => ({ status: "NOT_COMPUTED", reason: "engine_unavailable:x", outputs: {} }),
    });
    assert.equal(absent.verdict, "unknown");
  });

  it("extractClaims falls back to invariants then summary", () => {
    assert.deepEqual(extractClaims({ core: { claims: [], invariants: ["a"] }, human: { summary: "b" } }), ["a"]);
    assert.deepEqual(extractClaims({ core: {}, human: { summary: "b" } }), ["b"]);
  });
});

describe("scrutiny — batch runner", () => {
  it("writes meta.scrutiny in place, resumes from cache, skips unchanged", async () => {
    const dir = await seedDirWith([
      dtu("d1", ["for all integers n, n + 0 = n"], { machine: { smt: SMT_TRUE } }),
      dtu("d2", ["Meaning is what a life makes of its limits"]),
    ]);
    const z3 = z3Stub({ "(+ n 0)": "unsat" });
    const first = await runScrutiny({ seedDir: dir, write: true, deps: { z3Runner: z3 } });
    assert.equal(first.verdicts.proved, 1);
    assert.equal(first.verdicts.not_checkable, 1);
    const pack = JSON.parse(await readFile(path.join(dir, "pack.json"), "utf8"));
    assert.equal(pack[0].meta.scrutiny.verdict, "proved");
    assert.equal(pack[0].meta.scrutiny.scope, "private");
    assert.equal(pack[0].meta.scrutiny.claims[0].formalisation, SMT_TRUE);
    assert.equal(pack.length, 2, "no separate DTU is created");

    const callsBefore = z3.calls.length;
    const second = await runScrutiny({ seedDir: dir, write: true, deps: { z3Runner: z3 } });
    assert.equal(second.skippedUnchanged, 2);
    assert.equal(second.cacheHits, 2);
    assert.equal(z3.calls.length, callsBefore, "unchanged DTUs are not rechecked");
  });

  it("claim cap defers the rest and a later run resumes", async () => {
    const mk = (id) => dtu(id, [`for all integers n, n + ${id.slice(1)} = n`], { machine: { smt: SMT_TRUE } });
    const dir = await seedDirWith([mk("d1"), mk("d2"), mk("d3")]);
    const z3 = z3Stub({ "(+ n 0)": "unsat" });
    const first = await runScrutiny({ seedDir: dir, write: true, maxClaims: 1, deps: { z3Runner: z3 } });
    assert.equal(first.capped, true);
    assert.equal(first.checkedClaims, 1);
    const second = await runScrutiny({ seedDir: dir, write: true, maxClaims: 10, deps: { z3Runner: z3 } });
    assert.equal(second.capped, false);
    assert.equal(second.verdicts.proved, 3);
  });

  it("cost cap bounds model formalisation", async () => {
    const dir = await seedDirWith([
      dtu("d1", ["for all integers n, n + 0 = n"]),
      dtu("d2", ["for all integers m, m + 0 = m"]),
    ]);
    let calls = 0;
    const summary = await runScrutiny({
      seedDir: dir, useModel: true, maxCost: 5, maxClaims: 10,
      deps: {
        verifyClaimFn: async () => {
          calls += 1;
          return { verdict: "proven", proof: { verdict: "proven", smt: SMT_TRUE, engine: "z3" } };
        },
      },
    });
    assert.equal(calls, 1);
    assert.equal(summary.costUsed, 5);
    assert.equal(summary.capped, true);
  });

  it("identical claims are deduped across DTUs", async () => {
    const dir = await seedDirWith([
      dtu("d1", ["for all integers n, n + 0 = n"], { machine: { smt: SMT_TRUE } }),
      dtu("d2", ["for all integers n, n + 0 = n"], { machine: { smt: SMT_TRUE } }),
    ]);
    const z3 = z3Stub({ "(+ n 0)": "unsat" });
    const summary = await runScrutiny({ seedDir: dir, deps: { z3Runner: z3 } });
    assert.equal(summary.dedupedClaims, 1);
    assert.equal(summary.checkedClaims, 1);
    assert.equal(summary.verdicts.proved, 2);
  });

  it("a changed DTU is rechecked (hash key)", async () => {
    const a = dtu("d1", ["x"]);
    const b = dtu("d1", ["y"]);
    assert.notEqual(dtuHash(a), dtuHash(b));
    const withRecord = { ...a, meta: { scrutiny: { verdict: "proved" } } };
    assert.equal(dtuHash(withRecord), dtuHash(a));
  });
});

describe("scrutiny — in-place persistence", () => {
  function fakeDb(rows) {
    return {
      prepare(sql) {
        return {
          get: (id) => rows.get(id) || null,
          run: (...args) => {
            if (/^UPDATE/.test(sql)) {
              const [data, id] = args;
              if (!rows.has(id)) return { changes: 0 };
              rows.set(id, { id, data });
              return { changes: 1 };
            }
            throw new Error("unexpected insert");
          },
        };
      },
    };
  }

  it("updates the original DTU meta.scrutiny and creates nothing", () => {
    const rows = new Map([["d1", { id: "d1", data: JSON.stringify({ human: "x", meta: { keep: 1 } }) }]]);
    const r = persistProvenClaim(fakeDb(rows), {
      inPlace: true, dtuId: "d1", claim: "for all n, n > 0", verdict: "refuted",
      smt: SMT_FALSE, counterexample: "n = 0",
    });
    assert.equal(r.ok, true);
    assert.equal(r.created, false);
    assert.equal(rows.size, 1);
    const data = JSON.parse(rows.get("d1").data);
    assert.equal(data.meta.keep, 1);
    assert.equal(data.meta.scrutiny.verdict, "refuted");
    assert.equal(data.meta.scrutiny.scope, "private");
    assert.equal(data.meta.scrutiny.counterexample, "n = 0");
    assert.equal(data.meta.scrutiny.formalisation, SMT_FALSE);
  });

  it("missing DTU is an error, never an insert", () => {
    const rows = new Map();
    const r = persistProvenClaim(fakeDb(rows), { inPlace: true, dtuId: "nope", verdict: "proved" });
    assert.equal(r.ok, false);
    assert.equal(r.reason, "dtu_not_found");
    assert.equal(rows.size, 0);
  });

  it("verifyClaim with council off and no db still runs the proof gate", async () => {
    const r = await verifyClaim(null, {
      claim: "for all integers n, n + 0 = n",
      useCouncil: false,
      persistProof: false,
      proofBrainFn: async () => ({ text: "```smt\n" + SMT_TRUE + "\n```" }),
      proofZ3Runner: z3Stub({ "(+ n 0)": "unsat" }),
    });
    assert.equal(r.verdict, "proven");
    assert.equal(r.proof.dtuId, undefined);
  });
});

describe("math.symbolic — scientific notation", () => {
  it("5.670374419e-8 is the exact decimal, not 5.670374419*e-8", () => {
    const ast = parse("5.670374419e-8");
    assert.equal(print(ast), "5670374419/100000000000000000");
    assert.equal(evaluateAst(ast, {}), 5.670374419e-8);
  });
  it("positive exponents and coefficients", () => {
    assert.equal(print(parse("1.5e3")), "1500");
    assert.equal(print(parse("3e-2*x")), "3/100*x");
    assert.equal(print(parse("1E+2")), "100");
  });
  it("a bare trailing e stays the constant", () => {
    assert.equal(print(parse("2e")), "2*e");
    assert.ok(Math.abs(evaluateAst(parse("2e"), {}) - 2 * Math.E) < 1e-12);
  });
});

describe("engine python resolution", () => {
  it("defaults to the project venv, never a home directory", () => {
    const p = engineBinPath("cad-occ", "python", {});
    assert.ok(p.startsWith(PROJECT_VENV_ROOT));
    assert.ok(p.endsWith(path.join("cad-occ", "bin", "python")));
  });
  it("specific env var wins, then CONKAY_VENV_ROOT", () => {
    assert.equal(
      resolveEngineBin("cad-occ", { envVars: ["CONKAY_OCC_PYTHON"], env: { CONKAY_OCC_PYTHON: "/x/python" } }),
      "/x/python",
    );
    assert.equal(
      engineBinPath("meep", "python", { CONKAY_VENV_ROOT: "/opt/venvs" }),
      path.join("/opt/venvs", "meep", "bin", "python"),
    );
  });
});
