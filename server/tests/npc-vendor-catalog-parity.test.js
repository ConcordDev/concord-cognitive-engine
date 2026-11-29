// server/tests/npc-vendor-catalog-parity.test.js
// CI-03 pin: the server NPC-vendor registry is the bound content catalog's
// projection — same vendors, same stock, Sparks-priced — and the buy route
// keeps its contract (newSparksBalance shown; honest 402 insufficient_sparks).
//
// DISCRIMINATOR TRANSCRIPT (CB-0810 — recorded 2026-11-18 by B4):
//   PRISTINE (f4f1f77ff shape — no lib/npc-vendors.js, hard-coded NPC_SHOPS):
//     Error [ERR_MODULE_NOT_FOUND]: Cannot find module
//     '.../control/server/lib/npc-vendors.js' imported from
//     '.../control/server/tests/npc-vendor-catalog-parity.test.js'
//     → tests fail (module absent; the parity assertions cannot even load).
//   FIXED (this build staged): tests 4 · pass 4 · fail 0.
// Tier candidate: Tier 1 (persistence/money-adjacent — Sparks spend path);
// assigned at acceptance by the reviewer of record.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const catalog = JSON.parse(readFileSync(join(
  here, "..", "..", "apps", "concordia-living-world", "unity-client", "Assets",
  "Resources", "Concordia", "ContentBind", "VENDORS_AND_ITEMS.json",
), "utf8"));

const { VENDOR_CATALOG, ITEM_CATALOG, listShops, resolveShop } =
  await import("../lib/npc-vendors.js");

test("registry carries exactly the catalog's vendors", () => {
  assert.equal(VENDOR_CATALOG.length, catalog.vendor_count);
  assert.deepEqual(
    VENDOR_CATALOG.map((v) => v.id).sort(),
    catalog.vendors.map((v) => v.id).sort(),
  );
  assert.equal(ITEM_CATALOG.length, catalog.item_count);
});

test("every stocked item resolves to a priced inventory row", () => {
  for (const v of catalog.vendors) {
    const shop = resolveShop(v.id);
    assert.ok(shop, `shop resolves: ${v.id}`);
    const priced = new Map(shop.inventory.map((i) => [i.id, i]));
    for (const itemId of v.stock) {
      const row = priced.get(itemId);
      assert.ok(row, `${v.id} stock ${itemId} is purchasable`);
      assert.ok(Number.isInteger(row.price) && row.price > 0, `${itemId} priced in Sparks`);
      assert.ok(row.quantity > 0, `${itemId} stocked`);
    }
  }
});

test("hub stalls resolve by vendor id and by npc id; legacy shops retired", () => {
  for (const v of catalog.vendors.filter((x) => x.world_id === "Hub")) {
    assert.ok(resolveShop(v.id), `hub vendor resolves: ${v.id}`);
    if (v.npc_id) assert.equal(resolveShop(v.npc_id)?.id, v.id);
  }
  assert.equal(resolveShop("merchant_01"), null);
  assert.equal(resolveShop("smith_01"), null);
  assert.equal(resolveShop("mystic_01"), null);
  assert.equal(listShops().length, catalog.vendor_count);
});

test("buy route keeps its contract and reads the registry", () => {
  const route = readFileSync(join(here, "..", "routes", "npc-shop.js"), "utf8");
  assert.match(route, /from "\.\.\/lib\/npc-vendors\.js"/);
  assert.match(route, /newSparksBalance/);
  assert.match(route, /insufficient_sparks/);
  assert.doesNotMatch(route, /const NPC_SHOPS/);
});
