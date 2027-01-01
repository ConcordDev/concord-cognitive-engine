// server/domains/debug.js
// Domain actions for debugging: log pattern analysis, error clustering,
// stack trace parsing, and performance bottleneck detection.
//
// Plus a Sentry/Datadog-style observability suite backed by per-user
// state Maps: an issue inbox (ingest + group runtime exceptions with
// occurrences, breadcrumbs, assignment + resolution workflow), a
// distributed trace viewer (span waterfall), alert rules (threshold
// breach detection), time-series metric charts, and release tracking.

import { createHash, randomBytes } from "node:crypto";
import { guardAnonWrites } from "../lib/lens-authz.js";
import { createNotification } from "../emergent/social-layer.js";
import { registerHeartbeat } from "../emergent/heartbeat-registry.js";
import { fetchPublicUrl, assessPublicUrl } from "../lib/public-fetch.js";

const MAX_ISSUES_PER_USER = Math.max(10, Number(process.env.CONCORD_DEBUG_MAX_ISSUES) || 1000);

// Hooks the public ingest route (server/routes/debug-ingest.js) calls
// into this domain through. Populated when the domain registers (boot);
// the route answers 503 while `ingestEvent` is null. All debug-state
// knowledge stays inside this module — the route owns HTTP concerns
// only (envelope bytes, status codes, rate limiting).
export const debugIngest = { ingestEvent: null, verifyKey: null, touchKey: null };

