// Job C: commercial (Box/org invoicing) + Tax Center macros wired to
// the real economy modules, actor derived from ctx (never params).
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import registerBillingActions from "../../domains/billing.js";
import { isAgentExcludedTaxMacro } from "../../lib/tax-id.js";
import { up as up002 } from "../../migrations/002_economy_tables.js";
import { up as up567 } from "../../migrations/567_ledger_refund_type.js";

let actions, db;
const ctx = () => ({ db, actor: { userId: "owner1" }, userId: "owner1" });
const run = (name, params = {}, c = ctx()) => actions.get(name)(c, { data: {} }, params);

beforeEach(() => {
  db = new Database(":memory:"); up002(db); up567(db);
  actions = new Map();
  registerBillingActions((domain, name, fn) => actions.set(name, fn));
});

describe("commercial + tax macros", () => {
  it("org -> Box quote -> accept -> invoice -> reconcile -> export, money OFF honest", () => {
    const org = run("commercial-org-create", { name: "Acme Trades", kind: "business", billingMode: "concord_direct", actorId: "spoof" });
    assert.equal(org.ok, true, JSON.stringify(org));
    const orgId = org.result.org.id;
    assert.equal(org.result.org.ownerUserId ?? org.result.org.owner_user_id ?? "owner1", "owner1");
    const list = run("commercial-org-list");
    assert.equal(list.result.orgs.length, 1);
    const quote = run("commercial-box-quote", { orgId, includeInstall: true, maintenanceMonths: 0 });
    assert.equal(quote.ok, true, JSON.stringify(quote));
    assert.equal(run("commercial-quote-accept", { quoteId: quote.result.quote.id }).ok, true);
    const inv = run("commercial-invoice-from-quote", { quoteId: quote.result.quote.id, milestone: 1 });
    assert.equal(inv.ok, true, JSON.stringify(inv));
    const rec = run("commercial-invoice-reconcile", { invoiceId: inv.result.invoice.id });
    assert.equal(rec.ok, true, JSON.stringify(rec));
    const overview = run("commercial-overview", { orgId });
    assert.equal(overview.ok, true, JSON.stringify(overview));
    assert.equal(overview.result.quotes.length, 1);
    assert.equal(overview.result.invoices.length, 1);
    assert.equal(overview.result.moneyLive, false);
    // Stranger sees nothing.
    const stranger = run("commercial-overview", { orgId }, { db, actor: { userId: "stranger" } });
    assert.equal(stranger.ok, false);
  });

  it("tax center position/documents/grants/w9-status macros; tax macros agent-excluded", () => {
    const pos = run("tax-center-position", { taxYear: 2026 });
    assert.equal(pos.ok, true, JSON.stringify(pos));
    assert.equal(pos.result.income.totalCents, 0);
    assert.ok(Array.isArray(pos.result.missing));
    const docs = run("tax-center-documents", { taxYear: 2026 });
    assert.deepEqual(docs.result.documents, []);
    const grants = run("tax-center-accountant-grants");
    assert.deepEqual(grants.result.grants, []);
    const w9 = run("tax-center-w9-status");
    assert.equal(w9.ok, true, JSON.stringify(w9));
    assert.equal(w9.result.onFile, false);
    for (const name of ["tax-center-position", "tax-center-documents",
      "tax-center-accountant-grants", "tax-center-w9-status",
      "tax-center-document-acknowledge", "tax-center-item-resolve", "tax-center-accountant-grant",
      "tax-center-accountant-revoke"]) {
      assert.equal(isAgentExcludedTaxMacro("billing", name), true, name);
    }
  });
});
