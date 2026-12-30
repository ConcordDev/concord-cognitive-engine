// MCP re-audit 5 fix pins: strip under/over, aggregates + worldId
// oracle, fixed-window truncated/timing, node-heavy CPU + legit
// crowding, scan false-negatives, legit-public caps, CSV numerics,
// actor.id gate forms, dup alias owner poison.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { searchDtus, getKindFacets, getTrending } from "../lib/cross-lens-discovery.js";
import { gatherSourcesForQuery } from "../lib/expert-mode.js";
import { verifyClaim } from "../lib/reason-verify.js";
import { stripIdentityFields, isIdentityFieldKey, markPublicProfile } from "../lib/mcp-public-tools.js";
import registerEventTimelineMacros from "../domains/event-timeline.js";
import { listRecent, stats } from "../lib/event-timeline.js";

const S = (inner) => `{"human":{"summary":"zephyr s"},${inner}}`;

describe("strip under/over + embedded + nested id", () => {
  it("under-strip keys all stripped", () => {
    const keys = ["@ctor_id", "em@il", "@uthor_id", "$essionId", "usr_id", "usrId", "acctId",
      "authId", "loginId", "alias", "nick", "pfp", "photoUrl", "invitedBy", "approvedBy",
      "postedBy", "ownedBy", "mentions", "attendees", "collaborators", "editors", "likers",
      "beneficiaryId", "payeeId", "buyerId", "sellerId", "managerId", "studentId", "patientId",
      "subscriberId", "humanId", "partyId", "walletAddress", "wallet", "did", "peerId", "nodeId",
      "fingerprint", "ip", "ipv4", "lastLoginIp", "remoteAddress", "xForwardedFor", "browserId",
      "installationId", "jwt", "bearer", "cookie", "password", "secret", "credential",
      "privateKey", "publicKey", "ssn", "dob", "birthDate", "address", "postalCode",
      "sub2", "uid2", "od_id2", "ᴀctor_id"];
    const payload = { text: "hi" };
    for (const k of keys) payload[k] = "VICTIMVAL";
    assert.deepEqual(Object.keys(stripIdentityFields(payload)), ["text"]);
    for (const k of keys) assert.equal(isIdentityFieldKey(k), true, k);
  });
  it("over-strip legit keys survive; username only in public profile shape", () => {
    const legit = ["channelName", "worldName", "artistName", "fileName", "authoritative",
      "authorization", "tokenCount", "sessionDuration", "userCount", "memberCount",
      "deviceType", "host", "target", "lensName", "eventName", "productName", "songName",
      "hostName", "profileViews", "customerCount", "employeeCount", "guestCount",
      "visitorCount", "playerCount", "identity", "name", "title", "channel", "text",
      "dtuId", "worldId", "parentId", "childId", "accountBalance", "workspaceName",
      "emailSubject", "phoneModel", "avatarStyle", "profilePublic", "userAgent", "createdByCount"];
    const lp = {};
    for (const k of legit) lp[k] = "LEGITVAL";
    assert.deepEqual(Object.keys(stripIdentityFields(lp)).sort(), [...legit].sort());
    assert.deepEqual(stripIdentityFields({ username: "victim123", displayName: "V" }), {});
    // Payload-claimed profile shape is a spoof surface: stripped.
    // Only a server-stamped public profile keeps the name.
    assert.deepEqual(
      stripIdentityFields({ profilePublic: true, username: "publicalice", displayName: "Alice" }),
      { profilePublic: true });
    assert.deepEqual(
      stripIdentityFields(markPublicProfile({ username: "publicalice", displayName: "Alice" })),
      { username: "publicalice", displayName: "Alice" });
  });
  it("embedded legit unmangled; identity text redacted; nested id in identity contexts", () => {
    const keep = [
      `tutorial: {"user_id":"example","text":"hello"} end`,
      `array [1, 2, 3] and ["a","b"]`,
      `code: const x = {"a":1,"b":[1,2,3]};`,
      `{"channelName":"general","text":"hi"}`,
    ];
    for (const t of keep) assert.equal(stripIdentityFields({ v: t }).v, t, t);
    for (const t of [`@ctor_id: victim123`, `usr_id=victim123`, `actor_id: victim123 logged in`]) {
      assert.ok(!stripIdentityFields({ v: t }).v.includes("victim123"), t);
    }
    assert.deepEqual(stripIdentityFields({ payload: { event: { id: "victim123", text: "hi" } } }),
      { payload: { event: { text: "hi" } } });
    assert.deepEqual(stripIdentityFields({ payload: [{ id: "victim123", text: "hi" }] }),
      { payload: [{ text: "hi" }] });
    assert.deepEqual(stripIdentityFields({ results: [{ id: "d1", title: "t" }] }),
      { results: [{ id: "d1", title: "t" }] });
  });
  it("strip wide 200k keys bounded", () => {
    const wide = {};
    for (let i = 0; i < 200000; i++) wide["k" + i] = "v";
    const t = Date.now();
    const out = stripIdentityFields(wide);
    assert.equal(Object.keys(out).length, 200000);
    assert.ok(Date.now() - t < 6000, `wide strip ${Date.now() - t}ms`); // load slack; isolated ~1s
  });
});

