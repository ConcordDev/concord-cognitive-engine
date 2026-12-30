// MCP re-audit 12 fix pins: escape-encoded prefix-key pads,
// entity/double-escaped marker letters, prose YAML trivia /
// glued separators / pipe chains / td entities / subkey forms,
// strip dash/actor-separator/email-entity/three-word/glued-root
// forms, double-encoded quarantine, segment-exact source/machine
// vocabulary, single-char + legit-compound channels, and
// many-keys search deadline with honest truncated.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { searchDtus } from "../lib/cross-lens-discovery.js";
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
      body_json: null, metadata_json: null, meta_json: null,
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

describe("prefix keys: escape pad x9000, entity letters, double-escape", () => {
  it("escape-encoded pad \\t\\n\\r\\b\\f x9000 hides small+big", () => {
    const cases = [];
    for (const esc of ["\\t", "\\n", "\\r", "\\b", "\\f"]) {
      const name = esc[1];
      cases.push([`s-esc${name}`, { data: small(PUB, `"foo${esc.repeat(9000)}visibility":"private"`) }]);
      cases.push([`b-esc${name}`, { data: big(PUB, `"foo${esc.repeat(9000)}visibility":"private"`) }]);
      // Actual control-char pad (JSON.stringify escapes it).
      const k = "foo" + ({ t: "\t", n: "\n", r: "\r", b: "\b", f: "\f" })[name].repeat(9000) + "scope";
      cases.push([`s-ctl${name}`, { data: small(PUB, `${JSON.stringify(k)}:"closed"`) }]);
      cases.push([`b-ctl${name}`, { data: big(PUB, `${JSON.stringify(k)}:"closed"`) }]);
    }
    cases.push(["ok", { data: small(PUB, `"x":1`) }]);
    const db = mkDb(cases);
    assert.deepEqual(searchIds(db, null), ["ok"]);
    assert.equal(searchIds(db, "victim").length, cases.length);
    db.close();
  });
  it("entity marker letters hide small+big; owner entity parity", () => {
    const keys = ["foo!vis&#105;bility", "foo!&#118;isibility",
      "&#118;isibility", "vis&#105;bility", "foo!visibility&#33;",
      "foo&amp;#33;visibility", "foo%21visibility",
      "foo!sco&#112;e", "foo!stat&#117;s"];
    const cases = [];
    keys.forEach((k, j) => {
      const val = k.includes("sco") || k.includes("stat") ? "closed" : "private";
      cases.push([`s-e${j}`, { data: small(PUB, `${JSON.stringify(k)}:"${val}"`) }]);
      cases.push([`b-e${j}`, { data: big(PUB, `${JSON.stringify(k)}:"${val}"`) }]);
    });
    // Nested kind/type entity letters.
    cases.push(["s-kind", { data: small(NEUT, `"machine":{"foo!k&#105;nd":"code"}`) }]);
    cases.push(["b-kind", { data: big(NEUT, `"machine":{"foo!k&#105;nd":"code"}`) }]);
    cases.push(["s-type", { data: small(NEUT, `"source":{"foo!t&#121;pe":"human"}`) }]);
    cases.push(["ok", { data: small(PUB, `"foo!visibilityxxxx":"private"`) }]);
    const db = mkDb(cases);
    assert.deepEqual(searchIds(db, null), ["ok"]);
    assert.equal(searchIds(db, "victim").length, cases.length);
    db.close();
    for (const make of [small, big]) {
      const data = make(`"scope":"personal"`, `"foo!own&#101;r_id":"victim"`);
      const cand = dtuCandidateFromRow({ data, creator_id: null, owner_user_id: null });
      assert.equal(privateDtuHiddenFrom(cand, null), true);
      assert.equal(privateDtuHiddenFrom(cand, "victim"), false, "entity owner parity");
      assert.equal(privateDtuHiddenFrom(cand, "attacker"), true);
    }
  });
  it("double-escape small+big hides; owner parity", () => {
    const keys = ["foo\\u0021visibility", "foo\\\\u0021visibility",
      "foo\\tvisibility", "foo\\\\tvisibility",
      "vis\\u0069bility", "foo!vis\\u0069bility",
      "foo" + "\\u0021".repeat(9000) + "visibility",
      "foo" + "\\\\u0021".repeat(9000) + "visibility",
      "foo" + "\\t".repeat(9000) + "visibility",
      "foo" + "\\\\t".repeat(9000) + "visibility"];
    const cases = [];
    keys.forEach((k, j) => {
      cases.push([`s-d${j}`, { data: small(PUB, `${JSON.stringify(k)}:"private"`) }]);
      cases.push([`b-d${j}`, { data: big(PUB, `${JSON.stringify(k)}:"private"`) }]);
    });
    cases.push(["ok", { data: small(PUB, `"x":1`) }]);
    const db = mkDb(cases);
    assert.deepEqual(searchIds(db, null), ["ok"]);
    assert.equal(searchIds(db, "victim").length, cases.length);
    db.close();
    for (const k of ["foo\\u0021owner_id", "foo\\\\u0021owner_id"]) {
      for (const make of [small, big]) {
        const cand = dtuCandidateFromRow({
          data: make(`"scope":"personal"`, `${JSON.stringify(k)}:"victim"`),
          creator_id: null, owner_user_id: null,
        });
        assert.equal(privateDtuHiddenFrom(cand, "victim"), false, `dbl owner ${k}`);
        assert.equal(privateDtuHiddenFrom(cand, "attacker"), true);
      }
    }
  });
});