export default function registerDebugActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  // ─── Per-user observability state ───────────────────────────────
  function getDebugState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.debugLens) STATE.debugLens = {};
    const d = STATE.debugLens;
    if (!(d.issues instanceof Map)) d.issues = new Map();        // userId -> Array<issue>
    if (!(d.traces instanceof Map)) d.traces = new Map();        // userId -> Array<trace>
    if (!(d.alertRules instanceof Map)) d.alertRules = new Map();// userId -> Array<rule>
    if (!(d.metrics instanceof Map)) d.metrics = new Map();      // userId -> Array<sample>
    if (!(d.releases instanceof Map)) d.releases = new Map();    // userId -> Array<release>
    if (!(d.monitors instanceof Map)) d.monitors = new Map();    // userId -> Array<monitor>
    if (!(d.projects instanceof Map)) d.projects = new Map();    // userId -> Array<project> (S10)
    if (!(d.ingestKeys instanceof Map)) d.ingestKeys = new Map();// userId -> Array<keyRecord> (Q1 ingest)
    return d;
  }
  function saveDebug() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const dbgId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const dbgActor = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const dbgClean = (v, max = 400) => String(v == null ? "" : v).trim().slice(0, max);
  const dbgNum = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
  const dbgList = (m, userId) => { if (!m.has(userId)) m.set(userId, []); return m.get(userId); };

  // Normalize an exception to a stable fingerprint so repeat
  // occurrences group into one issue.
  function fingerprint(type, message, culprit) {
    const norm = (s) => String(s || "")
      .replace(/0x[0-9a-fA-F]+/g, "<ADDR>")
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<UUID>")
      .replace(/\b\d+\b/g, "<N>")
      .replace(/['"][^'"]{0,80}['"]/g, "<STR>")
      .trim()
      .toLowerCase();
    return `${norm(type)}|${norm(message).slice(0, 120)}|${norm(culprit).slice(0, 80)}`;
  }

  const ISSUE_STATES = ["open", "resolved", "ignored"];
  const ALERT_OPS = [">", ">=", "<", "<=", "=="];

  // ─── Projects (S10 — real project entities, §8 Q3 ruling) ─────────
  // Sentry's organising unit: every observability record belongs to a
  // project. Records stored before projects existed carry no projectId
  // and belong to the account's default project. The default project
  // is materialized lazily — real state, created the first time an
  // account with no projects touches a project-aware surface.
  function dbgProjects(s, userId) { return dbgList(s.projects, userId); }
  function ensureDefaultProject(s, userId) {
    const list = dbgProjects(s, userId);
    let def = list.find((p) => p.isDefault);
    if (!def) {
      const now = new Date().toISOString();
      def = {
        id: dbgId("proj"), name: "Default project", description: "",
        isDefault: true, createdAt: now, updatedAt: now,
      };
      list.push(def);
      saveDebug();
    }
    return def;
  }
  // The project a record belongs to: its stamp, or the default.
  const dbgRecordProject = (record, defaultId) => record.projectId || defaultId;
  // Resolve the project a call operates on. An explicit projectId must
  // be one of the caller's own projects — an unknown id is refused,
  // never silently stamped or ignored. Absent means the default.
  function dbgResolveProject(s, userId, params) {
    const def = ensureDefaultProject(s, userId);
    const raw = params?.projectId ? dbgClean(params.projectId, 64) : null;
    if (!raw) return { project: def, defaultId: def.id };
    const project = dbgProjects(s, userId).find((p) => p.id === raw);
    if (!project) return { error: "project not found" };
    return { project, defaultId: def.id };
  }
  function dbgProjectCounts(s, userId, projectId, defaultId) {
    const count = (map) => dbgList(map, userId)
      .filter((r) => dbgRecordProject(r, defaultId) === projectId).length;
    return {
      issues: count(s.issues),
      traces: count(s.traces),
      metrics: count(s.metrics),
      alerts: count(s.alertRules),
      releases: count(s.releases),
      ingestKeys: count(s.ingestKeys),
    };
  }

  registerLensAction("debug", "project-create", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const userId = dbgActor(ctx);
      ensureDefaultProject(s, userId);
      const name = dbgClean(params.name, 80);
      if (!name) return { ok: false, error: "project name required" };
      const dupe = dbgProjects(s, userId)
        .some((p) => p.name.toLowerCase() === name.toLowerCase());
      if (dupe) return { ok: false, error: "a project with that name already exists" };
      const now = new Date().toISOString();
      const project = {
        id: dbgId("proj"), name,
        description: dbgClean(params.description, 500) || "",
        isDefault: false, createdAt: now, updatedAt: now,
      };
      dbgProjects(s, userId).push(project);
      saveDebug();
      return { ok: true, result: { project } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  registerLensAction("debug", "project-list", (ctx, _a, _params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const userId = dbgActor(ctx);
      const def = ensureDefaultProject(s, userId);
      const projects = dbgProjects(s, userId).map((p) => ({
        ...p, counts: dbgProjectCounts(s, userId, p.id, def.id),
      }));
      return { ok: true, result: { projects, count: projects.length, defaultProjectId: def.id } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  registerLensAction("debug", "project-update", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const userId = dbgActor(ctx);
      ensureDefaultProject(s, userId);
      const project = dbgProjects(s, userId).find((p) => p.id === params.id);
      if (!project) return { ok: false, error: "project not found" };
      if (params.name != null) {
        const name = dbgClean(params.name, 80);
        if (!name) return { ok: false, error: "project name required" };
        const dupe = dbgProjects(s, userId)
          .some((p) => p.id !== project.id && p.name.toLowerCase() === name.toLowerCase());
        if (dupe) return { ok: false, error: "a project with that name already exists" };
        project.name = name;
      }
      if (params.description != null) project.description = dbgClean(params.description, 500);
      project.updatedAt = new Date().toISOString();
      saveDebug();
      return { ok: true, result: { project } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  registerLensAction("debug", "project-delete", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const userId = dbgActor(ctx);
      const def = ensureDefaultProject(s, userId);
      const list = dbgProjects(s, userId);
      const idx = list.findIndex((p) => p.id === params.id);
      if (idx < 0) return { ok: false, error: "project not found" };
      const project = list[idx];
      if (project.isDefault) {
        return { ok: false, error: "the default project can't be deleted — it holds everything recorded before projects" };
      }
      const counts = dbgProjectCounts(s, userId, project.id, def.id);
      const total = counts.issues + counts.traces + counts.metrics + counts.alerts + counts.releases + counts.ingestKeys;
      if (total > 0 && params.confirm !== true) {
        return {
          ok: false,
          error: `project still holds ${total} record${total === 1 ? "" : "s"} — confirm the deletion to remove the project and its data`,
          counts,
        };
      }
      // Cascade: remove exactly this project's records, nothing else's.
      const purge = (map) => {
        const arr = dbgList(map, userId);
        const next = arr.filter((r) => dbgRecordProject(r, def.id) !== project.id);
        if (next.length !== arr.length) map.set(userId, next);
      };
      purge(s.issues); purge(s.traces); purge(s.metrics); purge(s.alertRules); purge(s.releases);
      purge(s.ingestKeys); // a deleted project's keys die with it — no orphaned credentials
      list.splice(idx, 1);
      saveDebug();
      return { ok: true, result: { deleted: project.id, name: project.name, removed: counts } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  // ─── Ingest keys (Q1 — Sentry-compatible external ingest) ─────────
  // A per-project, submit-only credential: it can POST error events to
  // one project and read nothing. Discipline follows lib/api-keys.js —
  // only the SHA-256 hash is stored; the raw key is returned once, by
  // ingest-key-create, and never logged or listed afterwards.
  const hashIngestKey = (raw) => createHash("sha256").update(raw).digest("hex");
  const publicKeyRecord = (r) => ({
    id: r.id, projectId: r.projectId, label: r.label, prefix: r.prefix,
    createdAt: r.createdAt, lastUsedAt: r.lastUsedAt, revokedAt: r.revokedAt,
  });
  function dbgIngestKeys(s, userId) { return dbgList(s.ingestKeys, userId); }

  registerLensAction("debug", "ingest-key-create", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const userId = dbgActor(ctx);
      if (!params.projectId) return { ok: false, error: "projectId required" };
      const resolved = dbgResolveProject(s, userId, params);
      if (resolved.error) return { ok: false, error: resolved.error };
      const raw = `cdi_${randomBytes(32).toString("hex")}`;
      const record = {
        id: dbgId("key"),
        projectId: resolved.project.id,
        label: dbgClean(params.label, 60) || "Ingest key",
        hash: hashIngestKey(raw),
        prefix: `${raw.slice(0, 12)}...`,
        createdAt: new Date().toISOString(),
        lastUsedAt: null,
        revokedAt: null,
      };
      dbgIngestKeys(s, userId).push(record);
      saveDebug();
      return {
        ok: true,
        result: {
          key: raw, // shown once — only its hash is kept
          keyRecord: publicKeyRecord(record),
          dsnPath: `/api/debug/ingest/${resolved.project.id}/envelope/`,
        },
      };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  registerLensAction("debug", "ingest-key-list", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const userId = dbgActor(ctx);
      if (!params.projectId) return { ok: false, error: "projectId required" };
      const resolved = dbgResolveProject(s, userId, params);
      if (resolved.error) return { ok: false, error: resolved.error };
      const keys = dbgIngestKeys(s, userId)
        .filter((r) => r.projectId === resolved.project.id)
        .map(publicKeyRecord);
      return { ok: true, result: { keys, count: keys.length, projectId: resolved.project.id } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  registerLensAction("debug", "ingest-key-revoke", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const userId = dbgActor(ctx);
      const record = dbgIngestKeys(s, userId).find((r) => r.id === params.id);
      if (!record) return { ok: false, error: "key not found" };
      if (!record.revokedAt) {
        record.revokedAt = new Date().toISOString();
        saveDebug();
      }
      return { ok: true, result: { keyRecord: publicKeyRecord(record) } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  // Route hooks (see the debugIngest export at the top of this file).
  debugIngest.verifyKey = (rawKey) => {
    const s = getDebugState();
    if (!s || typeof rawKey !== "string" || !rawKey.startsWith("cdi_")) return null;
    const hash = hashIngestKey(rawKey);
    for (const [userId, records] of s.ingestKeys.entries()) {
      const record = records.find((r) => r.hash === hash);
      if (record) return record.revokedAt ? null : { userId, record };
    }
    return null;
  };
  debugIngest.touchKey = (userId, keyId) => {
    const s = getDebugState();
    if (!s) return;
    const record = dbgIngestKeys(s, userId).find((r) => r.id === keyId);
    if (record) {
      record.lastUsedAt = new Date().toISOString();
      saveDebug();
    }
  };
  debugIngest.ingestEvent = (userId, projectId, fields) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const resolved = dbgResolveProject(s, userId, { projectId });
    if (resolved.error) return { ok: false, error: resolved.error };
    return ingestIssueCore(s, userId, resolved, fields);
  };

  // ─── FEATURE: Live error stream / issue inbox ───────────────────
  // The one grouping implementation: the issue-ingest macro and the
  // public envelope endpoint (via debugIngest.ingestEvent) both land
  // here, so an error groups identically however it arrives. `fields`
  // are pre-cleaned; occurredAt/environment are endpoint-shaped extras
  // the manual macro doesn't pass.
  function ingestIssueCore(s, userId, resolved, fields) {
    const { type, message, culprit, level, release, stack, breadcrumbs } = fields;
    const now = fields.occurredAt || new Date().toISOString();
    const fp = fingerprint(type, message, culprit);
    const list = dbgList(s.issues, userId);
    // S10: grouping is per-project — the same error in two projects
    // is two issues, one in each.
    let issue = list.find((i) => i.fingerprint === fp
      && dbgRecordProject(i, resolved.defaultId) === resolved.project.id);
    let regressedNow = false;
    let isNew = false;
    if (issue) {
      issue.count += 1;
      if (now > issue.lastSeen) issue.lastSeen = now;
      if (release) issue.releases = [...new Set([...(issue.releases || []), release])].slice(-10);
      // Latest occurrence's breadcrumb trail wins; keep last 30.
      if (breadcrumbs.length) issue.breadcrumbs = breadcrumbs;
      if (stack) issue.stack = stack;
      if (fields.environment) issue.environment = fields.environment;
      issue.occurrenceTimes = [...(issue.occurrenceTimes || []), now].slice(-200);
      // A new occurrence reopens a resolved issue (regression).
      if (issue.status === "resolved") { issue.status = "open"; issue.regressed = true; regressedNow = true; }
    } else {
      isNew = true;
      issue = {
        id: dbgId("issue"),
        fingerprint: fp,
        projectId: resolved.project.id,
        type, message, culprit, level, stack,
        environment: fields.environment || null,
        status: "open",
        assignee: null,
        regressed: false,
        count: 1,
        breadcrumbs,
        releases: release ? [release] : [],
        firstSeen: now,
        lastSeen: now,
        occurrenceTimes: [now],
      };
      list.push(issue);
      // Bounded per user: distinct messages make distinct issues, and this core is fed by client errors from every
      // signed-in account AND the public envelope endpoint, so evict the stalest (resolved first) instead of
      // growing STATE without limit.
      if (list.length > MAX_ISSUES_PER_USER) {
        const rank = (i) => (i.status === "resolved" ? 0 : 1);
        list.sort((a, b) => rank(a) - rank(b) || String(a.lastSeen || "").localeCompare(String(b.lastSeen || "")));
        list.splice(0, list.length - MAX_ISSUES_PER_USER);
        list.sort((a, b) => String(a.firstSeen || a.lastSeen || "").localeCompare(String(b.firstSeen || b.lastSeen || "")));
      }
    }
    saveDebug();
    // Alert rules of kind issue/regression reach the owner through Concord notifications (S6). Each event fires
    // at most once per rule: creation happens once, and regressedNow is true only on the resolved→open
    // transition, never on repeat occurrences. Both entry points (the macro and the envelope endpoint) get this.
    if (isNew) fireIssueRules(s, userId, "issue", issue);
    if (regressedNow) fireIssueRules(s, userId, "regression", issue);
    return { ok: true, result: { issue, isNew } };
  }

  // Ingest a runtime exception; groups by fingerprint into an issue
  // with occurrence count, breadcrumb trail, and release tag.
  registerLensAction("debug", "issue-ingest", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const type = dbgClean(params.type, 80) || "Error";
      const message = dbgClean(params.message, 600);
      if (!message) return { ok: false, error: "message required" };
      const culprit = dbgClean(params.culprit, 200) || null;
      const level = ["error", "warning", "fatal", "info"].includes(params.level) ? params.level : "error";
      const release = dbgClean(params.release, 60) || null;
      const stack = dbgClean(params.stack, 4000) || null;
      const breadcrumbs = Array.isArray(params.breadcrumbs)
        ? params.breadcrumbs.slice(0, 30).map((b) => ({
            at: dbgClean(b.at, 40) || new Date().toISOString(),
            category: dbgClean(b.category, 40) || "log",
            message: dbgClean(b.message, 300),
            level: ["debug", "info", "warning", "error"].includes(b.level) ? b.level : "info",
          }))
        : [];
      const userId = dbgActor(ctx);
      const resolved = dbgResolveProject(s, userId, params);
      if (resolved.error) return { ok: false, error: resolved.error };
      return ingestIssueCore(s, userId, resolved, {
        type, message, culprit, level, release, stack, breadcrumbs,
      });
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  // List/filter issues for the inbox view.
  registerLensAction("debug", "issue-list", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const userId = dbgActor(ctx);
      const resolved = dbgResolveProject(s, userId, params);
      if (resolved.error) return { ok: false, error: resolved.error };
      // S10: the inbox shows the selected project; the summary below
      // describes that project too, not the whole account.
      let list = [...dbgList(s.issues, userId)]
        .filter((i) => dbgRecordProject(i, resolved.defaultId) === resolved.project.id);
      if (ISSUE_STATES.includes(params.status)) list = list.filter((i) => i.status === params.status);
      if (params.level) list = list.filter((i) => i.level === params.level);
      if (params.release) list = list.filter((i) => (i.releases || []).includes(params.release));
      const q = dbgClean(params.query, 120).toLowerCase();
      if (q) {list = list.filter((i) =>
        i.message.toLowerCase().includes(q) ||
        (i.type || "").toLowerCase().includes(q) ||
        (i.culprit || "").toLowerCase().includes(q));}
      const sort = params.sort === "first" ? "firstSeen" : params.sort === "count" ? "count" : "lastSeen";
      list.sort((a, b) => sort === "count"
        ? b.count - a.count
        : String(b[sort]).localeCompare(String(a[sort])));
      const all = dbgList(s.issues, userId)
        .filter((i) => dbgRecordProject(i, resolved.defaultId) === resolved.project.id);
      return {
        ok: true,
        result: {
          projectId: resolved.project.id,
          issues: list.map((i) => ({ ...i, occurrenceTimes: undefined, stack: undefined })),
          count: list.length,
          summary: {
            open: all.filter((i) => i.status === "open").length,
            resolved: all.filter((i) => i.status === "resolved").length,
            ignored: all.filter((i) => i.status === "ignored").length,
            totalOccurrences: all.reduce((n, i) => n + i.count, 0),
          },
        },
      };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  // Full detail for one issue (stack, breadcrumbs, occurrence timeline).
  registerLensAction("debug", "issue-detail", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const issue = dbgList(s.issues, dbgActor(ctx)).find((i) => i.id === params.id);
      if (!issue) return { ok: false, error: "issue not found" };
      // S10: addressed under another project, it answers not-found —
      // the same oracle-safe shape as a missing id.
      if (params.projectId) {
        const def = ensureDefaultProject(s, dbgActor(ctx));
        if (dbgRecordProject(issue, def.id) !== dbgClean(params.projectId, 64)) {
          return { ok: false, error: "issue not found" };
        }
      }
      // Bucket occurrences into a sparkline (hourly, last 24h).
      const times = (issue.occurrenceTimes || []).map((t) => new Date(t).getTime()).filter((n) => !isNaN(n));
      const now = Date.now();
      const sparkline = [];
      for (let h = 23; h >= 0; h--) {
        const start = now - (h + 1) * 3600000;
        const end = now - h * 3600000;
        sparkline.push({
          hour: new Date(start).toISOString(),
          count: times.filter((t) => t >= start && t < end).length,
        });
      }
      return { ok: true, result: { issue, sparkline } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  // ─── FEATURE: Issue assignment + resolution workflow ────────────
  registerLensAction("debug", "issue-update", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const issue = dbgList(s.issues, dbgActor(ctx)).find((i) => i.id === params.id);
      if (!issue) return { ok: false, error: "issue not found" };
      if (params.status != null) {
        if (!ISSUE_STATES.includes(params.status)) return { ok: false, error: "invalid status" };
        issue.status = params.status;
        if (params.status === "resolved" || params.status === "ignored") issue.regressed = false;
      }
      if (params.assignee !== undefined) issue.assignee = dbgClean(params.assignee, 80) || null;
      saveDebug();
      return { ok: true, result: { issue } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  registerLensAction("debug", "issue-delete", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const arr = dbgList(s.issues, dbgActor(ctx));
      const i = arr.findIndex((x) => x.id === params.id);
      if (i < 0) return { ok: false, error: "issue not found" };
      arr.splice(i, 1);
      saveDebug();
      return { ok: true, result: { deleted: params.id } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  // ─── FEATURE: Distributed trace viewer (span waterfall) ─────────
  // Record a trace as a flat list of spans; computes a waterfall
  // layout (offset + depth) for the viewer.
  registerLensAction("debug", "trace-record", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const rawSpans = Array.isArray(params.spans) ? params.spans : [];
      if (rawSpans.length === 0) return { ok: false, error: "spans required" };
      const spans = rawSpans.slice(0, 500).map((sp, idx) => ({
        spanId: dbgClean(sp.spanId, 60) || `span_${idx}`,
        parentId: dbgClean(sp.parentId, 60) || null,
        name: dbgClean(sp.name, 200) || "span",
        service: dbgClean(sp.service, 80) || "unknown",
        startMs: dbgNum(sp.startMs) ?? 0,
        endMs: dbgNum(sp.endMs) ?? 0,
        status: ["ok", "error"].includes(sp.status) ? sp.status : "ok",
      }));
      const t0 = Math.min(...spans.map((sp) => sp.startMs));
      const t1 = Math.max(...spans.map((sp) => sp.endMs));
      const total = Math.max(1, t1 - t0);
      // Depth from parent chain.
      const byId = new Map(spans.map((sp) => [sp.spanId, sp]));
      const depthOf = (sp, guard = 0) => {
        if (!sp.parentId || guard > 50) return 0;
        const parent = byId.get(sp.parentId);
        return parent ? 1 + depthOf(parent, guard + 1) : 0;
      };
      const layout = spans.map((sp) => {
        const dur = Math.max(0, sp.endMs - sp.startMs);
        return {
          ...sp,
          durationMs: Math.round(dur * 100) / 100,
          offsetPct: Math.round(((sp.startMs - t0) / total) * 10000) / 100,
          widthPct: Math.round((dur / total) * 10000) / 100,
          depth: depthOf(sp),
        };
      }).sort((a, b) => a.startMs - b.startMs || a.depth - b.depth);
      const resolved = dbgResolveProject(s, dbgActor(ctx), params);
      if (resolved.error) return { ok: false, error: resolved.error };
      const trace = {
        id: dbgId("trace"),
        projectId: resolved.project.id,
        name: dbgClean(params.name, 200) || layout[0]?.name || "request",
        spanCount: layout.length,
        totalDurationMs: Math.round(total * 100) / 100,
        errorCount: layout.filter((sp) => sp.status === "error").length,
        rootService: layout[0]?.service || "unknown",
        spans: layout,
        recordedAt: new Date().toISOString(),
      };
      const list = dbgList(s.traces, dbgActor(ctx));
      list.unshift(trace);
      if (list.length > 100) list.length = 100;
      saveDebug();
      return { ok: true, result: { trace } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  registerLensAction("debug", "trace-list", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const userId = dbgActor(ctx);
      const resolved = dbgResolveProject(s, userId, params);
      if (resolved.error) return { ok: false, error: resolved.error };
      const list = dbgList(s.traces, userId)
        .filter((t) => dbgRecordProject(t, resolved.defaultId) === resolved.project.id);
      return {
        ok: true,
        result: {
          projectId: resolved.project.id,
          traces: list.map((t) => ({
            id: t.id, name: t.name, spanCount: t.spanCount,
            totalDurationMs: t.totalDurationMs, errorCount: t.errorCount,
            rootService: t.rootService, recordedAt: t.recordedAt,
            projectId: dbgRecordProject(t, resolved.defaultId),
          })),
          count: list.length,
        },
      };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  registerLensAction("debug", "trace-detail", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const trace = dbgList(s.traces, dbgActor(ctx)).find((t) => t.id === params.id);
      if (!trace) return { ok: false, error: "trace not found" };
      if (params.projectId) {
        const def = ensureDefaultProject(s, dbgActor(ctx));
        if (dbgRecordProject(trace, def.id) !== dbgClean(params.projectId, 64)) {
          return { ok: false, error: "trace not found" };
        }
      }
      // Per-service rollup for the waterfall summary.
      const byService = {};
      for (const sp of trace.spans) {
        if (!byService[sp.service]) byService[sp.service] = { service: sp.service, spans: 0, totalMs: 0, errors: 0 };
        byService[sp.service].spans += 1;
        byService[sp.service].totalMs += sp.durationMs;
        if (sp.status === "error") byService[sp.service].errors += 1;
      }
      return {
        ok: true,
        result: {
          trace,
          serviceBreakdown: Object.values(byService)
            .map((v) => ({ ...v, totalMs: Math.round(v.totalMs * 100) / 100 }))
            .sort((a, b) => b.totalMs - a.totalMs),
        },
      };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  registerLensAction("debug", "trace-delete", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const arr = dbgList(s.traces, dbgActor(ctx));
      const i = arr.findIndex((t) => t.id === params.id);
      if (i < 0) return { ok: false, error: "trace not found" };
      arr.splice(i, 1);
      saveDebug();
      return { ok: true, result: { deleted: params.id } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  // ─── FEATURE: Time-series metric charts ─────────────────────────
  // Record a metric sample (CPU/memory/latency/etc).
  registerLensAction("debug", "metric-record", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const metric = dbgClean(params.metric, 60);
      const value = dbgNum(params.value);
      if (!metric) return { ok: false, error: "metric name required" };
      if (value == null) return { ok: false, error: "numeric value required" };
      const userId = dbgActor(ctx);
      const resolved = dbgResolveProject(s, userId, params);
      if (resolved.error) return { ok: false, error: resolved.error };
      const sample = {
        metric,
        value,
        projectId: resolved.project.id,
        unit: dbgClean(params.unit, 20) || "",
        at: dbgClean(params.at, 40) || new Date().toISOString(),
      };
      const list = dbgList(s.metrics, userId);
      list.push(sample);
      // Keep last 5000 samples per user.
      if (list.length > 5000) list.splice(0, list.length - 5000);
      saveDebug();
      // Evaluate alert rules on the freshly recorded value.
      const breaches = evaluateRules(s, userId, metric, value, resolved.project.id, resolved.defaultId);
      return { ok: true, result: { sample, breaches } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  // Clear the caller's recorded samples for one metric in one project.
  // Samples carry no ids, so the clear is scoped by (project, metric) —
  // exactly the series the Time-Series view is showing.
  registerLensAction("debug", "metric-clear", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const metric = dbgClean(params.metric, 60);
      if (!metric) return { ok: false, error: "metric required" };
      const userId = dbgActor(ctx);
      const resolved = dbgResolveProject(s, userId, params);
      if (resolved.error) return { ok: false, error: resolved.error };
      const arr = dbgList(s.metrics, userId);
      let removed = 0;
      for (let i = arr.length - 1; i >= 0; i--) {
        if (arr[i].metric === metric && dbgRecordProject(arr[i], resolved.defaultId) === resolved.project.id) {
          arr.splice(i, 1);
          removed++;
        }
      }
      saveDebug();
      return { ok: true, result: { cleared: removed, metric, projectId: resolved.project.id } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  // Query a metric as a time-series, optionally bucketed.
  registerLensAction("debug", "metric-series", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const userId = dbgActor(ctx);
      const resolved = dbgResolveProject(s, userId, params);
      if (resolved.error) return { ok: false, error: resolved.error };
      const all = dbgList(s.metrics, userId)
        .filter((m) => dbgRecordProject(m, resolved.defaultId) === resolved.project.id);
      const names = [...new Set(all.map((m) => m.metric))];
      const metric = dbgClean(params.metric, 60);
      if (!metric) return { ok: true, result: { series: [], points: [], metrics: names, projectId: resolved.project.id } };
      let pts = all
        .filter((m) => m.metric === metric)
        .map((m) => ({ t: new Date(m.at).getTime(), value: m.value, unit: m.unit }))
        .filter((m) => !isNaN(m.t))
        .sort((a, b) => a.t - b.t);
      const windowMin = dbgNum(params.windowMinutes);
      if (windowMin) {
        const cutoff = Date.now() - windowMin * 60000;
        pts = pts.filter((p) => p.t >= cutoff);
      }
      // Optional bucketing to a fixed point count.
      const buckets = Math.min(200, Math.max(0, dbgNum(params.buckets) || 0));
      let points = pts.map((p) => ({ at: new Date(p.t).toISOString(), value: p.value }));
      if (buckets > 0 && pts.length > buckets) {
        const lo = pts[0].t, hi = pts[pts.length - 1].t;
        const size = Math.max(1, (hi - lo) / buckets);
        points = [];
        for (let i = 0; i < buckets; i++) {
          const bs = lo + i * size, be = bs + size;
          const inB = pts.filter((p) => p.t >= bs && p.t < be);
          if (inB.length) {
            points.push({
              at: new Date(bs).toISOString(),
              value: Math.round((inB.reduce((n, p) => n + p.value, 0) / inB.length) * 100) / 100,
              max: Math.max(...inB.map((p) => p.value)),
              min: Math.min(...inB.map((p) => p.value)),
            });
          }
        }
      }
      const vals = pts.map((p) => p.value);
      const stats = vals.length
        ? {
            count: vals.length,
            avg: Math.round((vals.reduce((n, v) => n + v, 0) / vals.length) * 100) / 100,
            min: Math.min(...vals),
            max: Math.max(...vals),
            latest: vals[vals.length - 1],
          }
        : { count: 0, avg: 0, min: 0, max: 0, latest: 0 };
      return { ok: true, result: { metric, points, stats, metrics: names, projectId: resolved.project.id } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  // ─── FEATURE: Alert rules ───────────────────────────────────────
  // Delivery (S6): a fired rule reaches its owner as a Concord
  // notification — the bell is the one channel every account has.
  // Delivery is best-effort and never fails the macro that fired it.
  // M4 discipline: the notification names the rule and what changed,
  // and dedupe is structural — metric rules notify only on the
  // ok→alerting transition (not on every breaching sample), issue
  // rules on creation, regression rules on the reopen transition.
  function deliverAlert(userId, rule, content) {
    try {
      if (!userId || userId === "anon" || userId === "anonymous") return false;
      const r = createNotification(globalThis._concordSTATE, {
        userId,
        type: "debug_alert",
        content,
      });
      return !!r?.ok;
    } catch { return false; }
  }

  function fireIssueRules(s, userId, kind, issue) {
    const rules = dbgList(s.alertRules, userId).filter(
      (r) => r.enabled && (r.kind || "metric") === kind,
    );
    for (const rule of rules) {
      const what = kind === "regression"
        ? `Regression — ${issue.type}: ${issue.message} recurred after being resolved.`
        : `New issue — ${issue.type}: ${issue.message}`;
      if (deliverAlert(userId, rule, `Debug alert "${rule.name}": ${what}`)) {
        rule.triggerCount = (rule.triggerCount || 0) + 1;
        rule.lastTriggeredAt = new Date().toISOString();
      }
    }
    if (rules.length) saveDebug();
  }

  function evaluateRules(s, userId, metric, value, projectId, defaultId) {
    // S10: a sample recorded into one project only evaluates that
    // project's rules. Only metric-kind rules are threshold rules.
    const rules = dbgList(s.alertRules, userId).filter((r) =>
      (r.kind || "metric") === "metric" && r.metric === metric && r.enabled
      && (projectId == null || dbgRecordProject(r, defaultId) === projectId));
    const breaches = [];
    for (const rule of rules) {
      let breached = false;
      switch (rule.op) {
        case ">": breached = value > rule.threshold; break;
        case ">=": breached = value >= rule.threshold; break;
        case "<": breached = value < rule.threshold; break;
        case "<=": breached = value <= rule.threshold; break;
        case "==": breached = value === rule.threshold; break;
        default: breached = false;
      }
      const now = new Date().toISOString();
      if (breached) {
        const wasAlerting = rule.state === "alerting";
        rule.triggerCount = (rule.triggerCount || 0) + 1;
        rule.lastTriggeredAt = now;
        rule.lastValue = value;
        rule.state = "alerting";
        breaches.push({
          ruleId: rule.id, name: rule.name, metric, value,
          op: rule.op, threshold: rule.threshold, severity: rule.severity, at: now,
        });
        if (!wasAlerting) {
          deliverAlert(userId, rule,
            `Debug alert "${rule.name}": ${metric} is ${value} (${rule.op} ${rule.threshold}).`);
        }
      } else if (rule.state === "alerting") {
        rule.state = "ok";
        rule.lastValue = value;
      }
    }
    if (breaches.length) saveDebug();
    return breaches;
  }

  registerLensAction("debug", "alert-create", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const name = dbgClean(params.name, 120);
      if (!name) return { ok: false, error: "rule name required" };
      // kind: "metric" (threshold over a metric series), "issue" (a new
      // issue arrives), "regression" (a resolved issue recurs). The
      // channel is Concord notifications — the one channel every
      // account has; the field is stored so the surface can say so.
      const kind = ["metric", "issue", "regression"].includes(params.kind) ? params.kind : "metric";
      const resolved = dbgResolveProject(s, dbgActor(ctx), params);
      if (resolved.error) return { ok: false, error: resolved.error };
      const rule = {
        id: dbgId("alert"),
        projectId: resolved.project.id,
        name,
        kind,
        channel: "notifications",
        severity: ["critical", "warning", "info"].includes(params.severity) ? params.severity : "warning",
        enabled: params.enabled !== false,
        state: "ok",
        triggerCount: 0,
        lastTriggeredAt: null,
        lastValue: null,
        createdAt: new Date().toISOString(),
      };
      if (kind === "metric") {
        const metric = dbgClean(params.metric, 60);
        const threshold = dbgNum(params.threshold);
        if (!metric) return { ok: false, error: "metric required" };
        if (threshold == null) return { ok: false, error: "numeric threshold required" };
        if (!ALERT_OPS.includes(params.op)) return { ok: false, error: "op must be one of " + ALERT_OPS.join(" ") };
        Object.assign(rule, { metric, op: params.op, threshold });
      }
      dbgList(s.alertRules, dbgActor(ctx)).push(rule);
      saveDebug();
      return { ok: true, result: { rule } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  // Prove the channel without waiting for an error: deliver a test
  // notification through the exact path a real firing uses.
  registerLensAction("debug", "alert-test", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const rule = dbgList(s.alertRules, dbgActor(ctx)).find((r) => r.id === params.id);
      if (!rule) return { ok: false, error: "rule not found" };
      const delivered = deliverAlert(dbgActor(ctx), rule,
        `Test notification from Debug alert rule "${rule.name}" — this is the channel a real firing uses.`);
      if (!delivered) return { ok: false, error: "notification delivery failed" };
      return { ok: true, result: { delivered: true, channel: rule.channel || "notifications" } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  registerLensAction("debug", "alert-list", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const userId = dbgActor(ctx);
      const resolved = dbgResolveProject(s, userId, params);
      if (resolved.error) return { ok: false, error: resolved.error };
      const rules = dbgList(s.alertRules, userId)
        .filter((r) => dbgRecordProject(r, resolved.defaultId) === resolved.project.id);
      return {
        ok: true,
        result: {
          projectId: resolved.project.id,
          rules,
          count: rules.length,
          alerting: rules.filter((r) => r.state === "alerting").length,
        },
      };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  registerLensAction("debug", "alert-update", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const rule = dbgList(s.alertRules, dbgActor(ctx)).find((r) => r.id === params.id);
      if (!rule) return { ok: false, error: "rule not found" };
      if (params.name != null) rule.name = dbgClean(params.name, 120) || rule.name;
      if (params.threshold != null) {
        // FIX-debug-003 (Review 3 P3): create refuses a negative
        // threshold (the wave-2 input schema's num>=0 on alert-create);
        // the update path stored it verbatim, so an edit could save a
        // rule create would refuse. Mirror create here as well as in
        // the schema: a present threshold must be a finite number >= 0.
        const t = dbgNum(params.threshold);
        if (t == null || t < 0) return { ok: false, error: "invalid_input", field: "threshold", reason: "bounds_number", message: `threshold must be at least 0 (got ${params.threshold}).` };
        rule.threshold = t;
      }
      if (params.op != null && ALERT_OPS.includes(params.op)) rule.op = params.op;
      if (params.severity != null && ["critical", "warning", "info"].includes(params.severity)) rule.severity = params.severity;
      if (params.enabled != null) rule.enabled = !!params.enabled;
      saveDebug();
      return { ok: true, result: { rule } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  registerLensAction("debug", "alert-delete", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const arr = dbgList(s.alertRules, dbgActor(ctx));
      const i = arr.findIndex((r) => r.id === params.id);
      if (i < 0) return { ok: false, error: "rule not found" };
      arr.splice(i, 1);
      saveDebug();
      return { ok: true, result: { deleted: params.id } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  // ─── FEATURE: Release tracking ──────────────────────────────────
  // Register a deploy/version; ties errors to a release.
  registerLensAction("debug", "release-create", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const version = dbgClean(params.version, 60);
      if (!version) return { ok: false, error: "version required" };
      const userId = dbgActor(ctx);
      const resolved = dbgResolveProject(s, userId, params);
      if (resolved.error) return { ok: false, error: resolved.error };
      const list = dbgList(s.releases, userId);
      // S10: a version is unique per project, not per account — two
      // services can both ship a 1.0.0.
      if (list.some((r) => r.version === version
        && dbgRecordProject(r, resolved.defaultId) === resolved.project.id)) {
        return { ok: false, error: "release already tracked" };
      }
      const release = {
        id: dbgId("rel"),
        projectId: resolved.project.id,
        version,
        environment: dbgClean(params.environment, 40) || "production",
        notes: dbgClean(params.notes, 1000) || "",
        deployedBy: dbgClean(params.deployedBy, 80) || dbgActor(ctx),
        deployedAt: dbgClean(params.deployedAt, 40) || new Date().toISOString(),
      };
      list.push(release);
      saveDebug();
      return { ok: true, result: { release } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  // List releases, each annotated with the issues tied to it.
  registerLensAction("debug", "release-list", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const userId = dbgActor(ctx);
      const resolved = dbgResolveProject(s, userId, params);
      if (resolved.error) return { ok: false, error: resolved.error };
      const releases = dbgList(s.releases, userId)
        .filter((r) => dbgRecordProject(r, resolved.defaultId) === resolved.project.id);
      const issues = dbgList(s.issues, userId);
      const annotated = [...releases]
        .sort((a, b) => String(b.deployedAt).localeCompare(String(a.deployedAt)))
        .map((rel) => {
          // S10: a release is tied only to issues in its own project.
          const tied = issues.filter((i) => (i.releases || []).includes(rel.version)
            && dbgRecordProject(i, resolved.defaultId) === dbgRecordProject(rel, resolved.defaultId));
          return {
            ...rel,
            issueCount: tied.length,
            occurrenceCount: tied.reduce((n, i) => n + i.count, 0),
            newIssues: tied.filter((i) => (i.releases || [])[0] === rel.version).length,
            regressions: tied.filter((i) => i.regressed).length,
            openIssues: tied.filter((i) => i.status === "open").length,
            crashFree: tied.length === 0,
          };
        });
      return { ok: true, result: { releases: annotated, count: annotated.length, projectId: resolved.project.id } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  // Edit a release (FIX-debug-006 — releases could be created and
  // deleted but never edited). Issues tie to a release by its version
  // string, so a rename reties the project's issues in the same write.
  registerLensAction("debug", "release-update", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const userId = dbgActor(ctx);
      const arr = dbgList(s.releases, userId);
      const rel = arr.find((r) => r.id === params.id);
      if (!rel) return { ok: false, error: "release not found" };
      const resolved = dbgResolveProject(s, userId, params);
      if (resolved.error) return { ok: false, error: resolved.error };
      const relProject = dbgRecordProject(rel, resolved.defaultId);
      if (params.version != null) {
        const version = dbgClean(params.version, 60);
        if (!version) return { ok: false, error: "version required" };
        if (version !== rel.version) {
          if (arr.some((r) => r.id !== rel.id && r.version === version
            && dbgRecordProject(r, resolved.defaultId) === relProject)) {
            return { ok: false, error: "release already tracked" };
          }
          const oldVersion = rel.version;
          for (const issue of dbgList(s.issues, userId)) {
            if (Array.isArray(issue.releases) && issue.releases.includes(oldVersion)
              && dbgRecordProject(issue, resolved.defaultId) === relProject) {
              issue.releases = issue.releases.map((v) => (v === oldVersion ? version : v));
            }
          }
          rel.version = version;
        }
      }
      if (params.environment != null) rel.environment = dbgClean(params.environment, 40) || rel.environment;
      if (params.notes != null) rel.notes = dbgClean(params.notes, 1000);
      saveDebug();
      return { ok: true, result: { release: rel } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  registerLensAction("debug", "release-delete", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const arr = dbgList(s.releases, dbgActor(ctx));
      const i = arr.findIndex((r) => r.id === params.id);
      if (i < 0) return { ok: false, error: "release not found" };
      arr.splice(i, 1);
      saveDebug();
      return { ok: true, result: { deleted: params.id } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  /**
   * logAnalysis
   * Parse and analyze application logs for patterns, error rates, and anomalies.
   * artifact.data.logs = [{ timestamp, level, message, source?, context? }]
   */
  registerLensAction("debug", "logAnalysis", (ctx, artifact, params = {}) => {
  try {
    // Input arrives on the artifact (desk path) or as params (the
    // lensRun path the Debug UI's input panels use — pasted logs,
    // workspace data). Same dual-shape contract as the database quartet.
    const logs = artifact?.data?.logs || params.logs || params.input?.logs || [];
    if (logs.length === 0) return { ok: true, result: { message: "No logs to analyze." } };

    // Level distribution
    const levelCounts = {};
    for (const log of logs) {
      const level = (log.level || "info").toLowerCase();
      levelCounts[level] = (levelCounts[level] || 0) + 1;
    }

    // Error rate over time (bucket into windows)
    const sorted = [...logs]
      .map(l => ({ ...l, ts: new Date(l.timestamp).getTime() }))
      .filter(l => !isNaN(l.ts))
      .sort((a, b) => a.ts - b.ts);

    const timespan = sorted.length > 1 ? sorted[sorted.length - 1].ts - sorted[0].ts : 0;
    const bucketCount = Math.min(20, Math.max(1, Math.ceil(timespan / 60000))); // 1-min buckets
    const bucketSize = timespan > 0 ? timespan / bucketCount : 1;
    const errorTimeline = [];

    for (let i = 0; i < bucketCount; i++) {
      const start = sorted[0].ts + i * bucketSize;
      const end = start + bucketSize;
      const bucket = sorted.filter(l => l.ts >= start && l.ts < end);
      const errors = bucket.filter(l => ["error", "fatal", "critical"].includes((l.level || "").toLowerCase()));
      errorTimeline.push({
        bucket: i,
        start: new Date(start).toISOString(),
        total: bucket.length,
        errors: errors.length,
        errorRate: bucket.length > 0 ? Math.round((errors.length / bucket.length) * 10000) / 100 : 0,
      });
    }

    // Error spike detection
    const avgErrorRate = errorTimeline.length > 0
      ? errorTimeline.reduce((s, b) => s + b.errorRate, 0) / errorTimeline.length
      : 0;
    const spikes = errorTimeline.filter(b => b.errorRate > avgErrorRate * 2 && b.errors > 2);

    // Message pattern extraction (simple n-gram frequency)
    const patterns = {};
    for (const log of logs) {
      if (!log.message) continue;
      // Normalize: remove numbers, UUIDs, timestamps, hashes
      const normalized = log.message
        .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<UUID>")
        .replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/g, "<TIMESTAMP>")
        .replace(/\b\d+\.\d+\.\d+\.\d+\b/g, "<IP>")
        .replace(/\b[0-9a-f]{32,}\b/gi, "<HASH>")
        .replace(/\b\d{3,}\b/g, "<NUM>")
        .trim();

      patterns[normalized] = (patterns[normalized] || 0) + 1;
    }

    const topPatterns = Object.entries(patterns)
      .filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([pattern, count]) => ({ pattern: pattern.slice(0, 150), count, percentage: Math.round((count / logs.length) * 10000) / 100 }));

    // Source hotspots
    const sourceCounts = {};
    const sourceErrors = {};
    for (const log of logs) {
      const src = log.source || "unknown";
      sourceCounts[src] = (sourceCounts[src] || 0) + 1;
      if (["error", "fatal", "critical"].includes((log.level || "").toLowerCase())) {
        sourceErrors[src] = (sourceErrors[src] || 0) + 1;
      }
    }
    const sourceHotspots = Object.entries(sourceErrors)
      .map(([source, errors]) => ({
        source, errors, total: sourceCounts[source] || errors,
        errorRate: Math.round((errors / (sourceCounts[source] || errors)) * 10000) / 100,
      }))
      .sort((a, b) => b.errors - a.errors)
      .slice(0, 10);

    // Log volume rate (logs per second)
    const logsPerSecond = timespan > 0 ? Math.round((logs.length / (timespan / 1000)) * 100) / 100 : logs.length;

    return {
      ok: true, result: {
        totalLogs: logs.length,
        levelDistribution: levelCounts,
        errorRate: Math.round((((levelCounts.error || 0) + (levelCounts.fatal || 0) + (levelCounts.critical || 0)) / logs.length) * 10000) / 100,
        logsPerSecond,
        errorTimeline,
        spikes: spikes.length > 0 ? spikes : "none_detected",
        topPatterns,
        sourceHotspots,
        timespan: { start: sorted[0] ? new Date(sorted[0].ts).toISOString() : null, end: sorted.length > 0 ? new Date(sorted[sorted.length - 1].ts).toISOString() : null },
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * errorCluster
   * Cluster errors by similarity to identify unique error classes.
   * artifact.data.errors = [{ message, stack?, count?, firstSeen?, lastSeen?, source? }]
   */
  registerLensAction("debug", "errorCluster", (ctx, artifact, params = {}) => {
  try {
    const errors = artifact?.data?.errors || params.errors || params.input?.errors || [];
    if (errors.length === 0) return { ok: true, result: { message: "No errors to cluster." } };

    // Normalize error messages for grouping
    function normalize(msg) {
      return (msg || "")
        .replace(/0x[0-9a-fA-F]+/g, "<ADDR>")
        .replace(/\b\d+\b/g, "<N>")
        .replace(/['"][^'"]{0,100}['"]/g, "<STR>")
        .replace(/at .*:\d+:\d+/g, "at <LOC>")
        .replace(/\/[^\s]+/g, "<PATH>")
        .trim()
        .substring(0, 200);
    }

    // Jaccard similarity between two sets of tokens
    function similarity(a, b) {
      const setA = new Set(a.toLowerCase().split(/\s+/));
      const setB = new Set(b.toLowerCase().split(/\s+/));
      const intersection = [...setA].filter(x => setB.has(x)).length;
      const union = new Set([...setA, ...setB]).size;
      return union > 0 ? intersection / union : 0;
    }

    // Agglomerative clustering
    const items = errors.map((e, i) => ({
      ...e, id: i, normalized: normalize(e.message), cluster: i,
    }));

    const threshold = 0.5; // similarity threshold for merging
    let merged = true;
    let iterations = 0;
    while (merged && iterations < 50) {
      merged = false;
      iterations++;
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          if (items[i].cluster === items[j].cluster) continue;
          const sim = similarity(items[i].normalized, items[j].normalized);
          if (sim >= threshold) {
            // Merge j's cluster into i's
            const oldCluster = items[j].cluster;
            const newCluster = items[i].cluster;
            items.forEach(item => { if (item.cluster === oldCluster) item.cluster = newCluster; });
            merged = true;
          }
        }
      }
    }

    // Build cluster summaries
    const clusterMap = {};
    for (const item of items) {
      if (!clusterMap[item.cluster]) clusterMap[item.cluster] = [];
      clusterMap[item.cluster].push(item);
    }

    const clusters = Object.entries(clusterMap).map(([clusterId, members]) => {
      // Pick the most common message as representative
      const msgFreq = {};
      for (const m of members) {
        const key = m.normalized;
        msgFreq[key] = (msgFreq[key] || 0) + (m.count || 1);
      }
      const representative = Object.entries(msgFreq).sort((a, b) => b[1] - a[1])[0][0];

      const totalCount = members.reduce((s, m) => s + (m.count || 1), 0);
      const sources = [...new Set(members.map(m => m.source).filter(Boolean))];

      // Extract common stack frame (if available)
      const stacks = members.map(m => m.stack).filter(Boolean);
      let commonFrame = null;
      if (stacks.length > 0) {
        const frames = stacks[0].split('\n').slice(0, 5);
        for (const frame of frames) {
          const trimmed = frame.trim();
          if (stacks.every(s => s.includes(trimmed)) && trimmed.startsWith("at ")) {
            commonFrame = trimmed;
            break;
          }
        }
      }

      return {
        clusterId: parseInt(clusterId),
        representative,
        memberCount: members.length,
        totalOccurrences: totalCount,
        sources,
        commonFrame,
        firstSeen: members.map(m => m.firstSeen).filter(Boolean).sort()[0] || null,
        lastSeen: members.map(m => m.lastSeen).filter(Boolean).sort().pop() || null,
        severity: totalCount > 100 ? "critical" : totalCount > 10 ? "high" : totalCount > 3 ? "medium" : "low",
      };
    }).sort((a, b) => b.totalOccurrences - a.totalOccurrences);

    return {
      ok: true, result: {
        clusters,
        totalErrors: errors.length,
        uniqueClusters: clusters.length,
        deduplicationRatio: errors.length > 0 ? Math.round((1 - clusters.length / errors.length) * 10000) / 100 : 0,
        topCluster: clusters[0],
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * performanceProfile
   * Analyze performance traces to find bottlenecks.
   * artifact.data.traces = [{ name, startMs, endMs, parent?, metadata? }]
   */
  registerLensAction("debug", "performanceProfile", (ctx, artifact, params = {}) => {
  try {
    const traces = artifact?.data?.traces || params.traces || params.input?.traces || [];
    if (traces.length === 0) return { ok: true, result: { message: "No traces." } };

    const r = v => Math.round(v * 100) / 100;

    // Compute durations
    const spans = traces.map(t => ({
      ...t,
      duration: (t.endMs || 0) - (t.startMs || 0),
    }));

    // Aggregate by name
    const aggregated = {};
    for (const span of spans) {
      const name = span.name || "unknown";
      if (!aggregated[name]) aggregated[name] = { totalDuration: 0, count: 0, min: Infinity, max: 0, durations: [] };
      aggregated[name].totalDuration += span.duration;
      aggregated[name].count++;
      aggregated[name].min = Math.min(aggregated[name].min, span.duration);
      aggregated[name].max = Math.max(aggregated[name].max, span.duration);
      aggregated[name].durations.push(span.duration);
    }

    const profiles = Object.entries(aggregated).map(([name, data]) => {
      const sorted = data.durations.sort((a, b) => a - b);
      const p50 = sorted[Math.floor(sorted.length * 0.5)];
      const p95 = sorted[Math.floor(sorted.length * 0.95)];
      const p99 = sorted[Math.floor(sorted.length * 0.99)];
      const avg = data.totalDuration / data.count;
      const stdDev = Math.sqrt(data.durations.reduce((s, d) => s + Math.pow(d - avg, 2), 0) / data.count);

      return {
        name, invocations: data.count,
        totalMs: r(data.totalDuration),
        avgMs: r(avg), minMs: r(data.min), maxMs: r(data.max),
        p50Ms: r(p50), p95Ms: r(p95), p99Ms: r(p99),
        stdDevMs: r(stdDev),
        percentOfTotal: 0, // filled below
      };
    });

    const totalTime = profiles.reduce((s, p) => s + p.totalMs, 0);
    for (const p of profiles) {
      p.percentOfTotal = totalTime > 0 ? r((p.totalMs / totalTime) * 100) : 0;
    }

    profiles.sort((a, b) => b.totalMs - a.totalMs);

    // Build call tree if parent info available
    const callTree = {};
    for (const span of spans) {
      const parent = span.parent || "__root__";
      if (!callTree[parent]) callTree[parent] = [];
      callTree[parent].push({ name: span.name, duration: span.duration });
    }

    // Self-time computation (time not spent in children)
    const selfTime = {};
    for (const span of spans) {
      const children = spans.filter(s => s.parent === span.name);
      const childTime = children.reduce((s, c) => s + c.duration, 0);
      const self = Math.max(0, span.duration - childTime);
      selfTime[span.name] = (selfTime[span.name] || 0) + self;
    }

    const bottlenecks = Object.entries(selfTime)
      .map(([name, self]) => ({ name, selfTimeMs: r(self), percentSelfTime: totalTime > 0 ? r((self / totalTime) * 100) : 0 }))
      .sort((a, b) => b.selfTimeMs - a.selfTimeMs)
      .slice(0, 10);

    // Detect slow outliers (spans > 2x their average)
    const slowOutliers = spans
      .filter(s => {
        const agg = aggregated[s.name];
        return agg && s.duration > (agg.totalDuration / agg.count) * 2 && s.duration > 10;
      })
      .map(s => ({ name: s.name, durationMs: r(s.duration), avgMs: r(aggregated[s.name].totalDuration / aggregated[s.name].count) }))
      .slice(0, 10);

    return {
      ok: true, result: {
        profiles: profiles.slice(0, 20),
        bottlenecks,
        slowOutliers,
        totalTraces: traces.length,
        totalDurationMs: r(totalTime),
        uniqueOperations: profiles.length,
        hotPath: profiles.slice(0, 3).map(p => p.name),
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * stackTraceAnalysis
   * Parse and analyze stack traces to extract root causes and common frames.
   * artifact.data.stackTraces = [{ error, stack, timestamp?, context? }]
   */
  registerLensAction("debug", "stackTraceAnalysis", (ctx, artifact, params = {}) => {
  try {
    const traces = artifact?.data?.stackTraces || params.stackTraces || params.input?.stackTraces || [];
    if (traces.length === 0) return { ok: true, result: { message: "No stack traces." } };

    const parsed = traces.map(t => {
      const lines = (t.stack || "").split("\n").map(l => l.trim()).filter(Boolean);
      const errorLine = lines[0] || t.error || "Unknown error";

      // Parse frames
      const frames = lines.slice(1).map(line => {
        // JS-style: "at functionName (file:line:col)" or "at file:line:col"
        const jsMatch = line.match(/at\s+(?:(.+?)\s+\()?(.+?):(\d+):(\d+)\)?/);
        if (jsMatch) {
          return { fn: jsMatch[1] || "<anonymous>", file: jsMatch[2], line: parseInt(jsMatch[3]), col: parseInt(jsMatch[4]), raw: line };
        }
        // Python-style: 'File "file.py", line N, in function'
        const pyMatch = line.match(/File "(.+?)", line (\d+), in (.+)/);
        if (pyMatch) {
          return { fn: pyMatch[3], file: pyMatch[1], line: parseInt(pyMatch[2]), raw: line };
        }
        return { fn: null, file: null, line: null, raw: line };
      }).filter(f => f.fn || f.file);

      // Classify error type
      const errorType = errorLine.match(/^(\w+Error|\w+Exception)/)?.[1] || "Unknown";

      // Identify user code vs library code
      const userFrames = frames.filter(f => f.file && !f.file.includes("node_modules") && !f.file.includes("site-packages") && !f.file.includes("/lib/"));
      const libraryFrames = frames.filter(f => f.file && (f.file.includes("node_modules") || f.file.includes("site-packages")));

      return {
        error: errorLine, errorType,
        totalFrames: frames.length,
        topUserFrame: userFrames[0] || null,
        topLibraryFrame: libraryFrames[0] || null,
        userFrameCount: userFrames.length,
        libraryFrameCount: libraryFrames.length,
        frames: frames.slice(0, 10),
        timestamp: t.timestamp,
        context: t.context,
      };
    });

    // Find common frames across traces
    const frameFrequency = {};
    for (const p of parsed) {
      const seen = new Set();
      for (const f of p.frames) {
        const key = `${f.file || "?"}:${f.fn || "?"}`;
        if (!seen.has(key)) {
          frameFrequency[key] = (frameFrequency[key] || 0) + 1;
          seen.add(key);
        }
      }
    }

    const commonFrames = Object.entries(frameFrequency)
      .filter(([, count]) => count >= 2)
      .map(([frame, count]) => ({ frame, occurrences: count, percentage: Math.round((count / traces.length) * 100) }))
      .sort((a, b) => b.occurrences - a.occurrences)
      .slice(0, 10);

    // Error type distribution
    const errorTypes = {};
    for (const p of parsed) {
      errorTypes[p.errorType] = (errorTypes[p.errorType] || 0) + 1;
    }

    // Root cause candidates (most common top user frames)
    const rootCauses = {};
    for (const p of parsed) {
      if (p.topUserFrame) {
        const key = `${p.topUserFrame.file}:${p.topUserFrame.line} (${p.topUserFrame.fn})`;
        if (!rootCauses[key]) rootCauses[key] = { location: key, errors: [], count: 0 };
        rootCauses[key].count++;
        if (rootCauses[key].errors.length < 3) rootCauses[key].errors.push(p.error);
      }
    }
    const topRootCauses = Object.values(rootCauses).sort((a, b) => b.count - a.count).slice(0, 5);

    return {
      ok: true, result: {
        totalTraces: traces.length,
        errorTypeDistribution: errorTypes,
        parsedTraces: parsed.slice(0, 10),
        commonFrames,
        rootCauseCandidates: topRootCauses,
        userVsLibrary: {
          avgUserFrames: Math.round(parsed.reduce((s, p) => s + p.userFrameCount, 0) / parsed.length * 10) / 10,
          avgLibraryFrames: Math.round(parsed.reduce((s, p) => s + p.libraryFrameCount, 0) / parsed.length * 10) / 10,
        },
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ─── FEATURE: Uptime monitors (S11) ─────────────────────────────
  // The one monitoring feature whose feed is ours: Concord probes a
  // registered URL itself — no DSN, no SDK, no inbound endpoint.
  // Checks run on the platform heartbeat (due-ness by wall clock per
  // monitor) and on demand via monitor-check. Down/recovery
  // transitions notify through the same channel as alert rules.
  // Monitors are member-reachable and the server runs on a host with loopback services and a home LAN, so
  // every probe goes through the SSRF guard (scheme allowlist, private/loopback/link-local/metadata block,
  // DNS pinned to the validated IP) and never follows a redirect: a 30x is reported as the status it is, it
  // is not chased into a private address. Per-user count is capped so one member cannot starve the heartbeat.
  const MAX_MONITORS_PER_USER = Math.max(1, Number(process.env.CONCORD_DEBUG_MAX_MONITORS) || 20);

  async function monitorUrlOk(raw) {
    let u;
    try { u = new URL(raw); } catch { return { ok: false, error: "invalid URL" }; }
    if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, error: "only http(s) URLs can be monitored" };
    if (u.username || u.password) return { ok: false, error: "URLs with embedded credentials cannot be monitored" };
    const verdict = await assessPublicUrl(u.toString());
    if (!verdict.ok) return { ok: false, error: "that address cannot be monitored (private, loopback or invalid)" };
    return { ok: true, url: u.toString() };
  }

  async function runMonitorCheck(s, userId, monitor) {
    const started = Date.now();
    let outcome;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      try {
        const res = await fetchPublicUrl(monitor.url, { method: "GET", redirect: "manual", cache: "no-store", signal: ctrl.signal });
        outcome = { ok: res.status >= 200 && res.status < 400, statusCode: res.status, error: null };
      } finally { clearTimeout(timer); }
    } catch (e) {
      outcome = { ok: false, statusCode: null, error: String(e?.name === "AbortError" ? "timeout after 5s" : e?.message || e).slice(0, 160) };
    }
    const entry = {
      at: new Date().toISOString(),
      ok: outcome.ok,
      statusCode: outcome.statusCode,
      latencyMs: Date.now() - started,
      error: outcome.error,
    };
    const prev = monitor.status;
    monitor.status = outcome.ok ? "up" : "down";
    monitor.lastCheckedAt = entry.at;
    monitor.lastStatusCode = outcome.statusCode;
    monitor.lastLatencyMs = entry.latencyMs;
    monitor.lastError = outcome.error;
    monitor.history = [...(monitor.history || []), entry].slice(-50);
    if (prev !== monitor.status && prev !== undefined) {
      if (monitor.status === "down") {
        deliverAlert(userId, monitor,
          `Debug monitor "${monitor.name}": ${monitor.url} is DOWN (${outcome.error || `HTTP ${outcome.statusCode}`}).`);
      } else if (prev === "down") {
        deliverAlert(userId, monitor,
          `Debug monitor "${monitor.name}": ${monitor.url} recovered (HTTP ${outcome.statusCode}).`);
      }
    }
    saveDebug();
    return entry;
  }

  registerLensAction("debug", "monitor-create", async (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      if (dbgList(s.monitors, dbgActor(ctx)).length >= MAX_MONITORS_PER_USER) {
        return { ok: false, error: `monitor limit reached (${MAX_MONITORS_PER_USER}) — delete one first` };
      }
      const check = await monitorUrlOk(dbgClean(params.url, 500));
      if (!check.ok) return { ok: false, error: check.error };
      const interval = Math.max(1, Math.min(1440, Math.round(dbgNum(params.intervalMinutes) ?? 5)));
      const monitor = {
        id: dbgId("mon"),
        name: dbgClean(params.name, 120) || check.url,
        url: check.url,
        intervalMinutes: interval,
        enabled: params.enabled !== false,
        status: "unknown",
        lastCheckedAt: null,
        lastStatusCode: null,
        lastLatencyMs: null,
        lastError: null,
        history: [],
        createdAt: new Date().toISOString(),
      };
      dbgList(s.monitors, dbgActor(ctx)).push(monitor);
      saveDebug();
      return { ok: true, result: { monitor } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  registerLensAction("debug", "monitor-list", (ctx, _a, _params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const monitors = dbgList(s.monitors, dbgActor(ctx));
      return {
        ok: true,
        result: {
          monitors,
          count: monitors.length,
          down: monitors.filter((m) => m.status === "down").length,
        },
      };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  registerLensAction("debug", "monitor-update", async (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const monitor = dbgList(s.monitors, dbgActor(ctx)).find((m) => m.id === params.id);
      if (!monitor) return { ok: false, error: "monitor not found" };
      if (params.name != null) monitor.name = dbgClean(params.name, 120) || monitor.name;
      if (params.url != null) {
        const check = await monitorUrlOk(dbgClean(params.url, 500));
        if (!check.ok) return { ok: false, error: check.error };
        monitor.url = check.url;
      }
      if (params.intervalMinutes != null) {
        const n = dbgNum(params.intervalMinutes);
        if (n != null) monitor.intervalMinutes = Math.max(1, Math.min(1440, Math.round(n)));
      }
      if (params.enabled != null) monitor.enabled = !!params.enabled;
      saveDebug();
      return { ok: true, result: { monitor } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  registerLensAction("debug", "monitor-delete", (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const arr = dbgList(s.monitors, dbgActor(ctx));
      const i = arr.findIndex((m) => m.id === params.id);
      if (i < 0) return { ok: false, error: "monitor not found" };
      arr.splice(i, 1);
      saveDebug();
      return { ok: true, result: { deleted: params.id } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  registerLensAction("debug", "monitor-check", async (ctx, _a, params = {}) => {
    const s = getDebugState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    try {
      const userId = dbgActor(ctx);
      const all = dbgList(s.monitors, userId);
      const targets = params.id ? all.filter((m) => m.id === params.id) : all.filter((m) => m.enabled);
      if (params.id && targets.length === 0) return { ok: false, error: "monitor not found" };
      const results = [];
      for (const m of targets.slice(0, 10)) {
        results.push({ monitorId: m.id, ...(await runMonitorCheck(s, userId, m)) });
      }
      return { ok: true, result: { checked: results.length, results } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  // Background probing on the platform heartbeat: a monitor is due
  // when its own interval has elapsed since its last check. Bounded
  // per tick; a failure here must never break domain registration.
  try {
    registerHeartbeat("debug-uptime-monitors", {
      // Not "cpu": it only waits on the network, and a "cpu" job never runs on a small machine or while
      // nobody is here, which is just when a monitor is wanted.
      frequency: 6,
      scope: "global",
      handler: async () => {
        const s = getDebugState();
        if (!s) return;
        const now = Date.now();
        const due = [];
        for (const [userId, monitors] of s.monitors.entries()) {
          for (const m of monitors) {
            if (due.length >= 20) break;
            if (!m.enabled) continue;
            const last = m.lastCheckedAt ? new Date(m.lastCheckedAt).getTime() : 0;
            if (now - last < m.intervalMinutes * 60000) continue;
            due.push([userId, m]);
          }
        }
        // Together, so twenty dead sites cost one 5-second wait, not twenty.
        await Promise.allSettled(due.map(([userId, m]) => runMonitorCheck(s, userId, m)));
      },
    });
  } catch { /* heartbeat registry unavailable — on-demand checks still work */ }
}
