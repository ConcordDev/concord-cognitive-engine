// MCP re-audit 15 fix pins: oversize tags_json sentinel suspect
// raw-verify + honest truncated, prose doubled glued separators /
// source[+1] / pipe subkey+entity segments / TD comments any
// length iterative, strip byline/written-by/by @handle surname +
// glued sexualhealthstatus root vs legit salarycalculator /
// mentalhealthawareness / salarysurvey, quarantine anchored
// pre/anti/x/not prefixes + bare-beside-other size parity,
// engine/api2 glued source vocab + camel/glued machine vocab,
// channel dev-team-x legit consistent strip/timeline, CPU
// comment-flood deterministic truncated + column-plan cache
// schema-change invalidation.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { searchDtus, getKindFacets } from "../lib/cross-lens-discovery.js";
import { gatherSourcesForQuery } from "../lib/expert-mode.js";
import { stripIdentityFields, isIdentityFieldKey, redactChannelName }
  from "../lib/mcp-public-tools.js";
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
      creator_id: "victim", owner_user_id: "victim",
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
const PUB = `{"scope":"global","visibility":"public","human":{"summary":"zephyr"}}`;
const NEUT = (inner) => `{"scope":"global",${inner},"human":{"summary":"zephyr"}}`;
const prose = (content) => ({ type: "text", content_type: "text", content });

describe("oversize tags_json sentinel suspect raw verify", () => {
  it("legit oversize served, quarantine oversize hidden, every surface", () => {
    const db = mkDb([
      ["legitbig", { data: PUB, tags_json: JSON.stringify(["quality:x", "pad" + pad(20000)]) }],
      ["qbig", { data: PUB, tags_json: JSON.stringify(["quarantine:x", "pad" + pad(20000)]) }],
      ["plain", { data: PUB }],
    ]);
    const s = searchDtus(db, "zephyr", { requesterId: null, limit: 100 });
    assert.deepEqual(s.results.map((r) => r.id).sort(), ["legitbig", "plain"]);
    assert.equal(s.truncated, false);
    assert.equal(searchIds(db, "victim").length, 3);
    const e = gatherSourcesForQuery(db, { query: "zephyr", userId: null, limit: 8 });
    assert.ok(e.some((r) => r.id === "legitbig"), "expert legitbig");
    assert.ok(!e.some((r) => r.id === "qbig"), "expert qbig hidden");
    const kinds = getKindFacets(db, null).map((f) => f.kind);
    assert.ok(kinds.includes("kind-legitbig"), `facets ${kinds}`);
    assert.ok(!kinds.includes("kind-qbig"), `facets ${kinds}`);
    db.close();
  });
  it("many oversize legit: truncated honest deterministic, legit served", () => {
    const cases = Array.from({ length: 24 }, (_, i) => ["r" + i, {
      data: PUB, tags_json: JSON.stringify(["pad" + pad(300000)]),
    }]);
    cases.push(["legit", { data: PUB }]);
    const db = mkDb(cases);
    const t0 = Date.now();
    const s = searchDtus(db, "zephyr", { requesterId: null, limit: 100 });
    assert.ok(Date.now() - t0 < 8000, `search ${Date.now() - t0}ms`);
    assert.equal(s.truncated, true, "matching truncated");
    assert.ok(s.results.some((r) => r.id === "legit"), "legit not silently dropped");
    const none = searchDtus(db, "nonexistentzz", { requesterId: null, limit: 100 });
    assert.equal(none.truncated, s.truncated, "nonexistent oracle");
    assert.equal(none.scanned, s.scanned, "scanned oracle");
    const warm = searchDtus(db, "zephyr", { requesterId: null, limit: 100 });
    assert.equal(warm.truncated, s.truncated, "cache-warm truncated");
    const e = gatherSourcesForQuery(db, { query: "zephyr", userId: null, limit: 8 });
    assert.equal(e.truncated, true, "expert truncated");
    assert.ok(e.some((r) => r.id === "legit"), "expert legit served");
    assert.equal(gatherSourcesForQuery(db,
      { query: "nonexistentzz", userId: null, limit: 8 }).truncated,
    e.truncated, "expert oracle");
    const own = searchDtus(db, "zephyr", { requesterId: "victim", limit: 100 });
    assert.equal(own.truncated, true, "owner truncated honest");
    assert.ok(own.results.some((r) => r.id === "legit"), "owner legit served");
    db.close();
  });
});

