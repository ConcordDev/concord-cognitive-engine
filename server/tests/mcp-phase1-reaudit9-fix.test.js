// MCP re-audit 9 fix pins: long padded keys, >8192 padded marker
// values fail-closed, punctuation/invisible marker folding, channel
// comma/quote/CR/LF forms, cache never holding budget/deadline
// candidates, prose markdown/table/fullwidth/XML/export forms,
// strip bare separators/mentions/by-verbs/email/roots, world status
// restrictive vocabulary, CPU work accounting.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { searchDtus } from "../lib/cross-lens-discovery.js";
import { gatherSourcesForQuery } from "../lib/expert-mode.js";
import { verifyClaim } from "../lib/reason-verify.js";
import { stripIdentityFields, isIdentityFieldKey, redactChannelName }
  from "../lib/mcp-public-tools.js";
import { dtuCandidateFromRow, privateDtuHiddenFrom, dtuMarkerProjection }
  from "../lib/dtu-read-access.js";
import registerEventTimelineMacros from "../domains/event-timeline.js";
import { listRecent, stats } from "../lib/event-timeline.js";

const pad = (n, c = "x") => c.repeat(n);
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
      body_json: null, metadata_json: null, meta_json: null,
      tags_json: r.tags_json ?? null, visibility: r.visibility ?? null,
      privacy: null, scope: null, federation_tier: null, source: null,
      machine_kind: null, lens_id: "math",
      created_at: `2026-01-01T00:${String(i % 60).padStart(2, "0")}:00`,
      minted_by_provider: "P", minted_by_model: "M",
      content_type: r.content_type ?? null, status: r.status ?? null,
    };
    ins.run(...COLS.map((c) => row[c]));
    db.prepare("INSERT INTO royalty_lineage VALUES (?,?,?,datetime('now'))")
      .run("l" + id, "c" + id, id);
  });
  return db;
}
const searchIds = (db, who, q = "zephyr") =>
  searchDtus(db, q, { requesterId: who, limit: 100 }).results.map((r) => r.id).sort();
const verify = (db, id, who) => verifyClaim(db, {
  claim: "z", citationIds: [id], requesterId: who,
  anonymous: who === null, useCouncil: false, useProof: false,
});
const big = (head, inner) =>
  `{${head},"pad":"${pad(300000)}",${inner},"human":{"summary":"zephyr"}}`;
const small = (head, inner) => `{${head},${inner},"human":{"summary":"zephyr"}}`;
const PUB = `"scope":"global","visibility":"public"`;
const NEUT = `"scope":"global"`;

describe("long padded keys lexical parity small", () => {
  const pads = ["\u200b".repeat(600), " ".repeat(600), "\u200b".repeat(9000)];
  const forms = [];
  pads.forEach((p, pi) => {
    forms.push(
      [`vis-${pi}`, PUB, `${JSON.stringify("visibility" + p)}:"private"`],
      [`tags-${pi}`, PUB, `${JSON.stringify("tags" + p)}:["quarantine:x"]`],
      [`src-${pi}`, NEUT, `${JSON.stringify("source" + p)}:"user"`],
      [`mach-${pi}`, NEUT,
        `"machine":{${JSON.stringify("kind" + p)}:"code_snippet"}`],
      [`machk-${pi}`, NEUT, `${JSON.stringify("machine_kind" + p)}:"code_snippet"`],
    );
  });
  it("big and small hide anon, owner column reads, search parity", async () => {
    const cases = [];
    for (const [id, head, inner] of forms) {
      cases.push([`b-${id}`, { data: big(head, inner) }]);
      cases.push([`s-${id}`, { data: small(head, inner) }]);
    }
    cases.push(["ok", { data: big(PUB, `"x":1`) }]);
    const db = mkDb(cases);
    assert.deepEqual(searchIds(db, null), ["ok"]);
    assert.deepEqual(searchIds(db, "attacker"), ["ok"]);
    assert.equal(searchIds(db, "victim").length, cases.length);
    for (const [id] of cases.slice(0, 6)) {
      assert.equal((await verify(db, id, null)).citationsResolved, 0, id);
    }
    db.close();
  });
  it("padded owner key: owner reads own, anon hidden, big+small", () => {
    for (const p of pads) {
      for (const make of [big, small]) {
        const data = make(`"scope":"personal"`,
          `${JSON.stringify("owner_id" + p)}:"victim"`);
        const cand = dtuCandidateFromRow(
          { data, creator_id: null, owner_user_id: null });
        assert.equal(privateDtuHiddenFrom(cand, null), true);
        assert.equal(privateDtuHiddenFrom(cand, "victim"), false);
        assert.equal(privateDtuHiddenFrom(cand, "attacker"), true);
      }
    }
  });
});

