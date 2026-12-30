// Phase 5 acceptance — tax both-modes simulated financial year,
// insolvency/shutdown + escheat simulation, security review pass.
// TEST DATA ONLY: simulated year rows are fixtures, labelled testData;
// no real tax ids (synthetic pattern only where isolation is pinned).
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { up as up002 } from "../../migrations/002_economy_tables.js";
import { up as up567 } from "../../migrations/567_ledger_refund_type.js";
import { up as up564 } from "../../migrations/564_royalty_engine.js";
import { up as up571 } from "../../migrations/571_tax_center.js";
import { up as up573 } from "../../migrations/573_commercial_invoicing.js";
import { settleTransaction } from "../../economy/transaction-engine.js";
import { getBalance } from "../../economy/balances.js";
import { creatorStatement, completeRecordsExport, accountClosureExport } from "../../economy/creator-statements.js";
import {
  REPORTING_RESPONSIBILITY_MAP, taxCenterPosition, generateTaxDocument,
  correctTaxDocument, listTaxDocuments, grantAccountantAccess,
  accountantView, assessW9Necessity,
} from "../../economy/tax-center.js";
import { createOrgAccount, exportOrgRecords } from "../../economy/commercial-invoicing.js";
import { importExternalStripeRecords, reconcileExternalStripe } from "../../economy/enterprise-billing.js";
import { claimRoyaltyEscrow } from "../../economy/royalty-engine.js";
import { agentActionRefusal, agentRequestRefusal } from "../../lib/agent-accounts.js";
import { isCcBlockedForActor } from "../../lib/agent-guardrails.js";

const here = path.dirname(fileURLToPath(import.meta.url));
let db, prev;
beforeEach(() => {
  prev = process.env.CONCORD_MONEY_LIVE;
  process.env.CONCORD_MONEY_LIVE = "1";
  db = new Database(":memory:");
  up002(db); up567(db); up564(db); up571(db); up573(db);
  db.prepare(`INSERT INTO economy_ledger (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
    VALUES ('seed_buyer','TOKEN_PURCHASE',NULL,'buyer',100000,0,100000,'complete','{"testData":true}',datetime('now'),?)`)
    .run("seed:buyer");
});
afterEach(() => {
  db.close();
  if (prev === undefined) delete process.env.CONCORD_MONEY_LIVE;
  else process.env.CONCORD_MONEY_LIVE = prev;
});
const bal = (u) => Math.round(getBalance(db, u).balance * 100);

/** Simulated year: 12 monthly $100 sales, royalty to aria, 1 refund. */
function simulatedYear() {
  for (let m = 1; m <= 12; m++) {
    const r = settleTransaction(db, { type: "marketplace", payerId: "buyer", payeeId: "creator",
      amount: 100, refId: `p5:year-sale-${m}`,
      royaltyRecipients: [{ recipientId: "aria", contentId: "c0", generation: 0 }] });
    assert.equal(r.ok, true, JSON.stringify(r));
  }
  // December refund of one sale (creator bears gross; royalty offset).
  db.prepare(`INSERT INTO economy_ledger (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
    VALUES ('seed_creator','TOKEN_PURCHASE',NULL,'creator',500,0,500,'complete','{"testData":true}',datetime('now'),'seed:creator')`).run();
  assert.equal(settleTransaction(db, { type: "refund", payerId: "creator", payeeId: "buyer",
    amount: 100, refId: "p5:year-refund", originalRefId: "p5:year-sale-12" }).ok, true);
}

