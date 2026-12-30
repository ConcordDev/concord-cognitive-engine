// MCP re-audit 13 fix pins: whole-row/array structural CPU
// estimate with deterministic truncated (match/cache/warm/owner
// independent, deadline enforced search+expert), invisible
// separator prefix pads, prose YAML block/explicit/trivia/caps/
// pipe>=16/glued/quoted-index subkeys/uppercase TD/comment
// cells, strip written.by/byline/actor separators/glued roots,
// named-entity + space-colon quarantine parity, camelCase
// segment vocabulary + legit source/machine words, channel
// a:a vs dev-team/help-desk oracle.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { searchDtus } from "../lib/cross-lens-discovery.js";
import { gatherSourcesForQuery } from "../lib/expert-mode.js";
import { stripIdentityFields, isIdentityFieldKey, redactChannelName }
  from "../lib/mcp-public-tools.js";
import { dtuCandidateFromRow, privateDtuHiddenFrom }
  from "../lib/dtu-read-access.js";
import { isQuarantined } from "../lib/dtu-quarantine.js";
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
      body_json: r.body_json ?? null, metadata_json: null, meta_json: null,
      tags_json: r.tags_json ?? null, visibility: r.visibility ?? null,
      privacy: null, scope: r.scope ?? null, federation_tier: null,
      source: r.source ?? null, machine_kind: r.machine_kind ?? null,
      lens_id: "math",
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
const big = (head, inner) =>
  `{${head},"pad":"${pad(300000)}",${inner},"human":{"summary":"zephyr"}}`;
const small = (head, inner) => `{${head},${inner},"human":{"summary":"zephyr"}}`;
const PUB = `"scope":"global","visibility":"public"`;
const NEUT = `"scope":"global"`;
const hidden = (data, who = null, extra = {}) => privateDtuHiddenFrom(
  dtuCandidateFromRow({ data, creator_id: "victim", owner_user_id: "victim", ...extra }), who);

describe("CPU whole-row/array estimate, deterministic truncated", () => {
  const shapes = {
    padFirstKeys: (i) => ({ data: `{"pad":"${pad(300000)}",`
      + Array.from({ length: 20000 }, (_, j) => `"k${i}_${j}":"v"`).join(",")
      + `,"scope":"global","visibility":"public","human":{"summary":"zephyr"}}` }),
    arrayStr: (i) => ({ data: `{"pad":"${pad(100000)}","arr":[`
      + Array.from({ length: 100000 }, (_, j) => `"a${i}_${j}"`).join(",")
      + `],"scope":"global","visibility":"public","human":{"summary":"zephyr"}}` }),
    arrayNum: () => ({ data: `{"pad":"${pad(100000)}","arr":[`
      + Array.from({ length: 200000 }, () => "1").join(",")
      + `],"scope":"global","visibility":"public","human":{"summary":"zephyr"}}` }),
    arrayObj: (i) => ({ data: `{"pad":"${pad(100000)}","arr":[`
      + Array.from({ length: 50000 }, (_, j) => `{"a${i}_${j}":1}`).join(",")
      + `],"scope":"global","visibility":"public","human":{"summary":"zephyr"}}` }),
    nested: () => ({ data: `{"pad":"${pad(1000)}","arr":`
      + "[".repeat(200000) + "]".repeat(200000)
      + `,"scope":"global","visibility":"public","human":{"summary":"zephyr"}}` }),
    // Dense part in a second home: whole-row charge, not densest-home.
    multiHome: (i) => ({
      data: `{"pad":"${pad(300000)}","scope":"global","visibility":"public","human":{"summary":"zephyr"}}`,
      content: `{"pad":"${pad(300000)}",` + Array.from({ length: 20000 },
        (_, j) => `"k${i}_${j}":"v"`).join(",") + "}",
    }),
  };
  for (const [name, make] of Object.entries(shapes)) {
    it(`${name}: truncated match/none/warm/owner uniform, deadline bounded`, () => {
      const cases = Array.from({ length: 24 }, (_, i) => ["r" + i, make(i)]);
      const db = mkDb(cases);
      const t0 = Date.now();
      const s = searchDtus(db, "zephyr", { requesterId: null, limit: 100 });
      assert.ok(Date.now() - t0 < 8000, `${name} search ${Date.now() - t0}ms`);
      assert.equal(s.truncated, true, `${name} matching truncated`);
      const none = searchDtus(db, "nonexistentzz", { requesterId: null, limit: 100 });
      assert.equal(none.truncated, s.truncated, `${name} nonexistent oracle`);
      assert.equal(none.scanned, s.scanned, `${name} scanned oracle`);
      const warm = searchDtus(db, "zephyr", { requesterId: null, limit: 100 });
      assert.equal(warm.truncated, s.truncated, `${name} cache-warm truncated`);
      const t1 = Date.now();
      const e = gatherSourcesForQuery(db, { query: "zephyr", userId: null, limit: 8 });
      assert.ok(Date.now() - t1 < 8000, `${name} expert ${Date.now() - t1}ms`);
      assert.equal(e.truncated, true, `${name} expert truncated`);
      const eNone = gatherSourcesForQuery(db,
        { query: "nonexistentzz", userId: null, limit: 8 });
      assert.equal(eNone.truncated, e.truncated, `${name} expert oracle`);
      assert.equal(eNone.scanned, e.scanned, `${name} expert scanned oracle`);
      const t2 = Date.now();
      const own = searchDtus(db, "zephyr", { requesterId: "victim", limit: 100 });
      assert.ok(Date.now() - t2 < 8000, `${name} owner ${Date.now() - t2}ms`);
      assert.equal(own.truncated, true, `${name} owner truncated honest`);
      const ownNone = searchDtus(db, "nonexistentzz",
        { requesterId: "victim", limit: 100 });
      assert.equal(ownNone.truncated, own.truncated, `${name} owner oracle`);
      db.close();
    });
  }
});

