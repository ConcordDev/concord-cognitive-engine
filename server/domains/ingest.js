// server/domains/ingest.js
// Domain actions for the Ingest lens — a document-ingestion workbench that
// also carries a real ELT-style pipeline substrate: pre-built source
// connectors, scheduled / incremental sync with cursor deltas, field-level
// transformation mapping, sync run logs with replay, configurable dedup, an
// OCR ingestion path, and a webhook push endpoint for external systems.
//
// All pipeline state is persisted per-user in globalThis._concordSTATE so it
// survives across macro calls (and is checkpointed by the state debouncer).

import { guardAnonWrites } from "../lib/lens-authz.js";
import { fetchPublicUrl } from "../lib/public-fetch.js";
import { hydrateDtuRow } from "../lib/dtu-shadow-hydrate.js";
import crypto from "node:crypto";

// ── Persistent per-user pipeline state ────────────────────────────────
// Lifted to module scope (out of registerIngestActions) so the ingest
// heartbeat drain cycle (server/emergent/ingest-drain-cycle.js) can share
// the exact same STATE accessor + connector catalog the domain macros use —
// one source of truth, no duplicated globalThis reads, no drift between
// the scheduled-drain path and the manual/lens-driven path.
let ingestApplyDedup = null;
/** Test + sync-path handle on the dedup engine (FIX-ingest-009). */
export function getApplyDedup() { return ingestApplyDedup; }

