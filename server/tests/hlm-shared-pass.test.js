// The topology screens share one off-thread pass.   cd server && node --test tests/hlm-shared-pass.test.js
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { sharedHLMPass, _resetSharedHLMPassForTest } from "../emergent/hlm-offthread.js";

beforeEach(_resetSharedHLMPassForTest);

test("ten people asking at once is one pass, and it is kept until it is old", async () => {
  let runs = 0, t = 0;
  const o = { now: () => t, run: async () => { runs++; await new Promise((r) => { setTimeout(r, 5); }); return { ok: true, topology: { n: runs } }; } };
  const all = await Promise.all(Array.from({ length: 10 }, () => sharedHLMPass(() => [], o)));
  assert.equal(runs, 1);
  assert.ok(all.every((p) => p.topology.n === 1));
  t += 19 * 60_000;
  await sharedHLMPass(() => [], o);
  assert.equal(runs, 1);
  t += 60_000;
  await sharedHLMPass(() => [], o);
  assert.equal(runs, 2);
});

test("a failed pass is not kept", async () => {
  let runs = 0;
  const o = { run: async () => (++runs === 1 ? { ok: false, error: "hlm_pass_timeout" } : { ok: true }) };
  assert.equal((await sharedHLMPass(() => [], o)).ok, false);
  assert.equal((await sharedHLMPass(() => [], o)).ok, true);
});

test("the real worker answers without holding up this thread", async () => {
  const dtus = Array.from({ length: 1500 }, (_, i) => ({ id: `d${i}`, title: `Item ${i}`, tags: ["a", `t${i % 60}`, `u${i % 37}`], tier: "regular", domain: `dom${i % 9}`, createdAt: new Date(2026, 0, 1 + (i % 300)).toISOString(), human: { summary: `river silt delta ${i}` } }));
  let longest = 0, last = performance.now();
  const iv = setInterval(() => { const n = performance.now(); longest = Math.max(longest, n - last); last = n; }, 5);
  const t0 = performance.now();
  const pass = await sharedHLMPass(() => dtus);
  const took = performance.now() - t0;
  clearInterval(iv);
  assert.equal(pass.ok, true);
  assert.ok(pass.topology);
  assert.ok(longest < took / 2, `held ${longest.toFixed(0)} ms of ${took.toFixed(0)} ms`);
});
