// MCP re-audit 10 fix pins: padded keys any pad char, structural
// status/scope/source/machine/world vocabulary, channel first
// segment any separator, strip by-verbs/owner/alternating/bare/
// email/roots, prose u-tag/dl/dash/bracket/link/td/XML/meta/
// namespace/paren/source-type forms, padval quarantine split,
// nested source/machine parity, CPU quote-flood accounting.
//
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { searchDtus } from "../lib/cross-lens-discovery.js";
import { verifyClaim } from "../lib/reason-verify.js";
import { stripIdentityFields, isIdentityFieldKey, redactChannelName }
  from "../lib/mcp-public-tools.js";
import { dtuCandidateFromRow, privateDtuHiddenFrom }
  from "../lib/dtu-read-access.js";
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
const verify = (db, id, who) => verifyClaim(db, {
  claim: "z", citationIds: [id], requesterId: who,
  anonymous: who === null, useCouncil: false, useProof: false,
});
const big = (head, inner) =>
  `{${head},"pad":"${pad(300000)}",${inner},"human":{"summary":"zephyr"}}`;
const small = (head, inner) => `{${head},${inner},"human":{"summary":"zephyr"}}`;
const PUB = `"scope":"global","visibility":"public"`;
const NEUT = `"scope":"global"`;
const hidden = (data, who = null) => privateDtuHiddenFrom(
  dtuCandidateFromRow({ data, creator_id: "victim", owner_user_id: "victim" }), who);

describe("padded keys >=8192 any pad, internal invisibles, parity", () => {
  const pads = [
    ["bang", "!".repeat(9000)], ["dot", ".".repeat(9000)],
    ["comb", "\u0301".repeat(9000)], ["bidi", "\u202a".repeat(9000)],
    ["lrm", "\u200e".repeat(9000)], ["tag", "\u{E0001}".repeat(9000)],
    ["vs", "\ufe0f".repeat(9000)], ["vssup", "\u{E0100}".repeat(9000)],
    ["slash", "/".repeat(9000)], ["colon", ":".repeat(9000)],
    ["mixed", "!.\u202a\u0301".repeat(3000)],
  ];
  it("all marker keys hide big+small, owner reads", () => {
    const cases = [];
    for (const [name, p] of pads) {
      const forms = [
        [`vis-${name}`, PUB, `${JSON.stringify("visibility" + p)}:"private"`],
        [`scope-${name}`, PUB, `${JSON.stringify("scope" + p)}:"closed"`],
        [`status-${name}`, PUB, `${JSON.stringify("status" + p)}:"closed"`],
        [`tags-${name}`, PUB, `${JSON.stringify("tags" + p)}:["quarantine:x"]`],
        [`src-${name}`, NEUT, `${JSON.stringify("source" + p)}:"human"`],
        [`mach-${name}`, NEUT, `${JSON.stringify("machine" + p)}:"code"`],
        [`machk-${name}`, NEUT, `${JSON.stringify("machine_kind" + p)}:"snippet"`],
        [`kind-${name}`, NEUT, `"machine":{${JSON.stringify("kind" + p)}:"code"}`],
        [`type-${name}`, NEUT, `"source":{${JSON.stringify("type" + p)}:"human"}`],
      ];
      for (const [id, head, inner] of forms) {
        cases.push([`b-${id}`, { data: big(head, inner) }]);
        cases.push([`s-${id}`, { data: small(head, inner) }]);
      }
    }
    // Escaped pads (JSON \uXXXX spellings of punctuation/invisibles).
    for (const [name, esc] of [["escbang", "\\u0021"], ["escbidi", "\\u202a"],
      ["esccomb", "\\u0301"], ["escdot", "\\u002e"]]) {
      const inner = `"visibility${esc.repeat(9000)}":"private"`;
      cases.push([`b-${name}`, { data: big(PUB, inner) }]);
      cases.push([`s-${name}`, { data: small(PUB, inner) }]);
    }
    cases.push(["ok", { data: big(PUB, `"x":1`) }]);
    // Chunked: search surface caps at 100 results.
    for (let at = 0; at < cases.length; at += 80) {
      const chunk = cases.slice(at, at + 80);
      const db = mkDb(chunk);
      assert.deepEqual(searchIds(db, null),
        chunk.some(([id]) => id === "ok") ? ["ok"] : []);
      assert.deepEqual(searchIds(db, "attacker"),
        chunk.some(([id]) => id === "ok") ? ["ok"] : []);
      assert.equal(searchIds(db, "victim").length, chunk.length);
      db.close();
    }
  });
  it("padded owner keys any pad: owner reads own big+small", () => {
    for (const [, p] of pads) {
      for (const make of [big, small]) {
        const data = make(`"scope":"personal"`,
          `${JSON.stringify("owner_id" + p)}:"victim"`);
        const cand = dtuCandidateFromRow(
          { data, creator_id: null, owner_user_id: null });
        assert.equal(privateDtuHiddenFrom(cand, null), true);
        assert.equal(privateDtuHiddenFrom(cand, "victim"), false);
        assert.equal(privateDtuHiddenFrom(cand, "attacker"), true);
      }
    }
    const esc = small(`"scope":"personal"`,
      `"owner_id${"\\u0021".repeat(9000)}":"victim"`);
    const cand = dtuCandidateFromRow({ data: esc, creator_id: null, owner_user_id: null });
    assert.equal(privateDtuHiddenFrom(cand, "victim"), false);
  });
  it("internal invisibles/combining/bidi/tag fold in small keys", () => {
    for (const k of ["vis\u0301ibility", "vis\u202aibility", "vis\u200eibility",
      "vis\u2066ibility", "vis\u{E0001}ibility", "vis\u{E0100}ibility",
      "vis\ufe0fibility", "vis!!!!ibility", "sco\u202ape", "sta\u{E0001}tus"]) {
      const val = k.includes("sco") || k.includes("sta") ? "closed" : "private";
      assert.equal(hidden(small(PUB, `${JSON.stringify(k)}:"${val}"`)), true, k);
      assert.equal(hidden(big(PUB, `${JSON.stringify(k)}:"${val}"`)), true, `big ${k}`);
    }
  });
});

