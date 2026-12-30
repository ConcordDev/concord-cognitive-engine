// MCP re-audit 23 fix pins: CPU exponential ZWSP/paren name
// strip linear, surname heads inspector/actress/
// superintendent/archivist/curator/referee/umpire/stranger
// + bracket/quote/CJK wraps + invisibles U+2063/FE0F/2064/
// 206A, channel glued stems mod/public/info/etc + bullet/
// vertical/middle-dot/slash/fullwidth separators + roman
// numeral strip=redact, subkeys a1/roman/onepointfive/
// 00x1/1a parity, blank arrows «> and »\n>, legit sheriff
// sale/barista milk/father daughter/detective novel/judge
// ruling/nurse staffing/captain chair/pastor appreciation
// dinner/team-2026/room-101 sentence preserved.
//
// Explicit prose-punctuation decision: sentence punctuation
// (. : ; , ! ?) + space + a legit/capitalised prose word
// ends a channel reference and is preserved verbatim with
// the following prose (join user-123. today); punctuation
// glued to a surname/segment (user-123.smith, victim·smith)
// is a channel separator and governs. Hyphen-numeric weak
// containers (team-2026, room-101, team-iv) are prose in a
// bare sentence and a channel after join/open/enter/visit;
// as a whole value they strip in the exact redact shape.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { searchDtus } from "../lib/cross-lens-discovery.js";
import { stripIdentityFields, redactChannelName }
  from "../lib/mcp-public-tools.js";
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
const MARKERS = [["visibility", "private", "public"],
  ["scope", "personal", "global"], ["status", "draft", "published"],
  ["privacy", "private", "public"], ["source", "user", "system"],
  ["machine", "code", "node"]];

describe("CPU ZWSP/paren name strip linear", () => {
  it("long separator runs stay fast and redact whole", () => {
    const shapes = [
      "owner: " + "\u200b".repeat(4000),
      "owner: " + "(".repeat(4000) + "victim smith" + ")".repeat(4000),
      "owner: victim" + " \u200b".repeat(2000) + " smith",
      "@victim" + " (".repeat(2000) + " smith",
      "chat: victim" + "\u200b ".repeat(2000) + "smith",
      "user" + "-".repeat(4000) + "123",
      "join user" + "•".repeat(2000) + "123 today",
      "owner: " + "victim\u200b".repeat(500) + "smith",
      "by victim" + " |".repeat(2000) + " smith",
    ];
    const t0 = Date.now();
    const outs = shapes.map(strip);
    const ms = Date.now() - t0;
    assert.ok(ms < 2500, `strip ZWSP/paren ${ms}ms`);
    for (const out of outs) {
      assert.ok(!out.includes("victim") && !out.includes("smith")
        && !out.includes("123"), out.slice(0, 80));
    }
    assert.ok(outs[6].endsWith(" today"), outs[6]);
  });
});

describe("surname heads inspector..stranger, wraps, invisibles", () => {
  const heads = ["inspector", "actress", "superintendent",
    "archivist", "curator", "referee", "umpire", "stranger"];
  it("every new head x separator redacts victim + surname", () => {
    for (const h of heads) {
      for (const t of [`${h}: victim smith`, `${h} victim smith`,
        `${h} - victim smith`, `${h} | victim smith`,
        `${h}：victim smith`, `${h}2: victim smith`,
        `${h}: (victim smith)`, `${h}: [victim smith]`,
        `${h}: "victim smith"`, `${h}: «victim smith»`,
        `${h}: 【victim smith】`, `[${h}: victim smith]`,
        `(${h}: victim smith)`, `[${h}] victim smith`,
        `${h}: victim\u2063smith`, `${h}: victim\ufe0fsmith`]) {
        const out = strip(t);
        assert.ok(!out.includes("victim")
          && !/(^|\s)smith(\s|$)/.test(out), `${t} -> ${out}`);
      }
    }
  });
  it("bracket/quote/CJK wraps redact whole, legit wraps survive", () => {
    for (const t of ["\"victim smith\"", "'victim smith'",
      "«victim smith»", "【victim smith】", "［victim smith］",
      "（victim smith）", "｛victim smith｝", "〈victim smith〉",
      "《victim smith》", "〔victim smith〕", "〖victim smith〗",
      "owner: \"victim smith\"", "owner: «victim smith»",
      "owner: 【victim smith】", "[owner] victim smith",
      "owner: [[victim smith]]", "owner: ((victim smith))"]) {
      const out = strip(t);
      assert.ok(!out.includes("victim") && !out.includes("smith"),
        `${t} -> ${out}`);
    }
    for (const t of ["\"general chat\"", "«general»",
      "【general】", "(general) today", "inspector general today",
      "stranger danger today", "referee decision today"]) {
      assert.equal(strip(t), t, t);
    }
  });
  it("invisibles U+2063/FE0F/2064/206A split names whole", () => {
    for (const inv of ["\u2063", "\ufe0f", "\u2064", "\u206a",
      "\u2060", "\u200b", "\u00ad"]) {
      for (const t of [`owner: victim${inv}smith`,
        `owner: victim ${inv}smith`, `owner: victim${inv} smith`,
        `owner:${inv}victim smith`, `owner${inv}: victim smith`,
        `own${inv}er: victim smith`, `owner: vic${inv}tim smith`,
        `owner: victim sm${inv}ith`, `@victim${inv}smith`,
        `by victim${inv}smith`, `chat:victim${inv}smith`]) {
        const out = strip(t);
        for (const frag of ["victim", "smith", "tim", "ith"]) {
          assert.ok(!out.includes(frag),
            `${JSON.stringify(t)} -> ${JSON.stringify(out)} leaks ${frag}`);
        }
      }
    }
  });
});

