// MCP re-audit 24 fix pins: CPU long single token strip
// linear, surname heads journalist/translator/etc + legit
// actress award/nurse practitioner/detective agency,
// channel lounge/hub/cafe stems strip=redact + legit bare
// preserved + long compound surname tail, separators
// ◦/¦/⟪/❘/★ + invisibles VS supplement/musical, subkeys
// alpha a/b/aa/ab + malformed roman + oh/onepointoh/
// threequarters parity, blank arrows «</‹</»</CJK
// brackets/⏎/NEL, legit sha256 digest preserved under
// v/hash/digest/checksum/sha256 keys.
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

describe("CPU long single token strip linear", () => {
  it("32k single tokens stay fast, redact/preserve whole", () => {
    const long = "a".repeat(32000);
    const shapes = [
      "owner: " + long, "general-" + long, "user-" + long,
      "@" + long, "by " + long, "name: " + long,
      "journalist: " + long, "lounge-" + long,
      "a".repeat(16000) + "@" + "b".repeat(16000) + ".com",
      "owner: victim " + long, "[" + long + "]",
      "#" + long, "chat dm " + long,
      "general" + "\u{E0100}".repeat(16000) + "123",
      "victim" + "\u{1D173}".repeat(16000) + "smith",
      "general" + "\ufe0f".repeat(32000) + "123",
      "general" + "★".repeat(32000) + "123",
    ];
    const t0 = Date.now();
    const outs = shapes.map(strip);
    const ms = Date.now() - t0;
    assert.ok(ms < 2500, `strip long token ${ms}ms`);
    assert.equal(outs[0], "owner: [redacted]");
    assert.equal(outs[1], "general:[redacted]");
    assert.ok(!outs[2].includes(long.slice(0, 64)), outs[2]);
    assert.equal(outs[3], "@[redacted]");
    assert.equal(outs[4], "by [redacted]");
    assert.ok(!outs[5].includes(long.slice(0, 64)), outs[5]);
    assert.ok(!outs[6].includes(long.slice(0, 64)), outs[6]);
    assert.equal(outs[7], "lounge:[redacted]");
    assert.ok(!outs[8].includes("b".repeat(64)), outs[8].slice(0, 80));
    assert.equal(outs[9], "owner: [redacted]");
    assert.equal(outs[10], "[redacted]");
    assert.equal(outs[11], "#[redacted]");
    assert.ok(!outs[12].includes(long.slice(0, 64)), outs[12]);
    for (const out of outs.slice(13)) {
      assert.ok(!out.includes("123") && !out.includes("smith"),
        out.slice(0, 80));
    }
    // A plain long legit token is preserved verbatim, fast.
    assert.equal(strip(long), long);
    assert.equal(strip("general-" + "aa"), "general-aa");
  });
});

describe("surname heads journalist/translator/etc, legit phrases", () => {
  const heads = ["journalist", "translator", "interpreter",
    "correspondent", "broadcaster", "columnist", "blogger",
    "influencer", "streamer", "athlete", "dancer", "sculptor",
    "filmmaker", "programmer", "scholar", "psychologist",
    "psychiatrist", "veterinarian", "poet", "novelist",
    "playwright", "lecturer", "chancellor", "historian",
    "philosopher", "economist", "linguist", "practitioner",
    "photographer", "reporter"];
  it("every new head x separator redacts victim + surname", () => {
    for (const h of heads) {
      for (const t of [`${h}: victim smith`, `${h} victim smith`,
        `${h} - victim smith`, `${h} | victim smith`,
        `${h}：victim smith`, `${h}2: victim smith`,
        `${h}: (victim smith)`, `[${h}] victim smith`,
        `${h}◦victim smith`, `${h}: victim◦smith`]) {
        const out = strip(t);
        assert.ok(!out.includes("victim")
          && !/(^|\s)smith(\s|$)/.test(out), `${t} -> ${out}`);
      }
    }
  });
  it("legit actress award/nurse practitioner/detective agency", () => {
    for (const t of ["actress award today", "actress award",
      "nurse practitioner today", "nurse practitioner",
      "detective agency today", "detective agency",
      "journalist article today", "translator service today",
      "interpreter service today", "reporter story today",
      "editor column today", "author book today",
      "singer song today", "chef menu today",
      "artist exhibition today", "actress awards today",
      "detective agencies today"]) {
      assert.equal(strip(t), t, t);
    }
    // The same heads with a name still redact whole.
    for (const h of ["actress", "nurse", "detective",
      "journalist", "translator"]) {
      const out = strip(`${h}: victim smith`);
      assert.ok(!out.includes("victim") && !out.includes("smith"),
        `${h} -> ${out}`);
    }
  });
});