describe("structural vocabulary status/scope/source/machine", () => {
  const restrictive = ["closed", "friends", "friends-only", "member",
    "members-only", "invite", "invite-only", "password", "protected",
    "gated", "paywall", "premium", "subscriber", "registered", "admin",
    "staff", "authenticated", "login", "banana", "pending", "completed",
    "unlisted", "internal", "private", "hidden"];
  const legit = ["public", "active", "live", "open", "published", "global",
    "visible", "public-world", "open-world"];
  it("unknown/non-public status+scope hide vs public; legit visible", () => {
    const cases = [];
    for (const v of restrictive) {
      cases.push([`st-${v}`, { data: small(PUB, `"status":"${v}"`) }]);
      cases.push([`sc-${v}`, { data: small(PUB, `"scope":"${v}"`) }]);
      cases.push([`stb-${v}`, { data: big(PUB, `"status":"${v}"`) }]);
    }
    for (const v of legit) {
      cases.push([`ok-st-${v}`, { data: small(PUB, `"status":"${v}"`) }]);
      cases.push([`ok-sc-${v}`, { data: small(PUB, `"scope":"${v}"`) }]);
    }
    // Personal/local scope stays soft: published exempts.
    cases.push(["ok-personal-pub", { data: small(PUB, `"scope":"personal"`) }]);
    cases.push(["ok", { data: small(PUB, `"x":1`) }]);
    const db = mkDb(cases);
    const want = cases.map(([id]) => id).filter((id) => id.startsWith("ok")).sort();
    assert.deepEqual(searchIds(db, null), want);
    assert.equal(searchIds(db, "victim").length, cases.length);
    db.close();
    // Column status/scope same vocabulary.
    assert.equal(privateDtuHiddenFrom(dtuCandidateFromRow(
      { data: small(PUB, `"x":1`), status: "closed",
        creator_id: "victim", owner_user_id: "victim" }), null), true);
    assert.equal(privateDtuHiddenFrom(dtuCandidateFromRow(
      { data: small(PUB, `"x":1`), status: "active",
        creator_id: "victim", owner_user_id: "victim" }), null), false);
  });
  it("source human/etc and machine code/etc restrict (soft)", () => {
    const cases = [];
    for (const v of ["human", "person", "member", "author", "creator",
      "manual", "uploaded", "end-user", "personal", "private", "user",
      "human-made", "authored"]) {
      cases.push([`src-${v}`, { data: small(NEUT, `"source":"${v}"`) }]);
      cases.push([`srcb-${v}`, { data: big(NEUT, `"source":"${v}"`) }]);
    }
    for (const v of ["code", "snippet", "user-code", "private-code",
      "snapshot", "code_snapshot", "code_snippet"]) {
      cases.push([`mach-${v}`, { data: small(NEUT, `"machine":"${v}"`) }]);
      cases.push([`machb-${v}`, { data: big(NEUT, `"machine":"${v}"`) }]);
    }
    for (const v of ["system", "feed", "api", "import", "machine", "model"]) {
      cases.push([`ok-src-${v}`, { data: small(NEUT, `"source":"${v}"`) }]);
    }
    for (const v of ["model", "system", "solver", "compute"]) {
      cases.push([`ok-mach-${v}`, { data: small(NEUT, `"machine":"${v}"`) }]);
    }
    cases.push(["ok", { data: small(NEUT, `"x":1`) }]);
    const db = mkDb(cases);
    const want = cases.map(([id]) => id).filter((id) => id.startsWith("ok")).sort();
    assert.deepEqual(searchIds(db, null), want);
    assert.equal(searchIds(db, "victim").length, cases.length);
    db.close();
  });
  it("prose status active/live visible, closed hides", () => {
    const mk = (id, content) => [id, { type: "text", content_type: "text", content }];
    const db = mkDb([
      mk("p-active", "zephyr\nstatus: active"),
      mk("p-live", "zephyr\nstatus: live"),
      mk("p-visible", "zephyr\nstatus: visible"),
      mk("p-closed", "zephyr\nstatus: closed"),
      mk("p-scope-closed", "zephyr\nscope: closed"),
    ]);
    assert.deepEqual(searchIds(db, null), ["p-active", "p-live", "p-visible"]);
    db.close();
  });
});

