// MCP re-audit 3 fix pins. Marker homes (body_json / metadata_json /
// tags_json / source + machine_kind columns, object source, tag union),
// runtime content shape parity, timeline actor shaping + anon gate,
// folded identity keys, truncated honesty, projection CPU budget, owner
// forms, system-scope rule, placeholder variants, rate eviction floor,
// convert validator/handler parity.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { searchDtus, getKindFacets, getTrending, semanticSearchDtus } from "../lib/cross-lens-discovery.js";
import { privateDtuHiddenFrom } from "../lib/dtu-read-access.js";
import { shapeMcpResult, stripIdentityFields, validateLensRunParams } from "../lib/mcp-public-tools.js";
import { mcpCallGuard } from "../lib/mcp-server-host.js";
import { gatherSourcesForQuery, expertAnswer } from "../lib/expert-mode.js";
import { verifyClaim } from "../lib/reason-verify.js";
import { billMacroCall } from "../lib/macro-billing.js";
import { makeActorActionCap } from "../lib/agent-guardrails.js";
import registerEventTimelineMacros from "../domains/event-timeline.js";
import registerPhysics from "../domains/physics.js";

const B = (o = {}) => ({ human: { summary: "zephyr s" }, ...o });
const sorted = (a) => [...a].sort();

// Schema with every marker home present.
function schemaDb() {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE dtus (id TEXT, type TEXT, title TEXT, creator_id TEXT, owner_user_id TEXT,
    data TEXT, content TEXT, body_json TEXT, metadata_json TEXT, tags_json TEXT,
    visibility TEXT, privacy TEXT, scope TEXT, federation_tier TEXT, source TEXT, machine_kind TEXT,
    lens_id TEXT, created_at TEXT, minted_by_provider TEXT, minted_by_model TEXT);
    CREATE TABLE royalty_lineage (id TEXT, child_id TEXT, parent_id TEXT, created_at TEXT);`);
  const ins = db.prepare("INSERT INTO dtus VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  // [id, fields]
  const rows = [
    ["bodyjson-personal", { body: B({ scope: "personal" }) }],
    ["bodyjson-private", { body: B({ scope: "global", visibility: "private" }) }],
    ["contentjson-private", { content: B({ scope: "global", visibility: "private" }) }],
    ["metadata-private", { data: B({ scope: "global" }), metadata: { visibility: "private" } }],
    ["metadata-scope-personal", { data: B({ scope: "global" }), metadata: { scope: "personal" } }],
    ["tagsjson-quar", { data: B({ scope: "global" }), tags: ["quarantine:x"] }],
    ["data-empty-bodyjson-priv", { data: {}, body: B({ visibility: "private" }) }],
    ["source-col-user", { data: B({ scope: "global" }), source: "user" }],
    ["machinekind-col", { data: B({ scope: "global" }), machine_kind: "code_snippet" }],
    ["source-object-user", { data: B({ scope: "global", source: { type: "user", id: "victim" } }) }],
    ["tags-empty-meta-quar", { data: B({ scope: "global", tags: [], meta: { tags: ["quarantine:x"] } }) }],
    ["meta-string-private", { data: B({ scope: "global", meta: "private" }) }],
    ["scope-open", { data: B({ scope: "open" }) }],
    ["public-ok", { data: B({ scope: "global" }), visibility: "public" }],
  ];
  rows.forEach(([id, f], i) => {
    ins.run(id, "kind-" + id, "Zephyr " + id, "victim", "victim",
      f.data ? JSON.stringify(f.data) : null,
      f.content ? JSON.stringify(f.content) : null,
      f.body ? JSON.stringify(f.body) : null,
      f.metadata ? JSON.stringify(f.metadata) : null,
      f.tags ? JSON.stringify(f.tags) : null,
      f.visibility ?? null, null, null, null, f.source ?? null, f.machine_kind ?? null,
      "math", `2026-01-${String(i + 1).padStart(2, "0")}`, "ProvX", "ModelY");
    db.prepare("INSERT INTO royalty_lineage VALUES (?,?,?,datetime('now'))").run("l" + id, "c" + id, id);
  });
  return { db, ids: rows.map(([id]) => id) };
}

describe("candidate completeness across marker homes (all 5 surfaces)", () => {
  it("anon sees only scope-open + public-ok everywhere", async () => {
    const { db, ids } = schemaDb();
    const expected = ["public-ok", "scope-open"];
    assert.deepEqual(sorted(searchDtus(db, "zephyr", { requesterId: null, limit: 50 }).results.map((r) => r.id)), expected, "search");
    assert.deepEqual(sorted(gatherSourcesForQuery(db, { query: "zephyr", userId: null, limit: 20 }).map((r) => r.id)), expected, "expert");
    assert.deepEqual(sorted(getKindFacets(db, null).map((f) => f.kind.replace("kind-", ""))), expected, "facets");
    assert.deepEqual(sorted(getTrending(db, { limit: 50 }).map((r) => r.id)), expected, "trending");
    for (const id of ids) {
      const v = await verifyClaim(db, { claim: "z", citationIds: [id], requesterId: null, anonymous: true, useCouncil: false, useProof: false });
      assert.equal(v.citationsResolved, expected.includes(id) ? 1 : 0, `verify ${id}`);
    }
    // Owner still reads own hidden rows.
    const own = searchDtus(db, "zephyr", { requesterId: "victim", limit: 50 }).results.map((r) => r.id);
    for (const id of ids) assert.ok(own.includes(id), `owner ${id}`);
  });
  it("runtime content_type/content shape: expert matches search/verify", async () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE dtus (id TEXT, content_type TEXT, title TEXT, creator_id TEXT, content TEXT, visibility TEXT, created_at TEXT)`);
    const ins = db.prepare("INSERT INTO dtus VALUES (?,?,?,?,?,?,?)");
    ins.run("c-private", "note", "Zephyr cpriv", "victim", JSON.stringify(B({ scope: "global", visibility: "private" })), null, "2026-01-01");
    ins.run("c-personal", "note", "Zephyr cpers", "victim", JSON.stringify(B({ scope: "personal" })), null, "2026-01-02");
    ins.run("c-public", "note", "Zephyr cpub", "victim", JSON.stringify(B({ scope: "global" })), "public", "2026-01-03");
    assert.deepEqual(searchDtus(db, "zephyr", { requesterId: null, limit: 50 }).results.map((r) => r.id), ["c-public"]);
    assert.deepEqual(gatherSourcesForQuery(db, { query: "zephyr", userId: null, limit: 20 }).map((r) => r.id), ["c-public"]);
    const v = await verifyClaim(db, { claim: "z", citationIds: ["c-private"], requesterId: null, anonymous: true, useCouncil: false, useProof: false });
    assert.equal(v.citationsResolved, 0);
  });
});