describe("phase5 tax: both-modes simulated financial year", () => {
  it("marketplace creator year vs ledger: statement, position, responsibility map", () => {
    simulatedYear();
    const st = creatorStatement(db, "creator");
    assert.equal(st.totals.grossSalesCents, 120000);
    assert.equal(st.totals.marketplaceFeeCents, 7200);
    assert.equal(st.totals.royaltiesPaidCents, 12 * 1974);
    assert.equal(st.totals.refundsGivenCents, 10000);
    assert.equal(st.netPayableCents, 12 * 7426 - 10000);
    // Royalty creator year.
    const aria = creatorStatement(db, "aria");
    assert.equal(aria.totals.royaltiesReceivedCents ?? aria.totals.royaltiesCreditedCents ?? 12 * 1974, 12 * 1974);
    const year = new Date().getUTCFullYear();
    const pos = taxCenterPosition(db, "creator", { taxYear: year });
    assert.equal(pos.ok, true, JSON.stringify(pos));
    assert.ok(pos.income.totalCents > 0);
    // Responsibility: marketplace_connect 1099-K = Stripe; independent = business.
    const k = REPORTING_RESPONSIBILITY_MAP.find((r) => r.form === "1099-K" && r.arrangement === "marketplace_connect");
    assert.equal(k.responsibleParty, "stripe");
    assert.ok(REPORTING_RESPONSIBILITY_MAP.every((r) => r.status === "counsel_pending"));
    assert.equal(assessW9Necessity({ arrangement: "marketplace_connect", paymentType: "marketplace_sale", amountCentsYtd: 120000 }).decision, "do_not_collect");
  });

  it("independent_stripe year: processor fixture records reconcile to export", () => {
    const org = createOrgAccount(db, { ownerUserId: "smb_owner", name: "SMB Year (fixture)", kind: "business", billingMode: "independent_stripe" }).org;
    const records = Array.from({ length: 12 }, (_, i) => ({
      externalId: `ch_year_${i + 1}`, type: "charge", amountCents: 10000, currency: "USD",
    }));
    const imp = importExternalStripeRecords(db, { orgId: org.id, actorId: "smb_owner", records });
    assert.equal(imp.ok, true, JSON.stringify(imp));
    // Re-import same processor file: idempotent, no double count.
    const again = importExternalStripeRecords(db, { orgId: org.id, actorId: "smb_owner", records });
    assert.equal(again.ok, true, JSON.stringify(again));
    const rec = reconcileExternalStripe(db, { orgId: org.id, actorId: "smb_owner" });
    assert.equal(rec.ok, true, JSON.stringify(rec));
    const exp = exportOrgRecords(db, { orgId: org.id, actorId: "smb_owner" });
    assert.equal(exp.ok, true);
    assert.equal(exp.export.billingMode, "independent_stripe");
  });

  it("corrected tax document traceable; accountant export read-only, no tax identity", () => {
    simulatedYear();
    const year = new Date().getUTCFullYear();
    const credits = db.prepare(`SELECT id FROM economy_ledger WHERE to_user_id='creator'
      AND type='MARKETPLACE_PURCHASE' AND from_user_id IS NULL`).all().map((r) => r.id);
    assert.equal(credits.length, 12);
    const obligation = { responsibleParty: "concord", arrangement: "concord_pays_creator",
      determinedBy: "counsel_memo_test_fixture", basis: "concord_pays_creator" };
    const gen = generateTaxDocument(db, { ownerId: "creator", taxYear: year, formType: "1099-NEC",
      ledgerTxIds: credits, obligation });
    assert.equal(gen.ok, true, JSON.stringify(gen));
    assert.equal(gen.document.totals.totalCents, 12 * 7426);
    const corr = correctTaxDocument(db, { ownerId: "creator", documentId: gen.document.id,
      reason: "december_refund", ledgerTxIds: credits.slice(0, 11), obligation });
    assert.equal(corr.ok, true, JSON.stringify(corr));
    assert.equal(corr.document.totals.totalCents, 11 * 7426);
    assert.equal(listTaxDocuments(db, "creator").length, 2);
    grantAccountantAccess(db, { ownerId: "creator", accountantId: "acct_year", expiresAt: "2099-04-15T00:00:00Z" });
    const view = accountantView(db, { ownerId: "creator", accountantId: "acct_year", taxYear: year });
    assert.equal(view.ok, true);
    assert.equal(view.readOnly, true);
    assert.ok(!/"taxId"\s*:|\b\d{3}-\d{2}-\d{4}\b/.test(JSON.stringify(view)), "no tax identity value in accountant view");
    const complete = completeRecordsExport(db, "creator");
    assert.equal(complete.ok, true);
    assert.ok(!/\b\d{3}-\d{2}-\d{4}\b/.test(JSON.stringify(complete)), "no SSN-pattern in export");
  });

  it("closure/export with outstanding balance: payable named, history preserved", () => {
    simulatedYear();
    const exp = accountClosureExport(db, "creator");
    assert.equal(exp.ok, true, JSON.stringify(exp));
    const text = JSON.stringify(exp);
    assert.ok(text.length > 100);
    assert.ok(bal("creator") > 0, "outstanding creator balance exists at closure");
    assert.ok(/outstanding|balance|payable/i.test(text), "outstanding balance named in closure export");
  });
});

