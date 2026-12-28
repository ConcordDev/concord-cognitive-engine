// tests/economy/tax-id-isolation.test.js
// Phase 1 slice 10 (BLOCKER before real tax IDs): tax IDs are never
// stored or returned in plaintext. Create/update mask immediately
// (last-4 only + on-file flag), list/summary return masked, snapshot
// secret-field scrub covers taxId/ssn/tin, FIRE generation takes payee
// TINs transiently per filing and refuses without them.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAccountingActions from "../../domains/accounting.js";
import { MONEY_SNAPSHOT_SECRET_FIELDS, SNAPSHOT_SECRET_FIELDS } from "../../lib/lens-state-persistence.js";
import { maskTaxId, AGENT_EXCLUDED_TAX_MACROS } from "../../lib/tax-id.js";

const ACTIONS = new Map();
const call = (name, ctx, params = {}) => ACTIONS.get(`accounting.${name}`)(ctx, { id: null, data: {}, meta: {} }, params);
before(() => registerAccountingActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn)));
const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});

describe("tax ID isolation (slice 10)", () => {
  it("mask helper + snapshot scrub fields + agent exclusion list", () => {
    assert.equal(maskTaxId("123-45-6789"), "***-**-6789");
    assert.equal(maskTaxId("12-3456789"), "**-***6789");
    assert.equal(maskTaxId(""), "");
    for (const f of ["taxId", "ssn", "tin"]) {
      assert.ok(SNAPSHOT_SECRET_FIELDS.has(f) || MONEY_SNAPSHOT_SECRET_FIELDS.includes(f), f);
    }
    assert.ok(AGENT_EXCLUDED_TAX_MACROS.includes("accounting.efile-1099-fire"));
    assert.ok(AGENT_EXCLUDED_TAX_MACROS.includes("accounting.summary-1099"));
  });

  it("vendor/customer taxId masked at rest and on read", () => {
    call("coa-list", ctxA);
    const v = call("vendors-create", ctxA, { name: "Jane", is1099: true, taxId: "123-45-6789" }).result.vendor;
    assert.equal(v.taxId, undefined);
    assert.equal(v.taxIdMasked, "***-**-6789");
    assert.equal(v.taxIdOnFile, true);
    const listed = call("vendors-list", ctxA).result.vendors[0];
    assert.equal(JSON.stringify(listed).includes("123-45-6789"), false);
    assert.equal(listed.taxIdMasked, "***-**-6789");
    const c = call("customers-create", ctxA, { name: "Cust", taxId: "98-7654321" }).result.customer;
    assert.equal(c.taxId, undefined);
    assert.equal(c.taxIdMasked, "**-***4321");
    // update with new taxId re-masks; update without keeps masked
    const v2 = call("vendors-update", ctxA, { id: v.id, taxId: "111-22-3333" }).result.vendor;
    assert.equal(v2.taxIdMasked, "***-**-3333");
    const v3 = call("vendors-update", ctxA, { id: v.id, phone: "555" }).result.vendor;
    assert.equal(v3.taxIdMasked, "***-**-3333");
  });

  it("summary-1099 masked; FIRE refuses without transient payee TIN, works with it, stores nothing", () => {
    call("coa-list", ctxA);
    const v = call("vendors-create", ctxA, { name: "Contractor", is1099: true, taxId: "12-3456789" }).result.vendor;
    const exp = call("coa-list", ctxA).result.accounts.find((a) => a.code === "6000");
    const year = new Date().getUTCFullYear() - 1;
    const bill = call("bills-create", ctxA, { vendorId: v.id, total: 2500, expenseAccountId: exp.id, issuedAt: `${year}-06-01`, dueAt: `${year}-06-01` }).result.bill;
    call("bills-pay", ctxA, { id: bill.id, paidAt: `${year}-06-01` });
    const sum = call("summary-1099", ctxA, { year });
    assert.equal(JSON.stringify(sum).includes("12-3456789"), false);
    assert.equal(sum.result.vendors[0].taxIdMasked, "**-***6789");
    const refused = call("efile-1099-fire", ctxA, { year, payer: { name: "My LLC", tin: "98-7654321" } });
    assert.equal(refused.ok, false);
    assert.match(refused.error, /tax_id_required/);
    const ok = call("efile-1099-fire", ctxA, { year, payer: { name: "My LLC", tin: "98-7654321" }, payeeTins: { [v.id]: "12-3456789" } });
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.ok(ok.result.fireFile.includes("123456789"));
    const listed = call("vendors-list", ctxA).result.vendors[0];
    assert.equal(JSON.stringify(listed).includes("123456789"), false);
  });
});