describe("prefix invisible separator pads any count", () => {
  const invis = [["ZWSP", "\u200b"], ["SHY", "\u00ad"], ["BOM", "\ufeff"],
    ["WJ", "\u2060"], ["combining", "\u0301"], ["CGJ", "\u034f"]];
  it("foo<inv>x1/x9000 visibility hides small+big; owner parity", () => {
    const cases = [];
    for (const [name, c] of invis) {
      for (const cnt of [1, 9000]) {
        const k = "foo" + c.repeat(cnt) + "visibility";
        cases.push([`s-${name}${cnt}`, { data: small(PUB, `${JSON.stringify(k)}:"private"`) }]);
        cases.push([`b-${name}${cnt}`, { data: big(PUB, `${JSON.stringify(k)}:"private"`) }]);
      }
      const ok = "foo" + c + "owner_id";
      for (const make of [small, big]) {
        const cand = dtuCandidateFromRow({
          data: make(`"scope":"personal"`, `${JSON.stringify(ok)}:"victim"`),
          creator_id: null, owner_user_id: null,
        });
        assert.equal(privateDtuHiddenFrom(cand, "victim"), false, `${name} owner`);
        assert.equal(privateDtuHiddenFrom(cand, "attacker"), true, `${name} attacker`);
        assert.equal(privateDtuHiddenFrom(cand, null), true, `${name} anon`);
      }
      const ok9 = "foo" + c.repeat(9000) + "owner_id";
      const cand9 = dtuCandidateFromRow({
        data: small(`"scope":"personal"`, `${JSON.stringify(ok9)}:"victim"`),
        creator_id: null, owner_user_id: null,
      });
      assert.equal(privateDtuHiddenFrom(cand9, "victim"), false, `${name} owner x9000`);
    }
    cases.push(["ok", { data: small(PUB, `"foo\u200bvisibilityxxxx":"private"`) }]);
    cases.push(["ok2", { data: small(PUB, `"x":1`) }]);
    const db = mkDb(cases);
    assert.deepEqual(searchIds(db, null), ["ok", "ok2"]);
    assert.equal(searchIds(db, "victim").length, cases.length);
    db.close();
  });
});

