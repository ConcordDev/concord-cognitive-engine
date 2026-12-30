// MCP re-audit 17 fix pins: name tail 5/6-word + surname
// behind legit word + legit handle surname, channel
// guest/u/private text + slash/underscore/longer tail +
// user/member-general-chat strip=redact, pipe unicode
// arrows/spaced glued/empty segment + doubled dot/arrow +
// essay arrow visible, TD DOCTYPE/ENTITY/div/empty td,
// signed subkeys source/machine spaced/decimal/paren pipe
// parity + legit signed visible, malformed oversize
// metadata/meta/body parity + tags numeric/bool parity,
// quarantine bracket/quote reason + quarantine-zone legit,
// roots sexualhealthhistories + vocab Ruby/Php/Kotlin/
// Swift/ScriptNode appleWatch/healthKit/sports/musicFeed +
// legit root compound-of-compounds, CPU legit oversize
// fairness + deterministic truncated.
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
      body_json: r.body_json ?? null,
      metadata_json: r.metadata_json ?? null, meta_json: r.meta_json ?? null,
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
function expectVisible(cases, visibleIds, chunkSize = 40) {
  for (let at = 0; at < cases.length; at += chunkSize) {
    const chunk = cases.slice(at, at + chunkSize);
    const db = mkDb(chunk);
    assert.deepEqual(searchIds(db, null),
      chunk.map(([id]) => id).filter((id) => visibleIds.has(id)).sort());
    assert.equal(searchIds(db, "victim").length, chunk.length);
    db.close();
  }
}
const strip = (t) => stripIdentityFields({ v: t }).v;

describe("name tail 5/6-word, surname behind legit, legit handle", () => {
  it("every head redacts the whole 5/6-word name", () => {
    const heads = ["byline: @", "by @", "written by @", "@",
      "byline: ", "by ", "owner: ", "actor @ ", "actor;id: ",
      "chat:", "dm:", "actor -> ", "written by ", "owner "];
    for (const head of heads) {
      for (const tail of ["smith jones brown lee",
        "smith jones brown lee kim"]) {
        const out = strip(`${head}victim ${tail}`);
        for (const w of ["victim", ...tail.split(" ")]) {
          assert.ok(!out.includes(w), `${head}victim ${tail} -> ${out}`);
        }
      }
    }
  });
  it("surname behind legit word(s) redacts, legit words survive", () => {
    for (const t of [
      "@victim today smith", "@victim today smith jones",
      "@victim general smith", "@victim today announced smith",
      "@victim smith today jones", "by @victim today smith jones brown",
      "byline: @victim today smith", "owner victim today smith",
      "@general today smith", "@general today smith jones",
    ]) {
      const out = strip(t);
      for (const w of ["victim", "smith", "jones", "brown"]) {
        assert.ok(!out.includes(w), `${t} -> ${out}`);
      }
      if (t.includes("today")) assert.ok(out.includes("today"), `${t} -> ${out}`);
    }
    const announced = strip("@victim smith today announced");
    assert.ok(!announced.includes("smith"), announced);
    assert.ok(announced.includes("today announced"), announced);
  });
  it("legit handle + surname is a person; bare legit handle survives", () => {
    for (const t of [
      "@general smith", "@today smith jones brown lee",
      "@general smith jones brown lee kim", "@music smith",
      "by @general smith jones brown lee", "chat:general smith",
    ]) {
      const out = strip(t);
      for (const w of ["general", "today", "music", "smith", "jones",
        "brown", "lee", "kim"]) {
        assert.ok(!out.includes(w), `${t} -> ${out}`);
      }
    }
    for (const t of ["@general", "@general today",
      "@general today announced", "by @general today"]) {
      assert.equal(strip(t), t, t);
    }
  });
});