function timelineDb() {
  const db = new Database(":memory:");
  const now = Math.floor(Date.now() / 1000);
  db.exec(`CREATE TABLE event_timeline_log (id INTEGER, channel TEXT, world_id TEXT,
      actor_kind TEXT, actor_id TEXT, payload_json TEXT, created_at INTEGER);
    CREATE TABLE dtus (id TEXT, type TEXT, title TEXT, data TEXT, body_json TEXT,
      content TEXT, creator_id TEXT, tier TEXT, created_at TEXT);
    CREATE TABLE worlds (id TEXT, status TEXT, visibility TEXT, owner_id TEXT);
    CREATE TABLE ugc_worlds (world_id TEXT, status TEXT, visibility TEXT, author_user_id TEXT);`);
  return { db, now, ins: db.prepare("INSERT INTO event_timeline_log VALUES (?,?,?,?,?,?,?)") };
}
function timelineHandlers() {
  const h = new Map();
  registerEventTimelineMacros((d, a, fn) => h.set(a, fn), { listRecent, stats });
  return h;
}

describe("channel first segment any separator redact whole + oracle", () => {
  const seps = [".", ":", ";", "/", "\\", "|", "#", "~", "+", "&", ",",
    '"', "'", " ", "-", "_", "@", "=", "<", ">", "(", ")", "[", "]",
    "{", "}", "*", "%", "$", "!", "?", "\t", "\r", "\n", "：", "／", "·"];
  const bad = seps.map((s) => `victim${s}smith`);
  const legit = ["general,chat", "chat,general", "chat:message", "general",
    "chan:aa", "support:general"];
  it("redact whole, legit preserved", () => {
    for (const c of bad) {
      const out = redactChannelName(c);
      assert.ok(!out.includes("victim") && !out.includes("smith"),
        `${JSON.stringify(c)} -> ${out}`);
    }
    for (const c of legit) assert.equal(redactChannelName(c), c, c);
  });
  it("stats/search/recent/export oracle uniform", async () => {
    const { db, now, ins } = timelineDb();
    [...bad, ...legit].forEach((c, i) =>
      ins.run(i + 1, c, null, "user", "victim",
        JSON.stringify({ text: "hello" }), now));
    const h = timelineHandlers();
    const authed = { db, actor: { userId: "attacker" } };
    const st = await h.get("stats")(authed, {});
    assert.ok(!JSON.stringify(st).includes("victim"), JSON.stringify(st.channels));
    assert.ok(!JSON.stringify(st).includes("smith"), "smith redacted");
    for (const c of legit) {
      assert.equal((await h.get("search")(authed,
        { query: "hello", channels: [c] })).count, 1, c);
    }
    for (const c of bad) {
      assert.equal((await h.get("search")(authed,
        { query: "hello", channels: [c] })).count, 0, `search ${JSON.stringify(c)}`);
      assert.equal((await h.get("stats")(authed,
        { channels: [c] })).total, 0, `stats ${JSON.stringify(c)}`);
      assert.equal((await h.get("recent")(authed,
        { channels: [c] })).count, 0, `recent ${JSON.stringify(c)}`);
    }
    db.close();
  });
});

