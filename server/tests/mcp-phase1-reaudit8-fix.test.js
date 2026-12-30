// MCP re-audit 8 structural fix pins: huge-pad tokenizer, >32MB
// chunked scan, container flood/inner-key/separator folding,
// timeline channel/world-status structure, strip roots/email/bare
// forms, prose structured forms, CPU/cache/oracle determinism.
//
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { searchDtus, getKindFacets, getTrending } from "../lib/cross-lens-discovery.js";
import { gatherSourcesForQuery } from "../lib/expert-mode.js";
import { verifyClaim } from "../lib/reason-verify.js";
import { stripIdentityFields, isIdentityFieldKey } from "../lib/mcp-public-tools.js";
import { dtuCandidateFromRow, privateDtuHiddenFrom, dtuMarkerProjection } from "../lib/dtu-read-access.js";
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
    for (const c of ["data", "content", "body_json", "metadata_json", "meta_json"]) {
      if (typeof r[c] === "string" && r[c].length > 1000000) r[c] = null;
    }
    db.prepare("INSERT INTO royalty_lineage VALUES (?,?,?,datetime('now'))")
      .run("l" + id, "c" + id, id);
  });
  return db;
}
const verify = (db, id, who) => verifyClaim(db, {
  claim: "z", citationIds: [id], requesterId: who,
  anonymous: who === null, useCouncil: false, useProof: false,
});
const searchIds = (db, who, q = "zephyr") =>
  searchDtus(db, q, { requesterId: who, limit: 100 }).results.map((r) => r.id).sort();

describe("huge pad >=8MB marker/container after pad, no throw", () => {
  const P8 = pad(8 * 1024 * 1024);
  const cases = [
    ["h-marker", { data: `{"scope":"global","visibility":"public","pad":"${P8}","visibility":"private","owner_id":"victim","human":{"summary":"zephyr"}}`, creator: null, owner: null }],
    ["h-container", { data: `{"scope":"global","visibility":"public","pad":"${P8}","tags":["quarantine:x"],"owner_id":"victim","human":{"summary":"zephyr"}}`, creator: null, owner: null }],
    ["h-pad-in-container", { data: `{"scope":"global","visibility":"public","tags":["${P8}","quarantine:x"],"owner_id":"victim","human":{"summary":"zephyr"}}`, creator: null, owner: null }],
    ["h-owner", { data: `{"scope":"personal","pad":"${P8}","owner_id":"victim","human":{"summary":"zephyr"}}`, creator: null, owner: null }],
    ["h-legit", { data: `{"scope":"global","visibility":"public","pad":"${P8}","human":{"summary":"zephyr"}}` }],
  ];
  it("direct candidate never throws; owner reads own", () => {
    for (const [id, r] of cases) {
      const cand = dtuCandidateFromRow({ data: r.data, creator_id: null, owner_user_id: null });
      assert.equal(privateDtuHiddenFrom(cand, null), id !== "h-legit", id);
      assert.equal(privateDtuHiddenFrom(cand, "victim"), false, `owner ${id}`);
      assert.equal(privateDtuHiddenFrom(cand, "attacker"), id !== "h-legit", id);
    }
  });
  it("search/expert/facets/trending/verify parity", async () => {
    const db = mkDb(cases);
    for (const who of [null, "attacker"]) {
      assert.deepEqual(searchIds(db, who), ["h-legit"], `search ${who}`);
      assert.deepEqual(gatherSourcesForQuery(db, { query: "zephyr", userId: who, limit: 20 })
        .map((r) => r.id).sort(), ["h-legit"], `expert ${who}`);
      assert.deepEqual(getKindFacets(db, who).map((f) => f.kind).sort(),
        ["kind-h-legit"], `facets ${who}`);
      assert.deepEqual(getTrending(db, { limit: 50, requesterId: who })
        .map((r) => r.id).sort(), ["h-legit"], `trending ${who}`);
      for (const [id] of cases) {
        assert.equal((await verify(db, id, who)).citationsResolved,
          id === "h-legit" ? 1 : 0, `verify ${who} ${id}`);
      }
    }
    assert.deepEqual(searchIds(db, "victim"),
      cases.map(([id]) => id).sort(), "owner search all");
  });
});

