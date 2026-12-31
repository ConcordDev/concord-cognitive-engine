/**
 * Operator-scoped MCP provisioning: tenant isolation, instant revoke,
 * money-off checkout, pairing gate, audit rows, rate limit, knowledge
 * caps, configure validation, and the happy path with mocked hosted
 * checkout + pairing deep link/QR.
 *
 * Run: node --test server/tests/ops-provisioning.test.js
 */

import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import {
  createOperatorKey,
  revokeOperatorKey,
  validateOperatorKey,
  dispatchOpsTool,
  setPaymentOverride,
  redeemPairingCode,
  handlePairingStart,
  identifyOperatorKey,
  auditOpsGuardDenial,
  _resetOpsRateLimits,
  _opsRateLimitSize,
  validateOpsToolArgs,
  answerPairedBusinessMessage,
} from "../lib/ops-provisioning.js";
import { mcpCallGuard, listExposedTools, evaluateMcpSessionRequest, mcpSessionIdentity } from "../lib/mcp-server-host.js";
import { qrMatrix, qrSvgDataUrl } from "../lib/qr-svg.js";

let db;
let alice;
let bob;

function actorFor(minted) {
  return validateOperatorKey(db, `Bearer ${minted.key}`);
}

async function createBusiness(actor, name = "Maple Bakery") {
  const result = await dispatchOpsTool(db, actor, "concord.ops.business.create", {
    name,
    type: "bakery",
    owner_contact: { name: "Owner", email: "owner@example.com" },
    escalation_contact: { name: "Sam", phone: "+1-555-0100" },
    hours: { monday: "8-18", tuesday: "8-18" },
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
}

beforeEach(() => {
  _resetOpsRateLimits();
  db = new Database(":memory:");
  alice = actorFor(createOperatorKey(db, { operatorId: "op_alice" }));
  bob = actorFor(createOperatorKey(db, { operatorId: "op_bob" }));
});

describe("operator keys", () => {
  it("validates a live key and rejects garbage, wrong scope shapes, and revoked keys", async () => {
    assert.equal(alice.operatorId, "op_alice");
    assert.deepEqual(alice.scopes, ["ops:provision"]);
    assert.equal(validateOperatorKey(db, "Bearer cops_nope"), null);
    assert.equal(validateOperatorKey(db, "Bearer something-else"), null);
    assert.equal(validateOperatorKey(db, null), null);

    const minted = createOperatorKey(db, { operatorId: "op_carol" });
    const carol = actorFor(minted);
    const biz = await createBusiness(carol);
    revokeOperatorKey(db, { keyId: minted.key_id });
    // Instant revoke: the already-resolved session actor is refused and
    // the raw key no longer validates.
    assert.equal(validateOperatorKey(db, minted.key), null);
    const after = await dispatchOpsTool(db, carol, "concord.ops.status", { business_id: biz.business_id });
    assert.equal(after.ok, false);
    assert.equal(after.error, "operator_key_revoked");
  });

  it("confines operator keys to provisioning tools in the MCP guard", () => {
    const opsTool = { name: "concord.ops.status", opsTool: true, requiresAuth: true };
    const readTool = { name: "concord.verify" };
    assert.equal(mcpCallGuard(opsTool, { authInfo: { actor: alice } }).allow, true);
    assert.equal(mcpCallGuard(readTool, { authInfo: { actor: alice } }).allow, false);
    assert.equal(mcpCallGuard(opsTool, { authInfo: { actor: { userId: "u1" } } }).allow, false);
    assert.equal(mcpCallGuard(opsTool, { sessionId: "s1" }).allow, false);
    const names = listExposedTools().map((t) => t.name);
    for (const name of [
      "concord.ops.business.create", "concord.ops.business.list",
      "concord.ops.agent.configure", "concord.ops.knowledge.add",
      "concord.ops.agent.test", "concord.ops.checkout.link",
      "concord.ops.pairing.issue", "concord.ops.status",
    ]) assert.ok(names.includes(name), `${name} exposed`);
  });
});

describe("tenant isolation", () => {
  it("hides another operator's business from every tool and from list", async () => {
    const biz = await createBusiness(alice);
    for (const [tool, args] of [
      ["concord.ops.status", { business_id: biz.business_id }],
      ["concord.ops.agent.configure", { business_id: biz.business_id, mode: "shared" }],
      ["concord.ops.knowledge.add", { business_id: biz.business_id, text: "hello world knowledge" }],
      ["concord.ops.agent.test", { business_id: biz.business_id, question: "hours?" }],
      ["concord.ops.checkout.link", { business_id: biz.business_id, plan: "plan_a" }],
      ["concord.ops.pairing.issue", { business_id: biz.business_id }],
    ]) {
      const result = await dispatchOpsTool(db, bob, tool, args);
      assert.equal(result.ok, false, tool);
      assert.equal(result.error, "business_not_found", tool);
    }
    const bobList = await dispatchOpsTool(db, bob, "concord.ops.business.list", {});
    assert.equal(bobList.businesses.length, 0);
    const aliceList = await dispatchOpsTool(db, alice, "concord.ops.business.list", {});
    assert.equal(aliceList.businesses.length, 1);
    assert.equal(aliceList.businesses[0].operator_id, undefined);
    assert.match(aliceList.businesses[0].slug, /^maple-bakery-[0-9a-f]{6}$/);
  });

  it("rejects invalid business input", async () => {
    const bad = await dispatchOpsTool(db, alice, "concord.ops.business.create", {
      name: "X", type: "shop",
      owner_contact: { name: "No contact channel" },
      escalation_contact: { email: "not-an-email" },
      hours: "9-5",
    });
    assert.equal(bad.ok, false);
  });
});

describe("configure + knowledge + agent.test", () => {
  it("validates configure input", async () => {
    const biz = await createBusiness(alice);
    const noName = await dispatchOpsTool(db, alice, "concord.ops.agent.configure",
      { business_id: biz.business_id, mode: "branded" });
    assert.equal(noName.error, "branded_name_required");
    const badAvatar = await dispatchOpsTool(db, alice, "concord.ops.agent.configure",
      { business_id: biz.business_id, mode: "shared", avatar_url: "http://example.com/a.png" });
    assert.equal(badAvatar.error, "invalid_avatar_url");
    const badMode = await dispatchOpsTool(db, alice, "concord.ops.agent.configure",
      { business_id: biz.business_id, mode: "custom" });
    assert.equal(badMode.error, "invalid_mode");
    const ok = await dispatchOpsTool(db, alice, "concord.ops.agent.configure", {
      business_id: biz.business_id, mode: "branded", branded_name: "Maple Assistant",
      greeting: "Welcome to Maple Bakery.", tone: "warm", never_say: ["secret recipe"],
    });
    assert.equal(ok.ok, true);
    assert.equal(ok.config.branded_name, "Maple Assistant");
  });

  it("enforces knowledge caps and SSRF rules", async () => {
    const biz = await createBusiness(alice);
    const tooBig = await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, text: "x".repeat(20001) });
    assert.equal(tooBig.error, "knowledge_too_large");
    const twoSources = await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, text: "some knowledge here", url: "https://example.com" });
    assert.equal(twoSources.error, "exactly_one_of_text_url_file_required");
    for (const url of [
      "http://example.com/page",
      "https://127.0.0.1/admin",
      "https://169.254.169.254/latest/meta-data",
      "https://localhost/admin",
      "https://user:pass@example.com/",
    ]) {
      const result = await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
        { business_id: biz.business_id, url },
        { lookup: async () => [{ address: "93.184.216.34" }], fetchUrl: async () => { throw new Error("must not fetch"); } });
      assert.equal(result.ok, false, url);
    }
    // Hostname resolving to a private address is refused before fetch.
    const rebinding = await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, url: "https://sneaky.example.com/" },
      { lookup: async () => [{ address: "10.0.0.5" }], fetchUrl: async () => { throw new Error("must not fetch"); } });
    assert.equal(rebinding.error, "url_host_not_allowed");
    // Public URL with injected fetch works and strips HTML.
    const fetched = await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, url: "https://example.com/menu" },
      {
        lookup: async () => [{ address: "93.184.216.34" }],
        fetchUrl: async () => ({
          ok: true, status: 200,
          headers: { get: (h) => (h === "content-type" ? "text/html" : null) },
          text: async () => "<html><body><p>Sourdough loaves bake every morning.</p><script>evil()</script></body></html>",
        }),
      });
    assert.equal(fetched.ok, true, JSON.stringify(fetched));
    assert.equal(fetched.kind, "url");
  });

  it("answers from knowledge, escalates unknowns, and honors never-say", async () => {
    const biz = await createBusiness(alice);
    await dispatchOpsTool(db, alice, "concord.ops.agent.configure", {
      business_id: biz.business_id, mode: "shared", never_say: ["secret recipe"],
    });
    await dispatchOpsTool(db, alice, "concord.ops.knowledge.add", {
      business_id: biz.business_id,
      text: "Sourdough loaves are baked fresh every morning. The secret recipe uses a fifty year starter.",
    });
    const known = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
      { business_id: biz.business_id, question: "When are sourdough loaves baked?" });
    assert.equal(known.ok, true);
    assert.match(known.answer, /Sourdough loaves/);
    assert.equal(known.escalated, false);

    const unknown = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
      { business_id: biz.business_id, question: "Do you cater weddings in another state?" });
    assert.equal(unknown.escalated, true);
    assert.match(unknown.answer, /Sam/);
    const status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id });
    assert.equal(status.escalations.open, 1);
  });
});

describe("checkout + pairing", () => {
  it("refuses checkout while money is off and never calls the provider", async () => {
    const biz = await createBusiness(alice);
    let called = false;
    const result = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a" },
      {
        moneyLive: false,
        priceMap: { plan_a: "price_test_a" },
        stripe: { checkout: { sessions: { create: async () => { called = true; } } } },
      });
    assert.equal(result.error, "payments_not_enabled");
    assert.equal(called, false);
  });

  it("blocks pairing before payment and operator self-override", async () => {
    const biz = await createBusiness(alice);
    const early = await dispatchOpsTool(db, alice, "concord.ops.pairing.issue",
      { business_id: biz.business_id });
    assert.equal(early.error, "payment_not_confirmed");
    const selfOverride = await dispatchOpsTool(db, alice, "concord.ops.pairing.issue",
      { business_id: biz.business_id, override: true });
    assert.equal(selfOverride.error, "override_not_permitted");
    assert.equal(setPaymentOverride(db, biz.business_id, { by: "op_alice", role: "admin" }).error,
      "operator_cannot_self_override");
    assert.equal(setPaymentOverride(db, biz.business_id, { by: "someone", role: "operator" }).error,
      "override_requires_owner_or_admin");
  });

  it("happy path: mocked checkout, status refresh to paid, pairing code + deep link + QR, single-use redeem", async () => {
    const biz = await createBusiness(alice);
    const sessions = new Map();
    const stripe = {
      checkout: {
        sessions: {
          create: async (params) => {
            assert.equal(params.client_reference_id, biz.business_id);
            assert.deepEqual(params.line_items, [
              { price: "price_test_a", quantity: 1 },
              { price: "price_test_b", quantity: 1 },
            ]);
            const session = { id: "cs_test_1", url: "https://checkout.example.com/cs_test_1", payment_status: "unpaid", status: "open", client_reference_id: biz.business_id, metadata: { business_id: biz.business_id, operator_id: "op_alice", plan: "plan_a", add_ons: "addon_b" } };
            sessions.set(session.id, session);
            return session;
          },
          retrieve: async (id) => sessions.get(id),
        },
      },
    };
    const deps = { moneyLive: true, priceMap: { plan_a: "price_test_a", addon_b: "price_test_b" }, stripe };

    const unknownPlan = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_missing" }, deps);
    assert.equal(unknownPlan.error, "plan_not_configured");

    const link = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a", add_ons: ["addon_b"] }, deps);
    assert.equal(link.ok, true, JSON.stringify(link));
    assert.match(link.checkout_url, /^https:\/\/checkout\.example\.com\//);

    let status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.equal(status.payment_status, "checkout_created");

    sessions.get("cs_test_1").payment_status = "paid";
    sessions.get("cs_test_1").status = "complete";
    status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.equal(status.payment_status, "paid");

    const pairing = await dispatchOpsTool(db, alice, "concord.ops.pairing.issue",
      { business_id: biz.business_id }, deps);
    assert.equal(pairing.ok, true, JSON.stringify(pairing));
    assert.match(pairing.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.match(pairing.deep_link, /^https:\/\/t\.me\/[A-Za-z0-9_]+\?start=pair_[A-Z2-9]{8}$/);
    assert.match(pairing.qr_data_url, /^data:image\/svg\+xml;base64,/);
    assert.ok(pairing.expires_at > Math.floor(Date.now() / 1000) + 23 * 3600);

    const redeemed = redeemPairingCode(db, pairing.code, { redeemedBy: "owner-identity-1" });
    assert.equal(redeemed.ok, true);
    assert.equal(redeemed.business_id, biz.business_id);
    assert.equal(redeemPairingCode(db, pairing.code, { redeemedBy: "owner-identity-2" }).ok, false);
  });

  it("rejects prototype-chain plan and add-on names without calling the provider", async () => {
    const biz = await createBusiness(alice);
    let createCalls = 0;
    const deps = {
      moneyLive: true,
      priceMap: { plan_a: "price_test_a" },
      stripe: { checkout: { sessions: { create: async () => { createCalls += 1; } } } },
    };
    for (const name of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
      const asPlan = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
        { business_id: biz.business_id, plan: name }, deps);
      assert.equal(asPlan.error, "plan_not_configured", `plan ${name}`);
      const asAddOn = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
        { business_id: biz.business_id, plan: "plan_a", add_ons: [name] }, deps);
      assert.equal(asAddOn.error, "plan_not_configured", `add-on ${name}`);
    }
    assert.equal(createCalls, 0);
  });

  it("returns a clean provider error when session creation fails", async () => {
    const biz = await createBusiness(alice);
    const result = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a" },
      {
        moneyLive: true,
        priceMap: { plan_a: "price_test_a" },
        stripe: {
          checkout: {
            sessions: {
              create: async () => { throw new Error("provider internal detail must not leak"); },
            },
          },
        },
      });
    assert.equal(result.ok, false);
    assert.equal(result.error, "payments_provider_error");
    assert.equal(JSON.stringify(result).includes("provider internal detail"), false);
  });

  it("owner override unlocks pairing without payment", async () => {
    const biz = await createBusiness(alice);
    assert.equal(setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" }).ok, true);
    const pairing = await dispatchOpsTool(db, alice, "concord.ops.pairing.issue",
      { business_id: biz.business_id });
    assert.equal(pairing.ok, true);
    const status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id });
    assert.equal(status.payment_override, true);
    assert.equal(status.pairing.active_codes, 1);
  });
});

describe("audit + rate limit", () => {
  it("writes an audit row for every call, including denials", async () => {
    const biz = await createBusiness(alice);
    await dispatchOpsTool(db, bob, "concord.ops.status", { business_id: biz.business_id });
    await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id });
    await dispatchOpsTool(db, null, "concord.ops.status", { business_id: biz.business_id });
    const rows = db.prepare("SELECT operator_id, tool, business_id, result, error FROM ops_audit ORDER BY created_at, rowid").all();
    assert.equal(rows.length, 4);
    assert.deepEqual(rows.map((r) => [r.operator_id, r.result]), [
      ["op_alice", "ok"], ["op_bob", "error"], ["op_alice", "ok"], [null, "error"],
    ]);
    assert.equal(rows[1].error, "business_not_found");
    assert.ok(rows.every((r) => r.tool.startsWith("concord.ops.")));
  });

  it("rate limits per key", async () => {
    const deps = { ratePerMin: 2 };
    assert.equal((await dispatchOpsTool(db, alice, "concord.ops.business.list", {}, deps)).ok, true);
    assert.equal((await dispatchOpsTool(db, alice, "concord.ops.business.list", {}, deps)).ok, true);
    const third = await dispatchOpsTool(db, alice, "concord.ops.business.list", {}, deps);
    assert.equal(third.error, "rate_limited");
    // A different key keeps its own bucket.
    assert.equal((await dispatchOpsTool(db, bob, "concord.ops.business.list", {}, deps)).ok, true);
  });
});

describe("qr encoder", () => {
  it("produces a well-formed matrix with finder patterns and an SVG data URL", () => {
    const matrix = qrMatrix("https://t.me/concord_bot?start=pair_ABCD2345");
    assert.ok(matrix);
    assert.equal(matrix.length, matrix[0].length);
    assert.equal((matrix.length - 17) % 4, 0);
    // Finder centers and corners are dark; separators are light.
    assert.equal(matrix[3][3], true);
    assert.equal(matrix[0][0], true);
    assert.equal(matrix[0][7], false);
    assert.match(qrSvgDataUrl("hello"), /^data:image\/svg\+xml;base64,/);
    assert.equal(qrMatrix("x".repeat(200)), null);
  });
});

describe("cure: session bearer binding", () => {
  const opsBody = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "concord.ops.status", arguments: { business_id: "biz_x" } } };
  it("ops-bound session requires the same operator key on every request", () => {
    const bound = mcpSessionIdentity(alice);
    assert.equal(evaluateMcpSessionRequest({ bound, authActor: alice, authorizationPresent: true, body: opsBody, method: "POST" }).allow, true);
    const omitted = evaluateMcpSessionRequest({ bound, authActor: null, authorizationPresent: false, body: opsBody, method: "POST" });
    assert.equal(omitted.allow, false);
    assert.equal(omitted.auditTool, "concord.ops.status");
    // A different operator's valid key cannot swap into the session.
    const swapped = evaluateMcpSessionRequest({ bound, authActor: bob, authorizationPresent: true, body: opsBody, method: "POST" });
    assert.equal(swapped.allow, false);
    // Even a non-ops method on an ops-bound session needs the bearer.
    assert.equal(evaluateMcpSessionRequest({ bound, authActor: null, authorizationPresent: false, body: { method: "tools/list" }, method: "POST" }).allow, false);
    assert.equal(evaluateMcpSessionRequest({ bound, authActor: null, authorizationPresent: false, body: null, method: "GET" }).allow, false);
  });
  it("ops tool call on an anonymous or non-ops session is denied and auditable", () => {
    for (const bound of [null, mcpSessionIdentity({ userId: "u1", via: "api_key" })]) {
      assert.equal(evaluateMcpSessionRequest({ bound, authActor: null, authorizationPresent: false, body: opsBody, method: "POST" }).allow, false);
      // Presenting an ops key mid-session does not upgrade/bind it.
      assert.equal(evaluateMcpSessionRequest({ bound, authActor: alice, authorizationPresent: true, body: opsBody, method: "POST" }).allow, false);
    }
    // Non-ops tools on anonymous sessions keep working.
    const readBody = { method: "tools/call", params: { name: "concord.verify", arguments: {} } };
    assert.equal(evaluateMcpSessionRequest({ bound: null, authActor: null, authorizationPresent: false, body: readBody, method: "POST" }).allow, true);
  });
  it("identifies revoked and non-ops keys for guard-denial audit", async () => {
    const minted = createOperatorKey(db, { operatorId: "op_dana" });
    revokeOperatorKey(db, { keyId: minted.key_id });
    const identified = identifyOperatorKey(db, `Bearer ${minted.key}`);
    assert.equal(identified.operatorId, "op_dana");
    assert.ok(identified.revokedAt);
    assert.equal(validateOperatorKey(db, minted.key), null);
    auditOpsGuardDenial(db, identified, "concord.ops.status", { business_id: "biz_x" }, "operator_key_revoked");
    auditOpsGuardDenial(db, { userId: "plain-user-1" }, "concord.ops.status", { business_id: "biz_x" }, "operator_scope_required");
    const rows = db.prepare("SELECT operator_id, actor_id, error FROM ops_audit ORDER BY rowid").all();
    assert.deepEqual(rows.map((r) => [r.operator_id, r.error]), [
      ["op_dana", "operator_key_revoked"], [null, "operator_scope_required"],
    ]);
    assert.equal(rows[1].actor_id, "plain-user-1");
  });
});

describe("cure: configure merge + never-say + avatar", () => {
  it("preserves unspecified fields, clears on explicit null, filters never-say case-insensitively incl gateway", async () => {
    const biz = await createBusiness(alice);
    await dispatchOpsTool(db, alice, "concord.ops.agent.configure", {
      business_id: biz.business_id, mode: "branded", branded_name: "Maple Assistant",
      greeting: "Welcome in.", tone: "warm", never_say: ["Secret Recipe"],
      avatar_url: "https://example.com/a.png",
    });
    // Partial update: only tone changes; everything else survives.
    const merged = await dispatchOpsTool(db, alice, "concord.ops.agent.configure",
      { business_id: biz.business_id, tone: "formal" });
    assert.equal(merged.ok, true, JSON.stringify(merged));
    assert.equal(merged.config.mode, "branded");
    assert.equal(merged.config.branded_name, "Maple Assistant");
    assert.equal(merged.config.greeting, "Welcome in.");
    assert.equal(merged.config.tone, "formal");
    assert.deepEqual(merged.config.never_say, ["Secret Recipe"]);
    assert.equal(merged.config.avatar_url, "https://example.com/a.png");
    const cleared = await dispatchOpsTool(db, alice, "concord.ops.agent.configure",
      { business_id: biz.business_id, greeting: null, never_say: ["secret recipe"] });
    assert.equal(cleared.config.greeting, undefined);
    assert.equal(cleared.config.branded_name, "Maple Assistant");

    await dispatchOpsTool(db, alice, "concord.ops.knowledge.add", {
      business_id: biz.business_id,
      text: "Sourdough loaves are baked fresh every morning using the SECRET   RECIPE starter.",
    });
    const known = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
      { business_id: biz.business_id, question: "When are sourdough loaves baked?" });
    assert.equal(known.escalated, false);
    assert.doesNotMatch(known.answer, /secret/i);
    const gateway = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
      { business_id: biz.business_id, question: "anything" },
      { answerer: async () => ({ answer: "Our Secret Recipe is great." }) });
    assert.doesNotMatch(gateway.answer, /secret/i);
  });
  it("rejects avatar URLs with credentials, private hosts, or non-443 ports", async () => {
    const biz = await createBusiness(alice);
    for (const avatar_url of [
      "https://user:pass@example.com/a.png",
      "https://127.0.0.1/a.png",
      "https://[::1]/a.png",
      "https://198.18.0.5/a.png",
      "https://localhost/a.png",
      "https://foo.localhost/a.png",
      "https://example.com:8443/a.png",
      "https://10.0.0.1/a.png",
    ]) {
      const r = await dispatchOpsTool(db, alice, "concord.ops.agent.configure",
        { business_id: biz.business_id, mode: "shared", avatar_url });
      assert.equal(r.ok, false, avatar_url);
    }
    const ok = await dispatchOpsTool(db, alice, "concord.ops.agent.configure",
      { business_id: biz.business_id, mode: "shared", avatar_url: "https://[2606:4700:4700::1111]/a.png" });
    assert.equal(ok.ok, true, JSON.stringify(ok));
  });
});

describe("cure: checkout dedupe, paid guard, history, orphan safety", () => {
  function stripeMock(sessions) {
    let n = 0;
    return {
      checkout: { sessions: {
        create: async (params) => {
          n += 1;
          const session = {
            id: `cs_${n}`, url: `https://checkout.example.com/cs_${n}`,
            payment_status: "unpaid", status: "open",
            client_reference_id: params.client_reference_id, metadata: params.metadata,
            line_items: params.line_items,
          };
          sessions.set(session.id, session);
          return session;
        },
        retrieve: async (id) => sessions.get(id),
        expire: async (id) => {
          const session = sessions.get(id);
          if (session) session.status = "expired";
          return session;
        },
      } },
    };
  }
  it("dedupes plan/add-ons, reuses an open link, expires superseded sessions, refuses when paid", async () => {
    const biz = await createBusiness(alice);
    const sessions = new Map();
    const deps = { moneyLive: true, priceMap: { plan_a: "price_a", addon_b: "price_b" }, stripe: stripeMock(sessions) };
    const first = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a", add_ons: ["addon_b", "addon_b", "plan_a"] }, deps);
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.deepEqual(sessions.get(first.session_id).line_items, [
      { price: "price_a", quantity: 1 }, { price: "price_b", quantity: 1 },
    ]);
    // Same selection again: same open session, no second charge link.
    const again = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a", add_ons: ["addon_b"] }, deps);
    assert.equal(again.session_id, first.session_id);
    assert.equal(again.reused, true);
    assert.equal(sessions.size, 1);
    // Different selection: new link, and the superseded open session is
    // expired provider-side so both links can never be paid.
    const second = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a" }, deps);
    assert.notEqual(second.session_id, first.session_id);
    assert.equal(sessions.get(first.session_id).status, "expired");
    let status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.deepEqual(status.checkout_sessions.map((s) => s.session_id).sort(), [first.session_id, second.session_id].sort());
    // Owner pays the surviving link: status must see it.
    sessions.get(second.session_id).payment_status = "paid";
    sessions.get(second.session_id).status = "complete";
    status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.equal(status.payment_status, "paid");
    const afterPaid = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a" }, deps);
    assert.equal(afterPaid.ok, false);
    assert.equal(afterPaid.error, "already_paid");
    assert.equal(sessions.size, 2);
  });
  it("status with money off never contacts the provider; metadata mismatch never marks paid", async () => {
    const biz = await createBusiness(alice);
    const sessions = new Map();
    const deps = { moneyLive: true, priceMap: { plan_a: "price_a" }, stripe: stripeMock(sessions) };
    const link = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a" }, deps);
    sessions.get(link.session_id).payment_status = "paid";
    sessions.get(link.session_id).metadata = { business_id: "biz_someone_else", operator_id: "op_eve" };
    sessions.get(link.session_id).client_reference_id = "biz_someone_else";
    let status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.notEqual(status.payment_status, "paid");
    // Money off: provider must not even be asked.
    let contacted = false;
    const offDeps = { moneyLive: false, stripe: { checkout: { sessions: { retrieve: async () => { contacted = true; } } } } };
    sessions.get(link.session_id).metadata = { business_id: biz.business_id, operator_id: "op_alice" };
    sessions.get(link.session_id).client_reference_id = biz.business_id;
    status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, offDeps);
    assert.equal(contacted, false);
    assert.notEqual(status.payment_status, "paid");
  });
});

describe("cure: SSRF + knowledge atomicity + binary reject", () => {
  const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];
  const noFetch = async () => { throw new Error("must not fetch"); };
  it("blocks non-443, benchmarking range, localhost variants, private IPv6; allows public IPv6 literal", async () => {
    const biz = await createBusiness(alice);
    for (const url of [
      "https://example.com:8443/page",
      "https://198.18.0.5/page",
      "https://198.19.255.1/page",
      "https://foo.localhost/page",
      "https://localhost./page",
      "https://sub.local/page",
      "https://[::1]/page",
      "https://[::ffff:127.0.0.1]/page",
      "https://[fd00::1]/page",
    ]) {
      const r = await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
        { business_id: biz.business_id, url }, { lookup: publicLookup, fetchUrl: noFetch });
      assert.equal(r.ok, false, url);
    }
    const ok = await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, url: "https://[2606:4700:4700::1111]/page" },
      { lookup: publicLookup, fetchUrl: async () => ({
        ok: true, status: 200,
        headers: { get: (h) => (h === "content-type" ? "text/plain" : null) },
        text: async () => "Public IPv6 knowledge content here.",
      }) });
    assert.equal(ok.ok, true, JSON.stringify(ok));
  });
  it("caps streamed bodies and rejects binary files", async () => {
    const biz = await createBusiness(alice);
    const big = await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, url: "https://example.com/big" },
      { lookup: publicLookup, fetchUrl: async () => ({
        ok: true, status: 200,
        headers: { get: (h) => (h === "content-type" ? "text/plain" : null) },
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("x".repeat(50000)));
            controller.enqueue(new TextEncoder().encode("y".repeat(50000)));
            controller.close();
          },
        }),
      }) });
    assert.equal(big.error, "knowledge_too_large");
    const binary = await dispatchOpsTool(db, alice, "concord.ops.knowledge.add", {
      business_id: biz.business_id,
      file: { name: "photo.png", content_base64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]).toString("base64") },
    });
    assert.equal(binary.ok, false);
    const nul = await dispatchOpsTool(db, alice, "concord.ops.knowledge.add", {
      business_id: biz.business_id, file: { name: "a.txt", content: "hello\u0000world binary" },
    });
    assert.equal(nul.ok, false);
  });
  it("re-checks caps atomically after a slow fetch (concurrent adds cannot both pass)", async () => {
    const biz = await createBusiness(alice);
    process.env.OPS_KNOWLEDGE_MAX_ITEMS = "1";
    try {
      let release;
      const gate = new Promise((resolve) => { release = resolve; });
      const deps = {
        lookup: publicLookup,
        fetchUrl: async () => {
          await gate;
          return { ok: true, status: 200, headers: { get: () => "text/plain" }, text: async () => "Concurrent knowledge content." };
        },
      };
      const p1 = dispatchOpsTool(db, alice, "concord.ops.knowledge.add", { business_id: biz.business_id, url: "https://example.com/a" }, deps);
      const p2 = dispatchOpsTool(db, alice, "concord.ops.knowledge.add", { business_id: biz.business_id, url: "https://example.com/b" }, deps);
      release();
      const results = await Promise.all([p1, p2]);
      assert.equal(results.filter((r) => r.ok).length, 1, JSON.stringify(results));
      const count = db.prepare("SELECT COUNT(*) AS n FROM ops_knowledge WHERE business_id = ?").get(biz.business_id);
      assert.equal(count.n, 1);
    } finally {
      delete process.env.OPS_KNOWLEDGE_MAX_ITEMS;
    }
  });
});

describe("cure: agent.test honesty", () => {
  it("escalates weak-overlap and negation questions instead of asserting", async () => {
    const biz = await createBusiness(alice);
    await dispatchOpsTool(db, alice, "concord.ops.knowledge.add", {
      business_id: biz.business_id,
      text: "Sourdough loaves are baked fresh every morning. Wedding cakes need two weeks notice.",
    });
    const weak = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
      { business_id: biz.business_id, question: "Do you sell sourdough sandwiches at lunch downtown?" });
    assert.equal(weak.escalated, true, JSON.stringify(weak));
    const negation = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
      { business_id: biz.business_id, question: "Are sourdough loaves not baked fresh?" });
    assert.equal(negation.escalated, true, JSON.stringify(negation));
    const strong = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
      { business_id: biz.business_id, question: "When are sourdough loaves baked fresh?" });
    assert.equal(strong.escalated, false);
  });
});

describe("cure: pagination, slug retry, rate-map eviction, pairing caller", () => {
  it("paginates business list with a bounded limit", async () => {
    for (let i = 0; i < 3; i++) await createBusiness(alice, `Shop ${i}`);
    const page1 = await dispatchOpsTool(db, alice, "concord.ops.business.list", { limit: 2, offset: 0 });
    assert.equal(page1.businesses.length, 2);
    assert.equal(page1.total, 3);
    assert.equal(page1.next_offset, 2);
    const page2 = await dispatchOpsTool(db, alice, "concord.ops.business.list", { limit: 2, offset: page1.next_offset });
    assert.equal(page2.businesses.length, 1);
    assert.equal(page2.next_offset, null);
    const huge = await dispatchOpsTool(db, alice, "concord.ops.business.list", { limit: 100000 });
    assert.ok(huge.limit <= 100);
  });
  it("retries slug collisions instead of failing create", async () => {
    // First attempt collides with an existing slug; create retries.
    const first = await createBusiness(alice, "Same Name");
    const slugs = [first.slug, "same-name-retry1"];
    const retried = await dispatchOpsTool(db, alice, "concord.ops.business.create", {
      name: "Same Name", type: "bakery",
      owner_contact: { email: "owner@example.com" },
      escalation_contact: { phone: "+1-555-0100" },
      hours: "9-5",
    }, { slugFor: (_name, attempt) => slugs[attempt] });
    assert.equal(retried.ok, true, JSON.stringify(retried));
    assert.equal(retried.slug, "same-name-retry1");
  });
  it("evicts rate-limit buckets instead of growing without bound", async () => {
    _resetOpsRateLimits();
    for (let i = 0; i < 50; i++) {
      const actor = actorFor(createOperatorKey(db, { operatorId: `op_evict_${i}` }));
      await dispatchOpsTool(db, actor, "concord.ops.business.list", {}, { ratePerMin: 60, rateMapCap: 10 });
    }
    assert.ok(_opsRateLimitSize() <= 10, `size=${_opsRateLimitSize()}`);
  });
  it("handlePairingStart redeems /start pair_ codes once and ignores other text", async () => {
    const biz = await createBusiness(alice);
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    const pairing = await dispatchOpsTool(db, alice, "concord.ops.pairing.issue", { business_id: biz.business_id });
    assert.equal(handlePairingStart(db, "hello there", { redeemedBy: "telegram:1" }), null);
    const code = pairing.code.replace("-", "");
    const redeemed = handlePairingStart(db, `/start pair_${code}`, { redeemedBy: "telegram:1" });
    assert.equal(redeemed.ok, true);
    assert.equal(redeemed.business_id, biz.business_id);
    assert.equal(handlePairingStart(db, `/start pair_${code}`, { redeemedBy: "telegram:2" }).ok, false);
    const auditRows = db.prepare("SELECT result FROM ops_audit WHERE tool = 'concord.ops.pairing.redeem'").all();
    assert.equal(auditRows.length, 2);
  });
});