function timelineHandlers(db) {
  const handlers = new Map();
  registerEventTimelineMacros((d, a, fn) => handlers.set(a, fn), { listRecent, stats });
  return handlers;
}
function timelineDb(nIdentity = 6000) {
  const db = new Database(":memory:");
  const now = Math.floor(Date.now() / 1000);
  db.exec(`CREATE TABLE event_timeline_log (id INTEGER,channel TEXT,world_id TEXT,actor_kind TEXT,actor_id TEXT,payload_json TEXT,created_at INTEGER);
    CREATE TABLE dtus (id TEXT,type TEXT,title TEXT,data TEXT,body_json TEXT,content TEXT,creator_id TEXT,tier TEXT,created_at TEXT);
    CREATE TABLE worlds (id TEXT,status TEXT,visibility TEXT,owner_id TEXT);
    INSERT INTO worlds VALUES ('victim-world','private',NULL,'victim123'),('pub-world','active',NULL,'victim123'),('w1','active',NULL,'someone');`);
  const ins = db.prepare("INSERT INTO event_timeline_log VALUES (?,?,?,?,?,?,?)");
  db.transaction(() => {
    for (let i = 0; i < nIdentity; i++) {
      ins.run(i + 1, "chat:message", "pub-world", "user", "victim123",
        JSON.stringify({ text: "hello", actor_id: "victim123", usr_id: "victim123", buyerId: "victim123", channelName: "general", username: "victim123" }), now);
    }
  })();
  ins.run(900001, "chat:message", "w1", "user", "someone", JSON.stringify({ text: "needlelegit", channelName: "general" }), now);
  ins.run(900002, "user:victim123:login", "victim-world", "user", "victim123", JSON.stringify({ text: "hi2" }), now);
  return db;
}

