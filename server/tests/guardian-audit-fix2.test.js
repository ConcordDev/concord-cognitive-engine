// Guardian Job B auditor-fix2 pins. Each pin fails on 3add569d6 and
// passes after the fix. Loopback fixtures only — no external scanning,
// money off.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import Database from "better-sqlite3";
import { up as migrate578 } from "../migrations/578_guardian.js";
import * as store from "../lib/guardian/store.js";
import { registeredMcpClients, validateMcpClient } from "../lib/mcp-oauth.js";
import registerGuardianMacros from "../domains/guardian.js";

const OWNER = "operator-1";
const HOUR = 3600_000;

function freshDb() { const db = new Database(":memory:"); migrate578(db); return db; }
function makeEngagement(db, hosts = ["app.client.example"]) {
  const client = store.createClient(db, OWNER, { name: "Client A" }).client;
  const now = Date.now();
  const eng = store.createEngagement(db, OWNER, {
    clientId: client.id, title: "Audit",
    scope: { kind: "external", hosts, ratePerMin: 600 },
    windowStart: now - HOUR, windowEnd: now + HOUR,
  });
  assert.equal(eng.ok, true, JSON.stringify(eng));
  return eng.engagement;
}
function agree(db, engId) {
  const a = store.recordAgreement(db, OWNER, engId, {
    signedBy: "Signer", signedAt: new Date().toISOString(),
    documentSha256: "a".repeat(64), method: "signed_pdf",
  });
  assert.equal(a.ok, true, JSON.stringify(a));
}
function authorizeAndScan(db, eng) {
  agree(db, eng.id);
  for (const host of eng.scope.hosts) {
    const issued = store.issueProof(db, OWNER, eng.id, { host });
    assert.equal(issued.ok, true, JSON.stringify(issued));
    const rec = store.recordProof(db, OWNER, eng.id, {
      method: "dns_txt", host, token: issued.token, verified: true, detail: "txt match",
    });
    assert.equal(rec.ok, true, JSON.stringify(rec));
  }
  assert.equal(store.transitionEngagement(db, OWNER, eng.id, "authorized").ok, true);
  assert.equal(store.transitionEngagement(db, OWNER, eng.id, "scanning").ok, true);
}

describe("fix2-1 stop switch halts proof verification before any egress", () => {
  it("proof_verify with stop switch on never fetches; validate/record refuse and do not consume the token", async (t) => {
    let hits = 0;
    let servedToken = "";
    const srv = http.createServer((_req, res) => {
      hits += 1;
      res.end(`concord-guardian-verify=${servedToken}\n`);
    });
    await once(srv.listen(0, "127.0.0.1"), "listening");
    t.after(() => srv.close());
    const host = `127.0.0.1:${srv.address().port}`;
    const db = freshDb();
    const eng = makeEngagement(db, [host]);
    agree(db, eng.id);
    const issued = store.issueProof(db, OWNER, eng.id, { host });
    assert.equal(issued.ok, true, JSON.stringify(issued));
    servedToken = issued.token;
    assert.equal(store.setStopSwitch(db, OWNER, eng.id, true).ok, true);

    // The pre-fetch gate itself refuses while stopped.
    const pending = store.validatePendingProof(db, OWNER, eng.id, { host, token: issued.token });
    assert.equal(pending.ok, false, "validatePendingProof must honour the stop switch");
    assert.equal(pending.reason, "stop_switch_on");

    // Through the macro: zero egress, not a fetch-then-refuse.
    const macros = new Map();
    registerGuardianMacros((d, n, fn) => macros.set(`${d}.${n}`, fn));
    const ctx = { db, actor: { userId: OWNER, role: "owner" } };
    const res = await macros.get("guardian.proof_verify")(ctx, {
      engagementId: eng.id, method: "http_token", scheme: "http", host, token: issued.token,
    });
    assert.equal(res.ok, false);
    assert.equal(res.reason, "stop_switch_on");
    assert.equal(hits, 0, "stop switch on => proof host was never fetched");

    // Direct record (stop flipped mid-fetch race) also refuses.
    const rec = store.recordProof(db, OWNER, eng.id, {
      method: "http_token", host, token: issued.token, verified: true, detail: "fetched",
    });
    assert.equal(rec.ok, false, "recordProof must honour the stop switch");
    assert.equal(rec.reason, "stop_switch_on");

    // The token was not consumed by the refused attempts: releasing the
    // stop switch lets the same pending proof complete.
    assert.equal(store.setStopSwitch(db, OWNER, eng.id, false).ok, true);
    const after = await macros.get("guardian.proof_verify")(ctx, {
      engagementId: eng.id, method: "http_token", scheme: "http", host, token: issued.token,
    });
    assert.equal(after.ok, true, JSON.stringify(after));
    assert.equal(hits, 1, "fetch happens only once the stop switch is off");
  });
});

