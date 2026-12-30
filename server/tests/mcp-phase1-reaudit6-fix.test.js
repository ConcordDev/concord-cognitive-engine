// MCP re-audit 6 fix pins: middle markers >32KB (full-blob scan),
// prose-type markers, value-aware strip + profile spoof +
// placeholder strictness, timeline world confidentiality +
// channel oracle/collisions, CPU/oracle bounds.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { searchDtus, getKindFacets, getTrending } from "../lib/cross-lens-discovery.js";
import { gatherSourcesForQuery } from "../lib/expert-mode.js";
import { verifyClaim } from "../lib/reason-verify.js";
import {
  stripIdentityFields, isIdentityFieldKey, shapeMcpResult, markPublicProfile,
} from "../lib/mcp-public-tools.js";
import registerEventTimelineMacros from "../domains/event-timeline.js";
import registerDiscoveryMacros from "../domains/discovery.js";
import { listRecent, stats } from "../lib/event-timeline.js";

const pad = (n) => "x".repeat(n);
const B = (head, mid, padA = 40000, padB = 40000) =>
  `{${head},"padA":"${pad(padA)}",${mid},"padB":"${pad(padB)}","human":{"summary":"zephyr s"}}`;
const PUB = `"scope":"global","visibility":"public"`;
const NEUT = `"scope":"global"`;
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
      body_json: r.body_json ?? null, metadata_json: r.metadata_json ?? null,
      meta_json: r.meta_json ?? null, tags_json: r.tags_json ?? null,
      visibility: r.visibility ?? null, privacy: null, scope: null,
      federation_tier: null, source: null, machine_kind: null,
      lens_id: "math", created_at: `2026-01-01T00:${String(i % 60).padStart(2, "0")}:00`,
      minted_by_provider: "P", minted_by_model: "M",
      content_type: r.content_type ?? null, status: r.status ?? null,
    };
    ins.run(...COLS.map((c) => row[c]));
    db.prepare("INSERT INTO royalty_lineage VALUES (?,?,?,datetime('now'))")
      .run("l" + id, "c" + id, id);
  });
  return db;
}

