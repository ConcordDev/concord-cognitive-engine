/**
 * DTU routes — extracted from server.js
 * Registered directly on app (mixed prefixes)
 */
import path from "path";
import { asyncHandler } from "../lib/async-handler.js";
import { logAudit } from "../lib/audit-logger.js";
import logger from '../logger.js';
import { packDTUContainer, verifyContainerIntegrity } from "../lib/dtu-container.js";
import { validateRecipeByType, PERSONAL_DEFAULT_RECIPE_TYPES } from "../lib/dtu-validators/recipe-validators.js";
import { ctxMayReadDtu, viewerIdFromCtx, privateDtuHiddenFrom } from "../lib/dtu-read-access.js";
import { withPublicArtifact } from "../lib/artifact-access.js";

export default function registerDtuRoutes(app, { STATE, makeCtx, runMacro, dtuForClient, dtusArray, userVisibleDTUs, _withAck, _saveStateDebounced, validate, requireRole }) {

  /**
   * Map a macro denial onto an HTTP status. dtu.update/delete/assignCustody
   * return { ok:false, status: 401|403 } for auth failures. A bare
   * "unauthorized: ..." string is 403 so an older caller still can't look
   * like a success.
   */
  function respondDtuWrite(res, out) {
    if (out && out.ok === false) {
      const status = Number.isInteger(out.status)
        ? out.status
        : (typeof out.error === "string" && /^unauthorized\b/i.test(out.error) ? 403 : null);
      if (status && status >= 400 && status < 600) return res.status(status).json(out);
    }
    return res.json(out);
  }

  /** Parse limit/offset query params with sensible defaults and bounds. */
  function parsePagination(query, defaultLimit = 50, maxLimit = 200) {
    const limit = Math.max(1, Math.min(Number(query.limit) || defaultLimit, maxLimit));
    const offset = Math.max(0, Number(query.offset) || 0);
    return { limit, offset };
  }

  // CRETI-first DTU view (no raw JSON by default)
  app.get("/api/dtu_view/:id", (req, res) => {
    const id = req.params.id;
    const d = STATE.dtus.get(id);
    if (!d || !ctxMayReadDtu(req, d)) return res.status(404).json({ ok:false, error:"DTU not found" });
    return res.json({ ok:true, dtu: dtuForClient(d, { raw: req.query.raw === "1" }) });
  });


  // DTUs
  /** Sanitize macro errors: log full details server-side, return generic message to client. */
  function sanitizeMacroError(e, context) {
    const msg = String(e?.message || e);
    const isForbidden = msg.startsWith("forbidden");
    logger.error("macro_error", { context, error: msg, stack: e?.stack });
    const clientMsg = isForbidden ? "forbidden" : "An internal error occurred";
    return { status: isForbidden ? 403 : 500, clientMsg };
  }

  app.get("/api/dtus", asyncHandler(async (req, res) => {
    try {
      const ctx = makeCtx(req);
      const out = await runMacro("dtu","list",{
        q: req.query.q || req.query.search || "",
        tag: req.query.tag || req.query.tags || "",
        tier: req.query.tier || "any",
        limit: req.query.limit,
        offset: req.query.offset,
        scope: req.query.scope || null,
        mine: req.query.mine,
        owner: req.query.owner,
        domain: req.query.domain || null,
        kind: req.query.kind || null,
      }, ctx);
      // INC-141: list rows are the stored DTUs. Their artifact refs carry
      // absolute server disk paths; the wire copy drops them (same shape as
      // the single-DTU response). Storage is not mutated.
      if (out && Array.isArray(out.dtus)) {
        return res.json({ ...out, dtus: out.dtus.map(withPublicArtifact) });
      }
      res.json(out);
    } catch (e) {
      const { status, clientMsg } = sanitizeMacroError(e, "dtu.list");
      res.status(status).json({ ok: false, error: clientMsg });
    }
  }));
  // ── DTU Stats ─────────────────────────────────────────────────────────
  // Delegates to the dtu.stats macro so the REST endpoint and the
  // macro dispatcher return the exact same shape. Previously this
  // had its own inline computation that could drift from any
  // dtu.stats macro we later added.
  app.get("/api/dtus/stats", async (req, res) => {
    try {
      const ctx = makeCtx(req);
      const result = await runMacro("dtu", "stats", {}, ctx);
      res.json(result);
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // ── Shadow DTU Pending ───────────────────────────────────────────────
  // Stability audit (2026-07-20) — restricted to admin/sovereign. Global,
  // system-internal data (all shadow DTUs above a momentum/richness
  // threshold — not user-scoped), and previously had NO auth middleware at
  // all (genuinely public, unauthenticated). Exclusively consumed by
  // command-center (verified: no other frontend consumer anywhere in the
  // app). Falls back to a no-op passthrough if requireRole wasn't injected
  // (defensive — matches this file's existing dependency-injection style).
  const _requireSovereign = requireRole ? requireRole("admin", "sovereign") : (_req, _res, next) => next();
  app.get("/api/dtus/shadow/pending", _requireSovereign, (req, res) => {
    try {
      const shadows = STATE.shadowDtus ? Array.from(STATE.shadowDtus.values()) : [];
      // Candidates: shadow DTUs with enough momentum/richness to potentially promote
      const candidates = shadows
        .filter(d => (d.momentum || 0) > 0 || (d.richness || 0) > 0.3)
        .map(d => ({
          dtuId: d.id,
          title: d.title || d.id,
          momentum: d.momentum || 0,
          richness: d.richness || 0,
          uniqueUsers: d.uniqueUsers || 0,
          interactionCount: d.interactionCount || d.interactions || 0,
        }))
        .sort((a, b) => b.momentum - a.momentum)
        .slice(0, 100);
      // Pending shadows: all shadow DTUs
      const pendingShadows = shadows
        .map(d => ({
          id: d.id,
          title: d.title || d.id,
          tier: d.tier || "shadow",
          kind: d.kind || "unknown",
          richness: d.richness || 0,
          ttlDays: d.ttlDays || 0,
          tags: d.tags || [],
          createdAt: d.createdAt || null,
        }))
        .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""))
        .slice(0, 200);
      res.json({ ok: true, candidates, pendingShadows });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // ── DTU Promotion Queue ──────────────────────────────────────────────
  app.get("/api/dtus/promotion/queue", asyncHandler(async (req, res) => {
    try {
      const m = await import("../emergent/promotion-pipeline.js").catch(() => null);
      if (m && typeof m.getQueue === "function") {
        return res.json(m.getQueue());
      }
      // Fallback: derive queue from shadow DTUs with high momentum
      const shadows = STATE.shadowDtus ? Array.from(STATE.shadowDtus.values()) : [];
      const queue = shadows
        .filter(d => (d.momentum || 0) > 0.5 || (d.richness || 0) > 0.6)
        .map(d => ({
          id: d.id,
          artifactName: d.title || d.id,
          fromStage: d.tier || "shadow",
          toStage: "micro",
          status: "pending",
          requestedAt: d.updatedAt || d.createdAt || new Date().toISOString(),
        }))
        .slice(0, 50);
      res.json({ ok: true, queue });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  }));

  // Literal one-segment GETs must be registered before /api/dtus/:id.
  // Express matches in registration order. These three used to sit after
  // that param route (shadow later in this function; recent and search in
  // helpers-extended.js, which server.js mounts afterward), so live
  // requests for them hit dtu.get and returned 404 "DTU not found".
  app.get("/api/dtus/shadow", asyncHandler(async (req, res) => {
    const out = await runMacro("dtu", "listShadow", { limit: req.query.limit, q: req.query.q }, makeCtx(req));
    return res.json(out);
  }));

  app.get("/api/dtus/recent", asyncHandler(async (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 20, 100);
    const all = dtusArray()
      .filter(d => ctxMayReadDtu(req, d))
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    res.json({ ok: true, dtus: all.slice(0, limit).map(d => ({ id: d.id, title: d.title, tier: d.tier, domain: d.domain, createdAt: d.createdAt })) });
  }));

  app.get("/api/dtus/search", asyncHandler(async (req, res) => {
    // FIX-search-001 (re-walk repair): this handler registers before the
    // substrate route in server.js, so it IS the live /api/dtus/search.
    // It must search the same pool as /api/search — the viewer's local
    // universe DTUs plus readable global DTUs — over the same fields.
    // The prior body searched STATE.dtus title/summary/tags only, so
    // local substrate hits (the panel's whole point) returned total 0.
    const rawQ = String(req.query.q || "").trim();
    if (!rawQ) return res.json({ ok: true, results: [], total: 0 });
    const terms = rawQ.toLowerCase().split(/\s+/).filter(t => t.length >= 2);
    if (terms.length === 0) return res.json({ ok: true, results: [], total: 0 });
    const { limit, offset } = parsePagination(req.query, 30, 200);
    const searchScope = req.query.scope;
    const domain = req.query.domain;
    const ctx = makeCtx(req);
    const userId = viewerIdFromCtx(ctx);
    const pool = new Map();
    const localIds = new Set();
    if (searchScope !== "global" && userId) {
      const universe = STATE.userUniverses?.get?.(userId) || null;
      if (universe?.localDTUs?.size > 0) {
        for (const [id, dtu] of universe.localDTUs) {
          pool.set(id, dtu);
          localIds.add(id);
        }
      }
    }
    if (searchScope !== "local") {
      for (const dtu of dtusArray()) {
        if (pool.has(dtu.id)) continue;
        const dtuOwner = dtu.ownerId || "system";
        const vis = dtu.visibility || dtu.meta?.visibility;
        const inGlobalPool = dtuOwner === "system" || dtuOwner === "anon" || dtuOwner === userId ||
          vis === "published" || vis === "public";
        if (inGlobalPool && ctxMayReadDtu(req, dtu)) pool.set(dtu.id, dtu);
      }
    }
    const scored = [];
    for (const [id, dtu] of pool) {
      if (domain && !(dtu.tags || []).includes(domain)) continue;
      const searchable = [
        dtu.title || "",
        (dtu.tags || []).join(" "),
        dtu.cretiHuman || "",
        dtu.human?.summary || "",
        (dtu.human?.bullets || []).join(" "),
        (dtu.core?.claims || []).join(" ").slice(0, 500),
        (dtu.core?.definitions || []).join(" ").slice(0, 500),
        dtu.notes || "",
      ].join(" ").toLowerCase();
      const matchCount = terms.filter(t => searchable.includes(t)).length;
      if (matchCount === 0) continue;
      const tierBoost = dtu.tier === "hyper" ? 0.15 : dtu.tier === "mega" ? 0.10 : 0;
      scored.push({
        id: dtu.id,
        title: dtu.title,
        content: (dtu.cretiHuman || dtu.human?.summary || "").slice(0, 200),
        tags: dtu.tags || [],
        kind: dtu.tier || undefined,
        domain: dtu.domain,
        source: localIds.has(id) ? "local" : "global",
        createdAt: dtu.createdAt,
        _relevance: Math.min(matchCount / terms.length + tierBoost, 1),
      });
    }
    scored.sort((a, b) => b._relevance - a._relevance);
    const results = scored.slice(offset, offset + limit).map(({ _relevance, ...hit }) => hit);
    res.json({ ok: true, results, total: scored.length, limit, offset });
  }));

  // Literal segment: must precede /api/dtus/:id so "mine" is not parsed as a DTU id.
  app.get("/api/dtus/mine", asyncHandler(async (req, res) => {
    try {
      const ctx = makeCtx(req);
      const { limit, offset } = parsePagination(req.query, 50, 200);
      const out = await runMacro("dtu", "list", {
        mine: true,
        limit,
        offset,
        q: req.query.q || "",
        tag: req.query.tag || "",
        tier: req.query.tier || "any",
        scope: req.query.scope || null,
        domain: req.query.domain || null,
        kind: req.query.kind || null,
      }, ctx);
      if (out && Array.isArray(out.dtus)) {
        return res.json({ ...out, dtus: out.dtus.map(withPublicArtifact) });
      }
      res.json(out);
    } catch (e) {
      const { status, clientMsg } = sanitizeMacroError(e, "dtu.list");
      res.status(status).json({ ok: false, error: clientMsg });
    }
  }));

  app.get("/api/dtus/:id", asyncHandler(async (req, res) => {
    try {
      const ctx = makeCtx(req);
      // INC-SWEEP research F8 — anon + private/hidden DTU → 401 AUTH_REQUIRED
      // (align with lens macros). Other-user / missing stay 404; no body leak.
      const id = req.params.id;
      const existing = STATE.dtus?.get?.(id) || null;
      const viewerId = viewerIdFromCtx(ctx);
      if (existing && !viewerId && privateDtuHiddenFrom(existing, viewerId)) {
        return res.status(401).json({
          ok: false,
          error: "Login required",
          code: "AUTH_REQUIRED",
        });
      }
      const out = await runMacro("dtu", "get", { id }, ctx);
      if (!out.ok) return res.status(404).json(out);
      res.json(out);
    } catch (e) {
      const { status, clientMsg } = sanitizeMacroError(e, "dtu.get");
      res.status(status).json({ ok: false, error: clientMsg });
    }
  }));
  // Real ancestor/descendant chain for the DTUDetailView "Lineage" tab —
  // delegates to the dtu.lineage macro (one-hop lineage edges + the
  // royalty_lineage citation graph) so the REST endpoint and the macro
  // dispatcher can't drift, matching the dtu.stats endpoint's pattern above.
  app.get("/api/dtus/:id/lineage", asyncHandler(async (req, res) => {
    try {
      const ctx = makeCtx(req);
      const out = await runMacro("dtu", "lineage", { id: req.params.id }, ctx);
      if (!out.ok) return res.status(out.error === "DTU not found" ? 404 : 500).json(out);
      res.json(out);
    } catch (e) {
      const { status, clientMsg } = sanitizeMacroError(e, "dtu.lineage");
      res.status(status).json({ ok: false, error: clientMsg });
    }
  }));

  app.post("/api/dtus", validate("dtuCreate"), asyncHandler(async (req, res) => {
    try {
      const ctx = makeCtx(req);
      // Persist and respond first; enrichment that scans existing
      // records runs from the post-processing queue. The flag lives on
      // the server-made ctx so a request body cannot set it, and the
      // response shape is unchanged.
      ctx.deferDtuPostProcessing = true;
      const body = req.body || {};

      // v2.0 recipe substrate: validate the new recipe DTU types and
      // default their scope to 'personal' so the sovereignty invariant
      // (`personal_dtus_never_leak`) protects them automatically. Users can
      // explicitly publish via POST /api/personal-locker/dtus/:id/list-on-marketplace.
      const metaType = body?.meta?.type;
      if (metaType) {
        const recipeCheck = validateRecipeByType(metaType, body?.meta || {});
        if (!recipeCheck.ok) {
          return res.status(400).json({ ok: false, error: `recipe_invalid:${recipeCheck.error}` });
        }
        if (PERSONAL_DEFAULT_RECIPE_TYPES.has(metaType) && !body.scope) {
          body.scope = "personal";
        }
      }

      const out = await runMacro("dtu","create", body, ctx);

      // ── Daily DTU soft cap warning (Category 5: Operational) ──────────
      // Non-blocking: the DTU is still created, but warn the user if they
      // are approaching or exceeding the daily soft cap.
      const DAILY_DTU_SOFT_CAP = 200;
      const userId = ctx?.actor?.id || ctx?.actor?.userId || req.body?.authorId || "anon";
      const todayKey = new Date().toISOString().slice(0, 10);
      if (!STATE._dailyDtuRouteCount) STATE._dailyDtuRouteCount = {};
      if (!STATE._dailyDtuRouteCount[todayKey]) STATE._dailyDtuRouteCount = { [todayKey]: {} };
      if (!STATE._dailyDtuRouteCount[todayKey][userId]) STATE._dailyDtuRouteCount[todayKey][userId] = 0;
      STATE._dailyDtuRouteCount[todayKey][userId]++;
      const dayCount = STATE._dailyDtuRouteCount[todayKey][userId];

      if (out.ok && dayCount > DAILY_DTU_SOFT_CAP) {
        out.warning = `Daily DTU soft cap exceeded: ${dayCount}/${DAILY_DTU_SOFT_CAP} DTUs created today`;
      }

      res.json(out);
    } catch (e) {
      const { status, clientMsg } = sanitizeMacroError(e, "dtu.create");
      res.status(status).json({ ok: false, error: clientMsg });
    }
  }));
  app.post("/api/dtus/saveSuggested", asyncHandler(async (req, res) => {
    try {
      const ctx = makeCtx(req);
      const out = await runMacro("dtu","saveSuggested", req.body || {}, ctx);
      res.json(out);
    } catch (e) {
      const { status, clientMsg } = sanitizeMacroError(e, "dtu.saveSuggested");
      res.status(status).json({ ok: false, error: clientMsg });
    }
  }));

  // DTU maintenance
  app.post("/api/dtus/dedupe", asyncHandler(async (req,res)=> {
    const out = await runMacro("dtu","dedupeSweep", req.body||{}, makeCtx(req));
    return res.json(_withAck(out, req, ["dtus","state","logs"], ["/api/dtus","/api/state/latest","/api/logs"], null, { panel: "dtus_dedupe" }));
  }));
  app.get("/api/megas", (req,res)=> {
    const { limit, offset } = parsePagination(req.query);
    const tier = "mega";
    const all = userVisibleDTUs(req.user?.id || null).filter(d => d.tier===tier).sort((a,b)=> (b.updatedAt||b.createdAt||"").localeCompare(a.updatedAt||a.createdAt||""));
    const out = all.slice(offset, offset + limit);
    res.json({ ok:true, megas: out, total: all.length, limit, offset });
  });
  app.get("/api/hypers", (req,res)=> {
    const { limit, offset } = parsePagination(req.query);
    const all = userVisibleDTUs(req.user?.id || null).filter(d => d.tier==="hyper").sort((a,b)=> (b.updatedAt||b.createdAt||"").localeCompare(a.updatedAt||a.createdAt||""));
    const out = all.slice(offset, offset + limit);
    res.json({ ok:true, hypers: out, total: all.length, limit, offset });
  });

  // Admin custody — set visibility and owner on existing DTUs by id.
  // Registered before /api/dtus/:id so "admin" is not captured as an id
  // by a later param route of the same method. Owner/admin/founder
  // required. The macro re-checks the role, audit-logs, and persists
  // through upsertDTU. dryRun writes nothing.
  const _requireCustodyAdmin = requireRole
    ? requireRole("owner", "admin", "founder")
    : ((req, res) => res.status(403).json({ ok: false, error: "Insufficient permissions" }));
  app.post("/api/dtus/admin/custody", _requireCustodyAdmin, asyncHandler(async (req, res) => {
    const out = await runMacro("dtu", "assignCustody", req.body || {}, makeCtx(req));
    return respondDtuWrite(res, out);
  }));

  // Extended DTU endpoints
  app.put("/api/dtus/:id", validate("dtuUpdate"), asyncHandler(async (req, res) => {
    const out = await runMacro("dtu", "update", { id: req.params.id, ...req.body }, makeCtx(req));
    return respondDtuWrite(res, out);
  }));

  // PATCH is an alias for PUT — frontend client.ts sends PATCH for partial updates
  app.patch("/api/dtus/:id", asyncHandler(async (req, res) => {
    const out = await runMacro("dtu", "update", { id: req.params.id, ...req.body }, makeCtx(req));
    return respondDtuWrite(res, out);
  }));

  app.delete("/api/dtus/:id", asyncHandler(async (req, res) => {
    const ctx = makeCtx(req);
    const out = await runMacro("dtu", "delete", { id: req.params.id }, ctx);

    if (out.ok) {
      const actor = ctx?.actor?.id || ctx?.actor?.userId || req.user?.id || "anon";
      logAudit(actor, "dtu.delete", req.params.id, {
        ip: req.ip,
        userAgent: req.headers["user-agent"],
      });
    }

    return respondDtuWrite(res, out);
  }));

  app.post("/api/dtus/cluster", asyncHandler(async (req, res) => {
    const out = await runMacro("dtu", "cluster", req.body, makeCtx(req));
    return res.json(_withAck(out, req, ["dtus"], ["/api/dtus"], null, { panel: "cluster" }));
  }));

  app.post("/api/dtus/reconcile", asyncHandler(async (req, res) => {
    const out = await runMacro("dtu", "reconcile", req.body, makeCtx(req));
    return res.json(_withAck(out, req, ["dtus", "state"], ["/api/dtus", "/api/state/latest"], null, { panel: "reconcile" }));
  }));

  app.post("/api/dtus/define", asyncHandler(async (req, res) => {
    const out = await runMacro("dtu", "define", req.body, makeCtx(req));
    return res.json(_withAck(out, req, ["dtus"], ["/api/dtus"], null, { panel: "define" }));
  }));

  app.post("/api/dtus/gap-promote", asyncHandler(async (req, res) => {
    const out = await runMacro("dtu", "gapPromote", req.body, makeCtx(req));
    return res.json(_withAck(out, req, ["dtus", "state"], ["/api/dtus", "/api/state/latest"], null, { panel: "gap_promote" }));
  }));

  // Sync a global DTU into the user's local inventory
  app.post("/api/dtus/sync-from-global", asyncHandler(async (req, res) => {
    try {
      const ctx = makeCtx(req);
      const out = await runMacro("dtu", "syncFromGlobal", req.body || {}, ctx);
      if (!out.ok) return res.status(out.error === "Authentication required to sync DTUs" ? 401 : 400).json(out);
      res.json(out);
    } catch (e) {
      const msg = String(e?.message || e);
      res.status(500).json({ ok: false, error: msg });
    }
  }));

  app.get("/api/definitions", (req, res) => {
    const { limit, offset } = parsePagination(req.query);
    const all = userVisibleDTUs(req.user?.id || null).filter(d =>
      (d.tags || []).includes("definition") ||
      /^def(inition)?:/i.test(d.title || "")
    );
    const dtus = all.slice(offset, offset + limit);
    return res.json({ ok: true, definitions: dtus, total: all.length, limit, offset });
  });

  app.get("/api/definitions/:term", (req, res) => {
    const term = String(req.params.term || "").toLowerCase();
    const dtu = userVisibleDTUs(req.user?.id || null).find(d =>
      ((d.tags || []).includes("definition") || /^def(inition)?:/i.test(d.title || "")) &&
      (d.meta?.term || "").toLowerCase() === term
    );
    if (!dtu) return res.status(404).json({ ok: false, error: "Definition not found" });
    return res.json({ ok: true, definition: dtu });
  });

  // GET /api/dtu/:id/export — pack a DTU as a portable container archive
  app.get("/api/dtu/:id/export", asyncHandler(async (req, res) => {
    const dtu = dtusArray().find(d => d.id === req.params.id);
    if (!dtu || !ctxMayReadDtu(req, dtu)) return res.status(404).json({ ok: false, error: "DTU not found" });
    const artifactRootDir = path.join(process.cwd(), "data", "artifacts");
    const containerPath = await packDTUContainer(dtu, artifactRootDir);
    res.download(containerPath, `dtu-${req.params.id}.tar.gz`, err => {
      if (err) logger.debug("[dtus] export download error", { err: err?.message });
    });
  }));

  // GET /api/dtu/:id/verify-container — verify integrity of a DTU container
  app.get("/api/dtu/:id/verify-container", asyncHandler(async (req, res) => {
    // DTU ids are slug-only; rejecting non-slug input neutralises path traversal
    // (eg "../../../etc/passwd") before the segment reaches path.join.
    const id = req.params.id;
    if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      return res.status(400).json({ ok: false, error: "invalid DTU id" });
    }
    const artifactRoot = path.resolve(process.cwd(), "data", "artifacts");
    const containerPath = path.resolve(artifactRoot, `dtu-${id}.tar.gz`);
    if (!containerPath.startsWith(artifactRoot + path.sep)) {
      return res.status(400).json({ ok: false, error: "invalid container path" });
    }
    const result = await verifyContainerIntegrity(containerPath);
    res.json({ ok: true, ...result });
  }));
}
