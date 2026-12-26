// server/routes/npc-shop.js
// NPC vendor system. NPCs sell physical goods (materials, basic tools) for Sparks only.
// CC is never accepted here — virtual items have no real-world value.
// Mounted at /api/npc-shop.

import { Router } from "express";
import crypto from "crypto";
import { spendSparks, getBalances } from "../lib/currency.js";
import { priceModulator } from "../lib/npc-economy.js";

// Hard-coded NPC shops. In the future these can be seeded per-world.
const NPC_SHOPS = {
  "merchant_01": {
    name: "Mara the Merchant",
    worldId: "concordia-hub",
    inventory: [
      { id: "stone",       name: "Stone",          price: 2,  quantity: 99, itemType: "material" },
      { id: "wood",        name: "Wood",            price: 3,  quantity: 99, itemType: "material" },
      { id: "clay",        name: "Clay",            price: 2,  quantity: 99, itemType: "material" },
      { id: "sand",        name: "Sand",            price: 1,  quantity: 99, itemType: "material" },
      { id: "coal",        name: "Coal",            price: 5,  quantity: 50, itemType: "material" },
    ],
  },
  "smith_01": {
    name: "Dorin the Smith",
    worldId: "concordia-hub",
    inventory: [
      { id: "iron_ore",    name: "Iron Ore",        price: 12, quantity: 30, itemType: "material" },
      { id: "copper_wire", name: "Copper Wire",     price: 18, quantity: 20, itemType: "material" },
      { id: "steel",       name: "Steel Ingot",     price: 40, quantity: 15, itemType: "material" },
      { id: "rubber",      name: "Rubber",          price: 15, quantity: 20, itemType: "material" },
    ],
  },
  "mystic_01": {
    name: "Selene the Mystic",
    worldId: "concordia-hub",
    inventory: [
      { id: "glass",       name: "Glass Pane",      price: 8,  quantity: 40, itemType: "material" },
      { id: "lens_crystal",name: "Lens Crystal",    price: 80, quantity: 5,  itemType: "material" },
      { id: "mythril_ore", name: "Mythril Ore",     price: 250,quantity: 3,  itemType: "material" },
      { id: "dragon_stone",name: "Dragon Stone",    price: 500,quantity: 1,  itemType: "material" },
    ],
  },
};

/** CI-03: cf.econ.vendors server gate (CONCORDIA_FF_ECON_VENDORS=1/true/on).
 * Default off: the vendor catalog surface is honest-empty and the client
 * panel stays hidden. The pre-existing shop/buy routes are unchanged —
 * they predate the flag and gating them off would regress live behaviour. */