describe("middle markers: full-blob scan, every surface agrees", () => {
  const cases = [
    ["mid-vis", { data: B(PUB, `"visibility":"private"`) }],
    ["mid-vis-300k", { data: B(PUB, `"visibility":"private"`, 150000, 150000) }],
    ["mid-privacy", { data: B(PUB, `"privacy":"private"`) }],
    ["mid-scope-user", { data: B(PUB, `"scope":"user"`) }],
    ["mid-personal", { data: B(NEUT, `"scope":"personal"`) }],
    ["mid-fed", { data: B(NEUT, `"federation_tier":"local"`) }],
    ["mid-source", { data: B(NEUT, `"source":"user"`) }],
    ["mid-machine", { data: B(NEUT, `"machine":{"kind":"code_snippet"}`) }],
    ["mid-draft", { data: B(PUB, `"status":"draft"`) }],
    ["mid-tags", { data: B(PUB, `"tags":["quarantine:x"]`) }],
    ["mid-meta", { data: B(PUB, `"meta":{"visibility":"private"}`) }],
    ["mid-nested", { data: B(PUB, `"x":{"visibility":"private"}`) }],
    ["mid-esc", { data: B(PUB, `"\\u0076isibility":"private"`) }],
    ["mid-case", { data: B(PUB, `"Visibility":"private"`) }],
    ["mid-body", { data: JSON.stringify({ scope: "global", visibility: "public", human: { summary: "zephyr s" } }), body_json: B(PUB, `"visibility":"private"`) }],
    ["mid-metadata", { data: JSON.stringify({ scope: "global", visibility: "public", human: { summary: "zephyr s" } }), metadata_json: B(PUB, `"visibility":"private"`) }],
    ["mid-metajson", { data: JSON.stringify({ scope: "global", visibility: "public", human: { summary: "zephyr s" } }), meta_json: B(PUB, `"visibility":"private"`) }],
    ["mid-contentjson", { data: JSON.stringify({ scope: "global", visibility: "public", human: { summary: "zephyr s" } }), content: B(PUB, `"visibility":"private"`), type: "note" }],
    ["mid-prose-data", { data: `zephyr prose ${pad(40000)} "visibility":"private" ${pad(40000)}` }],
    ["mid-prose-content", { data: JSON.stringify({ scope: "global", visibility: "public", human: { summary: "zephyr s" } }), content: `zephyr prose ${pad(40000)} "visibility":"private" ${pad(40000)}`, type: "note" }],
    ["tags-300k", {
      data: JSON.stringify({ scope: "global", visibility: "public", human: { summary: "zephyr s" } }),
      tags_json: JSON.stringify([...Array.from({ length: 15000 }, (_, i) => "tag" + i + "paddingpadding"), "quarantine:x"]),
    }],
    ["mid-poison", { data: B(`"scope":"personal","owner_id":"victim"`, `"ownerId":"attacker"`), creator: null, owner: null }],
    ["mid-publish", { data: B(`"scope":"personal"`, `"visibility":"public"`) }],
    ["mid-owner", { data: B(`"scope":"personal"`, `"owner_id":"victim"`), creator: null, owner: null }],
    ["ok-public", { data: B(PUB, `"x":1`) }],
  ];
  const db = mkDb(cases);
  const anonPublic = ["mid-publish", "ok-public"];
  it("anon + authed attacker see only middle-publish legit + public control", async () => {
    for (const who of [null, "attacker"]) {
      assert.deepEqual(searchDtus(db, "zephyr", { requesterId: who, limit: 100 })
        .results.map((r) => r.id).sort(), anonPublic, `search ${who}`);
      assert.deepEqual(gatherSourcesForQuery(db, { query: "zephyr", userId: who, limit: 20 })
        .map((r) => r.id).sort(), anonPublic, `expert ${who}`);
      assert.deepEqual(getKindFacets(db, who).map((f) => f.kind).sort(),
        anonPublic.map((id) => "kind-" + id), `facets ${who}`);
      assert.deepEqual(getTrending(db, { limit: 50, requesterId: who })
        .map((r) => r.id).sort(), anonPublic, `trending ${who}`);
      for (const [id] of cases) {
        const v = await verifyClaim(db, {
          claim: "z", citationIds: [id], requesterId: who,
          anonymous: who === null, useCouncil: false, useProof: false,
        });
        assert.equal(v.citationsResolved, anonPublic.includes(id) ? 1 : 0,
          `verify ${who} ${id}`);
      }
    }
  });
  it("owner reads own middle-marker rows; poison hides from both", () => {
    const mine = searchDtus(db, "zephyr", { requesterId: "victim", limit: 100 })
      .results.map((r) => r.id);
    for (const [id] of cases) {
      if (id === "mid-poison") assert.ok(!mine.includes(id), "poison victim");
      else assert.ok(mine.includes(id), `victim ${id}`);
    }
    const atk = searchDtus(db, "zephyr", { requesterId: "attacker", limit: 100 })
      .results.map((r) => r.id);
    assert.ok(!atk.includes("mid-poison"), "poison attacker");
  });
});

