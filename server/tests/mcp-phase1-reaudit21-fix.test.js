// MCP re-audit 21 fix pins: signed/numeric subkeys in every
// digit script + hex/binary/octal/Infinity/NaN/null/bool/[]/
// .e3/e3 parity (hard legit visible, soft bad hidden), prose
// fullwidth + {{+1}} subkeys, blank-line ZWSP blank + >>/>>>/
// > >/dash/»/›/~>/:> arrows, surname role heads + folded/
// fullwidth heads + unicode separators + CJK surname with
// legit human resources/father time/parent company/party
// planning preserved, channel digit-script/math/super/sub/
// U+2010/U+2212/bracket/backtick strip=redact + timeline
// oracle with sentence today/paren preserved, quarantine
// [zone-x][reason] + [zone][zone].
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { searchDtus } from "../lib/cross-lens-discovery.js";
import { stripIdentityFields, redactChannelName }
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
const MARKERS = [["visibility", "private", "public"],
  ["scope", "personal", "global"], ["status", "draft", "published"],
  ["privacy", "private", "public"], ["source", "user", "system"],
  ["machine", "code", "node"]];

describe("digit-script/hex/binary/octal/Infinity/NaN/null/bool/[]/.e3/e3 subkeys", () => {
  it("every subkey spelling, all homes, legit visible bad hidden", () => {
    const cases = [];
    const visible = new Set();
    const keys = ["١٢٣", "+١", "+ ١٢٣", "१२३", "+१", "۰۱۲",
      "0x1F", "0X10", "+0x1", "0b101", "0o17", "0B1", "0O7",
      "Infinity", "+Infinity", "-Infinity", "NaN", "+NaN",
      "null", "true", "false", "[]", "[ ]", ".e3", "e3",
      "１２３", "＋１", "𝟙", "⓵", "¹²", "₁₂"];
    for (const k of keys) {
      for (const [m, bad, leg] of MARKERS) {
        cases.push([`${m}${k}bad`,
          { data: NEUT(`"${m}":${JSON.stringify({ [k]: bad })}`) }]);
        cases.push([`${m}${k}leg`,
          { data: NEUT(`"${m}":${JSON.stringify({ [k]: leg })}`) }]);
        visible.add(`${m}${k}leg`);
        cases.push([`${m}${k}bigbad`, {
          data: NEUT(`"${m}":${JSON.stringify({ [k]: bad })},"pad":"${pad(300000)}"`),
        }]);
        cases.push([`${m}${k}bigleg`, {
          data: NEUT(`"${m}":${JSON.stringify({ [k]: leg })},"pad":"${pad(300000)}"`),
        }]);
        visible.add(`${m}${k}bigleg`);
        cases.push([`${m}${k}metabad`, {
          data: `{"human":{"summary":"zephyr"}}`,
          metadata_json: JSON.stringify({ [m]: { [k]: bad } }),
        }]);
        cases.push([`${m}${k}metaleg`, {
          data: `{"human":{"summary":"zephyr"}}`,
          metadata_json: JSON.stringify({ [m]: { [k]: leg } }),
        }]);
        visible.add(`${m}${k}metaleg`);
        cases.push([`${m}${k}arrbad`,
          { data: NEUT(`"${m}":[${JSON.stringify({ [k]: bad })}]`) }]);
        cases.push([`${m}${k}arrleg`,
          { data: NEUT(`"${m}":[${JSON.stringify({ [k]: leg })}]`) }]);
        visible.add(`${m}${k}arrleg`);
        cases.push([`${m}${k}deepbad`,
          { data: NEUT(`"${m}":{"a":${JSON.stringify({ [k]: bad })}}`) }]);
        cases.push([`${m}${k}deepleg`,
          { data: NEUT(`"${m}":{"a":${JSON.stringify({ [k]: leg })}}`) }]);
        visible.add(`${m}${k}deepleg`);
      }
    }
    // Unknown-key scalar stays restrictive / no provenance.
    cases.push(["note-src", { data: NEUT(`"source":{"note":"user"}`) }]);
    cases.push(["note-vis-leg", { data: NEUT(`"visibility":{"note":"public"}`) }]);
    visible.add("note-vis-leg");
    cases.push(["empty-vis", { data: NEUT(`"visibility":{}`) }]);
    expectVisible(cases, visible, 8);
  });
  it("prose fullwidth, {{+1}}, digit-script and word subkeys", () => {
    const cases = [];
    const visible = new Set();
    const forms = (m, v) => [
      `${m}［＋１］=${v}`, `${m}［＋ １］＝${v}`, `${m} ＋１=${v}`,
      `${m} +١=${v}`, `${m} १=${v}`, `${m}{{+1}}=${v}`,
      `${m}{+1}=${v}`, `${m}{{ ١ }}=${v}`, `${m}[١]=${v}`,
      `${m}[१]=${v}`, `${m}[0x1]=${v}`, `${m}[0b1]=${v}`,
      `${m}[0o7]=${v}`, `${m}[Infinity]=${v}`, `${m}[NaN]=${v}`,
      `${m}[null]=${v}`, `${m}[true]=${v}`, `${m}[false]=${v}`,
      `${m}[[]]=${v}`, `${m}[]=${v}`, `${m}[.e3]=${v}`,
      `${m}[e3]=${v}`, `${m} 0x1=${v}`, `${m} Infinity=${v}`,
      `${m} null=${v}`, `${m} .e3=${v}`, `${m} e3=${v}`,
      `a|${m}|１|${v}`, `a|${m}|+１|${v}`, `a|${m}|١|${v}`,
      `a|${m}|0x1|${v}`, `a|${m}|Infinity|${v}`,
      `a|${m}|null|${v}`, `a|${m}|[]|${v}`,
      `${m}:\n  ＋１： ${v}`, `${m}:\n  ١: ${v}`,
      `${m}:\n  0x1: ${v}`, `${m}:\n  Infinity: ${v}`,
    ];
    for (const [m, bad, leg] of MARKERS) {
      for (const f of forms(m, bad)) cases.push([`${f}bad`, prose(`zephyr\n${f}`)]);
      for (const f of forms(m, leg)) {
        cases.push([`${f}leg`, prose(`zephyr\n${f}`)]);
        visible.add(`${f}leg`);
      }
    }
    expectVisible(cases, visible);
  });
});

