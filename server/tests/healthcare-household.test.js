// Blocker 2: one household store. People live in healthcare.js; Pharmacy meds
// and refills carry the same personId.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerHc from "../domains/healthcare.js";
import registerRx from "../domains/pharmacy.js";

const A = new Map();
before(() => { const r = (d, n, fn) => A.set(`${d}.${n}`, fn); registerHc(r); registerRx(r); });
beforeEach(() => { globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {}; });
const u1 = { actor: { userId: "u1" }, userId: "u1" };
const u2 = { actor: { userId: "u2" }, userId: "u2" };
const hc = (n, p = {}, ctx = u1) => A.get(`healthcare.${n}`)(ctx, {}, p);
const rx = (n, p = {}, ctx = u1) => A.get(`pharmacy.${n}`)(ctx, {}, p);

describe("household people", () => {
  it("a fresh account has nobody until it says who it is keeping track of", () => {
    assert.equal(hc("people-list").result.count, 0);
  });

  it("adds me, a dependent and a pet; validates the rest", () => {
    assert.equal(hc("people-add", { kind: "self" }).result.person.displayName, "Me");
    assert.equal(hc("people-add", { kind: "self" }).ok, true); // idempotent
    assert.equal(hc("people-list").result.count, 1);
    const kid = hc("people-add", { kind: "dependent", name: "Ada Reyes", dob: "2018-05-14" }).result.person;
    assert.equal(kid.displayName, "Ada Reyes");
    const pet = hc("people-add", { kind: "pet", name: "Biscuit", species: "dog" }).result.person;
    assert.equal(pet.species, "dog");
    assert.equal(hc("people-add", { kind: "dependent", name: "" }).ok, false);
    assert.equal(hc("people-add", { kind: "stranger", name: "X" }).ok, false);
    assert.equal(hc("people-add", { kind: "dependent", name: "X", dob: "2999-01-01" }).ok, false);
    assert.equal(hc("people-list").result.people[0].kind, "self"); // me first
  });

  it("household people never show up on the Clinic patient roster", () => {
    hc("people-add", { kind: "self" });
    hc("patients-create", { firstName: "Clinic", lastName: "Patient" });
    assert.equal(hc("patients-list").result.patients.length, 1);
    assert.equal(hc("patients-list", { scope: "all" }).result.patients.length, 2);
  });

  it("account B can't see, change or delete account A's people", () => {
    const kid = hc("people-add", { kind: "dependent", name: "Ada" }).result.person;
    assert.equal(hc("people-list", {}, u2).result.count, 0);
    assert.equal(hc("people-update", { id: kid.id, name: "Hacked" }, u2).ok, false);
    assert.equal(hc("people-delete", { id: kid.id }, u2).ok, false);
    assert.equal(hc("people-list").result.people[0].displayName, "Ada");
  });

  it("a medicine and a refill for a person show in Pharmacy and under that person", () => {
    const kid = hc("people-add", { kind: "dependent", name: "Ada" }).result.person;
    const med = rx("med-add", { name: "Amoxicillin", personId: kid.id }).result.medication;
    assert.equal(med.personId, kid.id);
    const rf = rx("refill-request", { medId: med.id }).result.refill;
    assert.equal(rf.personId, kid.id);
    assert.equal(rx("med-list").result.medications.length, 1);            // Pharmacy sees it
    assert.equal(rx("med-list", { personId: kid.id }).result.medications.length, 1); // the chart sees it
    assert.equal(rx("refill-list", { personId: kid.id }).result.refills.length, 1);
    const me = hc("people-add", { kind: "self" }).result.person;
    assert.equal(rx("med-list", { personId: me.id }).result.medications.length, 0);
    assert.equal(rx("refill-list", { personId: me.id }).result.refills.length, 0);
  });

  it("a med can't be filed under someone else's person", () => {
    const kid = hc("people-add", { kind: "dependent", name: "Ada" }).result.person;
    const r = rx("med-add", { name: "Amoxicillin", personId: kid.id }, u2);
    assert.equal(r.ok, false);
  });

  it("appointments carry a validated personId", () => {
    const kid = hc("people-add", { kind: "dependent", name: "Ada" }).result.person;
    const ok = hc("appointment-add", { title: "Checkup", date: "2027-01-05", time: "09:00", personId: kid.id });
    assert.equal(ok.result.appointment.personId, kid.id);
    assert.equal(hc("appointment-add", { title: "Checkup", date: "2027-01-05", time: "09:00", personId: kid.id }, u2).ok, false);
    assert.equal(hc("appointment-list", { personId: kid.id }).result.appointments.length, 1);
  });

  it("migration: old Pharmacy meds and the legacy quick list move to Me, once", () => {
    rx("med-add", { name: "Lisinopril" });                       // pre-household save: no personId
    hc("medications-add", { name: "Metformin", dose: "500 mg" }); // legacy quick list
    const first = hc("people-list").result;
    assert.equal(first.people.length, 1);
    assert.equal(first.people[0].kind, "self");
    assert.equal(first.migrated, 2);
    const meds = rx("med-list", { personId: first.people[0].id }).result.medications;
    assert.deepEqual(meds.map((m) => m.name).sort(), ["Lisinopril", "Metformin"]);
    assert.equal(hc("medications-list").result.medications.length, 0);
    assert.equal(hc("people-list").result.migrated, 0);           // second call moves nothing
    assert.equal(hc("people-list").result.people.length, 1);
  });

  it("deleting a person removes what was recorded for them; Me cannot be removed", () => {
    const me = hc("people-add", { kind: "self" }).result.person;
    assert.equal(hc("people-delete", { id: me.id }).ok, false);
    const kid = hc("people-add", { kind: "dependent", name: "Ada" }).result.person;
    hc("allergies-add", { patientId: kid.id, allergen: "Peanuts", kind: "food" });
    rx("med-add", { name: "Amoxicillin", personId: kid.id });
    const d = hc("people-delete", { id: kid.id });
    assert.equal(d.ok, true);
    assert.equal(d.result.removed.allergies, 1);
    assert.equal(d.result.removed.medications, 1);
    assert.equal(rx("med-list").result.medications.length, 0);
  });
});

describe("order check names the patient and flags children", () => {
  it("flags a medicine order for a child and returns who it was checked for", () => {
    const kid = hc("people-add", { kind: "dependent", name: "Ada Reyes", dob: "2018-05-14" }).result.person;
    const r = hc("cds-order-check", { patientId: kid.id, orderKind: "medication", orderName: "Ibuprofen 400 mg" }).result;
    assert.equal(r.patient.name, "Ada Reyes");
    assert.ok(r.alerts.some((a) => a.code === "PEDIATRIC"));
    assert.ok(Array.isArray(r.coverage) && r.coverage.length > 3);
  });
  it("does not flag an adult, and labs are never pediatric-flagged", () => {
    const adult = hc("people-add", { kind: "dependent", name: "Sam Adult", dob: "1980-01-01" }).result.person;
    assert.equal(hc("cds-order-check", { patientId: adult.id, orderKind: "medication", orderName: "Ibuprofen" }).result.alerts.some((a) => a.code === "PEDIATRIC"), false);
    const kid = hc("people-add", { kind: "dependent", name: "Ada", dob: "2018-05-14" }).result.person;
    assert.equal(hc("cds-order-check", { patientId: kid.id, orderKind: "lab", orderName: "CBC" }).result.alerts.length, 0);
  });
});