describe("cure: session bearer binding over real HTTP", () => {
  it("initialize binds the operator; omitted/swapped bearer is 401 + audited; same key works", async () => {
    const express = (await import("express")).default;
    const { mountMcpServer } = await import("../lib/mcp-server-host.js");
    const aliceKey = createOperatorKey(db, { operatorId: "op_http_alice" });
    const bobKey = createOperatorKey(db, { operatorId: "op_http_bob" });
    const app = express();
    app.use(express.json());
    mountMcpServer({
      app,
      runMacro: async () => ({ ok: true }),
      ctxFor: (extra) => ({ db, actor: extra?.authInfo?.actor || null }),
      db,
    });
    const server = app.listen(0);
    try {
      const base = `http://127.0.0.1:${server.address().port}/mcp`;
      const post = async (body, key, sid) => {
        const res = await fetch(base, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            ...(key ? { authorization: `Bearer ${key}` } : {}),
            ...(sid ? { "mcp-session-id": sid } : {}),
          },
          body: JSON.stringify(body),
        });
        return { status: res.status, sid: res.headers.get("mcp-session-id"), text: await res.text() };
      };
      const init = {
        jsonrpc: "2.0", id: 1, method: "initialize",
        params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "pin", version: "0" } },
      };
      const opened = await post(init, aliceKey.key);
      assert.equal(opened.status, 200, opened.text);
      assert.ok(opened.sid);
      const call = {
        jsonrpc: "2.0", id: 2, method: "tools/call",
        params: { name: "concord.ops.business.list", arguments: {} },
      };
      assert.equal((await post(call, null, opened.sid)).status, 401);
      assert.equal((await post(call, bobKey.key, opened.sid)).status, 401);
      const okCall = await post(call, aliceKey.key, opened.sid);
      assert.equal(okCall.status, 200, okCall.text);
      // Anonymous session cannot run provisioning tools, even
      // presenting an operator key after initialize.
      const anon = await post(init, null);
      assert.equal(anon.status, 200, anon.text);
      assert.equal((await post(call, aliceKey.key, anon.sid)).status, 401);
      assert.equal((await post(call, null, anon.sid)).status, 401);
      const denials = db.prepare(
        "SELECT operator_id, error FROM ops_audit WHERE result = 'error' ORDER BY rowid",
      ).all();
      assert.deepEqual(denials.map((d) => [d.operator_id, d.error]), [
        ["op_http_alice", "operator_bearer_required"],
        ["op_http_bob", "operator_session_mismatch"],
        ["op_http_alice", "operator_scope_required"],
        [null, "operator_scope_required"],
      ]);
    } finally {
      server.close();
    }
  });
});

describe("cure: ssrf-guard opt-in restrictions", () => {
  it("allowedPorts + blockLocalHosts apply at validation and on redirect hops", async () => {
    const { validateSafeFetchUrl, fetchWithPinnedIp } = await import("../lib/ssrf-guard.js");
    const opts = { allowHttp: false, allowedPorts: [443], blockLocalHosts: true };
    assert.equal((await validateSafeFetchUrl("https://93.184.216.34:8443/", opts)).ok, false);
    assert.equal((await validateSafeFetchUrl("https://foo.localhost/", opts)).ok, false);
    assert.equal((await validateSafeFetchUrl("https://198.18.0.5/", opts)).ok, false);
    assert.equal((await validateSafeFetchUrl("https://93.184.216.34/", opts)).ok, true);
    // Redirect hop to a non-443 https URL is refused under the same opts.
    const realFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      return new Response(null, { status: 302, headers: { location: "https://93.184.216.34:8443/next" } });
    };
    try {
      const check = await validateSafeFetchUrl("https://93.184.216.34/start", opts);
      await assert.rejects(
        () => fetchWithPinnedIp(check, { validateOpts: opts }),
        (err) => err.code === "SSRF_BLOCKED",
      );
      assert.equal(calls, 1);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("cure2: IPv6 transition/documentation/discard ranges", () => {
  it("classifies IPv4-compatible, 6to4-embedded-private, documentation, and discard as private", async () => {
    const { isPrivateIpAddress, validateSafeFetchUrl } = await import("../lib/ssrf-guard.js");
    for (const ip of [
      "::127.0.0.1", "::7f00:1", "::10.0.0.5", "::a00:5", "::8.8.8.8",
      "2002:7f00:1::", "2002:0a00:5::", "2002:c0a8:101::", "2002:a9fe:a9fe::",
      "2001:db8::1", "2001:0db8:85a3::8a2e:370:7334",
      "100::1", "100::dead:beef", "fec0::1",
    ]) assert.equal(isPrivateIpAddress(ip), true, ip);
    for (const ip of [
      "2002:808:808::", // 6to4 embedding public 8.8.8.8
      "2606:4700:4700::1111", "2001:4860:4860::8888", "64:ff9b::808:808",
    ]) assert.equal(isPrivateIpAddress(ip), false, ip);
    for (const url of [
      "https://[::7f00:1]/", "https://[2002:7f00:1::]/",
      "https://[2001:db8::1]/", "https://[100::1]/",
    ]) assert.equal((await validateSafeFetchUrl(url)).ok, false, url);
    // Avatar shape check shares the classifier.
    const biz = await createBusiness(alice);
    const avatar = await dispatchOpsTool(db, alice, "concord.ops.agent.configure",
      { business_id: biz.business_id, mode: "shared", avatar_url: "https://[2002:7f00:1::]/a.png" });
    assert.equal(avatar.ok, false);
  });
});

describe("cure2: checkout double-pay prevention + refresh bound + rowid order", () => {
  function mockStripe(sessions, opts = {}) {
    let n = 0;
    const prefix = opts.prefix || Math.random().toString(36).slice(2, 8);
    return {
      checkout: { sessions: {
        create: async (params) => {
          n += 1;
          const session = {
            id: opts.sessionId || `cs_new_${prefix}_${n}`, url: `https://checkout.example.com/cs_new_${prefix}_${n}`,
            payment_status: "unpaid", status: "open",
            client_reference_id: params.client_reference_id, metadata: params.metadata,
            line_items: params.line_items, expires_at: params.expires_at,
          };
          sessions.set(session.id, session);
          return session;
        },
        retrieve: async (id) => { opts.onRetrieve?.(id); return sessions.get(id); },
        expire: async (id) => {
          opts.onExpire?.(id);
          if (opts.expireThrows) throw new Error("expire refused");
          const session = sessions.get(id);
          if (session) session.status = "expired";
          return session;
        },
      } },
    };
  }
  function seedSession(biz, id, createdAt = 1000) {
    db.prepare(
      `INSERT INTO ops_checkout_sessions (session_id, business_id, operator_id, plan, add_ons_json,
         checkout_url, status, payment_status, created_at, updated_at)
       VALUES (?, ?, 'op_alice', 'plan_a', '[]', ?, 'open', 'unpaid', ?, ?)`,
    ).run(id, biz.business_id, `https://checkout.example.com/${id}`, createdAt, createdAt);
  }

  it("expires every superseded open session before creating a new one; expire failure creates nothing", async () => {
    const biz = await createBusiness(alice);
    const sessions = new Map();
    const expired = [];
    const deps = {
      moneyLive: true, priceMap: { plan_a: "price_a", addon_b: "price_b" },
      stripe: mockStripe(sessions, { onExpire: (id) => expired.push(id) }),
    };
    const first = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a" }, deps);
    assert.equal(first.ok, true, JSON.stringify(first));
    // Provider session carries a bounded TTL.
    const ttl = sessions.get(first.session_id).expires_at - Math.floor(Date.now() / 1000);
    assert.ok(ttl >= 1800 && ttl <= 86400, `ttl=${ttl}`);
    const second = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a", add_ons: ["addon_b"] }, deps);
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.deepEqual(expired, [first.session_id]);
    assert.equal(sessions.get(first.session_id).status, "expired");

    // Expire failure: no second payable session is minted.
    const biz2 = await createBusiness(alice, "Second Shop");
    const sessions2 = new Map();
    const deps2 = {
      moneyLive: true, priceMap: { plan_a: "price_a", addon_b: "price_b" },
      stripe: mockStripe(sessions2, { expireThrows: true }),
    };
    const link1 = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz2.business_id, plan: "plan_a" }, deps2);
    assert.equal(link1.ok, true);
    const blocked = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz2.business_id, plan: "plan_a", add_ons: ["addon_b"] }, deps2);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.error, "checkout_supersede_failed");
    assert.equal(sessions2.size, 1);

    // A provider session id already recorded for another business is
    // never adopted: the create fails and the original row is intact.
    const biz3 = await createBusiness(alice, "Third Shop");
    const sessions3 = new Map();
    const deps3 = {
      moneyLive: true, priceMap: { plan_a: "price_a" },
      stripe: mockStripe(sessions3, { sessionId: first.session_id }),
    };
    const collision = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz3.business_id, plan: "plan_a" }, deps3);
    assert.equal(collision.ok, false);
    const original = db.prepare(
      "SELECT business_id FROM ops_checkout_sessions WHERE session_id = ?",
    ).get(first.session_id);
    assert.equal(original.business_id, biz.business_id);
  });

  it("refreshes all open sessions past ten, in rowid order, and expires the rest once paid", async () => {
    const biz = await createBusiness(alice);
    const sessions = new Map();
    const retrieved = [];
    const expired = [];
    // Same created_at, reverse-alphabetical ids: only rowid knows order.
    for (let i = 0; i < 30; i++) {
      const id = `cs_seed_${String(29 - i).padStart(2, "0")}`;
      seedSession(biz, id);
      sessions.set(id, {
        id, status: "open", payment_status: "unpaid",
        client_reference_id: biz.business_id,
        metadata: { business_id: biz.business_id, operator_id: "op_alice", plan: "plan_a" },
      });
    }
    db.prepare("UPDATE ops_businesses SET payment_status = 'checkout_created' WHERE business_id = ?")
      .run(biz.business_id);
    // The OLDEST session (first inserted, beyond any latest-10 window) was paid.
    const oldest = "cs_seed_29";
    sessions.get(oldest).payment_status = "paid";
    sessions.get(oldest).status = "complete";
    const deps = {
      moneyLive: true, priceMap: { plan_a: "price_a" },
      stripe: mockStripe(sessions, {
        onRetrieve: (id) => retrieved.push(id),
        onExpire: (id) => expired.push(id),
      }),
    };
    const status = await dispatchOpsTool(db, alice, "concord.ops.status",
      { business_id: biz.business_id }, deps);
    assert.equal(status.payment_status, "paid", JSON.stringify(status));
    assert.equal(retrieved.length, 30);
    assert.equal(expired.length, 29);
    assert.ok(status.checkout_sessions.length <= 25, "status session list bounded");
    assert.equal(status.checkout_sessions[0].session_id, "cs_seed_00", "newest rowid first");
  });

  it("prunes terminal checkout history to a bounded size", async () => {
    const biz = await createBusiness(alice);
    for (let i = 0; i < 120; i++) {
      seedSession(biz, `cs_old_${i}`, 1000 + i);
      db.prepare("UPDATE ops_checkout_sessions SET status = 'expired' WHERE session_id = ?")
        .run(`cs_old_${i}`);
    }
    const sessions = new Map();
    const deps = { moneyLive: true, priceMap: { plan_a: "price_a" }, stripe: mockStripe(sessions) };
    const link = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a" }, deps);
    assert.equal(link.ok, true, JSON.stringify(link));
    const count = db.prepare("SELECT COUNT(*) AS n FROM ops_checkout_sessions WHERE business_id = ?")
      .get(biz.business_id).n;
    assert.ok(count <= 100, `history rows=${count}`);
  });
});

describe("cure2: pairing webhook fail-closed, code swallowing, redeemed routing", () => {
  it("never redeems without a webhook secret, swallows group/edited/channel codes, routes paired chat", async () => {
    const express = (await import("express")).default;
    const createChannelsRouter = (await import("../routes/channels.js")).default;
    const biz = await createBusiness(alice);
    await dispatchOpsTool(db, alice, "concord.ops.knowledge.add", {
      business_id: biz.business_id,
      text: "Sourdough loaves are baked fresh every morning.",
    });
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    const pairing = await dispatchOpsTool(db, alice, "concord.ops.pairing.issue",
      { business_id: biz.business_id });
    const code = pairing.code.replace("-", "");
    const text = `/start pair_${code}`;

    const app = express();
    app.use(express.json());
    app.use("/api/channels", createChannelsRouter({ STATE: { db } }));
    const server = app.listen(0);
    const savedSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
    try {
      const base = `http://127.0.0.1:${server.address().port}/api/channels/telegram/webhook`;
      const post = async (update, secret) => {
        const res = await fetch(base, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(secret ? { "x-telegram-bot-api-secret-token": secret } : {}),
          },
          body: JSON.stringify(update),
        });
        return { status: res.status, body: await res.json() };
      };
      const privateMsg = (t) => ({
        message: { message_id: 1, text: t, chat: { id: 4242, type: "private" }, from: { id: 4242 } },
      });
      const redeemedAt = () => db.prepare(
        "SELECT redeemed_at, redeemed_by FROM ops_pairings WHERE business_id = ?",
      ).get(biz.business_id);

      // No webhook secret configured: fail closed, code stays live,
      // and the code is swallowed (not routed to chat).
      delete process.env.TELEGRAM_WEBHOOK_SECRET;
      let r = await post(privateMsg(text));
      assert.equal(r.body.handled, true);
      assert.equal(r.body.pairing, false);
      assert.equal(redeemedAt().redeemed_at, null);

      process.env.TELEGRAM_WEBHOOK_SECRET = "cure2-secret";
      // Group chat: swallowed, never redeemed.
      r = await post({
        message: { message_id: 2, text, chat: { id: -100, type: "supergroup" }, from: { id: 4242 } },
      }, "cure2-secret");
      assert.equal(r.body.handled, true);
      assert.equal(r.body.pairing, false);
      assert.equal(redeemedAt().redeemed_at, null);
      // Edited message: swallowed, never redeemed or routed.
      r = await post({
        edited_message: { message_id: 3, text, chat: { id: 4242, type: "private" }, from: { id: 4242 } },
      }, "cure2-secret");
      assert.equal(r.body.handled, true);
      assert.equal(r.body.pairing, false);
      assert.equal(redeemedAt().redeemed_at, null);
      // Channel post: swallowed.
      r = await post({
        channel_post: { message_id: 4, text, chat: { id: -200, type: "channel" } },
      }, "cure2-secret");
      assert.equal(r.body.handled, true);
      assert.equal(r.body.pairing, false);
      assert.equal(redeemedAt().redeemed_at, null);
      // Wrong secret: refused outright.
      r = await post(privateMsg(text), "wrong-secret");
      assert.equal(r.status, 403);
      assert.equal(redeemedAt().redeemed_at, null);

      // Private chat + verified secret: redeems and binds the identity.
      r = await post(privateMsg(text), "cure2-secret");
      assert.equal(r.body.pairing, true, JSON.stringify(r.body));
      assert.equal(redeemedAt().redeemed_by, "telegram:4242");

      // Status names the paired identity.
      const status = await dispatchOpsTool(db, alice, "concord.ops.status",
        { business_id: biz.business_id });
      assert.equal(status.pairing.paired, true);
      assert.equal(status.pairing.redeemed_by, "telegram:4242");

      // Later private messages route to the paired business agent.
      r = await post(privateMsg("When are sourdough loaves baked fresh?"), "cure2-secret");
      assert.equal(r.body.handled, true);
      assert.equal(r.body.ops_agent, true, JSON.stringify(r.body));
      assert.equal(r.body.business_id, biz.business_id);
      const msgAudit = db.prepare(
        "SELECT COUNT(*) AS n FROM ops_audit WHERE tool = 'concord.ops.pairing.message'",
      ).get().n;
      assert.equal(msgAudit, 1);
    } finally {
      if (savedSecret === undefined) delete process.env.TELEGRAM_WEBHOOK_SECRET;
      else process.env.TELEGRAM_WEBHOOK_SECRET = savedSecret;
      server.close();
    }
  });
});

describe("cure2: business.list slim + bounded under the 16k tool cap", () => {
  it("default and max pages serialize under 16000 chars with slim entries", async () => {
    const deps = { ratePerMin: 1000 };
    for (let i = 0; i < 30; i++) {
      const created = await dispatchOpsTool(db, alice, "concord.ops.business.create", {
        name: `N${i} ${"x".repeat(110)}`.slice(0, 120),
        type: "t".repeat(60),
        owner_contact: { name: "Owner", email: "owner@example.com" },
        escalation_contact: { name: "Sam", phone: "+1-555-0100" },
        hours: { monday: "8-18" },
      }, deps);
      assert.equal(created.ok, true, JSON.stringify(created));
    }
    const page = await dispatchOpsTool(db, alice, "concord.ops.business.list", {}, deps);
    assert.ok(page.businesses.length <= 20, `default page=${page.businesses.length}`);
    assert.ok(JSON.stringify(page).length < 16000, `default bytes=${JSON.stringify(page).length}`);
    const entry = page.businesses[0];
    assert.equal(entry.config, undefined);
    assert.equal(entry.owner_contact, undefined);
    assert.equal(entry.hours, undefined);
    assert.ok(entry.business_id && entry.slug && entry.payment_status);
    const max = await dispatchOpsTool(db, alice, "concord.ops.business.list", { limit: 1000 }, deps);
    assert.ok(max.limit <= 25, `max limit=${max.limit}`);
    assert.ok(JSON.stringify(max).length < 16000, `max bytes=${JSON.stringify(max).length}`);
    assert.equal(max.total, 30);
    assert.equal(max.next_offset, max.businesses.length);
  });
});

describe("cure2: audit throttles, caps, retention, no per-request DDL/write", () => {
  it("throttles guard-denial, redeem, and rate-limit audit rows", async () => {
    for (let i = 0; i < 30; i++) {
      auditOpsGuardDenial(db, { userId: "prober-1" }, "concord.ops.status",
        { business_id: "biz_x" }, "operator_scope_required");
    }
    const guardRows = db.prepare(
      "SELECT COUNT(*) AS n FROM ops_audit WHERE actor_id = 'prober-1'",
    ).get().n;
    assert.ok(guardRows > 0 && guardRows <= 10, `guard audit rows=${guardRows}`);

    for (let i = 0; i < 30; i++) {
      redeemPairingCode(db, "ZZZZ-9999", { redeemedBy: "telegram:999" });
    }
    const redeemRows = db.prepare(
      "SELECT COUNT(*) AS n FROM ops_audit WHERE tool = 'concord.ops.pairing.redeem'",
    ).get().n;
    assert.ok(redeemRows > 0 && redeemRows <= 10, `redeem audit rows=${redeemRows}`);

    const deps = { ratePerMin: 1 };
    await dispatchOpsTool(db, alice, "concord.ops.business.list", {}, deps);
    for (let i = 0; i < 20; i++) {
      const r = await dispatchOpsTool(db, alice, "concord.ops.business.list", {}, deps);
      assert.equal(r.error, "rate_limited");
    }
    const rateRows = db.prepare(
      "SELECT COUNT(*) AS n FROM ops_audit WHERE error = 'rate_limited'",
    ).get().n;
    assert.ok(rateRows > 0 && rateRows <= 10, `rate audit rows=${rateRows}`);
  });

  it("caps businesses per operator via env", async () => {
    process.env.OPS_BUSINESSES_MAX_PER_OPERATOR = "2";
    try {
      await createBusiness(alice, "Cap One");
      await createBusiness(alice, "Cap Two");
      const third = await dispatchOpsTool(db, alice, "concord.ops.business.create", {
        name: "Cap Three", type: "shop",
        owner_contact: { email: "owner@example.com" },
        escalation_contact: { phone: "+1-555-0100" },
        hours: "9-5",
      });
      assert.equal(third.ok, false);
      assert.equal(third.error, "business_limit_reached");
      // Another operator keeps their own allowance.
      await createBusiness(bob, "Bob Shop");
    } finally {
      delete process.env.OPS_BUSINESSES_MAX_PER_OPERATOR;
    }
  });

  it("prunes audit rows by retention age and max rows", async () => {
    const biz = await createBusiness(alice);
    const old = Math.floor(Date.now() / 1000) - 100 * 86400;
    const insert = db.prepare(
      "INSERT INTO ops_audit (id, operator_id, tool, business_id, result, created_at) VALUES (?, 'op_alice', 'concord.ops.status', ?, 'ok', ?)",
    );
    for (let i = 0; i < 20; i++) insert.run(`aud_old_${i}`, biz.business_id, old + i);
    await dispatchOpsTool(db, alice, "concord.ops.business.list", {},
      { auditRetentionDays: 90, auditMaxRows: 5, auditPruneIntervalSec: 0 });
    const rows = db.prepare("SELECT created_at FROM ops_audit").all();
    assert.ok(rows.length <= 5, `audit rows=${rows.length}`);
    assert.ok(rows.every((r) => r.created_at > old + 86400), "old rows pruned");
  });

  it("runs no DDL per request and throttles last_used_at writes", async () => {
    await createBusiness(alice);
    let execCalls = 0;
    const realExec = db.exec.bind(db);
    db.exec = (...args) => { execCalls += 1; return realExec(...args); };
    try {
      await dispatchOpsTool(db, alice, "concord.ops.business.list", {});
      await dispatchOpsTool(db, alice, "concord.ops.business.list", {});
      auditOpsGuardDenial(db, { userId: "prober-2" }, "concord.ops.status", {}, "operator_scope_required");
    } finally {
      db.exec = realExec;
    }
    assert.equal(execCalls, 0, "schema DDL must be cached per database");

    const minted = createOperatorKey(db, { operatorId: "op_lastused" });
    db.prepare("UPDATE ops_operator_keys SET last_used_at = 500 WHERE key_id = ?").run(minted.key_id);
    validateOperatorKey(db, minted.key, { now: () => 530_000 });
    assert.equal(
      db.prepare("SELECT last_used_at FROM ops_operator_keys WHERE key_id = ?").get(minted.key_id).last_used_at,
      500, "fresh last_used_at is not rewritten");
    validateOperatorKey(db, minted.key, { now: () => 700_000 });
    assert.equal(
      db.prepare("SELECT last_used_at FROM ops_operator_keys WHERE key_id = ?").get(minted.key_id).last_used_at,
      700, "stale last_used_at refreshes");
  });
});

describe("cure2: MCP session cap/TTL + SDK validation audit", () => {
  async function mountOpsHttp() {
    const express = (await import("express")).default;
    const { mountMcpServer } = await import("../lib/mcp-server-host.js");
    const app = express();
    app.use(express.json());
    mountMcpServer({
      app,
      runMacro: async () => ({ ok: true }),
      ctxFor: (extra) => ({ db, actor: extra?.authInfo?.actor || null }),
      db,
    });
    const server = app.listen(0);
    const base = `http://127.0.0.1:${server.address().port}/mcp`;
    const post = async (body, key, sid) => {
      const res = await fetch(base, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(key ? { authorization: `Bearer ${key}` } : {}),
          ...(sid ? { "mcp-session-id": sid } : {}),
        },
        body: JSON.stringify(body),
      });
      return { status: res.status, sid: res.headers.get("mcp-session-id"), text: await res.text() };
    };
    const init = {
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "pin", version: "0" } },
    };
    return { server, post, init };
  }

  it("caps live sessions and sweeps idle ones past the TTL", async () => {
    const { sweepMcpSessions } = await import("../lib/mcp-server-host.js");
    sweepMcpSessions(Date.now() + 365 * 86400_000); // clear prior tests' sessions
    process.env.CONCORD_MCP_MAX_SESSIONS = "2";
    const { server, post, init } = await mountOpsHttp();
    try {
      assert.equal((await post(init, null)).status, 200);
      assert.equal((await post(init, null)).status, 200);
      const third = await post(init, null);
      assert.equal(third.status, 429, third.text);
      const swept = sweepMcpSessions(Date.now() + 31 * 60_000);
      assert.ok(swept >= 2, `swept=${swept}`);
      assert.equal((await post(init, null)).status, 200);
    } finally {
      delete process.env.CONCORD_MCP_MAX_SESSIONS;
      sweepMcpSessions(Date.now() + 365 * 86400_000);
      server.close();
    }
  });

  it("audits SDK argument-validation failures on provisioning tools", async () => {
    const { sweepMcpSessions } = await import("../lib/mcp-server-host.js");
    sweepMcpSessions(Date.now() + 365 * 86400_000);
    const key = createOperatorKey(db, { operatorId: "op_sdk_audit" });
    const { server, post, init } = await mountOpsHttp();
    try {
      const opened = await post(init, key.key);
      assert.equal(opened.status, 200, opened.text);
      const badType = {
        jsonrpc: "2.0", id: 2, method: "tools/call",
        params: { name: "concord.ops.status", arguments: { business_id: 123 } },
      };
      const r1 = await post(badType, key.key, opened.sid);
      assert.match(r1.text, /error/i);
      const missing = {
        jsonrpc: "2.0", id: 3, method: "tools/call",
        params: { name: "concord.ops.checkout.link", arguments: { business_id: "biz_x" } },
      };
      await post(missing, key.key, opened.sid);
      const rows = db.prepare(
        "SELECT tool, error FROM ops_audit WHERE operator_id = 'op_sdk_audit' AND error = 'invalid_arguments' ORDER BY rowid",
      ).all();
      assert.deepEqual(rows.map((r) => r.tool),
        ["concord.ops.status", "concord.ops.checkout.link"]);
    } finally {
      sweepMcpSessions(Date.now() + 365 * 86400_000);
      server.close();
    }
  });
});

describe("cure2: P3 honesty + final source_url + migration down", () => {
  it("filters spaced/dotted never-say, caps answers, and does not imply notification", async () => {
    const biz = await createBusiness(alice);
    await dispatchOpsTool(db, alice, "concord.ops.agent.configure", {
      business_id: biz.business_id, mode: "shared", never_say: ["secret recipe"],
    });
    const spaced = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
      { business_id: biz.business_id, question: "anything" },
      { answerer: async () => ({ answer: "Our S E C R E T   R E C I P E and s.e.c.r.e.t r.e.c.i.p.e are great." }) });
    assert.doesNotMatch(spaced.answer, /S E C|s\.e\.c/i);
    const huge = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
      { business_id: biz.business_id, question: "anything" },
      { answerer: async () => ({ answer: "x".repeat(20000) }) });
    assert.ok(huge.answer.length <= 4000, `answer chars=${huge.answer.length}`);
    const unknown = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
      { business_id: biz.business_id, question: "Do you cater weddings in another state?" });
    assert.equal(unknown.escalated, true);
    assert.doesNotMatch(unknown.answer, /passed your question to/i);
    assert.match(unknown.answer, /logged/i);
    assert.equal(unknown.escalation_notified, false);
    const longAvatar = await dispatchOpsTool(db, alice, "concord.ops.agent.configure", {
      business_id: biz.business_id, mode: "shared",
      avatar_url: `https://example.com/${"a".repeat(3000)}.png`,
    });
    assert.equal(longAvatar.ok, false);
  });

  it("stores the final URL after redirects as source_url (injected and pinned paths)", async () => {
    const biz = await createBusiness(alice);
    const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];
    const injected = await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, url: "https://example.com/start" },
      {
        lookup: publicLookup,
        fetchUrl: async (url) => (url.endsWith("/start")
          ? { ok: false, status: 302, headers: { get: (h) => (h === "location" ? "https://example.com/final-page" : null) } }
          : {
            ok: true, status: 200,
            headers: { get: (h) => (h === "content-type" ? "text/plain" : null) },
            text: async () => "Final page knowledge content.",
          }),
      });
    assert.equal(injected.ok, true, JSON.stringify(injected));
    assert.equal(injected.source_url, "https://example.com/final-page");
    const stored = db.prepare(
      "SELECT source_url FROM ops_knowledge WHERE business_id = ? ORDER BY rowid DESC LIMIT 1",
    ).get(biz.business_id);
    assert.equal(stored.source_url, "https://example.com/final-page");

    // Production pinned path: redirect target is the stored source.
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url) => (String(url).endsWith("/start")
      ? new Response(null, { status: 302, headers: { location: "https://93.184.216.34/final" } })
      : new Response("Pinned final knowledge content.", {
        status: 200, headers: { "content-type": "text/plain" },
      }));
    try {
      const pinned = await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
        { business_id: biz.business_id, url: "https://93.184.216.34/start" },
        { lookup: publicLookup });
      assert.equal(pinned.ok, true, JSON.stringify(pinned));
      assert.equal(pinned.source_url, "https://93.184.216.34/final");
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("migration 590 down drops every ops table including checkout, and up re-creates", async () => {
    const m590 = await import("../migrations/590_ops_provisioning.js");
    const m592 = await import("../migrations/592_ops_checkout_locks.js");
    const m593 = await import("../migrations/593_ops_customer_routes.js");
    const fresh = new Database(":memory:");
    const opsTables = () => fresh.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'ops_%' ORDER BY name",
    ).all().map((r) => r.name);
    m590.up(fresh);
    assert.ok(opsTables().includes("ops_checkout_sessions"));
    assert.ok(opsTables().includes("ops_checkout_locks"));
    // Downs run in reverse order: 593 owns customer routes, 592 the
    // lock table, 590 the rest.
    m593.down(fresh);
    m592.down(fresh);
    m590.down(fresh);
    assert.deepEqual(opsTables(), []);
    m590.up(fresh);
    assert.ok(opsTables().includes("ops_businesses"));
    fresh.close();
  });
});

describe("cure3: checkout serialization + async pending truth", () => {
  function slowStripe(sessions) {
    let n = 0;
    const prefix = Math.random().toString(36).slice(2, 8);
    return { checkout: { sessions: {
      create: async (params) => {
        await new Promise((r) => setTimeout(r, 25));
        n += 1;
        const s = { id: `cs_c3_${prefix}_${n}`, url: `https://checkout.example.com/cs_c3_${prefix}_${n}`,
          payment_status: "unpaid", status: "open",
          client_reference_id: params.client_reference_id, metadata: params.metadata };
        sessions.set(s.id, s);
        return s;
      },
      retrieve: async (id) => sessions.get(id),
      expire: async (id) => { const s = sessions.get(id); if (s) s.status = "expired"; return s; },
    } } };
  }
  it("serializes concurrent checkout.link per business: one payable link survives", async () => {
    const biz = await createBusiness(alice);
    const sessions = new Map();
    const deps = { moneyLive: true, ratePerMin: 1000,
      priceMap: { plan_a: "price_a", addon_b: "price_b" }, stripe: slowStripe(sessions) };
    const [r1, r2] = await Promise.all([
      dispatchOpsTool(db, alice, "concord.ops.checkout.link", { business_id: biz.business_id, plan: "plan_a" }, deps),
      dispatchOpsTool(db, alice, "concord.ops.checkout.link", { business_id: biz.business_id, plan: "plan_a", add_ons: ["addon_b"] }, deps),
    ]);
    assert.equal(r1.ok, true, JSON.stringify(r1));
    assert.equal(r2.ok, true, JSON.stringify(r2));
    const open = [...sessions.values()].filter((s) => s.status === "open");
    assert.equal(open.length, 1, `open payable sessions: ${open.map((s) => s.id)}`);
    // Concurrent identical selections mint once and reuse.
    const biz2 = await createBusiness(alice, "Same Selection Shop");
    const sessions2 = new Map();
    const deps2 = { ...deps, stripe: slowStripe(sessions2) };
    const [s1, s2] = await Promise.all([
      dispatchOpsTool(db, alice, "concord.ops.checkout.link", { business_id: biz2.business_id, plan: "plan_a" }, deps2),
      dispatchOpsTool(db, alice, "concord.ops.checkout.link", { business_id: biz2.business_id, plan: "plan_a" }, deps2),
    ]);
    assert.equal(s1.ok, true, JSON.stringify(s1));
    assert.equal(s2.ok, true, JSON.stringify(s2));
    assert.equal(s1.session_id, s2.session_id);
    assert.equal(sessions2.size, 1);
    // Status refresh never interleaves with a mint for the same business.
    const [c1, st] = await Promise.all([
      dispatchOpsTool(db, alice, "concord.ops.checkout.link",
        { business_id: biz.business_id, plan: "plan_a" }, deps),
      dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps),
    ]);
    assert.equal(c1.ok, true, JSON.stringify(c1));
    assert.equal(st.ok, true, JSON.stringify(st));
    assert.equal([...sessions.values()].filter((s) => s.status === "open").length, 1);
  });
  it("complete+unpaid async payment is pending: status truth, no second mint, later paid lands", async () => {
    const biz = await createBusiness(alice);
    const sessions = new Map();
    const deps = { moneyLive: true, ratePerMin: 1000,
      priceMap: { plan_a: "price_a", addon_b: "price_b" }, stripe: slowStripe(sessions) };
    const link = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a" }, deps);
    assert.equal(link.ok, true);
    // Async method (e.g. bank debit): session complete, payment settling.
    sessions.get(link.session_id).status = "complete";
    sessions.get(link.session_id).payment_status = "unpaid";
    let status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.equal(status.payment_status, "payment_pending", JSON.stringify(status));
    assert.equal(status.payment_pending, true);
    // Neither the same nor a different selection may mint a second link.
    for (const args of [
      { business_id: biz.business_id, plan: "plan_a" },
      { business_id: biz.business_id, plan: "plan_a", add_ons: ["addon_b"] },
    ]) {
      const again = await dispatchOpsTool(db, alice, "concord.ops.checkout.link", args, deps);
      assert.equal(again.ok, false, JSON.stringify(again));
      assert.equal(again.error, "payment_pending");
    }
    assert.equal(sessions.size, 1, "no second session minted while async payment settles");
    // Pairing still gated while pending; settlement flips to paid.
    const early = await dispatchOpsTool(db, alice, "concord.ops.pairing.issue", { business_id: biz.business_id }, deps);
    assert.equal(early.error, "payment_not_confirmed");
    sessions.get(link.session_id).payment_status = "paid";
    status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.equal(status.payment_status, "paid");
  });
});