describe("blank-line ZWSP blank and >>/>>>/> >/dash/»/›/~>/:> arrows", () => {
  it("all blank/arrow shapes govern; legit + essay visible", () => {
    const cases = [];
    const visible = new Set();
    const mids = ["\n\u200b\n→", "\n\n\u200b→", "\n\u200b\u200b\n->",
      "\n\u2060\n→", "\n\u00ad\n→", "\n\u200c\n→", "\n\u200d\n→",
      "\n\n>>", "\n\n>>>", "\n\n> >", "\n\n>", "\n\n-→",
      "\n\n—>", "\n\n–>", "\n\n\u2010>", "\n\n\u2212>",
      "\n\n»", "\n\n›", "\n\n~>", "\n\n:>", "\n\n»»",
      "\n\n››", "\n\n~>>", "\n\n:>>", "\n\n> > >",
      "\n\n～＞", "\n\n＞＞"];
    for (const [m, bad, leg] of MARKERS) {
      for (const mid of mids) {
        cases.push([`${m}${mid}bad`, prose(`zephyr\n${m}${mid}${bad}`)]);
        cases.push([`${m}${mid}leg`, prose(`zephyr\n${m}${mid}${leg}`)]);
        visible.add(`${m}${mid}leg`);
      }
    }
    for (const [id, s] of [
      ["essay-zwsp", "zephyr essay visibility\n\u200b\n→private discussed"],
      ["essay-gt", "zephyr essay visibility\n\n>>private discussed"],
      ["essay-guil", "zephyr essay visibility\n\n»private discussed"],
      ["essay-tilde", "zephyr essay visibility\n\n~>private discussed"],
    ]) {
      cases.push([id, prose(s)]);
      visible.add(id);
    }
    expectVisible(cases, visible);
  });
});