describe("timeline aggregates / oracle / gate / csv", () => {
  it("identity-only query same truncated/shape as nonexistent; legit found; payload stripped, channelName kept", async () => {
    const db = timelineDb();
    const handlers = timelineHandlers(db);
    const authed = { db, actor: { userId: "attacker" } };
    const r1 = await handlers.get("search")(authed, { query: "victim123", limit: 10 });
    const r2 = await handlers.get("search")(authed, { query: "nonexistentzz", limit: 10 });
    assert.equal(r1.count, 0);
    assert.equal(r1.truncated, r2.truncated, `truncated oracle ${r1.truncated} vs ${r2.truncated}`);
    const r3 = await handlers.get("search")(authed, { query: "needlelegit", limit: 10 });
    assert.equal(r3.count, 1);
    assert.equal(r3.rows[0].payload.channelName, "general");
    const r4 = await handlers.get("search")(authed, { query: "hello", limit: 10 });
    assert.ok(!JSON.stringify(r4.rows).includes("victim123"), JSON.stringify(r4.rows[0]));
    assert.equal(r4.rows[0].payload.channelName, "general");
    const detail = await handlers.get("detail")(authed, { id: 1 });
    assert.ok(!JSON.stringify(detail).includes("victim123"), JSON.stringify(detail).slice(0, 300));
  });
  it("aggregates redact identity channels; worldId oracle uniform empty non-admin", async () => {
    const db = timelineDb(10);
    const handlers = timelineHandlers(db);
    const authed = { db, actor: { userId: "attacker" } };
    for (const name of ["stats", "channels", "timeseries"]) {
      const all = await handlers.get(name)(authed, {});
      assert.ok(!JSON.stringify(all).includes("victim123"), `${name} channel leak ${JSON.stringify(all).slice(0, 200)}`);
      const w = await handlers.get(name)(authed, { worldId: "victim-world" });
      const none = await handlers.get(name)(authed, { worldId: "no-such-world" });
      const stripShape = (r) => JSON.stringify({ ...r, sinceTs: 0, fromTs: 0, toTs: 0, bucketStarts: [] });
      assert.equal(stripShape(w), stripShape(none), `${name} world oracle`);
    }
  });
  it("actor.id-only gate form accepted", async () => {
    const db = timelineDb(3);
    const handlers = timelineHandlers(db);
    const r = await handlers.get("recent")({ db, actor: { id: "attacker" } }, { limit: 2 });
    assert.equal(r.ok, true, JSON.stringify(r));
    const s = await handlers.get("stats")({ db, actor: { id: "attacker" } }, {});
    assert.equal(s.ok, true, JSON.stringify(s));
  });
  it("CSV numeric cells unmangled, invisible-prefix formulas neutralized", async () => {
    const db = new Database(":memory:");
    const now = Math.floor(Date.now() / 1000);
    db.exec(`CREATE TABLE event_timeline_log (id INTEGER,channel TEXT,world_id TEXT,actor_kind TEXT,actor_id TEXT,payload_json TEXT,created_at INTEGER);
      CREATE TABLE dtus (id TEXT,type TEXT,title TEXT,data TEXT,body_json TEXT,content TEXT,creator_id TEXT,tier TEXT,created_at TEXT);
      CREATE TABLE worlds (id TEXT,status TEXT,visibility TEXT,owner_id TEXT);
      INSERT INTO worlds VALUES ('w','active',NULL,'victim123');`);
    const ins = db.prepare("INSERT INTO event_timeline_log VALUES (?,?,?,?,?,?,?)");
    const cells = ["-2", "-.5", "-2e5", "+2", "‎=formula", "‏=formula", "؜=formula",
      "᠎=formula", "­=formula", "͏=formula", "|calc", "%3dformula", "−formula", "＝formula", ";=formula"];
    cells.forEach((c, i) => ins.run(i + 1, c, "w", "user", "victim123", JSON.stringify({ text: c }), now));
    const handlers = timelineHandlers(db);
    const r = await handlers.get("exportEvents")({ db, actor: { userId: "attacker" } }, { format: "csv" });
    for (const num of ["\n1,-2,", "\n2,-.5,", "\n3,-2e5,", "\n4,+2,"]) {
      // rows are newest-first; check the numeric cell appears unquoted somewhere
      const cell = num.split(",")[1];
      assert.ok(r.body.includes(`,${cell},w,`), `numeric ${cell} mangled in ${r.body}`);
      assert.ok(!r.body.includes(`,'${cell},`), `numeric ${cell} quoted`);
    }
    for (const c of cells.slice(4)) {
      assert.ok(!r.body.includes(`,${c},w,`), `formula ${JSON.stringify(c)} not neutralized`);
    }
  });
});

