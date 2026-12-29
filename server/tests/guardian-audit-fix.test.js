// Guardian Job B auditor-fix pins (10 findings). Each pin fails on
// 988a49a3f0 and passes after the fix. Loopback fixtures only — no
// external scanning, money off.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import http from "node:http";
import { once } from "node:events";
import jwt from "jsonwebtoken";
import Database from "better-sqlite3";
import { up as migrate578 } from "../migrations/578_guardian.js";
import * as store from "../lib/guardian/store.js";
import { fetchGuarded, _resetGuardianRateForTest } from "../lib/guardian/scope-guard.js";
import { mountMcpServer } from "../lib/mcp-server-host.js";
import { _clearCodes } from "../lib/mcp-oauth.js";
import registerGuardianMacros from "../domains/guardian.js";
import createMCPRouter from "../routes/mcp.js";

const OWNER = "operator-1";
const HOUR = 3600_000;
let savedEnv;
before(() => {
  savedEnv = { ...process.env };
  process.env.MCP_TOKEN_SECRET = "guardian-audit-fix-secret-0123456789";
  process.env.CONCORD_MCP_OAUTH_CLIENTS = JSON.stringify({
    "client-a": { redirect_uris: ["https://app.example/cb"], scopes: ["concord:read"] },
    "client-rw": { redirect_uris: ["http://127.0.0.1:8765/cb"], scopes: ["concord:read", "concord:write"] },
  });
});
after(() => {
  for (const k of ["MCP_TOKEN_SECRET", "CONCORD_MCP_OAUTH_CLIENTS", "CONCORD_MCP_INIT_RATE"]) {
    if (savedEnv[k] == null) delete process.env[k]; else process.env[k] = savedEnv[k];
  }
  _clearCodes();
});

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
function proveHost(db, engId, host) {
  assert.equal(typeof store.issueProof, "function", "store.issueProof must exist (engagement-bound token issuance)");
  const issued = store.issueProof(db, OWNER, engId, { host });
  assert.equal(issued.ok, true, JSON.stringify(issued));
  assert.ok(issued.token && issued.expiresAt > Date.now(), "token + expiry returned once");
  const rec = store.recordProof(db, OWNER, engId, {
    method: "dns_txt", host, token: issued.token, verified: true, detail: "txt match",
  });
  assert.equal(rec.ok, true, JSON.stringify(rec));
  return issued;
}
function authorizeAndScan(db, eng) {
  agree(db, eng.id);
  for (const host of eng.scope.hosts) proveHost(db, eng.id, host);
  assert.equal(store.transitionEngagement(db, OWNER, eng.id, "authorized").ok, true);
  assert.equal(store.transitionEngagement(db, OWNER, eng.id, "scanning").ok, true);
  return store.getEngagement(db, OWNER, eng.id).engagement;
}

describe("1 OAuth consent screen + registered client binding", () => {
  async function boot(t) {
    const app = express();
    app.use(express.json());
    const authMW = (req, _res, next) => { req.user = { id: "user-1" }; next(); };
    mountMcpServer({ app, runMacro: async () => ({ ok: true }), ctxFor: () => ({}), authMW });
    const server = app.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    return `http://127.0.0.1:${server.address().port}`;
  }
  const CH = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"; // RFC7636 example challenge shape
  const qs = (over = {}) => new URLSearchParams({
    response_type: "code", client_id: "client-a", redirect_uri: "https://app.example/cb",
    code_challenge: CH, code_challenge_method: "S256", scope: "concord:read", state: "xyz", ...over,
  }).toString();

  it("GET shows a consent screen and issues no code; POST needs the CSRF consent token", async (t) => {
    const base = await boot(t);
    const get = await fetch(`${base}/mcp/authorize?${qs()}`, { redirect: "manual" });
    assert.equal(get.status, 200, "GET must not redirect with a code");
    const html = await get.text();
    assert.match(html, /client-a/);
    assert.match(html, /concord:read/);
    assert.ok(!/[?&]code=/.test(html), "no code on the consent screen");
    const m = html.match(/name="consent_token" value="([^"]+)"/);
    assert.ok(m, "consent form carries a CSRF token");

    const fields = Object.fromEntries(new URLSearchParams(qs()));
    const noCsrf = await fetch(`${base}/mcp/authorize`, {
      method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...fields, decision: "approve" }).toString(),
    });
    assert.equal(noCsrf.status, 403, "POST without consent token refused");
    assert.ok(!(noCsrf.headers.get("location") || "").includes("code="));

    const ok = await fetch(`${base}/mcp/authorize`, {
      method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...fields, decision: "approve", consent_token: m[1] }).toString(),
    });
    assert.equal(ok.status, 302, await ok.clone().text().catch(() => ""));
    const loc = new URL(ok.headers.get("location"));
    assert.equal(loc.origin + loc.pathname, "https://app.example/cb");
    assert.ok(loc.searchParams.get("code"), "code issued only after consent POST");
    assert.equal(loc.searchParams.get("state"), "xyz");

    // Consent token is single-use.
    const replay = await fetch(`${base}/mcp/authorize`, {
      method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...fields, decision: "approve", consent_token: m[1] }).toString(),
    });
    assert.equal(replay.status, 403, "consent token replay refused");
  });

  it("unregistered client, unregistered redirect, and out-of-allowlist scope are refused", async (t) => {
    const base = await boot(t);
    for (const over of [
      { client_id: "attacker" },
      { client_id: "" },
      { redirect_uri: "https://evil.example/cb" },
      { scope: "concord:write" }, // client-a is read-only in the registry
    ]) {
      const res = await fetch(`${base}/mcp/authorize?${qs(over)}`, { redirect: "manual" });
      assert.equal(res.status, 400, JSON.stringify(over));
      assert.ok(!(res.headers.get("location") || "").includes("code="));
    }
  });
});