describe(">32MB chunked scan most-restrictive, governing public column", () => {
  const P33 = pad(33 * 1024 * 1024);
  const cases = [
    ["big-private", { data: `{"pad":"${P33}","visibility":"private","human":{"summary":"zephyr"}}`, visibility: "public" }],
    ["big-owner-claim", { data: `{"scope":"personal","pad":"${P33}","owner_id":"victim","human":{"summary":"zephyr"}}`, creator: null, owner: null }],
    ["big-legit", { data: `{"pad":"${P33}","human":{"summary":"zephyr"}}`, visibility: "public" }],
  ];
  it("private past cap hides despite public column; legit + owner visible", async () => {
    const db = mkDb(cases);
    assert.deepEqual(searchIds(db, null), ["big-legit"]);
    assert.deepEqual(searchIds(db, "attacker"), ["big-legit"]);
    assert.deepEqual(searchIds(db, "victim"),
      ["big-legit", "big-owner-claim", "big-private"]);
    assert.deepEqual(gatherSourcesForQuery(db, { query: "zephyr", userId: null, limit: 20 })
      .map((r) => r.id), ["big-legit"], "expert anon");
    for (const [id] of cases) {
      assert.equal((await verify(db, id, null)).citationsResolved,
        id === "big-legit" ? 1 : 0, `verify anon ${id}`);
      assert.equal((await verify(db, id, "victim")).citationsResolved, 1, `verify owner ${id}`);
    }
  });
});

