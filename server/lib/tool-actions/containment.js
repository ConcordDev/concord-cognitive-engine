// Containment rules for background (unattended) agents.
//
// Three rules, enforced in code rather than asked for in a prompt:
//
//   1. An unattended agent is never offered a tool that acts (write or
//      high risk). Acting waits for a person, through the confirm flow.
//   2. Web-reading and memory-reading never go to the same agent: a
//      page an agent fetched cannot talk it into handing over what it
//      can read from the person's saved knowledge, because no single
//      agent holds both.
//   3. Page fetches go through the guarded fetch: private, loopback,
//      and link-local targets are refused, and every redirect hop is
//      re-checked (lib/ssrf-guard.js via lib/public-fetch.js).
//
// Classification is by tool id and declared risk. Unknown tools are
// treated as acting, so a new tool is contained until classified.

import { fetchPublicUrl, PUBLIC_URL_BLOCKED } from "../public-fetch.js";

export const WEB_READ_TOOLS = Object.freeze(new Set([
  "web_search", "search_web", "web_fetch", "browse_url", "get_live_data",
]));
export const MEMORY_READ_TOOLS = Object.freeze(new Set([
  "dtu_search", "dtu_read", "dtu_get", "dtu_list", "dtu_neighbors",
  "search_dtus", "memory_read", "experience_get_memory", "atlas_search",
  "embedding_search", "reflect_search",
]));
// Tools that act on the outside world whatever their declared risk:
// browser_act clicks and fills forms, so it is never a read.
export const ACTING_TOOLS = Object.freeze(new Set(["browser_act"]));

/**
 * @param {string} id  tool id ("web_search", "lens:notes.create", ...)
 * @param {{ risk?: string }} [spec]  declared spec when known
 * @returns {"acting"|"web_read"|"memory_read"|"read"|"compute"}
 */
export function classifyToolAccess(id, spec = null) {
  const tool = String(id || "");
  if (ACTING_TOOLS.has(tool)) return "acting";
  if (WEB_READ_TOOLS.has(tool)) return "web_read";
  if (MEMORY_READ_TOOLS.has(tool)) return "memory_read";
  const risk = spec?.risk || null;
  if (risk === "write" || risk === "high") return "acting";
  if (risk === "read") return "read";
  if (risk === "compute") return "compute";
  // Unknown or undeclared: acting. Containment never guesses in the
  // permissive direction — a new tool is contained until classified
  // (declared read/compute above, or named in a set).
  return "acting";
}

/**
 * Check one agent's tool set against the containment rules.
 * @param {Array<string|{id:string,risk?:string}>} tools
 * @param {{ unattended?: boolean, getSpec?: (id:string)=>object|null }} [opts]
 * @returns {{ ok: boolean, violations: Array<{tool:string|null, rule:string}> }}
 */
export function validateAgentToolSet(tools, opts = {}) {
  const violations = [];
  const classes = new Map();
  for (const entry of tools || []) {
    const id = typeof entry === "string" ? entry : entry?.id;
    if (!id) continue;
    const spec = typeof entry === "object" && entry.risk
      ? entry
      : (typeof opts.getSpec === "function" ? opts.getSpec(id) : null);
    const cls = classifyToolAccess(id, spec);
    classes.set(id, cls);
    if (opts.unattended === true && cls === "acting") {
      violations.push({ tool: id, rule: "unattended_acting_tool" });
    }
  }
  const held = new Set(classes.values());
  if (held.has("web_read") && held.has("memory_read")) {
    violations.push({ tool: null, rule: "web_and_memory_same_agent" });
  }
  return { ok: violations.length === 0, violations };
}

/**
 * Reduce a tool set to one that satisfies the rules, keeping the
 * caller's order. Acting tools drop out for unattended agents; when
 * web-reading and memory-reading collide, memory-reading drops out
 * (the web side is the one carrying untrusted content).
 * @returns {{ tools: string[], dropped: Array<{tool:string, rule:string}> }}
 */
export function containAgentToolSet(tools, opts = {}) {
  const ids = [];
  for (const entry of tools || []) {
    const id = typeof entry === "string" ? entry : entry?.id;
    if (id && !ids.includes(id)) ids.push(id);
  }
  const specOf = (id) => (typeof opts.getSpec === "function" ? opts.getSpec(id) : null);
  const hasWeb = ids.some((id) => classifyToolAccess(id, specOf(id)) === "web_read");
  const kept = [];
  const dropped = [];
  for (const id of ids) {
    const cls = classifyToolAccess(id, specOf(id));
    if (opts.unattended === true && cls === "acting") {
      dropped.push({ tool: id, rule: "unattended_acting_tool" });
    } else if (hasWeb && cls === "memory_read") {
      dropped.push({ tool: id, rule: "web_and_memory_same_agent" });
    } else {
      kept.push(id);
    }
  }
  return { tools: kept, dropped };
}

/**
 * The guarded page fetch background agents use. Refuses private,
 * loopback, and link-local targets and re-checks redirect hops;
 * the refusal is a value, not a throw, so callers report it plainly.
 */
export async function fetchGuardedPage(url, init = {}, opts = {}) {
  try {
    const res = await fetchPublicUrl(url, init, opts);
    return { ok: true, response: res };
  } catch (e) {
    return {
      ok: false,
      reason: e?.code === "SSRF_BLOCKED" || e?.code === "SSRF_TOO_MANY_REDIRECTS" ? "target_blocked" : "fetch_failed",
      error: e?.code?.startsWith?.("SSRF") ? PUBLIC_URL_BLOCKED : String(e?.message || e),
    };
  }
}
