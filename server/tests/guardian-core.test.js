// Guardian B2–B6 pins: client separation/IDOR, tamper-evident audit log,
// finding lifecycle, server-enforced job states surviving restart, the
// permission lock (agreement + proof of control + exact hosts + window +
// stop switch + per-request/redirect scope recheck + rate limit + no
// destructive methods), and verified-only reports in HTML/MD/JSON.
// All network fixtures are local loopback servers — no external scanning.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { up as migrate578 } from "../migrations/578_guardian.js";
import {
  createClient, createEngagement, getEngagement, listEngagements,
  recordAgreement, recordProof, issueProof, setStopSwitch, transitionEngagement,
  addFinding, verifyFinding, setFindingStatus, listFindings,
  addFile, getFile, generateReport, getReport, verifyAuditChain,
} from "../lib/guardian/store.js";
import {
  checkRequestAllowed, fetchGuarded, verifyDnsProof, verifyHttpProof,
  issueProofToken, _resetGuardianRateForTest,
} from "../lib/guardian/scope-guard.js";

const OWNER = "operator-1";
const OTHER = "operator-2";
const HOUR = 3600_000;

function freshDb() {
  const db = new Database(":memory:");
  migrate578(db);
  return db;
}
function scopedEngagement(db, { host = "app.client.example", kind = "external" } = {}) {
  const client = createClient(db, OWNER, { name: "Client A" });
  assert.equal(client.ok, true);
  const now = Date.now();
  const eng = createEngagement(db, OWNER, {
    clientId: client.client.id,
    title: "Q1 audit",
    scope: { kind, hosts: kind === "external" ? [host] : [], ratePerMin: 600 },
    windowStart: now - HOUR, windowEnd: now + HOUR,
  });
  assert.equal(eng.ok, true, JSON.stringify(eng));
  return { client: client.client, eng: eng.engagement };
}
function authorize(db, engId) {
  const issued = issueProof(db, OWNER, engId, { host: "app.client.example" });
  assert.equal(issued.ok, true, JSON.stringify(issued));
  const token = issued.token;
  const a = recordAgreement(db, OWNER, engId, {
    signedBy: "Client Signer", signedAt: new Date().toISOString(),
    documentSha256: "a".repeat(64), method: "signed_pdf",
  });
  assert.equal(a.ok, true, JSON.stringify(a));
  const p = recordProof(db, OWNER, engId, { method: "dns_txt", host: "app.client.example", token, verified: true, detail: "txt match" });
  assert.equal(p.ok, true, JSON.stringify(p));
  const t = transitionEngagement(db, OWNER, engId, "authorized");
  assert.equal(t.ok, true, JSON.stringify(t));
  return t.engagement;
}

describe("B2 client separation / IDOR", () => {
  it("another operator cannot read or mutate engagements, findings, files, or reports by guessing ids", () => {
    const db = freshDb();
    const { eng } = scopedEngagement(db);
    authorize(db, eng.id);
    transitionEngagement(db, OWNER, eng.id, "scanning");
    const f = addFinding(db, OWNER, eng.id, {
      title: "IDOR in export", severity: "high", category: "broken_access_control",
      repro: "GET /export/2 as user 1 returns user 2 data", evidence: { status: 200 },
      fixGuidance: "Scope query by owner id",
    });
    assert.equal(f.ok, true);
    const file = addFile(db, OWNER, eng.id, { name: "evidence.txt", content: "secret client data" });
    assert.equal(file.ok, true);
    transitionEngagement(db, OWNER, eng.id, "verifying");
    verifyFinding(db, OWNER, f.finding.id, { method: "manual_repro" });
    const rep = generateReport(db, OWNER, eng.id, { format: "json" });
    assert.equal(rep.ok, true);

    assert.equal(getEngagement(db, OTHER, eng.id).ok, false);
    assert.equal(listEngagements(db, OTHER).engagements.length, 0);
    assert.equal(listFindings(db, OTHER, eng.id).ok, false);
    assert.equal(getFile(db, OTHER, file.file.id).ok, false);
    assert.equal(getReport(db, OTHER, rep.report.id).ok, false);
    assert.equal(transitionEngagement(db, OTHER, eng.id, "closed").ok, false);
    assert.equal(setStopSwitch(db, OTHER, eng.id, true).ok, false);
    assert.equal(addFinding(db, OTHER, eng.id, { title: "x", severity: "low", category: "other" }).ok, false);
    // Owner still sees everything.
    assert.equal(getEngagement(db, OWNER, eng.id).ok, true);
    assert.equal(listFindings(db, OWNER, eng.id).findings.length, 1);
  });

  it("audit log is hash-chained, append-only at SQL level, and tampering is detected", () => {
    const db = freshDb();
    const { eng } = scopedEngagement(db);
    authorize(db, eng.id);
    const v1 = verifyAuditChain(db, OWNER, eng.id);
    assert.equal(v1.ok, true, JSON.stringify(v1));
    assert.ok(v1.entries >= 3);
    assert.throws(
      () => db.prepare("UPDATE guardian_audit_log SET action = 'forged' WHERE engagement_id = ?").run(eng.id),
      /append-only|abort/i,
    );
    assert.throws(
      () => db.prepare("DELETE FROM guardian_audit_log WHERE engagement_id = ?").run(eng.id),
      /append-only|abort/i,
    );
    // Attacker with raw DB write drops the trigger and rewrites history:
    // the hash chain must still catch it.
    db.exec("DROP TRIGGER guardian_audit_no_update");
    db.prepare("UPDATE guardian_audit_log SET detail_json = '{\"forged\":true}' WHERE engagement_id = ? AND action = 'agreement_recorded'").run(eng.id);
    const v2 = verifyAuditChain(db, OWNER, eng.id);
    assert.equal(v2.ok, false);
    assert.equal(v2.reason, "chain_broken");
  });
});