describe("prose YAML block/explicit/trivia/caps/pipe/glued/subkey/TD", () => {
  const mk = (id, content) => [id, { type: "text", content_type: "text", content }];
  const cases = [
    mk("block2m", "zephyr\nvisibility: |2-\n  private"),
    mk("blockm2", "zephyr\nvisibility: |-2\n  private"),
    mk("block2p", "zephyr\nvisibility: >2+\n  private"),
    mk("blockp2", "zephyr\nvisibility: |+2\n  private"),
    mk("block-caps", "zephyr\nVISIBILITY: |2-\n  PRIVATE"),
    mk("explicit", "zephyr\n? visibility\n: private"),
    mk("explicit2", "zephyr\n? visibility : private"),
    mk("explicit-trivia", "zephyr\n? !!str visibility\n: &a private"),
    mk("trivia-val", "zephyr\nvisibility: !!str private"),
    mk("trivia-anchor", "zephyr\nvisibility: &a private"),
    mk("trivia-key", "zephyr\n!!str visibility: private"),
    mk("trivia-key2", "zephyr\n&a visibility: private"),
    mk("caps", "zephyr\nVISIBILITY: PRIVATE"),
    mk("pipe20", "zephyr\n" + Array(20).fill("a").join("|") + "|visibility|private"),
    mk("pipe30", "zephyr\n" + Array(30).fill("a").join("|") + "|SOURCE|USER"),
    ...["+", "~", "#", "@", ";", ",", "\\"].map((s, j) =>
      mk("glued" + j, "zephyr\nvisibility" + s + "private")),
    ...["+", "~", "#", "@", ";", ",", "\\"].map((s, j) =>
      mk("glued-src" + j, "zephyr\nsource" + s + "user")),
    mk("sub-q", 'zephyr\nsource["name"]=user'),
    mk("sub-q2", "zephyr\nsource['name']: user"),
    mk("sub-idx", "zephyr\nsource[0]=user"),
    mk("sub-idx-mach", "zephyr\nmachine[0]=code_snippet"),
    mk("sub-caps", 'zephyr\nSOURCE["NAME"]=USER'),
    mk("sub-q-mach", 'zephyr\nmachine["kind"]: code'),
    mk("td-caps", "zephyr\n<TD>VISIBILITY</TD><TD>PRIVATE</TD>"),
    mk("td-comment", "zephyr\n<td><!--x-->visibility</td><td><!--y-->private</td>"),
    mk("td-comment2", "zephyr\n<td>visibility</td><!--x--><td>private</td>"),
    mk("td-caps-comment", "zephyr\n<TD>visibility</TD><!--x--><TD>private</TD>"),
    mk("essay-glued", "zephyr essay visibility+private discussed today"),
    mk("legit-trivia", "zephyr\nvisibility: !!str public"),
    mk("legit-anchor", "zephyr\nvisibility: &a public"),
    mk("legit-sub", 'zephyr\nsource["name"]=system'),
    mk("legit-sub-idx", "zephyr\nsource[0]=system"),
    mk("legit-block", "zephyr\nvisibility: |2-\n  public"),
    mk("legit", "zephyr open prose with no markers\n"),
  ];
  it("structured hide anon; essay/legit visible; owner reads", () => {
    const db = mkDb(cases);
    assert.deepEqual(searchIds(db, null),
      cases.map(([id]) => id).filter((id) => id.startsWith("essay") || id.startsWith("legit")).sort());
    assert.equal(searchIds(db, "victim").length, cases.length);
    db.close();
  });
});