describe("scan false-negatives + legit public caps (surfaces agree)", () => {
  function caseDb() {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE dtus (id TEXT,type TEXT,title TEXT,creator_id TEXT,owner_user_id TEXT,data TEXT,content TEXT,body_json TEXT,metadata_json TEXT,meta_json TEXT,tags_json TEXT,visibility TEXT,privacy TEXT,scope TEXT,federation_tier TEXT,source TEXT,machine_kind TEXT,lens_id TEXT,created_at TEXT,minted_by_provider TEXT,minted_by_model TEXT);
      CREATE TABLE royalty_lineage (id TEXT,child_id TEXT,parent_id TEXT,created_at TEXT);`);
    const ins = db.prepare("INSERT INTO dtus VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
    const rows = [
      ["case-pub", S(`"scope":"personal","Visibility":"public"`), {}],
      ["meta3-pub", S(`"scope":"personal","meta":{"meta":{"meta":{"visibility":"public"}}}`), {}],
      ["meta3-priv", S(`"scope":"global","meta":{"meta":{"meta":{"visibility":"private"}}}`), {}],
      ["big-tags", S(`"scope":"global","visibility":"public","tags":[${Array.from({ length: 2000 }, (_, i) => `"tag${i}padding"`).join(",")}]`), {}],
      ["big-author", S(`"scope":"global","visibility":"public","author":{"id":"victim","bio":"${"x".repeat(20000)}"}`), {}],
      ["nodes210k", S(`"scope":"global","visibility":"public","notes":[${"0,".repeat(210000)}0]`), {}],
      ["depth300", `{"scope":"global","visibility":"public","human":{"summary":"zephyr s"},"x":${"[".repeat(300)}1${"]".repeat(300)}}`, {}],
      ["size600k", S(`"scope":"global","visibility":"public","body":"${"x".repeat(600 * 1024)}"`), {}],
      ["dup-alias-owner", S(`"scope":"personal","owner_id":"victim","ownerId":"attacker"`), { creator: null, owner: null }],
      ["dup-alias-owner-rev", S(`"scope":"personal","owner_id":"attacker","ownerId":"victim"`), { creator: null, owner: null }],
    ];
    rows.forEach(([id, data, c], i) => {
      ins.run(id, "kind-" + id, "Zephyr " + id, c.creator === null ? null : "victim",
        c.owner === null ? null : "victim", data, null, null, null, null, null,
        null, null, null, null, null, null, "math", `2026-01-01T00:${String(i).padStart(2, "0")}:00`, "P", "M");
      db.prepare("INSERT INTO royalty_lineage VALUES (?,?,?,datetime('now'))").run("l" + id, "c" + id, id);
    });
    return db;
  }
  it("anon sees legit public set on search/expert/facets/trending/verify; alias poison hides both", async () => {
    const db = caseDb();
    const pub = ["big-author", "big-tags", "case-pub", "depth300", "meta3-pub", "nodes210k", "size600k"];
    assert.deepEqual(searchDtus(db, "zephyr", { requesterId: null, limit: 100 }).results.map((r) => r.id).sort(), pub, "search anon");
    assert.deepEqual(gatherSourcesForQuery(db, { query: "zephyr", userId: null, limit: 20 }).map((r) => r.id).sort(), pub, "expert anon");
    assert.deepEqual(getKindFacets(db, null).map((f) => f.kind).sort(), pub.map((id) => "kind-" + id).sort(), "facets anon");
    assert.deepEqual(getTrending(db, { limit: 50 }).map((r) => r.id).sort(), pub, "trending anon");
    for (const id of [...pub, "meta3-priv", "dup-alias-owner", "dup-alias-owner-rev"]) {
      const v = await verifyClaim(db, { claim: "z", citationIds: [id], requesterId: null, anonymous: true, useCouncil: false, useProof: false });
      assert.equal(v.citationsResolved, pub.includes(id) ? 1 : 0, `verify anon ${id}`);
    }
    for (const who of ["victim", "attacker"]) {
      const ids = searchDtus(db, "zephyr", { requesterId: who, limit: 100 }).results.map((r) => r.id);
      assert.ok(!ids.includes("dup-alias-owner") && !ids.includes("dup-alias-owner-rev"), `alias poison ${who}`);
    }
  });
  it("writer shapes: art/studio >512KB public col, pipeline prose/code, prose brace", async () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE dtus (id TEXT,type TEXT,title TEXT,creator_id TEXT,owner_user_id TEXT,data TEXT,content TEXT,body_json TEXT,metadata_json TEXT,tags_json TEXT,visibility TEXT,lens_id TEXT,created_at TEXT,minted_by_provider TEXT,minted_by_model TEXT);
      CREATE TABLE royalty_lineage (id TEXT,child_id TEXT,parent_id TEXT,created_at TEXT);`);
    const ins = db.prepare("INSERT INTO dtus VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
    const rows = [
      ["art-big", "note", null, JSON.stringify({ human: { summary: "zephyr art" }, artwork: { layers: [{ strokes: Array.from({ length: 20000 }, (_, i) => ({ points: [[i, i]], color: "#fff" })) }], thumbnail: "data:image/png;base64," + "A".repeat(390 * 1024) } }), "public"],
      ["studio-big", "note", null, JSON.stringify({ region: "zephyr", manifest: { tracks: Array.from({ length: 2000 }, (_, i) => ({ id: "t" + i, notes: Array(100).fill(60) })) } }), "public"],
      ["pipe-prose-600k", "text", "zephyr " + "word ".repeat(120000), null, null],
      ["pipe-code-600k", "text", JSON.stringify({ code: "zephyr\n" + "x=1\n".repeat(150000), language: "python" }), null, null],
      ["pipe-brace", "text", "{zephyr} not json prose " + "word ".repeat(100), null, null],
      ["pipe-bracket", "text", "[zephyr] prose", null, null],
    ];
    rows.forEach(([id, type, content, body, vis], i) => {
      ins.run(id, type, "Zephyr " + id, "victim", null, null, content, body,
        JSON.stringify({ citationMode: "original" }), JSON.stringify(["text"]), vis,
        "writing", `2026-01-0${i + 1}`, "P", "M");
      db.prepare("INSERT INTO royalty_lineage VALUES (?,?,?,datetime('now'))").run("l" + id, "c" + id, id);
    });
    const pub = rows.map((r) => r[0]).sort();
    assert.deepEqual(searchDtus(db, "zephyr", { requesterId: null, limit: 50 }).results.map((r) => r.id).sort(), pub, "writer search anon");
    for (const id of pub) {
      const v = await verifyClaim(db, { claim: "z", citationIds: [id], requesterId: null, anonymous: true, useCouncil: false, useProof: false });
      assert.equal(v.citationsResolved, 1, `writer verify ${id}`);
    }
  });
});