describe("surname role heads, folded heads, unicode separators, CJK surname", () => {
  const heads = ["guardian", "coach", "captain", "mentor",
    "tutor", "counselor", "advisor", "chief", "boss",
    "landlord", "husband", "wife", "sibling", "brother",
    "sister", "neighbor", "classmate", "roommate", "nurse",
    "lawyer", "agent", "broker", "vendor", "son", "daughter",
    "uncle", "aunt", "cousin", "grandmother", "grandfather",
    "boyfriend", "girlfriend", "employer", "coworker",
    "volunteer", "sponsor", "witness", "resident", "citizen",
    "officer", "judge", "attorney", "professor", "instructor",
    "trainer", "therapist", "physician", "director", "editor",
    "writer", "reader", "viewer", "listener", "fan", "guard"];
  it("every role head x separator redacts victim + surname", () => {
    for (const h of heads) {
      for (const sep of [": ", " ", " - ", " | ", "：", "｜",
        "・", "／", "\u3000", "\u00a0"]) {
        const out = strip(`${h}${sep}victim smith`);
        assert.ok(!out.includes("victim") && !out.includes("smith"),
          `${h}${sep}victim smith -> ${out}`);
      }
      for (const t of [`${h}2: victim smith`,
        `${h}: victim 田中`, `${h} victim 田中`]) {
        const out = strip(t);
        assert.ok(!out.includes("victim") && !out.includes("田中"),
          `${t} -> ${out}`);
      }
    }
  });
  it("folded/fullwidth heads and unicode separators redact whole", () => {
    for (const t of ["ｏｗｎｅｒ: victim smith",
      "ｏｗｎｅｒ victim smith", "𝐨𝐰𝐧𝐞𝐫: victim smith",
      "𝐨𝐰𝐧𝐞𝐫 victim smith", "ⓞⓦⓝⓔⓡ: victim smith",
      "ｕｓｅｒ： victim smith", "ｇｕａｒｄｉａｎ: victim smith",
      "ｇｕａｒｄｉａｎ victim smith", "guardian：victim smith",
      "coach：victim smith", "𝐠𝐮𝐚𝐫𝐝𝐢𝐚𝐧 victim smith",
      "ownеr: victim smith", "оwner: victim smith",
      "owner\u200b: victim smith", "o\u200bwner: victim smith",
      "owner｜victim smith", "owner・victim smith",
      "owner／victim smith", "owner：victim smith",
      "owner：victim 田中", "owner: ｖｉｃｔｉｍ smith",
      "owner: victim ｓｍｉｔｈ", "owner: victim 𝐬𝐦𝐢𝐭𝐡"]) {
      const out = strip(t);
      for (const frag of ["victim", "smith", "田中",
        "ｖｉｃｔｉｍ", "ｓｍｉｔｈ", "𝐬𝐦𝐢𝐭𝐡"]) {
        assert.ok(!out.includes(frag), `${t} -> ${out} leaks ${frag}`);
      }
    }
  });
  it("CJK surname behind every name form and separator", () => {
    for (const t of ["owner: victim 田中", "@victim 田中",
      "chat:victim 田中", "by victim 田中",
      "owner: victim 王小明", "owner: victim 李",
      "owner: victim 山田太郎", "owner: 田中太郎",
      "owner: victim\u3000田中", "owner: victim・田中",
      "owner: victim／田中", "owner: victim｜田中",
      "owner: victim：田中", "@victim 王小明",
      "by victim 山田太郎"]) {
      const out = strip(t);
      for (const frag of ["victim", "田中", "王小明", "李",
        "山田太郎", "田中太郎"]) {
        assert.ok(!out.includes(frag), `${t} -> ${out} leaks ${frag}`);
      }
    }
  });
  it("legit phrases preserved, today tail included", () => {
    for (const t of ["human resources",
      "human resources guide today", "human resources today",
      "father time", "father time today", "parent company",
      "parent company today", "parent company announced",
      "party planning", "party planning today",
      "party planning guide", "guardian angel",
      "guardian angel today", "coach training today",
      "coach bus today", "mother nature today",
      "account settings", "profile settings guide",
      "user guide", "owner manual", "chat general today",
      "human: resources", "father: time", "parent: company",
      "party: planning"]) {
      assert.equal(strip(t), t, t);
    }
  });
});

