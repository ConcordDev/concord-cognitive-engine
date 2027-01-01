// Blocker 2: one household store. People live in healthcare.js; Pharmacy meds
// and refills carry the same personId.
import { describe, it, before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import registerHc from "../domains/healthcare.js";
import registerRx from "../domains/pharmacy.js";
// A fixed day, so dates earlier "this year" or "this month" are always in the past.
mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-08-20T12:00:00Z") });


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

describe("summary export round trip (FHIR)", () => {
  const rxA = (n, p = {}, ctx = u1) => A.get(`pharmacy.${n}`)(ctx, {}, p);
  it("export then import into another account gives the same person, allergy, vaccine and medicine", () => {
    const kid = hc("people-add", { kind: "dependent", name: "Ada Reyes", dob: "2018-05-14", sex: "F" }).result.person;
    hc("allergies-add", { patientId: kid.id, allergen: "Peanuts", kind: "food", severity: "severe", reaction: "Hives" });
    hc("immunizations-add", { patientId: kid.id, vaccine: "MMR", cvx: "03", administeredAt: "2019-06-01", lotNumber: "L123" });
    rxA("med-add", { name: "Amoxicillin", strength: "250 mg", personId: kid.id });
    const out = hc("fhir-export", { patientId: kid.id }).result;
    const types = out.bundle.entry.map((e) => e.resource.resourceType).sort();
    assert.deepEqual(types, ["AllergyIntolerance", "Immunization", "MedicationStatement", "Patient"]);

    const json = JSON.parse(JSON.stringify(out.bundle)); // what a file on disk would hold
    const back = hc("fhir-import", { bundle: json }, u2);
    assert.equal(back.ok, true);
    assert.deepEqual(back.result.imported, { allergies: 1, immunizations: 1, medications: 1, skipped: 0 });
    const p2 = back.result.person;
    assert.equal(p2.displayName, "Ada Reyes");
    assert.equal(p2.dob, "2018-05-14");
    assert.equal(p2.sex, "F");
    const al = hc("allergies-list", { patientId: p2.id }, u2).result.allergies[0];
    assert.equal(al.allergen, "Peanuts"); assert.equal(al.kind, "food"); assert.equal(al.severity, "severe"); assert.equal(al.reaction, "Hives");
    const im = hc("immunizations-list", { patientId: p2.id }, u2).result.immunizations[0];
    assert.equal(im.vaccine, "MMR"); assert.equal(im.cvx, "03"); assert.equal(im.administeredAt, "2019-06-01"); assert.equal(im.lotNumber, "L123");
    const med = rxA("med-list", { personId: p2.id }, u2).result.medications[0];
    assert.equal(med.name, "Amoxicillin"); assert.equal(med.strength, "250 mg");
    // account 1 still has exactly its one person
    assert.equal(hc("people-list").result.count, 1);
  });
  it("rejects things that are not a usable bundle", () => {
    assert.equal(hc("fhir-import", { bundle: { resourceType: "Patient" } }).ok, false);
    assert.equal(hc("fhir-import", { bundle: { resourceType: "Bundle", entry: [] } }).ok, false);
    assert.equal(hc("fhir-import", { bundle: { resourceType: "Bundle", entry: [{ resource: { resourceType: "Patient" } }] } }).ok, false);
  });
  it("counts what it can't read instead of hiding it", () => {
    const b = { resourceType: "Bundle", entry: [{ resource: { resourceType: "Patient", name: [{ given: ["Rex"] }], extension: [{ url: "urn:concord:kind", valueString: "pet" }, { url: "urn:concord:species", valueString: "dog" }] } }, { resource: { resourceType: "Observation" } }] };
    const r = hc("fhir-import", { bundle: b }).result;
    assert.equal(r.imported.skipped, 1);
    assert.equal(r.person.kind, "pet"); assert.equal(r.person.species, "dog");
  });
});

describe("vaccines due (CDC routine schedule)", () => {
  const born = (yearsAgo, extraMonths = 0) => {
    const d = new Date(); d.setUTCFullYear(d.getUTCFullYear() - yearsAgo); d.setUTCMonth(d.getUTCMonth() - extraMonths); d.setUTCDate(15);
    return d.toISOString().slice(0, 10);
  };
  const person = (dob) => hc("people-add", { kind: "dependent", name: "Kid", dob }).result.person;
  const due = (p) => hc("vaccines-due", { patientId: p.id }).result;
  const ids = (r, s) => r.items.filter((i) => i.status === s).map((i) => i.id).sort();

  it("carries its source and year, and a caveat", () => {
    const r = due(person(born(0, 1)));
    assert.match(r.source, /cdc\.gov/); assert.equal(r.scheduleYear, 2025); assert.ok(r.caveat.length > 40);
  });
  it("age 0 (newborn): hepatitis B is due, nothing from the 12-month series yet", () => {
    const r = due(person(born(0)));
    assert.ok(ids(r, "due").includes("hepb"));
    assert.ok(!ids(r, "due").includes("mmr"));
  });
  it("age 4: MMR, DTaP, polio due when nothing is recorded; recorded doses reduce the count", () => {
    const p = person(born(4, 2));
    const r = due(p);
    for (const id of ["dtap", "mmr", "var", "ipv"]) assert.ok(ids(r, "due").includes(id), id);
    assert.ok(!ids(r, "due").includes("tdap")); // teen vaccine not yet
    hc("immunizations-add", { patientId: p.id, vaccine: "MMR", administeredAt: "2020-01-01" });
    hc("immunizations-add", { patientId: p.id, vaccine: "MMR", administeredAt: "2024-01-01" });
    assert.ok(!ids(due(p), "due").includes("mmr"));
    assert.ok(ids(due(p), "complete").includes("mmr"));
  });
  it("age 8: no teen vaccines yet; HPV/Tdap show as coming up within six months only", () => {
    const r = due(person(born(8)));
    assert.ok(!ids(r, "due").includes("hpv") && !ids(r, "due").includes("tdap"));
    assert.ok(!r.items.some((i) => i.id === "hpv"));
  });
  it("age 12: Tdap, HPV and meningococcal ACWY are due", () => {
    const r = due(person(born(12, 2)));
    for (const id of ["tdap", "hpv", "menacwy"]) assert.ok(ids(r, "due").includes(id), id);
  });
  it("adults: Td/Tdap due with no record or an old one, and not after a recent one", () => {
    const p = person(born(35));
    assert.ok(ids(due(p), "due").includes("tdtdap"));
    hc("immunizations-add", { patientId: p.id, vaccine: "Tdap", administeredAt: new Date().toISOString().slice(0, 10) });
    assert.ok(!ids(due(p), "due").includes("tdtdap"));
  });
  it("needs a date of birth, and is not a human schedule for a pet", () => {
    assert.equal(due(person("")).reason, "needs_dob");
    const pet = hc("people-add", { kind: "pet", name: "Rex", species: "dog" }).result.person;
    assert.equal(due(pet).reason, "pet");
  });
  it("edit and delete a vaccine record; account B can't", () => {
    const p = person(born(4));
    const im = hc("immunizations-add", { patientId: p.id, vaccine: "MMR", administeredAt: "2024-01-01" }).result.immunization;
    assert.equal(hc("immunizations-update", { id: im.id, administeredAt: "2024-02-02" }).result.immunization.administeredAt, "2024-02-02");
    assert.equal(hc("immunizations-update", { id: im.id, administeredAt: "2999-01-01" }).ok, false);
    assert.equal(hc("immunizations-update", { id: im.id, vaccine: "x" }, u2).ok, false);
    assert.equal(hc("immunizations-delete", { id: im.id }, u2).ok, false);
    assert.equal(hc("immunizations-delete", { id: im.id }).ok, true);
    assert.equal(hc("immunizations-list", { patientId: p.id }).result.immunizations.length, 0);
  });
});

describe("refill roles", () => {
  it("a refill can be approved, denied (with a note) or cancelled", () => {
    const kid = hc("people-add", { kind: "dependent", name: "Ada" }).result.person;
    const med = rx("med-add", { name: "Amoxicillin", personId: kid.id }).result.medication;
    const r1 = rx("refill-request", { medId: med.id }).result.refill;
    assert.equal(rx("refill-update", { id: r1.id, status: "processing" }).result.refill.status, "processing");
    const r2 = rx("refill-request", { medId: med.id }).result.refill;
    const d = rx("refill-update", { id: r2.id, status: "denied", responseNote: "Needs a visit first" }).result.refill;
    assert.equal(d.status, "denied"); assert.equal(d.responseNote, "Needs a visit first");
    const r3 = rx("refill-request", { medId: med.id }).result.refill;
    assert.equal(rx("refill-update", { id: r3.id, status: "cancelled" }).result.refill.status, "cancelled");
  });
});

describe("clinic day and signing an AI-drafted note", () => {
  const patient = () => hc("patients-create", { firstName: "Pat", lastName: "Lee", dob: "1980-01-01" }).result.patient;
  it("a visit goes booked → checked in → seen, a booked one can be a no-show, and a finished one can't be checked in again", () => {
    const p = patient();
    const a = hc("appointment-add", { title: "Visit", personId: p.id, provider: "Dr Moss", date: "2027-03-01", time: "09:00" }).result.appointment;
    assert.equal(hc("appointment-check-in", { id: a.id }).result.appointment.status, "checked_in");
    assert.equal(hc("appointment-check-in", { id: a.id }).ok, false); // already checked in
    assert.equal(hc("appointment-update", { id: a.id, status: "done" }).result.appointment.status, "done");
    const b = hc("appointment-add", { title: "Visit 2", personId: p.id, provider: "Dr Moss", date: "2027-03-01", time: "10:00" }).result.appointment;
    assert.equal(hc("appointment-update", { id: b.id, status: "no_show" }).result.appointment.status, "no_show");
    assert.equal(hc("appointment-check-in", { id: b.id }).ok, false);
    assert.equal(hc("appointment-check-in", { id: a.id }, u2).ok, false); // not account 2's
  });
  it("the day view returns only that day, by provider", () => {
    const p = patient();
    hc("appointment-add", { title: "A", personId: p.id, provider: "Dr Moss", date: "2027-03-01", time: "09:00" });
    hc("appointment-add", { title: "B", personId: p.id, provider: "Dr Kim", date: "2027-03-02", time: "09:00" });
    const day = hc("appointment-list", { date: "2027-03-01" }).result.appointments;
    assert.equal(day.length, 1); assert.equal(day[0].provider, "Dr Moss");
  });
  it("a note the AI scribe drafted can't be signed until it is confirmed as reviewed", () => {
    const p = patient();
    const enc = hc("encounters-create", { patientId: p.id, encounterType: "office_visit", chiefComplaint: "cough" }).result.encounter;
    hc("encounters-save-soap", { id: enc.id, assessment: "Viral URI", plan: "Fluids", aiDraft: true });
    const blocked = hc("encounters-sign", { id: enc.id });
    assert.equal(blocked.ok, false); assert.equal(blocked.error, "review_required");
    assert.equal(hc("encounters-sign", { id: enc.id, reviewed: true }).result.encounter.status, "signed");
  });
  it("a note written by hand signs without the review step", () => {
    const p = patient();
    const enc = hc("encounters-create", { patientId: p.id, encounterType: "office_visit", chiefComplaint: "cough" }).result.encounter;
    hc("encounters-save-soap", { id: enc.id, assessment: "Viral URI", plan: "Fluids" });
    assert.equal(hc("encounters-sign", { id: enc.id }).ok, true);
  });

  it("the thirty-day history and streak belong to one person, not the whole household", () => {
    const me = hc("people-add", { kind: "self" }).result.person;
    const kid = hc("people-add", { kind: "dependent", name: "Ada", dob: "2018-05-14" }).result.person;
    const m1 = rx("med-add", { name: "Lisinopril", personId: me.id, quantity: 30 }).result.medication;
    const m2 = rx("med-add", { name: "Amoxicillin", personId: kid.id, quantity: 30 }).result.medication;
    rx("schedule-set", { medId: m1.id, times: ["08:00"] });
    rx("schedule-set", { medId: m2.id, times: ["08:00", "20:00"] });
    rx("dose-log", { medId: m1.id, status: "taken", scheduledTime: "08:00" });
    const today = (id) => rx("adherence-calendar", { personId: id, days: 30 }).result.cells.at(-1);
    assert.equal(today(me.id).scheduled, 1);
    assert.equal(today(me.id).taken, 1);
    assert.equal(today(me.id).status, "perfect");
    assert.equal(today(kid.id).scheduled, 2);
    assert.equal(today(kid.id).taken, 0);
    // a brand-new schedule has no history: earlier days are "none", never "missed"
    const cells = rx("adherence-calendar", { personId: me.id, days: 30 }).result.cells;
    assert.equal(cells[0].status, "none");
    assert.equal(cells.filter((c) => c.status === "missed").length, 0);
    assert.equal(rx("adherence-streak", { personId: me.id }).result.currentStreak, 1);
    assert.equal(rx("adherence-streak", { personId: kid.id }).result.currentStreak, 0);
  });
});
