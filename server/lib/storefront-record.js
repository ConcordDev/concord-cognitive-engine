// server/lib/storefront-record.js
//
// CI-04 — creator storefronts, money-off record-only purchase guard.
// Behind cf.econ.stores (CONCORDIA_FF_ECON_STORES, default OFF). While
// money is off (economy/money-gate.js), a storefront purchase must NOT
// collect Concord Coin, fees, or payouts: it records a licence intent
// (who wanted what, at what listed price) and returns a royalty-cascade
// PREVIEW labelled estimate/record-only. No balance, ledger, licence, or
// payout row is written — intent is not settlement. The preview quotes
// the ruled 6% marketplace fee (policy-registry) as an estimate; the
// quote equals what settlement will charge when money is on.
// Price-0 free listings record the same intent with moneyMoved 0.

import { randomUUID } from "crypto";
import { marketplaceFeeCents, POLICY_VERSION } from "../economy/policy-registry.js";

export function storesEnabled(env = process.env) {
  const v = String(env?.CONCORDIA_FF_ECON_STORES ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "on";
}

function ensureIntentTable(db) {
  db.prepare(`
    CREATE TABLE IF NOT EXISTS storefront_purchase_intents (
      id TEXT PRIMARY KEY,
      buyer_id TEXT NOT NULL,
      creator_id TEXT,
      artifact_id TEXT NOT NULL,
      tier TEXT,
      listed_price REAL NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`).run();
}

/**
 * Labelled estimate only — priced in integer cents through the policy
 * registry, so the preview fee equals the settlement fee to the cent
 * on every price (Audit 1 A4; float-dollar rounding drifted 1c).
 */
export function royaltyCascadePreview(price) {
  const priceCents = Math.round(Number(price) * 100);
  const feeCents = marketplaceFeeCents(priceCents);
  const totalFees = feeCents / 100;
  return {
    label: "estimate — record-only while money is off; no coin, fee, or payout moves",
    price,
    marketplaceFee: totalFees, totalFees,
    policyVersion: POLICY_VERSION,
    creatorShareBeforeCascade: (priceCents - feeCents) / 100,
    cascadeNote: "derivative royalties would cascade from the creator share at settlement; not computed or paid here",
  };
}

export function recordOnlyPurchase(db, { buyerId, creatorId, artifactId, tier, price }) {
  ensureIntentTable(db);
  const id = "spi_" + randomUUID().replace(/-/g, "").slice(0, 16);
  const status = price === 0 ? "recorded_free" : "recorded_money_off";
  db.prepare(`
    INSERT INTO storefront_purchase_intents
      (id, buyer_id, creator_id, artifact_id, tier, listed_price, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
    id, buyerId, creatorId ?? null, artifactId, tier ?? null, price, status,
    new Date().toISOString());
  return {
    ok: true,
    recordOnly: true,
    moneyMoved: 0,
    intentId: id,
    status,
    licenceIntent: { buyerId, creatorId: creatorId ?? null, artifactId, tier: tier ?? null, listedPrice: price },
    royaltyCascadePreview: royaltyCascadePreview(price),
    message: price === 0
      ? "Free listing: licence intent recorded; no currency leg."
      : "Money is off: licence intent recorded, no Concord Coin collected. Settlement waits for Ramaj's money-on ruling.",
  };
}
