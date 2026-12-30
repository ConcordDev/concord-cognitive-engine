// MCP re-audit 22 fix pins: word/malformed subkeys
// (undefined/inf/0x/0b2/one/two/zero/first...) JSON+prose
// parity legit visible bad hidden, blank-line »>/⇒> arrows,
// surname role heads sheriff/barista/etc + step-family,
// Arabic/Hebrew/Thai/Devanagari/Armenian/Georgian surnames,
// paren/ZWSP names with legit pastor/father/guardian/
// mother/person phrases preserved, channel soft-hyphen/
// bullet/double-vertical/glued user123/digit/CJK brackets
// strip=redact, quarantine zone bracket/quote/angle/slash/
// colon chains, CPU long digit-script pipe/space prose
// linear.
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

describe("word/malformed subkeys JSON parity", () => {
  it("every spelling, all homes, legit visible bad hidden", () => {
    const cases = [];
    const visible = new Set();
    const keys = ["undefined", "inf", "-inf", "+inf", "0x", "0b",
      "0o", "0b2", "0o8", "0xzz", "1e", "e", "1st", "2nd",
      "3rd", "4th", "zero", "one", "two", "three", "ten",
      "eleven", "twenty", "twentyone", "twenty-one", "first",
      "second", "third", "tenth", "twentieth", "twentyfirst",
      "void", "none", "nil", "half", "dozen", "negativeone",
      "minusone", "plusone", "onehundred", "hundred"];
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
    for (const k of ["undefined", "inf", "0x", "0b2", "one",
      "zero", "first"]) {
      for (const [m, bad, leg] of MARKERS) {
        cases.push([`${m}|${k}|arrbad`,
          { data: NEUT(`"${m}":[${JSON.stringify({ [k]: bad })}]`) }]);
        cases.push([`${m}|${k}|arrleg`,
          { data: NEUT(`"${m}":[${JSON.stringify({ [k]: leg })}]`) }]);
        visible.add(`${m}|${k}|arrleg`);
        cases.push([`${m}|${k}|deepbad`,
          { data: NEUT(`"${m}":{"a":${JSON.stringify({ [k]: bad })}}`) }]);
        cases.push([`${m}|${k}|deepleg`,
          { data: NEUT(`"${m}":{"a":${JSON.stringify({ [k]: leg })}}`) }]);
        visible.add(`${m}|${k}|deepleg`);
      }
    }
    // Unknown-key scalar stays restrictive / no provenance.
    cases.push(["note-src", { data: NEUT(`"source":{"note":"user"}`) }]);
    cases.push(["note-vis-leg", { data: NEUT(`"visibility":{"note":"public"}`) }]);
    visible.add("note-vis-leg");
    cases.push(["empty-vis", { data: NEUT(`"visibility":{}`) }]);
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
      `${m} +${k} ${v}`,
    ];
    for (const k of ["undefined", "inf", "0x", "0b2", "one",
      "two", "zero", "first", "1e", "0o8", "second",
      "twentyone"]) {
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

describe("blank-line »>/⇒> arrows", () => {
  it("mixed arrow chains govern; legit + essay visible", () => {
    const cases = [];
    const visible = new Set();
    const mids = ["\n\n»>", "\n\n⇒>", "\n\n» >", "\n\n⇒ >",
      "\n\n»>>", "\n\n⇒>>", "\n\n→>", "\n\n≫>", "\n\n⟫>",
      "\n\n›>", "\n\n»->", "\n\n⇒->", "\n\n»=>", "\n\n⇒=>",
      "\n\n» > >", "\n\n⇒ > >", "\n\u200b\n»>",
      "\n\n»> ", "\n\n⇒> ", "\n\n>»>", "\n\n>⇒>"];
    for (const [m, bad, leg] of MARKERS) {
      mids.forEach((mid, i) => {
        cases.push([`${m}|${i}|bad`, prose(`zephyr\n${m}${mid}${bad}`)]);
        cases.push([`${m}|${i}|leg`, prose(`zephyr\n${m}${mid}${leg}`)]);
        visible.add(`${m}|${i}|leg`);
      });
    }
    for (const [id, s] of [
      ["essay-guil-gt", "zephyr essay visibility\n\n»>private discussed"],
      ["essay-dbl-gt", "zephyr essay visibility\n\n⇒>private discussed"],
      ["essay-guil", "zephyr essay visibility\n\n»private discussed"],
    ]) {
      cases.push([id, prose(s)]);
      visible.add(id);
    }
    expectVisible(cases, visible, 80);
  });
});

describe("surname role heads, script surnames, paren/ZWSP", () => {
  const heads = ["sheriff", "barista", "stepfather", "stepmother",
    "stepbrother", "stepsister", "stepparent", "stepson",
    "stepdaughter", "stepchild", "deputy", "constable",
    "trooper", "bartender", "receptionist", "secretary",
    "custodian", "farmer", "baker", "butcher", "tailor",
    "barber", "carpenter", "pilot", "sailor", "soldier",
    "marine", "veteran", "pupil", "cook", "hostess", "usher",
    "porter", "concierge", "doorman", "housekeeper", "nanny",
    "babysitter", "caregiver", "firefighter", "paramedic",
    "lifeguard", "ranger", "marshal", "bailiff", "registrar",
    "notary", "auditor", "appraiser", "assessor", "collector",
    "comptroller", "actuary", "underwriter", "adjuster",
    "prosecutor", "corporal", "seaman", "airman", "cadet",
    "ensign", "commodore", "admiral", "chaplain", "missionary",
    "evangelist", "deacon", "apostle", "prophet", "pilgrim",
    "hermit", "abbot", "friar", "reverend", "mullah",
    "cardinal", "archbishop", "bishop", "curate", "vicar",
    "rector", "nephew", "niece", "representative", "delegate",
    "ambassador", "treasurer", "businesswoman", "businessman",
    "foreman", "fisherman", "hunter", "miner", "rancher",
    "shepherd", "gardener", "florist", "jeweler", "locksmith",
    "roofer", "mason", "welder", "machinist", "surveyor",
    "estimator", "dispatcher", "conductor", "courier",
    "messenger", "postman", "mailman", "godfather", "godmother",
    "godparent", "halfbrother", "halfsister", "fosterparent"];
  it("every new role head x separator redacts victim + surname", () => {
    for (const h of heads) {
      for (const t of [`${h}: victim smith`, `${h} victim smith`,
        `${h} - victim smith`, `${h} | victim smith`,
        `${h}：victim smith`, `${h}2: victim smith`]) {
        const out = strip(t);
        assert.ok(!out.includes("victim")
          && !/(^|\s)smith(\s|$)/.test(out), `${t} -> ${out}`);
      }
    }
  });
  it("script surnames behind every name form", () => {
    const surnames = ["النجار", "الحسيني", "כהן", "לוי",
      "สมชาย", "ใจดี", "शर्मा", "पटेल", "հակոբյան",
      "սարգսյան", "გიორგაძე", "მელაძე", "田中", "王小明",
      "김민준", "Иванов", "Παπαδόπουλος"];
    for (const s of surnames) {
      for (const t of [`owner: victim ${s}`, `@victim ${s}`,
        `by victim ${s}`, `chat:victim ${s}`, `owner: ${s}`,
        `sheriff: victim ${s}`, `barista victim ${s}`,
        `owner: victim ${s} today`]) {
        const out = strip(t);
        assert.ok(!out.includes("victim") && !out.includes(s),
          `${t} -> ${out}`);
      }
    }
  });
  it("paren and ZWSP names redact whole", () => {
    for (const t of ["owner: (victim smith)",
      "owner: victim (smith)", "owner: (victim) smith",
      "owner (victim smith)", "owner: victim\u200bsmith",
      "owner: victim \u200bsmith", "owner: victim\u200b smith",
      "owner:\u200bvictim smith", "owner\u200b: victim smith",
      "owner: vic\u200btim smith", "owner: victim sm\u200bith",
      "@victim\u200bsmith", "by victim\u200bsmith",
      "owner: [victim smith]", "owner: {victim smith}",
      "owner: victim [smith]", "owner: victim {smith}",
      "sheriff: (victim smith)", "sheriff: victim\u200bsmith",
      "owner: (victim) (smith)", "owner: ((victim smith))",
      "owner: victim\u2060smith", "owner: victim\u00adsmith"]) {
      const out = strip(t);
      for (const frag of ["victim", "smith", "tim", "ith"]) {
        assert.ok(!out.includes(frag), `${t} -> ${out} leaks ${frag}`);
      }
    }
  });
  it("legit pastor/father/guardian/mother/person phrases preserved", () => {
    for (const t of ["pastor appreciation today",
      "pastor care today", "pastor search today",
      "father time today", "father figure today",
      "fathers day today", "guardian angel today",
      "guardian ad litem today", "mother nature today",
      "mother tongue today", "mothers day today",
      "person of interest today", "person centered today",
      "person centered care today", "human resources today",
      "parent company today", "party planning today",
      "sheriff office today", "sheriff department today",
      "barista training today", "stepfamily support today",
      "coach bus today", "coach training today"]) {
      assert.equal(strip(t), t, t);
    }
    // Secondary bare-space single role name stays prose.
    for (const t of ["pastor victim", "father victim",
      "guardian victim", "mother victim", "person victim"]) {
      assert.equal(strip(t), t, t);
    }
  });
});

describe("channel soft-hyphen/bullet/double-vertical/glued/digit/CJK", () => {
  const bad = ["user\u00ad123", "user\u00ad-123", "user-\u00ad123",
    "general\u00ad123", "user•123", "general•123", "chat•123",
    "user‖123", "general‖123", "chat‖123", "user123", "user1",
    "general123", "chat123", "room123", "dm123", "chan123",
    "dev123", "team123", "123", "1234", "【user-123】",
    "「user-123」", "『user-123』", "〈user-123〉",
    "《user-123》", "〔user-123〕", "〖user-123〗",
    "〘user-123〙", "〚user-123〛", "［user-123］",
    "（user-123）", "｛user-123｝", "user【123】",
    "user「123」", "user《123》", "user〔123〕", "user〖123〗",
    "user•victim", "user‖victim", "user\u00advictim",
    "victim•smith", "victim‖smith", "victim\u00adsmith",
    "user‣123", "user⁄123", "user‗123", "user\u200b123",
    "user\u2060123", "general•victim", "general‖victim"];
  const legit = ["general", "general-aa", "dev-team-x",
    "user-guide", "user-general-chat", "chan-aa", "dm-aa",
    "general•aa", "general‖aa", "dev•team", "dev‖team",
    "【general】", "「general」", "general•chat"];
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
  it("sentence today preserved around every shape", () => {
    for (const c of bad.filter((x) => !/^\d+$/.test(x))) {
      const out = strip(`join ${c} today`);
      assert.ok(out.startsWith("join ") && out.endsWith(" today"),
        `${c} -> ${out}`);
      assert.ok(!out.includes("123") && !out.includes("victim")
        && !out.includes("smith"), `${c} -> ${out}`);
    }
    assert.equal(strip("join 【user-123】 today"),
      "join 【user:[redacted]】 today");
    assert.equal(strip("join user123 today"), "join [redacted] today");
    for (const t of ["math-101 chapter-3 today",
      "version-2 release-2026 today", "general today announced",
      "join general today", "join 【general】 today",
      "join user-guide today", "join 123 today",
      "team2026 room101 today", "grade3 level5 today"]) {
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

describe("quarantine zone bracket/quote/angle/slash/colon chains", () => {
  const bad = ["quarantine [zone-x]/[reason]",
    "quarantine [zone-x]:[reason]", "quarantine [zone]/[zone]",
    "quarantine [zone]:[zone]", "quarantine [zone-x]/reason",
    "quarantine [zone-x]:reason", "quarantine [zone-x] / [reason]",
    "quarantine [zone-x] : [reason]",
    "quarantine [zone-x]/\"reason\"",
    "quarantine [zone-x]:<reason>",
    "quarantine \"zone-x\"/[reason]",
    "quarantine <zone-x>:[reason]",
    "quarantine [zone-x] \"reason\"",
    "quarantine \"zone-x\" \"reason\"",
    "quarantine <zone-x> <reason>",
    "quarantine [zone-x] <reason>",
    "quarantine <zone-x> [reason]",
    "quarantine/zone-x/reason", "quarantine:zone-x:reason",
    "quarantine/zone/reason", "quarantine:zone:reason",
    "quarantine-zone/reason", "quarantine-zone:reason",
    "quarantine [zone-x] reason", "quarantine \"zone-x\" reason",
    "quarantine <zone-x> reason", "quarantine [zone] reason",
    "quarantine [zone-x];[reason]",
    "quarantine [zone-x]|[reason]",
    "quarantine [zone-x]=[reason]",
    "quarantine [zone-x];reason", "quarantine [zone-x]|reason",
    "quarantine [zone-x]=reason",
    "quarantine/[zone-x]/[reason]",
    "quarantine:[zone-x]:[reason]"];
  const legit = ["quarantine-zone", "quarantine-zone-x",
    "quarantine [zone]", "quarantine [zone-x]",
    "quarantine \"zone\"", "quarantine <zone>",
    "quarantine zone", "quarantine", "quarantine [zone]/",
    "quarantine [zone]:", "quarantine [zone-x]/",
    "quarantine [zone-x]:", "quarantine [zone] /",
    "quarantine [zone] :"];
  it("chains hide any home/size; legit zone labels visible", () => {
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
  it("separate tags never borrow the chain reason", () => {
    const pairs = [["quarantine [zone-x]", "/[reason]"],
      ["quarantine [zone-x]/", "[reason]"],
      ["quarantine [zone-x]", "\"reason\""],
      ["quarantine [zone-x]", "<reason>"],
      ["quarantine [zone-x]", "reason"],
      ["quarantine/zone-x", "reason"]];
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

describe("CPU long digit-script pipe/space prose linear", () => {
  it("strip + prose candidate stay fast and correct", () => {
    const n = 12000;
    const shapes = [
      "zephyr\na|" + "١".repeat(n) + "|b",
      "zephyr\n" + "١".repeat(n) + " x",
      "zephyr\nuser-" + "١".repeat(n) + " today",
    ];
    const t0 = Date.now();
    for (const s of shapes) strip(s);
    const stripMs = Date.now() - t0;
    assert.ok(stripMs < 2500, `strip digit-script ${stripMs}ms`);
    assert.ok(!strip(shapes[2]).includes("١"), strip(shapes[2]).slice(0, 80));
    const cases = [
      ["pipe-bad", prose("zephyr\nvisibility|private|" + "١|".repeat(4000))],
      ["pipe-leg", prose("zephyr\nvisibility|public|" + "١|".repeat(4000))],
      ["space-leg", prose("zephyr\n" + "١ ".repeat(8000) + "hello")],
    ];
    const t1 = Date.now();
    expectVisible(cases, new Set(["pipe-leg", "space-leg"]), 3);
    assert.ok(Date.now() - t1 < 5000, `prose digit-script ${Date.now() - t1}ms`);
  });
});