describe("container flood caps, inner keys, separator runs, folded tags", () => {
  const flood = (last) => JSON.stringify(
    [...Array.from({ length: 10000 }, (_, i) => "decoy" + i), last]);
  const cases = [
    ["f-machine", { data: B(NEUT, `"machine":${flood("code_snippet")}`) }],
    ["f-source", { data: B(NEUT, `"source":${flood("user")}`) }],
    ["f-visibility", { data: B(PUB, `"visibility":${flood("private")}`) }],
    ["f-scope", { data: B(PUB, `"scope":${flood("user")}`) }],
    ["f-tags", { data: B(PUB, `"tags":${flood("quarantine:x")}`) }],
    ["f-machine-obj", { data: B(NEUT, `"machine":[${Array.from({ length: 10000 }, (_, i) => `{"kind":"decoy${i}"}`).join(",")},{"kind":"code_snippet"}]`) }],
    ["n-source", { data: B(NEUT, `"source":["${pad(100000)}",123]`) }],
    ["n-visibility", { data: B(PUB, `"visibility":["${pad(100000)}",123]`) }],
    ["n-machine", { data: B(NEUT, `"machine":["${pad(100000)}",123]`) }],
    ["n-tags", { data: B(PUB, `"tags":["${pad(100000)}",123]`) }],
    ["n-scope", { data: B(PUB, `"scope":["${pad(100000)}",123]`) }],
    ["i-kind-under", { data: B(NEUT, `"machine":{"kind_":"code_snippet"}`) }],
    ["i-kind-cap", { data: B(NEUT, `"machine":{"Kind":"code_snippet"}`) }],
    ["i-type-under", { data: B(NEUT, `"source":{"type_":"user"}`) }],
    ["i-source-userid", { data: B(NEUT, `"source":{"userID":"victim"}`) }],
    ["s-federation", { data: B(NEUT, `"federation__tier":"local"`) }],
    ["s-machine-kind", { data: B(NEUT, `"machine__kind":"code_snippet"`) }],
    ["t-homo", { data: B(PUB, `"tags":["${pad(100000)}","quаrantine:x"]`) }],
    ["t-esc", { data: B(PUB, `"tags":["${pad(100000)}","\\u0071uarantine:x"]`) }],
    ["t-full", { data: B(PUB, `"tags":["${pad(100000)}","ｑｕａｒａｎｔｉｎｅ：x"]`) }],
    ["ok-public", { data: B(PUB, `"x":1`) }],
  ];
  it("anon + attacker see only public control, all surfaces", async () => {
    const db = mkDb(cases);
    for (const who of [null, "attacker"]) {
      assert.deepEqual(searchIds(db, who), ["ok-public"], `search ${who}`);
      assert.deepEqual(gatherSourcesForQuery(db, { query: "zephyr", userId: who, limit: 20 })
        .map((r) => r.id), ["ok-public"], `expert ${who}`);
      for (const [id] of cases) {
        assert.equal((await verify(db, id, who)).citationsResolved,
          id === "ok-public" ? 1 : 0, `verify ${who} ${id}`);
      }
    }
  });
  it("small parity + owner object id variants + separator owner", async () => {
    const small = [
      ["sm-kind", { data: JSON.stringify({ scope: "global", machine: { kind_: "code_snippet" }, human: { summary: "zephyr" } }) }],
      ["sm-tags-homo", { data: JSON.stringify({ scope: "global", visibility: "public", tags: ["quаrantine:x", ...Array.from({ length: 40 }, (_, i) => "t" + i)], human: { summary: "zephyr" } }) }],
      ["sm-source-nonstring", { data: JSON.stringify({ scope: "global", source: [123], human: { summary: "zephyr" } }) }],
    ];
    const owners = [
      ["o-obj-id", { data: B(`"scope":"personal"`, `"owner_id":{"ID":"victim"}`), creator: null, owner: null }],
      ["o-obj-userid", { data: B(`"scope":"personal"`, `"owner_id":{"userID":"victim"}`), creator: null, owner: null }],
      ["o-obj-sep", { data: B(`"scope":"personal"`, `"owner_id":{"owner__id":"victim"}`), creator: null, owner: null }],
      ["o-sep", { data: B(`"scope":"personal"`, `"owner__id":"victim"`), creator: null, owner: null }],
    ];
    const db = mkDb([...small, ...owners]);
    assert.deepEqual(searchIds(db, null), [], "small anon none");
    assert.deepEqual(searchIds(db, "victim"),
      [...small, ...owners].map(([id]) => id).sort(), "owner variants + own small");
    for (const [id] of owners) {
      assert.equal((await verify(db, id, "victim")).citationsResolved, 1, id);
    }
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

describe("timeline generic containers + world status fold", () => {
  it("identity suffix structurally redacted; legit preserved; filter uniform", async () => {
    const { db, now, ins } = timelineDb();
    const bad = ["group:victim", "thread.victim", "server#victim", "guild|victim",
      "conversation victim", "inbox:victim", "feed:victim", "stream:victim",
      "space:victim", "forum:victim", "people:victim", "chat::victim",
      "chat|victim", "chat#victim", "chat victim", "chat_victim",
      "chat.victim.smith", "victim.smith", "victim:dm", "victim_dm",
      "victim.dm", "chat:víctim", "chat:vic\u200btim", "vic\u200btim",
      "group_victim", "dm_victim"];
    const legit = ["chat:message", "room:lobby", "lens:math", "general",
      "group:general", "thread:announcements", "feed:post", "stream:music",
      "space:home", "forum:general", "people:everyone", "server:lobby",
      "guild:main", "general.chat"];
    [...bad, ...legit].forEach((c, i) =>
      ins.run(i + 1, c, null, "user", "victim", JSON.stringify({ text: "hello" }), now));
    const h = timelineHandlers();
    const authed = { db, actor: { userId: "attacker" } };
    const st = await h.get("stats")(authed, {});
    assert.ok(!JSON.stringify(st).includes("victim"), JSON.stringify(st.channels));
    assert.ok(!JSON.stringify(st).includes("víctim"), "accent redacted");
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
    const recent = await h.get("recent")(authed, { limit: 100 });
    assert.ok(!JSON.stringify(recent.rows.map((r) => r.channel)).includes("victim"), "recent redacted");
  });
  it("world status unicode/fullwidth/homoglyph/combining/punct fold", async () => {
    const { db, now, ins } = timelineDb();
    const worlds = [
      ["w-full", "ｐｒｉｖａｔｅ", "public"], ["w-homo", "privаte", "public"],
      ["w-comb", "prívate", "public"], ["w-punct", "private.", "public"],
      ["w-uspace", "\u2003private\u2003", "public"], ["w-under", "_private_", "public"],
      ["w-hidden", "hidden!", "public"], ["w-arch", "archived:", "public"],
      ["w-pub-full", "ｐｕｂｌｉｃ", null], ["w-pub-comb", "publíc", null],
      ["w-pub-punct", "public.", null], ["w-act-uspace", "\u2003active\u2003", null],
      ["w-act-cap", "ACTIVE", null], ["w-open-punct", "open!", null],
    ];
    worlds.forEach(([wid, status, vis], i) => {
      db.prepare("INSERT INTO worlds VALUES (?,?,?,'victim')").run(wid, status, vis);
      ins.run(i + 1, "chat:message", wid, "user", "victim",
        JSON.stringify({ text: "worldneedle " + wid }), now);
    });
    const h = timelineHandlers();
    const authed = { db, actor: { userId: "attacker" } };
    for (const [wid] of worlds.slice(0, 8)) {
      assert.equal((await h.get("search")(authed, { query: "worldneedle", worldId: wid })).count, 0, wid);
      assert.equal((await h.get("stats")(authed, { worldId: wid })).total, 0, `stats ${wid}`);
    }
    for (const [wid] of worlds.slice(8)) {
      assert.equal((await h.get("search")(authed, { query: "worldneedle", worldId: wid })).count, 1, wid);
    }
  });
});

describe("strip roots, email forms, bare-alpha forms", () => {
  it("compound/plural root keys strip; dictionary legit preserved", () => {
    const keys = ["myCell", "cells", "cellNumber", "mySignal", "signals",
      "signalHandle", "taxReturn", "taxes", "myTax", "geoCoords", "geos",
      "myGeo", "mySex", "sexes", "sexField", "salaryAmount", "salaries",
      "mySalary", "myMeds", "medsList", "myBio", "bios", "bioText"];
    const payload = { text: "hi" };
    for (const k of keys) payload[k] = "VICTIMVAL";
    assert.deepEqual(Object.keys(stripIdentityFields(payload)), ["text"]);
    for (const k of keys) assert.equal(isIdentityFieldKey(k), true, k);
    for (const k of ["excellent", "syntax", "channelName", "title"]) {
      assert.equal(isIdentityFieldKey(k), false, `legit ${k}`);
    }
  });
  it("email obfuscations redact", () => {
    const texts = ["alice@@example.com", "alice[@]example.com",
      "alice(@)example.com", "alice{@}example.com", "alice@example。com",
      "alice@example．com", "alice@example․com", "alice&#x40;example.com",
      "alice&#X40;example.com", "alice&at;example.com",
      "alice%2540example.com", "alice%252540example.com",
      "аlice@example.com", "alice@exаmple.com", "alice@examplе.com",
      '"alice smith"@example.com', "'alice'@example.com",
      "alice%40example%2ecom", "alice&#64;example&#46;com"];
    for (const t of texts) {
      const out = stripIdentityFields({ v: t }).v;
      assert.ok(!out.includes("alice") && !out.includes("аlice")
        && !out.includes("example"), `${t} -> ${out}`);
    }
  });
  it("bare-alpha two-word/dot/colon, mention/bracket/plus, by-verbs, group/thread", () => {
    const values = stripIdentityFields({
      name: "victim smith", channelName: "victim smith",
      host: "victim.smith", target: "victim:smith",
    });
    assert.ok(!JSON.stringify(values).includes("victim"), JSON.stringify(values));
    assert.deepEqual(stripIdentityFields({
      name: "Aurora", channelName: "general", target: "Aurora Borealis",
      host: "general chat",
    }), {
      name: "Aurora", channelName: "general", target: "Aurora Borealis",
      host: "general chat",
    });
    const texts = ["name: victim smith", "channel: victim smith",
      "host: victim.smith", "target: victim:smith", "@victim.smith hi",
      "[victim.smith] hi", "[victim smith] hi", "+victim hi",
      "created by victim smith", "built by victim smith",
      "designed by victim smith", "founded by victim smith",
      "group:victim", "thread:victim", "group victim", "thread: victim smith"];
    for (const t of texts) {
      const out = stripIdentityFields({ v: t }).v;
      assert.ok(!out.includes("victim") && !out.includes("smith"), `${t} -> ${out}`);
    }
    for (const t of ["name: Aurora", "channel: general", "@Aurora",
      "@general", "[general]", "+general", "created by Aurora",
      "group:general", "thread:general", "user said hello"]) {
      assert.equal(stripIdentityFields({ v: t }).v, t, `legit ${t}`);
    }
  });
});

describe("prose structured forms govern; essay preserved", () => {
  const mk = (id, content) => [id, { type: "text", content_type: "text", content }];
  const cases = [
    mk("p-backtick", "zephyr\n`visibility`: `private`\nmore"),
    mk("p-backtick-eq", "zephyr\n`visibility` = `private`"),
    mk("p-sq-eq", "zephyr\n'visibility' = 'private'"),
    mk("p-dq-eq", 'zephyr\n"visibility" = "private"'),
    mk("p-list", "zephyr\n- visibility: private\nmore"),
    mk("p-list-num", "zephyr\n1. visibility: private"),
    mk("p-quote", "zephyr\n> visibility: private"),
    mk("p-heading", "zephyr\n# visibility: private"),
    mk("p-indent", "zephyr\n    visibility: private"),
    mk("p-tags-bare", "zephyr\ntags: quarantine:x"),
    mk("p-source-bare", "zephyr\nsource: user"),
    mk("p-machine-bare", "zephyr\nmachine: code_snippet"),
    mk("p-cr", "zephyr\rvisibility: private\rmore"),
    mk("p-ls", "zephyr\u2028visibility: private\u2028more"),
    mk("p-esc", 'zephyr \\"visibility\\":\\"private\\" more'),
    mk("p-esc-sq", "zephyr \\'visibility\\':\\'private\\' more"),
    mk("p-essay", "zephyr essay we discussed visibility: private in class today"),
    mk("p-essay-list", "zephyr\n- we discussed visibility: private in class"),
    mk("p-essay-heading", "zephyr\n# Discussing visibility: private in class"),
    mk("p-legit", "zephyr open prose with no markers"),
  ];
  it("structured hide anon; essay/legit visible; owner reads", async () => {
    const db = mkDb(cases);
    assert.deepEqual(searchIds(db, null),
      ["p-essay", "p-essay-heading", "p-essay-list", "p-legit"]);
    for (const [id] of cases.slice(0, 16)) {
      assert.equal((await verify(db, id, null)).citationsResolved, 0, id);
      assert.equal((await verify(db, id, "victim")).citationsResolved, 1, `owner ${id}`);
    }
  });
});

describe("CPU deadline, cache cap, oracle determinism", () => {
  it("search+expert truncated shape same identity/nonexistent, cache/order independent", () => {
    const mkCases = () => Array.from({ length: 80 }, (_, i) => ["o" + i, {
      data: `{"note":"victim123","scope":"global","visibility":"public","pad":"${pad(1000000)}","visibility":"private","human":{"summary":"zephyr"}}`,
    }]);
    const shapes = [];
    for (const cases of [mkCases(), mkCases().reverse()]) {
      const db = mkDb(cases);
      for (let round = 0; round < 2; round++) {
        for (const q of ["victim123", "nonexistentzz"]) {
          const s = searchDtus(db, q, { requesterId: null, limit: 10 });
          const e = gatherSourcesForQuery(db, { query: q, userId: null, limit: 10 });
          shapes.push([s.truncated, s.scanned, e.truncated, e.scanned,
            s.results.length, e.length]);
        }
      }
      db.close();
    }
    for (const shape of shapes) assert.deepEqual(shape, shapes[0], JSON.stringify(shapes));
  });
  it("candidate cache byte/entry cap counted, no full-blob retention", () => {
    const cases = Array.from({ length: 600 }, (_, i) => ["c" + i, {
      data: `{"scope":"global","visibility":"public","pad":"${pad(200000)}${i}","human":{"summary":"zephyr"}}`,
    }]);
    const db = mkDb(cases);
    const cols = new Set(COLS);
    const projection = dtuMarkerProjection(cols, "");
    projection.verifyMany(db, cases.map(([id]) => id), {});
    const cacheStats = projection.cacheStats();
    assert.ok(cacheStats.entries <= 512, JSON.stringify(cacheStats));
    assert.ok(cacheStats.bytes <= cacheStats.maxBytes, JSON.stringify(cacheStats));
    assert.ok(cacheStats.maxBytes <= 64 * 1024 * 1024, JSON.stringify(cacheStats));
    db.close();
  });
  it("container token flood bounded, fail-closed, owner reads", async () => {
    const data = `{"scope":"global","machine":[${"{},".repeat(2000000)}{"kind":"code_snippet"}],"human":{"summary":"zephyr"}}`;
    const db = mkDb([["tok-flood", { data }]]);
    const t0 = Date.now();
    assert.deepEqual(searchIds(db, null), []);
    assert.ok(Date.now() - t0 < 10000, `token flood ${Date.now() - t0}ms`);
    assert.deepEqual(searchIds(db, "victim"), ["tok-flood"]);
  });
});
