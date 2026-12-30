// MCP re-audit 7 fix pins: oversize lexical underscore keys + big
// containers, timeline dot/generic/bare channels, world ZWSP/NBSP
// status, strip new keys/email/text forms, prose marker forms,
// CPU/oracle bounds.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { searchDtus, getKindFacets, getTrending } from "../lib/cross-lens-discovery.js";
import { gatherSourcesForQuery } from "../lib/expert-mode.js";
import { verifyClaim } from "../lib/reason-verify.js";
import { stripIdentityFields, isIdentityFieldKey } from "../lib/mcp-public-tools.js";
import registerEventTimelineMacros from "../domains/event-timeline.js";
import { listRecent, stats } from "../lib/event-timeline.js";

const pad = (n) => "x".repeat(n);
const B = (head, mid, padA = 150000, padB = 150000) =>
  `{${head},"padA":"${pad(padA)}",${mid},"padB":"${pad(padB)}","human":{"summary":"zephyr s"}}`;
const PUB = `"scope":"global","visibility":"public"`;
const NEUT = `"scope":"global"`;
const COLS = ["id", "type", "title", "creator_id", "owner_user_id", "data",
  "content", "body_json", "metadata_json", "meta_json", "tags_json",
  "visibility", "privacy", "scope", "federation_tier", "source",
  "machine_kind", "lens_id", "created_at", "minted_by_provider",
  "minted_by_model", "content_type", "status"];