describe("prose type does not nullify explicit private markers", () => {
  const priv = JSON.stringify({ visibility: "private", scope: "personal", owner_id: "victim", human: { summary: "zephyr secret" } });
  const db = mkDb([
    ["p-text", { type: "text", content_type: "text", content: priv }],
    ["p-md", { type: "markdown", content_type: "markdown", content: priv }],
    ["p-diary", { type: "text", content_type: "text", content: `zephyr diary "visibility":"private" owner_id: victim` }],
    ["p-governed", { type: "text", content_type: "text", content: priv, visibility: "public" }],
    ["p-legit", { type: "text", content_type: "text", content: "zephyr open prose with no markers" }],
    ["p-big-mid", { type: "text", content_type: "text", content: B(PUB, `"visibility":"private"`) }],
  ]);
  it("private prose hidden anon, governing public column + legit prose visible", async () => {
    const anon = searchDtus(db, "zephyr", { requesterId: null, limit: 100 })
      .results.map((r) => r.id).sort();
    assert.deepEqual(anon, ["p-governed", "p-legit"]);
    for (const id of ["p-text", "p-md", "p-diary", "p-big-mid"]) {
      const v = await verifyClaim(db, {
        claim: "z", citationIds: [id], requesterId: null,
        anonymous: true, useCouncil: false, useProof: false,
      });
      assert.equal(v.citationsResolved, 0, id);
    }
    const mine = searchDtus(db, "zephyr", { requesterId: "victim", limit: 100 })
      .results.map((r) => r.id);
    assert.ok(mine.includes("p-text") && mine.includes("p-diary"), "owner prose");
  });
});

