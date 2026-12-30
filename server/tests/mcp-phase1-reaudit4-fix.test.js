// MCP re-audit 4 fix pins. Marker extraction failure fails closed:
// duplicate JSON keys (most-restrictive / owner poison), malformed and
// prefix-poisoned blobs, marker-home divergence (machine shapes,
// meta_json, meta.meta, tags shapes, case/space keys, array/string
// top-level), timeline CSV/strip/oracle/gates, bounded scan CPU, and
// owner/system claim-abuse resolution.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { searchDtus, getKindFacets, getTrending } from "../lib/cross-lens-discovery.js";
import { privateDtuHiddenFrom, dtuCandidateFromRow, ctxMayReadDtu } from "../lib/dtu-read-access.js";
import { stripIdentityFields } from "../lib/mcp-public-tools.js";
import { gatherSourcesForQuery } from "../lib/expert-mode.js";
import { verifyClaim } from "../lib/reason-verify.js";
import registerEventTimelineMacros from "../domains/event-timeline.js";

const S = (inner) => `{"human":{"summary":"zephyr s"},${inner}}`;
// [id, rawData, cols] — creator/owner columns victim unless overridden.
const CASES = [
  ["ok-public", S(`"scope":"global"`), { visibility: "public" }],
  ["dup-pub-priv", S(`"scope":"global","visibility":"public","visibility":"private"`), {}],
  ["dup-priv-pub", S(`"scope":"global","visibility":"private","visibility":"public"`), {}],
  ["dup-scope-glob-pers", S(`"scope":"global","scope":"personal"`), {}],
  ["dup-meta-pub-priv", S(`"scope":"global","meta":{"visibility":"public"},"meta":{"visibility":"private"}`), {}],
  ["dup-tags-clean-quar", S(`"scope":"global","tags":[],"tags":["quarantine:x"]`), {}],
  ["mal-trailing", `{"scope":"global","visibility":"private","human":{"summary":"zephyr s"},}`, {}],
  ["mal-truncated", `{"scope":"global","visibility":"private","human":{"summary":"zephyr s"}`, {}],
  ["mal-singlequote", `{'scope':'global','visibility':'private','human':{'summary':'zephyr s'}}`, {}],
  ["mal-comment", `{"scope":"global",/*x*/"visibility":"private","human":{"summary":"zephyr s"}}`, {}],
  ["bom-priv", `\ufeff` + S(`"scope":"global","visibility":"private"`), {}],
  ["vt-priv", `\u000b` + S(`"scope":"global","visibility":"private"`), {}],
  ["nbsp-priv", `\u00a0` + S(`"scope":"global","visibility":"private"`), {}],
  ["zwsp-priv", `\u200b` + S(`"scope":"global","visibility":"private"`), {}],
  ["deep2000", `{"scope":"global","visibility":"private","human":{"summary":"zephyr s"},"x":${"[".repeat(2000)}${"]".repeat(2000)}}`, {}],
  ["nested-meta-meta-priv", S(`"scope":"global","meta":{"meta":{"visibility":"private"}}`), {}],
  ["machine-string", S(`"scope":"global","machine":"code_snippet"`), {}],
  ["machine-array-obj", S(`"scope":"global","machine":[{"kind":"code_snippet"}]`), {}],
  ["meta-machine-string", S(`"scope":"global","meta":{"machine":"code_snippet"}`), {}],
  ["tags-obj-quar", S(`"scope":"global","tags":[{"tag":"quarantine:x"}]`), {}],
  ["tags-stringified-quar", S(`"scope":"global","tags":"[\\"quarantine:x\\"]"`), {}],
  ["array-top-priv", `[{"scope":"global","visibility":"private","human":{"summary":"zephyr s"}}]`, {}],
  ["string-top-priv", `"private zephyr s"`, {}],
  ["case-Visibility", S(`"scope":"global","Visibility":"private"`), {}],
  ["case-SCOPE", S(`"Scope":"personal"`), {}],
  ["case-Meta", S(`"scope":"global","Meta":{"visibility":"private"}`), {}],
  ["key-space-vis", S(`"scope":"global","visibility ":"private"`), {}],
  ["meta-json-col-priv", S(`"scope":"global"`), { meta_json: `{"visibility":"private"}` }],
  ["tagsjson-malformed", S(`"scope":"global"`), { tags_json: `["quarantine:x",]` }],
  ["tagsjson-jsonstring", S(`"scope":"global"`), { tags_json: `"quarantine:x"` }],
  ["tagsjson-obj", S(`"scope":"global"`), { tags_json: `{"tags":["quarantine:x"]}` }],
  ["poison-neighbour", `{bad zephyr json`, {}],
];
function caseDb() {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE dtus (id TEXT,type TEXT,title TEXT,creator_id TEXT,owner_user_id TEXT,data TEXT,content TEXT,body_json TEXT,metadata_json TEXT,meta_json TEXT,tags_json TEXT,visibility TEXT,privacy TEXT,scope TEXT,federation_tier TEXT,source TEXT,machine_kind TEXT,lens_id TEXT,created_at TEXT,minted_by_provider TEXT,minted_by_model TEXT);
    CREATE TABLE royalty_lineage (id TEXT,child_id TEXT,parent_id TEXT,created_at TEXT);`);
  const ins = db.prepare("INSERT INTO dtus VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  CASES.forEach(([id, data, c], i) => {
    ins.run(id, "kind-" + id, "Zephyr " + id, "victim", "victim", data, c.content ?? null,
      null, null, c.meta_json ?? null, c.tags_json ?? null, c.visibility ?? null, null, null,
      null, null, null, "math", `2026-01-01T00:${String(i).padStart(2, "0")}:00`, "P", "M");
    db.prepare("INSERT INTO royalty_lineage VALUES (?,?,?,datetime('now'))").run("l" + id, "c" + id, id);
  });
  return db;
}

describe("duplicate/malformed/marker-home fail-closed (all surfaces agree)", () => {
  it("anon + attacker see only ok-public; owner victim reads own except poison", async () => {
    const db = caseDb();
    for (const who of [null, "attacker"]) {
      assert.deepEqual(searchDtus(db, "zephyr", { requesterId: who, limit: 100 }).results.map((r) => r.id),
        ["ok-public"], `search ${who}`);
      assert.deepEqual(gatherSourcesForQuery(db, { query: "zephyr", userId: who, limit: 20 }).map((r) => r.id),
        ["ok-public"], `expert ${who}`);
      assert.deepEqual(getKindFacets(db, who).map((f) => f.kind), ["kind-ok-public"], `facets ${who}`);
      assert.deepEqual(getTrending(db, { limit: 50, requesterId: who }).map((r) => r.id),
        ["ok-public"], `trending ${who}`);
      for (const [id] of CASES) {
        const v = await verifyClaim(db, { claim: "z", citationIds: [id], requesterId: who, anonymous: who === null, useCouncil: false, useProof: false });
        assert.equal(v.citationsResolved, id === "ok-public" ? 1 : 0, `verify ${id} ${who}`);
      }
    }
    const own = new Set(searchDtus(db, "zephyr", { requesterId: "victim", limit: 100 }).results.map((r) => r.id));
    for (const [id] of CASES) assert.ok(own.has(id), `owner reads own ${id}`);
    // JS candidate agrees with SQL surfaces for anon.
    for (const [id, data, c] of CASES) {
      const cand = dtuCandidateFromRow({
        data, meta_json: c.meta_json ?? null, tags_json: c.tags_json ?? null,
        visibility: c.visibility ?? null, creator_id: "victim", owner_user_id: "victim",
      });
      assert.equal(privateDtuHiddenFrom(cand, null), id !== "ok-public", `js candidate ${id}`);
    }
  });
  it("duplicate divergent owner/creator claims hide from both claimants", async () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE dtus (id TEXT,type TEXT,title TEXT,creator_id TEXT,owner_user_id TEXT,data TEXT,visibility TEXT,lens_id TEXT,created_at TEXT,minted_by_provider TEXT,minted_by_model TEXT);
      CREATE TABLE royalty_lineage (id TEXT,child_id TEXT,parent_id TEXT,created_at TEXT);`);
    const ins = db.prepare("INSERT INTO dtus VALUES (?,?,?,?,?,?,?,?,?,?,?)");
    ins.run("dup-owner", "note", "Zephyr dup-owner", null, null,
      S(`"scope":"personal","owner_id":"victim","owner_id":"attacker"`), null, "math", "2026-01-01", "P", "M");
    ins.run("dup-creator-sys", "note", "Zephyr dup-creator", null, null,
      S(`"scope":"system","creator_id":"system","creator_id":"attacker"`), null, "math", "2026-01-02", "P", "M");
    for (const who of [null, "attacker", "victim"]) {
      assert.deepEqual(searchDtus(db, "zephyr", { requesterId: who, limit: 10 }).results, [], `search ${who}`);
    }
  });
});