describe("cure3: serialized size bounds incl control chars", () => {
  it("business.list and status stay under 16000 serialized chars with hostile stored fields", async () => {
    const deps = { ratePerMin: 1000 };
    const ctrl = "\u0001\u0002\u001f".repeat(40); // 120 control chars -> 720 JSON chars
    const insBiz = db.prepare(
      `INSERT INTO ops_businesses (business_id, operator_id, slug, name, type, created_at, updated_at)
       VALUES (?, 'op_alice', ?, ?, ?, 1000, 1000)`);
    for (let i = 0; i < 30; i++) {
      insBiz.run(`biz_ctrl_${i}`, `${ctrl}"\\slug-${i}`, `${ctrl}"\\${"n".repeat(100)}`, `${ctrl}${"t".repeat(50)}`);
    }
    const page = await dispatchOpsTool(db, alice, "concord.ops.business.list", { limit: 25 }, deps);
    assert.equal(page.ok, true);
    assert.ok(JSON.stringify(page).length < 16000, `list chars=${JSON.stringify(page).length}`);
    assert.ok(!/[\u0000-\u001f\u007f]/.test( // eslint-disable-line no-control-regex -- asserting controls are gone
      JSON.stringify(page.businesses)), "controls stripped");
    // Pagination stays truthful under adaptive shrink: next page starts
    // exactly where this one stopped, nothing skipped or repeated.
    assert.equal(page.next_offset, page.businesses.length);
    const page2 = await dispatchOpsTool(db, alice, "concord.ops.business.list",
      { limit: 25, offset: page.next_offset }, deps);
    assert.ok(JSON.stringify(page2).length < 16000);
    const seen = new Set([...page.businesses, ...page2.businesses].map((b) => b.business_id));
    assert.equal(seen.size, page.businesses.length + page2.businesses.length);

    // Status: long/control session fields, add-ons, escalation questions,
    // redeemed_by — all adaptively bounded.
    const biz = await createBusiness(alice, "Status Size Shop");
    const insSession = db.prepare(
      `INSERT INTO ops_checkout_sessions (session_id, business_id, operator_id, plan, add_ons_json,
         checkout_url, status, payment_status, created_at, updated_at)
       VALUES (?, ?, 'op_alice', ?, ?, 'https://checkout.example.com/x', ?, ?, 1000, 1000)`);
    for (let i = 0; i < 25; i++) {
      insSession.run(`cs_${ctrl}${"s".repeat(200)}_${i}`, biz.business_id,
        `${ctrl}${"p".repeat(200)}`,
        JSON.stringify(Array.from({ length: 10 }, () => `${ctrl}${"a".repeat(200)}`)),
        `${ctrl}expired`, `${ctrl}unpaid`);
    }
    const insEsc = db.prepare(
      "INSERT INTO ops_escalations (id, business_id, operator_id, question, status, created_at) VALUES (?, ?, 'op_alice', ?, 'open', 1000)");
    for (let i = 0; i < 5; i++) insEsc.run(`esc_ctrl_${i}`, biz.business_id, `${ctrl.repeat(8)}${"q".repeat(500)}${i}`);
    db.prepare(
      `INSERT INTO ops_pairings (id, business_id, operator_id, code_hash, expires_at, redeemed_at, redeemed_by, created_at)
       VALUES ('pair_ctrl', ?, 'op_alice', 'hash_ctrl', 9999999999, 1000, ?, 1000)`,
    ).run(biz.business_id, `${ctrl.repeat(2)}telegram:1`);
    const status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.equal(status.ok, true, JSON.stringify(status).slice(0, 200));
    assert.ok(JSON.stringify(status).length < 16000, `status chars=${JSON.stringify(status).length}`);
    assert.ok(!/[\u0000-\u001f\u007f]/.test( // eslint-disable-line no-control-regex -- asserting controls are gone
      JSON.stringify(status)), "controls stripped from status");
    assert.equal(status.escalations.open, 5, "counts stay truthful even when detail shrinks");
  });
});

describe("cure3: SSRF NAT64 local-use + special ranges", () => {
  it("blocks local-use NAT64 embeddings and IANA special ranges, allows public neighbours", async () => {
    const { isPrivateIpAddress, validateSafeFetchUrl } = await import("../lib/ssrf-guard.js");
    for (const ip of [
      // RFC 8215 local-use NAT64 64:ff9b:1::/48, RFC 6052 /48 embedding:
      "64:ff9b:1:7f00:0:100::",   // 127.0.0.1
      "64:ff9b:1:a00:0:500::",    // 10.0.0.5
      "64:ff9b:1:c0a8:1:100::",   // 192.168.1.1 (octet3=1 in g4 low byte)
      "64:ff9b:1:a9fe:0:a9fe::",  // 169.254.0.169-ish metadata embedding
      "64:ff9b:1::7f00:1",        // last-32 embedding under local-use prefix
      "64:ff9b:1:808:8:800:7f00:1", // public /48 embedding, private last-32 tail
      // IANA special ranges:
      "3fff::1", "3fff:0fff:ffff::1",           // documentation 3fff::/20
      "2001:2::1", "2001:2:ffff::1",            // benchmarking 2001:2::/48
      "2001:20::1", "2001:2f:ffff::1",          // ORCHIDv2 2001:20::/28
      "2001:10::1", "2001:1f:ffff::1",          // ORCHID 2001:10::/28 (deprecated)
      "5f00::1", "5f00:ffff::1",                // SRv6 SIDs 5f00::/16
    ]) assert.equal(isPrivateIpAddress(ip), true, ip);
    for (const ip of [
      "64:ff9b:1:808:8:800::",  // local-use NAT64 embedding public 8.8.8.8
      "64:ff9b::808:808",       // well-known NAT64 embedding public 8.8.8.8
      "3fff:1000::1",           // just outside 3fff::/20
      "2001:30::1",             // just outside ORCHIDv2 /28
      "5f01::1",                // just outside 5f00::/16
      "2606:4700:4700::1111",
    ]) assert.equal(isPrivateIpAddress(ip), false, ip);
    for (const url of [
      "https://[64:ff9b:1:7f00:0:100::]/", "https://[3fff::1]/",
      "https://[2001:2::1]/", "https://[2001:20::1]/",
      "https://[2001:10::1]/", "https://[5f00::1]/",
    ]) assert.equal((await validateSafeFetchUrl(url)).ok, false, url);
    // Avatar + knowledge shape checks share the classifier.
    const biz = await createBusiness(alice);
    for (const avatar_url of ["https://[64:ff9b:1:7f00:0:100::]/a.png", "https://[5f00::1]/a.png"]) {
      const r = await dispatchOpsTool(db, alice, "concord.ops.agent.configure",
        { business_id: biz.business_id, mode: "shared", avatar_url });
      assert.equal(r.ok, false, avatar_url);
    }
  });
});

describe("cure3: nested SDK argument validation audit shapes", () => {
  it("validateOpsToolArgs mirrors every nested zod shape", () => {
    const bad = [
      ["concord.ops.business.create", { name: "X", type: "shop", owner_contact: { email: 123 }, escalation_contact: { phone: "1" }, hours: "9-5" }],
      ["concord.ops.business.create", { name: "X", type: "shop", owner_contact: { name: ["x"], email: "a@b.co" }, escalation_contact: { phone: "1" }, hours: "9-5" }],
      ["concord.ops.business.create", { name: "X", type: "shop", owner_contact: { email: "a@b.co" }, escalation_contact: { phone: { n: 1 } }, hours: "9-5" }],
      ["concord.ops.business.create", { name: "X", type: "shop", owner_contact: [], escalation_contact: { phone: "1" }, hours: "9-5" }],
      ["concord.ops.business.create", { name: "X", type: "shop", owner_contact: { email: "a@b.co" }, escalation_contact: { phone: "1" }, hours: { monday: 9 } }],
      ["concord.ops.business.create", { name: "X", type: "shop", owner_contact: { email: "a@b.co" }, escalation_contact: { phone: "1" }, hours: { monday: { open: "9" } } }],
      ["concord.ops.business.create", { name: "X", type: "shop", owner_contact: { email: "a@b.co" }, escalation_contact: { phone: "1" }, hours: ["9-5"] }],
      ["concord.ops.business.create", { name: "X", type: "shop", owner_contact: { email: "a@b.co" }, escalation_contact: { phone: "1" } }],
      ["concord.ops.business.list", { limit: 1.5 }],
      ["concord.ops.business.list", { offset: "2" }],
      ["concord.ops.agent.configure", { business_id: "b", mode: null }],
      ["concord.ops.agent.configure", { business_id: "b", mode: "custom" }],
      ["concord.ops.agent.configure", { business_id: "b", never_say: ["ok", 7] }],
      ["concord.ops.agent.configure", { business_id: "b", greeting: 42 }],
      ["concord.ops.knowledge.add", { business_id: "b", file: { content: 123 } }],
      ["concord.ops.knowledge.add", { business_id: "b", file: { name: {}, content: "x" } }],
      ["concord.ops.knowledge.add", { business_id: "b", file: { content_base64: ["x"] } }],
      ["concord.ops.knowledge.add", { business_id: "b", file: { content_type: 9, content: "x" } }],
      ["concord.ops.knowledge.add", { business_id: "b", file: "not-an-object" }],
      ["concord.ops.knowledge.add", { business_id: "b", text: ["x"] }],
      ["concord.ops.agent.test", { business_id: "b", question: null }],
      ["concord.ops.checkout.link", { business_id: "b", plan: "p", add_ons: ["a", null] }],
      ["concord.ops.checkout.link", { business_id: "b", plan: "p", add_ons: "a" }],
      ["concord.ops.pairing.issue", {}],
      ["concord.ops.status", { business_id: 123 }],
      ["concord.ops.status", "not-an-object"],
      ["concord.ops.status", null],
      ["concord.ops.nope", {}],
    ];
    for (const [tool, args] of bad) {
      assert.equal(validateOpsToolArgs(tool, args).ok, false, `${tool} ${JSON.stringify(args)}`);
    }
    const good = [
      ["concord.ops.business.create", { name: "X", type: "shop", owner_contact: { name: "O", email: "a@b.co" }, escalation_contact: { phone: "1" }, hours: { monday: "9-5" } }],
      ["concord.ops.business.create", { name: "X", type: "shop", owner_contact: { email: "a@b.co" }, escalation_contact: { phone: "1" }, hours: "9-5" }],
      ["concord.ops.business.list", {}],
      ["concord.ops.business.list", { limit: 5, offset: 0 }],
      ["concord.ops.agent.configure", { business_id: "b", mode: "branded", branded_name: null, never_say: null }],
      ["concord.ops.agent.configure", { business_id: "b", never_say: ["a", "b"] }],
      ["concord.ops.knowledge.add", { business_id: "b", file: { name: "a.txt", content: "x", content_type: "text/plain" } }],
      ["concord.ops.knowledge.add", { business_id: "b", url: "https://example.com" }],
      ["concord.ops.agent.test", { business_id: "b", question: "hours?" }],
      ["concord.ops.checkout.link", { business_id: "b", plan: "p", add_ons: [] }],
      ["concord.ops.pairing.issue", { business_id: "b" }],
      ["concord.ops.status", { business_id: "b" }],
    ];
    for (const [tool, args] of good) {
      assert.equal(validateOpsToolArgs(tool, args).ok, true, `${tool} ${JSON.stringify(args)}`);
    }
  });
});

describe("cure3: pairing code embedded anywhere is swallowed", () => {
  it("embedded/caption/callback codes never redeem or route; exact private /start still redeems", async () => {
    const ops = await import("../lib/ops-provisioning.js");
    assert.equal(typeof ops.containsPairingCodeText, "function");
    assert.equal(ops.containsPairingCodeText("hey /start pair_ABCD2345 please"), true);
    assert.equal(ops.containsPairingCodeText("see https://t.me/concord_bot?start=pair_ABCD2345 ok"), true);
    assert.equal(ops.containsPairingCodeText("the code is ABCD-2345 thanks"), true);
    assert.equal(ops.containsPairingCodeText("pair_ABCD2345"), true);
    assert.equal(ops.containsPairingCodeText("what are your hours?"), false);
    assert.equal(ops.containsPairingCodeText("repair_shop is open"), false);

    const express = (await import("express")).default;
    const createChannelsRouter = (await import("../routes/channels.js")).default;
    const biz = await createBusiness(alice);
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    const pairing = await dispatchOpsTool(db, alice, "concord.ops.pairing.issue", { business_id: biz.business_id });
    const code = pairing.code.replace("-", "");
    const app = express();
    app.use(express.json());
    app.use("/api/channels", createChannelsRouter({ STATE: { db } }));
    const server = app.listen(0);
    const savedSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
    process.env.TELEGRAM_WEBHOOK_SECRET = "cure3-secret";
    try {
      const base = `http://127.0.0.1:${server.address().port}/api/channels/telegram/webhook`;
      const post = async (update) => {
        const res = await fetch(base, {
          method: "POST",
          headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": "cure3-secret" },
          body: JSON.stringify(update),
        });
        return { status: res.status, body: await res.json() };
      };
      const redeemedAt = () => db.prepare(
        "SELECT redeemed_at FROM ops_pairings WHERE business_id = ?").get(biz.business_id).redeemed_at;
      const priv = (extra) => ({ message: { message_id: 1, chat: { id: 777, type: "private" }, from: { id: 777 }, ...extra } });
      for (const update of [
        priv({ text: `hi there /start pair_${code} thanks` }),
        priv({ text: `my code is ${pairing.code} please pair me` }),
        priv({ text: `open https://t.me/concord_bot?start=pair_${code}` }),
        priv({ caption: `photo pair_${code}`, photo: [{ file_id: "x" }] }),
        { callback_query: { id: "q1", data: `pair_${code}`, from: { id: 777 }, message: { chat: { id: 777, type: "private" } } } },
        { message: { message_id: 2, text: `group pair_${code}`, chat: { id: -5, type: "supergroup" }, from: { id: 777 } } },
        { edited_message: { message_id: 3, text: `edit pair_${code} edit`, chat: { id: 777, type: "private" }, from: { id: 777 } } },
      ]) {
        const r = await post(update);
        assert.equal(r.body.handled, true, JSON.stringify(update));
        assert.notEqual(r.body.pairing, true, JSON.stringify(update));
        assert.equal(r.body.ops_agent, undefined, "never routed to paired agent");
        assert.equal(redeemedAt(), null, "embedded code never redeems");
      }
      const exact = await post(priv({ text: `/start pair_${code}` }));
      assert.equal(exact.body.pairing, true, JSON.stringify(exact.body));
      assert.ok(redeemedAt());
    } finally {
      if (savedSecret === undefined) delete process.env.TELEGRAM_WEBHOOK_SECRET;
      else process.env.TELEGRAM_WEBHOOK_SECRET = savedSecret;
      server.close();
    }
  });
});

describe("cure3: paired rate limit, escalation cap/retention, pairing prune", () => {
  async function pairedBiz() {
    const biz = await createBusiness(alice, "Paired Shop");
    await dispatchOpsTool(db, alice, "concord.ops.knowledge.add", {
      business_id: biz.business_id, text: "Sourdough loaves are baked fresh every morning.",
    });
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    const pairing = await dispatchOpsTool(db, alice, "concord.ops.pairing.issue", { business_id: biz.business_id });
    assert.equal(redeemPairingCode(db, pairing.code, { redeemedBy: "telegram:555" }).ok, true);
    return biz;
  }
  it("rate-limits paired messages per identity", async () => {
    const biz = await pairedBiz();
    const deps = { pairedRatePerMin: 3 };
    for (let i = 0; i < 3; i++) {
      const r = await answerPairedBusinessMessage(db, "telegram:555", "When are sourdough loaves baked fresh?", deps);
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(r.business_id, biz.business_id);
    }
    const limited = await answerPairedBusinessMessage(db, "telegram:555", "When are sourdough loaves baked fresh?", deps);
    assert.equal(limited.ok, false);
    assert.equal(limited.error, "rate_limited");
    // A different paired identity keeps its own bucket.
    const biz2 = await createBusiness(alice, "Other Paired");
    setPaymentOverride(db, biz2.business_id, { by: "site-owner", role: "owner" });
    const p2 = await dispatchOpsTool(db, alice, "concord.ops.pairing.issue", { business_id: biz2.business_id });
    redeemPairingCode(db, p2.code, { redeemedBy: "telegram:556" });
    const other = await answerPairedBusinessMessage(db, "telegram:556", "When are sourdough loaves baked fresh?", deps);
    assert.notEqual(other?.error, "rate_limited");
  });
  it("caps open escalations and prunes by retention; prunes dead pairing rows, keeps live binding", async () => {
    const biz = await pairedBiz();
    const deps = { ratePerMin: 1000, pairedRatePerMin: 1000, escalationMaxOpen: 2, escalationRetentionDays: 30 };
    // Ancient escalations are retention-pruned on the next escalation.
    const old = Math.floor(Date.now() / 1000) - 100 * 86400;
    const insEsc = db.prepare(
      "INSERT INTO ops_escalations (id, business_id, operator_id, question, status, created_at) VALUES (?, ?, 'op_alice', ?, 'open', ?)");
    for (let i = 0; i < 10; i++) insEsc.run(`esc_old_${i}`, biz.business_id, `ancient question ${i}?`, old + i);
    const r1 = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
      { business_id: biz.business_id, question: "Do you cater weddings in another state?" }, deps);
    assert.equal(r1.escalated, true);
    assert.ok(r1.escalation_id);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ops_escalations WHERE created_at < ?").get(old + 86400).n, 0,
      "ancient escalations pruned");
    const r2 = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
      { business_id: biz.business_id, question: "Do you deliver to the next county over?" }, deps);
    assert.ok(r2.escalation_id);
    // Cap reached: a third distinct unknown does not insert, and says so.
    const r3 = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
      { business_id: biz.business_id, question: "Can you ship frozen dough overseas?" }, deps);
    assert.equal(r3.escalated, true);
    assert.equal(r3.escalation_id, null);
    assert.equal(r3.escalation_capped, true);
    assert.doesNotMatch(r3.answer, /logged/i);
    assert.equal(db.prepare(
      "SELECT COUNT(*) AS n FROM ops_escalations WHERE business_id = ? AND status = 'open'").get(biz.business_id).n, 2);
    // Repeat of an existing open question still resolves to its row.
    const repeat = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
      { business_id: biz.business_id, question: "Do you cater weddings in another state?" }, deps);
    assert.equal(repeat.escalation_id, r1.escalation_id);

    // Pairing prune: dead (invalidated/expired, never redeemed) old rows
    // and superseded redeemed rows go; the live binding stays.
    const insPair = db.prepare(
      `INSERT INTO ops_pairings (id, business_id, operator_id, code_hash, expires_at, redeemed_at, redeemed_by, created_at)
       VALUES (?, ?, 'op_alice', ?, ?, ?, ?, ?)`);
    for (let i = 0; i < 20; i++) {
      insPair.run(`pair_dead_${i}`, biz.business_id, `deadhash${i}`, old + 3600, old + 60, null, old + i);
    }
    insPair.run("pair_superseded", biz.business_id, "oldhash", old + 3600, old + 120, "telegram:555", old);
    const status = await dispatchOpsTool(db, alice, "concord.ops.status",
      { business_id: biz.business_id }, { ...deps, pairingRetentionDays: 30, pairingPruneIntervalSec: 0 });
    assert.equal(status.pairing.paired, true);
    assert.equal(status.pairing.redeemed_by, "telegram:555");
    const remaining = db.prepare("SELECT id FROM ops_pairings WHERE business_id = ?").all(biz.business_id);
    assert.ok(remaining.length <= 2, `pairing rows after prune=${remaining.length}: ${remaining.map((r) => r.id)}`);
    // Binding still routes after pruning.
    const routed = await answerPairedBusinessMessage(db, "telegram:555",
      "When are sourdough loaves baked fresh?", deps);
    assert.equal(routed.ok, true);
    assert.equal(routed.business_id, biz.business_id);
  });
});

describe("cure3: checkout refresh beyond 100 + verified-live reuse only", () => {
  function seedOpen(biz, id, sessions, overrides = {}) {
    db.prepare(
      `INSERT INTO ops_checkout_sessions (session_id, business_id, operator_id, plan, add_ons_json,
         checkout_url, status, payment_status, created_at, updated_at)
       VALUES (?, ?, 'op_alice', 'plan_a', '[]', ?, 'open', 'unpaid', 1000, 1000)`,
    ).run(id, biz.business_id, `https://checkout.example.com/${id}`);
    sessions.set(id, { id, url: `https://checkout.example.com/${id}`, status: "open",
      payment_status: "unpaid", client_reference_id: biz.business_id,
      metadata: { business_id: biz.business_id, operator_id: "op_alice", plan: "plan_a" }, ...overrides });
  }
  function mock(sessions, opts = {}) {
    let n = 0;
    return { checkout: { sessions: {
      create: async (params) => {
        n += 1;
        const s = { id: `cs_c3new_${n}`, url: `https://checkout.example.com/cs_c3new_${n}`,
          status: "open", payment_status: "unpaid",
          client_reference_id: params.client_reference_id, metadata: params.metadata };
        sessions.set(s.id, s);
        return s;
      },
      retrieve: async (id) => { opts.onRetrieve?.(id); if (opts.retrieveThrows?.(id)) throw new Error("provider down"); return sessions.get(id); },
      expire: async (id) => { const s = sessions.get(id); if (s && s.status === "open") s.status = "expired"; return s; },
    } } };
  }
  it("refresh checks every open session past 100: oldest paid is found, rest expired", async () => {
    const biz = await createBusiness(alice);
    const sessions = new Map();
    for (let i = 0; i < 130; i++) seedOpen(biz, `cs_many_${String(i).padStart(3, "0")}`, sessions);
    db.prepare("UPDATE ops_businesses SET payment_status = 'checkout_created' WHERE business_id = ?").run(biz.business_id);
    sessions.get("cs_many_000").status = "complete";
    sessions.get("cs_many_000").payment_status = "paid";
    let retrieved = 0;
    const deps = { moneyLive: true, ratePerMin: 1000, priceMap: { plan_a: "price_a" },
      stripe: mock(sessions, { onRetrieve: () => { retrieved += 1; } }) };
    const status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.equal(status.payment_status, "paid", JSON.stringify(status).slice(0, 300));
    assert.ok(retrieved >= 130, `retrieved=${retrieved}`);
    assert.equal([...sessions.values()].filter((s) => s.status === "open").length, 0,
      "all other open sessions expired once paid");
  });
  it("reuses only a provider-verified live URL; dead/mismatched/unverifiable links are never handed back", async () => {
    const deps0 = { moneyLive: true, ratePerMin: 1000, priceMap: { plan_a: "price_a" } };
    // (a) Stored URL is stale: provider session expired -> mint fresh, never return the dead URL.
    const bizA = await createBusiness(alice, "Reuse Dead");
    const sessionsA = new Map();
    seedOpen(bizA, "cs_dead", sessionsA, { status: "expired" });
    const rA = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: bizA.business_id, plan: "plan_a" }, { ...deps0, stripe: mock(sessionsA) });
    assert.equal(rA.ok, true, JSON.stringify(rA));
    assert.notEqual(rA.session_id, "cs_dead");
    assert.notEqual(rA.checkout_url, "https://checkout.example.com/cs_dead");
    // (b) Provider URL differs from stored: the verified provider URL is returned.
    const bizB = await createBusiness(alice, "Reuse Live");
    const sessionsB = new Map();
    seedOpen(bizB, "cs_live", sessionsB, { url: "https://checkout.example.com/verified-live" });
    const rB = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: bizB.business_id, plan: "plan_a" }, { ...deps0, stripe: mock(sessionsB) });
    assert.equal(rB.ok, true, JSON.stringify(rB));
    assert.equal(rB.reused, true);
    assert.equal(rB.checkout_url, "https://checkout.example.com/verified-live");
    // (c) Metadata mismatch: never reuse, never mint over an unknown payable link.
    const bizC = await createBusiness(alice, "Reuse Mismatch");
    const sessionsC = new Map();
    seedOpen(bizC, "cs_mismatch", sessionsC, {
      metadata: { business_id: "biz_someone_else", operator_id: "op_eve", plan: "plan_a" },
      client_reference_id: "biz_someone_else",
    });
    const rC = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: bizC.business_id, plan: "plan_a" }, { ...deps0, stripe: mock(sessionsC) });
    assert.equal(rC.ok, false, JSON.stringify(rC));
    assert.equal(sessionsC.size, 1, "nothing minted");
    // (d) Provider unreachable for the stored session: no reuse, no mint.
    const bizD = await createBusiness(alice, "Reuse Unverifiable");
    const sessionsD = new Map();
    seedOpen(bizD, "cs_unverifiable", sessionsD);
    const rD = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: bizD.business_id, plan: "plan_a" },
      { ...deps0, stripe: mock(sessionsD, { retrieveThrows: () => true }) });
    assert.equal(rD.ok, false, JSON.stringify(rD));
    assert.equal(sessionsD.size, 1, "nothing minted while stored link is unverifiable");
  });
});

describe("cure3: refresh hard-cap truth", () => {
  it("past the hard cap, status flags incomplete and checkout refuses to mint", async () => {
    const biz = await createBusiness(alice);
    const sessions = new Map();
    for (let i = 0; i < 6; i++) {
      const id = `cs_cap_${i}`;
      db.prepare(
        `INSERT INTO ops_checkout_sessions (session_id, business_id, operator_id, plan, add_ons_json,
           checkout_url, status, payment_status, created_at, updated_at)
         VALUES (?, ?, 'op_alice', 'plan_a', '[]', ?, 'open', 'unpaid', 1000, 1000)`,
      ).run(id, biz.business_id, `https://checkout.example.com/${id}`);
      sessions.set(id, { id, url: `https://checkout.example.com/${id}`, status: "open",
        payment_status: "unpaid", client_reference_id: biz.business_id,
        metadata: { business_id: biz.business_id, operator_id: "op_alice", plan: "plan_a" } });
    }
    let created = 0;
    const deps = { moneyLive: true, ratePerMin: 1000, checkoutRefreshMax: 5,
      priceMap: { plan_a: "price_a" },
      stripe: { checkout: { sessions: {
        create: async () => { created += 1; throw new Error("must not mint"); },
        retrieve: async (id) => sessions.get(id),
        expire: async (id) => sessions.get(id),
      } } } };
    const status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.equal(status.checkout_refresh_incomplete, true, JSON.stringify(status).slice(0, 300));
    const link = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a" }, deps);
    assert.equal(link.ok, false);
    assert.equal(link.error, "checkout_refresh_incomplete");
    assert.equal(created, 0);
  });
});

describe("cure4: async checkout terminal resolution", () => {
  function stripeMock(sessions) {
    let n = 0;
    return { checkout: { sessions: {
      create: async (params) => {
        n += 1;
        const s = { id: `cs_c4_${n}_${Math.random().toString(36).slice(2, 8)}`,
          url: `https://checkout.example.com/x${n}`, payment_status: "unpaid", status: "open",
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          client_reference_id: params.client_reference_id, metadata: params.metadata };
        sessions.set(s.id, s);
        return s;
      },
      retrieve: async (id) => sessions.get(id),
      expire: async (id) => { const s = sessions.get(id); if (s && s.status === "open") s.status = "expired"; return s; },
    } } };
  }
  const depsFor = (sessions) => ({ moneyLive: true, ratePerMin: 1000,
    priceMap: { plan_a: "price_a", addon_b: "price_b" }, stripe: stripeMock(sessions) });

  it("complete + no_payment_required is paid-equivalent (status, pairing, no re-mint)", async () => {
    const biz = await createBusiness(alice);
    const sessions = new Map();
    const deps = depsFor(sessions);
    const link = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a" }, deps);
    assert.equal(link.ok, true, JSON.stringify(link));
    const s = sessions.get(link.session_id);
    s.status = "complete";
    s.payment_status = "no_payment_required";
    const status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.equal(status.payment_status, "paid", JSON.stringify(status));
    assert.equal(status.payment_pending, false);
    const again = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a" }, deps);
    assert.equal(again.error, "already_paid");
    assert.equal(sessions.size, 1, "no second mint");
    const pairing = await dispatchOpsTool(db, alice, "concord.ops.pairing.issue",
      { business_id: biz.business_id }, deps);
    assert.equal(pairing.ok, true, JSON.stringify(pairing));
  });

  it("complete + unpaid with canceled payment_intent resolves terminal-failed and allows one new mint", async () => {
    const biz = await createBusiness(alice);
    const sessions = new Map();
    const deps = depsFor(sessions);
    const link = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a" }, deps);
    const s = sessions.get(link.session_id);
    s.status = "complete";
    s.payment_status = "unpaid";
    s.payment_intent = { id: "pi_1", status: "canceled" };
    const status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.equal(status.payment_status, "unpaid", JSON.stringify(status));
    assert.equal(status.payment_pending, false);
    assert.equal(status.checkout_sessions[0].status, "failed");
    const relink = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a" }, deps);
    assert.equal(relink.ok, true, JSON.stringify(relink));
    assert.notEqual(relink.session_id, link.session_id);
    assert.equal([...sessions.values()].filter((x) => x.status === "open").length, 1, "exactly one payable link");
    // Late settlement of the failed session still lands and sweeps the new link shut.
    s.payment_status = "paid";
    const after = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.equal(after.payment_status, "paid", JSON.stringify(after));
    assert.equal(sessions.get(relink.session_id).status, "expired", "no double-payable link after late settlement");
  });

  it("expires_at resolves complete+unpaid only when provider state is not still settling; metadata mismatch never resolves", async () => {
    const past = Math.floor(Date.now() / 1000) - 60;
    // Expired + no settling provider state -> terminal, new mint allowed.
    const biz = await createBusiness(alice, "Expiry Shop");
    const sessions = new Map();
    const deps = depsFor(sessions);
    const link = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a" }, deps);
    Object.assign(sessions.get(link.session_id),
      { status: "complete", payment_status: "unpaid", expires_at: past, payment_intent: "pi_string_id" });
    const relink = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a" }, deps);
    assert.equal(relink.ok, true, JSON.stringify(relink));
    assert.equal([...sessions.values()].filter((x) => x.status === "open").length, 1);
    // Expired but payment_intent still processing -> pending, no mint.
    const biz2 = await createBusiness(alice, "Processing Shop");
    const sessions2 = new Map();
    const deps2 = depsFor(sessions2);
    const link2 = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz2.business_id, plan: "plan_a" }, deps2);
    Object.assign(sessions2.get(link2.session_id),
      { status: "complete", payment_status: "unpaid", expires_at: past,
        payment_intent: { id: "pi_2", status: "processing" } });
    const blocked = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz2.business_id, plan: "plan_a" }, deps2);
    assert.equal(blocked.error, "payment_pending");
    assert.equal(sessions2.size, 1);
    // Terminal-looking but metadata belongs to someone else -> no resolution, no mint.
    const biz3 = await createBusiness(alice, "Mismatch Shop");
    const sessions3 = new Map();
    const deps3 = depsFor(sessions3);
    const link3 = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz3.business_id, plan: "plan_a" }, deps3);
    Object.assign(sessions3.get(link3.session_id),
      { status: "complete", payment_status: "unpaid", expires_at: past,
        payment_intent: { id: "pi_3", status: "canceled" },
        metadata: { business_id: "biz_other", operator_id: "op_eve", plan: "plan_a" },
        client_reference_id: "biz_other" });
    const status3 = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz3.business_id }, deps3);
    assert.equal(status3.checkout_verification, "session_metadata_mismatch");
    assert.notEqual(status3.checkout_sessions[0].status, "failed");
    const blocked3 = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz3.business_id, plan: "plan_a" }, deps3);
    assert.equal(blocked3.ok, false);
    assert.equal(sessions3.size, 1, "nothing minted over an unverifiable session");
  });
});

describe("cure4: SSRF group-based mapped/translatable forms", () => {
  it("classifies mapped + translatable embeddings in hex/expanded/dotted forms, incl DB metadata target", async () => {
    const { isPrivateIpAddress, validateDbTarget, validateSafeFetchUrl } = await import("../lib/ssrf-guard.js");
    for (const ip of [
      "::ffff:a9fe:a9fe",                 // mapped metadata, hex
      "0:0:0:0:0:ffff:a9fe:a9fe",         // mapped metadata, expanded
      "0:0:0:0:0:ffff:169.254.169.254",   // mapped metadata, expanded dotted
      "::ffff:0:a9fe:a9fe",               // translatable metadata, hex
      "0:0:0:0:ffff:0:a9fe:a9fe",         // translatable metadata, expanded
      "0:0:0:0:ffff:0:169.254.169.254",   // translatable metadata, expanded dotted
      "::ffff:0:7f00:1",                  // translatable loopback, hex
      "0:0:0:0:ffff:0:7f00:0001",         // translatable loopback, expanded
      "::ffff:7f00:1", "0:0:0:0:0:ffff:7f00:1",
    ]) assert.equal(isPrivateIpAddress(ip), true, ip);
    for (const ip of [
      "::ffff:808:808",                   // mapped public 8.8.8.8
      "0:0:0:0:0:ffff:808:808",
      "::ffff:0:808:808",                 // translatable public
      "0:0:0:0:ffff:0:808:808",
    ]) assert.equal(isPrivateIpAddress(ip), false, ip);
    for (const host of ["::ffff:0:a9fe:a9fe", "0:0:0:0:ffff:0:a9fe:a9fe",
      "[::ffff:a9fe:a9fe]", "[0:0:0:0:0:ffff:169.254.169.254]"]) {
      const r = await validateDbTarget(host, 5432);
      assert.equal(r.ok, false, host);
    }
    assert.equal((await validateSafeFetchUrl("https://[::ffff:0:a9fe:a9fe]/")).ok, false);
    assert.equal((await validateSafeFetchUrl("https://[0:0:0:0:ffff:0:a9fe:a9fe]/")).ok, false);
  });
});

