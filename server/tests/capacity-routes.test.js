// Capacity routes, proven against the real server:
//   1. POST /api/dtus persists and responds before enrichment that scans
//      existing records runs; the enrichment still lands afterwards,
//      and the periodic backstop covers a dropped enrichment.
//   2. search.semantic is a registered macro with viewer visibility and
//      an honest keyword fallback when no embedder/vector is available
//      (hermetic: seeded record, no embedding poll, no network).
//   3. Ranked search keeps global-scope records for anonymous callers.
//   4. GET /api/system/health answers anonymous polls from a cheap
//      cached path under its own rate bucket.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { load } from "./depth/_harness.js";

process.env.CONCORD_LOAD_SHED_ENABLED = "0";

const suffix = Math.random().toString(36).slice(2, 10);
let T;
let server;
let base;

before(async () => {
  T = await load();
  await new Promise((resolve) => {
    server = T.app.listen(0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await T.drainDtuPostQueue();
  await new Promise((resolve) => server.close(resolve));
});

async function api(method, path, body = null, token = null) {
  const headers = { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 (capacity-test)" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, headers: res.headers };
}

async function registerAndLogin() {
  const creds = {
    username: `capacity_${suffix}`,
    email: `capacity_${suffix}@example.com`,
    password: `Capacity!${suffix}`,
    dateOfBirth: "1990-01-01",
  };
  const reg = await api("POST", "/api/auth/register", creds);
  assert.ok(reg.json.ok || reg.json.user || reg.json.token, `register failed: ${JSON.stringify(reg.json).slice(0, 200)}`);
  const login = await api("POST", "/api/auth/login", { username: creds.username, password: creds.password });
  assert.ok(login.json.token, `login failed: ${JSON.stringify(login.json).slice(0, 200)}`);
  return login.json.token;
}

describe("capacity routes", () => {
  it("POST /api/dtus responds before shadow-promotion enrichment, which still lands", async () => {
    const marker = `capacity invariant ${suffix} holds under load`;
    // Three existing records share the invariant, so creating a fourth
    // crosses the shadow-promotion threshold during enrichment.
    for (let i = 0; i < 3; i++) {
      T.STATE.dtus.set(`capacity-seed-${suffix}-${i}`, {
        id: `capacity-seed-${suffix}-${i}`,
        title: `Capacity seed ${suffix} ${i}`,
        tier: "regular",
        tags: ["capacity-test"],
        ownerId: "system",
        visibility: "private",
        core: { definitions: [], invariants: [marker], claims: [], examples: [], nextActions: [] },
        human: { summary: "seed", bullets: [], examples: [] },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
    const shadowWithMarker = () =>
      [...T.STATE.shadowDtus.values()].some(
        (s) => (s.core?.invariants || []).some((inv) => String(inv).includes(suffix)),
      );
    assert.equal(shadowWithMarker(), false);

    const token = await registerAndLogin();
    const created = await api("POST", "/api/dtus", {
      title: `Capacity create ${suffix}`,
      content: "A record created to prove enrichment is deferred.",
      tags: ["capacity-test"],
      source: "user",
      visibility: "private",
      human: { summary: "Deferred enrichment proof." },
      core: {
        definitions: ["Deferred enrichment: post-persist scans run after the response."],
        invariants: [marker],
        claims: ["The response returns before shadow promotion runs."],
      },
    }, token);
    assert.equal(created.json.ok, true, JSON.stringify(created.json).slice(0, 300));
    assert.ok(created.json.dtu?.id, "response shape keeps ok + dtu.id");

    // Persisted already, enrichment not yet applied.
    assert.ok(T.STATE.dtus.has(created.json.dtu.id), "record persisted before response");
    assert.equal(shadowWithMarker(), false, "enrichment must not run on the request path");

    await T.drainDtuPostQueue();
    assert.equal(shadowWithMarker(), true, "enrichment lands after the queue drains");
  });

  it("search.semantic is hermetic, visibility-scoped, and honestly labelled", async () => {
    assert.equal(T.MACROS.get("search")?.has("semantic"), true, "search.semantic macro registered");
    const ownerId = `capacity-owner-${suffix}`;
    const ownerCtx = T.makeInternalCtx(ownerId);
    const otherCtx = T.makeInternalCtx(`capacity-other-${suffix}`);
    const phrase = `zephyrquill ${suffix} harmonic ledger`;
    // Seeded directly with no embedding vector: whether or not an
    // embedder is reachable in this environment, the macro must find
    // the record (keyword fallback) and say which mode produced it —
    // never a silent empty result.
    const id = `capacity-semantic-${suffix}`;
    T.STATE.dtus.set(id, {
      id,
      title: `Semantic target ${suffix}`,
      tier: "regular",
      tags: ["capacity-test"],
      ownerId,
      visibility: "private",
      scope: "local",
      core: { definitions: [`${phrase} definition.`], invariants: [], claims: [`${phrase} claim.`], examples: [], nextActions: [] },
      human: { summary: phrase, bullets: [], examples: [] },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const out = await T.runMacro("search", "semantic", { q: phrase, limit: 20 }, ownerCtx);
    assert.equal(out.ok, true, JSON.stringify(out).slice(0, 200));
    assert.ok(Array.isArray(out.results), "results array shape");
    assert.ok(
      out.mode === "semantic" || out.mode === "keyword-fallback",
      `mode is labelled, got ${out.mode}`,
    );
    assert.equal(typeof out.embedderAvailable, "boolean");
    assert.ok(out.results.some((r) => r.id === id), "owner finds their own record without an embedding poll");

    const other = await T.runMacro("search", "semantic", { q: phrase, limit: 20 }, otherCtx);
    assert.equal(other.ok, true);
    assert.equal(
      other.results.some((r) => r.id === id),
      false,
      "another viewer never sees the private record",
    );
  });

  it("ranked search keeps global-scope records and labels its mode", async () => {
    const phrase = `rankedquill ${suffix} global ledger`;
    const id = `capacity-ranked-${suffix}`;
    T.STATE.dtus.set(id, {
      id,
      title: `Ranked target ${suffix}`,
      tier: "regular",
      tags: ["capacity-test"],
      ownerId: "system",
      visibility: "public",
      scope: "global",
      core: { definitions: [`${phrase} definition.`], invariants: [], claims: [], examples: [], nextActions: [] },
      human: { summary: phrase, bullets: [], examples: [] },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const res = await api("GET", `/api/search/ranked?q=${encodeURIComponent(phrase)}&limit=20`);
    assert.equal(res.status, 200, JSON.stringify(res.json).slice(0, 200));
    assert.ok(
      res.json.mode === "semantic" || res.json.mode === "keyword-fallback",
      `ranked mode is labelled, got ${res.json.mode}`,
    );
    const hit = (res.json.results || []).find((r) => (r.dtuId || r.id) === id);
    assert.ok(hit, "global-scope record survives ranked scope filtering for anon");
    assert.equal(hit.scope, "public");
  });

  it("post-processing backstop promotes a pattern whose enrichment was dropped", async () => {
    const marker = `backstop invariant ${suffix} holds`;
    for (let i = 0; i < 4; i++) {
      T.STATE.dtus.set(`capacity-backstop-${suffix}-${i}`, {
        id: `capacity-backstop-${suffix}-${i}`,
        title: `Backstop seed ${suffix} ${i}`,
        tier: "regular",
        tags: ["capacity-test"],
        ownerId: "system",
        visibility: "private",
        core: { definitions: [], invariants: [marker], claims: [], examples: [], nextActions: [] },
        human: { summary: "seed", bullets: [], examples: [] },
        createdAt: new Date(Date.now() + i).toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
    const shadowWithMarker = () =>
      [...T.STATE.shadowDtus.values()].some(
        (s) => (s.core?.invariants || []).some((inv) => String(inv).includes(suffix) && String(inv).includes("backstop")),
      );
    assert.equal(shadowWithMarker(), false);
    assert.equal(typeof T.runDtuPostBackstop, "function");
    T.runDtuPostBackstop();
    await T.drainDtuPostQueue();
    assert.equal(shadowWithMarker(), true, "backstop pass lands the promotion");
    // The queue drain is registered ahead of the database-close
    // shutdown callback, so enrichment lands before the handle closes.
    assert.equal(T.shutdownCallbackTags()[0], "dtu-post-queue-drain");
  });

  it("GET /api/system/health is exempt from the anonymous rate cap", async () => {
    for (const ip of ["127.0.0.1", "::ffff:127.0.0.1", "::1"]) {
      await T.resetRateLimitsForIp(ip);
    }
    // The anonymous cap is 30/min; poll past it.
    for (let i = 0; i < 40; i++) {
      const res = await api("GET", "/api/system/health");
      assert.notEqual(res.json.code, "ANON_RATE_LIMIT", `poll ${i} hit the anonymous cap`);
      assert.equal(res.status, 200, `poll ${i} status ${res.status}`);
      assert.equal(res.json.ok, true);
      // Anonymous shape stays minimal and cheap: status + brains only.
      assert.deepEqual(Object.keys(res.json.health).sort(), ["brains", "status"]);
      // Its own dedicated bucket is mounted (not a dead exemption):
      // the bucket header rides every response.
      assert.ok(res.headers.get("x-ratelimit-remaining") !== null, "dedicated health bucket header");
      assert.match(res.headers.get("cache-control") || "", /private/);
    }
  });
});
