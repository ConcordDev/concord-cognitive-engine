// MCP re-audit 19 fix pins: signed subkey space after sign
// (nested source/machine parity, bare/YAML/pipe forms, legit
// public/system/node visible), blank-line newline arrow all
// markers, name surname bare-separator heads + caps/hyphen/
// apostrophe/McDonald/digit forms + chat: tail, channel
// numeric segment strip=redact, vocab appleTVApp/
// googleHomeApp/whoopApp/ouraApp/gojs/jsgo/GoApp/appGo,
// quarantine empty bracket / zone bracket reason.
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

describe("signed subkey space after sign, source/machine parity", () => {
  it("nested signed/numeric subkey hides bad, legit visible, all homes", () => {
    const cases = [];
    const visible = new Set();
    const keys = ["+ 1", "+1", "- 1", "++ 1", "1", "0", "+ 0",
      "[+ 1]", "(+ 1)", "+ 1_000", " + 1 "];
    for (const k of keys) {
      for (const [m, v, leg] of [["source", "user", "system"],
        ["machine", "code", "node"]]) {
        cases.push([`${m}${k}bad`,
          { data: NEUT(`"${m}":${JSON.stringify({ [k]: v })}`) }]);
        cases.push([`${m}${k}leg`,
          { data: NEUT(`"${m}":${JSON.stringify({ [k]: leg })}`) }]);
        visible.add(`${m}${k}leg`);
        // big home (lexical path) and meta home agree
        cases.push([`${m}${k}big`, {
          data: NEUT(`"${m}":${JSON.stringify({ [k]: v })},"pad":"${pad(300000)}"`),
        }]);
        cases.push([`${m}${k}meta`, {
          data: `{"scope":"global","human":{"summary":"zephyr"}}`,
          metadata_json: JSON.stringify({ [m]: { [k]: v } }),
        }]);
        cases.push([`${m}${k}arr`,
          { data: NEUT(`"${m}":[${JSON.stringify({ [k]: v })}]`) }]);
        cases.push([`${m}${k}deep`,
          { data: NEUT(`"${m}":{"a":${JSON.stringify({ [k]: v })}}`) }]);
      }
    }
    // unknown-key scalar still carries no provenance
    cases.push(["note-src", { data: NEUT(`"source":{"note":"user"}`) }]);
    expectVisible(cases, visible, 8);
  });
  it("prose bare/YAML/pipe/bracket space-after-sign, legit visible", () => {
    const cases = [];
    const visible = new Set();
    const forms = (m, v) => [
      `${m}[+ 1]=${v}`, `${m}[+ 1_000]=${v}`, `${m}(+ 1)=${v}`,
      `${m}((+ 1))=${v}`, `${m}[+\n1]=${v}`, `${m} + 1=${v}`,
      `${m}+ 1=${v}`, `${m}.+ 1=${v}`, `${m}/+ 1=${v}`,
      `${m}_+ 1=${v}`, `${m} 1=${v}`, `${m}:\n  + 1: ${v}`,
      `a|${m}|+ 1|${v}`, `a|${m}[+ 1]|${v}`,
    ];
    for (const [m, v, leg] of MARKERS) {
      for (const f of forms(m, v)) {
        cases.push([`${f}bad`, prose(`zephyr\n${f}`)]);
      }
      for (const f of forms(m, leg)) {
        cases.push([`${f}leg`, prose(`zephyr\n${f}`)]);
        visible.add(`${f}leg`);
      }
    }
    for (const f of ["source type[+ 1]=user", "machine kind(+ 1)=code",
      "source([+ 1])=user"]) {
      cases.push([`${f}bad`, prose(`zephyr\n${f}`)]);
    }
    for (const f of ["source type[+ 1]=system",
      "machine kind(+ 1)=node", "source([+ 1])=system"]) {
      cases.push([`${f}leg`, prose(`zephyr\n${f}`)]);
      visible.add(`${f}leg`);
    }
    expectVisible(cases, visible);
  });
});