describe("fix2-2 registeredMcpClients skips malformed entries instead of throwing", () => {
  it("non-array redirect_uris/scopes and malformed entries are skipped; valid siblings survive", () => {
    const env = {
      CONCORD_MCP_OAUTH_CLIENTS: JSON.stringify({
        good: { redirect_uris: ["https://app.example/cb"], scopes: ["concord:read"] },
        "string-redirects": { redirect_uris: "https://app.example/cb", scopes: ["concord:read"] },
        "number-redirects": { redirect_uris: 42, scopes: ["concord:read"] },
        "object-redirects": { redirect_uris: { 0: "https://app.example/cb" }, scopes: ["concord:read"] },
        "string-scopes": { redirect_uris: ["https://app.example/cb"], scopes: "concord:write" },
        "number-scopes": { redirect_uris: ["https://app.example/cb"], scopes: 7 },
        "cfg-string": "https://app.example/cb",
        "cfg-array": ["https://app.example/cb"],
        "cfg-null": null,
        "cfg-number": 3,
      }),
    };
    let clients;
    assert.doesNotThrow(() => { clients = registeredMcpClients(env); },
      "malformed registry entries must not throw");
    assert.deepEqual([...clients.keys()], ["good"],
      "only the well-formed client is registered");
    assert.equal(validateMcpClient(
      { clientId: "good", redirectUri: "https://app.example/cb", scope: "concord:read" }, env,
    ).ok, true, "valid sibling still validates");
    for (const clientId of ["string-redirects", "string-scopes", "cfg-string"]) {
      assert.equal(validateMcpClient(
        { clientId, redirectUri: "https://app.example/cb", scope: "concord:read" }, env,
      ).ok, false, `${clientId} is not registered`);
    }
  });

  it("array form: malformed elements skipped, valid element survives; malformed top level is empty", () => {
    const env = {
      CONCORD_MCP_OAUTH_CLIENTS: JSON.stringify([
        null,
        "client-a",
        42,
        { client_id: 123, redirect_uris: ["https://app.example/cb"], scopes: ["concord:read"] },
        { redirect_uris: ["https://app.example/cb"], scopes: ["concord:read"] },
        { client_id: "bad-redirects", redirect_uris: "https://app.example/cb" },
        { client_id: "bad-scopes", redirect_uris: ["https://app.example/cb"], scopes: { 0: "concord:read" } },
        { client_id: "good", redirect_uris: ["https://app.example/cb"], scopes: ["concord:read", 9, "bogus"] },
      ]),
    };
    let clients;
    assert.doesNotThrow(() => { clients = registeredMcpClients(env); });
    assert.deepEqual([...clients.keys()], ["good"]);
    assert.deepEqual(clients.get("good").scopes, ["concord:read"],
      "non-string/unknown scope entries are filtered, not fatal");
    for (const raw of ['"just-a-string"', "42", "null", "true", "{not json"]) {
      assert.doesNotThrow(() => registeredMcpClients({ CONCORD_MCP_OAUTH_CLIENTS: raw }));
      assert.equal(registeredMcpClients({ CONCORD_MCP_OAUTH_CLIENTS: raw }).size, 0,
        `top-level ${raw} registers nobody`);
    }
  });
});

