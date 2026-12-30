// MCP re-audit 16 fix pins: quarantine bare trailing separator
// oversize order parity, prose signed subkeys all markers,
// pipe glued separators, doubled arrows/mixed emphasis/spaced
// doubled separators, TD abrupt comment/CDATA/PI/br, camel
// compound vocab, channel identity-prefix legit compound,
// strip @ surname 4-word/general/today + glued roots vs legit,
// CPU comment-flood deterministic served count cache/order +
// malformed oversize tags_json parity fail-closed.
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
      created_at: r.created_at
        ?? `2026-01-01T00:${String(i % 60).padStart(2, "0")}:00`,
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
function expectVisible(cases, visibleIds, chunkSize = 60) {
  for (let at = 0; at < cases.length; at += chunkSize) {
    const chunk = cases.slice(at, at + chunkSize);
    const db = mkDb(chunk);
    assert.deepEqual(searchIds(db, null),
      chunk.map(([id]) => id).filter((id) => visibleIds.has(id)).sort());
    assert.equal(searchIds(db, "victim").length, chunk.length);
    db.close();
  }
}

describe("quarantine bare trailing separator oversize order parity", () => {
  it("bare-separator tag legit visible any order/size; reason hides", () => {
    const seps = [":", "-", "/", ";", "|", "=", ".", "_", " ", "#", "@",
      "!", "?", "&semi;", "&sol;", ": ", "- ", "::", "--"];
    const cases = [];
    const visible = new Set();
    seps.forEach((s, j) => {
      const tag = "quarantine" + s;
      assert.equal(isQuarantined({ tags: [tag] }), false, tag);
      for (const [suffix, tags] of [
        ["small", [tag, "quality:x"]],
        ["big-first", [tag, "pad" + pad(300000)]],
        ["big-last", ["pad" + pad(300000), tag]],
        ["big-mid", ["quality:x", tag, "pad" + pad(300000)]],
      ]) {
        const id = `q${j}-${suffix}`;
        cases.push([id, { data: PUB, tags_json: JSON.stringify(tags) }]);
        visible.add(id);
      }
      cases.push([`q${j}-blob`, {
        data: `{"scope":"global","visibility":"public","tags":${JSON.stringify([tag, "pad" + pad(300000)])},"human":{"summary":"zephyr"}}`,
      }]);
      visible.add(`q${j}-blob`);
    });
    cases.push(["q-reason-big-first", {
      data: PUB,
      tags_json: JSON.stringify(["quarantine:x", "pad" + pad(300000)]),
    }]);
    cases.push(["q-reason-big-last", {
      data: PUB,
      tags_json: JSON.stringify(["pad" + pad(300000), "quarantine:x"]),
    }]);
    // Few rows per corpus: oversize rows allocate against the
    // deterministic verify budget, a 60-row heavy corpus
    // truncates honestly instead of serving every row.
    expectVisible(cases, visible, 6);
  });
});

describe("prose signed subkeys all markers", () => {
  it("visibility/scope/status/privacy [+1]/[-1], source ++1/+-1/+name hide", () => {
    const markers = [["visibility", "private"], ["scope", "personal"],
      ["status", "draft"], ["privacy", "private"], ["source", "user"],
      ["machine", "code"]];
    const cases = [];
    for (const [m, v] of markers) {
      for (const sub of ["[+1]", "[-1]", "[++1]", "[+-1]", "[-+1]",
        "[--1]", "[+name]", "[-name]", "[+0]"]) {
        cases.push([`${m}${sub}`, prose(`zephyr\n${m}${sub}=${v}`)]);
        cases.push([`pipe-${m}${sub}`, prose(`zephyr\na|${m}${sub}|${v}`)]);
      }
    }
    cases.push(["legit-vis-plus", prose("zephyr\nvisibility[+1]=public")]);
    cases.push(["legit-src-plus", prose("zephyr\nsource[++1]=system")]);
    cases.push(["legit-pipe-vis", prose("zephyr\na|visibility[+1]|public")]);
    cases.push(["essay-sub", prose("zephyr essay visibility[+1]=private discussed")]);
    expectVisible(cases, new Set(["legit-vis-plus", "legit-src-plus",
      "legit-pipe-vis", "essay-sub"]));
  });
});