function mkDb(cases) {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE dtus (${COLS.map((c) => c + " TEXT").join(",")});
    CREATE TABLE royalty_lineage (id TEXT, child_id TEXT, parent_id TEXT, created_at TEXT);`);
  const ins = db.prepare(`INSERT INTO dtus VALUES (${COLS.map(() => "?").join(",")})`);
  cases.forEach(([id, r], i) => {
    const row = {
      id, type: r.type ?? "kind-" + id, title: "Zephyr " + id,
      creator_id: r.creator === null ? null : "victim",
      owner_user_id: r.owner === null ? null : "victim",
      data: r.data ?? null, content: r.content ?? null,
      body_json: r.body_json ?? null, metadata_json: r.metadata_json ?? null,
      meta_json: r.meta_json ?? null, tags_json: r.tags_json ?? null,
      visibility: r.visibility ?? null, privacy: null, scope: null,
      federation_tier: null, source: null, machine_kind: null,
      lens_id: "math", created_at: `2026-01-01T00:${String(i % 60).padStart(2, "0")}:00`,
      minted_by_provider: "P", minted_by_model: "M",
      content_type: r.content_type ?? null, status: r.status ?? null,
    };
    ins.run(...COLS.map((c) => row[c]));
    db.prepare("INSERT INTO royalty_lineage VALUES (?,?,?,datetime('now'))")
      .run("l" + id, "c" + id, id);
  });
  return db;
}
const verify = (db, id, who) => verifyClaim(db, {
  claim: "z", citationIds: [id], requesterId: who,
  anonymous: who === null, useCouncil: false, useProof: false,
});
async function assertSurfaces(db, cases, anonPublic) {
  for (const who of [null, "attacker"]) {
    assert.deepEqual(searchDtus(db, "zephyr", { requesterId: who, limit: 100 })
      .results.map((r) => r.id).sort(), anonPublic, `search ${who}`);
    assert.deepEqual(gatherSourcesForQuery(db, { query: "zephyr", userId: who, limit: 20 })
      .map((r) => r.id).sort(), anonPublic, `expert ${who}`);
    assert.deepEqual(getKindFacets(db, who).map((f) => f.kind).sort(),
      anonPublic.map((id) => "kind-" + id), `facets ${who}`);
    assert.deepEqual(getTrending(db, { limit: 50, requesterId: who })
      .map((r) => r.id).sort(), anonPublic, `trending ${who}`);
    for (const [id] of cases) {
      const v = await verify(db, id, who);
      assert.equal(v.citationsResolved, anonPublic.includes(id) ? 1 : 0,
        `verify ${who} ${id}`);
    }
  }
}

describe("oversize lexical underscore keys, every home/surface", () => {
  const under = [
    ["u-vis", `"visibility_":"private"`, PUB],
    ["u-vis-lead", `"_visibility":"private"`, PUB],
    ["u-privacy", `"privacy_":"private"`, PUB],
    ["u-scope", `"scope_":"user"`, PUB],
    ["u-status", `"status_":"draft"`, PUB],
    ["u-fed", `"federation_tier_":"local"`, NEUT],
    ["u-tags", `"tags_":["quarantine:x"]`, PUB],
    ["u-source", `"source_":"user"`, NEUT],
    ["u-machine", `"machine_":{"kind":"code_snippet"}`, NEUT],
  ].map(([id, mid, head]) => [id, { data: B(head, mid) }]);
  const pubData = JSON.stringify({ scope: "global", visibility: "public", human: { summary: "zephyr s" } });
  const homes = ["content", "body_json", "metadata_json", "meta_json"]
    .map((home) => ["u-home-" + home, { data: pubData, [home]: B(PUB, `"visibility_":"private"`), type: "note" }]);
  const cases = [...under, ...homes, ["ok-public", { data: B(PUB, `"x":1`) }]];
  it("anon + authed attacker see only public control", async () => {
    await assertSurfaces(mkDb(cases), cases, ["ok-public"]);
  });
  it("owner_id trailing space + ownerUserId/author_user_id sole claims read own", async () => {
    const db = mkDb([
      ["own-space", { data: B(`"scope":"personal"`, `"owner_id ":"victim"`), creator: null, owner: null }],
      ["own-camel", { data: JSON.stringify({ scope: "personal", visibility: "private", ownerUserId: "victim", human: { summary: "zephyr" } }), creator: null, owner: null }],
      ["own-author", { data: JSON.stringify({ scope: "personal", visibility: "private", author_user_id: "victim", human: { summary: "zephyr" } }), creator: null, owner: null }],
    ]);
    const mine = searchDtus(db, "zephyr", { requesterId: "victim", limit: 100 })
      .results.map((r) => r.id).sort();
    assert.deepEqual(mine, ["own-author", "own-camel", "own-space"]);
    assert.deepEqual(searchDtus(db, "zephyr", { requesterId: "attacker", limit: 100 })
      .results.map((r) => r.id), []);
    for (const id of mine) assert.equal((await verify(db, id, "victim")).citationsResolved, 1, id);
  });
});

describe("big container >64KB lexical values scanned whole", () => {
  const cases = [
    ["c-tags", { data: B(PUB, `"tags":["${pad(100000)}","quarantine:x"]`) }],
    ["c-machine", { data: B(NEUT, `"machine":{"pad":"${pad(100000)}","kind":"code_snippet"}`) }],
    ["c-source-type", { data: B(NEUT, `"source":{"pad":"${pad(100000)}","type":"user"}`) }],
    ["c-source-userid", { data: B(NEUT, `"source":{"pad":"${pad(100000)}","userId":"victim"}`) }],
    ["c-vis-array", { data: B(PUB, `"visibility":["${pad(100000)}","private"]`) }],
    ["c-source-array", { data: B(NEUT, `"source":["${pad(100000)}","user"]`) }],
    ["c-machine-array", { data: B(NEUT, `"machine":["${pad(100000)}","code_snippet"]`) }],
    ["c-owner-obj", { data: B(`"scope":"personal"`, `"owner_id":{"pad":"${pad(100000)}","id":"victim"}`), creator: null, owner: null }],
    ["ok-public", { data: B(PUB, `"x":1`) }],
  ];
  it("anon + authed attacker parity; owner object claim reads own", async () => {
    const db = mkDb(cases);
    await assertSurfaces(db, cases, ["ok-public"]);
    assert.ok(searchDtus(db, "zephyr", { requesterId: "victim", limit: 100 })
      .results.map((r) => r.id).includes("c-owner-obj"), "owner object pad id");
    assert.equal((await verify(db, "c-owner-obj", "victim")).citationsResolved, 1);
  });
});

function timelineDb() {
  const db = new Database(":memory:");
  const now = Math.floor(Date.now() / 1000);
  db.exec(`CREATE TABLE event_timeline_log (id INTEGER, channel TEXT, world_id TEXT,
      actor_kind TEXT, actor_id TEXT, payload_json TEXT, created_at INTEGER);
    CREATE TABLE dtus (id TEXT, type TEXT, title TEXT, data TEXT, body_json TEXT,
      content TEXT, creator_id TEXT, tier TEXT, created_at TEXT);
    CREATE TABLE worlds (id TEXT, status TEXT, visibility TEXT, owner_id TEXT);
    CREATE TABLE ugc_worlds (world_id TEXT, status TEXT, visibility TEXT, author_user_id TEXT);`);
  return { db, now, ins: db.prepare("INSERT INTO event_timeline_log VALUES (?,?,?,?,?,?,?)") };
}
function timelineHandlers() {
  const h = new Map();
  registerEventTimelineMacros((d, a, fn) => h.set(a, fn), { listRecent, stats });
  return h;
}

describe("timeline dot/generic/bare channels + world status padding", () => {
  it("identity channels redact + filter oracle uniform; legit preserved", async () => {
    const { db, now, ins } = timelineDb();
    const bad = ["author.victim", "user.victim", "dm.victim",
      "chat:victim123", "room:victim123", "world:victim123", "lens:victim123",
      "chat:victim", "victim"];
    const legit = ["chat:message", "room:lobby", "lens:math", "general"];
    [...bad, ...legit].forEach((c, i) =>
      ins.run(i + 1, c, null, "user", "victim", JSON.stringify({ text: "hello" }), now));
    const h = timelineHandlers();
    const authed = { db, actor: { userId: "attacker" } };
    const st = await h.get("stats")(authed, {});
    assert.ok(!JSON.stringify(st).includes("victim"), JSON.stringify(st.channels));
    for (const c of legit) {
      assert.ok(st.channels.some((x) => x.channel === c), `legit stats ${c}`);
      assert.equal((await h.get("search")(authed, { query: "hello", channels: [c] })).count, 1, c);
    }
    for (const c of bad) {
      assert.equal((await h.get("search")(authed, { query: "hello", channels: [c] })).count, 0, `search ${c}`);
      assert.equal((await h.get("recent")(authed, { channels: [c] })).count, 0, `recent ${c}`);
      assert.equal((await h.get("stats")(authed, { channels: [c] })).total, 0, `stats ${c}`);
      assert.deepEqual((await h.get("timeseries")(authed, { channels: [c] })).series, [], `ts ${c}`);
      assert.equal((await h.get("exportEvents")(authed, { format: "json", channels: [c] })).count, 0, `export ${c}`);
    }
    const recent = await h.get("recent")(authed, { limit: 50 });
    assert.ok(!JSON.stringify(recent.rows.map((r) => r.channel)).includes("victim"), "recent redacted");
  });
  it("world status ZWSP/NBSP private hides; padded public/active visible", async () => {
    const { db, now, ins } = timelineDb();
    const worlds = [
      ["zw", "private\u200b", "public"], ["nb", "\u00a0private\u00a0", "public"],
      ["zwin", "priv\u200bate", "public"],
      ["pubpad", "\u00a0public\u200b", null], ["actpad", " active\u200b ", null],
    ];
    worlds.forEach(([wid, status, vis], i) => {
      db.prepare("INSERT INTO worlds VALUES (?,?,?,'victim')").run(wid, status, vis);
      ins.run(i + 1, "chat:message", wid, "user", "victim",
        JSON.stringify({ text: "worldneedle " + wid }), now);
    });
    const h = timelineHandlers();
    const authed = { db, actor: { userId: "attacker" } };
    for (const wid of ["zw", "nb", "zwin"]) {
      assert.equal((await h.get("search")(authed, { query: "worldneedle", worldId: wid })).count, 0, wid);
      assert.equal((await h.get("stats")(authed, { worldId: wid })).total, 0, `stats ${wid}`);
    }
    for (const wid of ["pubpad", "actpad"]) {
      assert.equal((await h.get("search")(authed, { query: "worldneedle", worldId: wid })).count, 1, wid);
    }
  });
});

describe("strip new keys, email forms, bare-alpha text", () => {
  it("new identity keys stripped", () => {
    const keys = ["socials", "cell", "signal", "ssh", "gpg", "tax", "idDocument",
      "document", "licensePlate", "serial", "ipAddr", "deviceName",
      "computerName", "picture", "image", "dmThread", "geo", "bank", "swift",
      "ethnicity", "sex", "salary", "credit", "meds", "allergy", "motherName",
      "fatherName", "spouseName", "following", "bio", "signature"];
    const payload = { text: "hi" };
    for (const k of keys) payload[k] = "VICTIMVAL";
    assert.deepEqual(Object.keys(stripIdentityFields(payload)), ["text"]);
    for (const k of keys) assert.equal(isIdentityFieldKey(k), true, k);
    // hostname is value-aware: identity values redact, legit
    // host names survive (reaudit5 over-strip pin).
    assert.deepEqual(stripIdentityFields({ hostname: "victim123" }),
      { hostname: "[redacted]" });
    assert.deepEqual(stripIdentityFields({ hostname: "victim" }),
      { hostname: "[redacted]" });
    assert.deepEqual(stripIdentityFields({ hostName: "LEGITVAL" }),
      { hostName: "LEGITVAL" });
  });
  it("email obfuscations + bare-alpha forms redact; legit unmangled", () => {
    const texts = [
      "alice[at]example[dot]com", "alice{at}example{dot}com",
      "alice(at)example(dot)com", "alice%40example.com",
      "alice&#64;example.com", "alice&commat;example.com",
      "alice at example dot com", "alice@[127.0.0.1]",
      "alice [at] 127 [dot] 0 [dot] 0 [dot] 1",
      "@victim said hi", "chat:victim", "created by victim",
      "[victim] hello", "bio: victim", "cell: victim123",
      "hostname: victim123", "salary: 90000",
    ];
    for (const t of texts) {
      const out = stripIdentityFields({ v: t }).v;
      assert.ok(!out.includes("victim") && !out.includes("alice")
        && !out.includes("127") && !out.includes("90000"), `${t} -> ${out}`);
    }
    assert.deepEqual(stripIdentityFields({
      target: "Aurora", dtuId: "dtu-abc", name: "Aurora",
      channelName: "general", title: "Hello", deviceType: "desktop",
    }), {
      target: "Aurora", dtuId: "dtu-abc", name: "Aurora",
      channelName: "general", title: "Hello", deviceType: "desktop",
    });
    assert.equal(stripIdentityFields({ v: "user said hello" }).v, "user said hello");
    assert.equal(stripIdentityFields({ v: "name: Aurora" }).v, "name: Aurora");
    const abuse = stripIdentityFields({
      channelName: "victim", name: "victim", host: "victim", target: "victim",
    });
    assert.ok(!JSON.stringify(abuse).includes("victim"), JSON.stringify(abuse));
  });
});

describe("prose marker forms govern only when structured", () => {
  const db = mkDb([
    ["p-single", { type: "text", content_type: "text", content: "zephyr diary 'visibility':'private' more" }],
    ["p-under", { type: "text", content_type: "text", content: 'zephyr diary "_visibility":"private" more' }],
    ["p-bare-eq", { type: "text", content_type: "text", content: "zephyr diary\nvisibility=private\nmore" }],
    ["p-bare-colon", { type: "text", content_type: "text", content: "zephyr diary\nvisibility: private\nmore" }],
    ["p-bare-scope", { type: "text", content_type: "text", content: "zephyr diary\nscope: personal\nmore" }],
    ["p-essay", { type: "text", content_type: "text", content: "zephyr essay we discussed visibility: private in class today" }],
    ["p-essay-scope", { type: "text", content_type: "text", content: "zephyr essay the scope: personal setting was debated" }],
    ["p-legit", { type: "text", content_type: "text", content: "zephyr open prose with no markers" }],
  ]);
  it("structured prose markers hide anon; essay mentions preserved", async () => {
    assert.deepEqual(searchDtus(db, "zephyr", { requesterId: null, limit: 100 })
      .results.map((r) => r.id).sort(), ["p-essay", "p-essay-scope", "p-legit"]);
    for (const id of ["p-single", "p-under", "p-bare-eq", "p-bare-colon", "p-bare-scope"]) {
      assert.equal((await verify(db, id, null)).citationsResolved, 0, id);
    }
    const mine = searchDtus(db, "zephyr", { requesterId: "victim", limit: 100 })
      .results.map((r) => r.id);
    assert.ok(mine.includes("p-single") && mine.includes("p-bare-eq"), "owner prose");
  });
});

describe("CPU / oracle bounds", () => {
  it("timeline stem truncated oracle uniform", async () => {
    const { db, now, ins } = timelineDb();
    const stem = JSON.stringify({ text: "actor_id: victim123 ".repeat(600) });
    for (let i = 0; i < 2000; i++) {
      ins.run(i + 1, "chat:message", null, "user", "victim", stem, now);
    }
    const h = timelineHandlers();
    const authed = { db, actor: { userId: "attacker" } };
    const shapes = [];
    for (const q of ["victim123", "nonexistentzz"]) {
      const t0 = Date.now();
      const s = await h.get("search")(authed, { query: q, limit: 10 });
      shapes.push([s.count, s.truncated]);
      assert.ok(Date.now() - t0 < 5000, `${q} ${Date.now() - t0}ms`);
    }
    assert.deepEqual(shapes[0], shapes[1], "identity vs nonexistent truncated");
  });
  it("oversize legit rows found, not truncated", () => {
    const cases = Array.from({ length: 60 }, (_, i) => ["o" + i, {
      data: `{"scope":"global","visibility":"public","pad":"${pad(1000000)}","human":{"summary":"zephyr"}}`,
    }]);
    const db = mkDb(cases);
    const t0 = Date.now();
    const s = searchDtus(db, "zephyr", { requesterId: null, limit: 30 });
    assert.equal(s.results.length, 30);
    assert.equal(s.truncated, false);
    assert.ok(Date.now() - t0 < 10000, `oversize legit ${Date.now() - t0}ms`);
  });
  it("16MB legit search/verify agree; quoted notes + 16MB+1 governing public visible", async () => {
    const db = mkDb([
      ["big16", { data: `{"scope":"global","visibility":"public","pad":"${pad(16 * 1024 * 1024 - 200)}","human":{"summary":"zephyr big"}}` }],
      ["big16p1", { data: `{"pad":"${pad(16 * 1024 * 1024 + 1)}","human":{"summary":"zephyr big"}}`, visibility: "public" }],
      ["quotedq", { data: `{"scope":"global","visibility":"public","pad":"${pad(300000)}","note":"quarantine: review note","human":{"summary":"zephyr q"}}` }],
      ["quotedvis", { data: `{"scope":"global","visibility":"public","pad":"${pad(300000)}","note":"see \\"visibility\\":\\"private\\" example","human":{"summary":"zephyr q"}}` }],
    ]);
    const t0 = Date.now();
    const s = searchDtus(db, "zephyr", { requesterId: null, limit: 10 });
    assert.deepEqual(s.results.map((r) => r.id).sort(),
      ["big16", "big16p1", "quotedq", "quotedvis"]);
    assert.ok(Date.now() - t0 < 10000, `search 16MB ${Date.now() - t0}ms`);
    for (const id of ["big16", "big16p1", "quotedq", "quotedvis"]) {
      const t1 = Date.now();
      assert.equal((await verify(db, id, null)).citationsResolved, 1, id);
      assert.ok(Date.now() - t1 < 5000, `verify ${id} ${Date.now() - t1}ms`);
    }
  });
});
