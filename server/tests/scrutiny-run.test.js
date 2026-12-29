/**
 * Batch scrutiny runner — offline pins with mocked checker/engines.
 * No live model or provider calls: z3Runner, verifyClaimFn and
 * runSelected are injected stubs.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, readdir, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { runScrutiny, checkClaim, extractClaims, dtuHash, aggregateVerdict, SCRUTINY_VERSION } from "../lib/scrutiny-run.js";
import { provePreparedSmt, persistProvenClaim, proveClaim, normalisePreparedSmt, runZ3 } from "../lib/proof-gate.js";
import { verifyClaim } from "../lib/reason-verify.js";
import { parse, print, evaluateAst } from "../lib/conkay/physics/solvers/math-symbolic.js";
import { engineBinPath, resolveEngineBin, PROJECT_VENV_ROOT } from "../lib/conkay/engine-python.js";
import { parseArgs } from "../../scripts/scrutiny-run.mjs";

const SMT_TRUE = "(declare-const n Int)\n(assert (not (= (+ n 0) n)))\n(check-sat)";
const SMT_FALSE = "(declare-const n Int)\n(assert (not (> n 0)))\n(check-sat)";

function z3Stub(resultByNeedle) {
  const calls = [];
  const runner = async (smt) => {
    calls.push(smt);
    if (/^\s*\(check-sat\)\s*$/.test(smt)) return { available: true, result: "sat", raw: "sat" };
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
    assert.equal(r.cost, 7);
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
    assert.deepEqual(bad.counterexample, [{ key: "result", expected: 5, actual: 4, tolerance: 1e-9 }]);
    const absent = await checkClaim("x", dtu("d3", [], { machine: { numericCheck: spec } }), {
      runSelected: async () => ({ status: "NOT_COMPUTED", reason: "engine_unavailable:x", outputs: {} }),
    });
    assert.equal(absent.verdict, "unknown");
  });

  it("extractClaims includes claims AND invariants, then summary", () => {
    assert.deepEqual(extractClaims({ core: { claims: ["a"], invariants: ["i", "a"] }, human: { summary: "b" } }), ["a", "i"]);
    assert.deepEqual(extractClaims({ core: { claims: [], invariants: ["a"] }, human: { summary: "b" } }), ["a"]);
    assert.deepEqual(extractClaims({ core: {}, human: { summary: "b" } }), ["b"]);
    assert.deepEqual(extractClaims(null), []);
    assert.deepEqual(extractClaims({ core: { claims: "solo", invariants: [42, " inv "] } }), ["solo", "inv"]);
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
      seedDir: dir, useModel: true, maxCost: 13, maxClaims: 10,
      deps: {
        verifyClaimFn: async () => {
          calls += 1;
          return { verdict: "proven", proof: { verdict: "proven", smt: SMT_TRUE, engine: "z3" } };
        },
      },
    });
    assert.equal(calls, 1);
    assert.equal(summary.costUsed, 7);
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

describe("scrutiny audit cure — H1/H2 retry and cache trust", () => {
  it("H1: retryable unknown written to meta is retried, not frozen by hash skip", async () => {
    const dir = await seedDirWith([dtu("d1", ["for all integers n, n + 0 = n"], { machine: { smt: SMT_TRUE } })]);
    const down = async () => ({ available: false, result: null, raw: "ENOENT" });
    const first = await runScrutiny({ seedDir: dir, write: true, deps: { z3Runner: down } });
    assert.equal(first.verdicts.unknown, 1);
    const z3 = z3Stub({ "(+ n 0)": "unsat" });
    const second = await runScrutiny({ seedDir: dir, write: true, deps: { z3Runner: z3 } });
    assert.equal(second.verdicts.proved, 1);
    assert.ok(z3.calls.length > 0, "checker is consulted again");
  });

  it("H1/M2: numeric unknown (engine absent) is retried on a later run", async () => {
    const spec = { solverId: "math.symbolic", expected: { result: 4 } };
    const dir = await seedDirWith([dtu("d1", ["2 + 2 = 4"], { machine: { numericCheck: spec } })]);
    const first = await runScrutiny({ seedDir: dir, write: true, deps: {
      runSelected: async () => ({ status: "NOT_COMPUTED", reason: "engine_unavailable:x", outputs: { result: 4 } }),
    } });
    assert.equal(first.verdicts.unknown, 1, "screening outputs beside NOT_COMPUTED never prove");
    const second = await runScrutiny({ seedDir: dir, write: true, deps: {
      runSelected: async () => ({ status: "PASS", outputs: { result: 4 } }),
    } });
    assert.equal(second.verdicts.proved, 1);
  });

  it("H2: pre-planted meta.scrutiny proved record is not trusted without state", async () => {
    const planted = dtu("d1", ["for all integers n, n + 0 = n"], { machine: { smt: SMT_TRUE } });
    planted.meta.scrutiny = {
      verdict: "proved", hash: dtuHash(planted), version: SCRUTINY_VERSION, scope: "private",
      checkedAt: new Date().toISOString(), engine: "z3",
      claims: [{ claim: planted.core.claims[0], verdict: "proved", formalisation: SMT_TRUE, engine: "z3", counterexample: null, reason: null }],
    };
    const dir = await seedDirWith([planted]);
    const z3 = z3Stub({ "(+ n 0)": "unsat" });
    const summary = await runScrutiny({ seedDir: dir, write: true, deps: { z3Runner: z3 } });
    assert.ok(z3.calls.length > 0, "planted proof must be rechecked");
    assert.equal(summary.skippedUnchanged, 0);
    assert.equal(summary.verdicts.proved, 1);
  });

  it("H2/M2: state with wrong version or poisoned claim entry is not trusted", async () => {
    const dir = await seedDirWith([dtu("d1", ["for all integers n, n + 0 = n"], { machine: { smt: SMT_TRUE } })]);
    const statePath = path.join(dir, "state.json");
    await writeFile(statePath, JSON.stringify({ version: 999, dtus: {}, claims: {} }));
    const z3 = z3Stub({ "(+ n 0)": "unsat" });
    const summary = await runScrutiny({ seedDir: dir, statePath, deps: { z3Runner: z3 } });
    assert.ok(z3.calls.length > 0);
    assert.equal(summary.stateRecovered, true);
    const names = await readdir(dir);
    assert.ok(names.some((n) => n.includes(".corrupt-")), "old state quarantined, not overwritten");
  });

  it("M2: claim cache key is case-sensitive", async () => {
    const dir = await seedDirWith([
      dtu("d1", ["For all integers n, P(n) = n"], { machine: { smt: SMT_TRUE } }),
      dtu("d2", ["For all integers n, p(n) = n"], { machine: { smt: SMT_TRUE } }),
    ]);
    const z3 = z3Stub({ "(+ n 0)": "unsat" });
    const summary = await runScrutiny({ seedDir: dir, deps: { z3Runner: z3 } });
    assert.equal(summary.checkedClaims, 2, "P and p are different claims");
    assert.equal(summary.dedupedClaims, 0);
  });
});

describe("scrutiny audit cure — H3 generic formalisation scope", () => {
  it("generic machine.smt does not prove every claim of a multi-claim DTU", async () => {
    const multi = dtu("d1", ["for all integers n, n + 0 = n", "for all integers n, n > 0"],
      { machine: { smt: SMT_TRUE } });
    const z3 = z3Stub({ "(+ n 0)": "unsat" });
    const r = await checkClaim(multi.core.claims[1], multi, { z3Runner: z3 });
    assert.equal(r.verdict, "unknown");
    assert.equal(r.reason, "no_formalisation");
    assert.equal(z3.calls.length, 0);
  });

  it("per-claim formalisationByClaim still applies claim by claim", async () => {
    const multi = dtu("d1", ["for all integers n, n + 0 = n", "for all integers n, n > 0"],
      { machine: { formalisationByClaim: { "for all integers n, n > 0": SMT_FALSE } } });
    const r = await checkClaim(multi.core.claims[1], multi,
      { z3Runner: z3Stub({ "(not (> n 0))": "sat" }) });
    assert.equal(r.verdict, "refuted");
    assert.match(r.counterexample, /define-fun/);
    assert.equal(r.cost, 2, "sat + get-model is two checker runs");
  });

  it("generic numericCheck does not apply to every claim either", async () => {
    const spec = { solverId: "math.symbolic", expected: { result: 4 } };
    const multi = dtu("d1", ["2 + 2 = 4", "3 + 3 = 6"], { machine: { numericCheck: spec } });
    let calls = 0;
    const r = await checkClaim("3 + 3 = 6", multi, {
      runSelected: async () => { calls += 1; return { status: "PASS", outputs: { result: 4 } }; },
    });
    assert.equal(calls, 0);
    assert.equal(r.verdict, "unknown");
  });
});

describe("scrutiny audit cure — H4 SMT injection and parsing", () => {
  const injections = [
    `(echo "unsat")\n${SMT_FALSE}`,
    `(assert (not (> n 0)))\n(check-sat)\n(check-sat)`,
    `(declare-const n Int)\n(push)\n(assert (not (> n 0)))\n(check-sat)\n(pop)`,
    `(declare-const n Int)\n(assert (not (> n 0)))\n(get-model)\n(check-sat)`,
    `(declare-const n Int)\n(set-option :timeout 1)\n(assert (not (> n 0)))\n(check-sat)`,
    `(declare-const n Int)\n(assert (not (> n 0)))\n(check-sat)\n(echo "unsat")`,
    `(declare-const n Int)\n(assert (not (> n 0)))\n(exit)`,
    `(declare-const n Int)\n(assert (not (> n 0))) (check-sat) (assert false)`,
  ];
  it("injected / multi-check-sat scripts are rejected before the checker", async () => {
    for (const smt of injections) {
      assert.equal(normalisePreparedSmt(smt), null, smt);
      let called = false;
      const r = await provePreparedSmt(smt, { claim: "x", z3Runner: async () => { called = true; return { available: true, result: "unsat", raw: "unsat" }; } });
      assert.notEqual(r.verdict, "proven", smt);
      assert.equal(called, false, smt);
    }
  });

  it("echo text cannot spoof the first verdict word", async () => {
    // A runner whose raw output starts with an echoed unsat then sat:
    // structured result disagrees with raw first line -> inconclusive.
    const r = await provePreparedSmt(SMT_FALSE, {
      claim: "for all integers n, n > 0",
      z3Runner: async (smt) => /get-model/.test(smt)
        ? { available: true, result: "sat", raw: "sat\n((define-fun n () Int 0))" }
        : { available: true, result: "unsat", raw: "unsat\nsat" },
    });
    assert.equal(r.verdict, "unknown");
  });

  it("model-produced injection is rejected too", async () => {
    const r = await proveClaim({
      claim: "for all integers n, n > 0",
      brainFn: async () => ({ text: "```smt\n(echo \"unsat\")\n(declare-const n Int)\n(assert (not (> n 0)))\n(check-sat)\n```" }),
      z3Runner: async (smt) => /^\s*\(check-sat\)\s*$/.test(smt)
        ? { available: true, result: "sat", raw: "sat" }
        : { available: true, result: "unsat", raw: "unsat" },
    });
    assert.notEqual(r.verdict, "proven");
  });
});

describe("scrutiny audit cure — M1/M2 soundness and retryability", () => {
  it("sat without a real counterexample model is unknown, not refuted", async () => {
    for (const raw of ["sat", "sat\n()", "sat\n(error \"no model\")", ""]) {
      const r = await provePreparedSmt(SMT_FALSE, {
        claim: "for all integers n, n > 0",
        z3Runner: async (smt) => /get-model/.test(smt)
          ? { available: true, result: "sat", raw }
          : { available: true, result: "sat", raw: "sat" },
      });
      assert.equal(r.verdict, "unknown", JSON.stringify(raw));
      assert.equal(r.reason, "counterexample_unavailable");
    }
  });

  it("model verdict with null formalisation is not accepted", async () => {
    const r = await checkClaim("for all integers n, n + 0 = n", dtu("d1", []), {
      useModel: true,
      verifyClaimFn: async () => ({ verdict: "proven", proof: { verdict: "proven", smt: null, engine: "z3" } }),
    });
    assert.equal(r.verdict, "unknown");
    assert.equal(r.cacheable, false);
    const r2 = await checkClaim("for all integers n, n > 0", dtu("d1", []), {
      useModel: true,
      verifyClaimFn: async () => ({ verdict: "refuted", proof: { verdict: "refuted", smt: SMT_FALSE, engine: "z3", counterexample: null } }),
    });
    assert.equal(r2.verdict, "unknown");
    assert.equal(r2.cacheable, false);
  });

  it("z3 unknown/timeout and empty model output are retryable, never cached", async () => {
    const unk = await checkClaim("for all integers n, n + 0 = n",
      dtu("d1", [], { machine: { smt: SMT_TRUE } }),
      { z3Runner: async () => ({ available: true, result: "unknown", raw: "unknown" }) });
    assert.equal(unk.verdict, "unknown");
    assert.equal(unk.cacheable, false);
    const empty = await proveClaim({
      claim: "for all integers n, n + 0 = n",
      brainFn: async () => ({ text: "" }),
      z3Runner: async () => ({ available: true, result: "sat", raw: "sat" }),
    });
    assert.equal(empty.verdict, "unavailable", "empty brain output retries, not permanent unformalisable");
    const explicit = await proveClaim({
      claim: "for all integers n, n + 0 = n",
      brainFn: async () => ({ text: "```smt\n; UNFORMALISABLE\n```" }),
      z3Runner: async () => ({ available: true, result: "sat", raw: "sat" }),
    });
    assert.equal(explicit.verdict, "unformalisable");
  });
});

describe("scrutiny audit cure — M3 cost and caps", () => {
  it("Lean escalation brain call is counted in cost", async () => {
    const r = await proveClaim({
      claim: "for all natural numbers n, n + 0 = n",
      brainFn: async (messages) => /Lean 4/.test(messages[0].content)
        ? { text: "```lean\ntheorem t (n : Nat) : n + 0 = n := by simp\n```" }
        : { text: "```smt\n" + SMT_TRUE + "\n```" },
      z3Runner: async (smt) => /^\s*\(check-sat\)\s*$/.test(smt)
        ? { available: true, result: "sat", raw: "sat" }
        : { available: true, result: "unknown", raw: "unknown" },
      leanRunner: async () => ({ available: true, ok: true, raw: "" }),
    });
    assert.equal(r.verdict, "proven");
    assert.equal(r.brainCalls, 2);
    assert.equal(r.cost, 13, "2 brains (10) + probe + z3 + lean (3)");
  });

  it("chain cost scales with chain length and FAIL overrides matching outputs", async () => {
    const chain = [{ id: "a", check: "x" }, { id: "b", check: "y" }, { id: "c", check: "z" }];
    const spec = { chain, expected: { result: 4 } };
    const ok = await checkClaim("claim", dtu("d1", [], { machine: { numericCheck: spec } }), {
      runChainAsync: async () => ({
        ok: true, verdict: "PASS",
        steps: [{ id: "a", status: "PASS", outputs: { result: { si: 4, unit: "1" } } }],
      }),
    });
    assert.equal(ok.verdict, "proved");
    assert.equal(ok.cost, 3);
    const fail = await checkClaim("claim", dtu("d1", [], { machine: { numericCheck: spec } }), {
      runChainAsync: async () => ({
        ok: true, verdict: "FAIL",
        steps: [{ id: "a", status: "FAIL", outputs: { result: { si: 4, unit: "1" } }, margins: [{ demand: 2, capacity: 1 }] }],
      }),
    });
    assert.equal(fail.verdict, "refuted", "chain FAIL is not overridden by matching expected output");
  });

  it("fractional / NaN caps are rejected in CLI and runner", async () => {
    assert.throws(() => parseArgs(["--max-claims", "1.5"], {}));
    assert.throws(() => parseArgs(["--max-cost", "NaN"], {}));
    assert.throws(() => parseArgs(["--max-claims"], {}));
    assert.throws(() => parseArgs([], { SCRUTINY_MAX_COST: "2.5" }));
    const dir = await seedDirWith([]);
    await assert.rejects(() => runScrutiny({ seedDir: dir, maxClaims: 0.5 }));
    await assert.rejects(() => runScrutiny({ seedDir: dir, maxCost: Number.NaN }));
  });
});

describe("scrutiny audit cure — M4 aggregate", () => {
  it("proved + not_checkable is not proved", () => {
    assert.equal(aggregateVerdict([{ verdict: "proved" }, { verdict: "not_checkable" }]), "unknown");
    assert.equal(aggregateVerdict([{ verdict: "proved" }, { verdict: "proved" }]), "proved");
    assert.equal(aggregateVerdict([{ verdict: "not_checkable" }]), "not_checkable");
    assert.equal(aggregateVerdict([{ verdict: "proved" }, { verdict: "refuted" }]), "refuted");
  });
});

describe("scrutiny audit cure — M5/M7 batch robustness", () => {
  it("null / non-object DTUs and a throwing solver do not abort the batch", async () => {
    const spec = { solverId: "math.symbolic", expected: { result: 4 } };
    const dir = await seedDirWith([
      null, 42, "junk",
      dtu("d1", ["2 + 2 = 4"], { machine: { numericCheck: spec } }),
      dtu("d2", ["Meaning is what a life makes of its limits"]),
    ]);
    const summary = await runScrutiny({ seedDir: dir, write: true, deps: {
      runSelected: async () => { throw new Error("solver exploded"); },
    } });
    assert.equal(summary.invalidDtus, 3);
    assert.equal(summary.verdicts.unknown, 1);
    assert.equal(summary.verdicts.not_checkable, 1);
    const pack = JSON.parse(await readFile(path.join(dir, "pack.json"), "utf8"));
    assert.equal(pack.length, 5, "invalid entries preserved, not dropped");
    assert.equal(pack[0], null);
  });

  it("corrupt pack is reported and never overwritten; other packs still run", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    await writeFile(path.join(dir, "manifest.json"),
      JSON.stringify({ packs: [{ file: "bad.json" }, { file: "good.json" }, { file: "../escape.json" }, { file: "/abs.json" }] }));
    await writeFile(path.join(dir, "bad.json"), "{not json");
    await writeFile(path.join(dir, "good.json"), JSON.stringify([dtu("d1", ["Meaning is what a life makes of its limits"])]));
    const summary = await runScrutiny({ seedDir: dir, write: true });
    assert.equal(summary.packsSkipped, 1);
    assert.equal(summary.verdicts.not_checkable, 1);
    assert.ok(summary.errors.length >= 3, "corrupt pack + traversal + absolute entries reported");
    assert.equal(await readFile(path.join(dir, "bad.json"), "utf8"), "{not json");
  });

  it("corrupt state is quarantined, not silently overwritten", async () => {
    const dir = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    const statePath = path.join(dir, "state.json");
    await writeFile(statePath, "{corrupt!!!");
    const summary = await runScrutiny({ seedDir: dir, statePath });
    assert.equal(summary.stateRecovered, true);
    const names = await readdir(dir);
    const quarantined = names.find((n) => n.includes(".corrupt-"));
    assert.ok(quarantined);
    assert.equal(await readFile(path.join(dir, quarantined), "utf8"), "{corrupt!!!");
  });

  it("a live lock blocks a concurrent run; stale lock is stolen", async () => {
    const dir = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    const statePath = path.join(dir, "state.json");
    await writeFile(`${statePath}.lock`, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
    await assert.rejects(() => runScrutiny({ seedDir: dir, statePath }), /already running/);
    await writeFile(`${statePath}.lock`, JSON.stringify({ pid: 99999999, at: new Date().toISOString() }));
    const summary = await runScrutiny({ seedDir: dir, statePath });
    assert.equal(summary.verdicts.not_checkable, 1);
    await assert.rejects(() => access(`${statePath}.lock`), "lock released after run");
  });

  it("persist in-place refuses corrupt DTU data instead of destroying it", () => {
    const rows = new Map([["d1", { id: "d1", data: "{corrupt" }]]);
    const db = { prepare: () => ({ get: (id) => rows.get(id) || null, run: () => ({ changes: 1 }) }) };
    const r = persistProvenClaim(db, {
      inPlace: true, dtuId: "d1", verdict: "refuted", smt: SMT_FALSE, counterexample: "n = 0",
    });
    assert.equal(r.ok, false);
    assert.equal(rows.get("d1").data, "{corrupt");
  });
});

describe("scrutiny audit cure — M6 numeric edges", () => {
  const spec = (over = {}) => ({ solverId: "math.symbolic", expected: { result: 4 }, ...over });
  const run = (s, out) => checkClaim("claim", dtu("d1", [], { machine: { numericCheck: s } }),
    { runSelected: async () => out });

  it("invalid tolerance / expectation is unknown, never refuted", async () => {
    for (const s of [spec({ tolerance: -1 }), spec({ tolerance: Number.NaN }),
      spec({ expected: {} }), spec({ expected: { result: "4" } }),
      spec({ expected: { result: Number.POSITIVE_INFINITY } })]) {
      const r = await run(s, { status: "PASS", outputs: { result: 4 } });
      assert.equal(r.verdict, "unknown", JSON.stringify(s));
      assert.equal(r.cacheable, false);
    }
  });

  it("missing / non-finite actual output is unknown, not a counterexample", async () => {
    for (const outputs of [{}, { result: Number.NaN }, { result: "4" }, null]) {
      const r = await run(spec(), { status: "PASS", outputs });
      assert.equal(r.verdict, "unknown", JSON.stringify(outputs));
    }
  });

  it("solver FAIL refutes even when outputs match; unknown status is unknown", async () => {
    const fail = await run(spec(), { status: "FAIL", outputs: { result: 4 }, failures: ["overstress"] });
    assert.equal(fail.verdict, "refuted");
    const weird = await run(spec(), { status: "MAYBE", outputs: { result: 4 } });
    assert.equal(weird.verdict, "unknown");
  });
});

describe("scrutiny audit cure — M8 scientific notation cap", () => {
  it("huge exponents are refused by name, not computed", () => {
    assert.throws(() => parse("1e100000000"), /exponent/);
    assert.throws(() => parse("1e-100000000"), /exponent/);
    assert.throws(() => parse("1e999999999999999999"), /exponent/);
    assert.equal(print(parse("1e100")), `1${"0".repeat(100)}`);
  });
  it("engine venv path segments cannot traverse", () => {
    assert.throws(() => engineBinPath("../escape"));
    assert.throws(() => engineBinPath("ok", "../../bin/sh"));
  });
});