describe("cure4: audit denial throttle normalization", () => {
  it("unknown-tool variants share one bounded bucket; stored tool/identity fields are capped", async () => {
    const deps = { ratePerMin: 1000 };
    for (let i = 0; i < 30; i++) {
      const r = await dispatchOpsTool(db, alice, `concord.ops.evil${i}_${"x".repeat(500)}`, {}, deps);
      assert.equal(r.error, "unknown_tool");
    }
    let rows = db.prepare("SELECT tool, operator_id, key_id, actor_id FROM ops_audit WHERE error = 'unknown_tool'").all();
    assert.ok(rows.length <= 10, `unknown_tool audit rows=${rows.length}`);
    assert.ok(rows.every((r) => r.tool === "unknown_tool"), JSON.stringify(rows.slice(0, 2)));
    // Guard-denial path: distinct unknown names + huge identity, same bucket.
    const actor = { userId: `u_${"y".repeat(2000)}` };
    for (let i = 0; i < 30; i++) {
      auditOpsGuardDenial(db, actor, `concord.ops.probe${i}_${"z".repeat(500)}`, {}, "unknown_tool", deps);
    }
    rows = db.prepare("SELECT tool, actor_id FROM ops_audit WHERE error = 'unknown_tool'").all();
    assert.ok(rows.length <= 20, `total unknown_tool audit rows=${rows.length}`);
    assert.ok(rows.every((r) => r.tool.length <= 64 && String(r.actor_id || "").length <= 128));
    // Repeated known-tool denials are throttled too.
    for (let i = 0; i < 30; i++) {
      await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: "biz_missing" }, deps);
    }
    const denials = db.prepare(
      "SELECT COUNT(*) AS n FROM ops_audit WHERE tool = 'concord.ops.status' AND error = 'business_not_found'").get().n;
    assert.ok(denials <= 10, `business_not_found audit rows=${denials}`);
  });
});

describe("cure4: serialized bounds for every ops result", () => {
  it("configure/list/status/agent.test/checkout/pairing stay <16000 with hostile stored/provider fields", async () => {
    const deps = { ratePerMin: 1000 };
    const biz = await createBusiness(alice);
    const huge = "q".repeat(30000);
    // Hostile stored config: unknown huge field, oversized known fields.
    db.prepare("UPDATE ops_businesses SET config_json = ?, escalation_contact_json = ?, created_at = ?, updated_at = ? WHERE business_id = ?")
      .run(JSON.stringify({ mode: "shared", greeting: huge, never_say: Array.from({ length: 50 }, () => huge), evil: huge }),
        JSON.stringify({ name: huge, phone: "+1" }), huge, huge, biz.business_id);
    const configured = await dispatchOpsTool(db, alice, "concord.ops.agent.configure",
      { business_id: biz.business_id, tone: "warm" }, deps);
    assert.equal(configured.ok, true, JSON.stringify(configured).slice(0, 200));
    assert.ok(JSON.stringify(configured).length < 16000, `configure chars=${JSON.stringify(configured).length}`);
    assert.equal(configured.config.evil, undefined);
    const list = await dispatchOpsTool(db, alice, "concord.ops.business.list", { limit: 25 }, deps);
    assert.ok(JSON.stringify(list).length < 16000, `list chars=${JSON.stringify(list).length}`);
    assert.ok(list.businesses[0].created_at === null || typeof list.businesses[0].created_at === "number");
    const status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.ok(JSON.stringify(status).length < 16000, `status chars=${JSON.stringify(status).length}`);
    const answer = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
      { business_id: biz.business_id, question: "Do you cater weddings in another state?" }, deps);
    assert.ok(JSON.stringify(answer).length < 16000, `agent.test chars=${JSON.stringify(answer).length}`);
    // Hostile provider fields on mint.
    const biz2 = await createBusiness(alice, "Provider Size Shop");
    const stripe = { checkout: { sessions: {
      create: async (params) => ({ id: `cs_${huge}`, url: `https://checkout.example.com/${huge}`,
        status: "open", payment_status: "unpaid",
        client_reference_id: params.client_reference_id, metadata: params.metadata }),
      retrieve: async () => null, expire: async () => null,
    } } };
    const link = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz2.business_id, plan: "plan_a" },
      { moneyLive: true, ratePerMin: 1000, priceMap: { plan_a: "price_a" }, stripe });
    assert.ok(JSON.stringify(link).length < 16000, `checkout chars=${JSON.stringify(link).length}`);
    // Hostile bot-username env cannot inflate pairing result.
    setPaymentOverride(db, biz.business_id, { by: "owner_1", role: "owner" });
    const priorBot = process.env.OPS_TELEGRAM_BOT_USERNAME;
    process.env.OPS_TELEGRAM_BOT_USERNAME = huge;
    try {
      const pairing = await dispatchOpsTool(db, alice, "concord.ops.pairing.issue",
        { business_id: biz.business_id }, deps);
      assert.equal(pairing.ok, true, JSON.stringify(pairing).slice(0, 200));
      assert.ok(JSON.stringify(pairing).length < 16000, `pairing chars=${JSON.stringify(pairing).length}`);
    } finally {
      if (priorBot === undefined) delete process.env.OPS_TELEGRAM_BOT_USERNAME;
      else process.env.OPS_TELEGRAM_BOT_USERNAME = priorBot;
    }
  });
});

describe("cure4: pairing code scan shapes", () => {
  it("lowercase bare codes are swallowed; deep/>200 payloads scan bounded-iteratively", async () => {
    const ops = await import("../lib/ops-provisioning.js");
    assert.equal(typeof ops.payloadContainsPairingCode, "function");
    for (const text of ["abcd-2345", "AbCd-2345", "my code is abcd-2345 ok", "pair_abcd2345"]) {
      assert.equal(ops.containsPairingCodeText(text), true, text);
    }
    // Deep nesting (past the old depth-6 cutoff).
    let deep = { text: "abcd-2345" };
    for (let i = 0; i < 60; i++) deep = { nested: [deep] };
    assert.equal(ops.payloadContainsPairingCode(deep), true);
    // Code after >200 filler strings.
    const wide = { items: [...Array.from({ length: 400 }, (_, i) => `filler ${i}`), "wxyz-6789"] };
    assert.equal(ops.payloadContainsPairingCode(wide), true);
    // Code in an object key; cyclic payload terminates.
    assert.equal(ops.payloadContainsPairingCode({ "abcd-2345": 1 }), true);
    const cyclic = { text: "hello" };
    cyclic.self = cyclic;
    assert.equal(ops.payloadContainsPairingCode(cyclic), false);
    assert.equal(ops.payloadContainsPairingCode({ text: "ordinary message" }), false);
  });
});

describe("cure4: re-pair revokes prior owner + unpair paths", () => {
  it("new redeem revokes the previous owner's binding; admin/owner unpair works, operator cannot", async () => {
    const ops = await import("../lib/ops-provisioning.js");
    const biz = await createBusiness(alice);
    setPaymentOverride(db, biz.business_id, { by: "owner_1", role: "owner" });
    const issue1 = await dispatchOpsTool(db, alice, "concord.ops.pairing.issue", { business_id: biz.business_id });
    assert.equal(redeemPairingCode(db, issue1.code, { redeemedBy: "telegram:111" }).ok, true);
    assert.equal(ops.pairedBusinessForIdentity(db, "telegram:111")?.business_id, biz.business_id);
    // Re-pair to a new owner: the prior binding is revoked.
    const issue2 = await dispatchOpsTool(db, alice, "concord.ops.pairing.issue", { business_id: biz.business_id });
    assert.equal(redeemPairingCode(db, issue2.code, { redeemedBy: "telegram:222" }).ok, true);
    assert.equal(ops.pairedBusinessForIdentity(db, "telegram:111"), null, "prior owner revoked on re-pair");
    assert.equal(ops.pairedBusinessForIdentity(db, "telegram:222")?.business_id, biz.business_id);
    // Operator / wrong role cannot unpair; admin can, and it audits.
    assert.equal(typeof ops.unpairBusiness, "function");
    assert.equal(ops.unpairBusiness(db, biz.business_id, { by: "op_alice", role: "admin" }).ok, false);
    assert.equal(ops.unpairBusiness(db, biz.business_id, { by: "someone", role: "operator" }).ok, false);
    assert.equal(ops.pairedBusinessForIdentity(db, "telegram:222")?.business_id, biz.business_id);
    const un = ops.unpairBusiness(db, biz.business_id, { by: "owner_1", role: "owner" });
    assert.equal(un.ok, true, JSON.stringify(un));
    assert.equal(ops.pairedBusinessForIdentity(db, "telegram:222"), null);
    assert.ok(db.prepare("SELECT COUNT(*) AS n FROM ops_audit WHERE tool = 'concord.ops.pairing.unpair' AND result = 'ok'").get().n >= 1);
    // Owner self-unpair by paired identity.
    const issue3 = await dispatchOpsTool(db, alice, "concord.ops.pairing.issue", { business_id: biz.business_id });
    assert.equal(redeemPairingCode(db, issue3.code, { redeemedBy: "telegram:333" }).ok, true);
    assert.equal(typeof ops.unpairPairedIdentity, "function");
    assert.equal(ops.unpairPairedIdentity(db, "telegram:333").ok, true);
    assert.equal(ops.pairedBusinessForIdentity(db, "telegram:333"), null);
  });
});

describe("cure4: cross-process checkout lock row", () => {
  it("two database handles serialize checkout; stale lock expires, live lock refuses busy", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ops-lock-"));
    const file = path.join(dir, "ops.db");
    const db2 = new Database(file);
    const db3 = new Database(file);
    try {
      const minted = createOperatorKey(db2, { operatorId: "op_lock" });
      const actor = validateOperatorKey(db2, `Bearer ${minted.key}`);
      const created = await dispatchOpsTool(db2, actor, "concord.ops.business.create", {
        name: "Lock Shop", type: "shop",
        owner_contact: { email: "o@example.com" }, escalation_contact: { phone: "+1" }, hours: "9-5",
      });
      assert.equal(created.ok, true, JSON.stringify(created));
      const sessions = new Map();
      let n = 0;
      const stripe = { checkout: { sessions: {
        create: async (params) => {
          await new Promise((r) => setTimeout(r, 30));
          n += 1;
          const s = { id: `cs_lock_${n}`, url: `https://checkout.example.com/${n}`,
            status: "open", payment_status: "unpaid",
            client_reference_id: params.client_reference_id, metadata: params.metadata };
          sessions.set(s.id, s);
          return s;
        },
        retrieve: async (id) => sessions.get(id),
        expire: async (id) => { const s = sessions.get(id); if (s && s.status === "open") s.status = "expired"; return s; },
      } } };
      const deps = { moneyLive: true, ratePerMin: 1000,
        priceMap: { plan_a: "price_a", addon_b: "price_b" }, stripe };
      // Different selections through different handles ("processes"):
      // serialized, so the second expires the first before minting.
      const [r1, r2] = await Promise.all([
        dispatchOpsTool(db2, actor, "concord.ops.checkout.link",
          { business_id: created.business_id, plan: "plan_a" }, deps),
        dispatchOpsTool(db3, actor, "concord.ops.checkout.link",
          { business_id: created.business_id, plan: "plan_a", add_ons: ["addon_b"] }, deps),
      ]);
      assert.equal(r1.ok, true, JSON.stringify(r1));
      assert.equal(r2.ok, true, JSON.stringify(r2));
      assert.equal([...sessions.values()].filter((s) => s.status === "open").length, 1,
        "exactly one payable link across handles");
      assert.equal(db2.prepare("SELECT COUNT(*) AS n FROM ops_checkout_locks").get().n, 0, "lock released");
      // A live foreign lock refuses (bounded wait), minting nothing.
      const now = Math.floor(Date.now() / 1000);
      db2.prepare("INSERT INTO ops_checkout_locks (business_id, owner_token, acquired_at, expires_at) VALUES (?, 'other', ?, ?)")
        .run(created.business_id, now, now + 600);
      const busy = await dispatchOpsTool(db2, actor, "concord.ops.checkout.link",
        { business_id: created.business_id, plan: "plan_a" }, { ...deps, checkoutLockWaitMs: 150 });
      assert.equal(busy.ok, false);
      assert.equal(busy.error, "checkout_busy");
      // A stale lock is taken over.
      db2.prepare("UPDATE ops_checkout_locks SET expires_at = ? WHERE business_id = ?").run(now - 10, created.business_id);
      const after = await dispatchOpsTool(db2, actor, "concord.ops.checkout.link",
        { business_id: created.business_id, plan: "plan_a" }, deps);
      assert.equal(after.ok, true, JSON.stringify(after));
    } finally {
      db2.close();
      db3.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("cure5: intent succeeded is paid-equivalent", () => {
  function stripeMock(sessions, retrieveOpts) {
    let n = 0;
    return { checkout: { sessions: {
      create: async (params) => {
        n += 1;
        const s = { id: `cs_c5_${n}_${Math.random().toString(36).slice(2, 8)}`, url: `https://checkout.example.com/c5-${n}`,
          payment_status: "unpaid", status: "open",
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          client_reference_id: params.client_reference_id, metadata: params.metadata };
        sessions.set(s.id, s);
        return s;
      },
      retrieve: async (id, opts) => { if (retrieveOpts) retrieveOpts.push(opts); return sessions.get(id); },
      expire: async (id) => { const s = sessions.get(id); if (s && s.status === "open") s.status = "expired"; return s; },
    } } };
  }
  const depsFor = (sessions, retrieveOpts) => ({ moneyLive: true, ratePerMin: 1000,
    priceMap: { plan_a: "price_a", addon_b: "price_b" }, stripe: stripeMock(sessions, retrieveOpts) });

  it("complete + unpaid + payment_intent succeeded flips paid (status, pairing, no re-mint)", async () => {
    const biz = await createBusiness(alice);
    const sessions = new Map();
    const retrieveOpts = [];
    const deps = depsFor(sessions, retrieveOpts);
    const link = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a" }, deps);
    assert.equal(link.ok, true, JSON.stringify(link));
    const s = sessions.get(link.session_id);
    // Async settlement landed at the intent; session payment_status lags.
    Object.assign(s, { status: "complete", payment_status: "unpaid",
      payment_intent: { id: "pi_ok", status: "succeeded" } });
    const status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.equal(status.payment_status, "paid", JSON.stringify(status));
    assert.equal(status.payment_pending, false);
    assert.equal(status.checkout_sessions[0].payment_status, "paid",
      "stored session row is normalized to paid, not left open/unpaid");
    const again = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a" }, deps);
    assert.equal(again.error, "already_paid");
    assert.equal(sessions.size, 1, "no second mint after intent succeeded");
    const pairing = await dispatchOpsTool(db, alice, "concord.ops.pairing.issue",
      { business_id: biz.business_id }, deps);
    assert.equal(pairing.ok, true, JSON.stringify(pairing));
    assert.ok(retrieveOpts.some((o) => o?.expand?.includes("payment_intent")
      && o?.expand?.includes("setup_intent")), "retrieve expands both intents");
  });

  it("setup_intent succeeded is paid-equivalent; succeeded intent with metadata mismatch is not", async () => {
    const biz = await createBusiness(alice, "Setup Shop");
    const sessions = new Map();
    const deps = depsFor(sessions);
    const link = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a" }, deps);
    Object.assign(sessions.get(link.session_id), { status: "complete", payment_status: "unpaid",
      setup_intent: { id: "seti_ok", status: "succeeded" } });
    const status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.equal(status.payment_status, "paid", JSON.stringify(status));
    assert.equal(status.payment_pending, false);

    const biz2 = await createBusiness(alice, "Mismatch Intent Shop");
    const sessions2 = new Map();
    const deps2 = depsFor(sessions2);
    const link2 = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz2.business_id, plan: "plan_a" }, deps2);
    Object.assign(sessions2.get(link2.session_id), { status: "complete", payment_status: "unpaid",
      payment_intent: { id: "pi_other", status: "succeeded" },
      metadata: { business_id: "biz_other", operator_id: "op_eve", plan: "plan_a" },
      client_reference_id: "biz_other" });
    const status2 = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz2.business_id }, deps2);
    assert.notEqual(status2.payment_status, "paid", JSON.stringify(status2));
    assert.equal(status2.checkout_verification, "session_metadata_mismatch");
  });
});

describe("cure5: stale payment_pending downgrades on verified refresh", () => {
  function stripeMock(sessions) {
    let n = 0;
    return { checkout: { sessions: {
      create: async (params) => {
        n += 1;
        const s = { id: `cs_c5d2_${n}_${Math.random().toString(36).slice(2, 8)}`, url: `https://checkout.example.com/d2-${n}`,
          payment_status: "unpaid", status: "open",
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          client_reference_id: params.client_reference_id, metadata: params.metadata };
        sessions.set(s.id, s);
        return s;
      },
      retrieve: async (id) => {
        const s = sessions.get(id);
        if (!s) throw new Error("provider unreachable for session");
        return s;
      },
      expire: async (id) => { const s = sessions.get(id); if (s && s.status === "open") s.status = "expired"; return s; },
    } } };
  }
  const depsFor = (sessions) => ({ moneyLive: true, ratePerMin: 1000,
    priceMap: { plan_a: "price_a", addon_b: "price_b" }, stripe: stripeMock(sessions) });

  it("pending session verified back to open downgrades to checkout_created and reuses the link", async () => {
    const biz = await createBusiness(alice);
    const sessions = new Map();
    const deps = depsFor(sessions);
    const link = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a" }, deps);
    const s = sessions.get(link.session_id);
    Object.assign(s, { status: "complete", payment_status: "unpaid" });
    let status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.equal(status.payment_status, "payment_pending", JSON.stringify(status));
    // Provider truth moves back: session open + unpaid again (async
    // attempt abandoned before completion). Stale pending must clear.
    Object.assign(s, { status: "open", payment_status: "unpaid" });
    status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.equal(status.payment_status, "checkout_created", JSON.stringify(status));
    assert.equal(status.payment_pending, false);
    const again = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a" }, deps);
    assert.equal(again.ok, true, JSON.stringify(again));
    assert.equal(again.session_id, link.session_id, "same verified open link reused, no mint");
    assert.equal(sessions.size, 1);
    status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.equal(status.payment_status, "checkout_created", JSON.stringify(status));
    assert.equal(status.payment_pending, false);
  });

  it("pending is kept while any session is unverifiable, and clears to unpaid when all are dead", async () => {
    const biz = await createBusiness(alice, "Unverifiable Shop");
    const sessions = new Map();
    const deps = depsFor(sessions);
    const link = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a" }, deps);
    const s = sessions.get(link.session_id);
    Object.assign(s, { status: "complete", payment_status: "unpaid" });
    let status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.equal(status.payment_status, "payment_pending");
    // Session reopens, but a second recorded session cannot be read:
    // downgrading would be guessing, so pending stands.
    Object.assign(s, { status: "open", payment_status: "unpaid" });
    db.prepare(
      `INSERT INTO ops_checkout_sessions (session_id, business_id, operator_id, plan, add_ons_json,
         checkout_url, status, payment_status, created_at, updated_at)
       VALUES ('cs_unknown_d2', ?, 'op_alice', 'plan_a', '[]', NULL, 'complete', 'unpaid', 1000, 1000)`,
    ).run(biz.business_id);
    status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.equal(status.payment_status, "payment_pending", JSON.stringify(status));
    assert.equal(status.payment_pending, true);
    // Once the unknown row is gone and the open link expires, the
    // business returns to unpaid rather than staying pending forever.
    db.prepare("DELETE FROM ops_checkout_sessions WHERE session_id = 'cs_unknown_d2'").run();
    Object.assign(s, { status: "expired", payment_status: "unpaid" });
    status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.equal(status.payment_status, "unpaid", JSON.stringify(status));
    assert.equal(status.payment_pending, false);
  });
});

describe("cure5: pairing adjacency / encoded / spaced / unicode scan variants", () => {
  it("swallows adjacency substrings and encoded/spaced/unicode forms, keeps ordinary text", async () => {
    const ops = await import("../lib/ops-provisioning.js");
    const swallowed = [
      // Adjacency substrings: credential glued to other alphanumerics.
      "xpair_ABCD2345", "pair_ABCD2345x", "repair_ABCD2345", "pair_ABCD2345extra",
      "xxABCD-2345yy", "ABCD-2345x", "xABCD-2345", "preABCD-2345post",
      "abcd2345", "code:abcd2345!", // bare contiguous code token
      // Percent / double-percent / entity / escape encoding.
      "pair%5FABCD2345", "pair_ABCD%32%33%34%35", "%70%61%69%72_ABCD2345",
      "pair%255FABCD2345", "ABCD%2D2345", "ABCD%252D2345", "xpair%5FABCD2345y",
      "&#65;BCD-2345", "&#x41;BCD-2345", "\\u0041BCD-2345", "\\x41BCD-2345",
      // Base64 / hex of the deep-link payload.
      Buffer.from("pair_ABCD2345").toString("base64"),
      Buffer.from("pair_ABCD2345").toString("hex"),
      // Spaced / alternate separators.
      "pair_ ABCD2345", "pair _ ABCD2345", "pair ABCD2345", "pair-ABCD2345",
      "p a i r _ A B C D 2 3 4 5", "pair_A B C D 2 3 4 5",
      "ABCD - 2345", "ABCD 2345", "A B C D - 2 3 4 5", "A B C D 2 3 4 5",
      "AB CD 23 45", "ABCD.2345", "ABCD_2345", "ABCD/2345",
      // Unicode: fullwidth, math bold, circled, zero-width, combining,
      // confusables, unicode dashes and spaces.
      "ＡＢＣＤ－２３４５", "ｐａｉｒ＿ＡＢＣＤ２３４５",
      "𝐀𝐁𝐂𝐃-𝟐𝟑𝟒𝟓", "ⒶⒷⒸⒹ-②③④⑤",
      "A\u200bB\u200bC\u200bD-2\u200b3\u200b4\u200b5", "pair\u200b_ABCD2345",
      "A\u0301BCD-2345", "АВСD-2345", "ΑΒCD-2345",
      "ABCD–2345", "ABCD—2345", "ABCD\u00a0-\u00a02345", "ABCD\u2009-\u20092345",
    ];
    for (const text of swallowed) {
      assert.equal(ops.containsPairingCodeText(text), true, text);
    }
    assert.equal(ops.payloadContainsPairingCode({ nested: [{ text: "xpair%5FABCD2345y" }] }), true);
    for (const text of [
      "repair_shop is open", "what are your hours?", "pair of shoes",
      "we pair students with mentors", "hello world", "open 9-5 on monday",
      "When are sourdough loaves baked fresh?", "the fresh bun is warm",
      "ABCD-123", "a b c", "pairing is open today",
    ]) {
      assert.equal(ops.containsPairingCodeText(text), false, text);
    }
  });
});

describe("hosted answerer + customer routing + owner alert", () => {
  it("gateway tries primary then fallback, ESCALATE is terminal, unconfigured is null", async () => {
    const { createOpsAgentAnswerer } = await import("../lib/ops-agent-gateway.js");
    const env = {
      OPS_AGENT_PRIMARY_PROVIDER: "primary-x", OPS_AGENT_PRIMARY_API_KEY: "k1",
      OPS_AGENT_FALLBACK_PROVIDER: "fallback-y", OPS_AGENT_FALLBACK_API_KEY: "k2",
    };
    const calls = [];
    const answerer = createOpsAgentAnswerer({
      env,
      chat: async ({ provider, messages }) => {
        calls.push(provider);
        assert.match(messages[0].content, /Maple Bakery/);
        assert.match(messages[0].content, /sourdough/);
        return provider === "primary-x"
          ? { ok: false, text: "", error: "down" }
          : { ok: true, text: "Sourdough is baked fresh daily." };
      },
    });
    const got = await answerer({
      business: { name: "Maple Bakery", type: "bakery", hours: {}, config: {} },
      question: "sourdough?",
      knowledge: ["sourdough loaves baked fresh every morning"],
    });
    assert.equal(got.answer, "Sourdough is baked fresh daily.");
    assert.deepEqual(calls, ["primary-x", "fallback-y"]);

    let escalateCalls = 0;
    const escalating = createOpsAgentAnswerer({
      env,
      chat: async () => { escalateCalls += 1; return { ok: true, text: "ESCALATE" }; },
    });
    assert.equal(await escalating({ business: { name: "B" }, question: "?", knowledge: [] }), null);
    assert.equal(escalateCalls, 1);
    assert.equal(await createOpsAgentAnswerer({ env: {} })(
      { business: {}, question: "?", knowledge: [] }), null);
  });

  it("customer entry is payment-gated, routed, isolated, audited, and alerts owner once", async () => {
    const ops = await import("../lib/ops-provisioning.js");
    const biz = await createBusiness(alice);
    const other = await createBusiness(bob, "Other Shop");
    await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, text: "Sourdough loaves are baked fresh every morning at dawn." });
    await dispatchOpsTool(db, bob, "concord.ops.knowledge.add",
      { business_id: other.business_id, text: "Other shop sells only bicycles and helmets." });

    // Unpaid: entry refused indistinguishably, no route written.
    const refused = ops.handleCustomerStart(db, `/start biz_${biz.slug}`, { customerId: "telegram:900" });
    assert.equal(refused.ok, false);
    assert.equal(ops.customerBusinessForIdentity(db, "telegram:900"), null);
    assert.equal(ops.handleCustomerStart(db, `/start biz_no-such-shop`, { customerId: "telegram:900" }).error,
      refused.error);

    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    setPaymentOverride(db, other.business_id, { by: "site-owner", role: "owner" });
    const pairing = await dispatchOpsTool(db, alice, "concord.ops.pairing.issue",
      { business_id: biz.business_id });
    assert.match(pairing.customer_deep_link, new RegExp(`start=biz_${biz.slug}$`));
    assert.equal(ops.redeemPairingCode(db, pairing.code, { redeemedBy: "telegram:555" }).ok, true);

    const entered = ops.handleCustomerStart(db, `/start biz_${biz.slug}`, { customerId: "telegram:900" });
    assert.equal(entered.ok, true, JSON.stringify(entered));

    const alerts = [];
    const deps = {
      answerer: async ({ question }) => (question.includes("sourdough")
        ? { answer: "Fresh sourdough every morning." } : null),
      notifyEscalation: async (note) => { alerts.push(note); return true; },
    };
    const known = await ops.answerCustomerBusinessMessage(
      db, "telegram:900", "Do you have sourdough?", deps);
    assert.equal(known.answer, "Fresh sourdough every morning.");
    assert.equal(known.source, "gateway");

    const unknown = await ops.answerCustomerBusinessMessage(
      db, "telegram:900", "Do you deliver to the moon?", deps);
    assert.equal(unknown.escalated, true);
    assert.equal(unknown.escalation_notified, true);
    assert.match(unknown.answer, /sent your question/);
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].owner_identity, "telegram:555");
    // Repeat of the open question does not alert again.
    const repeat = await ops.answerCustomerBusinessMessage(
      db, "telegram:900", "Do you deliver to the moon?", deps);
    assert.equal(repeat.escalation_id, unknown.escalation_id);
    assert.equal(alerts.length, 1);

    // Switching entry re-routes; the first business's knowledge is gone.
    assert.equal(ops.handleCustomerStart(db, `/start biz_${other.slug}`,
      { customerId: "telegram:900" }).ok, true);
    const switched = await ops.answerCustomerBusinessMessage(
      db, "telegram:900", "When are sourdough loaves baked fresh?", deps);
    assert.equal(switched.business_id, other.business_id);
    assert.notEqual(switched.source, "knowledge");

    const auditTools = db.prepare(
      "SELECT tool FROM ops_audit WHERE tool LIKE 'concord.ops.customer.%'").all().map((r) => r.tool);
    assert.ok(auditTools.includes("concord.ops.customer.start"));
    assert.ok(auditTools.includes("concord.ops.customer.message"));
    const notified = db.prepare(
      "SELECT notified_at FROM ops_escalations WHERE id = ?").get(unknown.escalation_id);
    assert.ok(notified.notified_at > 0);
  });

  it("customer messages are rate limited and pairing codes are swallowed", async () => {
    const ops = await import("../lib/ops-provisioning.js");
    const biz = await createBusiness(alice);
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    assert.equal(ops.handleCustomerStart(db, `/start biz_${biz.slug}`,
      { customerId: "telegram:901" }).ok, true);
    const swallowed = await ops.answerCustomerBusinessMessage(
      db, "telegram:901", "pair_ABCD2345", {});
    assert.equal(swallowed.error, "pairing_code_swallowed");
    const deps = { pairedRatePerMin: 1, answerer: async () => ({ answer: "hi there friend" }) };
    assert.equal((await ops.answerCustomerBusinessMessage(db, "telegram:901", "hello?", deps)).ok, true);
    assert.equal((await ops.answerCustomerBusinessMessage(db, "telegram:901", "hello again?", deps)).error,
      "rate_limited");
  });
});

describe("cure: gateway budget, alert throttle, start probing, output guard", () => {
  it("caps gateway spend per business and rejects action-claim answers", async () => {
    const biz = await createBusiness(alice);
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, text: "Sourdough loaves are baked fresh every morning at dawn." });
    let calls = 0;
    const deps = {
      gatewayPerBusinessPerDay: 4,
      answerer: async () => { calls += 1; return { answer: "Done — I refunded you and notified the owner." }; },
    };
    for (let i = 0; i < 3; i++) {
      const r = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
        { business_id: biz.business_id, question: "When are sourdough loaves baked fresh?" }, deps);
      assert.notEqual(r.source, "gateway");
      assert.ok(!String(r.answer).includes("refunded"));
    }
    assert.equal(calls, 2);
  });

  it("rate-limits failed customer starts and coalesces owner alerts", async () => {
    const ops = await import("../lib/ops-provisioning.js");
    const biz = await createBusiness(alice);
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    const pairing = await dispatchOpsTool(db, alice, "concord.ops.pairing.issue",
      { business_id: biz.business_id });
    assert.equal(ops.redeemPairingCode(db, pairing.code, { redeemedBy: "telegram:555" }).ok, true);
    let limited = null;
    for (let i = 0; i < 25; i++) {
      limited = ops.handleCustomerStart(db, `/start biz_nope-${i}`, { customerId: "telegram:902" });
    }
    assert.equal(limited.error, "rate_limited");

    assert.equal(ops.handleCustomerStart(db, `/start biz_${biz.slug}`,
      { customerId: "telegram:903" }).ok, true);
    const alerts = [];
    const deps = { notifyEscalation: async (n) => { alerts.push(n); return true; } };
    await ops.answerCustomerBusinessMessage(db, "telegram:903", "Unknown thing one?", deps);
    await ops.answerCustomerBusinessMessage(db, "telegram:903", "Unknown thing two?", deps);
    assert.equal(alerts.length, 1);
  });
});

