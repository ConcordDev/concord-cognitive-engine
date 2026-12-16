// Landscaping F8 pin — delete exits exist for invoices,
// inspections, plantings and care entries (they had none;
// garden objects deleted while business records could not).
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerLandscapingActions from "../domains/landscaping.js";

const ACTIONS = new Map();
function register(domain, name, fn) {
  ACTIONS.set(`${domain}.${name}`, fn);
}
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`landscaping.${name}`);
  if (!fn) throw new Error(`landscaping.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };

before(() => {
  registerLandscapingActions(register);
});

beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});

describe("landscaping — delete exits", () => {
  it("invoice-delete removes the owner's invoice and refuses others'", () => {
    const built = call("invoice-from-proposal", ctxA, {
      client: "Jane Doe",
      project: "Front yard",
      lineItems: [{ description: "Sod", quantity: 1, unitCost: 500 }],
    });
    assert.equal(built.ok, true);
    const id = built.result.invoice.id;
    const other = call("invoice-delete", ctxB, { id });
    assert.equal(other.ok, false);
    const del = call("invoice-delete", ctxA, { id });
    assert.equal(del.ok, true);
    assert.equal(del.result.deleted, id);
    const list = call("invoice-list", ctxA, {});
    assert.equal(list.result.count, 0);
  });

  it("planting-delete and care-delete remove bed children", () => {
    const bed = call("bed-add", ctxA, { name: "Front bed", sizeSqft: 600 });
    assert.equal(bed.ok, true);
    const bedId = bed.result.bed.id;
    const planting = call("planting-add", ctxA, { bedId, plant: "Lavender", quantity: 3 });
    assert.equal(planting.ok, true);
    const care = call("care-log", ctxA, { bedId, kind: "pest_treat" });
    assert.equal(care.ok, true);

    const delP = call("planting-delete", ctxA, { bedId, plantingId: planting.result.planting.id });
    assert.equal(delP.ok, true);
    const delC = call("care-delete", ctxA, { bedId, careId: care.result.entry.id });
    assert.equal(delC.ok, true);

    const beds = call("bed-list", ctxA, {});
    assert.equal(beds.result.beds[0].plantingCount, 0);
    assert.equal(beds.result.beds[0].careCount, 0);
  });

  it("inspection-delete removes the inspection; unknown ids refuse", () => {
    const job = call("job-schedule", ctxA, { title: "Spring cleanup", date: "2026-04-01" });
    assert.equal(job.ok, true);
    const insp = call("inspection-add", ctxA, {
      jobId: job.result.job.id,
      inspectionType: "final_walkthrough",
      inspector: "Sam",
      scheduledDate: "2026-04-02",
    });
    assert.equal(insp.ok, true);
    const id = insp.result.inspection.id;
    const del = call("inspection-delete", ctxA, { id });
    assert.equal(del.ok, true);
    const again = call("inspection-delete", ctxA, { id });
    assert.equal(again.ok, false);
  });
});