describe("2+3 session scope rebind, anon tools/list gate, initialize rate", () => {
  async function boot(t, runMacro = async () => ({ ok: true })) {
    const app = express();
    app.use(express.json());
    mountMcpServer({ app, runMacro, ctxFor: () => ({}) });
    const server = app.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    return `http://127.0.0.1:${server.address().port}`;
  }
  const tokenFor = (sub, scope) => jwt.sign({ sub, scope }, process.env.MCP_TOKEN_SECRET, { audience: "concord:mcp" });
  const rpc = (base, headers, body) => fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify(body),
  });
  const initBody = {
    jsonrpc: "2.0", id: 1, method: "initialize",
    params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "pin", version: "1" } },
  };

  it("scopes are rebound from the token presented on each request", async (t) => {
    let macroCalls = 0;
    const base = await boot(t, async () => { macroCalls += 1; return { ok: true }; });
    const write = tokenFor("user-a", "concord:read concord:write");
    const read = tokenFor("user-a", "concord:read");
    const init = await rpc(base, { authorization: `Bearer ${write}` }, initBody);
    assert.equal(init.status, 200);
    const sid = init.headers.get("mcp-session-id");
    await rpc(base, { "mcp-session-id": sid, authorization: `Bearer ${write}` },
      { jsonrpc: "2.0", method: "notifications/initialized" });
    const call = { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "concord.dtu.create", arguments: { title: "x" } } };
    const downgraded = await rpc(base, { "mcp-session-id": sid, authorization: `Bearer ${read}` }, call);
    const text = await downgraded.text();
    assert.match(text, /insufficient_scope/, `read token must not inherit session write scope: ${text}`);
    assert.equal(macroCalls, 0, "write macro never ran under the read token");
    const upgraded = await rpc(base, { "mcp-session-id": sid, authorization: `Bearer ${write}` }, { ...call, id: 3 });
    assert.equal(upgraded.status, 200);
    assert.equal(macroCalls, 1, "write token on the same session works again");
  });

  it("anonymous tools/list is gated on streamable /mcp and /api/mcp", async (t) => {
    const base = await boot(t);
    const init = await rpc(base, {}, initBody);
    assert.equal(init.status, 200);
    const sid = init.headers.get("mcp-session-id");
    await rpc(base, { "mcp-session-id": sid }, { jsonrpc: "2.0", method: "notifications/initialized" });
    const list = await rpc(base, { "mcp-session-id": sid }, { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    assert.equal(list.status, 401, "anon tools/list refused");

    const app = express();
    app.use(express.json());
    createMCPRouter({ LENS_ACTIONS: new Map([["example.read", () => ({ ok: true })]]), makeCtx: () => ({}) }).register(app);
    const server = app.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/mcp`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    assert.equal(res.status, 401, "anon /api/mcp tools/list refused");
  });

  it("initialize is rate-limited per IP", async (t) => {
    process.env.CONCORD_MCP_INIT_RATE = "2";
    try {
      const base = await boot(t);
      assert.equal((await rpc(base, {}, initBody)).status, 200);
      assert.equal((await rpc(base, {}, initBody)).status, 200);
      assert.equal((await rpc(base, {}, initBody)).status, 429, "third initialize in the window is capped");
    } finally { delete process.env.CONCORD_MCP_INIT_RATE; }
  });
});

describe("4+5 proof scope-check before fetch; per-host engagement-bound tokens", () => {
  it("proof_verify never fetches an out-of-scope host", async (t) => {
    let hits = 0;
    const srv = http.createServer((_req, res) => { hits += 1; res.end("concord-guardian-verify=whatever\n"); });
    await once(srv.listen(0, "127.0.0.1"), "listening");
    t.after(() => srv.close());
    const db = freshDb();
    const eng = makeEngagement(db, ["app.client.example"]);
    const macros = new Map();
    registerGuardianMacros((d, n, fn) => macros.set(`${d}.${n}`, fn));
    const ctx = { db, actor: { userId: OWNER, role: "owner" } };
    const res = await macros.get("guardian.proof_verify")(ctx, {
      engagementId: eng.id, method: "http_token", scheme: "http",
      host: `127.0.0.1:${srv.address().port}`, token: "whatever",
    });
    assert.equal(res.ok, false);
    assert.equal(hits, 0, "out-of-scope proof host was never fetched");
  });

  it("every scoped host needs its own proof; tokens are hashed, expiring, engagement-bound, single-use", () => {
    const db = freshDb();
    const eng = makeEngagement(db, ["a.client.example", "b.client.example"]);
    agree(db, eng.id);
    proveHost(db, eng.id, "a.client.example");
    const early = store.transitionEngagement(db, OWNER, eng.id, "authorized");
    assert.equal(early.ok, false, "one host's proof does not authorize the other host");

    // Unissued / wrong-engagement / wrong-host tokens are refused.
    assert.equal(typeof store.issueProof, "function");
    const issuedB = store.issueProof(db, OWNER, eng.id, { host: "b.client.example" });
    assert.equal(issuedB.ok, true);
    const other = makeEngagement(db, ["b.client.example"]);
    assert.equal(store.recordProof(db, OWNER, other.id, {
      method: "dns_txt", host: "b.client.example", token: issuedB.token, verified: true,
    }).ok, false, "token bound to its engagement");
    assert.equal(store.recordProof(db, OWNER, eng.id, {
      method: "dns_txt", host: "a.client.example", token: issuedB.token, verified: true,
    }).ok, false, "token bound to its host");
    assert.equal(store.recordProof(db, OWNER, eng.id, {
      method: "dns_txt", host: "b.client.example", token: "never-issued-token", verified: true,
    }).ok, false, "unissued token refused");
    // Stored state holds only the hash, never the token.
    const row = db.prepare("SELECT proof_json FROM guardian_engagements WHERE id = ?").get(eng.id);
    assert.ok(!row.proof_json.includes(issuedB.token), "raw proof token never stored");
    assert.match(row.proof_json, /tokenSha256/);
    // Expired token refused.
    const proof = JSON.parse(row.proof_json);
    const pending = proof.pending?.["b.client.example"];
    assert.ok(pending?.expiresAt, "pending proof carries expiry");
    pending.expiresAt = Date.now() - 1000;
    db.prepare("UPDATE guardian_engagements SET proof_json = ? WHERE id = ?").run(JSON.stringify(proof), eng.id);
    assert.equal(store.recordProof(db, OWNER, eng.id, {
      method: "dns_txt", host: "b.client.example", token: issuedB.token, verified: true,
    }).ok, false, "expired token refused");
    // Fresh token works once; replay after consumption fails.
    const fresh = store.issueProof(db, OWNER, eng.id, { host: "b.client.example" });
    assert.equal(store.recordProof(db, OWNER, eng.id, {
      method: "dns_txt", host: "b.client.example", token: fresh.token, verified: true,
    }).ok, true);
    assert.equal(store.recordProof(db, OWNER, eng.id, {
      method: "dns_txt", host: "b.client.example", token: fresh.token, verified: true,
    }).ok, false, "consumed token cannot be replayed");
    assert.equal(store.transitionEngagement(db, OWNER, eng.id, "authorized").ok, true);
  });
});

describe("6 closed is terminal; mutations are state-gated", () => {
  it("no mutation lands on a closed engagement, and early-state mutations are refused", () => {
    const db = freshDb();
    const eng = makeEngagement(db);
    // Findings before scanning are refused.
    assert.equal(store.addFinding(db, OWNER, eng.id, {
      title: "early", severity: "low", category: "other", repro: "r", evidence: { s: 1 },
    }).ok, false, "addFinding in scoped state refused");
    const scanning = authorizeAndScan(db, eng);
    const f = store.addFinding(db, OWNER, eng.id, {
      title: "real", severity: "high", category: "xss", repro: "r", evidence: { s: 200 },
    }).finding;
    assert.equal(store.transitionEngagement(db, OWNER, eng.id, "verifying").ok, true);
    assert.equal(store.generateReport(db, OWNER, eng.id, { format: "md" }).ok, true);
    assert.equal(store.transitionEngagement(db, OWNER, eng.id, "reported").ok, true);
    assert.equal(store.transitionEngagement(db, OWNER, eng.id, "closed").ok, true);
    assert.equal(scanning.state, "scanning");
    for (const [label, res] of [
      ["agreement", store.recordAgreement(db, OWNER, eng.id, {
        signedBy: "S", signedAt: new Date().toISOString(), documentSha256: "b".repeat(64),
      })],
      ["proof issue", typeof store.issueProof === "function"
        ? store.issueProof(db, OWNER, eng.id, { host: "app.client.example" }) : { ok: true }],
      ["stop switch", store.setStopSwitch(db, OWNER, eng.id, true)],
      ["finding add", store.addFinding(db, OWNER, eng.id, { title: "late", severity: "low", category: "other" })],
      ["finding verify", store.verifyFinding(db, OWNER, f.id, { method: "manual_repro" })],
      ["finding status", store.setFindingStatus(db, OWNER, f.id, "refuted", { note: "n" })],
      ["file add", store.addFile(db, OWNER, eng.id, { name: "x.txt", content: "x" })],
      ["report", store.generateReport(db, OWNER, eng.id, { format: "md" })],
    ]) assert.equal(res.ok, false, `${label} on closed engagement must be refused`);
  });
});

describe("7 stop/window DB recheck per hop + streamed body cap", () => {
  it("reloads the engagement before every redirect hop", async () => {
    _resetGuardianRateForTest();
    const db = freshDb();
    const eng = makeEngagement(db, ["127.0.0.1:9"]);
    const row = authorizeAndScan(db, eng);
    let fetches = 0;
    const fetchImpl = async () => {
      fetches += 1;
      // Operator hits the stop switch while hop 1 is in flight.
      store.setStopSwitch(db, OWNER, eng.id, true);
      return {
        status: 302, headers: new Headers({ location: "/next" }),
        body: null, arrayBuffer: async () => new ArrayBuffer(0), text: async () => "",
      };
    };
    const res = await fetchGuarded(row, "http://127.0.0.1:9/start", {
      fetchImpl,
      reloadEngagement: () => store.getEngagement(db, OWNER, eng.id).engagement,
    });
    assert.equal(res.ok, false);
    assert.equal(fetches, 1, "second hop never fetched after stop switch");
  });

  it("streams the body with a hard cap instead of buffering it whole", async () => {
    _resetGuardianRateForTest();
    const db = freshDb();
    const eng = makeEngagement(db, ["127.0.0.1:9"]);
    const row = authorizeAndScan(db, eng);
    let pulls = 0; let cancelled = false; let buffered = false;
    const chunk = new Uint8Array(64 * 1024).fill(97);
    const fetchImpl = async () => ({
      status: 200, headers: new Headers(),
      body: {
        getReader: () => ({
          read: async () => { pulls += 1; return pulls > 1000 ? { done: true } : { done: false, value: chunk }; },
          cancel: async () => { cancelled = true; },
        }),
      },
      arrayBuffer: async () => { buffered = true; return new ArrayBuffer(64 * 1024 * 1000); },
      text: async () => { buffered = true; return "x".repeat(64 * 1024 * 1000); },
    });
    const res = await fetchGuarded(row, "http://127.0.0.1:9/big", { fetchImpl, maxBodyBytes: 128 * 1024 });
    assert.equal(res.ok, true);
    assert.equal(res.truncated, true);
    assert.ok(Buffer.byteLength(res.body) <= 128 * 1024);
    assert.equal(buffered, false, "body must be streamed, not arrayBuffer()'d whole");
    assert.equal(cancelled, true, "reader cancelled once the cap is hit");
    assert.ok(pulls <= 4, `stopped pulling after cap (pulls=${pulls})`);
  });
});

describe("8 audit chain anchored head + transactional append", () => {
  it("tail truncation is detected against the anchored head/count", () => {
    const db = freshDb();
    const eng = makeEngagement(db);
    agree(db, eng.id);
    const v1 = store.verifyAuditChain(db, OWNER, eng.id);
    assert.equal(v1.ok, true, JSON.stringify(v1));
    assert.ok(v1.headHash && v1.headHash !== "genesis");
    // Attacker drops triggers and deletes the newest entry: the remaining
    // chain is internally consistent, so only an anchored head catches it.
    db.exec("DROP TRIGGER guardian_audit_no_delete");
    db.prepare(`DELETE FROM guardian_audit_log WHERE id = (
      SELECT id FROM guardian_audit_log WHERE engagement_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1)`).run(eng.id);
    const v2 = store.verifyAuditChain(db, OWNER, eng.id);
    assert.equal(v2.ok, false, "truncated tail must break verification");
    assert.equal(v2.reason, "chain_broken");
  });
});

describe("9 verified requires evidence", () => {
  it("repro without evidence cannot verify; repro + hashed evidence can", () => {
    const db = freshDb();
    const eng = makeEngagement(db);
    authorizeAndScan(db, eng);
    const noEvidence = store.addFinding(db, OWNER, eng.id, {
      title: "no evidence", severity: "medium", category: "xss", repro: "steps here",
    }).finding;
    const refused = store.verifyFinding(db, OWNER, noEvidence.id, { method: "manual_repro" });
    assert.equal(refused.ok, false, "evidence is required to verify");
    assert.match(refused.reason, /evidence/);
    const withEvidence = store.addFinding(db, OWNER, eng.id, {
      title: "with evidence", severity: "medium", category: "xss",
      repro: "steps here", evidence: { status: 200, snippet: "<svg" },
    }).finding;
    assert.equal(store.verifyFinding(db, OWNER, withEvidence.id, { method: "manual_repro" }).ok, true);
  });
});

describe("10 reports disclose excluded counts", () => {
  it("HTML/MD/JSON state how many findings were excluded and why", () => {
    const db = freshDb();
    const eng = makeEngagement(db);
    authorizeAndScan(db, eng);
    const good = store.addFinding(db, OWNER, eng.id, {
      title: "Verified issue", severity: "high", category: "xss",
      repro: "r", evidence: { s: 200 },
    }).finding;
    store.addFinding(db, OWNER, eng.id, { title: "Lead one", severity: "low", category: "other", repro: "maybe" });
    store.addFinding(db, OWNER, eng.id, { title: "Lead two", severity: "low", category: "other", repro: "maybe" });
    const refuted = store.addFinding(db, OWNER, eng.id, {
      title: "Refuted one", severity: "low", category: "other", repro: "nope", evidence: { s: 404 },
    }).finding;
    store.setFindingStatus(db, OWNER, refuted.id, "refuted", { note: "not reproducible" });
    assert.equal(store.transitionEngagement(db, OWNER, eng.id, "verifying").ok, true);
    assert.equal(store.verifyFinding(db, OWNER, good.id, { method: "manual_repro" }).ok, true);

    const json = JSON.parse(store.generateReport(db, OWNER, eng.id, { format: "json" }).report.content);
    assert.equal(json.summary.excluded.total, 3);
    assert.equal(json.summary.excluded.byStatus.unverified, 2);
    assert.equal(json.summary.excluded.byStatus.refuted, 1);
    for (const format of ["md", "html"]) {
      const content = store.generateReport(db, OWNER, eng.id, { format }).report.content;
      assert.match(content, /[Ee]xcluded[^<]*3/, `${format} discloses excluded total`);
      assert.match(content, /2 unverified/, `${format} discloses unverified count`);
      assert.ok(!content.includes("Lead one"), `${format} still hides excluded detail`);
    }
  });
});