describe("padded marker values >8192 fail closed all types", () => {
  const P = pad(9000, " ");
  const forms = [
    ["scope-after", PUB, `"scope":"user${P}"`],
    ["scope-before", PUB, `"scope":"${P}user"`],
    ["scope-arr", PUB, `"scope":["${P}user"]`],
    ["source-after", PUB, `"source":"user${P}"`],
    ["source-before", PUB, `"source":"${P}user"`],
    ["source-arr", PUB, `"source":["${P}user"]`],
    ["source-obj", PUB, `"source":{"type":"${P}user"}`],
    ["machine-after", PUB, `"machine":"code_snippet${P}"`],
    ["machine-before", PUB, `"machine":"${P}code_snippet"`],
    ["machine-obj", PUB, `"machine":{"kind":"${P}code_snippet"}`],
    ["machine-kind", PUB, `"machine_kind":"${P}code_snippet"`],
    ["tags-before", PUB, `"tags":["${P}quarantine:x"]`],
    ["tags-after", PUB, `"tags":["quarantine:x${P}"]`],
    ["status-after", PUB, `"status":"private${P}"`],
    ["status-before", PUB, `"status":"${P}private"`],
    ["status-arr", PUB, `"status":["${P}private"]`],
    ["vis-before", PUB, `"visibility":"${P}private"`],
  ];
  it("big and small hide anon+attacker despite public, owner reads", () => {
    const cases = [];
    for (const [id, head, inner] of forms) {
      cases.push([`b-${id}`, { data: big(head, inner) }]);
      cases.push([`s-${id}`, { data: small(head, inner) }]);
    }
    cases.push(["ok", { data: big(PUB, `"x":1`) }]);
    // Legit huge tag (no quarantine anywhere) stays visible.
    cases.push(["ok-tagpad", { data: big(PUB, `"tags":["${pad(9000)}"]`) }]);
    cases.push(["ok-tagpad-s", { data: small(PUB, `"tags":["${pad(9000)}"]`) }]);
    const db = mkDb(cases);
    assert.deepEqual(searchIds(db, null), ["ok", "ok-tagpad", "ok-tagpad-s"]);
    assert.deepEqual(searchIds(db, "attacker"), ["ok", "ok-tagpad", "ok-tagpad-s"]);
    assert.equal(searchIds(db, "victim").length, cases.length);
    db.close();
  });
  it("padded owner claim fails closed (no grant from truncated claim)", () => {
    for (const make of [big, small]) {
      const data = make(`"scope":"personal"`, `"owner_id":"victim${P}"`);
      const cand = dtuCandidateFromRow(
        { data, creator_id: null, owner_user_id: null });
      assert.equal(privateDtuHiddenFrom(cand, null), true);
      assert.equal(privateDtuHiddenFrom(cand, "victim"), true);
    }
  });
});

