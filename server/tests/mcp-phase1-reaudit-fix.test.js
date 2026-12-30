// MCP Phase 1 re-audit fix pins (pass 2). Every case failed against the
// pre-fix tree: facets/trending leaked private markers the SQL approximation
// missed, expert gather omitted meta/source/machine and emptied on NULL
// scope, empty-string columns overrode restrictive blobs (and vice versa),
// overfetch starved public rows behind private ones, actor stripping had a
// depth cliff and missed key spellings / string payloads, and placeholder
// identities reached auth/billing paths.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { searchDtus, getKindFacets, getTrending } from "../lib/cross-lens-discovery.js";
import { privateDtuHiddenFrom } from "../lib/dtu-read-access.js";
import { shapeMcpResult, validateLensRunParams } from "../lib/mcp-public-tools.js";
import { mcpCallGuard } from "../lib/mcp-server-host.js";
import { gatherSourcesForQuery, expertAnswer } from "../lib/expert-mode.js";
import { verifyClaim } from "../lib/reason-verify.js";
import { billMacroCall } from "../lib/macro-billing.js";
import { makeActorActionCap } from "../lib/agent-guardrails.js";
import registerEventTimelineMacros from "../domains/event-timeline.js";
import registerPhysics from "../domains/physics.js";

// Full-column schema (scope/privacy/federation columns present).
function fullDb() {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE dtus (id TEXT, type TEXT, title TEXT, creator_id TEXT, owner_user_id TEXT,
    data TEXT, content TEXT, body_json TEXT, visibility TEXT, privacy TEXT, scope TEXT,
    federation_tier TEXT, lens_id TEXT, created_at TEXT, minted_by_provider TEXT, minted_by_model TEXT);
    CREATE TABLE royalty_lineage (id TEXT, child_id TEXT, parent_id TEXT, created_at TEXT);`);
  const ins = db.prepare("INSERT INTO dtus VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  const rows = [
    ["empty-vis-col", { scope: "global", visibility: "private", human: { summary: "zephyr s" } }, { visibility: "" }],
    ["empty-priv-col", { scope: "global", privacy: "private", human: { summary: "zephyr s" } }, { privacy: "" }],
    ["empty-fed-col", { scope: "global", federation_tier: "local", human: { summary: "zephyr s" } }, { federation_tier: "" }],
    ["scope-col-personal-blob-global", { scope: "global", human: { summary: "zephyr s" } }, { scope: "personal" }],
    ["scope-col-personal-blob-empty", { scope: "", human: { summary: "zephyr s" } }, { scope: "personal" }],
    ["priv-col-private-blob-clean", { scope: "global", human: { summary: "zephyr s" } }, { privacy: "private" }],
    ["fed-col-local-blob-clean", { scope: "global", human: { summary: "zephyr s" } }, { federation_tier: "local" }],
    ["blob-followers", { scope: "global", privacy: "followers_only", human: { summary: "zephyr s" } }, {}],
    ["blob-fed-local", { scope: "global", federation_tier: "local", human: { summary: "zephyr s" } }, {}],
    ["blob-meta-vis-private", { scope: "global", meta: { visibility: "private" }, human: { summary: "zephyr s" } }, {}],
    ["blob-meta-vis-private-top-public", { scope: "global", visibility: "public", meta: { visibility: "private" }, human: { summary: "zephyr s" } }, {}],
    ["blob-source-user", { scope: "global", source: "user", human: { summary: "zephyr s" } }, {}],
    ["blob-machine-code", { scope: "global", machine: { kind: "code_snippet" }, human: { summary: "zephyr s" } }, {}],
    ["blob-personal-published", { scope: "personal", visibility: "public", human: { summary: "zephyr s" } }, {}],
    ["blob-quarantine", { scope: "global", tags: [" quarantine:review"], human: { summary: "zephyr s" } }, {}],
    ["author-attacker", { scope: "personal", author: "attacker", ownerId: "victim", human: { summary: "zephyr s" } }, {}],
    ["null-scope-public", { visibility: "public", human: { summary: "zephyr s" } }, { visibility: "public" }],
    ["public-ok", { scope: "global", visibility: "public", human: { summary: "zephyr s" } }, { visibility: "public" }],
  ];
  rows.forEach(([id, blob, cols], i) => {
    ins.run(id, "kind-" + id, "Zephyr " + id, "victim", "victim", JSON.stringify(blob), null, JSON.stringify(blob),
      cols.visibility ?? null, cols.privacy ?? null, cols.scope ?? null, cols.federation_tier ?? null,
      "math", `2026-01-${String(i + 1).padStart(2, "0")}`, "ProvX", "ModelY");
    db.prepare("INSERT INTO royalty_lineage VALUES (?,?,?,datetime('now'))").run("lin" + i, "child" + i, id);
  });
  return db;
}
const PUBLIC_IDS = ["blob-personal-published", "null-scope-public", "public-ok"];
const sorted = (a) => [...a].sort();

describe("unified visibility predicate (most-restrictive, empty=absent)", () => {
  it("marker normalisation: arrays, zero-width, case/trim, source/machine, quarantine tag", () => {
    const hidden = (d) => privateDtuHiddenFrom({ ownerId: "victim", ...d }, "attacker");
    assert.equal(hidden({ scope: ["personal"] }), true);
    assert.equal(hidden({ scope: "global", visibility: ["private"] }), true);
    assert.equal(hidden({ scope: "global", visibility: "private\u200b" }), true);
    assert.equal(hidden({ scope: "global", source: " User " }), true);
    assert.equal(hidden({ scope: "global", source: "user:import" }), true);
    assert.equal(hidden({ scope: "global", machine: { kind: " Code_Snippet " } }), true);
    assert.equal(hidden({ scope: "global", tags: [" quarantine:x"] }), true);
    assert.equal(hidden({ scope: 42 }), true);
    assert.equal(hidden({ scope: "global", visibility: { x: 1 } }), true);
    assert.equal(hidden({ scope: "global", meta: { visibility: "private" }, visibility: "public" }), true);
    // Deliberate pass-30 rule: a mixed plain-array container is
    // restrictive-wins hard like every container shape, even
    // beside published visibility.
    assert.equal(hidden({ scope: ["global", "personal"], visibility: "public" }), true);
    assert.equal(hidden({ scope: "personal", visibility: "" }), true); // empty is absent, not published
    assert.equal(hidden({ scope: "global", privacy: "friends" }), true);
  });
  it("owner claims: canonical owner_id wins; divergent non-canonical hides from both", () => {
    const d = { scope: "personal", author: "attacker", ownerId: "victim" };
    assert.equal(privateDtuHiddenFrom(d, "attacker"), true);
    assert.equal(privateDtuHiddenFrom(d, "victim"), true);
    assert.equal(privateDtuHiddenFrom({ ...d, owner_id: "victim" }, "victim"), false);
    assert.equal(privateDtuHiddenFrom({ ...d, owner_id: "victim" }, "attacker"), true);
    // Same person, both id forms stamped on the viewer: covered claims resolve.
    assert.equal(privateDtuHiddenFrom(d, ["attacker", "victim"]), false);
    assert.equal(privateDtuHiddenFrom({ scope: "personal", ownerId: 12345 }, "12345"), false);
    assert.equal(privateDtuHiddenFrom({ scope: "personal", ownerId: "victim" }, " Anon "), true);
  });
});

describe("all surfaces agree (search / verify / expert / facets / trending)", () => {
  it("anonymous sees exactly the public set everywhere; no creator_id in trending", async () => {
    const db = fullDb();
    assert.deepEqual(sorted(searchDtus(db, "zephyr", { requesterId: null, limit: 50 }).results.map((r) => r.id)), PUBLIC_IDS);
    assert.deepEqual(sorted(getKindFacets(db, null).map((f) => f.kind.replace("kind-", ""))), PUBLIC_IDS);
    const trending = getTrending(db, { limit: 50 });
    assert.deepEqual(sorted(trending.map((r) => r.id)), PUBLIC_IDS);
    for (const r of trending) assert.equal("creator_id" in r, false);
    assert.deepEqual(sorted(gatherSourcesForQuery(db, { query: "zephyr", userId: null, limit: 20 }).map((s) => s.id)), PUBLIC_IDS);
    for (const id of [...PUBLIC_IDS, "empty-vis-col", "scope-col-personal-blob-global", "blob-meta-vis-private", "author-attacker"]) {
      const v = await verifyClaim(db, { claim: "zephyr", citationIds: [id], requesterId: null, anonymous: true });
      assert.equal(v.citationsResolved, PUBLIC_IDS.includes(id) ? 1 : 0, id);
    }
  });
  it("attacker sees the public set; owner sees own rows incl. canonical-owner row", () => {
    const db = fullDb();
    assert.deepEqual(sorted(searchDtus(db, "zephyr", { requesterId: "attacker", limit: 50 }).results.map((r) => r.id)), PUBLIC_IDS);
    assert.deepEqual(sorted(getKindFacets(db, "attacker").map((f) => f.kind.replace("kind-", ""))), PUBLIC_IDS);
    assert.deepEqual(sorted(getTrending(db, { limit: 50, requesterId: "attacker" }).map((r) => r.id)), PUBLIC_IDS);
    const own = searchDtus(db, "zephyr", { requesterId: "victim", limit: 50 }).results.map((r) => r.id);
    assert.ok(own.includes("author-attacker"), "canonical owner_user_id column resolves for victim");
    assert.ok(own.includes("empty-vis-col") && own.includes("blob-quarantine"));
    const ownTrending = getTrending(db, { limit: 50, requesterId: "victim" });
    assert.ok(ownTrending.some((r) => r.id === "empty-vis-col"));
    assert.ok(ownTrending.every((r) => r.creator_id === "victim"));
  });
  it("prod-like schema (no scope/privacy/federation columns): expert does not leak meta/source/machine", () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE dtus (id TEXT, type TEXT, title TEXT, creator_id TEXT, data TEXT, content TEXT, visibility TEXT, lens_id TEXT, created_at TEXT, minted_by_provider TEXT, minted_by_model TEXT)`);
    const ins = db.prepare("INSERT INTO dtus VALUES (?,?,?,?,?,?,?,?,?,?,?)");
    const prows = [
      ["p-meta-private", { scope: "global", meta: { visibility: "private" }, human: { summary: "quasar secret" } }, null],
      ["p-source-user", { scope: "global", source: "user", human: { summary: "quasar secret" } }, null],
      ["p-machine-code", { scope: "global", machine: { kind: "code_snippet" }, human: { summary: "quasar secret" } }, null],
      ["p-empty-vis-col", { scope: "global", visibility: "private", human: { summary: "quasar secret" } }, ""],
      ["p-personal-published", { scope: "personal", visibility: "public", human: { summary: "quasar pub" } }, "public"],
      ["p-global-ok", { scope: "global", human: { summary: "quasar public" } }, null],
    ];
    prows.forEach(([id, blob, vis], i) => ins.run(id, "note", "Quasar " + id, "victim", JSON.stringify(blob), null, vis, "math", `2026-02-0${i + 1}`, "P", "M"));
    const want = ["p-global-ok", "p-personal-published"];
    assert.deepEqual(sorted(searchDtus(db, "quasar", { requesterId: null, limit: 50 }).results.map((r) => r.id)), want);
    assert.deepEqual(sorted(gatherSourcesForQuery(db, { query: "quasar", userId: null, limit: 20 }).map((s) => s.id)), want);
  });
  it("in-memory merge: divergent author/ownerId hidden from both claimants", () => {
    const db = fullDb();
    const stateDtus = new Map([
      ["m-divergent", { id: "m-divergent", title: "Nebula x", scope: "personal", author: "attacker", ownerId: "victim", human: { summary: "nebula s" }, createdAt: "2026-03-01" }],
      ["m-global-ok", { id: "m-global-ok", title: "Nebula x", scope: "global", ownerId: "victim", human: { summary: "nebula s" }, createdAt: "2026-03-02" }],
    ]);
    for (const who of [null, "attacker", "victim"]) {
      assert.deepEqual(searchDtus(db, "nebula", { requesterId: who, stateDtus, limit: 50 }).results.map((r) => r.id), ["m-global-ok"], String(who));
    }
  });
});

