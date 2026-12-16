// server/lib/concord-code/planner.js
//
// Concord Code planner (CC-PL-03): request + repo snapshot -> tickets.
//
// LIBRARY ONLY, behind CONCORD_CODE_PLANNER (default OFF). Nothing imports
// this from a route, macro, heartbeat or server.js; there is no migration.
// The model is injected (`model({ system, user }) -> string`); this module
// never picks or calls a brain on its own. Wiring it to byo-router's tiers,
// the ledger tables (CC-PL-01/02) and the Proof UI is later work.
//
// What the planner guarantees about every ticket it returns:
//   - the model's output went through an allow-list parse (the parseLLMPlan
//     pattern): unknown fields are stripped, and a ticket whose suspected
//     area names no file in the snapshot is DROPPED with reason
//     `unknown_area` (premise re-check proper is CC-PL-04);
//   - dependencies went through macro-dag's validateDag; a cycle rejects the
//     whole plan (`cycle`), it is never silently cut;
//   - a tier (CHEAP | MID | STRONG) from deterministic features, never from
//     the model's own say-so; auth/security/migration always STRONG plus
//     human review;
//   - a pin test spec. A pin is PENDING until a device run of the pin
//     protocol (concord-frontend/components/code/pinProtocol.ts) shows it
//     failing on the pristine code and passing on the fix. Pins live in an
//     in-memory store here; a result is accepted only if it is labelled
//     DEVICE_EXECUTED. The server never runs a pin and never marks one
//     EXECUTED.

import crypto from "node:crypto";
import { validateDag } from "../macro-dag.js";

export const PLANNER_FLAG = "CONCORD_CODE_PLANNER";
export const MAX_TICKETS = 25;
export const TIERS = Object.freeze(["CHEAP", "MID", "STRONG"]);
export const SEVERITIES = Object.freeze(["critical", "high", "medium", "low"]);
export const DEVICE_EXECUTED = "DEVICE_EXECUTED";
const DEVICE_LANGS = Object.freeze({ js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript", ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript", py: "python" });
const STRONG_TAGS = Object.freeze(["security", "auth", "migration", "concurrency", "money", "data-loss"]);
const HUMAN_TAGS = Object.freeze(["security", "auth", "migration", "money"]);

/** Default OFF. Only "1" / "true" / "on" turn it on. */
export function plannerEnabled(env = process.env) {
  const v = String(env?.[PLANNER_FLAG] ?? "0").trim().toLowerCase();
  return v === "1" || v === "true" || v === "on";
}

const PLANNER_SYSTEM = [
  "You plan code fixes as tickets. Reply with JSON only:",
  '{"tickets":[{"key":"t1","title":"","severity":"high|medium|low|critical","suspected_area":["<path from the file list>"],',
  '"repro":"","expected":"","actual":"","root_cause_group":"","tags":[],"after":["<key of a ticket this one needs>"],',
  '"pin":{"path":"","assertion":"what the pin checks"}}]}',
  "Use only paths from the file list. Every ticket needs a pin that fails before the fix and passes after it.",
].join("\n");

/** Allow-list JSON parse of the model's reply. Returns raw ticket objects or null. */
export function parseTicketPlan(text) {
  if (!text || typeof text !== "string") return null;
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]);
    return Array.isArray(parsed?.tickets) ? parsed.tickets.filter((t) => t && typeof t === "object") : null;
  } catch {
    return null;
  }
}

const str = (v, n) => String(v ?? "").trim().slice(0, n);
const strList = (v, n = 20, len = 200) => (Array.isArray(v) ? v : []).map((x) => str(x, len)).filter(Boolean).slice(0, n);
const topDir = (p) => (p.includes("/") ? p.slice(0, p.indexOf("/")) : ".");
const extOf = (p) => (/\.([A-Za-z0-9]+)$/.exec(p)?.[1] || "").toLowerCase();

/**
 * Tier from deterministic features (plan §2.5). `patternHeld` is how many
 * times a matching memory pattern has held (0 until memory is wired).
 */
