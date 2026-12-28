// Audit 1 D10: tax frontend panels + FIRE dead end.
// - Edit-save with blank taxId must not wipe the stored mask/on-file.
// - Panels typecheck shape: no reads of removed taxId field.
// - FIRE UI collects transient payeeTins and passes them through.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import registerAccountingActions from "../../domains/accounting.js";

const ACTIONS = new Map();
const call = (name, ctx, params = {}) => ACTIONS.get(`accounting.${name}`)(ctx, { id: null, data: {}, meta: {} }, params);
before(() => registerAccountingActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn)));
const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (p) => fs.readFileSync(path.join(repo, p), "utf8");

describe("D10 tax panels / FIRE", () => {
  it("vendor/customer edit with blank taxId keeps mask + on-file", () => {
    call("coa-list", ctxA);
    const v = call("vendors-create", ctxA, { name: "Jane", is1099: true, taxId: "123-45-6789" }).result.vendor;
    const v2 = call("vendors-update", ctxA, { id: v.id, name: "Jane Co", taxId: "" }).result.vendor;
    assert.equal(v2.taxIdMasked, "***-**-6789");
    assert.equal(v2.taxIdOnFile, true);
    const c = call("customers-create", ctxA, { name: "Cust", taxId: "98-7654321" }).result.customer;
    const c2 = call("customers-update", ctxA, { id: c.id, name: "Cust Co", taxId: "" }).result.customer;
    assert.equal(c2.taxIdMasked, "**-***4321");
    assert.equal(c2.taxIdOnFile, true);
    // Explicit clear still works via taxIdClear.
    const v3 = call("vendors-update", ctxA, { id: v.id, taxIdClear: true }).result.vendor;
    assert.equal(v3.taxIdMasked, "");
    assert.equal(v3.taxIdOnFile, false);
  });
  it("panels do not read removed taxId field; edit drafts omit blank taxId", () => {
    const customers = read("concord-frontend/components/accounting/CustomersPanel.tsx");
    const vendors = read("concord-frontend/components/accounting/VendorsPanel.tsx");
    assert.equal(/taxId:\s*v\.taxId/.test(vendors), false);
    assert.equal(/taxIdMasked\?:\s*string\s*\}/.test(customers) && /editDraft\.taxId/.test(customers), false,
      "EditDraft type and draft state must agree on taxId");
    assert.ok(/taxId/.test(customers) && /leave blank/i.test(customers), "blank-keeps-existing hint");
    assert.ok(/leave blank/i.test(vendors), "blank-keeps-existing hint");
  });
  it("FIRE UI collects transient payee TINs and passes payeeTins", () => {
    const adv = read("concord-frontend/components/accounting/AdvancedAccountingPanel.tsx");
    assert.ok(adv.includes("payeeTins"), "generate must pass payeeTins");
    assert.ok(adv.includes("summary-1099"), "UI loads reportable payees to collect TINs for");
    assert.ok(/not stored|never stored/i.test(adv), "transient-only copy");
  });
});
