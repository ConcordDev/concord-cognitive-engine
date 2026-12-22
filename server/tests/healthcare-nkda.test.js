// S2: an empty allergy list means "nothing recorded", never "no known allergies".
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerHc from "../domains/healthcare.js";

const A = new Map();
before(() => registerHc((d, n, fn) => A.set(`${d}.${n}`, fn)));
beforeEach(() => { globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {}; });
const u1 = { actor: { userId: "u1" }, userId: "u1" };
const u2 = { actor: { userId: "u2" }, userId: "u2" };
const c = (n, p = {}, ctx = u1) => A.get(`healthcare.${n}`)(ctx, {}, p);
const mk = () => c("patients-create", { firstName: "Test", lastName: "Kid", dob: "2018-05-14" }).result.patient;

describe("no known allergies", () => {
  it("a new patient has nothing recorded and no NKDA statement", () => {
    const p = mk();
    const r = c("allergies-list", { patientId: p.id }).result;
    assert.deepEqual(r.allergies, []);
    assert.equal(r.nkda, null);
  });
  it("marking NKDA stores who and when; adding an allergy clears it", () => {
    const p = mk();
    const n = c("allergies-nkda-set", { patientId: p.id });
    assert.equal(n.ok, true);
    assert.equal(n.result.nkda.by, "u1");
    assert.match(n.result.nkda.at, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(c("allergies-list", { patientId: p.id }).result.nkda.by, "u1");
    c("allergies-add", { patientId: p.id, allergen: "Peanuts", kind: "food" });
    assert.equal(c("allergies-list", { patientId: p.id }).result.nkda, null);
  });
  it("refuses NKDA while allergies exist, and for a patient that is not yours", () => {
    const p = mk();
    c("allergies-add", { patientId: p.id, allergen: "Peanuts", kind: "food" });
    assert.equal(c("allergies-nkda-set", { patientId: p.id }).error, "has_allergies");
    assert.equal(c("allergies-nkda-set", { patientId: p.id }, u2).ok, false);
  });
  it("can be taken back", () => {
    const p = mk();
    c("allergies-nkda-set", { patientId: p.id });
    assert.equal(c("allergies-nkda-clear", { patientId: p.id }).result.cleared, 1);
    assert.equal(c("allergies-list", { patientId: p.id }).result.nkda, null);
  });
});