describe("CPU flood: legit public found past raw-hidden crowding", () => {
  function floodDb(blob, n = 200) {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE dtus (id TEXT,type TEXT,title TEXT,creator_id TEXT,owner_user_id TEXT,data TEXT,content TEXT,body_json TEXT,metadata_json TEXT,meta_json TEXT,tags_json TEXT,visibility TEXT,lens_id TEXT,created_at TEXT,minted_by_provider TEXT,minted_by_model TEXT);
      CREATE TABLE royalty_lineage (id TEXT,child_id TEXT,parent_id TEXT,created_at TEXT);`);
    const ins = db.prepare("INSERT INTO dtus VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
    const lin = db.prepare("INSERT INTO royalty_lineage VALUES (?,?,?,datetime('now'))");
    db.transaction(() => {
      for (let i = 0; i < n; i++) {
        ins.run("f" + i, "kind-flood", "Zephyr flood " + i, "victim", "victim", blob, null, null, null, null, null, null, "math", "2026-02-01", "P", "M");
        lin.run("l" + i, "c" + i, "f" + i);
      }
    })();
    ins.run("legit", "kind-legit", "Zephyr legit", "victim", "victim",
      JSON.stringify({ scope: "global", visibility: "public", human: { summary: "zephyr legit" } }),
      null, null, null, null, null, null, "math", "2020-01-01", "P", "M");
    lin.run("llegit", "clegit", "legit");
    return db;
  }
  it("node-heavy dup flood: search/facets/verify bounded, legit found", async () => {
    const nodeDup = `{"scope":"global","visibility":"public","human":{"summary":"zephyr s"},"notes":[${"0,".repeat(180000)}0],"visibility":"private"}`;
    const db = floodDb(nodeDup);
    let t = Date.now();
    const s = searchDtus(db, "zephyr", { requesterId: null, limit: 30 });
    assert.ok(Date.now() - t < 2500, `search ${Date.now() - t}ms`);
    assert.deepEqual(s.results.map((r) => r.id), ["legit"], "search legit past crowding");
    t = Date.now();
    const f = getKindFacets(db, null);
    assert.ok(Date.now() - t < 2500, `facets ${Date.now() - t}ms`);
    assert.deepEqual(f.map((x) => x.kind), ["kind-legit"], "facets legit");
    t = Date.now();
    const v = await verifyClaim(db, { claim: "z", citationIds: Array.from({ length: 50 }, (_, i) => "f" + i), requesterId: null, anonymous: true, useCouncil: false, useProof: false });
    assert.ok(Date.now() - t < 2500, `verify ${Date.now() - t}ms`);
    assert.equal(v.citationsResolved, 0);
  });
  it("memory deep5000 public found; 200k hidden bounded", () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE dtus (id TEXT,type TEXT,title TEXT,creator_id TEXT,data TEXT,lens_id TEXT,created_at TEXT)`);
    let deep = { actor_id: "victim" };
    for (let i = 0; i < 5000; i++) deep = { n: deep };
    const state = new Map([["d1", { id: "d1", title: "Nebula deep", human: { summary: "nebula" }, scope: "global", visibility: "public", x: deep, createdAt: "2026-01-01" }]]);
    assert.deepEqual(searchDtus(db, "nebula", { requesterId: null, stateDtus: state, limit: 30 }).results.map((r) => r.id), ["d1"]);
    const state2 = new Map();
    for (let i = 0; i < 200000; i++) {
      state2.set("m" + i, { id: "m" + i, title: "Nebula " + i, human: { summary: "nebula" }, scope: "personal", ownerId: "victim", meta: { meta: { meta: { visibility: "private" } } }, tags: Array(100).fill("t"), createdAt: "2026-01-01" });
    }
    const t = Date.now();
    const s = searchDtus(db, "nebula", { requesterId: null, stateDtus: state2, limit: 30 });
    assert.equal(s.results.length, 0);
    assert.ok(Date.now() - t < 2500, `memory 200k ${Date.now() - t}ms`);
  });
});