describe("blank-line newline arrow, all markers", () => {
  it("blank lines before arrow govern; legit + essay arrow visible", () => {
    const cases = [];
    const visible = new Set();
    const mids = ["\n\n→", "\n\n\n→", "\n \n→", "\n\n → ", "\n\n->",
      "\n\n=>", "\n\n-->", "\r\n\r\n→", "\n\t\n→", "\n\n→\n\n",
      "\n→\n\n", "\n\n→\n"];
    for (const [m, v, leg] of MARKERS) {
      for (const mid of mids) {
        cases.push([`${m}${mid}bad`, prose(`zephyr\n${m}${mid}${v}`)]);
        cases.push([`${m}${mid}leg`, prose(`zephyr\n${m}${mid}${leg}`)]);
        visible.add(`${m}${mid}leg`);
      }
    }
    cases.push(["pipe-blank", prose("zephyr\na|visibility\n\n→private")]);
    cases.push(["pipe-blank-src", prose("zephyr\na|source\n\n→user")]);
    for (const [id, s] of [
      ["essay-blank", "zephyr essay visibility\n\n→private discussed"],
      ["essay-arrow", "zephyr essay visibility→private discussed"],
    ]) {
      cases.push([id, prose(s)]);
      visible.add(id);
    }
    expectVisible(cases, visible);
  });
});

describe("name surname bare-separator heads and forms, chat tail", () => {
  const surnames = ["smith", "SMITH", "Smith-Jones", "SMITH-JONES",
    "O'Brien", "McDonald", "McDonald-Smith", "Smith2", "2Smith",
    "o'brien-smith", "smith2 jones3"];
  it("every head x bare separator x surname form redacts whole", () => {
    const heads = ["byline", "owner", "author", "actor", "user",
      "member", "account", "profile", "host", "target", "name",
      "channel", "chat", "dm", "room", "group", "by", "written by"];
    const seps = [" - ", " | ", " ; ", " / ", " : ", " = ", " > ",
      " -> ", " => ", " # ", " ~ ", " + ", " & ", " . ", " _ ",
      "--", "||", "::", ";", "/", "|"];
    for (const h of heads) {
      for (const sep of seps) {
        const out = strip(`${h}${sep}victim smith`);
        assert.ok(!out.includes("victim") && !out.includes("smith"),
          `${h}${sep}victim smith -> ${out}`);
      }
      for (const sn of surnames) {
        for (const sep of [" - ", " | ", ": ", " "]) {
          const out = strip(`${h}${sep}victim ${sn}`);
          assert.ok(!out.includes("victim"), `${h}${sep}victim ${sn} -> ${out}`);
          for (const frag of ["smith", "Smith", "SMITH", "Jones",
            "JONES", "Brien", "brien", "Donald", "jones3"]) {
            assert.ok(!out.includes(frag),
              `${h}${sep}victim ${sn} -> ${out} leaks ${frag}`);
          }
        }
        // legit handle + surname form is a person at every head
        const out = strip(`${h}: general ${sn}`);
        assert.ok(!out.includes("general"), `${h}: general ${sn} -> ${out}`);
      }
    }
  });
  it("bare separator between name and surname, mention/chat tails", () => {
    for (const h of ["@", "byline: ", "by ", "owner: ", "actor @ ",
      "chat:", "dm:", "written by ", "by @", "chat:general ",
      "@general "]) {
      for (const sep of [" - ", " | ", " ; ", " / ", " : ", " = ",
        " > ", " -> ", " # ", " ~ ", " + ", " & ", " . ", " _ ",
        "||", ", "]) {
        for (const sn of ["smith", "Smith-Jones", "McDonald",
          "O'Brien", "SMITH", "Smith2", "2Smith"]) {
          const out = strip(`${h}victim${sep}${sn}`);
          assert.ok(!out.includes("victim"), `${h}victim${sep}${sn} -> ${out}`);
          for (const frag of ["smith", "Smith", "SMITH", "Jones",
            "Brien", "Donald"]) {
            assert.ok(!out.includes(frag),
              `${h}victim${sep}${sn} -> ${out} leaks ${frag}`);
          }
        }
      }
    }
    // chat: tail surname forms + legit tail preserved
    for (const sn of surnames) {
      assert.ok(!strip(`chat:victim ${sn}`).includes("Smith"),
        `chat:victim ${sn}`);
      assert.ok(!strip(`chat:general ${sn}`).includes("general"),
        `chat:general ${sn}`);
    }
    assert.equal(strip("chat:general today announced hello meeting"),
      "chat:general today announced hello meeting");
    assert.equal(strip("@general - today announced"),
      "@general - today announced");
    assert.equal(strip("chat:general - today"), "chat:general - today");
  });
  it("legit bare-separator labels and prose survive", () => {
    for (const t of ["byline | general today", "owner | general",
      "chat | general today", "chat - general today", "by | noon",
      "written by | hand", "actor | general",
      "byline - general today announced", "owner - general manual",
      "account settings", "profile settings", "user guide",
      "owner manual", "owner. Manual", "by | Aurora",
      "chat message today", "dm general today",
      "name: general chat", "host: general today"]) {
      assert.equal(strip(t), t, t);
    }
  });
});

