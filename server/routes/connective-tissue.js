/**
 * Connective Tissue Routes
 *
 * Unified API surface that wires the economy engine into every lens.
 * Covers: tipping, bounties, merit credit, DTU creation/publish/list,
 * CRETI scoring, DTU compression, fork mechanism, preview system,
 * cross-lens search, emergent/bot auth, and loan eligibility.
 */

import { Router } from "express";
import {
  tipContent, postBounty, claimBounty,
  awardMeritCredit, getMeritCredit, checkLoanEligibility,
  purchaseDTU,
} from "../economy/lens-economy-wiring.js";
import {
  createDTU, listDTU, recalculateCRETI,
  compressToDMega, compressToHyper,
  forkDTU, getForkTree, getDTUPreview,
  searchDTUs,
} from "../economy/dtu-pipeline.js";
import {
  registerEmergent, registerBot, authenticateBot,
  checkLensAccess, listEntities,
} from "../economy/emergent-auth.js";
import { validateBody, tipSchema, bountyCreateSchema, bountyClaimSchema, purchaseSchema } from "../lib/validators/mutation-schemas.js";
import { admitCitizenCreation, recordCitizenCreation } from "../lib/citizen-policy.js";

export default function connectiveTissueRoutes({ db, requireAuth }) {
  const router = Router();

  // Security audit 2026-07-30: every money-moving route below read the
  // FUNDS-SOURCE identity (tipperId / posterId / claimerId / buyerId)
  // straight off the request body, with requireAuth() only checking that
  // *some* session was valid — never that it belonged to the id footing the
  // bill. executeTransfer() (economy/transfer.js) has no caller-identity
  // check of its own by design (it trusts whoever calls it), so this was
  // the only place the check could happen, and it wasn't happening: any
  // authenticated account could drain any OTHER user's wallet by tipping
  // itself (tipperId: <victim>, creatorId: <attacker>), escrow a victim's
  // funds into a bounty only the attacker could later claim (posterId:
  // <victim>), buy a "purchase" that pays the victim's coins into the
  // attacker's own account (buyerId: <victim>), or — worst of the four,
  // since it needs no setup at all — claim ANY open bounty's full escrowed
  // reward by copying its id + real posterId straight off the public GET
  // /bounties listing and supplying an arbitrary claimerId + solutionDtuId,
  // since claimBounty() never checked the claimer's identity or the
  // solution at all. Fixed by requiring each of these fields equal the
  // authenticated req.user.id — the body field stays required (some
  // callers, e.g. future service-to-service use, may still want it
  // explicit) but must now match, or the request is rejected before any
  // transfer executes.
  function requireSelf(bodyField, label) {
    return (req, res, next) => {
      const claimed = req.body?.[bodyField];
      if (!claimed) return next(); // let the existing "missing field" 400 downstream handle it
      const actual = req.user?.id;
      // AUTH_MODE=public (local-first single-user mode) is a real,
      // supported deployment shape where requireAuth() intentionally
      // `next()`s without ever setting req.user — mirrors the same
      // "skipped in AUTH_MODE=public" exception dtu.delete's ownership
      // check documents in server.js. If requireAuth() already let the
      // request through with no req.user, that is that mode, not a gap
      // this middleware should override — there's only one real user in
      // that deployment, so any claimed id is the legitimate one.
      if (!actual) return next();
      if (claimed !== actual) {
        return res.status(403).json({ ok: false, error: `unauthorized: ${label} must be your own user id` });
      }
      next();
    };
  }

  // ── TIPPING ────────────────────────────────────────────────────────

  router.post("/tip", requireAuth(), validateBody(tipSchema), requireSelf("tipperId", "tipperId"), async (req, res) => {
    try {
      const { tipperId, creatorId, contentId, contentType, lensId, amount } = req.body;
      if (!tipperId || !creatorId || !contentId || !contentType || !lensId || amount == null) {
        return res.status(400).json({ error: "Missing required fields: tipperId, creatorId, contentId, contentType, lensId, amount" });
      }
      const result = await tipContent(db, {
        tipperId, creatorId, contentId, contentType, lensId, amount,
        requestId: req.requestId, ip: req.ip,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // ── BOUNTIES ───────────────────────────────────────────────────────

  router.post("/bounties", requireAuth(), validateBody(bountyCreateSchema), requireSelf("posterId", "posterId"), async (req, res) => {
    try {
      const { posterId, title, description, lensId, amount, tags, expiresAt } = req.body;
      if (!posterId || !title || !lensId || amount == null) {
        return res.status(400).json({ error: "Missing required fields: posterId, title, lensId, amount" });
      }
      const result = await postBounty(db, {
        posterId, title, description, lensId, amount, tags, expiresAt,
        requestId: req.requestId, ip: req.ip,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // Audit 1 D3: awarding a bounty is the POSTER's act. The authenticated
  // actor must be the poster (requireSelf on posterId); claimerId is the
  // recipient the poster awards. Previously the claimer was bound to the
  // actor and posterId was copyable from GET /bounties, so anyone could
  // claim any open escrow to themselves. AUTH_MODE=public (no req.user,
  // single-user) keeps the documented requireSelf exception.
  router.post("/bounties/:bountyId/claim", requireAuth(), validateBody(bountyClaimSchema), requireSelf("posterId", "posterId"), async (req, res) => {
    try {
      const { claimerId, posterId, solutionDtuId } = req.body;
      if (!claimerId || !posterId || !solutionDtuId) {
        return res.status(400).json({ error: "Missing required fields: claimerId, posterId, solutionDtuId" });
      }
      const result = await claimBounty(db, {
        bountyId: req.params.bountyId, claimerId, posterId,
        actorId: req.user?.id || posterId, solutionDtuId,
        requestId: req.requestId, ip: req.ip,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  router.get("/bounties", (req, res) => {
    try {
      const { lensId, status, limit, offset } = req.query;
      let sql = "SELECT * FROM bounties WHERE 1=1";
      const params = [];
      if (lensId) { sql += " AND lens_id = ?"; params.push(lensId); }
      if (status) { sql += " AND status = ?"; params.push(status); }
      else { sql += " AND status = 'OPEN'"; }
      sql += " ORDER BY created_at DESC LIMIT ? OFFSET ?";
      params.push(parseInt(limit) || 50, parseInt(offset) || 0);
      const bounties = db.prepare(sql).all(...params);
      res.json({ ok: true, bounties, count: bounties.length });
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // ── MERIT CREDIT ───────────────────────────────────────────────────

  router.get("/merit/:userId", (req, res) => {
    try {
      const result = getMeritCredit(db, req.params.userId);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // Private to the authenticated owner. The merit route above stays a
  // public read by product decision — do not add requireAuth to it. Gate 1 lists the
  // whole /api/connective-tissue prefix as public-read, so an anonymous
  // GET reaches this handler; requireAuth() is what 401s it (the /api/ct
  // mount already 401s at Gate 1). A path userId that is not req.user.id
  // — another member, or an id that does not exist — is the same 403,
  // and checkLoanEligibility is not called, so the body has no tier,
  // balance, or merit. AUTH_MODE=public leaves req.user unset after
  // requireAuth() (see requireSelf); that single-user mode may read the
  // path id. This module has no admin/sovereign bypass, and this route
  // does not add one.
  router.get("/loan-eligibility/:userId", requireAuth(), (req, res) => {
    try {
      const target = req.params.userId;
      const actual = req.user?.id;
      if (actual && target !== actual) {
        return res.status(403).json({
          ok: false,
          error: "unauthorized: loan eligibility must be your own user id",
        });
      }
      const result = checkLoanEligibility(db, actual || target);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // ── DTU CREATION & PUBLICATION ─────────────────────────────────────

  router.post("/dtu/create", requireAuth(), async (req, res) => {
    try {
      // creatorId is identity, never client input: force it (and drop any
      // owner override) to the authenticated user. Without req.user
      // (AUTH_MODE=public single-user mode) the body is left as-is, same as
      // requireSelf above.
      const body = { ...(req.body || {}) };
      if (req.user?.id) {
        body.creatorId = req.user.id;
        delete body.ownerId;
        delete body.owner_id;
        delete body.creator_id;
      }
      const result = await createDTU(db, body);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  router.post("/dtu/list", requireAuth(), async (req, res) => {
    try {
      const result = await listDTU(db, req.body);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  router.post("/dtu/purchase", requireAuth(), validateBody(purchaseSchema), requireSelf("buyerId", "buyerId"), async (req, res) => {
    try {
      const { buyerId, dtuId, sellerId, amount, lensId } = req.body;
      if (!buyerId || !dtuId || !sellerId || amount == null || !lensId) {
        return res.status(400).json({ error: "Missing required fields: buyerId, dtuId, sellerId, amount, lensId" });
      }
      const result = await purchaseDTU(db, {
        buyerId, dtuId, sellerId, amount, lensId,
        requestId: req.requestId, ip: req.ip,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // ── CRETI SCORING ──────────────────────────────────────────────────

  router.get("/dtu/:dtuId/creti", async (req, res) => {
    try {
      const result = await recalculateCRETI(db, req.params.dtuId);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  router.post("/dtu/:dtuId/creti/recalculate", requireAuth(), async (req, res) => {
    try {
      const result = await recalculateCRETI(db, req.params.dtuId);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // ── DTU COMPRESSION ────────────────────────────────────────────────

  router.post("/dtu/compress/mega", requireAuth(), async (req, res) => {
    try {
      const result = await compressToDMega(db, req.body);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  router.post("/dtu/compress/hyper", requireAuth(), async (req, res) => {
    try {
      const result = await compressToHyper(db, req.body);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // ── FORK MECHANISM ─────────────────────────────────────────────────

  router.post("/dtu/fork", requireAuth(), async (req, res) => {
    try {
      const result = await forkDTU(db, req.body);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  router.get("/dtu/:dtuId/forks", async (req, res) => {
    try {
      const result = await getForkTree(db, req.params.dtuId);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // ── PREVIEW SYSTEM ─────────────────────────────────────────────────

  router.get("/dtu/:dtuId/preview", async (req, res) => {
    try {
      const result = await getDTUPreview(db, req.params.dtuId);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // ── CROSS-LENS SEARCH ─────────────────────────────────────────────

  router.get("/search", async (req, res) => {
    try {
      const { q, lensId, tier, minCreti, maxPrice, sortBy, limit, offset } = req.query;
      const result = await searchDTUs(db, {
        query: q, lensId, tier,
        minCreti: minCreti ? parseInt(minCreti) : 0,
        maxPrice: maxPrice ? parseFloat(maxPrice) : undefined,
        sortBy: sortBy || "creti_score",
        limit: parseInt(limit) || 50,
        offset: parseInt(offset) || 0,
        // A4 Leg B: an authenticated caller's own canonical DTUs join
        // the results (owner-scoped inside searchDTUs); anonymous
        // requests keep the published-only behaviour exactly.
        callerId: req.user?.id || null,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // Phase Z4 — POST alias for the feed + social lenses which call
  // POST /search with a JSON body instead of GET with query params.
  // AUTH: public — read-only search; /api/connective-tissue is on publicReadPaths (mirrors the public GET /search).
  router.post("/search", async (req, res) => {
    try {
      const { q, query, lensId, tier, minCreti, maxPrice, sortBy, limit, offset } = req.body || {};
      const result = await searchDTUs(db, {
        query: query ?? q,
        lensId, tier,
        minCreti: minCreti != null ? parseInt(minCreti) : 0,
        maxPrice: maxPrice != null ? parseFloat(maxPrice) : undefined,
        sortBy: sortBy || "creti_score",
        limit: limit != null ? parseInt(limit) : 50,
        offset: offset != null ? parseInt(offset) : 0,
        callerId: req.user?.id || null,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // ── EMERGENT / BOT AUTH ────────────────────────────────────────────

  router.post("/emergent/register", requireAuth(), async (req, res) => {
    try {
      // Same creation gate as emergent.register (lib/citizen-policy.js).
      const gate = admitCitizenCreation(db, { actor: { userId: req.user?.id, role: req.user?.role } });
      if (!gate.ok) return res.status(403).json({ ok: false, error: gate.error });
      const result = await registerEmergent(db, req.body);
      if (result?.ok && gate.logAs) recordCitizenCreation(db, result.entity?.id, gate.logAs);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  router.post("/bot/register", requireAuth(), async (req, res) => {
    try {
      const result = await registerBot(db, req.body);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  router.post("/bot/auth", requireAuth(), async (req, res) => {
    try {
      if (!req.body.apiKey) {
        return res.status(400).json({ error: "Missing required field: apiKey" });
      }
      const result = await authenticateBot(db, req.body.apiKey);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  router.get("/entity/:entityId/access/:lensId", async (req, res) => {
    try {
      const result = await checkLensAccess(db, req.params.entityId, req.params.lensId);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  router.get("/entities", async (req, res) => {
    try {
      const { substrate, status, limit, offset } = req.query;
      const result = await listEntities(db, {
        substrate, status,
        limit: parseInt(limit) || 50,
        offset: parseInt(offset) || 0,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  return router;
}