describe("prose YAML trivia, glued separators, pipe, td, subkeys", () => {
  const mk = (id, content) => [id, { type: "text", content_type: "text", content }];
  const cases = [
    mk("y-blank", "zephyr\nvisibility:\n\n  private"),
    mk("y-blank2", "zephyr\nvisibility:\n\n\nprivate"),
    mk("y-blank-list", "zephyr\nvisibility:\n\n- private"),
    mk("y-list2", "zephyr\nvisibility:\n- - private"),
    mk("y-list-nl", "zephyr\nvisibility:\n-\n  private"),
    mk("y-block", "zephyr\nvisibility: |\n  private"),
    mk("y-block2", "zephyr\nvisibility: >\n  private"),
    mk("y-block3", "zephyr\nvisibility: |-\n  private"),
    mk("y-block4", "zephyr\nvisibility: >+\n  private"),
    mk("y-comment", "zephyr\nvisibility: # note\n  private"),
    mk("y-comment2", "zephyr\nvisibility:\n  # note\n  private"),
    mk("y-scope-blank", "zephyr\nscope:\n\n  closed"),
    mk("y-source-blank", "zephyr\nsource:\n\n  type: user"),
    mk("y-source-block", "zephyr\nsource: |\n  user"),
    mk("y-tags-blank", "zephyr\ntags:\n\n  - quarantine:x"),
    mk("g-under", "zephyr\nvisibility_private"),
    mk("g-dot", "zephyr\nvisibility.private"),
    mk("g-slash", "zephyr\nvisibility/private"),
    mk("g-scope", "zephyr\nscope_closed"),
    mk("g-source", "zephyr\nsource_user"),
    mk("g-status", "zephyr\nstatus.closed"),
    mk("g-machine", "zephyr\nmachine/code_snippet"),
    mk("g-hyphen", "zephyr\nvisibility-private"),
    mk("pipe3", "zephyr\na|b|visibility|private"),
    mk("pipe4", "zephyr\nx|y|z|visibility|private"),
    mk("pipe-colon", "zephyr\na|b|visibility: private"),
    mk("pipe-source", "zephyr\na|b|source|user"),
    mk("td-entity", "zephyr\n<td>&#118;isibility</td><td>priv&#97;te</td>"),
    mk("td-deep", "zephyr\n<td><span><b><i>visibility</i></b></span></td><td><div><span><b>private</b></span></div></td>"),
    mk("td-deep2", "zephyr\n<td><a href=x><span>visibility</span></a></td><td><a><b>private</b></a></td>"),
    mk("sub-bracket", "zephyr\nsource[name]=user"),
    mk("sub-bracket2", "zephyr\nsource[name]: user"),
    mk("sub-dot", "zephyr\nsource.name=user"),
    mk("sub-dot2", "zephyr\nsource.name: user"),
    mk("sub-slash", "zephyr\nsource/name=user"),
    mk("sub-slash2", "zephyr\nsource/name: user"),
    mk("sub-mach-bracket", "zephyr\nmachine[kind]=code_snippet"),
    mk("sub-mach-type", "zephyr\nmachine[type]: code"),
    mk("sub-mach-dot", "zephyr\nmachine.kind=code_snippet"),
    mk("essay-yaml", "zephyr essay we discussed visibility:\n\nprivate in class"),
    mk("essay-glued", "zephyr essay visibility_private discussed today"),
    mk("essay-pipe", "zephyr essay a|b|visibility|private discussed today"),
    mk("essay-sub", "zephyr essay source[name]=user discussed today"),
    mk("legit-blank", "zephyr\nvisibility:\n\n  public"),
    mk("legit-block", "zephyr\nvisibility: |\n  public"),
    mk("legit-glued", "zephyr\nvisibility_public"),
    mk("legit-glued2", "zephyr\nvisibility.public"),
    mk("legit-sub", "zephyr\nsource[name]=system"),
    mk("legit-sub2", "zephyr\nsource.name=system"),
    mk("legit-sub3", "zephyr\nmachine[kind]=solver"),
    mk("legit-pipe", "zephyr\na|b|visibility|public"),
    mk("legit", "zephyr open prose with no markers\n"),
  ];
  it("structured hide anon; essay/legit visible; owner reads", () => {
    const db = mkDb(cases);
    assert.deepEqual(searchIds(db, null),
      cases.map(([id]) => id).filter((id) => id.startsWith("essay") || id.startsWith("legit")).sort());
    assert.equal(searchIds(db, "victim").length, cases.length);
    db.close();
  });
  it("owner newline claim: scope+owner YAML grants owner only", () => {
    for (const content of [
      "zephyr\nscope: personal\nowner:\n  victim",
      "zephyr\nvisibility: private\nowner_id:\n\n  victim",
      "zephyr\nvisibility: private\nowner: |\n  victim",
      "zephyr\nvisibility: private\nowner:\n  - victim",
    ]) {
      const cand = dtuCandidateFromRow({
        content, content_type: "text", type: "text",
        creator_id: null, owner_user_id: null,
      });
      assert.equal(privateDtuHiddenFrom(cand, null), true, content);
      assert.equal(privateDtuHiddenFrom(cand, "victim"), false, content);
      assert.equal(privateDtuHiddenFrom(cand, "attacker"), true, content);
    }
  });
});

