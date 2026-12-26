// server/lib/storefront-record.js
//
// CI-04 — creator storefronts, money-off record-only purchase guard.
// Behind cf.econ.stores (CONCORDIA_FF_ECON_STORES, default OFF). While
// money is off (economy/money-gate.js), a storefront purchase must NOT
// collect Concord Coin, fees, or payouts: it records a licence intent
// (who wanted what, at what listed price) and returns a royalty-cascade
// PREVIEW labelled estimate/record-only. No balance, ledger, licence, or
// payout row is written — intent is not settlement, and the preview's
// fee figures are the existing CREATIVE_MARKETPLACE rates shown as an
// estimate, not a fee ruling (figures stay unresolved until Ramaj's
// canonical ruling; nothing here settles at them).
// Price-0 free listings record the same intent with moneyMoved 0.

import { randomUUID } from "crypto";
import { CREATIVE_MARKETPLACE } from "./creative-marketplace-constants.js";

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

/** Labelled estimate only — computed from existing rate constants. */
export function royaltyCascadePreview(price) {
  const platformFee = Math.round(price * CREATIVE_MARKETPLACE.PLATFORM_FEE_RATE * 100) / 100;
  const marketplaceFee = Math.round(price * CREATIVE_MARKETPLACE.MARKETPLACE_FEE_RATE * 100) / 100;
  const totalFees = Math.round((platformFee + marketplaceFee) * 100) / 100;
  return {
    label: "estimate — record-only while money is off; no coin, fee, or payout moves",
    price,
    platformFee, marketplaceFee, totalFees,
    creatorShareBeforeCascade: Math.round((price - totalFees) * 100) / 100,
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
