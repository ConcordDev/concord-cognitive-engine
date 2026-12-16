// Concord Code planner sources (CC-PL-15).
//
// Findings that existing lenses already produce become planner tickets, in the
// same shape planner.js returns, without a model call:
//   - Code Quality `analyze` findings           -> source "code-quality"
//   - Repos `security-scan` dependency alerts   -> source "osv" (STRONG, security)
//   - Repos `security-scan` code-scanning hits  -> source "repos-code-scan"
//   - Repos pull-request review comments on a line -> source "pr-review"
//   - DX Platform `reviewDiff` findings         -> source "dx-review"
//
// Pure: the caller (the wiring PR) reads the macro results and passes them in.
// Nothing here calls a lens, the network or a model. Every finding that does not
// become a ticket is listed in `dropped` with its reason; nothing is cut silently.
// Same-rule findings share a root_cause_group so the lanes batch them together.

import crypto from "node:crypto";
import { assignTier, pinSpecFor, MAX_TICKETS } from "./planner.js";

export const SOURCES = Object.freeze(["code-quality", "osv", "repos-code-scan", "pr-review", "dx-review"]);
const HUMAN_TAGS = Object.freeze(["security", "auth", "migration", "money"]);
// code-quality severities that are style, not defects: listed as dropped, not ticketed.
const BELOW_FLOOR = new Set(["info"]);
// DX detector ids that are security findings (eval, secrets, injection).
const SECURITY_DETECTOR = /eval|secret|credential|password|token|sql|inject|xss|unsafe/i;