describe("strip value-aware + new keys + spoof + placeholder", () => {
  it("new identity spellings stripped", () => {
    const keys = ["screenname", "screen_name", "givenname", "surname", "family_name",
      "maidenname", "legalname", "penname", "callsign", "moniker", "em41l",
      "mobile", "mobileNumber", "cellNumber", "telephone", "whatsapp", "telegram",
      "instagram", "github", "linkedin", "lat", "lng", "latitude", "longitude",
      "coordinates", "gps", "location", "street", "zip", "postcode", "iban",
      "cardNumber", "routingNumber", "passport", "driversLicense", "mac", "imei",
      "imsi", "serialNumber", "idfa", "otp", "totp", "pin", "passcode",
      "passphrase", "recoveryCode", "verificationCode", "seedPhrase", "mnemonic",
      "mail", "middleName", "stageName", "discord", "twitter", "homeTown",
      "residence", "nationality", "citizenship", "gender", "race", "religion",
      "diagnosis", "medicalRecord", "insuranceId", "policyNumber", "claimNumber",
      "vin", "plateNumber", "deviceSerial", "fingerprintId", "faceId",
      "voiceprint", "retina", "dna", "bloodType", "socials", "financialSummary"];
    const payload = { text: "hi" };
    for (const k of keys) payload[k] = "VICTIMVAL";
    assert.deepEqual(Object.keys(stripIdentityFields(payload)), ["text"]);
    for (const k of keys) assert.equal(isIdentityFieldKey(k), true, k);
  });
  it("allowlisted keys redact identity-like values, legit values survive", () => {
    const abuse = {
      channelName: "victim123", worldName: "victim123", artistName: "victim123",
      name: "victim123", title: "victim123", channel: "victim123",
      host: "victim123", target: "victim123", identity: "victim123",
      authorization: "Bearer secrettoken", userCount: "victim123",
      sessionDuration: "victim123", profileViews: "victim123",
      accountBalance: "victim123", emailSubject: "victim@example.com",
      dtuId: "victim123", worldId: "victim123", eventName: "victim@example.com",
    };
    const out = stripIdentityFields(abuse);
    assert.ok(!JSON.stringify(out).includes("victim"), JSON.stringify(out));
    assert.ok(!JSON.stringify(out).includes("secrettoken"));
    assert.deepEqual(stripIdentityFields({
      channelName: "general", worldName: "Aurora", artistName: "Public Artist",
      userCount: 42, sessionDuration: "3600", profileViews: 10,
      accountBalance: "100.50", authorization: "granted", name: "Aurora Quest",
      title: "Hello", emailSubject: "Weekly digest", deviceType: "desktop",
    }), {
      channelName: "general", worldName: "Aurora", artistName: "Public Artist",
      userCount: 42, sessionDuration: "3600", profileViews: 10,
      accountBalance: "100.50", authorization: "granted", name: "Aurora Quest",
      title: "Hello", emailSubject: "Weekly digest", deviceType: "desktop",
    });
  });
  it("profile spoof strips; only server-stamped profile keeps name", () => {
    for (const spoof of [
      { profilePublic: true, username: "victim123", displayName: "Victim" },
      { publicProfile: true, username: "victim123" },
      { type: "profile", visibility: "public", username: "victim123" },
      { kind: "profile", public: true, username: "victim123" },
      { nested: { profilePublic: true, username: "victim123" } },
    ]) {
      assert.ok(!JSON.stringify(stripIdentityFields(spoof)).includes("victim123"),
        JSON.stringify(spoof));
    }
    const stamped = markPublicProfile({ username: "publicalice", displayName: "Alice" });
    assert.deepEqual(stripIdentityFields(stamped),
      { username: "publicalice", displayName: "Alice" });
  });
  it("placeholder strict: only literal example survives embedded", () => {
    for (const v of ["alice", "bob", "test", "demo", "user123", "12345",
      "<victim123>", "${victim123}", "your-victim123", "victim123"]) {
      const out = stripIdentityFields({ v: `tutorial: {"user_id":"${v}","text":"hello"} end` }).v;
      assert.ok(!out.includes(v), `${v}: ${out}`);
    }
    assert.equal(
      stripIdentityFields({ v: `tutorial: {"user_id":"example","text":"hello"} end` }).v,
      `tutorial: {"user_id":"example","text":"hello"} end`);
  });
  it("text forms: email obfuscations, separators, encodings, spaced keys, hits tail", () => {
    const texts = [
      "email me at alice@example.com please", "mailto:alice@example.com",
      "send to alice [at] example.com", "alice(at)example.com",
      "alice＠example.com", "alice@example . com",
      "actor_id - victim123", "actor_id is victim123", "actor_id|victim123",
      "actor_id/victim123", "actor_id;victim123", "actor_id\tvictim123",
      "actor_id victim123", "\"actor_id\" => victim123", "actor_id->victim123",
      "actor_id:=victim123", "actor_id==victim123", "actor_id : \"victim 123\"",
      "аctor_id: victim123", "actor_id：victim123", "a c t o r _ i d: victim123",
      "[actor_id](victim123)", "actor_id%3Dvictim123", "actor_id&#58;victim123",
      "actor_id&colon;victim123", "screenname: victim123", "mobile: +1-555-0100",
      "passport: X1234567", "iban: DE89370400440532013000", "otp: 123456",
      "latitude: 41.7 longitude: -73.9", "channelName: victim123",
      "identity: victim123", "authorization: Bearer secrettoken",
      "name: Victim Real", "host: victim123", "dm:victim123",
      "user-victim123", "user_victim123", "victim123:login", "u:victim123",
      "@victim123 said hi",
    ];
    for (const t of texts) {
      const out = stripIdentityFields({ v: t }).v;
      assert.ok(!out.includes("victim123") && !out.includes("alice@example")
        && !out.includes("secrettoken") && !out.includes("X1234567")
        && !out.includes("DE89370400440532013000") && !out.includes("Victim Real"),
      `${t} -> ${out}`);
    }
    const hits = "username: someone ".repeat(20000) + "username: victim123";
    assert.ok(!stripIdentityFields({ v: hits }).v.includes("victim123"), "hits tail");
    const segs = '{"text":"hi"} '.repeat(70) + '{"actor_id":"victim123"}';
    assert.ok(!stripIdentityFields({ v: segs }).v.includes("victim123"), "segment tail");
  });
  it("shape: authed non-owner strips creator/provider all tools; owner/admin keep; id-only authed", () => {
    const search = { results: [{ id: "d1", creator_id: "victim123", username: "victim123" }] };
    assert.deepEqual(shapeMcpResult("concord.dtu.search", search, { userId: "attacker" }),
      { results: [{ id: "d1" }] });
    assert.deepEqual(shapeMcpResult("concord.dtu.search", search, { id: "attacker" }),
      { results: [{ id: "d1" }] });
    assert.deepEqual(shapeMcpResult("concord.dtu.search", search, { userId: "anon", id: "attacker" }),
      { results: [{ id: "d1" }] });
    const own = { results: [{ id: "d1", creator_id: "victim123", minted_by_provider: "P" }] };
    assert.deepEqual(shapeMcpResult("concord.dtu.search", own, { id: "victim123" }), own);
    assert.deepEqual(shapeMcpResult("concord.dtu.search", own, { userId: "x", role: "admin" }), own);
    assert.deepEqual(shapeMcpResult("concord.dtu.get",
      { id: "d1", creator_id: "victim123", actor_id: "victim123" }, null), { id: "d1" });
    assert.deepEqual(shapeMcpResult("concord.expert_mode.answer",
      { ok: true, sources: [{ id: "d1", creator_id: "victim123", minted_by_provider: "P" }] },
      { userId: "attacker" }), { ok: true, sources: [{ id: "d1" }] });
  });
  it("discovery id-only actor recognised as owner", async () => {
    const db = mkDb([
      ["mine", { data: JSON.stringify({ scope: "personal", visibility: "private", owner_id: "victim", human: { summary: "zephyr mine" } }) }],
      ["pub", { data: JSON.stringify({ scope: "global", visibility: "public", human: { summary: "zephyr pub" } }) }],
    ]);
    const h = new Map();
    registerDiscoveryMacros((d, a, fn) => h.set(a, fn));
    const s = await h.get("search")({ db, actor: { id: "victim" } },
      { query: "zephyr", keyword: true, limit: 10 });
    assert.deepEqual(s.results.map((r) => r.id).sort(), ["mine", "pub"]);
    const f = await h.get("facets")({ db, actor: { id: "victim" } }, {});
    assert.equal(f.facets.reduce((a, x) => a + x.n, 0), 2);
  });
});