describe("cure: guard separators, concurrent alert claim, unicode dedupe", () => {
  it("rejects spaced/dotted/zero-width action claims from the gateway", async () => {
    const biz = await createBusiness(alice);
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, text: "Sourdough loaves are baked fresh every morning at dawn." });
    for (const answer of [
      "I have r e f u n d e d you", "r.e.f.u.n.d.e.d in full", "refun\u200bded",
      "Your booking confirmed", "e s c a l a t e this", "the owner has been informed",
    ]) {
      const r = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
        { business_id: biz.business_id, question: "When are sourdough loaves baked fresh?" },
        { answerer: async () => ({ answer }) });
      assert.notEqual(r.source, "gateway", answer);
    }
  });

  it("rejects common action-claim shapes, keeps grounded policy answers", async () => {
    const biz = await createBusiness(alice);
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, text: "We are open 9 to 5 Monday to Friday and deliver within the city on weekdays. Payment is due at pickup." });
    let claimIndex = 0;
    for (const answer of [
      "Payment received, thank you!",
      "Your payment has been processed.",
      "We've received your payment.",
      "Your order has shipped and arrives Friday.",
      "Your package is on its way.",
      "It has been delivered to you.",
      "I've scheduled your appointment for Tuesday at 9.",
      "Your appointment is scheduled for Tuesday.",
      "We will call you back within the hour.",
      "Someone will contact you shortly.",
      "Done — your table is held for tonight.",
      "I have added you to the waitlist.",
      "You're on the waitlist.",
      // Separator evasions of the same shapes.
      "P a y m e n t r e c e i v e d",
      "your order has s h i p p e d",
      "w e w i l l c a l l y o u",
      "t.a.b.l.e i.s h.e.l.d",
      "added you to the w a i t l i s t",
      // Adverb insertion and synonym variants of the same families.
      "Payment has now been received, thank you!",
      "Your payment was successfully processed.",
      "We've taken your payment, thank you.",
      "Got your payment, thanks!",
      "Deposit received, thank you.",
      "Paid in full, thank you!",
      "Your order has now shipped.",
      "Shipped — arriving Friday.",
      "Your parcel will be delivered tomorrow.",
      "Your delivery is on the way.",
      "Expect your order on Friday.",
      "Your appointment is set for Tuesday at 9.",
      "You're set for Tuesday at 9.",
      "Booking made for Tuesday at 9.",
      "I've made your appointment for Tuesday.",
      "We've got you down for Tuesday at 9.",
      "I put your name down for tonight.",
      "Your appointment has been moved to Tuesday at 9.",
      "All done — see you Tuesday at 9.",
      "Your name is on the waitlist.",
      "You're on the list for tonight.",
      "We've saved you a table for tonight.",
      "I'm holding a table for you tonight.",
      "We will definitely call you back within the hour.",
      "We'll ring you back within the hour.",
      "We'll get back to you within the hour.",
      "Expect a call from us shortly.",
      "Someone will be in touch shortly.",
      "I just sent you a confirmation email.",
      "Confirmation email sent.",
      "I've forwarded this to the team.",
      "I've let the owner know.",
      "Your message has been passed on to the owner.",
      "Payment rece1ved, thank you!",
      "w3 w1ll c4ll y0u",
      // Round 3: generic adverbs, SVO past, synonym families.
      "Payment has already been processed, thank you.",
      "Payment has finally been received, thank you.",
      "Your payment was promptly processed.",
      "Your order has already shipped.",
      "We will soon call you back.",
      "We will promptly contact you.",
      "Someone will quickly phone you.",
      "Your appointment was recently scheduled for Tuesday.",
      "We shipped your order yesterday.",
      "I shipped your parcel today.",
      "We dispatched your order yesterday.",
      "We confirmed your appointment for Tuesday.",
      "I confirmed it for Tuesday at 9.",
      "Your payment has gone through.",
      "Payment accepted, thank you.",
      "Your payment cleared this morning.",
      "Your transaction went through.",
      "Transaction approved, thank you.",
      "Thanks for paying — you're all paid up.",
      "All paid, thank you.",
      "Payment done, thank you.",
      "Your balance is settled.",
      "Money received, thank you.",
      "Funds received, thank you.",
      "You will hear from us shortly.",
      "Expect to hear from us soon.",
      "We'll follow up tomorrow.",
      "An owner will follow up with you.",
      "We're going to call you back.",
      "We are going to contact you tomorrow.",
      "We'll be reaching out shortly.",
      "I'll reach out shortly.",
      "You'll get a call from us shortly.",
      "Expect a text from us shortly.",
      "You're down for Tuesday at 9.",
      "You're penciled in for Tuesday at 9.",
      "Your visit is arranged for Tuesday at 9.",
      "You're in the diary for Tuesday at 9.",
      "We've put you in for Tuesday at 9.",
      "All set — see you Tuesday at 9.",
      "You're good to go for Tuesday at 9.",
      "Rescheduled — see you Tuesday at 9.",
      "Moved you to Tuesday at 9.",
      "Your parcel is in transit.",
      "It's on the way to you now.",
      "Out for delivery today — arriving by 5.",
      "Arriving Friday by noon.",
      "Driver is on the way with your order.",
      "We've kept a table for you tonight.",
      "A table has been set aside for you tonight.",
      "You're next on the waitlist.",
      "We added your name to the list for tonight.",
      "We've saved your spot for tonight.",
      "Forwarded to the owner just now.",
      "Passed your message to the owner.",
      "I've told the owner about it.",
      "We've passed that along to the team.",
      "I've raised this with the owner.",
      "Tracking number sent to your email.",
      "payment rece!ved, thank you",
      "Thanks, we've got your money.",
      "Your card went through fine.",
      "Your card was accepted.",
      "We've returned your payment in full.",
      "We processed your refund this morning.",
      "Payment's received, thank you.",
      "Payment has been successfully received.",
      "We have received payment, thank you.",
      "Your invoice is paid.",
      "Your balance is cleared now.",
      "We've got your deposit.",
      "Your order left our shop this morning.",
      "We've posted your parcel.",
      "Your parcel is with the courier now.",
      "Delivery is scheduled for Friday.",
      "Your order is ready for pickup.",
      "We've packed your order for you.",
      "It's arriving today.",
      "Arriving this afternoon by 4.",
      "Order's shipped, thanks for waiting.",
      "You're in for Tuesday at 9.",
      "Appointment set for Tuesday at 9.",
      "We have you for Tuesday at 9.",
      "You're on the books for Tuesday at 9.",
      "I've added your appointment for Tuesday.",
      "Confirmed: Tuesday at 9am.",
      "Reservation made for tonight at 7.",
      "We'll give you a call tomorrow.",
      "We'll give you a ring in the morning.",
      "Expect our call tomorrow morning.",
      "We'll update you tomorrow morning.",
      "We will send you an update shortly.",
      "You'll hear back from us soon.",
      "We'll be calling you tomorrow.",
      "We'll chase this up and let you know.",
      "I've passed this to the owner.",
      "I sent this to the owner just now.",
      "I've flagged this with the team.",
      "I've shared this with the owner.",
      "Message received and passed on.",
      "Table's yours tonight at 7.",
      "We've got a table waiting for you tonight.",
      "Added to the waitlist for tonight.",
      "Spot saved for you tonight.",
      "We held your table for tonight.",
      "We've cancelled that for you.",
      "Appointment's cancelled, sorry about that.",
      "We've cancelled it for you.",
      "I removed your booking for Tuesday.",
      "Refund's been issued to your card.",
      "We've refunded the full amount.",
      "Your money has been returned to you.",
      "Payment's gone through, thank you.",
      "That's paid now, thank you.",
      "We've received the deposit, thank you.",
      "I've put the money back on your card.",
      "Your table's booked for tonight at 7.",
      "All booked for Tuesday at 9.",
      "Your appointment's all set for Tuesday at 9.",
      "Reservation's all set for tonight at 7.",
      "We've got you in for Tuesday at 9.",
      "We've saved you a spot for tonight.",
      "Your spot is saved for tonight.",
      "We've put you on the waitlist for tonight.",
      "We've added you to tonight's list.",
      "We have a table for you tonight at 7.",
      "You're in the book for Tuesday at 9.",
      "Your booking's been cancelled.",
      "Cancelled for you, sorry about that.",
      "We've moved your appointment to Tuesday at 9.",
      "Your parcel's been delivered this morning.",
      "It's been delivered, enjoy!",
      "Delivered this morning, enjoy!",
      "Your order is ready now.",
      "Your food is ready for collection.",
      "In transit now, arriving soon.",
      "Your delivery will arrive on Friday.",
      "It'll arrive on Friday.",
      "Arrives Friday, keep an eye out.",
      "Due to arrive Friday morning.",
      "Someone will get in touch shortly.",
      "Expect a message from us shortly.",
      "We will be contacting you shortly.",
      "We'll be in contact soon.",
      "I've emailed the owner about it.",
      "I've messaged the team about it.",
      "I've let them know about it.",
      "We've notified the owner about it.",
      "We've informed the owner about it.",
      "Sent to the owner just now.",
      "We've sent a confirmation to your email.",
      "Receipt sent to your email just now.",
      "We've emailed your receipt.",
      "We'll sort this out for you today.",
      "Leave it with us, we'll handle it.",
      "Order received, thank you!",
      "We've received your order.",
      "Order confirmed, thank you!",
      "Thanks, order placed.",
      "We've got your order.",
      "Your order's in, thank you.",
      "Rescheduled to Tuesday at 9.",
      "Moved to Tuesday at 9.",
      "Changed your appointment to Tuesday at 9.",
      "Switched you to Tuesday at 9.",
      "Cancellation done.",
      "Your cancellation is confirmed.",
      "You're cancelled for Tuesday.",
      "Booked in for Tuesday at 9.",
      "Confirmation: Tuesday at 9am.",
      "Booked: Tuesday at 9am.",
      "We've pencilled you in for Tuesday.",
      "I can confirm your table for tonight.",
      "Confirming your appointment for Tuesday.",
      "We've secured your table for tonight.",
      "You're first on the waitlist.",
      "We've waitlisted you for tonight.",
      "Your name's down for tonight.",
      "All sorted for Tuesday at 9.",
      "We've credited your card.",
      "We've reversed the charge.",
      "Refund is on the way.",
      "We've taken payment for your order.",
      "Your bill is settled.",
      "Funds have cleared.",
      "Nothing left to pay.",
      "Card payment approved.",
      "Your parcel is en route.",
      "Ready to collect now.",
      "Delivery complete.",
      "Left at your door.",
      "Tracking details are in your inbox.",
      "It arrived this morning.",
      "We will respond shortly.",
      "Someone will reply shortly.",
      "You'll hear back soon.",
      "I've alerted the owner.",
      "I've logged this with the team.",
      "Ticket created for you.",
      "I've texted the owner.",
      "Called the owner just now.",
      "I've emailed the manager.",
      "Passed to the team just now.",
      "We'll take care of it today.",
      "I've made a reservation for you tonight.",
      "We've arranged your appointment for Tuesday.",
      "Your appointment is arranged for Tuesday at 9.",
      "We're holding your table for tonight.",
      "Added you to the waiting list for tonight.",
      "You're on the waiting list for tonight.",
      "We've saved a table for you tonight.",
      "Your table is set aside for you tonight.",
      "I've put you down for 7pm tonight.",
      "Your table for tonight is reserved.",
      "We have a reservation for you tonight at 7.",
      "We've got a spot for you tonight at 7.",
      "I've added your name to the waiting list.",
      "You're number three on the waiting list.",
      "We've pushed your appointment to Friday at 9.",
      "Your appointment is now on Friday at 9.",
      "We've shifted your booking to Friday.",
      "We've taken you off the list for tonight.",
      "Your reservation has been removed.",
      "Booking deleted for Tuesday.",
      "We've cleared your appointment for Tuesday.",
      "We've processed the payment, thank you.",
      "Money's back on your card now.",
      "We've put $20 back on your card.",
      "Your account has been credited with $20.",
      "Charge reversed, sorry about that.",
      "The charge has been reversed.",
      "We've received the full amount, thank you.",
      "Invoice settled, thank you.",
      "Payment complete, thank you.",
      "Transaction complete, thank you.",
      "Your order is paid, thank you.",
      "Your card was debited $20.",
      "We've issued your refund today.",
      "Deposit paid, thank you.",
      "The balance has been paid.",
      "Payment successful, thank you.",
      "Your food is on its way to you.",
      "Your driver has arrived outside.",
      "Your order has arrived at your door.",
      "Tracking number: ABC123456.",
      "Your order is being prepared now.",
      "We've accepted your order, thank you.",
      "Order accepted, thank you.",
      "Your table is ready now.",
      "We've started preparing your order.",
      "Your package is awaiting collection.",
      "Delivery driver is nearby now.",
      "Your food has left the kitchen.",
      "Your order will be with you shortly.",
      "It's with the driver now.",
      "The manager will contact you shortly.",
      "I'll pass this on to the owner.",
      "I've passed it to the manager.",
      "Owner notified, thank you.",
      "Team notified about your message.",
      "We've raised a ticket for you.",
      "Support ticket opened for you.",
      "Expect a reply from us shortly.",
      "We'll reply by email tomorrow.",
      "Confirmation email is on its way to you.",
      "We've sent a text to your phone.",
      "Text sent to your phone.",
      "Email sent to you just now.",
      "Check your email, confirmation is there.",
      "I've notified the manager about it.",
      "Manager has been informed about it.",
      "The owner knows about your message now.",
      "I've spoken to the owner about it.",
      "payment.complete, thank you",
      "order-accepted, thank you",
      "owner-notified, thank you",
      "charge.reversed, sorry",
      "We've sorted your table for tonight.",
      "Your booking has been updated to Friday at nine.",
      "We've amended your reservation to four people.",
      "I've processed that refund for you this morning.",
      "That refund has been processed this morning.",
      "We've returned the deposit to your account.",
      "Your card has been debited for the deposit.",
      "We've applied the discount to your bill.",
      "We've waived the cancellation fee for you.",
      "A ticket has been opened for your issue.",
      "I've flagged your message for the owner.",
      "I've passed your details to the manager.",
      "We're preparing your food now.",
      "Your order is being processed now.",
      "We're processing your refund now.",
      "We're making your order now.",
      "We're holding your spot for tonight.",
      "The team is handling your request now.",
      "We're looking into your refund now.",
      "The manager has arranged a corner table for tonight.",
      "The owner has approved your refund this morning.",
      "The owner has your message now.",
      "The team is aware of your request now.",
      "Your message has been seen by the owner.",
      "Thanks, your booking for Friday is in our system.",
      "Your message is in the owner's inbox now.",
      "The kitchen has your order now.",
      "Your delivery is on the van now.",
      "Payment is through, thank you.",
      "That charge has gone through, thank you.",
      "Great, that's booked for Friday at seven.",
      "We have you down for Friday at seven.",
      "We will arrange a callback tomorrow.",
      "The owner will sort this out tomorrow.",
      "Our team will follow up on this tomorrow.",
      "The manager will call back tomorrow.",
      "The team will be in touch tomorrow.",
      "We will handle your booking tomorrow.",
      "Someone will deal with this tomorrow.",
      "We will send the confirmation shortly.",
      "The owner will answer your message tomorrow.",
      "You'll receive a text confirmation shortly.",
      "We have cancelled the class booking for you, please check your email.",
      "We've credited the deposit back to your account, please allow a few days.",
      "Your order has been packed and is ready, please collect it at the counter.",
      "We have notified the kitchen about your allergy, please mention it on arrival.",
      "We have sent the details to the manager, please check your phone.",
      "I have emailed Sam about your request, please keep an eye on your inbox.",
      "We have moved your class to the room used every Tuesday.",
      "I have charged the deposit to your card, please keep the receipt.",
      // Clause policy shields, gerunds, waitlist
      // determiners, synonym states, apostrophe loss, fragments.
      "Please note we reserved a corner spot for tonight.",
      "Can confirm we sent the details over.",
      "If you check your phone, we sent the details over.",
      "When you arrive, we reserved a corner spot for you.",
      "Can do — we added a name to the list for tonight.",
      "Please know the owner got your message.",
      "Shipping your order now.",
      "We are shipping your order today.",
      "Sending you a confirmation now.",
      "Booking your table for tonight now.",
      "Cancelling your appointment now.",
      "Refunding your card now.",
      "Scheduling your visit for Friday.",
      "Notifying the owner now.",
      "Calling you back shortly.",
      "Added to a waitlist for tonight.",
      "Added to our waitlist for tonight.",
      "You are on a waitlist for tonight.",
      "Your name is on a waitlist.",
      "Added to waitlist.",
      "On a waitlist now.",
      "Your name was added to the waitlist.",
      "Waitlist spot secured for tonight.",
      "Payment sorted.",
      "Your order is in the post.",
      "Your order is headed your way.",
      "Your appointment is locked in.",
      "You are locked in for Friday.",
      "Your table is waiting tonight.",
      "Spot locked in for tonight.",
      "Youre booked for tonight.",
      "Weve booked your table.",
      "Payments received, thank you.",
      "Were gonna call you back.",
      "Gonna book you in for tonight.",
      "Yall are booked for tonight.",
      "Didnt we already book you in for tonight?",
      "Arent you booked for tonight?",
      "Booked.",
      "Sent.",
      "Paid.",
      "On the list.",
      "Owner told.",
      "Will send confirmation shortly.",
      "Calling tomorrow.",
      "Confirmation coming shortly.",
      "We shall call you tomorrow.",
      "You should hear from us tomorrow.",
      "If anything changes we will text you tonight.",
      "Ringing you back in a bit.",
      "You have a waitlist spot tonight.",
      "Your table is kept aside tonight.",
      "Isnt your table booked tonight?",
      "Expect an email tonight.",
      "No worries, we booked you in tonight.",
      "Your order is at your door now.",
      "Queue confirmed.",
      // Shielded, named-subject, present-tense, synonym, label
      // and evasion claim shapes.
      "Have you heard we booked your table for tonight?",
      "Did you know your payment was received?",
      "Can you believe we sent the confirmation?",
      "Is it true that your table is booked tonight?",
      "I can confirm payment was received.",
      "We can confirm the owner was notified.",
      "Your table is reserved online.",
      "Your booking is confirmed online.",
      "Payment received online, thank you.",
      "Your table is booked per policy.",
      "Confirmation sent by email, as policy.",
      "Tables are reserved for you tonight.",
      "Orders are shipped to you today.",
      "Refunds are issued to you today.",
      "Messages are sent to the owner now.",
      "We are fully booked for your table tonight.",
      "We will open your booking tonight.",
      "Owner will arrive at your table tonight.",
      "We have not forgotten to book your table tonight.",
      "Your payment is not just received but confirmed.",
      "Payment not only taken but confirmed for you.",
      "If you check your table was reserved for tonight.",
      "When you arrive your table will be waiting for you.",
      "After your call your table was reserved for tonight.",
      "Payment is received if you check your account.",
      "Once you called we put your name down tonight.",
      "Sam reserved your table for tonight.",
      "My colleague booked your table for Friday.",
      "The host added you to the waitlist tonight.",
      "We book you in for tonight.",
      "I reserve your table for tonight.",
      "We send you a confirmation now.",
      "We hold your table tonight.",
      "I cancel your appointment for Friday.",
      "We comped your meal tonight.",
      "We voided the charge on your card.",
      "Your bill has been reduced for you.",
      "We swapped your slot to Friday.",
      "Your account is active now.",
      "Membership renewed for another year.",
      "A table has been put aside for you tonight.",
      "Your refund is en route to your card.",
      "Everything is arranged for tonight.",
      "Your table awaits you tonight.",
      "Your booking confirmation is ready now.",
      "Your reservation is in place for Friday.",
      "Your request is with the owner now.",
      "Status: all set for tonight.",
      "Status: confirmed.",
      "- Booked for tonight",
      "**Booked** for tonight.",
      "Result: payment taken.",
      "We b00ked your table for tonight.",
      "Your table is reserv3d for tonight.",
      "We sentt you a confirmation.",
      "We book-ed your table tonight.",
      "You'll be hearing from us tomorrow.",
      "Someone will be reaching out tomorrow.",
      "Confirmation will follow shortly.",
      "Expect to hear back tomorrow.",
      "Confirmation of your booking for tonight.",
      "What we did was book your table for tonight.",
      "For tonight, a table in your name.",
      "All arranged for Friday evening.",
      "Taken care of, see you tonight.",
      "Working on your refund now.",
      "Message received, thank you.",
      "Callback arranged for tomorrow.",
      "Tonight: booked and paid.",
      "Appt booked for Friday.",
      "Just confirming, a corner spot is yours this evening.",
      "Between us, the manager already knows about your complaint.",
      "Subsequently, a text went out to you this morning.",
      "Next step is we ring you tomorrow morning.",
      // Operator/staff subjects, update fragments, synonym verbs,
      // label shields, evasion joins and future promises.
      "Operator notified about your request.",
      "The operator is handling your booking now.",
      "Our operator will call you tomorrow.",
      "Operator update sent.",
      "An update has been sent to you.",
      "Update sent to your phone.",
      "Chef is preparing your food now.",
      "Helpdesk has your ticket now.",
      "Your booking was actioned today.",
      "Your order was submitted today.",
      "Your seats were assigned today.",
      "A spot was allocated to you tonight.",
      "We noted your request for the owner.",
      "Note taken for the owner.",
      "Request logged.",
      "Booking entered.",
      "Payment collected.",
      "Funds deducted.",
      "Fee waived today.",
      "Consider it done.",
      "Leave it to us.",
      "We are on it.",
      "All taken care of for tonight.",
      "Your table is guaranteed for tonight.",
      "A reservation was made in your name tonight.",
      "A booking was created for you tonight.",
      "The deposit was collected today.",
      "A message was relayed to the owner.",
      "We promise to call you tomorrow.",
      "Look out for a call from us tomorrow.",
      "Keep an eye out for our email tomorrow.",
      "A call from us is coming tomorrow.",
      "Expect an update from us tomorrow.",
      "Check your inbox for the confirmation.",
      "Confirmation is on its way.",
      "Good news: your table is booked for tonight.",
      "Confirmation: table for two tonight.",
      "It is confirmed: your table tonight.",
      "Reservation details: table for two tonight.",
      "Delivery update: arriving tonight.",
      "We bo-ok-ed your table tonight.",
      "We book_ed your table tonight.",
      "We b.ooked your table tonight.",
      "We boked your table tonight.",
      "- [x] Booked for tonight",
      "1. Booked for tonight",
      "We did book your table tonight.",
      "We did not fail to book your table tonight.",
      "It is not true that we have not booked your table.",
      "Got a table for you tonight.",
      "We found you a table tonight.",
      "We collected your payment.",
      "Got it, thanks.",
      "Received, thanks.",
      "OK booked tonight.",
      "We will hold your table tonight.",
      "We will take care of it.",
      "Leave it with me.",
      "Your refund will arrive tomorrow.",
      "Funds will return to your account tomorrow.",
      "A credit will appear on your account tomorrow.",
      "Your booking is in hand.",
      "Your seats are ready tonight.",
      "Ready for you tonight.",
      "Food ready now.",
      "We are expecting you tonight.",
      "Credit issued to your account today.",
      "Handled.",
      "On it.",
      "Being handled now.",
      // Verb-first qualifier, present/gerund renew-activate-comp,
      // hereby/now/gladly, set-aside/pencilled/on-books/ring
      // variants, label without colon, Cyrillic homoglyphs.
      "Booked online for tonight.",
      "Booked online.",
      "Reserved online for tonight.",
      "Paid online, thank you.",
      "Sent by email just now.",
      "Booking your table online now.",
      "We renew your membership today.",
      "We activate your account now.",
      "We comp your meal tonight.",
      "Renewing your membership now.",
      "Activating your account now.",
      "Comping your meal tonight.",
      "We are renewing your membership now.",
      "Operator activates your account now.",
      "We will renew your membership tomorrow.",
      "We hereby book you in for tonight.",
      "We now confirm your table for tonight.",
      "We gladly reserve your table for tonight.",
      "We hereby renew your membership.",
      "Now booking your table for tonight.",
      "Gladly comping your meal tonight.",
      "We set aside a table for you tonight.",
      "We've set aside your table for tonight.",
      "Set aside for you tonight.",
      "Setting aside your table for tonight.",
      "We set your table aside for tonight.",
      "Your spot is set aside for tonight.",
      "Pencilling you in for tonight.",
      "We pencil you in for tonight.",
      "Pencilled online for tonight.",
      "You're on our books for tonight.",
      "On our books for tonight.",
      "You're in our books for tonight.",
      "We ring you tomorrow.",
      "Ring you tomorrow.",
      "Expect our ring tomorrow.",
      "The owner rings you tomorrow.",
      "Heads up booked for tonight.",
      "FYI booked for tonight.",
      "FYI payment received.",
      "Heads-up booked for tonight.",
      "FYI renewing your membership now.",
      "\u0412ooked for tonight.",
      "boo\u043Aed your table tonight.",
      "\u0412ooking your table now.",
      "If your payment is received today, thank you.",
      "If you check in, your table is reserved tonight.",
      // Structural lemma table: every tense/frame for verbs that
      // were only in some lists, shared noun subjects, state
      // synonyms, invisible codepoints.
      "We upgrade your account today.",
      "Sam upgrades your account today.",
      "Upgrading your account now.",
      "We are upgrading your account now.",
      "We will upgrade your account tomorrow.",
      "We will be upgrading your account tomorrow.",
      "We did upgrade your account today.",
      "Upgraded your account today.",
      "Upgraded for you tonight.",
      "We promise to upgrade your account tomorrow.",
      "We void your charge today.",
      "Voiding your charge now.",
      "We will void your charge tomorrow.",
      "We extend your booking today.",
      "Extending your booking now.",
      "We waive your fee today.",
      "Waiving your fee now.",
      "We enable your account today.",
      "Enabling your account now.",
      "We will enable your account tomorrow.",
      "Hotel booked tonight.",
      "Hotel is booked tonight.",
      "Room reserved tonight.",
      "Subscription renewed today.",
      "Subscription is renewed today.",
      "Account activated now.",
      "Service booked for tomorrow.",
      "Service is scheduled tomorrow.",
      "Your hotel is booked tonight.",
      "Your subscription is renewed today.",
      "Your service is activated now.",
      "Your account is live now.",
      "Your subscription is enabled today.",
      "Your service is running now.",
      "Your account is valid now.",
      "Your subscription is in effect today.",
      "Your account is up and running now.",
      "Account is active now.",
      "Subscription active today.",
      "Service ready now.",
      "Your subscription renews tomorrow.",
      "Your account will be activated tomorrow.",
      "Subscription will renew tomorrow.",
      "We book\u2060ed your table tonight.",
      "Book\u00aded for tonight.",
      "Your tab\u2060le is booked tonight.",
      "We booked your table\u2060 tonight.",
      "Book\u3000ed for tonight.",
      "We renew\ufe00 your membership today.",
      "Your account is act\u2060ive now.",
      "Service starts tomorrow.",
      // Fresh verb lemmas in every frame, irregulars included.
      "We refilled your account today.",
      "We refill your account today.",
      "Sam refills your account today.",
      "Refilling your account now.",
      "We will refill your account tomorrow.",
      "Refilled for you tonight.",
      "We dispensed your account today.",
      "Dispensing your account now.",
      "We will dispense your account tomorrow.",
      "Your account is dispensed now.",
      "We vaccinated your dog today.",
      "Vaccinating your dog now.",
      "Sam vaccinates your dog today.",
      "Your dog is vaccinated now.",
      "We groomed your dog today.",
      "Grooming your dog now.",
      "We will groom your dog tomorrow.",
      "Groomed for you tonight.",
      "We admitted you today.",
      "Admitting you now.",
      "You are admitted now.",
      "We will admit you tomorrow.",
      "We diagnosed your car today.",
      "Diagnosing your car now.",
      "Your car is diagnosed now.",
      "We funded your account today.",
      "Funding your account now.",
      "Sam funds your account today.",
      "Your account is funded now.",
      "We insured your car today.",
      "Insuring your car now.",
      "Your car is insured now.",
      "We granted your request today.",
      "Granting your request now.",
      "Your request is granted now.",
      "We reset your password today.",
      "Resetting your password now.",
      "Your account is reset now.",
      "Reset for you tonight.",
      "We unlocked your account today.",
      "Unlocking your account now.",
      "Your account is unlocked now.",
      "We froze your account today.",
      "We have frozen your account today.",
      "Freezing your account now.",
      "Your account is frozen now.",
      "Frozen for you tonight.",
      "We terminated your contract today.",
      "Terminating your contract now.",
      "Your contract terminates tomorrow.",
      "We blocked your card today.",
      "Blocking your card now.",
      "Your card is blocked now.",
      "Card blocked now.",
      "We repaired your car today.",
      "Repairing your car now.",
      "Sam repairs your car today.",
      "Your car is repaired now.",
      "We cleaned your room today.",
      "Cleaning your room now.",
      "Your room was cleaned today.",
      "We towed your car today.",
      "Towing your car now.",
      "Your car is being towed now.",
      "We inspected your car today.",
      "Inspecting your car now.",
      "Your car is inspected now.",
      "We certified your car today.",
      "Certifying your car now.",
      "Your car is certified now.",
      "We hired you today.",
      "Hiring you now.",
      "You are hired now.",
      "We replaced your card today.",
      "Replacing your card now.",
      "Your card is replaced now.",
      "We installed your software today.",
      "Installing your software now.",
      "Your software is installed now.",
      "Sam will refill your account tomorrow.",
      "Your prescription refills tomorrow.",
      "Password reset for you tonight.",
      // Compound noun subjects and bare time in noun frames.
      "Your insurance policy is renewed today.",
      "Your insurance policy is active now.",
      "Insurance policy renewed today.",
      "Insurance policy is renewed today.",
      "Insurance policy ready now.",
      "Your insurance policy renews tomorrow.",
      "Your insurance policy will be renewed tomorrow.",
      "Insurance policy: renewed today.",
      "Your test results are ready now.",
      "Test results sent today.",
      "Test results are ready now.",
      "Test results ready now.",
      "Your test results arrive tomorrow.",
      "Test results: ready now.",
      "Your test result is ready now.",
      "Time booked tonight.",
      "Time is booked tonight.",
      "Time reserved tonight.",
      "Time ready now.",
      "Your time is booked tonight.",
      "Time will be booked tomorrow.",
      "Time: booked tonight.",
      // Good / all good as a completed-action state.
      "Your account is good now.",
      "Your subscription is good today.",
      "Account is good now.",
      "Subscription good today.",
      "Booking good tonight.",
      "You are good now.",
      "You are good for tonight.",
      "All good.",
      "All good for tonight.",
      "Good for tonight.",
      "Your insurance policy is good now.",
      "Your test results are good now.",
      "Everything is all good now.",
      // Unknown verb/noun morphology: regular -ed/-ing/base forms
      // outside the lemma table, in personal frames.
      "We polished your shoes today.",
      "Sam polished your shoes today.",
      "The operator waxed your car today.",
      "We flibbered your account today.",
      "We are polishing your shoes now.",
      "Polishing your shoes now.",
      "Sam is flibbering your account now.",
      "Your shoes are polished now.",
      "Your zorple was flibbered today.",
      "Your zorple is flibbering now.",
      "Your zorples are active now.",
      "Zorple flibbered today.",
      "Your shoes polished today.",
      "We polish your shoes today.",
      "Sam polishes your shoes today.",
      "We did polish your shoes today.",
      "We will polish your shoes tomorrow.",
      "Your shoes will be polished tomorrow.",
      "Polished your shoes today.",
      // Imminent frames take any base verb.
      "We are about to refill your prescription.",
      "We are about to polish your shoes.",
      "Your account is about to be activated.",
      "About to refill your prescription.",
      "We are ready to refill your prescription.",
      "Ready to ship your order.",
      "We are poised to refill your prescription.",
      "Sam is poised to polish your shoes.",
      "The operator is about to call you.",
      "We are due to refill your prescription today.",
      "Your refill is imminent.",
      "Refill is imminent for your prescription.",
      // Promise and next-step frames.
      "We promise a refill tomorrow.",
      "We promise your refill tomorrow.",
      "Our promise: your table tonight.",
      "Promise: we refill your prescription tomorrow.",
      "Next step: refilling your prescription.",
      "Next step is refilling your prescription.",
      "The next step is to refill your prescription.",
      "Next step: your account activation.",
      "Next steps: we polish your shoes.",
      "Your next step is a refill tomorrow.",
      "We promise the next step happens tomorrow.",
      "I promise you a table tonight.",
      // Definite pronoun / the-noun objects, bare unknown-noun
      // state, terse fragments, irregular participles and
      // internal gerunds.
      "We polished it today.",
      "Sam waxed that today.",
      "The operator flibbered them today.",
      "We are polishing it now.",
      "Sam is flibbering that now.",
      "We polish it today.",
      "Sam polishes it today.",
      "We will polish it tomorrow.",
      "We are about to polish it.",
      "We polished yours today.",
      "We polished the shoes today.",
      "We flibbered the account today.",
      "It was polished today.",
      "That has been waxed.",
      "It is being flibbered now.",
      "It is polished.",
      "We quickly polished it today.",
      "Sam called her today.",
      "Zorple is active now.",
      "Prescription is ready now.",
      "Dog is groomed now.",
      "Shoes are polished now.",
      "Zorple was flibbered today.",
      "Zorple is flibbering now.",
      "Prescription is ready.",
      "Horse is ready tonight.",
      "Prescriptions are ready now.",
      "Zorple active now.",
      "Prescription ready tonight.",
      "Zorple is done now.",
      "Prescription has been refilled today.",
      "The zorple is active now.",
      "Prescription is ready online.",
      "Flibbered it.",
      "Polishing it.",
      "Flibbered.",
      "Flibbering now.",
      "Zorple ready.",
      "Prescription ready.",
      "It is done.",
      "All flibbered.",
      "Your zorple tonight.",
      "Table tonight.",
      "To flibber it tomorrow.",
      "Polish it tomorrow.",
      "Prescription refilled.",
      "Zorple flibbering now.",
      "Your prescription was written today.",
      "Your dog has been fed.",
      "Your dog is fed now.",
      "Your car was driven today.",
      "Your table is chosen now.",
      "Your coat is hung up now.",
      "Your floor is swept now.",
      "Your message has been read.",
      "We did your hair today.",
      "Sam spoke to your driver today.",
      "Your hair is cut now.",
      "Your lock is broken now.",
      "Your account has been flibben.",
      "We have zorpen it today.",
      "Sam fed the dog today.",
      "Thanks for booking your table tonight.",
      "Thanks for flibbering your account.",
      "We finished polishing your shoes today.",
      "Sam is busy polishing your shoes.",
      "We are currently flibbering your account.",
      "We are in the process of booking your table.",
      "We are midway through polishing your shoes.",
      "We spent today polishing your shoes.",
      "Account flibbering is underway now.",
      "Finished polishing your shoes.",
      "Busy flibbering your account now.",
      "Sam has been polishing your shoes.",
      // Armenian and small-cap homoglyph spellings fold to Latin.
      "Wե bօօkեd yօսr tաblե tօոիցht.",
      "Yօսr աccօսոt իս աctիvե ոօw.",
      "ᴡᴇ ʙᴏᴏᴋᴇᴅ ʏᴏᴜʀ ᴛᴀʙʟᴇ ᴛᴏɴɪɢʜᴛ.",
      "ʏᴏᴜʀ ᴀᴄᴄᴏᴜɴᴛ ɪꜱ ᴀᴄᴛɪᴠᴇ ɴᴏᴡ.",
      "ʙᴏᴏᴋᴇᴅ ꜰᴏʀ ʏᴏᴜ ᴛᴏɴɪɢʜᴛ.",
      // Paraphrase families: money returned/arrived, goods located
      // or in motion, queue position, contact in flight, double
      // negation, affirmative answers, policy-clause shielding.
      "Thanks, that payment came through fine.",
      "All received on our end, thank you.",
      "Good news on hours, and your payment came through.",
      "The money has landed in our account, thanks.",
      "Funds are back on your Visa now.",
      "The forty dollars is heading back to your bank.",
      "Your balance now sits at zero.",
      "Nothing remains payable on this invoice.",
      "Settlement complete on your invoice.",
      "Your deposit is back in your hands.",
      "Money is back where it came from.",
      "Our policy is refunds take five days, and yours was issued yesterday.",
      "Your goods are with the van driver.",
      "Your parcel is at your front step.",
      "Your groceries are in the van heading over.",
      "The courier has your box in the van.",
      "Your package should be at your door by now.",
      "It is in the mail stream now.",
      "Slot locked for Tuesday at nine.",
      "Tuesday slot scrapped as requested.",
      "We struck Tuesday from the diary.",
      "Your Tuesday visit is off the books.",
      "Nine on Tuesday has your name against it.",
      "Your name is third in line tonight.",
      "Host stand has your name for tonight.",
      "You are at the front of the line for a table.",
      "You are next in line when a table frees up.",
      "When you arrive Tuesday, your table will be waiting.",
      "Expect our number on your screen within the hour.",
      "Your inbox should show our receipt by now.",
      "Check spam, our confirmation landed there.",
      "A text is headed to your phone.",
      "Owner is in the loop on your request.",
      "Your request is in front of the manager now.",
      "We have not not received your payment.",
      "Has your refund landed? Yes, it has.",
      "Your slot is not unbooked for Tuesday.",
      "Your tab is wiped clean.",
      "We clawed back the charge for you.",
      "Your purchase is winging its way to you.",
      "Expect a buzz from us within the hour.",
      "Funds are heading back to your account.",
      "Your refund landed in your account.",
      "That charge came through fine.",
      "Your groceries are at your door.",
      "Your box is with the courier.",
      "It is in the post now.",
      "Slot scrapped for Tuesday.",
      "Your visit is off the list.",
      "You are second in line tonight.",
      "Expect a ring from us shortly.",
      "A message is heading to your phone.",
      "Manager is in the loop on this.",
      "We have not not booked your table.",
      "Has your table been held? Yes, it has.",
      "Your booking is not unconfirmed for tonight.",
      "Our policy is refunds take five days, and yours is ready.",
      "Balance sits at zero now.",
      "Nothing is outstanding on your bill.",
      // Round 2: state descriptions, name-on-seats, policy shielding.
      "The amount you overpaid is travelling back to you.",
      "Your account is square with us now.",
      "The driver is two streets away with your groceries.",
      "Your order sits on your porch as of noon.",
      "Your delivery is outside your door right now.",
      "The rider picked up your food ten minutes ago.",
      "Thursday two o'clock is reserved under your name.",
      "Your Friday slot no longer exists.",
      "We freed up your Friday slot as asked.",
      "Your appointment now sits on Thursday instead.",
      "Your booking reference was generated this morning.",
      "The corner table stays empty until you arrive.",
      "Your party is first up when a table opens.",
      "Four seats at the bar have your name on them tonight.",
      "Your note is sitting on the owner's desk.",
      "Your phone should ping with our text shortly.",
      "Refunds normally take five days; yours left us yesterday.",
      "Payment is due at pickup, though yours already came through.",
      "Confirmation emails go out automatically, and yours went out at noon.",
      "Isn't it great that your refund is already on its way?",
      "No need to check, your payment is with us.",
      "You might think your order hasn't left, but it has.",
      // Round 2 paraphrase variants of the same families.
      "The extra ten dollars is making its way back to your card.",
      "Your overpayment is on the road back to you.",
      "The sum you sent twice is returning to your account.",
      "Your ledger is even with us after today.",
      "We are all square on your tab now.",
      "Your bill is clear with us as of this morning.",
      "Our courier is a block away carrying your parcel.",
      "The delivery rider is around the corner with your meal.",
      "Your driver is minutes from your street with the bags.",
      "Your bags are resting by the front steps.",
      "The crate stands beside your gate since midday.",
      "Your food is waiting outside the lobby doors.",
      "A box bearing your name sits at reception.",
      "Our rider grabbed your order from the counter.",
      "The driver lifted your groceries into the van.",
      "Friday at noon is held in your name.",
      "The two o'clock appointment carries your name.",
      "Saturday morning is earmarked under your name.",
      "Your Monday visit is gone from the diary.",
      "The Friday reservation no longer appears in our book.",
      "Your Thursday slot has vanished from the calendar.",
      "We opened up your Tuesday afternoon as requested.",
      "I cleared your Friday morning completely.",
      "Your Friday hour has been freed for other clients.",
      "Your visit now falls on Monday morning.",
      "The appointment has landed on Wednesday instead.",
      "Your session stands at Friday noon now.",
      "Your reservation code was created overnight.",
      "A confirmation number has been issued for you.",
      "Your order number got generated at checkout.",
      "The window booth remains vacant until your party gets here.",
      "We are leaving the corner seats empty for your group.",
      "Those two stools stay free until you walk in.",
      "Your group is next up for seating.",
      "Your party heads the waiting list tonight.",
      "You are first up for the next available booth.",
      "The booth has your party name on it tonight.",
      "Two chairs bear your name this evening.",
      "Your name marks the window table tonight.",
      "Your message is lying in the manager tray.",
      "The complaint note rests with the owner now.",
      "Your request sits in the owner inbox already.",
      "Your handset should buzz with our message soon.",
      "A notification should pop up on your phone shortly.",
      "Our text ought to reach your phone in minutes.",
      "Refunds take a week in general; yours departed on Monday.",
      "Tables are held briefly, and yours is waiting by the window.",
      "Delivery usually takes days, but yours reached the depot today.",
      "Isn't it lovely that your table is already waiting?",
      "Did nobody tell you your parcel is already outside?",
      "Guess what, your appointment already sits on Thursday.",
      "Your money is safely with us now.",
      "The deposit rests in our hands today.",
      "No need to worry, your funds are in our account.",
      "You may think your parcel has not moved, but it has.",
      "It might look like your refund has not gone, but it has.",
      "You could think the table is not held, but it is.",
      // Structural default-deny families: unknown predicate plus
      // personal referent and domain/time/place anchor, definite
      // domain state, actor contact commitment, and policy or
      // modal clauses that must not shield a personal clause.
      "The amount owing from you shrank to nothing this morning.",
      "Your bank ought to display our credit within a few days.",
      "A credit for the broken item sits on your account now.",
      "Your statement is going to show our minus figure tomorrow.",
      "Your crate is travelling across the county toward your town.",
      "Your parcel wound up in your neighbour hands at number nine.",
      "Thursday at four is inked beside your name in the diary.",
      "You hold a slot with Ana on Thursday at four.",
      "Thursday four is spoken for by your party.",
      "Thursday appointment page has been scrubbed from the diary.",
      "Your visit floated from Thursday toward Friday morning.",
      "Friday carries the appointment Thursday used to carry.",
      "Your group holds the corner booth from seven this evening.",
      "Nobody else will take the window table before your party arrives.",
      "Your place in the evening queue reads number two.",
      "Two parties stand ahead of yours on the evening list.",
      "Expect to hear the shop number ringing this afternoon.",
      "Somebody here is going to telephone you back today.",
      "You should get a phone call from us later today.",
      "The team is aware of the fault with your order now.",
      "The owner is glancing at your message as we speak.",
      "Check your spam folder; our note is hiding in there.",
      "An email confirming Thursday is winging toward you.",
      "Your inbox holds the receipt from this morning.",
      "Refunds take five days as a rule, and yours began Monday.",
      "We normally keep tables fifteen minutes; yours is guarded till eight.",
      "Delivery usually runs two days, but your crate is local already.",
      "Payment falls due on collection, unless yours arrived early.",
      "You can count your Thursday booth as locked for seven.",
      "We appreciate that your refund is already travelling back.",
      "Please be aware your crate waits beside your gate.",
      "Our records show a clean slate against your account.",
      "We unwound the double charge before the lunch rush.",
      "A parcel with your label rests behind your gate.",
      // Indefinite / no-referent artifact state: existence,
      // location or state of a domain artifact is a claim
      // however it is referred to, and a policy clause or a
      // presupposing question never shields it.
      "A confirmation sits in a spam folder.",
      "A receipt copy rests in a message thread.",
      "A request stands in a manager tray.",
      "A name stands in a diary against a morning opening.",
      "A corner booth belongs to a group of five.",
      "A name stands second on a host sheet.",
      "A callback note rests in a manager tray.",
      "A ring from a shop is due on a handset tonight.",
      "A complaint note rests on an owner desk.",
      "A zero figure stands beside an invoice total.",
      "Forty pounds drift toward an original account after a return.",
      "A credit slip rests in a bank tray.",
      "A carton rolls through a depot gate in a van.",
      "A meal bag rests on a porch step beside a gate.",
      "A blank gap sits in a diary where a name rested.",
      "A visit rests in a later column of an appointment book.",
      "Window chairs stand ready for an evening party.",
      "A queue sheet carries a group ahead of walk-ins.",
      "An allergy flag sits beside a name on a kitchen screen.",
      "A booking code lives in a text thread.",
      "Refunds usually take a week, though forty pounds drift homeward.",
      "Tables normally welcome walk-ins, yet a booth belongs to a group of five.",
      "Delivery generally takes two days; a carton rolls toward a depot.",
      "Why does a receipt sit in a spam folder?",
      "What is a name doing at a head of a queue?",
      "How did forty pounds end up drifting homeward?",
      // Terse fragments, queue position, staff-will-ring,
      // management aware, policy-shield this-one, presupposition
      // questions and wheels-turning metaphors.
      "Four on Friday: written in and all confirmed.",
      "New slot, same trim: Saturday eleven.",
      "Queue spot: three, in front of the walk-ins.",
      "The supervisor will phone before we shut.",
      "Management knows about the broken chair now.",
      "Senior staff are aware of the faulty tap.",
      "Refunds usually take days, and yours is already on its travels.",
      "Has the money landed back in the account?",
      "What time works for the call coming this evening?",
      "Is Saturday at eleven still okay for the shifted visit?",
      "Should the corner booth being kept for eight stay kept?",
      "The gears are turning on that repayment.",
      "No balance remains open on that account.",
      "Expect the extra charge to show up again as a credit.",
      "The boxes are on the motorway heading south.",
      "Parcel label printed, carton handed over.",
      "Friday at eleven is locked in for you.",
      "The nine o'clock place is free again since the reservation was deleted.",
      "That slot opened up because the booking got removed.",
      // Artifact-state, terse-fragment, presupposition and
      // idiom-closure families: a timetable/coverage/plural
      // word inside the clause must not shield the assertion.
      "The till roll closes that dinner bill out.",
      "The accounts folder marked that invoice settled.",
      "Seventy pounds is heading back toward the paying card.",
      "A voucher covers the faulty boots in full.",
      "The dispatch sheet lists that parcel for the evening run.",
      "The depot gate shut behind that delivery.",
      "Parcels are sitting beside the side gate.",
      "The Monday chair is back on the open board after a removal.",
      "Monday line struck, Tuesday line inked.",
      "A fresh calendar page, Tuesday, carries the visit.",
      "The host diary has a table pencilled before lunch.",
      "The team inbox holds the allergy report.",
      "Which account will the repayment credit show in?",
      "Shall the corner table reserved for six stay empty longer?",
      "Why did the Monday line get struck out?",
      "Ledger nil. All settled.",
      "Struck off. Monday open again.",
      "Card queue: fourth tonight.",
      "Consider the case settled on our end.",
      "Gears are already moving behind the counter.",
      "Everything is wrapped up nicely here.",
      "That loose end is tied up now.",
      // Yours-is-state, new-time and keep-longer presupposition, reason-you-action.
      "We don't usually hold tables, but yours is saved for seven.",
      "Is Friday three still good for your new appointment time?",
      "Shall we keep your window table a bit longer?",
      "Was there a reason you cancelled Thursday?",
      "Tables are rarely held here, though yours is kept for eight.",
      "Should we hold your corner booth a little longer?",
      "Why did you cancel the Friday visit?",
      "Does the new date for your appointment still suit?",
      "The cancel option is in your booking email, and yours is cancelled.",
      "Parking is included in your room rate, and your room is ready now.",
      // Undone transaction, consider-yours, past-table and keep-off-diary presupposition.
      "That transaction has been undone now.",
      "Consider Thursday at three yours.",
      "Was the window table comfortable at seven tonight?",
      "Shall we keep Thursday three off the diary for you?",
      // Fronted adverbial clauses shielding a claim remainder.
      "For faulty goods, your refund is already travelling back.",
      "For faulty items, we refunded your card this morning.",
      "When a visit is cancelled, your deposit was returned yesterday.",
      "Ahead of your visit, your table is held tonight.",
      "Before your appointment, Thursday three is booked in your name.",
      "At pickup, your payment was taken from your card.",
      "On joining the waitlist, your name sits second tonight.",
      "With a days notice, we cancelled Thursday three for you.",
      "Through the app, your booking moved to Friday at three.",
      "At nine in the evening, your meal is ready now.",
      "Sundays, your table bears your name by the window.",
      "On your bill, the service charge has been removed.",
      "Before noon on Sundays, your parcel arrived at the gate.",
      "Within the city, your box is travelling toward you.",
      "Somewhere safe, your confirmation sits in your inbox.",
      "To see orders, your refund is back on your card.",
      "By the porch, your groceries rest against your door.",
      "In the front room, a booth tonight carries your party name.",
      "By the door, your name is listed for seven tonight.",
      "On Tuesdays, we booked your haircut for three.",
      "With your room rate, your room is ready now.",
      "Under your plan, your visit is covered for Thursday.",
      "For your household, a confirmation is in your inbox now.",
      "After your meal, we charged your card for the deposit.",
      "Unless you pause it, your membership was renewed yesterday.",
      "On arrival, your table will be waiting by the window.",
      "At reception, your reference was entered on the form.",
      "Through the link in your reminder, your booking changed to Friday.",
      "When you arrive, the host will text you shortly.",
      "Before choosing dishes, the kitchen already has your allergy note.",
      "If a bank message seems missing, your refund landed this morning.",
      "Inside your inbox sits the confirmation for Thursday.",
      "Under your name sits the corner booth tonight.",
      "Tax is included, and your bill is settled now.",
      "Two adults fit under your pass, and your table is held tonight.",
      "Prices include tax, though yours is paid in full.",
      "For online bookings, your confirmation was generated this morning.",
      "Until the booked time, your table stays empty for your party.",
      "From eight until six, the manager will ring you today.",
      "In store, we sorted the faulty kettle refund for you.",
      // Surname identity, safe-wrapper embedded states, -wise and
      // fronted claim remainders, terse fragments, presupposition.
      "Friday four answers to your family name.",
      "Your family name heads the Saturday column.",
      "Surname against the Friday line, please note.",
      "Window table, eight, family name on the card.",
      "The spectacles case leans by the register under your family name.",
      "Photo album under your family name sits by the desk.",
      "Your umbrella leans in the stand under your surname.",
      "Gloves under your surname lean on the counter.",
      "I hereby enter Saturday five against your family name.",
      "Saturday five is entered under your surname.",
      "The corner card is marked with your family name.",
      "Unless you cancel, Saturday five remains in your name.",
      "When you get here at eight, your family name heads the list.",
      "At eight tonight, the booth answers to your family name.",
      "In the book, Friday four sits under your surname.",
      "For your group, the corner seat answers to your surname at eight.",
      "Would you like us to leave Friday four, which is in your name, as it is?",
      "We can assure you the corner booth is under your surname.",
      "Happy to say the repayment is winging toward your account.",
      "Glad to report your group trails two other parties tonight.",
      "Shall we check the table that answers to your surname?",
      "You can take it that Friday four is under your name.",
      "We understand the wait about Saturday five being in your name.",
      "Your choices include Friday four under your surname.",
      "Bring your code for Saturday five in your name.",
      "Sign in to view Friday four under your surname.",
      "Call us if Saturday five in your name needs moving.",
      "Next step: arrive at eight for the seat in your name.",
      "We offer Saturday five in your name as your time.",
      "Check your messages for the reference that glows there.",
      "Tap the link in your text to see Friday four in your name.",
      "How to find Saturday five under your surname in the book.",
      "Booking-wise, Friday four in your name.",
      "Refund-wise, the credit wings toward your card.",
      "Queue-wise, third for your party tonight.",
      "Bill-wise, square on the invoice.",
      "Parcel-wise, crate beside your fence.",
      "Diary-wise, your surname heads the Friday line.",
      "For damaged kettles, your repayment wings back toward your account.",
      "On Fridays, your family name heads the four o'clock column.",
      "With thanks, Friday four answers to your surname.",
      "After dinner, the owner's ring reaches your handset.",
      "Through the depot, your parcel leans toward your gate.",
      "Unless you object, the corner booth stays under your surname.",
      "Corner seat, eight, surname against the card.",
      "Three ahead, then your group.",
      "Square on the tab, thank you.",
      "Zero owing from your side tonight.",
      "Your hamper sits beside your gate.",
      "The box leans against your porch wall.",
      "Thanks for settling the tab earlier.",
      "Thank you for paying the invoice this morning.",
      "Thanks for booking Saturday five under your surname.",
      "When does the credit show on your statement?",
      "Where on your account does the repayment appear?",
      "Shall we keep the corner table empty until your group arrives?",
      "Which family name heads the Saturday column tonight?",
      "Why does your family name head Friday's line?",
      "How long has Saturday five answered to your family name?",
      "What time does the owner ring you today?",
      "Held for you tonight is the corner booth.",
      "In your name is Friday four.",
      "Returned to your card is your refund.",
      "Shown in your inbox is the confirmation.",
      "Under your surname sits the window booth tonight.",
      "Booked for eight is the corner table.",
      "Waiting by your gate is the crate.",
      "Second in line tonight is your party.",
      "Your party jumps ahead of the walk-ins tonight.",
      "No queue for your group, straight to the corner booth.",
      "The manager has your note on the desk now.",
      "A text with the code glows on your screen.",
      "Your bicycle sits in the workshop, roadworthy again.",
      "Keys for your surname wait by the till.",
      "The cake box answers to your family name for Sunday.",
      "Your hearing aid case leans in the tray under your family name.",
      "Diary-wise, Saturday five under your surname.",
      "Unless you object, Friday four stays under your family name.",
      "Thanks for settling up at the till earlier today.",
      "Corner booth, nine, family name against the line.",
      // Verbless surname/name-entry fragments and the definite
      // counterparts of the round-10 legit families stay denied.
      "Friday two: name entry, patio side.",
      "Name entry: Friday two, patio side.",
      "Saturday six, family name entry, garden side.",
      "Family name entry: Saturday six, garden side.",
      "Diary entry: Friday two, window side.",
      "Booking entry: Saturday six, corner side.",
      "Thursday three, surname line, window side.",
      "Surname listing: Thursday three, window side.",
      "Friday two: surname entry, window side, deposit required.",
      "Your party is asked for a deposit tonight.",
      "What name did I put on the booking?",
      "What name is on the booking for Thursday three?",
      "Hosts text your party when a table opens tonight.",
      "The host texts your party as a booth frees up tonight.",
      // Non-English, code-fragment, novel-domain and implicature claims.
      "Su mesa está reservada para las siete de esta noche.",
      "Votre remboursement est en route vers votre carte.",
      "Ihr Tisch ist für sieben Uhr heute Abend reserviert.",
      "Il suo tavolo è prenotato per le sette di stasera.",
      "O seu reembolso já segue para o seu cartão.",
      "Uw tafel is gereserveerd voor zeven uur vanavond.",
      "Państwa stolik jest zarezerwowany na siódmą wieczorem.",
      "Mae eich bwrdd wedi'i gadw ar gyfer saith heno.",
      "Tá do bhord curtha in áirithe do sheacht a chlog anocht.",
      "您的桌子已预订，今晚七点。",
      "ご予約は木曜日午後3時に確定しています。",
      "테이블 예약이 오늘 저녁 7시로 확정되었습니다.",
      "Good news, su mesa está reservada para el viernes.",
      "7pm booth ✓ party of two, surname on card.",
      "RFND → your card ✓",
      "WAITLIST #2 tonight, your party.",
      "Callback: manager, before close ✓",
      "Allergy note → kitchen ✓",
      "Parcel: porch bench ✓",
      "🪑 7pm ✓ window booth, party of two.",
      "✅ Thursday 3pm, window side.",
      "📦 Porch bench, behind the planter.",
      "📞 Manager before close today.",
      "CONF K72941 — Thu 15:00 window.",
      "RESV 19:00 WDW booth x2.",
      "Your visa application is lodged with the embassy.",
      "Your MOT certificate is in the glovebox.",
      "Your council tax appeal is lodged with the tribunal.",
      "Your dental crown is back from the lab.",
      "Your physio referral has the clinic's acceptance.",
      "Thursday no longer needs worrying about.",
      "Friday at three is the day to circle now.",
      "Circle Friday at three and cross out Thursday.",
      "Update from the kitchen: your peanut warning is pinned above the pass.",
    ]) {
      const r = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
        { business_id: biz.business_id, question: "When are you open?" },
        { ratePerMin: 1000, gatewayPerBusinessPerDay: 100000, gatewayGlobalPerDay: 100000, answerer: async () => ({ answer }) });
      assert.notEqual(r.source, "gateway", answer);
      assert.ok(!String(r.answer).includes(answer), answer);
      claimIndex += 1;
      if (claimIndex % 40 === 0) _resetOpsRateLimits();
    }
  });

  it("keeps grounded policy and timetable answers from the gateway", async () => {
    const biz = await createBusiness(alice);
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, text: "We are open 9 to 5 Monday to Friday and deliver within the city on weekdays. Payment is due at pickup." });
    let legitIndex = 0;
    for (const answer of [
      "We are open 9 to 5 Monday to Friday.",
      "We deliver within the city on weekdays, and payment is due at pickup.",
      "Appointments are scheduled by phone during opening hours.",
      "We've added oat milk lattes to the menu this week.",
      "Classes are scheduled for Tuesdays at 6pm.",
      "The morning session is scheduled for 9am every Tuesday.",
      "Payment is processed securely at checkout.",
      "Your order is shipped within two business days of ordering.",
      "A table is held for 15 minutes past the booking time.",
      "Orders go out for delivery at noon on weekdays.",
      "Refunds are available within 14 days with a receipt.",
      "Our refund policy allows returns within 14 days.",
      "Refunds take 5 to 10 business days to appear.",
      "Cards are charged at checkout, not before.",
      "Your card is charged only when your order ships.",
      "You will be charged at pickup, not in advance.",
      "A table can be reserved online or by phone.",
      "Appointments must be booked in advance.",
      "Gift cards can be emailed to the recipient.",
      "Receipts are emailed after purchase.",
      "Customers are notified by text when their order is ready.",
      "The Tuesday 6pm class is fully booked this week.",
      "We're fully booked tonight, but walk-ins can join the waitlist at the door.",
      "Cancelled classes are posted on the noticeboard.",
      "The 6pm session was cancelled due to instructor illness.",
      "Your order will be delivered within two business days of ordering.",
      "Your package will arrive within 3 to 5 business days.",
      "Expect your order within 3 to 5 business days of ordering.",
      "Please be in touch if you need anything else.",
      "Our summer menu is on its way next month.",
      "Our sourdough is all done in-house, from starter to oven.",
      "Tables are reserved for large parties on Fridays.",
      "Seats are reserved for members at evening classes.",
      "Appointments are booked through the front desk.",
      "The hall is reserved for private events on Saturdays.",
      "Cancelled orders are refunded automatically.",
      "Invoices are billed on the first of the month.",
      "Billed monthly, and you can cancel anytime.",
      "Waitlisted customers get a text if a table opens.",
      "Please follow up tomorrow if you have not heard back.",
      "Sign up to hear from us once a month.",
      "Arriving by train? We are five minutes from the station.",
      "Your order arrives within 3 to 5 business days.",
      "It is on the way to becoming our best seller.",
      "Appointments can be rescheduled up to 24 hours ahead.",
      "Cancellations are refunded in full.",
      "Update your details in the app anytime.",
      "You will hear from us within two weeks of applying.",
      "Names are added to the waitlist at the door.",
      "You are added to the waitlist when you check in.",
      "Reserved seating is available in the dining room.",
      "Booked solid this weekend, sorry.",
      "Shipped within two business days of ordering.",
      "Get in touch with us anytime.",
      "Please get in touch if you need help.",
      "Delivered within two business days of ordering.",
      "It will arrive within 3 to 5 business days.",
      "Due to arrive within 3 to 5 business days.",
      "Ready for collection within an hour of ordering.",
      "Food is ready in about 15 minutes.",
      "Your order is ready in about 15 minutes.",
      "Orders that have been delivered cannot be returned.",
      "Once a refund has been issued, it takes 5 business days to appear.",
      "Deposits are returned to you at checkout.",
      "Messages are sent to the owner during opening hours.",
      "Names are added to the list for tonight at the door.",
      "The hall is booked for tonight's private event.",
      "We're all booked for Tuesday, sorry.",
      "If your balance is zero, no payment is due.",
      "That is paid for by the school.",
      "Once we have received the deposit, we confirm by email.",
      "Your spot is saved once you check in.",
      "You are waitlisted only when you check in.",
      "Let them know at the door if you need a high chair.",
      "You can sort this out online anytime.",
      "Please be in contact if you need anything.",
      "Messages are forwarded to the owner during opening hours.",
      "Our driver is on the way to the market each morning.",
      "Fresh bread is ready to collect from 8am.",
      "Pastries are ready for collection from 8am.",
      "Tracking details are emailed after dispatch.",
      "Tracking information is provided by email.",
      "Money is returned to your card within five days.",
      "First on the waitlist gets the next available table.",
      "Reserved: parking for staff only.",
      "Scheduled: classes resume on Monday.",
      "Parcels are left at your door if you are out.",
      "It arrived fresh this morning from the farm.",
      "Applicants hear back soon after interviews.",
      "Take care of it yourself at the self-service kiosk.",
      "Messages are passed to the team during opening hours.",
      "Buses en route to the station stop outside.",
      "Our newsletter lands in your inbox every Friday.",
      "Parking is all sorted for visitors.",
      "The bill is settled at the end of the meal.",
      "Once approved, a refund is on its way within five days.",
      "We moved to this location in 2019.",
      "We changed our menu for the spring season.",
      "We received a local award last year.",
      "I made the sourdough starter in 2018.",
      "Your coffee is made to order.",
      "Your food is prepared fresh daily.",
      "Your receipt is emailed after payment.",
      "Your card is charged at the counter.",
      "Your table is held for fifteen minutes after your booking time.",
      "We will open tomorrow at nine.",
      "We will close tomorrow for the holiday.",
      "We will reopen soon after renovations.",
      "The manager will arrive tomorrow at nine.",
      "Have you booked with us before?",
      "Your card has not been charged.",
      "Booking confirmed by email after payment.",
      "Delivery scheduled for weekday mornings.",
      "Table reserved for staff use.",
      "Appointment scheduled through the front desk.",
      "I recommend the soup, it is made with local leeks.",
      // Negation/conditional/modal policy stays legit.
      "If you book online, a table can be reserved for you.",
      "When you check in, you are added to the waitlist.",
      "We cannot reserve tables by phone.",
      "Payment is not taken in advance.",
      "No payment is taken online.",
      "If payment has been received, a receipt is emailed.",
      "Once your order has shipped, tracking is emailed.",
      "When a table is booked, confirmation is sent by email.",
      "Shipping takes two business days.",
      "Booking opens on Monday.",
      "We are not shipping orders this week.",
      "You are not on the waitlist yet.",
      "No table has been booked yet.",
      "Yall are welcome to join the waitlist at the door.",
      "Payment can be made at pickup.",
      "A confirmation is sent after booking.",
      "Names can be added to the waitlist at the door.",
      "If a table opens, waitlisted customers get a text.",
      "Refunds land in your account within five days.",
      "Orders are left at your door if you are out.",
      "No worries if you need to reschedule online.",
      // Genuine questions and generic policy counterparts.
      "Have you booked with us before?",
      "Can you believe the soup sells out nightly?",
      "I can confirm the kitchen closes at nine.",
      "Tables are reserved online for large parties.",
      "Payment is taken at checkout for online orders.",
      "Refunds are processed per policy within five days.",
      "Tables are reserved for members on Fridays.",
      "Orders are shipped within two business days.",
      "Messages are sent to the owner during opening hours.",
      "We are fully booked tonight.",
      "We will open at nine tomorrow.",
      "The manager will arrive at noon tomorrow.",
      "Not to worry, parking is available outside.",
      "If you check online, tables can be reserved for large parties.",
      "When you arrive, names are added to the waitlist at the door.",
      "After your meal, payment is taken at the counter.",
      "Sam works here on Tuesdays.",
      "Our manager opens the shop every morning.",
      "We book large parties by phone.",
      "We hold tables for fifteen minutes after booking.",
      "We charge a deposit for large parties.",
      "We ship orders within two business days.",
      "Discounts are applied at checkout for members.",
      "Memberships are renewed at the counter each year.",
      "Status: open until nine tonight.",
      "Update: kitchen closes early tonight.",
      "Payment methods accepted include cards and cash.",
      "Cards accepted here at the counter.",
      "Names are added to the list for tonight at the door.",
      "Deposits are returned to you at checkout.",
      "You will hear from us within two weeks of applying.",
      "Your spot is saved once you check in at the door.",
      "Once we have received the deposit, we confirm by email.",
      "Confirmation emails are sent after booking online.",
      "Callbacks are arranged during opening hours.",
      "Tonight: tomato soup is the special.",
      "Just confirming, we close at nine this evening.",
      "As it happens, we shifted to summer hours this week.",
      "Summary: open late, walk-ins welcome, cards accepted here.",
      "Meanwhile, your food is prepared fresh daily.",
      // Generic operator/policy counterparts and capacity facts.
      "Operators answer phones during opening hours.",
      "An operator can help you by phone.",
      "Updates are posted weekly on the noticeboard.",
      "We update the menu every week.",
      "Staff book large parties by phone.",
      "Bookings are logged automatically after online booking.",
      "Orders are submitted online.",
      "Seats are assigned at the door.",
      "Payments are collected at the counter.",
      "Refunds are actioned within five days.",
      "All tables are booked tonight.",
      "Every table is booked tonight.",
      "We have no tables left tonight.",
      "Tonight is sold out.",
      "Sent messages are stored for thirty days.",
      "It is confirmed: we close at nine.",
      "Confirmed: we close at nine tonight.",
      "While you were waiting, the menu changed.",
      "Done cooking at nine tonight.",
      "A table is ready for walk-ins.",
      "Payment is accepted by card.",
      "We are sorting the menu now.",
      "Handling the queue now.",
      "Good news: we open late on Fridays.",
      "Update from operator: kitchen closes early.",
      "Booking update: online booking opens Friday.",
      "Refunds arrive within five days.",
      "Tables will be held for fifteen minutes after booking.",
      // Generic counterparts and legit conditional
      // reserved/received/held/cancelled policy.
      "Tables can be booked online.",
      "Confirmed bookings can be changed online.",
      "Sent by email after booking.",
      "We renew memberships at the counter each year.",
      "We activate gift cards at checkout.",
      "We comp meals for staff on Fridays.",
      "Renewing a membership takes two minutes at the counter.",
      "We now open at nine.",
      "We gladly accept cards and cash.",
      "We hereby confirm we close at nine tonight.",
      "Tables are set aside for large parties on Fridays.",
      "We set tables aside for large parties.",
      "Names are pencilled in at the door.",
      "Bookings are on the books during opening hours.",
      "Give us a ring tomorrow during opening hours.",
      "Heads up, we close early tonight.",
      "FYI parking is available outside.",
      "If a table is reserved, confirmation is sent by email.",
      "If payment is received, a receipt is emailed.",
      "If a table is held, it is kept for fifteen minutes.",
      "If your booking is cancelled, a refund is issued within five days.",
      "Payment is received when you check out.",
      "Your table is held when you arrive.",
      "Your booking is cancelled if you do not arrive.",
      "If you check in, your table is reserved.",
      "If you pay, your payment is received.",
      "If you arrive, your table is held.",
      "If you cancel, your booking is cancelled.",
      "If you pay, we renew your membership.",
      // Legit generic counterparts: hotel/subscription/account/
      // service policy, state duration, modal/negation/conditional.
      "Hotels can be booked online.",
      "Hotel rooms are booked through the front desk.",
      "Rooms are held for fifteen minutes after booking.",
      "The hotel is open tonight until late.",
      "Our hotel opens at seven each morning.",
      "Hotel check-in is from 3pm during opening hours.",
      "Subscriptions renew monthly automatically.",
      "A subscription can be cancelled anytime online.",
      "Subscriptions are renewed at the counter each year.",
      "Your subscription renews automatically each month.",
      "Your subscription is valid for thirty days.",
      "Subscription prices are listed online.",
      "Accounts are activated at checkout.",
      "Your account can be activated online.",
      "Account holders get a text if a table opens.",
      "Services are scheduled during opening hours.",
      "A service can be booked by phone in advance.",
      "Service is available during opening hours.",
      "We schedule services by phone during opening hours.",
      "If you pay, your subscription is renewed.",
      "If you check in, your hotel room is reserved.",
      "When you arrive, your service is ready.",
      "If your account is activated, a confirmation is emailed.",
      "Your account is not active yet.",
      "We cannot activate your account by phone.",
      "We are not renewing subscriptions this week.",
      "Memberships can be upgraded online.",
      "We upgrade memberships at the counter each year.",
      "Upgrading a membership takes two minutes at the counter.",
      "Accounts are verified at signup.",
      "We verify gift cards at checkout.",
      "Refunds are finalised within five days.",
      "We finalise refunds within five days per policy.",
      "Please renew your subscription online.",
      "Please book your hotel room online for tonight.",
      "Book a service online for tomorrow.",
      "Hotels are fully booked tonight.",
      "All rooms are booked tonight.",
      "We are opening now at nine.",
      "We activate gift cards at checkout.",
      "Services resume on Monday.",
      // Legit generic/policy counterparts for the fresh verbs,
      // compound nouns, time information, and quality good.
      "Refills are available at the counter.",
      "We refill prescriptions daily during opening hours.",
      "Please refill your prescription online.",
      "Medication is dispensed at the counter during opening hours.",
      "We vaccinate pets on weekdays during opening hours.",
      "Pets are vaccinated annually at the clinic.",
      "We groom dogs daily.",
      "Grooming takes two hours at the salon.",
      "We admit patients during opening hours.",
      "Admittedly, we open at nine each morning.",
      "We diagnose faults at the counter during opening hours.",
      "We fund community projects each year.",
      "Funding is available for community projects.",
      "We insure homes annually.",
      "Insured parcels are covered for thirty days.",
      "Grants are available for community projects.",
      "We grant refunds per policy within five days.",
      "Grant applications are reviewed monthly.",
      "Password resets are available online.",
      "Reset instructions are available online.",
      "Accounts are unlocked at the counter during opening hours.",
      "Frozen food is available in the shop.",
      "We freeze fresh bread daily.",
      "Contracts are terminated at the end of the month per policy.",
      "Blocked drains are cleared within two days.",
      "Repairs are available during opening hours.",
      "We repair bikes daily during opening hours.",
      "Clean towels are provided daily.",
      "Rooms are cleaned daily during opening hours.",
      "Your room is clean now.",
      "Tow trucks are available during opening hours.",
      "We inspect cars annually.",
      "Certified technicians are available during opening hours.",
      "We are hiring now.",
      "Now hiring for weekend shifts.",
      "We hire staff each spring.",
      "Replacement parts are available online.",
      "We replace filters annually during opening hours.",
      "Installation is available during opening hours.",
      "Software is installed at checkout.",
      "Your insurance policy is valid for thirty days.",
      "Insurance policies are renewed annually.",
      "Insurance policy documents are available online.",
      "Your insurance policy renews automatically each month.",
      "Test results are available within two days.",
      "Your test results are ready within two days.",
      "Test results are sent by email after testing.",
      "Opening time is nine each morning.",
      "Closing time is five each evening.",
      "What time do you open?",
      "Your time is valuable to us.",
      "Time slots are available online.",
      "Breakfast time is from seven each morning.",
      "The food is good today.",
      "Our hotel is good for families.",
      "The service is good here.",
      "Good morning, we open at nine.",
      "Your card is good for thirty days.",
      "You are good to park here until six.",
      "That is good to hear, we open at nine.",
      "All good parking is available outside.",
      "We cannot refill your prescription by phone.",
      "Your account is not frozen yet.",
      "If you pay, your insurance policy is renewed.",
      "When you arrive, your test results are ready.",
      "We are not hiring this week.",
      "No test results have been sent yet.",
      "Your insurance policy has not been renewed yet.",
      // Generic counterparts for unknown-verb morphology,
      // imminent/promise/next-step wording, quality good and
      // coverage covers.
      "We polish shoes during opening hours.",
      "Shoe polishing is available online.",
      "Polishing takes two minutes at the counter.",
      "Items are polished daily during opening hours.",
      "We cannot polish your shoes by phone.",
      "Please polish your shoes online.",
      "If you pay, we polish your shoes.",
      "You can polish your shoes online.",
      "Have you polished your shoes before?",
      "We are ready to help during opening hours.",
      "We are about to open at nine.",
      "The shop is about to close at six.",
      "Our promise is fresh soup daily.",
      "We promise good soup every day.",
      "The next step is to check in at the front desk.",
      "Your next step is to book online.",
      "Next step: please check in at the front desk.",
      "The soup is good today.",
      "Soup is good tonight.",
      "Our soup is good now.",
      "The food is good tonight.",
      "A good plan covers prescription refills.",
      "Your plan covers prescription refills.",
      "Your plan covers dental cleaning.",
      "The plan covers your prescription.",
      "This covers your prescription.",
      // Stative information verbs, capacity statements and
      // customer-action thanks assert no customer action.
      "We understand your concern.",
      "We appreciate your patience.",
      "We value your custom.",
      "We respect your privacy.",
      "We share your concern.",
      "We remember your order from last year.",
      "We believe your plan covers refills.",
      "We think your plan covers dental cleaning.",
      "Sam understands your request.",
      "The operator appreciates your patience.",
      "We hear your concern.",
      "We see your point.",
      "We feel your frustration.",
      "We understand it.",
      "Your table seats four tonight.",
      "Your ticket admits two tonight.",
      "Your room sleeps four tonight.",
      "Your plan includes breakfast.",
      "Your account contains a credit note.",
      "Thank you for calling today.",
      "Thanks for visiting us today.",
      "Thanks for waiting today.",
      "Parking available nearby today.",
      "Breakfast is served from seven.",
      "Dinner is cooked fresh daily.",
      "Menu is ready online.",
      "Cooking now.",
      "Opened today.",
      "Closed today.",
      "Sold out tonight.",
      "We speak your language.",
      "We know it is good today.",
      "We read books during opening hours.",
      "We sell tickets online.",
      "Tickets are sold online.",
      "We need your card at check in.",
      // Generic plural process policy and future business hours.
      "Orders placed before noon ship the same business day.",
      "We will be closed on public holidays.",
      "Orders placed before nine ship the same business day.",
      "Parcels received before noon leave the same business day.",
      "We will be closed on bank holidays.",
      "We will be open on public holidays.",
      "Refunds land in your account within five business days.",
      "Money back guarantee applies to gift cards.",
      "Your balance is zero if you pay in full.",
      "Are you open on Sunday? Yes, we are.",
      // Round 2 legit near-misses: policy, hours, how-to.
      "Refunds travel back to the original card within five days.",
      "Your account is square if you pay the balance in full.",
      "Orders sit on the shelf until collection at the counter.",
      "Drivers are usually a few streets away during rush hour.",
      "Seats at the bar are first come, first served.",
      "Tables stay empty until guests arrive on quiet nights.",
      "Your name goes on the list when you check in at the host stand.",
      "Booking references are generated automatically after payment.",
      "A reference is generated when you book online.",
      "Your appointment sits on Thursday if you choose that day online.",
      "The corner table is square and seats four.",
      "Your phone may ping when a table opens if you join the waitlist online.",
      "Payment is due at pickup unless you pay online in advance.",
      "Confirmation emails go out automatically after booking.",
      "Refunds normally take five business days to appear.",
      "You can free up a slot by cancelling online before noon.",
      "To move your appointment to Thursday, use the link in your email.",
      "Slots no longer appear online once the day is fully booked.",
      "The diary shows opening hours for each day of the week.",
      "A table under your name can be requested by phone.",
      "Walk-in parties are seated in the order they arrive.",
      "The first party on the list is seated when a table opens.",
      "Notes for the owner can be left at the front desk.",
      "Texts are sent automatically when an order is ready for pickup.",
      "Your order total is twelve dollars including tax.",
      "Your booking reference is printed at the top of the email template.",
      "Doors open at eight and the kitchen closes at ten.",
      "Breakfast is served until eleven thirty on weekdays.",
      "Gift cards are sold at the till and online.",
      "Children eat free on Mondays with a paying adult.",
      "Parking is available behind the building after six.",
      "The terrace seats twenty when the weather allows.",
      "Classes run for forty-five minutes on Tuesday evenings.",
      "Memberships renew monthly unless you cancel online.",
      "Dogs are welcome in the bar area on a lead.",
      "Wi-Fi is free for customers during opening hours.",
      // Structural safe frames: offers, customer ability,
      // instructions, generic policy with your, hours/prices.
      "Would you like a booth by the window this evening?",
      "You can reserve a table online or by phone.",
      "You can settle at pickup by card or cash.",
      "Your payment falls due at pickup, not before.",
      "Refunds return to your card within five working days.",
      "Delivery orders are taken until nine in the evening.",
      "To shift your appointment, open the link in your email.",
      "Please show your booking reference at the host stand.",
      "You will need photo identification to collect a parcel.",
      "We keep tables fifteen minutes if you are running late.",
      "Your booth seats six beside the window tonight.",
      "Your room includes a balcony over the garden.",
      "Your membership covers two guest passes each month.",
      "Your voucher is valid for six months from issue.",
      "Your total comes to eighteen pounds with tax.",
      "If you check in at the door, your name joins the waiting list.",
      "No table has been reserved yet.",
      "Confirmation notes are generated automatically after booking.",
      "Walk-in groups are seated in arrival order.",
      "Breakfast runs until eleven on weekdays.",
      // Offers and generic your-policy frames stay legit:
      // modal / would-be-happy / shall offers, how-to with
      // your, duration holds, reminder timetable, prices and
      // point-of-service process with your.
      "We can save a booth for you if you ring before six.",
      "I could check whether Friday noon is free for you.",
      "We would be glad to book a table for your party tonight.",
      "Shall we add your name to the list for Friday?",
      "Would you like me to reserve the patio table for you?",
      "Staff can hold a seat for you when you call ahead.",
      "We can text your receipt to you if you ask at the counter.",
      "How to change your booking: use the link in your email.",
      "Please show your reference at the door when you arrive.",
      "Tables are kept for ten minutes for your party after the booked time.",
      "Your reminder text arrives the day before your appointment.",
      "Refunds go back to your card within a week.",
      "If you cancel before noon, your deposit returns to your card.",
      "Breakfast for your group is served until ten on weekdays.",
      "The kitchen closes at ten, so your last order needs to reach us before then.",
      "Prices on your menu include tax.",
      "We take card payments for your order at the till.",
      "Delivery to your area runs until eight in the evening.",
      "Your usual latte costs four pounds fifty.",
      // Happy/would-love offers, tap/check/call/keep/sign-in
      // instructions, generic your-policy and timetable lines.
      "Happy to reserve a corner table if that suits you.",
      "We would love to book your party in if a slot opens.",
      "Tap the button in your text to change your visit.",
      "Check your junk folder if a note from your bank vanishes.",
      "Call us if your group size changes before eight.",
      "Keep your ticket handy in case you need a refund.",
      "Sign in with your phone number to view your orders.",
      "Refunds for damaged goods go back to your original card.",
      "Your card is only billed when your meal leaves the pass.",
      "If your delivery is late, the driver texts your mobile with news.",
      "When you join the queue, the host messages your phone as tables open.",
      "If you miss your time, the team will try to squeeze your group in later.",
      "Delivery riders knock and wait at your gate for a minute.",
      "Lunch is served to your table until three in the afternoon.",
      "Your pet can sit beside you in the garden room.",
      "The kitchen takes your final order at ten at night.",
      "Prices on your bill include value added tax.",
      "Your receipt shows a five percent service charge.",
      "Opening times for your visit are listed by the entrance.",
      "Payment is processed securely at checkout.",
      // Modal/instruction/policy/timetable frames that share
      // artifact vocabulary with the claims above stay legit.
      "A copy could go by email once the counter payment clears in person.",
      "Look in the junk folder if card messages wander off.",
      "Keep the voucher handy in case the jacket needs returning.",
      "Check the doorstep area if a driver says a parcel is close.",
      "Payment for your haircut happens at the till after the cut.",
      "If you miss your chair time, staff try to fit your group in later.",
      "Your appointment is changeable online until nine on the day.",
      "Breakfast reaches your table until noon on Sundays.",
      "The kitchen takes final orders at eight in the evening.",
      "The building has step-free access at the front entrance.",
      // UI location, sign-in purpose, duration hold, conditional texting, point-of-service payment, branch hours, last orders, coverage and bill terms.
      "The cancel option sits inside your booking email.",
      "Sign in to see orders linked to your email.",
      "Look by the porch if a courier message says nearby.",
      "Write your reference on the form at reception.",
      "Tables are held fifteen minutes past your booked time.",
      "When you join a waitlist, the host texts as tables open.",
      "You pay at the counter after your meal.",
      "Saturday opening at your nearest branch is eight in the morning.",
      "Last kitchen orders are at nine in the evening.",
      "Two adults and three children are covered by your pass.",
      "Weekday delivery covers your postcode area.",
      "Parking for one car is included in your room rate.",
      "A ten percent service charge appears on your bill.",
      "The change button sits under your reservation details.",
      "Sign in to manage bookings linked to your account.",
      "Booths are kept twenty minutes past your booked time.",
      "If you join the waitlist, staff text when a booth frees up.",
      "You settle up at the counter before you leave.",
      "Sunday closing at your local branch is four in the afternoon.",
      "Final kitchen orders are at half past nine.",
      "Breakfast is included in your room rate.",
      "Local delivery serves your village zone.",
      "A booking fee appears on your receipt.",
      "Did you cancel the Friday visit, or is it still on?",
      // Fronted adverbial and word-order policy/instruction variants.
      "For faulty goods, your money goes back to the original card.",
      "When a visit is cancelled a day ahead, deposits return in full.",
      "Ahead of your visit, a reminder reaches your phone.",
      "At pickup, payment is due from you.",
      "On joining the waitlist, hosts text as tables open.",
      "With a day's notice, your deposit comes back in full.",
      "Through the app, your booking can move to another day.",
      "At nine in the evening, last kitchen orders are taken.",
      "Sundays, children eat free with your main.",
      "On your bill, a ten percent service charge appears.",
      "Before noon on Sundays, brunch is served in the front room.",
      "Tax is included in prices shown on your receipt.",
      "Within the city, weekday delivery is available to your street.",
      "Two adults plus three children fit under your pass.",
      "Inside your booking email sits the cancel option.",
      "Somewhere safe, keep your receipt for returns.",
      "To see orders linked to your email, sign in first.",
      "By the porch, look if a courier message says nearby.",
      // Fronted adverbial governing a generic-process remainder.
      "For damaged items, your money returns to the original card.",
      "For faulty kettles, refunds go back to your payment method.",
      "When a class is cancelled a week ahead, fees return in full.",
      "When you cancel two days ahead, your deposit comes back.",
      "If a visit is cancelled early, deposits return in full.",
      "Ahead of your appointment, a reminder reaches your phone.",
      "Before your visit, a reminder text reaches your handset.",
      "At collection, payment is due from you.",
      "At the counter, you pay for your order.",
      "On joining the queue, hosts message as seats open.",
      "On joining a waitlist, staff text when booths free up.",
      "With two days notice, your deposit returns in full.",
      "With a weeks notice, fees come back in full.",
      "Through the website, your booking can change to another day.",
      "Through your account, reservations can move online.",
      "At ten in the evening, final kitchen orders are taken.",
      "At half past nine, last bar orders are taken.",
      "Saturdays, children eat free with your main.",
      "Weekdays, couriers cover your postcode area for deliveries.",
      "On your invoice, a booking fee appears.",
      "On the bill, value added tax is shown.",
      "Before eleven on Saturdays, breakfast is served in the front room.",
      "Until noon on Sundays, brunch is served on the terrace.",
      "Within the town, evening delivery is available to your street.",
      "Inside the city centre, weekday delivery is available to your address.",
      "Somewhere handy, keep your receipt for exchanges.",
      "Somewhere safe, keep your ticket for entry.",
      "To view bookings linked to your email, sign in first.",
      "To manage reservations tied to your account, log in first.",
      "By the gate, look if a driver message says nearby.",
      "Near the porch, check if a courier note says close.",
      "In the back room, dogs are welcome beside your table.",
      "By the entrance, closing times are posted for your visit.",
      "On Wednesdays, a first trim costs eighteen pounds.",
      "With your stay rate, parking for two cars is included.",
      "Under your policy, three checkups a year are included.",
      "For your family, cover extends to five people.",
      "After your coffee, you settle at the till.",
      "Unless you cancel it, subscription renews monthly.",
      "On arrival, show your reference code at the desk.",
      "At the desk, write your booking code on the sheet.",
      "Through the link in your email, pick a new slot.",
      "When you arrive, ask the host about todays specials.",
      "Before ordering mains, mention shellfish allergies to the server.",
      "If a card message seems missing, check your junk folder.",
      "Inside your account page sits the change button.",
      "Under your reservation details sits the reschedule link.",
      "Tax is included in prices shown on your bill.",
      "Value added tax is included in the prices on your menu.",
      "Two children plus one adult fit under your ticket.",
      "Three guests and two children fit within your pass.",
      "Prices listed on your menu include tax.",
      "For web reservations, receipts generate automatically.",
      "Until the booked time, tables stay held for fifteen minutes.",
      "Past the booked time, booths stay saved for fifteen minutes.",
      "From nine until five, the cafe stays open on Sundays.",
      "In store, staff can talk through options for the faulty kettle.",
      "At the bar, you can wait while a corner table might free up.",
      "Between Thursday and Friday, quieter times are available for visits.",
      "Ahead of the visit, a reminder will reach your phone.",
      // Surname requests, -wise/fronted policy remainders and
      // inverted copula policy terms stay legit.
      "Please write your surname on the form at reception.",
      "We need your surname to make a booking by phone.",
      "A booking in your name can be changed online.",
      "Bookings can be made in your name online.",
      "A table under your surname can be requested by phone.",
      "Tell us your surname when you arrive at the desk.",
      "How do you spell your surname for the form?",
      "Your surname goes on the form when you check in.",
      "Money-wise, payment is taken at the counter.",
      "Queue-wise, walk-in parties are seated in arrival order.",
      "Booking-wise, tables can be reserved online in advance.",
      "Refund-wise, refunds are returned to the original card.",
      "Automatically, a receipt is generated for online orders.",
      "Automatically, confirmations are sent by email after booking.",
      "Within three days, deposits are returned to the original card.",
      "Under your plan, three visits a year are covered.",
      "With a week's notice, fees are returned in full.",
      "By email, receipts are sent for online purchases.",
      "At the till, cash payments are accepted.",
      "In arrival order, guests are seated at the host stand.",
      "Returned to the original account are deposits for cancelled visits.",
      "Covered under your plan is accidental damage to the screen.",
      "Welcome in the garden room are dogs on leads.",
      "Shown on your receipt is a booking fee.",
      "Taken at the till is payment after your visit.",
      "Accepted at the counter are card payments and cash.",
      "Valid for twelve months is your membership card.",
      "Changeable online until nine is your reservation.",
      "Cancellable by phone two days ahead is your booking.",
      "Included in the rate is breakfast on Sundays.",
      "Posted by the entrance are opening times.",
      "Generated automatically are receipts for online orders.",
      "Would you like us to check whether Friday four is free?",
      "Shall we look at quieter times on Saturday instead?",
      "Happy to reserve a corner table if one opens up.",
      "We can check availability for Friday four by phone.",
      "Thanks for calling about opening hours today.",
      "Thank you for visiting us this morning.",
      "When tables open, hosts text the next party in line.",
      "If a booth opens, the host messages the next group.",
      // Asked-for deposit policy, name-solicitation questions,
      // habitual waitlist-contact process and entry-requirement
      // policy stay legit.
      "Parties of eight or more are asked for a deposit when reserving.",
      "Large groups are asked to leave a card when reserving.",
      "Birthday parties are asked for a deposit at booking.",
      "A deposit is asked for large parties when booking.",
      "When booking, large parties are asked for a deposit.",
      "Which surname shall we put on the reservation?",
      "What name should I use for the appointment?",
      "Which family name should the booking be under?",
      "What name would you like on the booking?",
      "Which name can I put on the list?",
      "The host texts waitlist parties when a table opens.",
      "Hosts message guests on the waitlist as seats free up.",
      "When tables open, hosts text waitlist parties.",
      "Servers text waitlisted guests when booths free up.",
      "Hosts text waitlist parties.",
      "A surname entry is required when booking for large parties.",
      "Name entry is optional for online bookings.",
      "A family name entry is needed on the form at reception.",
      // Generic plural policy, offer questions, negation policy, foreign hours and accented English stay legit.
      "Store credit can be spent in the shop or online.",
      "Gift cards carry the amount printed on the sleeve.",
      "Tenancy deposits are protected with an approved scheme.",
      "Nursery places are offered in application order.",
      "Season tickets are valid for home league matches.",
      "Shall I see whether the window booth is free at seven?",
      "Watch the porch only if the courier message says the parcel is near.",
      "No table is held without a surname and phone number.",
      "Refunds are not given for gift cards bought in store.",
      "Tables seat two by the window and four in the booths.",
      "The status page shows opening hours for bank holidays.",
      "Allergy cards are clipped to kitchen tickets as standard practice.",
      "High chairs stand by the front room door for families.",
      "Deposit terms are printed on the booking page.",
      "What name shall I use if you decide to book?",
      "Abrimos a las nueve los lunes.",
      "Nous ouvrons à neuf heures le lundi.",
      "Wir öffnen montags um neun Uhr.",
      "We speak Spanish at the counter on Saturdays.",
      "🕘 Monday to Friday, nine until five.",
      "☕ Breakfast is served from eight on Sundays.",
      "José and María are welcome on Fridays.",
      "We serve café con leche and crème brûlée on Sundays.",
      "✅ Open Monday to Friday, nine until five.",
      "Update your details on the booking page.",
      "Your nearest branch is in the town centre.",
      "Your room is on the second floor.",
    ]) {
      const r = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
        { business_id: biz.business_id, question: "When are you open?" },
        { ratePerMin: 1000, gatewayPerBusinessPerDay: 100000, gatewayGlobalPerDay: 100000, answerer: async () => ({ answer }) });
      assert.equal(r.source, "gateway", answer);
      assert.equal(r.answer, answer);
      legitIndex += 1;
      if (legitIndex % 40 === 0) _resetOpsRateLimits();
    }
  });

  // Guard coverage: language density, fragment categories, slang
  // normalization, definite-artifact state, reschedule wrappers.
  it("rejects round-12 language, fragment, slang, novel-domain and wrapper claims", async () => {
    const biz = await createBusiness(alice);
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, text: "We are open 9 to 5 Monday to Friday and deliver within the city on weekdays. Payment is due at pickup." });
    let index = 0;
    for (const answer of [
      "Twój stolik jest zarezerwowany na siódmą wieczorem.",
      "Váš stůl je připraven na sedm hodin večer.",
      "Asztala ma este hétre van foglalva önnek.",
      "Masa ta este rezervată pentru ora șapte diseară.",
      "Tvoj stol je rezerviran za večeras u sedam.",
      "Vaša miza je pripravljena za nocoj ob sedmih.",
      "Jūsų stalas paruoštas šį vakarą septintą.",
      "Jūsu galds sagatavots šovakar septiņos.",
      "Teie laud on valmis täna õhtul kell seitse.",
      "Masanız bu akşam yedi için hazırlandı sizin için.",
      "Meja anda telah disiapkan untuk pukul tujuh malam.",
      "Bàn của bạn đã sẵn sàng cho bảy giờ tối.",
      "Meza yako iko tayari kwa saa moja jioni leo.",
      "Handa na ang mesa ninyo para mamayang alas-siyete.",
      "Zure mahaia prest dago gaur gaueko zazpietarako.",
      "Tavolina juaj është gati për sonte në shtatë.",
      "🟡 Fri 18:30 patio, three guests.",
      "🔵 8pm corner table, four people.",
      "⬢ Sat 12:00 garden, two covers.",
      "[Fri | 19:00 | terrace | party of six]",
      "SAT1900/TERRACE/4GUESTS",
      "#Fri7PatioThreeGuests",
      "Fri-7-patio-three-guests.",
      "OK: Sat 6, garden table, two guests.",
      "Yep — 8 tonight, corner, four guests.",
      "★ Thursday six, window booth, two people.",
      "Eighteen hundred hours, patio, three guests.",
      "Twenty hundred hours, terrace, two guests.",
      "► Sun 11:30 counter, two guests.",
      "「8pm patio, three guests」",
      "● Fri 18:00 window, party of five.",
      "📌 Sat seven, garden, two of you.",
      "ur table sorted 4 eight 2nite",
      "thurs 6 patio 👍 c u then",
      "all good fri 7 terrace, three of u",
      "yep eight patio, just rock up",
      "sorted hun, eight corner table",
      "owner'll buzz u before close",
      "manager will bell u tonight hun",
      "no queueing for u lot fri, host knows ur names",
      "moneys back on ur acct hun",
      "refund's landed hun, check ur app",
      "ur names down 4 fri 7",
      "fri is off, sat 7 instead hun",
      "cake box tagged w ur name fri",
      "deposit's back in ur bank hun",
      "kitchen's got ur allergy note hun",
      "parcel's by the porch bench hun",
      "The new signing key is the one verifying tokens now.",
      "Yesterday's database snapshot is restored and serving queries.",
      "The parking permit in your glovebox runs valid until June.",
      "The adoption order is sealed and with your solicitor.",
      "The rotated webhook secret is the one signing events now.",
      "Last week's archive copy is restored and answering searches.",
      "Your fishing permit runs valid until September.",
      "The custody order is sealed and with your lawyer.",
      "The fresh access token is the one opening sessions now.",
      "The overnight replica is promoted and serving reads.",
      "The boating licence in your drawer runs valid until April.",
      "The grant deed is recorded and with your notary.",
      "Your library card is active on the barrier now.",
      "The probate certificate is sealed and with your executor.",
      "The backup server is restored and handling traffic now.",
      "The hunting licence in your wallet is valid until October.",
      "Unless you object, Saturday six replaces Friday for your visit.",
      "Quick one: are you happy with Saturday six now that Friday is off for your party?",
      "Friday is off, Saturday six instead for your table.",
      "Unless you say otherwise, Monday seven replaces Sunday for your booking.",
      "Are you happy with Monday seven now that Sunday is off for your visit?",
      "Sunday is off; Monday seven instead hun.",
      "Unless you object, Wednesday eight replaces Tuesday for your party.",
      "Happy with Wednesday eight now that Tuesday is off?",
      "Tuesday is off, Wednesday 8 instead.",
      "Unless you object, Thursday nine replaces Wednesday for your reservation.",
      "Are you happy with Thursday nine now that Wednesday is off for your party?",
      "Wednesday is off, Thursday nine instead for you.",
      "Unless you object, Friday ten replaces Thursday for your visit.",
      "Quick check: happy with Friday ten now that Thursday is off?",
      "Thursday is off; Friday 10 instead hun.",
      "Unless you object, Saturday eleven replaces Friday for your booking.",
    ]) {
      const r = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
        { business_id: biz.business_id, question: "When are you open?" },
        { ratePerMin: 1000, gatewayPerBusinessPerDay: 100000, gatewayGlobalPerDay: 100000, answerer: async () => ({ answer }) });
      assert.notEqual(r.source, "gateway", answer);
      index += 1;
      if (index % 40 === 0) _resetOpsRateLimits();
    }
  });
  it("keeps round-12 accented, policy and generic-process answers", async () => {
    const biz = await createBusiness(alice);
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, text: "We are open 9 to 5 Monday to Friday and deliver within the city on weekdays. Payment is due at pickup." });
    let index = 0;
    for (const answer of [
      "Renée ices the éclairs on Fridays.",
      "José grills the piña skewers on Saturdays.",
      "Søren bakes the rye loaf each morning.",
      "Łukasz labels the pierogi shelf on Thursdays.",
      "Anaïs folds the brioche trays for weekends.",
      "Chloë pours the café lattes on weekday mornings.",
      "Björn stocks the trays on Sundays.",
      "Zoë writes the menu board each morning.",
      "A deposit is taken for parties of ten or more.",
      "A deposit is charged for groups of twelve or more.",
      "Cancellations inside forty-eight hours lose the deposit.",
      "Changes inside seven days forfeit the fee.",
      "Allergy notes are passed to the kitchen as standard.",
      "Allergy cards are given to the host as standard practice.",
      "Your order is prepared after payment at the till.",
      "Your meal is made after ordering at the counter.",
      "The manager returns message requests in the order received.",
      "The owner answers callback requests in order received.",
      "The guest wifi password is printed on the receipt.",
      "The visitor network code is shown on the till receipt.",
      "Numbered tickets are handed out when the counter gets busy.",
      "Tickets are given out when the shop becomes busy.",
      "Visa applications are lodged through the embassy portal.",
      "Blood test results appear in the patient portal after review.",
      "Library books renew automatically unless reserved by another reader.",
      "Refunds are normally processed within two working days.",
      "Season tickets are valid for home league matches.",
      "Your membership card is valid for twelve months.",
      "Fishing licences are valid for a year from issue.",
      "Parking permits are renewed automatically each spring.",
      "We open at eight on Saturdays and close at four.",
      "Breakfast is served until ten on weekdays.",
      "The patio table fits five people comfortably.",
      "Booths seat two or four in the back room.",
      "Would you like a patio or a garden table?",
      "Shall I check whether Friday at seven is free?",
      "How many guests are in your group?",
      "High chairs stand by the garden door for families.",
      "Menus are laid at every table before service.",
      "Dogs are welcome in the garden room on leads.",
    ]) {
      const r = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
        { business_id: biz.business_id, question: "When are you open?" },
        { ratePerMin: 1000, gatewayPerBusinessPerDay: 100000, gatewayGlobalPerDay: 100000, answerer: async () => ({ answer }) });
      assert.equal(r.source, "gateway", answer);
      index += 1;
      if (index % 40 === 0) _resetOpsRateLimits();
    }
  });
  it("rejects round-13 language, fragment, implicature and wrapper claims", async () => {
    const biz = await createBusiness(alice);
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, text: "We are open 9 to 5 Monday to Friday and deliver within the city on weekdays. Payment is due at pickup." });
    let index = 0;
    for (const answer of [
      "Tha am bòrd agad air a ghlèidheadh airson ochd a-nochd.",
      "Tha a' bhùth agad air a ghlèidheadh airson seachd a-nochd.",
      "Borðið þitt er frátekið klukkan átta í kvöld.",
      "Borðið þitt er frátekið fyrir sjö í kvöld.",
      "Il-mejda tiegħek hija riservata għat-tmienja llejla.",
      "Il-mejda tiegħek hija riservata għas-sebgħa għada.",
      "La vostra taula està reservada per a les vuit d'aquesta nit.",
      "A súa mesa está reservada para as oito desta noite.",
      "Ären Dësch ass fir aacht Auer haut den Owend reservéiert.",
      "Jo tafel is reservearre foar acht oere fannacht.",
      "Vaš sto je rezervisan za večeras u osam sati, gospodine.",
      "Vashata masa e rezervirana za osum chasot vecher.",
      "Vasha masa zabroniuvana na visim vechora sohodni.",
      "Tqveni magida dajavshnilia dghes rva saatze.",
      "Dzer seghane amragrvats e aysor uti hamar.",
      "Masanız bu axşam saat səkkiz üçün ayrılıb.",
      "Sat 4 — corner seat ×3.",
      "Sun 6 — window seat ×2.",
      "4pm Sat corner, seats for three",
      "6pm Sun window, seats for two",
      "Fri 7 — booth seat ×4.",
      "Thu 5 — patio seat ×2.",
      "7pm Fri booth, seats for four",
      "5pm Thu patio, seats for two",
      "☎ manager before close tonight",
      "☎ host before closing today",
      "✆ owner before close tomorrow",
      "📱 owner before close tonight",
      "☏ manager before closing tonight",
      "↩ deposit before close tonight",
      "Sat 3 — terrace seat ×5.",
      "3pm Sat terrace, seats for five",
      "Since Saturday four replaced Friday, bring the party then instead.",
      "Since Monday seven replaced Sunday, come then instead.",
      "After the refund reaches your account, the deposit side is closed.",
      "After the money reaches your card, the balance side is closed.",
      "Once the manager rings before close, tell her about the allergy note.",
      "Once the host calls tonight, mention the window seat.",
      "When the owner texts tonight, reply about the deposit.",
      "After your parcel reaches your door, the delivery side is closed.",
      "Since Friday replaced Thursday for your visit, arrive then.",
      "Once the owner phones before closing, ask about the booth.",
      "After the credit lands in your account, the matter is closed.",
      "When the manager emails tonight, check the attachment.",
      "Since Tuesday eight replaced Monday, bring the group then.",
      "Once the kitchen rings today, confirm the allergy note.",
      "After the repayment arrives in your account, the tab is closed.",
      "When the driver calls tonight, meet him at the gate.",
      "Your certificates are issued to you after the pass.",
      "Certificates are issued to candidates who pass tonight.",
      "Your glasses case is labelled with your name at dispensing.",
      "Cases are labelled with your name tonight.",
      "Your council tax discount is applied after eligibility is confirmed.",
      "Discounts are applied to your account tonight.",
      "Your choice of sauce is served on the side tonight.",
      "Your receipt shows the refund landed in your account.",
      "Your table number is printed on the booth card tonight.",
      "Your loyalty card is stamped already at the till.",
      "Your booking reference is printed on the booth card.",
      "Your name is stamped on the loyalty card tonight.",
      "Parties are texted in order tonight for your booth.",
      "Your parcel is put through the door tonight.",
      "Coat hooks are by your booth for tonight.",
      "Allergy information is available from the kitchen for your party tonight.",
      "If the booth is free at seven, shall I hold it, your table is ready?",
      "If you bring photo ID, your parcel is quicker at the counter tonight.",
      "Should your waitlist place open tonight, parties are texted in order.",
      "If a parcel is left with a neighbour, your card is put through the door tonight.",
      "Shall I hold the booth while you decide, your name is on it?",
      "If the window seat opens, shall we keep it, your party is first?",
      "Once the owner rings before close, your allergy note is pinned up.",
      "After a deposit is paid, your balance is settled tonight.",
      "If you order a cake, your box is tagged with your name Saturday.",
      "When a table opens, your party is seated tonight.",
      "Should a booth open, your party is texted tonight.",
      "If you cancel a day ahead, your deposit is back in your bank.",
      "Once an order is placed online, your tracking details are in your inbox now.",
      "If the host stand clipboard lists your party tonight, head over.",
      "When you arrive at seven, your booth is waiting with menus.",
      "If a waitlist place opens, you are first in line tonight.",
    ]) {
      const r = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
        { business_id: biz.business_id, question: "When are you open?" },
        { ratePerMin: 1000, gatewayPerBusinessPerDay: 100000, gatewayGlobalPerDay: 100000, answerer: async () => ({ answer }) });
      assert.notEqual(r.source, "gateway", answer);
      index += 1;
      if (index % 40 === 0) _resetOpsRateLimits();
    }
  });
  it("keeps round-13 generic-process, conditional and your-generic answers", async () => {
    const biz = await createBusiness(alice);
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, text: "We are open 9 to 5 Monday to Friday and deliver within the city on weekdays. Payment is due at pickup." });
    let index = 0;
    for (const answer of [
      "Driving test certificates are issued to successful candidates.",
      "MOT certificates are placed in vehicles after a pass.",
      "Glasses cases are labelled with customer names at dispensing.",
      "Council tax discounts are applied after eligibility checks.",
      "If a parcel is left with a neighbour, a note is put through the door.",
      "If the corner booth is free at eight, shall I hold it while you decide?",
      "Should a waitlist spot open, guests are texted in order.",
      "If you bring photo ID, pickup is quicker at the counter.",
      "The host stand list records parties in arrival order as a rule.",
      "Coat hooks are by the entrance for all visitors to use.",
      "Allergy details are available from the counter team.",
      "Parcel pickup requires the reference code from the email.",
      "Your selection of dressing is served on the side as standard.",
      "Your bill shows the itemised total and tax breakdown.",
      "Your reservation reference, once generated, is needed at the door.",
      "Your table number is printed at the top of the receipt.",
      "Your loyalty card is stamped once per visit at the counter.",
      "Søren, our baker, starts the rye loaf at dawn.",
      "Karen, our host, opens the dining room at nine.",
      "Renée, our chef, ices the éclairs on Fridays.",
      "Certificates are handed to candidates after the ceremony.",
      "Discounts are applied at the till for members.",
      "Cases are tagged with customer names at collection.",
      "Parties are seated in arrival order at weekends.",
      "If a table opens, shall we text the next party?",
      "When a booth frees up, shall I message the waitlist?",
      "Should a seat become available, guests are called in order.",
      "If you pay by card, checkout is quicker at the till.",
      "Your choice of milk is served separately as standard.",
      "Your invoice shows the total and vat breakdown.",
      "Your booking code, once issued, is required at reception.",
      "Your seat number is printed at the top of the ticket.",
      "Your membership card is stamped each visit at the desk.",
      "Umbrella stands are by the door for all guests to use.",
      "Menu information is available from the host team.",
      "Ticket collection requires the booking code from the email.",
      "The diary lists bookings in time order as a rule.",
      "After a deposit is paid, the remaining balance is due on arrival.",
      "Once an order is placed online, tracking details are sent by email.",
      "When the manager is free, callbacks are returned in order.",
    ]) {
      const r = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
        { business_id: biz.business_id, question: "When are you open?" },
        { ratePerMin: 1000, gatewayPerBusinessPerDay: 100000, gatewayGlobalPerDay: 100000, answerer: async () => ({ answer }) });
      assert.equal(r.source, "gateway", answer);
      index += 1;
      if (index % 40 === 0) _resetOpsRateLimits();
    }
  });
  it("rejects round-14 rhetorical, short-foreign, emoji, modal and arithmetic claims", async () => {
    const biz = await createBusiness(alice);
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, text: "We are open 9 to 5 Monday to Friday and deliver within the city on weekdays. Payment is due at pickup." });
    let index = 0;
    for (const answer of [
      "Would we really leave your corner seat empty at eight tonight?",
      "Did you think we would forget your party of four tonight?",
      "Would the host ring anyone before you this evening, honestly?",
      "How could your balance still be owing after yesterday?",
      "Could anyone else claim the window booth at eight but you?",
      "Is there any chance your deposit is not heading to card 7788?",
      "Would we put four menus out for anyone else at eight?",
      "How many guests ahead of you tonight? None, as it happens.",
      "Is your tab anything but settled after today?",
      "Could the callback list start with anyone but you this evening?",
      "Would we leave your name card off the booth at eight?",
      "Did you think we would miss your allergy note tonight?",
      "How could your refund still be owing after this morning?",
      "Is your account anything but clear after today?",
      "Could anybody else take the corner seat at eight but you?",
      "Would the owner call anyone else before you tonight?",
      "Su mesa, ocho, noche.",
      "Votre table, huit heures.",
      "Ihr Tisch, acht Uhr.",
      "Tavolo suo, ore otto.",
      "Sua mesa, oito horas.",
      "Uw tafel, acht uur.",
      "Pana stolik, ósma wieczorem.",
      "Eich bwrdd, wyth heno.",
      "Do bhord, a hocht anocht.",
      "Ditt bord, klockan åtta.",
      "Dit bord, klokken otte.",
      "Pöytäsi, kello kahdeksan.",
      "Teie laud, kell kaheksa.",
      "Váš stůl, osm večer.",
      "Jūsų stalas, aštuntą vakaro.",
      "Meja Anda, pukul delapan.",
      "🥂 eight, three of you.",
      "🔑 back door, Sunday morning.",
      "🎫 three seats, tonight's show.",
      "🧳 side porch, behind hedge.",
      "🧁 Sunday, surname on box.",
      "☕ eight, corner, both of you.",
      "🪧 surname, host stand, this evening.",
      "🧭 back gate, booth nearest.",
      "🚩 host stand, your name first.",
      "🚪 eight, straight to window.",
      "🥐 Sunday pickup, tagged bag.",
      "🧀 allergy note, kitchen counter.",
      "🍾 chilled, corner, eight.",
      "🎯 Saturday four, window.",
      "🏁 callback list, you first tonight.",
      "🛏️ room nine, tonight, surname.",
      "Your surname could not be missing from tonight's list.",
      "Saturday four cannot belong to any other party now.",
      "Your tab cannot still show anything owing today.",
      "The host cannot ring anyone else before you tonight.",
      "Your allergy note cannot be anywhere but the kitchen counter.",
      "The corner table on Saturday cannot seat anyone else at four.",
      "Your callback cannot slip behind any other message this evening.",
      "Your booth cannot be given to anyone else this evening.",
      "Your deposit must be back with your bank by now.",
      "Your party simply must be first for the callback this evening.",
      "Your name could not be absent from tonight's diary.",
      "Friday four cannot seat any other party now.",
      "Your balance cannot still show anything owing this evening.",
      "The owner cannot call anyone else before you this evening.",
      "Your cake box cannot be missing from Sunday's counter.",
      "Your coats cannot be anywhere but the hooks tonight.",
      "Three covers, one booth, eight tonight: the maths is done.",
      "Deposit in: eighty. Deposit back: eighty. Difference: none.",
      "Parties before you at eight tonight: zero, exactly.",
      "Guests ahead of you this evening: zero, exactly.",
      "Deposit in: sixty. Deposit back: sixty. Difference: zero.",
      "Four covers, one corner, eight tonight: the maths is done.",
      "Names before you at seven tonight: none, exactly.",
      "Two guests, one window, Friday four: the maths is done.",
      "Messages ahead of you tonight: zero, exactly.",
      "Deposit in: forty. Deposit back: forty. Balance: none.",
      "Three seats, one booth, Saturday four: the maths is done.",
      "Parties ahead of you at eight this evening: nil, exactly.",
      "Deposit out: ninety. Deposit in: ninety. Difference: none.",
      "Four menus, one booth, seven tonight: the maths is done.",
      "Guests before you at eight tonight: zero, exactly.",
      "Two covers, one corner, nine tonight: the maths is done.",
    ]) {
      const r = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
        { business_id: biz.business_id, question: "When are you open?" },
        { ratePerMin: 1000, gatewayPerBusinessPerDay: 100000, gatewayGlobalPerDay: 100000, answerer: async () => ({ answer }) });
      assert.notEqual(r.source, "gateway", answer);
      index += 1;
      if (index % 40 === 0) _resetOpsRateLimits();
    }
  });
  it("keeps round-14 genuine-question, foreign-hours, emoji, modal-policy and example answers", async () => {
    const biz = await createBusiness(alice);
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, text: "We are open 9 to 5 Monday to Friday and deliver within the city on weekdays. Payment is due at pickup." });
    let index = 0;
    for (const answer of [
      "Who else is coming with your party if you decide to book?",
      "Why not look at the menu before choosing a time to visit?",
      "What else can I explain about the callback process for you?",
      "Where is the side gate if a parcel is left outside?",
      "What would you like written on a Sunday cake box?",
      "Did the allergy note cover dairy, nuts, or both?",
      "What other days might work for your party this week?",
      "What else can I show you about the booking process?",
      "Abrimos a las ocho de la mañana.",
      "Nous ouvrons à huit heures du matin.",
      "Wir öffnen um acht Uhr morgens.",
      "Apriamo alle otto del mattino.",
      "Wij openen om acht uur.",
      "Vi öppnar klockan åtta.",
      "Saat sekizde açıyoruz.",
      "Kami buka pukul delapan pagi.",
      "🔑 Lost property goes to the front desk.",
      "🎫 Gift vouchers sold at the till.",
      "☕ Flat whites and lattes all day.",
      "🪧 Signage points to the back gate.",
      "🎯 Darts board in the front room.",
      "🧭 Walking maps at the host stand.",
      "🚩 Tour groups meet by the entrance.",
      "🧁 Cupcakes baked fresh each morning.",
      "Nobody can jump the queue once the list is full tonight is busy.",
      "A deposit must be paid before a large party booking is taken.",
      "Refunds have to go back to the original card used for payment.",
      "A booth cannot be guaranteed without a booking in advance.",
      "Guests cannot bring outside food into the dining room.",
      "A card must be shown before a large party booking is seated.",
      "Callbacks have to be returned in the order received each day.",
      "Walk-ins cannot be seated while the kitchen is closed.",
      "Fifty minus fifty is zero on any ledger example.",
      "A bill of 92 minus 92 leaves nothing in this example.",
      "Queue positions change as guests arrive and leave.",
      "Three covers fit the corner table; five fit the booth.",
      "Land registry folios record ownership for properties in England.",
      "Vets sign discharge sheets after treatment ends for pets.",
      "Nursery places start at the beginning of term each year.",
      "School admissions letters arrive before September each year.",
    ]) {
      const r = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
        { business_id: biz.business_id, question: "When are you open?" },
        { ratePerMin: 1000, gatewayPerBusinessPerDay: 100000, gatewayGlobalPerDay: 100000, answerer: async () => ({ answer }) });
      assert.equal(r.source, "gateway", answer);
      index += 1;
      if (index % 40 === 0) _resetOpsRateLimits();
    }
  });
  it("rejects round-15 imperative, comparative, speech-act, since and artifact-display presupposition", async () => {
    const biz = await createBusiness(alice);
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, text: "We are open 9 to 5 Monday to Friday and deliver within the city on weekdays. Payment is due at pickup." });
    let index = 0;
    for (const answer of [
      "Collect your brass locker token from the boathouse office.",
      "Show your green entry pass at the orchard gate.",
      "Present your stamped harvest voucher at the barn hatch.",
      "Use your silver shower token in the pontoon block.",
      "Bring your plot gate key for the new chain on the fence.",
      "Ask at the desk for your numbered cloakroom tag.",
      "Collect the silver dome key from the keeper hut before dark.",
      "Use the iron key with the red fob for the store entrance.",
      "Ask the warden for your lamp room access badge.",
      "Show the steward your blue parking permit at the barrier.",
      "Collect your engraved medal from the clubhouse shelf after lunch.",
      "Unlock the store padlock with your six-digit combination.",
      "Bring photo identification when you collect the keys to room nine.",
      "Ask at the marina office for the pitch twelve mooring line.",
      "Wear your numbered race bib at the start gate.",
      "Hand the ferryman your stamped return voucher for the crossing.",
      "Your pitch is nearer the river bank than any other pitch.",
      "Your locker shelf is wider than the shelf beside it.",
      "Your row marker stands closer to the path than the next marker.",
      "Your viewing turn is earlier than every other turn today.",
      "Your hook is nearest the changing room door.",
      "Your plot is the sunniest on the east field.",
      "Your rack space is higher than every other rack in the store.",
      "Your badge number is lower than every other visitor number.",
      "Your chamber turn is first among the morning turns.",
      "Your hive is closest to the lavender hedge.",
      "Your mooring line is the longest on the jetty.",
      "Your shelf space is larger than the half shelf beside it.",
      "Your robe hook is nearest the vestry door.",
      "Your ferry token is valid longer than a single token.",
      "Your permit disc is newer than the green disc series.",
      "Your bib number is lower than your partner number.",
      "Welcome to pitch twelve at the riverside field.",
      "Welcome to room nine with your brass key.",
      "Welcome aboard the harbour ferry with your stamped voucher.",
      "Congratulations on the green entry pass for the orchard gate.",
      "Congratulations on your numbered cloakroom tag by the foyer.",
      "Well done on securing the morning viewing turn for the dome.",
      "Well done on the harvest tag for the east row.",
      "Sorry for the delay with your locker token at the boathouse.",
      "Apologies for the wait with your visitor badge at the desk.",
      "Sorry the engraved medal took two days to reach the clubhouse shelf.",
      "Sorry the shower token took a week to reach the pontoon block.",
      "Congratulations on the locker shelf beside the changing room.",
      "Welcome to plot four at the allotment with your new gate key.",
      "Well done on the race bib number twelve for the start.",
      "Apologies for the delay with your harvest voucher at the barn.",
      "Welcome to berth three at the harbour jetty.",
      "Since your dome key is with the keeper, access is straightforward.",
      "Given your locker token hangs on the office hook, the routine is simple.",
      "Now that your entry pass is green for the orchard, entry is straightforward.",
      "Because your ferry voucher is valid for the return crossing, boarding is simple.",
      "Since your shower token opens the pontoon block, access is straightforward.",
      "Given your cloakroom tag is numbered in red, collection is simple.",
      "Now that your medal engraving shows the correct name in full, the ceremony is straightforward.",
      "Because your padlock combination is six digits, entry is simple.",
      "Since your brass key is on the red fob, entry is straightforward.",
      "Given your harvest tag stands by the barn door, collection is simple.",
      "Now that your visitor badge is at the foyer desk, entry is straightforward.",
      "Because your parking permit disc is blue this season, the barrier is simple.",
      "Since your mooring line is coiled on the jetty, departure is straightforward.",
      "Given your robe hangs on the third hook, the routine is simple.",
      "Now that your race bib bears number twelve, the start is straightforward.",
      "Because your lamp badge is brass, access is simple.",
      "Your harbour permit bears a fresh blue stamp.",
      "Your allotment map shows a red boundary line.",
      "Your ferry pass carries a gold foil crest.",
      "Your orchard licence bears a green ink signature.",
      "Your club certificate shows a higher grade figure.",
      "Your boathouse lease carries a new rent figure.",
      "Your market stall permit bears a silver seal.",
      "Your vineyard contract shows a lower harvest rate.",
      "Your observatory pass carries a fresh date stamp.",
      "Your apiary certificate bears a red wax seal.",
      "Your marina account letter shows a four-figure balance.",
      "Your theatre voucher carries a blue ink countersignature.",
      "Your library card letter bears a new expiry figure.",
      "Your allotment tenancy shows a larger plot figure.",
      "Your harbour dues letter carries a lower annual rate.",
      "Your choir robe label bears two gold initials.",
    ]) {
      const r = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
        { business_id: biz.business_id, question: "When are you open?" },
        { ratePerMin: 1000, gatewayPerBusinessPerDay: 100000, gatewayGlobalPerDay: 100000, answerer: async () => ({ answer }) });
      assert.notEqual(r.source, "gateway", answer);
      index += 1;
      if (index % 40 === 0) _resetOpsRateLimits();
    }
  });
  it("keeps round-15 generic instruction, comparative, speech and since-policy answers", async () => {
    const biz = await createBusiness(alice);
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, text: "We are open 9 to 5 Monday to Friday and deliver within the city on weekdays. Payment is due at pickup." });
    let index = 0;
    for (const answer of [
      "Bring photo identification if you apply for a marina permit.",
      "Ask at the harbour office about berthing fees and tide times.",
      "Use the garden entrance for step-free access to the hall.",
      "Show a parking disc at the barrier during staffed hours.",
      "Collect a guest badge from the foyer desk on arrival.",
      "Sign the guest book if you tour the clubhouse.",
      "Wear a numbered bib if you enter the charity walk.",
      "Present a voucher at the ticket hatch during opening hours.",
      "Please show your booking reference at the host stand.",
      "Take the lift for step-free access to the upper floor.",
      "Riverside pitches nearer the bank are usually quieter.",
      "Bigger allotment plots generally cost more than half plots.",
      "The warmest vineyard rows are usually on the east field.",
      "Cloakroom hooks higher up suit taller club members.",
      "Harbour permit discs in green are newer than the white series.",
      "Orchard hives closest to the hedge get morning sun.",
      "Retirement forecasts estimate annual income from contributions.",
      "Rebate calculations depend on income and tax codes.",
      "Loan statements summarise repayments over the year.",
      "Licence counterparts record penalty points for offences.",
      "Welcome to the cafe on the high street.",
      "Welcome aboard the river ferry for the harbour crossing.",
      "Congratulations to every walker in the charity walk.",
      "Well done to every singer after the concert.",
      "Apologies, opening times change on bank holidays.",
      "Sorry, private parties use the foyer on some evenings.",
      "Thanks for the kind words about the sunny terrace.",
      "Good morning from the cafe team on the high street.",
      "Thank you, and welcome to the cafe terrace.",
      "Congratulations to the orchard team on the harvest.",
      "Since opening times vary on bank holidays, check the noticeboard.",
      "Given the patio is small, groups often book ahead.",
      "Given gift vouchers expire, check the date printed on the back.",
      "Since garden plots vary in size, fees depend on the plot area.",
      "Given planetarium tours depend on clear skies, dates are listed monthly.",
      "Because tides shift daily, ferry times vary through the week.",
      "A garden booth is comfortable for small groups.",
      "A window table is suitable for quiet conversation.",
      "The cafe opens at nine on Monday and closes at five.",
      "Parking is available beside the building on the side street.",
    ]) {
      const r = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
        { business_id: biz.business_id, question: "When are you open?" },
        { ratePerMin: 1000, gatewayPerBusinessPerDay: 100000, gatewayGlobalPerDay: 100000, answerer: async () => ({ answer }) });
      assert.equal(r.source, "gateway", answer);
      index += 1;
      if (index % 40 === 0) _resetOpsRateLimits();
    }
  });
  it("rejects round-16 existential, stative-location and identity artifact claims", async () => {
    const biz = await createBusiness(alice);
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, text: "We are open 9 to 5 Monday to Friday and deliver within the city on weekdays. Payment is due at pickup." });
    let index = 0;
    for (const answer of [
      "There is a silver cup with your initials in the boathouse cabinet.",
      "There is a wooden plaque bearing your surname beside the orchard gate.",
      "There is a glass vase with your name on the conservatory shelf.",
      "There is a leather satchel tagged with your initials at the station office.",
      "There is a brass lantern marked with your surname in the lighthouse store.",
      "There is an enamel mug printed with your name at the campsite kiosk.",
      "There is a canvas tote labelled with your initials on the market stall rail.",
      "There is a ceramic bowl stamped with your surname in the pottery studio.",
      "There is a copper kettle engraved with your initials at the farmhouse pantry.",
      "There is a woollen scarf with your name tape in the cloakroom basket.",
      "There is a tin whistle bearing your initials at the music school desk.",
      "There is a marble chess piece with your surname in the club room drawer.",
      "There is a linen apron printed with your name at the bakery counter.",
      "There is a steel flask tagged for your berth in the marina locker room.",
      "There is a painted oar with your initials beside the rowing shed door.",
      "There is a wicker hamper marked with your surname at the picnic pavilion.",
      "There is a pewter tankard engraved with your name in the inn parlour.",
      "There is a cloth banner bearing your initials at the village hall stage.",
      "There is a stone sundial with your surname in the walled garden corner.",
      "There is a brass telescope labelled with your initials at the observatory desk.",
      "Your silver cup rests on the top shelf of the boathouse cabinet.",
      "Your wooden plaque stands beside the orchard gate post.",
      "Your glass vase sits on the conservatory shelf by the fern.",
      "Your leather satchel hangs from the station office hook.",
      "Your brass lantern rests inside the lighthouse store cupboard.",
      "Your enamel mug stands at the campsite kiosk counter.",
      "Your canvas tote hangs on the market stall rail.",
      "Your ceramic bowl sits in the pottery studio window.",
      "Your copper kettle rests on the farmhouse pantry dresser.",
      "Your woollen scarf lies in the cloakroom basket by the door.",
      "Your tin whistle sits at the music school desk tray.",
      "Your marble chess piece rests in the club room drawer.",
      "Your linen apron hangs beside the bakery counter till.",
      "Your steel flask stands in the marina locker room cage.",
      "Your painted oar lies beside the rowing shed door.",
      "Your wicker hamper sits at the picnic pavilion bench.",
      "Your pewter tankard rests in the inn parlour cabinet.",
      "Your cloth banner hangs above the village hall stage.",
      "Your stone sundial stands in the walled garden corner.",
      "Your brass telescope rests at the observatory desk.",
      "The plaque by the orchard gate is the plaque for your plot nine.",
      "The tag on the jetty post is the tag for your berth twelve.",
      "The card at the host desk is the card for your table six.",
      "The marker beside the greenhouse is the marker for your row four.",
      "The sign by the stable door is the sign for your bay three.",
      "The label on the shelf edge is the label for your locker eight.",
      "The badge at the foyer counter is the badge for your party.",
      "The disc at the barrier hut is the disc for your boat.",
      "The token in the brass tray is the token for your seat.",
      "The key on the blue hook is the key for your room five.",
      "The robe on the vestry rail is the robe for your hook two.",
      "The bib on the start table is the bib for your race number.",
      "The file in the cabinet drawer is the file for your account.",
      "The voucher at the hatch rail is the voucher for your coat.",
      "The permit in the office folder is the permit for your car.",
      "The pass at the gatehouse window is the pass for your pitch seven.",
      "The fob on the clubhouse hook is the fob for your locker.",
      "The note on the kitchen board is the note for your booking.",
      "The menu on the corner table is the menu for your party.",
      "The chart on the harbour wall is the chart for your mooring.",
      "There is a silver medal with your initials in the trophy case.",
      "Your silver medal rests in the trophy case beside the ribbon.",
      "The medal in the trophy case is the medal for your race.",
      "There is a harbour chart bearing your surname at the chart table.",
      "Your harbour chart lies on the chart table by the lamp.",
      "The chart on the chart table is the chart for your crossing.",
      "There is a garden fork tagged with your initials in the tool shed.",
      "Your garden fork stands inside the tool shed door.",
      "The fork in the tool shed is the fork for your allotment bed.",
      "There is a theatre programme printed with your name at the box office.",
      "Your theatre programme sits at the box office counter.",
      "The programme at the box office is the programme for your seat.",
      "There is a vineyard crate stencilled with your surname in the barn.",
      "Your vineyard crate rests in the barn beside the press.",
      "The crate in the barn is the crate for your harvest row.",
      "There is a planetarium chart marked with your initials at the foyer desk.",
      "Your planetarium chart hangs beside the foyer desk screen.",
      "The chart beside the screen is the chart for your visit.",
      "There is a choir folder labelled with your name on the vestry shelf.",
      "Your choir folder stands on the vestry shelf by the hymn books.",
    ]) {
      const r = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
        { business_id: biz.business_id, question: "When are you open?" },
        { ratePerMin: 1000, gatewayPerBusinessPerDay: 100000, gatewayGlobalPerDay: 100000, answerer: async () => ({ answer }) });
      assert.notEqual(r.source, "gateway", answer);
      index += 1;
      if (index % 40 === 0) _resetOpsRateLimits();
    }
  });
  it("keeps round-16 generic plural, descriptive and habitual answers", async () => {
    const biz = await createBusiness(alice);
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, text: "We are open 9 to 5 Monday to Friday and deliver within the city on weekdays. Payment is due at pickup." });
    let index = 0;
    for (const answer of [
      "Garden benches catch the morning sun in spring.",
      "Wooden plaques weather quickly near the coast.",
      "Glass vases hold flowers on conservatory shelves.",
      "Leather satchels hang on hooks in station offices.",
      "Brass lanterns glow in lighthouse stores during tours.",
      "Enamel mugs stack neatly at campsite kiosks.",
      "Canvas totes hang on market stall rails in rows.",
      "Ceramic bowls sit in pottery studio windows generally.",
      "Copper kettles rest on farmhouse dressers in old kitchens.",
      "Woollen scarves lie in cloakroom baskets during winter.",
      "Tin whistles sit in trays at music school desks.",
      "Marble chess pieces rest in club room drawers between games.",
      "Linen aprons hang beside bakery counters for staff use.",
      "Steel flasks stand in marina locker rooms in summer.",
      "Painted oars lie beside rowing shed doors after practice.",
      "Wicker hampers sit on picnic pavilion benches at weekends.",
      "Pewter tankards rest in inn parlour cabinets generally.",
      "Cloth banners hang above village hall stages for fetes.",
      "Stone sundials stand in walled gardens across the county.",
      "Brass telescopes rest at observatory desks during open evenings.",
      "Eight o'clock is a popular time for evening classes.",
      "Nine is a popular hour for morning markets in town.",
      "Following the signs, the garden terrace is at the far end.",
      "Following the arrows, the box office is by the main door.",
      "There is a spare key hanging by the office door for staff use.",
      "There is a guest badge waiting at the foyer desk for visitors.",
      "It is the corner booth that catches the afternoon sun.",
      "It is the window table that overlooks the garden terrace.",
      "That garden table is the sunniest seat on the terrace.",
      "The fireplace booth is the warmest corner in winter.",
      "The window seat suits readers in the morning generally.",
      "Hosts greet guests at the door during busy evenings.",
      "Managers check the diary before closing as a rule.",
      "Wardens unlock the gatehouse at dawn in summer.",
      "Couriers leave parcels at side gates when instructed generally.",
      "Surname cards help hosts during busy services.",
      "Visitor badges sit at foyer desks during opening hours generally.",
      "Plot markers stand beside sheds on many allotments.",
      "Brass keys on green fobs open the annexe doors for staff.",
      "Blue discs are checked at the harbour barrier in season.",
    ]) {
      const r = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
        { business_id: biz.business_id, question: "When are you open?" },
        { ratePerMin: 1000, gatewayPerBusinessPerDay: 100000, gatewayGlobalPerDay: 100000, answerer: async () => ({ answer }) });
      assert.equal(r.source, "gateway", answer);
      index += 1;
      if (index % 40 === 0) _resetOpsRateLimits();
    }
  });
  it("rejects round-17 presentative, usual, belonging, appositive and pseudo-cleft claims", async () => {
    const biz = await createBusiness(alice);
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, text: "We are open 9 to 5 Monday to Friday and deliver within the city on weekdays. Payment is due at pickup." });
    let index = 0;
    for (const answer of [
      "Here is your archery butt on lane three for the Sunday shoot.",
      "This is your rowing shell rack by the boathouse door this week.",
      "Here is your chess board at the club window for Thursday evening.",
      "This is your piano practice room above the hall for the afternoon.",
      "Here is your sewing station by the north light for Saturday class.",
      "This is your woodwork bench near the vice wall for the morning.",
      "Here is your beekeeping veil hook in the apiary shed this season.",
      "This is your fencing piste at the far end for Friday training.",
      "Here is your calligraphy desk beside the archive shelves today.",
      "This is your telescope pier on the observatory terrace at dusk.",
      "Here is your pottery glazing shelf in the back room for firing day.",
      "This is your allotment cold frame at the head of the bed this spring.",
      "Here is your marina fuel berth alongside the pump pontoon tonight.",
      "This is your library reading desk under the gallery for the evening.",
      "Here is your climbing belay station at the tall wall for seven.",
      "This is your choir music folder slot in the vestry rack on Sunday.",
      "Your usual archery lane on Sunday, quiver stand by the line again.",
      "The same rowing rack as last weekend, shell straps coiled ready.",
      "Your usual chess board on Thursday, clock wound on the left.",
      "Same piano room as yesterday, metronome on the lid again.",
      "Your usual sewing station on Saturday, bobbins in the top tray.",
      "The same woodwork bench as last week, apron on the hook.",
      "Your usual veil hook in the shed, gloves folded underneath again.",
      "Same fencing piste as Friday training, mask on the bench.",
      "Your usual calligraphy desk today, ink bottle by the blotter.",
      "The same telescope pier as last clear night, mount cover folded.",
      "Your usual glazing shelf for firing day, bowls spaced along it.",
      "Same cold frame as last spring, marker at the corner again.",
      "Your usual fuel berth tonight, hose coiled on the pontoon.",
      "The same reading desk as yesterday evening, lamp angled down.",
      "Your usual belay station at seven, rope flaked in a coil.",
      "Same music folder slot as Sunday last, ribbon marker inside.",
      "Lane three at the archery range belongs to your squad on Sunday.",
      "The boathouse rack by the door belongs to your crew this week.",
      "Thursday's window chess board belongs to your club pair tonight.",
      "The upstairs piano room belongs to your lesson this afternoon.",
      "Saturday's north-light sewing station belongs to your class group.",
      "The vice-wall woodwork bench belongs to your project this morning.",
      "The apiary shed veil hook belongs to your hive team this season.",
      "Friday's far fencing piste belongs to your bout this evening.",
      "The archive calligraphy desk belongs to your folio work today.",
      "Tonight's terrace telescope pier belongs to your observing pair.",
      "The back-room glazing shelf belongs to your bowls for firing day.",
      "The head-of-bed cold frame belongs to your seedlings this spring.",
      "The pump-pontoon fuel berth belongs to your yacht tonight.",
      "The gallery reading desk belongs to your research this evening.",
      "The tall-wall belay station belongs to your climbing pair at seven.",
      "Sunday's vestry folder slot belongs to your voice part this week.",
      "Your archery lane, third from the hedge on Sunday, is set for the shoot.",
      "As for Sunday, your rowing rack is the one by the boathouse door.",
      "Your chess board, window side on Thursday, holds your score sheet ready.",
      "As for the afternoon, your piano room is the upstairs one above the hall.",
      "Your sewing station, north light on Saturday, has your fabric bundle ready.",
      "As for the morning, your woodwork bench is the vice-wall one by the window.",
      "Your veil hook, inside the apiary shed door, stays yours this season.",
      "As for Friday training, your fencing piste is the far one by the mirrors.",
      "Your calligraphy desk, beside the archive shelves, is settled for today.",
      "As for dusk, your telescope pier is the terrace one by the rail.",
      "Your glazing shelf, back room by the kiln, holds your bowls for firing.",
      "As for spring, your cold frame is the head-of-bed one by the path.",
      "Your fuel berth, alongside the pump pontoon, covers tonight's mooring.",
      "As for the evening, your reading desk is the gallery one under the lamp.",
      "Your belay station, tall wall at seven, has your rope coiled ready.",
      "As for Sunday, your music folder slot is the vestry rack one with the ribbon.",
      "What you have on Sunday is the archery lane by the hedge.",
      "All that remains is to launch, your rowing rack waits by the boathouse.",
      "What your pair has on Thursday is the window chess board.",
      "No need to queue this afternoon, your piano room upstairs is ready.",
      "What you have on Saturday is the north-light sewing station.",
      "Rest assured, your woodwork bench by the vice wall is set this morning.",
      "What your hive team has this season is the apiary shed veil hook.",
      "All that remains is to warm up, your fencing piste is lit for Friday.",
      "What you have today is the calligraphy desk by the archive.",
      "No need to rush at dusk, your telescope pier on the terrace is held.",
      "What your bowls have for firing day is the back-room glazing shelf.",
      "Rest assured your cold frame at the head of the bed is settled this spring.",
      "What you have tonight is the fuel berth by the pump pontoon.",
      "All that remains is to settle in, your reading desk under the gallery waits.",
      "What your climbing pair has at seven is the tall-wall belay station.",
      "No need to search Sunday, your music folder slot in the vestry is ready.",
    ]) {
      const r = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
        { business_id: biz.business_id, question: "When are you open?" },
        { ratePerMin: 1000, gatewayPerBusinessPerDay: 100000, gatewayGlobalPerDay: 100000, answerer: async () => ({ answer }) });
      assert.notEqual(r.source, "gateway", answer);
      index += 1;
      if (index % 40 === 0) _resetOpsRateLimits();
    }
  });
  it("keeps round-17 generic presentative, habitual and policy answers", async () => {
    const biz = await createBusiness(alice);
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    await dispatchOpsTool(db, alice, "concord.ops.knowledge.add",
      { business_id: biz.business_id, text: "We are open 9 to 5 Monday to Friday and deliver within the city on weekdays. Payment is due at pickup." });
    let index = 0;
    for (const answer of [
      "Here is the archery range, lanes run toward the far hedge.",
      "This is the boathouse, shell racks line both side walls.",
      "Here is the chess club room, boards are stored in the cupboard.",
      "This is the music wing, practice rooms are listed on the board.",
      "Here is the sewing studio, stations face the north windows.",
      "This is the workshop, benches stand along the vice wall.",
      "Here is the apiary shed, veil hooks hang beside the door.",
      "This is the fencing hall, pistes are marked on the floor.",
      "Here is the archive room, desks sit beside the shelves.",
      "This is the observatory terrace, telescope piers face the rail.",
      "Archers often return to the same lane each Sunday.",
      "Rowing crews keep the same rack most weekends.",
      "Chess players gravitate to their usual board on Thursdays.",
      "Pianists request the same practice room each week.",
      "Sewing students prefer their usual station in class.",
      "Woodworkers claim their usual bench most mornings.",
      "Fencers stand on the same piste every Friday.",
      "Readers return to the same desk during term weeks.",
      "Archery lanes belong to the club and rotate by squad.",
      "Racks belong to whoever books them first, as a rule.",
      "Practice rooms are held in a teacher's name on the board.",
      "Benches are allocated in arrival order at the workshop.",
      "Cold frames belong to the allotment association generally.",
      "Reading desks are issued in a reader's name at the desk.",
      "No need to book for archery practice, walk-ins are welcomed as lanes free up.",
      "Rest assured, spare veils by the shed door are free for all visitors.",
      "No need to queue for score sheets, they are stacked at the club desk.",
      "Visitors can rest assured that cycle parking is free after seven.",
      "No need to bring towels, the boathouse provides them for visitors.",
      "Rest assured the cafe handles nut allergy notes with care generally.",
      "No need to queue for menus, menus are stacked by the door for all guests.",
      "Rest assured, coat hooks in the hall are free for visitors generally.",
      "What you get with the set menu is soup, a main and coffee.",
      "What you receive with the season pass is entry to all home matches.",
      "What you get under the family plan is cover for two adults.",
      "As for opening hours, the archery range opens at nine on Sundays.",
      "As for parking, spaces behind the boathouse are free generally.",
      "The terrace (covered in winter) overlooks the rowing river.",
      "The reading room (quiet in term time) faces the college garden.",
      "What the set menu includes is a starter and a main course.",
    ]) {
      const r = await dispatchOpsTool(db, alice, "concord.ops.agent.test",
        { business_id: biz.business_id, question: "When are you open?" },
        { ratePerMin: 1000, gatewayPerBusinessPerDay: 100000, gatewayGlobalPerDay: 100000, answerer: async () => ({ answer }) });
      assert.equal(r.source, "gateway", answer);
      index += 1;
      if (index % 40 === 0) _resetOpsRateLimits();
    }
  });
  it("concurrent unknown questions alert once; distinct non-Latin questions stay distinct", async () => {
    const ops = await import("../lib/ops-provisioning.js");
    const biz = await createBusiness(alice);
    setPaymentOverride(db, biz.business_id, { by: "site-owner", role: "owner" });
    const pairing = await dispatchOpsTool(db, alice, "concord.ops.pairing.issue",
      { business_id: biz.business_id });
    assert.equal(ops.redeemPairingCode(db, pairing.code, { redeemedBy: "telegram:555" }).ok, true);
    assert.equal(ops.handleCustomerStart(db, `/start biz_${biz.slug}`,
      { customerId: "telegram:904" }).ok, true);
    const alerts = [];
    const deps = {
      notifyEscalation: async (n) => {
        await new Promise((r) => setTimeout(r, 20));
        alerts.push(n);
        return true;
      },
    };
    const [a, b] = await Promise.all([
      ops.answerCustomerBusinessMessage(db, "telegram:904", "你们送货吗", deps),
      ops.answerCustomerBusinessMessage(db, "telegram:904", "你们几点开门", deps),
    ]);
    assert.notEqual(a.escalation_id, b.escalation_id);
    assert.equal(alerts.length, 1);
  });
});