describe("world status structural + cross-table most-restrictive", () => {
  it("unknown/closed/etc hide vs public; legit visible; conflict hides", async () => {
    const { db, now, ins } = timelineDb();
    const hard = ["closed", "friends", "member", "invite", "password",
      "protected", "gated", "paywall", "premium", "subscriber",
      "registered", "admin", "staff", "authenticated", "login", "banana"];
    const legit = ["public", "active", "live", "open", "published",
      "global", "visible", "public-world", "open-world", "draft"];
    let i = 0;
    const add = (wid, status, visibility, ugc) => {
      db.prepare("INSERT INTO worlds VALUES (?,?,?,'victim')")
        .run(wid, status, visibility);
      if (ugc) {
        db.prepare("INSERT INTO ugc_worlds VALUES (?,?,?,'victim')")
          .run(wid, ugc[0], ugc[1]);
      }
      ins.run(++i, "chat:message", wid, "user", "victim",
        JSON.stringify({ text: "worldneedle " + wid }), now);
    };
    hard.forEach((s, j) => add("wh" + j, s, "public"));
    legit.forEach((s, j) => add("wl" + j, s, "public"));
    // Cross-table conflict: public in one, restrictive/unknown in other.
    add("wc1", "public", "public", ["closed", "public"]);
    add("wc2", "active", "public", ["public", "friends"]);
    add("wc3", "banana", "public", ["public", "public"]);
    add("wc4", "public", "closed", ["public", "public"]);
    add("wok", "public", "public", ["active", "public"]);
    const h = timelineHandlers();
    const authed = { db, actor: { userId: "attacker" } };
    for (let j = 0; j < hard.length; j++) {
      assert.equal((await h.get("search")(authed,
        { query: "worldneedle", worldId: "wh" + j })).count, 0, hard[j]);
      assert.equal((await h.get("stats")(authed,
        { worldId: "wh" + j })).total, 0, `stats ${hard[j]}`);
    }
    for (let j = 0; j < legit.length; j++) {
      assert.equal((await h.get("search")(authed,
        { query: "worldneedle", worldId: "wl" + j })).count, 1, legit[j]);
    }
    for (const wid of ["wc1", "wc2", "wc3", "wc4"]) {
      assert.equal((await h.get("search")(authed,
        { query: "worldneedle", worldId: wid })).count, 0, wid);
    }
    assert.equal((await h.get("search")(authed,
      { query: "worldneedle", worldId: "wok" })).count, 1, "wok");
    db.close();
  });
});

