// §6-flagged fixer-authored gate for FIX-welding-009 (B6).
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerWeldingActions from "../domains/welding.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}, artifact) {
  const fn = ACTIONS.get(`welding.${name}`);
  if (!fn) throw new Error(`welding.${name} not registered`);
  return fn(ctx, artifact || { id: null, data: {}, meta: {} }, params);
}

before(() => { registerWeldingActions(register); });
beforeEach(() => { globalThis._concordSTATE = {}; });

const ctxA = { actor: { userId: "welder_a" }, userId: "welder_a" };

describe("welding-009 — preheat / consumable / cost tools", () => {
  it("preheatCalculator returns an IIW carbon equivalent and a preheat band", () => {
    // C 0.18, Mn 1.4, Cr 0.2, Mo 0.05, V 0, Ni 0.3, Cu 0.2, 25mm, low hydrogen.
    // CE = 0.18 + 1.4/6 + 0.25/5 + 0.5/15 = 0.18 + 0.2333 + 0.05 + 0.0333 = 0.4967.
    const r = call("preheatCalculator", ctxA, {}, { data: { carbon: 0.18, manganese: 1.4, chromium: 0.2, molybdenum: 0.05, vanadium: 0, nickel: 0.3, copper: 0.2, thickness: 25, hydrogen: "low" } });
    assert.equal(r.ok, true);
    assert.ok(Math.abs(r.result.carbonEquivalent - 0.497) < 0.001);
    assert.ok(r.result.recommendedPreheatC >= 100);
    assert.ok(r.result.basis.includes("AWS D1.1"));
  });

  it("consumableEstimate returns filler weight and cost from joint geometry", () => {
    const r = call("consumableEstimate", ctxA, {}, { data: { jointType: "fillet", thickness: 6, length: 1000, process: "MIG", fillerRatePerKg: 12 } });
    assert.equal(r.ok, true);
    assert.ok(r.result.fillerKg > 0);
    assert.ok(r.result.fillerCost > 0);
    assert.ok(Math.abs(r.result.fillerCost - r.result.fillerKg * 12) < 0.01);
  });

  it("costEstimate totals labour, consumables, gas and overhead", () => {
    const r = call("costEstimate", ctxA, {}, { data: { laborHours: 4, laborRate: 45, fillerKg: 2, fillerRatePerKg: 12, gasCost: 15, overheadPct: 10 } });
    assert.equal(r.ok, true);
    // 180 + 24 + 15 = 219 subtotal; 10% overhead = 21.9; total 240.9.
    assert.ok(Math.abs(r.result.total - 240.9) < 0.01);
    assert.equal(r.result.subtotal, 219);
  });

  it("inspection records persist per job across calls", () => {
    const add = call("inspectionRecordAdd", ctxA, {}, { data: {} });
    // inspectionRecordAdd takes its fields from params, not artifact data.
    assert.equal(add.ok, false); // no jobId supplied
    const ok = call("inspectionRecordAdd", ctxA, { jobId: "job_1", item: "Visual inspection — surface cracks", passed: true, inspector: "A. Welder" });
    assert.equal(ok.ok, true);
    assert.ok(ok.result.record.id);
    const list = call("inspectionRecordList", ctxA, { jobId: "job_1" });
    assert.equal(list.ok, true);
    assert.equal(list.result.records.length, 1);
    assert.equal(list.result.records[0].item, "Visual inspection — surface cracks");
    assert.equal(list.result.records[0].status, "pass");
    const other = call("inspectionRecordList", ctxA, { jobId: "job_2" });
    assert.equal(other.result.records.length, 0);
  });
});