export function assignTier({ files, tags, repro, patternHeld = 0 }) {
  const modules = new Set(files.map(topDir));
  const strongTag = tags.find((t) => STRONG_TAGS.includes(t));
  if (strongTag) return { tier: "STRONG", why: `tag:${strongTag}` };
  if (modules.size > 1) return { tier: "STRONG", why: "cross_module" };
  if (files.length <= 2 && patternHeld >= 3) return { tier: "CHEAP", why: "held_pattern" };
  if (files.length <= 6 && repro) return { tier: "MID", why: "single_module_with_repro" };
  return { tier: "STRONG", why: repro ? "too_many_files" : "no_repro" };
}

/** Pin spec for a ticket. Languages the device runner cannot run say so. */
export function pinSpecFor(ticketId, files, modelPin) {
  const lang = DEVICE_LANGS[extOf(files[0] || "")] || null;
  const ext = lang === "python" ? "py" : lang === "typescript" ? "ts" : "js";
  const proposed = str(modelPin?.path, 300);
  return {
    ticketId,
    language: lang,
    path: proposed || (lang === "python" ? `__pins__/test_${ticketId.toLowerCase().replace(/-/g, "_")}.py` : `__pins__/${ticketId}.pin.test.${ext}`),
    assertion: str(modelPin?.assertion, 500),
    rule: "fail_on_pristine_then_pass_on_fix",
    status: lang ? "PENDING" : "NOT_ON_DEVICE",
  };
}

/**
 * Plan tickets.
 * @param {object} a
 * @param {string} a.request         what the member asked for
 * @param {{id:string, files:{path:string}[]}} a.repo  repo snapshot (GitHub repo or Concord project)
 * @param {(m:{system:string,user:string})=>Promise<string>} a.model  injected model call
 * @param {object} [a.env]
 * @param {ReturnType<typeof createMemoryPinStore>} [a.pins]  in-memory pin store
 * @param {(sig:{files:string[],root_cause_group:string})=>number} [a.patternHeld]
 */