describe("channel lounge/hub/cafe stems, legit bare, long tail", () => {
  const stems = ["lounge", "hub", "cafe", "plaza", "corner",
    "zone", "den", "nook", "tavern", "pub", "diner", "bistro",
    "foyer", "atrium", "arcade", "bazaar", "venue"];
  const comp = "smith-" + "jones-".repeat(30) + "brown";
  const longTail = "smith" + "jones".repeat(30);
  const bad = [
    ...stems.flatMap((s) => [s + "123", s + "-123", s + "-victim",
      s + "◦123", s + "★123", s + "-iv", s + "iv"]),
    "general-victim", "dev-victim", "help-victim",
    "support-victim", "team-victim", "chat-victim",
    "general-aa-" + comp, "dev-team-" + comp,
    "lounge-chat-" + comp, "hub-team-" + longTail,
    "cafe-chat-" + comp, "general-" + comp,
    "lounge-" + comp, "hub-" + longTail, "cafe-" + comp,
  ];
  const legit = ["lounge", "hub", "cafe", "plaza", "zone",
    "lounge-aa", "hub-aa", "cafe-aa", "lounge-chat",
    "hub-team", "cafe-chat", "general-aa", "dev-team"];
  it("strip = redact exactly, field redacted, legit preserved", () => {
    for (const c of legit) {
      assert.equal(redactChannelName(c), c, c);
      assert.equal(strip(c), c, c);
      assert.equal(strip(c + " today"), c + " today", c);
    }
    for (const c of bad) {
      assert.notEqual(redactChannelName(c), c, c.slice(0, 60));
      assert.equal(strip(c), redactChannelName(c),
        `${JSON.stringify(c.slice(0, 60))} -> ${JSON.stringify(strip(c).slice(0, 60))}`);
      assert.equal(stripIdentityFields({ channel: c }).channel,
        "[redacted]", c.slice(0, 60));
      const joined = strip(`join ${c} today`);
      assert.ok(!joined.includes("victim")
        && !joined.includes("smith") && !joined.includes("jones")
        && !joined.includes("123"), `${c.slice(0, 60)} -> ${joined}`);
      assert.ok(joined.endsWith(" today"), joined);
    }
    // Bare adjective compounds stay prose.
    assert.equal(strip("lounge-victim today"), "lounge-victim today");
    assert.equal(strip("general-victim today"), "general-victim today");
    assert.equal(strip("public-library today"), "public-library today");
  });
  it("timeline oracle uniform for lounge/hub/cafe + legit", async () => {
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
      assert.ok(!stChannels.includes(c), `stats leaks ${c.slice(0, 60)}`);
      assert.equal((await h.get("search")(authed,
        { query: "hello", channels: [c] })).count, 0, `search ${c.slice(0, 60)}`);
      assert.equal((await h.get("recent")(authed,
        { channels: [c] })).count, 0, `recent ${c.slice(0, 60)}`);
    }
    db.close();
  });
});

describe("separators ◦/¦/⟪/❘/★, invisibles VS/musical", () => {
  const seps = ["◦", "¦", "⟪", "❘", "★", "☆", "◆", "■"];
  const invs = ["\u{E0100}", "\u{E01EF}", "\u{1D173}",
    "\u{1D17A}", "\u{E0041}"];
  it("separator shapes redact whole, legit compounds survive", () => {
    for (const sep of seps) {
      for (const t of [`victim${sep}smith`, `user${sep}123`,
        `general${sep}123`, `general${sep}victim`,
        `owner: victim${sep}smith`, `owner${sep}victim smith`,
        `journalist${sep}victim smith`,
        `join general${sep}123 today`,
        `mod-123${sep}smith`, `lounge${sep}123`]) {
        const out = strip(t);
        assert.ok(!out.includes("victim") && !out.includes("smith")
          && !out.includes("123"), `${t} -> ${out}`);
      }
      assert.equal(strip(`general${sep}aa`), `general${sep}aa`);
      assert.equal(strip(`general${sep}chat`), `general${sep}chat`);
    }
  });
  it("VS supplement/musical invisibles split names whole", () => {
    for (const inv of invs) {
      for (const t of [`owner: victim${inv}smith`,
        `owner: victim ${inv}smith`, `owner: victim${inv} smith`,
        `owner:${inv}victim smith`, `own${inv}er: victim smith`,
        `owner: vic${inv}tim smith`, `@victim${inv}smith`,
        `by victim${inv}smith`, `chat:victim${inv}smith`,
        `victim${inv}smith`, `general${inv}123`,
        `user${inv}123`, `journalist: victim${inv}smith`]) {
        const out = strip(t);
        for (const frag of ["victim", "smith", "tim", "123"]) {
          assert.ok(!out.includes(frag),
            `${JSON.stringify(t)} -> ${JSON.stringify(out)} leaks ${frag}`);
        }
      }
      assert.equal(strip(`general${inv}`), `general${inv}`);
    }
  });
  it("prose marker separators govern, essay discussed visible", () => {
    const cases = [];
    const visible = new Set();
    [...seps, ...invs].forEach((sep, i) => {
      for (const [m, bad, leg] of MARKERS) {
        cases.push([`${m}|${i}|bad`, prose(`zephyr\n${m}${sep}${bad}`)]);
        cases.push([`${m}|${i}|leg`, prose(`zephyr\n${m}${sep}${leg}`)]);
        visible.add(`${m}|${i}|leg`);
        cases.push([`${m}|${i}|bbad`,
          prose(`zephyr\n${m}\n\n${sep}${bad}`)]);
        cases.push([`${m}|${i}|bleg`,
          prose(`zephyr\n${m}\n\n${sep}${leg}`)]);
        visible.add(`${m}|${i}|bleg`);
      }
    });
    cases.push(["essay-sep",
      prose("zephyr essay visibility◦private discussed")]);
    visible.add("essay-sep");
    expectVisible(cases, visible, 80);
  });
});