describe("system scope rule", () => {
  it("true system corpus visible anon; attacker-stamped hidden unless published", () => {
    // code-artifact writer shape: scope system, creator system, no visibility.
    assert.equal(privateDtuHiddenFrom({ scope: "system", creator_id: "system" }, null), false);
    assert.equal(privateDtuHiddenFrom({ visibility: "system", creator_id: "system" }, null), false);
    assert.equal(privateDtuHiddenFrom({ scope: "system", creator_id: "victim" }, null), true);
    assert.equal(privateDtuHiddenFrom({ scope: "system", creator_id: "victim", ownerId: "victim" }, "attacker"), true);
    assert.equal(privateDtuHiddenFrom({ scope: "system", creator_id: "victim", visibility: "public" }, null), false);
    // Restrictive marker closes even true system corpus.
    assert.equal(privateDtuHiddenFrom({ scope: "system", creator_id: "system", visibility: "private" }, null), true);
    assert.equal(privateDtuHiddenFrom({ scope: "system", creator_id: "system", tags: ["quarantine:x"] }, null), true);
    assert.equal(privateDtuHiddenFrom({ scope: "system", creator_id: "system", owner_user_id: "victim" }, null), true);
    // Scope open parity with visibility open; unknown scopes are
    // restrictive even against a public marker (re-audit 10
    // structural vocabulary supersedes the soft-unknown rule).
    assert.equal(privateDtuHiddenFrom({ scope: "open" }, null), false);
    assert.equal(privateDtuHiddenFrom({ scope: "org" }, null), true);
    assert.equal(privateDtuHiddenFrom({ scope: "org", visibility: "public" }, null), true);
  });
});