describe("overfetch starvation", () => {
  function starvedDb(privateCount) {
    const db = fullDb();
    db.exec("DELETE FROM dtus; DELETE FROM royalty_lineage;");
    const ins = db.prepare("INSERT INTO dtus VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
    ins.run("old-public", "note", "Zephyr old public", "victim", "victim",
      JSON.stringify({ scope: "global", human: { summary: "zephyr pub" } }), null, null,
      "public", null, null, null, "math", "2025-01-01", "P", "M");
    const blob = JSON.stringify({ scope: "global", human: { summary: "zephyr priv" } });
    for (let i = 0; i < privateCount; i++) {
      ins.run("priv" + i, "note", "Zephyr priv " + i, "victim", "victim", blob, null, null,
        "private", null, null, null, "math",
        `2026-06-01T${String(Math.floor(i / 3600)).padStart(2, "0")}:${String(Math.floor(i / 60) % 60).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`, "P", "M");
    }
    return db;
  }
  it("350 private newer rows do not starve the public row (search + expert)", () => {
    const db = starvedDb(350);
    assert.deepEqual(searchDtus(db, "zephyr", { requesterId: null, limit: 30 }).results.map((r) => r.id), ["old-public"]);
    assert.deepEqual(gatherSourcesForQuery(db, { query: "zephyr", userId: null, limit: 8 }).map((s) => s.id), ["old-public"]);
  });
  it("scan cap is honest: truncated flag when budget exhausts before limit fills", () => {
    const db = starvedDb(6000);
    const r = searchDtus(db, "zephyr", { requesterId: null, limit: 30 });
    // Either the public row is found within budget, or truncation is named —
    // never a silent empty that looks like "nothing exists".
    assert.ok(r.results.length > 0 || r.truncated === true, JSON.stringify({ n: r.results.length, truncated: r.truncated }));
  });
});

describe("actor stripping (recursive, no depth cliff, string payloads)", () => {
  it("timeline shaping strips wide key set at any depth and inside string payloads", () => {
    let deep = { actor_id: "deep-secret", userId: "deep-secret2" };
    for (let i = 0; i < 12; i++) deep = { nest: deep };
    const out = shapeMcpResult("concord.event_timeline.recent",
      { ok: true, rows: [{ id: 1, actor_id: "victim", payload_json: JSON.stringify({ actor_id: "victim" }),
        payload: { text: "hi", author: "victim", authorId: "victim", createdBy: "victim", username: "victimname", email: "v@example.com", odId: "victim", deep } }] },
      { userId: "attacker" });
    const s = JSON.stringify(out);
    assert.ok(!s.includes("victim"), s);
    assert.ok(!s.includes("deep-secret"), s);
    assert.ok(s.includes("hi"));
    const out2 = shapeMcpResult("concord.event_timeline.recent",
      { ok: true, rows: [{ id: 2, actor_id: "victim", payload: JSON.stringify({ actor_id: "victim", text: "hi" }) }] },
      { userId: "attacker" });
    assert.ok(!JSON.stringify(out2).includes("victim"), JSON.stringify(out2));
    assert.ok(JSON.stringify(out2).includes("hi"));
    // Cycle-safe.
    const cyc = { text: "x" }; cyc.self = cyc; cyc.actor_id = "victim";
    const out3 = shapeMcpResult("concord.event_timeline.recent", { ok: true, rows: [{ id: 3, payload: cyc }] }, { userId: "attacker" });
    assert.ok(!JSON.stringify(out3).includes("victim"));
    // Admin keeps identity.
    const adm = shapeMcpResult("concord.event_timeline.recent",
      { ok: true, rows: [{ id: 4, actor_id: "victim", payload: { userId: "victim" } }] }, { userId: "boss", role: "admin" });
    assert.ok(JSON.stringify(adm).includes("victim"));
  });
  it("direct event_timeline.recent macro shapes rows for non-admin callers", async () => {
    const handlers = new Map();
    registerEventTimelineMacros((d, a, fn) => handlers.set(`${d}.${a}`, fn), {
      listRecent: () => [{ id: 1, channel: "chat:message", actor_id: "victim", actor_kind: "user",
        payload_json: JSON.stringify({ actor_id: "victim", text: "hi" }),
        payload: { actor_id: "victim", author: "victim", text: "hi" } }],
      stats: () => ({ ok: true }),
    });
    const recent = handlers.get("event_timeline.recent");
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE event_timeline_log (id INTEGER,channel TEXT,world_id TEXT,actor_kind TEXT,actor_id TEXT,payload_json TEXT,created_at INTEGER);
      CREATE TABLE dtus (id TEXT,type TEXT,title TEXT,data TEXT,body_json TEXT,content TEXT,creator_id TEXT,tier TEXT,created_at TEXT);`);
    db.prepare("INSERT INTO event_timeline_log VALUES (1,'chat:message',NULL,'user','victim',?,?)")
      .run(JSON.stringify({ actor_id: "victim", author: "victim", text: "hi" }),
        Math.floor(Date.now() / 1000));
    const authed = await recent({ db, actor: { userId: "attacker" } }, {});
    assert.ok(!JSON.stringify(authed).includes("victim"), JSON.stringify(authed));
    assert.ok(JSON.stringify(authed).includes("hi"));
    const admin = await recent({ db, actor: { userId: "boss", role: "admin" } }, {});
    assert.ok(JSON.stringify(admin).includes("victim"));
  });
  it("expert failure/success anon shaping strips provider/model/creator at any depth", () => {
    const fail = shapeMcpResult("concord.expert_mode.answer",
      { ok: false, error: "brain_failed", provider: "ProvX", model: "ModelY", sources: [{ id: "s1", creatorId: "victim" }] }, null);
    assert.ok(!JSON.stringify(fail).includes("ProvX") && !JSON.stringify(fail).includes("victim"), JSON.stringify(fail));
    const ok = shapeMcpResult("concord.expert_mode.answer",
      { ok: true, answer: "a", provider: "P", model: "M", provenance: { provider: "P2", model: "M2" },
        sources: [{ id: "s1", creatorId: "victim", meta: { creator_id: "victim", mintedByModel: "M3" } }] }, null);
    const s = JSON.stringify(ok);
    assert.ok(!s.includes("victim") && !s.includes("P2") && !s.includes("M3"), s);
  });
  it("search shaping strips creator/author variants for anonymous", () => {
    const out = shapeMcpResult("concord.dtu.search",
      { ok: true, results: [{ id: "d1", creator_id: "victim", creatorId: "victim", author: "victim", ownerId: "victim" }] }, null);
    assert.ok(!JSON.stringify(out).includes("victim"), JSON.stringify(out));
  });
});

describe("placeholder identities, billing, rate cap, citations, convert-units", () => {
  it("mcpCallGuard refuses placeholder userIds on auth tools", () => {
    for (const userId of ["anon", "Anon", " anon ", "anonymous", "ANONYMOUS", ""]) {
      const g = mcpCallGuard({ requiresAuth: true }, { authInfo: { actor: { userId } } });
      assert.equal(g.allow, false, JSON.stringify(userId));
    }
    assert.equal(mcpCallGuard({ requiresAuth: true }, { authInfo: { actor: { userId: "real1" } } }).allow, true);
  });
  it("billing placeholder variants write no row", () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE macro_call_log (id INTEGER PRIMARY KEY, user_id TEXT, api_key_id TEXT, domain TEXT, macro_name TEXT, cost_units REAL, duration_ms INTEGER, status TEXT, cascade_payment_id TEXT, ref_id TEXT, ts INTEGER);
             CREATE TABLE api_monthly_usage (user_id TEXT, month TEXT, reads INTEGER DEFAULT 0, writes INTEGER DEFAULT 0, computes INTEGER DEFAULT 0, total_cost REAL DEFAULT 0, PRIMARY KEY(user_id,month));`);
    for (const userId of [null, "anon", "Anon", " anon ", "anonymous", ""]) {
      billMacroCall(db, { userId, domain: "discovery", name: "search" });
    }
    assert.equal(db.prepare("SELECT COUNT(*) n FROM macro_call_log").get().n, 0);
    billMacroCall(db, { userId: "realuser", domain: "discovery", name: "search" });
    assert.equal(db.prepare("SELECT COUNT(*) n FROM macro_call_log").get().n, 1);
  });
  it("rate-cap store is bounded (eviction/TTL)", () => {
    let clock = 0;
    const cap = makeActorActionCap({ perActorPerMin: 2, now: () => clock });
    for (let i = 0; i < 20000; i++) cap.tryConsume("actor-" + i);
    assert.ok(cap._state.size <= 10000, `size=${cap._state.size}`);
    clock += 10 * 60 * 1000;
    cap.tryConsume("fresh");
    assert.ok(cap._state.size <= 10000, `size after ttl=${cap._state.size}`);
  });
  it("expert citationsRecorded is honest and anonymous writes nothing", async () => {
    const db = fullDb();
    const before = db.prepare("SELECT COUNT(*) n FROM royalty_lineage").get().n;
    const r = await expertAnswer({ db, userId: "anon", query: "zephyr", opts: { refuseWhenNoSources: true } });
    assert.equal(r.citationsRecorded, 0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM royalty_lineage").get().n, before);
  });
  it("physics convert-units __proto__ kind refused, not NaN ok", async () => {
    assert.equal(validateLensRunParams("physics", "convert-units", { value: 1, from: "m", to: "km", kind: "__proto__" }).ok, false);
    const handlers = new Map();
    registerPhysics((d, a, fn) => handlers.set(`${d}.${a}`, fn));
    const fn = handlers.get("physics.convert-units");
    const r = await fn({ actor: { userId: "anon" } }, { data: {} }, { value: 1, from: "constructor", to: "toString", kind: "__proto__" });
    assert.equal(r.ok, false, JSON.stringify(r));
    const ok = await fn({ actor: { userId: "anon" } }, { data: {} }, { value: 1000, from: "m", to: "km", kind: "length" });
    assert.equal(ok.ok, true, JSON.stringify(ok));
  });
});