describe("channel glued stems, separators, roman strip=redact", () => {
  const stems = ["mod", "public", "info", "admin", "support",
    "help", "announce", "announcements", "news", "lobby",
    "main", "official", "staff", "team", "room", "channel",
    "chan", "chat", "dm", "user", "general", "dev", "ops",
    "bot", "system", "private", "group", "club", "board",
    "live", "voice", "text", "random", "welcome", "rules",
    "meta", "test", "demo", "home", "global", "local"];
  const bad = [
    ...stems.map((s) => s + "123"),
    "mod-123", "public-123", "info-123", "mod•123", "mod‖123",
    "mod·123", "general·123", "user·123", "user·victim",
    "victim·smith", "mod/123", "user/victim", "victim/smith",
    "mod－123", "general－123", "user－victim", "victim－smith",
    "mod．123", "general．123", "user．victim", "victim．smith",
    "general|123", "mod|123", "victim|smith",
    "user-iv", "user-IV", "user-ix", "user-xiv", "general-iv",
    "chat-iv", "room-iv", "team-iv", "channel-iv", "public-iv",
    "mod-iv", "info-iv", "chan-iv", "dm-iv", "user•iv",
    "general·iv", "useriv", "generaliv", "chativ", "modiv",
    "publiciv", "infoiv", "xiv", "user-mcmxcix",
  ];
  const legit = ["general", "mod", "news", "staff", "public",
    "info", "general-aa", "dev-team", "user-guide", "mod-aa",
    "public-aa", "info-aa", "general•aa", "dev•team",
    "general·aa", "dev·team", "general/aa", "dev/team",
    "general－aa", "general．aa", "【general】", "general-x",
    "dev-team-x", "iv"];
  it("strip = redact exactly, field redacted, legit preserved", () => {
    for (const c of legit) {
      assert.equal(redactChannelName(c), c, c);
      assert.equal(strip(c), c, c);
    }
    for (const c of bad) {
      assert.notEqual(redactChannelName(c), c, c);
      assert.equal(strip(c), redactChannelName(c),
        `${JSON.stringify(c)} -> ${JSON.stringify(strip(c))}`);
      assert.equal(stripIdentityFields({ channel: c }).channel,
        "[redacted]", c);
    }
  });
  it("sentence: channel governs, prose punctuation preserved", () => {
    for (const c of bad.filter((x) => x !== "team123"
      && x !== "room123" && x !== "team-iv" && x !== "room-iv"
      && x !== "xiv")) {
      const out = strip(`join ${c} today`);
      assert.ok(out.startsWith("join ") && out.endsWith(" today"),
        `${c} -> ${out}`);
      assert.ok(!out.includes("123") && !out.includes("victim")
        && !out.includes("smith") && !/[-•‖·/－．|]iv\b/i.test(out),
        `${c} -> ${out}`);
    }
    // Explicit prose-punctuation decision (see header).
    assert.equal(strip("join user-123. today"),
      "join user:[redacted]. today");
    assert.equal(strip("join user-123: today"),
      "join user:[redacted]: today");
    assert.equal(strip("join user-123, today"),
      "join user:[redacted], today");
    assert.equal(strip("join user-123; today"),
      "join user:[redacted]; today");
    assert.equal(strip("join user-123! today"),
      "join user:[redacted]! today");
    assert.equal(strip("join (user-123) today"),
      "join (user:[redacted]) today");
    assert.equal(strip("hello, general-aa. today"),
      "hello, general-aa. today");
    assert.equal(strip("math-101, chapter-3. today"),
      "math-101, chapter-3. today");
    // Glued punctuation still governs the surname.
    assert.ok(!strip("join user-123.smith today").includes("smith"));
    assert.ok(!strip("join victim·smith today").includes("smith"));
    assert.equal(strip("mod-victim"), "mod:[redacted]");
    assert.equal(strip("u-secret"), "u-secret");
    assert.ok(!strip("general-aa smith").includes("smith"));
  });
  it("timeline oracle uniform for glued/sep/roman + legit", async () => {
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
    const stChannels = (await h.get("stats")(authed, {})).channels.map((r) => r.channel);
    for (const c of legit) assert.ok(stChannels.includes(c), `stats ${c}`);
    for (const c of bad) {
      assert.ok(!stChannels.includes(c), `stats leaks ${c}`);
      assert.equal((await h.get("search")(authed,
        { query: "hello", channels: [c] })).count, 0, `search ${c}`);
      assert.equal((await h.get("recent")(authed,
        { channels: [c] })).count, 0, `recent ${c}`);
    }
    db.close();
  });
});

