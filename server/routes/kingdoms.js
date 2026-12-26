// server/routes/kingdoms.js
//
// REST surface for the kingdom system. Found, decree, contest, join,
// list residents.

import { Router } from "express";
import {
  foundKingdom,
  listKingdoms,
  getKingdom,
  enactDecree,
  listDecrees,
  contestKingdom,
  contributeContestStrength,
  resolveContest,
  joinKingdom,
  updateKingdom,
  leaveKingdom,
  abdicateKingdom,
  deleteKingdom,
  listResidents,
  pointInKingdom,
  presentKingdom,
  presentResident,
  DECREE_KINDS,
} from "../lib/kingdom.js";
import { hideQaLeftovers } from "../lib/concordia-qa-leftovers.js";

export default function createKingdomsRouter({ requireAuth, db, state, realtimeEmit }) {
  const router = Router();
  const _rulerHandle = (id) => {
    if (!id) return null;
    try { return db.prepare("SELECT username FROM users WHERE id = ?").get(id)?.username ?? null; }
    catch { return null; }
  };

  // GET /api/kingdoms?worldId=…
  router.get("/", requireAuth, (req, res) => {
    try {
      const worldId = req.query?.worldId ? String(req.query.worldId) : null;
      // QA leftovers (and realms saved with no name) stay out of the shared
      // list; their ruler still sees them. Nothing is deleted.
      const raw = listKingdoms(db, { worldId });
      const { rows: kept, hidden } = hideQaLeftovers(raw, {
        nameOf: (r) => (String(r.name || "").trim() ? r.name : "QA unnamed"),
        mine: (r) => r.ruler_user_id === req.user?.id,
        ownerOf: (r) => _rulerHandle(r.ruler_user_id),
      });
      res.json({ ok: true, kingdoms: kept.map((r) => presentKingdom(db, r)), hiddenTestRecords: hidden });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  // POST /api/kingdoms — body: { name, worldId, regionPolygon, hqDistrictId?, storylineId? }
  router.post("/", requireAuth, (req, res) => {
    try {
      const { name, worldId, regionPolygon, hqDistrictId, storylineId } = req.body || {};
      const result = foundKingdom(db, {
        rulerId: req.user.id,
        worldId: worldId ? String(worldId).slice(0, 64) : "concordia-hub",
        regionPolygon,
        name: String(name || "").trim().slice(0, 80),
        storylineId, hqDistrictId,
      });
      if (!result.ok && result.error === "ruler_and_name_required") {
        return res.status(400).json(result);
      }
      if (result.ok && realtimeEmit) {
        try { realtimeEmit("kingdom:founded", { kingdomId: result.kingdomId, rulerId: req.user.id, worldId, name: result.ok ? String(name || "").trim() : name }); }
        catch { /* ok */ }
      }
      res.json(result);
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  // GET /api/kingdoms/:id
  router.get("/:id", requireAuth, (req, res) => {
    try {
      const k = getKingdom(db, req.params.id);
      if (!k) return res.status(404).json({ ok: false, error: "kingdom_not_found" });
      const decrees  = listDecrees(db, req.params.id, { activeOnly: false });
      const rawResidents = listResidents(db, req.params.id);
      const mine = rawResidents.find((r) => r.user_id === req.user.id);
      const residents = rawResidents.map((r) => presentResident(db, r));
      res.json({
        ok: true,
        kingdom: presentKingdom(db, k),
        decrees,
        residents,
        viewer: { resident: !!mine, role: mine?.role || null },
      });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  // POST /api/kingdoms/:id/decree — body: { decreeKind, parameters?, durationMs? }
  router.post("/:id/decree", requireAuth, async (req, res) => {
    try {
      const k = getKingdom(db, req.params.id);
      if (!k) return res.status(404).json({ ok: false, error: "kingdom_not_found" });
      if (k.ruler_user_id !== req.user.id) {
        return res.status(403).json({ ok: false, error: "not_ruler" });
      }
      const { decreeKind, parameters, durationMs } = req.body || {};
      const result = await enactDecree(db, req.params.id, decreeKind, parameters, {
        state, durationMs,
      });
      if (result.ok && realtimeEmit) {
        try {
          realtimeEmit("kingdom:decree-enacted", {
            kingdomId: req.params.id,
            decreeId: result.decreeId,
            decreeKind,
            activationState: result.activationState,
            alignmentScore: result.alignmentScore,
          });
        } catch { /* ok */ }
      }
      res.json(result);
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  // POST /api/kingdoms/:id/contest — body: { contestKind }
  router.post("/:id/contest", requireAuth, (req, res) => {
    try {
      const result = contestKingdom(db, req.params.id, req.user.id, req.body?.contestKind || "siege");
      if (result.ok && realtimeEmit) {
        try {
          realtimeEmit("kingdom:contested", {
            kingdomId: req.params.id, contestId: result.contestId,
            claimantId: req.user.id, contestKind: req.body?.contestKind || "siege",
          });
        } catch { /* ok */ }
      }
      res.json(result);
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  // POST /api/kingdoms/contests/:contestId/contribute — body: { amount }
  router.post("/contests/:contestId/contribute", requireAuth, (req, res) => {
    try {
      const amount = Math.max(0, Math.min(50, Number(req.body?.amount) || 1));
      res.json(contributeContestStrength(db, req.params.contestId, amount));
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  // POST /api/kingdoms/contests/:contestId/resolve
  router.post("/contests/:contestId/resolve", requireAuth, (req, res) => {
    try {
      const result = resolveContest(db, req.params.contestId);
      if (result.ok && realtimeEmit) {
        try { realtimeEmit("kingdom:fallen", { contestId: req.params.contestId, outcome: result.outcome }); }
        catch { /* ok */ }
      }
      res.json(result);
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  // PATCH /api/kingdoms/:id — ruler renames their kingdom (FIX-kingdoms-001)
  router.patch("/:id", requireAuth, (req, res) => {
    try {
      const result = updateKingdom(db, req.params.id, req.user.id, { name: req.body?.name });
      if (!result.ok && result.error === "kingdom_not_found") return res.status(404).json(result);
      if (!result.ok && result.error === "not_ruler") return res.status(403).json(result);
      if (!result.ok) return res.status(400).json(result);
      res.json({ ok: true, kingdom: presentKingdom(db, result.kingdom) });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  // POST /api/kingdoms/:id/leave — a resident leaves (FIX-kingdoms-001)
  router.post("/:id/leave", requireAuth, (req, res) => {
    try {
      const result = leaveKingdom(db, req.params.id, req.user.id);
      if (!result.ok && result.error === "kingdom_not_found") return res.status(404).json(result);
      if (!result.ok) return res.status(400).json(result);
      res.json(result);
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  // POST /api/kingdoms/:id/abdicate — the ruler hands the crown over,
  // or dissolves the kingdom when no heir remains (FIX-kingdoms-001)
  router.post("/:id/abdicate", requireAuth, (req, res) => {
    try {
      const result = abdicateKingdom(db, req.params.id, req.user.id);
      if (!result.ok && result.error === "kingdom_not_found") return res.status(404).json(result);
      if (!result.ok && result.error === "not_ruler") return res.status(403).json(result);
      if (!result.ok) return res.status(400).json(result);
      if (result.ok && realtimeEmit) {
        try { realtimeEmit("kingdom:abdicated", { kingdomId: req.params.id, outcome: result.outcome }); } catch { /* ok */ }
      }
      res.json(result);
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  // DELETE /api/kingdoms/:id — the ruler dissolves the kingdom (FIX-kingdoms-001)
  router.delete("/:id", requireAuth, (req, res) => {
    try {
      const result = deleteKingdom(db, req.params.id, req.user.id);
      if (!result.ok && result.error === "kingdom_not_found") return res.status(404).json(result);
      if (!result.ok && result.error === "not_ruler") return res.status(403).json(result);
      if (!result.ok) return res.status(400).json(result);
      if (result.ok && realtimeEmit) {
        try { realtimeEmit("kingdom:dissolved", { kingdomId: req.params.id }); } catch { /* ok */ }
      }
      res.json(result);
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  // POST /api/kingdoms/:id/join
  router.post("/:id/join", requireAuth, (req, res) => {
    try {
      const role = req.body?.role && ["citizen", "noble", "guard"].includes(req.body.role)
        ? req.body.role : "citizen";
      res.json(joinKingdom(db, req.params.id, req.user.id, role));
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  // GET /api/kingdoms/at?worldId&x&z — locate kingdom at world coordinates
  router.get("/at/lookup", requireAuth, (req, res) => {
    try {
      const worldId = req.query?.worldId ? String(req.query.worldId) : "concordia-hub";
      const x = Number(req.query?.x);
      const z = Number(req.query?.z);
      if (!Number.isFinite(x) || !Number.isFinite(z)) {
        return res.status(400).json({ ok: false, error: "x_z_required" });
      }
      const k = pointInKingdom(db, worldId, x, z);
      res.json({ ok: true, kingdom: k });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  // GET /api/kingdoms/_meta/decree-kinds — exposes the catalog so UI can
  // populate the decree composer dropdown.
  router.get("/_meta/decree-kinds", requireAuth, (_req, res) => {
    res.json({ ok: true, kinds: DECREE_KINDS });
  });

  return router;
}
