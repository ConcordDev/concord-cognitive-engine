// Audit 1 D4: snapshot scrub must cover accountingLens and every
// taxId-bearing key, serialize AND hydrate round-trip. Legacy plaintext
// tax IDs must never survive into a snapshot or back into STATE.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { serializeLensState, hydrateLensState } from "../../lib/lens-state-persistence.js";

const PLAINTEXTS = ["123-45-6789", "98-7654321", "111223333"];
function stateWithLegacyTaxIds() {
  return {
    accountingLens: {
      vendors: new Map([["user_a", [
        { id: "v1", name: "Jane", taxId: "123-45-6789", taxIdMasked: "***-**-6789", taxIdOnFile: true },
        { id: "v2", name: "Corp", ein: "98-7654321", taxpayerId: "111223333" },
      ]]]),
      customers: new Map([["user_a", [{ id: "c1", name: "Cust", ssn: "123-45-6789", tin: "98-7654321", tax_id: "111223333" }]]]),
    },
    // Another lens carrying a tax-bearing key (not in any scrub set).
    hrLens: { employees: [{ id: "e1", name: "Emp", taxID: "123-45-6789", payeeTin: "98-7654321" }] },
  };
}

describe("D4 snapshot tax scrub round-trip", () => {
  it("serialize: no plaintext tax ID anywhere; masked fields survive", () => {
    const snap = serializeLensState(stateWithLegacyTaxIds());
    const json = JSON.stringify(snap);
    for (const p of PLAINTEXTS) assert.equal(json.includes(p), false, `plaintext ${p} in snapshot`);
    assert.ok(json.includes("***-**-6789"), "masked tax id should survive");
    assert.ok(json.includes("Jane"));
  });
  it("hydrate: crafted snapshot cannot restore plaintext tax IDs", () => {
    const crafted = {
      accountingLens: {
        vendors: { __type: "Map", entries: [["user_a", [{ id: "v1", name: "Jane", taxId: "123-45-6789", ein: "98-7654321" }]]] },
      },
      hrLens: { employees: [{ id: "e1", ssn: "123-45-6789", taxIdMasked: "***-**-6789" }] },
    };
    const STATE = {};
    hydrateLensState(STATE, crafted);
    const json = JSON.stringify(STATE, (k, v) => (v instanceof Map ? [...v.entries()] : v));
    for (const p of PLAINTEXTS) assert.equal(json.includes(p), false, `plaintext ${p} hydrated`);
    assert.ok(json.includes("Jane"));
  });
  it("Audit 2 E2: case/separator-variant tax keys scrubbed serialize + hydrate; masked kept", () => {
    const variants = {
      TaxId: "123-45-6789", "tax-id": "98-7654321", TAX_ID: "111223333",
      SSN: "123-45-6789", Ein: "98-7654321", "payee-tin": "111223333",
      Taxpayer_Id: "123-45-6789", taxIdMasked: "***-**-6789", name: "Jane",
    };
    const state = {
      accountingLens: {
        vendors: new Map([["user_a", [{ id: "v1", ...variants }]], ["tax-id", "98-7654321"]]),
        TaxId: "123-45-6789", // top-level field variant
      },
      hrLens: { employees: [{ id: "e1", "tax-id": "98-7654321", taxIdOnFile: true }] },
    };
    const snap = serializeLensState(state);
    const json = JSON.stringify(snap);
    for (const p of PLAINTEXTS) assert.equal(json.includes(p), false, `variant plaintext ${p} in snapshot`);
    assert.ok(json.includes("***-**-6789"), "masked survives variant scrub");
    assert.ok(json.includes("Jane"));

    const crafted = {
      accountingLens: {
        vendors: { __type: "Map", entries: [["user_a", [{ id: "v1", ...variants }]]] },
        "tax-id": "98-7654321",
      },
      hrLens: { employees: [{ id: "e1", TaxId: "123-45-6789", taxIdMasked: "***-**-6789" }] },
    };
    const STATE = {};
    hydrateLensState(STATE, crafted);
    const hjson = JSON.stringify(STATE, (k, v) => (v instanceof Map ? [...v.entries()] : v));
    for (const p of PLAINTEXTS) assert.equal(hjson.includes(p), false, `variant plaintext ${p} hydrated`);
    assert.ok(hjson.includes("***-**-6789"));
    assert.ok(hjson.includes("Jane"));
  });
  it("round-trip serialize->hydrate keeps non-tax data", () => {
    const snap = serializeLensState(stateWithLegacyTaxIds());
    const STATE = {};
    hydrateLensState(STATE, JSON.parse(JSON.stringify(snap)));
    const vendors = STATE.accountingLens.vendors.get("user_a");
    assert.equal(vendors[0].name, "Jane");
    assert.equal(vendors[0].taxIdMasked, "***-**-6789");
    assert.equal(vendors[0].taxId, undefined);
  });
});