describe("channel guest/u/private, slash, underscore, longer tail", () => {
  const bad = ["guest-dev-team-x", "u-dev-team-x", "private-dev-team-x",
    "user-dev-team-x-y-z", "guest_dev_team_x", "u_dev_team_x",
    "private_dev_team_x", "user_dev_team_x", "user/dev/team/x",
    "guest/dev-team-x", "user/dev-team-x"];
  const legit = ["user-general-chat", "member-general-chat",
    "guest-general-chat", "u-general-chat", "private-general-chat",
    "user_general_chat", "member_general_chat", "user/general-chat",
    "member/general-chat", "dev-team-x", "general-chat-x"];
  it("redact = strip field = strip text shape; legit preserved", () => {
    for (const c of legit) {
      assert.equal(redactChannelName(c), c, c);
      assert.equal(stripIdentityFields({ channel: c }).channel, c, c);
      assert.equal(strip(c), c, `text ${c}`);
    }
    for (const c of bad) {
      assert.notEqual(redactChannelName(c), c, c);
      assert.equal(stripIdentityFields({ channel: c }).channel,
        "[redacted]", c);
      const text = strip(c);
      assert.ok(!text.includes("dev") && !text.includes("team"),
        `${c} text -> ${text}`);
      assert.equal(text, redactChannelName(c), `${c} text shape`);
    }
  });
  it("timeline oracle uniform for guest/u/private + legit compounds", async () => {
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
      ins.run(i + 1, c, null, "user", "victim",
        JSON.stringify({ text: "hello" }), now));
    const h = new Map();
    registerEventTimelineMacros((d, a, fn) => h.set(a, fn), { listRecent, stats });
    const authed = { db, actor: { userId: "attacker" } };
    const stChannels = (await h.get("stats")(authed, {}))
      .channels.map((r) => r.channel);
    for (const c of legit) assert.ok(stChannels.includes(c), `stats ${c}`);
    for (const c of bad) {
      assert.ok(!stChannels.includes(c), `stats leaks ${c}`);
      assert.equal((await h.get("search")(authed,
        { query: "hello", channels: [c] })).count, 0, `search ${c}`);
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

describe("pipe unicode arrows, spaced glued, empty, doubled, essay", () => {
  it("unicode arrows govern glued/spaced/doubled; legit + essay visible", () => {
    const arrows = ["→", "⇒", "⟶", "⟹", "➔", "➜", "↦", "↠", "⇾",
      "⇢", "➡", "➤", "⟵", "←", "⇐", "⮕", "🡒", "⇨"];
    const cases = [];
    const visible = new Set();
    arrows.forEach((a, j) => {
      cases.push([`a${j}`, prose(`zephyr\na|visibility${a}private`)]);
      cases.push([`as${j}`, prose(`zephyr\na|visibility ${a} private`)]);
      cases.push([`ag${j}`, prose(`zephyr\na|visibility${a} private`)]);
      cases.push([`ag2-${j}`, prose(`zephyr\na|visibility ${a}private`)]);
      cases.push([`ad${j}`, prose(`zephyr\nvisibility${a}${a}private`)]);
      cases.push([`al${j}`, prose(`zephyr\na|visibility${a}public`)]);
      visible.add(`al${j}`);
    });
    cases.push(["essay-arrow", prose("zephyr essay visibility→private discussed")]);
    cases.push(["essay-arrow-sp", prose("zephyr essay visibility → private discussed")]);
    cases.push(["essay-unicode", prose("zephyr essay visibility⟶private discussed")]);
    visible.add("essay-arrow"); visible.add("essay-arrow-sp");
    visible.add("essay-unicode");
    expectVisible(cases, visible);
  });
  it("empty pipe segments + doubled dot govern; legit visible", () => {
    const forms = ["a||visibility|private", "a| |visibility|private",
      "a||visibility||private", "a|||visibility|||private",
      "visibility..private", "visibility. .private",
      "visibility .. private", "a|visibility..private",
      "visibility→→private", "visibility→ →private"];
    const cases = forms.map((s, j) => [`f${j}`, prose("zephyr\n" + s)]);
    const visible = new Set();
    ["a||visibility|public", "visibility..public",
      "a | visibility | public"].forEach((s, j) => {
      cases.push([`fl${j}`, prose("zephyr\n" + s)]);
      visible.add(`fl${j}`);
    });
    expectVisible(cases, visible);
  });
});

describe("TD DOCTYPE/ENTITY/div/empty td", () => {
  it("trivia between/key/value governs; legit visible", () => {
    const betweens = ["<!DOCTYPE html>",
      "<!DOCTYPE html PUBLIC \"x\" \"y\">", "<!ENTITY x \"y\">",
      "<!ENTITY % x \"y\">", "<div></div>", "<div>x</div>",
      "<td></td>", "<td> </td>"];
    const cases = [];
    const visible = new Set();
    betweens.forEach((b, j) => {
      cases.push([`t${j}between`,
        prose(`zephyr\n<td>visibility</td>${b}<td>private</td>`)]);
      cases.push([`t${j}key`,
        prose(`zephyr\n<td>${b}visibility</td><td>private</td>`)]);
      cases.push([`t${j}val`,
        prose(`zephyr\n<td>visibility</td><td>${b}private</td>`)]);
      cases.push([`tl${j}`,
        prose(`zephyr\n<td>visibility</td>${b}<td>public</td>`)]);
      visible.add(`tl${j}`);
    });
    expectVisible(cases, visible);
  });
});

describe("signed subkeys source/machine + legit signed visible", () => {
  it("[+ 1]/[+1.0]/[(+1)] pipe parity; legit public/system/node visible", () => {
    const markers = [["visibility", "private", "public"],
      ["scope", "personal", "global"], ["status", "draft", "published"],
      ["privacy", "private", "public"], ["source", "user", "system"],
      ["machine", "code", "node"]];
    const subs = ["[+ 1]", "[+1.0]", "[(+1)]", "[ +1 ]", "[+.5]",
      "[+1e3]", "[(-1)]", "[+ 1.0]", "[( +1 )]"];
    const cases = [];
    const visible = new Set();
    for (const [m, v, leg] of markers) {
      for (const sub of subs) {
        cases.push([`${m}${sub}`, prose(`zephyr\n${m}${sub}=${v}`)]);
        cases.push([`pipe-${m}${sub}`, prose(`zephyr\na|${m}${sub}|${v}`)]);
        cases.push([`leg-${m}${sub}`, prose(`zephyr\n${m}${sub}=${leg}`)]);
        cases.push([`legpipe-${m}${sub}`,
          prose(`zephyr\na|${m}${sub}|${leg}`)]);
        visible.add(`leg-${m}${sub}`);
        visible.add(`legpipe-${m}${sub}`);
      }
    }
    expectVisible(cases, visible);
  });
});

describe("malformed oversize homes parity + tags numeric/bool legit", () => {
  it("metadata/meta/body/data malformed oversize fails closed like small", () => {
    const shapes = [
      ["trailing-comma", (p) => `{"a":"pad${p}",}`],
      ["unclosed", (p) => `{"a":"pad${p}"`],
      ["missing-comma", (p) => `{"a":"x" "pad":"${p}"}`],
      ["array-trailing", (p) => `["pad${p}",]`],
      ["valid", (p) => JSON.stringify({ a: "pad" + p })],
      ["plain", (p) => `quality:x ${p}`],
    ];
    const cases = [];
    const visible = new Set();
    for (const home of ["metadata_json", "meta_json", "body_json", "data"]) {
      for (const [name, make] of shapes) {
        cases.push([`${home}-${name}-small`,
          { data: PUB, [home]: make(pad(100)) }]);
        cases.push([`${home}-${name}-big`,
          { data: PUB, [home]: make(pad(300000)) }]);
        if (name === "valid" || name === "plain") {
          visible.add(`${home}-${name}-small`);
          visible.add(`${home}-${name}-big`);
        }
      }
    }
    expectVisible(cases, visible, 6);
  });
  it("numeric/bool tag elements fail-closed parity; null/legit visible", () => {
    const shapes = { num: [1, 2, "quality:x"], bool: [true, false, "quality:x"],
      nullv: [null, "quality:x"], numonly: [42], boolonly: [true],
      mixed: [1, true, null, "quality:x"] };
    const cases = [];
    const visible = new Set();
    for (const [name, tags] of Object.entries(shapes)) {
      cases.push([name + "-small", { data: PUB, tags_json: JSON.stringify(tags) }]);
      cases.push([name + "-big",
        { data: PUB, tags_json: JSON.stringify([...tags, "pad" + pad(300000)]) }]);
      cases.push([name + "-blob", {
        data: `{"scope":"global","visibility":"public","tags":${JSON.stringify(tags)},"human":{"summary":"zephyr"}}`,
      }]);
      if (name === "nullv") {
        visible.add(name + "-small"); visible.add(name + "-big");
        visible.add(name + "-blob");
      }
    }
    // Object element stays fail-closed parity small/big/blob.
    cases.push(["obj-small", { data: PUB, tags_json: JSON.stringify([{ a: 1 }]) }]);
    cases.push(["obj-big",
      { data: PUB, tags_json: JSON.stringify([{ a: 1 }, "pad" + pad(300000)]) }]);
    expectVisible(cases, visible, 6);
    const db = mkDb(cases);
    const kinds = getKindFacets(db, null).map((f) => f.kind);
    assert.ok(kinds.includes("kind-nullv-big"), `facets ${kinds}`);
    assert.ok(!kinds.includes("kind-num-big"), `facets ${kinds}`);
    assert.ok(!kinds.includes("kind-obj-big"), `facets ${kinds}`);
    db.close();
  });
});

describe("quarantine bracket/quote reason, quarantine-zone legit", () => {
  it("bracket/quote reason hides any home/size; zone visible", () => {
    const bad = ["quarantine[reason]", "quarantine(reason)",
      "quarantine{reason}", "quarantine<reason>",
      "quarantine\"reason\"", "quarantine'reason'",
      "quarantine`reason`", "quarantine:reason"];
    const legit = ["quarantine-zone", "quarantine-zone-x",
      "quarantinezone", "quarantined", "quarantine"];
    const cases = [];
    const visible = new Set();
    for (const tag of bad) {
      assert.equal(isQuarantined({ tags: [tag] }), true, tag);
      cases.push(["q-" + tag, { data: PUB, tags_json: JSON.stringify([tag]) }]);
      cases.push(["qbig-" + tag,
        { data: PUB, tags_json: JSON.stringify(["pad" + pad(300000), tag]) }]);
      cases.push(["qblob-" + tag, {
        data: `{"scope":"global","visibility":"public","tags":${JSON.stringify([tag])},"human":{"summary":"zephyr"}}`,
      }]);
    }
    for (const tag of legit) {
      assert.equal(isQuarantined({ tags: [tag] }), false, tag);
      cases.push(["ok-" + tag, { data: PUB, tags_json: JSON.stringify([tag]) }]);
      cases.push(["okbig-" + tag,
        { data: PUB, tags_json: JSON.stringify(["pad" + pad(300000), tag]) }]);
      cases.push(["okblob-" + tag, {
        data: `{"scope":"global","visibility":"public","tags":${JSON.stringify([tag])},"human":{"summary":"zephyr"}}`,
      }]);
      visible.add("ok-" + tag); visible.add("okbig-" + tag);
      visible.add("okblob-" + tag);
    }
    expectVisible(cases, visible, 6);
  });
});

describe("roots + vocab + legit compound-of-compounds", () => {
  it("sexualhealthhistories strips; legit compounds preserved", () => {
    for (const k of ["sexualhealthhistories", "sexualHealthHistories",
      "sexualhealthhistory"]) {
      assert.equal(isIdentityFieldKey(k), true, k);
      assert.equal(stripIdentityFields({ [k]: "VICTIMVAL" })[k], undefined, k);
    }
    for (const k of ["mentalhealthcalculatorguide",
      "mentalHealthCalculatorGuide", "salaryawarenessguide",
      "mentalhealthawarenessguide", "bloodbankguide",
      "salarycalculatorguide", "calculatorguideawareness",
      "mentalhealthguidecalculator", "awarenessguidecalculator"]) {
      assert.equal(isIdentityFieldKey(k), false, `legit ${k}`);
      assert.equal(stripIdentityFields({ [k]: "Aurora" })[k], "Aurora", k);
    }
  });
  it("Ruby/Php/Kotlin/Swift/ScriptNode + appleWatch/healthKit/sports/musicFeed legit", () => {
    const mach = ["RubyNode", "PhpNode", "KotlinNode", "SwiftNode",
      "ScriptNode", "RubyRuntime", "PhpRuntime", "KotlinRuntime",
      "SwiftRuntime", "ruby", "php", "kotlin", "swift", "NodeRuby",
      "RubyEngine", "SwiftEngine"];
    const src = ["appleWatch", "healthKit", "sportsFeed", "musicFeed",
      "appleWatchFeed", "healthKitFeed", "sports", "music",
      "applewatch", "healthkit", "watchFeed", "appleMusic",
      "appleSports", "googleFit", "stravaFeed"];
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
    for (const v of ["userRuby", "codeSwift", "victimWatch",
      "appleUser", "healthUser", "privateMusic", "scriptUser", "rubyUser"]) {
      cases.push([`src-${v}`, { data: NEUT(`"source":${JSON.stringify(v)}`) }]);
      cases.push([`mach-${v}`, { data: NEUT(`"machine":${JSON.stringify(v)}`) }]);
    }
    expectVisible(cases, visible);
  });
});

describe("CPU legit oversize fairness + deterministic truncated", () => {
  it("legit oversize dense row served amid flood, counts deterministic", () => {
    const flood = () => prose(
      "zephyr\n" + ("<!--" + pad(500) + "-->\n").repeat(2000));
    const legitBig = {
      data: JSON.stringify({ scope: "global", visibility: "public",
        human: { summary: "zephyr" },
        items: Array.from({ length: 60000 }, (_, i) => i) }),
    };
    const counts = [];
    for (const order of ["fwd", "rev"]) {
      let cases = Array.from({ length: 24 }, (_, i) => ["r" + i, {
        ...flood(),
        created_at: `2026-01-01T00:${String(i).padStart(2, "0")}:00`,
      }]);
      if (order === "rev") cases.reverse();
      cases.push(["legit", { ...legitBig, created_at: "2026-01-01T02:00:00" }]);
      const db = mkDb(cases);
      for (let run = 0; run < 3; run++) {
        const t0 = Date.now();
        const s = searchDtus(db, "zephyr", { requesterId: null, limit: 100 });
        assert.ok(Date.now() - t0 < 8000, `search ${Date.now() - t0}ms`);
        assert.ok(s.results.some((r) => r.id === "legit"),
          `${order} run${run} legit oversize served`);
        assert.equal(s.truncated, true, `${order} run${run} truncated`);
        counts.push(s.results.length);
      }
      const none = searchDtus(db, "nonexistentzz",
        { requesterId: null, limit: 100 });
      assert.equal(none.truncated, true, "nonexistent oracle");
      assert.equal(none.results.length, 0);
      const e = gatherSourcesForQuery(db,
        { query: "zephyr", userId: null, limit: 8 });
      assert.ok(e.some((r) => r.id === "legit"), "expert legit oversize");
      assert.equal(e.truncated, true, "expert truncated");
      db.close();
    }
    assert.ok(counts.every((n) => n === counts[0]),
      `served counts deterministic: ${counts}`);
  });
});
