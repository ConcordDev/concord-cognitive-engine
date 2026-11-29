// server/routes/npc-shop.js
// NPC vendor system. NPCs sell physical goods (materials, basic tools) for Sparks only.
// CC is never accepted here — virtual items have no real-world value.
// Mounted at /api/npc-shop.
//
// CI-03: the shop registry is seeded from the bound content catalog —
// server/lib/npc-vendors.js (14 vendors, incl. the four Hub stalls). The
// pre-CI-03 hard-coded shops (merchant_01 / smith_01 / mystic_01) shared no
// vendor, npc, or item ids with that catalog and are retired.

import { Router } from "express";
import crypto from "crypto";
import { spendSparks, getBalances } from "../lib/currency.js";
import { priceModulator } from "../lib/npc-economy.js";
import { listShops, resolveShop } from "../lib/npc-vendors.js";

export default function createNPCShopRouter({ requireAuth, db }) {
  const router = Router();
  const auth = typeof requireAuth === "function" && requireAuth.length === 0 ? requireAuth() : requireAuth;
  const _userId = (req) => req.user?.id || req.headers["x-user-id"] || null;

  // GET /api/npc-shop — list all NPC shops
  router.get("/", (_req, res) => {
    res.json({ ok: true, shops: listShops() });
  });

  // GET /api/npc-shop/:npcId — get shop inventory + player's Sparks balance
  router.get("/:npcId", auth, (req, res) => {
    try {
      const shop = resolveShop(req.params.npcId);
      if (!shop) return res.status(404).json({ ok: false, error: "shop_not_found" });
      const { sparks } = getBalances(db, _userId(req));
      res.json({ ok: true, shop, sparks });
    } catch (err) {
      res.status(500).json({ ok: false, error: 'An unexpected error occurred' });
    }
  });

  // POST /api/npc-shop/:npcId/buy — purchase an item with Sparks
  router.post("/:npcId/buy", auth, (req, res) => {
    try {
      const userId = _userId(req);
      const shop = resolveShop(req.params.npcId);
      if (!shop) return res.status(404).json({ ok: false, error: "shop_not_found" });

      const { itemId, quantity = 1 } = req.body;
      // F1 (CI-03 second-builder review, Partner-ruled fold-in 2026-11-25):
      // quantity must be a positive integer — a fractional or non-numeric
      // quantity is rejected here, before any Sparks debit or inventory
      // write (spendSparks carries no integer guard of its own).
      if (!itemId || !Number.isInteger(quantity) || quantity < 1) return res.status(400).json({ ok: false, error: "itemId and quantity required" });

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