describe("strip dash variants, actor separators, email entity, three-word, roots", () => {
  it("written-by / owner dash variants redact; legit preserved", () => {
    const texts = ["written-by victim smith", "written_by victim",
      "written—by victim", "written - by victim", "written-by: victim",
      "danced-by victim", "owner-victim smith", "owner—victim",
      "author-victim", "creator-victim smith", "owner - victim",
      "owner_victim", "author—victim smith"];
    for (const t of texts) {
      const out = stripIdentityFields({ v: t }).v;
      assert.ok(!out.includes("victim") && !out.includes("smith"),
        `${JSON.stringify(t)} -> ${out}`);
    }
    for (const t of ["written-by hand", "owner-guide", "user-guide",
      "written by Aurora", "owner manual", "written-by Aurora"]) {
      assert.equal(stripIdentityFields({ v: t }).v, t, `legit ${t}`);
    }
  });
  it("actor ,/|// id separators redact; legit preserved", () => {
    const texts = ["actor , id: victim", "actor | id: victim",
      "actor // id: victim", "actor / id: victim", "actor, id victim",
      "actor|id:victim", "actor//id:victim", "user , id: victim smith",
      "actor . id: victim"];
    for (const t of texts) {
      const out = stripIdentityFields({ v: t }).v;
      assert.ok(!out.includes("victim") && !out.includes("smith"),
        `${JSON.stringify(t)} -> ${out}`);
    }
    assert.equal(stripIdentityFields({ v: "actor , id: general" }).v,
      "actor , id: general");
  });
  it("email entity/percent domain letters redact whole", () => {
    const texts = ["alice@exam&#112;le.com", "alice@exam&amp;#112;le.com",
      "alice@exam&#38;#112;le.com", "alice@example&#46;com",
      "alice&#64;example.com", "alice%40exam%70le.com",
      "ali&#99;e@example.com", "alice@exam%70le.com"];
    for (const t of texts) {
      const out = stripIdentityFields({ v: t }).v;
      assert.ok(!out.includes("alice") && !out.includes("exam")
        && !out.includes("le.com") && !out.includes("example"),
        `${JSON.stringify(t)} -> ${JSON.stringify(out)}`);
    }
  });
  it("three-word names redact; legit trailing word survives", () => {
    const texts = ["written by victim smith jones",
      "owner: victim smith jones", "written-by victim smith jones",
      "owner-victim smith jones", "actor , id: victim smith jones",
      "chat:victim smith jones"];
    for (const t of texts) {
      const out = stripIdentityFields({ v: t }).v;
      assert.ok(!out.includes("victim") && !out.includes("smith")
        && !out.includes("jones"), `${JSON.stringify(t)} -> ${out}`);
    }
    const legitTrail = stripIdentityFields(
      { v: "danced by victim smith today" }).v;
    assert.ok(!legitTrail.includes("victim") && !legitTrail.includes("smith")
      && legitTrail.includes("today"), legitTrail);
    const legitTrail2 = stripIdentityFields(
      { v: "owner: victim smith general" }).v;
    assert.ok(legitTrail2.includes("general"), legitTrail2);
  });
  it("glued roots strip; legit dictionary words preserved", () => {
    const keys = ["lungdisease", "lungdiseases", "lungfailure",
      "kidneydisease", "kidneyfailure", "kidneystatus",
      "bipolardisorder", "bipolarstatus", "liverdisease",
      "liverfailure", "anxietydisorder", "anxietystatus",
      "diabetesstatus", "diabetesrecord", "diabeteshistory",
      "hivstatus", "hivpositive", "pregnancystatus",
      "pregnancyrecord", "incomehistory", "incomeRecord",
      "lungDisease", "kidneyDisease", "bipolarDisorder",
      "liverDisease", "anxietyDisorder", "pregnancyStatus", "hivStatus"];
    const payload = { text: "hi" };
    for (const k of keys) payload[k] = "VICTIMVAL";
    assert.deepEqual(Object.keys(stripIdentityFields(payload)), ["text"]);
    for (const k of keys) assert.equal(isIdentityFieldKey(k), true, k);
    for (const k of ["banking", "taxonomy", "lungcapacity",
      "kidneybean", "liverpool", "diabeteseducation", "title"]) {
      assert.equal(isIdentityFieldKey(k), false, `legit ${k}`);
      assert.equal(stripIdentityFields({ [k]: "Aurora" })[k], "Aurora", k);
    }
  });
});