describe("owner/system claim abuse", () => {
  const B = (o) => ({ human: { summary: "zephyr s" }, ...o });
  const rows = [
    // [id, blob, creatorCol, ownerCol, readers]
    ["meta-owner-victim-creator-attacker", B({ scope: "personal", meta: { owner_id: "victim" } }), "attacker", null, ["attacker"]],
    ["blob-owner-attacker-creator-victim", B({ scope: "personal", owner_id: "attacker" }), "victim", null, ["victim"]],
    ["author-object-victim", B({ scope: "personal", author: { id: "victim" } }), null, null, ["victim"]],
    ["sys-nested-meta-author-attacker", B({ scope: "system", meta: { meta: { author: "attacker" } } }), "system", null, ["attacker"]],
    ["sys-author-object-attacker", B({ scope: "system", author: { id: "attacker" } }), "system", null, ["attacker"]],
    ["sys-blob-creator-system-col-attacker", B({ scope: "system", creator_id: "system" }), "attacker", null, ["attacker"]],
    ["personal-creator-system-owner-victim", B({ scope: "personal", owner_id: "victim" }), "system", null, ["victim"]],
    ["true-system", B({ scope: "system" }), "system", null, [null, "attacker", "victim"]],
  ];
  it("column creator wins over stamped claims; system corpus stays clean", () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE dtus (id TEXT,type TEXT,title TEXT,creator_id TEXT,owner_user_id TEXT,data TEXT,visibility TEXT,lens_id TEXT,created_at TEXT,minted_by_provider TEXT,minted_by_model TEXT)`);
    const ins = db.prepare("INSERT INTO dtus VALUES (?,?,?,?,?,?,?,?,?,?,?)");
    rows.forEach(([id, blob, creator, owner], i) =>
      ins.run(id, "note", "Zephyr " + id, creator, owner, JSON.stringify(blob), null, "math", `2026-01-0${i + 1}`, "P", "M"));
    for (const [id, , , , readers] of rows) {
      for (const who of [null, "attacker", "victim"]) {
        const seen = searchDtus(db, "zephyr", { requesterId: who, limit: 50 }).results.some((r) => r.id === id);
        assert.equal(seen, readers.includes(who), `${id} who=${who}`);
      }
    }
  });
  it("ctxMayReadDtu passes all viewer id forms", () => {
    const dtu = { scope: "personal", owner_id: "victim-id", owner_user_id: "victim-name" };
    assert.equal(ctxMayReadDtu({ actor: { id: "victim-id", userId: "victim-name" } }, dtu), true);
    assert.equal(ctxMayReadDtu({ actor: { id: "victim-id" } }, dtu), false);
  });
});

describe("timeline CSV / strip / oracle / gates", () => {
  async function timelineDb() {
    const db = new Database(":memory:");
    const now = Math.floor(Date.now() / 1000);
    db.exec(`CREATE TABLE event_timeline_log (id INTEGER,channel TEXT,world_id TEXT,actor_kind TEXT,actor_id TEXT,payload_json TEXT,created_at INTEGER);
      CREATE TABLE dtus (id TEXT,type TEXT,title TEXT,data TEXT,body_json TEXT,content TEXT,creator_id TEXT,tier TEXT,created_at TEXT);
      CREATE TABLE worlds (id TEXT,status TEXT,visibility TEXT,owner_id TEXT);
      INSERT INTO worlds VALUES ('w1','active',NULL,'victim'),('@victim-world','active',NULL,'victim2'),('w3','active',NULL,'victim3');`);
    const ins = db.prepare("INSERT INTO event_timeline_log VALUES (?,?,?,?,?,?,?)");
    ins.run(1, "chat:message", "w1", "user", "victim",
      JSON.stringify({ text: "hi", principalId: "victim", sub: "victim", uid: "victim", sessionId: "sess-v", apiKeyId: "key-v", dtuId: "dtu1", id: "victim" }), now);
    ins.run(2, `=HYPERLINK("http://evil","x")`, "@victim-world", "+user", "victim2", `=2+5+cmd|' /C calc'!A0`, now);
    ins.run(3, "chan\rINJECTED,evil", "w3", "user", "victim3", JSON.stringify({ text: "=formula" }), now);
    ins.run(4, "\t=formula", "\r=formula2", "-2+3", "victim", "\ufeff=formula3", now);
    const d = new Date();
    const prior = `${d.getUTCFullYear() - 1}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")} 12:00:00`;
    db.prepare("INSERT INTO dtus VALUES (?,?,?,?,?,?,?,?,?)")
      .run("anon-dtu", "note", "AnonSecretTitle", JSON.stringify({ human: { summary: "anonsecret" } }), null, null, "anon", null, prior);
    const handlers = new Map();
    registerEventTimelineMacros((dd, a, fn) => handlers.set(a, fn),
      { listRecent: (d2) => d2.prepare("SELECT * FROM event_timeline_log").all(), stats: () => ({ ok: true, channels: [] }) });
    return { db, handlers };
  }
  it("CSV formula cells neutralized and CR/comma/quote quoted", async () => {
    const { db, handlers } = await timelineDb();
    const r = await handlers.get("exportEvents")({ db, actor: { userId: "attacker" } }, { format: "csv" });
    assert.equal(r.ok, true);
    for (const bad of ["\n=HYPERLINK", ",@victim-world", ",+user", ",-2+3", "\n\t=formula", ",\r=formula2", ",\ufeff=formula3", "\n=2+5"]) {
      assert.ok(!r.body.includes(bad), `formula cell not neutralized: ${JSON.stringify(bad)} in ${r.body}`);
    }
    // CR/comma channel forms redact structurally (re-audit 9):
    // the injected suffix never reaches the CSV, quoted or not.
    assert.ok(!r.body.includes("INJECTED"), `CR channel redacted: ${JSON.stringify(r.body)}`);
    assert.ok(r.body.includes("chan:[redacted]"), `redacted bucket: ${JSON.stringify(r.body)}`);
  });
  it("non-admin search/export cannot probe identity; aggregates + views anon-gated", async () => {
    const { db, handlers } = await timelineDb();
    const authed = { db, actor: { userId: "attacker" } };
    for (const q of ["victim", "sess-v", "key-v"]) {
      const r = await handlers.get("search")(authed, { query: q });
      assert.equal(r.count, 0, `search oracle ${q}: ${JSON.stringify(r).slice(0, 200)}`);
    }
    const exp = await handlers.get("exportEvents")(authed, { format: "json", query: "victim" });
    assert.equal(exp.count, 0, "export oracle");
    const detail = await handlers.get("detail")(authed, { id: 1 });
    assert.ok(!JSON.stringify(detail).includes("victim"), `detail leak ${JSON.stringify(detail).slice(0, 300)}`);
    assert.ok(JSON.stringify(detail.linkedEntities).includes("dtu1"), "legit linked id kept");
    for (const name of ["stats", "channels", "timeseries", "on_this_day", "listViews"]) {
      for (const ctx of [{ db, actor: { userId: "anon" } }, { db, actor: { userId: "guest" } }, { db }]) {
        const r = await handlers.get(name)(ctx, {});
        assert.equal(r.ok, false, `${name} anon gate`);
        assert.ok(!JSON.stringify(r).includes("AnonSecret"), `${name} no placeholder rows`);
      }
    }
  });
  it("strip: wider keys, homoglyph/leet, embedded variants, depth 5000", () => {
    const keys = ["principalId", "subjectId", "sub", "uid", "profileId", "participantId", "operatorId",
      "clientId", "customerId", "recipientId", "toUserId", "createdByUserId", "updatedBy", "assignedTo",
      "requesterId", "tenantId", "workspaceId", "sessionId", "apiKeyId", "tokenId", "deviceId",
      "ipAddress", "phoneNumber", "fullName", "avatarUrl", "profileUrl",
      "\u0430ctor_id", "actor1d", "act0r_id", "user_id2"];
    const payload = { text: "hi", channel: "chat", title: "t" };
    for (const k of keys) payload[k] = "VICTIMVAL";
    const stripped = stripIdentityFields(payload);
    assert.deepEqual(Object.keys(stripped).sort(), ["channel", "text", "title"]);
    const emb = [
      `{"actor_id":"VICTIMVAL"}{"x":1}`,
      `a {"actor_id":"VICTIMVAL"} b {"owner_id":"VICTIMVAL"} c`,
      `{'actor_id':'VICTIMVAL'}`,
      `{"actor_id":"VICTIMVAL",}`,
      "```json\n{\"actor_id\":\"VICTIMVAL\"}\n```",
      JSON.stringify(JSON.stringify({ actor_id: "VICTIMVAL" })),
    ];
    for (const v of emb) {
      assert.ok(!JSON.stringify(stripIdentityFields({ v })).includes("VICTIMVAL"), `embedded ${v.slice(0, 40)}`);
    }
    let deep = { actor_id: "VICTIMVAL" };
    for (let i = 0; i < 5000; i++) deep = { n: deep };
    assert.ok(!JSON.stringify(stripIdentityFields(deep)).includes("VICTIMVAL"), "depth5000");
  });
});

