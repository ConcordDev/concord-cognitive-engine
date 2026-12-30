/**
 * MCP solver tools + signed result downloads.
 *
 * Pins: solver tools require auth and refuse operator keys; large
 * results are stored in SQL (surviving a database reopen, not held in
 * memory) and served only through a signed, expiring URL; tampered,
 * expired, revoked, and owner-mismatched links are indistinguishable
 * 404s; the receipt binds the payload digest and is honestly unsigned
 * when no signing key is configured; caps and the no-secret state
 * fail honestly instead of faking a URL.
 *
 * Run: node --test server/tests/mcp-phase2-downloads.test.js
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import Database from "better-sqlite3";
import express from "express";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  buildMcpServer, listExposedTools, mcpCallGuard, bridgeActorForMcp,
  summarizeLargeToolResult,
} from "../lib/mcp-server-host.js";
import { makeActorActionCap } from "../lib/agent-guardrails.js";
import {
  storeMcpResultDownload, verifyMcpDownload, fetchMcpDownload,
  revokeMcpDownload, sweepExpiredMcpDownloads, MCP_DOWNLOAD_MAX_BYTES,
} from "../lib/mcp-result-downloads.js";
import { verifyAttestation, resetSigningKeyCache } from "../lib/receipts/attest.js";
import createMcpDownloadRouter from "../routes/mcp-downloads.js";
import { up as migrationUp, down as migrationDown } from "../migrations/596_mcp_result_downloads.js";
import { CONKAY_IR_MINI_EXAMPLE } from "../lib/conkay/compiler/soften-ir.js";

const SECRET = "test-download-secret-at-least-32-chars-long";
const savedEnv = {};
const ENV_KEYS = [
  "CONCORD_MCP_DOWNLOAD_SECRET", "CONCORD_MCP_DOWNLOAD_MAX_PER_OWNER",
  "CONCORD_MCP_DOWNLOAD_TTL_HOURS", "CONCORD_RECEIPT_SIGNING_KEY",
  "CONCORD_RECEIPT_SIGNING_KEY_PATH", "PUBLIC_BASE_URL",
];

before(() => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  process.env.CONCORD_MCP_DOWNLOAD_SECRET = SECRET;
  process.env.PUBLIC_BASE_URL = "https://example.test";
  delete process.env.CONCORD_RECEIPT_SIGNING_KEY;
  delete process.env.CONCORD_RECEIPT_SIGNING_KEY_PATH;
  resetSigningKeyCache();
});
after(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] == null) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  resetSigningKeyCache();
});

function memDb() { return new Database(":memory:"); }
function parseDownloadUrl(url) {
  const u = new URL(url);
  return { id: u.pathname.split("/").pop(), exp: u.searchParams.get("exp"), sig: u.searchParams.get("sig") };
}
const sha256 = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");

describe("solver tools on the public MCP surface", () => {
  it("are exposed, authenticated, and described within bounds", () => {
    for (const name of ["concord.solver.list", "concord.solver.solve"]) {
      const tool = listExposedTools().find((t) => t.name === name);
      assert.ok(tool, name);
      assert.equal(tool.requiresAuth, true);
      assert.ok(tool.description.length <= 200, tool.description);
    }
  });

  it("guard refuses anonymous and operator-key callers", () => {
    const cap = makeActorActionCap({ perActorPerMin: 100 });
    for (const name of ["concord.solver.list", "concord.solver.solve"]) {
      const tool = { name, requiresAuth: true };
      const anon = mcpCallGuard(tool, { sessionId: "s-anon" }, cap);
      assert.equal(anon.allow, false);
      assert.match(anon.error, /authentication_required/);
      const ops = mcpCallGuard(tool, { authInfo: { actor: { userId: "op1", via: "ops_key" } } }, cap);
      assert.equal(ops.allow, false);
      assert.match(ops.error, /operator_scope_only/);
      const user = mcpCallGuard(tool, { authInfo: { actor: { userId: "u1", scopes: ["concord:read"] } } }, cap);
      assert.equal(user.allow, true);
    }
  });

  it("public concord scopes translate to bridge conkay scopes; others do not", () => {
    const read = bridgeActorForMcp({ userId: "u1", scopes: ["concord:read"] });
    assert.ok(read.scopes.includes("mcp:conkay:read"));
    assert.ok(read.scopes.includes("mcp:conkay:compute"));
    const other = bridgeActorForMcp({ userId: "u2", scopes: ["something:else"] });
    assert.deepEqual(other.scopes, ["something:else"]);
    const unscoped = { userId: "u3" };
    assert.equal(bridgeActorForMcp(unscoped), unscoped);
  });

  it("end to end: anon refused, authed list downloads, solve dry-run answers", async (t) => {
    const db = memDb();
    const server = buildMcpServer({
      runMacro: async () => ({ ok: false, error: "runMacro must not serve bridge tools" }),
      ctxFor: () => ({ db, state: null }),
    });
    const client = new Client({ name: "phase2-test", version: "1" });
    const [left, right] = InMemoryTransport.createLinkedPair();
    t.after(async () => { await client.close(); await server.close(); db.close(); });
    await server.connect(right);
    await client.connect(left);

    const anon = await client.callTool({ name: "concord.solver.list", arguments: {} });
    assert.equal(anon.isError, true);
    assert.match(anon.content[0].text, /authentication_required/);

    const send = left.send.bind(left);
    left.send = (message, options) => send(message, {
      ...options,
      authInfo: { actor: { userId: "solver-user", scopes: ["concord:read"] } },
    });

    const listed = await client.callTool({ name: "concord.solver.list", arguments: {} });
    assert.equal(listed.isError, false, listed.content[0].text.slice(0, 400));
    const summary = JSON.parse(listed.content[0].text);
    assert.equal(summary.ok, true);
    assert.equal(summary.truncated, true);
    assert.ok(summary.download?.url?.startsWith("https://example.test/api/mcp/downloads/mdl_"), summary.download?.url);
    assert.ok(summary.receipt, "receipt rides the summary");

    const { id, exp, sig } = parseDownloadUrl(summary.download.url);
    const fetched = fetchMcpDownload(db, { id, exp, sig, expectedOwnerId: "solver-user" });
    assert.equal(fetched.ok, true);
    const payload = JSON.parse(fetched.payloadJson);
    assert.equal(payload.ok, true);
    assert.ok(payload.total > 0 && Array.isArray(payload.solvers));
    assert.equal(summary.download.sha256, sha256(fetched.payloadJson));
    assert.equal(summary.receipt.payloadSha256, summary.download.sha256);

    const solved = await client.callTool({
      name: "concord.solver.solve",
      arguments: { solver_id: payload.solvers[0].id, ir: CONKAY_IR_MINI_EXAMPLE, dry_run: true },
    });
    assert.equal(solved.isError, false, solved.content[0].text.slice(0, 400));
    const solveOut = JSON.parse(solved.content[0].text);
    assert.equal(solveOut.ok, true);
    assert.equal(solveOut.dry_run, true);
  });
});

describe("download store", () => {
  it("persists in SQL across a database reopen (no in-memory state)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-downloads-"));
    const file = path.join(dir, "downloads.db");
    try {
      const payload = JSON.stringify({ ok: true, blob: "x".repeat(20000) });
      let db = new Database(file);
      const stored = storeMcpResultDownload(db, { ownerId: "owner-1", tool: "concord.solver.list", payload });
      assert.equal(stored.ok, true);
      db.close();

      db = new Database(file);
      const { id, exp, sig } = parseDownloadUrl(stored.url);
      const fetched = fetchMcpDownload(db, { id, exp, sig });
      assert.equal(fetched.ok, true);
      assert.equal(fetched.payloadJson, payload);
      const row = db.prepare("SELECT download_count FROM mcp_result_downloads WHERE id = ?").get(id);
      assert.equal(row.download_count, 1);
      db.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("tamper, expiry, revocation, and owner mismatch are one not_found", () => {
    const db = memDb();
    const now = Date.now();
    const stored = storeMcpResultDownload(db, {
      ownerId: "owner-1", tool: "t", payload: JSON.stringify({ ok: true }), now,
    });
    assert.equal(stored.ok, true);
    const { id, exp, sig } = parseDownloadUrl(stored.url);
    assert.equal(verifyMcpDownload(db, { id, exp, sig, now }).ok, true);

    const tamperedSig = sig.slice(0, -1) + (sig.endsWith("A") ? "B" : "A");
    for (const attempt of [
      { id, exp, sig: tamperedSig, now },
      { id, exp: Number(exp) + 1000, sig, now },
      { id, exp, sig, now: Number(exp) + 1 },
      { id, exp, sig, now, expectedOwnerId: "someone-else" },
      { id: "mdl_" + "0".repeat(32), exp, sig, now },
      { id: "not-an-id", exp, sig, now },
    ]) {
      assert.deepEqual(verifyMcpDownload(db, attempt), { ok: false, error: "not_found" });
    }

    assert.deepEqual(revokeMcpDownload(db, { id, ownerId: "someone-else" }), { ok: false, error: "not_found" });
    assert.equal(revokeMcpDownload(db, { id, ownerId: "owner-1" }).ok, true);
    assert.deepEqual(verifyMcpDownload(db, { id, exp, sig, now }), { ok: false, error: "not_found" });
    db.close();
  });

  it("expiry sweep deletes expired rows", () => {
    const db = memDb();
    const past = Date.now() - 2 * 60 * 60 * 1000;
    const stored = storeMcpResultDownload(db, {
      ownerId: "owner-1", tool: "t", payload: "{}", now: past, ttlMs: 60 * 60 * 1000,
    });
    assert.equal(stored.ok, true);
    assert.equal(sweepExpiredMcpDownloads(db, Date.now()), 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM mcp_result_downloads").get().n, 0);
    db.close();
  });

  it("caps: payload size and per-owner active count; no db is an honest error", () => {
    const db = memDb();
    const big = storeMcpResultDownload(db, {
      ownerId: "owner-1", tool: "t", payload: "x".repeat(MCP_DOWNLOAD_MAX_BYTES + 1),
    });
    assert.deepEqual(big, { ok: false, error: "payload_too_large" });

    process.env.CONCORD_MCP_DOWNLOAD_MAX_PER_OWNER = "2";
    try {
      assert.equal(storeMcpResultDownload(db, { ownerId: "owner-1", tool: "t", payload: "{}" }).ok, true);
      assert.equal(storeMcpResultDownload(db, { ownerId: "owner-1", tool: "t", payload: "{}" }).ok, true);
      assert.deepEqual(
        storeMcpResultDownload(db, { ownerId: "owner-1", tool: "t", payload: "{}" }),
        { ok: false, error: "owner_cap_reached" },
      );
      assert.equal(storeMcpResultDownload(db, { ownerId: "owner-2", tool: "t", payload: "{}" }).ok, true);
    } finally {
      delete process.env.CONCORD_MCP_DOWNLOAD_MAX_PER_OWNER;
    }

    assert.deepEqual(
      storeMcpResultDownload(null, { ownerId: "owner-1", tool: "t", payload: "{}" }),
      { ok: false, error: "no_database" },
    );
    db.close();
  });

  it("no secret (or a short one) stores nothing and fakes no URL", () => {
    const db = memDb();
    for (const value of [undefined, "too-short"]) {
      if (value == null) delete process.env.CONCORD_MCP_DOWNLOAD_SECRET;
      else process.env.CONCORD_MCP_DOWNLOAD_SECRET = value;
      assert.deepEqual(
        storeMcpResultDownload(db, { ownerId: "owner-1", tool: "t", payload: "{}" }),
        { ok: false, error: "download_not_configured" },
      );
      const summary = summarizeLargeToolResult({
        tool: { name: "concord.solver.list" },
        result: { ok: true },
        text: "x".repeat(20000),
        actor: { userId: "owner-1" },
        db,
      });
      assert.equal(summary.truncated, true);
      assert.equal(summary.download, undefined);
      assert.equal(summary.download_unavailable, "download_not_configured");
    }
    process.env.CONCORD_MCP_DOWNLOAD_SECRET = SECRET;
    const tables = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'mcp_result_downloads'",
    ).all();
    assert.equal(tables.length, 0, "nothing was stored while unconfigured");
    db.close();
  });

  it("anonymous and operator large results stay plain truncated", () => {
    const db = memDb();
    const text = "x".repeat(20000);
    for (const [tool, actor] of [
      [{ name: "concord.dtu.search" }, null],
      [{ name: "concord.ops.status", opsTool: true }, { userId: "op1", via: "ops_key" }],
    ]) {
      const summary = summarizeLargeToolResult({ tool, result: { ok: true }, text, actor, db });
      assert.equal(summary.truncated, true);
      assert.equal(summary.download, undefined);
      assert.equal(summary.download_unavailable, undefined);
    }
    db.close();
  });

  it("placeholder actors store no download, in any id spelling", () => {
    const db = memDb();
    const text = "x".repeat(20000);
    const placeholders = [
      { userId: "anon" }, { userId: "guest" }, { userId: "anonymous" },
      { userId: " ANON " }, { userId: "a\u200bnon" }, { userId: "g\u200buest" },
      { id: "anon" }, { id: "guest" }, { id: "a\u200bnon" },
      { userId: ["owner-1"] }, { userId: { id: "owner-1" } },
      { userId: "anon", id: "owner-1" }, { userId: "" }, {},
    ];
    for (const actor of placeholders) {
      const summary = summarizeLargeToolResult({
        tool: { name: "concord.solver.list" },
        result: { ok: true }, text, actor, db,
      });
      assert.equal(summary.truncated, true, JSON.stringify(actor));
      assert.equal(summary.download, undefined, JSON.stringify(actor));
      assert.equal(summary.download_unavailable, undefined, JSON.stringify(actor));
    }
    const tables = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'mcp_result_downloads'",
    ).all();
    assert.equal(tables.length, 0, "placeholder actors stored nothing");
    // Positive control: a real id-form actor still stores.
    const summary = summarizeLargeToolResult({
      tool: { name: "concord.solver.list" },
      result: { ok: true }, text, actor: { id: "owner-9" }, db,
    });
    assert.ok(summary.download?.url, "real id actor keeps the download");
    db.close();
  });
});

describe("receipt", () => {
  it("binds the payload digest; signed with a key, tamper fails verification", () => {
    const { privateKey } = crypto.generateKeyPairSync("ed25519");
    process.env.CONCORD_RECEIPT_SIGNING_KEY = privateKey.export({ format: "pem", type: "pkcs8" });
    resetSigningKeyCache();
    try {
      const db = memDb();
      const payload = JSON.stringify({ ok: true, values: [1, 2, 3] });
      const stored = storeMcpResultDownload(db, { ownerId: "owner-1", tool: "concord.solver.solve", payload });
      assert.equal(stored.ok, true);
      assert.equal(stored.signed, true);
      assert.equal(stored.receipt.schema, "concord-mcp-result/1");
      assert.equal(stored.receipt.receiptSchema, "concord-mcp-result/1");
      assert.equal(stored.receipt.payloadSha256, sha256(payload));
      assert.equal(stored.receipt.bytes, Buffer.byteLength(payload));
      assert.equal(stored.receipt.downloadId, stored.id);
      const verdict0 = verifyAttestation(stored.receipt);
      assert.equal(verdict0.valid, true);
      // receiptSchema labels it correctly: not a v1 receipt, outputs signed.
      assert.equal(verdict0.schema, "concord-mcp-result/1");
      assert.equal(verdict0.outputsSigned, true);
      assert.equal(verdict0.note, undefined);

      const tampered = { ...stored.receipt, payloadSha256: sha256("different payload") };
      const verdict = verifyAttestation(tampered);
      assert.equal(verdict.valid, false);
      assert.equal(verdict.reason, "digest_mismatch");
      db.close();
    } finally {
      delete process.env.CONCORD_RECEIPT_SIGNING_KEY;
      resetSigningKeyCache();
    }
  });

  it("without a signing key the receipt is honestly unsigned", () => {
    const db = memDb();
    const stored = storeMcpResultDownload(db, { ownerId: "owner-1", tool: "t", payload: "{}" });
    assert.equal(stored.ok, true);
    assert.equal(stored.signed, false);
    assert.equal(stored.receipt.signature.signature, null);
    assert.equal(stored.receipt.signature.reason, "no_signing_key");
    const verdict = verifyAttestation(stored.receipt);
    assert.equal(verdict.valid, false);
    assert.equal(verdict.schema, "concord-mcp-result/1");
    db.close();
  });
});

describe("download route", () => {
  it("serves the payload as a private attachment; bad links are 404", async (t) => {
    const db = memDb();
    const payload = JSON.stringify({ ok: true, blob: "y".repeat(5000) });
    const stored = storeMcpResultDownload(db, { ownerId: "owner-1", tool: "concord.solver.list", payload });
    assert.equal(stored.ok, true);
    const { id, exp, sig } = parseDownloadUrl(stored.url);

    const expired = storeMcpResultDownload(db, {
      ownerId: "owner-1", tool: "t", payload: "{}",
      now: Date.now() - 2 * 60 * 60 * 1000, ttlMs: 60 * 60 * 1000,
    });
    const expiredParts = parseDownloadUrl(expired.url);

    const app = express();
    app.use(createMcpDownloadRouter({ db }));
    const http = app.listen(0, "127.0.0.1");
    t.after(() => { http.close(); db.close(); });
    await once(http, "listening");
    const base = `http://127.0.0.1:${http.address().port}`;

    const ok = await fetch(`${base}/api/mcp/downloads/${id}?exp=${exp}&sig=${sig}`);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("cache-control"), "private, no-store");
    assert.match(ok.headers.get("content-disposition"), /attachment/);
    assert.match(ok.headers.get("content-type"), /application\/json/);
    assert.equal(await ok.text(), payload);
    assert.equal(
      db.prepare("SELECT download_count FROM mcp_result_downloads WHERE id = ?").get(id).download_count,
      1,
    );

    for (const url of [
      `${base}/api/mcp/downloads/${id}?exp=${exp}&sig=${sig.slice(0, -1)}${sig.endsWith("A") ? "B" : "A"}`,
      `${base}/api/mcp/downloads/${id}`,
      `${base}/api/mcp/downloads/${expiredParts.id}?exp=${expiredParts.exp}&sig=${expiredParts.sig}`,
      `${base}/api/mcp/downloads/mdl_${"0".repeat(32)}?exp=${exp}&sig=${sig}`,
    ]) {
      const res = await fetch(url);
      assert.equal(res.status, 404, url);
      assert.deepEqual(await res.json(), { ok: false, error: "not_found" });
    }
  });

  it("migration 596 creates and drops the table", () => {
    const db = memDb();
    migrationUp(db);
    const cols = db.prepare("PRAGMA table_info(mcp_result_downloads)").all().map((c) => c.name);
    for (const col of ["id", "owner_id", "tool", "payload_json", "payload_sha256", "bytes",
      "receipt_json", "created_at", "expires_at", "download_count", "revoked"]) {
      assert.ok(cols.includes(col), col);
    }
    migrationDown(db);
    assert.equal(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'mcp_result_downloads'").all().length,
      0,
    );
    db.close();
  });
});

describe("audit cures: store failures, revocation route, HEAD", () => {
  const bigText = "x".repeat(20000);
  const summarize = (db) => summarizeLargeToolResult({
    tool: { name: "concord.solver.list" },
    result: { ok: true },
    text: bigText,
    actor: { userId: "owner-1" },
    db,
  });

  it("dropped table: preview survives, clean code, no sqlite leak", () => {
    const db = memDb();
    const stored = storeMcpResultDownload(db, { ownerId: "owner-1", tool: "t", payload: "{}" });
    assert.equal(stored.ok, true);
    const parts = parseDownloadUrl(stored.url);
    db.exec("DROP TABLE mcp_result_downloads");

    assert.deepEqual(
      storeMcpResultDownload(db, { ownerId: "owner-1", tool: "t", payload: "{}" }),
      { ok: false, error: "download_store_failed" },
    );
    const summary = summarize(db);
    assert.equal(summary.ok, true);
    assert.equal(summary.truncated, true);
    assert.equal(summary.preview, bigText.slice(0, 2400));
    assert.equal(summary.download, undefined);
    assert.equal(summary.download_unavailable, "download_store_failed");
    assert.doesNotMatch(JSON.stringify(summary), /no such table|sqlite/i);

    assert.deepEqual(fetchMcpDownload(db, parts), { ok: false, error: "not_found" });
    assert.deepEqual(
      revokeMcpDownload(db, { id: parts.id, ownerId: "owner-1" }),
      { ok: false, error: "download_store_failed" },
    );
    db.close();
  });

  it("closed database: preview survives, clean code, no internal message", () => {
    const db = memDb();
    const stored = storeMcpResultDownload(db, { ownerId: "owner-1", tool: "t", payload: "{}" });
    assert.equal(stored.ok, true);
    const parts = parseDownloadUrl(stored.url);
    db.close();

    assert.deepEqual(
      storeMcpResultDownload(db, { ownerId: "owner-1", tool: "t", payload: "{}" }),
      { ok: false, error: "download_store_failed" },
    );
    const summary = summarize(db);
    assert.equal(summary.preview, bigText.slice(0, 2400));
    assert.equal(summary.download_unavailable, "download_store_failed");
    assert.doesNotMatch(JSON.stringify(summary), /closed|sqlite/i);
    assert.deepEqual(fetchMcpDownload(db, parts), { ok: false, error: "not_found" });

    // A database closed before any schema exists fails the same way.
    const fresh = memDb();
    fresh.close();
    assert.equal(summarize(fresh).download_unavailable, "download_store_failed");
  });

  it("DELETE revoke: owner only, anon refused, cross-owner indistinguishable", async (t) => {
    const db = memDb();
    const payload = JSON.stringify({ ok: true, blob: "z".repeat(100) });
    const stored = storeMcpResultDownload(db, { ownerId: "owner-1", tool: "t", payload });
    const second = storeMcpResultDownload(db, { ownerId: "owner-1", tool: "t", payload });
    assert.equal(stored.ok && second.ok, true);
    const parts = parseDownloadUrl(stored.url);
    const secondParts = parseDownloadUrl(second.url);

    // Factory-shaped requireAuth, as server.js injects it.
    const requireAuth = () => (req, res, next) => {
      const user = req.headers["x-test-user"];
      if (!user) return res.status(401).json({ ok: false, error: "Unauthorized" });
      req.user = { id: user };
      return next();
    };
    const app = express();
    app.use(createMcpDownloadRouter({ db, requireAuth }));
    const http = app.listen(0, "127.0.0.1");
    t.after(() => { http.close(); db.close(); });
    await once(http, "listening");
    const base = `http://127.0.0.1:${http.address().port}`;
    const del = (id, user, slash = "") => fetch(`${base}/api/mcp/downloads/${id}${slash}`, {
      method: "DELETE",
      headers: user ? { "x-test-user": user } : {},
    });
    const get = (p, slash = "") => fetch(`${base}/api/mcp/downloads/${p.id}${slash}?exp=${p.exp}&sig=${p.sig}`);

    // Anonymous cannot revoke; the link still works.
    assert.equal((await del(parts.id, null)).status, 401);
    assert.equal((await get(parts)).status, 200);

    // Cross-owner cannot revoke, and cannot tell the id exists:
    // same status and body as an unknown id.
    const cross = await del(parts.id, "someone-else");
    const unknown = await del(`mdl_${"0".repeat(32)}`, "someone-else");
    assert.equal(cross.status, 404);
    assert.equal(unknown.status, 404);
    assert.deepEqual(await cross.json(), { ok: false, error: "not_found" });
    assert.deepEqual(await unknown.json(), { ok: false, error: "not_found" });
    assert.equal((await get(parts)).status, 200);

    // Owner revokes; the signed fetch is then a plain 404.
    const revoked = await del(parts.id, "owner-1");
    assert.equal(revoked.status, 200);
    assert.equal((await revoked.json()).revoked, true);
    const after = await get(parts);
    assert.equal(after.status, 404);
    assert.deepEqual(await after.json(), { ok: false, error: "not_found" });
    // Revoking again is the same indistinguishable 404.
    assert.equal((await del(parts.id, "owner-1")).status, 404);

    // Trailing slash behaves identically on DELETE and GET.
    assert.equal((await get(secondParts, "/")).status, 200);
    assert.equal((await del(secondParts.id, "owner-1", "/")).status, 200);
    assert.equal((await get(secondParts)).status, 404);
  });

  it("DELETE without injected requireAuth still refuses anonymous", async (t) => {
    const db = memDb();
    const stored = storeMcpResultDownload(db, { ownerId: "owner-1", tool: "t", payload: "{}" });
    const { id } = parseDownloadUrl(stored.url);
    const app = express();
    app.use(createMcpDownloadRouter({ db }));
    const http = app.listen(0, "127.0.0.1");
    t.after(() => { http.close(); db.close(); });
    await once(http, "listening");
    const base = `http://127.0.0.1:${http.address().port}`;
    const res = await fetch(`${base}/api/mcp/downloads/${id}`, { method: "DELETE" });
    assert.equal(res.status, 401);
  });

  it("HEAD verifies without counting as a download", async (t) => {
    const db = memDb();
    const payload = JSON.stringify({ ok: true, blob: "h".repeat(500) });
    const stored = storeMcpResultDownload(db, { ownerId: "owner-1", tool: "t", payload });
    const { id, exp, sig } = parseDownloadUrl(stored.url);
    const app = express();
    app.use(createMcpDownloadRouter({ db }));
    const http = app.listen(0, "127.0.0.1");
    t.after(() => { http.close(); db.close(); });
    await once(http, "listening");
    const url = `http://127.0.0.1:${http.address().port}/api/mcp/downloads/${id}?exp=${exp}&sig=${sig}`;
    const count = () => db.prepare(
      "SELECT download_count FROM mcp_result_downloads WHERE id = ?",
    ).get(id).download_count;

    const head = await fetch(url, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("content-length"), String(Buffer.byteLength(payload)));
    assert.equal(await head.text(), "");
    assert.equal(count(), 0, "HEAD must not increment download_count");

    assert.equal((await fetch(url)).status, 200);
    assert.equal(count(), 1);
  });

  it("server.js exempts only signed GET/HEAD, never DELETE revoke", () => {
    const src = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
    const gate = src.split("\n").find((l) => l.includes("mcp") && l.includes("downloads") && l.includes("mdl_"));
    assert.ok(gate, "signed-download auth exemption exists");
    assert.match(gate, /GET/);
    assert.match(gate, /HEAD/);
    assert.doesNotMatch(gate, /DELETE/);
    // Bot guard mirrors the auth exemption, trailing slash included —
    // a signed fetch with "/" must not 403 as bot_access_denied.
    const botGate = src.split("\n").find((l) => l.includes("_MCP_DOWNLOAD_RE ="));
    assert.ok(botGate, "bot-guard signed-download exemption exists");
    assert.doesNotMatch(botGate, /DELETE/);
    const botRe = new RegExp(botGate.slice(botGate.indexOf("/") + 1, botGate.lastIndexOf("/")));
    const signedId = `mdl_${"a".repeat(32)}`;
    assert.equal(botRe.test(`GET /api/mcp/downloads/${signedId}`), true);
    assert.equal(botRe.test(`GET /api/mcp/downloads/${signedId}/`), true);
    assert.equal(botRe.test(`HEAD /api/mcp/downloads/${signedId}/`), true);
    assert.equal(botRe.test(`DELETE /api/mcp/downloads/${signedId}`), false);
    assert.equal(botRe.test(`DELETE /api/mcp/downloads/${signedId}/`), false);
    const writePublic = src.split("\n").find((l) => l.includes("WRITE_AUTH_PUBLIC_PATHS ="));
    assert.ok(writePublic);
    assert.doesNotMatch(writePublic, /mcp\/downloads/);
    // The mount injects normal auth for the revoke route.
    assert.match(src, /createMcpDownloadRouter\(\{[^}]*requireAuth/);
  });

  it("docs name the download secret requirement", () => {
    const doc = fs.readFileSync(new URL("../../docs/MCP_SERVER.md", import.meta.url), "utf8");
    assert.match(doc, /CONCORD_MCP_DOWNLOAD_SECRET/);
    assert.match(doc, /at least 32/);
    assert.match(doc, /DELETE \/api\/mcp\/downloads\//);
  });
});