describe("marker values/keys fold punctuation and invisibles", () => {
  it("scope/status/source/machine/tag spellings restrict", () => {
    const cases = [
      ["sc-dots", { data: small(PUB, `"scope":"u.s.e.r"`) }],
      ["sc-dash", { data: small(PUB, `"scope":"pri-vate"`) }],
      ["sc-under", { data: small(PUB, `"scope":"hid_den"`) }],
      ["sc-inv1", { data: small(PUB, `"scope":"pri\u180evate"`) }],
      ["sc-inv2", { data: small(PUB, `"scope":"pri\u2064vate"`) }],
      ["sc-vs", { data: small(PUB, `"scope":"private\ufe0f"`) }],
      ["st-dash", { data: small(PUB, `"status":"pri-vate"`) }],
      ["st-inv", { data: small(PUB, `"status":"hid\u2064den"`) }],
      ["src-dots", { data: small(NEUT, `"source":"u.s.e.r"`) }],
      ["mach-dash", { data: small(NEUT, `"machine":"code-snippet"`) }],
      ["mach-dots", { data: small(NEUT, `"machine":"code.snippet"`) }],
      ["tag-inv", { data: small(PUB, `"tags":["quar\u180eantine:x"]`) }],
      ["key-inv1", { data: small(PUB, `"vis\u180eibility":"private"`) }],
      ["key-inv2", { data: small(PUB, `"vis\u2064ibility":"private"`) }],
      ["key-vs", { data: small(PUB, `"visibility\ufe0f":"private"`) }],
      ["key-scope-inv", { data: small(PUB, `"sco\u2064pe":"user"`) }],
      ["ok", { data: small(PUB, `"x":1`) }],
    ];
    const db = mkDb(cases);
    assert.deepEqual(searchIds(db, null), ["ok"]);
    assert.equal(searchIds(db, "victim").length, cases.length);
    db.close();
  });
  it("owner key separators / : | resolve, owner reads own", () => {
    for (const k of ["owner/id", "owner:id", "owner|id", "user/id",
      "creator:id", "own\u180eer_id", "owner\u2064id"]) {
      const cand = dtuCandidateFromRow({
        data: `{"scope":"personal",${JSON.stringify(k)}:"victim"}`,
        creator_id: null, owner_user_id: null,
      });
      assert.equal(privateDtuHiddenFrom(cand, null), true, k);
      assert.equal(privateDtuHiddenFrom(cand, "victim"), false, k);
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

describe("channel comma/quote/CR/LF redact and filter uniform", () => {
  const bad = ["chat,victim", 'chat"victim', "chat\rvictim", "chat\nvictim",
    "victim,smith", 'victim"smith', "victim\rsmith", "group,victim",
    "dm,victim", "chat,victim,smith"];
  const legit = ["general,chat", "chat,general", 'chat"general',
    "chat\rgeneral", "general", "chat:message"];
  it("redactChannelName structural, legit preserved", () => {
    for (const c of bad) {
      assert.ok(!redactChannelName(c).includes("victim"), c);
      assert.ok(!redactChannelName(c).includes("smith"), c);
    }
    for (const c of legit) assert.equal(redactChannelName(c), c, c);
  });
  it("timeline stats/search/recent/export filter uniform", async () => {
    const { db, now, ins } = timelineDb();
    [...bad, ...legit].forEach((c, i) =>
      ins.run(i + 1, c, null, "user", "victim",
        JSON.stringify({ text: "hello" }), now));
    const h = timelineHandlers();
    const authed = { db, actor: { userId: "attacker" } };
    const st = await h.get("stats")(authed, {});
    assert.ok(!JSON.stringify(st).includes("victim"), JSON.stringify(st.channels));
    assert.ok(!JSON.stringify(st).includes("smith"), "smith redacted");
    for (const c of legit) {
      assert.equal((await h.get("search")(authed,
        { query: "hello", channels: [c] })).count, 1, c);
    }
    for (const c of bad) {
      assert.equal((await h.get("search")(authed,
        { query: "hello", channels: [c] })).count, 0, `search ${JSON.stringify(c)}`);
      assert.equal((await h.get("recent")(authed,
        { channels: [c] })).count, 0, `recent ${JSON.stringify(c)}`);
      assert.equal((await h.get("stats")(authed,
        { channels: [c] })).total, 0, `stats ${JSON.stringify(c)}`);
      assert.equal((await h.get("exportEvents")(authed,
        { format: "json", channels: [c] })).count, 0, `export ${JSON.stringify(c)}`);
    }
    db.close();
  });
});

describe("cache never holds budget/deadline candidates", () => {
  it("budget-exceeded verify does not poison later fresh verify", () => {
    const data = big(PUB, `"x":"${pad(50000)}"`);
    const db = mkDb([["c1", { data }]]);
    const projection = dtuMarkerProjection(new Set(COLS), "");
    const starved = projection.verify(db, "c1",
      { workBudget: { bytes: 1e12, tokens: 10 } });
    assert.equal(starved._deadlineExceeded, true);
    assert.equal(projection.cacheStats().entries, 0,
      JSON.stringify(projection.cacheStats()));
    const fresh = projection.verify(db, "c1", {});
    assert.equal(privateDtuHiddenFrom(fresh, null), false);
    // Deadline-exceeded likewise.
    const db2 = mkDb([["c2", { data: big(PUB, `"y":"${pad(50000)}"`) }]]);
    const proj2 = dtuMarkerProjection(new Set(COLS), "");
    const late = proj2.verify(db2, "c2", { deadlineMs: Date.now() - 1 });
    assert.equal(late._deadlineExceeded, true);
    assert.equal(proj2.cacheStats().entries, 0);
    assert.equal(privateDtuHiddenFrom(proj2.verify(db2, "c2", {}), null), false);
    db.close(); db2.close();
  });
  it("determinism across corpus changes (content change re-decides)", () => {
    const db = mkDb([["c1", { data: small(PUB, `"x":1`) }]]);
    assert.deepEqual(searchIds(db, null), ["c1"]);
    db.prepare("UPDATE dtus SET data = ? WHERE id = 'c1'")
      .run(small(PUB, `"visibility":"private"`));
    assert.deepEqual(searchIds(db, null), []);
    assert.deepEqual(searchIds(db, "victim"), ["c1"]);
    db.prepare("UPDATE dtus SET data = ? WHERE id = 'c1'")
      .run(small(PUB, `"x":2`));
    assert.deepEqual(searchIds(db, null), ["c1"]);
    db.close();
  });
});

describe("prose markdown/table/fullwidth/XML/export forms", () => {
  const mk = (id, content) => [id, { type: "text", content_type: "text", content }];
  const cases = [
    mk("p-bold", "zephyr\n**visibility**: **private**"),
    mk("p-bold2", "zephyr\n**visibility:** private"),
    mk("p-italic", "zephyr\n*visibility*: *private*"),
    mk("p-under", "zephyr\n__visibility__: __private__"),
    mk("p-table", "zephyr\n| visibility | private |"),
    mk("p-table2", "zephyr\n|visibility|private|"),
    mk("p-table-bold", "zephyr\n| **visibility** | **private** |"),
    mk("p-full", "zephyr\nｖｉｓｉｂｉｌｉｔｙ：ｐｒｉｖａｔｅ"),
    mk("p-homo", "zephyr\nvisibilitу: privаte"),
    mk("p-arrow", "zephyr\nvisibility -> private"),
    mk("p-fatarrow", "zephyr\nvisibility => private"),
    mk("p-walrus", "zephyr\nvisibility := private"),
    mk("p-export", "zephyr\nexport visibility=private"),
    mk("p-exportq", 'zephyr\nexport VISIBILITY="private"'),
    mk("p-dollar", "zephyr\n$visibility = private"),
    mk("p-xml", "zephyr\n<visibility>private</visibility>"),
    mk("p-xmlattr", 'zephyr\n<visibility value="private"/>'),
    mk("p-unq-machine", "zephyr\nmachine: {kind: code_snippet}"),
    mk("p-unq-source", "zephyr\nsource: {type: user}"),
    mk("p-unq-tags", "zephyr\ntags: [quarantine:x]"),
    mk("p-unq-vis", "zephyr\nvisibility: [private]"),
    mk("p-essay", "zephyr essay we discussed visibility: private in class today"),
    mk("p-essay-bold", "zephyr essay we discussed **visibility**: private in class"),
    mk("p-essay-table", "zephyr\n| we discussed visibility | private in class |"),
    mk("p-legit", "zephyr open prose with no markers\n"),
  ];
  it("structured hide anon; essay/legit visible; owner reads", async () => {
    const db = mkDb(cases);
    assert.deepEqual(searchIds(db, null),
      ["p-essay", "p-essay-bold", "p-essay-table", "p-legit"]);
    for (const [id] of cases.slice(0, 21)) {
      assert.equal((await verify(db, id, null)).citationsResolved, 0, id);
      assert.equal((await verify(db, id, "victim")).citationsResolved, 1, `owner ${id}`);
    }
    db.close();
  });
});

describe("strip bare separators, mentions, by-verbs, email, roots", () => {
  it("text forms redact, legit preserved", () => {
    const texts = ["dm|victim", "dm#victim", "dm~victim", "dm+victim",
      "dm&victim", "chat|victim", "chat~victim", "chat&victim",
      "#victim", "$victim", "~victim", "&victim", "|victim",
      "(victim) hi", "{victim} hi", "<victim> hi", "(victim smith) hi",
      "/u/victim", "u/victim",
      "maintained by victim smith", "hosted by victim smith",
      "produced by victim smith", "submitted by victim smith",
      "reviewed by victim smith", "sent by victim smith",
      "actor|id: victim", "actor#id: victim", "actor~id: victim",
      "actor+id: victim", "actor&id: victim"];
    for (const t of texts) {
      const out = stripIdentityFields({ v: t }).v;
      assert.ok(!out.includes("victim") && !out.includes("smith"),
        `${t} -> ${out}`);
    }
    for (const t of ["#general", "$general", "(general) hi", "{general}",
      "<general>", "#announcements", "chat|general",
      "hosted by Aurora", "user guide", "(hello) world"]) {
      assert.equal(stripIdentityFields({ v: t }).v, t, `legit ${t}`);
    }
  });
  it("email hex padded, ZWSP, circled redact", () => {
    const texts = ["alice&#x0040;example.com", "alice&#X0040;example.com",
      "alice&#00064;example.com", "alice&#x40;example&#x002e;com",
      "alice\u200b@example.com", "alice@\u200bexample.com",
      "ali\u200bce@exam\u200bple.com",
      "\u24d0lice@example.com", "alice@\u24d4xample.com",
      "alice@example\u3002com"];
    for (const t of texts) {
      const out = stripIdentityFields({ v: t }).v;
      assert.ok(!out.includes("alice") && !out.includes("lice@")
        && !out.includes("example") && !out.includes("xample"),
        `${JSON.stringify(t)} -> ${out}`);
    }
  });
  it("glued roots strip; biography/geography preserved", () => {
    const keys = ["cellprovider", "taxbracket", "sexcategory",
      "medsdosage", "sexualOrientation", "bloodPressure", "heartRate",
      "mentalHealth", "cellProvider", "taxBracket", "bloodpressure",
      "heartrate", "mentalhealth"];
    const payload = { text: "hi" };
    for (const k of keys) payload[k] = "VICTIMVAL";
    assert.deepEqual(Object.keys(stripIdentityFields(payload)), ["text"]);
    for (const k of keys) assert.equal(isIdentityFieldKey(k), true, k);
    for (const k of ["biography", "geography", "biology", "excellent",
      "syntax", "title"]) {
      assert.equal(isIdentityFieldKey(k), false, `legit ${k}`);
      assert.equal(stripIdentityFields({ [k]: "Aurora" })[k], "Aurora", k);
    }
  });
});

describe("world status restrictive vocabulary", () => {
  it("restricted/unpublished/etc hide; public/active legit", async () => {
    const { db, now, ins } = timelineDb();
    const hard = ["restricted", "unpublished", "non-public", "nonpublic",
      "invite-only", "inviteonly", "personal", "secret", "private_world",
      "privateworld", "privates", "confidential", "locked", "unlisted",
      "members-only", "owner-only", "followers-only", "sealed",
      "internal", "hidden", "archived", "deleted", "private"];
    const legit = ["public", "active", "published", "open", "draft", "PUBLIC",
      " public ", "ｐｕｂｌｉｃ"];
    [...hard, ...legit].forEach((status, i) => {
      const wid = "w" + i;
      db.prepare("INSERT INTO worlds VALUES (?,?,?,'victim')")
        .run(wid, status, "public");
      ins.run(i + 1, "chat:message", wid, "user", "victim",
        JSON.stringify({ text: "worldneedle " + wid }), now);
    });
    const h = timelineHandlers();
    const authed = { db, actor: { userId: "attacker" } };
    for (let i = 0; i < hard.length; i++) {
      assert.equal((await h.get("search")(authed,
        { query: "worldneedle", worldId: "w" + i })).count, 0, hard[i]);
      assert.equal((await h.get("stats")(authed,
        { worldId: "w" + i })).total, 0, `stats ${hard[i]}`);
    }
    for (let i = 0; i < legit.length; i++) {
      assert.equal((await h.get("search")(authed,
        { query: "worldneedle", worldId: "w" + (hard.length + i) })).count,
        1, legit[i]);
    }
    db.close();
  });
});

describe("CPU work accounting, truncated honest", () => {
  it("prose trailing newline terminates; quote flood bounded", () => {
    for (const s of ["zephyr\n", "zephyr\nvisibility: private\n", "zephyr\r"]) {
      const cand = dtuCandidateFromRow({ content: s, content_type: "text",
        creator_id: "victim", owner_user_id: "victim" });
      assert.equal(privateDtuHiddenFrom(cand, null), s.includes("private"), s);
    }
    const flood = "zephyr " + '"'.repeat(400000);
    const t0 = Date.now();
    const cand = dtuCandidateFromRow({ content: flood, content_type: "text",
      creator_id: "victim", owner_user_id: "victim" });
    assert.ok(Date.now() - t0 < 5000, `quote flood ${Date.now() - t0}ms`);
    assert.equal(privateDtuHiddenFrom(cand, null), false);
    // Starved work budget: honest deadline flag, fail closed.
    const starved = dtuCandidateFromRow(
      { content: "zephyr " + '"visibility":"private" '.repeat(5000),
        content_type: "text", creator_id: "victim", owner_user_id: "victim" },
      undefined, { workBudget: { bytes: 1e12, tokens: 10 } });
    assert.equal(starved._deadlineExceeded, true);
    assert.equal(privateDtuHiddenFrom(starved, null), true);
  });
  it("escaped-quote scan deadline + deep container accounting", () => {
    const esc = `{"scope":"global","visibility":"public","pad":"${'\\"'.repeat(1000000)}","visibility":"private","human":{"summary":"zephyr"}}`;
    const t0 = Date.now();
    const starved = dtuCandidateFromRow({ data: esc, creator_id: "victim",
      owner_user_id: "victim" }, undefined,
      { workBudget: { bytes: 1e12, tokens: 100 } });
    assert.ok(Date.now() - t0 < 5000, `esc scan ${Date.now() - t0}ms`);
    assert.equal(starved._deadlineExceeded, true);
    assert.equal(privateDtuHiddenFrom(starved, null), true);
    const fresh = dtuCandidateFromRow({ data: esc, creator_id: "victim",
      owner_user_id: "victim" });
    assert.equal(privateDtuHiddenFrom(fresh, null), true, "private after esc pad");
    assert.equal(privateDtuHiddenFrom(fresh, "victim"), false);
    // Deep prose container: quarantine at the bottom, work counted.
    const deep = "zephyr\ntags: " + "[".repeat(50000)
      + '"quarantine:x"' + "]".repeat(50000);
    const t1 = Date.now();
    const dcand = dtuCandidateFromRow({ content: deep, content_type: "text",
      creator_id: "victim", owner_user_id: "victim" });
    assert.ok(Date.now() - t1 < 5000, `deep container ${Date.now() - t1}ms`);
    assert.equal(privateDtuHiddenFrom(dcand, null), true);
    assert.ok(dcand._workTokens > 1000, `work counted ${dcand._workTokens}`);
    const dstarved = dtuCandidateFromRow({ content: deep, content_type: "text",
      creator_id: "victim", owner_user_id: "victim" }, undefined,
      { workBudget: { bytes: 1e12, tokens: 100 } });
    assert.equal(dstarved._deadlineExceeded, true);
    assert.equal(privateDtuHiddenFrom(dstarved, null), true);
  });
  it("search/expert truncated shape identity vs nonexistent (heavy corpus)", () => {
    const cases = Array.from({ length: 40 }, (_, i) => ["o" + i, {
      data: `{"note":"victim123","scope":"global","visibility":"public","pad":"${pad(1000000)}","visibility":"private","human":{"summary":"zephyr"}}`,
    }]);
    const db = mkDb(cases);
    const shapes = [];
    for (const q of ["victim123", "nonexistentzz"]) {
      const s = searchDtus(db, q, { requesterId: null, limit: 10 });
      const e = gatherSourcesForQuery(db, { query: q, userId: null, limit: 10 });
      shapes.push([s.truncated, s.scanned, e.truncated, e.scanned]);
    }
    assert.deepEqual(shapes[0], shapes[1], JSON.stringify(shapes));
    db.close();
  });
});
