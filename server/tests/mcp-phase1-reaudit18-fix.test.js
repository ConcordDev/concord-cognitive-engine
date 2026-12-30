// MCP re-audit 18 fix pins: name tail uncapped surname scan
// (9/10/11-word, surname behind 7 legit words, legit long
// tails preserved), channel longer tail strip=redact +
// underscore shape + protected-token collision escape,
// pipe newline arrow + essay exemption narrow to arrow
// (structured pipe/=/colon govern), signed subkeys
// source/machine ((+1))/[+1_000] eq/pipe parity + legit
// visible, quarantine space bracket, tags nested
// array/object home fail-closed, vocab GoNode/NodeGo/
// GoRuntime/go + appleTV/googleHome/whoop/oura, CPU legit
// oversize oldest fairness + owner wall-deadline
// deterministic.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { searchDtus, getKindFacets } from "../lib/cross-lens-discovery.js";
import { gatherSourcesForQuery } from "../lib/expert-mode.js";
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
const LEGIT7 = "today announced hello meeting update question answer";
const LEGIT10 = LEGIT7 + " discussion support welcome";

describe("name tail uncapped surname scan, legit long tails", () => {
  it("9/10/11-word names redact whole at every head", () => {
    const heads = ["byline: @", "by @", "written by @", "@",
      "byline: ", "by ", "owner: ", "actor @ ", "actor;id: ",
      "chat:", "dm:", "actor -> ", "written by ", "owner "];
    for (const head of heads) {
      for (const tail of ["smith jones brown lee kim park cho han",
        "smith jones brown lee kim park cho han seo",
        "smith jones brown lee kim park cho han seo yoon"]) {
        const out = strip(`${head}victim ${tail}`);
        for (const w of ["victim", ...tail.split(" ")]) {
          assert.ok(!out.includes(w), `${head}victim ${tail} -> ${out}`);
        }
      }
    }
  });
  it("surname behind 7 legit words redacts, legit words survive", () => {
    for (const t of [
      `@victim ${LEGIT7} smith`, `@general ${LEGIT7} smith`,
      `@general ${LEGIT7} smith jones`,
      `by @victim ${LEGIT7} smith`, `owner victim ${LEGIT7} smith`,
      `chat:victim ${LEGIT7} smith`, `chat:general ${LEGIT7} smith`,
      `written by @general ${LEGIT7} smith`,
    ]) {
      const out = strip(t);
      for (const w of ["victim", "general", "smith", "jones"]) {
        assert.ok(!out.includes(w), `${t} -> ${out}`);
      }
      assert.ok(out.includes(LEGIT7), `${t} -> ${out}`);
    }
  });
  it("legit long tails preserved verbatim / legit words survive", () => {
    for (const t of [`@general ${LEGIT10}`, `by @general ${LEGIT10}`,
      `chat:general ${LEGIT10}`, `@general ${LEGIT7}`]) {
      assert.equal(strip(t), t, t);
    }
    const out = strip(`@victim ${LEGIT10}`);
    assert.ok(!out.includes("victim"), out);
    assert.ok(out.includes(LEGIT10), out);
  });
});

describe("channel longer tail, underscore, protected collision", () => {
  const bad = ["user-dev-team-x-y-z-a-b-c-d",
    "user_dev_team_x_y_z_a_b_c_d", "user/general/chat/x/y/z/a/b/c/d",
    "guest-dev-team-x-y-z-a-b-c-d-e-f", "private_dev_team_x_y_z_a_b",
    "u-dev-team-x-y-z-a-b-c-d-e", "member-dev-team-x-y-z-a-b-c"];
  const legit = ["user-general-chat", "member_general_chat",
    "user/general-chat", "guest-general-chat"];
  it("strip text = redact, field redacted, legit preserved", () => {
    for (const c of legit) {
      assert.equal(redactChannelName(c), c, c);
      assert.equal(strip(c), c, c);
    }
    for (const c of bad) {
      assert.notEqual(redactChannelName(c), c, c);
      assert.equal(stripIdentityFields({ channel: c }).channel,
        "[redacted]", c);
      assert.equal(strip(c), redactChannelName(c), `${c} -> ${strip(c)}`);
      assert.ok(!strip(c).includes("dev"), c);
    }
  });
  it("user literal protected-token shape is never substituted", () => {
    for (const t of [
      "user-general-chat \u00010\u0001 end",
      "\u00010\u0001 user-general-chat",
      "user-general-chat member-general-chat \u00011\u0001 \u00010\u0001",
      "member_general_chat \u00010\u0001 user-general-chat",
    ]) {
      assert.equal(strip(t), t, JSON.stringify(t));
    }
  });
  it("timeline oracle uniform for longer tails + legit", async () => {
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
    }
    db.close();
  });
});