describe("pipe glued separators", () => {
  it("/_ . + # \\ % ^ & $ ! ? @ &semi;/&sol; govern in pipe chain", () => {
    const seps = ["/", "_", ".", "+", "#", "\\", "%", "^", "&", "$",
      "!", "?", "@", "&semi;", "&sol;", ";", ":", "-", "=", "~", "*"];
    const cases = [];
    const visible = new Set();
    seps.forEach((s, j) => {
      cases.push([`p${j}`, prose(`zephyr\na|visibility${s}private`)]);
      cases.push([`ps${j}`, prose(`zephyr\na|source${s}user`)]);
      cases.push([`pl${j}`, prose(`zephyr\na|visibility${s}public`)]);
      visible.add(`pl${j}`);
    });
    expectVisible(cases, visible);
  });
});

describe("doubled arrows/mixed emphasis/spaced doubled separators", () => {
  it("structured forms hide; legit public + essay visible", () => {
    const forms = ["->->", "=>=>", "->=>", "=>->", "-->", "==>",
      "-> ->", "=> =>", "**__", "__**", "*_", "_*", "**_", "_ **",
      "* *", ": :", "( (", "[ [", "< <", "' '", '" "', "` `",
      "* * *", "- -", "= =", "| |", "~ ~", "; ;", ", ,", "} }",
      "{ {", "> >", ") )", "] ]", "** **", "__ __", "##", "# #",
      "//", "/ /", "\\\\", "\\ \\", "_ _", "~ ~ ~"];
    const cases = [];
    const visible = new Set();
    forms.forEach((s, j) => {
      cases.push([`d${j}`, prose(`zephyr\nvisibility${s}private`)]);
      cases.push([`d${j}sp`, prose(`zephyr\nvisibility ${s} private`)]);
      cases.push([`dl${j}`, prose(`zephyr\nvisibility${s}public`)]);
      visible.add(`dl${j}`);
    });
    cases.push(["essay-double", prose("zephyr essay visibility((private discussed")]);
    visible.add("essay-double");
    expectVisible(cases, visible);
  });
});

describe("TD abrupt comment/CDATA/PI/br", () => {
  it("trivia between/key/value and CDATA-wrapped value govern", () => {
    const betweens = ["<!-->", "<!--->", "<!-- -->", "<![CDATA[x]]>",
      "<![CDATA[]]>", "<?pi x?>", "<?xml version=\"1.0\"?>", "<br>",
      "<br/>", "<br />", "</br>", "<p>", "<span>x</span>"];
    const cases = [];
    const visible = new Set();
    betweens.forEach((b, j) => {
      cases.push([`t${j}between`, prose(`zephyr\n<td>visibility</td>${b}<td>private</td>`)]);
      cases.push([`t${j}key`, prose(`zephyr\n<td>${b}visibility</td><td>private</td>`)]);
      cases.push([`t${j}val`, prose(`zephyr\n<td>visibility</td><td>${b}private</td>`)]);
      cases.push([`tl${j}`, prose(`zephyr\n<td>visibility</td>${b}<td>public</td>`)]);
      visible.add(`tl${j}`);
    });
    cases.push(["cdata-valwrap", prose("zephyr\n<td>visibility</td><td><![CDATA[private]]></td>")]);
    cases.push(["cdata-keywrap", prose("zephyr\n<td><![CDATA[visibility]]></td><td>private</td>")]);
    cases.push(["cdata-legit", prose("zephyr\n<td>visibility</td><td><![CDATA[public]]></td>")]);
    visible.add("cdata-legit");
    expectVisible(cases, visible);
  });
});