describe("malformed blob + system corpus in SQL", () => {
  it("malformed JSON blob fails closed per-row, neighbours unaffected", () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE dtus (id TEXT, type TEXT, title TEXT, creator_id TEXT, data TEXT, visibility TEXT, lens_id TEXT, created_at TEXT)`);
    const ins = db.prepare("INSERT INTO dtus VALUES (?,?,?,?,?,?,?,?)");
    ins.run("bad1", "note", "Zephyr bad", "victim", "{bad zephyr json", "public", "math", "2026-01-01");
    ins.run("sys1", "code_artifact", "Zephyr sys", "system", JSON.stringify({ core: { path: "x.js" } }), null, "math", "2026-01-02");
    db.exec(`ALTER TABLE dtus ADD COLUMN scope TEXT`);
    db.prepare("UPDATE dtus SET scope='system' WHERE id='sys1'").run();
    db.prepare("INSERT INTO dtus (id,type,title,creator_id,data,visibility,lens_id,created_at,scope) VALUES (?,?,?,?,?,?,?,?,?)")
      .run("atk1", "note", "Zephyr atk", "victim", JSON.stringify(B({ scope: "system" })), null, "math", "2026-01-03", null);
    // Re-audit 4 principle: marker extraction failure fails
    // closed — malformed bad1 is hidden anon despite its public
    // column, its system neighbour is unaffected, and the owner
    // still reads their own malformed row.
    const anon = sorted(searchDtus(db, "zephyr", { requesterId: null, limit: 10 }).results.map((r) => r.id));
    assert.deepEqual(anon, ["sys1"]);
    const expert = sorted(gatherSourcesForQuery(db, { query: "zephyr", userId: null, limit: 10 }).map((r) => r.id));
    assert.deepEqual(expert, ["sys1"]);
    const own = searchDtus(db, "zephyr", { requesterId: "victim", limit: 10 }).results.map((r) => r.id);
    assert.ok(own.includes("bad1"), "owner reads own malformed row");
  });
});

describe("owner forms + in-memory merge consistency", () => {
  it("blob owner_user_id-only owner reads own on all surfaces", async () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE dtus (id TEXT, type TEXT, title TEXT, creator_id TEXT, owner_user_id TEXT,
      data TEXT, visibility TEXT, privacy TEXT, scope TEXT, federation_tier TEXT, lens_id TEXT,
      created_at TEXT, minted_by_provider TEXT, minted_by_model TEXT);
      CREATE TABLE royalty_lineage (id TEXT, child_id TEXT, parent_id TEXT, created_at TEXT);`);
    const blob = JSON.stringify(B({ scope: "personal", owner_user_id: "victim" }));
    db.prepare("INSERT INTO dtus VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run("own1", "kind-own1", "Zephyr own1", null, null, blob, null, null, null, null, "math", "2026-01-01", "P", "M");
    db.prepare("INSERT INTO royalty_lineage VALUES ('l','c','own1',datetime('now'))").run();
    assert.deepEqual(searchDtus(db, "zephyr", { requesterId: "victim", limit: 10 }).results.map((r) => r.id), ["own1"]);
    assert.deepEqual(gatherSourcesForQuery(db, { query: "zephyr", userId: "victim", limit: 10 }).map((r) => r.id), ["own1"]);
    assert.deepEqual(getKindFacets(db, "victim").map((f) => f.kind), ["kind-own1"]);
    assert.deepEqual(getTrending(db, { limit: 10, requesterId: "victim" }).map((r) => r.id), ["own1"]);
    const v = await verifyClaim(db, { claim: "z", citationIds: ["own1"], requesterId: "victim", useCouncil: false, useProof: false });
    assert.equal(v.citationsResolved, 1);
    assert.deepEqual(searchDtus(db, "zephyr", { requesterId: "attacker", limit: 10 }).results, []);
  });
  it("memory merge: predicate-visible forms and owner forms resolve", () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE dtus (id TEXT, type TEXT, title TEXT, creator_id TEXT, data TEXT, lens_id TEXT, created_at TEXT)`);
    const mem = [
      ["m-no-markers", {}], ["m-vis-open", { visibility: "open" }], ["m-vis-global", { visibility: "global" }],
      ["m-scope-synced-hyphen", { scope: "synced-global" }], ["m-scope-zwsp-global", { scope: "glo\u200bbal" }],
      ["m-priv-creatorId", { scope: "personal", visibility: "private", creatorId: "victim" }],
      ["m-priv-owner-user-id", { scope: "personal", visibility: "private", owner_user_id: "victim" }],
      ["m-priv-canonical-diff-author", { scope: "personal", visibility: "private", owner_id: "victim", author: "someoneelse" }],
    ];
    const state = new Map(mem.map(([id, o], i) => [id, { id, title: "Nebula " + id, human: { summary: "nebula s" }, createdAt: `2026-03-0${i + 1}`, ...o }]));
    const anon = sorted(searchDtus(db, "nebula", { requesterId: null, stateDtus: state, limit: 100 }).results.map((r) => r.id));
    assert.deepEqual(anon, ["m-no-markers", "m-scope-synced-hyphen", "m-scope-zwsp-global", "m-vis-global", "m-vis-open"]);
    const own = sorted(searchDtus(db, "nebula", { requesterId: "victim", stateDtus: state, limit: 100 }).results.map((r) => r.id));
    for (const id of ["m-priv-creatorId", "m-priv-owner-user-id", "m-priv-canonical-diff-author"]) {
      assert.ok(own.includes(id), id);
    }
  });
});

function starDb(nPriv, nPubAfter = 1) {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE dtus (id TEXT, type TEXT, title TEXT, creator_id TEXT, owner_user_id TEXT,
    data TEXT, content TEXT, body_json TEXT, visibility TEXT, privacy TEXT, scope TEXT,
    federation_tier TEXT, lens_id TEXT, created_at TEXT, minted_by_provider TEXT, minted_by_model TEXT);
    CREATE TABLE royalty_lineage (id TEXT, child_id TEXT, parent_id TEXT, created_at TEXT);`);
  const ins = db.prepare("INSERT INTO dtus VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  const priv = JSON.stringify(B({ scope: "global" }));
  const pub = JSON.stringify(B({ scope: "global" }));
  db.transaction(() => {
    for (let i = 0; i < nPriv; i++) {
      ins.run("priv" + i, "kind-priv", "Zephyr priv " + i, "victim", "victim", priv, null, null,
        "private", null, null, null, "math", `2026-06-01T00:00:00.${String(i).padStart(6, "0")}`, "P", "M");
    }
    for (let i = 0; i < nPubAfter; i++) {
      ins.run("oldpub" + i, "kind-pub", "Zephyr oldpub " + i, "victim", "victim", pub, null, null,
        "public", null, null, null, "math", "2025-01-01", "P", "M");
    }
  })();
  return db;
}

describe("truncated honesty + semantic propagation", () => {
  it("exact budget exhausted with nothing after is NOT truncated", async () => {
    let r = searchDtus(starDb(10000, 0), "zephyr", { requesterId: null, limit: 30 });
    assert.equal(r.results.length, 0);
    assert.equal(r.truncated, false, JSON.stringify(r));
    assert.equal(r.scanned, 10000);
    r = searchDtus(starDb(9999, 1), "zephyr", { requesterId: null, limit: 30 });
    assert.deepEqual(r.results.map((x) => x.id), ["oldpub0"]);
    assert.equal(r.truncated, false, JSON.stringify(r));
    r = searchDtus(starDb(10500, 1), "zephyr", { requesterId: null, limit: 30 });
    assert.equal(r.truncated, true);
    const sem = await semanticSearchDtus(starDb(10500, 1), "zephyr", { requesterId: null, limit: 30 });
    assert.equal(sem.truncated, true, JSON.stringify(sem));
    assert.equal(sem.scanned, 10000);
    const f = getKindFacets(starDb(20000, 0), null);
    assert.equal(f.truncated, undefined, "facets exact budget not truncated");
    const f2 = getKindFacets(starDb(20500, 1), null);
    assert.equal(f2.truncated, true);
    const exp = await expertAnswer({ db: starDb(10500, 1), userId: null, query: "zephyr", opts: { refuseWhenNoSources: true } });
    assert.equal(exp.truncated, true, "expertAnswer propagates gather truncated");
  });
  it("anon expert/search/facets deadline-bounded at 10k hidden 20KB blobs", () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE dtus (id TEXT, type TEXT, title TEXT, creator_id TEXT, owner_user_id TEXT,
      data TEXT, content TEXT, body_json TEXT, visibility TEXT, privacy TEXT, scope TEXT,
      federation_tier TEXT, lens_id TEXT, created_at TEXT, minted_by_provider TEXT, minted_by_model TEXT)`);
    const ins = db.prepare("INSERT INTO dtus VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
    const big = JSON.stringify({ scope: "global", visibility: "private", human: { summary: "zephyr " + "x".repeat(20480) } });
    db.transaction(() => {
      for (let i = 0; i < 10000; i++) {
        ins.run("big" + i, "note", "Zephyr big" + i, "victim", "victim", big, null, null,
          "private", null, null, null, "math", "2026-01-01", "P", "M");
      }
    })();
    for (const [name, fn] of [
      ["search", () => searchDtus(db, "zephyr", { requesterId: null, limit: 30 })],
      ["expert", () => gatherSourcesForQuery(db, { query: "zephyr", userId: null, limit: 8 })],
      ["facets", () => getKindFacets(db, null)],
    ]) {
      const t = Date.now();
      const out = fn();
      const ms = Date.now() - t;
      assert.ok(ms < 6000, `${name} took ${ms}ms`); // scan+verify deadlines + parallel-load slack
      assert.equal((out.results || out).length, 0, name);
    }
  });
});

describe("identity strip folded keys", () => {
  it("wide key set + folded spellings stripped (timeline/search anon/expert meta)", () => {
    const payload = {
      actor_id: "v", owner_user_id: "v", creator_user_id: "v", created_by_id: "v",
      actor: "v", owner: "v", creator: "v", user: "v",
      "actor id": "v", "actor.id": "v", "actor\u200bid": "v", "ActorId ": "v",
      senderId: "v", accountId: "v", memberId: "v", playerId: "v",
      displayName: "v", handle: "v", emailAddress: "v@x", user_name: "v", author_name: "v",
      text: "hi",
    };
    for (const shaped of [
      shapeMcpResult("concord.event_timeline.recent", { ok: true, rows: [payload] }, { userId: "attacker" }),
      shapeMcpResult("concord.dtu.search", { ok: true, results: [payload] }, null),
      shapeMcpResult("concord.expert_mode.answer",
        { ok: true, answer: "a", sources: [{ id: "s", meta: { ...payload, provider: "P4", model: "M4" } }] }, null),
    ]) {
      const s = JSON.stringify(shaped);
      assert.ok(!s.includes('"v"') && !s.includes("v@x") && !s.includes("P4"), s);
      assert.ok(s.includes("hi") || s.includes('"s"'), s);
    }
    const str = stripIdentityFields({ prefixed: "x" + JSON.stringify({ actor_id: "v", text: "hi" }) });
    assert.ok(!JSON.stringify(str).includes('"v"'), JSON.stringify(str));
  });
});

describe("timeline domain shaping + anon gate", () => {
  it("search/range/detail/exportEvents strip actor for authed non-admin, refuse anon, admin keeps", async () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE event_timeline_log (id INTEGER, channel TEXT, world_id TEXT, actor_kind TEXT, actor_id TEXT, payload_json TEXT, created_at INTEGER);
      CREATE TABLE worlds (id TEXT, status TEXT, visibility TEXT, owner_id TEXT);
      INSERT INTO worlds VALUES ('w1','active',NULL,'victim');`);
    db.prepare("INSERT INTO event_timeline_log VALUES (1,'chat:message','w1','user','victim',?,?)")
      .run(JSON.stringify({ text: "hi", userId: "victim", email: "v@x", owner_user_id: "victim" }), Math.floor(Date.now() / 1000));
    const handlers = new Map();
    registerEventTimelineMacros((d, a, fn) => handlers.set(`${d}.${a}`, fn),
      { listRecent: (d) => d.prepare("SELECT * FROM event_timeline_log").all(), stats: () => ({ ok: true }) });
    const calls = [["recent", {}], ["search", { query: "hi" }], ["range", { fromTs: 1 }],
      ["detail", { id: 1 }], ["exportEvents", { format: "json" }], ["exportEvents", { format: "csv" }]];
    for (const [name, input] of calls) {
      const fn = handlers.get(`event_timeline.${name}`);
      const authed = await fn({ db, actor: { userId: "attacker" } }, input);
      assert.equal(authed.ok, true, `${name} authed`);
      assert.ok(!JSON.stringify(authed).includes("victim"), `${name} authed strips: ${JSON.stringify(authed).slice(0, 300)}`);
      for (const who of [{ actor: { userId: "anon" } }, { actor: { userId: "guest" } }, { actor: null }, {}]) {
        const anon = await fn({ db, ...who }, input);
        assert.equal(anon.ok, false, `${name} anon gate ${JSON.stringify(who)}`);
        assert.ok(!JSON.stringify(anon).includes("victim"), `${name} anon no leak`);
      }
      const admin = await fn({ db, actor: { userId: "boss", role: "operator" } }, input);
      assert.ok(JSON.stringify(admin).includes("victim"), `${name} admin keeps`);
    }
  });
});

