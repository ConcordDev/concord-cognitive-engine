// Phase 3-3 pin: Tax Center + document lifecycle + accountant access.
// Year-round position/missing/deadlines; document generate->deliver->
// ack->correct traceable to ledger; reporting-responsibility map
// (Concord/Stripe/business/payee, counsel-pending labelled, no form
// issuance without established obligation); accountant read-only with
// expiry + access log; unresolved queue; W-9 necessity shape (no
// unnecessary collection, encrypted store via existing envelope,
// tax IDs isolated / no agent access).
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up002 } from "../../migrations/002_economy_tables.js";
import { up as up567 } from "../../migrations/567_ledger_refund_type.js";
import { up as up571 } from "../../migrations/571_tax_center.js";
import {
  REPORTING_RESPONSIBILITY_MAP, taxCenterPosition,
  generateTaxDocument, deliverTaxDocument, acknowledgeTaxDocument,
  correctTaxDocument, listTaxDocuments,
  grantAccountantAccess, revokeAccountantAccess, accountantView,
  accountantAccessLog, addUnresolvedItem, resolveUnresolvedItem,
  assessW9Necessity, collectTaxIdentity, taxIdentityStatus,
} from "../../economy/tax-center.js";

// The ledger rows below are written today.
const TAX_YEAR = new Date().getUTCFullYear();
let db, prevKey;
function ledgerRow(id, type, from, to, amount, net, ref, meta = {}) {
  db.prepare(`INSERT INTO economy_ledger
    (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
    VALUES (?,?,?,?,?,0,?,'complete',?,datetime('now'),?)`)
    .run(id, type, from, to, amount, net, JSON.stringify(meta), ref);
}
beforeEach(() => {
  prevKey = process.env.CONCORD_ENVELOPE_ENCRYPTION_KEY;
  db = new Database(":memory:");
  up002(db); up567(db); up571(db);
  ledgerRow("sale_credit", "MARKETPLACE_PURCHASE", null, "seller", 94, 94, "sale:1", { role: "credit" });
  ledgerRow("royalty1", "ROYALTY_PAYOUT", "__PLATFORM__", "seller", 10, 10, "roy:1", { role: "royalty" });
});
afterEach(() => {
  db.close();
  if (prevKey === undefined) delete process.env.CONCORD_ENVELOPE_ENCRYPTION_KEY;
  else process.env.CONCORD_ENVELOPE_ENCRYPTION_KEY = prevKey;
});