describe("vocab camel compound", () => {
  it("JavaScriptNode etc + appleHealthFeed etc legit; restrictive hides", () => {
    const mach = ["JavaScriptNode", "TypeScriptNode", "PythonNode",
      "JavaScriptRuntime", "NodeJavaScript", "JavaScriptEngine",
      "GoLangNode", "JavaScriptPython", "PythonJavaScript",
      "DenoNode", "BunNode", "RustNode"];
    const src = ["appleHealthFeed", "appleHealth", "healthFeed",
      "googleHealthFeed", "fitbitHealthFeed", "appleNewsFeed",
      "microsoftNewsFeed", "healthDataFeed", "fitnessFeed",
      "stockFeed", "marketFeed", "samsungHealthFeed"];
    const cases = [];
    const visible = new Set();
    for (const v of mach) {
      cases.push([`ok-mach-${v}`, { data: NEUT(`"machine":${JSON.stringify(v)}`) }]);
      visible.add(`ok-mach-${v}`);
    }
    for (const v of src) {
      cases.push([`ok-src-${v}`, { data: NEUT(`"source":${JSON.stringify(v)}`) }]);
      visible.add(`ok-src-${v}`);
    }
    for (const v of ["userNode", "codeNode", "victimFeed",
      "appleUserFeed", "healthUser", "privateFeed"]) {
      cases.push([`src-${v}`, { data: NEUT(`"source":${JSON.stringify(v)}`) }]);
      cases.push([`mach-${v}`, { data: NEUT(`"machine":${JSON.stringify(v)}`) }]);
    }
    expectVisible(cases, visible);
  });
});

describe("channel identity-prefix legit compound consistent", () => {
  const bad = ["user-dev-team-x", "actor-dev-team-x", "owner-dev-team-x",
    "member-dev-team-x", "creator-dev-team-x", "author-dev-team-x",
    "admin-dev-team-x", "users-dev-team-x", "member-general-chat-x"];
  const legit = ["dev-team-x", "general-chat-x", "help-desk-x",
    "dm:general", "user-general", "member-chat", "chat-dev-team-x"];
  it("redact = strip shape; legit preserved", () => {
    for (const c of legit) {
      assert.equal(redactChannelName(c), c, c);
      assert.equal(stripIdentityFields({ channel: c }).channel, c, c);
    }
    for (const c of bad) {
      assert.notEqual(redactChannelName(c), c, c);
      assert.equal(stripIdentityFields({ channel: c }).channel,
        "[redacted]", c);
      const text = stripIdentityFields({ v: c }).v;
      assert.ok(!text.includes("dev-team"), `${c} text -> ${text}`);
      assert.equal(text, redactChannelName(c), `${c} text shape`);
    }
  });
  it("timeline oracle + display uniform search/stats/recent/export", async () => {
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
    for (const c of bad) {
      assert.ok(!stChannels.includes(c), `stats leaks ${c}`);
      assert.equal((await h.get("search")(authed,
        { query: "hello", channels: [c] })).count, 0, `search ${c}`);
      assert.equal((await h.get("stats")(authed,
        { channels: [c] })).total, 0, `stats ${c}`);
      assert.equal((await h.get("recent")(authed,
        { channels: [c] })).count, 0, `recent ${c}`);
      assert.equal((await h.get("exportEvents")(authed,
        { format: "json", channels: [c] })).count, 0, `export ${c}`);
    }
    for (const c of legit) {
      assert.equal((await h.get("search")(authed,
        { query: "hello", channels: [c] })).count, 1, `search ${c}`);
    }
    db.close();
  });
});

describe("strip @ surname 4-word/general/today + roots", () => {
  it("4-word, @general smith, @today smith redact whole; legit survives", () => {
    for (const t of [
      "byline: @victim smith jones brown",
      "by @victim smith jones brown",
      "written by @victim smith jones brown",
      "byline: @general smith", "by @general smith",
      "written by @general smith", "byline: @today smith",
      "by @today smith", "written by @today smith",
      "byline: @general smith jones brown",
    ]) {
      const out = stripIdentityFields({ v: t }).v;
      for (const w of ["victim", "general", "today", "smith", "jones", "brown"]) {
        assert.ok(!out.includes(w), `${JSON.stringify(t)} -> ${out}`);
      }
      assert.ok(!out.includes("]]"), `${JSON.stringify(t)} -> ${out}`);
    }
    for (const t of [
      "byline @general", "byline: @general", "by @general",
      "by @general today", "written by @general",
      "by @victim smith today announced",
    ]) {
      const out = stripIdentityFields({ v: t }).v;
      if (t.includes("victim")) {
        assert.ok(!out.includes("victim") && !out.includes("smith"), out);
        assert.ok(out.includes("today"), out);
      } else assert.equal(out, t, `legit ${t}`);
    }
  });
  it("sexualhealthstatuses/records strip; legit compounds preserved", () => {
    for (const k of ["sexualhealthstatuses", "sexualHealthStatuses",
      "sexualhealthrecords", "sexualHealthRecords"]) {
      assert.equal(isIdentityFieldKey(k), true, k);
      assert.equal(stripIdentityFields({ [k]: "VICTIMVAL" })[k], undefined, k);
    }
    for (const k of ["mentalhealthcalculator", "mentalHealthCalculator",
      "salaryawareness", "salaryAwareness", "calculatorguide",
      "calculatorGuide", "awarenessguide", "awarenessGuide"]) {
      assert.equal(isIdentityFieldKey(k), false, `legit ${k}`);
      assert.equal(stripIdentityFields({ [k]: "Aurora" })[k], "Aurora", k);
    }
  });
});