describe("pipe newline arrow, essay exemption narrow to arrow", () => {
  it("newline arrow governs; essay pipe/=/colon govern, arrow exempt", () => {
    const cases = [];
    const visible = new Set();
    const bad = [
      "zephyr\nvisibility\n→private", "zephyr\nvisibility\n→ private",
      "zephyr\nvisibility \n→private", "zephyr\nvisibility\n→\nprivate",
      "zephyr\nsource\n→user", "zephyr\nmachine\n→code",
      "zephyr\nscope\n→personal", "zephyr\na|visibility\n→private",
      "zephyr essay visibility|private discussed",
      "zephyr essay a|visibility|private discussed",
      "zephyr essay visibility | private discussed",
      "zephyr essay visibility=private discussed",
      "zephyr essay visibility = private discussed",
      "zephyr essay visibility:private discussed",
      "zephyr essay visibility: private discussed",
      "zephyr essay source=user discussed",
      "zephyr essay machine=code discussed",
      "zephyr essay a|source|user discussed",
      "zephyr essay scope: personal discussed",
    ];
    const legit = [
      "zephyr\nvisibility\n→public", "zephyr\nsource\n→system",
      "zephyr\nmachine\n→node",
      "zephyr essay visibility→private discussed",
      "zephyr essay visibility → private discussed",
      "zephyr essay visibility|public discussed",
      "zephyr essay visibility=public discussed",
      "zephyr essay visibility: public discussed",
      "zephyr essay we discussed visibility: private in class today",
      "zephyr essay a|b|visibility|private discussed today",
    ];
    bad.forEach((s, j) => cases.push([`b${j}`, prose(s)]));
    legit.forEach((s, j) => {
      cases.push([`l${j}`, prose(s)]);
      visible.add(`l${j}`);
    });
    expectVisible(cases, visible);
  });
});

describe("signed subkeys ((+1))/[+1_000] eq/pipe parity", () => {
  it("source/machine + every marker hide bad, legit visible", () => {
    const markers = [["visibility", "private", "public"],
      ["scope", "personal", "global"], ["status", "draft", "published"],
      ["privacy", "private", "public"], ["source", "user", "system"],
      ["machine", "code", "node"]];
    const subs = ["((+1))", "[+1_000]", "((+ 1))", "[+1_000.0]",
      "[(+1_000)]", "((+1_000))", "[ +1_000 ]", "(( -1 ))", "[+1_0]"];
    const cases = [];
    const visible = new Set();
    for (const [m, v, leg] of markers) {
      for (const sub of subs) {
        cases.push([`${m}${sub}=bad`, prose(`zephyr\n${m}${sub}=${v}`)]);
        cases.push([`${m}${sub}|bad`, prose(`zephyr\na|${m}${sub}|${v}`)]);
        cases.push([`${m}${sub}=leg`, prose(`zephyr\n${m}${sub}=${leg}`)]);
        cases.push([`${m}${sub}|leg`, prose(`zephyr\na|${m}${sub}|${leg}`)]);
        visible.add(`${m}${sub}=leg`);
        visible.add(`${m}${sub}|leg`);
      }
    }
    expectVisible(cases, visible);
  });
});

describe("quarantine space bracket", () => {
  it("space before bracket/quote reason hides any home/size; zone legit", () => {
    const bad = ["quarantine [reason]", "quarantine (reason)",
      "quarantine {reason}", "quarantine <reason>",
      "quarantine \"reason\"", "quarantine 'reason'",
      "quarantine  [reason]", "quarantine\t[reason]"];
    const legit = ["quarantine-zone", "quarantine-zone-x",
      "quarantinezone", "quarantined", "quarantine", "quarantine zone"];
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
      cases.push(["okblob-" + tag, {
        data: `{"scope":"global","visibility":"public","tags":${JSON.stringify([tag])},"human":{"summary":"zephyr"}}`,
      }]);
      visible.add("ok-" + tag); visible.add("okblob-" + tag);
    }
    expectVisible(cases, visible, 6);
  });
});

describe("tags nested array/object home fail-closed", () => {
  it("nested element fails closed small/big/blob/meta/facets; legit visible", () => {
    const shapes = {
      nestArr: [["quality:x"]], nestArr2: [[["quality:x"]]],
      nestObj: [{ a: "quality:x" }], nestTagObj: [{ tag: "quality:x" }],
      nestArrObj: [[{ a: 1 }]], nestObjArr: [{ a: [1] }],
      emptyArr: [[]], emptyObj: [{}], nestNull: [[null]],
      legit: ["quality:x"], nullv: [null, "quality:x"],
    };
    const cases = [];
    const visible = new Set();
    for (const [name, tags] of Object.entries(shapes)) {
      cases.push([name + "-small", { data: PUB, tags_json: JSON.stringify(tags) }]);
      cases.push([name + "-big",
        { data: PUB, tags_json: JSON.stringify([...tags, "pad" + pad(300000)]) }]);
      cases.push([name + "-blob", {
        data: `{"scope":"global","visibility":"public","tags":${JSON.stringify(tags)},"human":{"summary":"zephyr"}}`,
      }]);
      cases.push([name + "-meta",
        { data: PUB, metadata_json: JSON.stringify({ tags }) }]);
      if (name === "legit" || name === "nullv") {
        for (const suf of ["small", "big", "blob", "meta"]) {
          visible.add(`${name}-${suf}`);
        }
      }
    }
    expectVisible(cases, visible, 6);
    const db = mkDb(cases);
    const kinds = getKindFacets(db, null).map((f) => f.kind);
    assert.ok(kinds.includes("kind-legit-big"), `facets ${kinds}`);
    assert.ok(!kinds.includes("kind-nestArr-big"), `facets ${kinds}`);
    assert.ok(!kinds.includes("kind-nestObj-big"), `facets ${kinds}`);
    db.close();
  });
});