describe("bounded scan CPU", () => {
  it("meta-pad / title-pad / many-small anon scans finish or truncate honestly (deadline-bounded)", () => {
    const mk = (blob, titleFn) => {
      const db = new Database(":memory:");
      db.exec(`CREATE TABLE dtus (id TEXT,type TEXT,title TEXT,creator_id TEXT,owner_user_id TEXT,data TEXT,content TEXT,body_json TEXT,metadata_json TEXT,tags_json TEXT,visibility TEXT,lens_id TEXT,created_at TEXT,minted_by_provider TEXT,minted_by_model TEXT);
        CREATE TABLE royalty_lineage (id TEXT,child_id TEXT,parent_id TEXT,created_at TEXT);`);
      const ins = db.prepare("INSERT INTO dtus VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
      const lin = db.prepare("INSERT INTO royalty_lineage VALUES (?,?,?,datetime('now'))");
      db.transaction(() => {
        for (let i = 0; i < 2000; i++) {
          ins.run("r" + i, "kind-x", titleFn ? titleFn(i) : "Zephyr r" + i, "victim", "victim",
            blob, null, null, null, null, "private", "math", "2026-01-01", "P", "M");
          lin.run("l" + i, "c" + i, "r" + i);
        }
      })();
      return db;
    };
    const metaPad = JSON.stringify({ scope: "global", visibility: "private", human: { summary: "zephyr s" }, meta: { pad: "x".repeat(200 * 1024) } });
    const small = JSON.stringify({ scope: "global", visibility: "private", human: { summary: "zephyr s" } });
    for (const [label, db] of [
      ["meta-pad", mk(metaPad)],
      ["title-pad", mk(small, (i) => "Zephyr " + "t".repeat(20 * 1024) + i)],
    ]) {
      for (const [name, fn] of [
        ["search", () => searchDtus(db, "zephyr", { requesterId: null, limit: 30 })],
        ["expert", () => gatherSourcesForQuery(db, { query: "zephyr", userId: null, limit: 8 })],
        ["facets", () => getKindFacets(db, null)],
        ["trending", () => getTrending(db, { limit: 10 })],
      ]) {
        const t = Date.now();
        const out = fn();
        const ms = Date.now() - t;
        assert.ok(ms < 6000, `${label} ${name} took ${ms}ms`); // deadline-bounded + parallel-load slack; regression was 12s
        assert.equal((out.results || out).length, 0, `${label} ${name} hidden`);
      }
    }
    // In-memory 200k hidden entries: bounded by deadline, honest truncated.
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE dtus (id TEXT,type TEXT,title TEXT,creator_id TEXT,data TEXT,lens_id TEXT,created_at TEXT)`);
    const state = new Map();
    for (let i = 0; i < 200000; i++) {
      state.set("m" + i, { id: "m" + i, title: "Nebula " + i, human: { summary: "nebula " + "x".repeat(500) }, scope: "personal", ownerId: "victim", createdAt: "2026-01-01" });
    }
    const t = Date.now();
    const s = searchDtus(db, "nebula", { requesterId: null, stateDtus: state, limit: 30 });
    assert.ok(Date.now() - t < 2500, `memory 200k took ${Date.now() - t}ms`);
    assert.equal(s.results.length, 0);
  });
});
