// findClaimContradictions must return exactly what the old nested loop in
// emergent.repair.agent.tick found (the first five (i, j) pairs, i < j), in O(claims).
import { test } from "node:test";
import assert from "node:assert/strict";
import { findClaimContradictions } from "../lib/claim-contradictions.js";

// The loop it replaced, verbatim in substance.
function reference(claimMap, limit = 5) {
  const out = [];
  for (let i = 0; i < claimMap.length && out.length < limit; i++) {
    for (let j = i + 1; j < claimMap.length && out.length < limit; j++) {
      const a = claimMap[i].claim, b = claimMap[j].claim;
      if (claimMap[i].id !== claimMap[j].id) {
        if ((a.includes("not ") && b === a.replace("not ", "")) || (b.includes("not ") && a === b.replace("not ", ""))) out.push([i, j]);
      }
    }
  }
  return out;
}

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
const BASE = ["water boils at 100c", "the market is efficient", "the bridge is safe", "tax raises revenue", "the drug is effective", "rent falls with supply"];
function corpus(seed, n) {
  const r = rng(seed);
  return Array.from({ length: n }, (_, k) => {
    const base = BASE[Math.floor(r() * BASE.length)];
    const neg = r() < 0.3 ? base.replace(" is ", " is not ").replace(" at ", " not at ").replace(" raises", " not raises") : base;
    return { id: `d${Math.floor(r() * (n / 2))}`, claim: r() < 0.5 ? neg : `${neg} ${k}` };
  });
}

test("same pairs as the nested loop on 60 random corpora, in the same order", () => {
  for (let seed = 1; seed <= 60; seed++) {
    const cm = corpus(seed, 40 + seed * 3);
    assert.deepEqual(findClaimContradictions(cm, 5), reference(cm, 5), `seed ${seed}`);
    assert.deepEqual(findClaimContradictions(cm, 50), reference(cm, 50), `seed ${seed} (limit 50)`);
  }
});

test("claims from the same DTU never count as a contradiction", () => {
  const cm = [{ id: "a", claim: "x is y" }, { id: "a", claim: "x is not y" }, { id: "b", claim: "x is y" }];
  assert.deepEqual(findClaimContradictions(cm), [[1, 2]]);
});

test("100k claims with no contradiction finish in well under a second", () => {
  const cm = Array.from({ length: 100_000 }, (_, i) => ({ id: `d${i}`, claim: `claim number ${i} is not about ${i % 997}` }));
  const t0 = performance.now();
  assert.deepEqual(findClaimContradictions(cm), []);
  assert.ok(performance.now() - t0 < 1000, `took ${Math.round(performance.now() - t0)} ms`);
});
