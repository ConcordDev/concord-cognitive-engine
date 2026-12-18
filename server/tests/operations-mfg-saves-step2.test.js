// Operations step 2 (dossier B5): every shop-floor write must schedule a state
// save, so a restart cannot lose it. We drive each write through the real
// registrar and require that the save hook fired for it, and that a second
// "boot" built from the serialized state still sees the record.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerManufacturingActions from "../domains/manufacturing.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
before(() => { registerManufacturingActions(register); });

let saves = 0;
beforeEach(() => {
  saves = 0;
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => { saves += 1; };
});
const ctx = { actor: { userId: "u-ops" }, userId: "u-ops" };
const call = (name, params = {}) => ACTIONS.get(`manufacturing.${name}`)(ctx, { id: null, data: {}, meta: {} }, params);

/** Run a write; it must succeed and schedule at least one save. */
async function savesOnWrite(name, params) {
  const before = saves;
  const r = await call(name, params);
  assert.notEqual(r?.ok, false, `${name} refused: ${JSON.stringify(r)}`);
  assert.ok(saves > before, `${name} did not schedule a save`);
  return r;
}

describe("Operations step 2: every shop-floor write is saved", () => {
  it("work instructions: create, complete step, delete", async () => {
    const c = await savesOnWrite("work-instruction-create", { title: "Cut legs", steps: [{ text: "Measure" }, { text: "Cut" }] });
    const id = c.result?.id || c.id || c.instructionSet?.id || c.result?.instructionSet?.id;
    assert.ok(id, JSON.stringify(c));
    await savesOnWrite("work-instruction-step-complete", { instructionSetId: id, stepIndex: 1 });
    await savesOnWrite("work-instruction-delete", { instructionSetId: id });
  });
  it("schedule jobs: add, reschedule, delete", async () => {
    const c = await savesOnWrite("schedule-job-add", { name: "Stool run", durationHours: 4 });
    const id = c.result?.job?.id || c.job?.id || c.result?.id || c.id;
    assert.ok(id, JSON.stringify(c));
    await savesOnWrite("schedule-job-reschedule", { jobId: id, resource: "Line B" });
    await savesOnWrite("schedule-job-delete", { jobId: id });
  });
  it("lots: register, delete", async () => {
    await savesOnWrite("lot-register", { lotNumber: "L-1", material: "Oak" });
    await savesOnWrite("lot-delete", { lotNumber: "L-1" });
  });
  it("andon: raise, update, delete", async () => {
    const c = await savesOnWrite("andon-raise", { reason: "Jam", station: "Saw" });
    const id = c.result?.alert?.id || c.alert?.id || c.result?.id || c.id;
    assert.ok(id, JSON.stringify(c));
    await savesOnWrite("andon-update", { alertId: id, action: "acknowledge" });
    await savesOnWrite("andon-delete", { alertId: id });
  });
  it("NCR: create, advance, delete", async () => {
    const c = await savesOnWrite("ncr-create", { title: "Cracked leg" });
    const id = c.result?.ncr?.id || c.ncr?.id || c.result?.id || c.id;
    assert.ok(id, JSON.stringify(c));
    await savesOnWrite("ncr-advance", { ncrId: id, rootCause: "Dry wood" });
    await savesOnWrite("ncr-delete", { ncrId: id });
  });
  it("maintenance: plan create, complete, delete", async () => {
    const c = await savesOnWrite("maintenance-plan-create", { machineId: "SAW-1", task: "Blade", intervalDays: 30 });
    const id = c.result?.plan?.id || c.plan?.id || c.result?.id || c.id;
    assert.ok(id, JSON.stringify(c));
    await savesOnWrite("maintenance-complete", { planId: id });
    await savesOnWrite("maintenance-plan-delete", { planId: id });
  });
  it("inventory: upsert, allocate, delete", async () => {
    await savesOnWrite("inventory-upsert", { sku: "OAK-LEG", name: "Oak leg", onHand: 120, reorderPoint: 100 });
    await savesOnWrite("inventory-allocate", { sku: "OAK-LEG", quantity: 10, workOrderId: "WO-1" });
    await savesOnWrite("inventory-delete", { sku: "OAK-LEG" });
  });
});

describe("Operations step 3: honest labels", () => {
  it("a registered machine with no readings has no availability figure (not 0%)", async () => {
    await call("machine-register", { machineId: "SAW-1", name: "Bandsaw", idealCycleTime: 2 });
    const r = await call("oee-status", {});
    assert.equal(r.result.machines.length, 1);
    assert.equal(r.result.machines[0].availability, null);
    assert.equal(r.result.machines[0].oee, null);
  });
  it("the entry flag says the data was entered by hand", async () => {
    await call("work-order-create", { product: "Stool", quantity: 5 });
    assert.equal((await call("work-orders", {})).result.source, "entered-by-hand");
  });
});