describe("strip by-verbs, owner/author, alternating, bare, email, roots", () => {
  it("any verb+by+name, owner/author two-word, alternating chat/dm", () => {
    const texts = ["danced by victim smith", "glorped by victim smith",
      "sung by victim smith", "runs by victim smith", "danced by victim",
      "owner: victim smith", "author: victim smith",
      "owner victim smith", "author victim smith",
      "creator: victim smith", "chat dm chat dm victim",
      "dm chat dm victim", "chat dm victim", "dm chat victim",
      "room dm room victim"];
    for (const t of texts) {
      const out = stripIdentityFields({ v: t }).v;
      assert.ok(!out.includes("victim") && !out.includes("smith"),
        `${t} -> ${out}`);
    }
    // Hint gate: by-verb form buried in a huge string still redacts.
    const huge = `${pad(300000, "a ")} danced by victim smith ${pad(1000, "b ")}`;
    const outHuge = stripIdentityFields({ v: huge }).v;
    assert.ok(!outHuge.includes("victim"), "huge by-verb");
    for (const t of ["hosted by Aurora", "created by Aurora",
      "step by step guide", "written by hand", "user guide",
      "chat dm general", "dm chat general"]) {
      assert.equal(stripIdentityFields({ v: t }).v, t, `legit ${t}`);
    }
  });
  it("bare separators, fullwidth @, @ space, dm;/dm=, actor;id", () => {
    const texts = ["\uff20victim", "@ victim", "dm;victim", "dm=victim",
      "chat;victim", "chat=victim", "actor;id: victim", "actor=id: victim",
      "user;id: victim", "owner;id: victim"];
    for (const t of texts) {
      const out = stripIdentityFields({ v: t }).v;
      assert.ok(!out.includes("victim"), `${JSON.stringify(t)} -> ${out}`);
    }
    for (const t of ["\uff20general", "@ general", "dm;general",
      "dm=general"]) {
      // Legit label survives.
      const out = stripIdentityFields({ v: t }).v;
      assert.ok(out.includes("general"), `legit ${t} -> ${out}`);
    }
  });
  it("email no-semicolon entity and LRM redact", () => {
    const texts = ["alice&#64example.com", "alice&#x40example.com",
      "alice&#64;example&#46com", "alice@example&#46com",
      "alice\u200e@example.com", "alice@\u200eexample.com",
      "ali\u200ece@example.com", "alice@example\u200e.com",
      "alice\u200f@example.com"];
    for (const t of texts) {
      const out = stripIdentityFields({ v: t }).v;
      assert.ok(!out.includes("alice") && !out.includes("example")
        && !out.includes("xample"), `${JSON.stringify(t)} -> ${out}`);
    }
  });
  it("glued roots strip; taxidermy legit", () => {
    const keys = ["heartcondition", "mentalillness", "healthcondition",
      "bankaccount", "heartCondition", "mentalIllness",
      "healthCondition", "bankAccount"];
    const payload = { text: "hi" };
    for (const k of keys) payload[k] = "VICTIMVAL";
    assert.deepEqual(Object.keys(stripIdentityFields(payload)), ["text"]);
    for (const k of keys) assert.equal(isIdentityFieldKey(k), true, k);
    for (const k of ["taxidermy", "biography", "geography", "title"]) {
      assert.equal(isIdentityFieldKey(k), false, `legit ${k}`);
      assert.equal(stripIdentityFields({ [k]: "Aurora" })[k], "Aurora", k);
    }
  });
});