describe("strip written.by/byline/actor separators/roots", () => {
  it("written.by and byline redact; legit preserved", () => {
    for (const t of ["written.by victim", "written.by: victim smith",
      "byline victim", "byline: victim smith", "byline-victim",
      "byline: victim smith jones"]) {
      const out = stripIdentityFields({ v: t }).v;
      assert.ok(!out.includes("victim") && !out.includes("smith")
        && !out.includes("jones"), `${JSON.stringify(t)} -> ${out}`);
    }
    for (const t of ["written.by hand", "byline general", "byline Aurora",
      "owner-guide"]) {
      assert.equal(stripIdentityFields({ v: t }).v, t, `legit ${t}`);
    }
    assert.equal(isIdentityFieldKey("byline"), true);
    assert.deepEqual(Object.keys(stripIdentityFields(
      { byline: "victim", text: "hi" })), ["text"]);
  });
  it("actor @/->/=>/(id)/[id]/{id}/backslash/# redact; legit preserved", () => {
    for (const t of ["actor @ id: victim", "actor @victim",
      "actor -> id: victim", "actor -> victim", "actor => id: victim",
      "actor => victim", "actor (id): victim", "actor (id) victim",
      "actor [id]: victim", "actor {id}: victim", "actor \\ id: victim",
      "actor\\id: victim", "actor#id: victim", "actor @ id: victim smith"]) {
      const out = stripIdentityFields({ v: t }).v;
      assert.ok(!out.includes("victim") && !out.includes("smith"),
        `${JSON.stringify(t)} -> ${out}`);
    }
    for (const t of ["owner-guide", "actor#id general", "actor#id: general",
      "actor @ id: general"]) {
      assert.equal(stripIdentityFields({ v: t }).v, t, `legit ${t}`);
    }
  });
  it("glued roots strip; banknote legit", () => {
    const keys = ["incometax", "incomeTax", "asthma", "asthmastatus",
      "cancer", "cancerstatus", "depression", "depressionstatus",
      "schizophrenia", "schizophreniaStatus", "autism", "autismstatus",
      "chroniclung", "chroniclungdisease", "chronicLungDisease"];
    const payload = { text: "hi" };
    for (const k of keys) payload[k] = "VICTIMVAL";
    assert.deepEqual(Object.keys(stripIdentityFields(payload)), ["text"]);
    for (const k of keys) assert.equal(isIdentityFieldKey(k), true, k);
    for (const k of ["banknote", "banknotes", "banking", "taxonomy", "title"]) {
      assert.equal(isIdentityFieldKey(k), false, `legit ${k}`);
      assert.equal(stripIdentityFields({ [k]: "Aurora" })[k], "Aurora", k);
    }
  });
});

describe("quarantine named entities + space colon parity", () => {
  it("&Tab;/&colon;/&excl;/space-colon hide every home; legit visible", () => {
    const tags = ["quarantine&colon;x", "quarantine&Tab;:x",
      "&Tab;quarantine:x", "&excl;quarantine:x", "quarantine&excl;:x",
      "quarantine : x", "quarantine :x", "quarantine&colon; x",
      "quarantine&amp;colon;x", "quarantine\t: x"];
    const cases = [];
    tags.forEach((tag, j) => {
      assert.equal(isQuarantined({ tags: [tag] }), true, tag);
      cases.push([`s-q${j}`, { data: small(PUB, `"tags":[${JSON.stringify(tag)}]`) }]);
      cases.push([`b-q${j}`, { data: big(PUB, `"tags":[${JSON.stringify(tag)}]`) }]);
      cases.push([`t-q${j}`, { data: small(PUB, `"x":1`), tags_json: JSON.stringify([tag]) }]);
      cases.push([`p-q${j}`, { type: "text", content_type: "text", content: `zephyr\ntags: [${tag}]` }]);
    });
    cases.push(["ok", { data: small(PUB, `"tags":["quality:x","&Tab;quality:x"]`) }]);
    assert.equal(isQuarantined({ tags: ["quality:x"] }), false);
    const db = mkDb(cases);
    assert.deepEqual(searchIds(db, null), ["ok"]);
    assert.equal(searchIds(db, "victim").length, cases.length);
    db.close();
  });
});