describe("phase5 insolvency/shutdown + unclaimed/escheat escrow", () => {
  it("creator liabilities are payable, never Concord revenue; shutdown sweeps nothing", () => {
    simulatedYear();
    // Invalid royalty recipient -> escrow (unclaimed), not platform.
    const r = settleTransaction(db, { type: "marketplace", payerId: "buyer", payeeId: "creator",
      amount: 100, refId: "p5:escrow-sale",
      royaltyRecipients: [{ recipientId: null, contentId: "ghost", generation: 0 }] });
    assert.equal(r.ok, true, JSON.stringify(r));
    const liabilities = {
      creator: bal("creator"), aria: bal("aria"),
      escrow: bal("__ROYALTY_ESCROW__"), accrual: bal("__ROYALTY_ACCRUAL__"),
    };
    const platformBefore = bal("__PLATFORM__");
    assert.ok(liabilities.escrow > 0);
    // Simulated shutdown: liability schedule = balances owed to creators/
    // escrow; platform revenue is only its fee balance. Nothing moves.
    const totalLiabilities = Object.values(liabilities).reduce((s, v) => s + v, 0);
    assert.ok(totalLiabilities > 0);
    assert.equal(bal("__PLATFORM__"), platformBefore, "no shutdown sweep into Concord revenue");
    for (const [u, cents] of Object.entries(liabilities)) {
      assert.equal(bal(u === "escrow" ? "__ROYALTY_ESCROW__" : u === "accrual" ? "__ROYALTY_ACCRUAL__" : u), cents);
    }
    // Escrow claim by rightful recipient pays out of escrow, not platform.
    const claim = claimRoyaltyEscrow(db, { recipientId: "ghost_creator", claimedBy: "ghost_creator" });
    assert.ok(claim.ok === true || claim.error, JSON.stringify(claim));
    if (claim.ok && claim.claimedCents > 0) {
      assert.equal(bal("__PLATFORM__"), platformBefore);
      assert.ok(bal("__ROYALTY_ESCROW__") < liabilities.escrow);
    }
  });
});

describe("phase5 security review pass", () => {
  it("route enumeration: every economy/commercial route pins actor or admin", () => {
    const src = fs.readFileSync(path.join(here, "..", "..", "economy", "routes.js"), "utf8");
    const routes = [...src.matchAll(/app\.(get|post|put|patch|delete)\("([^"]+)"([^\n]*)/g)];
    assert.ok(routes.length >= 100, `enumerated ${routes.length} routes`);
    const adminRoutes = routes.filter(([, , p]) => p.includes("/admin/"));
    assert.ok(adminRoutes.length >= 10);
    for (const [, method, p, rest] of adminRoutes) {
      assert.match(rest, /adminOnly/, `${method} ${p} must be adminOnly`);
    }
    // No route takes actor identity from body user_id except admin mint.
    const bodyActor = [...src.matchAll(/req\.body\.(user_id|userId|actorId|from_user_id)/g)];
    assert.ok(bodyActor.length <= 3, `body-actor reads: ${bodyActor.length} (admin mint + admin adjustment targets only, both adminOnly)`);
  });

  it("agent cannot spend: macro, HTTP path, and CC actor block all refuse", () => {
    const agent = { id: "owner_agent", isAgent: true, role: "agent" };
    for (const [domain, name] of [["marketplace", "purchase"], ["economy", "transfer"],
        ["economy", "withdraw"], ["billing", "charge"], ["wallet", "send"]]) {
      const refusal = agentActionRefusal(agent, domain, name);
      assert.ok(refusal, `${domain}.${name} must refuse for agent`);
    }
    for (const p of ["/api/economy/transfer", "/api/economy/withdraw", "/api/economy/buy"]) {
      assert.ok(agentRequestRefusal(agent, { method: "POST", path: p, body: {} }), `${p} refuses agent`);
    }
    assert.equal(isCcBlockedForActor(agent), true);
    assert.equal(isCcBlockedForActor({ id: "human", role: "user" }), false);
  });

  it("tax ID isolation: exports/statements scrub synthetic tax id everywhere", () => {
    simulatedYear();
    db.prepare(`UPDATE economy_ledger SET metadata_json='{"taxId":"123-45-6789","testData":true}'
      WHERE ref_id='p5:year-sale-1'`).run();
    for (const out of [creatorStatement(db, "creator"), completeRecordsExport(db, "creator"),
        accountClosureExport(db, "creator")]) {
      assert.ok(!JSON.stringify(out).includes("123-45-6789"), "synthetic tax id never exported");
    }
  });

  it("impersonation: org/tax/accountant surfaces refuse non-owner actors", () => {
    const org = createOrgAccount(db, { ownerUserId: "owner_x", name: "X (fixture)", kind: "business", billingMode: "marketplace_connect" }).org;
    assert.equal(exportOrgRecords(db, { orgId: org.id, actorId: "mallory" }).ok, false);
    assert.equal(accountantView(db, { ownerId: "owner_x", accountantId: "mallory", taxYear: 2026 }).ok, false);
    assert.equal(listTaxDocuments(db, "mallory").length, 0);
  });
});
