// Home step 1 (dossier issues 4, 21): Home never stores account/policy/blood-type/
// medication fields for people, and old records that carry them read back clean.
import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "./depth/_harness.js";
import { findForbiddenKeys, stripForbiddenKeys } from "../lib/domain-logic.js";

test("household refuses sensitive keys on create and update; old records read clean", async () => {
  const { runMacro, STATE } = await load();
  const ctx = { actor: { userId: "home-s1", role: "member" }, userId: "home-s1", macro: { run: async (_d, name) => (name === "bridge.lensScope" ? { ok: true, allowed: true } : { ok: false }) } };

  for (const [type, data] of [
    ["EmergencyContact", { name: "Dr A", accountNumber: "123" }],
    ["EmergencyContact", { name: "Ins", policyNumber: "P-9" }],
    ["FamilyMember", { name: "Kid", bloodType: "O+" }],
    ["FamilyMember", { name: "Kid", medications: ["x"] }],
  ]) {
    const r = await runMacro("lens", "create", { domain: "household", type, title: data.name, data }, ctx);
    assert.equal(r.ok, false, `${type} ${Object.keys(data)} must be refused`);
    assert.equal(r.error, "validation_failed");
  }

  const ok = await runMacro("lens", "create", { domain: "household", type: "EmergencyContact", title: "Poison line", data: { name: "Poison line", phone: "555", notes: "Fridge door" } }, ctx);
  assert.equal(ok.ok, true);
  const upd = await runMacro("lens", "update", { id: ok.artifact.id, data: { bloodType: "A+" } }, ctx);
  assert.equal(upd.ok, false);

  // pets keep their own medications (vet reminders)
  const pet = await runMacro("lens", "create", { domain: "household", type: "Pet", title: "Rex", data: { name: "Rex", medications: ["flea tablet"] } }, ctx);
  assert.equal(pet.ok, true);

  // an old record already holding the keys is presented without them
  STATE.lensArtifacts.set("old-fam", { id: "old-fam", domain: "household", type: "FamilyMember", ownerId: "home-s1", title: "Old", data: { name: "Old", bloodType: "B+", medications: ["m"], role: "Parent" }, meta: { visibility: "private" }, version: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  const got = await runMacro("lens", "get", { id: "old-fam", domain: "household" }, ctx);
  assert.equal(got.ok, true);
  assert.equal(got.artifact.data.bloodType, undefined);
  assert.equal(got.artifact.data.medications, undefined);
  assert.equal(got.artifact.data.role, "Parent");
});

test("helpers", () => {
  assert.deepEqual(findForbiddenKeys("household", "EmergencyContact", { accountNumber: 1, phone: 2 }), ["accountNumber"]);
  assert.deepEqual(findForbiddenKeys("household", "Pet", { medications: [] }), []);
  assert.deepEqual(findForbiddenKeys("music", "x", { accountNumber: 1 }), []);
  assert.deepEqual(stripForbiddenKeys("household", "FamilyMember", { name: "a", bloodType: "O" }), { name: "a" });
});