describe("subkeys alpha/malformed roman/oh parity", () => {
  const keys = ["a", "b", "z", "aa", "ab", "ac", "ba", "zz",
    "qa", "xy", "il", "ic", "vx", "vl", "xm", "xd", "iix",
    "iiv", "xiiiv", "cmcm", "civil", "oh", "onepointoh",
    "ohpointfive", "pointoh", "ohpointoh", "twooh", "oneoh",
    "ohfive", "nought", "noughtpointfive", "threequarters",
    "twothirds", "fiveeighths", "seveneighths",
    "threefourths", "onepointohoh", "A", "AA", "AB", "IL",
    "VX", "OH", "OnePointOh", "ThreeQuarters"];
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
    for (const k of ["a", "aa", "ab", "il", "vx", "oh",
      "onepointoh", "threequarters", "twothirds"]) {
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

describe("blank arrows «</‹</»</CJK/⏎/NEL", () => {
  it("mixed/blank-line arrow chains govern; legit + essay visible", () => {
    const cases = [];
    const visible = new Set();
    const mids = ["\n\n«<", "\n\n‹<", "\n\n»<", "\n\n›<",
      "\n\n【<", "\n\n〔<", "\n\n〈<", "\n\n《<", "\n\n「<",
      "\n\n『<", "\n\n［<", "\n\n（<", "\n\n｛<", "\n\n〖<",
      "\n\n⟪<", "\n\n≪<", "\n\n<<", "\n\n【>", "\n\n〔>",
      "\n\n⏎>", "\n\n⏎", "\n\n⏎<", "⏎⏎>", "⏎>",
      "\u0085\u0085>", "\n\u0085>", "\n\n\u0085>",
      "\u0085\u0085«<", "\n\n«\n<", "\n\n« <", "\n\n【\n<",
      "\n\n«< ", "\n\n»< ", "\n\n«<<", "\n\n»><",
      "\n\n】<", "\u0085⏎>", "\n\n≪>"];
    for (const [m, bad, leg] of MARKERS) {
      mids.forEach((mid, i) => {
        cases.push([`${m}|${i}|bad`, prose(`zephyr\n${m}${mid}${bad}`)]);
        cases.push([`${m}|${i}|leg`, prose(`zephyr\n${m}${mid}${leg}`)]);
        visible.add(`${m}|${i}|leg`);
      });
    }
    for (const [id, s] of [
      ["essay-guil-lt", "zephyr essay visibility\n\n«<private discussed"],
      ["essay-cjk-lt", "zephyr essay visibility\n\n【<private discussed"],
      ["essay-ret", "zephyr essay visibility\n\n⏎private discussed"],
    ]) {
      cases.push([id, prose(s)]);
      visible.add(id);
    }
    expectVisible(cases, visible, 80);
  });
});

describe("legit sha256 digest preserved keys", () => {
  const hex = "0123456789abcdef".repeat(4);
  it("digest forms preserved under v/hash/digest/checksum/sha256", () => {
    for (const k of ["v", "hash", "digest", "checksum", "sha256"]) {
      for (const val of [hex, "sha256:" + hex, "SHA256:" + hex,
        "sha256=" + hex, "sha-256:" + hex, "sha256:" + hex.toUpperCase(),
        "sha256 " + hex]) {
        assert.deepEqual(stripIdentityFields({ [k]: val }),
          { [k]: val }, `${k} ${val.slice(0, 20)}`);
      }
      // Nested and embedded-JSON homes preserve too.
      assert.deepEqual(
        stripIdentityFields({ outer: { [k]: "sha256:" + hex } }),
        { outer: { [k]: "sha256:" + hex } }, k);
      assert.equal(
        stripIdentityFields({ v: JSON.stringify({ [k]: "sha256:" + hex }) }).v,
        JSON.stringify({ [k]: "sha256:" + hex }), k);
    }
    for (const k of ["v", "hash", "hashes", "digest",
      "checksum", "sha256"]) {
      assert.deepEqual(
        stripIdentityFields({ [k]: ["sha256:" + hex] }),
        { [k]: ["sha256:" + hex] }, k);
    }
    // A digest-shaped value with an identity tail, a short
    // hex, or a non-digest key still redacts.
    assert.ok(!strip("sha256:" + hex + " smith").includes("smith"));
    assert.notEqual(stripIdentityFields({ hash: "sha256:abc123" }).hash,
      "sha256:abc123");
    assert.equal(stripIdentityFields({ owner: "sha256:" + hex }).owner,
      undefined);
  });
});