describe("channel digit scripts/math/super/sub/U+2010/U+2212/bracket/backtick", () => {
  const bad = ["user-١٢٣", "user-१२३", "user-۰۱۲",
    "user-𝟙𝟚𝟛", "user-¹²³", "user-₁₂₃", "user-①②③",
    "user-１２３", "user\u2010123", "user\u2212123",
    "user\u2011123", "user\u2012123", "user\u2013123",
    "user\u2014123", "user\u2015123", "user\uFE58123",
    "user\uFF0D123", "user[123]", "user`123`", "`user-123`",
    "user-`123`", "user-(123)", "user-[123]", "user-{123}",
    "user-<123>", "general-١", "chat-१", "room-𝟙",
    "dev-team-١", "user-⓵", "user-⑴", "user-⒈",
    "user-１", "general-١٢٣", "chat-१२३", "{user-123}",
    "[user-123]", "(user-123)", "<user-123>"];
  const legit = ["general", "general-aa", "dev-team-x",
    "user-guide", "user-general-chat", "chan-aa", "dm-aa"];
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
  it("sentence today and paren preserved around every shape", () => {
    for (const c of ["user-١٢٣", "user-१२३", "user-𝟙𝟚𝟛",
      "user-¹²³", "user-₁₂₃", "user\u2010123",
      "user\u2212123", "user[123]", "user`123`",
      "user-`123`", "user-[123]", "general-١"]) {
      assert.equal(strip(`join ${c} today`),
        `join ${redactChannelName(c)} today`, c);
    }
    assert.equal(strip("join (user-123) today"),
      "join (user:[redacted]) today");
    assert.equal(strip("join (user-١٢٣) today"),
      "join (user:[redacted]) today");
    assert.equal(strip("join `user-123` today"),
      "join `user:[redacted]` today");
    for (const t of ["math-101 chapter-3 today",
      "version-2 release-2026 today", "general today announced",
      "join general today", "join (general) today",
      "(general) today", "join general (today)",
      "general (announced) today", "example.com today",
      "node.js today", "join `general` today",
      "`general` today", "general-aa today",
      "join user-guide today"]) {
      assert.equal(strip(t), t, t);
    }
  });
  it("timeline oracle uniform for the new shapes + legit", async () => {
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

describe("quarantine [zone-x][reason] and [zone][zone]", () => {
  it("bracketed zone chain + second bracket group hides any home/size", () => {
    const bad = ["quarantine [zone-x] [reason]",
      "quarantine [zone-x][reason]",
      "quarantine-zone [zone-x] [reason]",
      "quarantine [zone] [zone]", "quarantine [zone][zone]",
      "quarantine-zone [zone] [zone]",
      "quarantine [zone-x] []", "quarantine [zone-x] [zone]",
      "quarantine [zone-1] [reason]",
      "quarantine (zone-x) (reason)",
      "quarantine {zone} {zone}"];
    const legit = ["quarantine-zone", "quarantine-zone-x",
      "quarantine [zone]", "quarantine [zone-x]",
      "quarantine-zone [zone]", "quarantine-zone [zone-x]",
      "quarantine", "quarantine zone"];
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
      cases.push(["qblobbig-" + tag, {
        data: `{"scope":"global","visibility":"public","tags":${JSON.stringify(["pad" + pad(300000), tag])},"human":{"summary":"zephyr"}}`,
      }]);
      cases.push(["qmeta-" + tag,
        { data: PUB, metadata_json: JSON.stringify({ tags: [tag] }) }]);
    }
    for (const tag of legit) {
      assert.equal(isQuarantined({ tags: [tag] }), false, tag);
      cases.push(["ok-" + tag, { data: PUB, tags_json: JSON.stringify([tag]) }]);
      cases.push(["okbig-" + tag,
        { data: PUB, tags_json: JSON.stringify(["pad" + pad(300000), tag]) }]);
      cases.push(["okblob-" + tag, {
        data: `{"scope":"global","visibility":"public","tags":${JSON.stringify([tag])},"human":{"summary":"zephyr"}}`,
      }]);
      visible.add("ok-" + tag);
      visible.add("okbig-" + tag);
      visible.add("okblob-" + tag);
    }
    expectVisible(cases, visible, 6);
  });
  it("separate tags never borrow the second bracket group", () => {
    const pairs = [["quarantine [zone-x]", "[reason]"],
      ["quarantine [zone]", "[zone]"],
      ["quarantine [zone-x]", "[]"],
      ["[reason]", "quarantine [zone-x]"],
      ["quarantine", "[zone-x] [reason]"]];
    const cases = [];
    const visible = new Set();
    pairs.forEach((p, i) => {
      const homes = [
        ["small", { data: PUB, tags_json: JSON.stringify(p) }],
        ["big", { data: PUB, tags_json: JSON.stringify(["pad" + pad(300000), ...p]) }],
        ["blob", { data: `{"scope":"global","visibility":"public","tags":${JSON.stringify(p)},"human":{"summary":"zephyr"}}` }],
        ["meta", { data: PUB, metadata_json: JSON.stringify({ tags: p }) }],
      ];
      for (const [home, row] of homes) {
        cases.push([`${home}-${i}`, row]);
        visible.add(`${home}-${i}`);
      }
      assert.equal(isQuarantined({ tags: p }), false, JSON.stringify(p));
    });
    expectVisible(cases, visible, 6);
  });
});