describe("prose structural forms, essay preserved", () => {
  const mk = (id, content) => [id, { type: "text", content_type: "text", content }];
  const cases = [
    mk("p-utag", "zephyr\n<u>visibility</u>: private"),
    mk("p-btag", "zephyr\n<b>visibility</b>: private"),
    mk("p-dl", "zephyr\nvisibility\n: private"),
    mk("p-dl-html", "zephyr\n<dl><dt>visibility</dt><dd>private</dd></dl>"),
    mk("p-dash-em", "zephyr\nvisibility \u2014 private"),
    mk("p-dash-en", "zephyr\nvisibility \u2013 private"),
    mk("p-dash-hy", "zephyr\nvisibility - private"),
    mk("p-dash-nospace", "zephyr\nvisibility\u2014private"),
    mk("p-arrow-nospace", "zephyr\nvisibility->private"),
    mk("p-bracket", "zephyr\n[visibility] private"),
    mk("p-bracket2", "zephyr\n[visibility: private]"),
    mk("p-link", "zephyr\n[visibility](private)"),
    mk("p-td", "zephyr\n<td>visibility</td><td>private</td>"),
    mk("p-tr-td", "zephyr\n<tr><td>visibility</td><td>private</td></tr>"),
    mk("p-xmlattr", 'zephyr\n<x visibility="private"/>'),
    mk("p-meta", 'zephyr\n<meta name="visibility" content="private">'),
    mk("p-meta-rev", 'zephyr\n<meta content="private" name="visibility">'),
    mk("p-meta-prop", 'zephyr\n<meta property="visibility" content="private">'),
    mk("p-nested", "zephyr\n<div><span><visibility>private</visibility></span></div>"),
    mk("p-nested-em", "zephyr\n**_visibility_**: private"),
    mk("p-ns", "zephyr\n<ns:visibility>private</ns:visibility>"),
    mk("p-ns2", "zephyr\nns:visibility: private"),
    mk("p-paren", "zephyr\nvisibility: (private)"),
    mk("p-paren-machine", "zephyr\nmachine: (kind: code_snippet)"),
    mk("p-paren-tags", "zephyr\ntags: (quarantine:x)"),
    mk("p-source-type", "zephyr\nsource type=user"),
    mk("p-source-type2", "zephyr\nsource: type=user"),
    mk("p-source-paren", "zephyr\nsource (type: user)"),
    mk("p-machine-kind", "zephyr\nmachine kind=code_snippet"),
    mk("p-essay", "zephyr essay we discussed visibility: private in class today"),
    mk("p-essay-dash", "zephyr essay we discussed visibility \u2014 private in class"),
    mk("p-essay-utag", "zephyr essay we discussed <u>visibility</u>: private in class"),
    mk("p-legit", "zephyr open prose with no markers\n"),
  ];
  it("structured hide anon; essay/legit visible; owner reads", async () => {
    const db = mkDb(cases);
    assert.deepEqual(searchIds(db, null),
      ["p-essay", "p-essay-dash", "p-essay-utag", "p-legit"]);
    for (const [id] of cases.slice(0, 29)) {
      assert.equal((await verify(db, id, null)).citationsResolved, 0, id);
      assert.equal((await verify(db, id, "victim")).citationsResolved, 1, `owner ${id}`);
    }
    db.close();
  });
});