describe("phase3-3 tax center", () => {
  it("responsibility map: every form x arrangement labelled counsel-pending, parties named", () => {
    assert.ok(REPORTING_RESPONSIBILITY_MAP.length >= 8);
    for (const row of REPORTING_RESPONSIBILITY_MAP) {
      assert.equal(row.status, "counsel_pending");
      assert.ok(["concord", "stripe", "business", "payee", "undetermined"].includes(row.responsibleParty));
      assert.ok(row.form && row.arrangement);
    }
    const k = REPORTING_RESPONSIBILITY_MAP.find((r) => r.form === "1099-K" && r.arrangement === "marketplace_connect");
    assert.equal(k.responsibleParty, "stripe");
  });

  it("never issue a form merely from a record: obligation must be established", () => {
    const refused = generateTaxDocument(db, {
      ownerId: "seller", taxYear: TAX_YEAR, formType: "1099-NEC",
      ledgerTxIds: ["sale_credit", "royalty1"],
    });
    assert.equal(refused.ok, false);
    assert.equal(refused.error, "obligation_not_established");
    assert.equal(listTaxDocuments(db, "seller").length, 0);
  });

  it("document lifecycle generate->deliver->ack->correct, totals traceable to ledger", () => {
    const gen = generateTaxDocument(db, {
      ownerId: "seller", taxYear: TAX_YEAR, formType: "1099-NEC",
      ledgerTxIds: ["sale_credit", "royalty1"],
      obligation: { responsibleParty: "concord", arrangement: "concord_pays_creator", determinedBy: "counsel_memo_test", basis: "concord_pays_creator" },
    });
    assert.equal(gen.ok, true, JSON.stringify(gen));
    assert.equal(gen.document.totals.totalCents, 10400); // from ledger, not caller
    assert.deepEqual(gen.document.ledgerTxIds.sort(), ["royalty1", "sale_credit"]);
    assert.equal(gen.document.status, "generated");
    // Out-of-order transitions refuse.
    assert.equal(acknowledgeTaxDocument(db, { ownerId: "seller", documentId: gen.document.id }).ok, false);
    assert.equal(deliverTaxDocument(db, { ownerId: "seller", documentId: gen.document.id, channel: "secure_download" }).ok, true);
    assert.equal(acknowledgeTaxDocument(db, { ownerId: "seller", documentId: gen.document.id }).ok, true);
    // Correction creates a new traceable document; original preserved.
    const corr = correctTaxDocument(db, {
      ownerId: "seller", documentId: gen.document.id, reason: "royalty_reclassified",
      ledgerTxIds: ["sale_credit"],
      obligation: { responsibleParty: "concord", arrangement: "concord_pays_creator", determinedBy: "counsel_memo_test", basis: "concord_pays_creator" },
    });
    assert.equal(corr.ok, true, JSON.stringify(corr));
    assert.equal(corr.document.totals.totalCents, 9400);
    assert.equal(corr.document.correctsDocumentId, gen.document.id);
    const docs = listTaxDocuments(db, "seller");
    assert.equal(docs.length, 2);
    assert.equal(docs.find((d) => d.id === gen.document.id).status, "corrected");
    // Unknown ledger tx refuses (traceability).
    assert.equal(generateTaxDocument(db, {
      ownerId: "seller", taxYear: TAX_YEAR, formType: "1099-NEC", ledgerTxIds: ["nope"],
      obligation: { responsibleParty: "concord", arrangement: "concord_pays_creator", determinedBy: "counsel_memo_test", basis: "concord_pays_creator" },
    }).error, "ledger_tx_not_found");
    // Another owner's document is invisible/untouchable.
    assert.equal(deliverTaxDocument(db, { ownerId: "mallory", documentId: corr.document.id }).ok, false);
  });

  it("year-round position: income from ledger, missing records, deadlines, unresolved queue", () => {
    const pos = taxCenterPosition(db, "seller", { taxYear: TAX_YEAR });
    assert.equal(pos.ok, true);
    assert.equal(pos.income.totalCents, 10400);
    assert.ok(Array.isArray(pos.deadlines) && pos.deadlines.length >= 2);
    assert.ok(pos.deadlines.every((d) => /not_advice|counsel/.test(d.basis)));
    assert.ok(pos.missing.length >= 1);
    const item = addUnresolvedItem(db, { ownerId: "seller", taxYear: TAX_YEAR, kind: "missing_expense_receipt", details: { ref: "exp:1" } });
    assert.equal(item.ok, true);
    assert.equal(taxCenterPosition(db, "seller", { taxYear: TAX_YEAR }).unresolved.length, 1);
    assert.equal(resolveUnresolvedItem(db, { ownerId: "seller", itemId: item.item.id, resolution: "receipt_uploaded" }).ok, true);
    assert.equal(taxCenterPosition(db, "seller", { taxYear: TAX_YEAR }).unresolved.length, 0);
    // Honest empty for unknown owner.
    const empty = taxCenterPosition(db, "nobody", { taxYear: TAX_YEAR });
    assert.equal(empty.income.totalCents, 0);
  });

  it("accountant read-only access: expiry enforced, every access logged, no tax identity", () => {
    const grant = grantAccountantAccess(db, {
      ownerId: "seller", accountantId: "acct1", expiresAt: "2027-04-15T00:00:00Z",
    });
    assert.equal(grant.ok, true, JSON.stringify(grant));
    const view = accountantView(db, { ownerId: "seller", accountantId: "acct1", taxYear: TAX_YEAR });
    assert.equal(view.ok, true);
    assert.equal(view.position.income.totalCents, 10400);
    assert.equal(view.readOnly, true);
    assert.ok(!JSON.stringify(view).includes("taxId"));
    // Expired grant refuses and logs the denial.
    grantAccountantAccess(db, { ownerId: "seller", accountantId: "acct_old", expiresAt: "2020-01-01T00:00:00Z" });
    assert.equal(accountantView(db, { ownerId: "seller", accountantId: "acct_old", taxYear: TAX_YEAR }).error, "accountant_access_expired");
    // No grant at all refuses.
    assert.equal(accountantView(db, { ownerId: "seller", accountantId: "stranger", taxYear: TAX_YEAR }).ok, false);
    const log = accountantAccessLog(db, "seller");
    assert.ok(log.some((l) => l.accountant_id === "acct1" && l.outcome === "granted"));
    assert.ok(log.some((l) => l.accountant_id === "acct_old" && l.outcome === "denied_expired"));
    // Revocation cuts access.
    assert.equal(revokeAccountantAccess(db, { ownerId: "seller", grantId: grant.grant.id }).ok, true);
    assert.equal(accountantView(db, { ownerId: "seller", accountantId: "acct1", taxYear: TAX_YEAR }).ok, false);
    // Past expiry at grant time for a fresh grant is refused as invalid.
    assert.equal(grantAccountantAccess(db, { ownerId: "seller", accountantId: "x", expiresAt: "not-a-date" }).ok, false);
  });

  it("W-9 necessity: no unnecessary collection; encrypted isolated store; agent access excluded", () => {
    // Marketplace Connect sales: Stripe reports; Concord collecting a
    // W-9 is unnecessary -> do_not_collect.
    const no = assessW9Necessity({ arrangement: "marketplace_connect", paymentType: "marketplace_sale", amountCentsYtd: 500000 });
    assert.equal(no.decision, "do_not_collect");
    const yes = assessW9Necessity({ arrangement: "concord_pays_creator", paymentType: "royalty", amountCentsYtd: 500000 });
    assert.equal(yes.decision, "collect_when_obligation_confirmed");
    assert.equal(yes.status, "counsel_pending");
    // Collection refused when unnecessary.
    assert.equal(collectTaxIdentity(db, {
      ownerId: "seller", arrangement: "marketplace_connect", taxId: "123-45-6789", legalName: "Seller",
    }).error, "collection_not_necessary");
    // Without envelope key: fenced not-configured, nothing stored plaintext.
    delete process.env.CONCORD_ENVELOPE_ENCRYPTION_KEY;
    const fenced = collectTaxIdentity(db, {
      ownerId: "seller", arrangement: "concord_pays_creator", taxId: "123-45-6789", legalName: "Seller",
    });
    assert.equal(fenced.ok, false);
    assert.equal(fenced.error, "tax_identity_store_not_configured");
    assert.equal(taxIdentityStatus(db, "seller").onFile, false);
    // With envelope: stored encrypted, status shows mask only, no agent access.
    process.env.CONCORD_ENVELOPE_ENCRYPTION_KEY = "test-envelope-key-not-a-real-secret";
    const stored = collectTaxIdentity(db, {
      ownerId: "seller", arrangement: "concord_pays_creator", taxId: "123-45-6789", legalName: "Seller",
    });
    assert.equal(stored.ok, true, JSON.stringify(stored));
    const status = taxIdentityStatus(db, "seller");
    assert.equal(status.onFile, true);
    assert.equal(status.mask, "***-**-6789");
    assert.equal(status.agentAccess, "excluded");
    const raw = db.prepare("SELECT encrypted_payload FROM tax_identity_store WHERE owner_id='seller'").get();
    assert.ok(!raw.encrypted_payload.includes("123-45-6789"));
    assert.ok(!JSON.stringify(status).includes("123-45-6789"));
  });
});
