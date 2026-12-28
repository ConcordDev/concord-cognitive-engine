// Job C residuals: tax-ID grouped-9 / ZIP+4 / split-digit edges and the
// maintenance scheduler period rollover. Money OFF; in-memory DB only.
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import {
  containsTaxIdValue, scrubTaxIdValue, scrubTaxIdDeep,
  createOrgAccount, createQuote, acceptQuote, createInvoiceFromQuote,
  recordInvoicePayment, createMaintenanceAgreement, rolloverMaintenanceMonth,
  runMaintenanceRolloverCycle,
} from "../../economy/commercial-invoicing.js";

describe("tax-ID edges", () => {
  it("ZIP+4 in explicit postal context is an address, not a tax ID", () => {
    for (const s of [
      "ZIP 12601-1234",
      "Poughkeepsie, NY 12601-1234",
      "postal code: 12601-1234",
      "12601-1234 (ZIP+4)",
    ]) {
      assert.equal(containsTaxIdValue(s), false, s);
      assert.equal(scrubTaxIdValue(s), s, s);
    }
  });
  it("bare grouped-9 and bare 5-4 still refuse as ambiguous", () => {
    for (const s of ["12601-1234", "123 45 6789", "1 2 3 4 5 6 7 8 9", "12-3456789"]) {
      assert.equal(containsTaxIdValue(s), true, s);
    }
    // A ZIP label does not launder a canonical SSN beside it.
    assert.equal(containsTaxIdValue("ZIP 12601-1234, SSN 123-45-6789"), true);
    assert.equal(scrubTaxIdValue("ZIP 12601-1234, SSN 123-45-6789"),
      "ZIP 12601-1234, SSN [redacted_tax_id]");
  });
  it("letter-split digit groups summing to 9 flag", () => {
    for (const s of ["123a45b6789", "12x3456789", "1a2b3c4d5e6f7g8h9"]) {
      assert.equal(containsTaxIdValue(s), true, s);
    }
    for (const s of ["INV2027001234", "abc123def456", "cert-2027-001"]) {
      assert.equal(containsTaxIdValue(s), false, s);
    }
  });
  it("split across adjacent fields flags and scrubs; ZIP fields pass", () => {
    assert.equal(containsTaxIdValue({ a: "123", b: "45", c: "6789" }), true);
    assert.equal(containsTaxIdValue(["12", "3456789"]), true);
    assert.deepEqual(scrubTaxIdDeep({ a: "123", b: "45", c: "6789", note: "hi" }),
      { a: "[redacted_tax_id]", b: "[redacted_tax_id]", c: "[redacted_tax_id]", note: "hi" });
    assert.equal(containsTaxIdValue({ zip: "12601", plus4: "1234" }), false);
    assert.equal(containsTaxIdValue({ year: "2027", month: "01", day: "10" }), false);
    assert.equal(containsTaxIdValue({ price: 123, qty: 45, sku: 6789 }), false);
  });
});

describe("maintenance scheduler period rollover", () => {
  let db, orgId, agreementId;
  const actorId = "owner1";
  beforeEach(() => {
    db = new Database(":memory:");
    const org = createOrgAccount(db, { ownerUserId: actorId, name: "Acme", kind: "business", billingMode: "concord_direct" });
    assert.equal(org.ok, true, JSON.stringify(org));
    orgId = org.org.id;
    const quote = createQuote(db, { orgId, actorId, lines: [
      { kind: "service", description: "Maintenance service agreement x3 month(s)", amountCents: 60000, months: 3 }] });
    assert.equal(quote.ok, true, JSON.stringify(quote));
    const quoteId = quote.quote.id;
    assert.equal(acceptQuote(db, { quoteId, actorId }).ok, true);
    // Pay every milestone with the explicit test-fixture shape (money OFF).
    for (let m = 1; m <= 2; m++) {
      const inv = createInvoiceFromQuote(db, { quoteId, actorId, milestone: m });
      if (!inv.ok) break;
      const pay = recordInvoicePayment(db, {
        invoiceId: inv.invoice.id, actorId, amountCents: inv.invoice.totalCents,
        method: "stripe_test_fixture", externalRef: `pi_test_sched_${m}`, testFixture: true,
      });
      assert.equal(pay.ok, true, JSON.stringify(pay));
    }
    const agr = createMaintenanceAgreement(db, {
      orgId, actorId, quoteId, startPeriod: "2026-01", now: "2026-01-15T00:00:00Z",
    });
    assert.equal(agr.ok, true, JSON.stringify(agr));
    agreementId = agr.agreement.id;
  });

  it("rolls elapsed periods sequentially, idempotently, inside term and paid scope", () => {
    const first = runMaintenanceRolloverCycle(db, { now: "2026-03-10T00:00:00Z" });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.rolled, 2, JSON.stringify(first)); // Jan -> Feb -> Mar
    const again = runMaintenanceRolloverCycle(db, { now: "2026-03-20T00:00:00Z" });
    assert.equal(again.rolled, 0, "same period never rolls twice");
    const row = db.prepare("SELECT * FROM commercial_service_agreements WHERE id = ?").get(agreementId);
    assert.equal(row.current_period, "2026-03");
    assert.ok(row.available_minutes <= row.bank_cap_minutes, "bank cap holds");
  });

  it("never rolls past the term end or into a future period", () => {
    const out = runMaintenanceRolloverCycle(db, { now: "2027-06-01T00:00:00Z" });
    assert.equal(out.ok, true, JSON.stringify(out));
    const row = db.prepare("SELECT * FROM commercial_service_agreements WHERE id = ?").get(agreementId);
    assert.ok(row.current_period <= row.end_period, `${row.current_period} <= ${row.end_period}`);
    // Manual rollover still bound the same way.
    const manual = rolloverMaintenanceMonth(db, {
      agreementId, actorId, periodLabel: "2027-07", now: "2027-06-01T00:00:00Z",
    });
    assert.equal(manual.ok, false);
  });
});