describe("vocab Go / appleTV / googleHome / whoop / oura", () => {
  it("legit machine/source visible; identity compounds hide", () => {
    const mach = ["GoNode", "NodeGo", "GoRuntime", "go", "Go",
      "goNode", "nodeGo", "GoEngine", "RuntimeGo", "gonode"];
    const src = ["appleTV", "googleHome", "whoop", "oura",
      "appleTv", "googlehome", "whoopFeed", "ouraFeed",
      "appleTVFeed", "googleHomeFeed", "Whoop", "Oura"];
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
    for (const v of ["userGo", "goUser", "appleUser", "whoopUser",
      "ouraUser", "privateGo", "codeGo", "googleUser", "tvUser",
      "homeUser"]) {
      cases.push([`src-${v}`, { data: NEUT(`"source":${JSON.stringify(v)}`) }]);
      cases.push([`mach-${v}`, { data: NEUT(`"machine":${JSON.stringify(v)}`) }]);
    }
    expectVisible(cases, visible);
  });
});

describe("CPU legit oversize oldest fairness, owner deterministic", () => {
  it("oldest legit oversize served amid flood, counts deterministic", () => {
    const flood = () => prose(
      "zephyr\n" + ("<!--" + pad(500) + "-->\n").repeat(2000));
    const legitBig = {
      data: JSON.stringify({ scope: "global", visibility: "public",
        human: { summary: "zephyr" },
        items: Array.from({ length: 60000 }, (_, i) => i) }),
    };
    for (const order of ["fwd", "rev"]) {
      let cases = Array.from({ length: 24 }, (_, i) => ["r" + i, {
        ...flood(),
        created_at: `2026-01-01T01:${String(i).padStart(2, "0")}:00`,
      }]);
      if (order === "rev") cases.reverse();
      cases.push(["legit", { ...legitBig, created_at: "2026-01-01T00:00:00" }]);
      const db = mkDb(cases);
      const counts = { anon: [], owner: [] };
      const trunc = { anon: [], owner: [] };
      for (let run = 0; run < 3; run++) {
        for (const [who, key] of [[null, "anon"], ["victim", "owner"]]) {
          const t0 = Date.now();
          const s = searchDtus(db, "zephyr", { requesterId: who, limit: 100 });
          assert.ok(Date.now() - t0 < 8000, `search ${Date.now() - t0}ms`);
          assert.ok(s.results.some((r) => r.id === "legit"),
            `${order} ${key} run${run} oldest legit oversize served`);
          if (key === "anon") {
            assert.equal(s.truncated, true, `${order} anon truncated`);
          }
          trunc[key].push(s.truncated);
          counts[key].push(s.results.length);
        }
      }
      for (const key of ["anon", "owner"]) {
        assert.ok(counts[key].every((n) => n === counts[key][0]),
          `${order} ${key} counts deterministic: ${counts[key]}`);
        assert.ok(trunc[key].every((n) => n === trunc[key][0]),
          `${order} ${key} truncated deterministic: ${trunc[key]}`);
      }
      const e = gatherSourcesForQuery(db,
        { query: "zephyr", userId: null, limit: 8 });
      assert.ok(e.some((r) => r.id === "legit"), "expert oldest legit");
      assert.equal(e.truncated, true, "expert truncated");
      const eo = gatherSourcesForQuery(db,
        { query: "zephyr", userId: "victim", limit: 8 });
      assert.ok(eo.some((r) => r.id === "legit"), "expert owner oldest legit");
      db.close();
    }
  });
  it("owner dense corpus served count deterministic, bounded", () => {
    const dense = (i) => ({
      data: JSON.stringify({ scope: "global", visibility: "public",
        human: { summary: "zephyr" },
        ...Object.fromEntries(Array.from({ length: 20000 },
          (_, k) => ["k" + k + "_" + i, k])) }),
      created_at: `2026-01-01T01:${String(i % 60).padStart(2, "0")}:00`,
    });
    const cases = Array.from({ length: 40 }, (_, i) => ["d" + i, dense(i)]);
    const db = mkDb(cases);
    const counts = [];
    for (let run = 0; run < 3; run++) {
      const t0 = Date.now();
      const s = searchDtus(db, "zephyr",
        { requesterId: "victim", limit: 100 });
      assert.ok(Date.now() - t0 < 8000, `owner dense ${Date.now() - t0}ms`);
      assert.equal(s.truncated, true, "owner dense truncated");
      counts.push(s.results.length);
    }
    assert.ok(counts.every((n) => n === counts[0]),
      `owner dense counts deterministic: ${counts}`);
    db.close();
  });
});
