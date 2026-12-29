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
      } },
    };
  }
  it("dedupes plan/add-ons, reuses an open link, keeps prior sessions trackable, refuses when paid", async () => {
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
    // Different selection: new link, but the first stays in history.
    const second = await dispatchOpsTool(db, alice, "concord.ops.checkout.link",
      { business_id: biz.business_id, plan: "plan_a" }, deps);
    assert.notEqual(second.session_id, first.session_id);
    let status = await dispatchOpsTool(db, alice, "concord.ops.status", { business_id: biz.business_id }, deps);
    assert.deepEqual(status.checkout_sessions.map((s) => s.session_id).sort(), [first.session_id, second.session_id].sort());
    // Owner pays the FIRST (older) link: status must still see it.
    sessions.get(first.session_id).payment_status = "paid";
    sessions.get(first.session_id).status = "complete";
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