describe("channel numeric segment strip=redact", () => {
  const bad = ["user-123", "user-123-general", "user-general-123",
    "member-42-chat", "user-1-2-3", "guest-99", "u-12345",
    "user_123_general", "user/general/123", "user-dev-123",
    "member-general-1", "user-general-chat-2", "private-123",
    "user-123456789", "channel-123", "general-123", "user-0",
    "member_42", "u_123", "guest_99_chat", "user-123-dev-team-x",
    "member-1-general-chat-x-y-z", "chat-123", "room-42",
    "general-chat-2", "dev-team-2", "help-desk-2", "support-123",
    "lens-123", "group-42", "thread-7", "chan-12", "dm-12",
    "user-general2", "user-2general", "chat/general/123",
    "chat-123-general", "room-general-42", "user:123", "chat:123",
    "general:123"];
  const legit = ["user-general-chat", "member_general_chat",
    "user/general-chat", "guest-general-chat", "dev-team-x",
    "help-desk-x", "general-chat-x", "chan-aa", "general-aa",
    "dm-aa", "user-guide", "member-general"];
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
      assert.ok(!/\d/.test(strip(c)), `${c} -> ${strip(c)}`);
    }
    // numeric segment inside a sentence agrees too
    assert.equal(strip("math-101 chapter-3"), "math-101 chapter-3");
    assert.equal(strip("join user-123 today"),
      `join ${redactChannelName("user-123")} today`);
  });
  it("timeline oracle uniform for numeric channels + legit", async () => {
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

describe("vocab app compounds + quarantine empty/zone bracket", () => {
  it("appleTVApp/googleHomeApp/whoopApp/ouraApp/gojs/jsgo/GoApp/appGo legit", () => {
    const cases = [];
    const visible = new Set();
    for (const v of ["appleTVApp", "googleHomeApp", "whoopApp",
      "ouraApp", "appleTvApp", "whoopapp", "ouraAppFeed",
      "appleTVAppFeed"]) {
      cases.push([`ok-src-${v}`, { data: NEUT(`"source":${JSON.stringify(v)}`) }]);
      visible.add(`ok-src-${v}`);
    }
    for (const v of ["gojs", "jsgo", "GoApp", "appGo", "GoJS",
      "JSGo", "goApp", "appgo", "gojsNode"]) {
      cases.push([`ok-mach-${v}`, { data: NEUT(`"machine":${JSON.stringify(v)}`) }]);
      visible.add(`ok-mach-${v}`);
    }
    for (const v of ["userApp", "appleUserApp", "whoopUserApp",
      "privateApp", "codeApp"]) {
      cases.push([`src-${v}`, { data: NEUT(`"source":${JSON.stringify(v)}`) }]);
      cases.push([`mach-${v}`, { data: NEUT(`"machine":${JSON.stringify(v)}`) }]);
    }
    for (const v of ["userGo", "goUser", "codeGo", "appUser"]) {
      cases.push([`mach2-${v}`, { data: NEUT(`"machine":${JSON.stringify(v)}`) }]);
    }
    expectVisible(cases, visible);
  });
  it("quarantine empty bracket/quote + zone bracket reason hide any home/size", () => {
    const bad = ["quarantine []", "quarantine[]", "quarantine ()",
      "quarantine {}", "quarantine <>", "quarantine ''",
      'quarantine ""', "quarantine [ ]", "quarantine-zone [reason]",
      "quarantine-zone[reason]", "quarantine zone [reason]",
      "quarantine-zone (reason)", 'quarantine-zone "reason"',
      "quarantine-zone []", "quarantine [] zone",
      "quarantine-zones [reason]", "quarantine-zone {reason}"];
    const legit = ["quarantine-zone", "quarantine-zone-x",
      "quarantinezone", "quarantined", "quarantine", "quarantine zone",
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
});
