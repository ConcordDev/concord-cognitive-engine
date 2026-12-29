// server/domains/guardian.js
//
// Guardian macro surface: paid security/QA audits run as engagements with
// a signed agreement, proof of control, exact-host scope, an agreed
// window, and a stop switch. Operator-only at registration (client data
// is the operator's business), and every store query is additionally
// owner-scoped. Money stays off — no billing macros exist here.

import { operatorOnlyRegistrar } from "../lib/runtime/operator-gate.js";
import {
  createClient, listClients, createEngagement, getEngagement, listEngagements,
  recordAgreement, recordProof, issueProof, validatePendingProof,
  setStopSwitch, transitionEngagement,
  addFinding, listFindings, verifyFinding, setFindingStatus,
  addFile, getFile, generateReport, getReport, verifyAuditChain, listAuditLog,
} from "../lib/guardian/store.js";
import {
  verifyDnsProof, verifyHttpProof, fetchGuarded, isLoopbackHost,
} from "../lib/guardian/scope-guard.js";

function ownerOf(ctx) {
  return ctx?.actor?.userId || ctx?.actor?.id || null;
}
function needDb(ctx) {
  return ctx?.db ? null : { ok: false, reason: "db_unavailable" };
}

export default function registerGuardianMacros(rawRegister) {
  const register = operatorOnlyRegistrar(rawRegister);
  const wrap = (fn) => async (ctx, input = {}) => {
    const dbErr = needDb(ctx);
    if (dbErr) return dbErr;
    const owner = ownerOf(ctx);
    if (!owner) return { ok: false, reason: "actor_required" };
    try { return await fn(ctx.db, owner, input || {}); }
    catch (err) { return { ok: false, reason: "guardian_error", error: String(err?.message || err) }; }
  };

  register("guardian", "status", wrap(async (db, owner) => {
    const engagements = listEngagements(db, owner).engagements;
    const byState = {};
    for (const e of engagements) byState[e.state] = (byState[e.state] || 0) + 1;
    return {
      ok: true,
      clients: listClients(db, owner).clients.length,
      engagements: engagements.length,
      byState,
      money: "off",
      note: "External requests require signed agreement + proof of control + scanning state + window + exact host; stop switch halts immediately.",
    };
  }), { note: "Guardian engagement counts by state" });

  register("guardian", "client_create", wrap((db, owner, i) => createClient(db, owner, i)),
    { note: "Create a Guardian client" });
  register("guardian", "client_list", wrap((db, owner) => listClients(db, owner)),
    { note: "List Guardian clients" });
  register("guardian", "engagement_create", wrap((db, owner, i) => createEngagement(db, owner, i)),
    { note: "Create a scoped engagement (exact hosts, window)" });
  register("guardian", "engagement_get", wrap((db, owner, i) => getEngagement(db, owner, i.engagementId)),
    { note: "Get one engagement (owner-scoped)" });
  register("guardian", "engagement_list", wrap((db, owner, i) => listEngagements(db, owner, i)),
    { note: "List engagements" });
  register("guardian", "agreement_record", wrap((db, owner, i) =>
    recordAgreement(db, owner, i.engagementId, i)),
    { note: "Record signed agreement (signer + document SHA-256)" });

  register("guardian", "proof_issue", wrap(async (db, owner, i) => {
    const got = getEngagement(db, owner, i.engagementId);
    if (!got.ok) return got;
    const hosts = got.engagement.scope?.hosts || [];
    const host = i.host || (hosts.length === 1 ? hosts[0] : null);
    if (!host) return { ok: false, reason: "proof_host_required", hosts };
    const issued = issueProof(db, owner, i.engagementId, { host });
    if (!issued.ok) return issued;
    return {
      ok: true, token: issued.token, host: issued.host, expiresAt: issued.expiresAt,
      instructions: {
        dns_txt: `Publish TXT _concord-guardian.${issued.host} = "concord-guardian-verify=${issued.token}"`,
        http_token: `Serve https://${issued.host}/.well-known/concord-guardian.txt containing "concord-guardian-verify=${issued.token}"`,
      },
      note: "Token is bound to this engagement and host, expires, is shown once, and only its hash is stored. Each scoped host needs its own proof.",
    };
  }), { note: "Issue an engagement+host-bound proof-of-control token" });

  register("guardian", "proof_verify", wrap(async (db, owner, i) => {
    const got = getEngagement(db, owner, i.engagementId);
    if (!got.ok) return got;
    if (!i.host || !i.token) return { ok: false, reason: "host_and_token_required" };
    if (!["dns_txt", "http_token"].includes(i.method)) return { ok: false, reason: "proof_method_invalid" };
    // Auditor fix 4: scope + pending-token checks BEFORE any fetch. An
    // out-of-scope host (or a token never issued for this engagement)
    // must cause zero egress — previously the fetch ran first and the
    // scope check happened afterwards in recordProof. Fix2: the same
    // gate honours the stop switch, so a stopped engagement also
    // causes zero egress here.
    const pending = validatePendingProof(db, owner, i.engagementId, { host: i.host, token: i.token });
    if (!pending.ok) return pending;
    const scheme = i.scheme || "https";
    if (i.method === "http_token" && scheme === "http"
        && !isLoopbackHost(String(pending.host).replace(/:\d+$/, ""))) {
      return { ok: false, reason: "https_required" };
    }
    let result;
    if (i.method === "dns_txt") result = await verifyDnsProof(pending.host, i.token);
    else result = await verifyHttpProof(pending.host, i.token, { scheme });
    if (!result.ok) return { ok: false, reason: result.reason || "proof_failed", detail: result };
    return recordProof(db, owner, i.engagementId, {
      method: i.method, host: pending.host, token: i.token, verified: true, detail: result.name || result.url,
    });
  }), { note: "Verify DNS/HTTP proof of control (scope-checked before fetch), then record it" });

  register("guardian", "stop_switch", wrap((db, owner, i) =>
    setStopSwitch(db, owner, i.engagementId, i.on !== false)),
    { note: "Engage/release the stop switch (halts all external requests)" });
  register("guardian", "transition", wrap((db, owner, i) =>
    transitionEngagement(db, owner, i.engagementId, i.toState)),
    { note: "Advance engagement state (server-enforced machine)" });

  register("guardian", "finding_add", wrap((db, owner, i) => addFinding(db, owner, i.engagementId, i)),
    { note: "Add an unverified finding (severity/category/repro/evidence)" });
  register("guardian", "finding_list", wrap((db, owner, i) => listFindings(db, owner, i.engagementId, i)),
    { note: "List findings for an engagement" });
  register("guardian", "finding_verify", wrap((db, owner, i) =>
    verifyFinding(db, owner, i.findingId, { method: i.method || "manual_repro" })),
    { note: "Verify a finding (requires repro + intact evidence hash)" });
  register("guardian", "finding_status", wrap((db, owner, i) =>
    setFindingStatus(db, owner, i.findingId, i.status, { note: i.note })),
    { note: "Set finding status (fixed needs retest note)" });

  register("guardian", "file_add", wrap((db, owner, i) => addFile(db, owner, i.engagementId, i)),
    { note: "Attach an evidence file (hashed, owner-scoped)" });
  register("guardian", "file_get", wrap((db, owner, i) => getFile(db, owner, i.fileId)),
    { note: "Get an evidence file (owner-scoped)" });

  register("guardian", "report_generate", wrap((db, owner, i) =>
    generateReport(db, owner, i.engagementId, { format: i.format || "md" })),
    { note: "Generate HTML/MD/JSON report (verified findings only)" });
  register("guardian", "report_get", wrap((db, owner, i) => getReport(db, owner, i.reportId)),
    { note: "Get a generated report (owner-scoped)" });

  register("guardian", "audit_verify", wrap((db, owner, i) => verifyAuditChain(db, owner, i.engagementId)),
    { note: "Verify the tamper-evident audit hash chain" });
  register("guardian", "audit_list", wrap((db, owner, i) => listAuditLog(db, owner, i.engagementId, i)),
    { note: "List audit log entries" });

  register("guardian", "probe", wrap(async (db, owner, i) => {
    const got = getEngagement(db, owner, i.engagementId);
    if (!got.ok) return got;
    if (!i.url) return { ok: false, reason: "url_required" };
    // The permission lock decides; this macro cannot widen scope. The
    // engagement is re-read from the DB before every redirect hop so a
    // stop switch / window change mid-chain halts the next hop.
    return fetchGuarded(got.engagement, i.url, {
      method: i.method || "GET",
      reloadEngagement: () => getEngagement(db, owner, i.engagementId).engagement || null,
    });
  }), { note: "One guarded GET/HEAD under the permission lock (scope rechecked per redirect)" });
}