function timelineDb() {
  const db = new Database(":memory:");
  const now = Math.floor(Date.now() / 1000);
  db.exec(`CREATE TABLE event_timeline_log (id INTEGER, channel TEXT, world_id TEXT,
      actor_kind TEXT, actor_id TEXT, payload_json TEXT, created_at INTEGER);
    CREATE TABLE dtus (id TEXT, type TEXT, title TEXT, data TEXT, body_json TEXT,
      content TEXT, creator_id TEXT, tier TEXT, created_at TEXT);
    CREATE TABLE worlds (id TEXT, status TEXT, visibility TEXT, owner_id TEXT,
      creator_id TEXT, author_user_id TEXT, founder_id TEXT, owner TEXT,
      creator TEXT, author_id TEXT, user_id TEXT, created_by TEXT);
    CREATE TABLE ugc_worlds (world_id TEXT, status TEXT, visibility TEXT, author_user_id TEXT);`);
  return { db, now, ins: db.prepare("INSERT INTO event_timeline_log VALUES (?,?,?,?,?,?,?)") };
}
function timelineHandlers() {
  const h = new Map();
  registerEventTimelineMacros((d, a, fn) => h.set(a, fn), { listRecent, stats });
  return h;
}

describe("timeline world confidentiality + channel oracle", () => {
  it("private/ephemeral hidden everywhere; public/own variants visible", async () => {
    const { db, now, ins } = timelineDb();
    let id = 1;
    const ev = (world, actor, text) =>
      ins.run(id++, "chat:message", world, "user", actor, JSON.stringify({ text }), now);
    db.prepare("INSERT INTO worlds (id,status,owner_id) VALUES ('priv','private','victim123')").run();
    ev("priv", "victim123", "secretprivateneedle");
    ev("eph", "victim123", "ephemeralneedle");
    ev("eph-acted", "attacker", "attackerhello");
    ev("eph-acted", "victim123", "actedsecretneedle");
    db.prepare("INSERT INTO worlds (id,status,owner_id) VALUES ('priv-acted','private','victim123')").run();
    ev("priv-acted", "attacker", "hi");
    ev("priv-acted", "victim123", "privactedsecret");
    db.prepare("INSERT INTO worlds (id,status,owner_id) VALUES ('both','private','victim123')").run();
    db.prepare("INSERT INTO ugc_worlds VALUES ('both','public',NULL,'victim123')").run();
    ev("both", "victim123", "bothsecret");
    const variants = [["pub-active", "active", null, null],
      ["pub-sp", "Active ", null, null], ["pub-draft", "draft", "public", null],
      ["pub-vis", null, "public", null],
      ["own-author", "private", null, "author_id"],
      ["own-user", "private", null, "user_id"],
      ["own-created", "private", null, "created_by"]];
    for (const [wid, status, vis, ownerCol] of variants) {
      if (ownerCol) {
        db.prepare(`INSERT INTO worlds (id,status,visibility,${ownerCol}) VALUES (?,?,?,'attacker')`)
          .run(wid, status, vis);
      } else {
        db.prepare("INSERT INTO worlds (id,status,visibility,owner_id) VALUES (?,?,?,'victim123')")
          .run(wid, status, vis);
      }
      ev(wid, "victim123", "variantneedle " + wid);
    }
    const h = timelineHandlers();
    const authed = { db, actor: { userId: "attacker" } };
    for (const wid of ["priv", "eph", "both", "no-such-world"]) {
      const s = await h.get("search")(authed, { query: "needle", worldId: wid, limit: 10 });
      assert.equal(s.count, 0, `search ${wid}`);
      assert.equal((await h.get("stats")(authed, { worldId: wid })).total, 0, `stats ${wid}`);
      assert.equal((await h.get("recent")(authed, { worldId: wid, limit: 10 })).count, 0, `recent ${wid}`);
    }
    // Ephemeral/private acted: only own events.
    const eph = await h.get("recent")(authed, { worldId: "eph-acted", limit: 10 });
    assert.deepEqual(eph.rows.map((r) => r.payload.text), ["attackerhello"]);
    for (const [wid] of variants) {
      const s = await h.get("search")(authed, { query: "needle", worldId: wid, limit: 10 });
      assert.equal(s.count, 1, `variant ${wid}`);
    }
    const all = await h.get("recent")(authed, { limit: 50 });
    const texts = all.rows.map((r) => r.payload?.text);
    for (const secret of ["secretprivateneedle", "ephemeralneedle",
      "actedsecretneedle", "privactedsecret", "bothsecret"]) {
      assert.ok(!texts.includes(secret), `no-filter ${secret}`);
    }
    assert.equal((await h.get("detail")(authed, { id: 1 })).ok, false, "detail private");
    const range = await h.get("range")(authed, { fromTs: now - 60, toTs: now + 60, limit: 50 });
    assert.ok(!range.rows.some((r) => r.world_id === "priv"), "range private");
    const st = await h.get("stats")(authed, {});
    assert.equal(st.total, all.count, "stats total = visible rows");
  });
  it("channel filter oracle uniform; aggregate spellings redacted + collisions honest", async () => {
    const { db, now, ins } = timelineDb();
    const chans = ["user:victim123:login", "dm:victim123", "person:victim123",
      "member:victim123", "user-victim123", "user_victim123", "victim123:login",
      "u:victim123", "users:victim123", "profile:victim123", "guest:victim123",
      "chat:message"];
    chans.forEach((c, i) =>
      ins.run(i + 1, c, null, "user", "victim123", JSON.stringify({ text: "hello" }), now));
    const h = timelineHandlers();
    const authed = { db, actor: { userId: "attacker" } };
    for (const c of chans.slice(0, -1)) {
      assert.equal((await h.get("search")(authed, { query: "hello", channels: [c] })).count, 0, c);
      assert.deepEqual((await h.get("timeseries")(authed, { channels: [c] })).series, [], c);
      assert.equal((await h.get("exportEvents")(authed,
        { format: "json", channels: [c] })).count, 0, c);
    }
    assert.equal((await h.get("search")(authed,
      { query: "hello", channels: ["chat:message"] })).count, 1, "legit channel");
    const st = await h.get("stats")(authed, {});
    assert.equal(st.total, chans.length);
    assert.ok(!JSON.stringify(st).includes("victim123"), "aggregate redacted");
    // Collisions: merged bucket sums, distinct count honest.
    const { db: db2, now: now2, ins: ins2 } = timelineDb();
    let id = 1;
    const add = (channel, n) => {
      for (let k = 0; k < n; k++) {
        ins2.run(id++, channel, null, "user", "victim123", JSON.stringify({ text: "hi" }), now2);
      }
    };
    add("user:victim123:login", 3); add("user:other456:login", 2);
    add("dm:victim123", 4); add("dm:other456", 1); add("chat:message", 5);
    const st2 = await h.get("stats")({ db: db2, actor: { userId: "attacker" } }, {});
    assert.equal(st2.total, 15);
    const userBucket = st2.channels.find((c) => c.channel === "user:[redacted]");
    assert.equal(userBucket.count, 5);
    assert.equal(userBucket.distinct_channels, 2);
    const ts = await h.get("timeseries")({ db: db2, actor: { userId: "attacker" } }, {});
    assert.equal(ts.total, 15);
    assert.ok(!JSON.stringify(ts).includes("victim123"));
  });
  it("search oracle: identity payload shapes do not match; legit does", async () => {
    const { db, now, ins } = timelineDb();
    const payloads = [
      { channelName: "victim123", text: "hello" },
      { identity: "victim123", text: "hello" },
      { text: "mail alice@example.com hello" },
      { profilePublic: true, username: "victim123", text: "hello" },
      { type: "profile", visibility: "public", username: "victim123", text: "hello" },
      { text: 'tutorial {"user_id":"alice"} hello' },
      { screenname: "victim123", text: "hello" },
      { channelName: "general", text: "needlelegit" },
    ];
    payloads.forEach((p, i) =>
      ins.run(i + 1, "chat:message", null, "user", "victim123", JSON.stringify(p), now));
    const h = timelineHandlers();
    const authed = { db, actor: { userId: "attacker" } };
    for (const q of ["victim123", "alice@example.com", "alice"]) {
      const s = await h.get("search")(authed, { query: q, limit: 20 });
      assert.equal(s.count, 0, `oracle ${q}`);
      const ex = await h.get("exportEvents")(authed, { format: "json", query: q, limit: 20 });
      assert.equal(ex.count, 0, `export ${q}`);
      assert.ok(!ex.body.includes("victim123") && !ex.body.includes("alice@example.com"));
    }
    assert.equal((await h.get("search")(authed, { query: "needlelegit" })).count, 1);
  });
});