describe("padval quarantine split + nested source/machine parity", () => {
  const P = pad(9000, " ");
  it("quarantine split punctuation/ZWSP/escaped/chunk overlap hides", () => {
    const forms = [
      ["q-punct", `"tags":["q.u.a.r.a.n.t.i.n.e:x${P}"]`],
      ["q-zwsp", `"tags":["quar\u200bantine:x${P}"]`],
      ["q-esc", `"tags":["\\u0071uarantine:x${P}"]`],
      ["q-split-pad", `"tags":["quaran${P}tine:x"]`],
      // Split letters straddling the 64KB chunk boundary with
      // >overlap punctuation between letters.
      ["q-chunk", `"tags":["${pad(65400, " ")}q${pad(2000, ".")}uarantine:x${P}"]`],
      ["q-chunk-zwsp", `"tags":["${pad(65400, " ")}quar${"\u200b".repeat(2000)}antine:x${P}"]`],
      ["q-chunk-esc", `"tags":["${pad(65530, " ")}\\u0071uarantine:x${P}"]`],
    ];
    const cases = [];
    for (const [id, inner] of forms) {
      cases.push([`b-${id}`, { data: big(PUB, inner) }]);
      cases.push([`s-${id}`, { data: small(PUB, inner) }]);
    }
    cases.push(["ok-tagpad", { data: big(PUB, `"tags":["${pad(9000)}"]`) }]);
    cases.push(["ok", { data: big(PUB, `"x":1`) }]);
    const db = mkDb(cases);
    assert.deepEqual(searchIds(db, null), ["ok", "ok-tagpad"]);
    assert.equal(searchIds(db, "victim").length, cases.length);
    db.close();
  });
  it("nested source/machine a.type/kind small+big parity", () => {
    const forms = [
      `"source":{"a":{"type":"user"}}`,
      `"source":{"a.type":"user"}`,
      `"source":{"a":{"b":{"kind":"human"}}}`,
      `"machine":{"a":{"kind":"code_snippet"}}`,
      `"machine":{"a.kind":"code_snippet"}`,
      `"machine":{"a":{"b":{"type":"code"}}}`,
    ];
    const cases = [];
    forms.forEach((inner, j) => {
      cases.push([`s-nest${j}`, { data: small(NEUT, inner) }]);
      cases.push([`b-nest${j}`, { data: big(NEUT, inner) }]);
    });
    cases.push(["ok", { data: small(NEUT, `"x":1`) }]);
    const db = mkDb(cases);
    assert.deepEqual(searchIds(db, null), ["ok"]);
    assert.equal(searchIds(db, "victim").length, cases.length);
    db.close();
  });
});

describe("CPU prose quote flood work accounting starved fail-closed", () => {
  it("starved quote flood deadline-exceeded + hidden; fresh visible", () => {
    const flood = "zephyr " + '"'.repeat(400000);
    const starved = dtuCandidateFromRow(
      { content: flood, content_type: "text",
        creator_id: "victim", owner_user_id: "victim" },
      undefined, { workBudget: { bytes: 1e12, tokens: 10 } });
    assert.equal(starved._deadlineExceeded, true);
    assert.equal(privateDtuHiddenFrom(starved, null), true);
    assert.equal(privateDtuHiddenFrom(starved, "victim"), false);
    const t0 = Date.now();
    const fresh = dtuCandidateFromRow(
      { content: flood, content_type: "text",
        creator_id: "victim", owner_user_id: "victim" });
    assert.ok(Date.now() - t0 < 5000, `quote flood ${Date.now() - t0}ms`);
    assert.equal(privateDtuHiddenFrom(fresh, null), false);
    assert.ok(fresh._workTokens > 100, `work counted ${fresh._workTokens}`);
    // Mixed quote/backtick flood starved likewise.
    const mixed = "zephyr " + "\"'`".repeat(150000);
    const starved2 = dtuCandidateFromRow(
      { content: mixed, content_type: "text",
        creator_id: "victim", owner_user_id: "victim" },
      undefined, { workBudget: { bytes: 1e12, tokens: 10 } });
    assert.equal(starved2._deadlineExceeded, true);
    assert.equal(privateDtuHiddenFrom(starved2, null), true);
  });
});