describe("placeholders, rate eviction, convert parity", () => {
  it("guard + billing refuse ZWSP anon, guest, array userId", () => {
    const cap = () => makeActorActionCap({ perActorPerMin: 1000 });
    for (const userId of ["an\u200bon", "guest", " Guest ", ["realuser"], { id: "realuser" }]) {
      assert.equal(mcpCallGuard({ requiresAuth: true }, { authInfo: { actor: { userId } } }, cap()).allow, false, JSON.stringify(userId));
    }
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE macro_call_log (id INTEGER PRIMARY KEY, user_id TEXT, api_key_id TEXT, domain TEXT, macro_name TEXT, cost_units REAL, duration_ms INTEGER, status TEXT, cascade_payment_id TEXT, ref_id TEXT, ts INTEGER);
      CREATE TABLE api_monthly_usage (user_id TEXT, month TEXT, reads INTEGER DEFAULT 0, writes INTEGER DEFAULT 0, computes INTEGER DEFAULT 0, total_cost REAL DEFAULT 0, PRIMARY KEY(user_id, month));`);
    for (const userId of ["an\u200bon", "guest", ["realuser"]]) {
      billMacroCall(db, { userId, apiKeyId: "spoofkey", domain: "discovery", name: "search" });
    }
    assert.equal(db.prepare("SELECT COUNT(*) n FROM macro_call_log").get().n, 0);
  });
  it("eviction does not reset victim quota (global floor + tombstone)", () => {
    const cap = makeActorActionCap({ perActorPerMin: 2, maxEntries: 16, now: () => 1000 });
    let allowed = 0;
    for (let i = 0; i < 100; i++) if (cap.tryConsume("victim", 1000)) allowed++;
    assert.equal(allowed, 2);
    for (let i = 0; i < 20; i++) cap.tryConsume("filler" + i, 1000);
    let again = 0;
    for (let i = 0; i < 10; i++) if (cap.tryConsume("victim", 1000)) again++;
    assert.equal(again, 0, "evicted victim must not regain a fresh bucket");
  });
  it("convert validator/handler parity: proto units refused, temperature case accepted both", async () => {
    for (const p of [
      { value: 1, from: "__proto__", to: "km", kind: "length" },
      { value: 1, from: "m", to: "constructor", kind: "length" },
      { value: 1, from: "m", to: "km", kind: "__proto__" },
      { value: "1", from: "m", to: "km", kind: "length" },
    ]) {
      assert.equal(validateLensRunParams("physics", "convert-units", p).ok, false, JSON.stringify(p));
    }
    assert.equal(validateLensRunParams("physics", "convert-units", { value: 1, from: "c", to: "f", kind: "temperature" }).ok, true);
    const handlers = new Map();
    registerPhysics((d, a, fn) => handlers.set(`${d}.${a}`, fn));
    const fn = handlers.get("physics.convert-units");
    const low = await fn({ actor: { userId: "anon" } }, { data: {} }, { value: 100, from: "c", to: "f", kind: "temperature" });
    assert.equal(low.ok, true, JSON.stringify(low));
    assert.equal(low.result.result, 212);
    const proto = await fn({ actor: { userId: "anon" } }, { data: {} }, { value: 1, from: "__proto__", to: "km", kind: "length" });
    assert.equal(proto.ok, false);
    const strVal = await fn({ actor: { userId: "anon" } }, { data: {} }, { value: "1", from: "m", to: "km", kind: "length" });
    assert.equal(strVal.ok, false, "handler matches validator on string value");
  });
});
