// Phase 3 Audit 1 repass pins — D4 (tax dedupe/reversed/wrong-year,
// structured obligation gate vs responsibility map, correction chain),
// D7 (accountant scope + revoke-all/no-resurrection + grant list),
// D8 W-9 necessity server-derived.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up002 } from "../../migrations/002_economy_tables.js";
import { up as up567 } from "../../migrations/567_ledger_refund_type.js";
import { up as up569 } from "../../migrations/569_treasury_ops_status_history.js";
import { up as up571 } from "../../migrations/571_tax_center.js";
import { executeReversal } from "../../economy/transfer.js";
import {
  taxCenterPosition, generateTaxDocument, correctTaxDocument, listTaxDocuments,
  grantAccountantAccess, revokeAccountantAccess, listAccountantGrants, accountantView,
  assessW9Necessity, collectTaxIdentity, taxIdentityStatus,
} from "../../economy/tax-center.js";

let db, prevKey;
function row(id, type, from, to, amount, net, ref, meta = {}, created = "datetime('now')") {
  db.prepare(`INSERT INTO economy_ledger
    (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
    VALUES (?,?,?,?,?,0,?,'complete',?,${created},?)`)
    .run(id, type, from, to, amount, net, JSON.stringify(meta), ref);
}
const OBLIGATION = {
  responsibleParty: "concord", arrangement: "concord_pays_creator",
  determinedBy: "counsel_memo_test", basis: "concord_pays_creator",
};
beforeEach(() => {
  prevKey = process.env.CONCORD_ENVELOPE_ENCRYPTION_KEY;
  db = new Database(":memory:");
  up002(db); up567(db); up569(db); up571(db);
  row("c1", "MARKETPLACE_PURCHASE", null, "seller", 94, 94, "sale:1", { role: "credit" });
});
afterEach(() => {
  db.close();
  if (prevKey === undefined) delete process.env.CONCORD_ENVELOPE_ENCRYPTION_KEY;
  else process.env.CONCORD_ENVELOPE_ENCRYPTION_KEY = prevKey;
});