describe("subkeys a1/roman/onepointfive/00x1/1a parity", () => {
  const keys = ["a1", "b2", "z9", "aa1", "a12", "x1", "v1",
    "iv", "IV", "xiv", "i", "v", "x", "l", "c", "d", "m",
    "ii", "iii", "vi", "ix", "xl", "xc", "cd", "cm",
    "mcmxcix", "onepointfive", "onepoint", "pointfive",
    "twopointfive", "onepointfivezero", "00x1", "000x1",
    "00b1", "00o7", "1a", "2b", "12a", "1aa", "1a1"];
  it("JSON every spelling, all homes, legit visible bad hidden", () => {
    const cases = [];
    const visible = new Set();
    for (const k of keys) {
      for (const [m, bad, leg] of MARKERS) {
        cases.push([`${m}|${k}|bad`,
          { data: NEUT(`"${m}":${JSON.stringify({ [k]: bad })}`) }]);
        cases.push([`${m}|${k}|leg`,
          { data: NEUT(`"${m}":${JSON.stringify({ [k]: leg })}`) }]);
        visible.add(`${m}|${k}|leg`);
        cases.push([`${m}|${k}|bigbad`, {
          data: NEUT(`"${m}":${JSON.stringify({ [k]: bad })},"pad":"${pad(300000)}"`),
        }]);
        cases.push([`${m}|${k}|bigleg`, {
          data: NEUT(`"${m}":${JSON.stringify({ [k]: leg })},"pad":"${pad(300000)}"`),
        }]);
        visible.add(`${m}|${k}|bigleg`);
        cases.push([`${m}|${k}|metabad`, {
          data: `{"human":{"summary":"zephyr"}}`,
          metadata_json: JSON.stringify({ [m]: { [k]: bad } }),
        }]);
        cases.push([`${m}|${k}|metaleg`, {
          data: `{"human":{"summary":"zephyr"}}`,
          metadata_json: JSON.stringify({ [m]: { [k]: leg } }),
        }]);
        visible.add(`${m}|${k}|metaleg`);
      }
    }
    // Unknown-key scalar stays restrictive / no provenance.
    cases.push(["note-src", { data: NEUT(`"source":{"note":"user"}`) }]);
    cases.push(["note-vis-leg", { data: NEUT(`"visibility":{"note":"public"}`) }]);
    visible.add("note-vis-leg");
    expectVisible(cases, visible, 8);
  });
  it("prose parity every form, legit visible bad hidden", () => {
    const cases = [];
    const visible = new Set();
    const forms = (m, k, v) => [
      `${m}[${k}]=${v}`, `${m} ${k}=${v}`, `${m}(${k})=${v}`,
      `${m}{{${k}}}=${v}`, `a|${m}|${k}|${v}`,
      `a|${m}[${k}]|${v}`, `${m}:\n  ${k}: ${v}`,
      `${m}.${k}=${v}`, `${m}-${k}=${v}`, `${m}/${k}=${v}`,
      `${m}_${k}=${v}`, `${m} ${k} ${v}`, `${m}: ${k}=${v}`,
      `${m}: {${k}: ${v}}`, `a|${m}|${k}=${v}`,
      `${m}[+${k}]=${v}`, `${m} +${k}=${v}`,
    ];
    for (const k of ["a1", "iv", "xiv", "onepointfive",
      "00x1", "1a", "i", "mcmxcix", "pointfive"]) {
      for (const [m, bad, leg] of MARKERS) {
        forms(m, k, bad).forEach((f, i) =>
          cases.push([`${m}|${k}|${i}|bad`, prose(`zephyr\n${f}`)]));
        forms(m, k, leg).forEach((f, i) => {
          cases.push([`${m}|${k}|${i}|leg`, prose(`zephyr\n${f}`)]);
          visible.add(`${m}|${k}|${i}|leg`);
        });
      }
    }
    expectVisible(cases, visible, 80);
  });
});