export async function planTickets({ request, repo, model, env = process.env, pins = null, patternHeld = null } = {}) {
  if (!plannerEnabled(env)) return { ok: false, reason: "planner_disabled" };
  const req = str(request, 4000);
  if (!req) return { ok: false, reason: "missing_request" };
  const paths = new Set((repo?.files || []).map((f) => str(f?.path, 500)).filter(Boolean));
  if (!paths.size) return { ok: false, reason: "empty_repo" };
  if (typeof model !== "function") return { ok: false, reason: "no_model" };

  let reply;
  try {
    reply = await model({ system: PLANNER_SYSTEM, user: `Request: ${req}\nFiles:\n${[...paths].slice(0, 400).join("\n")}` });
  } catch (err) {
    return { ok: false, reason: "model_error", detail: str(err?.message || err, 300) };
  }
  const raw = parseTicketPlan(reply);
  if (!raw) return { ok: false, reason: "unparseable_plan" };

  const dropped = [];
  const seen = new Set();
  const kept = [];
  for (const t of raw.slice(0, MAX_TICKETS * 2)) {
    const key = str(t.key, 40);
    const title = str(t.title, 200);
    if (!key || !title || seen.has(key)) { dropped.push({ key: key || null, reason: "missing_key_or_title" }); continue; }
    const area = strList(t.suspected_area, 20, 500);
    const unknown = area.filter((p) => !paths.has(p));
    if (!area.length || unknown.length) { dropped.push({ key, reason: "unknown_area", paths: unknown }); continue; }
    seen.add(key);
    kept.push({ raw: t, key, title, area });
  }
  if (kept.length > MAX_TICKETS) {
    for (const k of kept.splice(MAX_TICKETS)) dropped.push({ key: k.key, reason: "over_ticket_cap" });
  }
  if (!kept.length) return { ok: false, reason: "no_valid_tickets", dropped };

  const keys = new Set(kept.map((k) => k.key));
  const steps = kept.map((k) => ({
    id: k.key, macro: "concord_code.ticket",
    dependsOn: strList(k.raw.after, 20, 40).filter((d) => keys.has(d)),
    unresolved: strList(k.raw.after, 20, 40).filter((d) => !keys.has(d)),
  }));
  const dag = validateDag({ steps });
  if (!dag.ok) return { ok: false, reason: dag.errors.some((e) => /cycle/.test(e)) ? "cycle" : "invalid_dependencies", errors: dag.errors, dropped };

  const requestId = `ccr_${crypto.createHash("sha256").update(`${repo.id || ""}\n${req}`).digest("hex").slice(0, 12)}`;
  const idOf = (key) => `CC-${crypto.createHash("sha256").update(`${requestId}|${key}`).digest("hex").slice(0, 8).toUpperCase()}`;
  const tickets = kept.map((k, i) => {
    const id = idOf(k.key);
    const tags = strList(k.raw.tags, 10, 40).map((x) => x.toLowerCase());
    const sev = str(k.raw.severity, 20).toLowerCase();
    const repro = str(k.raw.repro, 2000);
    const root = str(k.raw.root_cause_group, 120);
    const held = typeof patternHeld === "function" ? Number(patternHeld({ files: k.area, root_cause_group: root })) || 0 : 0;
    const { tier, why } = assignTier({ files: k.area, tags, repro, patternHeld: held });
    const pin = pinSpecFor(id, k.area, k.raw.pin);
    if (pins) pins.register(pin);
    return {
      id,
      key: k.key,
      request_id: requestId,
      repo_id: str(repo.id, 200),
      title: k.title,
      severity: SEVERITIES.includes(sev) ? sev : "medium",
      suspected_area: k.area,
      repro_steps: repro ? [repro] : [],
      expected: str(k.raw.expected, 1000),
      actual: str(k.raw.actual, 1000),
      root_cause_group: root || null,
      tags,
      depends_on: steps[i].dependsOn.map(idOf),
      // `after` keys that name no kept ticket (dropped or invented): kept visible, never silently cut.
      unresolved_after: steps[i].unresolved,
      tier,
      tier_reason: why,
      needs_human_review: tags.some((x) => HUMAN_TAGS.includes(x)),
      pin,
      status: "OPEN",
    };
  });
  const order = dag.order.map(idOf);
  return { ok: true, requestId, tickets, order, dropped };
}

/**
 * In-memory pin store (no migration). Records only device results of the pin
 * protocol; anything not labelled DEVICE_EXECUTED is refused, and a "held"
 * claim without a failing pristine leg and a passing fixed leg is refused.
 */
export function createMemoryPinStore() {
  const pins = new Map();
  return {
    register(spec) { if (spec?.ticketId && !pins.has(spec.ticketId)) pins.set(spec.ticketId, { ...spec, results: [] }); },
    get(ticketId) { const p = pins.get(ticketId); return p ? { ...p, results: [...p.results] } : null; },
    list() { return [...pins.values()].map((p) => ({ ...p, results: [...p.results] })); },
    recordDeviceResult(ticketId, verdict) {
      const p = pins.get(ticketId);
      if (!p) return { ok: false, reason: "unknown_pin" };
      if (p.status === "NOT_ON_DEVICE") return { ok: false, reason: "not_on_device" };
      if (verdict?.execution !== DEVICE_EXECUTED) return { ok: false, reason: "not_device_executed" };
      const pr = verdict.pristine;
      const fx = verdict.fixed;
      const bothLegs = !!(pr?.ran && pr.failed > 0 && fx?.ran && fx.failed === 0 && fx.total > 0 && fx.passed === fx.total);
      const holds = verdict.holds === true && bothLegs;
      if (verdict.holds === true && !bothLegs) return { ok: false, reason: "holds_without_both_legs" };
      p.results.push({ holds, reason: verdict.reason ?? null, execution: DEVICE_EXECUTED, at: Date.now() });
      p.status = holds ? "HELD_ON_DEVICE" : "FAILED_ON_DEVICE";
      return { ok: true, status: p.status };
    },
  };
}