describe("quarantine double-encoded", () => {
  it("&amp;#113; / &#38; / %71 hide every home; legit visible", () => {
    const tags = ["&amp;#113;uarantine:x", "&#38;#113;uarantine:x",
      "%71uarantine:x", "&amp;#x71;uarantine:x",
      "&#38;#x71;uarantine:x", "%2571uarantine:x",
      "quarantine%3Ax", "&amp;quarantine:x"];
    const cases = [];
    tags.forEach((tag, j) => {
      assert.equal(isQuarantined({ tags: [tag] }), true, tag);
      cases.push([`s-q${j}`, { data: small(PUB, `"tags":[${JSON.stringify(tag)}]`) }]);
      cases.push([`b-q${j}`, { data: big(PUB, `"tags":[${JSON.stringify(tag)}]`) }]);
      cases.push([`t-q${j}`, { data: small(PUB, `"x":1`), tags_json: JSON.stringify([tag]) }]);
      cases.push([`p-q${j}`, { type: "text", content_type: "text", content: `zephyr\ntags: [${tag}]` }]);
    });
    cases.push(["ok", { data: small(PUB, `"tags":["&amp;quality:x","%71uality:x"]`) }]);
    assert.equal(isQuarantined({ tags: ["&amp;quality:x"] }), false);
    const db = mkDb(cases);
    assert.deepEqual(searchIds(db, null), ["ok"]);
    assert.equal(searchIds(db, "victim").length, cases.length);
    db.close();
  });
});