export function vendorsEnabled(env = process.env) {
  const v = String(env?.CONCORDIA_FF_ECON_VENDORS ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "on";
}

/** Pass 2: vendor catalog of record for the concordia:system
 * hub-vendors op — same NPC_SHOPS rows the REST catalog serves. */
export function npcVendorCatalog() {
  return Object.entries(NPC_SHOPS).map(([id, shop]) => ({
    id, name: shop.name, worldId: shop.worldId,
    inventory: shop.inventory.map((i) => ({ ...i })),
  }));
}

/** Pass 2: scarcity-priced Sparks quote, same math as the buy route
 * (priceModulator bounded [0.75,1.5], flat 1.0 without db/cache).
 * Quote moves nothing; the buy route remains the only debit. */
export function npcShopQuote(db, { npcId, itemId, quantity = 1 } = {}) {
  const shop = NPC_SHOPS[npcId];
  if (!shop) return { ok: false, reason: "shop_not_found" };
  const item = shop.inventory.find((i) => i.id === itemId);
  if (!item) return { ok: false, reason: "item_not_in_shop" };
  if (!Number.isInteger(quantity) || quantity < 1)
    {return { ok: false, reason: "invalid_quantity" };}
  if (quantity > item.quantity)
    {return { ok: false, reason: "insufficient_stock", stock: item.quantity };}
  let scarcityMult = 1.0;
  if (db) {
    try { scarcityMult = priceModulator(db, shop.worldId, item.resourceKind || item.id); }
    catch { scarcityMult = 1.0; }
  }
  const unitPrice = Math.max(1, Math.round(item.price * scarcityMult));
  return { ok: true, npcId, itemId, name: item.name, quantity,
    unitPrice, basePrice: item.price,
    scarcityMult: Math.round(scarcityMult * 100) / 100,
    totalCost: unitPrice * quantity, currency: "sparks",
    note: "quote only; Sparks debit stays POST /api/npc-shop/:npcId/buy" };
}

export default function createNPCShopRouter({ requireAuth, db }) {
  const router = Router();
  const auth = typeof requireAuth === "function" && requireAuth.length === 0 ? requireAuth() : requireAuth;
  const _userId = (req) => req.user?.id || req.headers["x-user-id"] || null;

  // GET /api/npc-shop — list all NPC shops
  router.get("/", (_req, res) => {
    const shops = Object.entries(NPC_SHOPS).map(([id, shop]) => ({
      id,
      name: shop.name,
      worldId: shop.worldId,
      itemCount: shop.inventory.length,
    }));
    res.json({ ok: true, shops });
  });

  // GET /api/npc-shop/catalog — CI-03 vendor catalog from the real
  // NPC_SHOPS records (no invented inventory). Flag off: honest empty.
  router.get("/catalog", (_req, res) => {
    if (!vendorsEnabled()) return res.json({ ok: true, enabled: false, currency: "sparks", vendors: [] });
    const vendors = Object.entries(NPC_SHOPS).map(([id, shop]) => ({
      id, name: shop.name, worldId: shop.worldId,
      inventory: shop.inventory.map((i) => ({ ...i })),
    }));
    res.json({ ok: true, enabled: true, currency: "sparks", vendors });
  });

  // GET /api/npc-shop/:npcId — get shop inventory + player's Sparks balance
  router.get("/:npcId", auth, (req, res) => {
    try {
      const shop = NPC_SHOPS[req.params.npcId];
      if (!shop) return res.status(404).json({ ok: false, error: "shop_not_found" });
      const { sparks } = getBalances(db, _userId(req));
      res.json({ ok: true, shop: { ...shop, id: req.params.npcId }, sparks });
    } catch (err) {
      res.status(500).json({ ok: false, error: 'An unexpected error occurred' });
    }
  });

  // POST /api/npc-shop/:npcId/buy — purchase an item with Sparks
  router.post("/:npcId/buy", auth, (req, res) => {
    try {
      const userId = _userId(req);
      const shop = NPC_SHOPS[req.params.npcId];
      if (!shop) return res.status(404).json({ ok: false, error: "shop_not_found" });

      const { itemId, quantity = 1 } = req.body;
      if (!itemId || quantity < 1) return res.status(400).json({ ok: false, error: "itemId and quantity required" });

      const item = shop.inventory.find(i => i.id === itemId);
      if (!item) return res.status(404).json({ ok: false, error: "item_not_in_shop" });
      if (quantity > item.quantity) return res.status(400).json({ ok: false, error: "insufficient_stock" });

      // T3.3 — the price the PLAYER pays now moves with regional scarcity (was
      // NPC↔NPC only). priceModulator reads the regional_scarcity cache keyed by
      // resource kind (the shop item id IS the resource), bounded [0.75, 1.5],
      // and returns 1.0 (flat — current behaviour) when nothing is cached. This
      // is Sparks, not CC, so no constitutional marketplace-fee is touched.
      let scarcityMult = 1.0;
      try { scarcityMult = priceModulator(db, shop.worldId, item.resourceKind || item.id); } catch { scarcityMult = 1.0; }
      const unitPrice = Math.max(1, Math.round(item.price * scarcityMult));
      const totalCost = unitPrice * quantity;

      // Spend Sparks (throws if insufficient)
      const newBalance = spendSparks(db, userId, totalCost, `npc_purchase:${itemId}:${quantity}`, shop.worldId);

      // Add to player inventory
      const existing = db.prepare(`SELECT id, quantity FROM player_inventory WHERE user_id = ? AND item_id = ?`).get(userId, itemId);
      if (existing) {
        db.prepare(`UPDATE player_inventory SET quantity = quantity + ? WHERE id = ?`).run(quantity, existing.id);
      } else {
        db.prepare(`
          INSERT INTO player_inventory (id, user_id, item_type, item_id, item_name, quantity, quality)
          VALUES (?, ?, ?, ?, ?, ?, 50)
        `).run(crypto.randomUUID(), userId, item.itemType, itemId, item.name, quantity);
      }

      res.json({ ok: true, purchased: { itemId, name: item.name, quantity, unitPrice, basePrice: item.price, scarcityMult: Math.round(scarcityMult * 100) / 100, totalCost }, newSparksBalance: newBalance });
    } catch (err) {
      if (err.message === "insufficient_sparks") {
        return res.status(402).json({ ok: false, error: "insufficient_sparks" });
      }
      res.status(500).json({ ok: false, error: 'An unexpected error occurred' });
    }
  });

  return router;
}