describe("B4 job states", () => {
  it("transitions are server-enforced and survive a restart (reopened DB)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guardian-"));
    const file = path.join(dir, "g.db");
    let db = new Database(file);
    migrate578(db);
    const { eng } = scopedEngagement(db);
    // Cannot skip states.
    assert.equal(transitionEngagement(db, OWNER, eng.id, "scanning").ok, false);
    assert.equal(transitionEngagement(db, OWNER, eng.id, "reported").ok, false);
    // Cannot authorize without agreement + proof.
    assert.equal(transitionEngagement(db, OWNER, eng.id, "authorized").ok, false);
    authorize(db, eng.id);
    assert.equal(transitionEngagement(db, OWNER, eng.id, "scanning").ok, true);
    db.close();
    // Restart: state persisted, machine still enforced from stored state.
    db = new Database(file);
    const after = getEngagement(db, OWNER, eng.id);
    assert.equal(after.engagement.state, "scanning");
    assert.equal(transitionEngagement(db, OWNER, eng.id, "authorized").ok, false);
    assert.equal(transitionEngagement(db, OWNER, eng.id, "verifying").ok, true);
    // Reported requires a generated report first.
    assert.equal(transitionEngagement(db, OWNER, eng.id, "reported").ok, false);
    assert.equal(generateReport(db, OWNER, eng.id, { format: "md" }).ok, true);
    assert.equal(transitionEngagement(db, OWNER, eng.id, "reported").ok, true);
    assert.equal(transitionEngagement(db, OWNER, eng.id, "closed").ok, true);
    assert.equal(transitionEngagement(db, OWNER, eng.id, "scanning").ok, false);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("B3 findings lifecycle", () => {
  it("validates severity/category, hashes evidence, and gates verification on repro", () => {
    const db = freshDb();
    const { eng } = scopedEngagement(db);
    authorize(db, eng.id);
    transitionEngagement(db, OWNER, eng.id, "scanning");
    assert.equal(addFinding(db, OWNER, eng.id, { title: "x", severity: "spicy", category: "other" }).ok, false);
    assert.equal(addFinding(db, OWNER, eng.id, { title: "x", severity: "low", category: "nonsense" }).ok, false);
    const noRepro = addFinding(db, OWNER, eng.id, { title: "Maybe XSS", severity: "medium", category: "xss", evidence: { q: "<script>" } });
    assert.equal(noRepro.ok, true);
    assert.match(noRepro.finding.evidenceSha256, /^[0-9a-f]{64}$/);
    assert.equal(verifyFinding(db, OWNER, noRepro.finding.id, { method: "manual_repro" }).ok, false, "no repro, no verified");
    const good = addFinding(db, OWNER, eng.id, {
      title: "Reflected XSS", severity: "high", category: "xss",
      repro: "GET /search?q=<svg onload=alert(1)> reflects unescaped",
      evidence: { status: 200, snippet: "<svg onload" }, fixGuidance: "Contextual output encoding",
      location: "https://app.client.example/search",
    });
    const v = verifyFinding(db, OWNER, good.finding.id, { method: "manual_repro" });
    assert.equal(v.ok, true);
    assert.equal(v.finding.status, "verified");
    assert.ok(v.finding.verifiedAt);
    // Dedupe: same detector+location+title does not double-count.
    const dup = addFinding(db, OWNER, eng.id, {
      title: "Reflected XSS", severity: "high", category: "xss",
      repro: "again", location: "https://app.client.example/search",
    });
    assert.equal(dup.ok, true);
    assert.equal(dup.deduped, true);
    // Fixed requires a retest note.
    assert.equal(setFindingStatus(db, OWNER, good.finding.id, "fixed", {}).ok, false);
    assert.equal(setFindingStatus(db, OWNER, good.finding.id, "fixed", { note: "Retested 2026-12-28: payload encoded" }).ok, true);
  });
});

describe("B5 permission lock", () => {
  it("checkRequestAllowed enforces state, stop switch, window, exact host, method", () => {
    const db = freshDb();
    const { eng } = scopedEngagement(db);
    let row = getEngagement(db, OWNER, eng.id).engagement;
    assert.equal(checkRequestAllowed(row, "https://app.client.example/").ok, false, "scoped is not scanning");
    authorize(db, eng.id);
    transitionEngagement(db, OWNER, eng.id, "scanning");
    row = getEngagement(db, OWNER, eng.id).engagement;
    assert.equal(checkRequestAllowed(row, "https://app.client.example/path").ok, true);
    assert.equal(checkRequestAllowed(row, "https://sub.app.client.example/").ok, false, "exact hosts only");
    assert.equal(checkRequestAllowed(row, "https://app.client.example.evil.example/").ok, false);
    assert.equal(checkRequestAllowed(row, "http://app.client.example/").ok, false, "https required off-loopback");
    assert.equal(checkRequestAllowed(row, "https://app.client.example/", { method: "DELETE" }).ok, false);
    assert.equal(checkRequestAllowed(row, "https://app.client.example/", { method: "PUT" }).ok, false);
    assert.equal(checkRequestAllowed(row, "https://app.client.example/", { method: "POST" }).ok, false, "POST off unless scope allows");
    assert.equal(checkRequestAllowed(row, "https://app.client.example/", { now: Date.now() + 2 * HOUR }).ok, false, "outside window");
    setStopSwitch(db, OWNER, eng.id, true);
    row = getEngagement(db, OWNER, eng.id).engagement;
    assert.equal(checkRequestAllowed(row, "https://app.client.example/").ok, false, "stop switch halts");
  });

  it("fetchGuarded rechecks scope on every redirect hop and never fetches out-of-scope targets", async (t) => {
    _resetGuardianRateForTest();
    let evilHits = 0;
    const evil = http.createServer((_req, res) => { evilHits += 1; res.end("evil"); });
    const app = http.createServer((req, res) => {
      if (req.url === "/redir-out") { res.writeHead(302, { location: `http://127.0.0.1:${evil.address().port}/loot` }); return res.end(); }
      if (req.url === "/redir-in") { res.writeHead(302, { location: "/final" }); return res.end(); }
      res.end("ok-final");
    });
    await Promise.all([once(evil.listen(0, "127.0.0.1"), "listening"), once(app.listen(0, "127.0.0.1"), "listening")]);
    t.after(() => { evil.close(); app.close(); });
    const host = `127.0.0.1:${app.address().port}`;
    const db = freshDb();
    const { eng } = scopedEngagement(db, { host });
    // Proof host is the fixture host for this engagement.
    recordAgreement(db, OWNER, eng.id, { signedBy: "S", signedAt: new Date().toISOString(), documentSha256: "b".repeat(64), method: "signed_pdf" });
    recordProof(db, OWNER, eng.id, { method: "http_token", host, token: issueProof(db, OWNER, eng.id, { host }).token, verified: true });
    transitionEngagement(db, OWNER, eng.id, "authorized");
    transitionEngagement(db, OWNER, eng.id, "scanning");
    const row = getEngagement(db, OWNER, eng.id).engagement;

    const out = await fetchGuarded(row, `http://${host}/redir-out`);
    assert.equal(out.ok, false);
    assert.equal(out.reason, "redirect_out_of_scope");
    assert.equal(evilHits, 0, "out-of-scope redirect target was never fetched");

    const inside = await fetchGuarded(row, `http://${host}/redir-in`);
    assert.equal(inside.ok, true);
    assert.equal(inside.body, "ok-final");
    assert.equal(inside.hops, 1);
  });

  it("rate limit caps guarded fetches per engagement", async (t) => {
    _resetGuardianRateForTest();
    const app = http.createServer((_req, res) => res.end("ok"));
    await once(app.listen(0, "127.0.0.1"), "listening");
    t.after(() => app.close());
    const host = `127.0.0.1:${app.address().port}`;
    const db = freshDb();
    const client = createClient(db, OWNER, { name: "C" }).client;
    const now = Date.now();
    const eng = createEngagement(db, OWNER, {
      clientId: client.id, title: "rate",
      scope: { kind: "external", hosts: [host], ratePerMin: 2 },
      windowStart: now - HOUR, windowEnd: now + HOUR,
    }).engagement;
    recordAgreement(db, OWNER, eng.id, { signedBy: "S", signedAt: new Date().toISOString(), documentSha256: "c".repeat(64), method: "signed_pdf" });
    recordProof(db, OWNER, eng.id, { method: "http_token", host, token: issueProof(db, OWNER, eng.id, { host }).token, verified: true });
    transitionEngagement(db, OWNER, eng.id, "authorized");
    transitionEngagement(db, OWNER, eng.id, "scanning");
    const row = getEngagement(db, OWNER, eng.id).engagement;
    assert.equal((await fetchGuarded(row, `http://${host}/`)).ok, true);
    assert.equal((await fetchGuarded(row, `http://${host}/`)).ok, true);
    const third = await fetchGuarded(row, `http://${host}/`);
    assert.equal(third.ok, false);
    assert.equal(third.reason, "rate_limited");
  });

  it("DNS and HTTP proof-of-control verification", async (t) => {
    const token = issueProofToken();
    const dnsOk = await verifyDnsProof("app.client.example", token, {
      resolveTxt: async (name) => {
        assert.match(name, /app\.client\.example/);
        return [[`concord-guardian-verify=${token}`]];
      },
    });
    assert.equal(dnsOk.ok, true);
    const dnsBad = await verifyDnsProof("app.client.example", token, { resolveTxt: async () => [["concord-guardian-verify=wrong"]] });
    assert.equal(dnsBad.ok, false);

    const srv = http.createServer((req, res) => {
      if (req.url === "/.well-known/concord-guardian.txt") return res.end(`concord-guardian-verify=${token}\n`);
      res.writeHead(404); res.end();
    });
    await once(srv.listen(0, "127.0.0.1"), "listening");
    t.after(() => srv.close());
    const httpOk = await verifyHttpProof(`127.0.0.1:${srv.address().port}`, token, { scheme: "http" });
    assert.equal(httpOk.ok, true);
    const httpBad = await verifyHttpProof(`127.0.0.1:${srv.address().port}`, issueProofToken(), { scheme: "http" });
    assert.equal(httpBad.ok, false);
  });
});

describe("B6 reports", () => {
  it("HTML/MD/JSON contain verified findings only, with executive + technical sections", () => {
    const db = freshDb();
    const { eng } = scopedEngagement(db);
    authorize(db, eng.id);
    transitionEngagement(db, OWNER, eng.id, "scanning");
    const verified = addFinding(db, OWNER, eng.id, {
      title: "Verified <b>issue</b>", severity: "critical", category: "injection",
      repro: "POST /login with ' OR 1=1--", evidence: { status: 200 },
      fixGuidance: "Parameterized queries",
    }).finding;
    addFinding(db, OWNER, eng.id, {
      title: "Unverified hunch", severity: "low", category: "other", repro: "maybe",
    });
    transitionEngagement(db, OWNER, eng.id, "verifying");
    verifyFinding(db, OWNER, verified.id, { method: "manual_repro" });

    for (const format of ["html", "md", "json"]) {
      const rep = generateReport(db, OWNER, eng.id, { format });
      assert.equal(rep.ok, true, format);
      assert.equal(rep.report.findingCount, 1, format);
      assert.ok(!rep.report.content.includes("Unverified hunch"), `${format} must not leak unverified findings`);
      assert.ok(rep.report.content.includes("Verified"), format);
      assert.match(rep.report.sha256, /^[0-9a-f]{64}$/);
    }
    const html = generateReport(db, OWNER, eng.id, { format: "html" }).report.content;
    assert.ok(!html.includes("<b>issue</b>"), "finding text is HTML-escaped");
    assert.match(html, /Executive summary/i);
    const md = generateReport(db, OWNER, eng.id, { format: "md" }).report.content;
    assert.match(md, /Executive summary/i);
    assert.match(md, /Parameterized queries/);
    const json = JSON.parse(generateReport(db, OWNER, eng.id, { format: "json" }).report.content);
    assert.equal(json.summary.bySeverity.critical, 1);
    assert.equal(json.findings[0].evidenceSha256.length, 64);
  });
});
