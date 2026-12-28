// server/lib/guardian/practice-audit.js
//
// Guardian B7 practice audit: run Concord's own detectors locally/static
// against a codebase, ingest findings into a local-scope engagement, and
// produce the client report. Detector output is NEVER auto-verified — a
// detector flag is a lead, not a reproduced vulnerability — so detector
// findings stay `unverified` (and out of the report) until a human
// reproduces them. Callers may seed already-reproduced findings (with
// repro steps) which go through the normal verify/fix lifecycle.
//
// Evidence text is scrubbed of secret-shaped values before storage so the
// audit store never becomes a credential copy.

import crypto from "node:crypto";
import {
  createClient, createEngagement, recordAgreement, transitionEngagement,
  addFinding, verifyFinding, setFindingStatus, generateReport, listFindings,
} from "./store.js";

export const PRACTICE_DETECTORS = Object.freeze([
  "secret-leak", "command-injection", "authz-coverage",
  "constant-time", "public-read-write-verb", "money-txn-hygiene",
]);

const CATEGORY_BY_DETECTOR = {
  "secret-leak": "secrets",
  "command-injection": "injection",
  "authz-coverage": "broken_access_control",
  "constant-time": "crypto",
  "public-read-write-verb": "broken_access_control",
  "money-txn-hygiene": "logic",
  "raw-fetch-egress": "ssrf",
};

const SECRET_PATTERNS = [
  [/(api[_-]?key|secret|token|password|passwd|authorization)\s*[:=]\s*["']?([^\s"']{8,})/gi, "$1=[redacted]"],
  [/\b(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g, "[redacted]"],
  [/\bBearer\s+[A-Za-z0-9._-]{16,}/g, "Bearer [redacted]"],
];

export function scrubSecrets(text) {
  let out = String(text ?? "");
  for (const [pattern, replacement] of SECRET_PATTERNS) out = out.replace(pattern, replacement);
  return out;
}

function scrubValue(value) {
  if (typeof value === "string") return scrubSecrets(value).slice(0, 2000);
  if (Array.isArray(value)) return value.slice(0, 20).map(scrubValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).slice(0, 30).map(([k, v]) => [k, scrubValue(v)]));
  }
  return value;
}

/**
 * Run a local/static practice audit.
 * @param {object} args
 * @param {object} args.db better-sqlite3 handle
 * @param {string} args.ownerUserId operator account owning the engagement
 * @param {string} [args.clientName]
 * @param {string} [args.title]
 * @param {string[]} [args.detectorIds]
 * @param {Function} [args.runDetector] injectable (defaults to the registry)
 * @param {Array} [args.seedFindings] already-reproduced findings:
 *   {title, severity, category, repro, evidence, fixGuidance, location, fixedNote?}
 */
export async function runPracticeAudit({
  db, ownerUserId, clientName = "Practice audit (local)", title = "Local static audit",
  detectorIds = PRACTICE_DETECTORS, runDetector = null, seedFindings = [],
} = {}) {
  if (!db || !ownerUserId) return { ok: false, reason: "db_and_owner_required" };
  const runner = runDetector || (await import("../detectors/index.js")).runDetector;

  const client = createClient(db, ownerUserId, { name: clientName });
  if (!client.ok) return client;
  const now = Date.now();
  const created = createEngagement(db, ownerUserId, {
    clientId: client.client.id, title,
    scope: { kind: "local", hosts: [] },
    windowStart: now - 60_000, windowEnd: now + 24 * 3600_000,
  });
  if (!created.ok) return created;
  const engagementId = created.engagement.id;

  // Self-audit agreement: internal authorization record, hashed scope text.
  const scopeText = `Local static practice audit: ${title}; detectors=${detectorIds.join(",")}; no external requests.`;
  const agreement = recordAgreement(db, ownerUserId, engagementId, {
    signedBy: "operator (self-audit)", signedAt: new Date(now).toISOString(),
    documentSha256: crypto.createHash("sha256").update(scopeText).digest("hex"),
    method: "internal_authorization",
  });
  if (!agreement.ok) return agreement;
  const authorized = transitionEngagement(db, ownerUserId, engagementId, "authorized");
  if (!authorized.ok) return authorized;
  const scanning = transitionEngagement(db, ownerUserId, engagementId, "scanning");
  if (!scanning.ok) return scanning;

  const detectorResults = [];
  let ingested = 0;
  for (const detectorId of detectorIds) {
    let report;
    try { report = await runner(detectorId, {}); }
    catch (err) { detectorResults.push({ detectorId, ok: false, error: String(err?.message || err) }); continue; }
    const findings = Array.isArray(report?.findings) ? report.findings : [];
    detectorResults.push({ detectorId, ok: report?.ok !== false, summary: report?.summary || null });
    for (const f of findings) {
      if (!f || f.severity === "info") continue; // summaries/positives are not findings
      const added = addFinding(db, ownerUserId, engagementId, {
        title: scrubSecrets(f.message || f.id || detectorId).slice(0, 500),
        severity: ["critical", "high", "medium", "low"].includes(f.severity) ? f.severity : "low",
        category: CATEGORY_BY_DETECTOR[detectorId] || "other",
        repro: `Detector lead (unverified): re-run detector "${detectorId}" and manually reproduce at ${f.location || "the reported location"} before treating as confirmed.`,
        evidence: scrubValue({ detector: detectorId, rule: f.id || null, location: f.location || null, evidence: f.evidence ?? null }),
        fixGuidance: f.fixHint ? scrubSecrets(f.fixHint) : null,
        detectorId,
        location: f.location || null,
      });
      if (added.ok && !added.deduped) ingested += 1;
    }
  }

  // Seeded findings were reproduced by the caller (e.g. fail-before tests);
  // they still pass through verify (repro + evidence hash) and fix gates.
  let seeded = 0;
  for (const seed of seedFindings) {
    const added = addFinding(db, ownerUserId, engagementId, {
      ...seed,
      title: scrubSecrets(seed.title),
      evidence: seed.evidence != null ? scrubValue(seed.evidence) : null,
    });
    if (!added.ok) continue;
    const verified = verifyFinding(db, ownerUserId, added.finding.id, { method: seed.verificationMethod || "manual_repro" });
    if (!verified.ok) continue;
    seeded += 1;
    if (seed.fixedNote) setFindingStatus(db, ownerUserId, added.finding.id, "fixed", { note: seed.fixedNote });
  }

  const verifying = transitionEngagement(db, ownerUserId, engagementId, "verifying");
  if (!verifying.ok) return verifying;
  const reports = {};
  for (const format of ["md", "html", "json"]) {
    const rep = generateReport(db, ownerUserId, engagementId, { format });
    if (rep.ok) reports[format] = rep.report;
  }
  const all = listFindings(db, ownerUserId, engagementId).findings;
  return {
    ok: true,
    engagementId,
    clientId: client.client.id,
    detectorResults,
    ingestedUnverified: ingested,
    seededVerified: seeded,
    findings: {
      total: all.length,
      unverified: all.filter((f) => f.status === "unverified").length,
      verified: all.filter((f) => f.status === "verified").length,
      fixed: all.filter((f) => f.status === "fixed").length,
    },
    reports,
  };
}
