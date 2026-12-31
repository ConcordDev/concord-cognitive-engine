/**
 * Batch scrutiny runner — offline pins with mocked checker/engines.
 * No live model or provider calls: z3Runner, verifyClaimFn and
 * runSelected are injected stubs.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, readdir, access, symlink, mkdir, utimes, rm, stat, appendFile, link, readlink, lstat, realpath, open } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import path from "node:path";

import { runScrutiny, checkClaim, extractClaims, extractClaimEntries, dtuHash, aggregateVerdict, patchPackText, applyScrutiny, SCRUTINY_VERSION, moveLockAside, readBoundedFile, listSeedPacksDetailed, MAX_PACKS, MAX_CLAIMS_PER_DTU, MAX_CLAIM_SCAN, MAX_STATE_BYTES, acquireLock, touchLockIfOwned, writeGuardedAtomic, serializeStateBounded } from "../lib/scrutiny-run.js";
import { provePreparedSmt, persistProvenClaim, proveClaim, normalisePreparedSmt, validateSmt, runZ3, isCounterexampleModel } from "../lib/proof-gate.js";
import { verifyClaim } from "../lib/reason-verify.js";
import { parse, print, evaluateAst, differentiate } from "../lib/conkay/physics/solvers/math-symbolic.js";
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
    assert.deepEqual(extractClaims({ core: { claims: "solo", invariants: [42, " inv "] } }),
      ["solo", "[malformed claim: core.invariants[0] (number)]", "inv"],
      "malformed entries are surfaced, never dropped");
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
    await writeFile(`${statePath}.lock`, JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token: "live" }));
    await assert.rejects(() => runScrutiny({ seedDir: dir, statePath }), /already running/);
    await writeFile(`${statePath}.lock`, JSON.stringify({ pid: 4194303, at: new Date().toISOString(), token: "dead" }));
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

describe("scrutiny cure2 — SMT parser string/atom divergence", () => {
  it("backslash does not escape a quote: hidden push/pop is seen and rejected", async () => {
    // SMT-LIB string escape is a doubled quote; backslash is ordinary.
    // Z3 reads "a\" as a closed string, then real push/assert/pop
    // commands; a backslash-escaping parser reads them as string text.
    const smt = String.raw`(declare-const s String)
(assert (= s "a\")) (push) (assert false) (pop) (assert (= s "a\"))
(check-sat)`;
    assert.equal(validateSmt(smt).ok, false);
    assert.equal(normalisePreparedSmt(smt), null);
    let called = false;
    const r = await provePreparedSmt(smt, {
      claim: "x",
      z3Runner: async () => { called = true; return { available: true, result: "unsat", raw: "unsat" }; },
    });
    assert.notEqual(r.verdict, "proven");
    assert.equal(called, false);
  });

  it("doubled quote is one string; backslash inside a string is ordinary", () => {
    const smt = String.raw`(declare-const s String)
(assert (= s "a\\""b (echo ""unsat"")"))
(check-sat)`;
    assert.equal(validateSmt(smt).ok, true, smt);
    assert.equal(normalisePreparedSmt(smt), smt);
    // A string whose content ends in a quote then a paren: "a"")" is
    // one string (a")), not two strings around a closing paren.
    const tricky = `(declare-const s String)\n(assert (= s "a"")"))\n(check-sat)`;
    assert.equal(validateSmt(tricky).ok, true, tricky);
  });

  it("atoms end at quote/bar and invalid atom characters are rejected", () => {
    // Z3 tokenises (echo"unsat") and (echo|unsat|) with echo as the head.
    for (const smt of [
      `(declare-const n Int)\n(assert (echo"unsat"))\n(check-sat)`,
      `(declare-const n Int)\n(assert (echo|unsat|))\n(check-sat)`,
      `(declare-const n Int)\n(assert (= n 1#2))\n(check-sat)`,
      `(declare-const n Int)\n(assert (= n a:b))\n(check-sat)`,
      String.raw`(declare-const n Int)
(assert (= n foo\bar))
(check-sat)`,
    ]) {
      assert.equal(normalisePreparedSmt(smt), null, smt);
    }
    // Legitimate SMT atoms still pass: keywords, hex/binary, indexed ids.
    assert.equal(validateSmt(
      "(declare-const x (_ BitVec 8))\n(assert (! (= x #x0f) :named a1))\n(assert (= x #b00001111))\n(check-sat)",
    ).ok, true);
    // SMT-LIB quoted symbols hold no backslash at all (there is no
    // escape inside the bars): |a\|b| is not one symbol to the checker.
    assert.equal(validateSmt(
      String.raw`(declare-const |a\|b| Int)` + "\n(assert true)\n(check-sat)",
    ).ok, false);
  });
});

describe("scrutiny cure2 — exponent composition DoS bounds", () => {
  it("composed powers do not materialise an unbounded coefficient", () => {
    const printed = print(parse("((1e100)^100)^100"));
    assert.ok(printed.length < 1000, `printed length ${printed.length}`);
    const printed2 = print(parse("((1e1000)^1000)^1000"));
    assert.ok(printed2.length < 2000, `printed length ${printed2.length}`);
  });
  it("coefficient growth by multiplication/addition is bounded by name", () => {
    assert.throws(() => parse(`${"1e1000*".repeat(20)}1`), /coefficient/);
    assert.throws(() => parse("1e1000*1e1000*1e1000*1e1000*1e1000+1"), /coefficient/);
  });
  it("expression input length is bounded by name", () => {
    assert.throws(() => parse(`${"x+".repeat(6000)}x`), /expression too large/);
    assert.equal(print(parse("x^1000")), "x^1000");
    assert.equal(print(parse("2^10")), "1024");
  });
});

describe("scrutiny cure2 — malformed claims are never dropped into a proof", () => {
  it("non-string and empty claims block proved and are recorded", async () => {
    const claim = "for all integers n, n + 0 = n";
    const dir = await seedDirWith([
      dtu("d1", [42, "", claim], { machine: { formalisationByClaim: { [claim]: SMT_TRUE } } }),
    ]);
    const z3 = z3Stub({ "(+ n 0)": "unsat" });
    const summary = await runScrutiny({ seedDir: dir, write: true, deps: { z3Runner: z3 } });
    assert.equal(summary.verdicts.proved, 0);
    assert.equal(summary.verdicts.unknown, 1);
    const pack = JSON.parse(await readFile(path.join(dir, "pack.json"), "utf8"));
    const rec = pack[0].meta.scrutiny;
    assert.equal(rec.verdict, "unknown");
    assert.equal(rec.claims.length, 3);
    assert.equal(rec.claims[0].verdict, "unknown");
    assert.equal(rec.claims[0].reason, "malformed_claim");
    assert.equal(rec.claims[1].reason, "malformed_claim");
    assert.equal(rec.claims[2].verdict, "proved");
  });

  it("a malformed claims field does not fall back to the summary", async () => {
    const bad = dtu("d1", [], { machine: { smt: SMT_TRUE } });
    bad.core = { claims: { text: "for all integers n, n + 0 = n" }, invariants: [] };
    bad.human = { summary: "for all integers n, n + 0 = n" };
    const dir = await seedDirWith([bad]);
    const z3 = z3Stub({ "(+ n 0)": "unsat" });
    const summary = await runScrutiny({ seedDir: dir, write: true, deps: { z3Runner: z3 } });
    assert.equal(summary.verdicts.unknown, 1);
    assert.equal(summary.verdicts.proved, 0);
    assert.equal(z3.calls.length, 0, "generic SMT must not prove the summary instead");
  });
});

describe("scrutiny cure2 — deterministic-invalid claims do not starve the cap", () => {
  it("invalid SMT and invalid numeric specs are free; later claims still run", async () => {
    const dir = await seedDirWith([
      dtu("bad1", ["for all integers n, n > 0"], { machine: { smt: "(echo \"unsat\")\n(assert false)\n(check-sat)" } }),
      dtu("bad2", ["2 + 2 = 4"], { machine: { numericCheck: { solverId: "math.symbolic", expected: {}, tolerance: -1 } } }),
      dtu("good", ["for all integers n, n + 0 = n"], { machine: { smt: SMT_TRUE } }),
    ]);
    const z3 = z3Stub({ "(+ n 0)": "unsat" });
    let solverCalls = 0;
    const deps = { z3Runner: z3, runSelected: async () => { solverCalls += 1; return { status: "PASS", outputs: {} }; } };
    const summary = await runScrutiny({ seedDir: dir, write: true, maxClaims: 1, maxCost: 2, deps });
    assert.equal(summary.verdicts.unknown, 2);
    assert.equal(summary.verdicts.proved, 1, "valid claim behind invalid ones is reached");
    assert.equal(summary.checkedClaims, 1);
    assert.equal(summary.capped, false);
    assert.equal(solverCalls, 0, "invalid numeric spec never reaches a solver");
    const callsBefore = z3.calls.length;
    const second = await runScrutiny({ seedDir: dir, write: true, maxClaims: 1, maxCost: 2, deps });
    assert.equal(second.verdicts.proved, 1);
    assert.equal(second.verdicts.unknown, 2);
    assert.equal(z3.calls.length, callsBefore, "invalid claims stay free on rerun");
  });
});

describe("scrutiny cure2 — manifest symlink escape", () => {
  it("a manifest pack through a symlinked directory outside the seed dir is refused", async () => {
    const base = await mkdtemp(path.join(tmpdir(), "scrutiny-link-"));
    const seed = path.join(base, "seed");
    const outside = path.join(base, "outside");
    await mkdir(seed); await mkdir(outside);
    const outsidePack = path.join(outside, "pack.json");
    const outsideRaw = JSON.stringify([dtu("x", ["Meaning is what a life makes of its limits"])]);
    await writeFile(outsidePack, outsideRaw);
    await symlink(outside, path.join(seed, "linkdir"), "dir");
    await symlink(outsidePack, path.join(seed, "link.json"));
    await writeFile(path.join(seed, "manifest.json"),
      JSON.stringify({ packs: [{ file: "linkdir/pack.json" }, { file: "link.json" }] }));
    const summary = await runScrutiny({ seedDir: seed, write: true });
    assert.equal(summary.packs, 0);
    assert.equal(summary.verdicts.not_checkable, 0);
    assert.ok(summary.errors.some((e) => e.reason === "pack_path_outside_seed_dir"));
    assert.equal(await readFile(outsidePack, "utf8"), outsideRaw, "outside pack never rewritten");
  });

  it("directory-scan fallback also refuses symlinked packs escaping the seed dir", async () => {
    const base = await mkdtemp(path.join(tmpdir(), "scrutiny-link-"));
    const seed = path.join(base, "seed");
    await mkdir(seed);
    const outsidePack = path.join(base, "outside.json");
    await writeFile(outsidePack, JSON.stringify([dtu("x", ["Meaning is what a life makes of its limits"])]));
    await symlink(outsidePack, path.join(seed, "link.json"));
    await writeFile(path.join(seed, "good.json"),
      JSON.stringify([dtu("g", ["Meaning is what a life makes of its limits"])]));
    const summary = await runScrutiny({ seedDir: seed, write: true });
    assert.equal(summary.packs, 1);
    assert.equal(summary.verdicts.not_checkable, 1);
    assert.ok(summary.errors.some((e) => e.reason === "pack_path_outside_seed_dir"));
  });
});

describe("scrutiny cure2 — state formalisation validation", () => {
  it("a planted state record with a fake formalisation is rechecked, not skipped", async () => {
    const claim = "for all integers n, n + 0 = n";
    const planted = dtu("d1", [claim], { machine: { smt: SMT_TRUE } });
    const dir = await seedDirWith([planted]);
    const statePath = path.join(dir, "state.json");
    const hash = dtuHash(planted);
    const fakeRecord = {
      verdict: "proved", hash, version: SCRUTINY_VERSION, scope: "private",
      checkedAt: new Date().toISOString(), engine: "z3",
      claims: [{ claim, verdict: "proved", formalisation: "trust me", engine: "z3", counterexample: null, reason: null, version: SCRUTINY_VERSION }],
    };
    await writeFile(statePath, JSON.stringify({
      version: SCRUTINY_VERSION,
      dtus: { [`d1\u0000${hash}`]: { hash, record: fakeRecord } },
      claims: {},
    }));
    const z3 = z3Stub({ "(+ n 0)": "unsat" });
    const summary = await runScrutiny({ seedDir: dir, statePath, deps: { z3Runner: z3 } });
    assert.ok(z3.calls.length > 0, "fake formalisation must be rechecked");
    assert.equal(summary.skippedUnchanged, 0);
    assert.equal(summary.verdicts.proved, 1);
  });

  it("a valid SMT that is not this claim's prepared formalisation is not trusted", async () => {
    const claim = "for all integers n, n + 0 = n";
    const planted = dtu("d1", [claim], { machine: { smt: SMT_TRUE } });
    const dir = await seedDirWith([planted]);
    const statePath = path.join(dir, "state.json");
    const hash = dtuHash(planted);
    await writeFile(statePath, JSON.stringify({
      version: SCRUTINY_VERSION,
      dtus: { [`d1\u0000${hash}`]: { hash, record: {
        verdict: "proved", hash, version: SCRUTINY_VERSION, scope: "private",
        checkedAt: new Date().toISOString(), engine: "z3",
        claims: [{ claim, verdict: "proved", formalisation: SMT_FALSE, engine: "z3", counterexample: null, reason: null, version: SCRUTINY_VERSION }],
      } } },
      claims: {},
    }));
    const z3 = z3Stub({ "(+ n 0)": "unsat" });
    const summary = await runScrutiny({ seedDir: dir, statePath, deps: { z3Runner: z3 } });
    assert.ok(z3.calls.length > 0);
    assert.equal(summary.skippedUnchanged, 0);
  });

  it("a tampered claim-cache formalisation is rechecked", async () => {
    const dir = await seedDirWith([
      dtu("d1", ["for all integers n, n + 0 = n"], { machine: { smt: SMT_TRUE } }),
    ]);
    const statePath = path.join(dir, "state.json");
    const z3 = z3Stub({ "(+ n 0)": "unsat" });
    await runScrutiny({ seedDir: dir, statePath, deps: { z3Runner: z3 } });
    const state = JSON.parse(await readFile(statePath, "utf8"));
    state.dtus = {};
    for (const entry of Object.values(state.claims)) entry.formalisation = "trust me";
    await writeFile(statePath, JSON.stringify(state));
    const callsBefore = z3.calls.length;
    const summary = await runScrutiny({ seedDir: dir, statePath, deps: { z3Runner: z3 } });
    assert.ok(z3.calls.length > callsBefore, "tampered claim cache must be rechecked");
    assert.equal(summary.verdicts.proved, 1);
  });
});

describe("scrutiny cure2 — lock pid reuse", () => {
  it("an old lock is stolen even when its pid is alive again (pid reuse)", async () => {
    const dir = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    const statePath = path.join(dir, "state.json");
    const old = new Date(Date.now() - 7 * 3600_000);
    await writeFile(`${statePath}.lock`, JSON.stringify({ pid: process.pid, at: old.toISOString() }));
    await utimes(`${statePath}.lock`, old, old); // mtime old too: not a fresh lock
    const summary = await runScrutiny({ seedDir: dir, statePath });
    assert.equal(summary.verdicts.not_checkable, 1);
    await assert.rejects(() => access(`${statePath}.lock`), "lock released after run");
  });
});

describe("scrutiny cure2 — pack rewrite preserves precision and duplicate keys", () => {
  it("only meta.scrutiny changes; big numbers and duplicate keys stay byte-identical", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    await writeFile(path.join(dir, "manifest.json"), JSON.stringify({ packs: [{ file: "pack.json" }] }));
    const raw = `[{"id":"d1","big":9007199254740993,"huge":1e999,"neg":-0,"dup":1,"dup":2,`
      + `"human":{"summary":"Meaning is what a life makes of its limits"},`
      + `"core":{"claims":["Meaning is what a life makes of its limits"],"invariants":[]},`
      + `"machine":{},"meta":{"keep":1,"scrutiny":{"verdict":"proved"},"scrutiny":{"verdict":"unknown"}}}]`;
    await writeFile(path.join(dir, "pack.json"), raw);
    const summary = await runScrutiny({ seedDir: dir, write: true });
    assert.equal(summary.verdicts.not_checkable, 1);
    const after = await readFile(path.join(dir, "pack.json"), "utf8");
    assert.ok(after.includes('"big":9007199254740993'), after);
    assert.ok(after.includes('"huge":1e999'), after);
    assert.ok(after.includes('"neg":-0'), after);
    assert.ok(after.includes('"dup":1,"dup":2'), after);
    assert.ok(after.includes('"scrutiny":{"verdict":"proved"}'),
      "shadowed duplicate scrutiny key is preserved untouched");
    const pack = JSON.parse(after);
    assert.equal(pack[0].meta.keep, 1);
    assert.equal(pack[0].meta.scrutiny.verdict, "not_checkable",
      "effective (last) scrutiny key carries the new verdict");
  });
});

describe("scrutiny cure2 — cap below reserve diagnostic", () => {
  it("names the reserve the cap can never meet and still runs cheaper claims", async () => {
    const dir = await seedDirWith([
      dtu("model", ["for all integers n, n + 0 = n"]),
      dtu("prepared", ["for all integers m, m + 0 = m"], { machine: { smt: SMT_TRUE } }),
      dtu("free", ["Meaning is what a life makes of its limits"]),
    ]);
    const z3 = z3Stub({ "(+ n 0)": "unsat" });
    const summary = await runScrutiny({
      seedDir: dir, write: true, useModel: true, maxClaims: 10, maxCost: 5,
      deps: { z3Runner: z3, verifyClaimFn: async () => { throw new Error("must not be called"); } },
    });
    assert.equal(summary.capped, true);
    assert.match(summary.cappedReason || "", /cap_below_reserve/);
    assert.match(summary.cappedReason || "", /reserve=13/);
    assert.match(summary.cappedReason || "", /maxCost=5/);
    assert.equal(summary.verdicts.proved, 1, "cheaper prepared claim behind it still runs");
    assert.equal(summary.verdicts.not_checkable, 1, "free claim behind it still runs");
    const deferred = summary.results.find((r) => r.deferred);
    assert.match(deferred.reason || "", /cap_below_reserve/);
  });
});

describe("scrutiny cure3 — F1 SMT lexer: CR comments, quoted backslash, whitespace", () => {
  it("a comment ends at CR as well as LF, so a command after CR is seen", () => {
    // SMT-LIB: a comment ends at the first line-breaking character.
    // Reading past a bare CR hides the echo from the validator while
    // the checker executes it.
    for (const smt of [
      `(declare-const n Int)\n; note\r(echo "unsat")\n(assert false)\n(check-sat)`,
      `(declare-const n Int)\r; note\r(push)\r(assert false)\r(check-sat)`,
    ]) {
      assert.equal(validateSmt(smt).ok, false, JSON.stringify(smt));
      assert.equal(normalisePreparedSmt(smt), null);
    }
    // CRLF comments and CR whitespace remain legitimate.
    assert.equal(validateSmt(
      "(declare-const n Int)\r\n; a comment\r\n(assert (> n 0))\r\n(check-sat)",
    ).ok, true);
  });

  it("only space/tab/CR/LF are whitespace; other JS whitespace is rejected", () => {
    for (const ws of ["\f", "\v", "\u00a0", "\ufeff", "\u2028"]) {
      const smt = `(declare-const n Int)${ws}(assert true)\n(check-sat)`;
      assert.equal(validateSmt(smt).ok, false, JSON.stringify(ws));
    }
    assert.equal(validateSmt("(declare-const\tn\tInt)\n(assert\ttrue)\n(check-sat)").ok, true);
  });

  it("quoted symbols and strings hold no backslash escape / control / non-ASCII", () => {
    for (const smt of [
      String.raw`(declare-const |a\\b| Int)` + "\n(assert true)\n(check-sat)",
      "(declare-const s String)\n(assert (= s \"a\u0000b\"))\n(check-sat)",
      "(declare-const s String)\n(assert (= s \"caf\u00e9\"))\n(check-sat)",
      "(declare-const |a\u0007b| Int)\n(assert true)\n(check-sat)",
    ]) {
      assert.equal(validateSmt(smt).ok, false, JSON.stringify(smt));
    }
    // A quoted symbol with spaces is one legitimate symbol.
    assert.equal(validateSmt(
      "(declare-const |a b| Int)\n(assert (> |a b| 0))\n(check-sat)",
    ).ok, true);
  });
});

describe("scrutiny cure3 — F3 counterexample must define the declared names/sorts", () => {
  const smt = "(declare-const n Int)\n(declare-fun f (Int) Bool)\n(assert (not (> n 0)))\n(check-sat)";
  it("junk models are not counterexamples", () => {
    for (const model of [
      "((define-fun junk () Int 0) (define-fun f ((x Int)) Bool true))", // undeclared name
      "((define-fun n () Bool true) (define-fun f ((x Int)) Bool true))", // wrong sort
      "((define-fun n ((x Int)) Int 0) (define-fun f ((x Int)) Bool true))", // wrong arity
      "((define-fun n () Int 0) (define-fun f ((x Bool)) Bool true))", // wrong arg sort
      "((define-fun n () Int 0))", // missing declared f
      "((define-fun n () Int 0) (define-fun n () Int 1) (define-fun f ((x Int)) Bool true))", // duplicate
      "((define-fun n () Int (echo \"x\")) (define-fun f ((x Int)) Bool true))", // command in body
      "((define-fun n () Int) (define-fun f ((x Int)) Bool true))", // no body
    ]) {
      assert.equal(isCounterexampleModel(model, smt), false, model);
    }
    assert.equal(isCounterexampleModel(
      "((define-fun n () Int 0) (define-fun f ((x!0 Int)) Bool true))", smt), true);
    assert.equal(isCounterexampleModel("()", "(assert false)\n(check-sat)"), true);
    assert.equal(isCounterexampleModel("()", smt), false);
  });

  it("a planted state refutation with a junk counterexample is rechecked", async () => {
    const claim = "for all integers n, n > 0";
    const planted = dtu("d1", [claim], { machine: { smt: SMT_FALSE } });
    const dir = await seedDirWith([planted]);
    const statePath = path.join(dir, "state.json");
    const hash = dtuHash(planted);
    await writeFile(statePath, JSON.stringify({
      version: SCRUTINY_VERSION,
      dtus: { [`d1\u0000${hash}`]: { hash, record: {
        verdict: "refuted", hash, version: SCRUTINY_VERSION, scope: "private",
        checkedAt: new Date().toISOString(), engine: "z3",
        claims: [{ claim, verdict: "refuted", formalisation: SMT_FALSE, engine: "z3",
          counterexample: "((define-fun junk () Int 0))", reason: null, version: SCRUTINY_VERSION }],
      } } },
      claims: {},
    }));
    const z3 = z3Stub({ "(not (> n 0))": "sat" });
    const summary = await runScrutiny({ seedDir: dir, statePath, deps: { z3Runner: z3 } });
    assert.ok(z3.calls.length > 0, "junk counterexample must not be trusted from state");
    assert.equal(summary.skippedUnchanged, 0);
    assert.equal(summary.verdicts.refuted, 1, "real checker model still refutes");
  });
});

describe("scrutiny cure3 — F2 deep nesting and per-pack write isolation", () => {
  it("a deeply nested DTU is written and does not abort later packs", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    await writeFile(path.join(dir, "manifest.json"),
      JSON.stringify({ packs: [{ file: "deep.json" }, { file: "good.json" }] }));
    const claim = "Meaning is what a life makes of its limits";
    const deep = `[{"id":"deep","x":${"[".repeat(5000)}${"]".repeat(5000)},`
      + `"human":{"summary":"${claim}"},"core":{"claims":["${claim}"]},"machine":{},"meta":{}}]`;
    await writeFile(path.join(dir, "deep.json"), deep);
    await writeFile(path.join(dir, "good.json"), JSON.stringify([dtu("g", [claim])]));
    const summary = await runScrutiny({ seedDir: dir, write: true });
    assert.equal(summary.packs, 2);
    assert.equal(summary.verdicts.not_checkable, 2);
    assert.ok((await readFile(path.join(dir, "deep.json"), "utf8")).includes('"scrutiny"'),
      "deep pack patched in place");
    assert.equal(JSON.parse(await readFile(path.join(dir, "good.json"), "utf8"))[0].meta.scrutiny.verdict,
      "not_checkable");
    // The textual patcher itself is iterative, not depth-capped.
    assert.ok(patchPackText(deep, new Map([[0, { verdict: "unknown" }]])).includes('"scrutiny"'));
  });

  it("a pack write failure is reported per pack; the batch continues", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    await writeFile(path.join(dir, "manifest.json"),
      JSON.stringify({ packs: [{ file: "a.json" }, { file: "b.json" }] }));
    await writeFile(path.join(dir, "a.json"), JSON.stringify([
      dtu("d1", ["for all integers n, n + 0 = n"], { machine: { smt: SMT_TRUE } }),
    ]));
    await writeFile(path.join(dir, "b.json"),
      JSON.stringify([dtu("d2", ["Meaning is what a life makes of its limits"])]));
    let swapped = false;
    const z3 = async () => {
      if (!swapped) { // pack path becomes a directory mid-run: rename must fail
        swapped = true;
        await rm(path.join(dir, "a.json"));
        await mkdir(path.join(dir, "a.json"));
      }
      return { available: true, result: "unsat", raw: "unsat" };
    };
    const summary = await runScrutiny({ seedDir: dir, write: true, deps: { z3Runner: z3 } });
    assert.equal(summary.verdicts.proved, 1);
    assert.equal(summary.verdicts.not_checkable, 1, "later pack still processed after write failure");
    assert.ok(summary.errors.some((e) => e.pack === "a.json"
      && /pack_changed_during_run/.test(e.reason) && /not_regular_file/.test(e.reason)),
      JSON.stringify(summary.errors));
    assert.ok((await stat(path.join(dir, "a.json"))).isDirectory(),
      "swapped-in directory is preserved, never renamed over");
  });
});

describe("scrutiny cure3 — F4 lock timestamps", () => {
  it("a fresh lock with an old timestamp and a live pid is not stolen", async () => {
    const dir = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    const statePath = path.join(dir, "state.json");
    // mtime is now (just written); only the embedded `at` is old. That
    // is a live holder with a skewed clock, not evidence of staleness.
    await writeFile(`${statePath}.lock`, JSON.stringify({
      pid: process.pid, at: new Date(Date.now() - 7 * 3600_000).toISOString(), token: "live",
    }));
    await assert.rejects(() => runScrutiny({ seedDir: dir, statePath }), /already running/);
  });

  it("a future timestamp is not stale even with an old mtime", async () => {
    const dir = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    const statePath = path.join(dir, "state.json");
    await writeFile(`${statePath}.lock`, JSON.stringify({
      pid: process.pid, at: new Date(Date.now() + 7 * 3600_000).toISOString(), token: "live",
    }));
    const old = new Date(Date.now() - 7 * 3600_000);
    await utimes(`${statePath}.lock`, old, old);
    await assert.rejects(() => runScrutiny({ seedDir: dir, statePath }), /already running/);
  });
});

describe("scrutiny cure3 — F5 FIFO and size bounds", () => {
  it("a FIFO pack is reported, never blocks the batch", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    await writeFile(path.join(dir, "manifest.json"),
      JSON.stringify({ packs: [{ file: "fifo.json" }, { file: "good.json" }] }));
    await promisify(execFile)("mkfifo", [path.join(dir, "fifo.json")]);
    await writeFile(path.join(dir, "good.json"),
      JSON.stringify([dtu("g", ["Meaning is what a life makes of its limits"])]));
    const summary = await Promise.race([
      runScrutiny({ seedDir: dir, write: true }),
      new Promise((_, reject) => setTimeout(() => reject(new Error("batch hung on FIFO")), 8000)),
    ]);
    assert.equal(summary.verdicts.not_checkable, 1, "good pack still runs");
    assert.ok(summary.errors.some((e) => e.pack === "fifo.json"), JSON.stringify(summary.errors));
  });

  it("oversized pack / manifest / state are bounded and reported", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    await writeFile(path.join(dir, "manifest.json"),
      JSON.stringify({ packs: [{ file: "big.json" }, { file: "good.json" }] }));
    await writeFile(path.join(dir, "big.json"),
      JSON.stringify([dtu("big", ["x".repeat(17 * 1024 * 1024)])]));
    await writeFile(path.join(dir, "good.json"),
      JSON.stringify([dtu("g", ["Meaning is what a life makes of its limits"])]));
    const summary = await runScrutiny({ seedDir: dir, write: true });
    assert.equal(summary.verdicts.not_checkable, 1);
    assert.ok(summary.errors.some((e) => e.pack === "big.json" && /too_large/.test(e.reason)),
      JSON.stringify(summary.errors));

    const dir2 = await seedDirWith([dtu("g", ["Meaning is what a life makes of its limits"])]);
    await writeFile(path.join(dir2, "manifest.json"),
      `${JSON.stringify({ packs: [{ file: "pack.json" }] })}${" ".repeat(2 * 1024 * 1024)}`);
    const s2 = await runScrutiny({ seedDir: dir2, write: true });
    assert.ok(s2.errors.some((e) => e.pack === "manifest.json"
      && e.reason === "manifest_too_large"), JSON.stringify(s2.errors));
    assert.equal(s2.packs, 0, "oversized manifest scans nothing (no scan fallback)");
    assert.equal(s2.verdicts.not_checkable, 0);

    const dir3 = await seedDirWith([dtu("g", ["Meaning is what a life makes of its limits"])]);
    const statePath = path.join(dir3, "state.json");
    await writeFile(statePath, " ".repeat(17 * 1024 * 1024));
    const s3 = await runScrutiny({ seedDir: dir3, statePath });
    assert.equal(s3.stateRecovered, true, "oversized state quarantined, not loaded");
    assert.equal(s3.verdicts.not_checkable, 1);
  });
});

describe("scrutiny cure3 — F6 symbolic work bound", () => {
  it("nested-function differentiation refuses by name instead of grinding", () => {
    let expr = "x";
    for (let i = 0; i < 200; i += 1) expr = `sin(${expr})`;
    assert.throws(() => differentiate(parse(expr), "x"), /work budget/);
    const product = `${Array.from({ length: 800 }, (_, i) => `v${i}`).join("*")}*x`;
    assert.throws(() => differentiate(parse(product), "x"), /work budget/);
    // Ordinary symbolic work is unaffected.
    assert.equal(print(differentiate(parse("x*sin(x)"), "x")), "cos(x)*x + sin(x)");
    assert.equal(print(parse("x^2 + 3*x + 2")), "x^2 + 3*x + 2");
  });
});

describe("scrutiny cure3 — F7 same-DTU cap starvation", () => {
  it("cheaper claims behind a cap-below-reserve claim in the same DTU still run", async () => {
    const modelClaim = "for all integers n, n + 0 = n";
    const preparedClaim = "for all integers m, m + 0 = m";
    const dir = await seedDirWith([
      dtu("d1", [modelClaim, preparedClaim],
        { machine: { formalisationByClaim: { [preparedClaim]: SMT_TRUE } } }),
    ]);
    const z3 = z3Stub({ "(+ n 0)": "unsat" });
    const first = await runScrutiny({
      seedDir: dir, write: true, useModel: true, maxClaims: 10, maxCost: 5,
      deps: { z3Runner: z3, verifyClaimFn: async () => { throw new Error("model must not run"); } },
    });
    assert.equal(first.capped, true);
    assert.match(first.cappedReason || "", /cap_below_reserve/);
    assert.equal(first.checkedClaims, 1, "prepared claim behind the model claim was checked");
    // Raising the cap completes the DTU; the prepared claim is cached.
    const second = await runScrutiny({
      seedDir: dir, write: true, useModel: true, maxClaims: 10, maxCost: 25,
      deps: {
        z3Runner: z3,
        verifyClaimFn: async () => ({ verdict: "proven", proof: { verdict: "proven", smt: SMT_TRUE, engine: "z3" } }),
      },
    });
    assert.equal(second.verdicts.proved, 1);
    assert.equal(second.checkedClaims, 1, "only the model claim needed checking on rerun");
  });
});

describe("scrutiny cure3 — non-object meta is preserved, never replaced", () => {
  it("meta string/array/null survives; other DTUs still written", async () => {
    const claim = "Meaning is what a life makes of its limits";
    const dir = await seedDirWith([
      dtu("s", [claim], { meta: "keep-me" }),
      dtu("a", [claim], { meta: [1, 2] }),
      dtu("n", [claim], { meta: null }),
      dtu("ok", [claim]),
    ]);
    const summary = await runScrutiny({ seedDir: dir, write: true });
    assert.equal(summary.verdicts.not_checkable, 4);
    const pack = JSON.parse(await readFile(path.join(dir, "pack.json"), "utf8"));
    assert.equal(pack[0].meta, "keep-me");
    assert.deepEqual(pack[1].meta, [1, 2]);
    assert.equal(pack[2].meta, null);
    assert.equal(pack[3].meta.scrutiny.verdict, "not_checkable");
    assert.equal(summary.errors.filter((e) => e.reason === "meta_not_object").length, 3,
      JSON.stringify(summary.errors));
    assert.throws(() => applyScrutiny({ meta: "keep-me" }, { verdict: "unknown" }), /meta/);
    assert.throws(
      () => patchPackText('[{"id":"x","meta":"keep-me"}]', new Map([[0, { verdict: "unknown" }]])),
      /meta/);
  });
});

describe("scrutiny cure4 — lock steal identity and link-back conflict", () => {
  it("an unreadable successor is matched by inode only, never by unreadability", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    const lockPath = path.join(dir, "state.json.lock");
    // A fresh successor whose contents cannot be parsed as a lock
    // record. Stealing a *different* (stale, unreadable) lock must
    // not delete this one just because it is also unreadable.
    await writeFile(lockPath, "successor-not-json");
    const successorIno = (await stat(lockPath)).ino;
    const conflict = await moveLockAside(lockPath, null, successorIno + 1);
    assert.equal(conflict.conflict, true);
    assert.equal(await readFile(lockPath, "utf8"), "successor-not-json",
      "displaced successor lock is linked back intact");
    assert.deepEqual((await readdir(dir)).filter((n) => n.includes(".aside-")), [],
      "successful link-back leaves no aside file");
    // The exact inode that was judged stale is the one that moves.
    const moved = await moveLockAside(lockPath, null, successorIno);
    assert.equal(moved.moved, true);
    await assert.rejects(() => access(lockPath));
  });

  it("a link-back conflict preserves the displaced lock instead of deleting it", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    const lockPath = path.join(dir, "state.json.lock");
    await writeFile(lockPath, JSON.stringify({ pid: process.pid, token: "displaced" }));
    // Between the rename-aside and the link-back, another holder
    // creates its lock at the path: link-back must fail, and the
    // displaced lock must survive aside — unlinking it would
    // silently destroy a live holder's lock record.
    const result = await moveLockAside(lockPath, "someone-else", undefined, {
      onDisplaced: async () => {
        await writeFile(lockPath, JSON.stringify({ pid: process.pid, token: "new-holder" }));
      },
    });
    assert.equal(result.conflict, true);
    assert.ok(result.aside, "conflict names the preserved aside file");
    assert.match(await readFile(result.aside, "utf8"), /displaced/);
    assert.match(await readFile(lockPath, "utf8"), /new-holder/,
      "the new holder's lock is untouched");
  });

  it("a fresh unreadable lock blocks; an old unreadable lock is stolen", async () => {
    const dir = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    const statePath = path.join(dir, "state.json");
    await writeFile(`${statePath}.lock`, "not a lock record");
    await assert.rejects(() => runScrutiny({ seedDir: dir, statePath }), /already running/);
    const old = new Date(Date.now() - 7 * 3600_000);
    await utimes(`${statePath}.lock`, old, old);
    const summary = await runScrutiny({ seedDir: dir, statePath });
    assert.equal(summary.verdicts.not_checkable, 1);
    await assert.rejects(() => access(`${statePath}.lock`), "lock released after run");
  });
});

describe("scrutiny cure4 — numeric counterexample consistency", () => {
  const claim = "the result is 100";
  const spec = { solverId: "math.symbolic", expected: { result: 100 }, tolerance: 0.01 };

  async function plantedNumeric(counterexample) {
    const planted = dtu("d1", [claim], { machine: { numericCheck: spec } });
    const dir = await seedDirWith([planted]);
    const statePath = path.join(dir, "state.json");
    const hash = dtuHash(planted);
    await writeFile(statePath, JSON.stringify({
      version: SCRUTINY_VERSION,
      dtus: { [`d1\u0000${hash}`]: { hash, record: {
        verdict: "refuted", hash, version: SCRUTINY_VERSION, scope: "private",
        checkedAt: new Date().toISOString(), engine: "math.symbolic",
        claims: [{ claim, verdict: "refuted", formalisation: JSON.stringify(spec),
          engine: "math.symbolic", counterexample, reason: "solver_fail",
          version: SCRUTINY_VERSION }],
      } } },
      claims: {},
    }));
    let calls = 0;
    const summary = await runScrutiny({ seedDir: dir, statePath, deps: {
      runSelected: async () => { calls += 1; return { status: "PASS", outputs: { result: 100 } }; },
    } });
    return { summary, calls };
  }

  it("a mismatch actual must lie outside tolerance; failure shapes must be real", async () => {
    const valid = [
      [{ key: "result", expected: 100, actual: 101.1, tolerance: 0.01 }],
      [{ key: "result", expected: 100, actual: 98.9, tolerance: 0.01 }],
      [{ demand: 2, capacity: 1 }],
      [{ check: "stress", demand: 2, capacity: 1, unit: "Pa" }],
      [{ name: "residual_check", detail: "residual exceeds tolerance" }],
      [{ check: "model_verification", detail: "model does not satisfy the clauses" }],
      [{ kind: "joint_verdict", reason: "joint failed: bending" }],
      [{ status: "FAIL", detail: "overstress" }],
      [{ status: "FAIL", outputs: { result: 100 } }],
    ];
    for (const counterexample of valid) {
      const { summary, calls } = await plantedNumeric(counterexample);
      assert.equal(calls, 0, `valid counterexample trusted: ${JSON.stringify(counterexample)}`);
      assert.equal(summary.skippedUnchanged, 1);
      assert.equal(summary.verdicts.refuted, 1);
    }
    const invalid = [
      [{ key: "result", expected: 100, actual: 100, tolerance: 0.01 }], // inside tolerance
      [{ key: "result", expected: 100, actual: 101, tolerance: 0.01 }], // exactly at tolerance
      [{ key: "result", expected: 100, actual: 99.5, tolerance: 0.01 }],
      [{ key: "result", expected: 100, actual: 102, tolerance: 0.02 }], // wrong tolerance
      [{ key: "other", expected: 100, actual: 102, tolerance: 0.01 }],
      [{ name: "residual_check" }],
      [{ detail: "overstress" }],
      [{ name: "residual_check", detail: "" }],
      [{ kind: "joint_verdict" }],
      [{ demand: 2 }],
      [{ capacity: 1 }],
      [{ demand: 1, capacity: 2 }], // margin that passes
      [{ demand: "2", capacity: 1 }],
      [{ status: "FAIL" }],
      [{ status: "FAIL", outputs: {} }],
      [{ status: "FAIL", outputs: { result: "100" } }],
      ["overstress"],
      [{}],
    ];
    for (const counterexample of invalid) {
      const { summary, calls } = await plantedNumeric(counterexample);
      assert.ok(calls > 0, `junk counterexample rechecked: ${JSON.stringify(counterexample)}`);
      assert.equal(summary.skippedUnchanged, 0);
      assert.equal(summary.verdicts.proved, 1, "recheck decides, not the planted record");
    }
  });

  it("solver failure entries are normalised to cache-valid shapes", async () => {
    const failSpec = { solverId: "math.symbolic", expected: { result: 4 } };
    const r = await checkClaim("claim", dtu("d1", [], { machine: { numericCheck: failSpec } }), {
      runSelected: async () => ({
        status: "FAIL", outputs: { result: 4 },
        failures: ["overstress", { name: "residual_check", detail: "too big" },
          { junk: true }, 42, "", { demand: 1, capacity: 2 }],
      }),
    });
    assert.equal(r.verdict, "refuted");
    assert.deepEqual(r.counterexample, [
      { status: "FAIL", detail: "overstress" },
      { name: "residual_check", detail: "too big" },
    ]);
    assert.equal(r.cacheable, true);

    // Failure evidence is bounded: entry count and string length
    // are capped (truncation labelled), so a solver cannot bloat
    // the state/pack record past its own read bound.
    const bounded = await checkClaim("claim", dtu("d1", [], { machine: { numericCheck: failSpec } }), {
      runSelected: async () => ({
        status: "FAIL", outputs: { result: 4 },
        failures: Array.from({ length: 500 }, (_, i) => `failure ${i} ${"x".repeat(5000)}`),
      }),
    });
    assert.equal(bounded.counterexample.length, 100);
    assert.ok(bounded.counterexample[0].detail.length <= 2100);
    assert.match(bounded.counterexample[0].detail, /truncated/);

    // A chain FAIL whose margins do not actually fail falls back to
    // the FAIL marker bound to the outputs, never a passing margin.
    const chain = await checkClaim("claim", dtu("d1", [], {
      machine: { numericCheck: { chain: [{ id: "a" }], expected: { result: 4 } } },
    }), {
      runChainAsync: async () => ({
        ok: true, verdict: "FAIL",
        steps: [{ id: "a", status: "FAIL", outputs: { result: { si: 4 } },
          margins: [{ demand: 1, capacity: 2 }, { demand: "3", capacity: 1 }] }],
      }),
    });
    assert.equal(chain.verdict, "refuted");
    assert.deepEqual(chain.counterexample, [{ status: "FAIL", outputs: { result: 4 } }]);
    assert.equal(chain.cacheable, true);

    // End to end: a string-failure refutation is cached, so the
    // second run skips it instead of re-running the solver forever.
    const dir = await seedDirWith([
      dtu("d1", ["the result is 4"], { machine: { numericCheck: failSpec } }),
    ]);
    const statePath = path.join(dir, "state.json");
    let calls = 0;
    const deps = { runSelected: async () => {
      calls += 1;
      return { status: "FAIL", outputs: { result: 4 }, failures: ["overstress"] };
    } };
    const first = await runScrutiny({ seedDir: dir, statePath, deps });
    assert.equal(first.verdicts.refuted, 1);
    const second = await runScrutiny({ seedDir: dir, statePath, deps });
    assert.equal(second.skippedUnchanged, 1);
    assert.equal(calls, 1, "normalised failure counterexample is cache-valid");
  });
});

describe("scrutiny cure4 — scan truncation, bounded-read growth, state-save throttle", () => {
  it("directory scan truncation past MAX_PACKS is reported, not silent", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    const first = path.join(dir, "pack-00000.json");
    await writeFile(first, "[]");
    for (let base = 1; base <= MAX_PACKS; base += 500) {
      await Promise.all(Array.from(
        { length: Math.min(500, MAX_PACKS - base + 1) },
        (_, k) => writeFile(
          path.join(dir, `pack-${String(base + k).padStart(5, "0")}.json`), "[]")));
    }
    const errors = [];
    const packs = await listSeedPacksDetailed(dir, errors);
    assert.equal(packs.length, MAX_PACKS);
    assert.equal(packs[0], "pack-00000.json");
    assert.equal(packs.at(-1), `pack-${String(MAX_PACKS - 1).padStart(5, "0")}.json`,
      "bounded scan keeps the lexicographically first packs");
    assert.ok(errors.some((e) => /pack_scan_truncated/.test(e.reason)
      && e.reason.includes(String(MAX_PACKS + 1))), JSON.stringify(errors));
  });

  it("a file that grows after the size check is still read within the bound", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    const file = path.join(dir, "pack.json");
    await writeFile(file, "[]");
    const grown = await readBoundedFile(file, 1024, {
      onStat: async () => { await appendFile(file, " ".repeat(1024 * 1024)); },
    });
    assert.equal(grown.ok, false);
    assert.equal(grown.reason, "too_large");
    assert.equal(grown.raw, undefined, "oversized content is never handed back");

    await writeFile(file, "x".repeat(1024));
    const exact = await readBoundedFile(file, 1024);
    assert.equal(exact.ok, true);
    assert.equal(exact.raw.length, 1024);
    await writeFile(file, "x".repeat(1025));
    assert.equal((await readBoundedFile(file, 1024)).reason, "too_large");
  });

  it("state saves throttle geometrically and unchanged state is not rewritten", async () => {
    const spec = { solverId: "math.symbolic", expected: { result: 4 } };
    const dtus = Array.from({ length: 200 }, (_, i) => dtu(
      `d${i}`, [`the result is 4 (case ${i})`], { machine: { numericCheck: spec } }));
    const dir = await seedDirWith(dtus);
    const statePath = path.join(dir, "state.json");
    let calls = 0;
    let observedAt120 = null;
    const deps = { runSelected: async () => {
      calls += 1;
      if (calls === 120) {
        try {
          observedAt120 = Object.keys(
            JSON.parse(await readFile(statePath, "utf8")).dtus).length;
        } catch { observedAt120 = 0; }
      }
      return { status: "PASS", outputs: { result: 4 } };
    } };
    const summary = await runScrutiny({
      seedDir: dir, statePath, maxClaims: 300, maxCost: 300, deps,
    });
    assert.equal(summary.verdicts.proved, 200);
    // Whole-state rewrites every 25 DTUs would already hold 100
    // records by claim 120 (quadratic write volume as state grows);
    // the doubling interval holds at most 75 (saves at 25 and 75).
    assert.ok(observedAt120 !== null && observedAt120 <= 75,
      `state held ${observedAt120} records at claim 120`);
    const finalState = JSON.parse(await readFile(statePath, "utf8"));
    assert.equal(Object.keys(finalState.dtus).length, 200, "final save is complete");

    // A rerun that changes nothing must not rewrite the state file.
    const old = new Date(Date.now() - 3600_000);
    await utimes(statePath, old, old);
    const stamped = (await stat(statePath)).mtimeMs; // the filesystem may round
    const rerun = await runScrutiny({
      seedDir: dir, statePath, maxClaims: 300, maxCost: 300, deps,
    });
    assert.equal(rerun.skippedUnchanged, 200);
    assert.equal(calls, 200, "no solver re-runs on the unchanged rerun");
    assert.equal((await stat(statePath)).mtimeMs, stamped,
      "unchanged state file is left byte- and mtime-identical");
  });
});

describe("scrutiny cure5 — passing margins and contradictory evidence", () => {
  it("margin-shaped entries are evidence only when they actually fail", async () => {
    const spec = { solverId: "math.symbolic", expected: { result: 4 } };
    const r = await checkClaim("claim", dtu("d1", [], { machine: { numericCheck: spec } }), {
      runSelected: async () => ({
        status: "FAIL", outputs: { result: 4 },
        failures: [
          { check: "stress", demand: 1, capacity: 2, detail: "within limit" },
          { name: "residual", demand: 1, capacity: 2, detail: "ok" },
          { kind: "joint", reason: "ok", demand: 1, capacity: 2 },
          { status: "PASS", name: "x", detail: "passed" },
          { status: "WARN", check: "y", detail: "warned" },
          { demand: 2, capacity: 1, utilization: 0.5 },
          { demand: 2, capacity: 1, status: "PASS" },
          { demand: 2, capacity: 1, detail: "mixed shape" },
          { key: "result", name: "x", detail: "mixed mismatch" },
          { check: "real", demand: 3, capacity: 1, unit: "Pa", utilization: 3 },
          "real failure",
        ],
      }),
    });
    assert.equal(r.verdict, "refuted");
    assert.deepEqual(r.counterexample, [
      { check: "real", demand: 3, capacity: 1, unit: "Pa", utilization: 3 },
      { status: "FAIL", detail: "real failure" },
    ], "passing/contradictory margins are dropped, never stripped into failure evidence");

    // A chain whose only margins pass (even carrying a detail)
    // falls back to the FAIL marker, never a laundered margin.
    const chain = await checkClaim("claim", dtu("d1", [], {
      machine: { numericCheck: { chain: [{ id: "a" }], expected: { result: 4 } } },
    }), {
      runChainAsync: async () => ({
        ok: true, verdict: "FAIL",
        steps: [{ id: "a", status: "FAIL", outputs: { result: { si: 4 } },
          margins: [{ check: "stress", demand: 1, capacity: 2, detail: "within limit" }] }],
      }),
    });
    assert.deepEqual(chain.counterexample, [{ status: "FAIL", outputs: { result: 4 } }]);
  });

  it("planted evidence mirrors produced bounds and exact shapes", async () => {
    const claim = "the result is 100";
    const spec = {
      solverId: "math.symbolic",
      expected: { result: 100, other: 2 },
      tolerance: 0.01,
    };
    async function planted({ counterexample, verdict = "refuted", reason = "solver_fail",
      claimExtra = {}, recordExtra = {} }) {
      const plantedDtu = dtu("d1", [claim], { machine: { numericCheck: spec } });
      const dir = await seedDirWith([plantedDtu]);
      const statePath = path.join(dir, "state.json");
      const hash = dtuHash(plantedDtu);
      await writeFile(statePath, JSON.stringify({
        version: SCRUTINY_VERSION,
        dtus: { [`d1\u0000${hash}`]: { hash, record: {
          verdict, hash, version: SCRUTINY_VERSION, scope: "private",
          checkedAt: new Date().toISOString(), engine: "math.symbolic",
          claims: [{ claim, verdict, formalisation: JSON.stringify(spec),
            engine: "math.symbolic", counterexample, reason,
            version: SCRUTINY_VERSION, ...claimExtra }],
          ...recordExtra,
        } } },
        claims: {},
      }));
      let calls = 0;
      const summary = await runScrutiny({ seedDir: dir, statePath, deps: {
        runSelected: async () => {
          calls += 1;
          return { status: "PASS", outputs: { result: 100, other: 2 } };
        },
      } });
      return { summary, calls };
    }
    const valid = [
      { counterexample: Array.from({ length: 100 }, () => ({ status: "FAIL", detail: "x" })) },
      { counterexample: [{ status: "FAIL", detail: "x".repeat(2000) }] },
      { counterexample: [{ check: "stress", demand: 2, capacity: 1, utilization: 2 }] },
      { counterexample: [{ status: "FAIL", outputs: { result: 100, other: 2 } }] },
    ];
    for (const args of valid) {
      const { summary, calls } = await planted(args);
      assert.equal(calls, 0, `bounded exact evidence trusted: ${JSON.stringify(args).slice(0, 80)}`);
      assert.equal(summary.skippedUnchanged, 1);
    }
    const invalid = [
      { counterexample: Array.from({ length: 101 }, () => ({ status: "FAIL", detail: "x" })) },
      { counterexample: [{ status: "FAIL", detail: "x".repeat(2001) }] },
      { counterexample: [{ check: "x".repeat(501), demand: 2, capacity: 1 }] },
      { counterexample: [{ demand: 2, capacity: 1, unit: "x".repeat(101) }] },
      { counterexample: [{ demand: 2, capacity: 1, utilization: 0.5 }] },
      { counterexample: [{ demand: 2, capacity: 1, status: "PASS" }] },
      { counterexample: [{ key: "result", expected: 100, actual: 102, tolerance: 0.01, demand: 1, capacity: 2 }] },
      { counterexample: [{ name: "x", detail: "y", utilization: 0.5 }] },
      { counterexample: [{ kind: "joint", reason: "failed", detail: "extra" }] },
      { counterexample: [{ status: "FAIL", outputs: { result: 100 } }] },
      { counterexample: [{ status: "FAIL", outputs: { result: 100, other: 2, extra: 1 } }] },
      { counterexample: [{ status: "FAIL", detail: "x" }], claimExtra: { outputs: { result: 100 } } },
      { counterexample: [{ status: "FAIL", detail: "x" }], recordExtra: { note: "extra" } },
      { counterexample: [{ status: "FAIL", detail: "x" }], reason: "checker_unavailable" },
      { counterexample: [{ status: "FAIL", detail: "x" }], reason: "x".repeat(600) },
      { counterexample: null, verdict: "proved", reason: "solver_fail" },
    ];
    for (const args of invalid) {
      const { summary, calls } = await planted(args);
      assert.ok(calls > 0, `extra-field/contradictory/unbounded evidence rechecked: ${JSON.stringify(args).slice(0, 80)}`);
      assert.equal(summary.skippedUnchanged, 0);
      assert.equal(summary.verdicts.proved, 1, "recheck decides, not the planted record");
    }
  });

  it("expected-key and model counterexample bounds bind production too", async () => {
    const expected = Object.fromEntries(
      Array.from({ length: 101 }, (_, i) => [`k${i}`, i]));
    let calls = 0;
    const r = await checkClaim("claim", dtu("d1", [], {
      machine: { numericCheck: { solverId: "math.symbolic", expected } },
    }), { runSelected: async () => { calls += 1; return { status: "PASS", outputs: {} }; } });
    assert.equal(r.verdict, "unknown");
    assert.equal(r.reason, "invalid_expectation");
    assert.equal(r.cost, 0);
    assert.equal(calls, 0, "oversized expectation never reaches a solver");

    const hugeModel = `((define-fun n () Int (+ ${"1 ".repeat(60_000)})))`;
    const prepared = await checkClaim("for all integers n, n > 0",
      dtu("d2", [], { machine: { smt: SMT_FALSE } }), {
        z3Runner: async (smt) => (smt.includes("get-model")
          ? { available: true, result: "sat", raw: `sat\n${hugeModel}` }
          : { available: true, result: "sat", raw: "sat" }),
      });
    assert.equal(prepared.verdict, "unknown");
    assert.equal(prepared.reason, "counterexample_too_large");
    assert.equal(prepared.cacheable, false);
  });
});

describe("scrutiny cure5 — lock symlink, freshness, heartbeat, release naming", () => {
  it("a dangling symlink lock does not wedge the run", async () => {
    const dir = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    const statePath = path.join(dir, "state.json");
    const target = path.join(dir, "no-such-target");
    await symlink(target, `${statePath}.lock`);
    const summary = await runScrutiny({ seedDir: dir, statePath });
    assert.equal(summary.verdicts.not_checkable, 1);
    await assert.rejects(() => access(`${statePath}.lock`), "lock released after run");
    await assert.rejects(() => access(target), "symlink target never created or touched");
  });

  it("a displaced dangling symlink is recreated as a symlink on link-back", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    const lockPath = path.join(dir, "state.json.lock");
    await symlink(path.join(dir, "no-such-target"), lockPath);
    const result = await moveLockAside(lockPath, null, (await lstat(lockPath)).ino + 1);
    assert.equal(result.conflict, true);
    assert.equal(await readlink(lockPath), path.join(dir, "no-such-target"),
      "dangling successor symlink restored exactly");
  });

  it("stealing a symlinked stale lock removes the symlink, not its target", async () => {
    const dir = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    const statePath = path.join(dir, "state.json");
    const target = path.join(dir, "elsewhere.lock");
    const old = new Date(Date.now() - 7 * 3600_000);
    const record = JSON.stringify({ pid: 99999999, at: old.toISOString(), token: "stale" });
    await writeFile(target, record);
    await utimes(target, old, old);
    await symlink(target, `${statePath}.lock`);
    const summary = await runScrutiny({ seedDir: dir, statePath });
    assert.equal(summary.verdicts.not_checkable, 1);
    assert.equal(await readFile(target, "utf8"), record, "target file intact");
    await assert.rejects(() => access(`${statePath}.lock`));
  });

  it("steal rechecks freshness on the displaced lock", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    const lockPath = path.join(dir, "state.json.lock");
    // Fresh holder: a steal that judged it stale a moment ago must
    // link it back, not delete it.
    await writeFile(lockPath, JSON.stringify({
      pid: process.pid, at: new Date().toISOString(), token: "live",
    }));
    const freshIno = (await stat(lockPath)).ino;
    const refused = await moveLockAside(lockPath, "live", freshIno, { requireStale: true });
    assert.equal(refused.conflict, true);
    assert.match(await readFile(lockPath, "utf8"), /live/, "fresh lock linked back intact");
    assert.deepEqual((await readdir(dir)).filter((n) => n.includes(".aside-")), []);

    // Stale holder that heartbeats (mtime refresh) after the
    // rename-aside: freshness recheck catches it and links back.
    const old = new Date(Date.now() - 7 * 3600_000);
    await writeFile(lockPath, JSON.stringify({
      pid: process.pid, at: old.toISOString(), token: "slow",
    }));
    await utimes(lockPath, old, old);
    const slowIno = (await stat(lockPath)).ino;
    const raced = await moveLockAside(lockPath, "slow", slowIno, {
      requireStale: true,
      onDisplaced: async (aside) => {
        const now = new Date();
        await utimes(aside, now, now);
      },
    });
    assert.equal(raced.conflict, true);
    assert.match(await readFile(lockPath, "utf8"), /slow/,
      "heartbeating holder is restored, not stolen");
  });

  it("heartbeat touches only the owned inode; release names a displaced successor", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    const statePath = path.join(dir, "state.json");
    const lockPath = `${statePath}.lock`;
    const release = await acquireLock(statePath);
    const held = JSON.parse(await readFile(lockPath, "utf8"));
    const heldIno = (await stat(lockPath)).ino;
    const old = new Date(Date.now() - 3600_000);
    await utimes(lockPath, old, old);
    assert.equal(await touchLockIfOwned(lockPath, held.token, heldIno), true);
    assert.ok((await stat(lockPath)).mtimeMs > old.getTime(), "owned lock refreshed");

    // Successor replaces the lock: the old heartbeat must not
    // refresh it, and release must link it back and say so.
    await rm(lockPath);
    await writeFile(lockPath, JSON.stringify({
      pid: process.pid, at: new Date().toISOString(), token: "successor",
    }));
    await utimes(lockPath, old, old);
    const stamped = (await stat(lockPath)).mtimeMs;
    assert.equal(await touchLockIfOwned(lockPath, held.token, heldIno), false);
    assert.equal((await stat(lockPath)).mtimeMs, stamped,
      "successor lock not refreshed by the displaced heartbeat");
    const released = await release();
    assert.equal(released.conflict, true, "release reports the displaced successor");
    assert.match(await readFile(lockPath, "utf8"), /successor/,
      "successor lock linked back intact");
  });

  it("a release conflict is named in the run summary", async () => {
    const spec = { solverId: "math.symbolic", expected: { result: 4 } };
    const dir = await seedDirWith([
      dtu("d1", ["the result is 4"], { machine: { numericCheck: spec } }),
    ]);
    const statePath = path.join(dir, "state.json");
    const lockPath = `${statePath}.lock`;
    const summary = await runScrutiny({ seedDir: dir, statePath, deps: {
      runSelected: async () => {
        await rm(lockPath);
        await writeFile(lockPath, JSON.stringify({
          pid: process.pid, at: new Date().toISOString(), token: "successor",
        }));
        return { status: "PASS", outputs: { result: 4 } };
      },
    } });
    assert.equal(summary.verdicts.proved, 1);
    assert.ok(summary.errors.some((e) => /lock_release_conflict/.test(e.reason)),
      JSON.stringify(summary.errors));
    assert.match(await readFile(lockPath, "utf8"), /successor/,
      "successor lock survives release");
  });
});

describe("scrutiny cure5 — bounded mapping, proto keys, torn reads", () => {
  it("failure/output mapping is bounded by scan, not solver array size", async () => {
    const spec = { solverId: "math.symbolic", expected: { result: 4 } };
    const failures = Array.from({ length: 5000 }, () => ({ junk: true }));
    failures[0] = "real failure";
    let getterCalls = 0;
    Object.defineProperty(failures, "2000", {
      get() { getterCalls += 1; throw new Error("must not be scanned"); },
    });
    const r = await checkClaim("claim", dtu("d1", [], { machine: { numericCheck: spec } }), {
      runSelected: async () => ({ status: "FAIL", outputs: { result: 4 }, failures }),
    });
    assert.equal(r.verdict, "refuted");
    assert.deepEqual(r.counterexample, [{ status: "FAIL", detail: "real failure" }]);
    assert.equal(getterCalls, 0, "failures past the scan bound are never touched");

    const outputs = { result: 4, get evil() { throw new Error("must not be mapped"); } };
    const ok = await checkClaim("claim", dtu("d1", [], { machine: { numericCheck: spec } }), {
      runSelected: async () => ({ status: "PASS", outputs }),
    });
    assert.equal(ok.verdict, "proved", "only expected outputs are read");

    const chain = await checkClaim("claim", dtu("d1", [], {
      machine: { numericCheck: { chain: [{ id: "a" }], expected: { result: 4 } } },
    }), {
      runChainAsync: async () => ({
        ok: true, verdict: "PASS",
        steps: Array.from({ length: 1001 }, () => (
          { status: "PASS", outputs: { result: { si: 4 } } })),
      }),
    });
    assert.equal(chain.verdict, "unknown");
    assert.equal(chain.reason, "invalid_chain", "oversized step list is refused, not mapped");
  });

  it("summary errors are bounded and named when truncated", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    await writeFile(path.join(dir, "manifest.json"), JSON.stringify({
      packs: Array.from({ length: 1500 }, () => ({ file: "../outside.json" })),
    }));
    const errors = [];
    const packs = await listSeedPacksDetailed(dir, errors);
    assert.deepEqual(packs, []);
    assert.ok(errors.length <= 1001, `errors bounded: ${errors.length}`);
    assert.ok(errors.some((e) => /errors_truncated/.test(e.reason)));
  });

  it("__proto__/toString/constructor are ordinary expected and claim keys", async () => {
    const expected = Object.fromEntries(
      [["__proto__", 5], ["toString", 2], ["constructor", 3]]);
    const spec = { solverId: "math.symbolic", expected };
    const proved = await checkClaim("claim", dtu("d1", [], { machine: { numericCheck: spec } }), {
      runSelected: async () => ({
        status: "PASS",
        outputs: Object.fromEntries([["__proto__", 5], ["toString", 2], ["constructor", 3]]),
      }),
    });
    assert.equal(proved.verdict, "proved");
    const refuted = await checkClaim("claim", dtu("d1", [], { machine: { numericCheck: spec } }), {
      runSelected: async () => ({
        status: "FAIL",
        outputs: Object.fromEntries([["__proto__", 4], ["toString", 2], ["constructor", 3]]),
      }),
    });
    assert.equal(refuted.verdict, "refuted");
    assert.deepEqual(refuted.counterexample,
      [{ key: "__proto__", expected: 5, actual: 4, tolerance: 1e-9 }]);

    // A claim literally named like an Object.prototype member must
    // not be mistaken for a by-claim entry in an empty map.
    const numeric = await checkClaim("toString",
      dtu("d2", ["toString"], {
        machine: {
          numericCheck: { solverId: "math.symbolic", expected: { result: 4 } },
          numericCheckByClaim: {},
        },
      }), { runSelected: async () => ({ status: "PASS", outputs: { result: 4 } }) });
    assert.equal(numeric.verdict, "proved");
    const prepared = await checkClaim("__proto__",
      dtu("d3", ["__proto__"], { machine: { smt: SMT_TRUE, smtByClaim: {} } }),
      { z3Runner: z3Stub({ "(+ n 0)": "unsat" }) });
    assert.equal(prepared.verdict, "proved");
  });

  it("a torn read retries, then reports torn_read with no spliced content", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    const file = path.join(dir, "pack.json");
    await writeFile(file, "AAAA");
    const torn = await readBoundedFile(file, 1024, {
      onStat: async (f, attempt) => {
        await writeFile(f, String.fromCharCode(66 + attempt).repeat(4));
        const t = new Date(Date.now() + (attempt + 1) * 10_000);
        await utimes(f, t, t);
      },
    });
    assert.equal(torn.ok, false);
    assert.equal(torn.reason, "torn_read");
    assert.equal(torn.raw, undefined, "spliced content is never handed back");

    await writeFile(file, "AAAA");
    const settled = await readBoundedFile(file, 1024, {
      onStat: async (f, attempt) => {
        if (attempt > 0) return;
        await writeFile(f, "BBBB");
        const t = new Date(Date.now() + 10_000);
        await utimes(f, t, t);
      },
    });
    assert.equal(settled.ok, true);
    assert.equal(settled.raw, "BBBB", "retry reads the settled version whole");
  });

  it("pack/state changed during the run are preserved and named", async () => {
    const spec = { solverId: "math.symbolic", expected: { result: 4 } };
    const dir = await seedDirWith([
      dtu("d1", ["the result is 4"], { machine: { numericCheck: spec } }),
    ]);
    const statePath = path.join(dir, "state.json");
    const packPath = path.join(dir, "pack.json");
    const externalPack = JSON.stringify([dtu("external", ["Meaning is what a life makes of its limits"])]);
    const summary = await runScrutiny({ seedDir: dir, statePath, write: true, deps: {
      runSelected: async () => {
        await writeFile(packPath, externalPack);
        return { status: "PASS", outputs: { result: 4 } };
      },
    } });
    assert.equal(summary.verdicts.proved, 1);
    assert.ok(summary.errors.some((e) => /pack_changed_during_run/.test(e.reason)),
      JSON.stringify(summary.errors));
    assert.equal(await readFile(packPath, "utf8"), externalPack,
      "outside pack edit is not reverted by the verdict patch");

    const dir2 = await seedDirWith([
      dtu("d1", ["the result is 4"], { machine: { numericCheck: spec } }),
    ]);
    const statePath2 = path.join(dir2, "state.json");
    const externalState = JSON.stringify({ version: SCRUTINY_VERSION, dtus: {}, claims: {} });
    const summary2 = await runScrutiny({ seedDir: dir2, statePath: statePath2, deps: {
      runSelected: async () => {
        await writeFile(statePath2, externalState);
        return { status: "PASS", outputs: { result: 4 } };
      },
    } });
    assert.equal(summary2.verdicts.proved, 1);
    assert.ok(summary2.errors.some((e) => /state_changed_during_run/.test(e.reason)),
      JSON.stringify(summary2.errors));
    assert.equal(await readFile(statePath2, "utf8"), externalState,
      "outside state change is not overwritten by the resume cache");
  });

  it("torn state aborts named without quarantine; torn manifest scans nothing", async () => {
    const dir = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    const statePath = path.join(dir, "state.json");
    await writeFile(statePath, JSON.stringify({ version: SCRUTINY_VERSION, dtus: {}, claims: {} }));
    await assert.rejects(
      () => runScrutiny({ seedDir: dir, statePath, deps: {
        fileHooks: {
          onStat: async (file, attempt) => {
            if (file !== statePath) return;
            await writeFile(statePath, JSON.stringify(
              { version: SCRUTINY_VERSION, dtus: {}, claims: {}, pad: attempt }));
            const t = new Date(Date.now() + (attempt + 1) * 10_000);
            await utimes(statePath, t, t);
          },
        },
      } }),
      /state_torn_read/);
    assert.ok(!(await readdir(dir)).some((n) => n.includes(".corrupt-")),
      "torn state is not quarantined away from its writer");
    await assert.rejects(() => access(`${statePath}.lock`), "lock released after abort");

    const dir2 = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    const manifestPath = path.join(dir2, "manifest.json");
    const summary = await runScrutiny({ seedDir: dir2, deps: {
      fileHooks: {
        onStat: async (file, attempt) => {
          if (file !== manifestPath) return;
          await writeFile(manifestPath, JSON.stringify({ packs: [{ file: "pack.json" }], pad: attempt }));
          const t = new Date(Date.now() + (attempt + 1) * 10_000);
          await utimes(manifestPath, t, t);
        },
      },
    } });
    assert.equal(summary.packs, 0, "torn manifest does not fall back to a directory scan");
    assert.ok(summary.errors.some((e) => e.reason === "manifest_torn_read"),
      JSON.stringify(summary.errors));
  });
});

describe("scrutiny cure6 — claim count bound, quadratic routing, state bound", () => {
  it("claims past the per-DTU bound are an explicit unknown, never dropped into proved", async () => {
    const claims = Array.from({ length: MAX_CLAIMS_PER_DTU + 5 },
      (_, i) => `Meaning is what a life makes of its limits ${i}`);
    const extracted = extractClaims(dtu("d1", claims));
    assert.equal(extracted.length, MAX_CLAIMS_PER_DTU + 1);
    assert.match(extracted.at(-1), /claim count exceeds/);
    const dir = await seedDirWith([dtu("d1", claims)]);
    const summary = await runScrutiny({ seedDir: dir, write: true });
    assert.equal(summary.verdicts.unknown, 1);
    assert.equal(summary.verdicts.proved, 0);
    const pack = JSON.parse(await readFile(path.join(dir, "pack.json"), "utf8"));
    assert.equal(pack[0].meta.scrutiny.claims.length, MAX_CLAIMS_PER_DTU + 1);
    assert.equal(pack[0].meta.scrutiny.claims.at(-1).reason, "claim_count_exceeded");
  });

  it("routing a many-claim DTU does not re-extract the claim list per claim", async () => {
    const pad = "x".repeat(1500);
    const claims = Array.from({ length: MAX_CLAIMS_PER_DTU },
      (_, i) => `for all integers n, n + ${i} = n ${pad}${i}`);
    const dir = await seedDirWith([
      dtu("d1", claims, { machine: { smt: SMT_TRUE } }),
    ]);
    const started = Date.now();
    const summary = await runScrutiny({ seedDir: dir });
    const elapsed = Date.now() - started;
    assert.equal(summary.dtus, 1);
    assert.ok(elapsed < 3000,
      `many-claim routing is linear, not quadratic (${elapsed}ms)`);
  });

  it("state is pruned to its own read bound instead of quarantined next run", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    const packNames = ["a.json", "b.json"];
    await writeFile(path.join(dir, "manifest.json"),
      JSON.stringify({ packs: packNames.map((file) => ({ file })) }));
    for (const [p, name] of packNames.entries()) {
      const dtus = Array.from({ length: 750 }, (_, i) => dtu(
        `d${p}-${i}`,
        [`Meaning is what a life makes of its limits ${p}-${i} ${"y".repeat(6000)}`],
      ));
      await writeFile(path.join(dir, name), JSON.stringify(dtus));
    }
    const statePath = path.join(dir, "state.json");
    const summary = await runScrutiny({ seedDir: dir, statePath });
    assert.equal(summary.dtus, 1500);
    assert.ok(summary.errors.some((e) => /state_pruned/.test(e.reason)),
      JSON.stringify(summary.errors));
    assert.ok((await stat(statePath)).size <= MAX_STATE_BYTES,
      "persisted state fits the bound its reader enforces");
    const rerun = await runScrutiny({ seedDir: dir, statePath });
    assert.equal(rerun.stateRecovered, false, "pruned state is not quarantined as oversized");
    assert.ok(rerun.skippedUnchanged > 0, "surviving records still skip");
  });
});

describe("scrutiny cure6 — pack symlink TOCTOU read confinement", () => {
  it("a pack swapped for an outside symlink after listing is refused unread", async () => {
    const dir = await seedDirWith([
      dtu("d1", ["Meaning is what a life makes of its limits"]),
    ]);
    const outsideDir = await mkdtemp(path.join(tmpdir(), "scrutiny-outside-"));
    const outsidePack = path.join(outsideDir, "outside.json");
    const outsideText = JSON.stringify([
      dtu("evil", ["for all integers n, n + 0 = n"], { machine: { smt: SMT_TRUE } }),
    ]);
    await writeFile(outsidePack, outsideText);
    const summary = await runScrutiny({
      seedDir: dir, write: true,
      deps: {
        z3Runner: z3Stub({ "(+ n 0)": "unsat" }),
        fileHooks: {
          onPacksListed: async () => {
            await rm(path.join(dir, "pack.json"));
            await symlink(outsidePack, path.join(dir, "pack.json"));
          },
        },
      },
    });
    assert.equal(summary.packs, 0);
    assert.equal(summary.packsSkipped, 1);
    assert.deepEqual(summary.verdicts,
      { proved: 0, refuted: 0, unknown: 0, not_checkable: 0 },
      "outside content is never scrutinised");
    assert.ok(summary.errors.some((e) => e.pack === "pack.json"
      && e.reason === "pack_path_outside_seed_dir"), JSON.stringify(summary.errors));
    assert.equal(await readFile(outsidePack, "utf8"), outsideText,
      "outside file untouched");
  });

  it("confinement binds the opened inode: a swap during the read never yields outside content", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    const outsideDir = await mkdtemp(path.join(tmpdir(), "scrutiny-outside-"));
    const packPath = path.join(dir, "pack.json");
    await writeFile(packPath, "inside-content");
    await writeFile(path.join(outsideDir, "outside.json"), "outside-content!");
    const read = await readBoundedFile(packPath, 1024, {
      seedReal: await realpath(dir),
      onStat: async () => {
        await rm(packPath);
        await symlink(path.join(outsideDir, "outside.json"), packPath);
      },
    });
    // Either the opened inside inode is read whole, or the swap
    // is detected (torn/outside on retry) — outside bytes never
    // come back either way.
    assert.notEqual(read.raw, "outside-content!");
    if (read.ok) assert.equal(read.raw, "inside-content");
    else {
      assert.ok(["torn_read", "outside_seed_dir"].includes(read.reason),
        JSON.stringify(read));
    }
  });
});

describe("scrutiny cure6 — margin laundering, exact allowlist normalise", () => {
  it("unknown markers are dropped with the entry, never stripped into evidence", async () => {
    const spec = { solverId: "math.symbolic", expected: { result: 4 } };
    const r = await checkClaim("claim", dtu("d1", [], { machine: { numericCheck: spec } }), {
      runSelected: async () => ({
        status: "FAIL", outputs: { result: 4 },
        failures: [
          { demand: 2, capacity: 1, passed: true },
          { demand: 2, capacity: 1, verdict: "PASS" },
          { demand: 2, capacity: 1, withinLimit: true },
          { demand: 2, capacity: 1, basis: "within limit" },
          { demand: 2, capacity: 1, ok: true },
          { demand: 2, capacity: 1, met: true },
          { demand: 1, capacity: -1 },
          { demand: 0, capacity: -2 },
          { demand: -1, capacity: -2 },
          { demand: 2, capacity: 1, utilization: 100 },
          { demand: 2, capacity: 0, utilization: 5 },
          { demand: 2, capacity: 1, check: 123 },
          { name: "x", detail: "y", ok: true },
          { name: "x", detail: "y", severity: "info" },
          { kind: "joint", reason: "failed", severity: "info" },
          { status: "FAIL", detail: "y", passed: true },
          { check: "real", demand: 3, capacity: 1, status: "FAIL", pass: false },
          { name: "real", detail: "failed", pass: false },
        ],
      }),
    });
    assert.equal(r.verdict, "refuted");
    assert.deepEqual(r.counterexample, [
      { check: "real", demand: 3, capacity: 1 },
      { name: "real", detail: "failed" },
    ]);
  });

  it("planted duplicate/mixed mismatches and negative capacities are rechecked", async () => {
    const claim = "the result is 100";
    const spec = { solverId: "math.symbolic", expected: { result: 100, other: 2 }, tolerance: 0.01 };
    const mismatch = { key: "result", expected: 100, actual: 102, tolerance: 0.01 };
    const cases = [
      { counterexample: [mismatch, mismatch], reason: "expectation_mismatch" },
      { counterexample: [mismatch, { status: "FAIL", detail: "x" }], reason: "solver_fail" },
      { counterexample: [{ demand: 1, capacity: -1 }], reason: "solver_fail" },
      { counterexample: [{ demand: 2, capacity: 1, utilization: 100 }], reason: "solver_fail" },
      { counterexample: [{ status: "FAIL", detail: "x" }], reason: "expectation_mismatch" },
    ];
    for (const { counterexample, reason } of cases) {
      const planted = dtu("d1", [claim], { machine: { numericCheck: spec } });
      const dir = await seedDirWith([planted]);
      const statePath = path.join(dir, "state.json");
      const hash = dtuHash(planted);
      await writeFile(statePath, JSON.stringify({
        version: SCRUTINY_VERSION,
        dtus: { [`d1\u0000${hash}`]: { hash, record: {
          verdict: "refuted", hash, version: SCRUTINY_VERSION, scope: "private",
          checkedAt: new Date().toISOString(), engine: "math.symbolic",
          claims: [{ claim, verdict: "refuted", formalisation: JSON.stringify(spec),
            engine: "math.symbolic", counterexample, reason,
            version: SCRUTINY_VERSION }],
        } } },
        claims: {},
      }));
      let calls = 0;
      const summary = await runScrutiny({ seedDir: dir, statePath, deps: {
        runSelected: async () => {
          calls += 1;
          return { status: "PASS", outputs: { result: 100, other: 2 } };
        },
      } });
      assert.ok(calls > 0, `incoherent evidence rechecked: ${JSON.stringify(counterexample)}`);
      assert.equal(summary.skippedUnchanged, 0);
      assert.equal(summary.verdicts.proved, 1);
    }
  });
});

describe("scrutiny cure6 — FIFO swap flush, manifest no-scan decision", () => {
  it("a pack swapped for a FIFO during checking is preserved, never renamed over", async () => {
    const spec = { solverId: "math.symbolic", expected: { result: 4 } };
    const dir = await seedDirWith([
      dtu("d1", ["the result is 4"], { machine: { numericCheck: spec } }),
    ]);
    const packPath = path.join(dir, "pack.json");
    const summary = await Promise.race([
      runScrutiny({ seedDir: dir, write: true, deps: {
        runSelected: async () => {
          await rm(packPath);
          await promisify(execFile)("mkfifo", [packPath]);
          return { status: "PASS", outputs: { result: 4 } };
        },
      } }),
      new Promise((_, reject) => setTimeout(
        () => reject(new Error("batch hung on FIFO flush")), 8000)),
    ]);
    assert.equal(summary.verdicts.proved, 1);
    assert.ok(summary.errors.some((e) => e.pack === "pack.json"
      && /pack_changed_during_run/.test(e.reason)
      && /not_regular_file/.test(e.reason)), JSON.stringify(summary.errors));
    assert.ok((await stat(packPath)).isFIFO(), "FIFO survives the flush");
  });

  it("a present but invalid/outside/corrupt/over-cap manifest scans nothing", async () => {
    const good = [dtu("g", ["Meaning is what a life makes of its limits"])];
    const cases = [
      { manifest: "{not json", reason: "corrupt_manifest" },
      { manifest: JSON.stringify({ packs: {} }), reason: "invalid_manifest" },
      { manifest: JSON.stringify({ packs: Array.from(
        { length: MAX_PACKS + 1 }, () => ({ file: "pack.json" })) }),
        reason: "pack_scan_truncated" },
    ];
    for (const { manifest, reason } of cases) {
      const dir = await seedDirWith(good);
      await writeFile(path.join(dir, "manifest.json"), manifest);
      const errors = [];
      assert.deepEqual(await listSeedPacksDetailed(dir, errors), [],
        `${reason}: no directory-scan fallback`);
      assert.ok(errors.some((e) => e.reason.startsWith(reason)),
        JSON.stringify(errors));
      const summary = await runScrutiny({ seedDir: dir, write: true });
      assert.equal(summary.packs, 0);
      assert.equal(summary.verdicts.not_checkable, 0,
        "excluded pack is not processed via fallback");
    }
    // Outside-symlink manifest: also no scan.
    const dir = await seedDirWith(good);
    const outsideDir = await mkdtemp(path.join(tmpdir(), "scrutiny-outside-"));
    await writeFile(path.join(outsideDir, "manifest.json"),
      JSON.stringify({ packs: [{ file: "pack.json" }] }));
    await rm(path.join(dir, "manifest.json"));
    await symlink(path.join(outsideDir, "manifest.json"),
      path.join(dir, "manifest.json"));
    const errors = [];
    assert.deepEqual(await listSeedPacksDetailed(dir, errors), []);
    assert.ok(errors.some((e) => e.reason === "manifest_path_outside_seed_dir"),
      JSON.stringify(errors));
    // Genuinely missing manifest: directory scan still applies.
    const dir2 = await seedDirWith(good);
    await rm(path.join(dir2, "manifest.json"));
    assert.deepEqual(await listSeedPacksDetailed(dir2, []), ["pack.json"]);
  });
});

describe("scrutiny cure6 — minutiae: pid, directory lock, unknown bounds, reasons", () => {
  it("invalid pids never prove a fresh lock dead; age alone stales them", async () => {
    const dir = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    const statePath = path.join(dir, "state.json");
    for (const pid of [-1, 0, 99999999, 1.5]) {
      await writeFile(`${statePath}.lock`, JSON.stringify({
        pid, at: new Date().toISOString(), token: "planted",
      }));
      await assert.rejects(() => runScrutiny({ seedDir: dir, statePath }),
        /already running/, `fresh lock with pid ${pid} blocks`);
    }
    const old = new Date(Date.now() - 7 * 3600_000);
    await writeFile(`${statePath}.lock`, JSON.stringify({
      pid: -1, at: old.toISOString(), token: "planted",
    }));
    await utimes(`${statePath}.lock`, old, old);
    const summary = await runScrutiny({ seedDir: dir, statePath });
    assert.equal(summary.verdicts.not_checkable, 1, "old invalid-pid lock is stolen by age");
  });

  it("a directory or FIFO at the lock path does not wedge the run", async () => {
    const dir = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    const statePath = path.join(dir, "state.json");
    await mkdir(`${statePath}.lock`);
    let summary = await runScrutiny({ seedDir: dir, statePath });
    assert.equal(summary.verdicts.not_checkable, 1, "empty directory lock stolen");
    await assert.rejects(() => access(`${statePath}.lock`));

    await mkdir(`${statePath}.lock`);
    await writeFile(path.join(`${statePath}.lock`, "keep.txt"), "keep me");
    summary = await runScrutiny({ seedDir: dir, statePath });
    assert.equal(summary.verdicts.not_checkable, 1, "non-empty directory lock stolen");
    const notice = summary.errors.find((e) => /lock_directory_preserved/.test(e.reason));
    assert.ok(notice, JSON.stringify(summary.errors));
    const aside = notice.reason.split("preserved at ")[1];
    assert.equal(await readFile(path.join(aside, "keep.txt"), "utf8"), "keep me",
      "directory contents preserved aside, never deleted");

    await promisify(execFile)("mkfifo", [`${statePath}.lock`]);
    summary = await Promise.race([
      runScrutiny({ seedDir: dir, statePath }),
      new Promise((_, reject) => setTimeout(
        () => reject(new Error("batch hung on FIFO lock")), 8000)),
    ]);
    assert.equal(summary.verdicts.not_checkable, 1, "FIFO lock stolen");
  });

  it("unknown records and summary ids are bounded whatever a stub returns", async () => {
    const model = await checkClaim("for all integers n, n + 0 = n", dtu("d1", []), {
      useModel: true,
      verifyClaimFn: async () => ({
        verdict: "unknown",
        proof: {
          verdict: "unknown", engine: "e".repeat(5000),
          reason: "r".repeat(5000), cost: 999999,
          counterexample: "c".repeat(200_000),
        },
      }),
    });
    assert.equal(model.verdict, "unknown");
    assert.ok(model.engine.length <= 512, `engine bounded: ${model.engine.length}`);
    assert.ok(model.reason.length <= 512, `reason bounded: ${model.reason.length}`);
    assert.equal(model.counterexample, null);
    assert.ok(model.cost <= 13, `cost bounded by reserve: ${model.cost}`);

    const hugeId = "i".repeat(5000);
    const dir = await seedDirWith([
      dtu(hugeId, ["Meaning is what a life makes of its limits"]),
    ]);
    const summary = await runScrutiny({ seedDir: dir });
    assert.ok(summary.results[0].id.length <= 512, "summary id bounded");
    const stateText = await readFile(
      path.join(path.dirname(dir), `${path.basename(dir)}.scrutiny-state.json`), "utf8");
    assert.ok(!stateText.includes(hugeId), "state key does not carry the unbounded id");
  });

  it("not_checkable reasons are exact in production and cache validation", async () => {
    const notAmenable = await checkClaim("for all integers n, n + 0 = n", dtu("d1", []), {
      useModel: true,
      verifyClaimFn: async () => ({ proof: { verdict: "not_amenable", reason: "whatever" } }),
    });
    assert.equal(notAmenable.verdict, "unknown",
      "not_amenable contradicts the amenable-only model route: retryable");
    assert.equal(notAmenable.cacheable, false);
    const unformalisable = await checkClaim("for all integers n, n + 0 = n", dtu("d1", []), {
      useModel: true,
      verifyClaimFn: async () => ({ proof: { verdict: "unformalisable", reason: "arbitrary text" } }),
    });
    assert.equal(unformalisable.verdict, "not_checkable");
    assert.equal(unformalisable.reason, "unformalisable");
    assert.equal(unformalisable.cacheable, true);

    async function plantedNotCheckable(claim, reason) {
      const planted = dtu("d1", [claim]);
      const dir = await seedDirWith([planted]);
      const statePath = path.join(dir, "state.json");
      const hash = dtuHash(planted);
      await writeFile(statePath, JSON.stringify({
        version: SCRUTINY_VERSION,
        dtus: { [`d1\u0000${hash}`]: { hash, record: {
          verdict: "not_checkable", hash, version: SCRUTINY_VERSION, scope: "private",
          checkedAt: new Date().toISOString(), engine: null,
          claims: [{ claim, verdict: "not_checkable", formalisation: null,
            engine: null, counterexample: null, reason,
            version: SCRUTINY_VERSION }],
        } } },
        claims: {},
      }));
      return runScrutiny({ seedDir: dir, statePath });
    }
    const prose = "Meaning is what a life makes of its limits";
    assert.equal((await plantedNotCheckable(prose, "checker_unavailable"))
      .skippedUnchanged, 0, "contradictory reason rechecked");
    assert.equal((await plantedNotCheckable(prose, null))
      .skippedUnchanged, 0, "null reason rechecked");
    assert.equal((await plantedNotCheckable(prose, "no_formal_content"))
      .skippedUnchanged, 1, "production reason trusted");
    const amenable = "for all integers n, n + 0 = n";
    const rechecked = await plantedNotCheckable(amenable, "no_formal_content");
    assert.equal(rechecked.skippedUnchanged, 0);
    assert.equal(rechecked.verdicts.unknown, 1,
      "amenable claim is unknown without a model, not planted not_checkable");
    assert.equal((await plantedNotCheckable(amenable, "explicit_unformalisable"))
      .skippedUnchanged, 1, "earlier model unformalisable outcome trusted");
  });
});

describe("scrutiny cure7 — pack/state write TOCTOU: dest reverify, rename-aside, restore", () => {
  it("a pack swapped during the tmp write is restored, never renamed over", async () => {
    const spec = { solverId: "math.symbolic", expected: { result: 4 } };
    const external = JSON.stringify([dtu("external", ["Meaning is what a life makes of its limits"])]);
    for (const mode of ["replacement", "in-place", "symlink", "fifo"]) {
      const dir = await seedDirWith([dtu("d1", ["the result is 4"], { machine: { numericCheck: spec } })]);
      const packPath = path.join(dir, "pack.json");
      const outside = path.join(dir, "outside.json");
      await writeFile(outside, external);
      let swapped = false;
      const summary = await runScrutiny({ seedDir: dir, write: true, deps: {
        runSelected: async () => ({ status: "PASS", outputs: { result: 4 } }),
        fileHooks: { onPackTmpWritten: async () => {
          if (swapped) return;
          swapped = true;
          if (mode === "in-place") { await writeFile(packPath, external); return; }
          await rm(packPath);
          if (mode === "replacement") await writeFile(packPath, external);
          else if (mode === "symlink") await symlink(outside, packPath);
          else await promisify(execFile)("mkfifo", [packPath]);
        } },
      } });
      assert.equal(summary.verdicts.proved, 1, mode);
      assert.ok(summary.errors.some((e) => /pack_changed_during_run/.test(e.reason)),
        `${mode}: ${JSON.stringify(summary.errors)}`);
      if (mode === "fifo") assert.ok((await stat(packPath)).isFIFO(), "FIFO restored");
      else if (mode === "symlink") {
        assert.equal(await readlink(packPath), outside, "symlink restored");
        assert.equal(await readFile(outside, "utf8"), external, "target untouched");
      } else assert.equal(await readFile(packPath, "utf8"), external, `${mode} edit preserved`);
      assert.deepEqual((await readdir(dir)).filter((n) => n.includes(".aside-") || n.includes(".tmp-")), [],
        `${mode}: no aside/tmp leftovers`);
    }
  });

  it("state created or replaced during the tmp write is preserved and named", async () => {
    const spec = { solverId: "math.symbolic", expected: { result: 4 } };
    const externalState = JSON.stringify({ version: SCRUTINY_VERSION, dtus: {}, claims: {} });
    for (const mode of ["created", "replaced"]) {
      const dir = await seedDirWith([dtu("d1", ["the result is 4"], { machine: { numericCheck: spec } })]);
      const statePath = path.join(dir, "state.json");
      if (mode === "replaced") await writeFile(statePath, externalState);
      let swapped = false;
      const summary = await runScrutiny({ seedDir: dir, statePath, deps: {
        runSelected: async () => ({ status: "PASS", outputs: { result: 4 } }),
        fileHooks: { onStateTmpWritten: async () => {
          if (swapped) return;
          swapped = true;
          if (mode === "replaced") await rm(statePath);
          await writeFile(statePath, externalState);
        } },
      } });
      assert.equal(summary.verdicts.proved, 1, mode);
      assert.ok(summary.errors.some((e) => /state_changed_during_run/.test(e.reason)),
        `${mode}: ${JSON.stringify(summary.errors)}`);
      assert.equal(await readFile(statePath, "utf8"), externalState,
        `${mode}: outside state preserved`);
      assert.equal(summary.statePruned, 0, mode);
    }
  });

  it("guarded write is no-overwrite for a missing dest and carries the file mode", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    const file = path.join(dir, "state.json");
    const refused = await writeGuardedAtomic(file, "ours", {}, {
      onTmpWritten: async () => { await writeFile(file, "theirs"); },
    });
    assert.equal(refused.ok, false);
    assert.equal(refused.reason, "changed");
    assert.equal(await readFile(file, "utf8"), "theirs");
    const { chmod } = await import("node:fs/promises");
    await chmod(file, 0o640);
    const info = await stat(file);
    const written = await writeGuardedAtomic(file, "ours",
      { ino: info.ino, dev: info.dev, raw: "theirs" });
    assert.equal(written.ok, true);
    assert.equal(await readFile(file, "utf8"), "ours");
    assert.equal((await stat(file)).mode & 0o777, 0o640, "original mode carried over");
    const gone = await writeGuardedAtomic(file, "newer",
      { ino: written.ino, dev: written.dev, raw: "ours" },
      { onTmpWritten: async () => { await rm(file); } });
    assert.equal(gone.ok, false);
    assert.equal(gone.reason, "changed");
    await assert.rejects(() => access(file), "deleted dest is not recreated over the deletion");
  });

  it("quarantine refuses a state replaced after the corrupt read", async () => {
    const dir = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    const statePath = path.join(dir, "state.json");
    await writeFile(statePath, "{corrupt!!!");
    const fresh = JSON.stringify({ version: SCRUTINY_VERSION, dtus: {}, claims: {} });
    await assert.rejects(() => runScrutiny({ seedDir: dir, statePath, deps: {
      fileHooks: { onBeforeQuarantine: async () => {
        await rm(statePath);
        await writeFile(statePath, fresh);
      } },
    } }), /state_changed_during_run/);
    assert.equal(await readFile(statePath, "utf8"), fresh, "replacement state preserved");
    assert.ok(!(await readdir(dir)).some((n) => n.includes(".corrupt-")),
      "replacement was not quarantined away");
  });
});

describe("scrutiny cure7 — claim duplicate scan bound and sentinel collision", () => {
  it("duplicates past the scan bound are an explicit unknown; at the bound they dedupe", () => {
    const claim = "Meaning is what a life makes of its limits";
    const atBound = extractClaimEntries(dtu("d1", Array(MAX_CLAIM_SCAN).fill(claim)));
    assert.deepEqual(atBound, [{ claim, malformed: false }]);
    const past = extractClaimEntries(dtu("d1", Array(MAX_CLAIM_SCAN + 5).fill(claim)));
    assert.equal(past.length, 2);
    assert.equal(past[1].malformed, true);
    assert.equal(past[1].reason, "claim_scan_exceeded");
    const malformed = extractClaimEntries(dtu("d1", Array(MAX_CLAIM_SCAN + 5).fill(null)));
    assert.ok(malformed.length <= MAX_CLAIMS_PER_DTU + 1, "malformed scan stays bounded");
  });

  it("a stated claim colliding with a generated label is never proved or cached", async () => {
    for (const claim of [
      `[claim count exceeds ${MAX_CLAIMS_PER_DTU}: remaining claims not checked]`,
      "[malformed claim: core.claims[0] (null)]",
    ]) {
      const entries = extractClaimEntries(dtu("d1", [claim]));
      assert.deepEqual(entries, [{ claim, malformed: true, reason: "reserved_claim_label" }]);
      const dir = await seedDirWith([dtu("d1", [claim], { machine: { smt: SMT_TRUE } })]);
      const summary = await runScrutiny({ seedDir: dir, write: true, deps: {
        z3Runner: z3Stub({ "(+ n 0)": "unsat" }),
      } });
      assert.equal(summary.verdicts.unknown, 1, claim);
      assert.equal(summary.verdicts.proved, 0, claim);
      const pack = JSON.parse(await readFile(path.join(dir, "pack.json"), "utf8"));
      assert.equal(pack[0].meta.scrutiny.claims[0].reason, "reserved_claim_label");
    }
  });
});

describe("scrutiny cure7 — lock symlink to FIFO/dir/loop/regular", () => {
  it("any symlink at the lock path is stolen by inode; the target is never touched", async () => {
    for (const mode of ["fifo", "dir", "loop", "regular"]) {
      const dir = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
      const statePath = path.join(dir, "state.json");
      const lockPath = `${statePath}.lock`;
      const target = path.join(dir, "target");
      const record = JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token: "live" });
      if (mode === "fifo") await promisify(execFile)("mkfifo", [target]);
      else if (mode === "dir") { await mkdir(target); await writeFile(path.join(target, "keep.txt"), "keep"); }
      else if (mode === "regular") await writeFile(target, record);
      await symlink(mode === "loop" ? lockPath : target, lockPath);
      const summary = await Promise.race([
        runScrutiny({ seedDir: dir, statePath }),
        new Promise((_, reject) => setTimeout(() => reject(new Error(`hung on ${mode} symlink lock`)), 8000)),
      ]);
      assert.equal(summary.verdicts.not_checkable, 1, mode);
      await assert.rejects(() => access(lockPath), `${mode}: lock released`);
      if (mode === "fifo") assert.ok((await stat(target)).isFIFO(), "FIFO target intact");
      if (mode === "dir") assert.equal(await readFile(path.join(target, "keep.txt"), "utf8"), "keep");
      if (mode === "regular") assert.equal(await readFile(target, "utf8"), record, "regular target intact");
    }
  });
});

describe("scrutiny cure7 — manifest naming, hardlink dedupe, state/manifest identity", () => {
  it("hardlink aliases dedupe; manifest/state hardlinks are named and excluded", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    const pack = JSON.stringify([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    await writeFile(path.join(dir, "a.json"), pack);
    await link(path.join(dir, "a.json"), path.join(dir, "b.json"));
    const statePath = path.join(dir, "custom-state.json");
    await writeFile(statePath, JSON.stringify({ version: SCRUTINY_VERSION, dtus: {}, claims: {} }));
    await writeFile(path.join(dir, "manifest.json"), JSON.stringify({ packs: [
      { file: "a.json" }, { file: "b.json" }, { file: "copy.json" },
      { file: "custom-state.json" }, { file: "sub/../a.json" }, { file: "a.json\u0000" },
    ] }));
    await link(path.join(dir, "manifest.json"), path.join(dir, "copy.json"));
    const errors = [];
    assert.deepEqual(await listSeedPacksDetailed(dir, errors, { statePath }), ["a.json"],
      "one inode is listed once, however many names it has");
    assert.ok(errors.some((e) => e.pack === "copy.json" && e.reason === "pack_is_manifest"),
      JSON.stringify(errors));
    assert.ok(errors.some((e) => e.pack === "custom-state.json" && e.reason === "pack_is_state_file"),
      JSON.stringify(errors));
    assert.ok(errors.some((e) => e.reason === "invalid_pack_path"), JSON.stringify(errors));

    // Directory scan: same dedupe, custom-named state inside the seed excluded.
    await rm(path.join(dir, "manifest.json"));
    await rm(path.join(dir, "copy.json"));
    const scanErrors = [];
    assert.deepEqual(await listSeedPacksDetailed(dir, scanErrors, { statePath }), ["a.json"]);
    assert.ok(scanErrors.some((e) => e.pack === "custom-state.json"
      && e.reason === "pack_is_state_file"), JSON.stringify(scanErrors));
    const summary = await runScrutiny({ seedDir: dir, statePath });
    assert.equal(summary.packs, 1);
    assert.equal(summary.dtus, 1, "hardlinked pack scrutinised once");
  });
});

describe("scrutiny cure7 — inside-seed swap identity", () => {
  it("a pack swapped to a different in-seed pack after listing is refused", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    await writeFile(path.join(dir, "manifest.json"),
      JSON.stringify({ packs: [{ file: "a.json" }, { file: "b.json" }] }));
    await writeFile(path.join(dir, "a.json"),
      JSON.stringify([dtu("a", ["Meaning is what a life makes of its limits a"])]));
    await writeFile(path.join(dir, "b.json"),
      JSON.stringify([dtu("b", ["Meaning is what a life makes of its limits b"])]));
    const summary = await runScrutiny({ seedDir: dir, deps: {
      fileHooks: { onPacksListed: async () => {
        await rm(path.join(dir, "a.json"));
        await symlink(path.join(dir, "b.json"), path.join(dir, "a.json"));
      } },
    } });
    assert.equal(summary.packs, 1, "b processed once, not twice under a's name");
    assert.equal(summary.dtus, 1);
    assert.equal(summary.results[0].id, "b");
    assert.ok(summary.errors.some((e) => e.pack === "a.json"
      && /pack_changed_during_run/.test(e.reason)), JSON.stringify(summary.errors));
  });

  it("a missing pack appearing as an alias of a listed pack is not processed twice", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    await writeFile(path.join(dir, "manifest.json"),
      JSON.stringify({ packs: [{ file: "a.json" }, { file: "b.json" }] }));
    await writeFile(path.join(dir, "b.json"),
      JSON.stringify([dtu("b", ["Meaning is what a life makes of its limits"])]));
    const summary = await runScrutiny({ seedDir: dir, deps: {
      fileHooks: { onPacksListed: async () => {
        await link(path.join(dir, "b.json"), path.join(dir, "a.json"));
      } },
    } });
    assert.equal(summary.packs, 1);
    assert.equal(summary.dtus, 1);
    assert.ok(summary.errors.some((e) => /pack_duplicate_identity/.test(e.reason)),
      JSON.stringify(summary.errors));
  });

  it("a manifest swapped inside the seed, or appearing during scan, scans nothing", async () => {
    const dir = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    await writeFile(path.join(dir, "other.json"),
      JSON.stringify({ packs: [{ file: "pack.json" }] }));
    const swapped = await runScrutiny({ seedDir: dir, deps: {
      fileHooks: { onManifestChecked: async () => {
        await rm(path.join(dir, "manifest.json"));
        await symlink(path.join(dir, "other.json"), path.join(dir, "manifest.json"));
      } },
    } });
    assert.equal(swapped.packs, 0);
    assert.ok(swapped.errors.some((e) => e.reason === "manifest_changed_during_scan"),
      JSON.stringify(swapped.errors));

    const dir2 = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    await rm(path.join(dir2, "manifest.json"));
    const errors = [];
    const packs = await listSeedPacksDetailed(dir2, errors, {
      onScanComplete: async () => {
        await writeFile(path.join(dir2, "manifest.json"), JSON.stringify({ packs: [] }));
      },
    });
    assert.deepEqual(packs, [], "a manifest appearing mid-scan is authoritative");
    assert.ok(errors.some((e) => e.reason === "manifest_changed_during_scan"),
      JSON.stringify(errors));
  });
});

describe("scrutiny cure7 — margin utilization and tolerance overflow", () => {
  it("an overflowing quotient does not let any utilization pass", async () => {
    const spec = { solverId: "math.symbolic", expected: { result: 4 } };
    const claim = dtu("d1", [], { machine: { numericCheck: spec } });
    const bad = await checkClaim("the result is 4", claim, {
      runSelected: async () => ({ status: "FAIL", outputs: { result: 4 }, failures: [
        { check: "stress", demand: 1e308, capacity: 1e-308, utilization: 2 },
      ] }),
    });
    assert.equal(bad.verdict, "refuted");
    assert.deepEqual(bad.counterexample, [{ status: "FAIL", outputs: { result: 4 } }],
      "inconsistent overflow margin dropped, never laundered");
    const good = await checkClaim("the result is 4", claim, {
      runSelected: async () => ({ status: "FAIL", outputs: { result: 4 }, failures: [
        { check: "stress", demand: 1.79e308, capacity: 0.995, utilization: 1.79e308 },
      ] }),
    });
    assert.deepEqual(good.counterexample,
      [{ check: "stress", demand: 1.79e308, capacity: 0.995, utilization: 1.79e308 }],
      "a utilization consistent with the unrepresentable quotient is kept");
  });

  it("opposite-signed extremes do not overflow the tolerance comparison", async () => {
    const wide = { solverId: "math.symbolic", expected: { result: -1e308 }, tolerance: 1e308 };
    const inside = await checkClaim("x", dtu("d1", [], { machine: { numericCheck: wide } }), {
      runSelected: async () => ({ status: "PASS", outputs: { result: 1e308 } }),
    });
    assert.equal(inside.verdict, "proved", "scaled difference 2 is within tolerance 1e308");
    const narrow = { ...wide, tolerance: 1 };
    const outside = await checkClaim("x", dtu("d1", [], { machine: { numericCheck: narrow } }), {
      runSelected: async () => ({ status: "PASS", outputs: { result: 1e308 } }),
    });
    assert.equal(outside.verdict, "refuted");
  });
});

describe("scrutiny cure7 — state prune recency and report", () => {
  it("serialising for prune does not mutate the live cache", () => {
    const state = { version: SCRUTINY_VERSION, dtus: {},
      claims: { a: { pad: "x".repeat(MAX_STATE_BYTES) } } };
    const { text, pruned, prunedClaimKeys } = serializeStateBounded(state);
    assert.equal(pruned, 1);
    assert.deepEqual(prunedClaimKeys, ["a"]);
    assert.ok(Buffer.byteLength(text) <= MAX_STATE_BYTES);
    assert.ok(Object.hasOwn(state.claims, "a"),
      "entries drop only when the caller commits after a persisted save");
  });

  it("a cache hit refreshes recency so the used record survives pruning, reported with total", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    const oldClaim = "Meaning is what a life makes of its limits";
    const oldDtu = dtu("old", [oldClaim]);
    const newDtu = dtu("new", [`${oldClaim} ${"z".repeat(30_000)}`]);
    await writeFile(path.join(dir, "manifest.json"),
      JSON.stringify({ packs: [{ file: "pack.json" }] }));
    await writeFile(path.join(dir, "pack.json"), JSON.stringify([oldDtu, newDtu]));
    const hash = dtuHash(oldDtu);
    const dtus = { [`old\u0000${hash}`]: { hash, record: {
      verdict: "not_checkable", hash, version: SCRUTINY_VERSION, scope: "private",
      checkedAt: new Date().toISOString(), engine: null,
      claims: [{ claim: oldClaim, verdict: "not_checkable", formalisation: null,
        engine: null, counterexample: null, reason: "no_formal_content",
        version: SCRUTINY_VERSION }],
    } } };
    for (let i = 0; i < 2700; i += 1) {
      dtus[`filler-${i}`] = { hash: "x", record: { pad: "y".repeat(6000) } };
    }
    const state = { version: SCRUTINY_VERSION, dtus, claims: {} };
    const padLen = MAX_STATE_BYTES - Buffer.byteLength(JSON.stringify(state)) - 10_000;
    assert.ok(padLen > 0, `fixture under bound by ${padLen}`);
    dtus.adjust = { hash: "x", record: { pad: "y".repeat(padLen) } };
    const statePath = path.join(dir, "state.json");
    await writeFile(statePath, JSON.stringify(state));
    assert.ok((await stat(statePath)).size <= MAX_STATE_BYTES);

    const summary = await runScrutiny({ seedDir: dir, statePath });
    assert.equal(summary.skippedUnchanged, 1, "old record was a cache hit");
    assert.ok(summary.statePruned > 0, JSON.stringify(summary.errors));
    const notice = summary.errors.find((e) => /state_pruned/.test(e.reason));
    assert.ok(notice && notice.reason.includes(`${summary.statePruned} total this run`),
      JSON.stringify(summary.errors));
    assert.ok((await stat(statePath)).size <= MAX_STATE_BYTES);
    const persisted = JSON.parse(await readFile(statePath, "utf8"));
    assert.ok(Object.hasOwn(persisted.dtus, `old\u0000${hash}`),
      "recently used record survives pruning");
    assert.ok(!Object.hasOwn(persisted.dtus, "filler-0"),
      "least-recently-used filler pruned first");
    const rerun = await runScrutiny({ seedDir: dir, statePath });
    assert.equal(rerun.stateRecovered, false);
    assert.ok(rerun.skippedUnchanged >= 1, "surviving record still skips");
  });
});

describe("scrutiny cure7 — state symlink write-through", () => {
  it("saves write through a load-time state symlink; dangling and corrupt targets are handled", async () => {
    const dir = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    const target = path.join(dir, "real-state.json");
    const statePath = path.join(dir, "state.json");
    await writeFile(target, JSON.stringify({ version: SCRUTINY_VERSION, dtus: {}, claims: {} }));
    await symlink(target, statePath);
    let summary = await runScrutiny({ seedDir: dir, statePath });
    assert.equal(summary.verdicts.not_checkable, 1);
    assert.equal(await readlink(statePath), target, "symlink intact");
    assert.ok(Object.keys(JSON.parse(await readFile(target, "utf8")).dtus).length > 0,
      "record persisted through the symlink target");

    const dir2 = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    const target2 = path.join(dir2, "real-state.json");
    const statePath2 = path.join(dir2, "state.json");
    await symlink(target2, statePath2);
    summary = await runScrutiny({ seedDir: dir2, statePath: statePath2 });
    assert.equal(summary.verdicts.not_checkable, 1);
    assert.equal(await readlink(statePath2), target2, "dangling symlink intact");
    assert.ok(Object.keys(JSON.parse(await readFile(target2, "utf8")).dtus).length > 0,
      "dangling target created");

    const dir3 = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    const target3 = path.join(dir3, "real-state.json");
    const statePath3 = path.join(dir3, "state.json");
    await writeFile(target3, "{corrupt!!!");
    await symlink(target3, statePath3);
    summary = await runScrutiny({ seedDir: dir3, statePath: statePath3 });
    assert.equal(summary.stateRecovered, true);
    assert.equal(await readFile(target3, "utf8"), "{corrupt!!!", "corrupt target untouched");
    assert.ok(!(await lstat(statePath3)).isSymbolicLink(),
      "quarantined symlink replaced by fresh state");
    assert.ok((await readdir(dir3)).some((n) => n.includes(".corrupt-")),
      "symlink preserved under quarantine name");
  });
});

describe("scrutiny cure8 — planted DTU cache reserved/malformed labels", () => {
  it("a planted DTU record for a malformed or reserved label is rechecked, never skipped", async () => {
    const cases = [
      { d: dtu("d1", [42]), claim: {
        claim: "[malformed claim: core.claims[0] (number)]", verdict: "not_checkable",
        formalisation: null, engine: null, counterexample: null,
        reason: "no_formal_content", version: SCRUTINY_VERSION } },
      { d: dtu("d1", ["[malformed claim: core.claims[0] (null)]"], { machine: { smt: SMT_TRUE } }),
        claim: {
          claim: "[malformed claim: core.claims[0] (null)]", verdict: "proved",
          formalisation: SMT_TRUE, engine: "z3", counterexample: null,
          reason: null, version: SCRUTINY_VERSION } },
      { d: dtu("d1", [`[claim count exceeds ${MAX_CLAIMS_PER_DTU}: remaining claims not checked]`],
          { machine: { smt: SMT_TRUE } }),
        claim: {
          claim: `[claim count exceeds ${MAX_CLAIMS_PER_DTU}: remaining claims not checked]`,
          verdict: "proved", formalisation: SMT_TRUE, engine: "z3",
          counterexample: null, reason: null, version: SCRUTINY_VERSION } },
    ];
    for (const { d, claim } of cases) {
      const dir = await seedDirWith([d]);
      const hash = dtuHash(d);
      const record = {
        verdict: claim.verdict, hash, version: SCRUTINY_VERSION, scope: "private",
        checkedAt: new Date().toISOString(), engine: claim.engine, claims: [claim],
      };
      const statePath = path.join(dir, "state.json");
      await writeFile(statePath, JSON.stringify({
        version: SCRUTINY_VERSION,
        dtus: { [`d1\u0000${hash}`]: { hash, record } }, claims: {},
      }));
      const summary = await runScrutiny({ seedDir: dir, statePath, deps: {
        z3Runner: z3Stub({ "(+ n 0)": "unsat" }),
      } });
      assert.equal(summary.skippedUnchanged, 0, claim.claim);
      assert.equal(summary.verdicts.unknown, 1, claim.claim);
      assert.equal(summary.verdicts.proved, 0, claim.claim);
      assert.equal(summary.verdicts.not_checkable, 0, claim.claim);
    }
  });
});

describe("scrutiny cure8 — manifest appearing after listing", () => {
  it("rechecked at pack read: appearing after listing scans and writes nothing", async () => {
    const dir = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    await rm(path.join(dir, "manifest.json"));
    const before = await readFile(path.join(dir, "pack.json"), "utf8");
    const summary = await runScrutiny({ seedDir: dir, write: true, deps: {
      fileHooks: { onPacksListed: async () => {
        await writeFile(path.join(dir, "manifest.json"), JSON.stringify({ packs: [] }));
      } },
    } });
    assert.equal(summary.packs, 0);
    assert.equal(summary.dtus, 0);
    assert.ok(summary.errors.some((e) => e.reason === "manifest_changed_during_scan"),
      JSON.stringify(summary.errors));
    assert.equal(await readFile(path.join(dir, "pack.json"), "utf8"), before,
      "pack not written under a manifest that excludes it");
  });

  it("rechecked at pack flush: appearing during checking refuses the write and stops reads", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    const spec = { solverId: "math.symbolic", expected: { result: 4 } };
    const packA = JSON.stringify([dtu("a", ["the result is 4"], { machine: { numericCheck: spec } })]);
    await writeFile(path.join(dir, "a.json"), packA);
    await writeFile(path.join(dir, "b.json"),
      JSON.stringify([dtu("b", ["Meaning is what a life makes of its limits"])]));
    const summary = await runScrutiny({ seedDir: dir, write: true, deps: {
      runSelected: async () => {
        await writeFile(path.join(dir, "manifest.json"), JSON.stringify({ packs: [] }));
        return { status: "PASS", outputs: { result: 4 } };
      },
    } });
    assert.equal(summary.verdicts.proved, 1, "checked verdict still counts");
    assert.equal(summary.packs, 1, "second pack not read after the manifest appeared");
    assert.ok(summary.errors.some((e) => e.reason === "manifest_changed_during_scan"),
      JSON.stringify(summary.errors));
    assert.equal(await readFile(path.join(dir, "a.json"), "utf8"), packA,
      "flush refused: pack byte-identical");
  });
});

describe("scrutiny cure8 — post-install identity: parent/state symlink retarget", () => {
  it("state symlink retargeted during the save is named, never followed", async () => {
    const dir = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    const targetA = path.join(dir, "a-state.json");
    const targetB = path.join(dir, "b-state.json");
    await writeFile(targetA, JSON.stringify({ version: SCRUTINY_VERSION, dtus: {}, claims: {} }));
    const statePath = path.join(dir, "state.json");
    await symlink(targetA, statePath);
    let swapped = false;
    const summary = await runScrutiny({ seedDir: dir, statePath, deps: {
      fileHooks: { onStateTmpWritten: async () => {
        if (swapped) return;
        swapped = true;
        await rm(statePath);
        await symlink(targetB, statePath);
      } },
    } });
    assert.ok(summary.errors.some((e) => /state_changed_during_run:state parent or symlink retargeted/.test(e.reason)),
      JSON.stringify(summary.errors));
    await assert.rejects(() => access(targetB), "retargeted destination never written");
    assert.ok(Object.keys(JSON.parse(await readFile(targetA, "utf8")).dtus).length > 0,
      "install stayed on the pinned destination and was named misdirected");
  });

  it("state parent symlink retargeted during the save installs pinned and is named", async () => {
    const dir = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    const real = path.join(dir, "real");
    const other = path.join(dir, "other");
    await mkdir(real);
    await mkdir(other);
    const linkdir = path.join(dir, "linkdir");
    await symlink(real, linkdir);
    const statePath = path.join(linkdir, "state.json");
    let swapped = false;
    const summary = await runScrutiny({ seedDir: dir, statePath, deps: {
      fileHooks: { onStateTmpWritten: async () => {
        if (swapped) return;
        swapped = true;
        await rm(linkdir);
        await symlink(other, linkdir);
      } },
    } });
    assert.ok(summary.errors.some((e) => /state_changed_during_run:state parent or symlink retargeted/.test(e.reason)),
      JSON.stringify(summary.errors));
    assert.ok(!summary.errors.some((e) => /state_write_failed/.test(e.reason)),
      JSON.stringify(summary.errors));
    assert.ok(Object.keys(JSON.parse(
      await readFile(path.join(real, "state.json"), "utf8")).dtus).length > 0,
      "state installed in the pinned parent, not stranded");
    await assert.rejects(() => access(path.join(other, "state.json")),
      "retargeted parent never written");
  });

  it("pack parent symlink retargeted during the write is named misdirected", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    await mkdir(path.join(dir, "real"));
    await mkdir(path.join(dir, "other"));
    const spec = { solverId: "math.symbolic", expected: { result: 4 } };
    const pack = JSON.stringify([dtu("d1", ["the result is 4"], { machine: { numericCheck: spec } })]);
    await writeFile(path.join(dir, "real", "pack.json"), pack);
    await writeFile(path.join(dir, "other", "pack.json"), pack);
    await symlink(path.join(dir, "real"), path.join(dir, "sub"));
    await writeFile(path.join(dir, "manifest.json"),
      JSON.stringify({ packs: [{ file: "sub/pack.json" }] }));
    let swapped = false;
    const summary = await runScrutiny({ seedDir: dir, write: true, deps: {
      runSelected: async () => ({ status: "PASS", outputs: { result: 4 } }),
      fileHooks: { onPackTmpWritten: async () => {
        if (swapped) return;
        swapped = true;
        await rm(path.join(dir, "sub"));
        await symlink(path.join(dir, "other"), path.join(dir, "sub"));
      } },
    } });
    assert.ok(summary.errors.some((e) => /pack_changed_during_run:pack path retargeted/.test(e.reason)),
      JSON.stringify(summary.errors));
    assert.ok((await readFile(path.join(dir, "real", "pack.json"), "utf8")).includes("scrutiny"),
      "record installed in the pinned directory");
    assert.equal(await readFile(path.join(dir, "other", "pack.json"), "utf8"), pack,
      "retargeted pack untouched");
  });
});

describe("scrutiny cure8 — prune order and aside naming", () => {
  it("prunes the claim cache before DTU records, oldest first within each", () => {
    const state = { version: SCRUTINY_VERSION,
      claims: { c1: { pad: "x".repeat(MAX_STATE_BYTES) }, c2: { pad: "y" } },
      dtus: { d1: { pad: "z".repeat(1000) } } };
    const { prunedClaimKeys, prunedDtuKeys } = serializeStateBounded(state);
    assert.deepEqual(prunedClaimKeys, ["c1"], "oldest claim pruned first");
    assert.deepEqual(prunedDtuKeys, [], "DTU records survive while claim cache remains");
  });

  it("a preserved aside is named by its real path, never a dead /proc/self/fd path", async () => {
    const dir = await seedDirWith([dtu("d1", ["the result is 4"], {
      machine: { numericCheck: { solverId: "math.symbolic", expected: { result: 4 } } },
    })]);
    const packPath = path.join(dir, "pack.json");
    const original = await readFile(packPath, "utf8");
    const external = JSON.stringify([dtu("external", ["Meaning is what a life makes of its limits"])]);
    let recreated = false;
    const summary = await runScrutiny({ seedDir: dir, write: true, deps: {
      runSelected: async () => ({ status: "PASS", outputs: { result: 4 } }),
      fileHooks: { onPackBeforeInstall: async () => {
        if (recreated) return;
        recreated = true;
        // Destination was renamed aside and verified; a third party
        // recreates the pack path before the link install.
        await writeFile(packPath, external);
      } },
    } });
    const notice = summary.errors.find((e) => /pack_changed_during_run/.test(e.reason));
    assert.ok(notice, JSON.stringify(summary.errors));
    assert.ok(!notice.reason.includes("/proc/self/fd"), notice.reason);
    const aside = notice.reason.split("original preserved at ")[1]?.replace(/\)$/, "");
    assert.ok(aside && aside.startsWith(dir), notice.reason);
    assert.equal(await readFile(aside, "utf8"), original,
      "named aside path is openable and holds the original pack");
    assert.equal(await readFile(packPath, "utf8"), external,
      "recreated pack preserved, never renamed over");
  });
});

describe("scrutiny cure9 — manifest in-place content change (hash baseline)", () => {
  // Rewrite the manifest through an r+ handle: same inode, new
  // bytes. Identity-only rechecks wave this through; the listing
  // baseline must be compared by content hash.
  const editManifestInPlace = async (dir, text) => {
    const manifestPath = path.join(dir, "manifest.json");
    const before = (await stat(manifestPath)).ino;
    const handle = await open(manifestPath, "r+");
    await handle.write(text, 0);
    await handle.truncate(text.length);
    await handle.close();
    assert.equal((await stat(manifestPath)).ino, before,
      "fixture really is an in-place edit, not a replacement");
  };

  it("in-place edit after listing scans and writes nothing", async () => {
    const dir = await seedDirWith([dtu("d1", ["Meaning is what a life makes of its limits"])]);
    const before = await readFile(path.join(dir, "pack.json"), "utf8");
    const summary = await runScrutiny({ seedDir: dir, write: true, deps: {
      fileHooks: { onPacksListed: async () => {
        await editManifestInPlace(dir, JSON.stringify({ packs: [] }));
      } },
    } });
    assert.equal(summary.packs, 0);
    assert.equal(summary.dtus, 0);
    assert.ok(summary.errors.some((e) => e.reason === "manifest_changed_during_scan"),
      JSON.stringify(summary.errors));
    assert.equal(await readFile(path.join(dir, "pack.json"), "utf8"), before,
      "pack not written under a manifest that now excludes it");
  });

  it("in-place edit during checking refuses the flush and stops reads", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    const spec = { solverId: "math.symbolic", expected: { result: 4 } };
    await writeFile(path.join(dir, "manifest.json"),
      JSON.stringify({ packs: [{ file: "a.json" }, { file: "b.json" }] }));
    const packA = JSON.stringify([dtu("a", ["the result is 4"], { machine: { numericCheck: spec } })]);
    await writeFile(path.join(dir, "a.json"), packA);
    await writeFile(path.join(dir, "b.json"),
      JSON.stringify([dtu("b", ["Meaning is what a life makes of its limits"])]));
    const summary = await runScrutiny({ seedDir: dir, write: true, deps: {
      runSelected: async () => {
        await editManifestInPlace(dir, JSON.stringify({ packs: [] }));
        return { status: "PASS", outputs: { result: 4 } };
      },
    } });
    assert.equal(summary.verdicts.proved, 1, "checked verdict still counts");
    assert.equal(summary.packs, 1, "second pack not read after the in-place edit");
    assert.ok(summary.errors.some((e) => e.reason === "manifest_changed_during_scan"),
      JSON.stringify(summary.errors));
    assert.equal(await readFile(path.join(dir, "a.json"), "utf8"), packA,
      "flush refused: pack byte-identical");
  });
});

describe("scrutiny cure9 — manifest appearing at no-op flush / final recheck", () => {
  it("appearing during checking is named even when the flush writes nothing", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    const spec = { solverId: "math.symbolic", expected: { result: 4 } };
    await writeFile(path.join(dir, "a.json"),
      JSON.stringify([dtu("a", ["the result is 4"], { machine: { numericCheck: spec } })]));
    // Dry run: flushPack is a no-op and this is the only pack, so
    // no later pack read exists to catch the manifest appearing.
    const summary = await runScrutiny({ seedDir: dir, write: false, deps: {
      runSelected: async () => {
        await writeFile(path.join(dir, "manifest.json"), JSON.stringify({ packs: [] }));
        return { status: "PASS", outputs: { result: 4 } };
      },
    } });
    assert.equal(summary.verdicts.proved, 1);
    assert.equal(summary.packs, 1);
    assert.ok(summary.errors.some((e) => e.reason === "manifest_changed_during_scan"),
      JSON.stringify(summary.errors));
  });

  it("appearing with no packs at all is named by the final recheck, once", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    const summary = await runScrutiny({ seedDir: dir, deps: {
      fileHooks: { onPacksListed: async () => {
        await writeFile(path.join(dir, "manifest.json"), JSON.stringify({ packs: [] }));
      } },
    } });
    assert.equal(summary.packs, 0);
    assert.equal(
      summary.errors.filter((e) => e.reason === "manifest_changed_during_scan").length, 1,
      JSON.stringify(summary.errors));
  });

  it("appearing during the final state save is named by the final recheck", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "scrutiny-"));
    await writeFile(path.join(dir, "a.json"),
      JSON.stringify([dtu("a", ["Meaning is what a life makes of its limits"])]));
    const summary = await runScrutiny({ seedDir: dir, deps: {
      fileHooks: { onStateTmpWritten: async () => {
        await writeFile(path.join(dir, "manifest.json"), JSON.stringify({ packs: [] }));
      } },
    } });
    assert.equal(summary.packs, 1);
    assert.ok(summary.errors.some((e) => e.reason === "manifest_changed_during_scan"),
      JSON.stringify(summary.errors));
  });
});

describe("scrutiny cure9 — prune exact minimal claim-first prefix", () => {
  it("prunes the exact minimal prefix, never a percentage batch", () => {
    const claims = {};
    for (let i = 0; i < 20_000; i += 1) claims[`c${i}`] = { pad: "x".repeat(900) };
    const state = { version: SCRUTINY_VERSION,
      dtus: { d1: { pad: "z".repeat(1000) } }, claims };
    const { text, pruned, prunedClaimKeys, prunedDtuKeys } = serializeStateBounded(state);
    assert.ok(Buffer.byteLength(text) <= MAX_STATE_BYTES, "pruned text fits the bound");
    assert.deepEqual(prunedDtuKeys, [], "DTU records survive while claim cache remains");
    assert.deepEqual(prunedClaimKeys,
      Array.from({ length: pruned }, (_, i) => `c${i}`), "oldest claims first");
    // Exact minimality: restoring the last pruned entry must put
    // the serialised state back over the bound. A percentage
    // batch deleted roughly half again as many entries here.
    const oneFewer = { ...state,
      claims: Object.fromEntries(Object.entries(claims)
        .filter(([key]) => !prunedClaimKeys.slice(0, -1).includes(key))) };
    assert.ok(Buffer.byteLength(`${JSON.stringify(oneFewer, null, 2)}\n`) > MAX_STATE_BYTES,
      "one fewer pruned entry does not fit: the prefix is minimal");
    assert.ok(pruned < 2_600, `pruned ${pruned}, no batch overshoot`);
    assert.equal(Object.keys(state.claims).length, 20_000, "live cache not mutated");
  });

  it("exact prefix stays in the claim cache where a batch spilled into DTUs", () => {
    const claims = {};
    for (let i = 0; i < 100; i += 1) claims[`c${i}`] = { pad: "x".repeat(10_000) };
    const dtus = { big: { pad: "z".repeat(MAX_STATE_BYTES - 1_500_000) } };
    for (let i = 0; i < 20_000; i += 1) dtus[`d${i}`] = { pad: "" };
    const state = { version: SCRUTINY_VERSION, dtus, claims };
    assert.ok(Buffer.byteLength(`${JSON.stringify(state, null, 2)}\n`) > MAX_STATE_BYTES,
      "fixture is over the bound");
    const { text, prunedClaimKeys, prunedDtuKeys } = serializeStateBounded(state);
    assert.ok(Buffer.byteLength(text) <= MAX_STATE_BYTES, "pruned text fits the bound");
    assert.deepEqual(prunedDtuKeys, [],
      "no DTU record pruned while claim entries remain to prune");
    assert.ok(prunedClaimKeys.length > 0 && prunedClaimKeys.length < 100,
      `only ${prunedClaimKeys.length} of 100 claims needed pruning`);
    const oneFewer = { ...state,
      claims: Object.fromEntries(Object.entries(claims)
        .filter(([key]) => !prunedClaimKeys.slice(0, -1).includes(key))) };
    assert.ok(Buffer.byteLength(`${JSON.stringify(oneFewer, null, 2)}\n`) > MAX_STATE_BYTES,
      "one fewer pruned claim does not fit: the prefix is minimal");
  });
});