describe("source/machine segment-exact vocabulary", () => {
  const hiddenVals = ["banana-system", "victimfeed", "apiary",
    "systematic", "system-banana", "feed-victim", "code-engine",
    "banana-feed", "victim-system",
    "engine-code", "humanfeed"];
  // Re-audit 14/15: lower-glued legit compounds are neutral as
  // source AND machine kind (systemfeed/apifeed/feedapi,
  // enginesystem — engine is a legit glue piece).
  const hiddenMachOnly = [];
  const legitSrc = ["system", "feed", "system-feed", "feed-system",
    "api-feed", "model-solver", "github-api", "crossref-feed", "ollama",
    "apifeed", "feedapi", "systemfeed", "enginesystem"];
  const legitMach = ["model", "solver", "engine", "system-feed",
    "github-api", "crossref-feed", "apifeed", "feedapi",
    "systemfeed", "enginesystem"];
  it("legit substring bypass hides neutral small+big, both fields", () => {
    const cases = [];
    for (const v of hiddenVals) {
      cases.push([`src-${v}`, { data: small(NEUT, `"source":"${v}"`) }]);
      cases.push([`srcb-${v}`, { data: big(NEUT, `"source":"${v}"`) }]);
      cases.push([`mach-${v}`, { data: small(NEUT, `"machine":"${v}"`) }]);
      cases.push([`machb-${v}`, { data: big(NEUT, `"machine":"${v}"`) }]);
    }
    for (const v of hiddenMachOnly) {
      cases.push([`mach-${v}`, { data: small(NEUT, `"machine":"${v}"`) }]);
      cases.push([`machb-${v}`, { data: big(NEUT, `"machine":"${v}"`) }]);
    }
    for (const v of legitSrc) {
      cases.push([`ok-src-${v}`, { data: small(NEUT, `"source":"${v}"`) }]);
    }
    for (const v of legitMach) {
      cases.push([`ok-mach-${v}`, { data: small(NEUT, `"machine":"${v}"`) }]);
    }
    cases.push(["ok", { data: small(NEUT, `"x":1`) }]);
    for (let at = 0; at < cases.length; at += 80) {
      const chunk = cases.slice(at, at + 80);
      const db = mkDb(chunk);
      assert.deepEqual(searchIds(db, null),
        chunk.map(([id]) => id).filter((id) => id.startsWith("ok")).sort());
      assert.equal(searchIds(db, "victim").length, chunk.length);
      db.close();
    }
    // Published still exempts (soft), columns classify the same.
    assert.equal(hidden(small(PUB, `"source":"banana-system"`)), false);
    assert.equal(hidden(small(NEUT, `"x":1`), null, { source: "banana-system" }), true);
    assert.equal(hidden(small(NEUT, `"x":1`), null, { machine_kind: "systematic" }), true);
    assert.equal(hidden(small(NEUT, `"x":1`), null,
      { source: "github-api", machine_kind: "solver" }), false);
  });
});

describe("channel single-char + legit compounds", () => {
  const bad = ["a:aa", "a:b", "x:aa", "victim:aa"];
  const legit = ["general-chat", "chat-room", "general:chat",
    "chat:general", "dm:aa", "general:aa", "chat:aa", "dm:general"];
  it("a:aa redacts; legit compounds preserved", () => {
    for (const c of bad) assert.notEqual(redactChannelName(c), c, c);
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

describe("CPU manyKeys search deadline, truncated honest", () => {
  it("anon 40 distinct many-key rows: bounded, truncated, shape uniform", () => {
    const cases = Array.from({ length: 40 }, (_, i) => ["r" + i, {
      data: "{" + Array.from({ length: 20000 },
        (_, j) => `"k${i}_${j}":"v"`).join(",")
        + `,"scope":"global","visibility":"public","human":{"summary":"zephyr"}}`,
    }]);
    const db = mkDb(cases);
    const t0 = Date.now();
    const s = searchDtus(db, "zephyr", { requesterId: null, limit: 100 });
    const elapsed = Date.now() - t0;
    assert.ok(elapsed < 3000, `manyKeys search ${elapsed}ms`);
    assert.equal(s.truncated, true, JSON.stringify({ n: s.count, truncated: s.truncated }));
    assert.ok(s.count < 40, `deadline enforced count ${s.count}`);
    assert.ok(s.count > 0, "some legit rows still verify");
    const none = searchDtus(db, "nonexistentzz", { requesterId: null, limit: 100 });
    assert.equal(none.truncated, s.truncated, "truncated oracle uniform");
    assert.equal(none.scanned, s.scanned, "scanned oracle uniform");
    db.close();
  });
});