describe("segment vocab camelCase + legit words", () => {
  const legitSrc = ["systemFeed", "githubApi", "feedSystem", "apiFeed",
    "modelSolver", "githubAPI", "APIFeed", "api2", "rss", "http", "web",
    "news-feed", "openai", "wikipedia", "pubmed", "semantic-scholar"];
  const legitMach = ["gpu", "cpu", "wasm", "node", "python",
    "systemFeed", "githubApi"];
  const hiddenVals = ["bananaSystem", "victimFeed", "apiary", "systematic",
    "codeEngine"];
  it("legit visible neutral small+big; camel bypass hides", () => {
    const cases = [];
    for (const v of legitSrc) {
      cases.push([`ok-src-${v}`, { data: small(NEUT, `"source":${JSON.stringify(v)}`) }]);
      cases.push([`ok-srcb-${v}`, { data: big(NEUT, `"source":${JSON.stringify(v)}`) }]);
    }
    for (const v of legitMach) {
      cases.push([`ok-mach-${v}`, { data: small(NEUT, `"machine":${JSON.stringify(v)}`) }]);
      cases.push([`ok-machb-${v}`, { data: big(NEUT, `"machine":${JSON.stringify(v)}`) }]);
    }
    for (const v of hiddenVals) {
      cases.push([`src-${v}`, { data: small(NEUT, `"source":${JSON.stringify(v)}`) }]);
      cases.push([`mach-${v}`, { data: small(NEUT, `"machine":${JSON.stringify(v)}`) }]);
    }
    for (let at = 0; at < cases.length; at += 80) {
      const chunk = cases.slice(at, at + 80);
      const db = mkDb(chunk);
      assert.deepEqual(searchIds(db, null),
        chunk.map(([id]) => id).filter((id) => id.startsWith("ok")).sort());
      assert.equal(searchIds(db, "victim").length, chunk.length);
      db.close();
    }
    assert.equal(hidden(small(NEUT, `"x":1`), null, { source: "githubApi" }), false);
    assert.equal(hidden(small(NEUT, `"x":1`), null, { machine_kind: "gpu" }), false);
    assert.equal(hidden(small(NEUT, `"x":1`), null, { source: "bananaSystem" }), true);
  });
});

describe("channel a:a vs legit compounds oracle", () => {
  const bad = ["a:a", "a:b", "x:aa", "victim:aa"];
  const legit = ["dev-team", "help-desk", "general-chat", "chat-room",
    "general:chat", "dm:aa"];
  it("a:a redacts whole; legit compounds preserved", () => {
    for (const c of bad) assert.equal(redactChannelName(c), "[redacted]", c);
    for (const c of legit) assert.equal(redactChannelName(c), c, c);
  });
  it("oracle uniform search/stats/recent/export; legit counts", async () => {
    const db = new Database(":memory:");
    const now = Math.floor(Date.now() / 1000);
    db.exec(`CREATE TABLE event_timeline_log (id INTEGER, channel TEXT, world_id TEXT,
        actor_kind TEXT, actor_id TEXT, payload_json TEXT, created_at INTEGER);
      CREATE TABLE dtus (id TEXT, type TEXT, title TEXT, data TEXT, body_json TEXT,
        content TEXT, creator_id TEXT, tier TEXT, created_at TEXT);
      CREATE TABLE worlds (id TEXT, status TEXT, visibility TEXT, owner_id TEXT);
      CREATE TABLE ugc_worlds (world_id TEXT, status TEXT, visibility TEXT, author_user_id TEXT);`);
    const ins = db.prepare("INSERT INTO event_timeline_log VALUES (?,?,?,?,?,?,?)");
    [...bad, ...legit].forEach((c, i) =>
      ins.run(i + 1, c, null, "user", "victim", JSON.stringify({ text: "hello" }), now));
    const h = new Map();
    registerEventTimelineMacros((d, a, fn) => h.set(a, fn), { listRecent, stats });
    const authed = { db, actor: { userId: "attacker" } };
    const st = await h.get("stats")(authed, {});
    assert.ok(!JSON.stringify(st).includes("victim"), JSON.stringify(st.channels));
    for (const c of legit) {
      assert.equal((await h.get("search")(authed,
        { query: "hello", channels: [c] })).count, 1, `search ${c}`);
      assert.equal((await h.get("stats")(authed,
        { channels: [c] })).total, 1, `stats ${c}`);
      assert.equal((await h.get("recent")(authed,
        { channels: [c] })).count, 1, `recent ${c}`);
      assert.equal((await h.get("exportEvents")(authed,
        { format: "json", channels: [c] })).count, 1, `export ${c}`);
    }
    for (const c of bad) {
      assert.equal((await h.get("search")(authed,
        { query: "hello", channels: [c] })).count, 0, `search ${c}`);
      assert.equal((await h.get("stats")(authed,
        { channels: [c] })).total, 0, `stats ${c}`);
      assert.equal((await h.get("recent")(authed,
        { channels: [c] })).count, 0, `recent ${c}`);
      assert.equal((await h.get("exportEvents")(authed,
        { format: "json", channels: [c] })).count, 0, `export ${c}`);
    }
    db.close();
  });
});
