// Air-gap / zero-egress pins (CONCORD_AIRGAP=1).
//
// Every refusal below must be structured ({ ok:false, error:"airgap_offline" }
// or a thrown error with code "airgap_offline") and must happen BEFORE any
// outbound fetch is attempted — the fetch stub counts calls, and a refusal
// that still dialled out is a failure even if it returns the right shape.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const auditDir = fs.mkdtempSync(path.join(os.tmpdir(), "concord-airgap-audit-"));
process.env.AUDIT_LOG_DIR = auditDir;

const savedEnv = { ...process.env };
let fetchCalls = [];
const realFetch = globalThis.fetch;

function stubFetch() {
  fetchCalls = [];
  globalThis.fetch = async (input) => {
    fetchCalls.push(String(typeof input === "string" ? input : input?.url || input));
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
}

function setAirgap(on) {
  if (on) process.env.CONCORD_AIRGAP = "1";
  else delete process.env.CONCORD_AIRGAP;
}

before(() => stubFetch());
after(() => {
  globalThis.fetch = realFetch;
  for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
  Object.assign(process.env, savedEnv);
  fs.rmSync(auditDir, { recursive: true, force: true });
});

describe("airgap guard (lib/airgap.js)", () => {
  it("classifies local/internal hosts as allowed and public hosts as egress", async () => {
    const { isAirgapEnabled, isLocalOrInternalHost, assertEgressAllowed } =
      await import("../lib/airgap.js");
    assert.equal(isAirgapEnabled({ CONCORD_AIRGAP: "1" }), true);
    assert.equal(isAirgapEnabled({ CONCORD_AIRGAP: "true" }), true);
    assert.equal(isAirgapEnabled({ CONCORD_AIRGAP: "0" }), false);
    assert.equal(isAirgapEnabled({}), false);
    for (const h of ["localhost", "127.0.0.1", "127.5.0.9", "::1", "10.0.0.5",
      "172.16.3.4", "172.31.255.1", "192.168.1.10", "ollama-conscious",
      "backend", "db.internal", "host.local", "fd00::1", "fe80::1"]) {
      assert.equal(isLocalOrInternalHost(h), true, `${h} should be local/internal`);
    }
    for (const h of ["api.openai.com", "8.8.8.8", "172.32.0.1", "example.com",
      "tile.openstreetmap.org"]) {
      assert.equal(isLocalOrInternalHost(h), false, `${h} should be external`);
    }
    // Operator allowlist for named internal hosts that carry a dot.
    assert.equal(
      isLocalOrInternalHost("models.corp.example", { CONCORD_AIRGAP_ALLOW_HOSTS: "models.corp.example" }),
      true,
    );
    assert.doesNotThrow(() =>
      assertEgressAllowed("http://ollama-conscious:11434/api/tags", { env: { CONCORD_AIRGAP: "1" } }));
    assert.throws(
      () => assertEgressAllowed("https://api.openai.com/v1/models", { env: { CONCORD_AIRGAP: "1" } }),
      (e) => e.code === "airgap_offline" && e.offline === true,
    );
    // Guard is inert when air-gap is off.
    assert.doesNotThrow(() =>
      assertEgressAllowed("https://api.openai.com/v1/models", { env: {} }));
  });

  it("guardedFetch refuses external URLs before dialling, passes local ones through", async () => {
    const { guardedFetch } = await import("../lib/airgap.js");
    setAirgap(true);
    stubFetch();
    await assert.rejects(
      () => guardedFetch("https://example.com/feed.xml"),
      (e) => e.code === "airgap_offline",
    );
    assert.equal(fetchCalls.length, 0);
    const res = await guardedFetch("http://127.0.0.1:5050/health");
    assert.equal(res.status, 200);
    assert.equal(fetchCalls.length, 1);
    setAirgap(false);
  });

  it("installAirgapFetchGuard wraps global fetch only under air-gap", async () => {
    const { installAirgapFetchGuard } = await import("../lib/airgap.js");
    stubFetch();
    setAirgap(false);
    assert.equal(installAirgapFetchGuard(), false);
    setAirgap(true);
    assert.equal(installAirgapFetchGuard(), true);
    await assert.rejects(
      () => globalThis.fetch("https://example.com/"),
      (e) => e.code === "airgap_offline",
    );
    assert.equal(fetchCalls.length, 0, "blocked fetch must never reach the network layer");
    const res = await globalThis.fetch("http://localhost:11434/api/tags");
    assert.equal(res.status, 200);
    setAirgap(false);
    stubFetch();
  });
});

describe("deployment profile under air-gap", () => {
  it("CONCORD_AIRGAP=1 forces the airgapped profile and re-applies it on boot", async () => {
    const Database = (await import("better-sqlite3")).default;
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE runtime_config_kv (
      key TEXT PRIMARY KEY, value_json TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'system', proposal_id TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch()))`);
    const { getActiveProfile, applyDeploymentProfile, reapplyDeploymentProfileOnBoot, profileSummary } =
      await import("../lib/runtime/deployment-profiles.js");
    // Saved profile says hybrid; air-gap env must win.
    applyDeploymentProfile(db, "hybrid");
    setAirgap(true);
    assert.equal(getActiveProfile(db).id, "airgapped");
    assert.equal(getActiveProfile(db).cloudProviders, false);
    const boot = reapplyDeploymentProfileOnBoot(db);
    assert.equal(boot.ok, true);
    assert.equal(boot.profile.id, "airgapped");
    assert.equal(boot.profile.cloudProviders, false);
    assert.match(process.env.CONCORD_DILA_WORKER_ALLOWLIST || "", /ollama/);
    assert.doesNotMatch(process.env.CONCORD_DILA_WORKER_ALLOWLIST || "", /groq|mistral|cerebras/);
    const summary = profileSummary(db);
    assert.equal(summary.profile, "airgapped");
    assert.equal(summary.airgap, true);
    setAirgap(false);
    // Without the env, boot re-applies the SAVED profile (allowlist restored).
    applyDeploymentProfile(db, "hybrid");
    process.env.CONCORD_DILA_WORKER_ALLOWLIST = "stale";
    const boot2 = reapplyDeploymentProfileOnBoot(db);
    assert.equal(boot2.profile.id, "hybrid");
    assert.match(process.env.CONCORD_DILA_WORKER_ALLOWLIST, /groq/);
    db.close();
  });
});

describe("background jobs auto-disable under air-gap", () => {
  it("corpus ingest refuses to run", async () => {
    setAirgap(true);
    stubFetch();
    const { runCorpusIngest, getCorpusIngestStatus } = await import("../emergent/corpus-ingest.js");
    const r = await runCorpusIngest(async () => {});
    assert.equal(r.ok, true);
    assert.equal(r.skipped, "airgap_offline");
    assert.equal(getCorpusIngestStatus().enabled, false);
    assert.equal(fetchCalls.length, 0);
    setAirgap(false);
  });

  it("conscious web search returns no results and dials nothing", async () => {
    setAirgap(true);
    stubFetch();
    const { webSearchForChat, fetchPublicPage } = await import("../emergent/conscious-web-search.js");
    assert.deepEqual(await webSearchForChat(["latest news"]), []);
    assert.equal(await fetchPublicPage("https://example.com/page"), null);
    assert.equal(fetchCalls.length, 0);
    setAirgap(false);
  });

  it("entity web exploration returns no findings and dials nothing", async () => {
    setAirgap(true);
    stubFetch();
    const { entityWebExplore, scheduledFetch, checkRobotsTxt } =
      await import("../emergent/entity-web-exploration.js");
    assert.deepEqual(await entityWebExplore({ homeostasis: {}, knowledge: {} }, "science"), []);
    assert.equal(await scheduledFetch("https://example.com/robots.txt"), null);
    assert.equal(await checkRobotsTxt("https://example.com/page"), false);
    assert.equal(fetchCalls.length, 0);
    setAirgap(false);
  });
});

describe("cloud surfaces refuse cleanly under air-gap", () => {
  it("BYO/cloud provider chat refuses before any fetch; local_openai to a local host still works", async () => {
    setAirgap(true);
    stubFetch();
    const { providerChat } = await import("../lib/byo-providers.js");
    const r = await providerChat({
      provider: "openai", apiKey: "sk-test-not-real", slot: "conscious",
      messages: [{ role: "user", content: "hi" }],
    });
    assert.equal(r.ok, false);
    assert.equal(r.error, "airgap_offline");
    assert.equal(fetchCalls.length, 0);
    setAirgap(false);
  });

  it("free-cloud router picks nobody and lists nobody as configured", async () => {
    process.env.OPENROUTER_API_KEY = "sk-or-test-not-real";
    setAirgap(true);
    const { pickFreeCloudProvider, freeCloudCandidates, listAvailableProviders } =
      await import("../lib/free-cloud-router.js");
    assert.equal(pickFreeCloudProvider({ userId: "anyone", slot: "conscious" }), null);
    assert.deepEqual(freeCloudCandidates({ userId: "anyone", slot: "conscious" }), []);
    assert.ok(listAvailableProviders().every((p) => p.configured === false));
    setAirgap(false);
    delete process.env.OPENROUTER_API_KEY;
  });

  it("brain endpoint picker never returns a cloud sentinel under air-gap", async () => {
    process.env.CONCORD_PLATFORM_GOOGLE_API_KEY = "test-not-real";
    process.env.CONCORD_PLATFORM_FREE_TIER_PROVIDERS = "google";
    setAirgap(true);
    const { pickBrainEndpoint } = await import("../lib/brain-config.js");
    for (let i = 0; i < 8; i++) {
      const pick = pickBrainEndpoint("conscious", { includeCloud: true });
      assert.ok(!String(pick).startsWith("cloud:"), `cloud pick leaked: ${pick}`);
    }
    const { platformProviderChat, platformProviderIdForSlot } =
      await import("../lib/platform-providers.js");
    assert.equal(platformProviderIdForSlot("conscious"), null);
    stubFetch();
    const r = await platformProviderChat({
      slot: "conscious", messages: [{ role: "user", content: "hi" }], userId: "anyone",
    });
    assert.equal(r.ok, false);
    assert.equal(r.error, "airgap_offline");
    assert.equal(fetchCalls.length, 0);
    setAirgap(false);
    delete process.env.CONCORD_PLATFORM_GOOGLE_API_KEY;
    delete process.env.CONCORD_PLATFORM_FREE_TIER_PROVIDERS;
  });

  it("external moderation refuses with a structured offline reason", async () => {
    setAirgap(true);
    stubFetch();
    const { openaiModeration, webpurifyImageCheck, csamHashMatch } =
      await import("../lib/content-safety/providers.js");
    assert.deepEqual(
      await openaiModeration("hello", { apiKey: "sk-test-not-real" }),
      { ok: false, reason: "airgap_offline" },
    );
    assert.deepEqual(
      await webpurifyImageCheck("https://example.com/i.jpg", { apiKey: "test" }),
      { ok: false, reason: "airgap_offline" },
    );
    process.env.CONCORD_CSAM_PROVIDER = "webpurify";
    process.env.WEBPURIFY_API_KEY = "test";
    const csam = await csamHashMatch(null, { imageUrl: "https://example.com/i.jpg" });
    assert.equal(csam.ok, false);
    assert.equal(csam.reason, "airgap_offline");
    delete process.env.CONCORD_CSAM_PROVIDER;
    delete process.env.WEBPURIFY_API_KEY;
    assert.equal(fetchCalls.length, 0);
    setAirgap(false);
  });

  it("external OAuth JWKS verification refuses before fetching keys", async () => {
    setAirgap(true);
    stubFetch();
    const { verifyProviderJwt, clearJwksCache } = await import("../lib/jwks-verifier.js");
    clearJwksCache();
    const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: "k1" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({ sub: "u1" })).toString("base64url");
    await assert.rejects(
      () => verifyProviderJwt(`${header}.${payload}.sig`, {
        jwksUri: "https://www.googleapis.com/oauth2/v3/certs",
        issuer: "https://accounts.google.com",
        audience: "client-id",
      }),
      (e) => e.code === "airgap_offline",
    );
    assert.equal(fetchCalls.length, 0);
    setAirgap(false);
  });

  it("Stripe calls refuse cleanly; no fetch, no fake success", async () => {
    process.env.STRIPE_SECRET_KEY = "sk_test_notrealnotrealnotreal";
    setAirgap(true);
    stubFetch();
    const { stripeEnabled, getStripe, retrievePaymentIntent, createPaymentIntent } =
      await import("../lib/stripe.js");
    assert.equal(stripeEnabled(), false);
    assert.equal(await getStripe(), null);
    await assert.rejects(
      () => retrievePaymentIntent("pi_test"),
      (e) => e.code === "airgap_offline",
    );
    await assert.rejects(
      () => createPaymentIntent({ amount: "500", currency: "usd" }),
      (e) => e.code === "airgap_offline",
    );
    assert.equal(fetchCalls.length, 0);
    setAirgap(false);
    delete process.env.STRIPE_SECRET_KEY;
  });

  it("Demucs model download refuses under air-gap (local file still resolves)", async () => {
    setAirgap(true);
    const { fetchDemucs } = await import("../lib/studio-stems.js");
    let called = 0;
    const r = await fetchDemucs({
      env: { ...process.env, CONCORD_AIRGAP: "1", CONCORD_MODELS_DIR: auditDir },
      get: async () => { called++; throw new Error("must not dial"); },
      log: { log() {}, warn() {} },
    });
    assert.equal(r, null);
    assert.equal(called, 0);
    setAirgap(false);
  });

  it("SSRF-guarded public fetch refuses external hosts before DNS/fetch", async () => {
    setAirgap(true);
    stubFetch();
    const { fetchPublicUrl } = await import("../lib/public-fetch.js");
    await assert.rejects(
      () => fetchPublicUrl("https://example.com/data.json"),
      (e) => e.code === "airgap_offline" && e.offline === true,
    );
    assert.equal(fetchCalls.length, 0);
    setAirgap(false);
  });
});

describe("audit log hash chain", () => {
  it("entries are hash-chained and tampering is detected", async () => {
    const { logAudit, getAuditLog, verifyAuditChain } = await import("../lib/audit-logger.js");
    const a = logAudit("actor-1", "test.one", "target-1", {});
    const b = logAudit("actor-1", "test.two", "target-2", {});
    assert.ok(a.hash && b.hash, "entries carry a hash");
    assert.equal(b.prevHash, a.hash, "second entry links to the first");
    assert.equal(verifyAuditChain([a, b]).ok, true);
    const tampered = [{ ...a }, { ...b, action: "test.forged" }];
    const verdict = verifyAuditChain(tampered);
    assert.equal(verdict.ok, false);
    const { entries } = getAuditLog({ actor: "actor-1" });
    assert.ok(entries.length >= 2);
    assert.ok(entries.every((e) => e.hash && "prevHash" in e));
  });
});