describe("CPU / oracle bounds", () => {
  it("cap512 crowding: legit oldest found on search/expert/facets/trending", () => {
    const blob = `{"scope":"global","visibility":"public","human":{"summary":"zephyr s"},"visibility":"private"}`;
    const cases = Array.from({ length: 600 }, (_, i) => ["f" + i, { data: blob }]);
    cases.push(["legit", {
      data: JSON.stringify({ scope: "global", visibility: "public", human: { summary: "zephyr legit" } }),
    }]);
    const db = mkDb(cases);
    // Legit kind distinct + oldest created_at via insertion order rank:
    // search ranks newest first, floods crowd the verify queue.
    const s = searchDtus(db, "zephyr", { requesterId: null, limit: 30 });
    assert.deepEqual(s.results.map((r) => r.id), ["legit"]);
    assert.equal(s.truncated, false);
    assert.deepEqual(gatherSourcesForQuery(db, { query: "zephyr", userId: null, limit: 8 })
      .map((r) => r.id), ["legit"]);
    assert.deepEqual(getTrending(db, { limit: 10 }).map((r) => r.id), ["legit"]);
    assert.deepEqual(getKindFacets(db, null).map((f) => f.kind), ["kind-legit"]);
  });
  it("facets slice50 truncated propagates in discovery JSON", async () => {
    const cases = Array.from({ length: 60 }, (_, i) => ["k" + i, {
      type: "kind-" + String(i).padStart(2, "0"),
      data: JSON.stringify({ scope: "global", visibility: "public", human: { summary: "zephyr" } }),
    }]);
    const db = mkDb(cases);
    const f = getKindFacets(db, null);
    assert.equal(f.length, 50);
    assert.equal(f.truncated, true);
    const h = new Map();
    registerDiscoveryMacros((d, a, fn) => h.set(a, fn));
    const out = await h.get("facets")({ db, actor: {} }, {});
    assert.equal(JSON.parse(JSON.stringify(out)).truncated, true);
  });
  it("identity vs nonexistent + creator filter: same scanned/truncated shape", () => {
    const blob = JSON.stringify({
      scope: "personal", visibility: "private", owner_id: "victim123",
      human: { summary: "zephyr secret victim123" }, pad: pad(20000),
    });
    const db = mkDb(Array.from({ length: 2000 }, (_, i) => ["p" + i, { data: blob }]));
    // Creator column is "victim" in mkDb; query identity is in blob.
    const shapes = [];
    for (const q of ["victim123", "nonexistentzz", "zephyr"]) {
      const s = searchDtus(db, q, { requesterId: null, limit: 30 });
      shapes.push([s.results.length, s.truncated, s.scanned]);
      const e = gatherSourcesForQuery(db, { query: q, userId: null, limit: 8 });
      assert.equal(e.length, 0);
      assert.equal(e.truncated, s.truncated, `expert truncated ${q}`);
      assert.equal(e.scanned, s.scanned, `expert scanned ${q}`);
    }
    assert.deepEqual(shapes[0], shapes[1], "identity vs nonexistent");
    const c1 = searchDtus(db, "zephyr", { requesterId: null, creatorId: "victim", limit: 30 });
    const c2 = searchDtus(db, "zephyr", { requesterId: null, creatorId: "nonexistentzz", limit: 30 });
    assert.deepEqual([c1.truncated, c1.scanned], [c2.truncated, c2.scanned], "creator filter");
  });
  it("aggregates bounded top-50 with honest total/distinct/truncated", async () => {
    const { db, now, ins } = timelineDb();
    for (let i = 0; i < 200; i++) {
      ins.run(i + 1, "chan:" + String.fromCharCode(97 + (i % 26)) + String.fromCharCode(97 + Math.floor(i / 26)), null, "user", "someone",
        JSON.stringify({ text: "hello" }), now);
    }
    const h = timelineHandlers();
    const authed = { db, actor: { userId: "attacker" } };
    const st = await h.get("stats")(authed, {});
    assert.equal(st.total, 200);
    assert.equal(st.distinct_channels, 200);
    assert.equal(st.channels.length, 50);
    assert.equal(st.truncated, true);
    const ts = await h.get("timeseries")(authed, {});
    assert.equal(ts.series.length, 50);
    assert.equal(ts.total, 200);
    assert.equal(ts.truncated, true);
  });
  it("strip wide/nested/stem-dense bounded", () => {
    const t0 = Date.now();
    const nested = stripIdentityFields({ v: "[".repeat(100000) + "]".repeat(100000) });
    assert.equal(nested.v.length, 200000);
    const wide = {};
    for (let i = 0; i < 50000; i++) wide["actor" + i] = "victim";
    assert.deepEqual(Object.keys(stripIdentityFields(wide)), []);
    const stem = stripIdentityFields({ v: "actor_id: victim123 ".repeat(20000) });
    assert.ok(!stem.v.includes("victim123"));
    assert.ok(Date.now() - t0 < 10000, `strip CPU ${Date.now() - t0}ms`);
  });
});