describe("phase3 audit1 D4/D7/D8 tax", () => {
  it("D4: duplicate ledgerTxIds deduped; reversed and wrong-year rows refused; position reversal-aware", () => {
    const year = new Date().getUTCFullYear();
    const gen = generateTaxDocument(db, {
      ownerId: "seller", taxYear: year, formType: "1099-NEC",
      ledgerTxIds: ["c1", "c1"], obligation: OBLIGATION,
    });
    assert.equal(gen.ok, true, JSON.stringify(gen));
    assert.equal(gen.document.totals.totalCents, 9400, "same row counted once");
    assert.deepEqual(gen.document.ledgerTxIds, ["c1"]);
    // Wrong-year row into this year's document refused.
    row("old1", "MARKETPLACE_PURCHASE", null, "seller", 50, 50, "sale:old", { role: "credit" },
      `'${year - 6}-06-01 00:00:00'`);
    const wrongYear = generateTaxDocument(db, {
      ownerId: "seller", taxYear: year, formType: "1099-NEC",
      ledgerTxIds: ["old1"], obligation: OBLIGATION,
    });
    assert.equal(wrongYear.ok, false);
    assert.equal(wrongYear.error, "ledger_tx_wrong_tax_year");
    // Reversed row: document refused and position income drops to zero.
    assert.equal(taxCenterPosition(db, "seller", { taxYear: year }).income.totalCents, 9400);
    assert.equal(executeReversal(db, { originalTxId: "c1", reason: "probe" }).ok, true);
    assert.equal(taxCenterPosition(db, "seller", { taxYear: year }).income.totalCents, 0);
    const reversed = generateTaxDocument(db, {
      ownerId: "seller", taxYear: year, formType: "1099-NEC",
      ledgerTxIds: ["c1"], obligation: OBLIGATION,
    });
    assert.equal(reversed.ok, false);
    assert.equal(reversed.error, "ledger_tx_reversed");
  });

  it("D4: obligation gate is structured vs responsibility map; fabricated/Stripe-assigned refused", () => {
    const year = new Date().getUTCFullYear();
    // Audit probe: three strings, 1099-K assigned to Stripe by the map.
    const fabricated = generateTaxDocument(db, {
      ownerId: "seller", taxYear: year, formType: "1099-K", ledgerTxIds: ["c1"],
      obligation: { responsibleParty: "concord", determinedBy: "anyone", basis: "because" },
    });
    assert.equal(fabricated.ok, false);
    // Even with an arrangement named, Concord issuing Stripe's form refuses.
    const stripeForm = generateTaxDocument(db, {
      ownerId: "seller", taxYear: year, formType: "1099-K", ledgerTxIds: ["c1"],
      obligation: { ...OBLIGATION, arrangement: "marketplace_connect" },
    });
    assert.equal(stripeForm.ok, false);
    assert.equal(stripeForm.error, "obligation_responsible_party_mismatch");
    // Arrangement/form pair absent from the map refuses.
    const unmapped = generateTaxDocument(db, {
      ownerId: "seller", taxYear: year, formType: "W-2", ledgerTxIds: ["c1"],
      obligation: OBLIGATION,
    });
    assert.equal(unmapped.ok, false);
    // Responsible party disagreeing with the map refuses.
    const wrongParty = generateTaxDocument(db, {
      ownerId: "seller", taxYear: year, formType: "1099-NEC", ledgerTxIds: ["c1"],
      obligation: { ...OBLIGATION, responsibleParty: "stripe" },
    });
    assert.equal(wrongParty.ok, false);
    assert.equal(listTaxDocuments(db, "seller").length, 0);
    // Control: map-consistent obligation generates.
    const ok = generateTaxDocument(db, {
      ownerId: "seller", taxYear: year, formType: "1099-NEC",
      ledgerTxIds: ["c1"], obligation: OBLIGATION,
    });
    assert.equal(ok.ok, true, JSON.stringify(ok));
  });

  it("D4: double correction of same original refused; chain corrects the live document", () => {
    const year = new Date().getUTCFullYear();
    const gen = generateTaxDocument(db, {
      ownerId: "seller", taxYear: year, formType: "1099-NEC",
      ledgerTxIds: ["c1"], obligation: OBLIGATION,
    });
    const corr1 = correctTaxDocument(db, {
      ownerId: "seller", documentId: gen.document.id, reason: "fix1",
      ledgerTxIds: ["c1"], obligation: OBLIGATION,
    });
    assert.equal(corr1.ok, true, JSON.stringify(corr1));
    const corr2 = correctTaxDocument(db, {
      ownerId: "seller", documentId: gen.document.id, reason: "fix2",
      ledgerTxIds: ["c1"], obligation: OBLIGATION,
    });
    assert.equal(corr2.ok, false);
    assert.equal(corr2.error, "document_already_corrected");
    assert.equal(listTaxDocuments(db, "seller").length, 2, "no branched corrections");
    // Correcting the live correction is the chain path.
    const corr3 = correctTaxDocument(db, {
      ownerId: "seller", documentId: corr1.document.id, reason: "fix3",
      ledgerTxIds: ["c1"], obligation: OBLIGATION,
    });
    assert.equal(corr3.ok, true);
    assert.equal(listTaxDocuments(db, "seller").length, 3);
  });

  it("D7: scope enforced; revoke latest cannot resurrect older; revoke-all + grant list", () => {
    const badScope = grantAccountantAccess(db, {
      ownerId: "seller", accountantId: "acct_scope", expiresAt: "2027-04-15T00:00:00Z", scope: "nothing_at_all",
    });
    assert.equal(badScope.ok, false);
    assert.equal(badScope.error, "invalid_accountant_scope");
    const g1 = grantAccountantAccess(db, { ownerId: "seller", accountantId: "acct1", expiresAt: "2027-04-15T00:00:00Z" });
    const g2 = grantAccountantAccess(db, { ownerId: "seller", accountantId: "acct1", expiresAt: "2027-04-15T00:00:00Z" });
    assert.equal(accountantView(db, { ownerId: "seller", accountantId: "acct1" }).ok, true);
    // Owner can discover both grants.
    const listed = listAccountantGrants(db, "seller");
    assert.equal(listed.filter((g) => g.accountantId === "acct1" && !g.revokedAt).length, 2);
    // Revoking the latest must not resurrect the older grant.
    assert.equal(revokeAccountantAccess(db, { ownerId: "seller", grantId: g2.grant.id }).ok, true);
    assert.equal(accountantView(db, { ownerId: "seller", accountantId: "acct1" }).ok, false,
      "older grant does not resurrect");
    assert.equal(listAccountantGrants(db, "seller").filter((g) => g.accountantId === "acct1" && !g.revokedAt).length, 0);
    void g1;
    // Revoke-all form.
    grantAccountantAccess(db, { ownerId: "seller", accountantId: "acct2", expiresAt: "2027-04-15T00:00:00Z" });
    grantAccountantAccess(db, { ownerId: "seller", accountantId: "acct2", expiresAt: "2027-04-15T00:00:00Z" });
    const all = revokeAccountantAccess(db, { ownerId: "seller", accountantId: "acct2", all: true });
    assert.equal(all.ok, true);
    assert.equal(all.revoked, 2);
    assert.equal(accountantView(db, { ownerId: "seller", accountantId: "acct2" }).ok, false);
  });

  it("D8: W-9 necessity derived server-side from arrangement, caller flag not forgeable", () => {
    process.env.CONCORD_ENVELOPE_ENCRYPTION_KEY = "test-envelope-key-not-a-real-secret";
    // Forged necessity object + Stripe arrangement: refused.
    const forged = collectTaxIdentity(db, {
      ownerId: "seller", arrangement: "marketplace_connect",
      necessity: { decision: "collect_when_obligation_confirmed", basis: "forged" },
      taxId: "123-45-6789", legalName: "Seller",
    });
    assert.equal(forged.ok, false);
    assert.equal(forged.error, "collection_not_necessary");
    assert.equal(taxIdentityStatus(db, "seller").onFile, false);
    // No arrangement at all: necessity cannot be established.
    assert.equal(collectTaxIdentity(db, {
      ownerId: "seller", necessity: assessW9Necessity({ arrangement: "concord_pays_creator" }),
      taxId: "123-45-6789",
    }).ok, false);
    // Server-derived collect path.
    const stored = collectTaxIdentity(db, {
      ownerId: "seller", arrangement: "concord_pays_creator", paymentType: "royalty",
      taxId: "123-45-6789", legalName: "Seller",
    });
    assert.equal(stored.ok, true, JSON.stringify(stored));
    assert.equal(taxIdentityStatus(db, "seller").mask, "***-**-6789");
  });
});
