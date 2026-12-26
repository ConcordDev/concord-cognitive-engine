/**
 * System routes — extracted from server.js
 * Covers: health, ready, metrics, status, backup, time, weather, state/latest,
 *         LLM pipeline, quality-pipeline, root, stats, health/capabilities,
 *         health/deep, api/metrics (chicken2), DTU paginated, openapi, docs,
 *         search/indexed, search/dsl, search/reindex, global/search
 */
import { asyncHandler } from "../lib/async-handler.js";
import { validateBody, llmGenerateSchema } from "../lib/validators/mutation-schemas.js";
import logger from '../logger.js';
import { assertSessionAccessible } from "../lib/session-access.js";
import { getCurrentLagMs } from "../lib/event-loop-pressure.js";
import { getSustainedLagMs } from "../lib/event-loop-pressure.js";
import { getShedLagMs } from "../lib/request-admission.js";
import { noteAdmittingTransition } from "../lib/request-admission.js";
import { getHostIdentity } from "../lib/host-profile.js";
import { getMemorySnapshot } from "../lib/heap-limit.js";
import { resolveBuildSha } from "../lib/build-sha.js";
import { callerIsPrivate } from "./heartbeat-worker.js";
import { viewerCanSeeBrainUrls } from "../lib/brain-status-public.js";
import { engineFleetReport } from "../lib/conkay/engines/index.js";
import { dtuMatchesQuery, shapePaginatedBody, dtuListedOwner, tagFilterTerms, dtuMatchesTagFilter } from "../lib/dtu-list-source.js";
import { viewerIdFromCtx } from "../lib/dtu-read-access.js";
import { filterVisibleSearchHits, searchCandidateLimit } from "../lib/dtu-search-hits.js";