const str = (v, n) => String(v ?? "").trim().slice(0, n);
const normPath = (p) => str(p, 500).replace(/\\/g, "/").replace(/^\.\//, "");
const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

function sevFrom(v) {
  const s = String(v ?? "").toLowerCase();
  if (s === "critical" || s === "high" || s === "low") return s;
  if (s === "moderate" || s === "medium") return "medium";
  const n = Number(v);
  if (Number.isFinite(n)) return n >= 5 ? "critical" : n >= 4 ? "high" : n >= 2 ? "medium" : "low";
  return "medium";
}

/** One candidate per finding, before ids, tiers and caps. */
function candidates({ codeQuality, securityScan, pullComments, dxReview } = {}) {
  const out = [];
  for (const f of codeQuality?.files || []) {
    for (const x of f.findings || []) {
      const file = normPath(x.file || f.file);
      out.push({
        source: "code-quality", key: `${file}:${x.line}:${x.rule}`, rule: x.rule, severityRaw: x.severity,
        title: `${x.rule}: ${str(x.message, 160)} (${file}:${x.line})`, files: [file], tags: x.rule === "no-eval" ? ["security"] : [],
        repro: `${file} line ${x.line}: ${str(x.source, 200)}`, expected: str(x.fixHint, 500), actual: str(x.message, 500),
      });
    }
  }
  for (const a of securityScan?.dependabot || []) {
    out.push({
      source: "osv", key: `${a.osvId}:${a.package}@${a.version}`, rule: a.osvId, severityRaw: a.severity,
      title: `${a.package}@${a.version}: ${str(a.summary, 160)} (${a.osvId})`, files: ["package.json"], tags: ["security", "dependency"],
      repro: `package.json pins ${a.package} ${a.version}; OSV ${a.osvId} lists it as affected`,
      expected: a.fixedIn ? `${a.package} at ${a.fixedIn} or later` : "a version OSV does not list as affected",
      actual: `${a.package}@${a.version}`, advisory: { id: a.osvId, package: a.package, version: a.version, fixedIn: a.fixedIn || null, source: "osv.dev" },
    });
  }
  for (const a of securityScan?.codeScanning || []) {
    const file = normPath(a.path);
    out.push({
      source: "repos-code-scan", key: `${file}:${a.line}:${a.rule}`, rule: a.rule, severityRaw: a.severity,
      title: `${a.rule}: ${str(a.message, 160)} (${file}:${a.line})`, files: [file], tags: ["security"],
      repro: `${file} line ${a.line} matches ${a.rule}`, expected: "", actual: str(a.message, 500),
    });
  }
  for (const c of pullComments || []) {
    const file = normPath(c.path);
    if (!file || !(Number(c.line) > 0)) { out.push({ source: "pr-review", key: `cmt:${c.id}`, unusable: "comment_not_on_a_line" }); continue; }
    out.push({
      source: "pr-review", key: `cmt:${c.id}`, rule: `pr-${c.pullId || "comment"}`, severityRaw: "medium",
      title: `Review: ${str(c.body, 160)} (${file}:${c.line})`, files: [file], tags: [],
      repro: `${file} line ${c.line}, per review comment: ${str(c.body, 300)}`, expected: str(c.body, 1000), actual: "",
    });
  }
  for (const x of dxReview?.findings || []) {
    const file = normPath(x.path);
    const label = str(x.detectorLabel || x.detectorId, 160);
    out.push({
      source: "dx-review", key: `${file}:${x.line}:${x.detectorId}`, rule: x.detectorId, severityRaw: x.severity,
      title: `${label} (${file}:${x.line})`, files: [file], tags: SECURITY_DETECTOR.test(String(x.detectorId)) ? ["security"] : [],
      repro: `${file} line ${x.line} in the reviewed diff: ${str(x.snippet, 200)}`, expected: "", actual: str(x.snippet, 500),
    });
  }
  return out;
}

/**
 * @param {object} found  the macro results: { codeQuality, securityScan, pullComments, dxReview }
 * @param {{ repo: { id:string, files?:{path:string}[] }, pins?: object }} ctx
 *   repo.files, when given, is the premise check: a finding on a file the repo does not have is dropped.
 * @returns {{ ok:boolean, requestId:string, tickets:object[], dropped:object[] }}
 */
export function ticketsFromSources(found, { repo, pins = null } = {}) {
  const dropped = [];
  const paths = Array.isArray(repo?.files) ? new Set(repo.files.map((f) => normPath(f.path))) : null;
  const seen = new Set();
  const kept = [];
  for (const c of candidates(found)) {
    if (c.unusable) { dropped.push({ source: c.source, key: c.key, reason: c.unusable }); continue; }
    const sev = sevFrom(c.severityRaw);
    if (c.source === "code-quality" && BELOW_FLOOR.has(String(c.severityRaw).toLowerCase())) { dropped.push({ source: c.source, key: c.key, reason: "below_floor" }); continue; }
    if (!c.files[0]) { dropped.push({ source: c.source, key: c.key, reason: "no_file" }); continue; }
    if (paths && !paths.has(c.files[0])) { dropped.push({ source: c.source, key: c.key, reason: "unknown_area", paths: c.files }); continue; }
    const k = `${c.source}|${c.key}`;
    if (seen.has(k)) { dropped.push({ source: c.source, key: c.key, reason: "duplicate" }); continue; }
    seen.add(k);
    kept.push({ ...c, severity: sev });
  }
  const rank = { critical: 0, high: 1, medium: 2, low: 3 };
  kept.sort((a, b) => rank[a.severity] - rank[b.severity] || a.source.localeCompare(b.source) || a.key.localeCompare(b.key));
  for (const c of kept.splice(MAX_TICKETS)) dropped.push({ source: c.source, key: c.key, reason: "over_ticket_cap" });
  const requestId = `ccr_${crypto.createHash("sha256").update(`${repo?.id || ""}\nsources\n${kept.map((c) => `${c.source}|${c.key}`).join("\n")}`).digest("hex").slice(0, 12)}`;
  const tickets = kept.map((c) => {
    const id = `CC-${crypto.createHash("sha256").update(`${repo?.id || ""}|${c.source}|${c.key}`).digest("hex").slice(0, 8).toUpperCase()}`;
    const { tier, why } = assignTier({ files: c.files, tags: c.tags, repro: c.repro });
    const pin = pinSpecFor(id, c.files, null);
    if (pins) pins.register(pin);
    return {
      id, key: c.key, request_id: requestId, repo_id: str(repo?.id, 200), source: c.source, title: str(c.title, 300),
      severity: c.severity, suspected_area: c.files, repro_steps: c.repro ? [c.repro] : [], expected: c.expected, actual: c.actual,
      root_cause_group: `${c.source}-${slug(c.rule)}`, tags: c.tags, depends_on: [], unresolved_after: [],
      tier, tier_reason: why, needs_human_review: c.tags.some((t) => HUMAN_TAGS.includes(t)), pin, status: "OPEN",
      ...(c.advisory ? { advisory: c.advisory } : {}),
    };
  });
  return { ok: tickets.length > 0, ...(tickets.length ? {} : { reason: "no_findings" }), requestId, tickets, dropped };
}