describe("blank arrows «> and »\\n>", () => {
  it("mixed/blank-line arrow chains govern; legit + essay visible", () => {
    const cases = [];
    const visible = new Set();
    const mids = ["\n\n«>", "\n\n«>>", "\n\n«->", "\n\n«=>",
      "\n\n« >", "\n\n»\n>", "\n\n»\n\n>", "\n\n» \n >",
      "\n\n»>\n>", "\n\n⇒\n>", "\n\n«\n>", "\n\n‹>",
      "\n\n«", "\n\n‹", "\n\n>\n>", "\n\n«> ", "\n\n»\n> ",
      "\n\n«»>", "\n\n»«>"];
    for (const [m, bad, leg] of MARKERS) {
      mids.forEach((mid, i) => {
        cases.push([`${m}|${i}|bad`, prose(`zephyr\n${m}${mid}${bad}`)]);
        cases.push([`${m}|${i}|leg`, prose(`zephyr\n${m}${mid}${leg}`)]);
        visible.add(`${m}|${i}|leg`);
      });
    }
    for (const [id, s] of [
      ["essay-guil-gt", "zephyr essay visibility\n\n«>private discussed"],
      ["essay-nl-gt", "zephyr essay visibility\n\n»\n>private discussed"],
      ["essay-guil", "zephyr essay visibility\n\n«private discussed"],
    ]) {
      cases.push([id, prose(s)]);
      visible.add(id);
    }
    expectVisible(cases, visible, 80);
  });
});

describe("legit phrases + team-2026/room-101 sentence preserved", () => {
  it("role legit phrases preserved whole sentence", () => {
    for (const t of ["sheriff sale today", "barista milk today",
      "father daughter today", "detective novel today",
      "judge ruling today", "nurse staffing today",
      "captain chair today", "pastor appreciation dinner today",
      "the sheriff sale was today", "barista milk art today",
      "father daughter dance today", "detective novel club today",
      "nurse staffing levels today",
      "pastor appreciation dinner tonight",
      "sheriff office today", "barista training today",
      "curator talk today", "archivist job today",
      "actress role today", "umpire call today",
      "and/or today", "public-library today"]) {
      assert.equal(strip(t), t, t);
    }
    // The same heads with a name still redact whole.
    for (const h of ["sheriff", "barista", "detective", "judge",
      "nurse", "captain", "pastor", "father"]) {
      const out = strip(`${h}: victim smith`);
      assert.ok(!out.includes("victim") && !out.includes("smith"),
        `${h} -> ${out}`);
    }
  });
  it("team-2026/room-101 bare sentence prose, join/whole channel", () => {
    for (const t of ["team-2026 today", "room-101 today",
      "team-2026 won today", "room-101 is open today",
      "team-iv today", "room-iv today", "team2026 room101 today",
      "math-101 chapter-3 today", "join general today",
      "join user-guide today", "join 123 today"]) {
      assert.equal(strip(t), t, t);
    }
    // Explicit decision: after join, and as a whole value,
    // the same token is a channel and strips = redact.
    assert.equal(strip("join team-2026 today"),
      "join team:[redacted] today");
    assert.equal(strip("join room-101 today"),
      "join room:[redacted] today");
    assert.equal(strip("team-2026"), redactChannelName("team-2026"));
    assert.equal(strip("room-101"), redactChannelName("room-101"));
    assert.equal(strip("team-iv"), redactChannelName("team-iv"));
  });
});