export default function registerSystemRoutes(app, {
  STATE,
  makeCtx,
  runMacro,
  requireRole,
  db,
  MACROS,
  VERSION,
  PORT,
  NODE_ENV,
  getLLMReady,
  LLM_MODEL_FAST,
  LLM_MODEL_SMART,
  SEED_INFO,
  STATE_DISK,
  USE_SQLITE_STATE,
  ENV_VALIDATION,
  AUTH_MODE,
  CAPS,
  JWT_SECRET,
  AUTH_USES_JWT,
  AUTH_USES_APIKEY,
  AuthDB,
  rateLimiter,
  helmet,
  normalizeText,
  nowISO,
  clamp,
  userVisibleDTUs,
  isShadowDTU,
  _saveStateDebounced,
  listDomains,
  getLLMPipelineStatus,
  setLLMPipelineMode,
  llmPipeline,
  getTimeInfo,
  getWeather,
  createBackup,
  listBackups,
  restoreBackup,
  ensureOrganRegistry,
  ensureQueues,
  _getPatternHistory,
  classifyDomain,
  _inferQueryIntent,
  CRETI_PROJECTION_RULES,
  searchIndexed,
  paginateResults,
  _auditLog,
  AUDIT_LOG,
  computeSubstrateStats,
  getDbStatus,
}) {

  // ---- Root ----
  app.get("/", (req, res) => res.json({ ok:true, name:"Concord v2 Macro\u2011Max", version: VERSION }));

  // ---- robots.txt ----
  // Public knowledge (DTUs, lenses, search) is open \u2014 let AI crawlers index it.
  // Personal user data paths are blocked for all bots.
  app.get("/robots.txt", (_req, res) => {
    res.type("text/plain").send([
      "User-agent: *",
      "Crawl-delay: 5",
      "# Personal data \u2014 never crawl",
      "Disallow: /api/auth/",
      "Disallow: /api/admin/",
      "Disallow: /api/personal-locker/",
      "Disallow: /api/initiative/settings",
      "Disallow: /api/initiative/history",
      "Disallow: /api/initiative/pending",
      "Disallow: /api/learning/earnings/",
      "Disallow: /api/learning/submissions/",
      "Disallow: /api/learning/cohort/mine",
      "Disallow: /api/learning/credential/me/",
      "Disallow: /api/economy/wallet/",
      "Disallow: /api/wagers/",
      "Disallow: /api/channels/settings",
      "# Public knowledge is welcome",
      "Allow: /api/dtus",
      "Allow: /api/search",
      "Allow: /api/lenses",
      "Allow: /api/knowledge",
      "Allow: /api/learning/",
      "",
    ].join("\n"));
  });

  // ---- Health & Readiness ----
  // Resolved once here (boot), never per request: the git sha of the running tree.
  const BUILD_SHA = resolveBuildSha();
  app.get("/health", (req, res) => {
    // LIVENESS probe: "is the process alive and responding?" — nothing more. It must
    // NOT 503 on a DB blip or memory use, or the orchestrator restart-loops a healthy
    // server (esp. with the 32GB-heap deploy where the old 1700MB gate fired constantly).
    // Dependency health lives in /ready (readiness); deep checks in the sub-endpoints.
    // The DB/memory fields below are diagnostic-only (do not affect the 200).
    const checks = { server: true };
    if (db) {
      try {
        const row = db.prepare("SELECT 1 AS ok").get();
        checks.database = Boolean(row?.ok);
      } catch {
        checks.database = false; // diagnostic only — does NOT fail liveness
      }
    } else {
      checks.database = "no_db";
    }
    // Only this machine, the private network or a signed-in operator sees the
    // details. The visitor's address rides in a header behind the local proxies.
    if (!callerIsPrivate(req) && !viewerCanSeeBrainUrls(req.user)) {
      return res.status(200).json({ status: checks.database === false ? "unhealthy" : "healthy" });
    }
    // INC-149: report REAL memory. heapUsed/heapTotal alone hid that the process
    // was ~3 GB from its V8 ceiling; the old limit fallback (32768) was wrong too.
    const mem = getMemorySnapshot();
    checks.memoryMB = { used: mem.heapUsedMB, total: mem.heapTotalMB, rss: mem.rssMB, external: mem.externalMB, arrayBuffers: mem.arrayBuffersMB, heapLimit: mem.heapLimitMB, heapUsedPct: mem.heapUsedPct };
    if (mem.heapUsedPct != null && mem.heapUsedPct >= 85) checks.memoryPressure = true;
    const dbStatus = typeof getDbStatus === 'function' ? getDbStatus() : {};
    checks.postgres = { connected: !!dbStatus.pgPool, status: dbStatus.pgPool ? 'connected' : 'sqlite-primary', optional: true };
    checks.redis = { connected: !!dbStatus.redisClient, status: dbStatus.redisClient ? 'connected' : 'in-memory-fallback' };
    checks.saveFailures = STATE._saveFailures || 0;

    // Per-brain LLM availability — surfaces Ollama reachability so an
    // operator hitting /health sees at a glance which models are online
    // without a separate /api/brain/health round-trip. The `enabled`
    // flag is maintained by initFiveBrains() probe + /api/brain/health
    // recovery loop. We do NOT mark `healthy=false` if a brain is down;
    // brains have deterministic fallbacks and a missing brain shouldn't
    // page the on-call. Synthetic monitoring should alert on the brain-
    // specific endpoint instead.
    const BRAIN = globalThis._concordBRAIN;
    if (BRAIN && typeof BRAIN === 'object') {
      const brains = {};
      for (const [name, brain] of Object.entries(BRAIN)) {
        if (!brain || typeof brain !== 'object') continue;
        brains[name] = {
          enabled: !!brain.enabled,
          model: brain.model || null,
          url: brain.url || null,
        };
      }
      checks.brains = brains;
    }

    // Always 200 — liveness is "the process responded". Diagnostics ride in `checks`.
    // `host` names which machine answered (hostname, or HOST_ROLE when set)
    // so an alert can tell a fallback box from the primary.
    let host = { hostname: null, role: process.env.HOST_ROLE || null, lowMemory: false };
    try { host = getHostIdentity(); } catch { /* diagnostic only */ }
    checks.host = host;
    res.status(200).json({
      status: "healthy",
      version: VERSION,
      buildSha: BUILD_SHA,
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      host,
      checks
    });
  });

  // Readiness must reflect ADMISSION CAPACITY, not just "the process booted"
  // (2026-07-28). Measured gap: /health and /ready both went green at +8.2s
  // while lib/request-admission.js was still shedding real requests with an
  // immediate 503 at +13s — so a load balancer would route traffic to an
  // instance that answers it with 503. Readiness that does not track whether
  // the server can actually serve is not readiness.
  //
  // DEBOUNCED ON PURPOSE. Event-loop lag spikes past the shed bar transiently
  // on the governorTick cadence (~15s), so flipping to not-ready on a single
  // over-bar reading would deregister a healthy instance several times a
  // minute — worse than the problem being fixed. Only SUSTAINED pressure
  // (READY_PRESSURE_STRIKES consecutive probes over the bar) reports
  // not-ready; a single clean probe resets the counter.
  //
  // The raw numbers are ALWAYS in the payload regardless of the verdict, so
  // an operator can see pressure building before it trips.
  const READY_PRESSURE_STRIKES = Number(process.env.CONCORD_READY_PRESSURE_STRIKES) || 3;
  let _readyPressureStrikes = 0;

  app.get("/ready", (req, res) => {
    const checks = {
      state: STATE.dtus !== null,
      macros: MACROS.size > 0
    };
    if (db) {
      try {
        db.prepare("SELECT 1").get();
        checks.database = true;
      } catch {
        checks.database = false;
      }
    }

    let lagMs = 0;
    let sustainedLagMs = 0;
    let shedBarMs = 0;
    try {
      lagMs = Math.round(getCurrentLagMs() || 0);
      // Strike on the sustained p99 mean, not the single worst sample in the
      // window. The raw max stays in the payload so a spike is still visible.
      sustainedLagMs = Math.round(getSustainedLagMs() || 0);
      shedBarMs = getShedLagMs();
    } catch { /* pressure monitor not started — treat as no pressure */ }

    const overBar = shedBarMs > 0 && sustainedLagMs > shedBarMs;
    _readyPressureStrikes = overBar ? _readyPressureStrikes + 1 : 0;
    // `admitting` is the honest per-probe answer: would a sheddable request
    // be admitted RIGHT NOW. The check that gates the verdict is the
    // debounced one, so a blip is visible without being acted on.
    checks.admissionSustained = _readyPressureStrikes < READY_PRESSURE_STRIKES;

    // `ready` is computed from `checks` BEFORE `admitting` is attached, and
    // that ordering is load-bearing: `Object.values(checks).every(...)` would
    // otherwise fold the INSTANTANEOUS flag into the verdict and defeat the
    // debounce entirely — a single over-bar blip would flip the instance to
    // not-ready, which is the flapping this was designed to avoid.
    // `admitting` is reported for observability only.
    const ready = Object.values(checks).every(v => v === true || v === "no_db");
    checks.admitting = !overBar;
    try { noteAdmittingTransition(checks.admitting); } catch { /* admission signal is best-effort */ }
    // Same rule as /health: outside callers get the verdict and its status code only.
    if (!callerIsPrivate(req) && !viewerCanSeeBrainUrls(req.user)) return res.status(ready ? 200 : 503).json({ ready });
    res.status(ready ? 200 : 503).json({
      ready,
      checks,
      eventLoopLagMs: lagMs,
      eventLoopSustainedLagMs: sustainedLagMs,
      shedThresholdMs: shedBarMs,
      pressureStrikes: _readyPressureStrikes,
      pressureStrikesToNotReady: READY_PRESSURE_STRIKES,
      version: VERSION
    });
  });

  // ---- Structured health sub-endpoints ----

  // Alias /api/health → /health for monitoring tools expecting /api/ prefix
  app.get("/api/health", (req, res) => res.redirect(307, "/health"));

  app.get("/api/health/db", (req, res) => {
    const checks = {};
    let status = "healthy";
    if (db) {
      try {
        const row = db.prepare("SELECT 1 AS ok").get();
        checks.sqlite = { status: row?.ok ? "healthy" : "unhealthy", connected: Boolean(row?.ok) };
        if (!row?.ok) status = "unhealthy";
      } catch (e) {
        checks.sqlite = { status: "unhealthy", connected: false, error: e.message };
        status = "unhealthy";
      }
    } else {
      checks.sqlite = { status: "healthy", connected: false, note: "in-memory-mode" };
    }
    const dbStatus = typeof getDbStatus === "function" ? getDbStatus() : {};
    checks.postgres = { status: dbStatus.pgPool ? "healthy" : "not_configured", connected: !!dbStatus.pgPool };
    checks.redis = { status: dbStatus.redisClient ? "healthy" : "not_configured", connected: !!dbStatus.redisClient };
    res.status(status === "healthy" ? 200 : 503).json({ status, checks });
  });

  app.get("/api/health/ws", (req, res) => {
    const REALTIME = globalThis._concordREALTIME || {};
    const clientCount = REALTIME.clients?.size ?? REALTIME.io?.sockets?.size ?? 0;
    const ready = REALTIME.ready === true;
    res.status(ready ? 200 : 503).json({
      status: ready ? "healthy" : "degraded",
      details: { ready, connectedClients: clientCount },
    });
  });

  app.get("/api/health/brain", (req, res) => res.redirect(307, "/api/brain/health"));

  app.get("/metrics", asyncHandler(async (req, res) => {
    // Prometheus-compatible plain text metrics for Concord system.
    //
    // AUTH (audit 2026-07-27): in production this endpoint is token-gated.
    // It exposes entity counts, DTU counts, and brain state — operational
    // telemetry, not public data — and on the bare-metal path nothing
    // scrapes it, so serving it unauthenticated was pure attack surface.
    // Set CONCORD_METRICS_TOKEN and configure the scraper with
    // `authorization: Bearer <token>` (Prometheus `bearer_token`). When the
    // var is unset in production, /metrics returns 404 (invisible) rather
    // than an honest-but-advertising 401. Dev/test stay open for local
    // tooling.
    if (process.env.NODE_ENV === "production") {
      const token = process.env.CONCORD_METRICS_TOKEN || "";
      if (!token) return res.status(404).end();
      const auth = String(req.headers.authorization || "");
      if (auth !== `Bearer ${token}`) return res.status(401).json({ ok: false, error: "metrics_token_required" });
    }
    const lines = [];
    try {
      // Entity metrics
      const emergents = STATE.__emergent?.emergents;
      const activeCount = emergents ? Array.from(emergents.values()).filter(e => e.active).length : 0;
      const inactiveCount = emergents ? emergents.size - activeCount : 0;
      lines.push(`# HELP concord_entities_total Total number of entities`);
      lines.push(`# TYPE concord_entities_total gauge`);
      lines.push(`concord_entities_total{status="active"} ${activeCount}`);
      lines.push(`concord_entities_total{status="inactive"} ${inactiveCount}`);

      // DTU metrics
      const dtuCount = STATE.dtus?.size || 0;
      const shadowCount = STATE.shadowDtus?.size || 0;
      lines.push(`# HELP concord_dtus_total Total number of DTUs`);
      lines.push(`# TYPE concord_dtus_total gauge`);
      lines.push(`concord_dtus_total{scope="all"} ${dtuCount}`);
      lines.push(`concord_dtus_total{scope="shadow"} ${shadowCount}`);

      // Brain metrics
      const BRAIN = globalThis._concordBRAIN;
      if (BRAIN) {
        lines.push(`# HELP concord_brain_requests_total Total brain requests`);
        lines.push(`# TYPE concord_brain_requests_total counter`);
        lines.push(`# HELP concord_brain_errors_total Total brain errors`);
        lines.push(`# TYPE concord_brain_errors_total counter`);
        lines.push(`# HELP concord_brain_avg_latency_ms Average brain latency`);
        lines.push(`# TYPE concord_brain_avg_latency_ms gauge`);
        lines.push(`# HELP concord_brain_enabled Brain enabled status`);
        lines.push(`# TYPE concord_brain_enabled gauge`);
        for (const [name, brain] of Object.entries(BRAIN)) {
          lines.push(`concord_brain_requests_total{brain="${name}"} ${brain.stats?.requests || 0}`);
          lines.push(`concord_brain_errors_total{brain="${name}"} ${brain.stats?.errors || 0}`);
          const avgMs = brain.stats?.requests > 0 ? Math.round(brain.stats.totalMs / brain.stats.requests) : 0;
          lines.push(`concord_brain_avg_latency_ms{brain="${name}"} ${avgMs}`);
          lines.push(`concord_brain_enabled{brain="${name}"} ${brain.enabled ? 1 : 0}`);
        }
      }

      // Heartbeat metrics. Name is `concord_heartbeat_ticks_total` (plural)
      // to match monitoring/prometheus/alerts.yml's `ConcordHeartbeatStopped`
      // alert rule. Phase 12 audit found the old singular form
      // (`concord_heartbeat_tick_total`) didn't match the alert, so a frozen
      // tick loop would not have paged. The legacy singular name is still
      // emitted for one release as an alias so existing Grafana dashboards
      // don't blank out — remove once dashboards are updated.
      //
      // concord_heartbeat_ticks_total itself comes only from the prom-client
      // counter below (incremented in governorTick). This route used to also
      // print a hand-written line under the same name from
      // STATE.__bgTickCounter — which counts kernelTick, a different loop —
      // so every scrape carried two families with one name, and a reader
      // taking the first saw the wrong loop (found 2026-09-30: the CI tick-SLO
      // guard read 0 while the governor had ticked). kernelTick keeps its own
      // name now.
      lines.push(`# HELP concord_kernel_ticks_total Total kernelTick loop iterations`);
      lines.push(`# TYPE concord_kernel_ticks_total counter`);
      lines.push(`concord_kernel_ticks_total ${STATE.__bgTickCounter || 0}`);
      try {
        const hb = await globalThis._concordPromMetrics?.heartbeatTicks?.get?.();
        const governorTicks = hb?.values?.[0]?.value ?? 0;
        lines.push(`# HELP concord_heartbeat_tick_total DEPRECATED alias for concord_heartbeat_ticks_total — remove in next minor release`);
        lines.push(`# TYPE concord_heartbeat_tick_total counter`);
        lines.push(`concord_heartbeat_tick_total ${governorTicks}`);
      } catch { /* metrics best-effort */ }

      // Heartbeat ticks/skipped + module errors + per-block latency live on
      // the prom-client registry inside server.js. Expose them here so a
      // single /metrics scrape covers the whole picture without needing
      // to also configure a second endpoint.
      try {
        const promRegistry = globalThis._concordMETRICS?.registry;
        if (promRegistry) lines.push(await promRegistry.metrics());
      } catch { /* metrics best-effort */ }

      // Session metrics
      lines.push(`# HELP concord_sessions_total Total active sessions`);
      lines.push(`# TYPE concord_sessions_total gauge`);
      lines.push(`concord_sessions_total ${STATE.sessions?.size || 0}`);

      // Process metrics
      const mem = process.memoryUsage();
      lines.push(`# HELP concord_process_memory_bytes Process memory usage`);
      lines.push(`# TYPE concord_process_memory_bytes gauge`);
      lines.push(`concord_process_memory_bytes{type="rss"} ${mem.rss}`);
      lines.push(`concord_process_memory_bytes{type="heapUsed"} ${mem.heapUsed}`);
      lines.push(`concord_process_memory_bytes{type="heapTotal"} ${mem.heapTotal}`);

      lines.push(`# HELP concord_uptime_seconds Process uptime`);
      lines.push(`# TYPE concord_uptime_seconds gauge`);
      lines.push(`concord_uptime_seconds ${Math.round(process.uptime())}`);
    } catch (e) {
      lines.push(`# Error collecting metrics: ${e.message}`);
    }

    res.set("Content-Type", "text/plain; charset=utf-8");
    res.send(lines.join("\n") + "\n");
  }));

  // ---- Backup ----
  app.post("/api/backup", requireRole("owner", "admin"), asyncHandler(async (req, res) => {
    const name = req.body?.name || "";
    const result = await createBackup(name);
    res.json(result);
  }));
  app.get("/api/backups", requireRole("owner", "admin"), (req, res) => {
    res.json(listBackups());
  });
  app.post("/api/backup/restore", requireRole("owner"), asyncHandler(async (req, res) => {
    const target = req.body?.path || req.body?.name || "";
    const result = await restoreBackup(target);
    res.json(result);
  }));

  // ---- Status ----
  app.get("/api/status", (req, res) => {
    const isAuthed = req.user || req.apiKeyUser;
    // Signed-out visitors learn that the site is up and whether AI is on.
    if (!isAuthed && !callerIsPrivate(req)) return res.json({ ok: true, llm: { enabled: getLLMReady() } });
    const base = {
      ok: true,
      version: VERSION,
      nodeEnv: NODE_ENV,
      uptime: process.uptime(),
      llmReady: getLLMReady(),
      counts: {
        dtus: STATE.dtus?.size || 0,
        wrappers: STATE.wrappers?.size || 0,
        layers: STATE.layers?.size || 0,
        personas: STATE.personas?.length || STATE.personas?.size || 0,
        events: AUDIT_LOG?.length || 0,
        emergents: STATE.__emergent?.emergents?.size || 0,
      },
      llm: {
        enabled: getLLMReady(),
      },
      sims: STATE.lastSim ? 1 : 0,
    };
    // Any signed-in screen may read how sign-in works; the rest is for operators.
    if (isAuthed) base.infrastructure = { auth: { mode: AUTH_MODE, usesJwt: AUTH_USES_JWT, usesApiKey: AUTH_USES_APIKEY } };
    if (isAuthed && (callerIsPrivate(req) || viewerCanSeeBrainUrls(req.user))) {
      Object.assign(base, {
        port: PORT,
        llmModel: { fast: LLM_MODEL_FAST, smart: LLM_MODEL_SMART },
        macroDomains: listDomains(),
        crawlQueue: STATE.crawlQueue?.length || 0,
        settings: STATE.settings,
        seed: SEED_INFO,
        stateDisk: STATE_DISK,
        infrastructure: {
          database: { type: db ? "sqlite" : "json", ready: Boolean(db) },
          stateBackend: { type: USE_SQLITE_STATE ? "sqlite" : "json" },
          auth: {
            mode: AUTH_MODE,
            totalUsers: AuthDB.getUserCount(),
            jwtConfigured: Boolean(JWT_SECRET),
            usesJwt: AUTH_USES_JWT,
            usesApiKey: AUTH_USES_APIKEY
          },
          security: {
            csrfEnabled: NODE_ENV === "production",
            rateLimitEnabled: Boolean(rateLimiter),
            helmetEnabled: Boolean(helmet)
          },
          envValidation: ENV_VALIDATION,
          llmPipeline: getLLMPipelineStatus(),
          capabilities: CAPS
        }
      });
    }
    res.json(base);
  });

  // ---- LLM Pipeline API ----
  app.get("/api/llm/status", (req, res) => {
    res.json({ ok: true, ...getLLMPipelineStatus() });
  });
  app.post("/api/llm/generate", validateBody(llmGenerateSchema), asyncHandler(async (req, res) => {
    const { prompt, mode, temperature, maxTokens } = req.body || {};
    if (!prompt) {
      return res.status(400).json({ ok: false, error: "prompt required" });
    }
    const result = await llmPipeline(prompt, { mode, temperature, maxTokens });
    res.json(result);
  }));
  app.post("/api/llm/mode", requireRole("owner", "admin"), (req, res) => {
    const { mode } = req.body || {};
    const result = setLLMPipelineMode(mode);
    res.json(result);
  });

  // ---- Quality Pipeline ----
  app.get("/api/quality-pipeline/status", (req, res) => {
    const sessionId = req.query.sessionId || "";
    const shadowCount = STATE.shadowDtus ? STATE.shadowDtus.size : 0;
    const patternShadows = Array.from(STATE.shadowDtus?.values() || []).filter(s => s?.machine?.kind === "pattern_shadow").length;
    const history = sessionId ? _getPatternHistory(sessionId) : [];
    res.json({
      ok: true,
      pipeline: {
        version: "1.0.0",
        patterns: {
          P1: { name: "Shadow DTU Distillation", alwaysRun: false, condition: "shadow DTU matches exist" },
          P2: { name: "CRETI Projection", alwaysRun: true, condition: "always" },
          P3: { name: "Linguistic Spine Rewrite", alwaysRun: false, condition: "non-default style/affect" },
          P4: { name: "Multi-Lens Convergence", alwaysRun: false, condition: "multi-domain query" },
          P5: { name: "Contradiction Pre-Resolution", alwaysRun: false, condition: "conflict detected in set" },
          P6: { name: "Resonance-Weighted Micro-Prompt", alwaysRun: true, condition: "always" }
        },
        shadowDtus: { total: shadowCount, patternShadows },
        sessionHistory: history,
        maxConcurrent: 3,
        backendEnhancements: ["coherenceAudit", "shadowPromotion", "crispnessDecay"]
      }
    });
  });

  app.post("/api/quality-pipeline/preview", (req, res) => {
    try {
      const { query, sessionId, mode } = req.body || {};
      if (!query) return res.json({ ok: false, error: "Missing query" });
      const sid = sessionId || "preview";
      const pseudoDtu = { title: String(query).slice(0, 100), human: { summary: String(query).slice(0, 300) }, tags: [] };
      const domain = classifyDomain(pseudoDtu);
      const intent = _inferQueryIntent(query, mode || "explore");
      const history = _getPatternHistory(sid);
      res.json({
        ok: true,
        preview: {
          queryIntent: intent,
          domain,
          recentPatterns: history,
          projectionRules: CRETI_PROJECTION_RULES[intent] || CRETI_PROJECTION_RULES.default
        }
      });
    } catch (e) {
      res.json({ ok: false, error: String(e?.message || e) });
    }
  });

  // ---- Time (authoritative; never uses LLM) ----
  app.get("/api/time", (req, res) => {
    try {
      const tz = String(req.query.tz || "America/New_York");
      return res.json({ ok:true, ...getTimeInfo(tz) });
    } catch (e) {
      return res.status(500).json({ ok:false, error:String(e?.message||e) });
    }
  });

  // ---- Weather (authoritative; cached; never uses LLM) ----
  app.get("/api/weather", asyncHandler(async (req, res) => {
    try {
      const location = String(req.query.location || req.query.q || "Poughkeepsie, NY");
      const tz = String(req.query.tz || "America/New_York");
      const out = await getWeather(location, { timeZone: tz });
      return res.json(out);
    } catch (e) {
      return res.status(500).json({ ok:false, error:String(e?.message||e) });
    }
  }));

  // ---- State Snapshot ----
  app.get("/api/state/latest", (req, res) => {
    try {
      const sessionId = normalizeText(req.query.sessionId || "default");
      const sess = STATE.sessions.get(sessionId) || { createdAt: null, messages: [] };
      // Owner gate — refuse cross-user reads of session message history.
      // Pre-fix this leaked the last 20 messages of any session to any
      // unauthed caller who could guess the sessionId. The "default"
      // sessionId is treated as a public placeholder (no ownerId) and
      // stays accessible — it's never a real user session.
      const callerUserId = req.user?.id || req.actor?.userId || null;
      if (sess.ownerId && !assertSessionAccessible(sess, callerUserId)) {
        return res.status(403).json({ ok: false, error: "session_forbidden" });
      }
      const lastMessages = (sess.messages || []).slice(-20);
      const latestDTUs = userVisibleDTUs().slice(0, 10).map(d => ({
        id: d.id,
        title: d.title,
        tier: d.tier,
        tags: d.tags || [],
        createdAt: d.createdAt,
        updatedAt: d.updatedAt
      }));
      res.json({
        ok: true,
        sessionId,
        session: { createdAt: sess.createdAt || null, turns: lastMessages.length },
        lastMessages,
        latestDTUs,
        lastSim: STATE.lastSim || null,
        settings: STATE.settings
      });
    } catch (e) {
      res.json({ ok: false, error: String(e?.message || e) });
    }
  });

  // ---- Chicken2 Metrics ----
  app.get("/api/metrics", (req, res) => {
    ensureOrganRegistry();
    ensureQueues();
    const c2 = STATE.__chicken2 || {};
    res.json({ ok:true, metrics: c2.metrics, lastProof: c2.lastProof, recentLogs: (c2.logs||[]).slice(-50) });
  });

  // ---- Health Capabilities ----
  app.get("/api/health/capabilities", (req, res) => {
    ensureOrganRegistry();
    ensureQueues();
    const cap = {
      version: VERSION,
      llmReady: getLLMReady(),
      dtus: STATE.dtus?.size || 0,
      wrappers: STATE.wrappers?.size || 0,
      layers: STATE.layers?.size || 0,
      personas: STATE.personas?.size || 0,
      sessions: STATE.sessions?.size || 0,
      organs: STATE.organs?.size || 0,
      growth: STATE.growth || {},
      abstraction: STATE.abstraction || {},
    };
    res.json({ ok:true, capabilities: cap });
  });

  // ---- ConKay Engines (SXE-00) ----
  // The engine framework inventory; the MCP conkay_engine_list tool serves
  // the same engine list (plus the engine host's, when one is set), so REST and MCP can never drift.
  app.get("/api/conkay/engines", async (_req, res) => {
    res.json({ ok: true, ...(await engineFleetReport()) });
  });

  // ---- Stats (restructured: public count = knowledge + seed + mega + hyper) ----
  app.get("/api/stats", (req, res) => {
    // Use classification-based substrate stats if available
    let substrateStats = null;
    try {
      if (typeof computeSubstrateStats === "function") {
        substrateStats = computeSubstrateStats(STATE.dtus, STATE.shadowDtus);
      }
    } catch (_e) { logger.debug('system', 'fallback below', { error: _e?.message }); }

    const stats = {
      dtus: substrateStats ? {
        // Public count: only genuine knowledge DTUs
        total: substrateStats.substrate.knowledge.total,
        byTier: {
          regular: substrateStats.substrate.knowledge.regular,
          seed: substrateStats.substrate.knowledge.seed,
          mega: substrateStats.substrate.knowledge.mega,
          hyper: substrateStats.substrate.knowledge.hyper,
        },
        // Internal infrastructure (separate section)
        internal: substrateStats.substrate.internal,
        grand_total: substrateStats.substrate.grand_total,
      } : {
        // Legacy fallback
        total: STATE.dtus?.size || 0,
        byTier: {
          regular: userVisibleDTUs().filter(d => d.tier === "regular").length,
          mega: userVisibleDTUs().filter(d => d.tier === "mega").length,
          hyper: userVisibleDTUs().filter(d => d.tier === "hyper").length,
          shadow: STATE.shadowDtus?.size || 0
        }
      },
      sessions: {
        total: STATE.sessions?.size || 0,
        active: Array.from(STATE.sessions?.values?.() || []).filter(s => {
          const last = (s.messages || [])[s.messages?.length - 1];
          return last && (Date.now() - new Date(last.ts).getTime()) < 3600000;
        }).length
      },
      organs: {
        total: STATE.organs?.size || 0,
        healthy: Array.from(STATE.organs?.values?.() || []).filter(o => o.status === "alive").length
      },
      growth: STATE.growth || {},
      abstraction: {
        enabled: STATE.abstraction?.enabled ?? false,
        metrics: STATE.abstraction?.metrics || {},
        ledger: STATE.abstraction?.ledger || {}
      },
      queues: Object.fromEntries(
        Object.entries(STATE.queues || {}).map(([k, v]) => [k, v.length])
      ),
      jobs: {
        total: STATE.jobs?.size || 0,
        queued: Array.from(STATE.jobs?.values?.() || []).filter(j => j.status === "queued").length,
        running: Array.from(STATE.jobs?.values?.() || []).filter(j => j.status === "running").length,
        succeeded: Array.from(STATE.jobs?.values?.() || []).filter(j => j.status === "succeeded").length,
        failed: Array.from(STATE.jobs?.values?.() || []).filter(j => j.status === "failed").length
      }
    };
    return res.json({ ok: true, stats });
  });

  // ---- Health API ----
  //
  // Bug fix (verification-audit campaign, duplicate-handler-race finding):
  // this was a second GET /api/health registration, dead-by-registration-
  // order — the live handler is the "Alias /api/health → /health" redirect
  // above, which forwards to the well-documented liveness probe at /health
  // (always-200, diagnostic-only checks, per the liveness-vs-readiness
  // split this file's /health comment explains). This duplicate predated
  // that alias, returned a DIFFERENT and less-careful shape (could 503 on
  // STATE falsy), and was never reachable. Removed rather than merged —
  // the live redirect is the intentional, documented design.
  app.get("/api/health/deep", (req, res) => {
    const checks = [];
    checks.push({
      name: "state_integrity",
      status: STATE && typeof STATE === "object" ? "pass" : "fail",
      details: { hasState: !!STATE }
    });
    const allPassed = checks.every(c => c.status === "pass");
    return res.status(allPassed ? 200 : 503).json({
      ok: allPassed,
      status: allPassed ? "healthy" : "unhealthy",
      checks,
      timestamp: nowISO()
    });
  });

  // ---- DTU Paginated ----
  // The caller's saved set: the ids of the DTUs this caller has saved
  // into the shared library, read through the saved domain (the
  // platform's caller-scoped saved-items substrate — domains/saved.js,
  // kind "dtu", refId = DTU id). Paged at the macro's own 500 cap.
  // Throws on a failed read so the caller can fail CLOSED.
  async function callerSavedDtuIds(ctx) {
    const ids = new Set();
    let offset = 0;
    for (;;) {
      const out = await runMacro("saved", "list", { kind: "dtu", limit: 500, offset }, ctx);
      if (!out || out.ok === false) throw new Error(out?.error || "saved_list_failed");
      const result = out.result && Array.isArray(out.result.items) ? out.result : out;
      const items = Array.isArray(result?.items) ? result.items : [];
      for (const it of items) if (it?.refId) ids.add(String(it.refId));
      const matched = Number(result?.matched ?? items.length);
      offset += items.length;
      if (!items.length || offset >= matched) break;
    }
    return ids;
  }

  app.get("/api/dtus/paginated", asyncHandler(async (req, res) => {
    // Accept both {page,pageSize} and the {offset,limit} the frontend client sends.
    const pageSize = clamp(Number(req.query.pageSize || req.query.limit || 20), 1, 100);
    const offset = Number(req.query.offset);
    const page = Number.isFinite(offset) && offset >= 0
      ? Math.floor(offset / pageSize) + 1
      : clamp(Number(req.query.page || 1), 1, 10000);
    const tier = req.query.tier || null;
    const tag = req.query.tag || null;
    const query = String(req.query.query || req.query.q || "").trim().toLowerCase();
    const scopeFilter = req.query.scope || null;
    const visibilityFilter = String(req.query.visibility || "").trim().toLowerCase();
    // Cookie auth sets req.user. The actor middleware (when it has already
    // run) stamps userId and omits id. Either one is the signed-in owner.
    const userId = viewerIdFromCtx(req);

    // Pass the viewer so the user's OWN private DTUs are visible (a bare
    // userVisibleDTUs() call hides every private DTU, including their own).
    let dtus = userVisibleDTUs(userId);

    // Scope filter. DEFAULT is now "mine" — a new user's locker shows only
    // what they created, not the whole shared global substrate (which carries
    // feed-ingested + system DTUs a user never made). Opt into the library
    // with ?scope=global or ?scope=all.
    if (scopeFilter === "global") {
      // Library-search layer (FIX-grounding-010 findability leg ·
      // FIX-entity-009 second leg · FIX-ar-016 scoped leg): dtu.create stamps
      // scope "local" on every ordinary create (Scope Separation), so a
      // substrate-only filter made a user's own saved/minted DTUs
      // unfindable in the Global Library — by exact ID, by title, and under
      // the Private filter. Browsing stays substrate-only; when a signed-in
      // viewer SEARCHES (q) or FILTERS BY VISIBILITY, their own DTUs join
      // the candidate set. The corpus above already guarantees only DTUs
      // this viewer may read are present, so the union can only ever add
      // the viewer's own rows.
      dtus = (userId && (query || visibilityFilter))
        ? dtus.filter(d => d.scope === "global" || dtuListedOwner(d) === userId)
        : dtus.filter(d => d.scope === "global");
    } else if (scopeFilter === "all") {
      // FIX-export-011 (owner-scoped export contract, 2026-11-14 ruling;
      // saved-set leg built 2026-11-14 under the founder's word):
      // scope=all is the Export Desk's "include the shared library" cut.
      // It used to return the whole global substrate — system feed DTUs
      // and other users' global DTUs rode a personal export (41
      // non-owned rows in the ticket). The interim contract carried only
      // the caller's own DTUs because no caller-scoped library
      // membership ("saved into the shared library") concept was wired
      // to this leg. That membership IS the saved domain's per-user
      // saved set (domains/saved.js): this scope now carries exactly
      // the DTUs the caller has saved — whoever made them — under the
      // ruling's invariants: ownerless rows fall even when saved, and
      // system rows are excluded under every stamp even when saved.
      // A caller's own UNSAVED DTUs do not ride here (they ride
      // scope=mine). Anonymous callers have no saved set and get
      // nothing. A failed saved-set read fails CLOSED — the leg
      // carries nothing rather than widening. The Global Library
      // browse (scope=global above) is unchanged.
      if (!userId) {
        dtus = [];
      } else {
        let savedIds;
        try {
          savedIds = await callerSavedDtuIds(makeCtx(req));
        } catch (err) {
          console.error("[dtus/paginated] saved-set read failed; scope=all fails closed:", err?.message || err);
          savedIds = new Set();
        }
        dtus = dtus.filter(d => {
          if (!savedIds.has(String(d.id))) return false;
          const owner = dtuListedOwner(d);
          return !!owner && owner !== "system";
        });
      }
    } else if (userId) {
      // "mine" (default + explicit scope=local/mine): the viewer's own DTUs only.
      dtus = dtus.filter(d => dtuListedOwner(d) === userId);
    } else {
      // Anonymous: only global DTUs.
      dtus = dtus.filter(d => !d.scope || d.scope === "global");
    }

    // Visibility filter — the Global Library's Private/Public select sends
    // this and the route never read it. "public" also matches "published"
    // (the platform's two open visibilities). Under the corpus rule a
    // "private" result can only ever be the viewer's own row.
    if (visibilityFilter) {
      dtus = dtus.filter(d => {
        const v = String(d.meta?.visibility || d.visibility || "").toLowerCase();
        return v === visibilityFilter || (visibilityFilter === "public" && v === "published");
      });
    }
    if (tier) dtus = dtus.filter(d => d.tier === tier);
    // The explorer sends `tags` (comma-separated). `tag` is the older name.
    const tagTerms = tagFilterTerms(req.query.tags || tag);
    if (tagTerms.length) dtus = dtus.filter(d => dtuMatchesTagFilter(d, tagTerms));
    if (query) dtus = dtus.filter(d => dtuMatchesQuery(d, query));
    // Newest first so a DTU created seconds ago is on page 1 of My vault
    // (the DTUs lens asks for offset 0 / limit 20). The visibility cache
    // returns a shared array; filter already copied it.
    dtus.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    const result = paginateResults(dtus, { page, pageSize });
    return res.json(shapePaginatedBody(result));
  }));

  // ---- Search (indexed, DSL, reindex, global) ----
  app.get("/api/search/indexed", (req, res) => {
    const q = String(req.query.q || "");
    const limit = clamp(Number(req.query.limit || 20), 1, 100);
    const viewerId = viewerIdFromCtx(makeCtx(req));
    const visibleIds = new Set(userVisibleDTUs(viewerId).map((d) => d?.id).filter(Boolean));
    const results = filterVisibleSearchHits(
      searchIndexed(q, { limit: searchCandidateLimit(limit) }),
      { visibleIds, limit },
    );
    return res.json({ ok: true, query: q, results, count: results.length });
  });

  app.get("/api/search/dsl", asyncHandler(async (req, res) => {
    const out = await runMacro("search", "query", { q: req.query.q, limit: req.query.limit }, makeCtx(req));
    return res.json(out);
  }));

  app.post("/api/search/reindex", asyncHandler(async (req, res) => {
    const out = await runMacro("search", "reindex", {}, makeCtx(req));
    return res.json(out);
  }));

  app.get("/api/global/search", (req, res) => {
    const query = String(req.query.q || "").trim();
    const scope = String(req.query.scope || "all");
    const limit = clamp(Number(req.query.limit || 20), 1, 100);
    if (!query) return res.json({ ok: true, results: [], query: "", count: 0 });
    const results = [];
    const viewerId = viewerIdFromCtx(makeCtx(req));
    const visibleIds = new Set(userVisibleDTUs(viewerId).map((d) => d?.id).filter(Boolean));
    if (scope === "all" || scope === "dtus") {
      const indexed = filterVisibleSearchHits(
        searchIndexed(query, { limit: searchCandidateLimit(limit), minScore: 0.01 }),
        { visibleIds, limit },
      );
      for (const dtu of indexed) {
        results.push({
          id: dtu.id,
          type: "dtu",
          title: dtu.title || "Untitled",
          excerpt: dtu.human?.summary || dtu.cretiHuman || (dtu.core?.definitions || []).slice(0, 1).join("") || "",
          tier: dtu.tier || "regular",
          tags: (dtu.tags || []).slice(0, 5),
          createdAt: dtu.createdAt,
          score: dtu._searchScore || 0
        });
      }
    }
    if (scope === "all" || scope === "tags") {
      const qLower = query.toLowerCase();
      const tagCounts = new Map();
      for (const dtu of userVisibleDTUs(viewerId)) {
        if (isShadowDTU(dtu)) continue;
        for (const tag of (dtu.tags || [])) {
          if (tag.toLowerCase().includes(qLower)) {
            tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
          }
        }
      }
      const sortedTags = Array.from(tagCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 10);
      for (const [tag, count] of sortedTags) {
        results.push({
          id: `tag:${tag}`,
          type: "tag",
          title: tag,
          excerpt: `${count} DTU${count !== 1 ? "s" : ""} tagged`,
          score: count / 100
        });
      }
    }
    results.sort((a, b) => (b.score || 0) - (a.score || 0));
    return res.json({ ok: true, results: results.slice(0, limit), query, count: results.length });
  });
}
