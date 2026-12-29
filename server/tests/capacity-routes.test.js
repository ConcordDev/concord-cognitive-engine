// Capacity routes, proven against the real server:
//   1. POST /api/dtus persists and responds before enrichment that scans
//      existing records runs; the enrichment still lands afterwards.
//   2. search.semantic is a registered macro with viewer visibility.
//   3. GET /api/system/health is exempt from the anonymous rate cap.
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
  return { status: res.status, json };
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

  it("search.semantic is registered and respects viewer visibility", async () => {
    assert.equal(T.MACROS.get("search")?.has("semantic"), true, "search.semantic macro registered");
    const ownerCtx = T.makeInternalCtx(`capacity-owner-${suffix}`);
    const otherCtx = T.makeInternalCtx(`capacity-other-${suffix}`);
    const phrase = `zephyrquill ${suffix} harmonic ledger`;
    const created = await T.runMacro("dtu", "create", {
      title: `Semantic target ${suffix}`,
      content: phrase,
      tags: ["capacity-test"],
      source: "user",
      visibility: "private",
      human: { summary: phrase },
      core: {
        definitions: [`${phrase} definition.`],
        claims: [`${phrase} claim.`],
      },
    }, ownerCtx);
    assert.equal(created.ok, true, JSON.stringify(created).slice(0, 300));
    const id = created.dtu.id;

    // Embedding is asynchronous; poll until the record is searchable.
    let found = null;
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const out = await T.runMacro("search", "semantic", { q: phrase, limit: 20 }, ownerCtx);
      assert.equal(out.ok, true, JSON.stringify(out).slice(0, 200));
      assert.ok(Array.isArray(out.results), "results array shape");
      found = out.results.find((r) => r.id === id) || null;
      if (found) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    assert.ok(found, "owner finds their own record via search.semantic");

    const other = await T.runMacro("search", "semantic", { q: phrase, limit: 20 }, otherCtx);
    assert.equal(other.ok, true);
    assert.equal(
      other.results.some((r) => r.id === id),
      false,
      "another viewer never sees the private record",
    );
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
    }
  });
});