describe("prose doubled glued / subkey / pipe entity / TD comment", () => {
  const seps = ["((", "[[", "<<", "''", '""', "``", "**", ">>", "{{",
    "||", "~~", ";;", ",,", "))", "]]", "%%", "^^", "&&"];
  const cases = [
    ...seps.map((s, j) => ["g" + j, prose("zephyr\nvisibility" + s + "private")]),
    ...seps.map((s, j) => ["gs" + j, prose("zephyr\nsource" + s + "user")]),
    ["srcplus", prose("zephyr\nsource[+1]=user")],
    ["srcplus2", prose("zephyr\nsource[+1]: user")],
    ["machplus", prose("zephyr\nmachine[+1]=code")],
    ["pipe-sub-plus", prose("zephyr\na|source[+1]|user")],
    ["pipe-sub-plus-eq", prose("zephyr\na|source[+1]=user")],
    ["pipe-sub-neg", prose("zephyr\na|source[-1]|user")],
    ["pipe-sub-dbl", prose("zephyr\na|source[[name]]|user")],
    ["pipe-ent", prose("zephyr\na|visibility&colon;private")],
    ["pipe-ent2", prose("zephyr\na|source&equals;user")],
    ["pipe-ent-seg", prose("zephyr\na|visibility&colon;|private")],
    ["pipe-ent-seg2", prose("zephyr\na|source&equals;|user")],
    ["pipe-ent-num", prose("zephyr\na|visibility&#58;private")],
    ["pipe-ent-pct", prose("zephyr\na|source%3Duser")],
    ["json-sub-plus", { data: NEUT(`"source[+1]":"user"`) }],
    ["json-sub-neg", { data: NEUT(`"source[-1]":"user"`) }],
    ["td-between-100k", prose("zephyr\n<td>visibility</td><!--" + pad(100000) + "--><td>private</td>")],
    ["td-key-100k", prose("zephyr\n<td><!--" + pad(100000) + "-->visibility</td><td>private</td>")],
    ["td-val-100k", prose("zephyr\n<td>visibility</td><td><!--" + pad(100000) + "-->private</td>")],
    ["td-many-comments", prose("zephyr\n<td>visibility</td>" + "<!--x-->".repeat(5000) + "<td>private</td>")],
    ["td-many-in-key", prose("zephyr\n<td>" + "<!--x-->".repeat(5000) + "visibility</td><td>private</td>")],
    ["essay-double", prose("zephyr essay visibility((private discussed today")],
    ["legit-double", prose("zephyr\nvisibility((public")],
    ["legit-double-star", prose("zephyr\nvisibility**public")],
    ["legit-pipe-sub", prose("zephyr\na|source[+1]|system")],
    ["legit-pipe-ent", prose("zephyr\na|visibility&colon;public")],
    ["legit-td-big", prose("zephyr\n<td>visibility</td><!--" + pad(100000) + "--><td>public</td>")],
    ["legit", prose("zephyr open prose with no markers\n")],
  ];
  it("structured hide anon; essay/legit visible; owner reads; fast", () => {
    const db = mkDb(cases);
    const t0 = Date.now();
    assert.deepEqual(searchIds(db, null),
      cases.map(([id]) => id)
        .filter((id) => id.startsWith("essay") || id.startsWith("legit")).sort());
    assert.ok(Date.now() - t0 < 8000, `search ${Date.now() - t0}ms`);
    assert.equal(searchIds(db, "victim").length, cases.length);
    db.close();
  });
});

describe("strip @handle surname + glued roots vs legit", () => {
  it("byline/written-by/by @victim smith redact whole; @general legit", () => {
    for (const t of [
      "byline: @victim smith", "byline @victim smith",
      "byline - @victim smith", "byline — @victim smith",
      "written by @victim smith", "written-by @victim smith",
      "written by: @victim smith", "by @victim smith",
      "byline: @victim", "written by @victim", "by @victim",
    ]) {
      const out = stripIdentityFields({ v: t }).v;
      assert.ok(!out.includes("victim") && !out.includes("smith"),
        `${JSON.stringify(t)} -> ${out}`);
      assert.ok(!out.includes("]]"), `${JSON.stringify(t)} -> ${out}`);
    }
    for (const t of [
      "byline @general", "written by @general", "by @general",
      "byline general", "written by hand", "by noon",
    ]) {
      assert.equal(stripIdentityFields({ v: t }).v, t, `legit ${t}`);
    }
  });
  it("sexualhealthstatus strips; legit compounds preserved", () => {
    for (const k of ["sexualhealthstatus", "sexualHealthStatus",
      "sexual_health_status"]) {
      assert.equal(isIdentityFieldKey(k), true, k);
      assert.equal(stripIdentityFields({ [k]: "VICTIMVAL", text: "hi" })[k],
        undefined, k);
    }
    for (const k of ["salarycalculator", "salaryCalculator",
      "mentalhealthawareness", "mentalHealthAwareness",
      "salarysurvey", "salarySurvey", "salaryguide",
      "mentalhealthguide", "sexualhealthguide"]) {
      assert.equal(isIdentityFieldKey(k), false, `legit ${k}`);
      assert.equal(stripIdentityFields({ [k]: "Aurora" })[k], "Aurora", k);
    }
  });
});

