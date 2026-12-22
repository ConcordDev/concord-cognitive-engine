// Mind step 17: PHQ-9 / GAD-7 scoring and item-9 routing.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerMh from "../domains/mentalhealth.js";

const A = new Map();
before(() => registerMh((d, n, fn) => A.set(`${d}.${n}`, fn)));
beforeEach(() => { globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {}; });
const u = { actor: { userId: "u1" }, userId: "u1" };
const u2 = { actor: { userId: "u2" }, userId: "u2" };
const c = (n, p = {}, ctx = u) => A.get(`mental-health.${n}`)(ctx, {}, p);
const fill = (n, v) => Array(n).fill(v);

describe("screeners", () => {
  it("has 9 PHQ-9 and 7 GAD-7 items with four options", () => {
    assert.equal(c("screener-items", { id: "phq9" }).result.items.length, 9);
    assert.equal(c("screener-items", { id: "gad7" }).result.items.length, 7);
    assert.equal(c("screener-items", { id: "gad7" }).result.options.length, 4);
  });
  it("scores PHQ-9 totals and bands at every boundary", () => {
    const band = (total) => {
      const a = fill(9, 0); let left = total; for (let i = 0; i < 8 && left > 0; i++) { a[i] = Math.min(3, left); left -= a[i]; }
      return c("screener-score", { id: "phq9", answers: a }).result.entry;
    };
    assert.deepEqual([band(0).band, band(4).band, band(5).band, band(9).band, band(10).band, band(14).band, band(15).band, band(19).band, band(20).band],
      ["Minimal", "Minimal", "Mild", "Mild", "Moderate", "Moderate", "Moderately severe", "Moderately severe", "Severe"]);
    assert.equal(c("screener-score", { id: "phq9", answers: fill(9, 3) }).result.entry.score, 27);
  });
  it("scores GAD-7 bands", () => {
    const r = (a) => c("screener-score", { id: "gad7", answers: a }).result.entry;
    assert.equal(r(fill(7, 0)).band, "Minimal");
    assert.equal(r([2, 1, 1, 1, 0, 0, 0]).band, "Mild");
    assert.equal(r([2, 2, 2, 2, 2, 0, 0]).band, "Moderate");
    assert.equal(r(fill(7, 3)).band, "Severe");
    assert.equal(r(fill(7, 3)).score, 21);
  });
  it("item 9 above zero raises riskFlag; zero does not; GAD-7 never does", () => {
    const a = fill(9, 0);
    assert.equal(c("screener-score", { id: "phq9", answers: a }).result.riskFlag, false);
    a[8] = 1;
    assert.equal(c("screener-score", { id: "phq9", answers: a }).result.riskFlag, true);
    assert.equal(c("screener-score", { id: "gad7", answers: fill(7, 3) }).result.riskFlag, false);
  });
  it("rejects incomplete or out-of-range answers and keeps history per account", () => {
    assert.equal(c("screener-score", { id: "phq9", answers: fill(8, 0) }).ok, false);
    assert.equal(c("screener-score", { id: "phq9", answers: [...fill(8, 0), 4] }).ok, false);
    assert.equal(c("screener-score", { id: "nope", answers: [] }).ok, false);
    c("screener-score", { id: "phq9", answers: fill(9, 1) });
    assert.equal(c("screener-history", {}).result.entries.length, 1);
    assert.equal(c("screener-history", {}, u2).result.entries.length, 0);
    assert.equal(c("screener-history", {}).result.entries[0].answers, undefined);
  });
});