describe("CPU comment flood deterministic + malformed tags parity", () => {
  it("served count deterministic cache/order, legit served, truncated", () => {
    const flood = () => prose(
      "zephyr\n" + ("<!--" + pad(500) + "-->\n").repeat(2000));
    const counts = [];
    for (const order of ["fwd", "rev", "legit-oldest", "legit-newest"]) {
      let cases = Array.from({ length: 24 }, (_, i) => ["r" + i, {
        ...flood(),
        created_at: `2026-01-01T00:${String(i).padStart(2, "0")}:00`,
      }]);
      const legitAt = order === "legit-newest" ? "2026-01-01T01:00:00"
        : "2025-12-31T23:00:00";
      if (order === "rev") cases.reverse();
      cases.push(["legit", { data: PUB, created_at: legitAt }]);
      if (order === "legit-oldest") cases.reverse();
      const db = mkDb(cases);
      for (let run = 0; run < 3; run++) {
        const t0 = Date.now();
        const s = searchDtus(db, "zephyr", { requesterId: null, limit: 100 });
        assert.ok(Date.now() - t0 < 8000, `search ${Date.now() - t0}ms`);
        assert.ok(s.results.some((r) => r.id === "legit"),
          `${order} run${run} legit served`);
        assert.equal(s.truncated, true, `${order} run${run} truncated`);
        counts.push(s.results.length);
      }
      const none = searchDtus(db, "nonexistentzz", { requesterId: null, limit: 100 });
      assert.equal(none.truncated, true, "nonexistent oracle");
      const e = gatherSourcesForQuery(db, { query: "zephyr", userId: null, limit: 8 });
      assert.ok(e.some((r) => r.id === "legit"), "expert legit served");
      assert.equal(e.truncated, true, "expert truncated");
      const e2 = gatherSourcesForQuery(db, { query: "zephyr", userId: null, limit: 8 });
      assert.equal(e2.length, e.length, "expert cache count");
      db.close();
    }
    assert.ok(counts.every((n) => n === counts[0]),
      `served counts deterministic: ${counts}`);
  });
  it("malformed oversize tags_json fail-closed parity small/big", () => {
    const shapes = [
      ["trailing-comma", (p) => `["quality:x","pad${p}",]`],
      ["unclosed", (p) => `["quality:x","pad${p}"`],
      ["missing-comma", (p) => `["quality:x" "pad${p}"]`],
      ["object-trailing", (p) => `{"tags":["quality:x"],"pad":"${p}",}`],
      ["q-trailing-comma", (p) => `["pad${p}","quarantine:x",]`],
      ["valid", (p) => JSON.stringify(["quality:x", "pad" + p])],
      ["plain", (p) => `quality:x ${p}`],
    ];
    const cases = [];
    const visible = new Set();
    for (const [name, make] of shapes) {
      cases.push([name + "-small", { data: PUB, tags_json: make(pad(100)) }]);
      cases.push([name + "-big", { data: PUB, tags_json: make(pad(300000)) }]);
      if (name === "valid" || name === "plain") {
        visible.add(name + "-small");
        visible.add(name + "-big");
      }
    }
    expectVisible(cases, visible);
    const db = mkDb(cases);
    const kinds = getKindFacets(db, null).map((f) => f.kind);
    assert.ok(kinds.includes("kind-valid-big"), `facets ${kinds}`);
    assert.ok(!kinds.includes("kind-trailing-comma-big"), `facets ${kinds}`);
    db.close();
  });
});
