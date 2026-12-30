// MCP re-audit 20 fix pins: signed subkey exponent/doubled-sign/
// long-space source/machine parity + nested hard-marker legit
// public visible, blank-line arrow NBSP/em/FF/VT/-->>/spaced/
// >256/arrow-then-newlines, surname identity-stem heads +
// separator alphabet + unicode surname + digit who/chat +
// legit profile/account settings, channel numeric double-
// hyphen/bracket/fullwidth/circled/dot strip=redact + sentence
// today preserved, quarantine zone-x bracket + separate-tag
// borrowing parity small/big.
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

describe("signed subkey exponent/doubled/long-space + nested hard legit", () => {
  it("nested exponent/doubled-sign/long-space keys, all homes, legit visible", () => {
    const cases = [];
    const visible = new Set();
    const keys = ["1e3", "+ 1e3", "+ 1E3", "1E3", "1e+3", "1e-3",
      "+ 1.0", "+ .5", "-- .5", "++ 1", "+ + 1", "+  1", "+\t1",
      "+\n1", "+ 01", "1_000", "1.5", ".5", " 1 ", "[+ 1 ]",
      "[[+ 1]]", "((+ 1))", "'+ 1'", "+ type", "+ kind",
      "-- name", "+ 1_0.5", "--0", "000",
      "+ 999999999999999999999", "1", "+ 1", "type"];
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
        // Meta home on a neutral row (no published marker to
        // exempt a soft bad scope/source/machine value).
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
    // Unknown-key scalar: source/machine carry no provenance;
    // a hard marker object naming no recognised subkey hides.
    cases.push(["note-src", { data: NEUT(`"source":{"note":"user"}`) }]);
    cases.push(["note-vis-leg", { data: NEUT(`"visibility":{"note":"public"}`) }]);
    visible.add("note-vis-leg");
    cases.push(["note-vis-bad", { data: NEUT(`"visibility":{"note":"private"}`) }]);
    cases.push(["empty-vis", { data: NEUT(`"visibility":{}`) }]);
    cases.push(["arr-empty-vis", { data: NEUT(`"visibility":[{}]`) }]);
    expectVisible(cases, visible, 8);
  });
  it("prose long-space/doubled-sign/.5 pipe subkeys, legit visible", () => {
    const cases = [];
    const visible = new Set();
    const sp = " ".repeat(81);
    const forms = (m, v) => [
      `${m}[+${sp}1]=${v}`, `${m} +${sp}1=${v}`,
      `${m}[+ +1]=${v}`, `${m}[+ 1${sp}]=${v}`,
      `${m}[1e3]=${v}`, `${m}[+ 1e3]=${v}`, `${m} + 1e3=${v}`,
      `a|${m}|+ .5|${v}`, `a|${m}|1e3|${v}`, `a|${m}|+ +1|${v}`,
      `${m}:\n  + 1e3: ${v}`,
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

describe("blank-line arrow NBSP/em/FF/VT/-->>/spaced/>256/then-newlines", () => {
  it("all blank/arrow shapes govern; legit + essay visible", () => {
    const cases = [];
    const visible = new Set();
    const mids = ["\n\u00a0\n→", "\n\u2003\n→", "\n\f\n→",
      "\n\v\n→", "\u00a0\n\n→", "\n\n-->>", "\n\n- >", "\n\n= >",
      "\n" + "\n".repeat(300) + "→",
      "\n\n" + " ".repeat(300) + "→",
      "\n\n→" + "\n".repeat(60),
      "\n\n→" + "\n".repeat(300),
      "\n\n→\u00a0\n", "\n\u2002\n->", "\n\n==>>", "\n\n->->"];
    for (const [m, bad, leg] of MARKERS) {
      for (const mid of mids) {
        cases.push([`${m}${mid}bad`, prose(`zephyr\n${m}${mid}${bad}`)]);
        cases.push([`${m}${mid}leg`, prose(`zephyr\n${m}${mid}${leg}`)]);
        visible.add(`${m}${mid}leg`);
      }
    }
    for (const [id, s] of [
      ["essay-nbsp", "zephyr essay visibility\n\u00a0\n→private discussed"],
      ["essay-blank", "zephyr essay visibility\n\n→private discussed"],
      ["essay-arrow", "zephyr essay visibility→private discussed"],
    ]) {
      cases.push([id, prose(s)]);
      visible.add(id);
    }
    expectVisible(cases, visible);
  });
});

describe("surname identity-stem heads, separator alphabet, unicode, digit who/chat", () => {
  const heads = ["creator", "sender", "principal", "subject",
    "client", "customer", "employee", "contact", "recipient",
    "tenant", "workspace", "device", "avatar", "visitor",
    "operator", "admin", "player", "usr", "identity", "session",
    "auth", "login", "handle", "username", "artist", "seller",
    "buyer", "patient", "student", "manager", "partner",
    "leader", "teacher", "doctor", "driver", "peer", "person",
    "participant", "assignee", "reporter", "requester",
    "follower", "friend", "alias", "subscriber", "wallet",
    "host", "target", "owner", "author", "member", "user",
    "actor", "account", "profile", "name", "channel", "chat",
    "dm", "room", "group", "guest", "who"];
  it("every head x separator alphabet redacts victim + surname", () => {
    const seps = [" - ", " | ", ": ", " ", " * ", " → ", " — ",
      " – ", " · ", " • ", " ⇒ ", " % ", " $ ", " ! ", " ? ",
      " ^ ", " \\ ", " ' ", ' " ', " ( ", " [ ", " { ", " < ",
      " @ ", " # ", " ~ ", " + ", " & ", " . ", " _ ", " / ",
      " ; ", " = ", " > ", " -> ", " => ", "--", "||", "::"];
    for (const h of heads) {
      for (const sep of seps) {
        const out = strip(`${h}${sep}victim smith`);
        assert.ok(!out.includes("victim") && !out.includes("smith"),
          `${h}${sep}victim smith -> ${out}`);
      }
      // digit-suffixed head and digit segment forms
      for (const t of [`${h}2: victim smith`, `${h}123 victim smith`,
        `${h} 123 victim smith`]) {
        const out = strip(t);
        assert.ok(!out.includes("victim") && !out.includes("smith"),
          `${t} -> ${out}`);
      }
    }
  });
  it("separator alphabet between name and surname, unicode surname", () => {
    const seps = [" * ", " % ", " $ ", " ! ", " ? ", " ^ ",
      " \\ ", " ' ", ' " ', " ( ", " [ ", " { ", " < ", " → ",
      " ⇒ ", " · ", " • ", " — ", " – ", " (", ") ", " [",
      "] ", " \\\\ "];
    for (const pre of ["owner: victim", "@victim", "chat:victim",
      "by victim", "byline: victim"]) {
      for (const sep of seps) {
        const out = strip(`${pre}${sep}Smith-Jones`);
        assert.ok(!out.includes("Smith") && !out.includes("Jones"),
          `${pre}${sep}Smith-Jones -> ${out}`);
      }
    }
    for (const t of ["owner: victim Łukasiewicz",
      "@victim Łukasiewicz", "chat:victim Łukasiewicz",
      "by victim Łukasiewicz", "owner: victim Müller",
      "chat:victim2 smith", "who: victim smith",
      "who victim smith", "who is victim smith",
      "who2: victim smith", "chat who victim smith",
      "chat9 victim smith", "user123: victim smith"]) {
      const out = strip(t);
      for (const frag of ["victim", "smith", "Łukasiewicz", "Müller"]) {
        assert.ok(!out.includes(frag), `${t} -> ${out} leaks ${frag}`);
      }
    }
  });
  it("legit profile/account settings and prose preserved", () => {
    for (const t of ["account settings", "profile settings",
      "account settings guide today", "profile | general settings",
      "account. Settings", "account - settings guide",
      "profile settings page", "account settings today announced",
      "user guide", "owner manual", "chat general today",
      "chat message today", "who is general today",
      "client guide", "customer support", "device settings",
      "login page", "session today", "artist general today",
      "byline | general today", "owner | general",
      "chat:general today announced hello meeting"]) {
      assert.equal(strip(t), t, t);
    }
  });
});

describe("channel numeric double-hyphen/bracket/fullwidth/circled/dot", () => {
  const bad = ["user--123", "guest--99", "private--123",
    "general--123", "dev--team--2", "user- -123", "user[123]",
    "user(123)", "user<123>", "user-１２３", "user-①②③",
    "user.general.123", "user.123", "general.123", "chat.123",
    "room.42", "dev.team.2", "help.desk.2", "general.chat.2",
    "user-123-", "user-123-general-", "chat-123 ", " user-123",
    "user-123", "member-42-chat", "general-chat-2"];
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
  it("sentence today preserved around every shape", () => {
    for (const c of ["user--123", "guest--99", "general--123",
      "dev--team--2", "user.general.123", "user[123]",
      "user(123)", "user<123>", "user-１２３", "user-①②③",
      "user- -123", "user-123"]) {
      assert.equal(strip(`join ${c} today`),
        `join ${redactChannelName(c)} today`, c);
    }
    for (const t of ["math-101 chapter-3 today",
      "version-2 release-2026 today", "general today announced",
      "join general today", "example.com today",
      "node.js today"]) {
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

describe("quarantine zone-x bracket + separate-tag borrowing parity", () => {
  it("zone-x/zone-1/[zone][reason]/[zones] hide any home/size", () => {
    const bad = ["quarantine-zone-x [reason]",
      "quarantine-zone-x []", "quarantine-zone-1 [reason]",
      "quarantine-zone_x []", "quarantine [zone] [reason]",
      "quarantine-zone [zone] [reason]", "quarantine-zone[zones]",
      "quarantine [zones]", "quarantine-zone [zones]",
      "quarantine-zone-x[reason]", "quarantine zone-x [reason]"];
    const legit = ["quarantine-zone", "quarantine-zone-x",
      "quarantine-zone-1", "quarantine", "quarantine zone",
      "quarantine [zone]", "quarantine-zone [zone]"];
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
  it("separate tags never borrow a bracket/quote reason, small/big/blob/meta", () => {
    const pairs = [["quarantine", "[reason]"], ["quarantine", "[]"],
      ["quarantine-zone", "[reason]"], ["quarantine-zone-x", "[reason]"],
      ["quarantine", "[zone]"], ["quarantine-zone", "[zone]"],
      ["quarantine", "(reason)"], ["quarantine", '"reason"'],
      ["quarantine", "{reason}"], ["quarantine-zone", "[]"],
      ["[reason]", "quarantine"], ["quarantine", "[reason"],
      ["quarantine [zone]", "[reason]"]];
    const cases = [];
    const visible = new Set();
    pairs.forEach((p, i) => {
      const homes = [
        ["small", { data: PUB, tags_json: JSON.stringify(p) }],
        ["big", { data: PUB, tags_json: JSON.stringify(["pad" + pad(300000), ...p]) }],
        ["blob", { data: `{"scope":"global","visibility":"public","tags":${JSON.stringify(p)},"human":{"summary":"zephyr"}}` }],
        ["blobbig", { data: `{"scope":"global","visibility":"public","tags":${JSON.stringify(["pad" + pad(300000), ...p])},"human":{"summary":"zephyr"}}` }],
        ["meta", { data: PUB, metadata_json: JSON.stringify({ tags: p }) }],
        ["metabig", { data: PUB, metadata_json: JSON.stringify({ tags: ["pad" + pad(300000), ...p] }) }],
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