describe("fix2-3 evidence hash rechecked before verified/fixed shortcut and at report generation", () => {
  it("tampered evidence blocks re-verify, fixed, and report generation; intact evidence still flows", () => {
    const db = freshDb();
    const eng = makeEngagement(db);
    authorizeAndScan(db, eng);
    const f = store.addFinding(db, OWNER, eng.id, {
      title: "Verified issue", severity: "high", category: "xss",
      repro: "steps", evidence: { status: 200, snippet: "original" },
    }).finding;
    const g = store.addFinding(db, OWNER, eng.id, {
      title: "Fixed issue", severity: "medium", category: "auth",
      repro: "steps", evidence: { status: 200, snippet: "second" },
    }).finding;
    assert.equal(store.verifyFinding(db, OWNER, f.id, { method: "manual_repro" }).ok, true);
    assert.equal(store.verifyFinding(db, OWNER, g.id, { method: "manual_repro" }).ok, true);
    assert.equal(store.setFindingStatus(db, OWNER, g.id, "fixed", { note: "retested clean" }).ok, true);
    assert.equal(store.transitionEngagement(db, OWNER, eng.id, "verifying").ok, true);

    const original = db.prepare(
      "SELECT evidence_json, evidence_sha256 FROM guardian_findings WHERE id = ?").get(f.id);
    const originalG = db.prepare(
      "SELECT evidence_json, evidence_sha256 FROM guardian_findings WHERE id = ?").get(g.id);

    // Tamper the verified finding's evidence after verification.
    db.prepare("UPDATE guardian_findings SET evidence_json = ? WHERE id = ?")
      .run(JSON.stringify({ status: 200, snippet: "TAMPERED" }), f.id);

    const reverify = store.verifyFinding(db, OWNER, f.id, { method: "manual_repro" });
    assert.equal(reverify.ok, false,
      "already-verified shortcut must not skip the evidence hash check");
    assert.equal(reverify.reason, "evidence_hash_mismatch");

    const fix = store.setFindingStatus(db, OWNER, f.id, "fixed", { note: "retested clean" });
    assert.equal(fix.ok, false, "tampered evidence cannot be marked fixed");
    assert.equal(fix.reason, "evidence_hash_mismatch");

    const reportsBefore = db.prepare(
      "SELECT COUNT(*) AS n FROM guardian_reports WHERE engagement_id = ?").get(eng.id).n;
    const report = store.generateReport(db, OWNER, eng.id, { format: "json" });
    assert.equal(report.ok, false,
      "report generation rechecks evidence hashes of included findings");
    assert.equal(report.reason, "evidence_hash_mismatch");
    assert.equal(db.prepare(
      "SELECT COUNT(*) AS n FROM guardian_reports WHERE engagement_id = ?").get(eng.id).n,
    reportsBefore, "no report row persisted for tampered evidence");

    // Restore f; tamper the fixed finding's stored hash instead — the
    // fixed shortcut and report generation must catch that too.
    db.prepare("UPDATE guardian_findings SET evidence_json = ?, evidence_sha256 = ? WHERE id = ?")
      .run(original.evidence_json, original.evidence_sha256, f.id);
    db.prepare("UPDATE guardian_findings SET evidence_sha256 = ? WHERE id = ?")
      .run("0".repeat(64), g.id);
    const reverifyFixed = store.verifyFinding(db, OWNER, g.id, { method: "manual_repro" });
    assert.equal(reverifyFixed.ok, false,
      "already-fixed shortcut must not skip the evidence hash check");
    assert.equal(reverifyFixed.reason, "evidence_hash_mismatch");
    assert.equal(store.generateReport(db, OWNER, eng.id, { format: "md" }).ok, false,
      "report refuses a fixed finding whose evidence hash no longer matches");

    // Evidence removed outright after verification is also caught.
    db.prepare("UPDATE guardian_findings SET evidence_json = NULL, evidence_sha256 = NULL WHERE id = ?")
      .run(g.id);
    assert.equal(store.verifyFinding(db, OWNER, g.id, { method: "manual_repro" }).ok, false);
    assert.equal(store.generateReport(db, OWNER, eng.id, { format: "md" }).ok, false);

    // Intact again: re-verify is idempotent, fixed lands, report generates.
    db.prepare("UPDATE guardian_findings SET evidence_json = ?, evidence_sha256 = ? WHERE id = ?")
      .run(originalG.evidence_json, originalG.evidence_sha256, g.id);
    assert.equal(store.verifyFinding(db, OWNER, f.id, { method: "manual_repro" }).ok, true,
      "idempotent re-verify with intact evidence still succeeds");
    assert.equal(store.setFindingStatus(db, OWNER, f.id, "fixed", { note: "retested clean" }).ok, true);
    const clean = store.generateReport(db, OWNER, eng.id, { format: "json" });
    assert.equal(clean.ok, true, JSON.stringify(clean));
    assert.equal(JSON.parse(clean.report.content).summary.total, 2);
  });
});