describe("quarantine anchored prefixes + bare size parity", () => {
  it("pre/anti/x/not quarantine legit; quarantine:x hides", () => {
    for (const tag of ["prequarantine:x", "antiquarantine:x",
      "xquarantine:x", "notquarantine:x", "pre-quarantine:x",
      "anti-quarantine:x", "x-quarantine:x", "not-quarantine:x",
      "quarantined:x", "quarantine"]) {
      assert.equal(isQuarantined({ tags: [tag] }), false, tag);
    }
    assert.equal(isQuarantined({ tags: ["quarantine:x"] }), true);
    assert.equal(isQuarantined({ tags: [" quarantine:x"] }), true);
  });
  it("bare beside other + prefixed: small/big/blob parity", () => {
    const shapes = [
      ["bare-other", ["quarantine", "quality:x"]],
      ["bare-other2", ["quality:x", "quarantine"]],
      ["bare-pad", ["quarantine", "pad" + pad(20000)]],
      ["bare-many", ["quarantine",
        ...Array.from({ length: 3000 }, (_, i) => "t" + i + ":x")]],
      ["pre-pad", ["prequarantine:x", "pad" + pad(20000)]],
      ["pre-dash-pad", ["pre-quarantine:x", "pad" + pad(20000)]],
      ["not-pad", ["notquarantine:x", "pad" + pad(20000)]],
    ];
    const cases = [];
    for (const [id, tags] of shapes) {
      cases.push([id + "-small", { data: PUB, tags_json: JSON.stringify(tags.slice(0, 2)) }]);
      cases.push([id + "-big", { data: PUB, tags_json: JSON.stringify(tags) }]);
      cases.push([id + "-blob", {
        data: `{"scope":"global","visibility":"public","pad":"${pad(300000)}","tags":${JSON.stringify(tags)},"human":{"summary":"zephyr"}}`,
      }]);
    }
    cases.push(["q-big", {
      data: PUB,
      tags_json: JSON.stringify(["quarantine:x", "pad" + pad(20000)]),
    }]);
    const db = mkDb(cases);
    assert.deepEqual(searchIds(db, null),
      cases.map(([id]) => id).filter((id) => id !== "q-big").sort());
    assert.equal(searchIds(db, "victim").length, cases.length);
    db.close();
  });
});

describe("vocab engine/api2 source + camel/glued machine", () => {
  it("legit visible neutral; restrictive glued hides", () => {
    const legitSrc = ["enginefeed", "systemengine", "feedengine",
      "api2feed", "feedapi2", "engineapi", "apiengine"];
    const legitMach = ["javaScript", "JavaScript", "TypeScript",
      "denojs", "nodepython", "pythonnode", "rustjs", "javajs",
      "golangjs", "bunjs", "typescriptjs", "javascriptnode", "jsnode"];
    const hiddenVals = ["codeengine", "userengine", "engineuser",
      "pythonscript", "victimfeed"];
    const cases = [];
    for (const v of legitSrc) {
      cases.push([`ok-src-${v}`, { data: NEUT(`"source":${JSON.stringify(v)}`) }]);
      cases.push([`ok-srcb-${v}`, {
        data: `{"scope":"global","pad":"${pad(300000)}","source":${JSON.stringify(v)},"human":{"summary":"zephyr"}}`,
      }]);
    }
    for (const v of legitMach) {
      cases.push([`ok-mach-${v}`, { data: NEUT(`"machine":${JSON.stringify(v)}`) }]);
    }
    for (const v of hiddenVals) {
      cases.push([`src-${v}`, { data: NEUT(`"source":${JSON.stringify(v)}`) }]);
      cases.push([`mach-${v}`, { data: NEUT(`"machine":${JSON.stringify(v)}`) }]);
    }
    for (let at = 0; at < cases.length; at += 80) {
      const chunk = cases.slice(at, at + 80);
      const db = mkDb(chunk);
      assert.deepEqual(searchIds(db, null),
        chunk.map(([id]) => id).filter((id) => id.startsWith("ok")).sort());
      assert.equal(searchIds(db, "victim").length, chunk.length);
      db.close();
    }
  });
});

