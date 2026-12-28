#!/usr/bin/env node
// Guardian practice audit on Concord itself (local/static only — no
// external requests). Runs the detector subset, seeds the MCP findings
// that were reproduced by fail-before tests and fixed in the same pass,
// and writes the cleaned sample report to docs/guardian/.
//
// Usage: node server/scripts/guardian-practice-audit.mjs [--out <dir>]

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { runPracticeAudit } from "../lib/guardian/practice-audit.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
const outArg = process.argv.indexOf("--out");
const outDir = outArg >= 0 ? path.resolve(process.argv[outArg + 1]) : path.join(repoRoot, "docs/guardian");

const seedFindings = [
  {
    title: "MCP session id inherited the authenticated actor (session fixation/hijack)",
    severity: "high", category: "session",
    location: "server/lib/mcp-server-host.js",
    repro: "Initialize /mcp with user A's token, then POST with only the mcp-session-id (no token) or with user B's token: the session kept serving as user A.",
    evidence: { pin: "tests/guardian-mcp-hardening.test.js — stolen session id", failBefore: "200 as victim", after: "401 without token, 403 with different actor" },
    fixGuidance: "Bind each MCP session to its initializing actor; refuse missing/mismatched tokens; cap and expire sessions.",
    fixedNote: "Retested by guardian-mcp-hardening pins: 401/403 as expected, same-actor 200.",
  },
  {
    title: "JSON-RPC batch bypassed the MCP tool authorization gate",
    severity: "high", category: "broken_access_control",
    location: "server/routes/mcp.js",
    repro: "POST /api/mcp with a batch array containing initialize + tools/call admin.shutdown as a non-admin member: the gate only inspected req.body.method, so the batch reached the dispatcher.",
    evidence: { pin: "tests/guardian-mcp-hardening.test.js — batch gate", failBefore: "admin tool executed", after: "403 for every tools/call in the batch" },
    fixGuidance: "Authorize every tools/call message in single and batch bodies; cap batch size.",
    fixedNote: "Retested by guardian-mcp-hardening pins.",
  },
  {
    title: "OAuth authorize endpoint was an open redirect with unchecked scopes",
    severity: "high", category: "auth",
    location: "server/lib/mcp-oauth.js",
    repro: "Request an authorization code with redirect_uri=http://evil.example/cb (or javascript:) and scope=concord:admin: both were accepted; exchanging while omitting redirect_uri also skipped the binding check.",
    evidence: { pin: "tests/guardian-mcp-hardening.test.js — oauth", failBefore: "code issued to arbitrary redirect/scope", after: "https/loopback-only redirects, scope allowlist, exact redirect+client binding" },
    fixGuidance: "Allowlist scopes; require https or loopback redirect URIs without fragment/credentials; exact-match redirect_uri and client_id at exchange.",
    fixedNote: "Retested by guardian-mcp-hardening pins.",
  },
  {
    title: "MCP tokens could be forged with the known dev fallback secret in production",
    severity: "critical", category: "crypto",
    location: "server/lib/mcp-oauth.js",
    repro: "With MCP_TOKEN_SECRET/JWT_SECRET unset, tokens were signed and verified with a hardcoded dev secret, so anyone could mint a token for any user.",
    evidence: { pin: "tests/guardian-mcp-hardening.test.js — dev secret", failBefore: "forged token accepted in production mode", after: "fail-closed: no issuance or validation without a configured secret in production" },
    fixGuidance: "Fail closed in production when no signing secret is configured; pin HS256 and require a subject claim.",
    fixedNote: "Retested by guardian-mcp-hardening pins.",
  },
  {
    title: "Read-scope MCP tokens could call write tools; anonymous rate cap reset per session",
    severity: "medium", category: "auth",
    location: "server/lib/mcp-server-host.js",
    repro: "A concord:read token could call concord.dtu.create; anonymous callers were rate-keyed by session id, so re-initializing reset the cap.",
    evidence: { pin: "tests/guardian-mcp-hardening.test.js — scope + caller keying" },
    fixGuidance: "Enforce concord:write for write tools; key anonymous limits by IP; bound tool argument sizes.",
    fixedNote: "Retested by guardian-mcp-hardening pins.",
  },
  {
    title: "External MCP server management and SSE tool results were unauthenticated/unscoped",
    severity: "medium", category: "broken_access_control",
    location: "server/routes/mcp.js",
    repro: "GET/DELETE /api/mcp/servers, POST /api/mcp/tools/list, GET /api/mcp/sse and /api/mcp/status needed no auth; tool results were broadcast to every SSE client; ext: tools were callable by any member; money/destructive verbs (wallet.withdraw) were not admin-gated.",
    evidence: { pin: "tests/guardian-mcp-hardening.test.js — routes authorization" },
    fixGuidance: "Require auth for listing/SSE/status, admin for external-server management and ext: tools and money/destructive verbs; broadcast results only to the caller's clients; per-account rate limits.",
    fixedNote: "Retested by guardian-mcp-hardening pins.",
  },
];

const db = new Database(":memory:");
const result = await runPracticeAudit({
  db,
  ownerUserId: "guardian-practice",
  clientName: "Concord (self-audit sample)",
  title: "Concord inbound MCP + static detector practice audit",
  seedFindings,
});
if (!result.ok) {
  console.error("practice audit failed", result);
  process.exit(1);
}
fs.mkdirSync(outDir, { recursive: true });
const header = "<!-- Cleaned sample report generated by server/scripts/guardian-practice-audit.mjs. "
  + "Verified/fixed findings only; detector leads that were not reproduced are counted in the run summary, not listed. -->\n\n";
fs.writeFileSync(path.join(outDir, "sample-report.md"), header + result.reports.md.content);
fs.writeFileSync(path.join(outDir, "sample-report.html"), result.reports.html.content);
fs.writeFileSync(path.join(outDir, "sample-report.json"), result.reports.json.content);
console.log(JSON.stringify({
  engagementId: result.engagementId,
  detectors: result.detectorResults,
  ingestedUnverified: result.ingestedUnverified,
  seededVerified: result.seededVerified,
  findings: result.findings,
  outDir,
}, null, 2));
