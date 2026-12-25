// CI-01 pin: provenance decides the currency at the Concordia boundary.
// Gameplay/NPC/game-made -> Sparks; user-made DTU sale -> Concord Coin
// (record-only while money is off); unknown provenance -> no currency
// guessed. No ledger change, no live-DB migration in this ticket.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { currencyForProvenance, currencyBoundaryDenial } from "../lib/currency-map.js";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

test("CI-01 provenance -> currency", () => {
  for (const origin of ["gameplay", "npc_vendor", "game_made_item", "quest_reward"])
    {assert.equal(currencyForProvenance(origin), "sparks", origin);}
  assert.equal(currencyForProvenance("user_dtu_sale"), "concord_coin");
  assert.equal(currencyForProvenance("creator_storefront"), "concord_coin");
  assert.equal(currencyForProvenance("mystery"), null);
  assert.equal(currencyForProvenance(undefined), null);
});

test("CI-01 boundary denials: CC never buys gameplay, Sparks never settle user DTU sales", () => {
  assert.equal(currencyBoundaryDenial({ origin: "npc_vendor", currency: "sparks" }), null);
  assert.equal(currencyBoundaryDenial({ origin: "user_dtu_sale", currency: "concord_coin" }), null);
  assert.equal(currencyBoundaryDenial({ origin: "npc_vendor", currency: "concord_coin" })?.code,
    "CURRENCY_PROVENANCE_MISMATCH");
  assert.equal(currencyBoundaryDenial({ origin: "creator_storefront", currency: "sparks" })?.code,
    "CURRENCY_PROVENANCE_MISMATCH");
  assert.equal(currencyBoundaryDenial({ origin: "mystery", currency: "sparks" })?.code,
    "CURRENCY_PROVENANCE_UNKNOWN");
  // Price-0 free listings carry no currency leg and are always allowed.
  assert.equal(currencyBoundaryDenial({ origin: "creator_storefront", currency: "concord_coin", amount: 0 }), null);
});

test("CI-01 concordia doc states map + Q5/Q6 remainder, no migration claimed", () => {
  const doc = fs.readFileSync(path.join(ROOT, "docs/concordia/CURRENCY_MAP.md"), "utf8");
  assert.match(doc, /Sparks/); assert.match(doc, /Concord Coin/);
  assert.match(doc, /record-only/);
  assert.match(doc, /Q5/); assert.match(doc, /Q6/);
  assert.match(doc, /No live-DB migration/);
  assert.match(doc, /docs\/economy\/CURRENCY_MAP\.md/);
});