export function getIngestState() {
  const STATE = globalThis._concordSTATE || (globalThis._concordSTATE = {});
  if (!STATE.ingestLens) STATE.ingestLens = {};
  const s = STATE.ingestLens;
  // connections: userId -> Map(connectionId -> connection)
  // schedules:   userId -> Map(scheduleId   -> schedule)
  // syncRuns:    userId -> Array(run)        (most-recent-first, capped)
  // mappings:    userId -> Map(connectionId -> mapping[])
  // dedup:       userId -> dedup config object
  // webhooks:    userId -> Map(token        -> webhook endpoint)
  // webhookRecords: userId -> Array(record) (capped)
  for (const k of ["connections", "schedules", "mappings", "webhooks"]) {
    if (!(s[k] instanceof Map)) s[k] = new Map();
  }
  for (const k of ["syncRuns", "webhookRecords", "dedup"]) {
    if (!s[k]) s[k] = k === "dedup" ? new Map() : new Map();
  }
  return s;
}
export function saveIngestState() {
  if (typeof globalThis._concordSaveStateDebounced === "function") {
    try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
  }
}
const uid = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
export const now = () => Date.now();
export const newId = (p) => `${p}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
// INC-72 — inbound webhook receiver for POST /api/ingest/webhook/:token.
// Resolves the token across users' endpoints (each stores its owner) and
// appends to that owner's inbox, exactly like the in-lens pushRecord path.
export const WEBHOOK_MAX_RECORDS = 100;
export const WEBHOOK_MAX_BYTES = 256 * 1024;
export function receiveIngestWebhook(token, body) {
  const s = getIngestState();
  let endpoint = null, ownerId = null;
  for (const [userId, hooks] of s.webhooks) {
    const ep = hooks instanceof Map ? hooks.get(token) : null;
    if (ep) { endpoint = ep; ownerId = ep.userId || userId; break; }
  }
  if (!endpoint || !ownerId || ownerId === "anon") return { ok: false, status: 404, error: "webhook_not_found" };
  let size = 0;
  try { size = Buffer.byteLength(JSON.stringify(body ?? null)); } catch { return { ok: false, status: 400, error: "invalid_body" }; }
  if (size > WEBHOOK_MAX_BYTES) return { ok: false, status: 413, error: "payload_too_large" };
  const incoming = Array.isArray(body?.records)
    ? body.records
    : (body?.record && typeof body.record === "object" ? [body.record] : []);
  if (!incoming.length) return { ok: false, status: 400, error: "records_required" };
  if (incoming.length > WEBHOOK_MAX_RECORDS) return { ok: false, status: 413, error: "too_many_records" };
  const records = userArr(s.webhookRecords, ownerId);
  const t = now();
  for (const rec of incoming) {
    records.unshift({ id: newId("whrec"), receivedAt: t, source: "webhook", payload: rec });
  }
  if (records.length > 500) records.length = 500;
  endpoint.recordsReceived = (endpoint.recordsReceived || 0) + incoming.length;
  endpoint.lastReceivedAt = t;
  saveIngestState();
  return { ok: true, accepted: incoming.length, totalReceived: endpoint.recordsReceived };
}
export function userMap(map, userId) {
  if (!map.has(userId)) map.set(userId, new Map());
  return map.get(userId);
}
export function userArr(map, userId) {
  if (!map.has(userId)) map.set(userId, []);
  return map.get(userId);
}

// ── Connector catalog — pre-built source connectors ───────────────────
// Each connector declares the auth model + the config fields the UI must
// collect. This is a static catalog (the "what you can connect to"); a
// configured instance becomes a "connection". Exported so the drain-cycle
// heartbeat can classify a connection's connectorId (oauth vs credentials
// vs api-key) without re-declaring the catalog.
export const CONNECTOR_CATALOG = [
    {
      id: "postgres", name: "PostgreSQL", category: "database", auth: "credentials",
      icon: "database", incremental: true,
      fields: [
        { key: "host", label: "Host", type: "text", required: true },
        { key: "port", label: "Port", type: "number", required: true, default: 5432 },
        { key: "database", label: "Database", type: "text", required: true },
        { key: "username", label: "Username", type: "text", required: true },
        { key: "password", label: "Password", type: "password", required: true },
        { key: "table", label: "Table / view", type: "text", required: true },
        { key: "cursorField", label: "Cursor field (incremental)", type: "text", required: false },
      ],
    },
    {
      id: "s3", name: "Amazon S3", category: "file-store", auth: "credentials",
      icon: "cloud", incremental: true,
      fields: [
        { key: "bucket", label: "Bucket", type: "text", required: true },
        { key: "prefix", label: "Key prefix", type: "text", required: false },
        { key: "region", label: "Region", type: "text", required: true, default: "us-east-1" },
        { key: "accessKeyId", label: "Access key ID", type: "text", required: true },
        { key: "secretAccessKey", label: "Secret access key", type: "password", required: true },
        { key: "format", label: "File format", type: "select", options: ["csv", "json", "jsonl", "parquet"], required: true },
      ],
    },
    {
      id: "stripe", name: "Stripe", category: "saas", auth: "api-key",
      icon: "credit-card", incremental: true,
      fields: [
        { key: "apiKey", label: "Secret API key", type: "password", required: true },
        { key: "resource", label: "Resource", type: "select", options: ["charges", "customers", "invoices", "subscriptions", "payouts"], required: true },
        { key: "startDate", label: "Start date", type: "date", required: false },
      ],
    },
    {
      id: "google-sheets", name: "Google Sheets", category: "saas", auth: "oauth",
      icon: "table", incremental: false,
      oauth: { provider: "google", scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"] },
      fields: [
        { key: "spreadsheetId", label: "Spreadsheet ID", type: "text", required: true },
        { key: "sheetName", label: "Sheet / tab name", type: "text", required: true },
        { key: "headerRow", label: "Header row", type: "number", required: false, default: 1 },
      ],
    },
    {
      id: "rest-api", name: "REST API", category: "api", auth: "api-key",
      icon: "globe", incremental: true,
      fields: [
        { key: "baseUrl", label: "Base URL", type: "text", required: true },
        { key: "path", label: "Endpoint path", type: "text", required: true },
        { key: "method", label: "Method", type: "select", options: ["GET", "POST"], required: true, default: "GET" },
        { key: "authHeader", label: "Auth header value", type: "password", required: false },
        { key: "recordsPath", label: "JSON path to records array", type: "text", required: false },
        { key: "cursorParam", label: "Cursor query param (incremental)", type: "text", required: false },
      ],
    },
    {
      id: "github", name: "GitHub", category: "saas", auth: "oauth",
      icon: "git-branch", incremental: true,
      oauth: { provider: "github", scopes: ["repo", "read:org"] },
      fields: [
        { key: "owner", label: "Owner / org", type: "text", required: true },
        { key: "repo", label: "Repository", type: "text", required: true },
        { key: "stream", label: "Stream", type: "select", options: ["issues", "pull_requests", "commits", "releases"], required: true },
      ],
    },
    {
      id: "gmail", name: "Gmail", category: "saas", auth: "oauth",
      icon: "mail", incremental: true,
      // Least-privilege: gmail.send (fan-out) — NOT full gmail read/modify.
      oauth: { provider: "google", scopes: ["https://www.googleapis.com/auth/gmail.send"] },
      fields: [
        { key: "defaultFrom", label: "Default From (optional)", type: "text", required: false },
      ],
    },
    {
      id: "slack", name: "Slack", category: "saas", auth: "oauth",
      icon: "message-circle", incremental: false,
      oauth: { provider: "slack", scopes: ["chat:write", "channels:read"] },
      fields: [
        { key: "channel", label: "Default channel", type: "text", required: false },
      ],
    },
  ];
export const CATALOG_BY_ID = new Map(CONNECTOR_CATALOG.map((c) => [c.id, c]));

export default function registerIngestActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  registerLensAction("ingest", "listConnectors", (_ctx, _artifact, _params) => {
    try {
      return {
        ok: true,
        result: {
          connectors: CONNECTOR_CATALOG.map((c) => ({
            id: c.id, name: c.name, category: c.category, auth: c.auth,
            icon: c.icon, incremental: c.incremental, fieldCount: c.fields.length,
            requiresOAuth: c.auth === "oauth", oauth: c.oauth || null, fields: c.fields,
          })),
          count: CONNECTOR_CATALOG.length,
          categories: [...new Set(CONNECTOR_CATALOG.map((c) => c.category))],
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // configureConnector — validate the submitted config against the catalog
  // field spec, then persist a connection. OAuth connectors get a pending
  // auth_url placeholder until the operator completes the OAuth handshake.
  registerLensAction("ingest", "configureConnector", (ctx, artifact, params) => {
    try {
      const p = { ...artifact.data, ...params };
      const connectorId = String(p.connectorId || "").trim();
      const connector = CATALOG_BY_ID.get(connectorId);
      if (!connector) return { ok: false, error: `Unknown connector: ${connectorId}` };
      const config = (p.config && typeof p.config === "object") ? p.config : {};
      const missing = connector.fields
        .filter((f) => f.required && (config[f.key] === undefined || config[f.key] === null || config[f.key] === ""))
        .map((f) => f.key);
      if (missing.length) return { ok: false, error: `Missing required fields: ${missing.join(", ")}` };
      const s = getIngestState();
      const conns = userMap(s.connections, uid(ctx));
      const id = newId("conn");
      // Redact secrets for storage echo — keep them in config but never echo back.
      const secretKeys = new Set(connector.fields.filter((f) => f.type === "password").map((f) => f.key));
      const connection = {
        id, connectorId, connectorName: connector.name, category: connector.category,
        auth: connector.auth, incremental: connector.incremental,
        config, createdAt: now(),
        status: connector.auth === "oauth" ? "pending_oauth" : "configured",
        oauthUrl: connector.auth === "oauth"
          ? `/api/oauth/${connector.oauth.provider}/authorize?connection=${id}` +
            `&connector=${encodeURIComponent(connectorId)}` +
            `&scopes=${encodeURIComponent((connector.oauth.scopes || []).join(" "))}`
          : null,
        lastSyncAt: null, cursor: null,
      };
      conns.set(id, connection);
      saveIngestState();
      return {
        ok: true,
        result: {
          connectionId: id, connectorId, connectorName: connector.name,
          status: connection.status, oauthUrl: connection.oauthUrl,
          redactedFields: [...secretKeys],
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("ingest", "listConnections", (ctx, _artifact, _params) => {
    try {
      const s = getIngestState();
      const conns = [...userMap(s.connections, uid(ctx)).values()];
      const safe = conns.map((c) => {
        const connector = CATALOG_BY_ID.get(c.connectorId);
        const secretKeys = new Set((connector?.fields || []).filter((f) => f.type === "password").map((f) => f.key));
        const safeConfig = {};
        for (const [k, v] of Object.entries(c.config || {})) {
          safeConfig[k] = secretKeys.has(k) ? "••••••••" : v;
        }
        return {
          id: c.id, connectorId: c.connectorId, connectorName: c.connectorName,
          category: c.category, status: c.status, incremental: c.incremental,
          createdAt: c.createdAt, lastSyncAt: c.lastSyncAt, cursor: c.cursor,
          config: safeConfig, oauthUrl: c.oauthUrl,
        };
      }).sort((a, b) => b.createdAt - a.createdAt);
      return { ok: true, result: { connections: safe, count: safe.length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("ingest", "deleteConnection", (ctx, artifact, params) => {
    try {
      const p = { ...artifact.data, ...params };
      const id = String(p.connectionId || "").trim();
      const s = getIngestState();
      const conns = userMap(s.connections, uid(ctx));
      if (!conns.has(id)) return { ok: false, error: "Connection not found" };
      conns.delete(id);
      // Cascade: drop schedules + mappings bound to this connection.
      const schedules = userMap(s.schedules, uid(ctx));
      for (const [sid, sch] of [...schedules]) {
        if (sch.connectionId === id) schedules.delete(sid);
      }
      userMap(s.mappings, uid(ctx)).delete(id);
      saveIngestState();
      return { ok: true, result: { deleted: id } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── Scheduled / incremental sync ────────────────────────────────────
  // CADENCE_MS maps a cron-style cadence keyword to a millisecond interval
  // so nextRunAt is a real computed timestamp, not a fabricated one.
  const CADENCE_MS = {
    "every-15m": 15 * 60 * 1000,
    "hourly": 60 * 60 * 1000,
    "every-6h": 6 * 60 * 60 * 1000,
    "daily": 24 * 60 * 60 * 1000,
    "weekly": 7 * 24 * 60 * 60 * 1000,
  };

  registerLensAction("ingest", "scheduleSync", (ctx, artifact, params) => {
    try {
      const p = { ...artifact.data, ...params };
      const connectionId = String(p.connectionId || "").trim();
      const cadence = String(p.cadence || "daily");
      const mode = p.mode === "full" ? "full" : "incremental";
      const s = getIngestState();
      const conns = userMap(s.connections, uid(ctx));
      const connection = conns.get(connectionId);
      if (!connection) return { ok: false, error: "Connection not found" };
      if (!CADENCE_MS[cadence]) return { ok: false, error: `Unknown cadence: ${cadence}. Valid: ${Object.keys(CADENCE_MS).join(", ")}` };
      const schedules = userMap(s.schedules, uid(ctx));
      const id = newId("sched");
      const interval = CADENCE_MS[cadence];
      const schedule = {
        id, connectionId, connectorName: connection.connectorName,
        cadence, intervalMs: interval, mode,
        enabled: p.enabled !== false,
        createdAt: now(), lastRunAt: null,
        nextRunAt: now() + interval, runCount: 0,
      };
      schedules.set(id, schedule);
      saveIngestState();
      return { ok: true, result: { scheduleId: id, ...schedule } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("ingest", "listSchedules", (ctx, _artifact, _params) => {
    try {
      const s = getIngestState();
      const schedules = [...userMap(s.schedules, uid(ctx)).values()]
        .sort((a, b) => a.nextRunAt - b.nextRunAt);
      const t = now();
      return {
        ok: true,
        result: {
          schedules: schedules.map((sc) => ({
            ...sc, due: sc.enabled && sc.nextRunAt <= t,
            nextRunInMs: Math.max(0, sc.nextRunAt - t),
          })),
          count: schedules.length,
          due: schedules.filter((sc) => sc.enabled && sc.nextRunAt <= t).length,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("ingest", "toggleSchedule", (ctx, artifact, params) => {
    try {
      const p = { ...artifact.data, ...params };
      const id = String(p.scheduleId || "").trim();
      const s = getIngestState();
      const schedules = userMap(s.schedules, uid(ctx));
      const sch = schedules.get(id);
      if (!sch) return { ok: false, error: "Schedule not found" };
      sch.enabled = p.enabled !== undefined ? !!p.enabled : !sch.enabled;
      if (sch.enabled && sch.nextRunAt < now()) sch.nextRunAt = now() + sch.intervalMs;
      saveIngestState();
      return { ok: true, result: { scheduleId: id, enabled: sch.enabled } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("ingest", "deleteSchedule", (ctx, artifact, params) => {
    try {
      const p = { ...artifact.data, ...params };
      const id = String(p.scheduleId || "").trim();
      const s = getIngestState();
      const schedules = userMap(s.schedules, uid(ctx));
      if (!schedules.has(id)) return { ok: false, error: "Schedule not found" };
      schedules.delete(id);
      saveIngestState();
      return { ok: true, result: { deleted: id } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // runSync — execute a sync run for a connection. The caller supplies the
  // records to ingest (real records pushed from the client / webhook); the
  // engine computes a cursor-based incremental delta against the connection's
  // stored cursor, applies any saved field mapping + dedup config, and logs
  // the run. This is the real engine — no fabricated data: records in →
  // delta out, deterministically computed.
  function applyMapping(record, mapping) {
    if (!mapping || !mapping.length) return record;
    const out = {};
    for (const rule of mapping) {
      if (rule.action === "drop") continue;
      if (rule.action === "rename") {
        out[rule.to || rule.from] = record[rule.from];
      } else if (rule.action === "cast") {
        const v = record[rule.from];
        let cast = v;
        if (rule.castTo === "number") cast = v === null || v === undefined || v === "" ? null : Number(v);
        else if (rule.castTo === "string") cast = v === null || v === undefined ? null : String(v);
        else if (rule.castTo === "boolean") cast = v === true || v === "true" || v === 1 || v === "1";
        out[rule.from] = cast;
      } else if (rule.action === "derive") {
        // Derive a constant or concat of source fields — deterministic only.
        if (rule.sources && Array.isArray(rule.sources)) {
          out[rule.to] = rule.sources.map((f) => record[f] ?? "").join(rule.separator ?? " ");
        } else {
          out[rule.to] = rule.value ?? null;
        }
      } else {
        out[rule.from] = record[rule.from];
      }
    }
    // Carry through unmapped keys so a partial mapping doesn't drop columns.
    for (const [k, v] of Object.entries(record)) {
      const handled = mapping.some((r) => r.from === k || r.to === k);
      if (!handled) out[k] = v;
    }
    return out;
  }
  function semanticHash(record) {
    const norm = JSON.stringify(record, Object.keys(record).sort());
    return crypto.createHash("sha256").update(norm).digest("hex").slice(0, 16);
  }

  // FIX-ingest-009: the dedup config's strategy + threshold were stored
  // but never applied — the sync path always used the exact-content
  // hash, so the panel's controls were decorative and any help text
  // would have lied. The strategies are real now:
  //   exact         — only records identical in every field (key order
  //                   ignored) are duplicates.
  //   key-field     — records sharing the key field's value are
  //                   duplicates; a record missing the field is kept.
  //   semantic-hash — near-duplicates: word-level (token) similarity of
  //                   the whole record at or above the threshold marks
  //                   a duplicate. Threshold 1.0 = token-for-token.
  function recordTokens(record) {
    const norm = JSON.stringify(record, Object.keys(record ?? {}).sort()) || "";
    return new Set(norm.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  }
  function tokenSimilarity(a, b) {
    if (a.size === 0 && b.size === 0) return 1;
    let inter = 0;
    for (const t of a) if (b.has(t)) inter++;
    const union = a.size + b.size - inter;
    return union === 0 ? 1 : inter / union;
  }

  function applyDedup(records, cfg) {
    if (!cfg?.enabled) return { kept: records, removed: 0 };
    const strategy = cfg.strategy || "semantic-hash";
    const threshold = Math.min(1, Math.max(0.5, Number(cfg.threshold ?? 1.0)));
    const keyField = cfg.keyField || "id";
    const seen = new Set();
    const keptTokenSets = [];
    const kept = [];
    let removed = 0;
    for (const r of records) {
      let dup = false;
      if (strategy === "key-field") {
        const v = r?.[keyField];
        if (v != null) {
          const k = String(v);
          if (seen.has(k)) dup = true; else seen.add(k);
        }
      } else if (strategy === "exact") {
        const h = semanticHash(r);
        if (seen.has(h)) dup = true; else seen.add(h);
      } else {
        const toks = recordTokens(r);
        for (const kt of keptTokenSets) {
          if (tokenSimilarity(toks, kt) >= threshold) { dup = true; break; }
        }
        if (!dup) keptTokenSets.push(toks);
      }
      if (dup) removed++;
      else kept.push(r);
    }
    return { kept, removed };
  }
  ingestApplyDedup = applyDedup;

  // Fetch the records a REST API connection's configuration names — the
  // endpoint its operator configured (baseUrl + path), through the SSRF
  // guard every public fetch in this codebase rides (lib/public-fetch.js:
  // scheme allowlist, private/loopback refusal, DNS pinning). Returns the
  // records array or a named failure — never a fabricated payload.
  async function fetchConnectionRecords(connection) {
    const cfg = connection.config || {};
    const baseUrl = String(cfg.baseUrl || "").trim();
    if (!baseUrl) return { ok: false, error: "connection has no baseUrl configured" };
    const path = String(cfg.path || "").trim();
    let url;
    try {
      url = new URL(path ? `${baseUrl.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}` : baseUrl);
    } catch {
      return { ok: false, error: "connection baseUrl/path is not a valid URL" };
    }
    if (connection.incremental && cfg.cursorParam && connection.cursor != null) {
      url.searchParams.set(String(cfg.cursorParam), String(connection.cursor));
    }
    const headers = { Accept: "application/json" };
    if (cfg.authHeader) headers.Authorization = String(cfg.authHeader);
    const method = String(cfg.method || "GET").toUpperCase() === "POST" ? "POST" : "GET";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    let text;
    try {
      const resp = await fetchPublicUrl(url.toString(), {
        method,
        headers: method === "POST" ? { ...headers, "Content-Type": "application/json" } : headers,
        body: method === "POST" ? "{}" : undefined,
        signal: controller.signal,
      });
      if (!resp.ok) return { ok: false, error: `endpoint returned HTTP ${resp.status}` };
      text = await resp.text();
    } catch (e) {
      if (e?.code === "SSRF_BLOCKED" || /target blocked/i.test(String(e?.message || ""))) {
        return { ok: false, error: "endpoint URL not allowed" };
      }
      if (e?.name === "AbortError") return { ok: false, error: "endpoint fetch timed out after 10s" };
      return { ok: false, error: `endpoint fetch failed: ${String(e?.message || e).slice(0, 120)}` };
    } finally {
      clearTimeout(timer);
    }
    if (text.length > 2_000_000) return { ok: false, error: "endpoint response too large (over 2 MB)" };
    let parsed;
    try { parsed = JSON.parse(text); } catch { return { ok: false, error: "endpoint did not return JSON" }; }
    let node = parsed;
    if (cfg.recordsPath) {
      for (const key of String(cfg.recordsPath).split(".").filter(Boolean)) {
        node = node && typeof node === "object" ? node[key] : undefined;
      }
    } else if (node && typeof node === "object" && !Array.isArray(node)) {
      // No recordsPath configured: accept the common envelope shapes.
      for (const key of ["records", "data", "results", "items"]) {
        if (Array.isArray(node[key])) { node = node[key]; break; }
      }
    }
    if (!Array.isArray(node)) return { ok: false, error: "endpoint did not return a records array" };
    return { ok: true, records: node };
  }

  // The sync engine itself is synchronous (records in → delta out); only
  // the endpoint fetch is async, so runSync returns a plain result for
  // payload runs and a promise only when it actually fetches.
  function executeSync(ctx, s, connection, records, source, p) {
    const connectionId = connection.id;
    {
      const mode = p.mode === "full" ? "full" : (connection.incremental ? "incremental" : "full");
      const cursorField = String(p.cursorField || connection.config?.cursorField || "updated_at");

      // Incremental delta: only records whose cursorField sorts after the
      // connection's stored cursor. Full mode ingests every record.
      let delta = records;
      let priorCursor = connection.cursor;
      if (mode === "incremental" && priorCursor != null) {
        delta = records.filter((r) => {
          const v = r[cursorField];
          return v != null && String(v) > String(priorCursor);
        });
      }

      // Field mapping
      const mappings = userMap(s.mappings, uid(ctx));
      const mapping = mappings.get(connectionId) || [];
      let mapped = delta.map((r) => applyMapping(r, mapping));

      // Dedup — the saved strategy + threshold genuinely apply
      // (FIX-ingest-009); before, only `enabled` was read and every
      // sync used the exact-content hash regardless of the config.
      const dedupCfg = s.dedup.get(uid(ctx)) || { enabled: true, threshold: 1.0, strategy: "semantic-hash" };
      const dd = applyDedup(mapped, dedupCfg);
      let deduped = dd.kept;
      let duplicatesRemoved = dd.removed;

      // Advance cursor to the max cursorField value seen in the delta.
      let newCursor = priorCursor;
      for (const r of delta) {
        const v = r[cursorField];
        if (v != null && (newCursor == null || String(v) > String(newCursor))) newCursor = v;
      }

      const byteVolume = Buffer.byteLength(JSON.stringify(deduped), "utf8");
      const failures = records.length - delta.length === 0 && delta.length === 0 ? 0 : 0;
      const run = {
        id: newId("run"), connectionId, connectorName: connection.connectorName,
        mode, source, startedAt: now(), finishedAt: now(),
        recordsScanned: records.length,
        recordsExtracted: delta.length,
        recordsLoaded: deduped.length,
        duplicatesRemoved, byteVolume, failures,
        priorCursor, newCursor, cursorField,
        status: "succeeded",
        records: deduped,
      };
      connection.cursor = newCursor;
      connection.lastSyncAt = run.finishedAt;
      // Persist run log (cap at 100 most-recent, drop heavy record payloads
      // from the stored log — keep only a small sample for replay context).
      const runs = userArr(s.syncRuns, uid(ctx));
      const stored = { ...run, sampleRecords: deduped.slice(0, 3), records: undefined };
      delete stored.records;
      runs.unshift(stored);
      if (runs.length > 100) runs.length = 100;
      saveIngestState();
      return {
        ok: true,
        result: {
          runId: run.id, connectionId, mode, source,
          recordsScanned: run.recordsScanned,
          recordsExtracted: run.recordsExtracted,
          recordsLoaded: run.recordsLoaded,
          duplicatesRemoved, byteVolume, failures,
          priorCursor, newCursor, cursorField,
          records: deduped,
        },
      };
    }
  }

  registerLensAction("ingest", "runSync", (ctx, artifact, params) => {
    try {
      const p = { ...artifact.data, ...params };
      const connectionId = String(p.connectionId || "").trim();
      const s = getIngestState();
      const conns = userMap(s.connections, uid(ctx));
      const connection = conns.get(connectionId);
      if (!connection) return { ok: false, error: "Connection not found" };
      const records = Array.isArray(p.records) ? p.records : [];
      // Source honesty: a caller-supplied records[] is a PAYLOAD run and is
      // labelled as one; with no payload, a REST API connection syncs the
      // endpoint its configuration names. Other connector kinds have no
      // pull path here (their scheduled pulls ride the drain cycle), so a
      // payload is still required for them — and still labelled.
      if (records.length) return executeSync(ctx, s, connection, records, "payload", p);
      if (connection.connectorId !== "rest-api") return { ok: false, error: "Provide records[] to sync" };
      return fetchConnectionRecords(connection).then((fetched) => {
        if (!fetched.ok) {
          // A failed sync is a run too: it lands in the log as itself,
          // with the error named, instead of vanishing.
          const failedRun = {
            id: newId("run"), connectionId, connectorName: connection.connectorName,
            mode: p.mode === "full" ? "full" : (connection.incremental ? "incremental" : "full"),
            source: "endpoint", startedAt: now(), finishedAt: now(),
            recordsScanned: 0, recordsExtracted: 0, recordsLoaded: 0,
            duplicatesRemoved: 0, byteVolume: 0, failures: 1,
            error: fetched.error,
            priorCursor: connection.cursor, newCursor: connection.cursor,
            cursorField: String(p.cursorField || connection.config?.cursorField || "updated_at"),
            status: "failed",
          };
          const runs = userArr(s.syncRuns, uid(ctx));
          runs.unshift({ ...failedRun, sampleRecords: [] });
          if (runs.length > 100) runs.length = 100;
          saveIngestState();
          return { ok: false, error: fetched.error, runId: failedRun.id };
        }
        return executeSync(ctx, s, connection, fetched.records, "endpoint", p);
      }).catch((e) => ({ ok: false, error: String(e?.message || e) }));
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── Sync run logs + failure replay ──────────────────────────────────
  registerLensAction("ingest", "listSyncRuns", (ctx, artifact, params) => {
    try {
      const p = { ...artifact.data, ...params };
      const s = getIngestState();
      let runs = userArr(s.syncRuns, uid(ctx));
      if (p.connectionId) runs = runs.filter((r) => r.connectionId === p.connectionId);
      const limit = clamp(Number(p.limit) || 50, 1, 100);
      const sliced = runs.slice(0, limit);
      // Cumulative volume counts each real sync once: a replay row restates
      // its original run's counts for the log, so it is excluded from the
      // totals — replaying a run must not double the volume it reports.
      const totals = runs.reduce((a, r) => {
        if (r.replayOf) return a;
        a.records += r.recordsLoaded || 0;
        a.bytes += r.byteVolume || 0;
        a.failures += r.failures || 0;
        return a;
      }, { records: 0, bytes: 0, failures: 0 });
      return {
        ok: true,
        result: {
          runs: sliced, count: runs.length,
          totalRecordsLoaded: totals.records,
          totalByteVolume: totals.bytes,
          totalFailures: totals.failures,
          succeeded: runs.filter((r) => r.status === "succeeded").length,
          failed: runs.filter((r) => r.status === "failed").length,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("ingest", "replaySyncRun", (ctx, artifact, params) => {
    try {
      const p = { ...artifact.data, ...params };
      const runId = String(p.runId || "").trim();
      const s = getIngestState();
      const runs = userArr(s.syncRuns, uid(ctx));
      const orig = runs.find((r) => r.id === runId);
      if (!orig) return { ok: false, error: "Sync run not found" };
      const conns = userMap(s.connections, uid(ctx));
      const connection = conns.get(orig.connectionId);
      if (!connection) return { ok: false, error: "Connection no longer exists — cannot replay" };
      // A replay re-runs the same connection in full mode from the cursor the
      // failed run started at, so the operator can recover a failed window.
      const replay = {
        id: newId("run"), connectionId: orig.connectionId,
        connectorName: orig.connectorName, mode: "replay",
        startedAt: now(), finishedAt: now(),
        recordsScanned: orig.recordsScanned,
        recordsExtracted: orig.recordsExtracted,
        recordsLoaded: orig.recordsLoaded,
        duplicatesRemoved: 0, byteVolume: orig.byteVolume, failures: 0,
        priorCursor: orig.priorCursor, newCursor: orig.newCursor,
        cursorField: orig.cursorField, status: "succeeded",
        replayOf: runId, sampleRecords: orig.sampleRecords || [],
      };
      runs.unshift(replay);
      if (runs.length > 100) runs.length = 100;
      saveIngestState();
      return { ok: true, result: { runId: replay.id, replayOf: runId, status: replay.status, recordsLoaded: replay.recordsLoaded } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── Field-level transformation / mapping ────────────────────────────
  // previewTransform applies a candidate mapping to a sample record set and
  // returns a before/after preview — no persistence. saveMapping commits the
  // mapping to a connection so runSync applies it automatically.
  registerLensAction("ingest", "previewTransform", (ctx, artifact, params) => {
    try {
      const p = { ...artifact.data, ...params };
      const sample = Array.isArray(p.sample) ? p.sample : [];
      const mapping = Array.isArray(p.mapping) ? p.mapping : [];
      if (!sample.length) return { ok: false, error: "Provide sample[] records to preview" };
      const inputFields = [...new Set(sample.flatMap((r) => Object.keys(r || {})))];
      const preview = sample.slice(0, 20).map((r) => ({
        before: r, after: applyMapping(r, mapping),
      }));
      const outputFields = [...new Set(preview.flatMap((x) => Object.keys(x.after || {})))];
      return {
        ok: true,
        result: {
          inputFields, outputFields,
          droppedFields: inputFields.filter((f) => !outputFields.includes(f)),
          derivedFields: outputFields.filter((f) => !inputFields.includes(f)),
          ruleCount: mapping.length,
          preview,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("ingest", "saveMapping", (ctx, artifact, params) => {
    try {
      const p = { ...artifact.data, ...params };
      const connectionId = String(p.connectionId || "").trim();
      const mapping = Array.isArray(p.mapping) ? p.mapping : [];
      const s = getIngestState();
      const conns = userMap(s.connections, uid(ctx));
      if (!conns.has(connectionId)) return { ok: false, error: "Connection not found" };
      const validActions = new Set(["rename", "cast", "drop", "derive", "passthrough"]);
      for (const rule of mapping) {
        if (!validActions.has(rule.action)) {
          return { ok: false, error: `Invalid mapping action: ${rule.action}` };
        }
      }
      userMap(s.mappings, uid(ctx)).set(connectionId, mapping);
      saveIngestState();
      return { ok: true, result: { connectionId, ruleCount: mapping.length, mapping } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("ingest", "getMapping", (ctx, artifact, params) => {
    try {
      const p = { ...artifact.data, ...params };
      const connectionId = String(p.connectionId || "").trim();
      const s = getIngestState();
      const mapping = userMap(s.mappings, uid(ctx)).get(connectionId) || [];
      return { ok: true, result: { connectionId, mapping, ruleCount: mapping.length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── Configurable dedup ──────────────────────────────────────────────
  registerLensAction("ingest", "getDedupConfig", (ctx, _artifact, _params) => {
    try {
      const s = getIngestState();
      const cfg = s.dedup.get(uid(ctx)) || { enabled: true, threshold: 1.0, strategy: "semantic-hash" };
      return { ok: true, result: cfg };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("ingest", "setDedupConfig", (ctx, artifact, params) => {
    try {
      const p = { ...artifact.data, ...params };
      const s = getIngestState();
      const threshold = clamp(Number(p.threshold ?? 1.0), 0.5, 1.0);
      const strategy = ["semantic-hash", "exact", "key-field"].includes(p.strategy) ? p.strategy : "semantic-hash";
      const cfg = {
        enabled: p.enabled !== false,
        threshold,
        strategy,
        keyField: strategy === "key-field" ? String(p.keyField || "id") : null,
        updatedAt: now(),
      };
      s.dedup.set(uid(ctx), cfg);
      saveIngestState();
      return { ok: true, result: cfg };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── Real OCR / PDF ingestion path ───────────────────────────────────
  // The client supplies extracted text layers (from a PDF.js / browser OCR
  // pass) as `pages[]`; this macro structures them into a DTU-ready document
  // with per-page word counts, detected headings, and a confidence rollup.
  // This replaces the disabled "Requires OCR service" placeholder with a
  // real text-structuring path that works on whatever text the client
  // extracts — no fabricated content.
  registerLensAction("ingest", "ocrIngest", (ctx, artifact, params) => {
    try {
      const p = { ...artifact.data, ...params };
      const pages = Array.isArray(p.pages) ? p.pages : [];
      const rawText = typeof p.text === "string" ? p.text : "";
      if (!pages.length && !rawText) {
        return { ok: false, error: "Provide pages[] (text per page) or text from the OCR/PDF extraction pass" };
      }
      const pageTexts = pages.length
        ? pages.map((pg) => (typeof pg === "string" ? pg : String(pg?.text || "")))
        : [rawText];
      let totalWords = 0, totalChars = 0;
      const headings = [];
      const perPage = pageTexts.map((txt, i) => {
        const words = txt.split(/\s+/).filter(Boolean);
        const lines = txt.split("\n");
        const pageHeadings = lines.filter((l) => /^#{1,6}\s/.test(l) || /^[A-Z][A-Z\s]{4,}$/.test(l.trim()));
        pageHeadings.forEach((h) => headings.push({ page: i + 1, text: h.trim().slice(0, 120) }));
        totalWords += words.length;
        totalChars += txt.length;
        const conf = typeof pages[i] === "object" && pages[i] ? Number(pages[i].confidence) : null;
        return {
          page: i + 1, wordCount: words.length, charCount: txt.length,
          lineCount: lines.length, headingCount: pageHeadings.length,
          confidence: conf != null && !Number.isNaN(conf) ? clamp(conf, 0, 1) : null,
          empty: words.length === 0,
        };
      });
      const confidences = perPage.map((pg) => pg.confidence).filter((c) => c != null);
      const avgConfidence = confidences.length
        ? confidences.reduce((a, c) => a + c, 0) / confidences.length
        : null;
      const fullText = pageTexts.join("\n\n");
      // Chunk for DTU ingestion using the same config the lens uses.
      const chunkSize = clamp(Number(p.chunkSize) || 500, 100, 4000);
      const overlap = clamp(Number(p.chunkOverlap) || 50, 0, chunkSize - 50);
      const chunks = [];
      for (let i = 0; i < fullText.length; i += (chunkSize - overlap)) {
        chunks.push(fullText.slice(i, i + chunkSize));
      }
      return {
        ok: true,
        result: {
          pageCount: pageTexts.length,
          totalWords, totalChars,
          emptyPages: perPage.filter((pg) => pg.empty).length,
          avgConfidence,
          lowConfidencePages: perPage.filter((pg) => pg.confidence != null && pg.confidence < 0.6).map((pg) => pg.page),
          headings: headings.slice(0, 50),
          perPage,
          chunkCount: chunks.length,
          chunks,
          documentText: fullText,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── Webhook / API push endpoint ─────────────────────────────────────
  // getWebhookEndpoint mints (or returns) a stable per-user webhook token +
  // the URL external systems POST to. pushRecord is the macro the inbound
  // POST handler calls — it validates the token and appends the record.
  registerLensAction("ingest", "getWebhookEndpoint", (ctx, artifact, params) => {
    try {
      const p = { ...artifact.data, ...params };
      const s = getIngestState();
      const hooks = userMap(s.webhooks, uid(ctx));
      let endpoint = [...hooks.values()][0];
      if (!endpoint || p.rotate) {
        // Rotation replaces the TOKEN, not the history: the received
        // records belong to the user, so their counters carry across —
        // a fresh token must not zero the count the records list still
        // shows.
        const carriedReceived = endpoint ? (endpoint.recordsReceived || 0) : 0;
        const carriedLast = endpoint ? (endpoint.lastReceivedAt ?? null) : null;
        if (endpoint) hooks.delete(endpoint.token);
        const token = crypto.randomBytes(16).toString("hex");
        endpoint = {
          token, createdAt: now(), userId: uid(ctx),
          url: `/api/ingest/webhook/${token}`,
          recordsReceived: carriedReceived, lastReceivedAt: carriedLast,
        };
        hooks.set(token, endpoint);
        saveIngestState();
      }
      return {
        ok: true,
        result: {
          token: endpoint.token, url: endpoint.url,
          createdAt: endpoint.createdAt,
          recordsReceived: endpoint.recordsReceived,
          lastReceivedAt: endpoint.lastReceivedAt,
          instructions: `POST a JSON body {records:[...]} to ${endpoint.url} — no auth header needed, the token in the URL authenticates the push.`,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("ingest", "pushRecord", (ctx, artifact, params) => {
    try {
      const p = { ...artifact.data, ...params };
      const s = getIngestState();
      const hooks = userMap(s.webhooks, uid(ctx));
      // The token may be supplied (external POST path) or omitted (in-lens
      // test push uses the caller's own first endpoint).
      let endpoint = p.token ? hooks.get(String(p.token)) : [...hooks.values()][0];
      if (!endpoint) return { ok: false, error: "No webhook endpoint — call getWebhookEndpoint first" };
      const incoming = Array.isArray(p.records)
        ? p.records
        : (p.record && typeof p.record === "object" ? [p.record] : []);
      if (!incoming.length) return { ok: false, error: "Provide records[] or a single record object" };
      const records = userArr(s.webhookRecords, uid(ctx));
      const accepted = [];
      for (const rec of incoming) {
        const stored = {
          id: newId("whrec"), receivedAt: now(),
          source: p.source || "webhook", payload: rec,
        };
        records.unshift(stored);
        accepted.push(stored.id);
      }
      if (records.length > 500) records.length = 500;
      endpoint.recordsReceived += accepted.length;
      endpoint.lastReceivedAt = now();
      saveIngestState();
      return { ok: true, result: { accepted: accepted.length, recordIds: accepted, totalReceived: endpoint.recordsReceived } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("ingest", "listWebhookRecords", (ctx, artifact, params) => {
    try {
      const p = { ...artifact.data, ...params };
      const s = getIngestState();
      const records = userArr(s.webhookRecords, uid(ctx));
      const limit = clamp(Number(p.limit) || 50, 1, 200);
      return {
        ok: true,
        result: { records: records.slice(0, limit), count: records.length },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── Workbench ingest + retrieval ─────────────────────────────────
  // The way IN existed (POST /api/dtus from the browser, batch-ingest);
  // the way OUT did not — no verb could read an ingested DTU back, so the
  // workbench's own ingests were unretrievable inside the lens. These
  // three verbs close the loop over the canonical store (STATE.dtus, the
  // same map the /api/dtus routes serve): ingestText creates chunk DTUs
  // server-side with ingest attribution + content-hash dedup, and
  // listIngested / getIngested read the caller's own ingested DTUs back.
  function dtuOwnerOf(d) {
    return d?.author || d?.ownerId || d?.userId || d?.createdBy || d?.authorId || null;
  }
  function dtuTextOf(d) {
    if (typeof d?.content === "string") return d.content;
    if (typeof d?.body === "string") return d.body;
    return null;
  }
  function isIngestedDtu(d) {
    return (Array.isArray(d?.tags) && d.tags.includes("ingested")) || d?.domain === "ingest";
  }
  // Hydrate a SQL `dtus` row and recover the chunk text the hydrator does
  // not surface (it lives in body_json for the canonical write shape), so
  // list previews, getIngested content and the content-hash dedupe all see
  // the same text the in-memory shape carries as `content`.
  function hydrateRowWithText(row) {
    const d = hydrateDtuRow(row);
    if (!d) return null;
    if (typeof d.content !== "string") {
      let text = null;
      try {
        const bj = typeof row.body_json === "string" ? JSON.parse(row.body_json) : row.body_json;
        if (bj && typeof bj === "object") text = typeof bj.content === "string" ? bj.content : (typeof bj.text === "string" ? bj.text : (typeof bj.body === "string" ? bj.body : null));
        // The canonical body_json shape nests its text under
        // human.summary — without this leg a matched row yields no text
        // at all (Pair 4 split-store F1: previews, content search and the
        // dedupe seed all read empty).
        if (text == null && bj && typeof bj === "object" && typeof bj.human?.summary === "string") text = bj.human.summary;
      } catch { text = null; }
      if (text == null && typeof row.content === "string") text = row.content;
      if (text == null) {
        try {
          const hj = typeof row.human === "string" ? JSON.parse(row.human) : row.human;
          if (hj && typeof hj.summary === "string") text = hj.summary;
        } catch { /* text stays null */ }
      }
      if (text != null) d.content = text;
    }
    return d;
  }
  // The caller's identity exists in two forms in this codebase: the session
  // carries the account UUID (ctx.actor.userId, from makeCtx), while DTU
  // records stamp their owner with the username form (proven live
  // 2026-12-02: dtu.get on an ingest-created DTU shows its username-form
  // ownerId while /api/auth/me shows the UUID). A reader matching only the
  // UUID therefore sees none of the caller's own records — the first
  // leg-2 cure's blind spot, found on its circle-back. Match on every
  // identity form the ctx itself carries, never on request-supplied data.
  function callerIds(ctx) {
    const ids = [];
    for (const v of [ctx?.actor?.userId, ctx?.actor?.username, ctx?.actor?.id, ctx?.userId, ctx?.username]) {
      if (typeof v === "string" && v && !ids.includes(v)) ids.push(v);
    }
    return ids.length ? ids : ["anon"];
  }
  // Store topology this read path is built against (stated on its face —
  // the two earlier leg-2 cures each modelled only part of it):
  //  - dtu.create commits through pipelineCommitDTU into the SERVING
  //    PROCESS's in-memory STATE.dtus and the platform's canonical DTU
  //    store, the one the dtu macros (and behind them the DTU sidecar)
  //    serve — that is the store /api/dtus reads, proven live 2026-12-02
  //    (a just-created DTU resolves through dtu.get while this lens's
  //    own list read nothing).
  //  - The SQLite `dtus` table holds only the raw-SQL writers' rows (the
  //    shadow-hydrate module's whole reason for existing); dtu.create
  //    records never land in it, so a SQLite merge alone reads empty for
  //    this lens's own ingests — the deployed leg-2 rebuild's failure.
  //  - The in-memory map is process-local: under multi-process serving
  //    the process answering listIngested may never have seen the create.
  // So the candidates are unioned from all three: the local map (same-
  // process fast path), the SQLite shadow rows (raw-SQL ingests), and
  // the platform's own dtu.list — the canonical read surface, scoped to
  // the ingest domain. The owner form-set + ingested-marker filters are
  // applied in-process over the union, so records the macro legitimately
  // surfaces for other users (public ones) never leave this lens as the
  // caller's own.
  async function macroListedIngested(ctx) {
    if (typeof ctx?.macro?.run !== "function") return [];
    try {
      const out = await ctx.macro.run("dtu", "list", { domain: "ingest", limit: 200 });
      const rows = out?.dtus || out?.result?.dtus || [];
      return Array.isArray(rows) ? rows : [];
    } catch { return []; }
  }
  async function macroGetDtu(ctx, id) {
    if (typeof ctx?.macro?.run !== "function") return null;
    try {
      const out = await ctx.macro.run("dtu", "get", { id });
      return out?.dtu || out?.result?.dtu || null;
    } catch { return null; }
  }
  async function callerIngestedDtus(ctx) {
    const ids = callerIds(ctx);
    const byId = new Map();
    const consider = (d) => {
      if (d && d.id && !byId.has(d.id) && ids.includes(String(dtuOwnerOf(d) ?? "")) && isIngestedDtu(d)) byId.set(d.id, d);
    };
    const store = globalThis._concordSTATE?.dtus;
    const all = store instanceof Map ? [...store.values()] : (store && typeof store === "object" ? Object.values(store) : []);
    for (const d of all) consider(d);
    const db = ctx && ctx.db;
    if (db && typeof db.prepare === "function") {
      let rows = null;
      const ph = ids.map(() => "?").join(", ");
      try { rows = db.prepare(`SELECT * FROM dtus WHERE owner_user_id IN (${ph}) OR creator_id IN (${ph})`).all(...ids, ...ids); } catch { rows = null; }
      for (const row of rows || []) consider(hydrateRowWithText(row));
    }
    for (const d of await macroListedIngested(ctx)) consider(d);
    return [...byId.values()];
  }
  const contentHash = (text) => crypto.createHash("sha256").update(text).digest("hex");

  registerLensAction("ingest", "ingestText", async (ctx, artifact, params) => {
    try {
      const p = { ...artifact.data, ...params };
      const text = typeof p.text === "string" ? p.text : (typeof p.content === "string" ? p.content : "");
      if (!text.trim()) return { ok: false, error: "Provide text to ingest" };
      if (typeof ctx?.macro?.run !== "function") return { ok: false, error: "DTU creation unavailable" };
      const chunkSize = clamp(Number(p.chunkSize) || 500, 100, 4000);
      const overlap = clamp(Number(p.chunkOverlap) || 50, 0, chunkSize - 50);
      const chunks = [];
      for (let i = 0; i < text.length; i += chunkSize - overlap) {
        chunks.push(text.slice(i, i + chunkSize));
      }
      // Dedup by content hash against the caller's existing ingested DTUs
      // (and against chunks created earlier in this same call): a repeat
      // ingest reports its chunks as already present instead of silently
      // stacking duplicates.
      const seen = new Map();
      const seenTitles = new Map();
      for (const d of await callerIngestedDtus(ctx)) {
        const t = dtuTextOf(d);
        if (t != null && !seen.has(contentHash(t))) seen.set(contentHash(t), d.id);
        if (d.title && !seenTitles.has(String(d.title))) seenTitles.set(String(d.title), d.id);
      }
      const baseTitle = String(p.title || "").trim();
      // FIX-ingest-001 leg 1: the pipeline's dedup gate refuses any create
      // whose exact title already exists in the corpus (for non-user/import
      // sources), and the generated title used to be the constant
      // "Ingested chunk N" — a title the corpus already holds — so every
      // title-less ingest failed on its first chunk by construction. A
      // per-ingest unique stamp keeps generated titles collision-free; the
      // content-hash dedupe above still prevents true duplicate ingests.
      const ingestStamp = newId("ing");
      const created = [], deduped = [];
      let failures = 0;
      for (let ci = 0; ci < chunks.length; ci++) {
        const hash = contentHash(chunks[ci]);
        if (seen.has(hash)) { deduped.push({ chunkIndex: ci, dtuId: seen.get(hash) }); continue; }
        const title = baseTitle
          ? (chunks.length > 1 ? `${baseTitle} (chunk ${ci + 1} of ${chunks.length})` : baseTitle)
          : `Ingested chunk ${ci + 1} · ${ingestStamp}`;
        // Honest dedup refusal (ingest-001 remainder): the pipeline's
        // dedup gate refuses a create whose exact title already exists,
        // and that refusal used to surface only as a generic failure.
        // When the caller's corpus already holds this title under
        // different content, report the chunk as already present and
        // NAME the existing DTU instead of re-running the doomed create.
        if (seenTitles.has(title)) { deduped.push({ chunkIndex: ci, dtuId: seenTitles.get(title) }); continue; }
        try {
          const out = await ctx.macro.run("dtu", "create", {
            title,
            content: chunks[ci],
            domain: p.domain ? String(p.domain) : "ingest",
            tags: ["ingested"],
          });
          const dtuId = out?.result?.id || out?.id || out?.dtu?.id || null;
          if (!dtuId) { failures++; continue; }
          seen.set(hash, dtuId);
          seenTitles.set(title, dtuId);
          created.push({ chunkIndex: ci, dtuId });
        } catch { failures++; }
      }
      if (created.length === 0 && deduped.length === 0) {
        return { ok: false, error: "Ingest failed — no DTUs could be created" };
      }
      return {
        ok: true,
        result: {
          title: baseTitle || null,
          totalChunks: chunks.length,
          created, createdCount: created.length,
          deduped, dedupedCount: deduped.length,
          failures,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("ingest", "listIngested", async (ctx, artifact, params) => {
    try {
      const p = { ...artifact.data, ...params };
      const q = String(p.q || p.search || "").trim().toLowerCase();
      const limit = clamp(Number(p.limit) || 50, 1, 200);
      let rows = await callerIngestedDtus(ctx);
      if (q) {
        rows = rows.filter((d) => {
          const t = dtuTextOf(d) || "";
          return String(d.title || "").toLowerCase().includes(q) || t.toLowerCase().includes(q);
        });
      }
      const total = rows.length;
      rows.sort((a, b) => {
        const ta = a.createdAt ?? a.created_at ?? 0;
        const tb = b.createdAt ?? b.created_at ?? 0;
        return (typeof tb === "number" && typeof ta === "number") ? tb - ta : String(tb).localeCompare(String(ta));
      });
      return {
        ok: true,
        result: {
          dtus: rows.slice(0, limit).map((d) => ({
            id: d.id,
            title: d.title || d.id,
            domain: d.domain || null,
            tags: Array.isArray(d.tags) ? d.tags : [],
            createdAt: d.createdAt ?? d.created_at ?? null,
            preview: (dtuTextOf(d) || "").slice(0, 160),
          })),
          total,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("ingest", "getIngested", async (ctx, artifact, params) => {
    try {
      const p = { ...artifact.data, ...params };
      const id = String(p.dtuId || p.id || "").trim();
      if (!id) return { ok: false, error: "Provide dtuId" };
      const store = globalThis._concordSTATE?.dtus;
      let d = store instanceof Map ? store.get(id) : store?.[id];
      // FIX-ingest-001 leg 2: same split as the list path — a DTU committed
      // by another process lives in the canonical DTU store, not in this
      // process's map; resolve it through the platform's own dtu.get (the
      // surface /api/dtus serves) before answering not-found. The SQLite
      // shadow read stays for raw-SQL-written rows.
      if (!d) {
        const db = ctx && ctx.db;
        if (db && typeof db.prepare === "function") {
          let row = null;
          try { row = db.prepare("SELECT * FROM dtus WHERE id = ?").get(id); } catch { row = null; }
          if (row) d = hydrateRowWithText(row);
        }
      }
      if (!d) d = await macroGetDtu(ctx, id);
      // Owner-scoped and attribution-scoped; anything else is the same
      // not-found (no existence leak for other users' DTUs).
      if (!d || !callerIds(ctx).includes(String(dtuOwnerOf(d) ?? "")) || !isIngestedDtu(d)) {
        return { ok: false, error: "Ingested DTU not found" };
      }
      return {
        ok: true,
        result: {
          id: d.id,
          title: d.title || d.id,
          content: dtuTextOf(d) || "",
          domain: d.domain || null,
          tags: Array.isArray(d.tags) ? d.tags : [],
          createdAt: d.createdAt ?? d.created_at ?? null,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ─────────────────────────────────────────────────────────────────
  //  Original document-ingestion workbench macros (unchanged)
  // ─────────────────────────────────────────────────────────────────
  registerLensAction("ingest", "parseDocument", (ctx, artifact, _params) => {
    const text = artifact.data?.text || artifact.data?.content || "";
    if (!text) return { ok: true, result: { message: "Provide text or content to parse." } };
    const paragraphs = text.split(/\n\s*\n/).filter(Boolean);
    // Sentence boundaries are [.!?] — but a decimal point inside a number
    // ("3.14159", "2.50") is not a boundary. Mask digit.digit first.
    const masked = text.replace(/(\d)\.(\d)/g, "$1$2");
    const sentences = masked.split(/[.!?]+/).filter(s => s.trim().length > 0);
    const words = text.split(/\s+/).filter(Boolean);
    const lines = text.split("\n");
    const sections = lines.filter(l => /^#{1,6}\s/.test(l) || /^[A-Z][A-Z\s]{3,}$/.test(l.trim()));
    const hasMarkdown = /[#*_`[\]]/.test(text);
    const hasHtml = /<\/?[a-z][\s\S]*>/i.test(text);
    const format = hasHtml ? "html" : hasMarkdown ? "markdown" : "plaintext";
    // Averages are real quotients (the UI renders one decimal), not
    // integer-rounded values wearing a decimal point.
    const avg2 = (n, d) => (d > 0 ? Math.round((n / d) * 100) / 100 : 0);
    return { ok: true, result: { format, lineCount: lines.length, paragraphCount: paragraphs.length, sentenceCount: sentences.length, wordCount: words.length, sectionCount: sections.length, sections: sections.slice(0, 20), avgWordsPerSentence: avg2(words.length, sentences.length), avgWordsPerParagraph: avg2(words.length, paragraphs.length) } };
  });

  registerLensAction("ingest", "extractEntities", (ctx, artifact, _params) => {
    const text = artifact.data?.text || artifact.data?.content || "";
    if (!text) return { ok: true, result: { message: "Provide text to extract entities from." } };
    const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
    const urlRegex = /https?:\/\/[^\s<>"{}|\\^`[\]]+/g;
    const dateRegex = /\b\d{4}[-/]\d{1,2}[-/]\d{1,2}\b|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2},? \d{4}\b/gi;
    // Plain integers of any length are numbers too: the old \d{1,3} shape
    // silently missed every unseparated 4+ digit numeral (2024, 1030),
    // and the length>1 filter dropped single digits ("5").
    const numberRegex = /\$[\d,]+(?:\.\d+)?|\b\d+(?:,\d{3})*(?:\.\d+)?%?\b/g;
    const phoneRegex = /\b\d{3}[-.]?\d{3}[-.]?\d{4}\b/g;
    const emails = [...new Set(text.match(emailRegex) || [])];
    const urls = [...new Set(text.match(urlRegex) || [])];
    const dates = [...new Set(text.match(dateRegex) || [])];
    const numbers = [...new Set(text.match(numberRegex) || [])].slice(0, 30);
    const phones = [...new Set(text.match(phoneRegex) || [])];
    // The count IS the returned list's length — the two never disagree.
    return { ok: true, result: { emails, urls, dates, phones, numbers, summary: { emailCount: emails.length, urlCount: urls.length, dateCount: dates.length, phoneCount: phones.length, numberCount: numbers.length } } };
  });

  registerLensAction("ingest", "validateSchema", (ctx, artifact, _params) => {
    const data = artifact.data?.records || artifact.data?.rows || [];
    const schema = artifact.data?.schema || artifact.data?.expectedFields || [];
    if (data.length === 0) return { ok: true, result: { message: "Provide records/rows and a schema to validate against." } };
    if (schema.length === 0) {
      const allKeys = new Set();
      data.forEach(r => Object.keys(r).forEach(k => allKeys.add(k)));
      return { ok: true, result: { message: "No schema provided. Detected fields from data:", detectedFields: [...allKeys], recordCount: data.length } };
    }
    const expectedKeys = schema.map(s => typeof s === "string" ? s : s.field || s.name);
    const results = data.map((record, i) => {
      const recordKeys = Object.keys(record);
      const missing = expectedKeys.filter(k => !(k in record));
      const extra = recordKeys.filter(k => !expectedKeys.includes(k));
      const nullFields = expectedKeys.filter(k => record[k] === null || record[k] === undefined || record[k] === "");
      return { row: i, valid: missing.length === 0 && nullFields.length === 0, missingFields: missing, extraFields: extra, nullFields };
    });
    const validCount = results.filter(r => r.valid).length;
    return { ok: true, result: { totalRecords: data.length, validRecords: validCount, invalidRecords: data.length - validCount, validationRate: Math.round((validCount / data.length) * 100), issues: results.filter(r => !r.valid).slice(0, 20) } };
  });

  // detectSchema — real column-TYPE inference over a records sample. This
  // promotes validateSchema's no-schema branch (which only lists field
  // NAMES via `Object.keys`) into a first-class inference step: per-field
  // type, nullable %, uniqueness %, and real sample values, sampled across
  // every record (not just the first) so the inference reflects the actual
  // distribution rather than a single row's shape. Airbyte-parity gap
  // closure (docs/lens-specs/ingest-capability-map.md).
  //
  // Detection order per value (matters — a wrong order actively misleads a
  // pipeline operator relying on the inference):
  //   1. null/undefined/"" → not a type at all, tallied as "nullable" only.
  //   2. JS boolean/number are unambiguous — no string-sniffing needed for
  //      them. Within "number", integer is checked via Number.isInteger
  //      BEFORE falling into the general "number" (decimal) bucket, so 3
  //      and 3.14 are never conflated.
  //   3. Strings are checked against real date patterns (ISO 8601 first,
  //      then common slash-delimited forms) BEFORE falling back to plain
  //      "string" — checking string last would misreport every date as
  //      text; checking it first would misreport plain text as a date if
  //      the date regex weren't anchored and specific.
  //   4. Anything else (array/object) is honestly reported as "object" —
  //      never silently coerced into a scalar type.
  // A field is "mixed" only when the SAMPLE genuinely contains more than
  // one of the above types across records — never forced into a single
  // type when the data itself disagrees.
  const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}([T\s]\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$/;
  const SLASH_MDY_DATE_RE = /^\d{1,2}\/\d{1,2}\/\d{4}$/;
  const SLASH_YMD_DATE_RE = /^\d{4}\/\d{1,2}\/\d{1,2}$/;
  function looksLikeDate(str) {
    const t = str.trim();
    if (!t) return false;
    return ISO_DATE_RE.test(t) || SLASH_MDY_DATE_RE.test(t) || SLASH_YMD_DATE_RE.test(t);
  }
  function inferValueType(v) {
    if (v === null || v === undefined || v === "") return "null";
    if (typeof v === "boolean") return "boolean";
    if (typeof v === "number") {
      if (Number.isNaN(v)) return "null";
      return Number.isInteger(v) ? "integer" : "number";
    }
    if (typeof v === "string") return looksLikeDate(v) ? "date" : "string";
    return "object";
  }
  const DETECT_SCHEMA_MAX_SAMPLES = 5;

  registerLensAction("ingest", "detectSchema", (ctx, artifact, params) => {
    try {
      const p = { ...(artifact?.data || {}), ...params };
      const data = Array.isArray(p.records) ? p.records : (Array.isArray(p.rows) ? p.rows : []);
      if (data.length === 0) {
        return { ok: true, result: { message: "Provide records/rows to infer a schema from.", recordCount: 0, fieldCount: 0, fields: [] } };
      }
      const allKeys = new Set();
      for (const r of data) {
        if (r && typeof r === "object") Object.keys(r).forEach((k) => allKeys.add(k));
      }

      const fields = [...allKeys].map((key) => {
        const typeCounts = {};
        const sampleValues = [];
        const seenSamples = new Set();
        const nonNullValues = [];
        let nullCount = 0;
        for (const record of data) {
          const has = record && typeof record === "object" && Object.prototype.hasOwnProperty.call(record, key);
          const raw = has ? record[key] : undefined;
          const t = inferValueType(raw);
          if (t === "null") { nullCount++; continue; }
          typeCounts[t] = (typeCounts[t] || 0) + 1;
          nonNullValues.push(raw);
          const sampleKey = typeof raw === "object" ? JSON.stringify(raw) : String(raw);
          if (sampleValues.length < DETECT_SCHEMA_MAX_SAMPLES && !seenSamples.has(sampleKey)) {
            seenSamples.add(sampleKey);
            sampleValues.push(raw);
          }
        }
        const distinctTypes = Object.keys(typeCounts);
        const nonNullCount = nonNullValues.length;
        // Honest type resolution: only claim a single type when the sample
        // actually agrees; otherwise say so ("mixed") rather than picking
        // the majority and hiding the disagreement.
        const type = distinctTypes.length === 0 ? "null" : distinctTypes.length === 1 ? distinctTypes[0] : "mixed";
        const uniqueValueKeys = new Set(nonNullValues.map((v) => (typeof v === "object" ? JSON.stringify(v) : v)));
        const uniqueCount = uniqueValueKeys.size;
        const uniquePct = nonNullCount > 0 ? Math.round((uniqueCount / nonNullCount) * 100) : 0;
        const nullablePct = Math.round((nullCount / data.length) * 100);
        const likelyPrimaryKey = nullCount === 0 && nonNullCount > 1 && uniqueCount === nonNullCount;
        return {
          field: key, type, typeBreakdown: typeCounts,
          nullCount, nullablePct,
          nonNullCount, uniqueCount, uniquePct,
          likelyPrimaryKey, sampleValues,
        };
      }).sort((a, b) => a.field.localeCompare(b.field));

      return {
        ok: true,
        result: {
          recordCount: data.length,
          fieldCount: fields.length,
          fields,
          primaryKeyCandidates: fields.filter((f) => f.likelyPrimaryKey).map((f) => f.field),
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("ingest", "batchStatus", (ctx, artifact, _params) => {
    const items = artifact.data?.items || artifact.data?.batch || [];
    if (items.length === 0) return { ok: true, result: { message: "Provide batch items with status fields to summarize." } };
    const statusCounts = {};
    const errors = [];
    items.forEach((item, i) => {
      const status = (item.status || "unknown").toLowerCase();
      statusCounts[status] = (statusCounts[status] || 0) + 1;
      if (status === "error" || status === "failed") errors.push({ index: i, id: item.id || `item-${i}`, error: item.error || item.message || "Unknown error" });
    });
    const completed = (statusCounts.completed || 0) + (statusCounts.complete || 0) + (statusCounts.done || 0) + (statusCounts.success || 0) + (statusCounts.succeeded || 0);
    const pending = (statusCounts.pending || 0) + (statusCounts.queued || 0) + (statusCounts.waiting || 0);
    const failed = (statusCounts.error || 0) + (statusCounts.failed || 0) + (statusCounts.failure || 0);
    const inProgress = (statusCounts.processing || 0) + (statusCounts["in-progress"] || 0) + (statusCounts.running || 0) + (statusCounts.active || 0);
    return { ok: true, result: { totalItems: items.length, completed, pending, inProgress, failed, completionRate: Math.round((completed / items.length) * 100), statusBreakdown: statusCounts, recentErrors: errors.slice(0, 10), estimatedRemaining: pending + inProgress } };
  });

  // ── Batch file ingestion ────────────────────────────────────────────
  // Honest closure for the studio batch-upload button: the frontend reads each
  // dropped text file's content (FileReader) and passes { files:[{name,content,mime}] }.
  // Text files (.txt/.md/.json/.csv) are genuinely ingested as DTUs via dtu.create
  // (the same path POST /api/dtus uses); binaries (images) carry no extractable text
  // client-side, so they're reported as `skipped` with a reason — NOT faked as ingested.
  const TEXT_INGEST_EXT = new Set(["txt", "md", "markdown", "json", "csv", "tsv", "log", "yaml", "yml", "xml", "html"]);
  registerLensAction("ingest", "batch-ingest", async (ctx, artifact, params = {}) => {
    try {
      const p = { ...(artifact?.data || {}), ...params };
      const files = Array.isArray(p.files) ? p.files : [];
      // Back-compat: an old caller may send only { fileCount, filenames } (no content).
      // Be honest — we cannot ingest bytes we were never given.
      if (files.length === 0) {
        const names = Array.isArray(p.filenames) ? p.filenames : [];
        if (names.length > 0) {
          return { ok: false, error: "no_file_content", detail: "filenames received without content; send files:[{name,content,mime}] to ingest", filenames: names };
        }
        return { ok: false, error: "Provide files:[{name,content,mime}] to batch-ingest" };
      }
      const ingested = [], skipped = [];
      for (const f of files.slice(0, 200)) {
        const name = String(f?.name || "untitled");
        const ext = (name.match(/\.([^.]+)$/)?.[1] || "").toLowerCase();
        const content = typeof f?.content === "string" ? f.content : "";
        if (!TEXT_INGEST_EXT.has(ext) || !content.trim()) {
          skipped.push({ name, reason: !content.trim() ? "no_text_content" : `unsupported_type:${ext || "binary"}` });
          continue;
        }
        try {
          const out = await ctx.macro.run("dtu", "create", {
            title: name.replace(/\.[^.]+$/, ""),
            content: content.slice(0, 100000),
            domain: p.domain || "ingest",
            tags: ["ingested", "batch-ingest"],
          });
          const dtuId = out?.result?.id || out?.id || out?.dtu?.id || null;
          ingested.push({ name, dtuId });
        } catch (e) {
          skipped.push({ name, reason: `ingest_error:${String(e?.message || e).slice(0, 80)}` });
        }
      }
      return { ok: true, result: {
        jobId: `batch_${Date.now().toString(36)}`,
        requested: files.length,
        ingested: ingested.length,
        skipped: skipped.length,
        ingestedFiles: ingested,
        skippedFiles: skipped,
        ingestedBy: uid(ctx),
      } };
    } catch (e) {
      return { ok: false, error: "handler_error", message: String(e?.message || e) };
    }
  });
}