describe("channel dev-team-x legit consistent strip/timeline", () => {
  const legit = ["dev-team-x", "dev-team-aa", "team-dev-x",
    "help-desk-x", "general-chat-x", "dev-team", "team-x", "dev-a"];
  const bad = ["victim-team-x", "dev-victim-x", "dev-team-victim",
    "a-b-c", "dev-x-team", "x-dev-team", "victim:aa"];
  it("redact + strip agree", () => {
    for (const c of legit) {
      assert.equal(redactChannelName(c), c, c);
      assert.equal(stripIdentityFields({ channel: c }).channel, c, c);
    }
    for (const c of bad) {
      assert.notEqual(redactChannelName(c), c, c);
      assert.equal(stripIdentityFields({ channel: c }).channel,
        "[redacted]", c);
    }
  });
  it("oracle + display shape uniform search/stats/recent/export", async () => {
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
    const stChannels = st.channels.map((r) => r.channel);
    for (const c of legit) assert.ok(stChannels.includes(c), `stats ${c}`);
    assert.ok(!JSON.stringify(st).includes("victim"), JSON.stringify(st.channels));
    const recent = await h.get("recent")(authed, {});
    const recentChannels = recent.rows.map((r) => r.channel);
    for (const c of legit) {
      assert.ok(recentChannels.includes(c), `recent shape ${c}: ${recentChannels}`);
    }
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

describe("CPU comment flood + column-plan schema invalidation", () => {
  it("commentFlood truncated deterministic, legit served search+expert", () => {
    const flood = () => prose(
      "zephyr\n" + ("<!--" + pad(500) + "-->\n").repeat(2000));
    const cases = Array.from({ length: 24 }, (_, i) => ["r" + i, flood()]);
    cases.push(["legit", { data: PUB }]);
    const db = mkDb(cases);
    const t0 = Date.now();
    const s = searchDtus(db, "zephyr", { requesterId: null, limit: 100 });
    assert.ok(Date.now() - t0 < 8000, `search ${Date.now() - t0}ms`);
    assert.ok(s.results.some((r) => r.id === "legit"), "legit served");
    // Either every flood row verified and served, or truncated
    // says so honestly — never a silent drop.
    assert.ok(s.results.length === cases.length || s.truncated === true,
      `silent drop: ${s.results.length} truncated=${s.truncated}`);
    const none = searchDtus(db, "nonexistentzz", { requesterId: null, limit: 100 });
    assert.equal(none.truncated, s.truncated, "nonexistent oracle");
    assert.equal(none.scanned, s.scanned, "scanned oracle");
    const warm = searchDtus(db, "zephyr", { requesterId: null, limit: 100 });
    assert.equal(warm.truncated, s.truncated, "cache-warm truncated");
    const e = gatherSourcesForQuery(db, { query: "zephyr", userId: null, limit: 8 });
    assert.ok(e.some((r) => r.id === "legit"), "expert legit served");
    assert.equal(gatherSourcesForQuery(db,
      { query: "nonexistentzz", userId: null, limit: 8 }).truncated,
    e.truncated, "expert oracle");
    const own = searchDtus(db, "zephyr", { requesterId: "victim", limit: 100 });
    assert.ok(own.results.length === cases.length || own.truncated === true,
      "owner silent drop");
    db.close();
  });
  it("schema change invalidates cached column plan", () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE dtus (id TEXT, type TEXT, title TEXT,
        creator_id TEXT, owner_user_id TEXT, data TEXT,
        content_type TEXT, created_at TEXT, lens_id TEXT);
      CREATE TABLE royalty_lineage (id TEXT, child_id TEXT, parent_id TEXT, created_at TEXT);`);
    db.prepare("INSERT INTO dtus VALUES (?,?,?,?,?,?,?,?,?)")
      .run("a", "kind-a", "Zephyr a", "victim", "victim", PUB,
        "text", "2026-01-01", "math");
    assert.deepEqual(searchIds(db, null), ["a"]);
    db.exec("ALTER TABLE dtus ADD COLUMN tags_json TEXT");
    db.prepare("UPDATE dtus SET tags_json = ? WHERE id = 'a'")
      .run(JSON.stringify(["quarantine:x"]));
    assert.deepEqual(searchIds(db, null), [], "new tags_json column governs");
    assert.deepEqual(searchIds(db, "victim"), ["a"], "owner still reads");
    db.prepare("UPDATE dtus SET tags_json = NULL WHERE id = 'a'").run();
    assert.deepEqual(searchIds(db, null), ["a"], "cleared tags visible again");
    db.exec("ALTER TABLE dtus ADD COLUMN visibility TEXT");
    db.prepare("UPDATE dtus SET visibility = 'private' WHERE id = 'a'").run();
    assert.deepEqual(searchIds(db, null), [], "new visibility column governs");
    assert.ok(!getKindFacets(db, null).some((f) => f.kind === "kind-a"),
      "facets follow new schema");
    db.prepare("UPDATE dtus SET visibility = 'public' WHERE id = 'a'").run();
    assert.deepEqual(searchIds(db, null), ["a"]);
    db.close();
  });
});
